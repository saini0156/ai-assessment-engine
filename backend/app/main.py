from contextlib import asynccontextmanager
import logging
import os
import threading
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from app.config import settings
from app.api.auth import router as auth_router
from app.api.admin import router as admin_router
from app.api.syllabus import router as syllabus_router
from app.api.quiz import router as quiz_router
from app.api.tutor import router as tutor_router
from app.api.leaderboard import router as leaderboard_router
from app.api.podcast import router as podcast_router
from app.api.subscriptions import router as subscriptions_router
from app.api.referrals import router as referrals_router
from app.api.wallet import router as wallet_router
from app.api.admin_referrals import router as admin_referrals_router

logger = logging.getLogger(__name__)

@asynccontextmanager
async def lifespan(app_instance: FastAPI):
    """Initialize DB safely: non-blocking background thread on persistent servers, cold-start safe on Vercel."""
    if os.getenv("TESTING", "").lower() not in ["1", "true", "yes"]:
        if settings.IS_VERCEL:
            _bootstrap_db_background()
        else:
            threading.Thread(target=_bootstrap_db_background, daemon=True).start()
    yield


_hide_api_docs = (
    settings.ENVIRONMENT == "production"
    and os.getenv("TESTING", "").lower() not in ("1", "true", "yes")
)

app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description="Smart Assessment & Quiz Engine API with AI Topic Extraction, Zero-Leak Delivery, and AI Tutor.",
    lifespan=lifespan,
    docs_url=None if _hide_api_docs else "/docs",
    redoc_url=None if _hide_api_docs else "/redoc",
    openapi_url=None if _hide_api_docs else "/openapi.json",
)

class _RequestSizeLimitMiddleware:
    """Enforce bounded request body sizes before payload buffering."""

    def __init__(self, app_instance):
        self.app = app_instance

    @staticmethod
    def _max_bytes_for_path(path: str) -> int:
        if path.endswith("/upload-pdf") or path.endswith("/upload-my-pdf") or path.endswith("/podcast/generate"):
            return max(1024, int(settings.MAX_UPLOAD_BODY_BYTES))
        return max(1024, int(settings.MAX_JSON_BODY_BYTES))

    @staticmethod
    async def _send_413(send, max_bytes: int) -> None:
        import json
        body = json.dumps({
            "detail": f"Request payload exceeds maximum allowed size of {max_bytes} bytes.",
            "error_code": "PAYLOAD_TOO_LARGE",
        }).encode("utf-8")
        await send({
            "type": "http.response.start",
            "status": 413,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode("ascii")),
            ],
        })
        await send({"type": "http.response.body", "body": body, "more_body": False})

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http" or scope.get("method") not in {"POST", "PUT", "PATCH"}:
            await self.app(scope, receive, send)
            return

        max_bytes = self._max_bytes_for_path(scope.get("path", ""))
        headers = {k.lower(): v for k, v in scope.get("headers", [])}
        raw_cl = headers.get(b"content-length")
        if raw_cl is not None:
            try:
                if int(raw_cl.decode("ascii")) > max_bytes:
                    await self._send_413(send, max_bytes)
                    return
            except ValueError:
                pass

        received_bytes = 0
        response_started = False

        async def limited_receive():
            nonlocal received_bytes
            message = await receive()
            if message.get("type") == "http.request":
                received_bytes += len(message.get("body", b""))
                if received_bytes > max_bytes:
                    raise _PayloadTooLargeError(max_bytes)
            return message

        async def tracked_send(message):
            nonlocal response_started
            if message.get("type") == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracked_send)
        except _PayloadTooLargeError as exc:
            if not response_started:
                await self._send_413(send, exc.max_bytes)


class _PayloadTooLargeError(Exception):
    def __init__(self, max_bytes: int):
        self.max_bytes = max_bytes


# Parse allowed frontend origins from settings
origins = [o.strip() for o in settings.FRONTEND_ORIGINS.split(",") if o.strip()]
if not origins:
    origins = ["http://localhost:3000"]

# Enable CORS for Rahul's Next.js frontend (spec-compliant for credentials & auth headers)
# SECURITY: Removed allow_origin_regex to prevent subdomain takeover attacks
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept", "Origin", "X-Requested-With"],
    expose_headers=["X-Request-ID"],
    max_age=3600,
)
app.add_middleware(_RequestSizeLimitMiddleware)
app.add_middleware(GZipMiddleware, minimum_size=500)

# Security headers middleware
@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Content-Security-Policy"] = "frame-ancestors 'none'"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
    if settings.ENVIRONMENT == "production":
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains; preload"
    return response

# Global exception handler - never expose internals in production
@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s: %s", request.method, request.url.path, exc)
    if settings.ENVIRONMENT == "production":
        return JSONResponse(
            status_code=500,
            content={"detail": "Internal server error", "error_code": "INTERNAL_ERROR"}
        )
    return JSONResponse(
        status_code=500,
        content={"detail": str(exc), "error_code": "INTERNAL_ERROR"}
    )

