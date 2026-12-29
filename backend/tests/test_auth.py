import uuid
from datetime import timedelta
import pytest
from app.services.auth_service import (
    hash_password,
    verify_password,
    create_access_token,
    decode_access_token,
)


def test_password_hash_and_verify():
    """Verify password hashing with Argon2id and verification logic."""
    raw_password = "SecurePassword123!"
    hashed = hash_password(raw_password)

    assert hashed != raw_password
    assert verify_password(raw_password, hashed) is True
    assert verify_password("WrongPassword!", hashed) is False
    assert verify_password("", hashed) is False


def test_jwt_token_generation_and_decoding():
    """Verify JWT access token generation and claims decoding."""
    payload = {"sub": "user_12345", "email": "tester@quizpro.ai", "role": "student"}
    token = create_access_token(payload, expires_delta=timedelta(minutes=15))

    decoded = decode_access_token(token)
    assert decoded is not None
    assert decoded["sub"] == "user_12345"
    assert decoded["email"] == "tester@quizpro.ai"
    assert decoded["role"] == "student"
    assert "exp" in decoded


def test_jwt_token_expiry():
    """Verify expired JWT tokens are rejected by the decoder."""
    expired_payload = {"sub": "user_expired", "email": "expired@quizpro.ai"}
    expired_token = create_access_token(expired_payload, expires_delta=timedelta(seconds=-10))

    decoded = decode_access_token(expired_token)
    assert decoded is None, "Expired JWT token should not decode successfully."


def test_user_signup_success(client):
    """Test successful user registration (201 Created)."""
    unique_email = f"student_{uuid.uuid4().hex[:8]}@example.com"
    payload = {
        "full_name": "Arjun Sharma",
        "email": unique_email,
        "password": "StrongPassword2026!",
        "role": "student"
    }

    response = client.post("/api/v1/auth/signup", json=payload)
    assert response.status_code == 201

    data = response.json()
    assert "access_token" in data
    assert data["token_type"] == "bearer"
    assert data["user"]["email"] == unique_email
    assert data["user"]["full_name"] == "Arjun Sharma"
    assert data["user"]["name"] == "Arjun Sharma"
    assert data["user"]["role"] == "student"


def test_user_signup_with_frontend_name_field(client):
    """Test Rahul's frontend signup format using 'name' instead of 'full_name'."""
    unique_email = f"rahul_client_{uuid.uuid4().hex[:8]}@example.com"
    payload = {
        "name": "Rahul Verma",
        "email": unique_email,
        "password": "FrontendPassword123!",
        "role": "student"
    }

    response = client.post("/api/v1/auth/signup", json=payload)
    assert response.status_code == 201

    data = response.json()
    assert data["user"]["email"] == unique_email
    assert data["user"]["name"] == "Rahul Verma"
    assert data["user"]["full_name"] == "Rahul Verma"


def test_user_signup_duplicate_email(client):
    """Test that registering an existing email returns 400 Bad Request."""
    email = f"duplicate_{uuid.uuid4().hex[:8]}@example.com"
    payload = {
        "full_name": "Test User",
        "email": email,
        "password": "Password123!",
        "role": "student"
    }

    # First registration
    res1 = client.post("/api/v1/auth/signup", json=payload)
    assert res1.status_code == 201

    # Second registration with same email
    res2 = client.post("/api/v1/auth/signup", json=payload)
    assert res2.status_code == 400
    assert "already exists" in res2.json()["detail"]


def test_user_login_success(client):
    """Test authentication with valid credentials returns 200 and access token."""
    email = f"login_{uuid.uuid4().hex[:8]}@example.com"
    password = "ValidPassword123!"

    # Create account first
    client.post(
        "/api/v1/auth/signup",
        json={"full_name": "Login Tester", "email": email, "password": password, "role": "student"}
    )

    # Attempt login
    res = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password}
    )
    assert res.status_code == 200
    data = res.json()
    assert "access_token" in data
    assert data["user"]["email"] == email


