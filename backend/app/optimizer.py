"""
Core Cloud Instance Pricing & Spot-Interruption Cost Optimizer pipeline.
Orchestrates spec normalization, factory scraping, archival, live feed, and Monte Carlo SLA optimization.
"""

import threading
import time
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

import numpy as np

from .archive_manager import PricingArchiveManager
from .monte_carlo import MonteCarloOptimizer
from .scraper_factory import (
    AWSScraper,
    AzureScraper,
    CloudScraper,
    CloudScraperFactory,
    GCPScraper,
)
from .spec_normalizer import (
    DEFAULT_PROVIDER_REGIONS,
    DEFAULT_USD_TO_INR,
    GLOBAL_PROVIDER_REGIONS,
    INDIA_PROVIDER_REGIONS,
    IST_TZ,
    REGION_LABELS,
    ComputeResource,
    SpecExtractor,
)


class LiveVolatilityFeed:
    """
    Stateful rolling live spot-price & volatility simulator across India and global regions.
    Uses a mean-reverting Ornstein-Uhlenbeck stochastic process with volatility clustering
    so live spot ticks stay realistic around each SKU's baseline price.
    """

    def __init__(self, seed: int = 2026) -> None:
        self._lock = threading.Lock()
        self._rng = np.random.default_rng(seed)
        self._tick_count = 0
        self._entries: Dict[str, Dict[str, Any]] = {}
        self._initialize_catalog()

    @staticmethod
    def _sku_key(provider: str, region: str, instance_type: str) -> str:
        return f"{provider.lower()}::{region}::{instance_type}"

    def _initialize_catalog(self) -> None:
        for prov, regions in GLOBAL_PROVIDER_REGIONS.items():
            scraper = CloudScraperFactory.create_scraper(prov)
            for reg in regions:
                resources, _ = scraper.get_normalized_resources(reg)
                for res in resources:
                    key = self._sku_key(res.provider, res.region, res.instance_type)
                    history = list(res.historical_spot_prices) or [res.spot_price]
                    self._entries[key] = {
                        "resource": res,
                        "base_spot": res.spot_price,
                        "prev_spot": res.spot_price,
                        "prev_volatility": res.spot_volatility,
                        "history": history[-48:],
                    }

    def _compute_entry_payload(self, entry: Dict[str, Any]) -> Dict[str, Any]:
        res: ComputeResource = entry["resource"]
        prev_spot = float(entry["prev_spot"])
        curr_spot = float(res.spot_price)
        delta_pct = round(((curr_spot - prev_spot) / prev_spot) * 100.0, 2) if prev_spot > 0 else 0.0
        vol = res.spot_volatility
        prev_vol = float(entry["prev_volatility"])
        vol_diff = vol - prev_vol
        if vol_diff > 0.00025:
            trend = "rising"
        elif vol_diff < -0.00025:
            trend = "falling"
        else:
            trend = "stable"

        if vol < 0.014:
            risk = "Low"
        elif vol < 0.025:
            risk = "Moderate"
        else:
            risk = "Elevated"

        eviction_prob_pct = round(float(np.clip(vol * 45.0, 0.05, 15.0)), 2)
        return {
            "provider": res.provider,
            "region": res.region,
            "region_label": REGION_LABELS.get(res.region, res.region),
            "instance_type": res.instance_type,
            "vcpu": res.vcpu,
            "ram_gb": res.ram_gb,
            "on_demand_price": res.on_demand_price,
            "spot_price": curr_spot,
            "prev_spot_price": prev_spot,
            "delta_pct": delta_pct,
            "normalized_compute_cost": res.normalized_compute_cost,
            "spot_volatility": vol,
            "volatility_trend": trend,
            "risk_level": risk,
            "eviction_prob_hourly_pct": eviction_prob_pct,
            "history": list(entry["history"]),
        }

    def advance_tick(self, shock_multiplier: float = 1.0) -> int:
        """Advance all tracked SKUs by one stochastic market tick."""
        with self._lock:
            self._tick_count += 1
            for entry in self._entries.values():
                res: ComputeResource = entry["resource"]
                base = float(entry["base_spot"])
                prev_spot = float(res.spot_price)
                entry["prev_spot"] = prev_spot
                entry["prev_volatility"] = res.spot_volatility

                sigma = max(res.spot_volatility, base * 0.03) * shock_multiplier
                mean_reversion = 0.22 * (base - prev_spot)
                shock = float(self._rng.normal(0.0, sigma))
                # Occasional mild surge to mirror real spot capacity pressure
                if self._rng.random() < 0.08:
                    shock += abs(float(self._rng.normal(0.0, sigma * 1.4)))

                min_floor = round(base * 0.65, 4)
                max_cap = round(res.on_demand_price * 0.88, 4)
                next_spot = round(float(np.clip(prev_spot + mean_reversion + shock, min_floor, max_cap)), 4)

                entry["history"] = (entry["history"] + [next_spot])[-48:]
                res.spot_price = next_spot
                res.historical_spot_prices = list(entry["history"])
            return self._tick_count

    def snapshot(
        self,
        providers: Optional[List[str]] = None,
        region_scope: str = "india",
        advance: bool = True,
        shock_multiplier: float = 1.0,
    ) -> Dict[str, Any]:
        if advance:
            self.advance_tick(shock_multiplier=shock_multiplier)

        selected_providers = {p.strip().lower() for p in (providers or ["aws", "azure", "gcp"])}
        region_map = GLOBAL_PROVIDER_REGIONS if region_scope == "all" else INDIA_PROVIDER_REGIONS

        with self._lock:
            items: List[Dict[str, Any]] = []
            for entry in self._entries.values():
                res: ComputeResource = entry["resource"]
                prov_key = res.provider.lower()
                if prov_key not in selected_providers:
                    continue
                if res.region not in region_map.get(prov_key, []):
                    continue
                items.append(self._compute_entry_payload(entry))

            items.sort(key=lambda x: x["normalized_compute_cost"])
            avg_vol = round(float(np.mean([i["spot_volatility"] for i in items])), 5) if items else 0.0
            lowest = min(items, key=lambda x: x["spot_volatility"]) if items else None
            highest = max(items, key=lambda x: x["spot_volatility"]) if items else None

            return {
                "tick_count": self._tick_count,
                "updated_at_ist": datetime.now(IST_TZ).isoformat(),
                "region_scope": region_scope,
                "summary": {
                    "sku_count": len(items),
                    "avg_volatility": avg_vol,
                    "lowest_volatility_sku": (
                        f"{lowest['provider']} {lowest['instance_type']} ({lowest['region_label']})"
                        if lowest
                        else None
                    ),
                    "lowest_volatility_value": lowest["spot_volatility"] if lowest else 0.0,
                    "highest_volatility_sku": (
                        f"{highest['provider']} {highest['instance_type']} ({highest['region_label']})"
                        if highest
                        else None
                    ),
                    "highest_volatility_value": highest["spot_volatility"] if highest else 0.0,
                    "elevated_risk_count": sum(1 for i in items if i["risk_level"] == "Elevated"),
                },
                "items": items,
            }

    def get_resources_copy(
        self,
        providers: Optional[List[str]] = None,
        region_scope: str = "india",
    ) -> List[ComputeResource]:
        selected_providers = {p.strip().lower() for p in (providers or ["aws", "azure", "gcp"])}
        region_map = GLOBAL_PROVIDER_REGIONS if region_scope == "all" else INDIA_PROVIDER_REGIONS
        with self._lock:
            copied: List[ComputeResource] = []
            for entry in self._entries.values():
                res: ComputeResource = entry["resource"]
                prov_key = res.provider.lower()
                if prov_key in selected_providers and res.region in region_map.get(prov_key, []):
                    copied.append(
                        ComputeResource(
                            provider=res.provider,
                            region=res.region,
                            instance_type=res.instance_type,
                            vcpu=res.vcpu,
                            ram_gb=res.ram_gb,
                            gpu_vram_gb=res.gpu_vram_gb,
                            on_demand_price=res.on_demand_price,
                            spot_price=res.spot_price,
                            historical_spot_prices=list(res.historical_spot_prices),
                        )
                    )
            return copied