# Include all API routers under /api/v1
app.include_router(auth_router, prefix=settings.API_V1_PREFIX)
app.include_router(admin_router, prefix=settings.API_V1_PREFIX)
app.include_router(syllabus_router, prefix=settings.API_V1_PREFIX)
app.include_router(quiz_router, prefix=settings.API_V1_PREFIX)
app.include_router(tutor_router, prefix=settings.API_V1_PREFIX)
app.include_router(leaderboard_router, prefix=settings.API_V1_PREFIX)
app.include_router(podcast_router, prefix=settings.API_V1_PREFIX)
app.include_router(subscriptions_router, prefix=settings.API_V1_PREFIX)
app.include_router(referrals_router, prefix=settings.API_V1_PREFIX)
app.include_router(wallet_router, prefix=settings.API_V1_PREFIX)
app.include_router(admin_referrals_router, prefix=settings.API_V1_PREFIX)


def _ensure_user_columns(engine) -> None:
    """Idempotently add password reset and profile columns on users when DB predates migrations."""
    from sqlalchemy import inspect, text

    inspector = inspect(engine)
    if "users" not in inspector.get_table_names():
        return
    existing = {col["name"] for col in inspector.get_columns("users")}
    ts_type = "TIMESTAMPTZ" if engine.dialect.name == "postgresql" else "DATETIME"
    column_specs = [
        ("password_reset_token", "VARCHAR(128)", "CREATE INDEX IF NOT EXISTS ix_users_password_reset_token ON users (password_reset_token)"),
        ("password_reset_expires", ts_type, None),
        ("avatar_url", "TEXT", None),
        ("phone", "VARCHAR(30)", None),
        ("bio", "VARCHAR(500)", None),
        ("preferred_language", "VARCHAR(40)", None),
        ("pending_email", "VARCHAR(255)", None),
        ("email_change_token", "VARCHAR(128)", "CREATE INDEX IF NOT EXISTS ix_users_email_change_token ON users (email_change_token)"),
        ("email_change_expires", ts_type, None),
        ("updated_at", ts_type, None),
    ]
    with engine.begin() as conn:
        for col_name, col_type, index_sql in column_specs:
            if col_name not in existing:
                conn.execute(text(f"ALTER TABLE users ADD COLUMN {col_name} {col_type}"))
            if index_sql:
                conn.execute(text(index_sql))


