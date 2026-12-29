import asyncio
import gc
import hashlib
import io
import json
import logging
from typing import Optional
from fastapi import APIRouter, Depends, Query, UploadFile, File, Form, HTTPException, status, Request
from starlette.concurrency import run_in_threadpool
from app.config import settings
from app.models.schemas import (
    SyllabusUploadResponse,
    StudentUploadQuotaResponse,
    sanitize_language_name,
)
from app.models.user import User
from app.models.audit_log import AuditLog, AuditAction
from app.services.auth_service import (
    get_current_admin,
    get_current_user,
    get_optional_current_user,
    get_trusted_client_ip,
)
from app.services.pdf_service import pdf_service
from app.services.llm_service import llm_service
from app.services.rate_limiter import SlidingWindowRateLimiter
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
upload_rate_limiter = SlidingWindowRateLimiter(namespace="syllabus_upload", window_seconds=60.0)
# Cap concurrent PDF parsing on memory-constrained servers (e.g. Render 512MB)
_PDF_UPLOAD_SEMAPHORE = asyncio.Semaphore(2)


async def validate_file_content(file: UploadFile, content_bytes: bytes) -> None:
    """Validate file content magic header, text encoding, and PDF structure."""
    if not content_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )

    filename_lower = (file.filename or "").lower()

    # Optional OS-level libmagic inspection when available
    if HAS_MAGIC:
        mime_type = magic.from_buffer(content_bytes, mime=True)
        if mime_type not in ALLOWED_MIME_TYPES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid file type: {mime_type}. Only PDF and text files are allowed.",
            )

    if filename_lower.endswith(".pdf"):
        if not content_bytes.startswith(b"%PDF-"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid PDF file: missing %PDF- magic header signature.",
            )
        try:
            from pypdf import PdfReader
            PdfReader(io.BytesIO(content_bytes))
        except Exception as e:
            logger.warning("Rejected invalid PDF upload '%s': %s", file.filename, e)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid or corrupted PDF file.",
            )
    elif filename_lower.endswith(".txt"):
        if b"\x00" in content_bytes:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid text file: binary NUL bytes are not allowed.",
            )
        try:
            content_bytes.decode("utf-8")
        except UnicodeDecodeError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid text file: file must be valid UTF-8 text.",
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
            viewer_id = current_user.id if current_user else None
            return db_service.get_all_subjects(language=effective_language, user_id=viewer_id)
        except Exception as e:
            logger.exception("Failed to fetch subjects from database: %s", e)
    return []


async def _process_and_store_syllabus_upload(
    request: Request,
    subject: str,
    file: UploadFile,
    actor: User,
    is_private: bool = False,
) -> SyllabusUploadResponse:
    """Validate, extract, optionally upload to Supabase Storage, and persist syllabus notes."""
    if not file.filename.lower().endswith(".pdf"):
        if not file.filename.lower().endswith(".txt"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Only PDF and text files are supported.",
            )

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
                    # Fallback to Gemini Vision OCR for scanned / handwritten PDFs
                    if "no selectable text" in str(ve).lower() or "scanned image" in str(ve).lower():
                        ocr_result = await run_in_threadpool(
                            llm_service.extract_text_from_scanned_pdf, content_bytes
                        )
                        if ocr_result:
                            cleaned_text, total_pages, pages_dict = ocr_result
                        else:
                            raise HTTPException(
                                status_code=status.HTTP_400_BAD_REQUEST,
                                detail=str(ve),
                            )
                    else:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail=str(ve),
                        )
            else:
                cleaned_text = content_bytes.decode("utf-8", errors="ignore")
                total_pages = 1
                pages_dict = {1: cleaned_text}

        storage_path: Optional[str] = None
        uploaded_new_cloud_key: Optional[str] = None
        if storage_service.is_configured():
            existing_path = None
            if db_service:
                existing_path = await run_in_threadpool(
                    db_service.get_existing_document_storage_path,
                    subject,
                    file_hash,
                    is_private,
                    actor.id if is_private else None,
                )
            if storage_service.is_cloud_path(existing_path):
                storage_path = existing_path
            else:
                candidate_key = storage_service.build_object_key(
                    subject,
                    file_hash,
                    file.filename,
                    owner_user_id=actor.id if is_private else None,
                )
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
            cleaned_text = f"Syllabus for {subject} covering foundational concepts."
            pages_dict = {1: cleaned_text}

        try:
            topics = await run_in_threadpool(llm_service.extract_topics, subject=subject, text=cleaned_text)
        except Exception:
            if uploaded_new_cloud_key:
                await run_in_threadpool(storage_service.delete_object, uploaded_new_cloud_key)
            raise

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
                    uploaded_by_user_id=actor.id,
                    content_type=content_type,
                    is_private=is_private,
                )
            except Exception as e:
                logger.exception("Failed to persist syllabus to database: %s", e)

        if db_service and not document_id and uploaded_new_cloud_key:
            await run_in_threadpool(storage_service.delete_object, uploaded_new_cloud_key)

        if db_service and document_id:
            db = None
            try:
                db = db_service.SessionLocal()
                db.add(AuditLog(
                    actor_id=actor.id,
                    action=AuditAction.SYLLABUS_UPLOAD,
                    target_id=document_id,
                    old_value=None,
                    new_value=f"subject={subject}, private={is_private}, topics={len(topics)}, pages={total_pages}",
                    ip_address=get_trusted_client_ip(request),
                    user_agent=request.headers.get("user-agent"),
                    metadata_json=json.dumps({
                        "filename": file.filename,
                        "size_bytes": file_size,
                        "file_hash": file_hash,
                        "storage_path": storage_path,
                        "is_private": is_private,
                    }),
                ))
                db.commit()
            except Exception as e:
                if db is not None:
                    db.rollback()
                logger.warning("Failed to write audit log for syllabus upload: %s", e)
            finally:
                if db is not None:
                    db.close()

        return SyllabusUploadResponse(
            status="success",
            subject=subject,
            total_pages_or_chunks=max(total_pages, 1),
            extracted_topics=topics,
            document_id=document_id,
            storage_path=storage_path,
            is_private=is_private,
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Failed to process syllabus upload: %s", e)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to process syllabus upload",
        )


