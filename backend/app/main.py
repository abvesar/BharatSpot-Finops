"""FastAPI application entrypoint, lifecycle scheduler, middleware, and static UI mount."""

import asyncio
from contextlib import asynccontextmanager
import os
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .api import (
    ALLOW_PUBLIC_ARCHIVE,
    AUTO_SCRAPE_ENABLED,
    AUTO_SCRAPE_INTERVAL_SEC,
    DEFAULT_ARCHIVE_DIR,
    MAX_SIMULATIONS,
    MAX_SSE_EVENTS,
    SCRAPE_SCHEDULER,
    OptimizeRequest,
    ScraperConfigRequest,
    router as api_router,
)

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIST_DIR = BASE_DIR.parent / "frontend" / "dist"
CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173",
    ).split(",")
    if origin.strip()
]


async def _auto_scrape_loop(stop_event: asyncio.Event, wake_event: asyncio.Event) -> None:
    """Periodically scrape cloud spot prices and refresh snapshots every interval_sec."""
    while not stop_event.is_set():
        status = SCRAPE_SCHEDULER.status()
        wait_sec = float(status["interval_sec"]) if status["enabled"] else 5.0
        try:
            await asyncio.wait_for(wake_event.wait(), timeout=wait_sec)
            wake_event.clear()
            continue
        except asyncio.TimeoutError:
            pass

        if stop_event.is_set():
            break
        if SCRAPE_SCHEDULER.enabled:
            await asyncio.to_thread(SCRAPE_SCHEDULER.run_once)


@asynccontextmanager
async def lifespan(fastapi_app: FastAPI):
    stop_event = asyncio.Event()
    wake_event = asyncio.Event()
    fastapi_app.state.scrape_stop_event = stop_event
    fastapi_app.state.scrape_wake_event = wake_event
    if SCRAPE_SCHEDULER.enabled:
        await asyncio.to_thread(SCRAPE_SCHEDULER.run_once)
    task = asyncio.create_task(_auto_scrape_loop(stop_event, wake_event))
    try:
        yield
    finally:
        stop_event.set()
        wake_event.set()
        try:
            await task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title="BharatSpot FinOps Optimizer API",
    description="India-first multi-cloud spot pricing normalizer, live volatility stream & 10,000-run Monte Carlo SLA optimizer.",
    version="1.3.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router)

if FRONTEND_DIST_DIR.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST_DIR), html=True), name="frontend")


__all__ = [
    "ALLOW_PUBLIC_ARCHIVE",
    "AUTO_SCRAPE_ENABLED",
    "AUTO_SCRAPE_INTERVAL_SEC",
    "DEFAULT_ARCHIVE_DIR",
    "MAX_SIMULATIONS",
    "MAX_SSE_EVENTS",
    "OptimizeRequest",
    "SCRAPE_SCHEDULER",
    "ScraperConfigRequest",
    "app",
]
