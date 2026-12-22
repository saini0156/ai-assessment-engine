import logging
from typing import List, Optional, Any, Dict
import uuid
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, HTTPException, Depends, Request
from fastapi.responses import JSONResponse

from app.config import settings
from app.services.rate_limiter import SlidingWindowRateLimiter

logger = logging.getLogger(__name__)
from app.models.schemas import (
    QuizHistoryItem,
    AdminUserHistoryItem,
    QuizGenerateRequest,
    QuizGenerateResponse,
    QuizConfigResponse,
    PublicQuestion,
    QuizSubmitRequest,
    QuizSubmitResponse,
    QuestionReview,
    TopicScoreItem,
    QuizFeedbackCreate,
    TutorLanguagesResponse,
    FixMistakesRequest,
    StudentInsightsResponse,
    InternalQuizSession,
)

from app.models.user import User
from app.services.auth_service import get_current_user
from app.services.llm_service import llm_service, QuizTranslationError
from app.services.session_store import session_store
try:
    from app.services.db_service import db_service, compute_topic_breakdown
except ImportError:
    db_service = None
    compute_topic_breakdown = None

router = APIRouter(prefix="/quiz", tags=["Quiz"])

# Feedback service instance
from app.services.feedback_service import FeedbackService
feedback_service = FeedbackService()

quiz_rate_limiter = SlidingWindowRateLimiter(namespace="quiz", window_seconds=60.0)


def _serialize_submit_response(resp: QuizSubmitResponse):
    """Preserve legacy 6-key JSON shape on single-topic quizzes while emitting topic_breakdown on Full Syllabus."""
    if resp.topic_breakdown is None:
        return JSONResponse(content=resp.model_dump(exclude={"topic_breakdown"}))
    return resp


def _build_quiz_feedback(score_percentage: float) -> str:
    """Return consistent summary feedback aligned with submit_quiz."""
    if score_percentage >= 90:
        return "Outstanding! You demonstrated strong mastery of this topic."
    if score_percentage >= 70:
        return "Great job! A solid grasp of the core concepts with minor areas to polish."
    if score_percentage >= 50:
        return "Good effort! Review the missed questions with the AI tutor to boost your understanding."
    return "Keep practicing! Use the 'Explain My Mistake' tutor on the questions you missed to master these fundamentals."

@router.get("/languages", response_model=TutorLanguagesResponse)
def list_quiz_languages():
    """Return curated languages supported for quiz generation (custom valid languages also accepted)."""
    return TutorLanguagesResponse(
        supports_custom_language=True,
        languages=llm_service.get_supported_tutor_languages(),
    )


@router.get("/config", response_model=QuizConfigResponse)
def get_quiz_config():
    """Return recommended question count presets and server-enforced AI limits."""
    return QuizConfigResponse()


