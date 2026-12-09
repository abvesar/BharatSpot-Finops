import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  fetchLiveVolatility,
  fetchScraperStatus,
  optimizeWorkload,
  runScraperNow,
  updateScraperConfig,
} from "./api";
import { AlertsDrawer } from "./components/AlertsDrawer";
import { ClipboardToast } from "./components/ClipboardToast";
import { ClusterOverviewRow } from "./components/ClusterOverviewRow";
import { DashboardSkeleton } from "./components/DashboardSkeleton";
import { LiveVolatilityPanel } from "./components/LiveVolatilityPanel";
import { MethodologyModal } from "./components/MethodologyModal";
import { RankingTable, rowKeyOf } from "./components/RankingTable";
import { SpotHistoryChart } from "./components/SpotHistoryChart";
import { StrategyBar } from "./components/StrategyBar";
import { WelcomeOverview } from "./components/WelcomeOverview";
import type {
  CurrencyCode,
  LiveVolatilitySnapshot,
  NavSection,
  OptimizeResponse,
  RankedConfiguration,
  RegionScope,
  ScraperStatus,
  StorageStats,
  StrategyPreset,
  ThemeMode,
} from "./types";
import { exportRankingCsv } from "./utils/csvExport";
import { formatCompactMoney, formatISTTime, formatMoney } from "./utils/formatCurrency";

const THEME_STORAGE_KEY = "bharatspot-theme";
const WATCHLIST_STORAGE_KEY = "bharatspot-watchlist";

function readInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return "dark";
}

function readInitialWatchlist(): Set<string> {
  try {
    const raw = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(parsed.filter((v): v is string => typeof v === "string"));
      }
    }
  } catch {
    // Ignore storage access errors
  }
  return new Set();
}

const SECTION_TITLES: Record<NavSection, string> = {
  overview: "Spot Cost Optimizer",
  optimize: "Workload & Cluster Optimizer",
  volatility: "Live Volatility Telemetry",
  ranking: "Available Cluster Mixes",
  watchlist: "Saved Watchlist",
};

