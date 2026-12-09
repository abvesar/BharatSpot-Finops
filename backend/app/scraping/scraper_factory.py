"""Factory pattern dispatcher and provider scrapers for multi-cloud spot pricing."""

import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from .spec_normalizer import ComputeResource, SpecExtractor

AZURE_RETAIL_PRICES_URL = "https://prices.azure.com/api/retail/prices"


class CloudScraper(ABC):
    """Abstract base scraper interface for cloud providers."""

    @abstractmethod
    def fetch_raw_tables(self, region: str) -> List[Dict[str, Any]]:
        pass

    def get_normalized_resources(self, region: str) -> Tuple[List[ComputeResource], int]:
        raw_rows = self.fetch_raw_tables(region)
        normalized = []
        for row in raw_rows:
            res = SpecExtractor.parse_row(self.provider_name, region, row)
            if res:
                normalized.append(res)
        return normalized, len(raw_rows)

    @property
    @abstractmethod
    def provider_name(self) -> str:
        pass


class AWSScraper(CloudScraper):
    @property
    def provider_name(self) -> str:
        return "AWS"

    def fetch_raw_tables(self, region: str) -> List[Dict[str, Any]]:
        rng = np.random.default_rng(42 if region != "ap-south-2" else 43)
        mult_map = {"us-east-1": 1.0, "ap-south-1": 1.08, "ap-south-2": 1.05}
        base_mult = mult_map.get(region, 1.10)
        return [
            {
                "sku": "m6i.2xlarge",
                "raw_specs": "8 vCPUs, 32 GiB RAM, Up to 12.5 Gbps",
                "raw_on_demand": f"${0.384 * base_mult:.4f}/hr",
                "raw_spot": f"${0.128 * base_mult:.4f}/hr",
                "spot_history": list(np.round(0.128 * base_mult + rng.normal(0, 0.008, 48), 4)),
            },
            {
                "sku": "c6i.4xlarge",
                "raw_specs": "16 vCPUs, 32 GiB Memory, EBS-Only",
                "raw_on_demand": f"${0.680 * base_mult:.4f}/hr",
                "raw_spot": f"${0.215 * base_mult:.4f}/hr",
                "spot_history": list(np.round(0.215 * base_mult + rng.normal(0, 0.015, 48), 4)),
            },
            {
                "sku": "g5.xlarge",
                "raw_specs": "4 vCPUs, 16 GiB RAM, 24 GB VRAM NVIDIA A10G",
                "raw_on_demand": f"${1.006 * base_mult:.4f}/hr",
                "raw_spot": f"${0.340 * base_mult:.4f}/hr",
                "spot_history": list(np.round(0.340 * base_mult + rng.normal(0, 0.025, 48), 4)),
            },
            {
                "sku": "t4g.nano-malformed",
                "raw_specs": "Burstable Arm64 Graviton2",
                "raw_on_demand": "$0.0042/hr",
                "raw_spot": "$0.0015/hr",
                "spot_history": [0.0015],
            },
        ]