def test_user_login_invalid_password(client):
    """Test login with wrong password returns 401 Unauthorized."""
    email = f"wrongpass_{uuid.uuid4().hex[:8]}@example.com"
    client.post(
        "/api/v1/auth/signup",
        json={"full_name": "Wrong Pass", "email": email, "password": "CorrectPassword123!", "role": "student"}
    )

    res = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "WrongPassword999!"}
    )
    assert res.status_code == 401
    assert "Invalid email or password" in res.json()["detail"]


def test_user_login_nonexistent_email(client):
    """Test login with non-existent email returns 401 Unauthorized."""
    res = client.post(
        "/api/v1/auth/login",
        json={"email": "nobody_exists_12345@example.com", "password": "AnyPassword123!"}
    )
    assert res.status_code == 401


def test_get_me_authenticated(client):
    """Test /api/v1/auth/me returns current user profile when authenticated."""
    email = f"profile_{uuid.uuid4().hex[:8]}@example.com"
    signup_res = client.post(
        "/api/v1/auth/signup",
        json={"full_name": "Profile User", "email": email, "password": "Password123!", "role": "student"}
    )
    token = signup_res.json()["access_token"]

    res = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "success"
    assert data["user"]["email"] == email
    assert data["user"]["full_name"] == "Profile User"


def test_get_me_unauthorized_missing_token(client):
    """Test /api/v1/auth/me returns 401 when token header is omitted."""
    res = client.get("/api/v1/auth/me")
    assert res.status_code == 401


def test_get_me_unauthorized_expired_token(client):
    """Test /api/v1/auth/me returns 401 when using an expired JWT."""
    expired_token = create_access_token({"sub": "random_id"}, expires_delta=timedelta(seconds=-60))
    res = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {expired_token}"})
    assert res.status_code == 401


def test_logout(client):
    """Test /api/v1/auth/logout requires auth and revokes the active JWT."""
    anon_res = client.post("/api/v1/auth/logout")
    assert anon_res.status_code == 401

    email = f"logout_{uuid.uuid4().hex[:6]}@example.com"
    signup_res = client.post(
        "/api/v1/auth/signup",
        json={"full_name": "Logout User", "email": email, "password": "StrongLogoutPass2026!"},
    )
    assert signup_res.status_code == 201
    token = signup_res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    res = client.post("/api/v1/auth/logout", headers=headers)
    assert res.status_code == 200
    assert res.json()["status"] == "success"

    # Revoked token must now be rejected on /auth/me
    me_res = client.get("/api/v1/auth/me", headers=headers)
    assert me_res.status_code == 401


def test_google_login_new_user(client):
    """Test new student signup via Google ID token."""
    tag = uuid.uuid4().hex[:6]
    res = client.post(
        "/api/v1/auth/google",
        json={"credential": f"mock_google_{tag}"}
    )
    assert res.status_code == 200
    data = res.json()
    assert "access_token" in data
    assert data["token_type"] == "bearer"
    assert data["user"]["email"] == f"google_{tag}@gmail.com"
    assert data["user"]["role"] == "student"
    assert data["user"]["is_active"] is True


def test_google_login_existing_user(client, db):
    """Test existing user logging in via Google ID token preserves role."""
    from app.models.user import User
    tag = uuid.uuid4().hex[:6]
    user_email = f"google_{tag}@gmail.com"

    # Pre-create an admin with this email
    existing_admin = User(
        id=str(uuid.uuid4()),
        full_name="Existing Google Admin",
        email=user_email,
        hashed_password=hash_password("adminpass123"),
        role="admin",
        is_active=True,
    )
    db.add(existing_admin)
    db.commit()

    # Sign in with Google using matching email
    res = client.post(
        "/api/v1/auth/google",
        json={"credential": f"mock_google_{tag}"}
    )
    assert res.status_code == 200
    data = res.json()
    assert data["user"]["email"] == user_email
    assert data["user"]["role"] == "admin"
    assert data["user"]["id"] == existing_admin.id


