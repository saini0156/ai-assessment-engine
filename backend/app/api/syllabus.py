import logging
import io
from typing import Optional
from fastapi import APIRouter, Depends, Query, UploadFile, File, Form, HTTPException, status, Request
from starlette.concurrency import run_in_threadpool
from app.models.schemas import SyllabusUploadResponse, sanitize_language_name
from app.models.user import User
from app.models.audit_log import AuditLog, AuditAction
from app.services.auth_service import get_current_admin, get_optional_current_user
from app.services.pdf_service import pdf_service
from app.services.llm_service import llm_service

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

        # Validate file content
        await validate_file_content(file, content_bytes)

        pages_dict = {}
        if file.filename.lower().endswith(".pdf"):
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

        if not cleaned_text.strip():
            # Fallback text if empty
            cleaned_text = f"Syllabus for {subject} covering foundational concepts."
            pages_dict = {1: cleaned_text}

        topics = await run_in_threadpool(llm_service.extract_topics, subject=subject, text=cleaned_text)

        # Persist syllabus document, text chunks, and extracted topics to PostgreSQL database
        document_id = None
        if db_service:
            try:
                document_id = await run_in_threadpool(
                    db_service.persist_uploaded_syllabus,
                    subject_name=subject,
                    file_name=file.filename,
                    file_bytes=content_bytes,
                    text_content=cleaned_text,
                    topics=topics,
                    pages_dict=pages_dict,
                )
            except Exception as e:
                logger.exception("Failed to persist syllabus to database: %s", e)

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
                    metadata_json=f'{{"filename": "{file.filename}", "size_bytes": {len(content_bytes)}}}'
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
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Failed to process syllabus upload: %s", e)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to process syllabus upload"
        )
