import re
from datetime import datetime
from pydantic import BaseModel, Field, ConfigDict, field_validator, model_validator
from typing import List, Dict, Optional, Any, Literal, Union

# =========================================================================
# --- 1. Syllabus Models (Worst-Case Protected) ---
# =========================================================================

class TopicItem(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)
    
    # Dual alias: Accepts both 'topic_id' (from frontend) and 'id' (from Database)
    topic_id: str = Field(..., alias="topic_id")
    # Dual alias: Accepts both 'topic_name' (from frontend) and 'name' (from Database)
    topic_name: str = Field(..., alias="topic_name")
    start_page: Optional[int] = Field(default=1, description="Starting page of topic in uploaded PDF")
    end_page: Optional[int] = Field(default=1, description="Ending page of topic in uploaded PDF")
    subtopics: List[str] = Field(default_factory=list)
    summary: str = Field(default="No summary provided.")

    @field_validator("subtopics", mode="before")
    @classmethod
    def clean_subtopics(cls, v: Any) -> List[str]:
        # Worst-Case: If AI sends a single comma-separated string instead of a list
        if isinstance(v, str):
            return [s.strip() for s in v.split(",") if s.strip()]
        if isinstance(v, list):
            return [str(s).strip() for s in v if str(s).strip()]
        return []


class SyllabusUploadResponse(BaseModel):
    status: str = "success"
    subject: str
    total_pages_or_chunks: int = Field(1, ge=1)
    extracted_topics: List[TopicItem]
    document_id: Optional[str] = None
    storage_path: Optional[str] = None
    is_private: bool = False


class StudentUploadQuotaResponse(BaseModel):
    can_upload_free: bool
    free_upload_used: bool
    has_phone: bool
    is_admin: bool
    is_pro: bool = False
    can_upload: bool = True
    plan_name: str = "Free"
    pdf_limit: int = 1
    pdfs_remaining: int = 0
    private_documents_count: int = 0
    reason: str


# =========================================================================
# --- 2. Quiz Generation Models (Worst-Case Protected) ---
# =========================================================================

class QuizGenerateRequest(BaseModel):
    subject: str = Field(..., min_length=1, max_length=100, example="Computer Science")
    topic: str = Field(..., min_length=1, max_length=150, example="Object-Oriented Programming")
    # Supports up to 60 questions via hybrid question-bank + parallel batching (presets: 30, 45, 60)
    count: int = Field(15, ge=1, le=60, example=30)
    ai_question_count: Optional[int] = Field(
        None,
        ge=0,
        le=60,
        description="Optional number of questions to generate fresh via AI (remaining filled from Question Bank).",
    )
    difficulty: str = Field("Medium", example="Medium")
    language: Optional[str] = Field("Auto", example="Auto")
    fresh: Optional[bool] = Field(False, description="Set True to force fresh AI generation instead of using question bank")
    context: Optional[str] = Field(None, max_length=50000, description="Optional raw notes text to ground questions directly in document material")
    is_full_syllabus: Optional[bool] = Field(False, description="Set True to distribute questions evenly across all syllabus topics")
    mode: Optional[str] = Field("hybrid", description="Quiz mode: 'notes' (100% textbook notes), 'hybrid' (notes theory + AI real-world application), or 'ai' (broad AI curriculum knowledge)")

    @model_validator(mode="after")
    def validate_ai_question_count(self) -> "QuizGenerateRequest":
        if self.ai_question_count is not None and self.ai_question_count > self.count:
            raise ValueError("ai_question_count cannot exceed count.")
        return self

    @field_validator("language", mode="before")
    @classmethod
    def validate_language(cls, v: Any) -> str:
        if v is None:
            return "Auto"
        return sanitize_language_name(str(v), allow_auto=True)

    @field_validator("mode")
    @classmethod
    def normalize_mode(cls, v: Optional[str]) -> str:
        if not v:
            return "hybrid"
        val = str(v).strip().lower().replace(" ", "_").replace("-", "_")
        if val in ["notes", "strict_notes", "strict", "note"]:
            return "notes"
        if val in ["ai", "open_ai", "open", "llm"]:
            return "ai"
        return "hybrid"

    @field_validator("difficulty")
    @classmethod
    def normalize_difficulty(cls, v: str) -> str:
        # Worst-case: Normalize "easy", "EASY", "med" to clean title case
        val = v.strip().capitalize()
        if val not in ["Easy", "Medium", "Hard"]:
            return "Medium"  # Safe default fallback
        return val


