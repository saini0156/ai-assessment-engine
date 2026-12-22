import hashlib
import logging
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from starlette.concurrency import run_in_threadpool

from app.config import settings
from app.models.schemas import (
    PodcastDialogueLine,
    PodcastEpisodeListItem,
    PodcastEpisodeResponse,
    PodcastGenerateRequest,
    PodcastLibraryResponse,
    PodcastStudyCard,
)
from app.models.user import User
from app.services.auth_service import get_current_user
from app.services.llm_service import llm_service
from app.services.podcast_service import synthesize_podcast_mp3
from app.services.rate_limiter import SlidingWindowRateLimiter
from app.services.storage_service import storage_service

logger = logging.getLogger(__name__)

try:
    from app.services.db_service import db_service
except ImportError:
    db_service = None

router = APIRouter(prefix="/podcast", tags=["Audio Podcast"])
podcast_rate_limiter = SlidingWindowRateLimiter(namespace="podcast", window_seconds=60.0)


def _require_episode_access(episode: dict, current_user: User) -> None:
    """Restrict private podcast episodes strictly to their owner or an Admin."""
    is_owner = episode.get("user_id") == current_user.id
    if episode.get("is_private") and current_user.role != "admin" and not is_owner:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to access this private podcast episode.",
        )


def _require_episode_delete_access(episode: dict, current_user: User) -> None:
    """Only episode owner or Admin may delete an episode."""
    is_owner = episode.get("user_id") == current_user.id
    if current_user.role != "admin" and not is_owner:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to delete this podcast episode.",
        )


def _build_cache_key(
    is_private: bool,
    owner_id: Optional[str],
    document_id: Optional[str],
    subject: str,
    topic: Optional[str],
    language: str,
    focus_prompt: Optional[str],
) -> str:
    scope = f"private:{owner_id}" if is_private and owner_id else "public"
    target = (
        f"doc:{document_id}"
        if document_id
        else f"subj:{subject.strip().lower()}|topic:{(topic or '').strip().lower()}"
    )
    raw = f"{scope}|{target}|lang:{language.strip().lower()}|focus:{(focus_prompt or '').strip().lower()}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _to_episode_response(episode: dict, cached: bool = False) -> PodcastEpisodeResponse:
    audio_path = episode.get("audio_storage_path")
    audio_url: Optional[str] = None
    if audio_path and storage_service.is_cloud_path(audio_path) and storage_service.is_configured():
        audio_url = storage_service.create_signed_url(audio_path, expires_in=3600)

    audio_available = bool(audio_url)
    lines = [
        PodcastDialogueLine(
            speaker=str(line.get("speaker") or "Riya"),
            text=str(line.get("text") or ""),
            voice_hint=str(line.get("voice_hint") or "female"),
        )
        for line in (episode.get("dialogue") or [])
        if isinstance(line, dict) and str(line.get("text") or "").strip()
    ]
    cards = [
        PodcastStudyCard(
            heading=str(c.get("heading") or "Concept"),
            analogy=str(c.get("analogy") or ""),
            simple_explanation=str(c.get("simple_explanation") or ""),
            example=str(c.get("example") or ""),
            exam_tip=str(c.get("exam_tip") or ""),
        )
        for c in (episode.get("study_cards") or [])
        if isinstance(c, dict) and str(c.get("simple_explanation") or "").strip()
    ]
    return PodcastEpisodeResponse(
        id=episode["id"],
        title=episode["title"],
        subject=episode["subject"],
        topic=episode.get("topic"),
        document_id=episode.get("document_id"),
        is_private=bool(episode.get("is_private", False)),
        source_type=episode.get("source_type") or ("student_private" if episode.get("is_private") else "admin"),
        language=episode["language"],
        status=episode.get("status", "ready"),
        summary=episode.get("summary", ""),
        key_takeaways=episode.get("key_takeaways") or [],
        keywords=episode.get("keywords") or [],
        main_sections=episode.get("main_sections") or [],
        study_cards=cards,
        dialogue=lines,
        audio_url=audio_url,
        audio_available=audio_available,
        tts_fallback="mp3_stream" if audio_available else "browser_speech",
        audio_duration_seconds=int(episode.get("audio_duration_seconds") or 0),
        cached=cached,
        created_at=episode.get("created_at"),
    )


