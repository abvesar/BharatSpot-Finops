"""10,000-run NumPy Monte Carlo SLA simulator and Pandas multi-index pivot ranker."""

from typing import Any, Dict, List, Tuple

import numpy as np
import pandas as pd

from .scraping.spec_normalizer import REGION_LABELS, ComputeResource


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
    ) -> float:
        """
        Simulates 10,000 runs over a billing horizon (default 720h = 30 days).
        Higher spot ratio & spot price volatility increase eviction probability.
        """
        if spot_ratio <= 0.0:
            return 0.0

        hourly_eviction_prob = np.clip((volatility * 0.45) * spot_ratio, 0.0001, 0.15)
        evictions = self.rng.binomial(n=horizon_hours, p=hourly_eviction_prob, size=self.n_simulations)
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
                        "OD_Price($)": res.on_demand_price,
                        "Pure_OD_Hourly($)": round(pure_od_hourly, 4),
                        "Optimized_Hourly($)": round(mixed_hourly, 4),
                        "Monthly_Savings($)": round((pure_od_hourly - mixed_hourly) * 720, 2),
                        "Cost_Reduction(%)": round(cost_reduction, 2),
                        "Norm_Compute_Cost($)": res.normalized_compute_cost,
                        "Spot_Volatility": res.spot_volatility,
                        "SLA_Breach_Prob(%)": breach_prob,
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
