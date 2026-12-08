import threading
import time
from typing import Dict, Optional, Set
from app.models.schemas import InternalQuizSession


class SessionStore:
    """
    Zero-Leak Server-Side Session Storage with Database Fallback and bounded TTL eviction.
    Holds active quiz data in memory for sub-millisecond retrieval.
    Automatically recovers sessions from PostgreSQL if evicted or after a server restart.
    """

    def __init__(self, ttl_seconds: float = 6 * 3600, max_sessions: int = 1000):
        self._sessions: Dict[str, InternalQuizSession] = {}
        self._timestamps: Dict[str, float] = {}
        self._submitted_ids: Set[str] = set()
        self._lock = threading.Lock()
        self._submit_locks: Dict[str, threading.Lock] = {}
        self._ttl_seconds = ttl_seconds
        self._max_sessions = max_sessions

    def _drop_locked(self, sid: str, *, clear_submitted: bool = True) -> bool:
        """Remove a session and its locks from memory (caller must hold self._lock)."""
        if clear_submitted:
            self._submitted_ids.discard(sid)
        self._submit_locks.pop(sid, None)
        self._timestamps.pop(sid, None)
        return self._sessions.pop(sid, None) is not None

    def _evict_locked(self, now: float) -> None:
        """Evict expired sessions and cap total cached sessions (caller must hold self._lock)."""
        expired = [
            sid for sid, ts in list(self._timestamps.items())
            if (now - ts) > self._ttl_seconds
        ]
        for sid in expired:
            self._drop_locked(sid)

        while len(self._sessions) > self._max_sessions:
            oldest_sid = next(iter(self._sessions))
            self._drop_locked(oldest_sid)

    def save_session(self, session: InternalQuizSession) -> None:
        now = time.monotonic()
        with self._lock:
            self._sessions.pop(session.quiz_session_id, None)
            self._sessions[session.quiz_session_id] = session
            self._timestamps[session.quiz_session_id] = now
            self._evict_locked(now)

    def get_submit_lock(self, quiz_session_id: str) -> threading.Lock:
        with self._lock:
            lock = self._submit_locks.get(quiz_session_id)
            if lock is None:
                lock = threading.Lock()
                self._submit_locks[quiz_session_id] = lock
            return lock

    def is_submitted(self, quiz_session_id: str) -> bool:
        with self._lock:
            return quiz_session_id in self._submitted_ids

    def mark_submitted(self, quiz_session_id: str) -> None:
        with self._lock:
            self._submitted_ids.add(quiz_session_id)

    def get_session(self, quiz_session_id: str) -> Optional[InternalQuizSession]:
        # 1. Fast path: in-memory lookup (~0.001ms)
        now = time.monotonic()
        with self._lock:
            cached = self._sessions.get(quiz_session_id)
            ts = self._timestamps.get(quiz_session_id)
            if cached is not None and ts is not None and (now - ts) > self._ttl_seconds:
                self._drop_locked(quiz_session_id, clear_submitted=False)
                cached = None
        if cached is not None:
            return cached

        # 2. Resilient fallback: recover from PostgreSQL snapshot if server restarted or evicted
        try:
            from app.services.db_service import db_service
            db_session = db_service.get_internal_session(quiz_session_id)
            if db_session:
                # Re-cache in memory for subsequent operations
                self.save_session(db_session)
                return db_session
        except Exception:
            pass

        return None

    def delete_session(self, quiz_session_id: str) -> bool:
        with self._lock:
            return self._drop_locked(quiz_session_id)

    def list_sessions(self) -> int:
        with self._lock:
            return len(self._sessions)


# Global singleton instance
session_store = SessionStore()
