from fastapi import APIRouter, Depends
from app.config import settings
from app.models.schemas import (
    TutorExplainRequest,
    TutorExplainResponse,
    TutorLanguagesResponse,
    TutorTranslateRequest,
    TutorTranslateResponse,
)
from app.models.user import User
from app.services.auth_service import get_current_user
from app.services.llm_service import llm_service
from app.services.rate_limiter import SlidingWindowRateLimiter

try:
    from app.services.db_service import db_service
except ImportError:
    db_service = None

router = APIRouter(prefix="/tutor", tags=["AI Tutor"])
tutor_rate_limiter = SlidingWindowRateLimiter(namespace="tutor", window_seconds=60.0)


@router.get("/languages", response_model=TutorLanguagesResponse)
def list_tutor_languages():
    """
    Returns curated languages supported by the AI Tutor and Translator.
    Custom valid language names are also accepted by /explain and /translate.
    """
    return TutorLanguagesResponse(
        supports_custom_language=True,
        languages=llm_service.get_supported_tutor_languages(),
    )


@router.post("/explain", response_model=TutorExplainResponse)
def explain_mistake(
    request: TutorExplainRequest,
    current_user: User = Depends(get_current_user),
):
    """
    AI Tutor: Explain My Mistake.
    Provides an intuitive simplified explanation, a memorable mnemonic, and a real-world analogy
    in the requested language (defaults to 'Auto', matching the question's language).
    """
    tutor_limit = settings.TUTOR_RATE_LIMIT_PER_MIN * (
        2 if (db_service and db_service.is_user_pro(current_user.id)) else 1
    )
    tutor_rate_limiter.check(
        current_user.id,
        tutor_limit,
        "Too many AI Tutor requests. Please wait a minute and try again.",
    )
    effective_language = request.language or "Auto"
    if "language" not in request.model_fields_set and current_user and getattr(current_user, "preferred_language", None):
        effective_language = current_user.preferred_language

    tutoring = llm_service.explain_mistake(
        question=request.question,
        selected_option=request.selected_option,
        correct_option=request.correct_option,
        explanation=request.explanation,
        language=effective_language,
    )

    return TutorExplainResponse(
        simplified_explanation=tutoring["simplified_explanation"],
        memory_tip=tutoring["memory_tip"],
        real_world_example=tutoring["real_world_example"],
    )


@router.post("/translate", response_model=TutorTranslateResponse)
def translate_tutor_content(
    request: TutorTranslateRequest,
    current_user: User = Depends(get_current_user),
):
    """
    AI Tutor Translator: Translates tutor explanations, memory tips, analogies,
    questions, or custom text into any requested language while preserving LaTeX math formulas.
    """
    tutor_limit = settings.TUTOR_RATE_LIMIT_PER_MIN * (
        2 if (db_service and db_service.is_user_pro(current_user.id)) else 1
    )
    tutor_rate_limiter.check(
        current_user.id,
        tutor_limit,
        "Too many AI Tutor requests. Please wait a minute and try again.",
    )
    fields_to_translate = {}
    for field_name in ("simplified_explanation", "memory_tip", "real_world_example", "question", "explanation", "text"):
        val = getattr(request, field_name, None)
        if isinstance(val, str) and val.strip():
            fields_to_translate[field_name] = val.strip()

    translated = llm_service.translate_tutor_content(
        target_language=request.target_language,
        fields=fields_to_translate,
    )

    return TutorTranslateResponse(
        target_language=request.target_language,
        simplified_explanation=translated.get("simplified_explanation"),
        memory_tip=translated.get("memory_tip"),
        real_world_example=translated.get("real_world_example"),
        question=translated.get("question"),
        explanation=translated.get("explanation"),
        translated_text=translated.get("text"),
    )
