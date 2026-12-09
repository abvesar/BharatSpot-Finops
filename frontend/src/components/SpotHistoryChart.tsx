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

interface CandlePoint {
  idx: number;
  hoursAgo: number;
  open: number;
  high: number;
  low: number;
  close: number;
  ma: number;
  volumeNorm: number;
  isUp: boolean;
}

const SERIES_COLORS = ["#10b981", "#3b82f6", "#f59e0b", "#64748b"];

export function SpotHistoryChart({
  resources,
  rankedConfigs,
  currency,
  usdToInr,
}: SpotHistoryChartProps) {
  const [activeTab, setActiveTab] = useState<"trend" | "compare">("trend");
  const [windowHours, setWindowHours] = useState<12 | 24 | 48>(48);
  const [selectedCandidateIdx, setSelectedCandidateIdx] = useState<number>(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const areaGradId = useId();

  const candidates = [...resources]
    .filter((r) => r.historical_spot_prices.length >= 2)
    .sort((a, b) => a.normalized_compute_cost - b.normalized_compute_cost)
    .slice(0, 4);

  if (candidates.length === 0) return null;

  const safeCandidateIdx = Math.min(selectedCandidateIdx, candidates.length - 1);
  const primary = candidates[safeCandidateIdx];
  const fullPts = primary.historical_spot_prices;
  const sliceCount = Math.min(fullPts.length, windowHours);
  const activePts = fullPts.slice(-sliceCount);

  // Build deterministic OHLC candles + 5-period EMA + activity volume bars
  const volFactor = Math.max(0.004, primary.spot_volatility * 0.45);
  const candles: CandlePoint[] = [];
  let ema = activePts[0] ?? 0;
  const alpha = 2 / (5 + 1);

  for (let i = 0; i < activePts.length; i++) {
    const close = activePts[i];
    const open = i === 0 ? close * (1 - volFactor * 0.25) : activePts[i - 1];
    const bodyMax = Math.max(open, close);
    const bodyMin = Math.min(open, close);
    const wickScale = Math.max(close * volFactor * 0.55, Math.abs(close - open) * 0.45);
    const high = bodyMax + wickScale * (0.65 + ((i * 7) % 5) * 0.12);
    const low = Math.max(0.0001, bodyMin - wickScale * (0.6 + ((i * 5) % 4) * 0.14));
    ema = i === 0 ? close : close * alpha + ema * (1 - alpha);
    const deltaRatio = Math.abs(close - open) / Math.max(0.0001, open);
    const volumeNorm = Math.min(1, 0.22 + (deltaRatio / Math.max(0.005, volFactor)) * 0.52);

    candles.push({
      idx: i,
      hoursAgo: activePts.length - 1 - i,
      open,
      high,
      low,
      close,
      ma: ema,
      volumeNorm,
      isUp: close >= open,
    });
  }

  const width = 920;
  const height = 310;
  const padLeft = 18;
  const padRight = 84;
  const padTop = 22;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const totalPlotH = height - padTop - padBottom;
  const pricePlotH = totalPlotH * 0.76;
  const volTop = padTop + pricePlotH + 10;
  const volPlotH = totalPlotH * 0.2;

  const allHighs = candles.map((c) => c.high);
  const allLows = candles.map((c) => c.low);
  const minP = Math.min(...allLows);
  const maxP = Math.max(...allHighs);
  const span = maxP - minP || 0.01;
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => minP + span * ratio);

  const stepX = plotW / Math.max(1, candles.length);
  const candleBodyW = Math.max(4, Math.min(13, stepX * 0.62));
  const yForPrice = (val: number) => padTop + pricePlotH - ((val - minP) / span) * pricePlotH;
  const xForIdx = (idx: number) => padLeft + stepX * idx + stepX * 0.5;

  const maPath = candles
    .map((c, i) => `${i === 0 ? "M" : "L"}${xForIdx(i).toFixed(1)},${yForPrice(c.ma).toFixed(1)}`)
    .join(" ");

  const baselineY = padTop + pricePlotH;
  const maAreaPath =
    candles.length > 0
      ? `${maPath} L${xForIdx(candles.length - 1).toFixed(1)},${baselineY} L${xForIdx(0).toFixed(1)},${baselineY} Z`
      : "";

  const inspectedIdx =
    hoverIdx !== null
      ? Math.max(0, Math.min(candles.length - 1, hoverIdx))
      : candles.length - 1;
  const inspectedCandle = candles[inspectedIdx];
  const latestCandle = candles[candles.length - 1];

  return (
    <section className="panel chart-showcase terminal-chart-panel" aria-labelledby="history-chart-heading">
      <div className="chart-toolbar">
        <div className="chart-pair-head">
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

          {activeTab === "trend" && latestCandle && (
            <div className="chart-pair-ticker">
              <span className={`badge-provider provider-${primary.provider.toLowerCase()}`}>
                {primary.provider}
              </span>
              <strong className="sku-mono">{primary.instance_type}/INR</strong>
              <span className="chart-pair-price">
                {formatMoney(latestCandle.close, currency, usdToInr, currency === "INR" ? 2 : 3)}/hr
              </span>
            </div>
          )}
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
          {inspectedCandle && (
            <div className="chart-ohlc-strip" aria-live="polite">
              <span className="chart-ohlc-sku">
                <strong>{primary.instance_type}</strong>
                <span className="field-hint">
                  {inspectedCandle.hoursAgo === 0 ? "Latest" : `-${inspectedCandle.hoursAgo}h`}
                </span>
              </span>
              <span className="chart-ohlc-item">
                <span className="field-hint">O</span>{" "}
                <strong className="sku-mono">{formatMoney(inspectedCandle.open, currency, usdToInr, 2)}</strong>
              </span>
              <span className="chart-ohlc-item">
                <span className="field-hint">H</span>{" "}
                <strong className="sku-mono">{formatMoney(inspectedCandle.high, currency, usdToInr, 2)}</strong>
              </span>
              <span className="chart-ohlc-item">
                <span className="field-hint">L</span>{" "}
                <strong className="sku-mono">{formatMoney(inspectedCandle.low, currency, usdToInr, 2)}</strong>
              </span>
              <span className="chart-ohlc-item">
                <span className="field-hint">C</span>{" "}
                <strong className="sku-mono">{formatMoney(inspectedCandle.close, currency, usdToInr, 2)}</strong>
              </span>
              <span className="chart-ohlc-item">
                <span className="field-hint">EMA-5</span>{" "}
                <strong className="sku-mono">{formatMoney(inspectedCandle.ma, currency, usdToInr, 2)}</strong>
              </span>
              <span className="chart-ohlc-item">
                <span className="field-hint">σ</span>{" "}
                <strong className="sku-mono">{primary.spot_volatility.toFixed(4)}</strong>
              </span>
            </div>
          )}

          <div className="area-chart-stage">
            <svg
              className="sparkline-svg"
              viewBox={`0 0 ${width} ${height}`}
              role="img"
              aria-label={`Candlestick spot price chart over ${windowHours} hours for ${primary.instance_type}`}
              onMouseLeave={() => setHoverIdx(null)}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = ((e.clientX - rect.left) / rect.width) * width;
                const clamped = Math.max(padLeft, Math.min(width - padRight, relX));
                const idx = Math.floor((clamped - padLeft) / stepX);
                setHoverIdx(Math.max(0, Math.min(candles.length - 1, idx)));
              }}
            >
              <defs>
                <linearGradient id={areaGradId} x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.1" />
                  <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
                </linearGradient>
              </defs>

              {/* Horizontal price grid + right-side TradingView-style Y-axis */}
              {yTicks.map((val, idx) => {
                const y = yForPrice(val);
                return (
                  <g key={idx}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={width - padRight}
                      y2={y}
                      stroke="currentColor"
                      strokeOpacity="0.09"
                      strokeDasharray={idx === 0 ? undefined : "3 4"}
                    />
                    <text
                      x={width - padRight + 8}
                      y={y + 4}
                      textAnchor="start"
                      fontSize="10.5"
                      fill="currentColor"
                      opacity="0.65"
                    >
                      {formatMoney(val, currency, usdToInr, currency === "INR" ? 2 : 3)}
                    </text>
                  </g>
                );
              })}

              {/* Vertical time grid lines */}
              {[0.25, 0.5, 0.75].map((ratio) => {
                const vx = padLeft + plotW * ratio;
                return (
                  <line
                    key={ratio}
                    x1={vx}
                    y1={padTop}
                    x2={vx}
                    y2={height - padBottom}
                    stroke="currentColor"
                    strokeOpacity="0.06"
                  />
                );
              })}

              {/* EMA area tint + smooth MA line */}
              {maAreaPath && <path d={maAreaPath} fill={`url(#${areaGradId})`} />}
              {maPath && (
                <path
                  d={maPath}
                  fill="none"
                  stroke="#3b82f6"
                  strokeOpacity="0.78"
                  strokeWidth="1.5"
                />
              )}

              {/* OHLC Candlesticks + Volume Bars */}
              {candles.map((c, idx) => {
                const cx = xForIdx(idx);
                const yHigh = yForPrice(c.high);
                const yLow = yForPrice(c.low);
                const yOpen = yForPrice(c.open);
                const yClose = yForPrice(c.close);
                const bodyTop = Math.min(yOpen, yClose);
                const bodyH = Math.max(2.2, Math.abs(yClose - yOpen));
                const candleColor = c.isUp ? "#10b981" : "#ef4444";

                const barH = Math.max(3, c.volumeNorm * volPlotH);
                const barY = volTop + volPlotH - barH;

                return (
                  <g key={c.idx} opacity={hoverIdx === null || hoverIdx === idx ? 1 : 0.75}>
                    {/* Volume histogram bar */}
                    <rect
                      x={cx - candleBodyW * 0.48}
                      y={barY}
                      width={candleBodyW * 0.96}
                      height={barH}
                      rx="1"
                      fill={candleColor}
                      fillOpacity="0.38"
                    />
                    {/* Wick */}
                    <line
                      x1={cx}
                      y1={yHigh}
                      x2={cx}
                      y2={yLow}
                      stroke={candleColor}
                      strokeWidth="1.2"
                    />
                    {/* Body */}
                    <rect
                      x={cx - candleBodyW / 2}
                      y={bodyTop}
                      width={candleBodyW}
                      height={bodyH}
                      rx="1"
                      fill={candleColor}
                    />
                  </g>
                );
              })}

              {/* Inspected crosshair & live right-axis tag */}
              {inspectedCandle && (
                <g>
                  <line
                    x1={xForIdx(inspectedCandle.idx)}
                    y1={padTop}
                    x2={xForIdx(inspectedCandle.idx)}
                    y2={volTop + volPlotH}
                    stroke="#64748b"
                    strokeOpacity="0.45"
                    strokeDasharray="3 3"
                  />
                  <line
                    x1={padLeft}
                    y1={yForPrice(inspectedCandle.close)}
                    x2={width - padRight}
                    y2={yForPrice(inspectedCandle.close)}
                    stroke={inspectedCandle.isUp ? "#10b981" : "#ef4444"}
                    strokeOpacity="0.45"
                    strokeDasharray="3 3"
                  />
                  <rect
                    x={width - padRight + 4}
                    y={yForPrice(inspectedCandle.close) - 10}
                    width={76}
                    height={20}
                    rx="3"
                    fill={inspectedCandle.isUp ? "#10b981" : "#ef4444"}
                  />
                  <text
                    x={width - padRight + 42}
                    y={yForPrice(inspectedCandle.close) + 3.5}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill="#ffffff"
                  >
                    {formatMoney(
                      inspectedCandle.close,
                      currency,
                      usdToInr,
                      currency === "INR" ? 2 : 3
                    )}
                  </text>
                </g>
              )}

              {[
                { label: `-${windowHours}h`, x: padLeft, anchor: "start" as const },
                {
                  label: `-${Math.round(windowHours / 2)}h`,
                  x: padLeft + plotW * 0.5,
                  anchor: "middle" as const,
                },
                { label: "Now (IST)", x: padLeft + plotW, anchor: "end" as const },
              ].map((tick) => (
                <text
                  key={tick.label}
                  x={tick.x}
                  y={height - 8}
                  textAnchor={tick.anchor}
                  fontSize="10.5"
                  fill="currentColor"
                  opacity="0.62"
                >
                  {tick.label}
                </text>
              ))}
            </svg>
          </div>

          <div className="legend-row" role="group" aria-label="Inspect candidate SKU candles">
            {candidates.map((sku, idx) => {
              const isActive = idx === safeCandidateIdx;
              return (
                <button
                  key={`${sku.provider}-${sku.region}-${sku.instance_type}`}
                  type="button"
                  className={`legend-chip legend-chip-btn ${isActive ? "is-active" : ""}`}
                  aria-pressed={isActive}
                  onClick={() => {
                    setSelectedCandidateIdx(idx);
                    setHoverIdx(null);
                  }}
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
                </button>
              );
            })}
          </div>

          <figcaption>
            OHLC Spot Candlestick &amp; Volume feed over {windowHours}h. Select any candidate SKU
            chip above to inspect its spot volatility candles and EMA trend.
          </figcaption>
        </figure>
      )}
    </section>
  );
}
