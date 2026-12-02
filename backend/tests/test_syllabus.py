import io
import uuid
import pytest

from app.models.user import User
from app.services.auth_service import create_access_token, hash_password


def _make_auth_header(db, role: str) -> dict:
    user = User(
        id=str(uuid.uuid4()),
        full_name=f"Syllabus {role.title()}",
        email=f"syllabus_{role}_{uuid.uuid4().hex[:6]}@example.com",
        hashed_password=hash_password("pass12345"),
        role=role,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token({"sub": user.id, "email": user.email, "role": user.role})
    return {"Authorization": f"Bearer {token}"}


def test_upload_syllabus_requires_admin(client, db):
    """Unauthenticated upload returns 401 and student upload returns 403."""
    files = {"file": ("syllabus.txt", io.BytesIO(b"Unit 1: Basics"), "text/plain")}
    data = {"subject": "Physics"}

    res_unauth = client.post("/api/v1/syllabus/upload-pdf", data=data, files=files)
    assert res_unauth.status_code == 401

    student_headers = _make_auth_header(db, "student")
    files_student = {"file": ("syllabus.txt", io.BytesIO(b"Unit 1: Basics"), "text/plain")}
    res_student = client.post("/api/v1/syllabus/upload-pdf", headers=student_headers, data=data, files=files_student)
    assert res_student.status_code == 403


def test_upload_syllabus_success(client, db):
    """Test valid syllabus upload by admin returns 200 with extracted topics."""
    admin_headers = _make_auth_header(db, "admin")
    file_content = b"Unit 1: Classical Mechanics\nNewton's Laws of Motion\nUnit 2: Thermodynamics\nHeat and Temperature"
    files = {
        "file": ("syllabus.txt", io.BytesIO(file_content), "text/plain")
    }
    data = {
        "subject": "Physics"
    }

    res = client.post("/api/v1/syllabus/upload-pdf", headers=admin_headers, data=data, files=files)
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "success"
    assert body["subject"] == "Physics"
    assert len(body["extracted_topics"]) > 0


def test_upload_syllabus_file_too_large(client, db):
    """Test file larger than 10MB returns 413 Request Entity Too Large."""
    admin_headers = _make_auth_header(db, "admin")
    oversized_content = b"0" * (10 * 1024 * 1024 + 1024)
    files = {
        "file": ("large_syllabus.txt", io.BytesIO(oversized_content), "text/plain")
    }
    data = {
        "subject": "Mathematics"
    }

    res = client.post("/api/v1/syllabus/upload-pdf", headers=admin_headers, data=data, files=files)
    assert res.status_code == 413
    assert "File too large" in res.json()["detail"]


def test_upload_syllabus_invalid_extension(client, db):
    """Test uploading unsupported file format returns 400 Bad Request."""
    admin_headers = _make_auth_header(db, "admin")
    files = {
        "file": ("malicious.exe", io.BytesIO(b"binary"), "application/octet-stream")
    }
    data = {
        "subject": "Computer Science"
    }

    res = client.post("/api/v1/syllabus/upload-pdf", headers=admin_headers, data=data, files=files)
    assert res.status_code == 400
    assert "Only PDF and text files are supported" in res.json()["detail"]


def test_get_subjects_endpoint(client):
    """Test Screen 2 endpoint GET /api/v1/syllabus/subjects returns list."""
    res = client.get("/api/v1/syllabus/subjects")
    assert res.status_code == 200
    assert isinstance(res.json(), list)
