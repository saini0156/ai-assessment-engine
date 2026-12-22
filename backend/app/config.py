import os
import re
from pathlib import Path
from typing import List
from dotenv import load_dotenv

# Search for .env in backend root first, then current working directory
_backend_dir = Path(__file__).resolve().parent.parent
_env_path = _backend_dir / ".env"
if _env_path.exists():
    load_dotenv(dotenv_path=_env_path)
else:
    load_dotenv()

# No default JWT secret - must be set via environment variable
# DEFAULT_JWT_SECRET = "quizengine-jwt-super-secret-key-production-2026"  # REMOVED - SECURITY RISK

# Environment detection
ENVIRONMENT: str = os.getenv("ENVIRONMENT", "development").strip().lower()
IS_VERCEL: bool = bool(os.getenv("VERCEL") or os.getenv("VERCEL_ENV"))
_ALLOWED_JWT_ALGORITHMS = {"HS256", "HS384", "HS512"}


class Settings:
    APP_NAME: str = os.getenv("APP_NAME", "KPNexora").strip() or "KPNexora"
    PROJECT_NAME: str = f"{APP_NAME} - AI Smart Assessment & Quiz Engine"
    VERSION: str = "1.0.0"
    API_V1_PREFIX: str = "/api/v1"
    ENVIRONMENT: str = ENVIRONMENT
    IS_VERCEL: bool = IS_VERCEL
    
    # AI API Keys (Supports single or multi-key comma/newline/space separated or numbered keys)
    OPENAI_API_KEY: str = os.getenv("OPENAI_API_KEY", "")

    # FreeLLMAPI Local / Cloud Gateway
    FREELLMAPI_URL: str = os.getenv("FREELLMAPI_URL", "").strip().strip('"').strip("'")
    FREELLMAPI_KEY: str = os.getenv("FREELLMAPI_KEY", "").strip().strip('"').strip("'")

    # CORS, Cache & Database
    FRONTEND_ORIGINS: str = os.getenv("FRONTEND_ORIGINS", "http://localhost:3000")
    DATABASE_URL: str = os.getenv("DATABASE_URL", "")
    DB_ECHO: bool = os.getenv("DB_ECHO", "false").lower() == "true"
    DB_POOL_SIZE: int = int(os.getenv("DB_POOL_SIZE", "20"))
    DB_MAX_OVERFLOW: int = int(os.getenv("DB_MAX_OVERFLOW", "30"))
    DB_POOL_TIMEOUT: int = int(os.getenv("DB_POOL_TIMEOUT", "30"))
    DB_USE_NULLPOOL: bool = os.getenv("DB_USE_NULLPOOL", "true" if IS_VERCEL else "false").lower() == "true"
    REDIS_URL: str = os.getenv("REDIS_URL", "").strip()
    QUIZ_RATE_LIMIT_PER_MIN: int = int(os.getenv("QUIZ_RATE_LIMIT_PER_MIN", "15"))
    QUIZ_FRESH_RATE_LIMIT_PER_MIN: int = int(os.getenv("QUIZ_FRESH_RATE_LIMIT_PER_MIN", "5"))
    AUTH_LOGIN_RATE_LIMIT_PER_MIN: int = int(os.getenv("AUTH_LOGIN_RATE_LIMIT_PER_MIN", "10"))
    AUTH_SIGNUP_RATE_LIMIT_PER_MIN: int = int(os.getenv("AUTH_SIGNUP_RATE_LIMIT_PER_MIN", "6"))
    FORGOT_PASSWORD_RATE_LIMIT_PER_MIN: int = int(os.getenv("FORGOT_PASSWORD_RATE_LIMIT_PER_MIN", "5"))
    TUTOR_RATE_LIMIT_PER_MIN: int = int(os.getenv("TUTOR_RATE_LIMIT_PER_MIN", "20"))
    UPLOAD_RATE_LIMIT_PER_MIN: int = int(os.getenv("UPLOAD_RATE_LIMIT_PER_MIN", "6"))
    FEEDBACK_RATE_LIMIT_PER_MIN: int = int(os.getenv("FEEDBACK_RATE_LIMIT_PER_MIN", "15"))
    QUIZ_SESSION_TTL_SECONDS: int = int(os.getenv("QUIZ_SESSION_TTL_SECONDS", str(6 * 3600)))
    MAX_JSON_BODY_BYTES: int = int(os.getenv("MAX_JSON_BODY_BYTES", str(2 * 1024 * 1024)))
    MAX_UPLOAD_BODY_BYTES: int = int(os.getenv("MAX_UPLOAD_BODY_BYTES", str(12 * 1024 * 1024)))

    # Authentication & JWT Security
    JWT_SECRET_KEY: str = os.getenv("JWT_SECRET_KEY", "").strip()
    JWT_ALGORITHM: str = os.getenv("JWT_ALGORITHM", "HS256").strip().upper()
    JWT_ISSUER: str = os.getenv("JWT_ISSUER", "kpnexora").strip() or "kpnexora"
    JWT_AUDIENCE: str = os.getenv("JWT_AUDIENCE", "kpnexora-api").strip() or "kpnexora-api"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "1440"))
    GOOGLE_CLIENT_ID: str = os.getenv("GOOGLE_CLIENT_ID", "")

    def __init__(self):
        # Validate critical settings at initialization
        if not self.JWT_SECRET_KEY:
            raise RuntimeError(
                "JWT_SECRET_KEY must be set in environment. "
                "Generate a secure key: python -c \"import secrets; print(secrets.token_urlsafe(48))\""
            )
        if len(self.JWT_SECRET_KEY) < 32:
            raise RuntimeError("JWT_SECRET_KEY must be at least 32 characters long")
        if self.JWT_ALGORITHM not in _ALLOWED_JWT_ALGORITHMS:
            raise RuntimeError(
                f"SECURITY ERROR: Unsupported JWT_ALGORITHM '{self.JWT_ALGORITHM}'. "
                f"Allowed algorithms: {sorted(_ALLOWED_JWT_ALGORITHMS)}"
            )
        is_testing = os.getenv("TESTING", "").lower() in ("1", "true", "yes")
        if self.ENVIRONMENT == "production" and not is_testing:
            if self.JWT_SECRET_KEY == "quizengine-jwt-super-secret-key-production-2026":
                raise RuntimeError("SECURITY ERROR: Default JWT_SECRET_KEY detected. Set a secure JWT_SECRET_KEY in .env")
            if not self.DATABASE_URL or self.DATABASE_URL.strip().lower().startswith("sqlite"):
                raise RuntimeError("SECURITY ERROR: Production environment requires a persistent PostgreSQL DATABASE_URL.")

    @property
    def GROQ_API_KEYS(self) -> List[str]:
        """Returns all configured Groq API keys for load balancing and rate limit failover."""
        import re
        keys = []
        raw = os.getenv("GROQ_API_KEYS", "") or os.getenv("GROQ_API_KEY", "")
        if raw:
            parts = re.split(r'[,;\n\r\s]+', raw)
            for k in parts:
                k_clean = k.strip().strip('"').strip("'")
                if k_clean and k_clean not in keys:
                    keys.append(k_clean)
        # Also check numbered environment variables GROQ_API_KEY_1, GROQ_API_KEY_2, etc.
        idx = 1
        while True:
            numbered = os.getenv(f"GROQ_API_KEY_{idx}")
            if not numbered:
                break
            n_clean = numbered.strip().strip('"').strip("'")
            if n_clean and n_clean not in keys:
                keys.append(n_clean)
            idx += 1
        return keys

    @property
    def GROQ_API_KEY(self) -> str:
        """Returns the primary Groq API key (first key from pool)."""
        pool = self.GROQ_API_KEYS
        return pool[0] if pool else ""

    @property
    def GEMINI_API_KEYS(self) -> List[str]:
        """Returns all configured Gemini API keys for failover."""
        import re
        keys = []
        raw = os.getenv("GEMINI_API_KEYS", "") or os.getenv("GEMINI_API_KEY", "")
        if raw:
            parts = re.split(r'[,;\n\r\s]+', raw)
            for k in parts:
                k_clean = k.strip().strip('"').strip("'")
                if k_clean and k_clean not in keys:
                    keys.append(k_clean)
        idx = 1
        while True:
            numbered = os.getenv(f"GEMINI_API_KEY_{idx}")
            if not numbered:
                break
            n_clean = numbered.strip().strip('"').strip("'")
            if n_clean and n_clean not in keys:
                keys.append(n_clean)
            idx += 1
        return keys

    @property
    def GEMINI_API_KEY(self) -> str:
        """Returns the primary clean single Gemini API key (first key from pool)."""
        pool = self.GEMINI_API_KEYS
        return pool[0] if pool else ""
    
    # Mode: "mock", "gemini", "groq", "openai"
    DEFAULT_PROVIDER: str = os.getenv("DEFAULT_PROVIDER", "groq" if os.getenv("GROQ_API_KEY") else ("gemini" if os.getenv("GEMINI_API_KEY") else "mock"))

    # Email Configuration (Resend primary, optional HTTPS webhook / Gmail SMTP fallback)
    RESEND_API_KEY: str = os.getenv("RESEND_API_KEY", "").strip()
    EMAIL_FROM: str = os.getenv("EMAIL_FROM", "noreply@yourdomain.com").strip()
    FRONTEND_URL: str = os.getenv("FRONTEND_URL", "http://localhost:3000").strip()
    EMAIL_DEV_PRINT_ONLY: bool = os.getenv("EMAIL_DEV_PRINT_ONLY", "false").strip().lower() == "true"
    EMAIL_WEBHOOK_URL: str = os.getenv("EMAIL_WEBHOOK_URL", "").strip()
    EMAIL_WEBHOOK_SECRET: str = os.getenv("EMAIL_WEBHOOK_SECRET", "").strip()
    SMTP_EMAIL: str = os.getenv("SMTP_EMAIL", "").strip()
    SMTP_APP_PASSWORD: str = os.getenv("SMTP_APP_PASSWORD", "").strip()

    # Supabase Storage Configuration (Optional cloud PDF storage)
    SUPABASE_URL: str = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    SUPABASE_SERVICE_ROLE_KEY: str = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    SUPABASE_STORAGE_BUCKET: str = os.getenv("SUPABASE_STORAGE_BUCKET", "markmind-pdfs").strip() or "markmind-pdfs"

    # Payments / Subscriptions (Razorpay optional; manual Admin grant works out-of-the-box)
    RAZORPAY_KEY_ID: str = os.getenv("RAZORPAY_KEY_ID", "").strip()
    RAZORPAY_KEY_SECRET: str = os.getenv("RAZORPAY_KEY_SECRET", "").strip()
    RAZORPAY_WEBHOOK_SECRET: str = os.getenv("RAZORPAY_WEBHOOK_SECRET", "").strip()

settings = Settings()
