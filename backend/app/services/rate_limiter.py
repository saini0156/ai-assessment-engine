import logging
import os
import threading
import time
import hashlib
from collections import deque
from typing import Dict, Optional

from fastapi import HTTPException, Request

from app.services.session_store import session_store

logger = logging.getLogger(__name__)


class SlidingWindowRateLimiter:
    """Thread-safe sliding-window rate limiter with optional Redis sharing."""

    def __init__(self, namespace: str, window_seconds: float = 60.0):
        self.namespace = namespace
        self.window_seconds = window_seconds
        self._hits: Dict[str, deque] = {}
        self._lock = threading.Lock()
        self.enabled_in_tests = False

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
                logger.warning("Redis rate limiter (%s) fallback to memory: %s", self.namespace, exc)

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
        """Generate rate limit key from request - uses user ID if authenticated, otherwise IP + UA hash."""
        if user_id:
            return f"user:{user_id}"
        
        # For anonymous users, use IP + User-Agent hash to prevent shared bucket DoS
        client_ip = request.client.host if request.client else "unknown"
        ua = request.headers.get("user-agent", "")
        ua_hash = hashlib.sha256(ua.encode()).hexdigest()[:8]
        return f"anon:{client_ip}:{ua_hash}"
