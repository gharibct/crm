"""Questions per user per minute (AI_RATE_LIMIT_PER_MINUTE). In memory, per API process: enough for Phase 1, where
the cost to protect is the model server, not correctness."""

import time
from collections import deque
from threading import Lock
from uuid import UUID

WINDOW_SECONDS = 60.0


class RateLimiter:
    def __init__(self) -> None:
        self._hits: dict[UUID, deque[float]] = {}
        self._lock = Lock()

    def allow(self, user_id: UUID, limit: int, now: float | None = None) -> bool:
        """Records the hit and returns True when the user is under `limit` in the last minute."""
        now = time.monotonic() if now is None else now
        with self._lock:
            hits = self._hits.setdefault(user_id, deque())
            while hits and now - hits[0] >= WINDOW_SECONDS:
                hits.popleft()
            if len(hits) >= limit:
                return False
            hits.append(now)
            return True

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()
