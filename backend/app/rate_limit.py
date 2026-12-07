"""Lightweight thread-safe rate limiting and SSE concurrency guards."""

import threading
import time
from collections import defaultdict, deque
from typing import Deque, Dict, Tuple


class SlidingWindowRateLimiter:
    """In-memory per-key sliding-window rate limiter (60s window by default)."""

    def __init__(self, max_requests: int = 60, window_seconds: float = 60.0) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._lock = threading.Lock()
        self._hits: Dict[str, Deque[float]] = defaultdict(deque)

    def check_and_record(self, key: str) -> Tuple[bool, int]:
        """Record a request for `key` if under quota; returns (allowed, retry_after_sec)."""
        if self.max_requests <= 0:
            return True, 0

        now = time.monotonic()
        cutoff = now - self.window_seconds

        with self._lock:
            bucket = self._hits[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= self.max_requests:
                retry_after = max(1, int(self.window_seconds - (now - bucket[0])) + 1)
                return False, retry_after

            bucket.append(now)
            return True, 0

    def reset(self) -> None:
        """Clear recorded request timestamps (useful in tests)."""
        with self._lock:
            self._hits.clear()


class SSEConnectionGuard:
    """Tracks active SSE connections globally and per client IP."""

    def __init__(self, max_total: int = 50, max_per_ip: int = 6) -> None:
        self.max_total = max_total
        self.max_per_ip = max_per_ip
        self._lock = threading.Lock()
        self._total = 0
        self._per_ip: Dict[str, int] = defaultdict(int)

    @property
    def active_count(self) -> int:
        with self._lock:
            return self._total

    def acquire(self, client_ip: str) -> Tuple[bool, str]:
        """Attempt to reserve an SSE slot for `client_ip`."""
        with self._lock:
            if self._total >= self.max_total:
                return False, "Server SSE stream capacity reached. Please try again shortly."
            if self._per_ip[client_ip] >= self.max_per_ip:
                return False, "Too many concurrent live volatility streams from your client."
            self._total += 1
            self._per_ip[client_ip] += 1
            return True, ""

    def release(self, client_ip: str) -> None:
        """Release a previously reserved SSE slot."""
        with self._lock:
            if self._total > 0:
                self._total -= 1
            current = self._per_ip.get(client_ip, 0)
            if current <= 1:
                self._per_ip.pop(client_ip, None)
            else:
                self._per_ip[client_ip] = current - 1
