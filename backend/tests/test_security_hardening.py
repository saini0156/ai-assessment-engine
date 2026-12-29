import uuid

from app.models.user import User
from app.services.auth_service import seed_default_users


def test_signup_cannot_escalate_to_admin(client):
    """Public /auth/signup always provisions 'student' even when client sends role='admin'."""
    email = f"attacker_{uuid.uuid4().hex[:8]}@example.com"
    res = client.post(
        "/api/v1/auth/signup",
        json={
            "full_name": "Self Declared Admin",
            "email": email,
            "password": "StrongPassword123!",
            "role": "admin",
        },
    )
    assert res.status_code == 201
    data = res.json()
    assert data["user"]["role"] == "student"

    token = data["access_token"]
    admin_res = client.get(
        "/api/v1/admin/users",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert admin_res.status_code == 403


def test_mock_google_token_blocked_outside_testing(client, monkeypatch):
    """mock_google_* credentials must be rejected with 401 when TESTING is disabled."""
    monkeypatch.setenv("TESTING", "0")
    monkeypatch.setattr("app.config.settings.GOOGLE_CLIENT_ID", "test-google-client-id.apps.googleusercontent.com")
    res = client.post(
        "/api/v1/auth/google",
        json={"credential": "mock_google_attacker"},
    )
    assert res.status_code == 401


def test_seed_default_users_requires_opt_in_in_production(db, monkeypatch):
    """Default admin@quizpro.ai / admin123 must not be seeded unless TESTING or SEED_DEFAULT_USERS=true."""
    db.query(User).filter(User.email.in_(["admin@quizpro.ai", "student@quizpro.ai"])).delete()
    db.commit()

    monkeypatch.setenv("TESTING", "0")
    monkeypatch.delenv("SEED_DEFAULT_USERS", raising=False)
    seed_default_users(db)

    assert db.query(User).filter(User.email == "admin@quizpro.ai").first() is None
    assert db.query(User).filter(User.email == "student@quizpro.ai").first() is None

    monkeypatch.setenv("SEED_DEFAULT_USERS", "true")
    seed_default_users(db)

    seeded_admin = db.query(User).filter(User.email == "admin@quizpro.ai").first()
    assert seeded_admin is not None
    assert seeded_admin.role == "admin"


def test_legacy_extract_topics_route_unmounted(client):
    """Legacy unauthenticated /api/v1/extract-topics route must not be exposed."""
    res = client.post("/api/v1/extract-topics")
    assert res.status_code == 404
