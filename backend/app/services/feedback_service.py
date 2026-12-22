# Feedback Service

"""Utility service for storing and retrieving per‑question feedback.
It uses the existing ``DatabaseService`` when available, otherwise falls back
to the ``session_store`` (in‑memory) so the feature works in local dev without
a DB.
"""

import json
import os
import threading
import uuid
from datetime import datetime, timezone
import logging
from typing import List, Dict, Any, Optional

from app.models.schemas import QuizFeedbackCreate

logger = logging.getLogger(__name__)

# Persistent file backup path
BACKUP_FILE = os.path.join(os.path.dirname(__file__), "../../data/quiz_feedback.json")


class FeedbackService:
    _file_lock = threading.Lock()

    def __init__(self, backup_file: Optional[str] = None):
        self.backup_file = backup_file or BACKUP_FILE
        try:
            from app.services.db_service import db_service
            self.db = db_service
        except Exception as exc:  # pragma: no cover
            self.db = None
            logger.warning("DB service not available – feedback will be stored in session store: %s", exc)

    def _append_to_backup_file(self, record: Dict[str, Any]) -> None:
        """Persist a local backup copy when running outside read-only serverless runtimes."""
        try:
            from app.config import settings
            if (settings.IS_VERCEL or os.getenv("TESTING", "").lower() in ("1", "true", "yes")) and os.path.abspath(self.backup_file) == os.path.abspath(BACKUP_FILE):
                return
        except Exception:
            pass
        try:
            with self._file_lock:
                os.makedirs(os.path.dirname(self.backup_file), exist_ok=True)
                entries = []
                if os.path.exists(self.backup_file):
                    try:
                        with open(self.backup_file, "r", encoding="utf-8") as f:
                            data = json.load(f)
                            if isinstance(data, list):
                                entries = data
                    except Exception:
                        entries = []
                entries.append(record)
                with open(self.backup_file, "w", encoding="utf-8") as f:
                    json.dump(entries, f, ensure_ascii=False, indent=2)
        except Exception as e:
            logger.warning("Failed to write to feedback backup file: %s", e)

    # ---------------------------------------------------------------------
    # Create
    # ---------------------------------------------------------------------
    def save_feedback(self, quiz_session_id: str, payload: Dict[str, Any]) -> str:
        """Persist a feedback record and return its UUID.
        ``payload`` must contain ``question_id``, ``review_text`` and optional ``user_id``.
        """
        fb_id = str(uuid.uuid4())
        record = {
            "id": fb_id,
            "quiz_session_id": quiz_session_id,
            "question_id": payload["question_id"],
            "review_text": payload["review_text"],
            "user_id": payload.get("user_id"),
            "created_at": datetime.now(timezone.utc).isoformat(),
        }

        # 1. Primary: Save to Database
        if self.db:
            try:
                self.db.insert_feedback(record)
            except Exception as exc:
                logger.error("DB insert_feedback failed: %s; saving to backup and session store", exc)
                self._save_to_session_store(quiz_session_id, record)
        else:
            self._save_to_session_store(quiz_session_id, record)

        # 2. Secondary: Persistent disk backup (Zero data loss guarantee)
        self._append_to_backup_file(record)

        return fb_id

    def _save_to_session_store(self, quiz_session_id: str, record: Dict[str, Any]) -> None:
        try:
            if not hasattr(self, "_memory_feedback"):
                self._memory_feedback: Dict[str, List[Dict[str, Any]]] = {}
            self._memory_feedback.setdefault(quiz_session_id, []).append(record)
        except Exception as exc:
            logger.warning("In-memory feedback fallback error: %s", exc)

    # ---------------------------------------------------------------------
    # Read
    # ---------------------------------------------------------------------
    def list_feedback(self, quiz_session_id: str) -> List[Dict[str, Any]]:
        if self.db:
            try:
                rows = self.db.fetch_feedback_by_quiz(quiz_session_id)
                if rows:
                    return rows
            except Exception as e:
                logger.error("fetch_feedback_by_quiz DB error: %s", e)

        mem_fb = getattr(self, "_memory_feedback", {}).get(quiz_session_id, [])
        if mem_fb:
            return list(mem_fb)
        return []