@router.post("/generate", response_model=QuizGenerateResponse)
def generate_quiz(
    request: QuizGenerateRequest,
    http_request: Request,
    current_user: User = Depends(get_current_user),
):
    """Generate multiple choice questions.
    ZERO-LEAK SECURITY: Correct answers and explanations are stored in backend memory
    and NEVER sent to the client browser until submission.
    """
    user_mode = getattr(request, "mode", "hybrid")

    # Use smart per-user unseen Question Bank by default; apply fresh rate limit if fresh or ai_question_count > 0
    force_fresh = bool(getattr(request, "fresh", False))
    ai_q_count = getattr(request, "ai_question_count", None)
    uses_fresh_ai_quota = force_fresh or (ai_q_count is not None and ai_q_count > 0)
    bucket = "fresh" if uses_fresh_ai_quota else "std"
    limit = settings.QUIZ_FRESH_RATE_LIMIT_PER_MIN if uses_fresh_ai_quota else settings.QUIZ_RATE_LIMIT_PER_MIN
    if db_service and current_user and db_service.is_user_pro(current_user.id):
        limit *= 2
    
    # Generate rate limit key - per-user for authenticated, IP+UA for anonymous (Admins exempt for QA)
    if not current_user or current_user.role != "admin":
        rate_limit_key = quiz_rate_limiter.get_client_key(http_request, current_user.id if current_user else None)
        quiz_rate_limiter.check(
            f"{rate_limit_key}:{bucket}",
            limit,
            "Too many quiz generation requests. Please wait a minute and try again.",
        )

    effective_language = getattr(request, "language", "Auto")
    if "language" not in request.model_fields_set and current_user and getattr(current_user, "preferred_language", None):
        effective_language = current_user.preferred_language

    try:
        internal_session = llm_service.generate_quiz(
            subject=request.subject,
            topic=request.topic,
            count=request.count,
            difficulty=request.difficulty,
            language=effective_language,
            force_fresh=force_fresh,
            context=getattr(request, "context", None),
            is_full_syllabus=getattr(request, "is_full_syllabus", False)
            or request.topic.strip().lower()
            in ["all topics", "full syllabus", "all", "entire syllabus"],
            mode=user_mode,
            user_id=current_user.id if current_user else None,
            ai_question_count=ai_q_count,
        )
    except QuizTranslationError as exc:
        raise HTTPException(status_code=502, detail=str(exc))

    internal_session.owner_user_id = current_user.id if current_user else None
    internal_session.expires_at = datetime.now(timezone.utc) + timedelta(
        seconds=max(60, int(settings.QUIZ_SESSION_TTL_SECONDS))
    )

    # Store securely in server-side session store
    session_store.save_session(internal_session)
    if db_service:
        try:
            db_service.persist_quiz_session(
                internal_session,
                difficulty=request.difficulty,
                user_id=current_user.id if current_user else None,
            )
        except Exception as e:
            logger.exception("Failed to persist quiz session snapshot: %s", e)

    # Create sanitized public questions (NO answers, NO explanations)
    public_questions = [
        PublicQuestion(
            id=q.id,
            question=q.question,
            options=q.options,
        )
        for q in internal_session.questions.values()
    ]

    effective_ai_count = (
        ai_q_count
        if ai_q_count is not None
        else (len(public_questions) if force_fresh else 0)
    )

    return QuizGenerateResponse(
        quiz_session_id=internal_session.quiz_session_id,
        subject=internal_session.subject,
        topic=internal_session.topic,
        language=getattr(internal_session, "language", "Auto"),
        is_full_syllabus=getattr(internal_session, "is_full_syllabus", False),
        ai_question_count=effective_ai_count,
        total_questions=len(public_questions),
        questions=public_questions,
    )