class QuestionOption(BaseModel):
    A: str
    B: str
    C: str
    D: str


class PublicQuestion(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    question: str
    options: Dict[str, str]

    @field_validator("options")
    @classmethod
    def validate_options(cls, v: Dict[str, str]) -> Dict[str, str]:
        # Worst-case: Ensure all keys A, B, C, D are present and clean
        cleaned = {}
        for key in ["A", "B", "C", "D"]:
            val = v.get(key) or v.get(key.lower()) or "Option Unavailable"
            cleaned[key] = str(val).strip()
        return cleaned


class QuizGenerateResponse(BaseModel):
    quiz_session_id: str
    subject: str
    topic: str
    language: str = "Auto"
    is_full_syllabus: bool = False
    ai_question_count: int = 0
    total_questions: int
    questions: List[PublicQuestion]


class QuizConfigResponse(BaseModel):
    topic_counts: List[int] = [10, 15, 20]
    full_syllabus_counts: List[int] = [30, 45, 60]
    default_counts: List[int] = [30, 45, 60]
    max_questions: int = 60
    max_ai_questions: int = 60


class FixMistakesRequest(BaseModel):
    subject: Optional[str] = Field(None, max_length=100, description="Optional subject filter")
    topic: Optional[str] = Field(None, max_length=150, description="Optional topic filter")
    count: int = Field(10, ge=1, le=30, description="Number of missed questions to practice (1-30)")
    language: Optional[str] = Field("Auto", max_length=40, description="Optional language filter")

    @field_validator("language", mode="before")
    @classmethod
    def validate_fix_language(cls, v: Any) -> str:
        if v is None:
            return "Auto"
        return sanitize_language_name(str(v), allow_auto=True)


class TopicMasteryItem(BaseModel):
    subject: str
    topic: str
    attempts: int
    correct_count: int
    wrong_count: int
    accuracy_pct: float


class LearnerBadgeItem(BaseModel):
    id: str
    name: str
    description: str
    icon: str
    unlocked: bool
    progress_current: int
    progress_target: int


class StudentInsightsResponse(BaseModel):
    current_streak_days: int
    longest_streak_days: int
    total_xp: int
    tier: str
    total_quizzes: int
    total_questions_answered: int
    overall_accuracy_pct: float
    mistake_bank_count: int
    unlocked_badges_count: int = 0
    total_badges_count: int = 0
    badges: List[LearnerBadgeItem] = []
    weak_topics: List[TopicMasteryItem]
    strong_topics: List[TopicMasteryItem]


# Server-side Internal Model (Hidden from student for Zero-Leak security)
class InternalQuestion(BaseModel):
    id: str
    question: str
    options: Dict[str, str]
    correct_option: str
    explanation: str
    is_mock: bool = False
    source_question_id: Optional[str] = None
    source_topic_name: Optional[str] = None

    @field_validator("correct_option")
    @classmethod
    def normalize_correct_option(cls, v: str) -> str:
        # Worst-case: AI sends "b" or "Option B" -> extract just "B"
        match = re.search(r"[A-Da-d]", str(v))
        if match:
            return match.group(0).upper()
        return "A"  # Safe fallback if AI hallucinates


class InternalQuizSession(BaseModel):
    quiz_session_id: str
    subject: str
    topic: str
    difficulty: str
    language: str = "Auto"
    is_full_syllabus: bool = False
    owner_user_id: Optional[str] = None
    expires_at: Optional[datetime] = None
    questions: Dict[str, InternalQuestion]


# =========================================================================
# --- 3. Quiz Submission Models (Worst-Case Protected) ---
# =========================================================================

class QuizSubmitRequest(BaseModel):
    quiz_session_id: str = Field(..., min_length=1)
    answers: Dict[str, Optional[str]] = Field(default_factory=dict)

    @field_validator("answers")
    @classmethod
    def sanitize_student_answers(cls, v: Dict[str, Optional[str]]) -> Dict[str, str]:
        # Worst-case: Student sends lowercase "b", trailing spaces, or None
        cleaned = {}
        for q_id, ans in v.items():
            if ans and str(ans).strip():
                match = re.search(r"[A-Da-d]", str(ans))
                cleaned[str(q_id)] = match.group(0).upper() if match else ""
            else:
                cleaned[str(q_id)] = ""
        return cleaned


class QuestionReview(BaseModel):
    question_id: str
    question: str
    topic: Optional[str] = None
    options: Dict[str, str] = Field(default_factory=dict)
    selected_option: Optional[str]
    selected_option_text: Optional[str] = None
    correct_option: str
    correct_option_text: Optional[str] = None
    is_correct: bool
    explanation: str


class TopicScoreItem(BaseModel):
    topic: str
    correct_count: int = Field(0, ge=0)
    total_questions: int = Field(0, ge=0)
    score_percentage: float = Field(0.0, ge=0.0, le=100.0)


class QuizSubmitResponse(BaseModel):
    quiz_session_id: str
    score_percentage: float = Field(0.0, ge=0.0, le=100.0)
    correct_count: int = Field(0, ge=0)
    total_questions: int = Field(0, ge=0)
    reviews: List[QuestionReview]
    ai_feedback: str
    topic_breakdown: Optional[List[TopicScoreItem]] = None


# =========================================================================
# --- 4. AI Tutor Models (Worst-Case Protected) ---
# =========================================================================

_LANGUAGE_ALIASES = {
    "auto": "Auto",
    "en": "English",
    "eng": "English",
    "english": "English",
    "hi": "Hindi",
    "hin": "Hindi",
    "hindi": "Hindi",
    "hinglish": "Hinglish",
    "mr": "Marathi",
    "marathi": "Marathi",
    "bn": "Bengali",
    "bengali": "Bengali",
    "bangla": "Bengali",
    "ta": "Tamil",
    "tamil": "Tamil",
    "te": "Telugu",
    "telugu": "Telugu",
    "gu": "Gujarati",
    "gujarati": "Gujarati",
    "kn": "Kannada",
    "kannada": "Kannada",
    "ml": "Malayalam",
    "malayalam": "Malayalam",
    "pa": "Punjabi",
    "punjabi": "Punjabi",
    "or": "Odia",
    "odia": "Odia",
    "oriya": "Odia",
    "as": "Assamese",
    "assamese": "Assamese",
    "ur": "Urdu",
    "urdu": "Urdu",
    "sa": "Sanskrit",
    "sanskrit": "Sanskrit",
    "ne": "Nepali",
    "nepali": "Nepali",
    "es": "Spanish",
    "spanish": "Spanish",
    "fr": "French",
    "french": "French",
    "de": "German",
    "german": "German",
    "pt": "Portuguese",
    "portuguese": "Portuguese",
    "it": "Italian",
    "italian": "Italian",
    "ar": "Arabic",
    "arabic": "Arabic",
}

_SAFE_LANGUAGE_RE = re.compile(r"^[A-Za-z][A-Za-z \-()]{1,39}$")
_INJECTION_WORDS = {
    "ignore", "bypass", "override", "system", "prompt", "instruction",
    "instructions", "rules", "forget", "disregard", "jailbreak", "secret",
}


def sanitize_language_name(value: Optional[str], *, allow_auto: bool = True) -> str:
    """Validate and normalize a language name while blocking prompt injection characters."""
    raw = value or ""
    if re.search(r"[\r\n\t]", raw):
        raise ValueError("Invalid language format: control characters and line breaks are not allowed.")

    cleaned = re.sub(r" +", " ", raw.strip())
    if not cleaned:
        if allow_auto:
            return "Auto"
        raise ValueError("Target language is required.")

    alias_match = _LANGUAGE_ALIASES.get(cleaned.lower())
    if alias_match:
        normalized = alias_match
    else:
        words = cleaned.lower().split()
        if not _SAFE_LANGUAGE_RE.match(cleaned) or len(words) > 3 or any(w in _INJECTION_WORDS for w in words):
            raise ValueError(
                "Invalid language format. Use a plain language name like 'Hindi', 'Hinglish', 'Tamil', or 'Spanish'."
            )
        normalized = cleaned.title()

    if not allow_auto and normalized == "Auto":
        raise ValueError("Target language cannot be 'Auto'. Please specify a concrete language (e.g. 'Hindi', 'Hinglish', 'Tamil').")

    return normalized


class TutorExplainRequest(BaseModel):
    question: str
    selected_option: Optional[str] = None
    correct_option: str
    explanation: str
    language: Optional[str] = Field(
        default="Auto",
        description="Target explanation language (e.g. 'Auto', 'English', 'Hindi', 'Hinglish', 'Tamil', 'Spanish', or any valid language name).",
    )

    @field_validator("language", mode="before")
    @classmethod
    def validate_language(cls, v: Any) -> str:
        if v is None:
            return "Auto"
        return sanitize_language_name(str(v), allow_auto=True)


class TutorExplainResponse(BaseModel):
    simplified_explanation: str = Field(default="Explanation unavailable.")
    memory_tip: str = Field(default="Focus on the core concept.")
    real_world_example: str = Field(default="Consider how this applies in everyday systems.")


class TutorTranslateRequest(BaseModel):
    target_language: str = Field(
        ...,
        min_length=2,
        max_length=40,
        description="Target language for translating AI Tutor content (e.g. 'Hindi', 'Hinglish', 'Marathi', 'Tamil', 'Spanish').",
    )
    simplified_explanation: Optional[str] = Field(None, max_length=6000)
    memory_tip: Optional[str] = Field(None, max_length=3000)
    real_world_example: Optional[str] = Field(None, max_length=6000)
    question: Optional[str] = Field(None, max_length=4000)
    explanation: Optional[str] = Field(None, max_length=4000)
    text: Optional[str] = Field(None, max_length=6000)

    @field_validator("target_language", mode="before")
    @classmethod
    def validate_target_language(cls, v: Any) -> str:
        if v is None:
            raise ValueError("target_language is required.")
        return sanitize_language_name(str(v), allow_auto=False)

    @model_validator(mode="after")
    def require_at_least_one_field(self) -> "TutorTranslateRequest":
        fields = [
            self.simplified_explanation,
            self.memory_tip,
            self.real_world_example,
            self.question,
            self.explanation,
            self.text,
        ]
        if not any(isinstance(val, str) and val.strip() for val in fields):
            raise ValueError(
                "Provide at least one non-empty field to translate (e.g. simplified_explanation, memory_tip, real_world_example, question, explanation, or text)."
            )
        return self


class TutorTranslateResponse(BaseModel):
    target_language: str
    simplified_explanation: Optional[str] = None
    memory_tip: Optional[str] = None
    real_world_example: Optional[str] = None
    question: Optional[str] = None
    explanation: Optional[str] = None
    translated_text: Optional[str] = None


class TutorLanguageItem(BaseModel):
    code: str
    label: str
    native_name: str
    script_group: Literal["auto", "latin", "indic", "other"]


class TutorLanguagesResponse(BaseModel):
    supports_custom_language: bool = True
    languages: List[TutorLanguageItem]


class QuizHistoryItem(BaseModel):
    quiz_session_id: str
    subject: str
    topic: str
    difficulty: str
    total_questions: int
    status: str
    score_percentage: float = 0.0
    started_at: Optional[str] = None
    submitted_at: Optional[str] = None


# =========================================================================
# --- 5. Authentication & User Management Models ---
# =========================================================================

class UserRegisterRequest(BaseModel):
    full_name: Optional[str] = Field(None, min_length=2, max_length=100, example="John Doe")
    name: Optional[str] = Field(None, min_length=2, max_length=100, example="John Doe")
    email: str = Field(..., min_length=5, max_length=255, example="student@example.com")
    password: str = Field(..., min_length=12, max_length=128, example="StrongPass123!")
    role: str = Field("student", example="student")
    referral_code: Optional[str] = Field(None, max_length=32)

    @model_validator(mode="before")
    @classmethod
    def sync_name_fields(cls, data: Any) -> Any:
        if isinstance(data, dict):
            name_val = data.get("full_name") or data.get("name")
            if not name_val:
                raise ValueError("Either 'full_name' or 'name' is required.")
            data["full_name"] = str(name_val).strip()
            data["name"] = str(name_val).strip()
        return data

    @field_validator("email")
    @classmethod
    def sanitize_email(cls, v: str) -> str:
        return v.strip().lower()

    @field_validator("role")
    @classmethod
    def validate_role(cls, v: str) -> str:
        val = v.strip().lower()
        if val in ["admin", "student"]:
            return val
        return "student"


class UserLoginRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=255, example="student@example.com")
    password: str = Field(..., min_length=1, max_length=128, example="StrongPass123!")

    @field_validator("email")
    @classmethod
    def sanitize_email(cls, v: str) -> str:
        return v.strip().lower()


