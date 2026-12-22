import hashlib
import hmac
import io
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.config import settings
from app.models.subscription import UserSubscription
from app.models.user import User
from app.services.auth_service import create_access_token, hash_password
from app.services.llm_service import llm_service


def _create_user_headers(db, role: str = "student"):
    user = User(
        id=str(uuid.uuid4()),
        full_name=f"Sub {role.title()}",
        email=f"sub_{role}_{uuid.uuid4().hex[:6]}@example.com",
        hashed_password=hash_password("pass12345"),
        role=role,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token({"sub": user.id, "email": user.email, "role": user.role})
    return user, {"Authorization": f"Bearer {token}"}


def test_subscription_plans_catalog():
    from app.main import app
    from fastapi.testclient import TestClient

    client = TestClient(app)
    res = client.get("/api/v1/subscriptions/plans")
    assert res.status_code == 200
    plans = {p["plan_id"]: p for p in res.json()}
    assert plans["1_subject_monthly"]["amount_inr"] == 50
    assert plans["1_subject_quarterly"]["amount_inr"] == 140
    assert plans["2_subjects_monthly"]["amount_inr"] == 80
    assert plans["2_subjects_quarterly"]["amount_inr"] == 250
    assert "pro_unlimited_yearly" in plans


def test_free_to_pro_unlocks_new_pdf_uploads_podcasts_and_all_features(client, db, monkeypatch):
    monkeypatch.setattr(llm_service, "groq_pool", type("EmptyPool", (), {"total_keys": staticmethod(lambda: 0)})())
    monkeypatch.setattr(llm_service, "gemini_keys", [])
    monkeypatch.setattr(settings, "RAZORPAY_KEY_SECRET", "test_rzp_secret_123456")

    student, student_headers = _create_user_headers(db, "student")
    admin, admin_headers = _create_user_headers(db, "admin")
    unique_phone = f"92{uuid.uuid4().int % 10**8:08d}"

    # 1. Initially Free user
    ent0 = client.get("/api/v1/subscriptions/me", headers=student_headers)
    assert ent0.status_code == 200
    assert ent0.json()["is_pro"] is False
    assert ent0.json()["features"]["unlimited_pdf_uploads"] is False

    # 2. First free PDF succeeds (200)
    up1 = client.post(
        "/api/v1/syllabus/upload-my-pdf",
        headers=student_headers,
        data={"subject": f"Private Chem {uuid.uuid4().hex[:4]}", "phone": unique_phone},
        files={"file": ("chem1.txt", io.BytesIO(b"Thermodynamics first law energy conservation rules."), "text/plain")},
    )
    assert up1.status_code == 200
    doc1 = up1.json()["document_id"]

    # Second free PDF is blocked (402 Payment Required)
    up2_blocked = client.post(
        "/api/v1/syllabus/upload-my-pdf",
        headers=student_headers,
        data={"subject": f"Private Bio {uuid.uuid4().hex[:4]}", "phone": unique_phone},
        files={"file": ("bio1.txt", io.BytesIO(b"Cell biology mitochondria ATP synthesis."), "text/plain")},
    )
    assert up2_blocked.status_code == 402

    # First private podcast works; Pro focus_prompt blocked for Free users (402)
    pod_focus_blocked = client.post(
        "/api/v1/podcast/generate",
        headers=student_headers,
        json={"document_id": doc1, "language": "English", "focus_prompt": "Formula deep dive"},
    )
    assert pod_focus_blocked.status_code == 402

    pod1 = client.post(
        "/api/v1/podcast/generate",
        headers=student_headers,
        json={"document_id": doc1, "language": "English"},
    )
    assert pod1.status_code == 200

    # Second distinct private podcast blocked on Free plan (402)
    pod2_blocked = client.post(
        "/api/v1/podcast/generate",
        headers=student_headers,
        json={"document_id": doc1, "language": "Hinglish"},
    )
    assert pod2_blocked.status_code == 402

    # 3. Buy 1 Subject Quarterly Plan via Checkout + Verify HMAC Signature
    chk = client.post(
        "/api/v1/subscriptions/checkout",
        headers=student_headers,
        json={"plan_id": "1_subject_quarterly"},
    )
    assert chk.status_code == 200
    order_id = chk.json()["order_id"]

    # Bad signature rejected
    bad_ver = client.post(
        "/api/v1/subscriptions/verify",
        headers=student_headers,
        json={"order_id": order_id, "payment_id": "pay_bad", "signature": "wrongsig"},
    )
    assert bad_ver.status_code == 400

    # Valid HMAC-SHA256 signature unlocks Pro!
    payment_id = f"pay_{uuid.uuid4().hex[:10]}"
    sig = hmac.new(
        b"test_rzp_secret_123456",
        f"{order_id}|{payment_id}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    ver = client.post(
        "/api/v1/subscriptions/verify",
        headers=student_headers,
        json={"order_id": order_id, "payment_id": payment_id, "signature": sig},
    )
    assert ver.status_code == 200
    vbody = ver.json()
    assert vbody["is_pro"] is True
    assert vbody["plan_id"] == "1_subject_quarterly"
    assert vbody["pdf_limit"] == 5
    assert vbody["podcast_limit"] == 5
    assert all(vbody["features"].values())

    # 4. Now Pro user can upload new PDFs AND create multiple podcasts + use focus_prompt!
    quota_pro = client.get("/api/v1/syllabus/upload-quota", headers=student_headers).json()
    assert quota_pro["is_pro"] is True
    assert quota_pro["can_upload"] is True
    assert quota_pro["pdfs_remaining"] == 4

    up2_ok = client.post(
        "/api/v1/syllabus/upload-my-pdf",
        headers=student_headers,
        data={"subject": f"Private Bio Pro {uuid.uuid4().hex[:4]}"},
        files={"file": ("bio1.txt", io.BytesIO(b"Cell biology mitochondria ATP synthesis mechanisms."), "text/plain")},
    )
    assert up2_ok.status_code == 200
    doc2 = up2_ok.json()["document_id"]

    pod2_ok = client.post(
        "/api/v1/podcast/generate",
        headers=student_headers,
        json={"document_id": doc2, "language": "Hinglish", "focus_prompt": "ATP explanation"},
    )
    assert pod2_ok.status_code == 200

    # 5. Simulate expiration -> automatically reverts to Free and blocks 3rd PDF upload (402)
    sub_row = db.query(UserSubscription).filter_by(user_id=student.id, status="active").first()
    sub_row.expires_at = datetime.now(timezone.utc) - timedelta(days=1)
    db.commit()

    ent_exp = client.get("/api/v1/subscriptions/me", headers=student_headers).json()
    assert ent_exp["is_pro"] is False
    up3_blocked = client.post(
        "/api/v1/syllabus/upload-my-pdf",
        headers=student_headers,
        data={"subject": f"Expired Sub {uuid.uuid4().hex[:4]}"},
        files={"file": ("exp.txt", io.BytesIO(b"Optics wave refraction."), "text/plain")},
    )
    assert up3_blocked.status_code == 402

    # 6. Admin manual grant activates plan cleanly; students cannot call admin grant (403)
    assert (
        client.post(
            "/api/v1/subscriptions/admin/grant",
            headers=student_headers,
            json={"email": student.email, "plan_id": "2_subjects_monthly"},
        ).status_code
        == 403
    )
    granted = client.post(
        "/api/v1/subscriptions/admin/grant",
        headers=admin_headers,
        json={"email": student.email, "plan_id": "2_subjects_monthly", "note": "UPI Ref 1234"},
    )
    assert granted.status_code == 200
    assert granted.json()["is_pro"] is True
    assert granted.json()["pdf_limit"] == 12


def test_admin_plan_pricing_update_webhook_and_podcast_analysis(client, db, monkeypatch):
    import json as _json
    monkeypatch.setattr(llm_service, "groq_pool", type("EmptyPool", (), {"total_keys": staticmethod(lambda: 0)})())
    monkeypatch.setattr(llm_service, "gemini_keys", [])
    monkeypatch.setattr(settings, "RAZORPAY_WEBHOOK_SECRET", "wh_test_secret_98765")

    student, student_headers = _create_user_headers(db, "student")
    admin, admin_headers = _create_user_headers(db, "admin")

    # 1. Student cannot update plan pricing (403); Admin can edit price & limits live
    assert (
        client.patch(
            "/api/v1/subscriptions/admin/plans/1_subject_monthly",
            headers=student_headers,
            json={"amount_inr": 1},
        ).status_code
        == 403
    )

    try:
        patched = client.patch(
            "/api/v1/subscriptions/admin/plans/1_subject_monthly",
            headers=admin_headers,
            json={"name": "Starter 7 PDFs — Monthly", "amount_inr": 75, "pdf_limit": 7, "podcast_limit": 7},
        )
        assert patched.status_code == 200
        assert patched.json()["amount_inr"] == 75
        assert patched.json()["pdf_limit"] == 7

        # Public plans & checkout reflect updated price immediately
        pub_plans = {p["plan_id"]: p for p in client.get("/api/v1/subscriptions/plans").json()}
        assert pub_plans["1_subject_monthly"]["amount_inr"] == 75
        assert pub_plans["1_subject_monthly"]["pdf_limit"] == 7

        chk = client.post(
            "/api/v1/subscriptions/checkout",
            headers=student_headers,
            json={"plan_id": "1_subject_monthly"},
        )
        assert chk.status_code == 200
        assert chk.json()["amount_inr"] == 75
        assert chk.json()["amount_paise"] == 7500
        order_id = chk.json()["order_id"]

        # 2. Razorpay webhook activates subscription automatically & shows in Admin payments + users
        wh_payload = _json.dumps({
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_rzp_live_001",
                        "order_id": order_id,
                        "amount": 7500,
                        "currency": "INR",
                    }
                }
            },
        }).encode("utf-8")
        wh_sig = hmac.new(b"wh_test_secret_98765", wh_payload, hashlib.sha256).hexdigest()
        wh_res = client.post(
            "/api/v1/subscriptions/webhook",
            content=wh_payload,
            headers={"X-Razorpay-Signature": wh_sig, "Content-Type": "application/json"},
        )
        assert wh_res.status_code == 200
        assert wh_res.json()["status"] == "activated"

        ent = client.get("/api/v1/subscriptions/me", headers=student_headers).json()
        assert ent["is_pro"] is True
        assert ent["pdf_limit"] == 7

        # Admin payments ledger & users list show the paid student
        payments = client.get("/api/v1/subscriptions/admin/payments", headers=admin_headers)
        assert payments.status_code == 200
        matching = [p for p in payments.json() if p["provider_order_id"] == order_id]
        assert len(matching) == 1
        assert matching[0]["provider_payment_id"] == "pay_rzp_live_001"
        assert matching[0]["amount_inr"] == 75
        assert matching[0]["status"] == "active"

        admin_users = client.get("/api/v1/admin/users", headers=admin_headers).json()
        stu_row = next(u for u in admin_users if u["id"] == student.id)
        assert stu_row["subscription_status"] == "active"
        assert stu_row["subscription_amount_inr"] == 75

        # 3. Podcast generation includes analyzed keywords & main_sections
        up = client.post(
            "/api/v1/syllabus/upload-my-pdf",
            headers=student_headers,
            data={"subject": f"Electrostatics {uuid.uuid4().hex[:4]}", "phone": f"91{uuid.uuid4().int % 10**8:08d}"},
            files={
                "file": (
                    "physics.txt",
                    io.BytesIO(
                        b"Coulomb law defines electrostatic force between charges. "
                        b"Electric flux through closed Gaussian surface depends on enclosed charge. "
                        b"Capacitance stores electric energy inside dielectric medium."
                    ),
                    "text/plain",
                )
            },
        )
        assert up.status_code == 200
        pod = client.post(
            "/api/v1/podcast/generate",
            headers=student_headers,
            json={"document_id": up.json()["document_id"], "language": "English"},
        )
        assert pod.status_code == 200
        pbody = pod.json()
        assert len(pbody["keywords"]) > 0
        assert len(pbody["main_sections"]) > 0
    finally:
        client.patch(
            "/api/v1/subscriptions/admin/plans/1_subject_monthly",
            headers=admin_headers,
            json={"name": "Starter Pack (5 PDFs) — Monthly", "amount_inr": 50, "pdf_limit": 5, "podcast_limit": 5},
        )


