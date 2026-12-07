import type { CurrencyCode, RankedConfiguration } from "../types";
import { formatCompactMoney, formatMoney } from "../utils/formatCurrency";

interface HeroRecommendationProps {
  top: RankedConfiguration;
  currency: CurrencyCode;
  usdToInr: number;
}

export function HeroRecommendation({ top, currency, usdToInr }: HeroRecommendationProps) {
  const spotSharePct = top.Total_Nodes > 0 ? (top.Spot_Nodes / top.Total_Nodes) * 100 : 0;
  const monthlyOptimizedUsd = top["Optimized_Hourly($)"] * 720;
  const annualSavingsUsd = top["Monthly_Savings($)"] * 12;

  return (
    <section className="panel hero-card" aria-labelledby="optimal-mix-heading">
      <div className="hero-grid">
        <div>
          <p className="hero-kicker">Recommended Optimal Cluster Mix</p>
          <h2 id="optimal-mix-heading" className="hero-title">
            {top.Provider} · {top.Region_Label} — {top.Instance_Type}
          </h2>
          <div className="spec-chips">
            <span className="spec-chip">{top.vCPU_Per_Node} vCPU / node</span>
            <span className="spec-chip">{top.RAM_Per_Node_GB} GB RAM / node</span>
            <span className="spec-chip">
              Spot {formatMoney(top["Spot_Price($)"], currency, usdToInr, 2)}/hr
            </span>
            <span className="spec-chip">
              On-Demand {formatMoney(top["OD_Price($)"], currency, usdToInr, 2)}/hr
            </span>
          </div>
        </div>

        <div className="hero-financials">
          <div className="hero-price">
            {formatMoney(top["Optimized_Hourly($)"], currency, usdToInr, 2)}/hr
          </div>
          <div className="hero-subprice">
            30-day spend {formatCompactMoney(monthlyOptimizedUsd, currency, usdToInr)} vs{" "}
            {formatCompactMoney(top["Pure_OD_Hourly($)"] * 720, currency, usdToInr)} pure On-Demand
          </div>
          <div className="savings-summary-row">
            <span className="savings-pill">
              Saves {formatCompactMoney(top["Monthly_Savings($)"], currency, usdToInr)}/mo
            </span>
            <span>·</span>
            <span>{formatCompactMoney(annualSavingsUsd, currency, usdToInr)}/yr projected</span>
          </div>
        </div>
      </div>

      <div className="topology-bar-wrap">
        <div className="topology-labels">
          <span>
            Cluster Topology: {top.Spot_Nodes} Spot + {top.OD_Nodes} On-Demand ({top.Total_Nodes}{" "}
            total nodes)
          </span>
          <span>{spotSharePct.toFixed(0)}% Spot Allocation</span>
        </div>
        <div
          className="topology-track"
          role="img"
          aria-label={`${top.Spot_Nodes} Spot nodes and ${top.OD_Nodes} On-Demand nodes`}
        >
          <div className="topology-spot" style={{ width: `${spotSharePct}%` }} />
          <div className="topology-od" style={{ width: `${100 - spotSharePct}%` }} />
        </div>
      </div>
    </section>
  );
}
