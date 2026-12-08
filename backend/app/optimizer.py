"""
Core Cloud Instance Pricing & Spot-Interruption Cost Optimizer engine.
Supports India-first cloud regions (Mumbai, Hyderabad, Pune, Chennai, Delhi NCR)
and global benchmark regions, with Parquet/JSON archiving and 10,000-run Monte Carlo SLA simulation.
"""

import json
import os
import re
import threading
import time
from abc import ABC, abstractmethod
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from .pricing_sources import (
    AWS_SUPPORTED_SKUS,
    AZURE_SKU_SPECS,
    CONSERVATIVE_HOURLY_EVICTION_PROB,
    DEFAULT_USD_TO_INR,
    fetch_aws_region_prices,
    fetch_azure_region_prices,
    fetch_usd_to_inr,
    get_live_azure_poll_interval_sec,
    get_pricing_mode,
    summarize_data_source,
)

IST_TZ = timezone(timedelta(hours=5, minutes=30))


# ==============================================================================
# 1. UNIFIED DATA MODEL & FACTORY SCRAPER LAYER
# ==============================================================================

INDIA_PROVIDER_REGIONS: Dict[str, List[str]] = {
    "aws": ["ap-south-1", "ap-south-2"],
    "azure": ["centralindia", "southindia"],
    "gcp": ["asia-south1", "asia-south2"],
}

GLOBAL_PROVIDER_REGIONS: Dict[str, List[str]] = {
    "aws": ["ap-south-1", "ap-south-2", "us-east-1"],
    "azure": ["centralindia", "southindia", "eastus"],
    "gcp": ["asia-south1", "asia-south2", "us-central1"],
}

REGION_LABELS: Dict[str, str] = {
    "ap-south-1": "Mumbai (ap-south-1)",
    "ap-south-2": "Hyderabad (ap-south-2)",
    "us-east-1": "N. Virginia (us-east-1)",
    "centralindia": "Pune (centralindia)",
    "southindia": "Chennai (southindia)",
    "eastus": "Virginia (eastus)",
    "asia-south1": "Mumbai (asia-south1)",
    "asia-south2": "Delhi NCR (asia-south2)",
    "us-central1": "Iowa (us-central1)",
}

DEFAULT_PROVIDER_REGIONS = INDIA_PROVIDER_REGIONS


@dataclass
class ComputeResource:
    provider: str
    region: str
    instance_type: str
    vcpu: int
    ram_gb: float
    gpu_vram_gb: float
    on_demand_price: float
    spot_price: float
    historical_spot_prices: List[float]
    data_source: str = "demo"
    eviction_prob_hourly: Optional[float] = None
    eviction_source: str = "assumed"

    @property
    def normalized_compute_cost(self) -> float:
        """Hourly Price ($/hr) / (vCPU Count + 0.25 * RAM GB)"""
        capacity_units = self.vcpu + (0.25 * self.ram_gb)
        return round(self.spot_price / capacity_units, 5) if capacity_units > 0 else float("inf")

    @property
    def spot_volatility(self) -> float:
        """StdDev(Hourly Spot Price Changes) via NumPy"""
        if len(self.historical_spot_prices) < 2:
            return 0.0
        diffs = np.diff(np.array(self.historical_spot_prices, dtype=float))
        return round(float(np.std(diffs)), 5)


