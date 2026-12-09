"""Stateful rolling live spot-price and volatility simulator feed."""

import threading
from datetime import datetime
from typing import Any, Dict, List, Optional

import numpy as np

from .scraper_factory import CloudScraperFactory
from .spec_normalizer import (
    GLOBAL_PROVIDER_REGIONS,
    INDIA_PROVIDER_REGIONS,
    IST_TZ,
    REGION_LABELS,
    ComputeResource,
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