@router.post("/generate", response_model=PodcastEpisodeResponse)
async def generate_podcast_episode(
    request: PodcastGenerateRequest,
    current_user: User = Depends(get_current_user),
):
    """
    Convert an accessible PDF document or Subject/Topic into a 2-host audio revision podcast.
    - Private notes are strictly scoped to their owner.
    - Responses and synthesized MP3s are cached so repeat listens cost zero LLM/TTS calls.
    """
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )

    doc_id = (request.document_id or "").strip() or None
    req_subject = (request.subject or "").strip() or None
    req_topic = (request.topic or "").strip() or None

    if not doc_id and not req_subject:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Provide either 'document_id' or 'subject' to generate a podcast.",
        )

    is_private = False
    owner_id: Optional[str] = None
    subject_name = req_subject or "Study Notes"
    topic_label = req_topic
    sampled_notes = ""

    if doc_id:
        doc_meta, sampled_notes = await run_in_threadpool(
            db_service.get_document_sampled_notes,
            doc_id,
            24000,
            req_topic,
        )
        if not doc_meta:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Document '{doc_id}' not found.",
            )
        is_owner_private = (
            doc_meta.get("uploaded_by") == current_user.id and bool(doc_meta.get("subject_is_private"))
        )
        if doc_meta.get("subject_is_private") and current_user.role != "admin" and not is_owner_private:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You are not authorized to generate a podcast from this private document.",
            )
        is_private = bool(doc_meta.get("subject_is_private"))
        owner_id = doc_meta.get("uploaded_by") if is_private else None
        subject_name = doc_meta.get("subject_name") or subject_name
        topic_label = req_topic or doc_meta.get("original_filename")
    else:
        subj_meta, sampled_notes = await run_in_threadpool(
            db_service.get_subject_sampled_notes,
            subject_name,
            req_topic,
            current_user.id,
        )
        if not subj_meta:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Accessible subject '{subject_name}' not found.",
            )
        is_private = bool(subj_meta.get("subject_is_private"))
        owner_id = subj_meta.get("owner_user_id") if is_private else None
        subject_name = subj_meta.get("subject_name") or subject_name

    if not sampled_notes.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No extracted text notes found for the selected document or subject.",
        )

    cache_key = _build_cache_key(
        is_private=is_private,
        owner_id=owner_id,
        document_id=doc_id,
        subject=subject_name,
        topic=req_topic,
        language=request.language,
        focus_prompt=request.focus_prompt,
    )

    # Enforce plan quota & Pro-only custom focus prompts on podcast generation
    quota = await run_in_threadpool(db_service.get_student_podcast_quota, current_user.id)
    is_pro = bool(quota.get("is_pro", False))

    if (request.focus_prompt or "").strip() and not is_pro:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail="Custom podcast focus prompts are a Pro feature. Buy a subscription plan to unlock all Pro features.",
        )

    if not is_private and request.regenerate and current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators can regenerate official syllabus podcasts.",
        )

    if not request.regenerate:
        cached_ep = await run_in_threadpool(db_service.get_podcast_episode_by_cache_key, cache_key)
        if cached_ep and cached_ep.get("status") == "ready":
            return _to_episode_response(cached_ep, cached=True)

    # Free students get 1 personal private PDF podcast; Pro subscribers unlock their plan's podcast_limit
    if is_private and current_user.role != "admin":
        existing_ep = await run_in_threadpool(db_service.get_podcast_episode_by_cache_key, cache_key)
        if not quota["can_create_private_podcast"] and not (existing_ep and request.regenerate):
            limit = int(quota.get("private_podcast_limit", 1))
            detail_msg = (
                f"Your {quota.get('plan_name', 'plan')} limit of {limit} personal PDF podcasts is reached. Upgrade your plan for more."
                if is_pro
                else "Free plan includes 1 personal PDF podcast. Buy a subscription plan to create podcasts for all your PDFs and unlock Pro features."
            )
            raise HTTPException(
                status_code=status.HTTP_402_PAYMENT_REQUIRED,
                detail=detail_msg,
            )

    if current_user.role != "admin":
        rate_cap = getattr(settings, "QUIZ_FRESH_RATE_LIMIT_PER_MIN", 5) * (2 if is_pro else 1)
        podcast_rate_limiter.check(
            current_user.id,
            rate_cap,
            "Too many podcast generation requests. Please wait a minute and try again.",
        )

    script = await run_in_threadpool(
        llm_service.generate_podcast_script,
        subject_name,
        topic_label,
        sampled_notes,
        request.language,
        request.focus_prompt,
    )

    mp3_bytes, duration_secs = await synthesize_podcast_mp3(
        script.get("dialogue", []),
        language=request.language,
    )

    audio_storage_path: Optional[str] = None
    audio_size = 0
    if mp3_bytes and storage_service.is_configured():
        object_key = storage_service.build_podcast_object_key(
            subject_name=subject_name,
            cache_key=cache_key,
            language=request.language,
            owner_user_id=current_user.id if is_private else None,
        )
        uploaded_key = await run_in_threadpool(
            storage_service.upload_bytes,
            object_key,
            mp3_bytes,
            "audio/mpeg",
        )
        if uploaded_key:
            audio_storage_path = uploaded_key
            audio_size = len(mp3_bytes)

    saved = await run_in_threadpool(
        db_service.upsert_podcast_episode,
        {
            "user_id": current_user.id,
            "document_id": doc_id,
            "subject": subject_name,
            "topic": topic_label,
            "is_private": is_private,
            "language": request.language,
            "cache_key": cache_key,
            "title": script["title"],
            "summary": script["summary"],
            "key_takeaways": script["key_takeaways"],
            "keywords": script.get("keywords", []),
            "main_sections": script.get("main_sections", []),
            "study_cards": script.get("study_cards", []),
            "dialogue": script["dialogue"],
            "audio_storage_path": audio_storage_path,
            "audio_duration_seconds": duration_secs,
            "audio_bytes": audio_size,
            "status": "ready",
        },
    )
    if not saved:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to save generated podcast episode.",
        )

    return _to_episode_response(saved, cached=False)


