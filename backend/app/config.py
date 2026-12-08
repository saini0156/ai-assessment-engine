import os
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

DEFAULT_JWT_SECRET = "quizengine-jwt-super-secret-key-production-2026"


class Settings:
    PROJECT_NAME: str = "AI-Powered Smart Assessment & Quiz Engine"
    VERSION: str = "1.0.0"
    API_V1_PREFIX: str = "/api/v1"
    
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
    DB_USE_NULLPOOL: bool = os.getenv("DB_USE_NULLPOOL", "false").lower() == "true"
    REDIS_URL: str = os.getenv("REDIS_URL", "").strip()
    QUIZ_RATE_LIMIT_PER_MIN: int = int(os.getenv("QUIZ_RATE_LIMIT_PER_MIN", "15"))
    QUIZ_FRESH_RATE_LIMIT_PER_MIN: int = int(os.getenv("QUIZ_FRESH_RATE_LIMIT_PER_MIN", "5"))

    # Authentication & JWT Security
    JWT_SECRET_KEY: str = (os.getenv("JWT_SECRET_KEY", "") or "").strip() or DEFAULT_JWT_SECRET
    JWT_ALGORITHM: str = os.getenv("JWT_ALGORITHM", "HS256")
    ACCESS_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "1440"))
    GOOGLE_CLIENT_ID: str = os.getenv("GOOGLE_CLIENT_ID", "")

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

settings = Settings()
