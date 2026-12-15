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
from app.models.question import Question
from app.models.quiz_session import QuizSession
from app.models.quiz_session_question import QuizSessionQuestion
from app.models.quiz_answer import QuizAnswer
from app.models.feedback import Feedback
from app.models.curriculum_translation import CurriculumTranslation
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
    def get_or_create_subject(db, subject_name: str, user_id: str) -> Subject:
        subject = db.query(Subject).filter_by(name=subject_name).first()
        if not subject:
            subject = Subject(
                id=str(uuid.uuid4()),
                name=subject_name,
                description=f"Curriculum subject for {subject_name}",
                created_by=user_id,
                is_published=True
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
            subject = self.get_or_create_subject(db, subject_name, user.id)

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

    def get_notes_for_topic(self, subject_name: str, topic_name: str) -> str:
        """
        Retrieves note chunks grounded in the requested topic for that subject.
        Uses a short TTL cache and batched DB queries to minimize remote round-trips.
        """
        cache_key = ((subject_name or "").strip().lower(), (topic_name or "").strip().lower())
        cached = _NOTES_CACHE.get(cache_key)
        if cached is not None:
            return cached

        db = SessionLocal()
        try:
            row = (
                db.query(Document.id, Topic.summary)
                .join(Subject, Document.subject_id == Subject.id)
                .outerjoin(
                    Topic,
                    (Topic.subject_id == Subject.id) & (Topic.name == topic_name),
                )
                .filter(Subject.name == subject_name, Document.is_active == True)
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

    def get_all_topics_for_subject(self, subject_name: str) -> List[Dict[str, Any]]:
        """
        Retrieves all topics for a given subject to support Full Syllabus sharding.
        """
        db = SessionLocal()
        try:
            subject = db.query(Subject).filter_by(name=subject_name).first()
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

    def get_all_subjects(self, language: Optional[str] = None) -> List[Dict[str, Any]]:
        """
        Retrieves all persistent subjects and topics, optionally localized using
        PostgreSQL-persisted translations + RAM TTL cache (canonical names stay unchanged).
        """
        base_subjects = self._get_canonical_subjects()
        if not language:
            return base_subjects

        clean_lang = sanitize_language_name(language, allow_auto=True)
        lang_key = clean_lang.strip().lower()
        if lang_key in ("auto", "english", ""):
            return base_subjects

        cached = _TRANSLATED_SUBJECTS_CACHE.get(lang_key)
        if cached is not None:
            return cached

        with _get_translation_lock(lang_key):
            cached = _TRANSLATED_SUBJECTS_CACHE.get(lang_key)
            if cached is not None:
                return cached
            localized, all_resolved = self._localize_subjects(base_subjects, clean_lang, lang_key)
            if all_resolved:
                _TRANSLATED_SUBJECTS_CACHE.set(lang_key, localized)
            return localized

    def _get_canonical_subjects(self) -> List[Dict[str, Any]]:
        """Fetch raw subjects and topics from PostgreSQL in 2 flat queries + short TTL cache."""
        cached = _SUBJECTS_CACHE.get("all_subjects")
        if cached is not None:
            return cached

        db = SessionLocal()
        try:
            subjects = db.query(Subject).filter(Subject.is_active == True).all()
            topics = db.query(Topic).filter(Topic.is_active == True).all()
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
            subject = db.query(Subject).filter_by(name=internal_session.subject).first()
            created_curriculum = False
            if not subject:
                subject = self.get_or_create_subject(db, internal_session.subject, user.id)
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
                started_at=datetime.now(timezone.utc)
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

    def get_quiz_session_status(self, quiz_session_id: str) -> Optional[Dict[str, Optional[str]]]:
        """Lightweight ownership and submission-state check for a quiz session."""
        db = SessionLocal()
        try:
            row = (
                db.query(QuizSession.user_id, QuizSession.status)
                .filter_by(id=quiz_session_id)
                .first()
            )
            if not row:
                return None
            return {"user_id": row[0], "status": row[1]}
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
        Updates session status to 'submitted', records score and student answers in PostgreSQL.
        Guards against duplicate submissions so scores and QuizAnswer rows cannot be overwritten.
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

            if user_id:
                user_record = db.query(User).filter_by(id=user_id).first()
                if user_record:
                    session.user_id = user_record.id

            now = datetime.now(timezone.utc)
            session.status = "submitted"
            session.score_percentage = score_percentage
            session.submitted_at = now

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

            seen_ids = set()
            seen_texts = set()
            if user_id:
                seen_rows = (
                    db.query(QuizSessionQuestion.question_id, QuizSessionQuestion.question_text_snapshot)
                    .join(QuizSession, QuizSessionQuestion.session_id == QuizSession.id)
                    .join(Subject, QuizSession.subject_id == Subject.id)
                    .filter(
                        QuizSession.user_id == user_id,
                        func.lower(Subject.name) == subject_name.strip().lower(),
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
                .join(Subject, Question.subject_id == Subject.id)
                .join(Topic, Question.topic_id == Topic.id)
                .filter(
                    func.lower(Subject.name) == subject_name.strip().lower(),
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
    ) -> List[str]:
        """
        Retrieves the most recent question texts for a subject and topic in a single JOIN query.
        """
        db = SessionLocal()
        try:
            rows = (
                db.query(Question.question_text)
                .join(Subject, Question.subject_id == Subject.id)
                .join(Topic, Question.topic_id == Topic.id)
                .filter(
                    func.lower(Subject.name) == subject_name.strip().lower(),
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

            result = []
            for u in users:
                user_stat = stats_map.get(
                    u.id,
                    {"quizzes_taken": 0, "avg_score": 0.0, "last_active": None}
                )
                role_display = "admin" if u.role == "admin" else "user"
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
                "role": "admin" if u.role == "admin" else "user",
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

            target.role = new_role
            target.updated_at = datetime.now(timezone.utc)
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
                target.updated_at = datetime.now(timezone.utc)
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

    def get_existing_document_storage_path(self, subject_name: str, file_hash: str) -> Optional[str]:
        """Return storage_path if an active document with matching subject + file_hash already exists."""
        if not subject_name or not file_hash:
            return None
        db = SessionLocal()
        try:
            row = (
                db.query(Document.storage_path)
                .join(Subject, Document.subject_id == Subject.id)
                .filter(
                    Subject.name == subject_name,
                    Document.file_hash == file_hash,
                    Document.is_active == True,
                )
                .first()
            )
            return row[0] if row else None
        except Exception as e:
            logger.warning("Failed to check existing document storage path: %s", e)
            return None
        finally:
            db.close()

    def list_documents(self, subject_name: Optional[str] = None) -> List[Dict[str, Any]]:
        """List stored syllabus documents with subject names and storage locations."""
        db = SessionLocal()
        try:
            query = (
                db.query(Document, Subject.name)
                .join(Subject, Document.subject_id == Subject.id)
                .filter(Document.is_active == True)
            )
            if subject_name and subject_name.strip():
                query = query.filter(Subject.name == subject_name.strip())
            rows = query.order_by(Document.created_at.desc()).all()
            return [
                {
                    "id": str(doc.id),
                    "subject_id": str(doc.subject_id),
                    "subject_name": subj_name,
                    "original_filename": doc.original_filename,
                    "content_type": doc.content_type,
                    "file_size_bytes": int(doc.file_size_bytes or 0),
                    "file_hash": doc.file_hash,
                    "storage_path": doc.storage_path,
                    "storage_provider": (
                        "supabase"
                        if (doc.storage_path or "").startswith("syllabi/")
                        else "local_metadata_only"
                    ),
                    "created_at": doc.created_at.isoformat() if doc.created_at else None,
                }
                for doc, subj_name in rows
            ]
        except Exception as e:
            logger.error("Failed to list syllabus documents: %s", e, exc_info=True)
            return []
        finally:
            db.close()

    def get_document_by_id(self, document_id: str) -> Optional[Dict[str, Any]]:
        """Return document metadata by ID or None if not found."""
        db = SessionLocal()
        try:
            doc = db.query(Document).filter(Document.id == document_id).first()
            if not doc:
                return None
            return {
                "id": str(doc.id),
                "subject_id": str(doc.subject_id),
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
        """Delete a Document and explicitly purge its DocumentChunks & session document links."""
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
            chunks_deleted = (
                db.query(DocumentChunk)
                .filter(DocumentChunk.document_id == doc.id)
                .delete(synchronize_session=False)
            )
            db.query(QuizSessionDocument).filter(QuizSessionDocument.document_id == doc.id).delete(
                synchronize_session=False
            )
            db.delete(doc)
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

    def get_student_insights(self, user_id: str) -> Dict[str, Any]:
        """Compute lightweight student streak, XP, accuracy, topic mastery, and mistake count (60s TTL cached)."""
        cached = _USER_INSIGHTS_CACHE.get(user_id)
        if cached is not None:
            return cached

        empty_payload = {
            "current_streak_days": 0,
            "longest_streak_days": 0,
            "total_xp": 0,
            "tier": "Starter",
            "total_quizzes": 0,
            "total_questions_answered": 0,
            "overall_accuracy_pct": 0.0,
            "mistake_bank_count": 0,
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
            active_dates = set()

            for total_q, score_pct, diff_val, sub_at, start_at in session_rows:
                tq = int(total_q or 0)
                sp = float(score_pct or 0.0)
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
            for subj_name, top_name, attempts, correct_sum in topic_rows:
                att = int(attempts or 0)
                corr = int(correct_sum or 0)
                exact_ans_total += att
                exact_ans_correct += corr
                if att <= 0 or not top_name or _is_synthetic_topic_name(top_name):
                    continue
                acc = round((corr / att) * 100.0, 1)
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

            result = {
                "current_streak_days": current_streak,
                "longest_streak_days": longest_streak,
                "total_xp": total_xp,
                "tier": self._compute_tier(total_xp),
                "total_quizzes": total_quizzes,
                "total_questions_answered": exact_ans_total or total_q_answered,
                "overall_accuracy_pct": overall_acc,
                "mistake_bank_count": mistake_bank_count,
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

db_service = DatabaseService()
