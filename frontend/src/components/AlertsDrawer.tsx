import { useEffect, useState } from "react";
import type {
  CurrencyCode,
  LiveVolatilitySnapshot,
  RankedConfiguration,
} from "../types";
import { formatISTTime, formatMoney } from "../utils/formatCurrency";

interface AlertsDrawerProps {
  open: boolean;
  onClose: () => void;
  snapshot: LiveVolatilitySnapshot | null;
  rankedConfigs: RankedConfiguration[];
  currency: CurrencyCode;
  usdToInr: number;
  onCopyText: (text: string, label: string) => void;
  onInspectRanking: () => void;
}

export function AlertsDrawer({
  open,
  onClose,
  snapshot,
  rankedConfigs,
  currency,
  usdToInr,
  onCopyText,
  onInspectRanking,
}: AlertsDrawerProps) {
  const [filterMode, setFilterMode] = useState<"all" | "elevated" | "savings">("all");

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const elevatedItems = (snapshot?.items ?? []).filter(
    (item) => item.risk_level === "Elevated" || item.risk_level === "Moderate"
  );
  const topSavings = rankedConfigs.slice(0, 4);

  const showElevated = filterMode === "all" || filterMode === "elevated";
  const showSavings = filterMode === "all" || filterMode === "savings";
  const totalCount =
    (showElevated ? elevatedItems.length : 0) + (showSavings ? topSavings.length : 0);

  return (
    <div className="drawer-overlay" role="presentation" onClick={onClose}>
      <aside
        className="alerts-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="alerts-drawer-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <div className="drawer-title-group">
            <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="M15 6.8a5 5 0 0 0-10 0c0 5.5-2.3 7-2.3 7h14.6S15 12.3 15 6.8z" />
              <path d="M8.5 16.5a1.8 1.8 0 0 0 3 0" />
            </svg>
            <h2 id="alerts-drawer-title">Notifications</h2>
          </div>
          <button
            type="button"
            className="drawer-close-btn"
            aria-label="Close notifications"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="drawer-toolbar">
          <label htmlFor="alert-filter-select" className="visually-hidden">
            Sort notifications by
          </label>
          <select
            id="alert-filter-select"
            className="drawer-select"
            value={filterMode}
            onChange={(e) =>
              setFilterMode(e.target.value as "all" | "elevated" | "savings")
            }
          >
            <option value="all">Sort by: All alerts</option>
            <option value="elevated">Elevated &amp; Moderate risk</option>
            <option value="savings">Top Spot savings mixes</option>
          </select>
          <span className="drawer-count">{totalCount} Active</span>
        </div>

        <div className="drawer-body">
          {totalCount === 0 ? (
            <div className="drawer-empty">
              <svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <path d="M34 18a10 10 0 0 0-20 0c0 10-4.5 13.5-4.5 13.5h29S34 28 34 18z" />
                <path d="M20.5 36.5a3.8 3.8 0 0 0 7 0" />
              </svg>
              <p>No active volatility spikes or matching notifications right now.</p>
            </div>
          ) : (
            <div className="drawer-cards">
              {showSavings &&
                topSavings.map((cfg) => {
                  const summaryText = `${cfg.Provider} ${cfg.Instance_Type} (${cfg.Region_Label}) · ${cfg.Spot_Nodes} Spot + ${cfg.OD_Nodes} OD · ${formatMoney(cfg["Optimized_Hourly($)"], currency, usdToInr, 2)}/hr (-${cfg["Cost_Reduction(%)"].toFixed(1)}%)`;
                  return (
                    <article key={`sav-${cfg.Provider}-${cfg.Region}-${cfg.Instance_Type}`} className="alert-card">
                      <div className="alert-card-meta">
                        <span>{snapshot ? formatISTTime(snapshot.updated_at_ist) : "Latest Run"}</span>
                        <span className="alert-tag tag-cyan">#OptimalMix</span>
                      </div>
                      <div className="alert-card-sku">
                        {cfg.Provider} · {cfg.Instance_Type}
                      </div>
                      <dl className="alert-kv">
                        <div>
                          <dt>Region</dt>
                          <dd>{cfg.Region_Label}</dd>
                        </div>
                        <div>
                          <dt>Optimized</dt>
                          <dd>{formatMoney(cfg["Optimized_Hourly($)"], currency, usdToInr, 2)}/hr</dd>
                        </div>
                        <div>
                          <dt>Topology</dt>
                          <dd>{cfg.Spot_Nodes} Spot + {cfg.OD_Nodes} OD</dd>
                        </div>
                        <div>
                          <dt>Reduction</dt>
                          <dd className="val-green">-{cfg["Cost_Reduction(%)"].toFixed(1)}%</dd>
                        </div>
                      </dl>
                      <div className="alert-actions">
                        <button
                          type="button"
                          className="cyan-btn-sm"
                          onClick={() => onCopyText(summaryText, `${cfg.Instance_Type} mix`)}
                        >
                          Copy Mix
                        </button>
                        <button
                          type="button"
                          className="dark-btn-sm"
                          onClick={() => {
                            onInspectRanking();
                            onClose();
                          }}
                        >
                          Details
                        </button>
                      </div>
                    </article>
                  );
                })}

              {showElevated &&
                elevatedItems.slice(0, 6).map((item) => {
                  const alertText = `${item.provider.toUpperCase()} ${item.instance_type} (${item.region_label}) · Spot ${formatMoney(item.spot_price, currency, usdToInr, 2)}/hr · σ=${item.spot_volatility.toFixed(5)} (${item.risk_level})`;
                  return (
                    <article key={`vol-${item.provider}-${item.region}-${item.instance_type}`} className="alert-card">
                      <div className="alert-card-meta">
                        <span>{snapshot ? formatISTTime(snapshot.updated_at_ist) : "Live Feed"}</span>
                        <span className={`alert-tag ${item.risk_level === "Elevated" ? "tag-rose" : "tag-amber"}`}>
                          #{item.risk_level}Risk
                        </span>
                      </div>
                      <div className="alert-card-sku">
                        {item.provider.toUpperCase()} · {item.instance_type}
                      </div>
                      <dl className="alert-kv">
                        <div>
                          <dt>Region</dt>
                          <dd>{item.region_label}</dd>
                        </div>
                        <div>
                          <dt>Spot Price</dt>
                          <dd>{formatMoney(item.spot_price, currency, usdToInr, 2)}/hr</dd>
                        </div>
                        <div>
                          <dt>Volatility (σ)</dt>
                          <dd className={item.risk_level === "Elevated" ? "val-rose" : "val-amber"}>
                            {item.spot_volatility.toFixed(5)}
                          </dd>
                        </div>
                        <div>
                          <dt>Eviction</dt>
                          <dd>~{item.eviction_prob_hourly_pct.toFixed(2)}%/hr</dd>
                        </div>
                      </dl>
                      <div className="alert-actions">
                        <button
                          type="button"
                          className="cyan-btn-sm"
                          onClick={() => onCopyText(alertText, `${item.instance_type} alert`)}
                        >
                          Copy Alert
                        </button>
                        <button
                          type="button"
                          className="dark-btn-sm"
                          onClick={() => {
                            onInspectRanking();
                            onClose();
                          }}
                        >
                          Inspect
                        </button>
                      </div>
                    </article>
                  );
                })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
