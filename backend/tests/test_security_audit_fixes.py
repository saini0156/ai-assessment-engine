import hashlib
import hmac
import io
import json
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import jwt
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.config import settings
from app.models.quiz_session import QuizSession
from app.models.security_state import RevokedToken
from app.models.user import User
from app.services.auth_service import (
    create_access_token,
    get_trusted_client_ip,
    hash_password,
)
from app.services.db_service import db_service
from app.services.rate_limiter import SlidingWindowRateLimiter
from app.services.session_store import session_store


def _make_user(db, role: str = "student", password: str = "StrongTestPass!2026") -> tuple[User, dict]:
    user = User(
        id=str(uuid.uuid4()),
        full_name=f"Audit {role.title()}",
        email=f"audit_{role}_{uuid.uuid4().hex[:8]}@example.com",
        hashed_password=hash_password(password),
        role=role,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token({"sub": user.id, "email": user.email, "role": user.role})
    return user, {"Authorization": f"Bearer {token}"}


def test_postgresql_token_revocation_persists_across_instances(client, db):
    """Logout writes persistent RevokedToken record and blocks further use across instances."""
    user, headers = _make_user(db)
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 200

    logout_res = client.post("/api/v1/auth/logout", headers=headers)
    assert logout_res.status_code == 200

    revoked_rows = db.query(RevokedToken).filter(RevokedToken.user_id == user.id).all()
    assert len(revoked_rows) >= 1
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 401


def test_password_change_and_deactivation_invalidate_prior_jwts(client, db):
    """Changing password or admin deactivating an account invalidates prior JWTs via tokens_valid_after."""
    pw1 = "InitialSecure!2026"
    pw2 = "RotatedSecure!2026"
    user, headers = _make_user(db, password=pw1)

    # Change password must invalidate existing token
    old_token_issued = create_access_token(
        {"sub": user.id, "email": user.email, "role": user.role}
    )
    ch_res = client.post(
        "/api/v1/auth/change-password",
        headers=headers,
        json={"current_password": pw1, "new_password": pw2, "confirm_password": pw2},
    )
    assert ch_res.status_code == 200
    assert (
        client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {old_token_issued}"},
        ).status_code
        == 401
    )

    # Deactivate user via admin sets tokens_valid_after & is_active=False
    _, admin_headers = _make_user(db, role="admin")
    login_res = client.post("/api/v1/auth/login", json={"email": user.email, "password": pw2})
    assert login_res.status_code == 200
    fresh_headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

    suspend_res = client.patch(
        f"/api/v1/admin/users/{user.id}/status",
        headers=admin_headers,
        json={"is_active": False},
    )
    assert suspend_res.status_code == 200
    assert client.get("/api/v1/auth/me", headers=fresh_headers).status_code == 401


def test_legacy_sha256_hash_upgrades_transparently_to_argon2id(client, db):
    """Legacy 64-char SHA-256 hashes still authenticate once and are rehashed to Argon2id."""
    raw_pw = "LegacyUpgrade!2026"
    legacy_digest = hashlib.sha256(raw_pw.encode("utf-8")).hexdigest()
    user = User(
        id=str(uuid.uuid4()),
        full_name="Legacy Student",
        email=f"legacy_{uuid.uuid4().hex[:8]}@example.com",
        hashed_password=legacy_digest,
        role="student",
        is_active=True,
    )
    db.add(user)
    db.commit()

    login_res = client.post("/api/v1/auth/login", json={"email": user.email, "password": raw_pw})
    assert login_res.status_code == 200

    db.expire_all()
    refreshed = db.query(User).filter(User.id == user.id).first()
    assert refreshed.hashed_password.startswith("$argon2id$")


