import logging
import os
import threading
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from app.config import settings, DEFAULT_JWT_SECRET
from app.api.auth import router as auth_router
from app.api.admin import router as admin_router
from app.api.syllabus import router as syllabus_router
from app.api.quiz import router as quiz_router
from app.api.tutor import router as tutor_router
from app.api.leaderboard import router as leaderboard_router

logger = logging.getLogger(__name__)

app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description="Smart Assessment & Quiz Engine API with AI Topic Extraction, Zero-Leak Delivery, and AI Tutor."
)

# Parse allowed frontend origins from settings
origins = [o.strip() for o in settings.FRONTEND_ORIGINS.split(",") if o.strip()]
if not origins:
    origins = ["http://localhost:3000"]

# Enable CORS for Rahul's Next.js frontend (spec-compliant for credentials & auth headers)
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(GZipMiddleware, minimum_size=500)

# Include all API routers under /api/v1
app.include_router(auth_router, prefix=settings.API_V1_PREFIX)
app.include_router(admin_router, prefix=settings.API_V1_PREFIX)
app.include_router(syllabus_router, prefix=settings.API_V1_PREFIX)
app.include_router(quiz_router, prefix=settings.API_V1_PREFIX)
app.include_router(tutor_router, prefix=settings.API_V1_PREFIX)
app.include_router(leaderboard_router, prefix=settings.API_V1_PREFIX)

def _bootstrap_db_background() -> None:
    """Initialize schema and seed defaults without blocking server port binding on cold starts."""
    from app.database import Base, engine, SessionLocal
    from app.services.auth_service import seed_default_users
    db = None
    try:
        Base.metadata.create_all(bind=engine)
        db = SessionLocal()
        seed_default_users(db)
    except Exception as e:
        logger.warning("Background DB bootstrap skipped/failed: %s", e)
    finally:
        if db is not None:
            db.close()


@app.on_event("startup")
def on_startup():
    """Spawn non-blocking DB initialization so health checks respond immediately on cold wake."""
    if os.getenv("TESTING", "").lower() in ["1", "true", "yes"]:
        return
    if settings.JWT_SECRET_KEY == DEFAULT_JWT_SECRET:
        logger.warning("SECURITY WARNING: Default JWT_SECRET_KEY is active. Set JWT_SECRET_KEY in environment.")
    threading.Thread(target=_bootstrap_db_background, daemon=True).start()


@app.api_route("/", methods=["GET", "HEAD"])
def root():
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
