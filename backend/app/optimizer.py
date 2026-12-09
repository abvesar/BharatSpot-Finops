"""
Core Cloud Instance Pricing & Spot-Interruption Cost Optimizer pipeline.
Orchestrates the scraping package and Monte Carlo SLA optimization engine.
"""

from datetime import datetime
from typing import Any, Dict, List, Optional

from .archive_manager import PricingArchiveManager
from .monte_carlo import MonteCarloOptimizer
from .scraping import (
    DEFAULT_PROVIDER_REGIONS,
    DEFAULT_USD_TO_INR,
    GLOBAL_PROVIDER_REGIONS,
    INDIA_PROVIDER_REGIONS,
    IST_TZ,
    LIVE_VOLATILITY_FEED,
    REGION_LABELS,
    AWSScraper,
    AzureScraper,
    CloudScraper,
    CloudScraperFactory,
    ComputeResource,
    GCPScraper,
    LiveVolatilityFeed,
    PriceScrapeScheduler,
    SpecExtractor,
)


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
