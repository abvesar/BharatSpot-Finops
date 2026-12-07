import { useEffect, useState } from "react";
import type { CurrencyCode, LiveVolatilityItem, LiveVolatilitySnapshot, RegionScope } from "../types";
import { formatMoney } from "../utils/formatCurrency";

interface LivePriceTickerBannerProps {
  providers: string[];
  regionScope: RegionScope;
  currency: CurrencyCode;
  usdToInr: number;
  refreshToken: number | string;
}

export function LivePriceTickerBanner({
  providers,
  regionScope,
  currency,
  usdToInr,
  refreshToken,
}: LivePriceTickerBannerProps) {
  const [items, setItems] = useState<LiveVolatilityItem[]>([]);
  const [isScrolling, setIsScrolling] = useState<boolean>(true);

  const providersParam = providers.length > 0 ? providers.join(",") : "aws,azure,gcp";

  useEffect(() => {
    let active = true;

    async function fetchLivePrices() {
      try {
        const resp = await fetch(
          `/api/volatility/live?providers=${encodeURIComponent(providersParam)}&region_scope=${regionScope}&advance=false`
        );
        if (!resp.ok) return;
        const json: LiveVolatilitySnapshot = await resp.json();
        if (active) {
          setItems(json.items);
        }
      } catch {
        // Ignore transient network errors; next scrape cycle retries
      }
    }

    void fetchLivePrices();
    return () => {
      active = false;
    };
  }, [providersParam, regionScope, refreshToken]);

  if (items.length === 0) {
    return null;
  }

  const renderTrackItems = (duplicate: boolean) => (
    <ul className="ticker-list" aria-hidden={duplicate || undefined}>
      {items.map((item) => {
        const deltaText =
          item.delta_pct > 0
            ? `▲ +${item.delta_pct.toFixed(2)}%`
            : item.delta_pct < 0
              ? `▼ ${item.delta_pct.toFixed(2)}%`
              : "• 0.00%";
        const deltaClass =
          item.delta_pct > 0
            ? "delta-up"
            : item.delta_pct < 0
              ? "delta-down"
              : "delta-flat";

        return (
          <li
            key={`${duplicate ? "dup-" : ""}${item.provider}-${item.region}-${item.instance_type}`}
            className="ticker-item"
          >
            <span className={`badge-provider provider-${item.provider.toLowerCase()}`}>
              {item.provider}
            </span>
            <span className="sku-mono ticker-sku">{item.instance_type}</span>
            <span className="ticker-region">{item.region}</span>
            <span className="ticker-price">
              {formatMoney(item.spot_price, currency, usdToInr, currency === "INR" ? 2 : 3)}/hr
            </span>
            <span className={`ticker-delta ${deltaClass}`}>{deltaText}</span>
          </li>
        );
      })}
    </ul>
  );

  return (
    <aside className="price-ticker-banner" aria-label="Live spot price ticker">
      <div className="ticker-badge">
        <span className="auto-scrape-dot" aria-hidden="true" />
        <span>LIVE SPOT</span>
      </div>

      <div className="ticker-viewport">
        <div className={`ticker-track ${isScrolling ? "is-scrolling" : "is-paused"}`}>
          {renderTrackItems(false)}
          {renderTrackItems(true)}
        </div>
      </div>

      <button
        type="button"
        className="ticker-toggle-btn"
        onClick={() => setIsScrolling((prev) => !prev)}
      >
        {isScrolling ? "Pause" : "Play"}
      </button>
    </aside>
  );
}