class GoogleLoginRequest(BaseModel):
    credential: str = Field(
        ...,
        min_length=10,
        description="Google ID Token (JWT) issued by Google Identity Services",
        example="eyJhbGciOiJSUzI1NiIs..."
    )
    referral_code: Optional[str] = Field(None, max_length=32)


_EMAIL_FORMAT_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE_FORMAT_RE = re.compile(r"^[+\d][\d\s().-]{5,24}$")
_SAFE_DATA_IMAGE_RE = re.compile(
    r"^data:image/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$",
    re.IGNORECASE,
)


def _normalize_optional_name_fields(data: Any) -> Any:
    """Sync optional 'name' and 'full_name' keys in partial profile update dicts."""
    if isinstance(data, dict):
        has_full = "full_name" in data and data["full_name"] is not None
        has_name = "name" in data and data["name"] is not None
        raw = data.get("full_name") if has_full else (data.get("name") if has_name else None)
        if raw is not None:
            cleaned = str(raw).strip()
            data["full_name"] = cleaned
            data["name"] = cleaned
    return data


def _validate_clean_email(value: str) -> str:
    """Validate and normalize an email string."""
    cleaned = value.strip().lower()
    if len(cleaned) < 5 or len(cleaned) > 255 or not _EMAIL_FORMAT_RE.match(cleaned):
        raise ValueError("Invalid email address format.")
    return cleaned


