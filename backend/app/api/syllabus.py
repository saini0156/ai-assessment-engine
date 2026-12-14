import asyncio
import gc
import hashlib
import io
import json
import logging
from typing import Optional
from fastapi import APIRouter, Depends, Query, UploadFile, File, Form, HTTPException, status, Request
from starlette.concurrency import run_in_threadpool
from app.models.schemas import SyllabusUploadResponse, sanitize_language_name
from app.models.user import User
from app.models.audit_log import AuditLog, AuditAction
from app.services.auth_service import get_current_admin, get_optional_current_user
from app.services.pdf_service import pdf_service
from app.services.llm_service import llm_service
from app.services.storage_service import storage_service

logger = logging.getLogger(__name__)

try:
    from app.services.db_service import db_service
except ImportError:
    db_service = None

# Optional magic import for MIME type detection
try:
    import magic
    HAS_MAGIC = True
except ImportError:
    HAS_MAGIC = False
    logger.warning("python-magic not installed, MIME type validation disabled")

router = APIRouter(prefix="/syllabus", tags=["Syllabus"])

MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024  # 10 MB
ALLOWED_MIME_TYPES = {"application/pdf", "text/plain"}
# Cap concurrent PDF parsing on memory-constrained servers (e.g. Render 512MB)
_PDF_UPLOAD_SEMAPHORE = asyncio.Semaphore(2)


async def validate_file_content(file: UploadFile, content_bytes: bytes) -> None:
    """Validate file content type and structure."""
    # Check MIME type if magic is available
    if HAS_MAGIC:
        mime_type = magic.from_buffer(content_bytes, mime=True)
        if mime_type not in ALLOWED_MIME_TYPES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid file type: {mime_type}. Only PDF and text files are allowed."
            )
    
    # Additional PDF structure validation
    if file.filename.lower().endswith(".pdf"):
        try:
            from pypdf import PdfReader
            PdfReader(io.BytesIO(content_bytes))
        except Exception as e:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid PDF file: {str(e)}"
            )


@router.get("/subjects")
def get_subjects(
    language: Optional[str] = Query(
        default=None,
        description="Optional display language (defaults to authenticated user's preferred_language or English).",
    ),
    current_user: Optional[User] = Depends(get_optional_current_user),
):
    """
    Fetch all persistent subjects and their topics from PostgreSQL database.
    When language (or user preferred_language) is provided, returns cached display_name
    and display_summary while keeping canonical English names intact.
    """
    effective_language: Optional[str] = None
    if language is not None and language.strip():
        try:
            effective_language = sanitize_language_name(language, allow_auto=True)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(exc),
            )
    elif current_user and getattr(current_user, "preferred_language", None):
        effective_language = current_user.preferred_language

    if db_service:
        try:
            return db_service.get_all_subjects(language=effective_language)
        except Exception as e:
            logger.exception("Failed to fetch subjects from database: %s", e)
    return []


@router.post("/upload-pdf", response_model=SyllabusUploadResponse)
async def upload_syllabus_pdf(
    request: Request,
    subject: str = Form(..., description="Subject name, e.g. 'Computer Science'"),
    file: UploadFile = File(..., description="Syllabus PDF file"),
    current_admin: User = Depends(get_current_admin),
):
    """
    Upload a syllabus PDF. Extracts text using pypdf and uses AI to extract topics and subtopics.
    Rejects files larger than 10MB to protect server memory.
    """
    if not file.filename.lower().endswith(".pdf"):
        # We also gracefully accept text files for easy testing!
        if not file.filename.lower().endswith(".txt"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Only PDF and text files are supported.",
            )

    # Check file size metadata if provided by client
    if file.size and file.size > MAX_UPLOAD_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="File too large. Maximum supported size is 10 MB.",
        )

    try:
        content_bytes = await file.read()
        if len(content_bytes) > MAX_UPLOAD_SIZE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="File too large. Maximum supported size is 10 MB.",
            )

        # Capture lightweight metadata & extract text under RAM concurrency semaphore
        file_size = len(content_bytes)
        file_hash = hashlib.sha256(content_bytes).hexdigest()
        filename_lower = (file.filename or "").lower()
        content_type = "application/pdf" if filename_lower.endswith(".pdf") else "text/plain"

        async with _PDF_UPLOAD_SEMAPHORE:
            await validate_file_content(file, content_bytes)

            pages_dict = {}
            if filename_lower.endswith(".pdf"):
                try:
                    cleaned_text, total_pages, pages_dict = await run_in_threadpool(
                        pdf_service.extract_text_and_pages, content_bytes
                    )
                except ValueError as ve:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=str(ve),
                    )
            else:
                cleaned_text = content_bytes.decode("utf-8", errors="ignore")
                total_pages = 1
                pages_dict = {1: cleaned_text}

        # Upload raw PDF/txt to Supabase Storage if configured (skipping duplicate upload if already stored)
        storage_path: Optional[str] = None
        uploaded_new_cloud_key: Optional[str] = None
        if storage_service.is_configured():
            existing_path = None
            if db_service:
                existing_path = await run_in_threadpool(
                    db_service.get_existing_document_storage_path, subject, file_hash
                )
            if storage_service.is_cloud_path(existing_path):
                storage_path = existing_path
            else:
                candidate_key = storage_service.build_object_key(subject, file_hash, file.filename)
                uploaded_key = await run_in_threadpool(
                    storage_service.upload_bytes,
                    candidate_key,
                    content_bytes,
                    content_type,
                )
                if uploaded_key:
                    storage_path = uploaded_key
                    uploaded_new_cloud_key = uploaded_key

        # Free raw upload buffer immediately to protect server RAM
        del content_bytes
        gc.collect()

        if not cleaned_text.strip():
            # Fallback text if empty
            cleaned_text = f"Syllabus for {subject} covering foundational concepts."
            pages_dict = {1: cleaned_text}

        try:
            topics = await run_in_threadpool(llm_service.extract_topics, subject=subject, text=cleaned_text)
        except Exception:
            if uploaded_new_cloud_key:
                await run_in_threadpool(storage_service.delete_object, uploaded_new_cloud_key)
            raise

        # Persist syllabus document, deduplicated text chunks, and extracted topics to PostgreSQL
        document_id = None
        if db_service:
            try:
                document_id = await run_in_threadpool(
                    db_service.persist_uploaded_syllabus,
                    subject_name=subject,
                    file_name=file.filename,
                    file_bytes=None,
                    text_content=cleaned_text,
                    topics=topics,
                    storage_path=storage_path,
                    pages_dict=pages_dict,
                    file_size_bytes=file_size,
                    file_hash=file_hash,
                    uploaded_by_user_id=current_admin.id,
                    content_type=content_type,
                )
            except Exception as e:
                logger.exception("Failed to persist syllabus to database: %s", e)

        if db_service and not document_id and uploaded_new_cloud_key:
            await run_in_threadpool(storage_service.delete_object, uploaded_new_cloud_key)

        # Audit log the syllabus upload
        if db_service and document_id:
            try:
                db = db_service.SessionLocal()
                audit = AuditLog(
                    actor_id=current_admin.id,
                    action=AuditAction.SYLLABUS_UPLOAD,
                    target_id=document_id,
                    old_value=None,
                    new_value=f"subject={subject}, topics={len(topics)}, pages={total_pages}",
                    ip_address=request.client.host if request.client else None,
                    user_agent=request.headers.get("user-agent"),
                    metadata_json=json.dumps({
                        "filename": file.filename,
                        "size_bytes": file_size,
                        "file_hash": file_hash,
                        "storage_path": storage_path,
                    }),
                )
                db.add(audit)
                db.commit()
                db.close()
            except Exception as e:
                logger.warning("Failed to write audit log for syllabus upload: %s", e)

        return SyllabusUploadResponse(
            status="success",
            subject=subject,
            total_pages_or_chunks=max(total_pages, 1),
            extracted_topics=topics,
            document_id=document_id,
            storage_path=storage_path,
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Failed to process syllabus upload: %s", e)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to process syllabus upload"
        )