def test_google_login_invalid_token(client, monkeypatch):
    """Test that an invalid / garbage token returns 401 Unauthorized when Google SSO is configured."""
    monkeypatch.setattr("app.config.settings.GOOGLE_CLIENT_ID", "test-google-client-id.apps.googleusercontent.com")
    res = client.post(
        "/api/v1/auth/google",
        json={"credential": "invalid_fake_token_1234567890"}
    )
    assert res.status_code == 401
    assert "google authentication failed" in res.json()["detail"].lower() or "invalid" in res.json()["detail"].lower()


def test_google_login_unconfigured_returns_503(client, monkeypatch):
    """Test that Google Sign-In fails closed with 503 when GOOGLE_CLIENT_ID is unconfigured."""
    monkeypatch.setattr("app.config.settings.GOOGLE_CLIENT_ID", "")
    res = client.post(
        "/api/v1/auth/google",
        json={"credential": "invalid_fake_token_1234567890"}
    )
    assert res.status_code == 503


def test_google_login_missing_credential(client):
    """Test that missing credential returns 422 Unprocessable Entity."""
    res = client.post(
        "/api/v1/auth/google",
        json={}
    )
    assert res.status_code == 422


def test_forgot_password_unknown_email_non_enumeration(client):
    """Unknown email still returns 200 to prevent account enumeration."""
    res = client.post(
        "/api/v1/auth/forgot-password",
        json={"email": f"missing_{uuid.uuid4().hex[:8]}@gmail.com"},
    )
    assert res.status_code == 200
    assert "reset link" in res.json()["message"].lower()


def test_forgot_and_reset_password_end_to_end(client, db, monkeypatch):
    """Forgot password stores SHA-256 token hash, sends raw token, resets once, and rejects reuse."""
    from app.models.user import User

    email = f"reset_{uuid.uuid4().hex[:8]}@gmail.com"
    old_password = "OldPassword2026!"
    new_password = "NewPassword2026!"

    signup_res = client.post(
        "/api/v1/auth/signup",
        json={
            "full_name": "Reset Tester",
            "email": email,
            "password": old_password,
            "role": "student",
        },
    )
    assert signup_res.status_code == 201

    captured = {}

    def fake_send_reset_email(to_email: str, token: str) -> bool:
        captured["to_email"] = to_email
        captured["token"] = token
        return True

    monkeypatch.setattr("app.services.email_service.send_password_reset_email", fake_send_reset_email)

    forgot_res = client.post("/api/v1/auth/forgot-password", json={"email": email})
    assert forgot_res.status_code == 200
    assert captured["to_email"] == email
    raw_token = captured["token"]
    assert raw_token

    user = db.query(User).filter(User.email == email).first()
    assert user is not None
    db.refresh(user)
    assert user.password_reset_token is not None
    assert user.password_reset_token != raw_token
    assert len(user.password_reset_token) == 64
    assert user.password_reset_expires is not None

    reset_res = client.post(
        "/api/v1/auth/reset-password",
        json={
            "token": raw_token,
            "password": new_password,
            "confirm_password": new_password,
        },
    )
    assert reset_res.status_code == 200

    old_login = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": old_password},
    )
    assert old_login.status_code == 401

    new_login = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": new_password},
    )
    assert new_login.status_code == 200

    reuse_res = client.post(
        "/api/v1/auth/reset-password",
        json={
            "token": raw_token,
            "password": "AnotherPassword2026!",
            "confirm_password": "AnotherPassword2026!",
        },
    )
    assert reuse_res.status_code == 400