class SpecExtractor:
    """Regex parser to normalize vendor-specific hardware specs and hourly prices."""

    VCPU_PATTERN = re.compile(r"(\d+)\s*vCPUs?", re.IGNORECASE)
    RAM_PATTERN = re.compile(r"(\d+(?:\.\d+)?)\s*(?:GiB|GB)\s*(?:RAM|Memory)?", re.IGNORECASE)
    GPU_PATTERN = re.compile(r"(\d+(?:\.\d+)?)\s*(?:GiB|GB)\s*VRAM", re.IGNORECASE)
    PRICE_PATTERN = re.compile(r"\$(\d+\.\d+)/hr", re.IGNORECASE)

    @classmethod
    def parse_row(cls, provider: str, region: str, raw_row: Dict[str, Any]) -> Optional[ComputeResource]:
        spec_text = raw_row.get("raw_specs", "")
        od_text = raw_row.get("raw_on_demand", "")
        spot_text = raw_row.get("raw_spot", "")

        vcpu_match = cls.VCPU_PATTERN.search(spec_text)
        ram_match = cls.RAM_PATTERN.search(spec_text)
        gpu_match = cls.GPU_PATTERN.search(spec_text)
        od_match = cls.PRICE_PATTERN.search(od_text)
        spot_match = cls.PRICE_PATTERN.search(spot_text)

        if not (vcpu_match and ram_match and od_match and spot_match):
            return None

        return ComputeResource(
            provider=provider,
            region=region,
            instance_type=raw_row["sku"],
            vcpu=int(vcpu_match.group(1)),
            ram_gb=float(ram_match.group(1)),
            gpu_vram_gb=float(gpu_match.group(1)) if gpu_match else 0.0,
            on_demand_price=float(od_match.group(1)),
            spot_price=float(spot_match.group(1)),
            historical_spot_prices=[float(x) for x in raw_row.get("spot_history", [])],
        )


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

    def get_normalized_resources(self, region: str) -> Tuple[List[ComputeResource], int]:
        if get_pricing_mode() != "real":
            return super().get_normalized_resources(region)

        demo_resources, raw_count = super().get_normalized_resources(region)
        demo_by_sku = {r.instance_type: r for r in demo_resources}
        derived_prices = fetch_aws_region_prices(region)

        if not derived_prices:
            for r in demo_resources:
                r.eviction_prob_hourly = CONSERVATIVE_HOURLY_EVICTION_PROB
                r.eviction_source = "assumed"
            return demo_resources, raw_count

        resources: List[ComputeResource] = []
        for sku in AWS_SUPPORTED_SKUS:
            info = derived_prices.get(sku)
            if info:
                spot_price = float(info["spot_price"])
                resources.append(
                    ComputeResource(
                        provider=self.provider_name,
                        region=region,
                        instance_type=sku,
                        vcpu=int(info["vcpu"]),
                        ram_gb=float(info["ram_gb"]),
                        gpu_vram_gb=float(info["gpu_vram_gb"]),
                        on_demand_price=float(info["on_demand_price"]),
                        spot_price=spot_price,
                        historical_spot_prices=[spot_price, spot_price],
                        data_source="derived",
                        eviction_prob_hourly=float(info["eviction_prob_hourly"]),
                        eviction_source="aws_advisor",
                    )
                )
            elif sku in demo_by_sku:
                fallback = demo_by_sku[sku]
                fallback.eviction_prob_hourly = CONSERVATIVE_HOURLY_EVICTION_PROB
                fallback.eviction_source = "assumed"
                resources.append(fallback)
        return resources, len(AWS_SUPPORTED_SKUS)


