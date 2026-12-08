from collections import deque
import logging
import os
import threading
import time
from typing import List, Optional, Any, Dict
import uuid
from datetime import datetime
from fastapi import APIRouter, HTTPException, Depends

from app.config import settings

logger = logging.getLogger(__name__)
from app.models.schemas import (
    QuizHistoryItem,
    AdminUserHistoryItem,
    QuizGenerateRequest,
    QuizGenerateResponse,
    PublicQuestion,
    QuizSubmitRequest,
    QuizSubmitResponse,
    QuestionReview,
    QuizFeedbackCreate,
    TutorLanguagesResponse,
)

from app.models.user import User
from app.services.auth_service import get_optional_current_user, get_current_user
from app.services.llm_service import llm_service, QuizTranslationError
from app.services.session_store import session_store
try:
    from app.services.db_service import db_service
except ImportError:
    db_service = None

router = APIRouter(prefix="/quiz", tags=["Quiz"])

# Feedback service instance
from app.services.feedback_service import FeedbackService
feedback_service = FeedbackService()


class QuizRateLimiter:
    """Per-user sliding-window rate limiter protecting LLM quotas on /quiz/generate."""

    def __init__(self, window_seconds: float = 60.0):
        self.window_seconds = window_seconds
        self._hits: Dict[str, deque] = {}
        self._lock = threading.Lock()
        self.enabled_in_tests = False

    def check_and_record(self, user_id: str, *, is_fresh: bool) -> None:
        if not self.enabled_in_tests and os.getenv("TESTING", "").lower() in ("1", "true", "yes"):
            return

        limit = (
            settings.QUIZ_FRESH_RATE_LIMIT_PER_MIN
            if is_fresh
            else settings.QUIZ_RATE_LIMIT_PER_MIN
        )
        if limit <= 0:
            return

        bucket = "fresh" if is_fresh else "std"
        key = f"{user_id}:{bucket}"

        r = session_store._get_redis()
        if r is not None:
            try:
                redis_key = f"quiz:rl:{key}"
                count = r.incr(redis_key)
                if count == 1:
                    r.expire(redis_key, int(self.window_seconds))
                if count > limit:
                    raise HTTPException(
                        status_code=429,
                        detail="Too many quiz generation requests. Please wait a minute and try again.",
                    )
                return
            except HTTPException:
                raise
            except Exception as exc:
                logger.warning("Redis rate limiter fallback to memory: %s", exc)

        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            dq = self._hits.setdefault(key, deque())
            while dq and dq[0] < cutoff:
                dq.popleft()
            if len(dq) >= limit:
                raise HTTPException(
                    status_code=429,
                    detail="Too many quiz generation requests. Please wait a minute and try again.",
                )
            dq.append(now)


quiz_rate_limiter = QuizRateLimiter()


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


@router.post("/generate", response_model=QuizGenerateResponse)
def generate_quiz(
    request: QuizGenerateRequest,
    current_user: User = Depends(get_current_user),
):
    """Generate multiple choice questions.
    ZERO-LEAK SECURITY: Correct answers and explanations are stored in backend memory
    and NEVER sent to the client browser until submission.
    """
    user_mode = getattr(request, "mode", "hybrid")

    # Use smart per-user unseen Question Bank by default; set fresh=True to bypass bank
    force_fresh = bool(getattr(request, "fresh", False))
    quiz_rate_limiter.check_and_record(
        current_user.id if current_user else "anonymous",
        is_fresh=force_fresh,
    )

    try:
        internal_session = llm_service.generate_quiz(
            subject=request.subject,
            topic=request.topic,
            count=request.count,
            difficulty=request.difficulty,
            language=getattr(request, "language", "Auto"),
            force_fresh=force_fresh,
            context=getattr(request, "context", None),
            is_full_syllabus=getattr(request, "is_full_syllabus", False)
            or request.topic.strip().lower()
            in ["all topics", "full syllabus", "all", "entire syllabus"],
            mode=user_mode,
            user_id=current_user.id if current_user else None,
        )
    except QuizTranslationError as exc:
        raise HTTPException(status_code=502, detail=str(exc))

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

    return QuizGenerateResponse(
        quiz_session_id=internal_session.quiz_session_id,
        subject=internal_session.subject,
        topic=internal_session.topic,
        language=getattr(internal_session, "language", "Auto"),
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
                if owner_id and owner_id != "demo-student-id" and owner_id != current_user.id:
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

        session = session_store.get_session(request.quiz_session_id)
        if not session:
            raise HTTPException(
                status_code=404,
                detail=f"Quiz session '{request.quiz_session_id}' not found or has expired.",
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
            except HTTPException:
                raise
            except Exception as e:
                logger.exception("Failed to record quiz submission to database: %s", e)

        session_store.mark_submitted(session.quiz_session_id)

        return QuizSubmitResponse(
            quiz_session_id=session.quiz_session_id,
            score_percentage=score_percentage,
            correct_count=correct_count,
            total_questions=total_questions,
            reviews=reviews,
            ai_feedback=feedback,
        )

@router.get("/history", response_model=List[Any])
def get_quiz_history(
    limit: int = 50,
    current_user: Optional[User] = Depends(get_optional_current_user),
):
    """Fetch quiz history from Supabase PostgreSQL.
    - If user is logged in: returns their own attempts with correct_count and scores (newest first).
    - If unauthenticated guest: returns recent public session history.
    """
    if not db_service:
        return []
    try:
        if current_user:
            return db_service.get_user_quiz_history(user_id=current_user.id)
        return db_service.get_quiz_history(limit=limit)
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

@router.get("/{quiz_session_id}", response_model=QuizGenerateResponse)
def get_quiz_by_id(quiz_session_id: str):
    """Fetch an active quiz by ID.
    ZERO-LEAK SECURITY: Returns public questions ONLY (no answers, no explanations).
    Allows quizzes to be shareable and refresh-proof.
    """
    session = session_store.get_session(quiz_session_id)
    if not session:
        raise HTTPException(
            status_code=404,
            detail=f"Quiz session '{quiz_session_id}' not found or has expired.",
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
    score_percentage = result_data["score_percentage"]
    return QuizSubmitResponse(
        quiz_session_id=result_data["quiz_session_id"],
        score_percentage=score_percentage,
        correct_count=result_data["correct_count"],
        total_questions=result_data["total_questions"],
        reviews=reviews,
        ai_feedback=_build_quiz_feedback(score_percentage),
    )

# ---------------------------------------------------------------------
# Feedback endpoint
# ---------------------------------------------------------------------
@router.post("/{quiz_session_id}/feedback", response_model=dict)
def submit_question_feedback(
    quiz_session_id: str,
    payload: QuizFeedbackCreate,
    current_user: Optional[User] = Depends(get_optional_current_user),
):
    """Store per‑question feedback from the frontend.
    Returns the generated feedback ID.
    """
    data = payload.model_dump()
    if current_user:
        data["user_id"] = str(current_user.id)
    # Save using the feedback service
    fb_id = feedback_service.save_feedback(quiz_session_id, data)
    return {"feedback_id": fb_id}


@router.get("/{quiz_session_id}/feedback", response_model=List[dict])
def get_quiz_feedback(quiz_session_id: str):
    """Retrieve feedback records for a given quiz session."""
    return feedback_service.list_feedback(quiz_session_id)