const NAV_TABS: Array<{ id: NavSection; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "optimize", label: "Optimize" },
  { id: "volatility", label: "Live Markets" },
  { id: "ranking", label: "Ranking" },
  { id: "watchlist", label: "Watchlist" },
];

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [activeNav, setActiveNav] = useState<NavSection>("overview");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [alertsOpen, setAlertsOpen] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [watchlistKeys, setWatchlistKeys] = useState<Set<string>>(readInitialWatchlist);

  const [currency, setCurrency] = useState<CurrencyCode>("INR");
  const [usdToInr, setUsdToInr] = useState<number>(84.5);
  const [regionScope, setRegionScope] = useState<RegionScope>("india");
  const [selectedProviders, setSelectedProviders] = useState<string[]>(["aws", "azure", "gcp"]);
  const [vcpus, setVcpus] = useState<number>(64);
  const [ramGb, setRamGb] = useState<number>(256);
  const [maxSlaBreach, setMaxSlaBreach] = useState<number>(1.0);
  const [downtimeLimit, setDowntimeLimit] = useState<number>(1.5);
  const [minGpuVram, setMinGpuVram] = useState<number>(0);
  const [discountPct, setDiscountPct] = useState<number>(0);
  const [includeGst, setIncludeGst] = useState<boolean>(false);

  const [data, setData] = useState<OptimizeResponse | null>(null);
  const [liveSnapshot, setLiveSnapshot] = useState<LiveVolatilitySnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<string>("");
  const [scraperStatus, setScraperStatus] = useState<ScraperStatus | null>(null);
  const [scrapingNow, setScrapingNow] = useState<boolean>(false);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const [methodologyOpen, setMethodologyOpen] = useState<boolean>(false);

  const lastSeenRunRef = useRef<number | null>(null);
  const refreshInFlightRef = useRef<boolean>(false);
  const latestParamsRef = useRef({
    selectedProviders,
    vcpus,
    ramGb,
    maxSlaBreach,
    downtimeLimit,
    regionScope,
    usdToInr,
    minGpuVram,
    includeGst,
    discountPct,
  });
  latestParamsRef.current = {
    selectedProviders,
    vcpus,
    ramGb,
    maxSlaBreach,
    downtimeLimit,
    regionScope,
    usdToInr,
    minGpuVram,
    includeGst,
    discountPct,
  };

  useEffect(() => {
    const root = document.documentElement;
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (theme === "system") {
      root.removeAttribute("data-theme");
      if (meta) meta.setAttribute("content", "light dark");
    } else {
      root.setAttribute("data-theme", theme);
      if (meta) meta.setAttribute("content", theme);
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage access errors
    }
  }, [theme]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY && (e.newValue === "light" || e.newValue === "dark" || e.newValue === "system")) {
        setTheme(e.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setLiveStatus(msg);
  }, []);

  const copyToClipboard = useCallback(
    async (text: string, label?: string) => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
        }
        showToast(label ? `Copied ${label} to the clipboard` : "Copied to the clipboard");
      } catch {
        showToast("Unable to access clipboard in this browser context");
      }
    },
    [showToast]
  );

  const runOptimization = useCallback(
    async (
      provList = latestParamsRef.current.selectedProviders,
      targetVcpus = latestParamsRef.current.vcpus,
      targetRam = latestParamsRef.current.ramGb,
      slaPct = latestParamsRef.current.maxSlaBreach,
      downtimeHrs = latestParamsRef.current.downtimeLimit,
      scope = latestParamsRef.current.regionScope,
      fxRate = latestParamsRef.current.usdToInr,
      useLiveFeed = true,
      options?: {
        saveArchive?: boolean;
        background?: boolean;
        archiveStatsOverride?: StorageStats | null;
        minGpuOverride?: number;
      }
    ) => {
      if (provList.length === 0) {
        if (!options?.background) {
          setError("Select at least one cloud provider to optimize.");
        }
        return;
      }
      if (options?.background && refreshInFlightRef.current) {
        return;
      }
      refreshInFlightRef.current = true;
      if (!options?.background) {
        setLoading(true);
        setError(null);
      }

      const paramsSnapshot = latestParamsRef.current;
      const saveArchive = options?.saveArchive ?? true;
      const effectiveMinGpu = options?.minGpuOverride ?? paramsSnapshot.minGpuVram;

      try {
        const json = await optimizeWorkload({
          providers: provList,
          vcpus: targetVcpus,
          ram_gb: targetRam,
          max_sla_breach_pct: slaPct,
          downtime_limit_hours: downtimeHrs,
          n_simulations: 10000,
          region_scope: scope,
          usd_to_inr: fxRate,
          use_live_feed: useLiveFeed,
          min_gpu_vram_gb: effectiveMinGpu,
          include_gst: paramsSnapshot.includeGst,
          discount_pct: paramsSnapshot.discountPct,
          save_archive: saveArchive,
        });
        if (options?.archiveStatsOverride) {
          json.storage_stats = options.archiveStatsOverride;
          json.metrics.storage_compression_ratio = options.archiveStatsOverride.compression_ratio;
        }
        setData(json);
        if (!options?.background) {
          if (json.top_recommendation) {
            setLiveStatus(
              `Simulation complete. Optimal mix is ${json.top_recommendation.Provider} ${json.top_recommendation.Instance_Type} in ${json.top_recommendation.Region_Label}.`
            );
          } else {
            setLiveStatus("Simulation complete. No instance met the SLA breach limit.");
          }
        }
      } catch (err) {
        if (!options?.background) {
          const message = err instanceof Error ? err.message : "Failed to run optimization";
          setError(message);
        }
      } finally {
        refreshInFlightRef.current = false;
        if (!options?.background) {
          setLoading(false);
        }
      }
    },
    []
  );

  const pollScraperStatus = useCallback(
    async (refreshOnAdvance = true) => {
      try {
        const status = await fetchScraperStatus();
        if (!status) return;
        setScraperStatus(status);

        if (lastSeenRunRef.current === null) {
          lastSeenRunRef.current = status.run_count;
        } else if (refreshOnAdvance && status.run_count > lastSeenRunRef.current) {
          lastSeenRunRef.current = status.run_count;
          await runOptimization(
            latestParamsRef.current.selectedProviders,
            latestParamsRef.current.vcpus,
            latestParamsRef.current.ramGb,
            latestParamsRef.current.maxSlaBreach,
            latestParamsRef.current.downtimeLimit,
            latestParamsRef.current.regionScope,
            latestParamsRef.current.usdToInr,
            true,
            {
              saveArchive: false,
              background: true,
              archiveStatsOverride: status.last_archive_stats,
            }
          );
        }
      } catch {
        // Ignore transient polling failures
      }
    },
    [runOptimization]
  );

  useEffect(() => {
    void pollScraperStatus(false);
    void runOptimization();
  }, [pollScraperStatus, runOptimization]);

  useEffect(() => {
    let active = true;
    const provParam =
      selectedProviders.length > 0 ? selectedProviders.join(",") : "aws,azure,gcp";
    void fetchLiveVolatility(provParam, regionScope, false).then((snap) => {
      if (active && snap) {
        setLiveSnapshot(snap);
      }
    });
    return () => {
      active = false;
    };
  }, [selectedProviders, regionScope, scraperStatus?.run_count]);

  useEffect(() => {
    const pollTimer = window.setInterval(() => {
      void pollScraperStatus(true);
    }, 3000);
    return () => window.clearInterval(pollTimer);
  }, [pollScraperStatus]);

  useEffect(() => {
    if (!scraperStatus?.enabled || !scraperStatus.next_run_at_ist) {
      setCountdownSec(null);
      return;
    }

    const nextAtMs = new Date(scraperStatus.next_run_at_ist).getTime();
    if (Number.isNaN(nextAtMs)) {
      setCountdownSec(null);
      return;
    }

    let triggeredAtZero = false;
    const updateCountdown = () => {
      const remaining = Math.max(0, Math.ceil((nextAtMs - Date.now()) / 1000));
      setCountdownSec(remaining);
      if (remaining === 0 && !triggeredAtZero) {
        triggeredAtZero = true;
        window.setTimeout(() => {
          void pollScraperStatus(true);
        }, 400);
      }
    };

    updateCountdown();
    const tickTimer = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(tickTimer);
  }, [scraperStatus, pollScraperStatus]);

  async function handleScrapeNow() {
    setScrapingNow(true);
    try {
      const nextStatus = await runScraperNow();
      setScraperStatus(nextStatus);
      lastSeenRunRef.current = nextStatus.run_count;
      await runOptimization(
        latestParamsRef.current.selectedProviders,
        latestParamsRef.current.vcpus,
        latestParamsRef.current.ramGb,
        latestParamsRef.current.maxSlaBreach,
        latestParamsRef.current.downtimeLimit,
        latestParamsRef.current.regionScope,
        latestParamsRef.current.usdToInr,
        true,
        {
          saveArchive: false,
          background: true,
          archiveStatsOverride: nextStatus.last_archive_stats,
        }
      );
      showToast(`Refreshed ${nextStatus.last_parsed_skus} SKUs from live telemetry`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run scraper");
    } finally {
      setScrapingNow(false);
    }
  }

  async function handleToggleAutoScrape() {
    if (!scraperStatus) return;
    try {
      const nextStatus = await updateScraperConfig({ enabled: !scraperStatus.enabled });
      if (!nextStatus) return;
      setScraperStatus(nextStatus);
      setLiveStatus(
        nextStatus.enabled
          ? `Auto-scrape enabled (every ${nextStatus.interval_sec}s).`
          : `${nextStatus.interval_sec}-second auto-scrape paused.`
      );
    } catch {
      // Ignore transient toggle errors
    }
  }

  function toggleProvider(id: string) {
    setSelectedProviders((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function handleApplyPreset(preset: StrategyPreset) {
    setVcpus(preset.vcpus);
    setRamGb(preset.ram);
    setMaxSlaBreach(preset.maxSlaBreach);
    setDowntimeLimit(preset.downtimeLimit);
    setMinGpuVram(preset.minGpuVram);
    void runOptimization(
      selectedProviders,
      preset.vcpus,
      preset.ram,
      preset.maxSlaBreach,
      preset.downtimeLimit,
      regionScope,
      usdToInr,
      true,
      { minGpuOverride: preset.minGpuVram }
    );
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void runOptimization();
  }

  function handleResetDefaults() {
    setSelectedProviders(["aws", "azure", "gcp"]);
    setRegionScope("india");
    setVcpus(64);
    setRamGb(256);
    setMaxSlaBreach(1.0);
    setDowntimeLimit(1.5);
    setUsdToInr(84.5);
    setMinGpuVram(0);
    setDiscountPct(0);
    setIncludeGst(false);
    setSearchQuery("");
    showToast("Parameters reset to production baseline");
    void runOptimization(["aws", "azure", "gcp"], 64, 256, 1.0, 1.5, "india", 84.5, true, {
      minGpuOverride: 0,
    });
  }

  function handleToggleWatchlist(row: RankedConfiguration) {
    const key = rowKeyOf(row);
    setWatchlistKeys((prev) => {
      const next = new Set(prev);
      const added = !next.has(key);
      if (added) {
        next.add(key);
      } else {
        next.delete(key);
      }
      try {
        window.localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify([...next]));
      } catch {
        // Ignore storage errors
      }
      showToast(
        added
          ? `Added ${row.Instance_Type} to Watchlist`
          : `Removed ${row.Instance_Type} from Watchlist`
      );
      return next;
    });
  }

  function formatConfigSummary(row: RankedConfiguration): string {
    return `${row.Provider} ${row.Instance_Type} (${row.Region_Label}) | ${row.Spot_Nodes} Spot + ${row.OD_Nodes} OD (${row.Total_Nodes} nodes) | ${formatMoney(row["Optimized_Hourly($)"], currency, usdToInr, 2)}/hr (-${row["Cost_Reduction(%)"].toFixed(1)}%) | SLA Breach ${row["SLA_Breach_Prob(%)"].toFixed(2)}%`;
  }

  function handleCopyRow(row: RankedConfiguration) {
    void copyToClipboard(formatConfigSummary(row));
  }

  function handleExportFromSidebar() {
    if (!data?.ranked_configurations.length) return;
    exportRankingCsv(data.ranked_configurations, currency, usdToInr);
    showToast(`Exported ${data.ranked_configurations.length} cluster mixes to CSV`);
  }

  const top = data?.top_recommendation ?? null;
  const topKey = top ? rowKeyOf(top) : null;
  const alertBadgeCount =
    (liveSnapshot?.summary.elevated_risk_count ?? 0) + (top ? 1 : 0);

  const strategyPanel = (
    <StrategyBar
      selectedProviders={selectedProviders}
      onToggleProvider={toggleProvider}
      regionScope={regionScope}
      onChangeRegionScope={setRegionScope}
      vcpus={vcpus}
      onChangeVcpus={setVcpus}
      ramGb={ramGb}
      onChangeRamGb={setRamGb}
      maxSlaBreach={maxSlaBreach}
      onChangeMaxSlaBreach={setMaxSlaBreach}
      downtimeLimit={downtimeLimit}
      onChangeDowntimeLimit={setDowntimeLimit}
      usdToInr={usdToInr}
      onChangeUsdToInr={setUsdToInr}
      minGpuVram={minGpuVram}
      onChangeMinGpuVram={setMinGpuVram}
      discountPct={discountPct}
      onChangeDiscountPct={setDiscountPct}
      includeGst={includeGst}
      onChangeIncludeGst={setIncludeGst}
      onApplyPreset={handleApplyPreset}
      onResetDefaults={handleResetDefaults}
      onSubmit={handleSubmit}
      loading={loading}
    />
  );

  const overviewRow = top && data ? (
    <ClusterOverviewRow
      data={data}
      top={top}
      currency={currency}
      usdToInr={usdToInr}
      liveSnapshot={liveSnapshot}
      isStarred={watchlistKeys.has(topKey ?? "")}
      onToggleStar={handleToggleWatchlist}
      onCopyConfig={handleCopyRow}
    />
  ) : null;

  const historyChart = top && data ? (
    <SpotHistoryChart
      resources={data.resources}
      rankedConfigs={data.ranked_configurations}
      currency={currency}
      usdToInr={usdToInr}
    />
  ) : null;

  return (
    <>
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main dashboard
      </a>

      <div role="status" aria-live="polite" aria-atomic="true" className="visually-hidden">
        {liveStatus}
      </div>

      <div className="app-shell">
        <header className="exchange-topbar">
          <div className="exchange-topbar-inner">
            <div className="exchange-brand-group">
              <button
                type="button"
                className="exchange-brand-btn"
                onClick={() => setActiveNav("overview")}
              >
                <span className="exchange-logo" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <rect x="3" y="3" width="18" height="18" rx="4" />
                    <path d="M7 15l3.5-4 3 2.5L17 9" stroke="#16c784" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                <span className="exchange-wordmark">
                  Bharat<strong>Spot</strong>
                </span>
              </button>

              {top && (
                <div className="exchange-header-stats">
                  <div className="header-stat-item">
                    <span className="header-stat-label">Top Pair ({top.Provider})</span>
                    <span className="header-stat-val">
                      <strong className="sku-mono">{top.Instance_Type}</strong>
                      <span className="val-green">
                        {formatMoney(top["Optimized_Hourly($)"], currency, usdToInr, 2)}/hr
                      </span>
                    </span>
                  </div>

                  <div className="header-stat-item">
                    <span className="header-stat-label">30-Day Spend</span>
                    <span className="header-stat-val">
                      <strong>{formatCompactMoney(top["Optimized_Hourly($)"] * 720, currency, usdToInr)}</strong>
                      <span className="val-green">
                        -{top["Cost_Reduction(%)"].toFixed(1)}% ↑
                      </span>
                    </span>
                  </div>

                  <div className="header-stat-item">
                    <span className="header-stat-label">SLA Breach</span>
                    <span className="header-stat-val">
                      <strong>{top["SLA_Breach_Prob(%)"].toFixed(2)}%</strong>
                      <span className="field-hint">
                        {top.Spot_Nodes}S + {top.OD_Nodes}OD
                      </span>
                    </span>
                  </div>
                </div>
              )}
            </div>

            <nav className="top-nav-tabs" aria-label="Primary sections">
              {NAV_TABS.map((tab) => {
                const isActive = activeNav === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    className={`top-nav-tab ${isActive ? "is-active" : ""}`}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => setActiveNav(tab.id)}
                  >
                    <span>{tab.label}</span>
                    {tab.id === "watchlist" && watchlistKeys.size > 0 && (
                      <span className="rail-count-badge">{watchlistKeys.size}</span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="exchange-controls">
              <div className="segmented-group" role="group" aria-label="Display currency">
                {(["INR", "USD"] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    className="seg-btn"
                    aria-pressed={currency === code}
                    onClick={() => setCurrency(code)}
                  >
                    {code === "INR" ? "₹ INR" : "$ USD"}
                  </button>
                ))}
              </div>

              <div className="rail-theme-pills" role="group" aria-label="Color theme">
                {(["dark", "light", "system"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={`rail-theme-btn ${theme === mode ? "is-active" : ""}`}
                    aria-pressed={theme === mode}
                    onClick={() => setTheme(mode)}
                  >
                    {mode === "dark" ? "Dark" : mode === "light" ? "Light" : "Auto"}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="bell-btn"
                aria-label="Open volatility notifications"
                aria-expanded={alertsOpen}
                onClick={() => setAlertsOpen(true)}
              >
                <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                  <path d="M15 6.8a5 5 0 0 0-10 0c0 5.5-2.3 7-2.3 7h14.6S15 12.3 15 6.8z" />
                  <path d="M8.5 16.5a1.8 1.8 0 0 0 3 0" />
                </svg>
                {alertBadgeCount > 0 && (
                  <span className="bell-badge">{Math.min(99, alertBadgeCount)}</span>
                )}
              </button>

              <button
                type="button"
                className="welcome-btn-green header-run-btn"
                disabled={loading}
                onClick={() => void runOptimization()}
              >
                {loading ? "Running..." : "Optimize"}
              </button>
            </div>
          </div>
        </header>

        <main className="main-stack">
          {activeNav === "overview" ? (
            <h1 id="main-content" tabIndex={-1} className="visually-hidden">
              {SECTION_TITLES.overview}
            </h1>
          ) : (
            <div className="sub-utility-bar">
              <div className="sub-utility-left">
                <h1 id="main-content" tabIndex={-1} className="topbar-title">
                  {SECTION_TITLES[activeNav]}
                </h1>
                {scraperStatus && (
                  <span className={`auto-scrape-pill ${scraperStatus.enabled ? "active" : ""}`}>
                    <span className="auto-scrape-dot" aria-hidden="true" />
                    <span>
                      {scraperStatus.enabled
                        ? `Live Sync (${scraperStatus.interval_sec}s) · #${scraperStatus.run_count}${
                            countdownSec !== null ? ` · ${countdownSec}s` : ""
                          }`
                        : `Sync Paused · #${scraperStatus.run_count}`}
                    </span>
                  </span>
                )}
                {data && (
                  <span className="topbar-sync-meta">
                    Synced {formatISTTime(data.storage_stats.timestamp) || "IST"}
                  </span>
                )}
              </div>

              <div className="sub-utility-right">
                {(activeNav === "ranking" || activeNav === "watchlist" || activeNav === "volatility") && (
                  <div className="topbar-search-wrap">
                    <svg
                      className="topbar-search-icon"
                      viewBox="0 0 18 18"
                      width="15"
                      height="15"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      aria-hidden="true"
                    >
                      <circle cx="8" cy="8" r="5.5" />
                      <path d="M12.2 12.2L16 16" strokeLinecap="round" />
                    </svg>
                    <label htmlFor="global-sku-search" className="visually-hidden">
                      Search instance SKU, cloud provider, or region
                    </label>
                    <input
                      id="global-sku-search"
                      type="search"
                      className="topbar-search-input"
                      placeholder="Search SKU, provider, or region..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>
                )}

                {scraperStatus && (
                  <button
                    type="button"
                    className="secondary-btn compact-btn"
                    aria-pressed={scraperStatus.enabled}
                    onClick={() => void handleToggleAutoScrape()}
                  >
                    {scraperStatus.enabled ? "Pause Sync" : "Resume Sync"}
                  </button>
                )}

                <button
                  type="button"
                  className="secondary-btn compact-btn"
                  disabled={scrapingNow}
                  onClick={() => void handleScrapeNow()}
                >
                  {scrapingNow ? "Refreshing..." : "Scrape Now"}
                </button>

                <button
                  type="button"
                  className="secondary-btn compact-btn"
                  onClick={handleExportFromSidebar}
                >
                  Export CSV
                </button>

                <button
                  type="button"
                  className="secondary-btn compact-btn"
                  onClick={() => setMethodologyOpen(true)}
                >
                  Methodology
                </button>
              </div>
            </div>
          )}

          {!data && loading && <DashboardSkeleton />}

          {error && (
            <div role="alert" className="error-banner">
              <span aria-hidden="true">!</span>
              <span>{error}</span>
            </div>
          )}

          {data && !top && (
            <div role="alert" className="error-banner">
              <span aria-hidden="true">!</span>
              <span>
                No instance configuration satisfied the {maxSlaBreach}% SLA breach constraint. Try
                increasing Max SLA Breach Probability or Downtime Cap.
              </span>
            </div>
          )}

          {activeNav === "overview" && top && data && (
            <WelcomeOverview
              data={data}
              top={top}
              liveSnapshot={liveSnapshot}
              currency={currency}
              usdToInr={usdToInr}
              vcpus={vcpus}
              ramGb={ramGb}
              maxSlaBreach={maxSlaBreach}
              regionScope={regionScope}
              loading={loading}
              onNavigateTab={(tab) => setActiveNav(tab)}
              onRunOptimize={() => void runOptimization()}
              onOpenMethodology={() => setMethodologyOpen(true)}
            />
          )}

          {activeNav === "optimize" && (
            <>
              <div className="terminal-desk-split">
                {strategyPanel}
                {historyChart}
              </div>
              {overviewRow}
            </>
          )}

          {activeNav === "volatility" && top && data && (
            <LiveVolatilityPanel
              providers={selectedProviders}
              regionScope={regionScope}
              currency={currency}
              usdToInr={usdToInr}
              searchQuery={searchQuery}
              onSyncOptimizer={() =>
                void runOptimization(
                  selectedProviders,
                  vcpus,
                  ramGb,
                  maxSlaBreach,
                  downtimeLimit,
                  regionScope,
                  usdToInr,
                  true
                )
              }
              onAnnounce={setLiveStatus}
              onSnapshotUpdate={setLiveSnapshot}
            />
          )}

          {(activeNav === "ranking" || activeNav === "watchlist") && top && data && (
            <RankingTable
              rows={data.ranked_configurations}
              topInstanceKey={topKey}
              currency={currency}
              usdToInr={usdToInr}
              searchQuery={searchQuery}
              watchlistKeys={watchlistKeys}
              watchlistOnly={activeNav === "watchlist"}
              onToggleWatchlist={handleToggleWatchlist}
              onCopyRow={handleCopyRow}
              onAnnounce={setLiveStatus}
            />
          )}
        </main>

        <footer className="app-footer">
          <span>
            BharatSpot FinOps · Multi-Cloud Spot &amp; SLA Optimizer (AWS, Azure, GCP)
          </span>
          <span>
            FX: 1 USD = ₹{usdToInr.toFixed(2)} · 720h Monthly Horizon · IST Timestamps
          </span>
        </footer>
      </div>

      <AlertsDrawer
        open={alertsOpen}
        onClose={() => setAlertsOpen(false)}
        snapshot={liveSnapshot}
        rankedConfigs={data?.ranked_configurations ?? []}
        currency={currency}
        usdToInr={usdToInr}
        onCopyText={(text, label) => void copyToClipboard(text, label)}
        onInspectRanking={() => setActiveNav("ranking")}
      />

      <ClipboardToast
        message={toastMessage}
        onDismiss={() => setToastMessage(null)}
      />

      <MethodologyModal open={methodologyOpen} onClose={() => setMethodologyOpen(false)} />
    </>
  );
}

export default App;