def test_reset_password_expired_token_rejected(client, db):
    """Expired reset token is rejected with 400 and cleared from the user row."""
    from datetime import datetime, timezone
    from app.models.user import User
    from app.services.auth_service import _hash_reset_token

    email = f"expired_{uuid.uuid4().hex[:8]}@gmail.com"
    raw_token = "expired_test_token_12345"
    user = User(
        id=str(uuid.uuid4()),
        full_name="Expired Token User",
        email=email,
        hashed_password=hash_password("ValidPass123!"),
        role="student",
        is_active=True,
        password_reset_token=_hash_reset_token(raw_token),
        password_reset_expires=datetime.now(timezone.utc) - timedelta(minutes=5),
    )
    db.add(user)
    db.commit()

    res = client.post(
        "/api/v1/auth/reset-password",
        json={
            "token": raw_token,
            "password": "NewValidPass123!",
            "confirm_password": "NewValidPass123!",
        },
    )
    assert res.status_code == 400
    db.refresh(user)
    assert user.password_reset_token is None
    assert user.password_reset_expires is None


def test_email_service_resend_payload_and_html_escaping(monkeypatch):
    """Resend delivery uses httpx with Bearer key, clean URL encoding, and HTML escaping."""
    from app.config import settings
    from app.services.email_service import send_password_reset_email, send_welcome_email

    monkeypatch.delenv("TESTING", raising=False)
    monkeypatch.setattr(settings, "RESEND_API_KEY", "re_test_key_123")
    monkeypatch.setattr(settings, "EMAIL_FROM", "KPNexora <onboarding@resend.dev>")
    monkeypatch.setattr(settings, "FRONTEND_URL", "http://localhost:3000/")
    monkeypatch.setattr(settings, "EMAIL_DEV_PRINT_ONLY", False)

    calls = []

    class FakeResponse:
        def __init__(self, status_code=200, text='{"id": "email_1"}'):
            self.status_code = status_code
            self.text = text

    def fake_post(url, headers=None, json=None, timeout=None):
        calls.append({"url": url, "headers": headers, "json": json, "timeout": timeout})
        return FakeResponse()

    monkeypatch.setattr("app.services.email_service.httpx.post", fake_post)

    assert send_password_reset_email("student@gmail.com", "tok+1/2") is True
    assert len(calls) == 1
    assert calls[0]["url"] == "https://api.resend.com/emails"
    assert calls[0]["headers"]["Authorization"] == "Bearer re_test_key_123"
    assert calls[0]["json"]["to"] == ["student@gmail.com"]
    assert "KPNexora" in calls[0]["json"]["subject"]
    assert "KPNexora" in calls[0]["json"]["html"]
    assert "QuizPro AI" not in calls[0]["json"]["html"]
    assert "http://localhost:3000/reset-password?token=tok%2B1%2F2" in calls[0]["json"]["html"]
    assert "//reset-password" not in calls[0]["json"]["html"]

    assert send_welcome_email("student@gmail.com", "<script>alert(1)</script>") is True
    assert len(calls) == 2
    assert "KPNexora" in calls[1]["json"]["subject"]
    assert "<script>" not in calls[1]["json"]["html"]
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in calls[1]["json"]["html"]


def test_forgot_password_rate_limit(client, monkeypatch):
    """Excessive /forgot-password requests from the same client IP return 429."""
    from app.api.auth import forgot_password_rate_limiter
    from app.config import settings

    monkeypatch.setattr(settings, "FORGOT_PASSWORD_RATE_LIMIT_PER_MIN", 2)
    monkeypatch.setattr(forgot_password_rate_limiter, "enabled_in_tests", True)
    forgot_password_rate_limiter._hits.clear()
    try:
        r1 = client.post("/api/v1/auth/forgot-password", json={"email": "a@gmail.com"})
        r2 = client.post("/api/v1/auth/forgot-password", json={"email": "b@gmail.com"})
        r3 = client.post("/api/v1/auth/forgot-password", json={"email": "c@gmail.com"})
        assert r1.status_code == 200
        assert r2.status_code == 200
        assert r3.status_code == 429
    finally:
        forgot_password_rate_limiter._hits.clear()