def test_option_a_subscription_stacking_and_idempotency(client, db, monkeypatch):
    import json as _json
    monkeypatch.setattr(settings, "RAZORPAY_KEY_SECRET", "test_rzp_secret_stack_123")
    monkeypatch.setattr(settings, "RAZORPAY_WEBHOOK_SECRET", "wh_stack_secret_456")

    student, student_headers = _create_user_headers(db, "student")

    # 1. Buy Standard 12-PDF Monthly plan
    chk1 = client.post(
        "/api/v1/subscriptions/checkout",
        headers=student_headers,
        json={"plan_id": "2_subjects_monthly"},
    )
    assert chk1.status_code == 200
    order1 = chk1.json()["order_id"]
    pay1 = f"pay_1_{uuid.uuid4().hex[:8]}"
    sig1 = hmac.new(b"test_rzp_secret_stack_123", f"{order1}|{pay1}".encode("utf-8"), hashlib.sha256).hexdigest()
    ver1 = client.post(
        "/api/v1/subscriptions/verify",
        headers=student_headers,
        json={"order_id": order1, "payment_id": pay1, "signature": sig1},
    )
    assert ver1.status_code == 200
    assert ver1.json()["pdf_limit"] == 12
    assert ver1.json()["podcast_limit"] == 12

    # 2. Immediately buy Starter 5-PDF Monthly plan -> stacks to 17 PDFs, 17 Podcasts, ~60 days!
    chk2 = client.post(
        "/api/v1/subscriptions/checkout",
        headers=student_headers,
        json={"plan_id": "1_subject_monthly"},
    )
    assert chk2.status_code == 200
    order2 = chk2.json()["order_id"]
    pay2 = f"pay_2_{uuid.uuid4().hex[:8]}"
    sig2 = hmac.new(b"test_rzp_secret_stack_123", f"{order2}|{pay2}".encode("utf-8"), hashlib.sha256).hexdigest()
    ver2 = client.post(
        "/api/v1/subscriptions/verify",
        headers=student_headers,
        json={"order_id": order2, "payment_id": pay2, "signature": sig2},
    )
    assert ver2.status_code == 200
    v2 = ver2.json()
    assert v2["pdf_limit"] == 17
    assert v2["podcast_limit"] == 17
    assert v2["days_remaining"] >= 59

    # 3. Duplicate webhook for order2 must be idempotent (never double-credit to 22)
    wh_body = _json.dumps({
        "event": "payment.captured",
        "payload": {"payment": {"entity": {"id": pay2, "order_id": order2}}},
    }).encode("utf-8")
    wh_sig = hmac.new(b"wh_stack_secret_456", wh_body, hashlib.sha256).hexdigest()
    wh = client.post(
        "/api/v1/subscriptions/webhook",
        content=wh_body,
        headers={"X-Razorpay-Signature": wh_sig, "Content-Type": "application/json"},
    )
    assert wh.status_code == 200
    ent_after = client.get("/api/v1/subscriptions/me", headers=student_headers).json()
    assert ent_after["pdf_limit"] == 17
    assert ent_after["podcast_limit"] == 17