def _ensure_schema_columns(engine) -> None:
    """Idempotently add missing columns across users and questions when DB predates migrations."""
    from sqlalchemy import inspect, text

    _ensure_user_columns(engine)
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "questions" in tables:
        q_cols = {col["name"] for col in inspector.get_columns("questions")}
        with engine.begin() as conn:
            if "language" not in q_cols:
                conn.execute(text("ALTER TABLE questions ADD COLUMN language VARCHAR(40) NOT NULL DEFAULT 'English'"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_questions_language ON questions (language)"))


_ensure_password_reset_columns = _ensure_user_columns


def _ensure_document_columns(engine) -> None:
    """Idempotently add file_hash deduplication column on documents when DB predates migration 005."""
    from sqlalchemy import inspect, text

    inspector = inspect(engine)
    if "documents" not in inspector.get_table_names():
        return
    existing = {col["name"] for col in inspector.get_columns("documents")}
    with engine.begin() as conn:
        if "file_hash" not in existing:
            conn.execute(text("ALTER TABLE documents ADD COLUMN file_hash VARCHAR(64)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_documents_file_hash ON documents (file_hash)"))


def _ensure_performance_indexes(engine) -> None:
    """Idempotently create composite indexes for fast insights, mistake lookup, leaderboard, and question bank queries."""
    from sqlalchemy import inspect, text

    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    statements = []
    if "quiz_sessions" in tables:
        statements.extend([
            "CREATE INDEX IF NOT EXISTS ix_quiz_sessions_user_status_submitted ON quiz_sessions (user_id, status, submitted_at)",
            "CREATE INDEX IF NOT EXISTS ix_quiz_sessions_status_submitted_qcount ON quiz_sessions (status, total_questions, submitted_at)",
        ])
    if "quiz_answers" in tables:
        statements.append(
            "CREATE INDEX IF NOT EXISTS ix_quiz_answers_sq_correct ON quiz_answers (session_question_id, is_correct)"
        )
    if "questions" in tables:
        statements.append(
            "CREATE INDEX IF NOT EXISTS ix_questions_subject_topic_active ON questions (subject_id, topic_id, is_active, language)"
        )
    if not statements:
        return
    with engine.begin() as conn:
        for stmt in statements:
            conn.execute(text(stmt))


def _ensure_private_upload_schema(engine) -> None:
    """Idempotently add is_private column + scoped subject uniqueness for student private uploads."""
    from sqlalchemy import inspect, text

    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "subjects" not in tables:
        return

    existing = {col["name"] for col in inspector.get_columns("subjects")}
    with engine.begin() as conn:
        if "is_private" not in existing:
            conn.execute(text("ALTER TABLE subjects ADD COLUMN is_private BOOLEAN NOT NULL DEFAULT FALSE"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_subjects_is_private ON subjects (is_private)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_subjects_owner_private ON subjects (created_by, is_private)"))

        if engine.dialect.name == "postgresql":
            conn.execute(text("ALTER TABLE subjects DROP CONSTRAINT IF EXISTS subjects_name_key"))
            conn.execute(text("DROP INDEX IF EXISTS ix_subjects_name"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_subjects_name ON subjects (name)"))
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_subjects_public_name "
                "ON subjects (lower(name)) WHERE is_private = FALSE"
            ))
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_subjects_private_owner_name "
                "ON subjects (created_by, lower(name)) WHERE is_private = TRUE"
            ))


def _ensure_podcast_columns(engine) -> None:
    """Idempotently add keywords_json and main_sections_json columns to podcast_episodes."""
    from sqlalchemy import inspect, text

    inspector = inspect(engine)
    if "podcast_episodes" not in set(inspector.get_table_names()):
        return
    existing = {col["name"] for col in inspector.get_columns("podcast_episodes")}
    with engine.begin() as conn:
        if "keywords_json" not in existing:
            conn.execute(text("ALTER TABLE podcast_episodes ADD COLUMN keywords_json TEXT NOT NULL DEFAULT '[]'"))
        if "main_sections_json" not in existing:
            conn.execute(text("ALTER TABLE podcast_episodes ADD COLUMN main_sections_json TEXT NOT NULL DEFAULT '[]'"))
        if "study_cards_json" not in existing:
            conn.execute(text("ALTER TABLE podcast_episodes ADD COLUMN study_cards_json TEXT NOT NULL DEFAULT '[]'"))


def _ensure_security_schema(engine) -> None:
    """Idempotently add security hardening columns and tables for serverless auth & rate limiting."""
    from sqlalchemy import inspect, text
    from app.models.security_state import RevokedToken, RateLimitBucket  # noqa: F401

    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    ts_type = "TIMESTAMPTZ" if engine.dialect.name == "postgresql" else "DATETIME"
    with engine.begin() as conn:
        if "users" in tables:
            user_cols = {col["name"] for col in inspector.get_columns("users")}
            if "tokens_valid_after" not in user_cols:
                conn.execute(text(f"ALTER TABLE users ADD COLUMN tokens_valid_after {ts_type}"))
        if "quiz_sessions" in tables:
            qs_cols = {col["name"] for col in inspector.get_columns("quiz_sessions")}
            if "expires_at" not in qs_cols:
                conn.execute(text(f"ALTER TABLE quiz_sessions ADD COLUMN expires_at {ts_type}"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_quiz_sessions_expires_at ON quiz_sessions (expires_at)"))


def _ensure_referral_schema(engine) -> None:
    """Idempotently add Refer & Earn columns on user_subscriptions and ensure default settings row."""
    from sqlalchemy import inspect, text

    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "user_subscriptions" in tables:
        sub_cols = {col["name"] for col in inspector.get_columns("user_subscriptions")}
        with engine.begin() as conn:
            if "original_amount_inr" not in sub_cols:
                conn.execute(text("ALTER TABLE user_subscriptions ADD COLUMN original_amount_inr NUMERIC(10, 2)"))
            if "discount_amount_inr" not in sub_cols:
                conn.execute(text("ALTER TABLE user_subscriptions ADD COLUMN discount_amount_inr NUMERIC(10, 2) NOT NULL DEFAULT 0.00"))
            if "final_amount_paise" not in sub_cols:
                conn.execute(text("ALTER TABLE user_subscriptions ADD COLUMN final_amount_paise INTEGER"))
            if "discount_entitlement_id" not in sub_cols:
                conn.execute(text("ALTER TABLE user_subscriptions ADD COLUMN discount_entitlement_id VARCHAR(36)"))


def _bootstrap_db_background() -> None:
    """Initialize schema and seed defaults without blocking server port binding on cold starts."""
    from app.database import Base, engine, SessionLocal
    from app.services.auth_service import seed_default_users
    db = None
    try:
        Base.metadata.create_all(bind=engine)
        _ensure_schema_columns(engine)
        _ensure_security_schema(engine)
        _ensure_document_columns(engine)
        _ensure_performance_indexes(engine)
        _ensure_private_upload_schema(engine)
        _ensure_podcast_columns(engine)
        _ensure_referral_schema(engine)
        db = SessionLocal()
        seed_default_users(db)
    except Exception as e:
        logger.warning("Background DB bootstrap skipped/failed: %s", e)
    finally:
        if db is not None:
            db.close()


@app.get("/")
@app.head("/", include_in_schema=False)
def root():
    # Minimal info in production
    if settings.ENVIRONMENT == "production":
        return {"status": "online"}
    return {
        "status": "online",
        "project": settings.PROJECT_NAME,
        "docs_url": "/docs",
        "active_provider": settings.DEFAULT_PROVIDER,
        "api_v1": settings.API_V1_PREFIX
    }


@app.get("/health")
@app.head("/health", include_in_schema=False)
def health():
    return {"status": "healthy"}