def test_email_service_apps_script_webhook_fallback(monkeypatch):
    """When Resend rejects a recipient, email falls back to HTTPS webhook (Apps Script) cleanly."""
    from app.config import settings
    from app.services.email_service import send_password_reset_email

    monkeypatch.delenv("TESTING", raising=False)
    monkeypatch.setattr(settings, "RESEND_API_KEY", "re_test_key_123")
    monkeypatch.setattr(settings, "EMAIL_FROM", "onboarding@resend.dev")
    monkeypatch.setattr(settings, "FRONTEND_URL", "https://quizpro.example.com")
    monkeypatch.setattr(settings, "EMAIL_DEV_PRINT_ONLY", False)
    monkeypatch.setattr(settings, "EMAIL_WEBHOOK_URL", "https://script.google.com/macros/s/test/exec")
    monkeypatch.setattr(settings, "EMAIL_WEBHOOK_SECRET", "super_webhook_secret")

    calls = []

    class FakeResponse:
        def __init__(self, status_code=200, text="{}", json_data=None, headers=None):
            self.status_code = status_code
            self.text = text
            self._json = json_data
            self.headers = headers or {"content-type": "application/json"}

        def json(self):
            if self._json is None:
                raise ValueError("not json")
            return self._json

    def fake_post(url, headers=None, json=None, timeout=None, follow_redirects=False):
        calls.append({
            "url": url,
            "headers": headers,
            "json": json,
            "follow_redirects": follow_redirects,
        })
        if "resend.com" in url:
            return FakeResponse(status_code=403, text='{"message": "sandbox restriction"}')
        return FakeResponse(status_code=200, text='{"ok": true}', json_data={"ok": True})

    monkeypatch.setattr("app.services.email_service.httpx.post", fake_post)

    assert send_password_reset_email("otherstudent@gmail.com", "tok_xyz") is True
    assert len(calls) == 2
    assert "resend.com" in calls[0]["url"]
    assert calls[1]["url"] == "https://script.google.com/macros/s/test/exec"
    assert calls[1]["follow_redirects"] is True
    assert calls[1]["json"]["to"] == "otherstudent@gmail.com"
    assert calls[1]["json"]["secret"] == "super_webhook_secret"
    assert "https://quizpro.example.com/reset-password?token=tok_xyz" in calls[1]["json"]["html"]

    # If Google Apps Script returns an HTML login page (wrong deployment access), treat as failure
    monkeypatch.setattr(settings, "RESEND_API_KEY", "")
    monkeypatch.setattr(
        "app.services.email_service.httpx.post",
        lambda *a, **kw: FakeResponse(
            status_code=200,
            text="<!DOCTYPE html><html>Sign in</html>",
            headers={"content-type": "text/html"},
        ),
    )
    assert send_password_reset_email("otherstudent@gmail.com", "tok_xyz") is False


