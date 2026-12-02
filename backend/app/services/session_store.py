import threading
from typing import Dict, Optional, Set
from app.models.schemas import InternalQuizSession


class SessionStore:
    """
    Zero-Leak Server-Side Session Storage with Database Fallback.
    Holds active quiz data in memory for sub-millisecond retrieval.
    Automatically recovers sessions from PostgreSQL if the server restarts.
    """
    def __init__(self):
        self._sessions: Dict[str, InternalQuizSession] = {}
        self._submitted_ids: Set[str] = set()
        self._lock = threading.Lock()
        self._submit_locks: Dict[str, threading.Lock] = {}

    def save_session(self, session: InternalQuizSession) -> None:
        with self._lock:
            self._sessions[session.quiz_session_id] = session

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
        with self._lock:
            cached = self._sessions.get(quiz_session_id)
        if cached is not None:
            return cached

        # 2. Resilient fallback: recover from PostgreSQL snapshot if server restarted
        try:
            from app.services.db_service import db_service
            db_session = db_service.get_internal_session(quiz_session_id)
            if db_session:
                # Re-cache in memory for subsequent operations
                with self._lock:
                    self._sessions[quiz_session_id] = db_session
                return db_session
        except Exception:
            pass

        return None

    def delete_session(self, quiz_session_id: str) -> bool:
        with self._lock:
            self._submitted_ids.discard(quiz_session_id)
            self._submit_locks.pop(quiz_session_id, None)
            if quiz_session_id in self._sessions:
                del self._sessions[quiz_session_id]
                return True
            return False

    def list_sessions(self) -> int:
        return len(self._sessions)

# Global singleton instance
session_store = SessionStore()
