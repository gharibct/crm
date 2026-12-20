"""Questions per user per minute (AI_RATE_LIMIT_PER_MINUTE). In memory, per API process: enough for Phase 1, where
the cost to protect is the model server, not correctness."""

import time
from collections import deque
from collections.abc import Hashable
from threading import Lock

WINDOW_SECONDS = 60.0
MAX_KEYS = 10_000  # beyond this, idle keys are dropped (anonymous endpoints are limited by client address)


class RateLimiter:
    def __init__(self, window: float = WINDOW_SECONDS) -> None:
        self._window = window
        self._hits: dict[Hashable, deque[float]] = {}
        self._lock = Lock()

    def allow(self, key: Hashable, limit: int, now: float | None = None) -> bool:
        """Records the hit and returns True when the key (a user, an address) is under `limit` in the window."""
        now = time.monotonic() if now is None else now
        with self._lock:
            if len(self._hits) >= MAX_KEYS:
                self._hits = {k: h for k, h in self._hits.items() if h and now - h[-1] < self._window}
            hits = self._hits.setdefault(key, deque())
            while hits and now - hits[0] >= self._window:
                hits.popleft()
            if len(hits) >= limit:
                return False
            hits.append(now)
            return True

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()