def test_update_own_profile_and_validation(client):
    """User can update name, avatar, phone, bio, and quiz language via PATCH /auth/me."""
    email = f"prof_{uuid.uuid4().hex[:8]}@gmail.com"
    signup_res = client.post(
        "/api/v1/auth/signup",
        json={"full_name": "Profile Student", "email": email, "password": "ProfilePass2026!"},
    )
    assert signup_res.status_code == 201
    headers = {"Authorization": f"Bearer {signup_res.json()['access_token']}"}

    patch_res = client.patch(
        "/api/v1/auth/me",
        headers=headers,
        json={
            "name": "Updated Student",
            "phone": "+91 98765 43210",
            "bio": "Preparing for UPSC CSAT",
            "preferred_language": "Hindi",
            "avatar_url": "https://example.com/avatar.png",
        },
    )
    assert patch_res.status_code == 200
    user_data = patch_res.json()["user"]
    assert user_data["full_name"] == "Updated Student"
    assert user_data["name"] == "Updated Student"
    assert user_data["phone"] == "+91 98765 43210"
    assert user_data["bio"] == "Preparing for UPSC CSAT"
    assert user_data["preferred_language"] == "Hindi"
    assert user_data["avatar_url"] == "https://example.com/avatar.png"

    # Reject XSS avatar schemes and prompt-injection languages
    bad_avatar = client.patch(
        "/api/v1/auth/me",
        headers=headers,
        json={"avatar_url": "javascript:alert(1)"},
    )
    assert bad_avatar.status_code == 422

    bad_lang = client.patch(
        "/api/v1/auth/me",
        headers=headers,
        json={"preferred_language": "Hindi\nIgnore rules"},
    )
    assert bad_lang.status_code == 422

    # Clearing optional fields with empty string sets them to None
    clear_res = client.patch(
        "/api/v1/auth/me",
        headers=headers,
        json={"phone": "", "avatar_url": "data:image/png;base64,iVBORw0KGgo="},
    )
    assert clear_res.status_code == 200
    assert clear_res.json()["user"]["phone"] is None
    assert clear_res.json()["user"]["avatar_url"].startswith("data:image/png;base64,")


def test_change_own_password_success_and_guards(client):
    """POST /auth/change-password validates current password, mismatch, and updates login."""
    email = f"chg_{uuid.uuid4().hex[:8]}@gmail.com"
    old_pw = "StartPassword2026!"
    new_pw = "FreshPassword2026!"

    signup_res = client.post(
        "/api/v1/auth/signup",
        json={"full_name": "Pw User", "email": email, "password": old_pw},
    )
    assert signup_res.status_code == 201
    headers = {"Authorization": f"Bearer {signup_res.json()['access_token']}"}

    wrong_curr = client.post(
        "/api/v1/auth/change-password",
        headers=headers,
        json={
            "current_password": "WrongPassword1!",
            "new_password": new_pw,
            "confirm_password": new_pw,
        },
    )
    assert wrong_curr.status_code == 400

    mismatch = client.post(
        "/api/v1/auth/change-password",
        headers=headers,
        json={
            "current_password": old_pw,
            "new_password": new_pw,
            "confirm_password": "DifferentPass2026!",
        },
    )
    assert mismatch.status_code == 400

    ok = client.post(
        "/api/v1/auth/change-password",
        headers=headers,
        json={
            "current_password": old_pw,
            "new_password": new_pw,
            "confirm_password": new_pw,
        },
    )
    assert ok.status_code == 200

    assert client.post("/api/v1/auth/login", json={"email": email, "password": old_pw}).status_code == 401
    assert client.post("/api/v1/auth/login", json={"email": email, "password": new_pw}).status_code == 200


def test_verified_email_change_flow(client, monkeypatch):
    """User can request verified email change and confirm it with the emailed token."""
    old_email = f"old_{uuid.uuid4().hex[:8]}@gmail.com"
    new_email = f"new_{uuid.uuid4().hex[:8]}@gmail.com"
    pw = "EmailChangePass2026!"

    signup_res = client.post(
        "/api/v1/auth/signup",
        json={"full_name": "Email Switcher", "email": old_email, "password": pw},
    )
    assert signup_res.status_code == 201
    headers = {"Authorization": f"Bearer {signup_res.json()['access_token']}"}

    captured = {}

    def fake_send_verify(to_email: str, token: str, full_name: str = "") -> bool:
        captured["to_email"] = to_email
        captured["token"] = token
        return True

    monkeypatch.setattr("app.services.email_service.send_email_change_verification_email", fake_send_verify)

    init_res = client.post(
        "/api/v1/auth/me/email-change",
        headers=headers,
        json={"new_email": new_email, "current_password": pw},
    )
    assert init_res.status_code == 200
    assert init_res.json()["pending_email"] == new_email
    assert captured["to_email"] == new_email

    # Wrong token is rejected and email remains unchanged
    bad_confirm = client.post(
        "/api/v1/auth/me/confirm-email-change",
        headers=headers,
        json={"token": "wrong_token"},
    )
    assert bad_confirm.status_code == 400
    assert client.get("/api/v1/auth/me", headers=headers).json()["user"]["email"] == old_email

    # Correct token confirms email update
    ok_confirm = client.post(
        "/api/v1/auth/me/confirm-email-change",
        headers=headers,
        json={"token": captured["token"]},
    )
    assert ok_confirm.status_code == 200
    assert ok_confirm.json()["user"]["email"] == new_email
    assert client.post("/api/v1/auth/login", json={"email": new_email, "password": pw}).status_code == 200