@router.post("/submit", response_model=QuizSubmitResponse)
def submit_quiz(
    request: QuizSubmitRequest,
    current_user: User = Depends(get_current_user),
):
    """Submit student answers, grade the test, and release answer keys and explanations.
    Guards against duplicate submissions and cross-user submissions.
    """
    submit_lock = session_store.get_submit_lock(request.quiz_session_id)
    with submit_lock:
        if session_store.is_submitted(request.quiz_session_id):
            raise HTTPException(
                status_code=409,
                detail="This quiz session has already been submitted.",
            )

        if db_service:
            db_state = db_service.get_quiz_session_status(request.quiz_session_id)
            if db_state:
                owner_id = db_state.get("user_id")
                if owner_id and owner_id != current_user.id and current_user.role != "admin":
                    raise HTTPException(
                        status_code=403,
                        detail="You are not authorized to submit this quiz session.",
                    )
                if db_state.get("status") == "submitted":
                    session_store.mark_submitted(request.quiz_session_id)
                    raise HTTPException(
                        status_code=409,
                        detail="This quiz session has already been submitted.",
                    )
                if db_state.get("is_expired"):
                    raise HTTPException(
                        status_code=410,
                        detail="This quiz session has expired.",
                    )

        session = session_store.get_session(request.quiz_session_id)
        if not session:
            raise HTTPException(
                status_code=404,
                detail=f"Quiz session '{request.quiz_session_id}' not found or has expired.",
            )
        if session.owner_user_id and session.owner_user_id != current_user.id and current_user.role != "admin":
            raise HTTPException(
                status_code=403,
                detail="You are not authorized to submit this quiz session.",
            )

        correct_count = 0
        total_questions = len(session.questions)
        reviews = []

        for q_id, internal_q in session.questions.items():
            user_answer = request.answers.get(q_id)
            is_correct = (
                user_answer.strip().upper() == internal_q.correct_option.strip().upper()
                if user_answer
                else False
            )
            if is_correct:
                correct_count += 1

            user_choice_key = user_answer.strip().upper() if user_answer else None
            correct_choice_key = internal_q.correct_option.strip().upper() if internal_q.correct_option else ""
            selected_text = internal_q.options.get(user_choice_key) if user_choice_key else None
            correct_text = internal_q.options.get(correct_choice_key)

            reviews.append(
                QuestionReview(
                    question_id=q_id,
                    question=internal_q.question,
                    topic=getattr(internal_q, "source_topic_name", None),
                    options=internal_q.options,
                    selected_option=user_answer,
                    selected_option_text=selected_text,
                    correct_option=internal_q.correct_option,
                    correct_option_text=correct_text,
                    is_correct=is_correct,
                    explanation=internal_q.explanation,
                )
            )

        score_percentage = (
            round((correct_count / total_questions) * 100, 1) if total_questions > 0 else 0.0
        )

        # Encouraging feedback based on performance
        feedback = _build_quiz_feedback(score_percentage)

        if db_service:
            try:
                recorded = db_service.record_quiz_submission(
                    quiz_session_id=session.quiz_session_id,
                    answers=request.answers,
                    reviews=reviews,
                    score_percentage=score_percentage,
                    user_id=current_user.id if current_user else None,
                )
                if not recorded:
                    post_state = db_service.get_quiz_session_status(session.quiz_session_id)
                    if post_state and post_state.get("status") == "submitted":
                        session_store.mark_submitted(session.quiz_session_id)
                        raise HTTPException(
                            status_code=409,
                            detail="This quiz session has already been submitted.",
                        )
                    if post_state and post_state.get("is_expired"):
                        raise HTTPException(
                            status_code=410,
                            detail="This quiz session has expired.",
                        )
            except HTTPException:
                raise
            except Exception as e:
                logger.exception("Failed to record quiz submission to database: %s", e)

        session_store.mark_submitted(session.quiz_session_id)

        topic_breakdown = None
        if getattr(session, "is_full_syllabus", False) and compute_topic_breakdown:
            raw_breakdown = compute_topic_breakdown(reviews)
            if raw_breakdown:
                topic_breakdown = [TopicScoreItem(**item) for item in raw_breakdown]

        resp = QuizSubmitResponse(
            quiz_session_id=session.quiz_session_id,
            score_percentage=score_percentage,
            correct_count=correct_count,
            total_questions=total_questions,
            reviews=reviews,
            ai_feedback=feedback,
            topic_breakdown=topic_breakdown,
        )
        return _serialize_submit_response(resp)

@router.get("/history", response_model=List[Any])
def get_quiz_history(
    limit: int = 50,
    current_user: User = Depends(get_current_user),
):
    """Fetch the authenticated user's own quiz history from Supabase PostgreSQL (newest first)."""
    if not db_service:
        return []
    try:
        return db_service.get_user_quiz_history(user_id=current_user.id)[: max(1, min(limit, 200))]
    except Exception as e:
        logger.exception("Failed to fetch quiz history from database: %s", e)
        return []

@router.get("/my-history", response_model=List[AdminUserHistoryItem])
def get_my_quiz_history(
    current_user: User = Depends(get_current_user),
):
    """Fetch the logged in user attempts and scores newest first."""
    if not db_service:
        return []
    return db_service.get_user_quiz_history(user_id=current_user.id)


@router.get("/insights", response_model=StudentInsightsResponse)
def get_my_quiz_insights(
    current_user: User = Depends(get_current_user),
):
    """Return student study streak, XP, tier, weak/strong topics, and pending mistake bank count."""
    if not db_service:
        from app.services.db_service import DatabaseService
        zero_badges = DatabaseService._build_learner_badges()
        return StudentInsightsResponse(
            current_streak_days=0,
            longest_streak_days=0,
            total_xp=0,
            tier="Starter",
            total_quizzes=0,
            total_questions_answered=0,
            overall_accuracy_pct=0.0,
            mistake_bank_count=0,
            unlocked_badges_count=0,
            total_badges_count=len(zero_badges),
            badges=zero_badges,
            weak_topics=[],
            strong_topics=[],
        )
    return db_service.get_student_insights(current_user.id)