def _validate_avatar_url(value: Optional[str]) -> Optional[str]:
    """Validate profile avatar URLs, allowing https/http URLs or bounded raster base64 data URIs."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if cleaned.startswith(("http://", "https://")):
        if len(cleaned) > 2048 or re.search(r"[\s<>\"']", cleaned):
            raise ValueError("Invalid avatar URL.")
        return cleaned
    if _SAFE_DATA_IMAGE_RE.match(cleaned):
        if len(cleaned) > 300_000:
            raise ValueError("Avatar image exceeds maximum allowed size (300 KB base64).")
        return cleaned
    raise ValueError("Avatar must be an http(s) URL or a PNG/JPEG/WEBP/GIF base64 image.")


def _validate_phone(value: Optional[str]) -> Optional[str]:
    """Validate and normalize an optional phone number."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > 30 or not _PHONE_FORMAT_RE.match(cleaned):
        raise ValueError("Invalid phone number format.")
    return cleaned


def _validate_bio(value: Optional[str]) -> Optional[str]:
    """Normalize optional bio text up to 500 characters."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > 500:
        raise ValueError("Bio must be at most 500 characters.")
    return cleaned


def _validate_preferred_language(value: Optional[str]) -> Optional[str]:
    """Normalize optional quiz language preference using shared language sanitization."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    return sanitize_language_name(cleaned, allow_auto=True)


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    full_name: str
    name: Optional[str] = None
    email: str
    role: str
    is_active: bool = True
    avatar_url: Optional[str] = None
    phone: Optional[str] = None
    bio: Optional[str] = None
    preferred_language: Optional[str] = None
    created_at: Optional[Any] = None
    updated_at: Optional[Any] = None
    quizzes_taken: Optional[int] = 0
    avg_score: Optional[float] = None
    last_active: Optional[str] = None

    @model_validator(mode="after")
    def populate_name(self) -> "UserResponse":
        if not self.name:
            self.name = self.full_name
        return self


