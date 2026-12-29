import hashlib
import logging
import os
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from sqlalchemy import case, func, or_
import app.database as database

def SessionLocal():
    return database.SessionLocal()
from app.models.user import User
from app.models.subject import Subject
from app.models.topic import Topic
from app.models.document import Document
from app.models.document_chunk import DocumentChunk
from app.models.chunk_topic import ChunkTopic
from app.models.question import Question
from app.models.quiz_session import QuizSession
from app.models.quiz_session_question import QuizSessionQuestion
from app.models.quiz_answer import QuizAnswer
from app.models.feedback import Feedback
from app.models.curriculum_translation import CurriculumTranslation
from app.models.free_trial_claim import FreeTrialClaim
from app.models.podcast_episode import PodcastEpisode
from app.models.subscription import SubscriptionPlanConfig, UserSubscription
from app.models.schemas import InternalQuizSession, QuestionReview, InternalQuestion, sanitize_language_name

logger = logging.getLogger(__name__)


def get_correct_answer_counts(db, session_ids: List[str]) -> Dict[str, int]:
    """Fetch correct QuizAnswer counts per session_id in batched GROUP BY SQL queries."""
    if not session_ids:
        return {}
    counts: Dict[str, int] = {}
    unique_ids = list(dict.fromkeys(session_ids))
    # Chunk to respect SQL parameter limits cleanly across Postgres/SQLite
    for i in range(0, len(unique_ids), 500):
        batch = unique_ids[i : i + 500]
        rows = (
            db.query(QuizSessionQuestion.session_id, func.count(QuizAnswer.id))
            .join(QuizAnswer, QuizAnswer.session_question_id == QuizSessionQuestion.id)
            .filter(
                QuizSessionQuestion.session_id.in_(batch),
                QuizAnswer.is_correct == True,
            )
            .group_by(QuizSessionQuestion.session_id)
            .all()
        )
        for sid, cnt in rows:
            counts[sid] = int(cnt or 0)
    return counts


class _TTLCache:
    """Thread-safe short-lived cache (bypassed during TESTING=1 so test isolation stays strict)."""

    def __init__(self, ttl_seconds: float = 60.0):
        self._ttl = ttl_seconds
        self._lock = threading.Lock()
        self._data: Dict[Any, Tuple[float, Any]] = {}

    @staticmethod
    def _disabled() -> bool:
        return os.getenv("TESTING", "").lower() in ("1", "true", "yes")

    def get(self, key: Any) -> Optional[Any]:
        if self._disabled():
            return None
        with self._lock:
            entry = self._data.get(key)
            if not entry:
                return None
            expires_at, val = entry
            if time.monotonic() > expires_at:
                self._data.pop(key, None)
                return None
            return val

    def set(self, key: Any, val: Any) -> None:
        if self._disabled():
            return
        with self._lock:
            self._data[key] = (time.monotonic() + self._ttl, val)

    def delete(self, key: Any) -> None:
        with self._lock:
            self._data.pop(key, None)

    def clear(self) -> None:
        with self._lock:
            self._data.clear()


_SUBJECTS_CACHE = _TTLCache(ttl_seconds=60.0)
_TRANSLATED_SUBJECTS_CACHE = _TTLCache(ttl_seconds=120.0)
_NOTES_CACHE = _TTLCache(ttl_seconds=60.0)
_USER_INSIGHTS_CACHE = _TTLCache(ttl_seconds=60.0)


def invalidate_user_insights_cache(user_id: Optional[str] = None) -> None:
    """Evict cached insights for one user or all users after a quiz submission."""
    if user_id:
        _USER_INSIGHTS_CACHE.delete(user_id)
    else:
        _USER_INSIGHTS_CACHE.clear()
_TRANSLATION_LOCKS_GUARD = threading.Lock()
_TRANSLATION_LOCKS: Dict[str, threading.Lock] = {}
_SYNTHETIC_FULL_SYLLABUS_TOPICS = {"full syllabus", "all topics", "all", "entire syllabus"}


def normalize_phone_digits(raw_phone: Optional[str]) -> str:
    """Normalize mobile number to canonical digits (strips +91 prefix when 12 digits) for trial tracking."""
    import re

    digits = re.sub(r"\D+", "", raw_phone or "")
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) < 10 or len(digits) > 15:
        raise ValueError("Please provide a valid mobile number (10 to 15 digits).")
    return digits


def canonicalize_email(raw_email: str) -> str:
    """Canonicalize email to block Gmail dot/+tag aliases on free-trial claims."""
    cleaned = (raw_email or "").strip().lower()
    if "@" not in cleaned:
        return cleaned
    local, domain = cleaned.split("@", 1)
    if domain in ("gmail.com", "googlemail.com"):
        local = local.split("+", 1)[0].replace(".", "")
        domain = "gmail.com"
    else:
        local = local.split("+", 1)[0]
    return f"{local}@{domain}"


