"""Factory pattern dispatcher and provider scrapers for multi-cloud spot pricing."""

from abc import ABC, abstractmethod
from typing import Any, Dict, List, Tuple

import numpy as np

from .spec_normalizer import ComputeResource, SpecExtractor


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