class UserProfileUpdateRequest(BaseModel):
    full_name: Optional[str] = Field(None, min_length=2, max_length=100)
    name: Optional[str] = Field(None, min_length=2, max_length=100)
    avatar_url: Optional[str] = None
    phone: Optional[str] = None
    bio: Optional[str] = None
    preferred_language: Optional[str] = None

    @model_validator(mode="before")
    @classmethod
    def sync_names(cls, data: Any) -> Any:
        return _normalize_optional_name_fields(data)

    @field_validator("avatar_url")
    @classmethod
    def check_avatar(cls, v: Optional[str]) -> Optional[str]:
        return _validate_avatar_url(v)

    @field_validator("phone")
    @classmethod
    def check_phone(cls, v: Optional[str]) -> Optional[str]:
        return _validate_phone(v)

    @field_validator("bio")
    @classmethod
    def check_bio(cls, v: Optional[str]) -> Optional[str]:
        return _validate_bio(v)

    @field_validator("preferred_language")
    @classmethod
    def check_lang(cls, v: Optional[str]) -> Optional[str]:
        return _validate_preferred_language(v)


class DeleteAccountRequest(BaseModel):
    password: Optional[str] = Field(None, min_length=1, max_length=128, description="Optional password verification before self-deletion")
    confirm_text: Optional[str] = Field(None, max_length=32, description="Optional confirmation string; if provided must be 'DELETE'")


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=12, max_length=128)
    confirm_password: str = Field(..., min_length=12, max_length=128)