LIVE_VOLATILITY_FEED = LiveVolatilityFeed()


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


def run_optimization_pipeline(
    providers: Optional[List[str]] = None,
    target_vcpus: int = 64,
    target_ram_gb: float = 256.0,
    max_sla_breach_pct: float = 1.0,
    downtime_limit_hours: float = 1.5,
    archive_dir: str = "./cloud_pricing_archive",
    n_simulations: int = 10_000,
    seed: int = 42,
    save_archive: bool = True,
    region_scope: str = "india",
    usd_to_inr: float = DEFAULT_USD_TO_INR,
    use_live_feed: bool = False,
    min_gpu_vram_gb: float = 0.0,
    include_gst: bool = False,
    discount_pct: float = 0.0,
) -> Dict[str, Any]:
    """Execute the full scrape -> normalize -> archive -> Monte Carlo optimization pipeline."""
    selected_providers = [p.strip().lower() for p in (providers or ["aws", "azure", "gcp"])]
    region_map = GLOBAL_PROVIDER_REGIONS if region_scope == "all" else INDIA_PROVIDER_REGIONS

    all_resources: List[ComputeResource] = []
    total_raw_skus = 0

    for prov in selected_providers:
        scraper = CloudScraperFactory.create_scraper(prov)
        for reg in region_map.get(prov, ["default-region"]):
            resources, raw_count = scraper.get_normalized_resources(reg)
            all_resources.extend(resources)
            total_raw_skus += raw_count

    if use_live_feed:
        all_resources = LIVE_VOLATILITY_FEED.get_resources_copy(
            providers=selected_providers,
            region_scope=region_scope,
        )

    schema_norm_rate = round((len(all_resources) / total_raw_skus) * 100.0, 2) if total_raw_skus else 0.0

    storage_stats: Dict[str, Any] = {
        "timestamp": datetime.now(IST_TZ).isoformat(),
        "json_bytes": 0,
        "parquet_bytes": 0,
        "compression_ratio": 1.0,
        "archive_format": "skipped",
    }
    if save_archive and all_resources:
        archive_mgr = PricingArchiveManager(archive_dir=archive_dir)
        storage_stats = archive_mgr.save_snapshot(all_resources)

    billing_mult = (1.0 - max(0.0, min(60.0, discount_pct)) / 100.0) * (1.18 if include_gst else 1.0)
    candidate_resources: List[ComputeResource] = []
    for r in all_resources:
        if r.gpu_vram_gb < min_gpu_vram_gb:
            continue
        if billing_mult != 1.0:
            candidate_resources.append(
                ComputeResource(
                    provider=r.provider,
                    region=r.region,
                    instance_type=r.instance_type,
                    vcpu=r.vcpu,
                    ram_gb=r.ram_gb,
                    gpu_vram_gb=r.gpu_vram_gb,
                    on_demand_price=round(r.on_demand_price * billing_mult, 4),
                    spot_price=round(r.spot_price * billing_mult, 4),
                    historical_spot_prices=list(r.historical_spot_prices),
                )
            )
        else:
            candidate_resources.append(r)

    optimizer = MonteCarloOptimizer(n_simulations=n_simulations, seed=seed)
    pivot_df, top_rec, ranked_records = optimizer.recommend_optimal_mix(
        resources=candidate_resources,
        target_vcpus=target_vcpus,
        target_ram_gb=target_ram_gb,
        max_sla_breach_pct=max_sla_breach_pct,
        max_downtime_hours=downtime_limit_hours,
    )

    resource_series = [
        {
            "provider": r.provider,
            "region": r.region,
            "region_label": REGION_LABELS.get(r.region, r.region),
            "instance_type": r.instance_type,
            "vcpu": r.vcpu,
            "ram_gb": r.ram_gb,
            "gpu_vram_gb": r.gpu_vram_gb,
            "on_demand_price": r.on_demand_price,
            "spot_price": r.spot_price,
            "normalized_compute_cost": r.normalized_compute_cost,
            "spot_volatility": r.spot_volatility,
            "historical_spot_prices": r.historical_spot_prices,
        }
        for r in candidate_resources
    ]

    return {
        "workload": {
            "providers": selected_providers,
            "vcpus": target_vcpus,
            "ram_gb": target_ram_gb,
            "max_sla_breach_pct": max_sla_breach_pct,
            "downtime_limit_hours": downtime_limit_hours,
            "n_simulations": n_simulations,
            "region_scope": region_scope,
            "usd_to_inr": usd_to_inr,
            "min_gpu_vram_gb": min_gpu_vram_gb,
            "include_gst": include_gst,
            "discount_pct": discount_pct,
        },
        "metrics": {
            "total_cost_reduction_pct": top_rec.get("Cost_Reduction(%)", 0.0) if top_rec else 0.0,
            "normalized_compute_cost": top_rec.get("Norm_Compute_Cost($)", 0.0) if top_rec else 0.0,
            "spot_volatility": top_rec.get("Spot_Volatility", 0.0) if top_rec else 0.0,
            "sla_breach_prob_pct": top_rec.get("SLA_Breach_Prob(%)", 0.0) if top_rec else 0.0,
            "schema_normalization_rate_pct": schema_norm_rate,
            "parsed_skus": len(all_resources),
            "total_raw_skus": total_raw_skus,
            "storage_compression_ratio": storage_stats["compression_ratio"],
        },
        "storage_stats": storage_stats,
        "top_recommendation": top_rec or None,
        "ranked_configurations": ranked_records,
        "pivot_table_text": pivot_df.to_string() if not pivot_df.empty else "",
        "resources": resource_series,
    }


__all__ = [
    "AWSScraper",
    "AzureScraper",
    "CloudScraper",
    "CloudScraperFactory",
    "ComputeResource",
    "DEFAULT_PROVIDER_REGIONS",
    "DEFAULT_USD_TO_INR",
    "GCPScraper",
    "GLOBAL_PROVIDER_REGIONS",
    "INDIA_PROVIDER_REGIONS",
    "IST_TZ",
    "LIVE_VOLATILITY_FEED",
    "LiveVolatilityFeed",
    "MonteCarloOptimizer",
    "PriceScrapeScheduler",
    "PricingArchiveManager",
    "REGION_LABELS",
    "SpecExtractor",
    "run_optimization_pipeline",
]
