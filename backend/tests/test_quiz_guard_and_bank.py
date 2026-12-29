import uuid
from unittest.mock import patch

from app.models.question import Question
from app.models.quiz_answer import QuizAnswer
from app.models.quiz_session import QuizSession
from app.models.quiz_session_question import QuizSessionQuestion
from app.models.schemas import InternalQuestion
from app.models.subject import Subject
from app.models.topic import Topic
from app.models.user import User
from app.services.auth_service import create_access_token, hash_password
from app.services.db_service import db_service
from app.services.llm_service import llm_service


def _make_user(db, name="Student One", role="student"):
    uid = str(uuid.uuid4())
    user = User(
        id=uid,
        full_name=name,
        email=f"u_{uid[:8]}@example.com",
        hashed_password=hash_password("pass123"),
        role=role,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _auth_header(user):
    token = create_access_token({"sub": user.id, "email": user.email, "role": user.role})
    return {"Authorization": f"Bearer {token}"}


def _seed_bank_questions(db, owner_id: str, subject_name: str, topic_name: str, count: int = 10, hindi: bool = False):
    subj = db.query(Subject).filter_by(name=subject_name).first()
    if not subj:
        subj = Subject(
            id=str(uuid.uuid4()),
            name=subject_name,
            description="Test subject",
            created_by=owner_id,
            is_published=True,
        )
        db.add(subj)
        db.flush()

    topic = db.query(Topic).filter_by(subject_id=subj.id, name=topic_name).first()
    if not topic:
        topic = Topic(
            id=str(uuid.uuid4()),
            subject_id=subj.id,
            name=topic_name,
            summary="Test topic",
            subtopics=[],
            source_type="manual",
            is_approved=True,
        )
        db.add(topic)
        db.flush()

    rows = []
    for i in range(1, count + 1):
        prefix = "भचक्र प्रश्न" if hindi else "Bank Question"
        rows.append(
            Question(
                id=str(uuid.uuid4()),
                subject_id=subj.id,
                topic_id=topic.id,
                question_text=f"{prefix} #{i} about {topic_name}?",
                options={"A": f"Opt A{i}", "B": f"Opt B{i}", "C": f"Opt C{i}", "D": f"Opt D{i}"},
                correct_option="A",
                explanation=f"Explanation for {i}",
                difficulty="medium",
                question_type="conceptual",
                source_type="ai_generated",
                status="approved",
                is_active=True,
            )
        )
    db.add_all(rows)
    db.commit()
    return subj, topic


def test_duplicate_submit_blocked_and_cross_user_forbidden(client, db):
    user_a = _make_user(db, "Student A")
    user_b = _make_user(db, "Student B")
    _seed_bank_questions(db, user_a.id, f"SubGuard_{uuid.uuid4().hex[:6]}", "GuardTopic", count=4)
    subj = db.query(Subject).filter(Subject.created_by == user_a.id).first()

    gen_resp = client.post(
        "/api/v1/quiz/generate",
        headers=_auth_header(user_a),
        json={"subject": subj.name, "topic": "GuardTopic", "count": 4, "difficulty": "Medium"},
    )
    assert gen_resp.status_code == 200
    session_id = gen_resp.json()["quiz_session_id"]

    # User B cannot submit User A's session
    cross_resp = client.post(
        "/api/v1/quiz/submit",
        headers=_auth_header(user_b),
        json={"quiz_session_id": session_id, "answers": {"q_1": "A"}},
    )
    assert cross_resp.status_code == 403

    # User A submits once -> 200 OK
    sub1 = client.post(
        "/api/v1/quiz/submit",
        headers=_auth_header(user_a),
        json={"quiz_session_id": session_id, "answers": {"q_1": "A", "q_2": "B"}},
    )
    assert sub1.status_code == 200
    first_score = sub1.json()["score_percentage"]

    ans_count_before = (
        db.query(QuizAnswer)
        .join(QuizSessionQuestion, QuizAnswer.session_question_id == QuizSessionQuestion.id)
        .filter(QuizSessionQuestion.session_id == session_id)
        .count()
    )
    assert ans_count_before == 4

    # User A tries to re-submit same session -> 409 Conflict, no duplicate answers
    sub2 = client.post(
        "/api/v1/quiz/submit",
        headers=_auth_header(user_a),
        json={"quiz_session_id": session_id, "answers": {"q_1": "C"}},
    )
    assert sub2.status_code == 409

    # Atomic DB layer also rejects duplicate persist_quiz_submission
    assert db_service.persist_quiz_submission(session_id, 100.0, {"q_1": "A"}, user_id=user_a.id) is False

    db.expire_all()
    qs = db.query(QuizSession).filter_by(id=session_id).first()
    assert qs.score_percentage == first_score
    ans_count_after = (
        db.query(QuizAnswer)
        .join(QuizSessionQuestion, QuizAnswer.session_question_id == QuizSessionQuestion.id)
        .filter(QuizSessionQuestion.session_id == session_id)
        .count()
    )
    assert ans_count_after == 4


def test_smart_question_bank_per_user_unseen_no_duplication(client, db):
    user_1 = _make_user(db, "Bank Student 1")
    user_2 = _make_user(db, "Bank Student 2")
    subj_name = f"SmartBankSub_{uuid.uuid4().hex[:6]}"
    topic_name = "Binary Trees"
    subj, _ = _seed_bank_questions(db, user_1.id, subj_name, topic_name, count=10)

    initial_q_count = db.query(Question).filter_by(subject_id=subj.id).count()
    assert initial_q_count == 10

    def _fail_if_ai_called(*args, **kwargs):
        raise AssertionError("AI should NOT be called when unseen bank questions satisfy count!")

    # 1. User 1 takes first 5-question quiz -> 0 AI calls, 5 distinct questions, 0 new Question rows
    with patch.object(llm_service, "_generate_chunk", side_effect=_fail_if_ai_called):
        r1 = client.post(
            "/api/v1/quiz/generate",
            headers=_auth_header(user_1),
            json={"subject": subj_name, "topic": topic_name, "count": 5, "difficulty": "Medium"},
        )
    assert r1.status_code == 200
    qs_1 = {q["question"] for q in r1.json()["questions"]}
    assert len(qs_1) == 5
    assert db.query(Question).filter_by(subject_id=subj.id).count() == 10

    # 2. User 1 takes second 5-question quiz -> gets OTHER 5 unseen questions, still 0 AI calls!
    with patch.object(llm_service, "_generate_chunk", side_effect=_fail_if_ai_called):
        r2 = client.post(
            "/api/v1/quiz/generate",
            headers=_auth_header(user_1),
            json={"subject": subj_name, "topic": topic_name, "count": 5, "difficulty": "Medium"},
        )
    assert r2.status_code == 200
    qs_2 = {q["question"] for q in r2.json()["questions"]}
    assert len(qs_2) == 5
    assert qs_1.isdisjoint(qs_2)
    assert db.query(Question).filter_by(subject_id=subj.id).count() == 10

    # 3. User 2 takes 5-question quiz -> User 2 has seen 0, so gets bank instantly with 0 AI calls!
    with patch.object(llm_service, "_generate_chunk", side_effect=_fail_if_ai_called):
        r_u2 = client.post(
            "/api/v1/quiz/generate",
            headers=_auth_header(user_2),
            json={"subject": subj_name, "topic": topic_name, "count": 5, "difficulty": "Medium"},
        )
    assert r_u2.status_code == 200
    assert len(r_u2.json()["questions"]) == 5

    # 4. User 1 has exhausted all 10 bank questions -> third quiz generates fresh via AI cleanly
    fresh_ai_batch = [
        InternalQuestion(
            id=f"ai_{i}",
            question=f"Fresh AI Binary Tree Question #{i}?",
            options={"A": "A1", "B": "B1", "C": "C1", "D": "D1"},
            correct_option="C",
            explanation="Fresh AI explanation",
        )
        for i in range(1, 6)
    ]
    with patch.object(llm_service, "_generate_chunk", return_value=fresh_ai_batch) as mock_chunk:
        r3 = client.post(
            "/api/v1/quiz/generate",
            headers=_auth_header(user_1),
            json={"subject": subj_name, "topic": topic_name, "count": 5, "difficulty": "Medium"},
        )
    assert r3.status_code == 200
    mock_chunk.assert_called_once()
    qs_3 = {q["question"] for q in r3.json()["questions"]}
    assert qs_3.isdisjoint(qs_1 | qs_2)
    # 5 newly generated AI questions saved to bank for future students
    assert db.query(Question).filter_by(subject_id=subj.id).count() == 15

    # 5. User 2 explicitly sets fresh=True -> bypasses bank and uses AI
    with patch.object(llm_service, "_generate_chunk", return_value=fresh_ai_batch) as mock_fresh:
        r_fresh = client.post(
            "/api/v1/quiz/generate",
            headers=_auth_header(user_2),
            json={"subject": subj_name, "topic": topic_name, "count": 5, "difficulty": "Medium", "fresh": True},
        )
    assert r_fresh.status_code == 200
    mock_fresh.assert_called_once()


def test_bank_language_filtering(db):
    user = _make_user(db, "Lang Filter User")
    subj_name = f"LangBank_{uuid.uuid4().hex[:6]}"
    topic_name = "MixTopic"
    _seed_bank_questions(db, user.id, subj_name, topic_name, count=3, hindi=True)
    _seed_bank_questions(db, user.id, subj_name, topic_name, count=3, hindi=False)

    hindi_qs = db_service.get_bank_questions(subj_name, topic_name, "Medium", limit=10, user_id=user.id, language="Hindi")
    assert len(hindi_qs) == 3
    assert all("भचक्र" in q.question for q in hindi_qs)

    eng_qs = db_service.get_bank_questions(subj_name, topic_name, "Medium", limit=10, user_id=user.id, language="English")
    assert len(eng_qs) == 3
    assert all("Bank Question" in q.question for q in eng_qs)

    other_qs = db_service.get_bank_questions(subj_name, topic_name, "Medium", limit=10, user_id=user.id, language="Spanish")
    assert other_qs == []


def test_mock_hindi_pool_scoped_by_subject():
    from app.services.mock_data import MockAIEngine

    for subj, topic in [
        ("General Astrology and Reading Panchang", "ज्योतिष शास्त्र का वर्गीकरण और त्रिस्कंध"),
        ("Astro Maths", "सूर्य सिद्धांत"),
        ("Mathematics", "द्विघात समीकरण"),
    ]:
        pool = MockAIEngine.get_pool(subj, topic)
        assert len(pool) >= 5
        joined = " ".join(q["question"] for q in pool)
        assert "द्विघात समीकरण ax^2" not in joined
        assert "ओम का नियम" not in joined
        assert "समतल दर्पण" not in joined
        assert topic in joined


def test_get_quiz_results_history_and_guards(client, db):
    from app.services.session_store import session_store

    owner = _make_user(db, "History Owner")
    other_user = _make_user(db, "Other Student")
    subj_name = f"ResultsSub_{uuid.uuid4().hex[:6]}"
    _seed_bank_questions(db, owner.id, subj_name, "HistoryTopic", count=4)

    gen_resp = client.post(
        "/api/v1/quiz/generate",
        headers=_auth_header(owner),
        json={"subject": subj_name, "topic": "HistoryTopic", "count": 4, "difficulty": "Medium"},
    )
    assert gen_resp.status_code == 200
    session_id = gen_resp.json()["quiz_session_id"]

    # 1. Unauthenticated -> 401
    assert client.get(f"/api/v1/quiz/{session_id}/results").status_code == 401

    # 2. Non-existent session -> 404
    assert client.get("/api/v1/quiz/quiz_missing_9999/results", headers=_auth_header(owner)).status_code == 404

    # 3. Cross-user on unsubmitted session -> 403
    assert client.get(f"/api/v1/quiz/{session_id}/results", headers=_auth_header(other_user)).status_code == 403

    # 4. Unsubmitted session for owner -> 409
    unsub_resp = client.get(f"/api/v1/quiz/{session_id}/results", headers=_auth_header(owner))
    assert unsub_resp.status_code == 409

    # 5. Submit partial answers (q_1, q_2 answered; q_3, q_4 unanswered)
    submit_resp = client.post(
        "/api/v1/quiz/submit",
        headers=_auth_header(owner),
        json={"quiz_session_id": session_id, "answers": {"q_1": "A", "q_2": "B"}},
    )
    assert submit_resp.status_code == 200
    submit_body = submit_resp.json()

    # Cross-user on submitted session -> 403
    assert client.get(f"/api/v1/quiz/{session_id}/results", headers=_auth_header(other_user)).status_code == 403

    # Clear in-memory session store to verify DB persistence across restarts
    session_store._sessions.clear()

    # 6. Owner fetches /results -> 200 OK matching submit response shape and my-history ID
    history_resp = client.get("/api/v1/quiz/my-history", headers=_auth_header(owner))
    assert history_resp.status_code == 200
    history_items = history_resp.json()
    assert len(history_items) == 1
    history_id = history_items[0]["quiz_session_id"]
    assert history_id == session_id

    res_resp = client.get(f"/api/v1/quiz/{history_id}/results", headers=_auth_header(owner))
    assert res_resp.status_code == 200
    res_body = res_resp.json()

    assert set(res_body.keys()) == {
        "quiz_session_id",
        "score_percentage",
        "correct_count",
        "total_questions",
        "ai_feedback",
        "reviews",
    }
    assert res_body["quiz_session_id"] == submit_body["quiz_session_id"]
    assert res_body["score_percentage"] == submit_body["score_percentage"]
    assert res_body["correct_count"] == submit_body["correct_count"]
    assert res_body["total_questions"] == 4
    assert res_body["ai_feedback"] == submit_body["ai_feedback"]
    assert len(res_body["reviews"]) == 4

    for rev, sub_rev in zip(res_body["reviews"], submit_body["reviews"]):
        assert rev["question_id"] == sub_rev["question_id"]
        assert rev["question"] == sub_rev["question"]
        assert set(rev["options"].keys()) == {"A", "B", "C", "D"}
        assert rev["selected_option"] == sub_rev["selected_option"]
        assert rev["selected_option_text"] == sub_rev["selected_option_text"]
        assert rev["correct_option"] == sub_rev["correct_option"]
        assert rev["correct_option_text"] == sub_rev["correct_option_text"]
        assert rev["is_correct"] == sub_rev["is_correct"]
        assert rev["explanation"] == sub_rev["explanation"]

    # Unanswered questions explicitly keep selected_option=None
    assert res_body["reviews"][2]["selected_option"] is None
    assert res_body["reviews"][2]["selected_option_text"] is None
    assert res_body["reviews"][2]["is_correct"] is False
    assert res_body["reviews"][3]["selected_option"] is None


def test_quiz_config_and_count_limits(client, db):
    """GET /quiz/config returns 30/45/60 presets; >60 or ai_question_count > count fails 422."""
    cfg_res = client.get("/api/v1/quiz/config")
    assert cfg_res.status_code == 200
    cfg = cfg_res.json()
    assert cfg["full_syllabus_counts"] == [30, 45, 60]
    assert cfg["max_questions"] == 60
    assert cfg["max_ai_questions"] == 60

    student = _make_user(db, "Limit Student")
    too_many = client.post(
        "/api/v1/quiz/generate",
        headers=_auth_header(student),
        json={"subject": "Math", "topic": "Algebra", "count": 61, "difficulty": "Medium"},
    )
    assert too_many.status_code == 422

    bad_ai_split = client.post(
        "/api/v1/quiz/generate",
        headers=_auth_header(student),
        json={
            "subject": "Math",
            "topic": "Algebra",
            "count": 30,
            "ai_question_count": 35,
            "difficulty": "Medium",
            "mode": "ai",
        },
    )
    assert bad_ai_split.status_code == 422


def test_full_syllabus_sharding_no_fake_topic_and_topic_breakdown(client, db):
    """Full Syllabus pulls across topics, never inserts fake 'Full Syllabus' topic, and returns topic_breakdown."""
    from app.models.quiz_session_topic import QuizSessionTopic
    from app.services.session_store import session_store

    student = _make_user(db, "Full Syllabus Student")
    subj_name = f"FullSubj_{uuid.uuid4().hex[:6]}"
    subj, _ = _seed_bank_questions(db, student.id, subj_name, "Algebra", count=5)
    _seed_bank_questions(db, student.id, subj_name, "Geometry", count=5)
    _seed_bank_questions(db, student.id, subj_name, "Calculus", count=5)

    gen_resp = client.post(
        "/api/v1/quiz/generate",
        headers=_auth_header(student),
        json={
            "subject": subj_name,
            "topic": "Full Syllabus",
            "is_full_syllabus": True,
            "count": 6,
            "difficulty": "Medium",
        },
    )
    assert gen_resp.status_code == 200
    gen_body = gen_resp.json()
    assert gen_body["is_full_syllabus"] is True
    assert gen_body["topic"] == "Full Syllabus"
    assert gen_body["total_questions"] == 6

    # Ensure NO synthetic 'Full Syllabus' row polluted topics table
    fake_topic = db.query(Topic).filter(Topic.subject_id == subj.id, Topic.name == "Full Syllabus").first()
    assert fake_topic is None

    qs_row = db.query(QuizSession).filter_by(id=gen_body["quiz_session_id"]).first()
    assert qs_row is not None
    assert qs_row.topic_id is None
    assert qs_row.preparation_mode == "full_syllabus"
    linked_topics = db.query(QuizSessionTopic).filter_by(session_id=gen_body["quiz_session_id"]).count()
    assert linked_topics == 3

    # Submit and verify topic_breakdown
    answers = {q["id"]: "A" for q in gen_body["questions"]}
    sub_resp = client.post(
        "/api/v1/quiz/submit",
        headers=_auth_header(student),
        json={"quiz_session_id": gen_body["quiz_session_id"], "answers": answers},
    )
    assert sub_resp.status_code == 200
    sub_body = sub_resp.json()
    assert sub_body["topic_breakdown"] is not None
    returned_topics = {row["topic"] for row in sub_body["topic_breakdown"]}
    assert returned_topics == {"Algebra", "Geometry", "Calculus"}

    # Verify DB-backed /results preserves topic_breakdown even after memory cache clear
    session_store._sessions.clear()
    res_resp = client.get(f"/api/v1/quiz/{gen_body['quiz_session_id']}/results", headers=_auth_header(student))
    assert res_resp.status_code == 200
    assert {row["topic"] for row in res_resp.json()["topic_breakdown"]} == {"Algebra", "Geometry", "Calculus"}


def test_ai_question_count_splits_bank_and_fresh_ai(client, db, monkeypatch):
    """Specifying ai_question_count in AI mode reserves exact fresh AI generation + fills rest from bank."""
    student = _make_user(db, "Split AI Student")
    subj_name = f"SplitSubj_{uuid.uuid4().hex[:6]}"
    _seed_bank_questions(db, student.id, subj_name, "Optics", count=8)

    ai_calls = []

    def fake_generate_chunk(subject, topic, count, difficulty, chunk_index, total_chunks, **kw):
        ai_calls.append(count)
        return [
            InternalQuestion(
                id=f"ai_{i}",
                question=f"Fresh AI Optics Q{i} ({uuid.uuid4().hex[:4]})?",
                options={"A": "L1", "B": "L2", "C": "L3", "D": "L4"},
                correct_option="B",
                explanation="AI generated explanation",
            )
            for i in range(1, count + 1)
        ]

    monkeypatch.setattr(llm_service, "_generate_chunk", fake_generate_chunk)

    resp = client.post(
        "/api/v1/quiz/generate",
        headers=_auth_header(student),
        json={
            "subject": subj_name,
            "topic": "Optics",
            "count": 6,
            "ai_question_count": 2,
            "mode": "ai",
            "difficulty": "Medium",
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["total_questions"] == 6
    assert body["ai_question_count"] == 2
    assert ai_calls == [2]


def test_student_insights_streak_and_fix_my_mistakes_flow(client, db):
    """GET /quiz/insights tracks streak/XP/weak topics; POST /quiz/fix-mistakes builds zero-AI revision quizzes."""
    student = _make_user(db, "Mistake Reviser")
    headers = _auth_header(student)

    # 1. Auth required
    assert client.get("/api/v1/quiz/insights").status_code == 401
    assert client.post("/api/v1/quiz/fix-mistakes", json={}).status_code == 401

    # 2. Fresh user starts clean with 0 mistakes and locked badges
    init_insights = client.get("/api/v1/quiz/insights", headers=headers)
    assert init_insights.status_code == 200
    assert init_insights.json()["total_quizzes"] == 0
    assert init_insights.json()["mistake_bank_count"] == 0
    assert init_insights.json()["tier"] == "Starter"
    assert init_insights.json()["unlocked_badges_count"] == 0
    assert init_insights.json()["total_badges_count"] == 11
    assert client.post("/api/v1/quiz/fix-mistakes", headers=headers, json={}).status_code == 404

    # 3. Take a 4-question quiz and intentionally answer 2 right and 2 wrong
    from app.services.session_store import session_store

    subj_name = f"MistakeSubj_{uuid.uuid4().hex[:6]}"
    _seed_bank_questions(db, student.id, subj_name, "Thermodynamics", count=4)
    gen_res = client.post(
        "/api/v1/quiz/generate",
        headers=headers,
        json={"subject": subj_name, "topic": "Thermodynamics", "count": 4, "difficulty": "Medium"},
    )
    assert gen_res.status_code == 200
    gen_id = gen_res.json()["quiz_session_id"]
    sess = session_store.get_session(gen_id)
    qs = gen_res.json()["questions"]
    answers = {}
    for idx, q in enumerate(qs):
        corr = sess.questions[q["id"]].correct_option
        answers[q["id"]] = corr if idx < 2 else ("B" if corr != "B" else "C")

    sub_res = client.post(
        "/api/v1/quiz/submit",
        headers=headers,
        json={"quiz_session_id": gen_id, "answers": answers},
    )
    assert sub_res.status_code == 200

    # 4. Insights reflects streak, XP, accuracy, weak topic, and 2 mistakes
    ins_res = client.get("/api/v1/quiz/insights", headers=headers)
    assert ins_res.status_code == 200
    ins = ins_res.json()
    assert ins["current_streak_days"] == 1
    assert ins["longest_streak_days"] == 1
    assert ins["total_quizzes"] == 1
    assert ins["overall_accuracy_pct"] == 50.0
    assert ins["mistake_bank_count"] == 2
    assert ins["total_xp"] >= 20
    assert len(ins["weak_topics"]) == 1
    assert ins["weak_topics"][0]["topic"] == "Thermodynamics"
    assert ins["weak_topics"][0]["wrong_count"] == 2

    # 5. Fix My Mistakes creates a 2-question zero-AI revision quiz containing only the missed questions
    with patch.object(llm_service, "_generate_chunk", side_effect=AssertionError("AI must not run!")):
        fix_res = client.post(
            "/api/v1/quiz/fix-mistakes",
            headers=headers,
            json={"subject": subj_name, "count": 10},
        )
    assert fix_res.status_code == 200
    fix_body = fix_res.json()
    assert fix_body["total_questions"] == 2
    for q in fix_body["questions"]:
        assert "correct_option" not in q
        assert "explanation" not in q
    fix_session_row = db.query(QuizSession).filter_by(id=fix_body["quiz_session_id"]).first()
    assert fix_session_row is not None
    assert fix_session_row.preparation_mode == "weak_topic"

    # 6. Answering the revision quiz correctly clears the Mistake Bank completely
    fix_sess = session_store.get_session(fix_body["quiz_session_id"])
    fix_answers = {q["id"]: fix_sess.questions[q["id"]].correct_option for q in fix_body["questions"]}
    fix_sub = client.post(
        "/api/v1/quiz/submit",
        headers=headers,
        json={"quiz_session_id": fix_body["quiz_session_id"], "answers": fix_answers},
    )
    assert fix_sub.status_code == 200
    assert fix_sub.json()["score_percentage"] == 100.0

    cleared_ins = client.get("/api/v1/quiz/insights", headers=headers).json()
    assert cleared_ins["mistake_bank_count"] == 0
    assert cleared_ins["total_quizzes"] == 2
    unlocked_ids = {b["id"] for b in cleared_ins["badges"] if b["unlocked"]}
    assert {"first_step", "perfectionist", "mistake_crusher"}.issubset(unlocked_ids)
    assert cleared_ins["unlocked_badges_count"] >= 3
    assert client.post("/api/v1/quiz/fix-mistakes", headers=headers, json={"subject": subj_name}).status_code == 404


def test_session_store_tracks_and_evicts_by_owner_user_id():
    from app.models.schemas import InternalQuizSession, InternalQuestion
    from app.services.session_store import SessionStore

    store = SessionStore(ttl_seconds=300, max_sessions=10, max_sessions_per_user=2)

    def _mk_session(sid: str, owner_id: str) -> InternalQuizSession:
        return InternalQuizSession(
            quiz_session_id=sid,
            subject="Math",
            topic="Algebra",
            difficulty="Medium",
            owner_user_id=owner_id,
            questions={
                "q1": InternalQuestion(
                    id="q1",
                    question="2+2?",
                    options={"A": "3", "B": "4", "C": "5", "D": "6"},
                    correct_option="B",
                    explanation="2+2=4",
                )
            },
        )

    store._save_local(_mk_session("s1", "user-a"))
    store._save_local(_mk_session("s2", "user-a"))
    assert store._user_session_counts.get("user-a") == 2

    # Saving a 3rd session for user-a must evict s1 and keep count at 2
    store._save_local(_mk_session("s3", "user-a"))
    assert store._user_session_counts.get("user-a") == 2
    assert "s1" not in store._sessions
    assert "s2" in store._sessions and "s3" in store._sessions

    # Dropping remaining sessions clears the per-user counter cleanly
    assert store.delete_session("s2") is True
    assert store.delete_session("s3") is True
    assert "user-a" not in store._user_session_counts