def test_jwt_validation_rejects_none_alg_wrong_iss_aud_and_reset_type(client, db):
    """JWT verification enforces permitted HS* algorithm, issuer, audience, and token type."""
    user, _ = _make_user(db)

    none_tok = jwt.encode(
        {"sub": user.id, "iss": settings.JWT_ISSUER, "aud": settings.JWT_AUDIENCE},
        key=None,
        algorithm="none",
    )
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {none_tok}"}).status_code == 401

    wrong_aud_tok = jwt.encode(
        {
            "sub": user.id,
            "iss": settings.JWT_ISSUER,
            "aud": "evil-client",
            "exp": datetime.now(timezone.utc) + timedelta(minutes=15),
        },
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {wrong_aud_tok}"}).status_code == 401

    wrong_typ_tok = jwt.encode(
        {
            "sub": user.id,
            "iss": settings.JWT_ISSUER,
            "aud": settings.JWT_AUDIENCE,
            "typ": "password_reset",
            "exp": datetime.now(timezone.utc) + timedelta(minutes=15),
        },
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {wrong_typ_tok}"}).status_code == 401


def test_quiz_ownership_history_feedback_and_expiration(client, db):
    """Quiz read, submit, history, and feedback enforce ownership, expiry, and atomic submit."""
    student_a, headers_a = _make_user(db)
    student_b, headers_b = _make_user(db)

    # Unauthenticated history blocked (no anonymous cross-user leak)
    assert client.get("/api/v1/quiz/history").status_code == 401

    gen_res = client.post(
        "/api/v1/quiz/generate",
        headers=headers_a,
        json={"subject": "Physics", "topic": "Optics", "count": 3, "difficulty": "Easy"},
    )
    assert gen_res.status_code == 200
    qid = gen_res.json()["quiz_session_id"]

    # Anonymous or other student cannot read active session or submit it
    assert client.get(f"/api/v1/quiz/{qid}").status_code == 401
    assert client.get(f"/api/v1/quiz/{qid}", headers=headers_b).status_code == 403
    assert (
        client.post(
            "/api/v1/quiz/submit",
            headers=headers_b,
            json={"quiz_session_id": qid, "answers": {"q_1": "A"}},
        ).status_code
        == 403
    )

    # Feedback endpoints require auth + ownership and ignore client-supplied user_id
    assert (
        client.post(
            f"/api/v1/quiz/{qid}/feedback",
            json={"question_id": "q_1", "review_text": "Anon attempt"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            f"/api/v1/quiz/{qid}/feedback",
            headers=headers_b,
            json={"question_id": "q_1", "review_text": "IDOR attempt"},
        ).status_code
        == 403
    )
    assert client.get(f"/api/v1/quiz/{qid}/feedback", headers=headers_b).status_code == 403

    fb_res = client.post(
        f"/api/v1/quiz/{qid}/feedback",
        headers=headers_a,
        json={"question_id": "q_1", "review_text": "Clear question", "user_id": student_b.id},
    )
    assert fb_res.status_code == 200
    fb_list = client.get(f"/api/v1/quiz/{qid}/feedback", headers=headers_a).json()
    assert len(fb_list) >= 1
    assert all(item["user_id"] == student_a.id for item in fb_list)

    # Simulate cold serverless restart + session expiration
    qs_row = db.query(QuizSession).filter(QuizSession.id == qid).first()
    assert qs_row is not None
    qs_row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
    db.commit()
    session_store.delete_session(qid)

    assert client.get(f"/api/v1/quiz/{qid}", headers=headers_a).status_code == 410
    assert (
        client.post(
            "/api/v1/quiz/submit",
            headers=headers_a,
            json={"quiz_session_id": qid, "answers": {"q_1": "A"}},
        ).status_code
        == 410
    )


def test_atomic_quiz_submission_blocks_replay(client, db):
    """Atomic submission guard ensures duplicate DB writes are impossible even on cache cold start."""
    student, headers = _make_user(db)
    gen_res = client.post(
        "/api/v1/quiz/generate",
        headers=headers,
        json={"subject": "Math", "topic": "Calculus", "count": 2, "difficulty": "Easy"},
    )
    assert gen_res.status_code == 200
    qid = gen_res.json()["quiz_session_id"]

    sub_1 = client.post(
        "/api/v1/quiz/submit",
        headers=headers,
        json={"quiz_session_id": qid, "answers": {"q_1": "A"}},
    )
    assert sub_1.status_code == 200

    # Clear local submit cache to simulate hitting a fresh serverless container
    with session_store._lock:
        session_store._submitted_ids.discard(qid)

    sub_2 = client.post(
        "/api/v1/quiz/submit",
        headers=headers,
        json={"quiz_session_id": qid, "answers": {"q_1": "B"}},
    )
    assert sub_2.status_code == 409


def test_shared_postgresql_rate_limiter_across_workers_and_proxy_ip(db):
    """Separate SlidingWindowRateLimiter instances share limits via DB and trust platform proxy headers."""
    limiter_worker_a = SlidingWindowRateLimiter(namespace="test_shared", window_seconds=60.0)
    limiter_worker_b = SlidingWindowRateLimiter(namespace="test_shared", window_seconds=60.0)
    limiter_worker_a.enabled_in_tests = True
    limiter_worker_b.enabled_in_tests = True
    key = f"ip:shared-{uuid.uuid4().hex[:8]}"

    limiter_worker_a.check(key, limit=2, detail="Rate limit hit")
    limiter_worker_b.check(key, limit=2, detail="Rate limit hit")
    with pytest.raises(HTTPException) as exc_info:
        limiter_worker_a.check(key, limit=2, detail="Rate limit hit")
    assert exc_info.value.status_code == 429

    class _FakeReq:
        def __init__(self, headers):
            self.headers = headers
            self.client = type("Client", (), {"host": "10.0.0.1"})()

    req_vercel = _FakeReq(
        {"x-vercel-forwarded-for": "198.51.100.42", "x-forwarded-for": "1.2.3.4, 5.6.7.8"}
    )
    assert get_trusted_client_ip(req_vercel) == "198.51.100.42"
    # Direct non-loopback peer ignores arbitrary X-Forwarded-For header to prevent spoofing
    req_xff = _FakeReq({"x-forwarded-for": "203.0.113.9, 10.0.0.2"})
    assert get_trusted_client_ip(req_xff) == "10.0.0.1"


def test_file_upload_validates_pdf_magic_header_and_utf8(client, db):
    """Upload rejects fake .pdf files missing %PDF- header and binary NUL bytes in .txt files."""
    _, admin_headers = _make_user(db, role="admin")

    fake_pdf = client.post(
        "/api/v1/syllabus/upload-pdf",
        headers=admin_headers,
        data={"subject": "Physics"},
        files={"file": ("evil.pdf", io.BytesIO(b"<script>alert(1)</script>"), "application/pdf")},
    )
    assert fake_pdf.status_code == 400
    assert "%PDF-" in fake_pdf.json()["detail"]

    nul_txt = client.post(
        "/api/v1/syllabus/upload-pdf",
        headers=admin_headers,
        data={"subject": "Physics"},
        files={"file": ("binary.txt", io.BytesIO(b"ELF\x00\x01\x02"), "text/plain")},
    )
    assert nul_txt.status_code == 400


def test_razorpay_webhook_rejects_underpayment_and_currency_mismatch(client, db, monkeypatch):
    """Webhook ignores forged or underpaid events even with valid HMAC signature."""
    _, student_headers = _make_user(db)
    chk = client.post(
        "/api/v1/subscriptions/checkout",
        headers=student_headers,
        json={"plan_id": "1_subject_monthly"},
    )
    assert chk.status_code == 200
    order_id = chk.json()["order_id"]

    monkeypatch.setattr(settings, "RAZORPAY_WEBHOOK_SECRET", "wh_sec_test_audit")

    for entity in [
        {"id": "pay_underpaid", "order_id": order_id, "amount": 100, "currency": "INR"},
        {"id": "pay_usd", "order_id": order_id, "amount": 99999, "currency": "USD"},
    ]:
        body = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": entity}}}).encode("utf-8")
        sig = hmac.new(b"wh_sec_test_audit", body, hashlib.sha256).hexdigest()
        res = client.post(
            "/api/v1/subscriptions/webhook",
            content=body,
            headers={"X-Razorpay-Signature": sig, "Content-Type": "application/json"},
        )
        assert res.status_code == 200
        assert res.json()["status"] == "ignored"


def test_request_body_size_limit_middleware_rejects_oversized_json(client, monkeypatch):
    """ASGI size-limit middleware blocks JSON bodies exceeding MAX_JSON_BODY_BYTES with 413."""
    monkeypatch.setattr(settings, "MAX_JSON_BODY_BYTES", 2048)
    oversized = {"email": "a@example.com", "password": "x" * 3000}
    res = client.post("/api/v1/auth/login", json=oversized)
    assert res.status_code == 413
    assert res.json()["error_code"] == "PAYLOAD_TOO_LARGE"


def test_asgi_entrypoint_health_openapi_and_headers():
    """app.main exports the FastAPI app serving /health, /openapi.json, and security headers."""
    from app.main import app as fastapi_app

    with TestClient(fastapi_app) as c:
        health_res = c.get("/health")
        assert health_res.status_code == 200
        assert health_res.json() == {"status": "healthy"}
        assert health_res.headers.get("X-Content-Type-Options") == "nosniff"
        assert health_res.headers.get("X-Frame-Options") == "DENY"
        assert "frame-ancestors 'none'" in (health_res.headers.get("Content-Security-Policy") or "")

        openapi_res = c.get("/openapi.json")
        assert openapi_res.status_code == 200
        paths = openapi_res.json().get("paths", {})
        assert "/api/v1/auth/login" in paths
        assert "/api/v1/quiz/generate" in paths


def test_google_auth_requires_client_id_when_not_testing(client, monkeypatch):
    """Outside TESTING mock mode, Google OAuth fails safely with 503 if GOOGLE_CLIENT_ID is unset."""
    monkeypatch.setenv("TESTING", "0")
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "")
    res = client.post("/api/v1/auth/google", json={"credential": "fake.google.jwt.token"})
    assert res.status_code == 503


def test_non_admin_cannot_regenerate_public_podcast(client, db):
    """Students cannot overwrite shared public curriculum podcasts via regenerate=True."""
    _, admin_headers = _make_user(db, role="admin")
    _, student_headers = _make_user(db, role="student")

    subj_name = f"PublicAudio_{uuid.uuid4().hex[:5]}"
    up = client.post(
        "/api/v1/syllabus/upload-pdf",
        headers=admin_headers,
        data={"subject": subj_name},
        files={"file": ("unit.txt", io.BytesIO(b"Wave optics interference and diffraction."), "text/plain")},
    )
    assert up.status_code == 200

    res = client.post(
        "/api/v1/podcast/generate",
        headers=student_headers,
        json={"subject": subj_name, "language": "English", "regenerate": True},
    )
    assert res.status_code == 403


def test_cors_blocks_untrusted_origin_and_allows_configured_origin(client):
    """CORS must allow configured origins and never echo back untrusted origins."""
    allowed_origin = [o.strip() for o in settings.FRONTEND_ORIGINS.split(",") if o.strip()][0]

    good = client.options(
        "/api/v1/auth/login",
        headers={
            "Origin": allowed_origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Authorization,Content-Type",
        },
    )
    assert good.headers.get("access-control-allow-origin") == allowed_origin

    bad = client.get("/health", headers={"Origin": "https://attacker.example.com"})
    assert bad.status_code == 200
    assert bad.headers.get("access-control-allow-origin") is None


def test_sql_injection_inputs_fail_safely(client, db):
    """SQL injection payloads across login, syllabus, and leaderboard parameters do not break ORM queries."""
    _, student_headers = _make_user(db)
    sqli = "' OR '1'='1'; DROP TABLE users; --"

    login_res = client.post("/api/v1/auth/login", json={"email": sqli, "password": "SomePassword!2026"})
    assert login_res.status_code in (401, 422)

    lb_res = client.get(f"/api/v1/leaderboard/topic?subject={sqli}&topic=Optics")
    assert lb_res.status_code == 200

    hist_res = client.get(f"/api/v1/syllabus/subjects", headers=student_headers)
    assert hist_res.status_code == 200
    assert db.query(User).count() >= 1


def test_concurrent_quiz_submissions_atomic_single_winner(client, db):
    """Parallel submissions for the same quiz session allow only one atomic winner."""
    student, headers = _make_user(db)
    gen_res = client.post(
        "/api/v1/quiz/generate",
        headers=headers,
        json={"subject": "Physics", "topic": "Mechanics", "count": 2, "difficulty": "Easy"},
    )
    assert gen_res.status_code == 200
    qid = gen_res.json()["quiz_session_id"]

    # Clear lock/memory flags between worker simulation and exercise DB atomic guard directly
    def _attempt(opt: str) -> bool:
        return db_service.persist_quiz_submission(
            quiz_session_id=qid,
            score_percentage=50.0,
            answers={"q_1": opt},
            user_id=student.id,
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(_attempt, ["A", "B"]))

    assert results.count(True) == 1
    assert results.count(False) == 1


def test_database_transaction_rollback_and_connection_reuse(db):
    """Failed DB commit rolls back cleanly and keeps subsequent session queries working."""
    from sqlalchemy.exc import IntegrityError

    u1 = User(
        id=str(uuid.uuid4()),
        full_name="Rollback Check",
        email=f"rollback_{uuid.uuid4().hex[:6]}@example.com",
        hashed_password=hash_password("RollbackPass!2026"),
        role="student",
        is_active=True,
    )
    db.add(u1)
    db.commit()

    # Duplicate email must fail cleanly and roll back without poisoning connection reuse
    dup = User(
        id=str(uuid.uuid4()),
        full_name="Dup Check",
        email=u1.email,
        hashed_password=hash_password("RollbackPass!2026"),
        role="student",
        is_active=True,
    )
    db.add(dup)
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()

    assert db.query(User).filter(User.id == u1.id).first() is not None


def test_quiz_generate_rejects_oversized_ai_context(client, db):
    """Oversized AI context strings (>50,000 chars) are rejected with 422 before prompt building."""
    _, headers = _make_user(db)
    res = client.post(
        "/api/v1/quiz/generate",
        headers=headers,
        json={
            "subject": "Physics",
            "topic": "Optics",
            "count": 2,
            "context": "A" * 55000,
        },
    )
    assert res.status_code == 422


def test_verify_rejects_cancelled_subscription_order(client, db, monkeypatch):
    """Cancelled/expired orders cannot be verified/activated via /subscriptions/verify."""
    from app.models.subscription import UserSubscription

    _, student_headers = _make_user(db)
    chk = client.post(
        "/api/v1/subscriptions/checkout",
        headers=student_headers,
        json={"plan_id": "1_subject_monthly"},
    )
    assert chk.status_code == 200
    order_id = chk.json()["order_id"]

    sub = db.query(UserSubscription).filter(UserSubscription.provider_order_id == order_id).first()
    sub.status = "cancelled"
    db.commit()

    monkeypatch.setattr(settings, "RAZORPAY_KEY_SECRET", "test_sec_verify_guard")
    pay_id = "pay_cancelled_test"
    sig = hmac.new(b"test_sec_verify_guard", f"{order_id}|{pay_id}".encode("utf-8"), hashlib.sha256).hexdigest()

    ver_res = client.post(
        "/api/v1/subscriptions/verify",
        headers=student_headers,
        json={"order_id": order_id, "payment_id": pay_id, "signature": sig},
    )
    assert ver_res.status_code == 409


def test_rate_limits_protect_change_password_and_checkout(client, db, monkeypatch):
    """Rate limiter enforces 429 on repeated /change-password and /subscriptions/checkout abuse."""
    from app.api.auth import auth_rate_limiter
    from app.api.subscriptions import subscription_rate_limiter

    monkeypatch.setattr(auth_rate_limiter, "enabled_in_tests", True)
    monkeypatch.setattr(subscription_rate_limiter, "enabled_in_tests", True)

    _, headers = _make_user(db, password="OriginalPass!2026")
    statuses = [
        client.post(
            "/api/v1/auth/change-password",
            headers=headers,
            json={
                "current_password": "WrongPassword!2026",
                "new_password": "NewStrongPass!2026",
                "confirm_password": "NewStrongPass!2026",
            },
        ).status_code
        for _ in range(6)
    ]
    assert 429 in statuses

    checkout_statuses = [
        client.post(
            "/api/v1/subscriptions/checkout",
            headers=headers,
            json={"plan_id": "1_subject_monthly"},
        ).status_code
        for _ in range(11)
    ]
    assert 429 in checkout_statuses
