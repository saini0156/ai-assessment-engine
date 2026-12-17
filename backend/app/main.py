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

logger = logging.getLogger(__name__)

@asynccontextmanager
async def lifespan(app_instance: FastAPI):
    """Spawn non-blocking DB initialization so health checks respond immediately on cold wake."""
    if os.getenv("TESTING", "").lower() not in ["1", "true", "yes"]:
        threading.Thread(target=_bootstrap_db_background, daemon=True).start()
    yield


app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description="Smart Assessment & Quiz Engine API with AI Topic Extraction, Zero-Leak Delivery, and AI Tutor.",
    lifespan=lifespan,
)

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
app.add_middleware(GZipMiddleware, minimum_size=500)

# Security headers middleware
@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-XSS-Protection"] = "1; mode=block"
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


def _bootstrap_db_background() -> None:
    """Initialize schema and seed defaults without blocking server port binding on cold starts."""
    from app.database import Base, engine, SessionLocal
    from app.services.auth_service import seed_default_users
    db = None
    try:
        Base.metadata.create_all(bind=engine)
        _ensure_user_columns(engine)
        _ensure_document_columns(engine)
        _ensure_performance_indexes(engine)
        _ensure_private_upload_schema(engine)
        _ensure_podcast_columns(engine)
        db = SessionLocal()
        seed_default_users(db)
    except Exception as e:
        logger.warning("Background DB bootstrap skipped/failed: %s", e)
    finally:
        if db is not None:
            db.close()


@app.api_route("/", methods=["GET", "HEAD"])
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


@app.api_route("/health", methods=["GET", "HEAD"])
def health():
    return {"status": "healthy"}