@router.post("/fix-mistakes", response_model=QuizGenerateResponse)
def generate_fix_mistakes_quiz(
    request: FixMistakesRequest,
    http_request: Request,
    current_user: User = Depends(get_current_user),
):
    """Build an instant revision quiz from questions the student previously missed (zero LLM calls)."""
    if not db_service:
        raise HTTPException(
            status_code=503,
            detail="Database service unavailable.",
        )

    if current_user.role != "admin":
        rate_limit_key = quiz_rate_limiter.get_client_key(http_request, current_user.id)
        quiz_rate_limiter.check(
            f"{rate_limit_key}:std",
            settings.QUIZ_RATE_LIMIT_PER_MIN,
            "Too many quiz generation requests. Please wait a minute and try again.",
        )

    questions_list, resolved_subject, resolved_topic = db_service.get_student_mistake_questions(
        user_id=current_user.id,
        subject_name=request.subject,
        topic_name=request.topic,
        limit=request.count,
        language=request.language or "Auto",
    )
    if not questions_list:
        raise HTTPException(
            status_code=404,
            detail="Great job! You have no pending mistakes to revise right now.",
        )

    internal_session = InternalQuizSession(
        quiz_session_id=f"qs_{uuid.uuid4().hex[:12]}",
        subject=resolved_subject,
        topic=resolved_topic,
        difficulty="Mixed",
        language=request.language or "Auto",
        is_full_syllabus=False,
        owner_user_id=current_user.id,
        expires_at=datetime.now(timezone.utc) + timedelta(
            seconds=max(60, int(settings.QUIZ_SESSION_TTL_SECONDS))
        ),
        questions={q.id: q for q in questions_list},
    )

    session_store.save_session(internal_session)
    try:
        db_service.persist_quiz_session(
            internal_session,
            difficulty="Mixed",
            user_id=current_user.id,
            preparation_mode="weak_topic",
        )
    except Exception as e:
        logger.exception("Failed to persist fix-mistakes session snapshot: %s", e)

    public_questions = [
        PublicQuestion(
            id=q.id,
            question=q.question,
            options=q.options,
        )
        for q in internal_session.questions.values()
    ]
    return QuizGenerateResponse(
        quiz_session_id=internal_session.quiz_session_id,
        subject=internal_session.subject,
        topic=internal_session.topic,
        language=internal_session.language,
        is_full_syllabus=False,
        ai_question_count=0,
        total_questions=len(public_questions),
        questions=public_questions,
    )

@router.get("/{quiz_session_id}", response_model=QuizGenerateResponse)
def get_quiz_by_id(
    quiz_session_id: str,
    current_user: User = Depends(get_current_user),
):
    """Fetch an active quiz owned by the authenticated student (or admin).
    ZERO-LEAK SECURITY: Returns public questions ONLY (no answers, no explanations).
    """
    if db_service:
        db_state = db_service.get_quiz_session_status(quiz_session_id)
        if db_state:
            owner_id = db_state.get("user_id")
            if owner_id and owner_id != current_user.id and current_user.role != "admin":
                raise HTTPException(
                    status_code=403,
                    detail="You are not authorized to access this quiz session.",
                )
            if db_state.get("is_expired"):
                raise HTTPException(
                    status_code=410,
                    detail="This quiz session has expired.",
                )

    session = session_store.get_session(quiz_session_id)
    if not session:
        raise HTTPException(
            status_code=404,
            detail=f"Quiz session '{quiz_session_id}' not found or has expired.",
        )
    if session.owner_user_id and session.owner_user_id != current_user.id and current_user.role != "admin":
        raise HTTPException(
            status_code=403,
            detail="You are not authorized to access this quiz session.",
        )
    public_questions = [
        PublicQuestion(
            id=q.id,
            question=q.question,
            options=q.options,
        )
        for q in session.questions.values()
    ]
    return QuizGenerateResponse(
        quiz_session_id=session.quiz_session_id,
        subject=session.subject,
        topic=session.topic,
        language=getattr(session, "language", "Auto"),
        is_full_syllabus=getattr(session, "is_full_syllabus", False),
        total_questions=len(public_questions),
        questions=public_questions,
    )


