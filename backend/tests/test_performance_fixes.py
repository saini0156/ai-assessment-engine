import uuid
from unittest.mock import patch

from app.models.schemas import InternalQuestion, InternalQuizSession
from app.models.user import User
from app.services.auth_service import hash_password
from app.services.db_service import (
    _SUBJECTS_CACHE,
    _NOTES_CACHE,
    db_service,
    get_correct_answer_counts,
    invalidate_curriculum_cache,
)
from app.services.leaderboard_service import leaderboard_service


def test_bulk_persist_quiz_session_submission_and_batched_history(db):
    uid = f"perf-user-{uuid.uuid4().hex[:8]}"
    user = User(
        id=uid,
        full_name="Perf Tester",
        email=f"{uid}@example.com",
        hashed_password=hash_password("pass123"),
        role="student",
        is_active=True,
    )
    db.add(user)
    db.commit()

    questions = {
        f"q_{i}": InternalQuestion(
            id=f"q_{i}",
            question=f"Sample question {i}?",
            options={"A": "Ans A", "B": "Ans B", "C": "Ans C", "D": "Ans D"},
            correct_option="A" if i % 2 == 1 else "B",
            explanation=f"Explanation {i}",
        )
        for i in range(1, 11)
    }
    session_id = f"quiz_{uuid.uuid4().hex[:10]}"
    internal = InternalQuizSession(
        quiz_session_id=session_id,
        subject="Perf Subject",
        topic="Perf Topic",
        difficulty="Medium",
        questions=questions,
    )

    saved_id = db_service.persist_quiz_session(internal, difficulty="Medium", user_id=uid)
    assert saved_id == session_id

    reconstructed = db_service.get_internal_session(session_id)
    assert reconstructed is not None
    assert len(reconstructed.questions) == 10
    assert reconstructed.questions["q_1"].correct_option == "A"

    # Submit 8 correct answers out of 10
    answers = {f"q_{i}": ("A" if i % 2 == 1 else "B") for i in range(1, 9)}
    answers["q_9"] = "D"
    answers["q_10"] = "D"
    ok = db_service.persist_quiz_submission(
        quiz_session_id=session_id,
        score_percentage=80.0,
        answers=answers,
        user_id=uid,
    )
    assert ok is True

    counts_map = get_correct_answer_counts(db, [session_id])
    assert counts_map[session_id] == 8

    history = db_service.get_user_quiz_history(user_id=uid)
    assert len(history) == 1
    assert history[0]["correct_count"] == 8
    assert history[0]["total_questions"] == 10
    assert history[0]["score_percentage"] == 80.0

    lb = leaderboard_service.get_global_leaderboard(period="all", current_user=user)
    me_row = lb.me
    assert me_row is not None
    assert me_row.points == 16  # 8 correct * weight 2 (Medium)


def test_ttl_cache_and_invalidation(monkeypatch):
    monkeypatch.setenv("TESTING", "0")
    invalidate_curriculum_cache()
    _SUBJECTS_CACHE.set("all_subjects", [{"id": "s1", "name": "Cached Subject", "topics": []}])
    assert _SUBJECTS_CACHE.get("all_subjects") is not None

    _NOTES_CACHE.set(("s", "t"), "cached notes")
    assert _NOTES_CACHE.get(("s", "t")) == "cached notes"

    invalidate_curriculum_cache()
    assert _SUBJECTS_CACHE.get("all_subjects") is None
    assert _NOTES_CACHE.get(("s", "t")) is None


def test_health_and_root_support_get_and_head(client):
    for path in ("/", "/health"):
        r_get = client.get(path)
        assert r_get.status_code == 200
        r_head = client.head(path)
        assert r_head.status_code == 200

    assert client.get("/health").json() == {"status": "healthy"}