class AzureScraper(CloudScraper):
    @property
    def provider_name(self) -> str:
        return "Azure"

    def fetch_raw_tables(self, region: str) -> List[Dict[str, Any]]:
        rng = np.random.default_rng(108 if region != "southindia" else 109)
        mult_map = {"eastus": 1.0, "centralindia": 1.07, "southindia": 1.09}
        base_mult = mult_map.get(region, 1.12)
        return [
            {
                "sku": "Standard_D8s_v5",
                "raw_specs": "8 vCPUs, 32 GB RAM, Premium SSD capable",
                "raw_on_demand": f"${0.384 * base_mult:.4f}/hr",
                "raw_spot": f"${0.119 * base_mult:.4f}/hr",
                "spot_history": list(np.round(0.119 * base_mult + rng.normal(0, 0.011, 48), 4)),
            },
            {
                "sku": "Standard_F16s_v2",
                "raw_specs": "16 vCPUs, 32 GB Memory, Compute Optimized",
                "raw_on_demand": f"${0.677 * base_mult:.4f}/hr",
                "raw_spot": f"${0.198 * base_mult:.4f}/hr",
                "spot_history": list(np.round(0.198 * base_mult + rng.normal(0, 0.019, 48), 4)),
            },
        ]

    def get_normalized_resources(self, region: str) -> Tuple[List[ComputeResource], int]:
        if get_pricing_mode() != "real":
            return super().get_normalized_resources(region)

        demo_resources, raw_count = super().get_normalized_resources(region)
        demo_by_sku = {r.instance_type: r for r in demo_resources}
        real_prices = fetch_azure_region_prices(region)

        if not real_prices:
            for r in demo_resources:
                r.eviction_prob_hourly = CONSERVATIVE_HOURLY_EVICTION_PROB
                r.eviction_source = "assumed"
            return demo_resources, raw_count

        resources: List[ComputeResource] = []
        for sku, specs in AZURE_SKU_SPECS.items():
            price_info = real_prices.get(sku)
            if price_info:
                spot_price = float(price_info["spot_price"])
                resources.append(
                    ComputeResource(
                        provider=self.provider_name,
                        region=region,
                        instance_type=sku,
                        vcpu=int(specs["vcpu"]),
                        ram_gb=float(specs["ram_gb"]),
                        gpu_vram_gb=float(specs["gpu_vram_gb"]),
                        on_demand_price=float(price_info["on_demand_price"]),
                        spot_price=spot_price,
                        historical_spot_prices=[spot_price, spot_price],
                        data_source="real",
                        eviction_prob_hourly=CONSERVATIVE_HOURLY_EVICTION_PROB,
                        eviction_source="assumed",
                    )
                )
            elif sku in demo_by_sku:
                fallback = demo_by_sku[sku]
                fallback.eviction_prob_hourly = CONSERVATIVE_HOURLY_EVICTION_PROB
                fallback.eviction_source = "assumed"
                resources.append(fallback)
        return resources, len(AZURE_SKU_SPECS)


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

    def get_normalized_resources(self, region: str) -> Tuple[List[ComputeResource], int]:
        resources, raw_count = super().get_normalized_resources(region)
        if get_pricing_mode() == "real":
            for r in resources:
                r.eviction_prob_hourly = CONSERVATIVE_HOURLY_EVICTION_PROB
                r.eviction_source = "assumed"
        return resources, raw_count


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


# ==============================================================================
# 2. ARCHIVE MANAGER (PARQUET & JSON SNAPSHOTS)
# ==============================================================================

class PricingArchiveManager:
    """Handles automated archiving of pricing snapshots and volatility logs."""

    def __init__(self, archive_dir: str = "./cloud_pricing_archive"):
        self.archive_dir = Path(archive_dir)
        self.archive_dir.mkdir(parents=True, exist_ok=True)
        self.parquet_path = self.archive_dir / "spot_history.parquet"
        self.json_path = self.archive_dir / "raw_snapshot.json"

    def save_snapshot(self, resources: List[ComputeResource]) -> Dict[str, Any]:
        timestamp = datetime.now(IST_TZ).isoformat()
        records = []
        for res in resources:
            rec = asdict(res)
            rec["timestamp"] = timestamp
            rec["region_label"] = REGION_LABELS.get(res.region, res.region)
            rec["normalized_compute_cost"] = res.normalized_compute_cost
            rec["spot_volatility"] = res.spot_volatility
            records.append(rec)

        with open(self.json_path, "w", encoding="utf-8") as f:
            json.dump(records, f, indent=2)

        df_new = pd.DataFrame(records)
        archive_format = "parquet"
        try:
            if self.parquet_path.exists():
                df_existing = pd.read_parquet(self.parquet_path)
                df_combined = pd.concat([df_existing, df_new], ignore_index=True)
            else:
                df_combined = df_new
            df_combined.to_parquet(self.parquet_path, compression="snappy", index=False)
        except ImportError:
            archive_format = "gzip-pickle-fallback"
            if self.parquet_path.exists():
                df_existing = pd.read_pickle(self.parquet_path, compression="gzip")
                df_combined = pd.concat([df_existing, df_new], ignore_index=True)
            else:
                df_combined = df_new
            df_combined.to_pickle(self.parquet_path, compression="gzip")

        json_size = os.path.getsize(self.json_path)
        parquet_size = os.path.getsize(self.parquet_path)
        compression_ratio = round(json_size / parquet_size, 2) if parquet_size > 0 else 1.0

        return {
            "timestamp": timestamp,
            "json_bytes": json_size,
            "parquet_bytes": parquet_size,
            "compression_ratio": compression_ratio,
            "archive_format": archive_format,
            "parquet_path": str(self.parquet_path),
            "json_path": str(self.json_path),
            "total_archived_rows": len(df_combined),
        }

    def read_latest_snapshot(self) -> Dict[str, Any]:
        if not self.json_path.exists():
            return {"exists": False, "records": [], "json_bytes": 0, "parquet_bytes": 0}
        with open(self.json_path, "r", encoding="utf-8") as f:
            records = json.load(f)
        json_size = os.path.getsize(self.json_path)
        parquet_size = os.path.getsize(self.parquet_path) if self.parquet_path.exists() else 0
        compression_ratio = round(json_size / parquet_size, 2) if parquet_size > 0 else 1.0
        return {
            "exists": True,
            "records": records,
            "json_bytes": json_size,
            "parquet_bytes": parquet_size,
            "compression_ratio": compression_ratio,
            "parquet_path": str(self.parquet_path),
            "json_path": str(self.json_path),
        }