@router.get("/{quiz_session_id}/results", response_model=QuizSubmitResponse)
def get_quiz_results(
    quiz_session_id: str,
    current_user: User = Depends(get_current_user),
):
    """Fetch full per-question results for a submitted quiz session (for History review).
    Guards:
    - Auth required (401)
    - Owner only (403 if session belongs to another user)
    - 404 if session does not exist
    - 409 if quiz session has not been submitted yet
    """
    if not db_service:
        raise HTTPException(
            status_code=503,
            detail="Database service unavailable.",
        )

    result_data = db_service.get_quiz_results(quiz_session_id)
    if not result_data:
        raise HTTPException(
            status_code=404,
            detail=f"Quiz session '{quiz_session_id}' not found.",
        )

    if result_data.get("user_id") != current_user.id:
        raise HTTPException(
            status_code=403,
            detail="You are not authorized to view results for this quiz session.",
        )

    if result_data.get("status") != "submitted":
        raise HTTPException(
            status_code=409,
            detail="This quiz session has not been submitted yet.",
        )

    reviews = [QuestionReview(**item) for item in result_data["reviews"]]
    raw_breakdown = result_data.get("topic_breakdown")
    topic_breakdown = [TopicScoreItem(**item) for item in raw_breakdown] if raw_breakdown else None
    score_percentage = result_data["score_percentage"]
    resp = QuizSubmitResponse(
        quiz_session_id=result_data["quiz_session_id"],
        score_percentage=score_percentage,
        correct_count=result_data["correct_count"],
        total_questions=result_data["total_questions"],
        reviews=reviews,
        ai_feedback=_build_quiz_feedback(score_percentage),
        topic_breakdown=topic_breakdown,
    )
    return _serialize_submit_response(resp)

# ---------------------------------------------------------------------
# Feedback endpoint
# ---------------------------------------------------------------------
@router.post("/{quiz_session_id}/feedback", response_model=dict)
def submit_question_feedback(
    quiz_session_id: str,
    payload: QuizFeedbackCreate,
    http_request: Request,
    current_user: User = Depends(get_current_user),
):
    """Store per-question feedback from the authenticated session owner (or admin).
    Returns the generated feedback ID.
    """
    if current_user.role != "admin":
        rate_limit_key = quiz_rate_limiter.get_client_key(http_request, current_user.id)
        quiz_rate_limiter.check(
            f"{rate_limit_key}:feedback",
            settings.FEEDBACK_RATE_LIMIT_PER_MIN,
            "Too many feedback submissions. Please wait a minute and try again.",
        )

    if db_service:
        db_state = db_service.get_quiz_session_status(quiz_session_id)
        if db_state and db_state.get("user_id") and db_state.get("user_id") != current_user.id and current_user.role != "admin":
            raise HTTPException(
                status_code=403,
                detail="You are not authorized to submit feedback on this quiz session.",
            )

    session = session_store.get_session(quiz_session_id)
    if session and session.owner_user_id and session.owner_user_id != current_user.id and current_user.role != "admin":
        raise HTTPException(
            status_code=403,
            detail="You are not authorized to submit feedback on this quiz session.",
        )

    data = payload.model_dump()
    # Authoritatively bind user_id from verified JWT, never client body
    data["user_id"] = str(current_user.id)
    fb_id = feedback_service.save_feedback(quiz_session_id, data)
    return {"feedback_id": fb_id}


@router.get("/{quiz_session_id}/feedback", response_model=List[dict])
def get_quiz_feedback(
    quiz_session_id: str,
    current_user: User = Depends(get_current_user),
):
    """Retrieve feedback records for a given quiz session owned by the user (or admin)."""
    if db_service:
        db_state = db_service.get_quiz_session_status(quiz_session_id)
        if db_state and db_state.get("user_id") and db_state.get("user_id") != current_user.id and current_user.role != "admin":
            raise HTTPException(
                status_code=403,
                detail="You are not authorized to view feedback for this quiz session.",
            )
    session = session_store.get_session(quiz_session_id)
    if session and session.owner_user_id and session.owner_user_id != current_user.id and current_user.role != "admin":
        raise HTTPException(
            status_code=403,
            detail="You are not authorized to view feedback for this quiz session.",
        )
    return feedback_service.list_feedback(quiz_session_id)
