"""Unified compute resource model, region metadata, and regex spec normalizer."""

import re
from dataclasses import dataclass
from datetime import timedelta, timezone
from typing import Any, Dict, List, Optional

import numpy as np

IST_TZ = timezone(timedelta(hours=5, minutes=30))
DEFAULT_USD_TO_INR = 84.50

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