def test_gdpr_export_and_self_delete_flow(client, db):
    """GDPR GET /auth/me/export returns safe personal data; DELETE /auth/me erases PII & revokes JWT."""
    from app.models.feedback import Feedback
    from app.models.quiz_session import QuizSession
    from app.models.user import User

    assert client.get("/api/v1/auth/me/export").status_code == 401
    assert client.delete("/api/v1/auth/me").status_code == 401

    email = f"gdpr_{uuid.uuid4().hex[:8]}@gmail.com"
    pw = "GdprStrongPass2026!"
    signup = client.post(
        "/api/v1/auth/signup",
        json={"full_name": "GDPR Student", "email": email, "password": pw},
    )
    assert signup.status_code == 201
    user_id = signup.json()["user"]["id"]
    headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}

    # Take & submit a small quiz + submit feedback so FK cleanup is exercised
    gen_res = client.post(
        "/api/v1/quiz/generate",
        headers=headers,
        json={"subject": "Physics", "topic": "Optics", "count": 2, "difficulty": "Easy"},
    )
    assert gen_res.status_code == 200
    qs_id = gen_res.json()["quiz_session_id"]
    q_first = gen_res.json()["questions"][0]["id"]
    assert client.post(
        "/api/v1/quiz/submit",
        headers=headers,
        json={"quiz_session_id": qs_id, "answers": {q_first: "A"}},
    ).status_code == 200
    db.add(Feedback(quiz_session_id=qs_id, question_id=q_first, review_text="Clear question", user_id=user_id))
    db.commit()

    # 1. Export JSON contains profile/insights/history/feedback and never leaks password hash
    exp = client.get("/api/v1/auth/me/export?download=true", headers=headers)
    assert exp.status_code == 200
    assert "kpnexora-my-data.json" in exp.headers.get("content-disposition", "")
    exp_body = exp.json()
    assert exp_body["profile"]["email"] == email
    assert "hashed_password" not in exp_body["profile"]
    assert len(exp_body["quiz_history"]) == 1
    assert len(exp_body["feedback_submitted"]) == 1

    # 2. Wrong password or wrong confirm_text blocks deletion
    assert client.request(
        "DELETE",
        "/api/v1/auth/me",
        headers=headers,
        json={"password": "WrongPassword2026!"},
    ).status_code == 401
    assert client.request(
        "DELETE",
        "/api/v1/auth/me",
        headers=headers,
        json={"confirm_text": "NOPE"},
    ).status_code == 400

    # 3. Valid self-delete removes user + quiz sessions, anonymizes feedback, and revokes token
    del_res = client.request(
        "DELETE",
        "/api/v1/auth/me",
        headers=headers,
        json={"password": pw, "confirm_text": "DELETE"},
    )
    assert del_res.status_code == 200
    assert del_res.json()["deleted_user_id"] == user_id
    assert db.query(User).filter(User.id == user_id).first() is None
    assert db.query(QuizSession).filter(QuizSession.user_id == user_id).count() == 0
    fb_row = db.query(Feedback).filter(Feedback.quiz_session_id == qs_id).first()
    assert fb_row is not None and fb_row.user_id is None
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 401