# ==============================================================================
# 3. MONTE CARLO SPOT SIMULATOR & PANDAS PIVOT RANKER
# ==============================================================================

class MonteCarloOptimizer:
    """10,000-run NumPy Monte Carlo simulator & Pandas Multi-Index Pivot Ranker."""

    def __init__(self, n_simulations: int = 10_000, seed: int = 42):
        self.n_simulations = n_simulations
        self.rng = np.random.default_rng(seed)

    def simulate_sla_breach(
        self,
        spot_ratio: float,
        volatility: float,
        horizon_hours: int = 720,
        max_downtime_hours: float = 1.5,
        hourly_eviction_prob: Optional[float] = None,
    ) -> float:
        """
        Simulates 10,000 runs over a billing horizon (default 720h = 30 days).
        Uses AWS Spot Advisor / assumed hourly eviction probability when supplied,
        otherwise falls back to the demo volatility heuristic.
        """
        if spot_ratio <= 0.0:
            return 0.0

        if hourly_eviction_prob is not None:
            effective_prob = float(np.clip(hourly_eviction_prob * spot_ratio, 0.0, 0.15))
        else:
            effective_prob = float(np.clip((volatility * 0.45) * spot_ratio, 0.0001, 0.15))

        evictions = self.rng.binomial(n=horizon_hours, p=effective_prob, size=self.n_simulations)
        downtime_hours = evictions * (0.25 * spot_ratio)
        breaches = np.sum(downtime_hours > max_downtime_hours)
        return round(float((breaches / self.n_simulations) * 100.0), 2)

    def recommend_optimal_mix(
        self,
        resources: List[ComputeResource],
        target_vcpus: int,
        target_ram_gb: float,
        max_sla_breach_pct: float = 1.0,
        max_downtime_hours: float = 1.5,
        usd_to_inr: float = DEFAULT_USD_TO_INR,
    ) -> Tuple[pd.DataFrame, Dict[str, Any], List[Dict[str, Any]]]:
        rows: List[Dict[str, Any]] = []
        for res in resources:
            instances_needed = max(
                int(np.ceil(target_vcpus / res.vcpu)),
                int(np.ceil(target_ram_gb / res.ram_gb)),
            )
            pure_od_hourly = instances_needed * res.on_demand_price

            best_mix = None
            for spot_pct in range(100, -1, -10):
                spot_ratio = spot_pct / 100.0
                spot_count = int(np.round(instances_needed * spot_ratio))
                od_count = instances_needed - spot_count
                actual_spot_ratio = spot_count / instances_needed

                breach_prob = self.simulate_sla_breach(
                    spot_ratio=actual_spot_ratio,
                    volatility=res.spot_volatility,
                    max_downtime_hours=max_downtime_hours,
                    hourly_eviction_prob=res.eviction_prob_hourly,
                )

                if breach_prob <= max_sla_breach_pct:
                    mixed_hourly = (spot_count * res.spot_price) + (od_count * res.on_demand_price)
                    cost_reduction = ((pure_od_hourly - mixed_hourly) / pure_od_hourly) * 100.0
                    best_mix = {
                        "Provider": res.provider,
                        "Region": res.region,
                        "Region_Label": REGION_LABELS.get(res.region, res.region),
                        "Instance_Type": res.instance_type,
                        "vCPU_Per_Node": res.vcpu,
                        "RAM_Per_Node_GB": res.ram_gb,
                        "GPU_VRAM_GB": res.gpu_vram_gb,
                        "Total_Nodes": instances_needed,
                        "Spot_Nodes": spot_count,
                        "OD_Nodes": od_count,
                        "Spot_Price($)": res.spot_price,
                        "Spot_Price(INR)": round(res.spot_price * usd_to_inr, 4),
                        "OD_Price($)": res.on_demand_price,
                        "OD_Price(INR)": round(res.on_demand_price * usd_to_inr, 4),
                        "Pure_OD_Hourly($)": round(pure_od_hourly, 4),
                        "Pure_OD_Hourly(INR)": round(pure_od_hourly * usd_to_inr, 2),
                        "Optimized_Hourly($)": round(mixed_hourly, 4),
                        "Optimized_Hourly(INR)": round(mixed_hourly * usd_to_inr, 2),
                        "Pure_OD_Monthly(INR)": round(pure_od_hourly * 720 * usd_to_inr, 2),
                        "Monthly_Optimized(INR)": round(mixed_hourly * 720 * usd_to_inr, 2),
                        "Monthly_Savings($)": round((pure_od_hourly - mixed_hourly) * 720, 2),
                        "Monthly_Savings(INR)": round((pure_od_hourly - mixed_hourly) * 720 * usd_to_inr, 2),
                        "Annual_Savings(INR)": round((pure_od_hourly - mixed_hourly) * 720 * 12 * usd_to_inr, 2),
                        "Cost_Reduction(%)": round(cost_reduction, 2),
                        "Norm_Compute_Cost($)": res.normalized_compute_cost,
                        "Norm_Compute_Cost(INR)": round(res.normalized_compute_cost * usd_to_inr, 4),
                        "Spot_Volatility": res.spot_volatility,
                        "SLA_Breach_Prob(%)": breach_prob,
                        "data_source": res.data_source,
                        "eviction_source": res.eviction_source,
                    }
                    break

            if best_mix:
                rows.append(best_mix)

        df = pd.DataFrame(rows)
        if df.empty:
            return df, {}, []

        pivot_df = df.pivot_table(
            index=["Provider", "Region", "Instance_Type"],
            values=[
                "Total_Nodes",
                "Spot_Nodes",
                "OD_Nodes",
                "Pure_OD_Hourly($)",
                "Optimized_Hourly($)",
                "Cost_Reduction(%)",
                "Norm_Compute_Cost($)",
                "Spot_Volatility",
                "SLA_Breach_Prob(%)",
            ],
        ).sort_values(by="Optimized_Hourly($)", ascending=True)

        ranked_records = df.sort_values(by="Optimized_Hourly($)", ascending=True).to_dict(orient="records")
        top_choice = ranked_records[0]
        return pivot_df, top_choice, ranked_records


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
        self._last_azure_poll_ts = 0.0
        self._last_mode = "demo"
        self._entries: Dict[str, Dict[str, Any]] = {}
        self._initialize_catalog()

    @staticmethod
    def _sku_key(provider: str, region: str, instance_type: str) -> str:
        return f"{provider.lower()}::{region}::{instance_type}"

    def _initialize_catalog(self) -> None:
        for prov, regions in GLOBAL_PROVIDER_REGIONS.items():
            scraper = CloudScraperFactory.create_scraper(prov)
            for reg in regions:
                resources, _ = super(type(scraper), scraper).get_normalized_resources(reg)
                for res in resources:
                    key = self._sku_key(res.provider, res.region, res.instance_type)
                    history = list(res.historical_spot_prices) or [res.spot_price]
                    self._entries[key] = {
                        "resource": res,
                        "base_spot": res.spot_price,
                        "demo_od": res.on_demand_price,
                        "demo_spot": res.spot_price,
                        "demo_history": history[-48:],
                        "prev_spot": res.spot_price,
                        "prev_volatility": res.spot_volatility,
                        "history": history[-48:],
                    }

    def _refresh_azure_if_due(self, force: bool = False) -> None:
        mode = get_pricing_mode()
        if mode != "real":
            if self._last_mode == "real":
                with self._lock:
                    for entry in self._entries.values():
                        res: ComputeResource = entry["resource"]
                        if res.provider == "Azure":
                            res.on_demand_price = float(entry["demo_od"])
                            res.spot_price = float(entry["demo_spot"])
                            res.historical_spot_prices = list(entry["demo_history"])
                            entry["history"] = list(entry["demo_history"])
                            entry["base_spot"] = float(entry["demo_spot"])
                            entry["prev_spot"] = float(entry["demo_spot"])
                        res.data_source = "demo"
                        res.eviction_prob_hourly = None
                        res.eviction_source = "assumed"
                    self._last_azure_poll_ts = 0.0
            self._last_mode = "demo"
            return

        self._last_mode = "real"
        poll_interval = get_live_azure_poll_interval_sec()
        now = time.monotonic()
        with self._lock:
            due = force or self._last_azure_poll_ts == 0.0 or (now - self._last_azure_poll_ts) >= poll_interval
        if not due:
            return

        force_http = self._last_azure_poll_ts > 0.0
        azure_by_region: Dict[str, Optional[Dict[str, Dict[str, float]]]] = {}
        for reg in GLOBAL_PROVIDER_REGIONS.get("azure", []):
            azure_by_region[reg] = fetch_azure_region_prices(
                reg, ttl_sec=poll_interval, force_refresh=force_http
            )

        with self._lock:
            self._last_azure_poll_ts = time.monotonic()
            for entry in self._entries.values():
                res = entry["resource"]
                if res.provider != "Azure":
                    res.data_source = "demo"
                    res.eviction_source = "assumed"
                    continue
                reg_prices = azure_by_region.get(res.region)
                sku_info = reg_prices.get(res.instance_type) if reg_prices else None
                if sku_info:
                    real_od = float(sku_info["on_demand_price"])
                    real_spot = float(sku_info["spot_price"])
                    if res.data_source != "real":
                        entry["history"] = [real_spot, real_spot]
                        entry["prev_spot"] = real_spot
                        entry["prev_volatility"] = 0.0
                    else:
                        entry["prev_spot"] = float(res.spot_price)
                        entry["prev_volatility"] = res.spot_volatility
                        entry["history"] = (entry["history"] + [real_spot])[-48:]
                    entry["base_spot"] = real_spot
                    res.on_demand_price = real_od
                    res.spot_price = real_spot
                    res.historical_spot_prices = list(entry["history"])
                    res.data_source = "real"
                    res.eviction_prob_hourly = CONSERVATIVE_HOURLY_EVICTION_PROB
                    res.eviction_source = "assumed"
                else:
                    res.on_demand_price = float(entry["demo_od"])
                    res.spot_price = float(entry["demo_spot"])
                    res.data_source = "demo"
                    res.eviction_prob_hourly = CONSERVATIVE_HOURLY_EVICTION_PROB
                    res.eviction_source = "assumed"

    def _compute_entry_payload(self, entry: Dict[str, Any], usd_to_inr: float = DEFAULT_USD_TO_INR) -> Dict[str, Any]:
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

        if res.eviction_prob_hourly is not None:
            eviction_prob_pct = round(res.eviction_prob_hourly * 100.0, 4)
        else:
            eviction_prob_pct = round(float(np.clip(vol * 45.0, 0.05, 15.0)), 2)
        return {
            "provider": res.provider,
            "region": res.region,
            "region_label": REGION_LABELS.get(res.region, res.region),
            "instance_type": res.instance_type,
            "vcpu": res.vcpu,
            "ram_gb": res.ram_gb,
            "on_demand_price": res.on_demand_price,
            "on_demand_price_inr": round(res.on_demand_price * usd_to_inr, 4),
            "spot_price": curr_spot,
            "spot_price_inr": round(curr_spot * usd_to_inr, 4),
            "prev_spot_price": prev_spot,
            "prev_spot_price_inr": round(prev_spot * usd_to_inr, 4),
            "delta_pct": delta_pct,
            "normalized_compute_cost": res.normalized_compute_cost,
            "normalized_compute_cost_inr": round(res.normalized_compute_cost * usd_to_inr, 4),
            "spot_volatility": vol,
            "volatility_trend": trend,
            "risk_level": risk,
            "eviction_prob_hourly_pct": eviction_prob_pct,
            "history": list(entry["history"]),
            "data_source": res.data_source,
            "eviction_source": res.eviction_source,
        }

    def advance_tick(self, shock_multiplier: float = 1.0) -> int:
        """Advance all tracked SKUs by one stochastic market tick (or Azure poll in real mode)."""
        self._refresh_azure_if_due()
        with self._lock:
            self._tick_count += 1
            for entry in self._entries.values():
                res: ComputeResource = entry["resource"]
                if res.provider == "Azure" and res.data_source == "real":
                    continue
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
                res.data_source = "demo"
            return self._tick_count

    def snapshot(
        self,
        providers: Optional[List[str]] = None,
        region_scope: str = "india",
        advance: bool = True,
        shock_multiplier: float = 1.0,
        usd_to_inr: Optional[float] = None,
    ) -> Dict[str, Any]:
        if advance:
            self.advance_tick(shock_multiplier=shock_multiplier)
        else:
            self._refresh_azure_if_due()

        resolved_fx = usd_to_inr if usd_to_inr is not None else fetch_usd_to_inr()[0]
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
                items.append(self._compute_entry_payload(entry, usd_to_inr=resolved_fx))

            items.sort(key=lambda x: x["normalized_compute_cost"])
            avg_vol = round(float(np.mean([i["spot_volatility"] for i in items])), 5) if items else 0.0
            lowest = min(items, key=lambda x: x["spot_volatility"]) if items else None
            highest = max(items, key=lambda x: x["spot_volatility"]) if items else None

            return {
                "tick_count": self._tick_count,
                "updated_at_ist": datetime.now(IST_TZ).isoformat(),
                "region_scope": region_scope,
                "usd_to_inr": resolved_fx,
                "data_source": summarize_data_source(i["data_source"] for i in items),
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
                            data_source=res.data_source,
                            eviction_prob_hourly=res.eviction_prob_hourly,
                            eviction_source=res.eviction_source,
                        )
                    )
            return copied


