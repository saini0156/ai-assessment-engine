import hashlib
import logging
import os
import threading
import time
from collections import deque
from datetime import datetime, timedelta, timezone
from typing import Dict, Optional

from fastapi import HTTPException, Request

import app.database as database
from app.models.security_state import RateLimitBucket
from app.services.auth_service import get_trusted_client_ip
from app.services.session_store import session_store

logger = logging.getLogger(__name__)


class SlidingWindowRateLimiter:
    """Serverless-safe rate limiter backed by Redis or shared PostgreSQL (with local memory fallback)."""

    def __init__(self, namespace: str, window_seconds: float = 60.0):
        self.namespace = namespace
        self.window_seconds = window_seconds
        self._hits: Dict[str, deque] = {}
        self._lock = threading.Lock()
        self.enabled_in_tests = False

    def _check_postgres(self, key: str, limit: int, detail: str) -> bool:
        """Enforce fixed-window counter in PostgreSQL/SQLite across serverless instances."""
        window = max(1, int(self.window_seconds))
        now_dt = datetime.now(timezone.utc)
        now_epoch = int(now_dt.timestamp())
        window_idx = now_epoch // window
        window_start = datetime.fromtimestamp(window_idx * window, tz=timezone.utc)
        expires_at = window_start + timedelta(seconds=window * 2)
        raw_id = f"{self.namespace}:{key}:{window_idx}"
        bucket_key = hashlib.sha256(raw_id.encode("utf-8")).hexdigest()[:64]

        db = database.SessionLocal()
        try:
            row = db.query(RateLimitBucket).filter(RateLimitBucket.bucket_key == bucket_key).first()
            if row is None:
                db.add(
                    RateLimitBucket(
                        bucket_key=bucket_key,
                        namespace=self.namespace[:50],
                        count=1,
                        window_start=window_start,
                        expires_at=expires_at,
                    )
                )
                try:
                    db.commit()
                    return True
                except Exception:
                    db.rollback()
                    row = db.query(RateLimitBucket).filter(RateLimitBucket.bucket_key == bucket_key).first()
                    if row is None:
                        return False

            if int(row.count or 0) >= limit:
                raise HTTPException(status_code=429, detail=detail)

            updated = (
                db.query(RateLimitBucket)
                .filter(
                    RateLimitBucket.bucket_key == bucket_key,
                    RateLimitBucket.count < limit,
                )
                .update({RateLimitBucket.count: RateLimitBucket.count + 1}, synchronize_session=False)
            )
            if updated == 0:
                db.rollback()
                raise HTTPException(status_code=429, detail=detail)

            # Opportunistic expired bucket cleanup (~2% of calls)
            if (now_epoch % 50) == 0:
                db.query(RateLimitBucket).filter(RateLimitBucket.expires_at < now_dt).delete(
                    synchronize_session=False
                )
            db.commit()
            return True
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning("Postgres rate limiter (%s) fallback to memory: %s", self.namespace, exc)
            try:
                db.rollback()
            except Exception:
                pass
            return False
        finally:
            db.close()

    def check(self, key: str, limit: int, detail: str) -> None:
        """Check rate limit for a given key."""
        if not self.enabled_in_tests and os.getenv("TESTING", "").lower() in ("1", "true", "yes"):
            return
        if limit <= 0:
            return

        r = session_store._get_redis()
        if r is not None:
            try:
                redis_key = f"rl:{self.namespace}:{key}"
                count = r.incr(redis_key)
                if count == 1:
                    r.expire(redis_key, int(self.window_seconds))
                if count > limit:
                    raise HTTPException(status_code=429, detail=detail)
                return
            except HTTPException:
                raise
            except Exception as exc:
                logger.warning("Redis rate limiter (%s) falling back to DB: %s", self.namespace, exc)

        if self._check_postgres(key, limit, detail):
            return

        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            dq = self._hits.setdefault(key, deque())
            while dq and dq[0] < cutoff:
                dq.popleft()
            if len(dq) >= limit:
                raise HTTPException(status_code=429, detail=detail)
            dq.append(now)

    def get_client_key(self, request: Request, user_id: Optional[str] = None) -> str:
        """Generate rate limit key from request - uses user ID if authenticated, otherwise trusted IP + UA hash."""
        if user_id:
            return f"user:{user_id}"

        client_ip = get_trusted_client_ip(request)
        ua = request.headers.get("user-agent", "")
        ua_hash = hashlib.sha256(ua.encode()).hexdigest()[:8]
        return f"anon:{client_ip}:{ua_hash}"