class AzureScraper(CloudScraper):
    _SKU_CATALOG = (
        {
            "sku": "Standard_D8s_v5",
            "raw_specs": "8 vCPUs, 32 GB RAM, Premium SSD capable",
            "fallback_od": 0.384,
            "fallback_spot": 0.119,
            "vol_std": 0.011,
        },
        {
            "sku": "Standard_F16s_v2",
            "raw_specs": "16 vCPUs, 32 GB Memory, Compute Optimized",
            "fallback_od": 0.677,
            "fallback_spot": 0.198,
            "vol_std": 0.019,
        },
    )
    _cache_lock = threading.Lock()
    _price_cache: Dict[str, Tuple[float, Dict[str, Tuple[float, float]]]] = {}
    _cache_ttl_sec = max(10.0, float(os.getenv("AZURE_PRICING_CACHE_TTL_SEC", "300")))
    _error_ttl_sec = 60.0
    _request_timeout_sec = 4.0

    @property
    def provider_name(self) -> str:
        return "Azure"

    @classmethod
    def _fetch_live_region_prices(cls, region: str) -> Dict[str, Tuple[float, float]]:
        """Query the public Azure Retail Prices API for Linux On-Demand and Spot rates."""
        if os.getenv("AZURE_LIVE_PRICING", "true").strip().lower() not in {"1", "true", "yes", "on"}:
            return {}

        now = time.monotonic()
        with cls._cache_lock:
            cached = cls._price_cache.get(region)
            if cached and cached[0] > now:
                return cached[1]

        sku_clauses = " or ".join(f"armSkuName eq '{item['sku']}'" for item in cls._SKU_CATALOG)
        odata_filter = (
            "serviceName eq 'Virtual Machines' "
            f"and armRegionName eq '{region}' "
            f"and ({sku_clauses}) "
            "and priceType eq 'Consumption' "
            "and isPrimaryMeterRegion eq true"
        )
        next_url: Optional[str] = (
            f"{AZURE_RETAIL_PRICES_URL}?{urllib.parse.urlencode({'$filter': odata_filter})}"
        )

        collected: Dict[str, Dict[str, float]] = {}
        try:
            while next_url:
                req = urllib.request.Request(next_url, headers={"Accept": "application/json"})
                with urllib.request.urlopen(req, timeout=cls._request_timeout_sec) as resp:
                    payload = json.loads(resp.read().decode("utf-8"))

                for item in payload.get("Items", []):
                    product = str(item.get("productName") or "").lower()
                    meter = str(item.get("meterName") or "").lower()
                    unit = str(item.get("unitOfMeasure") or "")
                    sku = str(item.get("armSkuName") or "")
                    price = float(item.get("retailPrice") or 0.0)

                    if not sku or price <= 0.0 or unit != "1 Hour":
                        continue
                    if "windows" in product or "low priority" in meter:
                        continue

                    bucket = collected.setdefault(sku, {})
                    if "spot" in meter:
                        bucket["spot"] = price
                    else:
                        bucket["od"] = price

                next_url = payload.get("NextPageLink")

            resolved = {
                sku: (vals["od"], vals["spot"])
                for sku, vals in collected.items()
                if "od" in vals and "spot" in vals
            }
            ttl = cls._cache_ttl_sec if resolved else cls._error_ttl_sec
            with cls._cache_lock:
                cls._price_cache[region] = (time.monotonic() + ttl, resolved)
            return resolved
        except (urllib.error.URLError, TimeoutError, ValueError, OSError):
            with cls._cache_lock:
                cls._price_cache[region] = (time.monotonic() + cls._error_ttl_sec, {})
            return {}

    def fetch_raw_tables(self, region: str) -> List[Dict[str, Any]]:
        rng = np.random.default_rng(108 if region != "southindia" else 109)
        mult_map = {"eastus": 1.0, "centralindia": 1.07, "southindia": 1.09}
        base_mult = mult_map.get(region, 1.12)
        live_prices = self._fetch_live_region_prices(region)

        rows: List[Dict[str, Any]] = []
        for spec in self._SKU_CATALOG:
            sku = str(spec["sku"])
            if sku in live_prices:
                od_price, spot_price = live_prices[sku]
            else:
                od_price = float(spec["fallback_od"]) * base_mult
                spot_price = float(spec["fallback_spot"]) * base_mult

            vol_std = float(spec["vol_std"])
            rows.append(
                {
                    "sku": sku,
                    "raw_specs": spec["raw_specs"],
                    "raw_on_demand": f"${od_price:.4f}/hr",
                    "raw_spot": f"${spot_price:.4f}/hr",
                    "spot_history": list(
                        np.round(np.maximum(0.001, spot_price + rng.normal(0, vol_std, 48)), 4)
                    ),
                }
            )
        return rows


class GCPScraper(CloudScraper):
    @property
    def provider_name(self) -> str:
        return "GCP"

    def fetch_raw_tables(self, region: str) -> List[Dict[str, Any]]:
        rng = np.random.default_rng(256 if region != "asia-south2" else 257)
        mult_map = {"us-central1": 1.0, "asia-south1": 1.06, "asia-south2": 1.08}
        base_mult = mult_map.get(region, 1.10)
        return [
            {
                "sku": "n2-standard-8",
                "raw_specs": "8 vCPUs, 32 GB RAM, Intel Cascade Lake",
                "raw_on_demand": f"${0.388 * base_mult:.4f}/hr",
                "raw_spot": f"${0.112 * base_mult:.4f}/hr",
                "spot_history": list(np.round(0.112 * base_mult + rng.normal(0, 0.006, 48), 4)),
            },
            {
                "sku": "c2-standard-16",
                "raw_specs": "16 vCPUs, 64 GB RAM, Compute-Optimized",
                "raw_on_demand": f"${0.835 * base_mult:.4f}/hr",
                "raw_spot": f"${0.239 * base_mult:.4f}/hr",
                "spot_history": list(np.round(0.239 * base_mult + rng.normal(0, 0.014, 48), 4)),
            },
        ]


class CloudScraperFactory:
    """Factory Pattern dispatcher for multi-cloud pricing scrapers."""

    _SCRAPERS = {
        "aws": AWSScraper,
        "azure": AzureScraper,
        "gcp": GCPScraper,
    }

    @classmethod
    def create_scraper(cls, provider: str) -> CloudScraper:
        key = provider.strip().lower()
        if key not in cls._SCRAPERS:
            raise ValueError(
                f"Unsupported cloud provider '{provider}'. Choose from: {list(cls._SCRAPERS.keys())}"
            )
        return cls._SCRAPERS[key]()

    @classmethod
    def supported_providers(cls) -> List[str]:
        return list(cls._SCRAPERS.keys())
