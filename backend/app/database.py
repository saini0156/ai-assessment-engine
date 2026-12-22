import os
import tempfile
from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker
from sqlalchemy.pool import NullPool

from app.config import settings

# If DATABASE_URL is set (e.g. Supabase Postgres), use it.
# Otherwise, use local SQLite in Temp directory to prevent Windows OneDrive file-locking deadlocks.
if settings.DATABASE_URL and settings.DATABASE_URL.strip():
    db_url = settings.DATABASE_URL.strip()
    is_sqlite = db_url.startswith("sqlite")
    if is_sqlite:
        connect_args = {"check_same_thread": False, "timeout": 20}
    else:
        connect_args = {"connect_timeout": 5}
        # PgBouncer / Supabase Transaction Pooler (port 6543 or pooler host) requires disabling server-side prepared statements
        use_serverless_pool = (
            settings.DB_USE_NULLPOOL
            or settings.IS_VERCEL
            or ":6543/" in db_url
            or "pooler.supabase.com" in db_url
        )
        if use_serverless_pool:
            connect_args["prepare_threshold"] = None
else:
    temp_db_path = os.path.join(tempfile.gettempdir(), "quiz_pro_engine.db").replace("\\", "/")
    db_url = f"sqlite:///{temp_db_path}"
    is_sqlite = True
    connect_args = {"check_same_thread": False, "timeout": 20}

# Create database engine
engine_kwargs = {
    "echo": settings.DB_ECHO,
    "connect_args": connect_args,
    "pool_pre_ping": not is_sqlite,
}
if not is_sqlite:
    if (
        settings.DB_USE_NULLPOOL
        or settings.IS_VERCEL
        or ":6543/" in db_url
        or "pooler.supabase.com" in db_url
    ):
        engine_kwargs["poolclass"] = NullPool
    else:
        engine_kwargs.update({
            "pool_size": settings.DB_POOL_SIZE,
            "max_overflow": settings.DB_MAX_OVERFLOW,
            "pool_timeout": settings.DB_POOL_TIMEOUT,
        })

engine = create_engine(db_url, **engine_kwargs)


# Create database session factory
SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False,
)


# Base class for all database models
class Base(DeclarativeBase):
    pass


# Database dependency for FastAPI
def get_db():
    db = SessionLocal()

    try:
        yield db
    finally:
        db.close()