"""Environment-backed runtime configuration for the BharatSpot FinOps API."""

import os
from dataclasses import dataclass
from typing import List


def _parse_bool(value: str, default: bool) -> bool:
    if not value:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _parse_origins(raw: str) -> List[str]:
    if not raw.strip():
        return [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:4173",
            "http://127.0.0.1:4173",
        ]
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


@dataclass(frozen=True)
class AppSettings:
    app_version: str
    allowed_origins: List[str]
    default_save_archive: bool
    archive_max_rows: int
    rate_limit_optimize_per_min: int
    rate_limit_sse_max_conn: int
    rate_limit_sse_per_ip: int
    live_tick_interval_sec: float


def load_settings() -> AppSettings:
    """Load runtime settings from environment variables with safe defaults."""
    return AppSettings(
        app_version="1.3.0",
        allowed_origins=_parse_origins(os.getenv("ALLOWED_ORIGINS", "")),
        default_save_archive=_parse_bool(os.getenv("DEFAULT_SAVE_ARCHIVE", ""), default=False),
        archive_max_rows=max(0, int(os.getenv("ARCHIVE_MAX_ROWS", "2000"))),
        rate_limit_optimize_per_min=max(0, int(os.getenv("RATE_LIMIT_OPTIMIZE_PER_MIN", "60"))),
        rate_limit_sse_max_conn=max(1, int(os.getenv("RATE_LIMIT_SSE_MAX_CONN", "50"))),
        rate_limit_sse_per_ip=max(1, int(os.getenv("RATE_LIMIT_SSE_PER_IP", "6"))),
        live_tick_interval_sec=max(0.5, float(os.getenv("LIVE_TICK_INTERVAL_SEC", "2.0"))),
    )


SETTINGS = load_settings()