LIVE_VOLATILITY_FEED = LiveVolatilityFeed()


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
    usd_to_inr: Optional[float] = None,
    use_live_feed: bool = False,
    min_gpu_vram_gb: float = 0.0,
    include_gst: bool = False,
    discount_pct: float = 0.0,
) -> Dict[str, Any]:
    """Execute the full scrape -> normalize -> archive -> Monte Carlo optimization pipeline."""
    resolved_fx = usd_to_inr if usd_to_inr is not None else fetch_usd_to_inr()[0]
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
                    data_source=r.data_source,
                    eviction_prob_hourly=r.eviction_prob_hourly,
                    eviction_source=r.eviction_source,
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
        usd_to_inr=resolved_fx,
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
            "on_demand_price_inr": round(r.on_demand_price * resolved_fx, 4),
            "spot_price": r.spot_price,
            "spot_price_inr": round(r.spot_price * resolved_fx, 4),
            "normalized_compute_cost": r.normalized_compute_cost,
            "normalized_compute_cost_inr": round(r.normalized_compute_cost * resolved_fx, 4),
            "spot_volatility": r.spot_volatility,
            "historical_spot_prices": r.historical_spot_prices,
            "historical_spot_prices_inr": [round(p * resolved_fx, 4) for p in r.historical_spot_prices],
            "data_source": r.data_source,
            "eviction_source": r.eviction_source,
        }
        for r in candidate_resources
    ]

    top_data_source = summarize_data_source(r.data_source for r in candidate_resources)

    return {
        "data_source": top_data_source,
        "workload": {
            "providers": selected_providers,
            "vcpus": target_vcpus,
            "ram_gb": target_ram_gb,
            "max_sla_breach_pct": max_sla_breach_pct,
            "downtime_limit_hours": downtime_limit_hours,
            "n_simulations": n_simulations,
            "region_scope": region_scope,
            "usd_to_inr": resolved_fx,
            "min_gpu_vram_gb": min_gpu_vram_gb,
            "include_gst": include_gst,
            "discount_pct": discount_pct,
            "pricing_mode": get_pricing_mode(),
        },
        "metrics": {
            "total_cost_reduction_pct": top_rec.get("Cost_Reduction(%)", 0.0) if top_rec else 0.0,
            "normalized_compute_cost": top_rec.get("Norm_Compute_Cost($)", 0.0) if top_rec else 0.0,
            "normalized_compute_cost_inr": top_rec.get("Norm_Compute_Cost(INR)", 0.0) if top_rec else 0.0,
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