@router.get("/storage-stats")
def get_syllabus_storage_stats(
    current_admin: User = Depends(get_current_admin),
):
    """Return persisted document/chunk text storage metrics (Admin Only)."""
    if not db_service:
        return {
            "total_documents": 0,
            "total_chunks": 0,
            "total_characters": 0,
            "approx_text_kb": 0.0,
            "unique_file_hashes": 0,
        }
    return db_service.get_storage_stats()


@router.get("/documents")
def list_syllabus_documents(
    subject: Optional[str] = Query(default=None, description="Optional subject name filter"),
    current_admin: User = Depends(get_current_admin),
):
    """List uploaded syllabus documents with cloud storage locations (Admin Only)."""
    if not db_service:
        return []
    return db_service.list_documents(subject_name=subject)


@router.get("/documents/{document_id}/download-url")
def get_document_download_url(
    document_id: str,
    expires_in: int = Query(default=300, ge=60, le=3600),
    current_admin: User = Depends(get_current_admin),
):
    """Generate a short-lived signed download URL for a document stored in Supabase Storage (Admin Only)."""
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )

    doc = db_service.get_document_by_id(document_id)
    if not doc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Document '{document_id}' not found.",
        )

    storage_path = doc.get("storage_path")
    if not storage_service.is_cloud_path(storage_path):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Original file is not stored in cloud object storage.",
        )

    if not storage_service.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Cloud storage is not configured on this server.",
        )

    signed_url = storage_service.create_signed_url(storage_path, expires_in=expires_in)
    if not signed_url:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to generate signed download URL.",
        )

    return {
        "document_id": document_id,
        "original_filename": doc.get("original_filename"),
        "storage_path": storage_path,
        "expires_in": expires_in,
        "download_url": signed_url,
    }


@router.delete("/documents/{document_id}")
def delete_syllabus_document(
    document_id: str,
    request: Request,
    current_admin: User = Depends(get_current_admin),
):
    """Delete a syllabus document, purge its DB chunks, and delete its cloud PDF object if present (Admin Only)."""
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )

    deleted = db_service.delete_document(document_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Document '{document_id}' not found.",
        )

    cloud_object_deleted = False
    storage_path = deleted.get("storage_path")
    if storage_service.is_cloud_path(storage_path) and storage_service.is_configured():
        cloud_object_deleted = storage_service.delete_object(storage_path)

    try:
        db = db_service.SessionLocal()
        db.add(AuditLog(
            actor_id=current_admin.id,
            action=AuditAction.SYLLABUS_DELETE,
            target_id=document_id,
            old_value=json.dumps({**deleted, "cloud_object_deleted": cloud_object_deleted}),
            new_value="deleted",
            ip_address=request.client.host if request.client else None,
            user_agent=request.headers.get("user-agent"),
        ))
        db.commit()
        db.close()
    except Exception as exc:
        logger.warning("Failed to write audit log for document delete: %s", exc)

    return {
        "status": "success",
        "message": "Document and associated chunks deleted.",
        "cloud_object_deleted": cloud_object_deleted,
        **deleted,
    }
