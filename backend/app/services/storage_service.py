import logging
import os
import re
from typing import Optional
from urllib.parse import quote

import httpx

from app.config import settings

logger = logging.getLogger(__name__)

_STORAGE_TIMEOUT_SECONDS = 30.0
CLOUD_PATH_PREFIX = "syllabi/"
CLOUD_PATH_PREFIXES = ("syllabi/", "private/", "podcasts/")


def _slugify_segment(value: str, fallback: str = "subject", max_len: int = 40) -> str:
    """Convert arbitrary text into a lowercase URL-safe path segment."""
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "-", (value or "").strip().lower()).strip("-")
    if not cleaned:
        return fallback
    return cleaned[:max_len].strip("-") or fallback


def _sanitize_filename(filename: Optional[str]) -> str:
    """Return a traversal-safe filename retaining only safe characters and extension."""
    raw = os.path.basename((filename or "").strip())
    if not raw:
        return "uploaded_syllabus.pdf"
    stem, ext = os.path.splitext(raw)
    safe_stem = re.sub(r"[^a-zA-Z0-9._-]+", "_", stem).strip("._-") or "syllabus"
    safe_ext = ext.lower() if ext.lower() in {".pdf", ".txt"} else ".pdf"
    return f"{safe_stem[:80]}{safe_ext}"


