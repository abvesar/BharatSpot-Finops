import type {
  LiveVolatilitySnapshot,
  OptimizeResponse,
  RegionScope,
  ScraperStatus,
} from "./types";

export interface OptimizePayload {
  providers: string[];
  vcpus: number;
  ram_gb: number;
  max_sla_breach_pct: number;
  downtime_limit_hours: number;
  n_simulations: number;
  region_scope: RegionScope;
  usd_to_inr: number;
  use_live_feed: boolean;
  min_gpu_vram_gb: number;
  include_gst: boolean;
  discount_pct: number;
  save_archive: boolean;
}

export interface ScraperConfigPayload {
  enabled?: boolean;
  interval_sec?: number;
}

export async function optimizeWorkload(payload: OptimizePayload): Promise<OptimizeResponse> {
  const resp = await fetch("/api/optimize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({}));
    throw new Error(errBody.detail || `Optimization failed (HTTP ${resp.status})`);
  }
  return resp.json();
}

export async function fetchScraperStatus(): Promise<ScraperStatus | null> {
  const resp = await fetch("/api/scraper/status");
  if (!resp.ok) return null;
  return resp.json();
}

export async function runScraperNow(): Promise<ScraperStatus> {
  const resp = await fetch("/api/scraper/run", { method: "POST" });
  if (!resp.ok) {
    throw new Error(`Scrape failed (HTTP ${resp.status})`);
  }
  return resp.json();
}

export async function updateScraperConfig(
  payload: ScraperConfigPayload
): Promise<ScraperStatus | null> {
  const resp = await fetch("/api/scraper/config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) return null;
  return resp.json();
}

export async function fetchLiveVolatility(
  providersParam: string,
  regionScope: RegionScope,
  advance = false
): Promise<LiveVolatilitySnapshot | null> {
  const resp = await fetch(
    `/api/volatility/live?providers=${encodeURIComponent(providersParam)}&region_scope=${regionScope}&advance=${advance}`
  );
  if (!resp.ok) return null;
  return resp.json();
}

export function buildVolatilityStreamUrl(
  providersParam: string,
  regionScope: RegionScope,
  intervalSec: number,
  shockMultiplier: number
): string {
  return `/api/volatility/stream?providers=${encodeURIComponent(providersParam)}&region_scope=${regionScope}&interval_sec=${intervalSec}&shock=${shockMultiplier}`;
}
