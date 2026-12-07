import type { CurrencyCode, ThemeMode } from "../types";

interface AppHeaderProps {
  currency: CurrencyCode;
  theme: ThemeMode;
  onCurrencyChange: (currency: CurrencyCode) => void;
  onThemeChange: (theme: ThemeMode) => void;
  onOpenMethodology: () => void;
}

export function AppHeader({
  currency,
  theme,
  onCurrencyChange,
  onThemeChange,
  onOpenMethodology,
}: AppHeaderProps) {
  return (
    <header className="app-header">
      <div className="header-inner">
        <div className="brand-lockup">
          <span className="brand-badge" aria-hidden="true">
            IN
          </span>
          <div>
            <div className="brand-title-row">
              <span className="brand-title">BharatSpot FinOps</span>
              <span className="region-tag">India Cloud Economics</span>
              <span className="sim-badge" title="Using seeded and stochastic simulated pricing telemetry">
                Simulated Telemetry
              </span>
            </div>
            <div className="brand-subtitle">
              Mumbai · Hyderabad · Pune · Chennai · Delhi NCR · 10,000-Run Monte Carlo Engine
            </div>
          </div>
        </div>

        <div className="header-controls">
          <button type="button" className="secondary-btn" onClick={onOpenMethodology}>
            Methodology
          </button>

          <div className="segmented-group" role="group" aria-label="Display currency">
            {(["INR", "USD"] as const).map((code) => (
              <button
                key={code}
                type="button"
                className="seg-btn"
                aria-pressed={currency === code}
                onClick={() => onCurrencyChange(code)}
              >
                {code === "INR" ? "₹ INR" : "$ USD"}
              </button>
            ))}
          </div>

          <div className="segmented-group" role="group" aria-label="Color theme">
            {(["system", "light", "dark"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className="seg-btn"
                aria-pressed={theme === mode}
                onClick={() => onThemeChange(mode)}
              >
                {mode[0].toUpperCase() + mode.slice(1)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </header>
  );
}
