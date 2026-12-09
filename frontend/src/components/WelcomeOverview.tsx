import { useState } from "react";
import type {
  CurrencyCode,
  LiveVolatilitySnapshot,
  NavSection,
  OptimizeResponse,
  RankedConfiguration,
  ResourceSeries,
} from "../types";
import { formatCompactMoney, formatMoney } from "../utils/formatCurrency";
import { CostComparisonBars } from "./CostComparisonBars";

interface WelcomeOverviewProps {
  data: OptimizeResponse;
  top: RankedConfiguration;
  liveSnapshot: LiveVolatilitySnapshot | null;
  currency: CurrencyCode;
  usdToInr: number;
  vcpus: number;
  ramGb: number;
  maxSlaBreach: number;
  regionScope: "india" | "all";
  loading: boolean;
  onNavigateTab: (tab: NavSection | "optimize") => void;
  onRunOptimize: () => void;
  onOpenMethodology: () => void;
}

function MiniCurve({
  values,
  color,
  gradId,
  height = 56,
}: {
  values: number[];
  color: string;
  gradId: string;
  height?: number;
}) {
  const pts = values.length >= 2 ? values.slice(-24) : [1, 1.02, 0.99, 1.01];
  const w = 240;
  const h = height;
  const pad = 4;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 0.001;

  const coords = pts.map((v, idx) => ({
    x: pad + (idx / Math.max(1, pts.length - 1)) * (w - pad * 2),
    y: h - pad - ((v - min) / span) * (h - pad * 2),
  }));
  const line = coords
    .map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");
  const area = `${line} L${coords[coords.length - 1].x.toFixed(1)},${h} L${coords[0].x.toFixed(1)},${h} Z`;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="welcome-mini-curve" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradId})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function MainWelcomeAreaChart({
  resources,
  rankedConfigs,
  currency,
  usdToInr,
  selectedCandidateIdx,
}: {
  resources: ResourceSeries[];
  rankedConfigs: RankedConfiguration[];
  currency: CurrencyCode;
  usdToInr: number;
  selectedCandidateIdx: number;
}) {
  const [subTab, setSubTab] = useState<"charts" | "markets" | "data">("charts");
  const [windowHours, setWindowHours] = useState<12 | 24 | 48>(48);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const candidates = [...resources]
    .filter((r) => r.historical_spot_prices.length >= 2)
    .sort((a, b) => a.normalized_compute_cost - b.normalized_compute_cost)
    .slice(0, 4);

  const safeIdx = Math.min(selectedCandidateIdx, Math.max(0, candidates.length - 1));
  const primary = candidates[safeIdx];
  const fullPts = primary?.historical_spot_prices ?? [];
  const activePts = fullPts.slice(-Math.min(fullPts.length, windowHours));

  const width = 760;
  const height = 278;
  const padLeft = 64;
  const padRight = 64;
  const padTop = 22;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const minP = activePts.length > 0 ? Math.min(...activePts) : 0;
  const maxP = activePts.length > 0 ? Math.max(...activePts) : 1;
  const span = maxP - minP || 0.01;
  const yTicks = [0, 0.2, 0.4, 0.6, 0.8, 1].map((r) => minP + span * r);

  const coords = activePts.map((p, idx) => ({
    x: padLeft + (idx / Math.max(1, activePts.length - 1)) * plotW,
    y: padTop + plotH - ((p - minP) / span) * plotH,
    price: p,
    hoursAgo: activePts.length - 1 - idx,
  }));

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");
  const baselineY = padTop + plotH;
  const areaPath =
    coords.length > 0
      ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${baselineY} L${coords[0].x.toFixed(1)},${baselineY} Z`
      : "";

  const inspectedIdx =
    hoverIdx !== null ? Math.max(0, Math.min(coords.length - 1, hoverIdx)) : Math.floor(coords.length * 0.65);
  const inspectedPt = coords[inspectedIdx];

  return (
    <section className="panel welcome-chart-card" aria-label="Spot price analytics">
      <div className="welcome-chart-head">
        <div className="welcome-subtabs" role="tablist" aria-label="Welcome chart views">
          {(
            [
              { id: "charts", label: "CHARTS" },
              { id: "markets", label: "MARKETS" },
              { id: "data", label: "DATA" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={subTab === tab.id}
              className="welcome-subtab-btn"
              onClick={() => setSubTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {subTab === "charts" && (
          <div className="welcome-tf-group" role="group" aria-label="Timeframe">
            {([12, 24, 48] as const).map((hrs) => (
              <button
                key={hrs}
                type="button"
                aria-pressed={windowHours === hrs}
                className={`welcome-tf-btn ${windowHours === hrs ? "is-active" : ""}`}
                onClick={() => {
                  setWindowHours(hrs);
                  setHoverIdx(null);
                }}
              >
                {hrs}H
              </button>
            ))}
          </div>
        )}
      </div>

      {subTab === "markets" ? (
        <div className="welcome-tab-body">
          <CostComparisonBars
            configs={rankedConfigs}
            currency={currency}
            usdToInr={usdToInr}
            embedded
          />
        </div>
      ) : subTab === "data" ? (
        <div className="welcome-tab-body">
          <div className="welcome-mini-data-grid">
            {rankedConfigs.slice(0, 6).map((cfg) => (
              <div
                key={`${cfg.Provider}-${cfg.Region}-${cfg.Instance_Type}`}
                className="welcome-mini-data-row"
              >
                <span>
                  <span className={`badge-provider provider-${cfg.Provider.toLowerCase()}`}>
                    {cfg.Provider}
                  </span>{" "}
                  <strong className="sku-mono">{cfg.Instance_Type}</strong>{" "}
                  <span className="field-hint">{cfg.Region_Label}</span>
                </span>
                <span className="sku-mono">
                  {cfg.Spot_Nodes}S/{cfg.OD_Nodes}OD ·{" "}
                  <strong>{formatMoney(cfg["Optimized_Hourly($)"], currency, usdToInr, 2)}/hr</strong>{" "}
                  <span className="val-green">(-{cfg["Cost_Reduction(%)"].toFixed(1)}%)</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="welcome-area-stage">
          {primary && (
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="welcome-area-svg"
              role="img"
              aria-label={`Spot price history for ${primary.instance_type} over ${windowHours} hours`}
              onMouseLeave={() => setHoverIdx(null)}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = ((e.clientX - rect.left) / rect.width) * width;
                const clamped = Math.max(padLeft, Math.min(width - padRight, relX));
                const ratio = (clamped - padLeft) / plotW;
                setHoverIdx(Math.round(ratio * Math.max(1, coords.length - 1)));
              }}
            >
              <defs>
                <linearGradient id="welcomeAreaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#16c784" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#16c784" stopOpacity="0" />
                </linearGradient>
              </defs>

              {yTicks.map((val, idx) => {
                const y = padTop + plotH - ((val - minP) / span) * plotH;
                const priceTxt = formatMoney(val, currency, usdToInr, currency === "INR" ? 2 : 3);
                const monthlyTxt = formatCompactMoney(val * 720, currency, usdToInr);
                return (
                  <g key={idx}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={width - padRight}
                      y2={y}
                      stroke="currentColor"
                      strokeOpacity="0.08"
                    />
                    <text
                      x={padLeft - 8}
                      y={y + 3.5}
                      textAnchor="end"
                      fontSize="10"
                      fill="currentColor"
                      opacity="0.6"
                    >
                      {priceTxt}
                    </text>
                    <text
                      x={width - padRight + 8}
                      y={y + 3.5}
                      textAnchor="start"
                      fontSize="10"
                      fill="currentColor"
                      opacity="0.6"
                    >
                      {monthlyTxt}
                    </text>
                  </g>
                );
              })}

              {[0.2, 0.4, 0.6, 0.8].map((ratio) => {
                const vx = padLeft + plotW * ratio;
                return (
                  <line
                    key={ratio}
                    x1={vx}
                    y1={padTop}
                    x2={vx}
                    y2={baselineY}
                    stroke="currentColor"
                    strokeOpacity="0.07"
                  />
                );
              })}

              {areaPath && <path d={areaPath} fill="url(#welcomeAreaGrad)" />}
              {linePath && (
                <path
                  d={linePath}
                  fill="none"
                  stroke="#16c784"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              )}

              {inspectedPt && (
                <g>
                  <line
                    x1={inspectedPt.x}
                    y1={padTop}
                    x2={inspectedPt.x}
                    y2={baselineY}
                    stroke="#16c784"
                    strokeOpacity="0.65"
                    strokeWidth="1.2"
                  />
                  <circle cx={inspectedPt.x} cy={inspectedPt.y} r="6.5" fill="#16c784" fillOpacity="0.25" />
                  <circle cx={inspectedPt.x} cy={inspectedPt.y} r="3.5" fill="#16c784" stroke="#0d1321" strokeWidth="1.5" />
                </g>
              )}

              {[
                { label: `-${windowHours}h`, x: padLeft, anchor: "start" as const },
                { label: `-${Math.round(windowHours * 0.75)}h`, x: padLeft + plotW * 0.25, anchor: "middle" as const },
                { label: `-${Math.round(windowHours * 0.5)}h`, x: padLeft + plotW * 0.5, anchor: "middle" as const },
                { label: `-${Math.round(windowHours * 0.25)}h`, x: padLeft + plotW * 0.75, anchor: "middle" as const },
                { label: "Now (IST)", x: padLeft + plotW, anchor: "end" as const },
              ].map((tick, idx) => (
                <text
                  key={tick.label}
                  x={tick.x}
                  y={height - 10}
                  textAnchor={tick.anchor}
                  fontSize="10"
                  fontWeight={idx === 4 ? "700" : "500"}
                  fill={idx === 4 ? "#16c784" : "currentColor"}
                  opacity={idx === 4 ? 1 : 0.6}
                >
                  {tick.label}
                </text>
              ))}
            </svg>
          )}

          {inspectedPt && primary && (
            <div className="welcome-chart-tooltip" aria-live="polite">
              <div className="tooltip-line">
                <span>SKU</span>
                <strong className="sku-mono">{primary.instance_type}</strong>
              </div>
              <div className="tooltip-line">
                <span>Spot ({inspectedPt.hoursAgo === 0 ? "Now" : `-${inspectedPt.hoursAgo}h`})</span>
                <strong>{formatMoney(inspectedPt.price, currency, usdToInr, 3)}/hr</strong>
              </div>
              <div className="tooltip-line">
                <span>Volatility (σ)</span>
                <strong className="val-green">{primary.spot_volatility.toFixed(5)}</strong>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function WelcomeOverview({
  data,
  top,
  liveSnapshot,
  currency,
  usdToInr,
  vcpus,
  ramGb,
  maxSlaBreach,
  regionScope,
  loading,
  onNavigateTab,
  onRunOptimize,
  onOpenMethodology,
}: WelcomeOverviewProps) {
  const [selectedPickIdx, setSelectedPickIdx] = useState<number>(0);

  const runnerUp = data.ranked_configurations[1] ?? top;
  const topSeries =
    data.resources.find(
      (r) => r.provider === top.Provider && r.region === top.Region && r.instance_type === top.Instance_Type
    ) ?? data.resources[0];
  const secondSeries =
    data.resources.find(
      (r) =>
        r.provider === runnerUp.Provider &&
        r.region === runnerUp.Region &&
        r.instance_type === runnerUp.Instance_Type
    ) ?? data.resources[1] ?? topSeries;

  // One best pick per cloud provider for bottom-left quick selector
  const providerPicks: RankedConfiguration[] = [];
  for (const prov of ["GCP", "AWS", "Azure"]) {
    const match = data.ranked_configurations.find(
      (c) => c.Provider.toLowerCase() === prov.toLowerCase()
    );
    if (match) providerPicks.push(match);
  }
  const activePick = providerPicks[selectedPickIdx] ?? top;

  const liveItems = (liveSnapshot?.items ?? []).slice(0, 4);

  return (
    <div className="welcome-shell">
      {/* Row 1: Main Chart (Left) + 2 Stat Sparkline Cards & Spotlight Optimizer (Right) */}
      <div className="welcome-top-grid">
        <MainWelcomeAreaChart
          resources={data.resources}
          rankedConfigs={data.ranked_configurations}
          currency={currency}
          usdToInr={usdToInr}
          selectedCandidateIdx={selectedPickIdx}
        />

        <div className="welcome-right-col">
          <div className="welcome-pair-cards">
            <article className="panel welcome-stat-card">
              <div className="welcome-stat-title">
                <span className={`badge-provider provider-${top.Provider.toLowerCase()}`}>
                  {top.Provider}
                </span>
                <strong className="sku-mono">{top.Instance_Type}</strong>
              </div>
              <MiniCurve
                values={topSeries?.historical_spot_prices ?? []}
                color="#ea3943"
                gradId="curveTopCoral"
              />
              <div className="welcome-stat-delta val-green">
                -{top["Cost_Reduction(%)"].toFixed(2)}% ↓
              </div>
              <div className="welcome-stat-big">
                {formatMoney(top["Optimized_Hourly($)"], currency, usdToInr, 2)}/hr
              </div>
              <div className="welcome-stat-sub">
                {top.Region_Label} · {top.Spot_Nodes} Spot + {top.OD_Nodes} OD
              </div>
            </article>

            <article className="panel welcome-stat-card">
              <div className="welcome-stat-title">
                <span className={`badge-provider provider-${runnerUp.Provider.toLowerCase()}`}>
                  {runnerUp.Provider}
                </span>
                <strong className="sku-mono">{runnerUp.Instance_Type}</strong>
              </div>
              <MiniCurve
                values={secondSeries?.historical_spot_prices ?? []}
                color="#16c784"
                gradId="curveSecondGreen"
              />
              <div className="welcome-stat-delta val-green">
                -{runnerUp["Cost_Reduction(%)"].toFixed(2)}% ↑
              </div>
              <div className="welcome-stat-big">
                {formatMoney(runnerUp["Optimized_Hourly($)"], currency, usdToInr, 2)}/hr
              </div>
              <div className="welcome-stat-sub">
                {runnerUp.Region_Label} · {runnerUp.Spot_Nodes} Spot + {runnerUp.OD_Nodes} OD
              </div>
            </article>
          </div>

          <article className="panel welcome-spotlight-card">
            <div className="spotlight-left">
              <span className="spotlight-label">Active Workload</span>
              <strong className="spotlight-spec">
                {vcpus} vCPU · {ramGb} GB
              </strong>
              <span className="field-hint">
                ≤{maxSlaBreach.toFixed(1)}% SLA · {regionScope === "india" ? "India 6 Regions" : "Global 9 Regions"}
              </span>
              <div className="spotlight-actions">
                <button
                  type="button"
                  className="welcome-btn-green"
                  disabled={loading}
                  onClick={onRunOptimize}
                >
                  {loading ? "Running..." : "Optimize"}
                </button>
                <button
                  type="button"
                  className="welcome-btn-outline"
                  onClick={() => onNavigateTab("optimize")}
                >
                  Configure
                </button>
              </div>
            </div>

            <div className="spotlight-mid">
              <div className="spotlight-price-row">
                <span className="spotlight-price-main">
                  {formatCompactMoney(top["Optimized_Hourly($)"] * 720, currency, usdToInr)}
                </span>
                <span className="val-green">
                  +{formatCompactMoney(top["Monthly_Savings($)"], currency, usdToInr)} saved ↑
                </span>
              </div>
              <div className="spotlight-price-row">
                <span className="field-hint">
                  vs {formatCompactMoney(top["Pure_OD_Hourly($)"] * 720, currency, usdToInr)} On-Demand
                </span>
                <span className="val-amber">{top["SLA_Breach_Prob(%)"].toFixed(2)}% SLA</span>
              </div>
              <div className="spotlight-meta-foot">
                10,000 Monte Carlo runs · 720h monthly horizon
              </div>
            </div>

            <div className="spotlight-right">
              <strong className="spotlight-brand">
                Bharat<span>Spot</span>
              </strong>
              <span className="field-hint">Multi-Cloud FinOps</span>
              <button type="button" className="welcome-link-btn" onClick={onOpenMethodology}>
                Methodology →
              </button>
            </div>
          </article>
        </div>
      </div>

      {/* Row 2: 3-Column Bottom Summary Strip */}
      <div className="welcome-bottom-grid">
        <article className="panel welcome-bottom-providers">
          <div className="provider-pick-list" role="group" aria-label="Top provider options">
            {providerPicks.map((pick, idx) => (
              <button
                key={`${pick.Provider}-${pick.Instance_Type}`}
                type="button"
                className={`provider-pick-btn ${idx === selectedPickIdx ? "is-active" : ""}`}
                aria-pressed={idx === selectedPickIdx}
                onClick={() => setSelectedPickIdx(idx)}
              >
                <span className={`badge-provider provider-${pick.Provider.toLowerCase()}`}>
                  {pick.Provider}
                </span>
                <span className="sku-mono">{pick.Instance_Type}</span>
              </button>
            ))}
          </div>

          <div className="provider-pick-detail">
            <div className="provider-pick-price">
              {formatMoney(activePick["Optimized_Hourly($)"], currency, usdToInr, 2)}/hr
            </div>
            <div className="provider-pick-meta">
              <span className="val-green">-{activePick["Cost_Reduction(%)"].toFixed(1)}% vs OD</span>
              <span className="field-hint">{activePick.Region_Label}</span>
            </div>
            <button
              type="button"
              className="welcome-link-btn"
              onClick={() => onNavigateTab("ranking")}
            >
              View all {data.ranked_configurations.length} mixes →
            </button>
          </div>
        </article>

        <article className="panel welcome-bottom-archive">
          <div className="archive-top-row">
            <div>
              <span className="field-hint">Normalized Compute</span>
              <div className="archive-big-val">
                {formatMoney(data.metrics.normalized_compute_cost, currency, usdToInr, 3)}
              </div>
            </div>
            <div className="archive-meta-right">
              <span className="val-green">Schema ETL {data.metrics.schema_normalization_rate_pct.toFixed(1)}%</span>
              <span className="field-hint">Parquet {data.metrics.storage_compression_ratio.toFixed(2)}x</span>
            </div>
          </div>
          <MiniCurve
            values={topSeries?.historical_spot_prices ?? []}
            color="#16c784"
            gradId="curveBottomArchive"
            height={44}
          />
          <div className="archive-foot">
            <span>{data.metrics.parsed_skus}/{data.metrics.total_raw_skus} SKUs verified</span>
            <span className="val-green">SLA {top["SLA_Breach_Prob(%)"].toFixed(2)}%</span>
          </div>
        </article>

        <article className="panel welcome-bottom-feed">
          <div className="feed-head">
            <h3>Live Market Risk</h3>
            <button
              type="button"
              className="welcome-link-btn"
              onClick={() => onNavigateTab("volatility")}
            >
              Markets →
            </button>
          </div>

          <div className="feed-mini-list">
            {liveItems.length === 0 ? (
              <p className="field-hint">Connecting to live spot feed...</p>
            ) : (
              liveItems.map((item) => {
                const isUp = item.delta_pct > 0;
                return (
                  <div
                    key={`${item.provider}-${item.region}-${item.instance_type}`}
                    className="feed-mini-row"
                  >
                    <span className="feed-mini-sku">
                      <span className={`badge-provider provider-${item.provider.toLowerCase()}`}>
                        {item.provider}
                      </span>
                      <span className="sku-mono">{item.instance_type}</span>
                    </span>
                    <span className="sku-mono">
                      {formatMoney(item.spot_price, currency, usdToInr, 2)}
                    </span>
                    <span className={isUp ? "val-rose" : "val-green"}>
                      {isUp ? `+${item.delta_pct.toFixed(2)}%` : `${item.delta_pct.toFixed(2)}%`}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </article>
      </div>
    </div>
  );
}
