import type {
  CurrencyCode,
  LiveVolatilitySnapshot,
  OptimizeResponse,
  RankedConfiguration,
} from "../types";
import { formatCompactMoney, formatMoney } from "../utils/formatCurrency";

interface ClusterOverviewRowProps {
  data: OptimizeResponse;
  top: RankedConfiguration;
  currency: CurrencyCode;
  usdToInr: number;
  liveSnapshot: LiveVolatilitySnapshot | null;
  isStarred: boolean;
  onToggleStar: (row: RankedConfiguration) => void;
  onCopyConfig: (row: RankedConfiguration) => void;
}

interface DonutSegment {
  label: string;
  pct: number;
  color: string;
}

function DonutRingCard({
  title,
  subtitle,
  centerValue,
  centerLabel,
  segments,
}: {
  title: string;
  subtitle: string;
  centerValue: string;
  centerLabel: string;
  segments: DonutSegment[];
}) {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <article className="panel donut-card">
      <div className="donut-card-head">
        <h3>{title}</h3>
        <span className="donut-sub">{subtitle}</span>
      </div>

      <div className="donut-svg-wrap">
        <svg viewBox="0 0 140 140" className="donut-svg" role="img" aria-label={`${title}: ${centerValue} ${centerLabel}`}>
          <circle
            cx="70"
            cy="70"
            r={radius + 9}
            fill="none"
            stroke="var(--border)"
            strokeWidth="1.5"
            strokeDasharray="2 5"
          />
          <circle
            cx="70"
            cy="70"
            r={radius}
            fill="none"
            stroke="var(--border)"
            strokeWidth="10"
          />
          {segments.map((seg) => {
            const clamped = Math.max(0, Math.min(100, seg.pct));
            const dash = (clamped / 100) * circumference;
            const gap = circumference - dash;
            const currentOffset = offset;
            offset += dash;
            if (clamped <= 0.1) return null;
            return (
              <circle
                key={seg.label}
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={`${Math.max(0, dash - 3)} ${gap + 3}`}
                strokeDashoffset={-currentOffset}
                transform="rotate(-90 70 70)"
              />
            );
          })}
        </svg>
        <div className="donut-center">
          <strong className="donut-center-val">{centerValue}</strong>
          <span className="donut-center-lbl">{centerLabel}</span>
        </div>
      </div>

      <ul className="donut-legend">
        {segments.map((seg) => (
          <li key={seg.label} className="donut-legend-row">
            <span className="donut-legend-left">
              <span className="donut-dot" style={{ backgroundColor: seg.color }} aria-hidden="true" />
              <span>{seg.label}</span>
            </span>
            <span className="donut-legend-pct">{seg.pct.toFixed(1)}%</span>
          </li>
        ))}
      </ul>
    </article>
  );
}

