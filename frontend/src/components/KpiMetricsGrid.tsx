import type { CurrencyCode, OptimizeMetrics, StorageStats } from "../types";
import { formatMoney } from "../utils/formatCurrency";

interface KpiMetricsGridProps {
  metrics: OptimizeMetrics;
  storageStats: StorageStats;
  currency: CurrencyCode;
  usdToInr: number;
  maxSlaBreach: number;
}

export function KpiMetricsGrid({
  metrics,
  storageStats,
  currency,
  usdToInr,
  maxSlaBreach,
}: KpiMetricsGridProps) {
  return (
    <section aria-labelledby="core-metrics-heading">
      <h2 id="core-metrics-heading" className="visually-hidden">
        6 Core Evaluation Metrics
      </h2>
      <div className="kpi-grid">
        <article className="panel kpi-card">
          <div className="kpi-top-row">
            <span className="kpi-label">1. Total Cost Reduction</span>
            <span className="kpi-badge">40–70% Target</span>
          </div>
          <span className="kpi-value">{metrics.total_cost_reduction_pct.toFixed(2)}%</span>
          <span className="kpi-sub">Blended savings vs 100% On-Demand</span>
        </article>

        <article className="panel kpi-card">
          <div className="kpi-top-row">
            <span className="kpi-label">2. Normalized Compute Cost</span>
            <span className="kpi-badge">{currency}/unit</span>
          </div>
          <span className="kpi-value">
            {formatMoney(
              metrics.normalized_compute_cost,
              currency,
              usdToInr,
              currency === "INR" ? 3 : 5
            )}
          </span>
          <span className="kpi-sub">Per (vCPU + 0.25·RAM) capacity unit/hr</span>
        </article>

        <article className="panel kpi-card">
          <div className="kpi-top-row">
            <span className="kpi-label">3. Spot Interruption Vol.</span>
            <span className="kpi-badge">48h StdDev</span>
          </div>
          <span className="kpi-value">{metrics.spot_volatility.toFixed(5)}</span>
          <span className="kpi-sub">Hourly Spot price delta volatility (σ)</span>
        </article>

        <article className="panel kpi-card">
          <div className="kpi-top-row">
            <span className="kpi-label">4. SLA Breach Probability</span>
            <span className="kpi-badge">10,000 Runs</span>
          </div>
          <span className="kpi-value">{metrics.sla_breach_prob_pct.toFixed(2)}%</span>
          <span className="kpi-sub">Cap: ≤ {maxSlaBreach.toFixed(1)}% / 30d window</span>
        </article>

        <article className="panel kpi-card">
          <div className="kpi-top-row">
            <span className="kpi-label">5. Schema Normalization</span>
            <span className="kpi-badge">Regex ETL</span>
          </div>
          <span className="kpi-value">{metrics.schema_normalization_rate_pct.toFixed(1)}%</span>
          <span className="kpi-sub">
            {metrics.parsed_skus}/{metrics.total_raw_skus} SKUs parsed cleanly
          </span>
        </article>

        <article className="panel kpi-card">
          <div className="kpi-top-row">
            <span className="kpi-label">6. Archive Compression</span>
            <span className="kpi-badge">
              {storageStats.archive_format === "skipped" ? "Stateless" : "Snappy Parquet"}
            </span>
          </div>
          <span className="kpi-value">{metrics.storage_compression_ratio.toFixed(2)}x</span>
          <span className="kpi-sub">
            {storageStats.archive_format === "skipped"
              ? "Web mode skips disk snapshots"
              : `JSON ${storageStats.json_bytes}B → Parquet ${storageStats.parquet_bytes}B`}
          </span>
        </article>
      </div>
    </section>
  );
}