@router.post("/upload-pdf", response_model=SyllabusUploadResponse)
async def upload_syllabus_pdf(
    request: Request,
    subject: str = Form(..., description="Subject name, e.g. 'Computer Science'"),
    file: UploadFile = File(..., description="Syllabus PDF file"),
    current_admin: User = Depends(get_current_admin),
):
    """Upload a public curriculum syllabus PDF (Admin Only)."""
    rate_key = upload_rate_limiter.get_client_key(request, current_admin.id)
    upload_rate_limiter.check(
        rate_key,
        max(5, int(settings.UPLOAD_RATE_LIMIT_PER_MIN) * 2),
        "Too many upload requests. Please wait a minute and try again.",
    )
    return await _process_and_store_syllabus_upload(
        request=request,
        subject=subject,
        file=file,
        actor=current_admin,
        is_private=False,
    )


@router.get("/upload-quota", response_model=StudentUploadQuotaResponse)
def get_my_upload_quota(
    current_user: User = Depends(get_current_user),
):
    """Check whether the logged-in user can claim their 1 free personal PDF upload."""
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )
    return db_service.get_student_upload_quota(current_user.id)


@router.post("/upload-my-pdf", response_model=SyllabusUploadResponse)
async def upload_student_private_pdf(
    request: Request,
    subject: str = Form(..., description="Your private subject name"),
    file: UploadFile = File(..., description="Your notes/syllabus PDF file"),
    phone: Optional[str] = Form(None, description="10-digit mobile number for 1-free-PDF claim"),
    current_user: User = Depends(get_current_user),
):
    """Upload a private per-user notes PDF (1st PDF free per mobile number + canonical email)."""
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )

    rate_key = upload_rate_limiter.get_client_key(request, current_user.id)
    upload_rate_limiter.check(
        rate_key,
        settings.UPLOAD_RATE_LIMIT_PER_MIN,
        "Too many upload requests. Please wait a minute and try again.",
    )

    trial_hashes = await run_in_threadpool(
        db_service.check_and_prepare_free_upload,
        current_user.id,
        phone,
    )

    response = await _process_and_store_syllabus_upload(
        request=request,
        subject=subject,
        file=file,
        actor=current_user,
        is_private=True,
    )

    if trial_hashes and response.document_id:
        await run_in_threadpool(
            db_service.record_free_upload_claim,
            current_user.id,
            trial_hashes["phone_hash"],
            trial_hashes["canonical_email_hash"],
            response.document_id,
        )

    return response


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


def _require_document_access(doc: dict, current_user: User) -> None:
    """Allow Admins on any doc, or the owner on their own private personal upload."""
    is_owner_private = (
        doc.get("uploaded_by") == current_user.id and bool(doc.get("subject_is_private"))
    )
    if current_user.role != "admin" and not is_owner_private:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to access or delete this document.",
        )


@router.get("/documents")
def list_syllabus_documents(
    subject: Optional[str] = Query(default=None, description="Optional subject name filter"),
    current_admin: User = Depends(get_current_admin),
):
    """List uploaded syllabus documents with cloud storage locations (Admin Only)."""
    if not db_service:
        return []
    return db_service.list_documents(subject_name=subject)


@router.get("/my-documents")
def list_my_uploaded_documents(
    subject: Optional[str] = Query(default=None, description="Optional subject name filter"),
    current_user: User = Depends(get_current_user),
):
    """List personal documents uploaded by the authenticated user."""
    if not db_service:
        return []
    return db_service.list_documents(subject_name=subject, uploaded_by=current_user.id)


@router.get("/documents/{document_id}/download-url")
def get_document_download_url(
    document_id: str,
    expires_in: int = Query(default=300, ge=60, le=3600),
    current_user: User = Depends(get_current_user),
):
    """Generate a short-lived signed download URL for an accessible document in Supabase Storage."""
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
    _require_document_access(doc, current_user)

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
    current_user: User = Depends(get_current_user),
):
    """Delete a document (Admin or private-doc owner), purge DB chunks, and remove its cloud object."""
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
    _require_document_access(doc, current_user)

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

    db = None
    try:
        db = db_service.SessionLocal()
        db.add(AuditLog(
            actor_id=current_user.id,
            action=AuditAction.SYLLABUS_DELETE,
            target_id=document_id,
            old_value=json.dumps({**deleted, "cloud_object_deleted": cloud_object_deleted}),
            new_value="deleted",
            ip_address=get_trusted_client_ip(request),
            user_agent=request.headers.get("user-agent"),
        ))
        db.commit()
    except Exception as exc:
        if db is not None:
            db.rollback()
        logger.warning("Failed to write audit log for document delete: %s", exc)
    finally:
        if db is not None:
            db.close()

    return {
        "status": "success",
        "message": "Document and associated chunks deleted.",
        "cloud_object_deleted": cloud_object_deleted,
        **deleted,
    }