class EmailChangeRequest(BaseModel):
    new_email: str = Field(..., min_length=5, max_length=255)
    current_password: Optional[str] = Field(None, max_length=128)

    @field_validator("new_email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return _validate_clean_email(v)


class EmailChangeConfirmRequest(BaseModel):
    token: str = Field(..., min_length=1, max_length=256)


class AuthTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse


class UserProfileResponse(BaseModel):
    status: str = "success"
    user: UserResponse


class AuthLogoutResponse(BaseModel):
    status: str = "success"
    message: str = "Logged out successfully"


# =========================================================================
# --- 6. Admin User Management Models ---
# =========================================================================

class AdminUserListItem(BaseModel):
    id: str
    name: str
    full_name: Optional[str] = None
    email: str
    role: str
    is_active: bool = True
    avatar_url: Optional[str] = None
    phone: Optional[str] = None
    bio: Optional[str] = None
    preferred_language: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    quizzes_taken: int = 0
    avg_score: Optional[float] = 0.0
    last_active: Optional[str] = None
    subscription_plan: Optional[str] = None
    subscription_status: str = "free"
    subscription_amount_inr: Optional[int] = None
    subscription_expires_at: Optional[str] = None
    last_payment_id: Optional[str] = None


class AdminUserUpdateRequest(BaseModel):
    full_name: Optional[str] = Field(None, min_length=2, max_length=100)
    name: Optional[str] = Field(None, min_length=2, max_length=100)
    email: Optional[str] = None
    role: Optional[Literal["admin", "student"]] = None
    is_active: Optional[bool] = None
    avatar_url: Optional[str] = None
    phone: Optional[str] = None
    bio: Optional[str] = None
    preferred_language: Optional[str] = None

    @model_validator(mode="before")
    @classmethod
    def sync_names(cls, data: Any) -> Any:
        return _normalize_optional_name_fields(data)

    @field_validator("email")
    @classmethod
    def check_email(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return _validate_clean_email(v)

    @field_validator("avatar_url")
    @classmethod
    def check_avatar(cls, v: Optional[str]) -> Optional[str]:
        return _validate_avatar_url(v)

    @field_validator("phone")
    @classmethod
    def check_phone(cls, v: Optional[str]) -> Optional[str]:
        return _validate_phone(v)

    @field_validator("bio")
    @classmethod
    def check_bio(cls, v: Optional[str]) -> Optional[str]:
        return _validate_bio(v)

    @field_validator("preferred_language")
    @classmethod
    def check_lang(cls, v: Optional[str]) -> Optional[str]:
        return _validate_preferred_language(v)


class DeleteAccountRequest(BaseModel):
    password: Optional[str] = Field(None, min_length=1, max_length=128, description="Optional password verification before self-deletion")
    confirm_text: Optional[str] = Field(None, max_length=32, description="Optional confirmation string; if provided must be 'DELETE'")


class AdminUserStatusUpdateRequest(BaseModel):
    is_active: bool


class AdminUserHistoryItem(BaseModel):
    quiz_session_id: str
    subject: str
    topic: str
    difficulty: str
    score_percentage: float
    correct_count: int
    total_questions: int
    submitted_at: Optional[str] = None


class UserRoleUpdateRequest(BaseModel):
    role: Literal["admin", "student"]

class QuizFeedbackCreate(BaseModel):
    """Payload a user sends when they leave a comment on a question."""
    question_id: str = Field(..., description="ID of the question (e.g. 'q_1')")
    review_text: str = Field(
        ..., min_length=1, max_length=2000,
        description="Free‑form comment about the question/option wording, difficulty, etc.")
    user_id: Optional[Union[str, int]] = None


# =========================================================================
# --- 7. Leaderboard Models ---
# =========================================================================

class LeaderboardEntry(BaseModel):
    rank: int
    user_id: str
    display_name: str
    points: int
    quizzes_taken: int
    avg_score: Optional[float] = None


class LeaderboardResponse(BaseModel):
    period: str
    total_participants: int
    entries: List[LeaderboardEntry]
    me: Optional[LeaderboardEntry] = None


class TopicLeaderboardEntry(BaseModel):
    rank: int
    user_id: str
    display_name: str
    points: int
    score_percentage: float
    difficulty: str
    correct_count: int
    total_questions: int
    achieved_at: Optional[str] = None


class TopicLeaderboardResponse(BaseModel):
    subject: str
    topic: str
    period: str
    total_participants: int
    entries: List[TopicLeaderboardEntry]
    me: Optional[TopicLeaderboardEntry] = None


# =========================================================================
# --- 8. Audio Podcast Studio Models ---
# =========================================================================

class PodcastGenerateRequest(BaseModel):
    document_id: Optional[str] = Field(default=None, max_length=64)
    subject: Optional[str] = Field(default=None, max_length=120)
    topic: Optional[str] = Field(default=None, max_length=150)
    language: str = "Hinglish"
    focus_prompt: Optional[str] = Field(default=None, max_length=200)
    regenerate: bool = False

    @field_validator("language")
    @classmethod
    def validate_podcast_language(cls, v: str) -> str:
        return sanitize_language_name(v or "Hinglish", allow_auto=False)


class PodcastDialogueLine(BaseModel):
    speaker: str
    text: str
    voice_hint: str = "female"


class PodcastStudyCard(BaseModel):
    heading: str
    analogy: str = ""
    simple_explanation: str
    example: str = ""
    exam_tip: str = ""


class PodcastEpisodeResponse(BaseModel):
    id: str
    title: str
    subject: str
    topic: Optional[str] = None
    document_id: Optional[str] = None
    is_private: bool = False
    source_type: str = "admin"
    language: str
    status: str = "ready"
    summary: str
    key_takeaways: List[str] = Field(default_factory=list)
    keywords: List[str] = Field(default_factory=list)
    main_sections: List[str] = Field(default_factory=list)
    study_cards: List[PodcastStudyCard] = Field(default_factory=list)
    dialogue: List[PodcastDialogueLine] = Field(default_factory=list)
    audio_url: Optional[str] = None
    audio_available: bool = False
    tts_fallback: str = "browser_speech"
    audio_duration_seconds: int = 0
    cached: bool = False
    created_at: Optional[str] = None


class PodcastEpisodeListItem(BaseModel):
    id: str
    title: str
    subject: str
    topic: Optional[str] = None
    document_id: Optional[str] = None
    is_private: bool = False
    source_type: str = "admin"
    language: str
    status: str = "ready"
    summary: str
    keywords: List[str] = Field(default_factory=list)
    main_sections: List[str] = Field(default_factory=list)
    audio_available: bool = False
    audio_duration_seconds: int = 0
    created_at: Optional[str] = None


class PodcastLibraryResponse(BaseModel):
    admin_podcasts: List[PodcastEpisodeListItem] = Field(default_factory=list)
    my_private_podcast: Optional[PodcastEpisodeListItem] = None
    my_private_podcasts: List[PodcastEpisodeListItem] = Field(default_factory=list)
    is_pro: bool = False
    plan_name: str = "Free"
    private_podcast_limit: int = 1
    private_podcasts_used: int = 0
    can_create_private_podcast: bool = True


# =========================================================================
# --- 9. Subscription Plans & Pro Entitlement Models ---
# =========================================================================

class SubscriptionPlanItem(BaseModel):
    plan_id: str
    tier: str
    name: str
    billing_cycle: str
    duration_days: int
    amount_inr: int
    currency: str = "INR"
    subject_limit: int
    pdf_limit: int
    podcast_limit: int
    popular: bool = False
    is_active: bool = True
    sort_order: int = 0
    features: List[str] = Field(default_factory=list)


class UserEntitlementsResponse(BaseModel):
    is_pro: bool = False
    is_admin: bool = False
    plan_id: str = "free"
    plan_name: str = "Free Plan"
    billing_cycle: Optional[str] = None
    status: str = "free"
    subject_limit: int = 1
    pdf_limit: int = 1
    private_documents_count: int = 0
    pdfs_remaining: int = 0
    podcast_limit: int = 1
    private_podcasts_used: int = 0
    podcasts_remaining: int = 0
    expires_at: Optional[str] = None
    days_remaining: int = 0
    features: Dict[str, bool] = Field(default_factory=dict)


class SubscriptionCheckoutRequest(BaseModel):
    plan_id: str = Field(..., min_length=2, max_length=64)
    apply_referral_discount: bool = True
    discount_entitlement_id: Optional[str] = Field(None, max_length=36)


class SubscriptionCheckoutResponse(BaseModel):
    subscription_id: str
    order_id: str
    plan_id: str
    plan_name: str
    amount_inr: int
    amount_paise: int
    original_amount_inr: Optional[float] = None
    discount_amount_inr: float = 0.0
    applied_discount_entitlement_id: Optional[str] = None
    currency: str = "INR"
    checkout_mode: str  # "razorpay" | "manual_upi_or_admin"
    razorpay_key_id: Optional[str] = None


class SubscriptionVerifyRequest(BaseModel):
    order_id: str = Field(..., min_length=2, max_length=120)
    payment_id: str = Field(..., min_length=2, max_length=120)
    signature: str = Field(..., min_length=4, max_length=256)


class AdminGrantSubscriptionRequest(BaseModel):
    user_id: Optional[str] = None
    email: Optional[str] = None
    plan_id: str = Field(..., min_length=2, max_length=64)
    note: Optional[str] = Field(default="Activated by Admin", max_length=200)


class AdminPlanUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    amount_inr: Optional[int] = Field(default=None, ge=1, le=100000)
    duration_days: Optional[int] = Field(default=None, ge=1, le=3650)
    pdf_limit: Optional[int] = Field(default=None, ge=1, le=10000)
    podcast_limit: Optional[int] = Field(default=None, ge=1, le=10000)
    popular: Optional[bool] = None
    is_active: Optional[bool] = None


class AdminPaymentItem(BaseModel):
    id: str
    user_id: str
    user_name: str
    user_email: str
    plan_id: str
    plan_name: str
    amount_inr: int
    currency: str = "INR"
    pdf_limit: int
    podcast_limit: int
    billing_cycle: str
    status: str
    payment_provider: str
    provider_order_id: Optional[str] = None
    provider_payment_id: Optional[str] = None
    starts_at: Optional[str] = None
    expires_at: Optional[str] = None
    created_at: Optional[str] = None
