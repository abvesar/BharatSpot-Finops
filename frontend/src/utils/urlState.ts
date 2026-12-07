import { ALL_PROVIDERS, DEFAULT_WORKLOAD_CONFIG } from "../constants/workload";
import type { CurrencyCode, RegionScope, WorkloadConfig } from "../types";

const VALID_PROVIDER_IDS = new Set<string>(ALL_PROVIDERS.map((p) => p.id));

function clampNumber(raw: string | null, min: number, max: number, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function readWorkloadFromUrl(search = window.location.search): WorkloadConfig {
  const params = new URLSearchParams(search);

  const rawProviders = params.get("providers");
  const parsedProviders = rawProviders
    ? rawProviders
        .split(",")
        .map((p) => p.trim().toLowerCase())
        .filter((p) => VALID_PROVIDER_IDS.has(p))
    : [];

  const scopeParam = params.get("scope");
  const regionScope: RegionScope =
    scopeParam === "all" || scopeParam === "india"
      ? scopeParam
      : DEFAULT_WORKLOAD_CONFIG.regionScope;

  const currParam = params.get("currency");
  const currency: CurrencyCode =
    currParam === "USD" || currParam === "INR" ? currParam : DEFAULT_WORKLOAD_CONFIG.currency;

  return {
    providers: parsedProviders.length > 0 ? parsedProviders : [...DEFAULT_WORKLOAD_CONFIG.providers],
    regionScope,
    vcpus: Math.round(clampNumber(params.get("vcpus"), 1, 4096, DEFAULT_WORKLOAD_CONFIG.vcpus)),
    ramGb: clampNumber(params.get("ram"), 1, 32768, DEFAULT_WORKLOAD_CONFIG.ramGb),
    maxSlaBreach: clampNumber(params.get("sla"), 0, 15, DEFAULT_WORKLOAD_CONFIG.maxSlaBreach),
    downtimeLimit: clampNumber(
      params.get("downtime"),
      0.1,
      720,
      DEFAULT_WORKLOAD_CONFIG.downtimeLimit
    ),
    usdToInr: clampNumber(params.get("fx"), 50, 200, DEFAULT_WORKLOAD_CONFIG.usdToInr),
    currency,
  };
}

export function buildSearchParams(config: WorkloadConfig): URLSearchParams {
  const params = new URLSearchParams();
  params.set("providers", config.providers.join(","));
  params.set("scope", config.regionScope);
  params.set("vcpus", String(config.vcpus));
  params.set("ram", String(config.ramGb));
  params.set("sla", config.maxSlaBreach.toFixed(1));
  params.set("downtime", config.downtimeLimit.toFixed(1));
  params.set("fx", config.usdToInr.toFixed(2));
  params.set("currency", config.currency);
  return params;
}

export function syncWorkloadToUrl(config: WorkloadConfig): void {
  const params = buildSearchParams(config);
  const nextUrl = `${window.location.pathname}?${params.toString()}`;
  window.history.replaceState(null, "", nextUrl);
}