def hash_trial_identifier(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _is_synthetic_topic_name(name: Optional[str]) -> bool:
    """Return True if topic name is a virtual Full Syllabus selector rather than a real syllabus unit."""
    return (name or "").strip().lower() in _SYNTHETIC_FULL_SYLLABUS_TOPICS


def compute_topic_breakdown(reviews: List[Any]) -> Optional[List[Dict[str, Any]]]:
    """Aggregate per-topic scores when review items carry topic attribution."""
    buckets: Dict[str, Dict[str, int]] = {}
    for rev in reviews:
        t_name = rev.get("topic") if isinstance(rev, dict) else getattr(rev, "topic", None)
        if not t_name:
            continue
        is_corr = bool(rev.get("is_correct") if isinstance(rev, dict) else getattr(rev, "is_correct", False))
        bucket = buckets.setdefault(t_name, {"correct": 0, "total": 0})
        bucket["total"] += 1
        if is_corr:
            bucket["correct"] += 1

    if not buckets:
        return None

    return [
        {
            "topic": t_name,
            "correct_count": stats["correct"],
            "total_questions": stats["total"],
            "score_percentage": round((stats["correct"] / stats["total"]) * 100, 1) if stats["total"] > 0 else 0.0,
        }
        for t_name, stats in buckets.items()
    ]


def _get_translation_lock(lang_key: str) -> threading.Lock:
    """Return a per-language lock to prevent duplicate AI calls on concurrent cold cache misses."""
    with _TRANSLATION_LOCKS_GUARD:
        lock = _TRANSLATION_LOCKS.get(lang_key)
        if lock is None:
            lock = threading.Lock()
            _TRANSLATION_LOCKS[lang_key] = lock
        return lock


def _curriculum_source_hash(name: str, summary: Optional[str] = None) -> str:
    """Compute a deterministic hash of canonical curriculum text to detect edits/re-uploads."""
    raw = f"{(name or '').strip()}||{(summary or '').strip()}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def invalidate_curriculum_cache() -> None:
    """Clear in-memory curriculum caches after syllabus/subject/topic mutations."""
    _SUBJECTS_CACHE.clear()
    _TRANSLATED_SUBJECTS_CACHE.clear()
    _NOTES_CACHE.clear()


class DatabaseService:
    """
    Persistence Service: Bridges API requests with the 13 PostgreSQL tables.
    Includes fail-safe try-except blocks so database latency never crashes active quiz sessions.
    """

    @staticmethod
    def get_or_create_demo_user(db) -> User:
        user = db.query(User).filter_by(email="student@quizengine.ai").first()
        if not user:
            user = User(
                id="demo-student-id",
                full_name="Demo Student",
                email="student@quizengine.ai",
                hashed_password="demo-secure-hashed-password",
                role="student"
            )
            db.add(user)
            db.flush()
        return user

    @staticmethod
    def _resolve_accessible_subject(
        db,
        subject_name: str,
        user_id: Optional[str] = None,
        prefer_private: bool = True,
    ) -> Optional[Subject]:
        """Resolve a subject visible to user_id (own private first if prefer_private, else public)."""
        clean = (subject_name or "").strip().lower()
        if not clean:
            return None
        if user_id and prefer_private:
            priv = (
                db.query(Subject)
                .filter(
                    Subject.is_active == True,
                    Subject.is_private == True,
                    Subject.created_by == user_id,
                    func.lower(Subject.name) == clean,
                )
                .first()
            )
            if priv:
                return priv
        return (
            db.query(Subject)
            .filter(
                Subject.is_active == True,
                Subject.is_private == False,
                func.lower(Subject.name) == clean,
            )
            .first()
        )

    @staticmethod
    def get_or_create_subject(
        db,
        subject_name: str,
        user_id: str,
        is_private: bool = False,
    ) -> Subject:
        clean = (subject_name or "").strip().lower()
        if is_private:
            subject = (
                db.query(Subject)
                .filter(
                    func.lower(Subject.name) == clean,
                    Subject.is_private == True,
                    Subject.created_by == user_id,
                )
                .first()
            )
        else:
            subject = (
                db.query(Subject)
                .filter(
                    func.lower(Subject.name) == clean,
                    Subject.is_private == False,
                )
                .first()
            )
        if not subject:
            subject = Subject(
                id=str(uuid.uuid4()),
                name=subject_name.strip(),
                description=f"Curriculum subject for {subject_name.strip()}",
                created_by=user_id,
                is_published=not is_private,
                is_private=is_private,
            )
            db.add(subject)
            db.flush()
        return subject

    @staticmethod
    def get_or_create_topic(db, subject_id: str, topic_name: str) -> Topic:
        topic = db.query(Topic).filter_by(subject_id=subject_id, name=topic_name).first()
        if not topic:
            topic = Topic(
                id=str(uuid.uuid4()),
                subject_id=subject_id,
                name=topic_name,
                summary=f"Syllabus topic: {topic_name}",
                subtopics=[],
                source_type="manual",
                is_approved=True
            )
            db.add(topic)
            db.flush()
        return topic

    def persist_uploaded_syllabus(
        self,
        subject_name: str,
        file_name: str,
        file_bytes: Optional[bytes],
        text_content: str,
        topics: List[Any],
        storage_path: Optional[str] = None,
        pages_dict: Optional[Dict[int, str]] = None,
        file_size_bytes: Optional[int] = None,
        file_hash: Optional[str] = None,
        uploaded_by_user_id: Optional[str] = None,
        content_type: str = "application/pdf",
        is_private: bool = False,
    ) -> Optional[str]:
        """
        Permanently persists uploaded syllabus metadata, deduplicated text chunks, and extracted topics.
        Reuses existing active chunks when an identical file_hash is uploaded for the same subject.
        """
        db = SessionLocal()
        try:
            user = (
                db.query(User).filter_by(id=uploaded_by_user_id).first()
                if uploaded_by_user_id
                else None
            )
            if not user:
                user = self.get_or_create_demo_user(db)
            subject = self.get_or_create_subject(db, subject_name, user.id, is_private=is_private)

            computed_size = file_size_bytes or (len(file_bytes) if file_bytes else 1024)
            computed_hash = file_hash or (
                hashlib.sha256(file_bytes).hexdigest() if file_bytes else None
            )

            existing_doc = None
            if computed_hash:
                existing_doc = (
                    db.query(Document)
                    .filter(
                        Document.subject_id == subject.id,
                        Document.file_hash == computed_hash,
                        Document.is_active == True,
                    )
                    .first()
                )

            if existing_doc:
                existing_chunk_count = (
                    db.query(DocumentChunk.id)
                    .filter(DocumentChunk.document_id == existing_doc.id)
                    .count()
                )
            else:
                existing_chunk_count = 0

            if existing_doc and existing_chunk_count > 0:
                doc = existing_doc
                if (
                    storage_path
                    and storage_path.startswith("syllabi/")
                    and not (doc.storage_path or "").startswith("syllabi/")
                ):
                    doc.storage_path = storage_path
                logger.info(
                    "Deduplicated PDF upload for '%s' (hash=%s...): reusing %d existing chunks.",
                    subject_name,
                    computed_hash[:12] if computed_hash else "",
                    existing_chunk_count,
                )
            else:
                # 1. Insert Document record
                doc = Document(
                    id=str(uuid.uuid4()),
                    subject_id=subject.id,
                    uploaded_by=user.id,
                    document_type="syllabus",
                    original_filename=file_name or "uploaded_syllabus.pdf",
                    storage_path=storage_path or f"uploads/{file_name or 'uploaded_syllabus.pdf'}",
                    content_type=content_type or "application/pdf",
                    file_size_bytes=computed_size,
                    file_hash=computed_hash,
                    processing_status="processed",
                    is_active=True,
                )
                db.add(doc)
                db.flush()

                # 2. Insert bounded DocumentChunks (max 150,000 chars per document)
                max_stored_chars = 150_000
                stored_chars = 0
                chunk_rows = []
                if pages_dict and isinstance(pages_dict, dict):
                    chunk_idx = 0
                    for p_num, p_text in sorted(pages_dict.items(), key=lambda x: int(x[0])):
                        if stored_chars >= max_stored_chars:
                            break
                        p_clean = (p_text or "").strip()
                        if p_clean:
                            bounded = p_clean[: max_stored_chars - stored_chars]
                            chunk_rows.append(DocumentChunk(
                                id=str(uuid.uuid4()),
                                document_id=doc.id,
                                chunk_index=chunk_idx,
                                page_number=int(p_num),
                                character_count=len(bounded),
                                content=bounded,
                            ))
                            stored_chars += len(bounded)
                            chunk_idx += 1
                else:
                    clean_text = (text_content or "").strip()
                    if clean_text:
                        bounded = clean_text[:max_stored_chars]
                        chunk_rows.append(DocumentChunk(
                            id=str(uuid.uuid4()),
                            document_id=doc.id,
                            chunk_index=0,
                            page_number=1,
                            character_count=len(bounded),
                            content=bounded,
                        ))
                if chunk_rows:
                    db.add_all(chunk_rows)
                    db.flush()

            # 3. Insert each extracted topic with page range metadata
            existing_topic_names = {
                row[0] for row in db.query(Topic.name).filter_by(subject_id=subject.id).all()
            }
            new_topic_rows = []
            for t in topics:
                t_name = getattr(t, "topic_name", "") or (t.get("topic_name") if isinstance(t, dict) else "")
                t_subtopics = getattr(t, "subtopics", []) or (t.get("subtopics") if isinstance(t, dict) else [])
                t_summary = getattr(t, "summary", "") or (t.get("summary") if isinstance(t, dict) else "")
                start_p = getattr(t, "start_page", 1) or (t.get("start_page", 1) if isinstance(t, dict) else 1)
                end_p = getattr(t, "end_page", 1) or (t.get("end_page", 1) if isinstance(t, dict) else 1)

                if not t_name or t_name in existing_topic_names:
                    continue

                if start_p and end_p and f"[Pages {start_p}-{end_p}]" not in t_summary:
                    stored_summary = f"[Pages {start_p}-{end_p}] {t_summary}".strip()
                else:
                    stored_summary = t_summary or f"Topic for {t_name}"

                existing_topic_names.add(t_name)
                new_topic_rows.append(Topic(
                    id=str(uuid.uuid4()),
                    subject_id=subject.id,
                    name=t_name,
                    summary=stored_summary,
                    subtopics=t_subtopics if isinstance(t_subtopics, list) else [],
                    source_type="syllabus",
                    is_approved=True
                ))
            if new_topic_rows:
                db.add_all(new_topic_rows)

            db.commit()
            invalidate_curriculum_cache()
            logger.info(f"Syllabus for '{subject_name}' ({len(topics)} topics) permanently stored in PostgreSQL.")
            return doc.id
        except Exception as e:
            db.rollback()
            logger.error(f"Failed to persist syllabus to DB: {e}", exc_info=True)
            return None
        finally:
            db.close()

    def get_notes_for_topic(
        self,
        subject_name: str,
        topic_name: str,
        user_id: Optional[str] = None,
    ) -> str:
        """
        Retrieves note chunks grounded in the requested topic for an accessible subject.
        Private subjects are scoped strictly to their owner user_id (cache + DB).
        """
        cache_key = (user_id or "public", (subject_name or "").strip().lower(), (topic_name or "").strip().lower())
        cached = _NOTES_CACHE.get(cache_key)
        if cached is not None:
            return cached

        db = SessionLocal()
        try:
            subj = self._resolve_accessible_subject(db, subject_name, user_id=user_id)
            if not subj:
                _NOTES_CACHE.set(cache_key, "")
                return ""

            row = (
                db.query(Document.id, Topic.summary)
                .outerjoin(
                    Topic,
                    (Topic.subject_id == subj.id) & (Topic.name == topic_name),
                )
                .filter(Document.subject_id == subj.id, Document.is_active == True)
                .order_by(Document.created_at.desc())
                .first()
            )
            if not row:
                _NOTES_CACHE.set(cache_key, "")
                return ""

            doc_id, topic_summary = row
            start_page, end_page = 1, 999
            if topic_summary:
                import re
                m = re.search(r'\[Pages\s+(\d+)\s*-\s*(\d+)\]', topic_summary)
                if m:
                    start_page, end_page = int(m.group(1)), int(m.group(2))

            chunks = (
                db.query(DocumentChunk.content)
                .filter(
                    DocumentChunk.document_id == doc_id,
                    DocumentChunk.page_number >= start_page,
                    DocumentChunk.page_number <= end_page,
                )
                .order_by(DocumentChunk.chunk_index)
                .all()
            )

            if chunks:
                merged = "\n\n".join([c[0] for c in chunks])[:16000]
                _NOTES_CACHE.set(cache_key, merged)
                return merged

            fallback_chunks = (
                db.query(DocumentChunk.content)
                .filter_by(document_id=doc_id)
                .order_by(DocumentChunk.chunk_index)
                .limit(5)
                .all()
            )
            merged = "\n\n".join([c[0] for c in fallback_chunks])[:16000]
            _NOTES_CACHE.set(cache_key, merged)
            return merged
        except Exception as e:
            logger.warning("Failed to fetch notes for topic '%s': %s", topic_name, e)
            return ""
        finally:
            db.close()

    def get_all_topics_for_subject(
        self,
        subject_name: str,
        user_id: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """
        Retrieves all topics for an accessible subject (public or owner's private) to support Full Syllabus sharding.
        """
        db = SessionLocal()
        try:
            subject = self._resolve_accessible_subject(db, subject_name, user_id=user_id)
            if not subject:
                return []
            topics = db.query(Topic).filter_by(subject_id=subject.id, is_active=True).all()
            return [
                {
                    "id": t.id,
                    "name": t.name,
                    "summary": t.summary or "",
                    "subtopics": t.subtopics or [],
                }
                for t in topics
                if not _is_synthetic_topic_name(t.name)
            ]
        except Exception as e:
            logger.warning("Failed to fetch all topics for subject '%s': %s", subject_name, e)
            return []
        finally:
            db.close()

    def get_all_subjects(
        self,
        language: Optional[str] = None,
        user_id: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """
        Retrieves persistent public subjects (globally cached) plus optional user's private subjects
        (never shared across users), optionally localized using cached translations.
        """
        public_base = self._get_canonical_subjects()
        private_base = self._get_private_subjects_for_user(user_id) if user_id else []

        if not language:
            return public_base + private_base

        clean_lang = sanitize_language_name(language, allow_auto=True)
        lang_key = clean_lang.strip().lower()
        if lang_key in ("auto", "english", ""):
            return public_base + private_base

        cached_pub = _TRANSLATED_SUBJECTS_CACHE.get(lang_key)
        if cached_pub is not None:
            localized_pub = cached_pub
        else:
            with _get_translation_lock(lang_key):
                cached_pub = _TRANSLATED_SUBJECTS_CACHE.get(lang_key)
                if cached_pub is not None:
                    localized_pub = cached_pub
                else:
                    localized_pub, all_resolved = self._localize_subjects(public_base, clean_lang, lang_key)
                    if all_resolved:
                        _TRANSLATED_SUBJECTS_CACHE.set(lang_key, localized_pub)

        if not private_base:
            return localized_pub
        localized_priv, _ = self._localize_subjects(private_base, clean_lang, lang_key)
        return localized_pub + localized_priv

    def _get_canonical_subjects(self) -> List[Dict[str, Any]]:
        """Fetch raw public subjects and topics from PostgreSQL in 2 flat queries + short TTL cache."""
        cached = _SUBJECTS_CACHE.get("all_subjects")
        if cached is not None:
            return cached

        db = SessionLocal()
        try:
            subjects = (
                db.query(Subject)
                .filter(Subject.is_active == True, Subject.is_private == False)
                .all()
            )
            subj_ids = [s.id for s in subjects]
            topics = (
                db.query(Topic).filter(Topic.is_active == True, Topic.subject_id.in_(subj_ids)).all()
                if subj_ids
                else []
            )
            topics_by_subject: Dict[str, List[Topic]] = {}
            for t in topics:
                if _is_synthetic_topic_name(t.name):
                    continue
                topics_by_subject.setdefault(t.subject_id, []).append(t)

            output = [
                {
                    "id": s.id,
                    "name": s.name,
                    "display_name": s.name,
                    "is_private": False,
                    "topics": [
                        {
                            "id": t.id,
                            "name": t.name,
                            "display_name": t.name,
                            "subtopics": t.subtopics or [],
                            "summary": t.summary,
                            "display_summary": t.summary,
                        }
                        for t in topics_by_subject.get(s.id, [])
                    ],
                }
                for s in subjects
            ]
            _SUBJECTS_CACHE.set("all_subjects", output)
            return output
        except Exception as e:
            logger.error(f"Failed to fetch subjects from DB: {e}", exc_info=True)
            return []
        finally:
            db.close()

    def _get_private_subjects_for_user(self, user_id: str) -> List[Dict[str, Any]]:
        """Fetch private subjects belonging strictly to user_id (never shared in global cache)."""
        if not user_id:
            return []
        db = SessionLocal()
        try:
            subjects = (
                db.query(Subject)
                .filter(
                    Subject.is_active == True,
                    Subject.is_private == True,
                    Subject.created_by == user_id,
                )
                .order_by(Subject.created_at.desc())
                .all()
            )
            if not subjects:
                return []
            subj_ids = [s.id for s in subjects]
            topics = (
                db.query(Topic).filter(Topic.is_active == True, Topic.subject_id.in_(subj_ids)).all()
            )
            topics_by_subject: Dict[str, List[Topic]] = {}
            for t in topics:
                if _is_synthetic_topic_name(t.name):
                    continue
                topics_by_subject.setdefault(t.subject_id, []).append(t)

            return [
                {
                    "id": s.id,
                    "name": s.name,
                    "display_name": s.name,
                    "is_private": True,
                    "topics": [
                        {
                            "id": t.id,
                            "name": t.name,
                            "display_name": t.name,
                            "subtopics": t.subtopics or [],
                            "summary": t.summary,
                            "display_summary": t.summary,
                        }
                        for t in topics_by_subject.get(s.id, [])
                    ],
                }
                for s in subjects
            ]
        except Exception as e:
            logger.warning("Failed to fetch private subjects for '%s': %s", user_id, e)
            return []
        finally:
            db.close()

    def _localize_subjects(
        self,
        base_subjects: List[Dict[str, Any]],
        clean_lang: str,
        lang_key: str,
    ) -> Tuple[List[Dict[str, Any]], bool]:
        """Load DB-cached translations for clean_lang, translate only missing/changed items once, and fall back safely."""
        if not base_subjects:
            return [], True

        db = SessionLocal()
        try:
            existing_rows = (
                db.query(CurriculumTranslation)
                .filter(CurriculumTranslation.language == lang_key)
                .all()
            )
            by_key: Dict[str, CurriculumTranslation] = {
                f"{row.entity_type}:{row.entity_id}": row for row in existing_rows
            }

            missing_items: List[Dict[str, str]] = []
            expected_hashes: Dict[str, str] = {}
            for s in base_subjects:
                s_key = f"subject:{s['id']}"
                s_hash = _curriculum_source_hash(s["name"])
                expected_hashes[s_key] = s_hash
                if s_key not in by_key or by_key[s_key].source_hash != s_hash:
                    missing_items.append({"key": s_key, "name": s["name"], "summary": ""})

                for t in s.get("topics", []):
                    t_key = f"topic:{t['id']}"
                    t_hash = _curriculum_source_hash(t["name"], t.get("summary"))
                    expected_hashes[t_key] = t_hash
                    if t_key not in by_key or by_key[t_key].source_hash != t_hash:
                        missing_items.append({
                            "key": t_key,
                            "name": t["name"],
                            "summary": t.get("summary") or "",
                        })

            if missing_items:
                from app.services.llm_service import llm_service

                fresh = llm_service.translate_curriculum_items(missing_items, clean_lang)
                now = datetime.now(timezone.utc)
                for item in missing_items:
                    key = item["key"]
                    tr = fresh.get(key)
                    if not tr or not tr.get("name"):
                        continue
                    entity_type, entity_id = key.split(":", 1)
                    row = by_key.get(key)
                    if row:
                        row.translated_name = tr["name"]
                        row.translated_summary = tr.get("summary") or item.get("summary") or None
                        row.source_hash = expected_hashes[key]
                        row.updated_at = now
                    else:
                        row = CurriculumTranslation(
                            id=str(uuid.uuid4()),
                            entity_type=entity_type,
                            entity_id=entity_id,
                            language=lang_key,
                            translated_name=tr["name"],
                            translated_summary=tr.get("summary") or None,
                            source_hash=expected_hashes[key],
                            created_at=now,
                            updated_at=now,
                        )
                        db.add(row)
                        by_key[key] = row
                try:
                    db.commit()
                except Exception as commit_exc:
                    db.rollback()
                    logger.warning("Failed to persist curriculum translations for %s: %s", clean_lang, commit_exc)

            all_resolved = all(
                (key in by_key and by_key[key].source_hash == expected_hashes[key])
                for key in expected_hashes
            )

            localized: List[Dict[str, Any]] = []
            for s in base_subjects:
                s_tr = by_key.get(f"subject:{s['id']}")
                s_display = s_tr.translated_name if (s_tr and s_tr.translated_name) else s["name"]
                localized_topics = []
                for t in s.get("topics", []):
                    t_tr = by_key.get(f"topic:{t['id']}")
                    localized_topics.append({
                        "id": t["id"],
                        "name": t["name"],
                        "display_name": t_tr.translated_name if (t_tr and t_tr.translated_name) else t["name"],
                        "subtopics": t.get("subtopics") or [],
                        "summary": t.get("summary"),
                        "display_summary": (
                            t_tr.translated_summary
                            if (t_tr and t_tr.translated_summary)
                            else t.get("summary")
                        ),
                    })
                localized.append({
                    "id": s["id"],
                    "name": s["name"],
                    "display_name": s_display,
                    "is_private": bool(s.get("is_private", False)),
                    "language": clean_lang,
                    "topics": localized_topics,
                })
            return localized, all_resolved
        except Exception as exc:
            logger.warning("Curriculum localization fallback to English (%s): %s", clean_lang, exc)
            return base_subjects, False
        finally:
            db.close()

    def persist_quiz_session(
        self,
        internal_session: InternalQuizSession,
        difficulty: str,
        user_id: Optional[str] = None,
        preparation_mode: Optional[str] = None,
    ) -> Optional[str]:
        """
        Saves full quiz session and question snapshots to PostgreSQL using bulk inserts.
        """
        db = SessionLocal()
        try:
            # 1. Ensure foreign-key dependencies exist
            user = None
            if user_id:
                user = db.query(User).filter_by(id=user_id).first()
            if not user:
                user = self.get_or_create_demo_user(db)
            subject = self._resolve_accessible_subject(
                db,
                internal_session.subject,
                user_id=user.id if user_id else None,
            )
            created_curriculum = False
            if not subject:
                subject = self.get_or_create_subject(db, internal_session.subject, user.id, is_private=False)
                created_curriculum = True

            is_full = bool(getattr(internal_session, "is_full_syllabus", False)) or _is_synthetic_topic_name(
                internal_session.topic
            )
            subject_topics = [
                t
                for t in db.query(Topic).filter_by(subject_id=subject.id, is_active=True).all()
                if not _is_synthetic_topic_name(t.name)
            ]
            topics_by_name = {t.name.strip().lower(): t for t in subject_topics}

            topic = None
            if not is_full:
                topic = topics_by_name.get((internal_session.topic or "").strip().lower())
                if not topic:
                    topic = self.get_or_create_topic(db, subject.id, internal_session.topic)
                    topics_by_name[topic.name.strip().lower()] = topic
                    created_curriculum = True

            diff = difficulty.strip().lower()
            if diff not in ["easy", "medium", "hard", "mixed"]:
                diff = "medium"

            # 2. Insert QuizSession record (Full Syllabus sets topic_id=None and preparation_mode='full_syllabus')
            allowed_modes = {"topic_wise", "full_syllabus", "custom", "weak_topic", "revision", "notes_based"}
            resolved_mode = (
                preparation_mode
                if preparation_mode in allowed_modes
                else ("full_syllabus" if is_full else "topic_wise")
            )
            started_at = datetime.now(timezone.utc)
            from app.config import settings
            expires_at = self._normalize_utc(getattr(internal_session, "expires_at", None)) or (
                started_at + timedelta(seconds=max(60, int(settings.QUIZ_SESSION_TTL_SECONDS)))
            )
            quiz_session = QuizSession(
                id=internal_session.quiz_session_id,
                user_id=user.id,
                subject_id=subject.id,
                topic_id=topic.id if topic else None,
                preparation_mode=resolved_mode,
                difficulty=diff,
                total_questions=len(internal_session.questions),
                timer_minutes=15,
                status="in_progress",
                started_at=started_at,
                expires_at=expires_at,
            )
            db.add(quiz_session)
            db.flush()

            # 3. Prepare Question and QuizSessionQuestion snapshots for single bulk flush + commit
            q_diff = diff if diff in ["easy", "medium", "hard"] else "medium"
            candidate_source_ids = [
                getattr(iq, "source_question_id", None)
                for iq in internal_session.questions.values()
                if getattr(iq, "source_question_id", None)
            ]
            valid_source_ids = set()
            if candidate_source_ids:
                valid_source_ids = {
                    r[0] for r in db.query(Question.id).filter(Question.id.in_(candidate_source_ids)).all()
                }

            fallback_topic = topic or (subject_topics[0] if subject_topics else None)
            q_rows: List[Question] = []
            sq_rows: List[QuizSessionQuestion] = []
            used_q_ids = set()
            included_topic_ids = set()
            raw_lang = (getattr(internal_session, "language", "Auto") or "Auto").strip()
            question_lang = None if raw_lang.lower() == "auto" else raw_lang
            for order, (q_id, internal_q) in enumerate(internal_session.questions.items(), start=1):
                q_topic_key = (getattr(internal_q, "source_topic_name", None) or "").strip().lower()
                q_topic_obj = topics_by_name.get(q_topic_key) or fallback_topic
                if q_topic_obj is None and not is_full:
                    q_topic_obj = self.get_or_create_topic(db, subject.id, internal_session.topic)
                    fallback_topic = q_topic_obj
                if q_topic_obj is None:
                    q_topic_obj = self.get_or_create_topic(db, subject.id, "General Concepts")
                    topics_by_name[q_topic_obj.name.strip().lower()] = q_topic_obj
                    fallback_topic = q_topic_obj
                    created_curriculum = True

                included_topic_ids.add(q_topic_obj.id)
                is_mock_q = bool(getattr(internal_q, "is_mock", False))
                src_qid = getattr(internal_q, "source_question_id", None)
                if src_qid and src_qid in valid_source_ids and src_qid not in used_q_ids:
                    q_uuid = src_qid
                else:
                    q_uuid = str(uuid.uuid4())
                    approve_row = not is_mock_q
                    q_rows.append(Question(
                        id=q_uuid,
                        subject_id=subject.id,
                        topic_id=q_topic_obj.id,
                        question_text=internal_q.question,
                        options=internal_q.options,
                        correct_option=internal_q.correct_option,
                        explanation=internal_q.explanation,
                        difficulty=q_diff,
                        language=question_lang,
                        question_type="conceptual",
                        source_type="ai_generated",
                        status="approved" if approve_row else "draft",
                        is_active=approve_row,
                    ))
                used_q_ids.add(q_uuid)

                sq_rows.append(QuizSessionQuestion(
                    id=str(uuid.uuid4()),
                    session_id=quiz_session.id,
                    question_id=q_uuid,
                    question_order=order,
                    question_text_snapshot=internal_q.question,
                    options_snapshot=internal_q.options,
                    correct_option_snapshot=internal_q.correct_option,
                    explanation_snapshot=internal_q.explanation,
                    difficulty_snapshot=diff,
                    question_type_snapshot="conceptual",
                ))

            if is_full and included_topic_ids:
                from app.models.quiz_session_topic import QuizSessionTopic
                db.add_all([
                    QuizSessionTopic(
                        id=str(uuid.uuid4()),
                        subject_id=subject.id,
                        session_id=quiz_session.id,
                        topic_id=tid,
                    )
                    for tid in included_topic_ids
                ])

            if q_rows:
                db.add_all(q_rows)
            # Flush parent QuizSession + new Questions in one batch before linking QuizSessionQuestion FKs
            db.flush()
            db.add_all(sq_rows)

            db.commit()
            if created_curriculum:
                _SUBJECTS_CACHE.clear()
            logger.info(f"QuizSession '{internal_session.quiz_session_id}' successfully recorded in PostgreSQL.")
            return quiz_session.id
        except Exception as e:
            db.rollback()
            logger.error(f"Failed to record quiz session to DB: {e}", exc_info=True)
            return None
        finally:
            db.close()

    def get_quiz_session_status(self, quiz_session_id: str) -> Optional[Dict[str, Any]]:
        """Lightweight ownership, expiration, and submission-state check for a quiz session."""
        db = SessionLocal()
        try:
            row = (
                db.query(QuizSession.user_id, QuizSession.status, QuizSession.expires_at)
                .filter_by(id=quiz_session_id)
                .first()
            )
            if not row:
                return None
            exp = self._normalize_utc(row[2])
            is_expired = row[1] == "expired" or (
                exp is not None and datetime.now(timezone.utc) >= exp
            )
            return {
                "user_id": row[0],
                "status": row[1],
                "expires_at": exp,
                "is_expired": is_expired,
            }
        except Exception as e:
            logger.warning(f"Failed to check status for session '{quiz_session_id}': {e}")
            return None
        finally:
            db.close()

    def persist_quiz_submission(
        self,
        quiz_session_id: str,
        score_percentage: float,
        answers: Dict[str, Optional[str]],
        reviews: Optional[List[Any]] = None,
        user_id: Optional[str] = None,
        **kwargs
    ) -> bool:
        """
        Atomically updates an in-progress, unexpired session to 'submitted',
        recording score and student answers in PostgreSQL.
        Guards against duplicate submissions, race conditions, and expired sessions.
        """
        db = SessionLocal()
        try:
            session = db.query(QuizSession).filter_by(id=quiz_session_id).first()
            if not session:
                logger.warning(f"Session '{quiz_session_id}' not found in PostgreSQL during submission.")
                return False

            if session.status == "submitted":
                logger.warning(f"Session '{quiz_session_id}' already submitted; duplicate write blocked.")
                return False

            now = datetime.now(timezone.utc)
            exp = self._normalize_utc(session.expires_at)
            if session.status == "expired" or (exp is not None and now >= exp):
                if session.status == "in_progress":
                    session.status = "expired"
                    db.commit()
                logger.warning(f"Session '{quiz_session_id}' expired before submission.")
                return False

            if user_id and session.user_id and str(session.user_id) != str(user_id):
                logger.warning(f"Blocked submission ownership mismatch on session '{quiz_session_id}'.")
                return False

            updated = (
                db.query(QuizSession)
                .filter(
                    QuizSession.id == quiz_session_id,
                    QuizSession.status == "in_progress",
                )
                .update(
                    {
                        QuizSession.status: "submitted",
                        QuizSession.score_percentage: score_percentage,
                        QuizSession.submitted_at: now,
                    },
                    synchronize_session=False,
                )
            )
            if updated != 1:
                db.rollback()
                logger.warning(f"Concurrent duplicate submission blocked for session '{quiz_session_id}'.")
                return False

            # Get question snapshot mappings
            session_questions = db.query(QuizSessionQuestion).filter_by(session_id=quiz_session_id).order_by(QuizSessionQuestion.question_order).all()

            ans_rows: List[QuizAnswer] = []
            for idx, sq in enumerate(session_questions, start=1):
                q_key = f"q_{idx}"
                chosen = answers.get(q_key)
                is_correct = (chosen.strip().upper() == sq.correct_option_snapshot.strip().upper()) if chosen else False

                ans_rows.append(QuizAnswer(
                    id=str(uuid.uuid4()),
                    session_question_id=sq.id,
                    selected_option=chosen.strip().upper() if chosen else None,
                    is_correct=is_correct,
                    answered_at=now
                ))

            if ans_rows:
                db.add_all(ans_rows)

            db.commit()
            invalidate_user_insights_cache(session.user_id)
            try:
                from app.services.leaderboard_service import invalidate_leaderboard_cache
                invalidate_leaderboard_cache()
            except Exception:
                pass
            logger.info(f"Submission for session '{quiz_session_id}' successfully recorded in PostgreSQL.")
            return True
        except Exception as e:
            db.rollback()
            logger.error(f"Failed to record quiz submission to DB: {e}", exc_info=True)
            return False
        finally:
            db.close()

    def get_internal_session(self, quiz_session_id: str) -> Optional[InternalQuizSession]:
        """
        Reconstructs an InternalQuizSession directly from PostgreSQL snapshots.
        Ensures active quizzes and grading remain intact even if the server restarted.
        """
        db = SessionLocal()
        try:
            qs = (
                db.query(QuizSession, Subject.name, Topic.name)
                .outerjoin(Subject, QuizSession.subject_id == Subject.id)
                .outerjoin(Topic, QuizSession.topic_id == Topic.id)
                .filter(QuizSession.id == quiz_session_id)
                .first()
            )
            if not qs:
                return None

            session_record, subject_name, topic_name = qs
            exp = self._normalize_utc(session_record.expires_at)
            if session_record.status == "expired" or (
                session_record.status == "in_progress" and exp is not None and datetime.now(timezone.utc) >= exp
            ):
                return None

            # Fetch question snapshots ordered by question_order (preserving per-question topic name)
            session_questions = (
                db.query(QuizSessionQuestion, Topic.name)
                .outerjoin(Question, QuizSessionQuestion.question_id == Question.id)
                .outerjoin(Topic, Question.topic_id == Topic.id)
                .filter(QuizSessionQuestion.session_id == quiz_session_id)
                .order_by(QuizSessionQuestion.question_order)
                .all()
            )

            if not session_questions:
                return None

            is_full = session_record.preparation_mode == "full_syllabus"
            questions_dict: Dict[str, InternalQuestion] = {}
            for idx, (sq, q_topic_name) in enumerate(session_questions, start=1):
                qid = f"q_{idx}"
                questions_dict[qid] = InternalQuestion(
                    id=qid,
                    question=sq.question_text_snapshot,
                    options=sq.options_snapshot,
                    correct_option=sq.correct_option_snapshot,
                    explanation=sq.explanation_snapshot or f"Option {sq.correct_option_snapshot} is the verified answer.",
                    source_topic_name=q_topic_name or topic_name,
                )

            return InternalQuizSession(
                quiz_session_id=session_record.id,
                subject=subject_name or "General",
                topic=topic_name or ("Full Syllabus" if is_full else "General Assessment"),
                difficulty=(session_record.difficulty or "Medium").capitalize(),
                is_full_syllabus=is_full,
                owner_user_id=str(session_record.user_id) if session_record.user_id else None,
                expires_at=exp,
                questions=questions_dict,
            )
        except Exception as e:
            logger.error(f"Failed to reconstruct session '{quiz_session_id}' from DB: {e}", exc_info=True)
            return None
        finally:
            db.close()

    def get_quiz_results(self, quiz_session_id: str) -> Optional[Dict[str, Any]]:
        """
        Fetches a submitted quiz session's full per-question review payload from PostgreSQL.
        Returns ownership and status metadata when session exists so callers enforce 403/409.
        """
        db = SessionLocal()
        try:
            session_record = db.query(QuizSession).filter(QuizSession.id == quiz_session_id).first()
            if not session_record:
                return None

            if session_record.status != "submitted":
                return {
                    "quiz_session_id": session_record.id,
                    "user_id": session_record.user_id,
                    "status": session_record.status,
                }

            rows = (
                db.query(QuizSessionQuestion, QuizAnswer, Topic.name)
                .outerjoin(QuizAnswer, QuizAnswer.session_question_id == QuizSessionQuestion.id)
                .outerjoin(Question, QuizSessionQuestion.question_id == Question.id)
                .outerjoin(Topic, Question.topic_id == Topic.id)
                .filter(QuizSessionQuestion.session_id == quiz_session_id)
                .order_by(QuizSessionQuestion.question_order)
                .all()
            )

            reviews: List[Dict[str, Any]] = []
            correct_count = 0
            for idx, (sq, ans, q_topic_name) in enumerate(rows, start=1):
                raw_opts = sq.options_snapshot if isinstance(sq.options_snapshot, dict) else {}
                opts = {str(k).strip().upper(): str(v) for k, v in raw_opts.items()}
                sel_key = (
                    ans.selected_option.strip().upper()
                    if (ans and isinstance(ans.selected_option, str) and ans.selected_option.strip())
                    else None
                )
                corr_key = (sq.correct_option_snapshot or "").strip().upper()
                is_correct = (
                    bool(ans.is_correct)
                    if (ans and ans.is_correct is not None)
                    else (sel_key == corr_key if sel_key else False)
                )
                if is_correct:
                    correct_count += 1

                reviews.append({
                    "question_id": f"q_{sq.question_order or idx}",
                    "question": sq.question_text_snapshot,
                    "topic": q_topic_name,
                    "options": opts,
                    "selected_option": sel_key,
                    "selected_option_text": opts.get(sel_key) if sel_key else None,
                    "correct_option": corr_key,
                    "correct_option_text": opts.get(corr_key),
                    "is_correct": is_correct,
                    "explanation": sq.explanation_snapshot or f"Option {corr_key} is the verified answer.",
                })

            total_questions = len(reviews) if reviews else int(session_record.total_questions or 0)
            if session_record.score_percentage is not None:
                score_percentage = round(float(session_record.score_percentage), 1)
            elif total_questions > 0:
                score_percentage = round((correct_count / total_questions) * 100, 1)
            else:
                score_percentage = 0.0

            topic_breakdown = (
                compute_topic_breakdown(reviews)
                if session_record.preparation_mode == "full_syllabus"
                else None
            )

            return {
                "quiz_session_id": session_record.id,
                "user_id": session_record.user_id,
                "status": session_record.status,
                "score_percentage": score_percentage,
                "correct_count": correct_count,
                "total_questions": total_questions,
                "reviews": reviews,
                "topic_breakdown": topic_breakdown,
            }
        except Exception as e:
            logger.error(f"Failed to fetch quiz results for '{quiz_session_id}': {e}", exc_info=True)
            raise
        finally:
            db.close()

    def get_bank_questions(
        self,
        subject_name: str,
        topic_name: str,
        difficulty: str,
        limit: int = 50,
        user_id: Optional[str] = None,
        language: str = "Auto",
    ) -> List[InternalQuestion]:
        """
        Retrieves unseen, approved pre-generated questions from PostgreSQL for a student,
        deduplicated by question ID and normalized question text to prevent repetition.
        """
        lang_clean = (language or "Auto").strip().lower()

        db = SessionLocal()
        try:
            import random
            import re
            diff = difficulty.strip().lower()
            if diff not in ["easy", "medium", "hard"]:
                diff = "medium"

            accessible_subj = self._resolve_accessible_subject(db, subject_name, user_id=user_id)
            if not accessible_subj:
                return []

            seen_ids = set()
            seen_texts = set()
            if user_id:
                seen_rows = (
                    db.query(QuizSessionQuestion.question_id, QuizSessionQuestion.question_text_snapshot)
                    .join(QuizSession, QuizSessionQuestion.session_id == QuizSession.id)
                    .filter(
                        QuizSession.user_id == user_id,
                        QuizSession.subject_id == accessible_subj.id,
                    )
                    .order_by(QuizSession.started_at.desc())
                    .limit(500)
                    .all()
                )
                for qid_row, qtext_row in seen_rows:
                    if qid_row:
                        seen_ids.add(qid_row)
                    if qtext_row:
                        seen_texts.add(qtext_row.strip().lower())

            query = (
                db.query(Question)
                .join(Topic, Question.topic_id == Topic.id)
                .filter(
                    Question.subject_id == accessible_subj.id,
                    func.lower(Topic.name) == topic_name.strip().lower(),
                    Question.difficulty == diff,
                    Question.is_active == True,
                    Question.status == "approved",
                    ~Question.question_text.ilike("%polymorphism%"),
                    ~Question.question_text.ilike("%last-in, first-out%"),
                    ~Question.question_text.ilike("%which oop principle%"),
                )
            )
            if lang_clean in ("english", "hindi"):
                query = query.filter(
                    or_(func.lower(Question.language) == lang_clean, Question.language.is_(None))
                )
            elif lang_clean != "auto":
                query = query.filter(func.lower(Question.language) == lang_clean)

            if 0 < len(seen_ids) <= 500:
                query = query.filter(~Question.id.in_(seen_ids))

            fetch_limit = min(max(limit * 3, 60), 150)
            total_candidates = query.count()
            offset = (
                random.randint(0, total_candidates - fetch_limit)
                if total_candidates > fetch_limit
                else 0
            )
            questions = (
                query.order_by(Question.created_at.desc())
                .offset(offset)
                .limit(fetch_limit)
                .all()
            )
            random.shuffle(questions)

            result: List[InternalQuestion] = []
            picked_texts = set()
            devanagari_re = re.compile(r"[\u0900-\u097F]")
            non_latin_re = re.compile(r"[\u0900-\u0DFF\u0600-\u06FF]")

            for q in questions:
                if len(result) >= limit:
                    break
                if q.id in seen_ids:
                    continue
                q_norm = (q.question_text or "").strip().lower()
                if not q_norm or q_norm in seen_texts or q_norm in picked_texts:
                    continue

                if q.language is None:
                    is_devanagari = bool(devanagari_re.search(q.question_text or ""))
                    if lang_clean == "hindi" and not is_devanagari:
                        continue
                    if lang_clean == "english" and non_latin_re.search(q.question_text or ""):
                        continue

                clean_opts = q.options if isinstance(q.options, dict) else {}
                if len(clean_opts) < 4:
                    continue

                picked_texts.add(q_norm)
                idx = len(result) + 1
                result.append(
                    InternalQuestion(
                        id=f"q_{idx}",
                        question=q.question_text,
                        options=clean_opts,
                        correct_option=q.correct_option or "A",
                        explanation=q.explanation or f"Option {q.correct_option} is the verified correct answer.",
                        source_question_id=q.id,
                        source_topic_name=topic_name,
                    )
                )
            return result
        except Exception as e:
            logger.error(f"Failed to fetch bank questions from DB: {e}", exc_info=True)
            return []
        finally:
            db.close()

    def get_recent_question_texts(
        self,
        subject_name: str,
        topic_name: str,
        limit: int = 15,
        user_id: Optional[str] = None,
    ) -> List[str]:
        """
        Retrieves the most recent question texts for an accessible subject and topic in a single JOIN query.
        """
        db = SessionLocal()
        try:
            accessible_subj = self._resolve_accessible_subject(db, subject_name, user_id=user_id)
            if not accessible_subj:
                return []
            rows = (
                db.query(Question.question_text)
                .join(Topic, Question.topic_id == Topic.id)
                .filter(
                    Question.subject_id == accessible_subj.id,
                    func.lower(Topic.name) == topic_name.strip().lower(),
                )
                .order_by(Question.created_at.desc())
                .limit(limit)
                .all()
            )
            return [r[0].strip() for r in rows if r[0] and len(r[0].strip()) > 5]
        except Exception as e:
            logger.warning(f"Failed to fetch recent questions: {e}")
            return []
        finally:
            db.close()

    def get_quiz_history(self, limit: int = 50) -> List[Dict[str, Any]]:
        """
        Retrieves recent quiz sessions with their scores, subject, topic, and completion status.
        """
        db = SessionLocal()
        try:
            sessions = (
                db.query(QuizSession, Subject.name, Topic.name)
                .outerjoin(Subject, QuizSession.subject_id == Subject.id)
                .outerjoin(Topic, QuizSession.topic_id == Topic.id)
                .order_by(QuizSession.started_at.desc())
                .limit(limit)
                .all()
            )
            history = []
            for qs, subj_name, topic_name in sessions:
                history.append({
                    "quiz_session_id": qs.id,
                    "subject": subj_name or "General",
                    "topic": topic_name or ("Full Syllabus" if qs.preparation_mode == "full_syllabus" else "General Assessment"),
                    "difficulty": (qs.difficulty or "Medium").capitalize(),
                    "total_questions": qs.total_questions,
                    "status": qs.status,
                    "score_percentage": qs.score_percentage if qs.score_percentage is not None else 0.0,
                    "started_at": qs.started_at.isoformat() if qs.started_at else None,
                    "submitted_at": qs.submitted_at.isoformat() if qs.submitted_at else None,
                })
            return history
        except Exception as e:
            logger.error(f"Failed to fetch quiz history: {e}", exc_info=True)
            return []
        finally:
            db.close()

    def get_admin_users(self) -> List[Dict[str, Any]]:
        """
        Retrieves all users along with aggregated quiz performance statistics:
        quizzes_taken, avg_score, and last_active.
        """
        db = SessionLocal()
        try:
            from sqlalchemy import func
            users = db.query(User).order_by(User.created_at.desc()).all()

            stats_rows = (
                db.query(
                    QuizSession.user_id,
                    func.count(QuizSession.id).label("quizzes_taken"),
                    func.avg(QuizSession.score_percentage).label("avg_score"),
                    func.max(QuizSession.submitted_at).label("last_active"),
                )
                .filter(QuizSession.status == "submitted")
                .group_by(QuizSession.user_id)
                .all()
            )

            stats_map = {
                row.user_id: {
                    "quizzes_taken": int(row.quizzes_taken),
                    "avg_score": round(float(row.avg_score or 0.0), 1),
                    "last_active": row.last_active.isoformat() if row.last_active else None,
                }
                for row in stats_rows
            }

            sub_rows = (
                db.query(UserSubscription)
                .order_by(UserSubscription.created_at.desc())
                .all()
            )
            sub_map: Dict[str, UserSubscription] = {}
            for s in sub_rows:
                uid = str(s.user_id)
                cur = sub_map.get(uid)
                if cur is None or (s.status == "active" and cur.status != "active"):
                    sub_map[uid] = s

            now_utc = datetime.now(timezone.utc)
            result = []
            for u in users:
                user_stat = stats_map.get(
                    u.id,
                    {"quizzes_taken": 0, "avg_score": 0.0, "last_active": None}
                )
                role_display = "admin" if u.role == "admin" else "user"
                user_sub = sub_map.get(str(u.id))
                sub_plan = None
                sub_status = "free"
                sub_amount = None
                sub_expires = None
                sub_pay_id = None
                if user_sub:
                    exp = self._normalize_utc(user_sub.expires_at)
                    is_active_valid = user_sub.status == "active" and (exp is None or exp >= now_utc)
                    if is_active_valid or user_sub.status == "pending":
                        sub_plan = user_sub.plan_name
                        sub_status = user_sub.status
                        sub_amount = int(user_sub.amount_inr or 0)
                        sub_expires = exp.isoformat() if exp else None
                        sub_pay_id = user_sub.provider_payment_id
                result.append({
                    "id": str(u.id),
                    "name": u.full_name or "Anonymous",
                    "full_name": u.full_name or "Anonymous",
                    "email": u.email,
                    "role": role_display,
                    "is_active": bool(u.is_active),
                    "avatar_url": getattr(u, "avatar_url", None),
                    "phone": getattr(u, "phone", None),
                    "bio": getattr(u, "bio", None),
                    "preferred_language": getattr(u, "preferred_language", None),
                    "created_at": u.created_at.isoformat() if u.created_at else None,
                    "updated_at": u.updated_at.isoformat() if getattr(u, "updated_at", None) else None,
                    "quizzes_taken": user_stat["quizzes_taken"],
                    "avg_score": user_stat["avg_score"],
                    "last_active": user_stat["last_active"],
                    "subscription_plan": sub_plan,
                    "subscription_status": sub_status,
                    "subscription_amount_inr": sub_amount,
                    "subscription_expires_at": sub_expires,
                    "last_payment_id": sub_pay_id,
                })
            return result
        except Exception as e:
            logger.error(f"Failed to fetch admin users list: {e}", exc_info=True)
            return []
        finally:
            db.close()

    def get_user_quiz_history(self, user_id: str) -> List[Dict[str, Any]]:
        """
        Retrieves one user's quiz attempt history (newest first) using a batched answer-count query.
        """
        db = SessionLocal()
        try:
            sessions = (
                db.query(QuizSession, Subject.name, Topic.name)
                .outerjoin(Subject, QuizSession.subject_id == Subject.id)
                .outerjoin(Topic, QuizSession.topic_id == Topic.id)
                .filter(QuizSession.user_id == user_id, QuizSession.status == "submitted")
                .order_by(QuizSession.submitted_at.desc(), QuizSession.started_at.desc())
                .all()
            )

            correct_counts_map = get_correct_answer_counts(
                db, [qs.id for qs, _, _ in sessions]
            )

            history = []
            for qs, subj_name, topic_name in sessions:
                ans_count = correct_counts_map.get(qs.id, 0)

                if ans_count == 0 and qs.total_questions > 0 and qs.score_percentage is not None:
                    ans_count = round((qs.score_percentage / 100.0) * qs.total_questions)

                history.append({
                    "quiz_session_id": qs.id,
                    "subject": subj_name or "General",
                    "topic": topic_name or ("Full Syllabus" if qs.preparation_mode == "full_syllabus" else "General Assessment"),
                    "difficulty": (qs.difficulty or "Medium").capitalize(),
                    "score_percentage": round(float(qs.score_percentage or 0.0), 1),
                    "correct_count": int(ans_count),
                    "total_questions": int(qs.total_questions),
                    "submitted_at": qs.submitted_at.isoformat() if qs.submitted_at else (qs.started_at.isoformat() if qs.started_at else None),
                })
            return history
        except Exception as e:
            logger.error(f"Failed to fetch user quiz history: {e}", exc_info=True)
            return []
        finally:
            db.close()

    def _guard_admin_privilege_loss(
        self,
        db,
        target: User,
        current_admin_id: str,
        new_role: str,
        new_is_active: bool,
    ) -> None:
        """Prevent self-demotion/self-deactivation and protect the last active admin."""
        from fastapi import HTTPException, status

        if target.id == current_admin_id:
            if new_role != "admin":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Admins cannot revoke their own admin privileges.",
                )
            if not new_is_active:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Admins cannot deactivate their own account.",
                )

        if target.role == "admin" and target.is_active and (new_role != "admin" or not new_is_active):
            active_admins = db.query(User).filter(User.role == "admin", User.is_active == True).count()
            if active_admins <= 1:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot modify the last remaining active admin. At least one active admin account is required.",
                )

    def get_admin_user_detail(self, user_id: str) -> Dict[str, Any]:
        """Retrieve a single user's profile and quiz stats for admin inspection."""
        from fastapi import HTTPException, status

        db = SessionLocal()
        try:
            u = db.query(User).filter(User.id == user_id).first()
            if not u:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"User with ID '{user_id}' not found.",
                )
            stats = (
                db.query(
                    func.count(QuizSession.id).label("quizzes_taken"),
                    func.avg(QuizSession.score_percentage).label("avg_score"),
                    func.max(QuizSession.submitted_at).label("last_active"),
                )
                .filter(QuizSession.user_id == user_id, QuizSession.status == "submitted")
                .first()
            )
            return {
                "id": str(u.id),
                "name": u.full_name or "Anonymous",
                "full_name": u.full_name or "Anonymous",
                "email": u.email,
                "role": u.role,
                "is_active": bool(u.is_active),
                "avatar_url": getattr(u, "avatar_url", None),
                "phone": getattr(u, "phone", None),
                "bio": getattr(u, "bio", None),
                "preferred_language": getattr(u, "preferred_language", None),
                "created_at": u.created_at.isoformat() if u.created_at else None,
                "updated_at": u.updated_at.isoformat() if getattr(u, "updated_at", None) else None,
                "quizzes_taken": int(stats.quizzes_taken or 0) if stats else 0,
                "avg_score": round(float(stats.avg_score or 0.0), 1) if stats else 0.0,
                "last_active": stats.last_active.isoformat() if (stats and stats.last_active) else None,
            }
        finally:
            db.close()

    def update_user_role(self, target_user_id: str, new_role: str, current_admin_id: str) -> User:
        """
        Updates role with protection against self-demotion and last-admin demotion.
        """
        from fastapi import HTTPException, status
        db = SessionLocal()
        try:
            target = db.query(User).filter_by(id=target_user_id).first()
            if not target:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"User with ID '{target_user_id}' not found."
                )

            self._guard_admin_privilege_loss(db, target, current_admin_id, new_role, bool(target.is_active))

            now = datetime.now(timezone.utc)
            if target.role != new_role:
                target.tokens_valid_after = now
            target.role = new_role
            target.updated_at = now
            db.commit()
            db.refresh(target)
            return target
        except HTTPException:
            db.rollback()
            raise
        except Exception as e:
            db.rollback()
            logger.error(f"Failed to update user role: {e}", exc_info=True)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Database error while updating user role."
            )
        finally:
            db.close()

    def update_user_admin(self, target_user_id: str, payload: Any, current_admin_id: str) -> Tuple[User, List[str]]:
        """Update any user's profile, role, or active status as admin with privilege guards."""
        from fastapi import HTTPException, status

        db = SessionLocal()
        try:
            target = db.query(User).filter_by(id=target_user_id).first()
            if not target:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"User with ID '{target_user_id}' not found.",
                )

            fields = payload.model_fields_set
            new_role = payload.role if ("role" in fields and payload.role is not None) else target.role
            new_is_active = (
                bool(payload.is_active)
                if ("is_active" in fields and payload.is_active is not None)
                else bool(target.is_active)
            )
            self._guard_admin_privilege_loss(db, target, current_admin_id, new_role, new_is_active)

            changed_fields: List[str] = []

            if ("full_name" in fields or "name" in fields) and (payload.full_name or payload.name):
                new_name = (payload.full_name or payload.name).strip()
                if new_name != target.full_name:
                    target.full_name = new_name
                    changed_fields.append("full_name")

            if "email" in fields and payload.email is not None:
                clean_email = payload.email.strip().lower()
                if clean_email != target.email:
                    duplicate = db.query(User).filter(User.email == clean_email, User.id != target.id).first()
                    if duplicate:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail="An account with this email address already exists.",
                        )
                    target.email = clean_email
                    target.pending_email = None
                    target.email_change_token = None
                    target.email_change_expires = None
                    changed_fields.append("email")

            if new_role != target.role:
                target.role = new_role
                changed_fields.append("role")

            if new_is_active != bool(target.is_active):
                target.is_active = new_is_active
                changed_fields.append("is_active")

            for attr in ("avatar_url", "phone", "bio", "preferred_language"):
                if attr in fields:
                    val = getattr(payload, attr)
                    if val != getattr(target, attr, None):
                        setattr(target, attr, val)
                        changed_fields.append(attr)

            if changed_fields:
                now = datetime.now(timezone.utc)
                if "role" in changed_fields or ("is_active" in changed_fields and not new_is_active):
                    target.tokens_valid_after = now
                target.updated_at = now
                db.commit()
                db.refresh(target)

            return target, changed_fields
        except HTTPException:
            db.rollback()
            raise
        except Exception as e:
            db.rollback()
            logger.error(f"Failed to update user profile as admin: {e}", exc_info=True)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Database error while updating user profile.",
            )
        finally:
            db.close()

    def _purge_user_records(self, db, target: User, reassign_owner_id: str) -> Dict[str, str]:
        """Reassign content ownership, unlink feedback, and purge all quiz session records for a deleted user."""
        from app.models.quiz_session_topic import QuizSessionTopic
        from app.models.quiz_session_document import QuizSessionDocument

        deleted_info = {
            "id": str(target.id),
            "email": target.email,
            "role": target.role,
        }

        # Preserve uploaded subjects & documents by reassigning ownership
        db.query(Subject).filter(Subject.created_by == target.id).update(
            {Subject.created_by: reassign_owner_id},
            synchronize_session=False,
        )
        db.query(Document).filter(Document.uploaded_by == target.id).update(
            {Document.uploaded_by: reassign_owner_id},
            synchronize_session=False,
        )
        db.query(Feedback).filter(Feedback.user_id == target.id).update(
            {Feedback.user_id: None},
            synchronize_session=False,
        )
        # Preserve anti-abuse trial claim hashes permanently while detaching deleted user_id
        db.query(FreeTrialClaim).filter(FreeTrialClaim.user_id == target.id).update(
            {FreeTrialClaim.user_id: None},
            synchronize_session=False,
        )

        session_ids = [
            row[0]
            for row in db.query(QuizSession.id).filter(QuizSession.user_id == target.id).all()
        ]
        if session_ids:
            sq_ids = [
                row[0]
                for row in db.query(QuizSessionQuestion.id)
                .filter(QuizSessionQuestion.session_id.in_(session_ids))
                .all()
            ]
            for i in range(0, len(sq_ids), 500):
                db.query(QuizAnswer).filter(
                    QuizAnswer.session_question_id.in_(sq_ids[i : i + 500])
                ).delete(synchronize_session=False)

            for model_cls in (QuizSessionQuestion, QuizSessionTopic, QuizSessionDocument):
                db.query(model_cls).filter(model_cls.session_id.in_(session_ids)).delete(
                    synchronize_session=False
                )
            db.query(QuizSession).filter(QuizSession.id.in_(session_ids)).delete(
                synchronize_session=False
            )

        db.delete(target)
        return deleted_info

    def delete_user_admin(self, target_user_id: str, current_admin_id: str) -> Dict[str, str]:
        """Safely delete a user after cleaning up or reassigning foreign-key dependencies."""
        from fastapi import HTTPException, status

        db = SessionLocal()
        try:
            target = db.query(User).filter_by(id=target_user_id).first()
            if not target:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"User with ID '{target_user_id}' not found.",
                )

            if target.id == current_admin_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Admins cannot delete their own account.",
                )

            if target.role == "admin" and target.is_active:
                active_admins = db.query(User).filter(User.role == "admin", User.is_active == True).count()
                if active_admins <= 1:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Cannot delete the last remaining active admin.",
                    )

            deleted_info = self._purge_user_records(db, target, current_admin_id)
            db.commit()
            invalidate_user_insights_cache(target_user_id)
            try:
                from app.services.leaderboard_service import invalidate_leaderboard_cache
                invalidate_leaderboard_cache()
            except Exception:
                pass
            return deleted_info
        except HTTPException:
            db.rollback()
            raise
        except Exception as e:
            db.rollback()
            logger.error(f"Failed to delete user: {e}", exc_info=True)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Database error while deleting user.",
            )
        finally:
            db.close()

    def delete_user_self(self, target_user_id: str) -> Dict[str, str]:
        """GDPR self-service account deletion: erases PII & quiz history while preserving shared curriculum."""
        from fastapi import HTTPException, status

        db = SessionLocal()
        try:
            target = db.query(User).filter_by(id=target_user_id).first()
            if not target:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Account not found.",
                )

            if target.role == "admin" and target.is_active:
                active_admins = db.query(User).filter(User.role == "admin", User.is_active == True).count()
                if active_admins <= 1:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Cannot delete the last remaining active admin account.",
                    )

            other_admin = (
                db.query(User.id)
                .filter(User.role == "admin", User.is_active == True, User.id != target.id)
                .first()
            )
            reassign_owner_id = str(other_admin[0]) if other_admin else self.get_or_create_demo_user(db).id

            deleted_info = self._purge_user_records(db, target, reassign_owner_id)
            db.commit()
            invalidate_user_insights_cache(target_user_id)
            try:
                from app.services.leaderboard_service import invalidate_leaderboard_cache
                invalidate_leaderboard_cache()
            except Exception:
                pass
            return deleted_info
        except HTTPException:
            db.rollback()
            raise
        except Exception as e:
            db.rollback()
            logger.error("Failed to self-delete user '%s': %s", target_user_id, e, exc_info=True)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Database error while deleting your account.",
            )
        finally:
            db.close()

    def export_user_data(self, user_id: str) -> Optional[Dict[str, Any]]:
        """GDPR Article 15/20 data export: safe profile, insights, quiz history, and own feedback."""
        db = SessionLocal()
        try:
            user = db.query(User).filter_by(id=user_id).first()
            if not user:
                return None

            profile = {
                "id": str(user.id),
                "full_name": user.full_name,
                "email": user.email,
                "role": user.role,
                "is_active": bool(user.is_active),
                "avatar_url": user.avatar_url,
                "phone": user.phone,
                "bio": user.bio,
                "preferred_language": user.preferred_language,
                "created_at": user.created_at.isoformat() if user.created_at else None,
                "updated_at": user.updated_at.isoformat() if user.updated_at else None,
            }

            feedback_rows = (
                db.query(Feedback)
                .filter(Feedback.user_id == user_id)
                .order_by(Feedback.created_at.desc())
                .limit(200)
                .all()
            )
            feedback_list = [
                {
                    "id": str(fb.id),
                    "quiz_session_id": fb.quiz_session_id,
                    "question_id": fb.question_id,
                    "review_text": fb.review_text,
                    "created_at": fb.created_at.isoformat() if fb.created_at else None,
                }
                for fb in feedback_rows
            ]
        finally:
            db.close()

        return {
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "gdpr_notice": (
                "Personal account data, learning insights, quiz history, and question feedback "
                "stored for your KPNexora account."
            ),
            "profile": profile,
            "insights": self.get_student_insights(user_id),
            "quiz_history": self.get_user_quiz_history(user_id=user_id),
            "feedback_submitted": feedback_list,
        }

    # Feedback handling methods
    def insert_feedback(self, record: dict) -> None:
        """Insert a feedback record into the quiz_feedback table.
        Expected keys: id, quiz_session_id, question_id, review_text, user_id (optional), created_at.
        """
        db = SessionLocal()
        try:
            fb = Feedback(
                id=record.get("id") or str(uuid.uuid4()),
                quiz_session_id=str(record["quiz_session_id"]),
                question_id=str(record["question_id"]),
                review_text=str(record["review_text"]),
                user_id=str(record["user_id"]) if record.get("user_id") else None,
                created_at=datetime.now(timezone.utc),
            )
            db.add(fb)
            db.commit()
            logger.info(f"Persisted question feedback {fb.id} for quiz_session={fb.quiz_session_id}, question={fb.question_id}")
        except Exception as e:
            db.rollback()
            logger.error(f"Failed to insert feedback: {e}", exc_info=True)
            raise e
        finally:
            db.close()

    def fetch_feedback_by_quiz(self, quiz_session_id: str) -> List[Dict[str, Any]]:
        """Fetch all feedback records for a given quiz session.
        Returns list of dicts matching the stored fields.
        """
        db = SessionLocal()
        try:
            rows = (
                db.query(Feedback)
                .filter(Feedback.quiz_session_id == quiz_session_id)
                .order_by(Feedback.created_at.desc())
                .all()
            )
            return [
                {
                    "id": r.id,
                    "quiz_session_id": r.quiz_session_id,
                    "question_id": r.question_id,
                    "review_text": r.review_text,
                    "user_id": r.user_id,
                    "created_at": r.created_at.isoformat() if r.created_at else None,
                }
                for r in rows
            ]
        except Exception as e:
            logger.error(f"Failed to fetch feedback: {e}", exc_info=True)
            return []
        finally:
            db.close()

    def get_all_feedback(self, limit: int = 100) -> List[Dict[str, Any]]:
        """Fetch all feedback records across all quizzes (Admin)."""
        db = SessionLocal()
        try:
            rows = (
                db.query(Feedback)
                .order_by(Feedback.created_at.desc())
                .limit(limit)
                .all()
            )
            return [
                {
                    "id": r.id,
                    "quiz_session_id": r.quiz_session_id,
                    "question_id": r.question_id,
                    "review_text": r.review_text,
                    "user_id": r.user_id,
                    "created_at": r.created_at.isoformat() if r.created_at else None,
                }
                for r in rows
            ]
        except Exception as e:
            logger.error(f"Failed to fetch all feedback: {e}", exc_info=True)
            return []
        finally:
            db.close()

    def get_storage_stats(self) -> Dict[str, Any]:
        """Return persisted document & chunk character counts for storage monitoring."""
        db = SessionLocal()
        try:
            total_docs = db.query(Document.id).count()
            total_chunks = db.query(DocumentChunk.id).count()
            total_chars = int(db.query(func.coalesce(func.sum(DocumentChunk.character_count), 0)).scalar() or 0)
            unique_hashes = (
                db.query(func.count(func.distinct(Document.file_hash)))
                .filter(Document.file_hash.isnot(None))
                .scalar()
                or 0
            )
            return {
                "total_documents": int(total_docs),
                "total_chunks": int(total_chunks),
                "total_characters": total_chars,
                "approx_text_kb": round(total_chars / 1024.0, 2),
                "unique_file_hashes": int(unique_hashes),
            }
        except Exception as e:
            logger.error("Failed to compute syllabus storage stats: %s", e, exc_info=True)
            return {
                "total_documents": 0,
                "total_chunks": 0,
                "total_characters": 0,
                "approx_text_kb": 0.0,
                "unique_file_hashes": 0,
            }
        finally:
            db.close()

    def get_existing_document_storage_path(
        self,
        subject_name: str,
        file_hash: str,
        is_private: bool = False,
        owner_user_id: Optional[str] = None,
    ) -> Optional[str]:
        """Return storage_path if an active document with matching scoped subject + file_hash already exists."""
        if not subject_name or not file_hash:
            return None
        db = SessionLocal()
        try:
            query = (
                db.query(Document.storage_path)
                .join(Subject, Document.subject_id == Subject.id)
                .filter(
                    func.lower(Subject.name) == subject_name.strip().lower(),
                    Subject.is_private == is_private,
                    Document.file_hash == file_hash,
                    Document.is_active == True,
                )
            )
            if is_private and owner_user_id:
                query = query.filter(Subject.created_by == owner_user_id)
            row = query.first()
            return row[0] if row else None
        except Exception as e:
            logger.warning("Failed to check existing document storage path: %s", e)
            return None
        finally:
            db.close()

    def list_documents(
        self,
        subject_name: Optional[str] = None,
        uploaded_by: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """List stored syllabus documents with subject names, ownership, and storage locations."""
        db = SessionLocal()
        try:
            query = (
                db.query(Document, Subject.name, Subject.is_private)
                .join(Subject, Document.subject_id == Subject.id)
                .filter(Document.is_active == True)
            )
            if subject_name and subject_name.strip():
                query = query.filter(func.lower(Subject.name) == subject_name.strip().lower())
            if uploaded_by:
                query = query.filter(Document.uploaded_by == uploaded_by)
            rows = query.order_by(Document.created_at.desc()).all()
            doc_ids = [str(doc.id) for doc, _, _ in rows]
            subj_ids = list({str(doc.subject_id) for doc, _, _ in rows})
            doc_topics_map: Dict[str, List[str]] = {}
            subj_topics_map: Dict[str, List[str]] = {}
            if doc_ids:
                dt_rows = (
                    db.query(DocumentChunk.document_id, Topic.name)
                    .join(ChunkTopic, ChunkTopic.chunk_id == DocumentChunk.id)
                    .join(Topic, ChunkTopic.topic_id == Topic.id)
                    .filter(DocumentChunk.document_id.in_(doc_ids))
                    .distinct()
                    .all()
                )
                for did, tname in dt_rows:
                    doc_topics_map.setdefault(str(did), []).append(tname)
                st_rows = (
                    db.query(Topic.subject_id, Topic.name)
                    .filter(Topic.subject_id.in_(subj_ids))
                    .order_by(Topic.sort_order.asc(), Topic.name.asc())
                    .all()
                )
                for sid, tname in st_rows:
                    subj_topics_map.setdefault(str(sid), []).append(tname)

            return [
                {
                    "id": str(doc.id),
                    "subject_id": str(doc.subject_id),
                    "subject_name": subj_name,
                    "is_private": bool(is_priv),
                    "uploaded_by": str(doc.uploaded_by),
                    "original_filename": doc.original_filename,
                    "content_type": doc.content_type,
                    "file_size_bytes": int(doc.file_size_bytes or 0),
                    "file_hash": doc.file_hash,
                    "storage_path": doc.storage_path,
                    "topics": sorted(doc_topics_map.get(str(doc.id)) or subj_topics_map.get(str(doc.subject_id), []))[:20],
                    "storage_provider": (
                        "supabase"
                        if (doc.storage_path or "").startswith(("syllabi/", "private/"))
                        else "local_metadata_only"
                    ),
                    "created_at": doc.created_at.isoformat() if doc.created_at else None,
                }
                for doc, subj_name, is_priv in rows
            ]
        except Exception as e:
            logger.error("Failed to list syllabus documents: %s", e, exc_info=True)
            return []
        finally:
            db.close()

    def get_document_by_id(self, document_id: str) -> Optional[Dict[str, Any]]:
        """Return document metadata including ownership and privacy flag, or None if not found."""
        db = SessionLocal()
        try:
            row = (
                db.query(Document, Subject.is_private)
                .join(Subject, Document.subject_id == Subject.id)
                .filter(Document.id == document_id)
                .first()
            )
            if not row:
                return None
            doc, is_priv = row
            return {
                "id": str(doc.id),
                "subject_id": str(doc.subject_id),
                "uploaded_by": str(doc.uploaded_by),
                "subject_is_private": bool(is_priv),
                "original_filename": doc.original_filename,
                "content_type": doc.content_type,
                "file_size_bytes": int(doc.file_size_bytes or 0),
                "file_hash": doc.file_hash,
                "storage_path": doc.storage_path,
                "is_active": bool(doc.is_active),
            }
        except Exception as e:
            logger.error("Failed to fetch document '%s': %s", document_id, e, exc_info=True)
            return None
        finally:
            db.close()

    def delete_document(self, document_id: str) -> Optional[Dict[str, Any]]:
        """Delete a Document, purge its DocumentChunks, and hide empty private subjects cleanly."""
        from app.models.quiz_session_document import QuizSessionDocument

        db = SessionLocal()
        try:
            doc = db.query(Document).filter(Document.id == document_id).first()
            if not doc:
                return None

            meta = {
                "document_id": str(doc.id),
                "subject_id": str(doc.subject_id),
                "original_filename": doc.original_filename,
                "storage_path": doc.storage_path,
            }
            subj_id = doc.subject_id
            chunks_deleted = (
                db.query(DocumentChunk)
                .filter(DocumentChunk.document_id == doc.id)
                .delete(synchronize_session=False)
            )
            db.query(QuizSessionDocument).filter(QuizSessionDocument.document_id == doc.id).delete(
                synchronize_session=False
            )
            db.delete(doc)
            db.flush()

            subj = db.query(Subject).filter(Subject.id == subj_id).first()
            if subj and subj.is_private:
                remaining = (
                    db.query(Document.id)
                    .filter(Document.subject_id == subj.id, Document.is_active == True)
                    .count()
                )
                if remaining == 0:
                    subj.is_active = False

            db.commit()
            invalidate_curriculum_cache()
            meta["chunks_deleted"] = int(chunks_deleted)
            return meta
        except Exception as e:
            db.rollback()
            logger.error("Failed to delete document '%s': %s", document_id, e, exc_info=True)
            return None
        finally:
            db.close()

    @staticmethod
    def _normalize_utc(dt: Optional[datetime]) -> Optional[datetime]:
        if dt is None:
            return None
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)

    def _resolve_active_subscription(self, db, user_id: str) -> Optional[UserSubscription]:
        """Return latest active unexpired UserSubscription and expire any lapsed rows lazily."""
        now = datetime.now(timezone.utc)
        rows = (
            db.query(UserSubscription)
            .filter(UserSubscription.user_id == user_id, UserSubscription.status == "active")
            .order_by(UserSubscription.expires_at.desc(), UserSubscription.created_at.desc())
            .all()
        )
        active_sub: Optional[UserSubscription] = None
        dirty = False
        for row in rows:
            exp = self._normalize_utc(row.expires_at)
            if exp is not None and exp <= now:
                row.status = "expired"
                row.updated_at = now
                dirty = True
                continue
            if active_sub is None:
                active_sub = row
        if dirty:
            db.commit()
        return active_sub

    def get_user_entitlements(self, user_id: str) -> Dict[str, Any]:
        """Compute live Pro status, PDF/Podcast limits, and unlocked features for a user."""
        db = SessionLocal()
        try:
            user = db.query(User).filter_by(id=user_id).first()
            if not user:
                return {
                    "is_pro": False,
                    "is_admin": False,
                    "plan_id": "free",
                    "plan_name": "Free Plan",
                    "billing_cycle": None,
                    "status": "free",
                    "subject_limit": 1,
                    "pdf_limit": 1,
                    "private_documents_count": 0,
                    "pdfs_remaining": 0,
                    "podcast_limit": 1,
                    "private_podcasts_used": 0,
                    "podcasts_remaining": 0,
                    "expires_at": None,
                    "days_remaining": 0,
                    "features": {
                        "unlimited_pdf_uploads": False,
                        "unlimited_podcasts": False,
                        "custom_podcast_focus": False,
                        "full_syllabus_pro": False,
                        "priority_ai_tutor": False,
                    },
                }

            priv_docs = int(
                db.query(Document.id)
                .join(Subject, Document.subject_id == Subject.id)
                .filter(Document.uploaded_by == user.id, Subject.is_private == True, Document.is_active == True)
                .count()
            )
            priv_podcasts = int(
                db.query(PodcastEpisode.id)
                .filter(PodcastEpisode.user_id == user.id, PodcastEpisode.is_private == True)
                .count()
            )

            if user.role == "admin":
                return {
                    "is_pro": True,
                    "is_admin": True,
                    "plan_id": "admin_unlimited",
                    "plan_name": "Admin Unlimited",
                    "billing_cycle": None,
                    "status": "active",
                    "subject_limit": 999,
                    "pdf_limit": 999,
                    "private_documents_count": priv_docs,
                    "pdfs_remaining": 999,
                    "podcast_limit": 999,
                    "private_podcasts_used": priv_podcasts,
                    "podcasts_remaining": 999,
                    "expires_at": None,
                    "days_remaining": 999,
                    "features": {
                        "unlimited_pdf_uploads": True,
                        "unlimited_podcasts": True,
                        "custom_podcast_focus": True,
                        "full_syllabus_pro": True,
                        "priority_ai_tutor": True,
                    },
                }

            active_sub = self._resolve_active_subscription(db, user.id)
            if active_sub:
                exp = self._normalize_utc(active_sub.expires_at)
                days_rem = max(0, (exp - datetime.now(timezone.utc)).days + 1) if exp else 0
                pdf_lim = max(1, int(active_sub.pdf_limit or 5))
                pod_lim = max(1, int(active_sub.podcast_limit or 5))
                return {
                    "is_pro": True,
                    "is_admin": False,
                    "plan_id": active_sub.plan_id,
                    "plan_name": active_sub.plan_name,
                    "billing_cycle": active_sub.billing_cycle,
                    "status": "active",
                    "subject_limit": int(active_sub.subject_limit or 1),
                    "pdf_limit": pdf_lim,
                    "private_documents_count": priv_docs,
                    "pdfs_remaining": max(0, pdf_lim - priv_docs),
                    "podcast_limit": pod_lim,
                    "private_podcasts_used": priv_podcasts,
                    "podcasts_remaining": max(0, pod_lim - priv_podcasts),
                    "expires_at": exp.isoformat() if exp else None,
                    "days_remaining": days_rem,
                    "features": {
                        "unlimited_pdf_uploads": True,
                        "unlimited_podcasts": True,
                        "custom_podcast_focus": True,
                        "full_syllabus_pro": True,
                        "priority_ai_tutor": True,
                    },
                }

            return {
                "is_pro": False,
                "is_admin": False,
                "plan_id": "free",
                "plan_name": "Free Plan",
                "billing_cycle": None,
                "status": "free",
                "subject_limit": 1,
                "pdf_limit": 1,
                "private_documents_count": priv_docs,
                "pdfs_remaining": max(0, 1 - priv_docs),
                "podcast_limit": 1,
                "private_podcasts_used": priv_podcasts,
                "podcasts_remaining": max(0, 1 - priv_podcasts),
                "expires_at": None,
                "days_remaining": 0,
                "features": {
                    "unlimited_pdf_uploads": False,
                    "unlimited_podcasts": False,
                    "custom_podcast_focus": False,
                    "full_syllabus_pro": False,
                    "priority_ai_tutor": False,
                },
            }
        finally:
            db.close()

    def is_user_pro(self, user_id: Optional[str]) -> bool:
        """Fast Pro check used by quiz/tutor priority rate limits (reuses active subscription check)."""
        if not user_id:
            return False
        db = SessionLocal()
        try:
            user = db.query(User.role).filter(User.id == user_id).first()
            if user and user[0] == "admin":
                return True
            return self._resolve_active_subscription(db, user_id) is not None
        except Exception:
            return False
        finally:
            db.close()

    def get_student_upload_quota(self, user_id: str) -> Dict[str, Any]:
        """Return upload quota taking both Pro subscription plans and 1-free-PDF trial into account."""
        db = SessionLocal()
        try:
            user = db.query(User).filter_by(id=user_id).first()
            if not user:
                return {
                    "can_upload_free": False,
                    "free_upload_used": True,
                    "has_phone": False,
                    "is_admin": False,
                    "is_pro": False,
                    "can_upload": False,
                    "plan_name": "Free Plan",
                    "pdf_limit": 1,
                    "pdfs_remaining": 0,
                    "private_documents_count": 0,
                    "reason": "Account not found.",
                }

            priv_docs = (
                db.query(Document.id)
                .join(Subject, Document.subject_id == Subject.id)
                .filter(Document.uploaded_by == user.id, Subject.is_private == True, Document.is_active == True)
                .count()
            )
            if user.role == "admin":
                return {
                    "can_upload_free": True,
                    "free_upload_used": False,
                    "has_phone": bool(user.phone),
                    "is_admin": True,
                    "is_pro": True,
                    "can_upload": True,
                    "plan_name": "Admin Unlimited",
                    "pdf_limit": 999,
                    "pdfs_remaining": 999,
                    "private_documents_count": int(priv_docs),
                    "reason": "Admin accounts have unlimited syllabus uploads.",
                }

            active_sub = self._resolve_active_subscription(db, user.id)
            if active_sub:
                pdf_lim = max(1, int(active_sub.pdf_limit or 5))
                rem = max(0, pdf_lim - int(priv_docs))
                return {
                    "can_upload_free": False,
                    "free_upload_used": True,
                    "has_phone": bool(user.phone),
                    "is_admin": False,
                    "is_pro": True,
                    "can_upload": rem > 0,
                    "plan_name": active_sub.plan_name,
                    "pdf_limit": pdf_lim,
                    "pdfs_remaining": rem,
                    "private_documents_count": int(priv_docs),
                    "reason": (
                        f"{active_sub.plan_name} active ({rem} PDF upload(s) remaining)."
                        if rem > 0
                        else f"You reached your {active_sub.plan_name} limit ({pdf_lim} PDFs). Upgrade plan for more uploads."
                    ),
                }

            email_hash = hash_trial_identifier(canonicalize_email(user.email))
            has_valid_phone = False
            phone_hash = None
            if user.phone:
                try:
                    phone_hash = hash_trial_identifier(normalize_phone_digits(user.phone))
                    has_valid_phone = True
                except ValueError:
                    has_valid_phone = False

            claim_filters = [FreeTrialClaim.canonical_email_hash == email_hash]
            if phone_hash:
                claim_filters.append(FreeTrialClaim.phone_hash == phone_hash)
            existing_claim = db.query(FreeTrialClaim.id).filter(or_(*claim_filters)).first()

            if existing_claim:
                return {
                    "can_upload_free": False,
                    "free_upload_used": True,
                    "has_phone": has_valid_phone,
                    "is_admin": False,
                    "is_pro": False,
                    "can_upload": False,
                    "plan_name": "Free Plan",
                    "pdf_limit": 1,
                    "pdfs_remaining": 0,
                    "private_documents_count": int(priv_docs),
                    "reason": "You have already used your 1 free PDF upload. Buy a subscription plan to upload new PDFs and unlock Pro features.",
                }

            return {
                "can_upload_free": True,
                "free_upload_used": False,
                "has_phone": has_valid_phone,
                "is_admin": False,
                "is_pro": False,
                "can_upload": True,
                "plan_name": "Free Plan",
                "pdf_limit": 1,
                "pdfs_remaining": 1,
                "private_documents_count": int(priv_docs),
                "reason": (
                    "1 free PDF upload available."
                    if has_valid_phone
                    else "Add a valid 10-digit mobile number to claim your 1 free PDF upload."
                ),
            }
        finally:
            db.close()

    def check_and_prepare_free_upload(
        self,
        user_id: str,
        phone_input: Optional[str] = None,
    ) -> Optional[Dict[str, str]]:
        """
        Verify student upload eligibility:
        - Admins and Pro subscribers (within their plan pdf_limit) bypass the 1-free-PDF gate.
        - Free users get 1 free PDF upload per mobile + canonical email, then 402 Payment Required.
        """
        from fastapi import HTTPException, status

        db = SessionLocal()
        try:
            user = db.query(User).filter_by(id=user_id).first()
            if not user:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

            if user.role == "admin":
                return None

            active_sub = self._resolve_active_subscription(db, user.id)
            if active_sub:
                priv_docs = (
                    db.query(Document.id)
                    .join(Subject, Document.subject_id == Subject.id)
                    .filter(Document.uploaded_by == user.id, Subject.is_private == True, Document.is_active == True)
                    .count()
                )
                pdf_lim = max(1, int(active_sub.pdf_limit or 5))
                if int(priv_docs) >= pdf_lim:
                    raise HTTPException(
                        status_code=status.HTTP_402_PAYMENT_REQUIRED,
                        detail=(
                            f"Your {active_sub.plan_name} allows up to {pdf_lim} personal PDFs. "
                            "Upgrade to a higher subscription plan to upload more PDFs."
                        ),
                    )
                return None

            raw_phone = (phone_input or "").strip() or (user.phone or "").strip()
            if not raw_phone:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Please provide a valid 10-digit mobile number to claim your 1 free PDF upload.",
                )

            try:
                norm_digits = normalize_phone_digits(raw_phone)
            except ValueError as ve:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))

            phone_hash = hash_trial_identifier(norm_digits)
            email_hash = hash_trial_identifier(canonicalize_email(user.email))

            existing_claim = (
                db.query(FreeTrialClaim.id)
                .filter(
                    or_(
                        FreeTrialClaim.phone_hash == phone_hash,
                        FreeTrialClaim.canonical_email_hash == email_hash,
                    )
                )
                .first()
            )
            if existing_claim:
                raise HTTPException(
                    status_code=status.HTTP_402_PAYMENT_REQUIRED,
                    detail=(
                        "You have already used your 1 free PDF upload. "
                        "Buy a subscription plan to upload a new PDF and unlock all Pro features."
                    ),
                )

            # Save normalized phone on user profile if missing or different
            if user.phone != norm_digits:
                user.phone = norm_digits
                user.updated_at = datetime.now(timezone.utc)
                db.commit()

            return {"phone_hash": phone_hash, "canonical_email_hash": email_hash}
        except HTTPException:
            db.rollback()
            raise
        except Exception as e:
            db.rollback()
            logger.error("Failed free-upload quota check for user '%s': %s", user_id, e, exc_info=True)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to verify upload eligibility.",
            )
        finally:
            db.close()

    def record_free_upload_claim(
        self,
        user_id: str,
        phone_hash: str,
        canonical_email_hash: str,
        document_id: Optional[str],
    ) -> bool:
        """Persist permanent FreeTrialClaim entry after a successful free student PDF upload."""
        db = SessionLocal()
        try:
            existing = (
                db.query(FreeTrialClaim.id)
                .filter(
                    or_(
                        FreeTrialClaim.phone_hash == phone_hash,
                        FreeTrialClaim.canonical_email_hash == canonical_email_hash,
                    )
                )
                .first()
            )
            if existing:
                return False
            db.add(FreeTrialClaim(
                id=str(uuid.uuid4()),
                phone_hash=phone_hash,
                canonical_email_hash=canonical_email_hash,
                user_id=user_id,
                first_document_id=document_id,
            ))
            db.commit()
            return True
        except Exception as e:
            db.rollback()
            logger.warning("Failed to record free trial claim for user '%s': %s", user_id, e)
            return False
        finally:
            db.close()

    @staticmethod
    def _compute_tier(total_xp: int) -> str:
        if total_xp >= 3000:
            return "Legend"
        if total_xp >= 1500:
            return "Gold Topper"
        if total_xp >= 500:
            return "Silver Scholar"
        if total_xp >= 100:
            return "Bronze Learner"
        return "Starter"

    @staticmethod
    def _build_learner_badges(
        total_quizzes: int = 0,
        longest_streak: int = 0,
        max_score_pct: float = 0.0,
        full_syllabus_count: int = 0,
        weak_topic_count: int = 0,
        has_topic_mastery: bool = False,
        total_xp: int = 0,
    ) -> List[Dict[str, Any]]:
        """Build deterministic badge unlock & progress states from already-computed insights."""
        specs = [
            ("first_step", "First Step", "Complete your first quiz", "🎯", min(total_quizzes, 1), 1),
            ("streak_3", "3-Day Streak", "Practice 3 days in a row", "🔥", min(longest_streak, 3), 3),
            ("streak_7", "Weekly Warrior", "Practice 7 days in a row", "⚡", min(longest_streak, 7), 7),
            ("perfectionist", "Perfectionist", "Score 100% in any quiz", "💯", 1 if max_score_pct >= 100.0 else 0, 1),
            ("syllabus_conqueror", "Syllabus Conqueror", "Complete a Full Syllabus test", "📚", min(full_syllabus_count, 1), 1),
            ("mistake_crusher", "Mistake Crusher", "Complete a Fix My Mistakes quiz", "🧠", min(weak_topic_count, 1), 1),
            ("topic_master", "Topic Master", "Reach 85%+ accuracy on a topic (4+ Qs)", "⭐", 1 if has_topic_mastery else 0, 1),
            ("bronze_learner", "Bronze Learner", "Earn 100 XP", "🥉", min(total_xp, 100), 100),
            ("silver_scholar", "Silver Scholar", "Earn 500 XP", "🥈", min(total_xp, 500), 500),
            ("gold_topper", "Gold Topper", "Earn 1,500 XP", "🥇", min(total_xp, 1500), 1500),
            ("legend", "Legend", "Earn 3,000 XP", "👑", min(total_xp, 3000), 3000),
        ]
        return [
            {
                "id": b_id,
                "name": name,
                "description": desc,
                "icon": icon,
                "unlocked": curr >= target,
                "progress_current": int(curr),
                "progress_target": int(target),
            }
            for b_id, name, desc, icon, curr, target in specs
        ]

    def get_student_insights(self, user_id: str) -> Dict[str, Any]:
        """Compute lightweight student streak, XP, accuracy, topic mastery, badges, and mistake count (60s TTL cached)."""
        cached = _USER_INSIGHTS_CACHE.get(user_id)
        if cached is not None:
            return cached

        zero_badges = self._build_learner_badges()
        empty_payload = {
            "current_streak_days": 0,
            "longest_streak_days": 0,
            "total_xp": 0,
            "tier": "Starter",
            "total_quizzes": 0,
            "total_questions_answered": 0,
            "overall_accuracy_pct": 0.0,
            "mistake_bank_count": 0,
            "unlocked_badges_count": 0,
            "total_badges_count": len(zero_badges),
            "badges": zero_badges,
            "weak_topics": [],
            "strong_topics": [],
        }
        if not user_id:
            return empty_payload

        db = SessionLocal()
        try:
            session_rows = (
                db.query(
                    QuizSession.total_questions,
                    QuizSession.score_percentage,
                    QuizSession.difficulty,
                    QuizSession.submitted_at,
                    QuizSession.started_at,
                    QuizSession.preparation_mode,
                )
                .filter(
                    QuizSession.user_id == user_id,
                    QuizSession.status == "submitted",
                )
                .order_by(func.coalesce(QuizSession.submitted_at, QuizSession.started_at).desc())
                .limit(200)
                .all()
            )
            if not session_rows:
                _USER_INSIGHTS_CACHE.set(user_id, empty_payload)
                return empty_payload

            total_quizzes = int(
                db.query(func.count(QuizSession.id))
                .filter(QuizSession.user_id == user_id, QuizSession.status == "submitted")
                .scalar()
                or len(session_rows)
            )

            diff_weights = {"easy": 1, "medium": 2, "hard": 3}
            total_xp = 0
            total_q_answered = 0
            total_correct_est = 0
            max_score_pct = 0.0
            full_syllabus_count = 0
            weak_topic_count = 0
            active_dates = set()

            for total_q, score_pct, diff_val, sub_at, start_at, prep_mode in session_rows:
                tq = int(total_q or 0)
                sp = float(score_pct or 0.0)
                if sp > max_score_pct:
                    max_score_pct = sp
                if prep_mode == "full_syllabus":
                    full_syllabus_count += 1
                elif prep_mode == "weak_topic":
                    weak_topic_count += 1
                corr_est = round((sp / 100.0) * tq) if tq > 0 else 0
                weight = diff_weights.get((diff_val or "medium").lower(), 2)
                total_xp += max(5, corr_est * weight * 5)
                total_q_answered += tq
                total_correct_est += corr_est
                ts = sub_at or start_at
                if ts is not None:
                    ts_utc = ts.astimezone(timezone.utc) if ts.tzinfo else ts.replace(tzinfo=timezone.utc)
                    active_dates.add(ts_utc.date())

            # Daily streak calculation in UTC
            current_streak = 0
            longest_streak = 0
            if active_dates:
                sorted_asc = sorted(active_dates)
                run = 1
                longest_streak = 1
                for i in range(1, len(sorted_asc)):
                    if (sorted_asc[i] - sorted_asc[i - 1]).days == 1:
                        run += 1
                        if run > longest_streak:
                            longest_streak = run
                    else:
                        run = 1

                today_utc = datetime.now(timezone.utc).date()
                latest_day = sorted_asc[-1]
                if (today_utc - latest_day).days <= 1:
                    expected = latest_day
                    for d in reversed(sorted_asc):
                        if d == expected:
                            current_streak += 1
                            expected = expected - timedelta(days=1)
                        elif d < expected:
                            break

            # DB-side topic mastery aggregation
            topic_rows = (
                db.query(
                    Subject.name,
                    Topic.name,
                    func.count(QuizAnswer.id),
                    func.sum(case((QuizAnswer.is_correct == True, 1), else_=0)),
                )
                .join(QuizSessionQuestion, QuizAnswer.session_question_id == QuizSessionQuestion.id)
                .join(QuizSession, QuizSessionQuestion.session_id == QuizSession.id)
                .outerjoin(Question, QuizSessionQuestion.question_id == Question.id)
                .outerjoin(Topic, func.coalesce(Question.topic_id, QuizSession.topic_id) == Topic.id)
                .outerjoin(Subject, func.coalesce(Question.subject_id, QuizSession.subject_id) == Subject.id)
                .filter(
                    QuizSession.user_id == user_id,
                    QuizSession.status == "submitted",
                )
                .group_by(Subject.name, Topic.name)
                .all()
            )

            topic_items: List[Dict[str, Any]] = []
            exact_ans_total = 0
            exact_ans_correct = 0
            has_topic_mastery = False
            for subj_name, top_name, attempts, correct_sum in topic_rows:
                att = int(attempts or 0)
                corr = int(correct_sum or 0)
                exact_ans_total += att
                exact_ans_correct += corr
                if att <= 0 or not top_name or _is_synthetic_topic_name(top_name):
                    continue
                acc = round((corr / att) * 100.0, 1)
                if att >= 4 and acc >= 85.0:
                    has_topic_mastery = True
                topic_items.append({
                    "subject": subj_name or "General",
                    "topic": top_name,
                    "attempts": att,
                    "correct_count": corr,
                    "wrong_count": max(0, att - corr),
                    "accuracy_pct": acc,
                })

            weak_topics = sorted(
                [t for t in topic_items if t["accuracy_pct"] < 75.0 or t["wrong_count"] > 0],
                key=lambda x: (x["accuracy_pct"], -x["wrong_count"]),
            )[:5]
            strong_topics = sorted(
                [t for t in topic_items if t["accuracy_pct"] >= 75.0],
                key=lambda x: (-x["accuracy_pct"], -x["attempts"]),
            )[:5]

            # Latest-outcome mistake bank count (bounded to 500 lightweight tuples)
            recent_outcomes = (
                db.query(QuizSessionQuestion.question_id, QuizAnswer.is_correct)
                .join(QuizSessionQuestion, QuizAnswer.session_question_id == QuizSessionQuestion.id)
                .join(QuizSession, QuizSessionQuestion.session_id == QuizSession.id)
                .filter(
                    QuizSession.user_id == user_id,
                    QuizSession.status == "submitted",
                )
                .order_by(
                    func.coalesce(QuizAnswer.answered_at, QuizSession.submitted_at, QuizSession.started_at).desc(),
                    QuizSessionQuestion.question_order.desc(),
                )
                .limit(500)
                .all()
            )
            latest_by_qid: Dict[str, bool] = {}
            for qid, is_corr in recent_outcomes:
                if qid not in latest_by_qid:
                    latest_by_qid[qid] = bool(is_corr)
            mistake_bank_count = sum(1 for ok in latest_by_qid.values() if not ok)

            overall_acc = (
                round((exact_ans_correct / exact_ans_total) * 100.0, 1)
                if exact_ans_total > 0
                else (round((total_correct_est / total_q_answered) * 100.0, 1) if total_q_answered > 0 else 0.0)
            )

            badges = self._build_learner_badges(
                total_quizzes=total_quizzes,
                longest_streak=longest_streak,
                max_score_pct=max_score_pct,
                full_syllabus_count=full_syllabus_count,
                weak_topic_count=weak_topic_count,
                has_topic_mastery=has_topic_mastery,
                total_xp=total_xp,
            )

            result = {
                "current_streak_days": current_streak,
                "longest_streak_days": longest_streak,
                "total_xp": total_xp,
                "tier": self._compute_tier(total_xp),
                "total_quizzes": total_quizzes,
                "total_questions_answered": exact_ans_total or total_q_answered,
                "overall_accuracy_pct": overall_acc,
                "mistake_bank_count": mistake_bank_count,
                "unlocked_badges_count": sum(1 for b in badges if b["unlocked"]),
                "total_badges_count": len(badges),
                "badges": badges,
                "weak_topics": weak_topics,
                "strong_topics": strong_topics,
            }
            _USER_INSIGHTS_CACHE.set(user_id, result)
            return result
        except Exception as e:
            logger.error("Failed to compute student insights for user '%s': %s", user_id, e, exc_info=True)
            return empty_payload
        finally:
            db.close()

    def get_student_mistake_questions(
        self,
        user_id: str,
        subject_name: Optional[str] = None,
        topic_name: Optional[str] = None,
        limit: int = 10,
        language: str = "Auto",
    ) -> Tuple[List[InternalQuestion], str, str]:
        """
        Return up to `limit` unique questions where the student's latest recorded attempt was incorrect.
        Zero LLM calls; reconstructs directly from persisted QuizSessionQuestion snapshots.
        """
        if not user_id:
            return [], subject_name or "Revision", topic_name or "Mistake Bank"

        db = SessionLocal()
        try:
            query = (
                db.query(
                    QuizSessionQuestion,
                    QuizAnswer.is_correct,
                    Subject.name,
                    Topic.name,
                    Question.language,
                )
                .join(QuizSessionQuestion, QuizAnswer.session_question_id == QuizSessionQuestion.id)
                .join(QuizSession, QuizSessionQuestion.session_id == QuizSession.id)
                .outerjoin(Question, QuizSessionQuestion.question_id == Question.id)
                .outerjoin(Topic, func.coalesce(Question.topic_id, QuizSession.topic_id) == Topic.id)
                .outerjoin(Subject, func.coalesce(Question.subject_id, QuizSession.subject_id) == Subject.id)
                .filter(
                    QuizSession.user_id == user_id,
                    QuizSession.status == "submitted",
                )
            )
            if subject_name and subject_name.strip():
                query = query.filter(func.lower(Subject.name) == subject_name.strip().lower())
            if topic_name and topic_name.strip() and not _is_synthetic_topic_name(topic_name):
                query = query.filter(func.lower(Topic.name) == topic_name.strip().lower())

            rows = (
                query.order_by(
                    func.coalesce(QuizAnswer.answered_at, QuizSession.submitted_at, QuizSession.started_at).desc(),
                    QuizSessionQuestion.question_order.desc(),
                )
                .limit(300)
                .all()
            )

            lang_clean = (language or "Auto").strip().lower()
            seen_qids = set()
            seen_texts = set()
            selected: List[InternalQuestion] = []
            resolved_subjects: List[str] = []
            resolved_topics: List[str] = []

            for sq, is_corr, s_name, t_name, q_lang in rows:
                qid = sq.question_id
                if qid in seen_qids:
                    continue
                seen_qids.add(qid)
                # Skip if latest recorded attempt for this question was already correct
                if bool(is_corr):
                    continue

                if lang_clean != "auto" and q_lang and q_lang.strip().lower() != lang_clean:
                    continue

                norm_text = " ".join((sq.question_text_snapshot or "").strip().lower().split())
                if not norm_text or norm_text in seen_texts:
                    continue
                seen_texts.add(norm_text)

                raw_opts = sq.options_snapshot if isinstance(sq.options_snapshot, dict) else {}
                opts = {str(k).strip().upper(): str(v) for k, v in raw_opts.items()}
                idx = len(selected) + 1
                selected.append(
                    InternalQuestion(
                        id=f"q_{idx}",
                        question=sq.question_text_snapshot,
                        options=opts,
                        correct_option=(sq.correct_option_snapshot or "A").strip().upper(),
                        explanation=sq.explanation_snapshot or f"Option {sq.correct_option_snapshot} is the verified answer.",
                        source_question_id=qid,
                        source_topic_name=t_name or topic_name,
                    )
                )
                if s_name and s_name not in resolved_subjects:
                    resolved_subjects.append(s_name)
                if t_name and t_name not in resolved_topics:
                    resolved_topics.append(t_name)
                if len(selected) >= limit:
                    break

            final_subj = subject_name.strip() if (subject_name and subject_name.strip()) else (resolved_subjects[0] if resolved_subjects else "General Revision")
            final_topic = (
                topic_name.strip()
                if (topic_name and topic_name.strip())
                else (resolved_topics[0] if len(resolved_topics) == 1 else "Fix My Mistakes")
            )
            return selected, final_subj, final_topic
        except Exception as e:
            logger.error("Failed to fetch mistake questions for user '%s': %s", user_id, e, exc_info=True)
            return [], subject_name or "General Revision", topic_name or "Fix My Mistakes"
        finally:
            db.close()

    # Aliases for backwards compatibility
    record_quiz_submission = persist_quiz_submission
    record_quiz_session = persist_quiz_session

    # =========================================================================
    # --- Podcast Studio Persistence & Sampled Notes Helpers ---
    # =========================================================================

    def get_document_topics(self, document_id: str) -> List[str]:
        """Return topic names associated with a specific PDF document (fallback: subject topics)."""
        db = SessionLocal()
        try:
            doc = db.query(Document).filter(Document.id == document_id, Document.is_active == True).first()
            if not doc:
                return []
            chunk_topics = (
                db.query(Topic.name)
                .join(ChunkTopic, ChunkTopic.topic_id == Topic.id)
                .join(DocumentChunk, ChunkTopic.chunk_id == DocumentChunk.id)
                .filter(DocumentChunk.document_id == doc.id)
                .distinct()
                .order_by(Topic.sort_order.asc(), Topic.name.asc())
                .all()
            )
            names = [r[0] for r in chunk_topics if r[0]]
            if not names:
                subj_topics = (
                    db.query(Topic.name)
                    .filter(Topic.subject_id == doc.subject_id)
                    .order_by(Topic.sort_order.asc(), Topic.name.asc())
                    .all()
                )
                names = [r[0] for r in subj_topics if r[0]]
            return names[:25]
        except Exception as e:
            logger.error("Failed to fetch topics for document '%s': %s", document_id, e)
            return []
        finally:
            db.close()

    def get_document_sampled_notes(
        self,
        document_id: str,
        max_chars: int = 24000,
        topic_name: Optional[str] = None,
    ) -> Tuple[Optional[Dict[str, Any]], str]:
        """Return document metadata and evenly sampled (or topic-focused) note text across the PDF."""
        from app.services.podcast_service import sample_representative_chunks

        db = SessionLocal()
        try:
            row = (
                db.query(Document, Subject.name, Subject.is_private)
                .join(Subject, Document.subject_id == Subject.id)
                .filter(Document.id == document_id, Document.is_active == True)
                .first()
            )
            if not row:
                return None, ""
            doc, subj_name, is_priv = row
            meta = {
                "id": str(doc.id),
                "subject_id": str(doc.subject_id),
                "subject_name": subj_name,
                "uploaded_by": str(doc.uploaded_by),
                "subject_is_private": bool(is_priv),
                "original_filename": doc.original_filename,
                "storage_path": doc.storage_path,
            }
            chunk_rows: List[Tuple[Any, str]] = []
            if topic_name and topic_name.strip():
                clean_topic = topic_name.strip().lower()
                chunk_rows = (
                    db.query(DocumentChunk.page_number, DocumentChunk.content)
                    .join(ChunkTopic, ChunkTopic.chunk_id == DocumentChunk.id)
                    .join(Topic, ChunkTopic.topic_id == Topic.id)
                    .filter(
                        DocumentChunk.document_id == doc.id,
                        func.lower(Topic.name) == clean_topic,
                    )
                    .order_by(DocumentChunk.chunk_index)
                    .all()
                )
            if not chunk_rows:
                all_rows = (
                    db.query(DocumentChunk.page_number, DocumentChunk.content)
                    .filter(DocumentChunk.document_id == doc.id)
                    .order_by(DocumentChunk.chunk_index)
                    .all()
                )
                if topic_name and topic_name.strip():
                    kw = topic_name.strip().lower()
                    matched = [r for r in all_rows if r[1] and kw in r[1].lower()]
                    chunk_rows = matched or all_rows
                else:
                    chunk_rows = all_rows

            labeled_chunks = [
                f"[Page {pg}] {content}" if pg else content
                for pg, content in chunk_rows
                if content and content.strip()
            ]
            sampled = sample_representative_chunks(labeled_chunks, max_chars=max_chars)
            return meta, sampled
        except Exception as e:
            logger.error("Failed to load sampled notes for doc '%s': %s", document_id, e, exc_info=True)
            return None, ""
        finally:
            db.close()

    def get_subject_sampled_notes(
        self,
        subject_name: str,
        topic_name: Optional[str] = None,
        user_id: Optional[str] = None,
        max_chars: int = 10000,
    ) -> Tuple[Optional[Dict[str, Any]], str]:
        """Resolve an accessible subject (public or owner's private) and sample note text for podcast."""
        from app.services.podcast_service import sample_representative_chunks

        db = SessionLocal()
        try:
            subj = self._resolve_accessible_subject(db, subject_name, user_id=user_id)
            if not subj:
                return None, ""
            meta = {
                "subject_id": str(subj.id),
                "subject_name": subj.name,
                "subject_is_private": bool(subj.is_private),
                "owner_user_id": str(subj.created_by) if subj.created_by else None,
            }
            if topic_name and topic_name.strip():
                notes = self.get_notes_for_topic(subj.name, topic_name.strip(), user_id=user_id)
                if notes:
                    return meta, sample_representative_chunks([notes], max_chars=max_chars)

            chunk_rows = (
                db.query(DocumentChunk.content)
                .join(Document, DocumentChunk.document_id == Document.id)
                .filter(Document.subject_id == subj.id, Document.is_active == True)
                .order_by(Document.created_at.desc(), DocumentChunk.chunk_index)
                .limit(60)
                .all()
            )
            sampled = sample_representative_chunks([c[0] for c in chunk_rows], max_chars=max_chars)
            return meta, sampled
        except Exception as e:
            logger.error("Failed to load subject notes for podcast '%s': %s", subject_name, e, exc_info=True)
            return None, ""
        finally:
            db.close()

    @staticmethod
    def _serialize_podcast_row(ep: PodcastEpisode) -> Dict[str, Any]:
        import json as _json
        try:
            takeaways = _json.loads(ep.key_takeaways_json or "[]")
        except Exception:
            takeaways = []
        try:
            keywords = _json.loads(getattr(ep, "keywords_json", "[]") or "[]")
        except Exception:
            keywords = []
        try:
            main_sections = _json.loads(getattr(ep, "main_sections_json", "[]") or "[]")
        except Exception:
            main_sections = []
        try:
            study_cards = _json.loads(getattr(ep, "study_cards_json", "[]") or "[]")
        except Exception:
            study_cards = []
        try:
            dialogue = _json.loads(ep.dialogue_json or "[]")
        except Exception:
            dialogue = []
        return {
            "id": str(ep.id),
            "user_id": str(ep.user_id),
            "document_id": str(ep.document_id) if ep.document_id else None,
            "subject": ep.subject_name,
            "topic": ep.topic_name,
            "is_private": bool(ep.is_private),
            "source_type": "student_private" if ep.is_private else "admin",
            "language": ep.language,
            "cache_key": ep.cache_key,
            "title": ep.title,
            "summary": ep.summary or "",
            "key_takeaways": takeaways if isinstance(takeaways, list) else [],
            "keywords": keywords if isinstance(keywords, list) else [],
            "main_sections": main_sections if isinstance(main_sections, list) else [],
            "study_cards": study_cards if isinstance(study_cards, list) else [],
            "dialogue": dialogue if isinstance(dialogue, list) else [],
            "audio_storage_path": ep.audio_storage_path,
            "audio_duration_seconds": int(ep.audio_duration_seconds or 0),
            "audio_bytes": int(ep.audio_bytes or 0),
            "status": ep.status,
            "created_at": ep.created_at.isoformat() if ep.created_at else None,
        }

    def get_podcast_episode_by_cache_key(self, cache_key: str) -> Optional[Dict[str, Any]]:
        db = SessionLocal()
        try:
            ep = db.query(PodcastEpisode).filter(PodcastEpisode.cache_key == cache_key).first()
            return self._serialize_podcast_row(ep) if ep else None
        except Exception as e:
            logger.error("Failed to fetch cached podcast '%s': %s", cache_key, e, exc_info=True)
            return None
        finally:
            db.close()

    def get_podcast_episode_by_id(self, episode_id: str) -> Optional[Dict[str, Any]]:
        db = SessionLocal()
        try:
            ep = db.query(PodcastEpisode).filter(PodcastEpisode.id == episode_id).first()
            return self._serialize_podcast_row(ep) if ep else None
        except Exception as e:
            logger.error("Failed to fetch podcast '%s': %s", episode_id, e, exc_info=True)
            return None
        finally:
            db.close()

    def upsert_podcast_episode(self, payload: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        import json as _json
        db = SessionLocal()
        try:
            cache_key = payload["cache_key"]
            ep = db.query(PodcastEpisode).filter(PodcastEpisode.cache_key == cache_key).first()
            if ep is None:
                ep = PodcastEpisode(
                    id=str(uuid.uuid4()),
                    user_id=payload["user_id"],
                    document_id=payload.get("document_id"),
                    subject_name=payload["subject"],
                    topic_name=payload.get("topic"),
                    is_private=bool(payload.get("is_private", False)),
                    language=payload["language"],
                    cache_key=cache_key,
                    title=payload["title"],
                    summary=payload.get("summary", ""),
                    key_takeaways_json=_json.dumps(payload.get("key_takeaways", []), ensure_ascii=False),
                    keywords_json=_json.dumps(payload.get("keywords", []), ensure_ascii=False),
                    main_sections_json=_json.dumps(payload.get("main_sections", []), ensure_ascii=False),
                    study_cards_json=_json.dumps(payload.get("study_cards", []), ensure_ascii=False),
                    dialogue_json=_json.dumps(payload.get("dialogue", []), ensure_ascii=False),
                    audio_storage_path=payload.get("audio_storage_path"),
                    audio_duration_seconds=int(payload.get("audio_duration_seconds") or 0),
                    audio_bytes=int(payload.get("audio_bytes") or 0),
                    status=payload.get("status", "ready"),
                    error_message=payload.get("error_message"),
                )
                db.add(ep)
            else:
                ep.title = payload["title"]
                ep.summary = payload.get("summary", "")
                ep.key_takeaways_json = _json.dumps(payload.get("key_takeaways", []), ensure_ascii=False)
                ep.keywords_json = _json.dumps(payload.get("keywords", []), ensure_ascii=False)
                ep.main_sections_json = _json.dumps(payload.get("main_sections", []), ensure_ascii=False)
                ep.study_cards_json = _json.dumps(payload.get("study_cards", []), ensure_ascii=False)
                ep.dialogue_json = _json.dumps(payload.get("dialogue", []), ensure_ascii=False)
                ep.audio_storage_path = payload.get("audio_storage_path")
                ep.audio_duration_seconds = int(payload.get("audio_duration_seconds") or 0)
                ep.audio_bytes = int(payload.get("audio_bytes") or 0)
                ep.status = payload.get("status", "ready")
                ep.error_message = payload.get("error_message")
            db.commit()
            db.refresh(ep)
            return self._serialize_podcast_row(ep)
        except Exception as e:
            db.rollback()
            logger.error("Failed to save podcast episode: %s", e, exc_info=True)
            return None
        finally:
            db.close()

    def get_student_podcast_quota(self, user_id: str) -> Dict[str, Any]:
        """Return whether a user can create personal private PDF podcasts (1 free, expanded by Pro plans)."""
        ent = self.get_user_entitlements(user_id)
        limit = int(ent.get("podcast_limit", 1))
        used = int(ent.get("private_podcasts_used", 0))
        db = SessionLocal()
        try:
            first_row = (
                db.query(PodcastEpisode.id)
                .filter(PodcastEpisode.user_id == user_id, PodcastEpisode.is_private == True)
                .order_by(PodcastEpisode.created_at.desc())
                .first()
            )
            return {
                "is_pro": bool(ent.get("is_pro", False)),
                "plan_name": ent.get("plan_name", "Free Plan"),
                "private_podcast_limit": limit,
                "private_podcasts_used": used,
                "can_create_private_podcast": used < limit,
                "existing_episode_id": str(first_row[0]) if first_row else None,
            }
        except Exception as e:
            logger.error("Failed to check podcast quota for '%s': %s", user_id, e, exc_info=True)
            return {
                "is_pro": False,
                "plan_name": "Free Plan",
                "private_podcast_limit": 1,
                "private_podcasts_used": 0,
                "can_create_private_podcast": True,
                "existing_episode_id": None,
            }
        finally:
            db.close()

    def create_pending_subscription(
        self,
        user_id: str,
        plan: Dict[str, Any],
        order_id: str,
        payment_provider: str = "razorpay",
        original_amount_inr: Optional[Any] = None,
        discount_amount_inr: Any = 0,
        final_amount_paise: Optional[int] = None,
        discount_entitlement_id: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        """Persist a pending subscription checkout order."""
        db = SessionLocal()
        try:
            orig_amt = original_amount_inr if original_amount_inr is not None else plan["amount_inr"]
            paise_val = (
                int(final_amount_paise)
                if final_amount_paise is not None
                else int(plan["amount_inr"]) * 100
            )
            final_int_inr = max(1, int(round(paise_val / 100.0)))
            sub = UserSubscription(
                id=str(uuid.uuid4()),
                user_id=user_id,
                plan_id=plan["plan_id"],
                plan_name=plan["name"],
                subject_limit=int(plan["subject_limit"]),
                pdf_limit=int(plan["pdf_limit"]),
                podcast_limit=int(plan["podcast_limit"]),
                billing_cycle=plan["billing_cycle"],
                amount_inr=final_int_inr,
                original_amount_inr=orig_amt,
                discount_amount_inr=discount_amount_inr,
                final_amount_paise=paise_val,
                discount_entitlement_id=discount_entitlement_id,
                currency="INR",
                status="pending",
                payment_provider=payment_provider,
                provider_order_id=order_id,
                is_pro=True,
            )
            db.add(sub)
            if discount_entitlement_id:
                from app.services.referral_service import reserve_discount_entitlement
                reserve_discount_entitlement(db, discount_entitlement_id, order_id)
            db.commit()
            db.refresh(sub)
            return {
                "id": str(sub.id),
                "user_id": str(sub.user_id),
                "plan_id": sub.plan_id,
                "plan_name": sub.plan_name,
                "order_id": sub.provider_order_id,
                "amount_inr": int(sub.amount_inr),
                "final_amount_paise": int(sub.final_amount_paise or paise_val),
                "discount_entitlement_id": sub.discount_entitlement_id,
            }
        except Exception as e:
            db.rollback()
            logger.error("Failed to create pending subscription for '%s': %s", user_id, e, exc_info=True)
            return None
        finally:
            db.close()

    def get_subscription_by_order(self, order_id: str) -> Optional[Dict[str, Any]]:
        db = SessionLocal()
        try:
            sub = db.query(UserSubscription).filter(UserSubscription.provider_order_id == order_id).first()
            if not sub:
                return None
            return {
                "id": str(sub.id),
                "user_id": str(sub.user_id),
                "plan_id": sub.plan_id,
                "status": sub.status,
                "amount_inr": int(sub.amount_inr or 0),
                "final_amount_paise": int(sub.final_amount_paise) if sub.final_amount_paise is not None else int(sub.amount_inr or 0) * 100,
                "discount_entitlement_id": sub.discount_entitlement_id,
            }
        finally:
            db.close()

    def find_user_id_by_email(self, email: str) -> Optional[str]:
        db = SessionLocal()
        try:
            u = db.query(User.id).filter(User.email.ilike(email.strip())).first()
            return str(u[0]) if u else None
        finally:
            db.close()

    def _stack_and_supersede_active_subscriptions(
        self,
        db,
        user_id: str,
        now: datetime,
        exclude_sub_id: Optional[str] = None,
    ) -> Tuple[int, int, Optional[datetime]]:
        """
        Carry forward unexpired PDF/podcast quotas and remaining expiry from active subscriptions
        when a user tops up or upgrades, while marking superseded rows cleanly.
        """
        query = db.query(UserSubscription).filter(
            UserSubscription.user_id == user_id,
            UserSubscription.status == "active",
        )
        if exclude_sub_id:
            query = query.filter(UserSubscription.id != exclude_sub_id)
        prior_rows = query.all()

        carried_pdfs = 0
        carried_podcasts = 0
        latest_expiry: Optional[datetime] = None

        for row in prior_rows:
            exp = self._normalize_utc(row.expires_at)
            if exp is not None and exp <= now:
                row.status = "expired"
                row.updated_at = now
                continue
            carried_pdfs += max(0, int(row.pdf_limit or 0))
            carried_podcasts += max(0, int(row.podcast_limit or 0))
            if exp is not None and (latest_expiry is None or exp > latest_expiry):
                latest_expiry = exp
            row.status = "cancelled"
            row.updated_at = now

        return carried_pdfs, carried_podcasts, latest_expiry

    def activate_subscription_by_order(
        self,
        order_id: str,
        payment_id: str,
        duration_days: int,
    ) -> Optional[Dict[str, Any]]:
        """Mark a pending subscription order as active, stacking unexpired limits onto prior active plans."""
        db = SessionLocal()
        try:
            sub = db.query(UserSubscription).filter(UserSubscription.provider_order_id == order_id).first()
            if not sub:
                return None

            # Idempotent guard: never double-credit if both /verify and /webhook fire for one order
            if sub.status == "active":
                return {"id": str(sub.id), "user_id": str(sub.user_id), "plan_id": sub.plan_id}
            if sub.status != "pending":
                return None

            now = datetime.now(timezone.utc)
            carried_pdfs, carried_podcasts, latest_expiry = self._stack_and_supersede_active_subscriptions(
                db=db,
                user_id=sub.user_id,
                now=now,
                exclude_sub_id=sub.id,
            )

            base_start = max(now, latest_expiry) if latest_expiry else now
            new_pdf_limit = carried_pdfs + max(1, int(sub.pdf_limit or 0))
            new_podcast_limit = carried_podcasts + max(1, int(sub.podcast_limit or 0))
            claimed = (
                db.query(UserSubscription)
                .filter(UserSubscription.id == sub.id, UserSubscription.status == "pending")
                .update(
                    {
                        UserSubscription.pdf_limit: new_pdf_limit,
                        UserSubscription.podcast_limit: new_podcast_limit,
                        UserSubscription.status: "active",
                        UserSubscription.provider_payment_id: payment_id,
                        UserSubscription.starts_at: now,
                        UserSubscription.expires_at: base_start + timedelta(days=max(1, int(duration_days))),
                        UserSubscription.updated_at: now,
                    },
                    synchronize_session=False,
                )
            )
            if claimed != 1:
                db.rollback()
                existing = db.query(UserSubscription).filter(UserSubscription.id == sub.id).first()
                if existing and existing.status == "active":
                    return {"id": str(existing.id), "user_id": str(existing.user_id), "plan_id": existing.plan_id}
                return None
            db.flush()
            sub_fresh = db.query(UserSubscription).filter(UserSubscription.id == sub.id).first()
            if sub_fresh:
                from app.services.referral_service import (
                    redeem_discount_entitlement,
                    record_qualifying_purchase,
                )
                if sub_fresh.discount_entitlement_id:
                    redeem_discount_entitlement(db, sub_fresh.discount_entitlement_id, order_id)
                if sub_fresh.payment_provider == "razorpay" or (payment_id and not payment_id.startswith("admin_grant_")):
                    record_qualifying_purchase(db, sub_fresh, payment_id)
            db.commit()
            return {"id": str(sub.id), "user_id": str(sub.user_id), "plan_id": sub.plan_id}
        except Exception as e:
            db.rollback()
            logger.error("Failed to activate subscription order '%s': %s", order_id, e, exc_info=True)
            return None
        finally:
            db.close()

    def grant_subscription_to_user(
        self,
        user_id: str,
        plan: Dict[str, Any],
        provider: str = "admin_grant",
        note: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        """Immediately grant an active Pro subscription plan to a user, stacking onto unexpired active limits."""
        db = SessionLocal()
        try:
            user = db.query(User).filter_by(id=user_id).first()
            if not user:
                return None
            now = datetime.now(timezone.utc)
            carried_pdfs, carried_podcasts, latest_expiry = self._stack_and_supersede_active_subscriptions(
                db=db,
                user_id=user.id,
                now=now,
            )
            base_start = max(now, latest_expiry) if latest_expiry else now

            sub = UserSubscription(
                id=str(uuid.uuid4()),
                user_id=user.id,
                plan_id=plan["plan_id"],
                plan_name=plan["name"],
                subject_limit=int(plan["subject_limit"]),
                pdf_limit=carried_pdfs + int(plan["pdf_limit"]),
                podcast_limit=carried_podcasts + int(plan["podcast_limit"]),
                billing_cycle=plan["billing_cycle"],
                amount_inr=int(plan["amount_inr"]),
                currency="INR",
                status="active",
                payment_provider=provider,
                provider_order_id=f"{provider}_{uuid.uuid4().hex[:12]}",
                provider_payment_id=note or "admin_verified",
                is_pro=True,
                starts_at=now,
                expires_at=base_start + timedelta(days=max(1, int(plan["duration_days"]))),
            )
            db.add(sub)
            db.commit()
            db.refresh(sub)
            return {"id": str(sub.id), "user_id": str(user.id), "plan_id": sub.plan_id}
        except Exception as e:
            db.rollback()
            logger.error("Failed to grant subscription to '%s': %s", user_id, e, exc_info=True)
            return None
        finally:
            db.close()

    def list_podcast_episodes(
        self,
        user_id: str,
        subject_name: Optional[str] = None,
        document_id: Optional[str] = None,
        is_admin: bool = False,
        scope: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        db = SessionLocal()
        try:
            query = db.query(PodcastEpisode)
            eff_scope = (scope or "").strip().lower()
            if not eff_scope:
                eff_scope = "admin" if is_admin else "all"

            if eff_scope == "admin":
                query = query.filter(PodcastEpisode.is_private == False)
            elif eff_scope == "mine":
                query = query.filter(PodcastEpisode.is_private == True, PodcastEpisode.user_id == user_id)
            else:
                if is_admin:
                    # Even with scope='all', show Admin catalog + Admin's own private tests
                    query = query.filter(
                        or_(PodcastEpisode.is_private == False, PodcastEpisode.user_id == user_id)
                    )
                else:
                    query = query.filter(
                        or_(PodcastEpisode.is_private == False, PodcastEpisode.user_id == user_id)
                    )
            if subject_name and subject_name.strip():
                query = query.filter(func.lower(PodcastEpisode.subject_name) == subject_name.strip().lower())
            if document_id and document_id.strip():
                query = query.filter(PodcastEpisode.document_id == document_id.strip())
            rows = query.order_by(PodcastEpisode.created_at.desc()).limit(50).all()
            return [self._serialize_podcast_row(ep) for ep in rows]
        except Exception as e:
            logger.error("Failed to list podcast episodes: %s", e, exc_info=True)
            return []
        finally:
            db.close()

    def delete_podcast_episode(self, episode_id: str) -> Optional[Dict[str, Any]]:
        db = SessionLocal()
        try:
            ep = db.query(PodcastEpisode).filter(PodcastEpisode.id == episode_id).first()
            if not ep:
                return None
            meta = {
                "id": str(ep.id),
                "audio_storage_path": ep.audio_storage_path,
                "title": ep.title,
            }
            db.delete(ep)
            db.commit()
            return meta
        except Exception as e:
            db.rollback()
            logger.error("Failed to delete podcast episode '%s': %s", episode_id, e, exc_info=True)
            return None
        finally:
            db.close()

    @staticmethod
    def _serialize_plan_config(row: SubscriptionPlanConfig) -> Dict[str, Any]:
        import json as _json
        try:
            feats = _json.loads(row.features_json or "[]")
        except Exception:
            feats = []
        return {
            "plan_id": row.plan_id,
            "tier": row.tier,
            "name": row.name,
            "billing_cycle": row.billing_cycle,
            "duration_days": int(row.duration_days),
            "amount_inr": int(row.amount_inr),
            "currency": "INR",
            "subject_limit": int(row.subject_limit),
            "pdf_limit": int(row.pdf_limit),
            "podcast_limit": int(row.podcast_limit),
            "popular": bool(row.popular),
            "is_active": bool(row.is_active),
            "sort_order": int(row.sort_order or 0),
            "features": feats if isinstance(feats, list) else [],
        }

    def _ensure_plans_seeded(self, db) -> None:
        import json as _json
        from app.services.subscription_plans import SUBSCRIPTION_PLANS

        existing_ids = {r[0] for r in db.query(SubscriptionPlanConfig.plan_id).all()}
        added = False
        for idx, p in enumerate(SUBSCRIPTION_PLANS):
            if p["plan_id"] in existing_ids:
                continue
            db.add(
                SubscriptionPlanConfig(
                    plan_id=p["plan_id"],
                    tier=p["tier"],
                    name=p["name"],
                    billing_cycle=p["billing_cycle"],
                    duration_days=int(p["duration_days"]),
                    amount_inr=int(p["amount_inr"]),
                    subject_limit=int(p.get("subject_limit", 999)),
                    pdf_limit=int(p["pdf_limit"]),
                    podcast_limit=int(p["podcast_limit"]),
                    popular=bool(p.get("popular", False)),
                    is_active=bool(p.get("is_active", True)),
                    sort_order=int(p.get("sort_order", idx + 1)),
                    features_json=_json.dumps(p.get("features", []), ensure_ascii=False),
                )
            )
            added = True
        if added:
            db.commit()

    def get_subscription_plans(self, include_inactive: bool = False) -> List[Dict[str, Any]]:
        from app.services.subscription_plans import SUBSCRIPTION_PLANS

        db = SessionLocal()
        try:
            self._ensure_plans_seeded(db)
            query = db.query(SubscriptionPlanConfig)
            if not include_inactive:
                query = query.filter(SubscriptionPlanConfig.is_active == True)
            rows = query.order_by(
                SubscriptionPlanConfig.sort_order.asc(),
                SubscriptionPlanConfig.amount_inr.asc(),
            ).all()
            return [self._serialize_plan_config(r) for r in rows]
        except Exception as e:
            db.rollback()
            logger.warning("Falling back to static subscription plans: %s", e)
            return list(SUBSCRIPTION_PLANS)
        finally:
            db.close()

    def get_subscription_plan(self, plan_id: str, include_inactive: bool = False) -> Optional[Dict[str, Any]]:
        from app.services.subscription_plans import get_plan_by_id

        clean_id = (plan_id or "").strip().lower()
        if not clean_id:
            return None
        db = SessionLocal()
        try:
            self._ensure_plans_seeded(db)
            query = db.query(SubscriptionPlanConfig).filter(SubscriptionPlanConfig.plan_id == clean_id)
            if not include_inactive:
                query = query.filter(SubscriptionPlanConfig.is_active == True)
            row = query.first()
            return self._serialize_plan_config(row) if row else None
        except Exception as e:
            logger.warning("Plan lookup fallback for '%s': %s", clean_id, e)
            return get_plan_by_id(clean_id)
        finally:
            db.close()

    def update_subscription_plan(self, plan_id: str, updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        clean_id = (plan_id or "").strip().lower()
        db = SessionLocal()
        try:
            self._ensure_plans_seeded(db)
            row = db.query(SubscriptionPlanConfig).filter(SubscriptionPlanConfig.plan_id == clean_id).first()
            if not row:
                return None
            for field in ("name", "amount_inr", "duration_days", "pdf_limit", "podcast_limit", "popular", "is_active"):
                if field in updates and updates[field] is not None:
                    setattr(row, field, updates[field])
            row.updated_at = datetime.now(timezone.utc)
            db.commit()
            db.refresh(row)
            return self._serialize_plan_config(row)
        except Exception as e:
            db.rollback()
            logger.error("Failed to update plan '%s': %s", clean_id, e, exc_info=True)
            return None
        finally:
            db.close()

    def list_admin_payments(self, limit: int = 100) -> List[Dict[str, Any]]:
        db = SessionLocal()
        try:
            rows = (
                db.query(UserSubscription, User)
                .join(User, UserSubscription.user_id == User.id)
                .order_by(UserSubscription.created_at.desc())
                .limit(max(1, min(500, limit)))
                .all()
            )
            items = []
            for sub, user in rows:
                items.append({
                    "id": str(sub.id),
                    "user_id": str(sub.user_id),
                    "user_name": user.full_name or "Anonymous",
                    "user_email": user.email,
                    "plan_id": sub.plan_id,
                    "plan_name": sub.plan_name,
                    "amount_inr": int(sub.amount_inr or 0),
                    "currency": sub.currency or "INR",
                    "pdf_limit": int(sub.pdf_limit or 0),
                    "podcast_limit": int(sub.podcast_limit or 0),
                    "billing_cycle": sub.billing_cycle,
                    "status": sub.status,
                    "payment_provider": sub.payment_provider,
                    "provider_order_id": sub.provider_order_id,
                    "provider_payment_id": sub.provider_payment_id,
                    "starts_at": sub.starts_at.isoformat() if sub.starts_at else None,
                    "expires_at": sub.expires_at.isoformat() if sub.expires_at else None,
                    "created_at": sub.created_at.isoformat() if sub.created_at else None,
                })
            return items
        except Exception as e:
            logger.error("Failed to list admin payments: %s", e, exc_info=True)
            return []
        finally:
            db.close()

db_service = DatabaseService()
