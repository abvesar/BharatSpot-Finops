import { useId, useState } from "react";
import type { CurrencyCode, RankedConfiguration, ResourceSeries } from "../types";
import { formatMoney } from "../utils/formatCurrency";
import { CostComparisonBars } from "./CostComparisonBars";

interface SpotHistoryChartProps {
  resources: ResourceSeries[];
  rankedConfigs: RankedConfiguration[];
  currency: CurrencyCode;
  usdToInr: number;
}

const SERIES_COLORS = ["#00b8ff", "#22c55e", "#f59e0b", "#a855f7"];

export function SpotHistoryChart({
  resources,
  rankedConfigs,
  currency,
  usdToInr,
}: SpotHistoryChartProps) {
  const [activeTab, setActiveTab] = useState<"trend" | "compare">("trend");
  const [windowHours, setWindowHours] = useState<12 | 24 | 48>(48);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const areaGradId = useId();
  const lineGradId = useId();

  const candidates = [...resources]
    .filter((r) => r.historical_spot_prices.length >= 2)
    .sort((a, b) => a.normalized_compute_cost - b.normalized_compute_cost)
    .slice(0, 4);

  if (candidates.length === 0) return null;

  const primary = candidates[0];
  const fullPts = primary.historical_spot_prices;
  const sliceCount = Math.min(fullPts.length, windowHours);
  const activePts = fullPts.slice(-sliceCount);

  const width = 920;
  const height = 270;
  const padLeft = 68;
  const padRight = 24;
  const padTop = 24;
  const padBottom = 40;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const visibleSeries = candidates.map((c) => c.historical_spot_prices.slice(-sliceCount));
  const allPrices = visibleSeries.flat();
  const minP = Math.min(...allPrices);
  const maxP = Math.max(...allPrices);
  const span = maxP - minP || 0.01;
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => minP + span * ratio);

  const primaryCoords = activePts.map((p, i) => ({
    x: padLeft + (i / Math.max(1, activePts.length - 1)) * plotW,
    y: padTop + plotH - ((p - minP) / span) * plotH,
    price: p,
    hoursAgo: activePts.length - 1 - i,
  }));

  const primaryLinePath = primaryCoords
    .map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");

  const baselineY = padTop + plotH;
  const primaryAreaPath =
    primaryCoords.length > 0
      ? `${primaryLinePath} L${primaryCoords[primaryCoords.length - 1].x.toFixed(1)},${baselineY} L${primaryCoords[0].x.toFixed(1)},${baselineY} Z`
      : "";

  const inspectedIdx =
    hoverIdx !== null
      ? Math.max(0, Math.min(primaryCoords.length - 1, hoverIdx))
      : primaryCoords.length - 1;
  const inspectedPt = primaryCoords[inspectedIdx];

  return (
    <section className="panel chart-showcase" aria-labelledby="history-chart-heading">
      <div className="chart-toolbar">
        <div className="chart-tabs" role="tablist" aria-label="Analytics chart view">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "trend"}
            className={`chart-tab-btn ${activeTab === "trend" ? "is-active" : ""}`}
            onClick={() => setActiveTab("trend")}
          >
            Spot Price Trend
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "compare"}
            className={`chart-tab-btn ${activeTab === "compare" ? "is-active" : ""}`}
            onClick={() => setActiveTab("compare")}
          >
            On-Demand vs Optimized
          </button>
        </div>

        <h2 id="history-chart-heading" className="visually-hidden">
          Spot Price Trend and On-Demand Cost Comparison
        </h2>

        {activeTab === "trend" && (
          <div className="timeframe-pills" role="group" aria-label="Trend window">
            {([12, 24, 48] as const).map((hrs) => (
              <button
                key={hrs}
                type="button"
                className={`tf-pill ${windowHours === hrs ? "is-active" : ""}`}
                aria-pressed={windowHours === hrs}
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

      {activeTab === "compare" ? (
        <CostComparisonBars
          configs={rankedConfigs}
          currency={currency}
          usdToInr={usdToInr}
          embedded
        />
      ) : (
        <figure className="chart-figure">
          <div className="area-chart-stage">
            <svg
              className="sparkline-svg"
              viewBox={`0 0 ${width} ${height}`}
              role="img"
              aria-label={`Spot price trend over ${windowHours} hours for ${primary.instance_type} and top 3 alternatives`}
              onMouseLeave={() => setHoverIdx(null)}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = ((e.clientX - rect.left) / rect.width) * width;
                const clamped = Math.max(padLeft, Math.min(width - padRight, relX));
                const ratio = (clamped - padLeft) / plotW;
                const nextIdx = Math.round(ratio * Math.max(1, activePts.length - 1));
                setHoverIdx(nextIdx);
              }}
            >
              <defs>
                <linearGradient id={lineGradId} x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#fb7185" />
                  <stop offset="50%" stopColor="#38bdf8" />
                  <stop offset="100%" stopColor="#22c55e" />
                </linearGradient>
                <linearGradient id={areaGradId} x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#22c55e" stopOpacity="0.24" />
                  <stop offset="55%" stopColor="#0ea5e9" stopOpacity="0.08" />
                  <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
                </linearGradient>
              </defs>

              {yTicks.map((val, idx) => {
                const y = padTop + plotH - ((val - minP) / span) * plotH;
                return (
                  <g key={idx}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={width - padRight}
                      y2={y}
                      stroke="currentColor"
                      strokeOpacity="0.1"
                      strokeDasharray={idx === 0 ? undefined : "3 4"}
                    />
                    <text
                      x={padLeft - 10}
                      y={y + 4}
                      textAnchor="end"
                      fontSize="11"
                      fill="currentColor"
                      opacity="0.65"
                    >
                      {formatMoney(val, currency, usdToInr, currency === "INR" ? 2 : 3)}
                    </text>
                  </g>
                );
              })}

              {/* Bottom activity tick strip like BlockAI chart */}
              {primaryCoords.map((pt, idx) => (
                <line
                  key={`tick-${idx}`}
                  x1={pt.x}
                  y1={baselineY + 4}
                  x2={pt.x}
                  y2={baselineY + 12}
                  stroke="#0ea5e9"
                  strokeOpacity={idx === inspectedIdx ? 0.95 : 0.28}
                  strokeWidth="2"
                />
              ))}

              {/* Secondary series lines */}
              {candidates.slice(1).map((sku, idx) => {
                const pts = sku.historical_spot_prices.slice(-sliceCount);
                const coords = pts.map((p, i) => ({
                  x: padLeft + (i / Math.max(1, pts.length - 1)) * plotW,
                  y: padTop + plotH - ((p - minP) / span) * plotH,
                }));
                const d = coords
                  .map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
                  .join(" ");
                const color = SERIES_COLORS[(idx + 1) % SERIES_COLORS.length];
                return (
                  <path
                    key={`${sku.provider}-${sku.region}-${sku.instance_type}`}
                    d={d}
                    fill="none"
                    stroke={color}
                    strokeOpacity="0.55"
                    strokeWidth="1.6"
                  />
                );
              })}

              {/* Primary gradient area & line */}
              {primaryAreaPath && <path d={primaryAreaPath} fill={`url(#${areaGradId})`} />}
              {primaryLinePath && (
                <path
                  d={primaryLinePath}
                  fill="none"
                  stroke={`url(#${lineGradId})`}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
              )}

              {/* Crosshair & inspected point */}
              {inspectedPt && (
                <g>
                  <line
                    x1={inspectedPt.x}
                    y1={padTop}
                    x2={inspectedPt.x}
                    y2={baselineY}
                    stroke="#38bdf8"
                    strokeOpacity="0.45"
                    strokeDasharray="4 4"
                  />
                  <circle
                    cx={inspectedPt.x}
                    cy={inspectedPt.y}
                    r="6"
                    fill="#22c55e"
                    fillOpacity="0.25"
                  />
                  <circle
                    cx={inspectedPt.x}
                    cy={inspectedPt.y}
                    r="3.5"
                    fill="#22c55e"
                    stroke="#09101f"
                    strokeWidth="1.5"
                  />
                </g>
              )}

              {[
                { label: `-${windowHours}h`, x: padLeft, anchor: "start" as const },
                { label: `-${Math.round(windowHours / 2)}h`, x: padLeft + plotW * 0.5, anchor: "middle" as const },
                { label: "Now (IST)", x: padLeft + plotW, anchor: "end" as const },
              ].map((tick) => (
                <text
                  key={tick.label}
                  x={tick.x}
                  y={height - 6}
                  textAnchor={tick.anchor}
                  fontSize="11"
                  fill="currentColor"
                  opacity="0.62"
                >
                  {tick.label}
                </text>
              ))}
            </svg>

            {inspectedPt && (
              <div className="chart-floating-readout" aria-live="polite">
                <div className="chart-readout-head">
                  <strong>{primary.instance_type}</strong>
                  <span>{inspectedPt.hoursAgo === 0 ? "Latest" : `-${inspectedPt.hoursAgo}h ago`}</span>
                </div>
                <div className="chart-readout-row">
                  <span className="dot-mint" aria-hidden="true" />
                  <span>Spot Price:</span>
                  <strong>{formatMoney(inspectedPt.price, currency, usdToInr, 3)}/hr</strong>
                </div>
                <div className="chart-readout-row">
                  <span className="dot-cyan" aria-hidden="true" />
                  <span>Volatility (σ):</span>
                  <strong>{primary.spot_volatility.toFixed(5)}</strong>
                </div>
              </div>
            )}
          </div>

          <div className="legend-row">
            {candidates.map((sku, idx) => (
              <span
                key={`${sku.provider}-${sku.region}-${sku.instance_type}`}
                className="legend-chip"
              >
                <span
                  className="legend-swatch"
                  style={{ backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length] }}
                  aria-hidden="true"
                />
                <span>
                  {sku.provider} · {sku.instance_type} · {sku.region_label} (σ=
                  {sku.spot_volatility.toFixed(4)})
                </span>
              </span>
            ))}
          </div>

          <figcaption>
            Hover or inspect the {windowHours}-hour price trajectory. Lower hourly spot delta
            volatility (σ) enables a higher Spot allocation ratio within your SLA threshold.
          </figcaption>
        </figure>
      )}
    </section>
  );
}
