import logging
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Set
from app.config import settings
from app.models.schemas import InternalQuizSession

logger = logging.getLogger(__name__)


class _CompositeSubmitLock:
    """Acquires local threading lock and, when Redis is enabled, a distributed Redis lock."""

    def __init__(self, local_lock: threading.Lock, redis_lock: Any = None):
        self._local_lock = local_lock
        self._redis_lock = redis_lock

    def __enter__(self):
        self._local_lock.acquire()
        if self._redis_lock is not None:
            try:
                self._redis_lock.acquire(blocking=True, blocking_timeout=5)
            except Exception as exc:
                logger.warning("Redis submit lock acquire failed; continuing with local lock: %s", exc)
                self._redis_lock = None
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        if self._redis_lock is not None:
            try:
                self._redis_lock.release()
            except Exception:
                pass
        self._local_lock.release()
        return False


class SessionStore:
    """
    Zero-Leak Server-Side Session Storage with optional Redis sharing,
    bounded in-memory TTL cache, and PostgreSQL fallback.
    """

    def __init__(
        self,
        ttl_seconds: float = 6 * 3600,
        max_sessions: int = 10000,
        max_sessions_per_user: int = 50,
        redis_client: Any = None,
    ):
        self._sessions: Dict[str, InternalQuizSession] = {}
        self._timestamps: Dict[str, float] = {}
        self._submitted_ids: Set[str] = set()
        self._user_session_counts: Dict[str, int] = {}  # Track sessions per user
        self._lock = threading.Lock()
        self._submit_locks: Dict[str, threading.Lock] = {}
        self._ttl_seconds = ttl_seconds
        self._max_sessions = max_sessions
        self._max_sessions_per_user = max_sessions_per_user
        self._redis = redis_client
        self._redis_init_attempted = redis_client is not None

    def _get_redis(self) -> Any:
        if self._redis is not None:
            return self._redis
        if self._redis_init_attempted:
            return None
        self._redis_init_attempted = True
        redis_url = (getattr(settings, "REDIS_URL", "") or "").strip()
        if not redis_url:
            return None
        try:
            import redis  # type: ignore

            client = redis.Redis.from_url(
                redis_url,
                decode_responses=True,
                socket_connect_timeout=2,
                socket_timeout=2,
            )
            client.ping()
            self._redis = client
            logger.info("SessionStore connected to Redis for multi-worker session sharing.")
        except Exception as exc:
            logger.warning("Redis unavailable (%s); using in-memory + PostgreSQL SessionStore.", exc)
            self._redis = None
        return self._redis

    @staticmethod
    def _session_user_key(session: Optional[InternalQuizSession]) -> str:
        if session is None:
            return "anonymous"
        return (
            getattr(session, "owner_user_id", None)
            or getattr(session, "user_id", None)
            or "anonymous"
        )

    def _drop_locked(self, sid: str, *, clear_submitted: bool = True) -> bool:
        """Remove a session and its locks from memory (caller must hold self._lock)."""
        if clear_submitted:
            self._submitted_ids.discard(sid)
        self._submit_locks.pop(sid, None)
        self._timestamps.pop(sid, None)

        # Decrement user session count
        session = self._sessions.pop(sid, None)
        if session:
            user_id = self._session_user_key(session)
            self._user_session_counts[user_id] = max(0, self._user_session_counts.get(user_id, 1) - 1)
            if self._user_session_counts[user_id] == 0:
                self._user_session_counts.pop(user_id, None)
            return True
        return False

    def _evict_locked(self, now: float) -> None:
        """Evict expired sessions and cap total cached sessions (caller must hold self._lock)."""
        expired = [
            sid for sid, ts in list(self._timestamps.items())
            if (now - ts) > self._ttl_seconds
        ]
        for sid in expired:
            self._drop_locked(sid)

        # Global session limit
        while len(self._sessions) > self._max_sessions:
            oldest_sid = next(iter(self._sessions))
            self._drop_locked(oldest_sid)

    @staticmethod
    def _is_session_expired(session: InternalQuizSession) -> bool:
        expires_at = getattr(session, "expires_at", None)
        if expires_at is None:
            return False
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        return datetime.now(timezone.utc) >= expires_at

    def _save_local(self, session: InternalQuizSession) -> None:
        now = time.monotonic()
        user_id = self._session_user_key(session)

        with self._lock:
            # Check if this is a new session for this user
            is_new_session = session.quiz_session_id not in self._sessions

            # Enforce per-user session limit
            if is_new_session:
                user_count = self._user_session_counts.get(user_id, 0)
                if user_count >= self._max_sessions_per_user:
                    # Evict oldest session for this user
                    user_sessions = [
                        (sid, ts) for sid, ts in self._timestamps.items()
                        if self._session_user_key(self._sessions.get(sid)) == user_id
                    ]
                    if user_sessions:
                        oldest_user_sid = min(user_sessions, key=lambda x: x[1])[0]
                        self._drop_locked(oldest_user_sid)
            
            self._sessions.pop(session.quiz_session_id, None)
            self._sessions[session.quiz_session_id] = session
            self._timestamps[session.quiz_session_id] = now
            
            # Update user session count
            if is_new_session:
                self._user_session_counts[user_id] = self._user_session_counts.get(user_id, 0) + 1
            
            self._evict_locked(now)

    def save_session(self, session: InternalQuizSession) -> None:
        self._save_local(session)
        r = self._get_redis()
        if r is not None:
            try:
                r.setex(
                    f"quiz:session:{session.quiz_session_id}",
                    max(60, int(self._ttl_seconds)),
                    session.model_dump_json(),
                )
            except Exception as exc:
                logger.warning("Redis save_session failed: %s", exc)

    def get_submit_lock(self, quiz_session_id: str) -> _CompositeSubmitLock:
        with self._lock:
            lock = self._submit_locks.get(quiz_session_id)
            if lock is None:
                lock = threading.Lock()
                self._submit_locks[quiz_session_id] = lock
        redis_lock = None
        r = self._get_redis()
        if r is not None:
            try:
                redis_lock = r.lock(f"quiz:lock:{quiz_session_id}", timeout=15)
            except Exception:
                redis_lock = None
        return _CompositeSubmitLock(lock, redis_lock)

    def is_submitted(self, quiz_session_id: str) -> bool:
        with self._lock:
            if quiz_session_id in self._submitted_ids:
                return True
        r = self._get_redis()
        if r is not None:
            try:
                if r.exists(f"quiz:submitted:{quiz_session_id}"):
                    with self._lock:
                        self._submitted_ids.add(quiz_session_id)
                    return True
            except Exception as exc:
                logger.warning("Redis is_submitted check failed: %s", exc)
        try:
            from app.services.db_service import db_service
            db_state = db_service.get_quiz_session_status(quiz_session_id)
            if db_state and db_state.get("status") == "submitted":
                self.mark_submitted(quiz_session_id)
                return True
        except Exception:
            pass
        return False

    def mark_submitted(self, quiz_session_id: str) -> None:
        with self._lock:
            self._submitted_ids.add(quiz_session_id)
        r = self._get_redis()
        if r is not None:
            try:
                r.setex(
                    f"quiz:submitted:{quiz_session_id}",
                    max(60, int(self._ttl_seconds)),
                    "1",
                )
            except Exception as exc:
                logger.warning("Redis mark_submitted failed: %s", exc)

    def get_session(self, quiz_session_id: str) -> Optional[InternalQuizSession]:
        # 1. Fast path: local in-memory lookup (~0.001ms)
        now = time.monotonic()
        with self._lock:
            cached = self._sessions.get(quiz_session_id)
            ts = self._timestamps.get(quiz_session_id)
            if cached is not None and ts is not None and (now - ts) > self._ttl_seconds:
                self._drop_locked(quiz_session_id, clear_submitted=False)
                cached = None
        if cached is not None:
            if self._is_session_expired(cached):
                with self._lock:
                    self._drop_locked(quiz_session_id, clear_submitted=False)
                return None
            return cached

        # 2. Shared Redis lookup (for multi-worker / multi-instance deployments)
        r = self._get_redis()
        if r is not None:
            try:
                raw = r.get(f"quiz:session:{quiz_session_id}")
                if raw:
                    redis_session = InternalQuizSession.model_validate_json(raw)
                    if self._is_session_expired(redis_session):
                        return None
                    self._save_local(redis_session)
                    return redis_session
            except Exception as exc:
                logger.warning("Redis get_session failed: %s", exc)

        # 3. Resilient fallback: recover from PostgreSQL snapshot if server restarted or evicted
        try:
            from app.services.db_service import db_service
            db_session = db_service.get_internal_session(quiz_session_id)
            if db_session:
                self.save_session(db_session)
                return db_session
        except Exception:
            pass

        return None

    def delete_session(self, quiz_session_id: str) -> bool:
        with self._lock:
            removed = self._drop_locked(quiz_session_id)
        r = self._get_redis()
        if r is not None:
            try:
                deleted = r.delete(
                    f"quiz:session:{quiz_session_id}",
                    f"quiz:submitted:{quiz_session_id}",
                )
                removed = removed or bool(deleted)
            except Exception as exc:
                logger.warning("Redis delete_session failed: %s", exc)
        return removed

    def list_sessions(self) -> int:
        with self._lock:
            return len(self._sessions)


# Global singleton instance
session_store = SessionStore()