class SupabaseStorageService:
    """Minimal REST client for Supabase Storage (works with service_role JWT or sb_secret keys)."""

    def __init__(self, allow_in_tests: bool = False) -> None:
        self._allow_in_tests = allow_in_tests

    @property
    def base_url(self) -> str:
        return (getattr(settings, "SUPABASE_URL", "") or "").strip().rstrip("/")

    @property
    def service_key(self) -> str:
        return (getattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "") or "").strip()

    @property
    def bucket(self) -> str:
        return (getattr(settings, "SUPABASE_STORAGE_BUCKET", "") or "markmind-pdfs").strip()

    def is_configured(self) -> bool:
        """Return True when Supabase Storage credentials are present and allowed in current runtime."""
        if os.getenv("TESTING", "").strip() == "1" and not self._allow_in_tests:
            return False
        return bool(self.base_url and self.service_key and self.bucket)

    @staticmethod
    def is_cloud_path(storage_path: Optional[str]) -> bool:
        """Return True if storage_path refers to an object key in cloud storage rather than legacy 'uploads/...'."""
        return bool(storage_path and storage_path.startswith(CLOUD_PATH_PREFIXES))

    @staticmethod
    def build_object_key(
        subject_name: str,
        file_hash: Optional[str],
        filename: Optional[str],
        owner_user_id: Optional[str] = None,
    ) -> str:
        """Build a deterministic, traversal-safe Supabase object key grouped by visibility, subject, and SHA-256."""
        subject_slug = _slugify_segment(subject_name)
        safe_name = _sanitize_filename(filename)
        hash_prefix = (file_hash or "nohash")[:16]
        if owner_user_id:
            owner_slug = _slugify_segment(owner_user_id, fallback="user", max_len=48)
            return f"private/{owner_slug}/{subject_slug}/{hash_prefix}_{safe_name}"
        return f"{CLOUD_PATH_PREFIX}{subject_slug}/{hash_prefix}_{safe_name}"

    @staticmethod
    def build_podcast_object_key(
        subject_name: str,
        cache_key: str,
        language: str,
        owner_user_id: Optional[str] = None,
    ) -> str:
        """Build a deterministic cloud storage object key for a synthesized MP3 podcast episode."""
        subject_slug = _slugify_segment(subject_name)
        lang_slug = _slugify_segment(language, fallback="hinglish", max_len=24)
        key_prefix = (cache_key or "episode")[:20]
        if owner_user_id:
            owner_slug = _slugify_segment(owner_user_id, fallback="user", max_len=48)
            return f"private/{owner_slug}/podcasts/{subject_slug}_{lang_slug}_{key_prefix}.mp3"
        return f"podcasts/{subject_slug}/{lang_slug}_{key_prefix}.mp3"

    def _auth_headers(self, content_type: Optional[str] = None, upsert: bool = False) -> dict:
        headers = {
            "apikey": self.service_key,
            "Authorization": f"Bearer {self.service_key}",
        }
        if content_type:
            headers["Content-Type"] = content_type
        if upsert:
            headers["x-upsert"] = "true"
        return headers

    def _encoded_bucket_and_key(self, object_key: str) -> str:
        clean_key = object_key.lstrip("/")
        return f"{quote(self.bucket, safe='')}/{quote(clean_key, safe='/')}"

    def upload_bytes(
        self,
        object_key: str,
        content: bytes,
        content_type: str = "application/pdf",
    ) -> Optional[str]:
        """Upload file bytes to Supabase Storage. Returns object_key on success, or None."""
        if not self.is_configured() or not content:
            return None

        url = f"{self.base_url}/storage/v1/object/{self._encoded_bucket_and_key(object_key)}"
        try:
            response = httpx.post(
                url,
                headers=self._auth_headers(content_type=content_type, upsert=True),
                content=content,
                timeout=_STORAGE_TIMEOUT_SECONDS,
            )
            if 200 <= response.status_code < 300:
                logger.info("Uploaded syllabus object to Supabase Storage: %s (%d bytes)", object_key, len(content))
                return object_key
            logger.warning(
                "Supabase Storage upload failed for %s (status=%s): %s",
                object_key,
                response.status_code,
                response.text[:300],
            )
        except Exception as exc:
            logger.warning("Supabase Storage upload error for %s: %s", object_key, exc)
        return None

    def create_signed_url(self, object_key: str, expires_in: int = 300) -> Optional[str]:
        """Generate a short-lived signed download URL for a private Supabase Storage object."""
        if not self.is_configured() or not self.is_cloud_path(object_key):
            return None

        url = f"{self.base_url}/storage/v1/object/sign/{self._encoded_bucket_and_key(object_key)}"
        try:
            response = httpx.post(
                url,
                headers=self._auth_headers(content_type="application/json"),
                json={"expiresIn": int(expires_in)},
                timeout=_STORAGE_TIMEOUT_SECONDS,
            )
            if 200 <= response.status_code < 300:
                data = response.json()
                signed_part = data.get("signedURL") or data.get("signedUrl") or ""
                if not signed_part:
                    return None
                if signed_part.startswith("http://") or signed_part.startswith("https://"):
                    return signed_part
                if not signed_part.startswith("/"):
                    signed_part = f"/{signed_part}"
                return f"{self.base_url}/storage/v1{signed_part}"
            logger.warning(
                "Supabase Storage sign failed for %s (status=%s): %s",
                object_key,
                response.status_code,
                response.text[:300],
            )
        except Exception as exc:
            logger.warning("Supabase Storage sign error for %s: %s", object_key, exc)
        return None

    def delete_object(self, object_key: str) -> bool:
        """Delete a stored object from Supabase Storage. Returns True if removed or absent."""
        if not self.is_configured() or not self.is_cloud_path(object_key):
            return False

        url = f"{self.base_url}/storage/v1/object/{quote(self.bucket, safe='')}"
        try:
            response = httpx.request(
                "DELETE",
                url,
                headers=self._auth_headers(content_type="application/json"),
                json={"prefixes": [object_key.lstrip("/")]},
                timeout=_STORAGE_TIMEOUT_SECONDS,
            )
            if 200 <= response.status_code < 300:
                logger.info("Deleted syllabus object from Supabase Storage: %s", object_key)
                return True
            logger.warning(
                "Supabase Storage delete failed for %s (status=%s): %s",
                object_key,
                response.status_code,
                response.text[:300],
            )
        except Exception as exc:
            logger.warning("Supabase Storage delete error for %s: %s", object_key, exc)
        return False


storage_service = SupabaseStorageService()
