import type { NavSection, ThemeMode } from "../types";

interface NavSidebarProps {
  activeNav: NavSection;
  onSelectNav: (section: NavSection) => void;
  vcpus: number;
  ramGb: number;
  regionScope: "india" | "all";
  watchlistCount: number;
  theme: ThemeMode;
  onChangeTheme: (mode: ThemeMode) => void;
  onOpenMethodology: () => void;
  onExportCsv: () => void;
  onScrapeNow: () => void;
  scrapingNow: boolean;
  onRunOptimize: () => void;
  loading: boolean;
  onCopySummary: () => void;
  onResetDefaults: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "details", label: "Cluster Details" },
  { id: "volatility", label: "Live Volatility" },
  { id: "ranking", label: "Provider Ranking" },
  { id: "watchlist", label: "Watchlist" },
];

function NavIcon({ id }: { id: NavSection }) {
  switch (id) {
    case "overview":
      return (
        <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <rect x="2.5" y="2.5" width="6" height="6" rx="1.5" />
          <rect x="11.5" y="2.5" width="6" height="6" rx="1.5" />
          <rect x="2.5" y="11.5" width="6" height="6" rx="1.5" />
          <rect x="11.5" y="11.5" width="6" height="6" rx="1.5" />
        </svg>
      );
    case "details":
      return (
        <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <circle cx="10" cy="10" r="7" />
          <path d="M10 3v7l5 3" />
        </svg>
      );
    case "volatility":
      return (
        <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 11h3l2.2-5 3.6 8 2.2-5H18" />
        </svg>
      );
    case "ranking":
      return (
        <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
          <path d="M3 5h14M3 10h14M3 15h9" />
        </svg>
      );
    case "watchlist":
      return (
        <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 2.5l2.3 4.7 5.2.7-3.7 3.7.9 5.2L10 14.3l-4.7 2.5.9-5.2-3.7-3.7 5.2-.7z" />
        </svg>
      );
  }
}

export function NavSidebar({
  activeNav,
  onSelectNav,
  vcpus,
  ramGb,
  regionScope,
  watchlistCount,
  theme,
  onChangeTheme,
  onOpenMethodology,
  onExportCsv,
  onScrapeNow,
  scrapingNow,
  onRunOptimize,
  loading,
  onCopySummary,
  onResetDefaults,
  mobileOpen,
  onCloseMobile,
}: NavSidebarProps) {
  return (
    <>
      {mobileOpen && (
        <div
          className="rail-backdrop"
          aria-hidden="true"
          onClick={onCloseMobile}
        />
      )}
      <aside
        className={`nav-rail ${mobileOpen ? "is-open" : ""}`}
        aria-label="Primary navigation"
      >
        <div className="rail-top">
          <div className="rail-brand">
            <span className="rail-logo" aria-hidden="true">
              <svg viewBox="0 0 32 32" width="28" height="28" fill="none">
                <path
                  d="M16 3L27 9.3v13.4L16 29 5 22.7V9.3L16 3z"
                  fill="url(#bspotCube)"
                  stroke="#38bdf8"
                  strokeWidth="1.6"
                />
                <path d="M16 3v13m0 0l11-6.7M16 16L5 9.3" stroke="#e0f2fe" strokeOpacity="0.65" strokeWidth="1.4" />
                <defs>
                  <linearGradient id="bspotCube" x1="5" y1="3" x2="27" y2="29" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#0ea5e9" />
                    <stop offset="1" stopColor="#0284c7" stopOpacity="0.45" />
                  </linearGradient>
                </defs>
              </svg>
            </span>
            <span className="rail-wordmark">
              Bharat<strong>Spot</strong>
            </span>
            <button
              type="button"
              className="rail-mobile-close"
              aria-label="Close navigation menu"
              onClick={onCloseMobile}
            >
              ×
            </button>
          </div>

          <div className="rail-profile-card">
            <div className="rail-avatar" aria-hidden="true">
              IN
            </div>
            <div className="rail-profile-meta">
              <span className="rail-profile-id">
                {vcpus} vCPU · {ramGb} GB
              </span>
              <span className="rail-profile-sub">
                {regionScope === "india" ? "India 6 Regions" : "Global 9 Regions"}
              </span>
            </div>
            <div className="rail-profile-actions">
              <button
                type="button"
                className="icon-ghost-btn"
                title="Copy optimal mix summary"
                aria-label="Copy optimal mix summary"
                onClick={onCopySummary}
              >
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <rect x="5" y="5" width="8.5" height="8.5" rx="1.5" />
                  <path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" />
                </svg>
              </button>
              <button
                type="button"
                className="icon-ghost-btn"
                title="Reset parameters"
                aria-label="Reset parameters"
                onClick={onResetDefaults}
              >
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                  <path d="M2.5 8a5.5 5.5 0 1 1 1.4 3.7" />
                  <path d="M2.5 4.5v3.5H6" />
                </svg>
              </button>
            </div>
          </div>

          <div className="rail-section-label">FinOps Panel</div>
          <nav className="rail-nav">
            {NAV_ITEMS.map((item) => {
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`rail-nav-item ${active ? "is-active" : ""}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => {
                    onSelectNav(item.id);
                    onCloseMobile();
                  }}
                >
                  <NavIcon id={item.id} />
                  <span>{item.label}</span>
                  {item.id === "watchlist" && watchlistCount > 0 && (
                    <span className="rail-count-badge">{watchlistCount}</span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="rail-divider" />
          <div className="rail-section-label">··· More</div>
          <div className="rail-secondary-links">
            <button type="button" className="rail-text-link" onClick={onOpenMethodology}>
              Simulation Methodology
            </button>
            <button type="button" className="rail-text-link" onClick={onExportCsv}>
              Export Ranking CSV
            </button>
            <button
              type="button"
              className="rail-text-link"
              disabled={scrapingNow}
              onClick={onScrapeNow}
            >
              {scrapingNow ? "Refreshing Telemetry..." : "Scrape Live Prices"}
            </button>
          </div>
        </div>

        <div className="rail-bottom">
          <div className="rail-theme-row">
            <span className="rail-theme-label">Theme</span>
            <div className="rail-theme-pills" role="group" aria-label="Color theme">
              {(["dark", "light", "system"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`rail-theme-btn ${theme === mode ? "is-active" : ""}`}
                  aria-pressed={theme === mode}
                  onClick={() => onChangeTheme(mode)}
                >
                  {mode === "dark" ? "Dark" : mode === "light" ? "Light" : "Auto"}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            className="cyan-cta-btn"
            disabled={loading}
            onClick={onRunOptimize}
          >
            {loading ? "Simulating..." : "Run Optimization"}
          </button>

          <p className="rail-copyright">
            BharatSpot FinOps · India Multi-Cloud Cost Engine
          </p>
        </div>
      </aside>
    </>
  );
}