export function ClusterOverviewRow({
  data,
  top,
  currency,
  usdToInr,
  liveSnapshot,
  isStarred,
  onToggleStar,
  onCopyConfig,
}: ClusterOverviewRowProps) {
  const spotSharePct = top.Total_Nodes > 0 ? (top.Spot_Nodes / top.Total_Nodes) * 100 : 0;
  const odSharePct = Math.max(0, 100 - spotSharePct);

  const allocSegments: DonutSegment[] = [
    { label: `Spot (${top.Spot_Nodes} nodes)`, pct: spotSharePct, color: "#16c784" },
    { label: `On-Demand (${top.OD_Nodes} nodes)`, pct: odSharePct, color: "#ea3943" },
  ];

  // Volatility distribution across live telemetry (or ranked rows fallback)
  const volItems = liveSnapshot?.items ?? [];
  const totalVol = volItems.length || data.resources.length || 1;
  const lowCount =
    volItems.length > 0
      ? volItems.filter((i) => i.risk_level === "Low").length
      : data.resources.filter((r) => r.spot_volatility < 0.03).length;
  const modCount =
    volItems.length > 0
      ? volItems.filter((i) => i.risk_level === "Moderate").length
      : data.resources.filter((r) => r.spot_volatility >= 0.03 && r.spot_volatility < 0.06).length;
  const elevCount = Math.max(0, totalVol - lowCount - modCount);

  const lowPct = (lowCount / totalVol) * 100;
  const modPct = (modCount / totalVol) * 100;
  const elevPct = (elevCount / totalVol) * 100;

  const riskSegments: DonutSegment[] = [
    { label: "Low Risk", pct: lowPct, color: "#16c784" },
    { label: "Moderate", pct: modPct, color: "#f59e0b" },
    { label: "Elevated", pct: elevPct, color: "#ea3943" },
  ];

  // Provider share among SLA-compliant ranked configurations
  const totalConfigs = data.ranked_configurations.length || 1;
  const awsCount = data.ranked_configurations.filter((c) => c.Provider.toUpperCase() === "AWS").length;
  const azureCount = data.ranked_configurations.filter((c) => c.Provider.toUpperCase() === "AZURE").length;
  const gcpCount = data.ranked_configurations.filter((c) => c.Provider.toUpperCase() === "GCP").length;

  const providerSegments: DonutSegment[] = [
    { label: "AWS", pct: (awsCount / totalConfigs) * 100, color: "#f59e0b" },
    { label: "Azure", pct: (azureCount / totalConfigs) * 100, color: "#38bdf8" },
    { label: "GCP", pct: (gcpCount / totalConfigs) * 100, color: "#16c784" },
  ];
  const dominantProvider = [...providerSegments].sort((a, b) => b.pct - a.pct)[0];

  const monthlyOptimizedUsd = top["Optimized_Hourly($)"] * 720;

  return (
    <section className="overview-4col" aria-label="Cluster summary and telemetry rings">
      <article className="panel summary-kv-card">
        <div className="summary-kv-head">
          <div>
            <h3>Summary</h3>
            <span className="summary-kv-sku">
              {top.Provider} · {top.Instance_Type}
            </span>
          </div>
          <div className="summary-head-actions">
            <button
              type="button"
              className={`icon-action-btn ${isStarred ? "is-starred" : ""}`}
              title={isStarred ? "Remove from Watchlist" : "Add to Watchlist"}
              aria-label={isStarred ? "Remove from Watchlist" : "Add to Watchlist"}
              onClick={() => onToggleStar(top)}
            >
              <svg viewBox="0 0 20 20" width="15" height="15" fill={isStarred ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path d="M10 2.5l2.3 4.7 5.2.7-3.7 3.7.9 5.2L10 14.3l-4.7 2.5.9-5.2-3.7-3.7 5.2-.7z" />
              </svg>
            </button>
            <button
              type="button"
              className="icon-action-btn"
              title="Copy optimal mix config"
              aria-label="Copy optimal mix config"
              onClick={() => onCopyConfig(top)}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <rect x="5" y="5" width="8.5" height="8.5" rx="1.5" />
                <path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" />
              </svg>
            </button>
          </div>
        </div>

        <dl className="summary-kv-list">
          <div className="summary-kv-row">
            <dt>Region</dt>
            <dd>{top.Region_Label}</dd>
          </div>
          <div className="summary-kv-row">
            <dt>Blended Hourly</dt>
            <dd className="val-amber">{formatMoney(top["Optimized_Hourly($)"], currency, usdToInr, 2)}/hr</dd>
          </div>
          <div className="summary-kv-row">
            <dt>30-Day Spend</dt>
            <dd>{formatCompactMoney(monthlyOptimizedUsd, currency, usdToInr)}</dd>
          </div>
          <div className="summary-kv-row">
            <dt>Monthly Savings</dt>
            <dd className="val-green">+{formatCompactMoney(top["Monthly_Savings($)"], currency, usdToInr)}</dd>
          </div>
          <div className="summary-kv-row">
            <dt>Total Reduction</dt>
            <dd className="val-green">-{top["Cost_Reduction(%)"].toFixed(2)}%</dd>
          </div>
          <div className="summary-kv-row">
            <dt>Spot Volatility</dt>
            <dd className={top.Spot_Volatility > 0.05 ? "val-rose" : "val-green"}>
              {top.Spot_Volatility.toFixed(5)}
            </dd>
          </div>
          <div className="summary-kv-row">
            <dt>SLA Breach Prob</dt>
            <dd>{top["SLA_Breach_Prob(%)"].toFixed(2)}%</dd>
          </div>
          <div className="summary-kv-row">
            <dt>Norm. Compute</dt>
            <dd>
              {formatMoney(
                data.metrics.normalized_compute_cost,
                currency,
                usdToInr,
                currency === "INR" ? 3 : 5
              )}
            </dd>
          </div>
          <div className="summary-kv-row">
            <dt>Schema ETL</dt>
            <dd>{data.metrics.schema_normalization_rate_pct.toFixed(1)}%</dd>
          </div>
          <div className="summary-kv-row">
            <dt>Parquet Ratio</dt>
            <dd>{data.metrics.storage_compression_ratio.toFixed(2)}x</dd>
          </div>
        </dl>
      </article>

      <DonutRingCard
        title="Cluster topology split"
        subtitle={`${top.Total_Nodes} total nodes`}
        centerValue={`${spotSharePct.toFixed(0)}%`}
        centerLabel="Spot Mix"
        segments={allocSegments}
      />

      <DonutRingCard
        title="Spot volatility profile"
        subtitle={`${totalVol} active SKUs`}
        centerValue={`${lowPct.toFixed(0)}%`}
        centerLabel="Low Risk"
        segments={riskSegments}
      />

      <DonutRingCard
        title="SLA-compliant mix share"
        subtitle={`${totalConfigs} ranked options`}
        centerValue={`${dominantProvider.pct.toFixed(0)}%`}
        centerLabel={dominantProvider.label}
        segments={providerSegments}
      />
    </section>
  );
}