def _to_list_item(r: dict) -> PodcastEpisodeListItem:
    return PodcastEpisodeListItem(
        id=r["id"],
        title=r["title"],
        subject=r["subject"],
        topic=r.get("topic"),
        document_id=r.get("document_id"),
        is_private=bool(r.get("is_private", False)),
        source_type=r.get("source_type") or ("student_private" if r.get("is_private") else "admin"),
        language=r["language"],
        status=r.get("status", "ready"),
        summary=r.get("summary", ""),
        keywords=r.get("keywords") or [],
        main_sections=r.get("main_sections") or [],
        audio_available=bool(r.get("audio_storage_path") and storage_service.is_configured()),
        audio_duration_seconds=int(r.get("audio_duration_seconds") or 0),
        created_at=r.get("created_at"),
    )


@router.get("/library", response_model=PodcastLibraryResponse)
def get_podcast_library(
    subject: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
):
    """
    Structured library view:
    - admin_podcasts: All curriculum podcasts uploaded/generated by Admins (visible to everyone)
    - my_private_podcast: The student's 1 personal PDF podcast (private to owner)
    """
    if not db_service:
        return PodcastLibraryResponse()
    admin_rows = db_service.list_podcast_episodes(
        user_id=current_user.id,
        subject_name=subject,
        is_admin=(current_user.role == "admin"),
        scope="admin",
    )
    mine_rows = db_service.list_podcast_episodes(
        user_id=current_user.id,
        subject_name=subject,
        is_admin=(current_user.role == "admin"),
        scope="mine",
    )
    quota = db_service.get_student_podcast_quota(current_user.id)
    mine_items = [_to_list_item(r) for r in mine_rows]
    return PodcastLibraryResponse(
        admin_podcasts=[_to_list_item(r) for r in admin_rows],
        my_private_podcast=mine_items[0] if mine_items else None,
        my_private_podcasts=mine_items,
        is_pro=bool(quota.get("is_pro", False)),
        plan_name=quota.get("plan_name", "Free Plan"),
        private_podcast_limit=quota["private_podcast_limit"],
        private_podcasts_used=quota["private_podcasts_used"],
        can_create_private_podcast=quota["can_create_private_podcast"],
    )


@router.get("/episodes", response_model=List[PodcastEpisodeListItem])
def list_podcast_episodes(
    subject: Optional[str] = Query(default=None),
    document_id: Optional[str] = Query(default=None),
    scope: Optional[str] = Query(default=None, description="admin | mine | all"),
    current_user: User = Depends(get_current_user),
):
    """List podcast episodes (Admins default to admin catalog; students see admin + their own private podcast)."""
    if not db_service:
        return []
    rows = db_service.list_podcast_episodes(
        user_id=current_user.id,
        subject_name=subject,
        document_id=document_id,
        is_admin=(current_user.role == "admin"),
        scope=scope,
    )
    return [_to_list_item(r) for r in rows]


@router.get("/document-topics/{document_id}", response_model=List[str])
def get_podcast_document_topics(
    document_id: str,
    current_user: User = Depends(get_current_user),
):
    """List extracted topics inside an accessible PDF document for deep-dive topic podcasts."""
    if not db_service:
        return []
    doc_meta = db_service.get_document_by_id(document_id)
    if not doc_meta:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    is_owner_private = (
        doc_meta.get("uploaded_by") == current_user.id and bool(doc_meta.get("subject_is_private"))
    )
    if doc_meta.get("subject_is_private") and current_user.role != "admin" and not is_owner_private:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized.")
    return db_service.get_document_topics(document_id)


@router.get("/episodes/{episode_id}", response_model=PodcastEpisodeResponse)
def get_podcast_episode(
    episode_id: str,
    current_user: User = Depends(get_current_user),
):
    """Fetch full script + fresh signed MP3 URL for an accessible podcast episode."""
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )
    ep = db_service.get_podcast_episode_by_id(episode_id)
    if not ep:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Podcast episode '{episode_id}' not found.",
        )
    _require_episode_access(ep, current_user)
    return _to_episode_response(ep, cached=True)


@router.delete("/episodes/{episode_id}")
def delete_podcast_episode(
    episode_id: str,
    current_user: User = Depends(get_current_user),
):
    """Delete a podcast episode and remove its cached MP3 from Supabase Storage."""
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )
    ep = db_service.get_podcast_episode_by_id(episode_id)
    if not ep:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Podcast episode '{episode_id}' not found.",
        )
    _require_episode_delete_access(ep, current_user)

    deleted = db_service.delete_podcast_episode(episode_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Podcast episode '{episode_id}' not found.",
        )

    audio_deleted = False
    audio_path = deleted.get("audio_storage_path")
    if audio_path and storage_service.is_cloud_path(audio_path) and storage_service.is_configured():
        audio_deleted = storage_service.delete_object(audio_path)

    return {
        "status": "success",
        "episode_id": episode_id,
        "audio_deleted": audio_deleted,
    }
