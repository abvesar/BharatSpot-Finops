"""Automated interval scheduler coordinating multi-cloud scraping, feed ticks, and archiving."""

import threading
import time
from datetime import datetime, timedelta
from typing import Any, Dict, Optional

from .live_feed import LiveVolatilityFeed
from .scraper_factory import CloudScraperFactory
from .spec_normalizer import GLOBAL_PROVIDER_REGIONS, IST_TZ


class PriceScrapeScheduler:
    """Coordinates automated interval price scraping, feed updates, and snapshot archiving."""

    def __init__(
        self,
        feed: LiveVolatilityFeed,
        archive_dir: str = "./cloud_pricing_archive",
        interval_sec: int = 10,
        enabled: bool = True,
        save_archive: bool = True,
    ) -> None:
        self.feed = feed
        self.archive_dir = archive_dir
        self._lock = threading.Lock()
        self.interval_sec = max(5, min(3600, int(interval_sec)))
        self.enabled = enabled
        self.save_archive = save_archive
        self.running = False
        self.run_count = 0
        self.last_run_at_ist: Optional[str] = None
        self.next_run_at_ist: Optional[str] = (
            (datetime.now(IST_TZ) + timedelta(seconds=self.interval_sec)).isoformat()
            if enabled
            else None
        )
        self.last_duration_ms = 0.0
        self.last_parsed_skus = 0
        self.last_raw_skus = 0
        self.last_tick_count = 0
        self.last_archive_stats: Optional[Dict[str, Any]] = None
        self.last_error: Optional[str] = None

    def run_once(self, shock_multiplier: float = 1.0) -> Dict[str, Any]:
        """Run one full multi-cloud scrape, live feed price tick, and archive snapshot."""
        with self._lock:
            self.running = True

        started = time.perf_counter()
        try:
            parsed_skus = 0
            total_raw_skus = 0
            for prov, regions in GLOBAL_PROVIDER_REGIONS.items():
                scraper = CloudScraperFactory.create_scraper(prov)
                for reg in regions:
                    resources, raw_count = scraper.get_normalized_resources(reg)
                    parsed_skus += len(resources)
                    total_raw_skus += raw_count

            tick_count = self.feed.advance_tick(shock_multiplier=shock_multiplier)
            live_resources = self.feed.get_resources_copy(region_scope="all")

            archive_stats: Optional[Dict[str, Any]] = None
            if self.save_archive and live_resources:
                from ..archive_manager import PricingArchiveManager

                archive_mgr = PricingArchiveManager(archive_dir=self.archive_dir)
                archive_stats = archive_mgr.save_snapshot(live_resources)

            now = datetime.now(IST_TZ)
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
            with self._lock:
                self.run_count += 1
                self.last_run_at_ist = now.isoformat()
                self.next_run_at_ist = (
                    (now + timedelta(seconds=self.interval_sec)).isoformat()
                    if self.enabled
                    else None
                )
                self.last_duration_ms = elapsed_ms
                self.last_parsed_skus = parsed_skus
                self.last_raw_skus = total_raw_skus
                self.last_tick_count = tick_count
                self.last_archive_stats = archive_stats
                self.last_error = None
        except Exception as exc:
            now = datetime.now(IST_TZ)
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
            with self._lock:
                self.last_duration_ms = elapsed_ms
                self.last_error = str(exc)
                self.next_run_at_ist = (
                    (now + timedelta(seconds=self.interval_sec)).isoformat()
                    if self.enabled
                    else None
                )
        finally:
            with self._lock:
                self.running = False

        return self.status()

    def configure(
        self,
        enabled: Optional[bool] = None,
        interval_sec: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Update automation enablement or scraping interval cleanly."""
        now = datetime.now(IST_TZ)
        with self._lock:
            if interval_sec is not None:
                self.interval_sec = max(5, min(3600, int(interval_sec)))
            if enabled is not None:
                self.enabled = bool(enabled)
            self.next_run_at_ist = (
                (now + timedelta(seconds=self.interval_sec)).isoformat()
                if self.enabled
                else None
            )
        return self.status()

    def status(self) -> Dict[str, Any]:
        """Return a thread-safe snapshot of the automation scheduler state."""
        with self._lock:
            return {
                "enabled": self.enabled,
                "interval_sec": self.interval_sec,
                "running": self.running,
                "run_count": self.run_count,
                "last_run_at_ist": self.last_run_at_ist,
                "next_run_at_ist": self.next_run_at_ist,
                "last_duration_ms": self.last_duration_ms,
                "last_parsed_skus": self.last_parsed_skus,
                "last_raw_skus": self.last_raw_skus,
                "last_tick_count": self.last_tick_count,
                "last_archive_stats": self.last_archive_stats,
                "last_error": self.last_error,
            }
