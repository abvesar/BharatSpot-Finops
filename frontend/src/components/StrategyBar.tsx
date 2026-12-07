import { FormEvent, useState } from "react";
import { ALL_PROVIDERS, STRATEGY_PRESETS } from "../constants/workload";
import type { RegionScope, StrategyPreset } from "../types";

interface StrategyBarProps {
  selectedProviders: string[];
  onToggleProvider: (id: string) => void;
  regionScope: RegionScope;
  onChangeRegionScope: (scope: RegionScope) => void;
  vcpus: number;
  onChangeVcpus: (v: number) => void;
  ramGb: number;
  onChangeRamGb: (v: number) => void;
  maxSlaBreach: number;
  onChangeMaxSlaBreach: (v: number) => void;
  downtimeLimit: number;
  onChangeDowntimeLimit: (v: number) => void;
  usdToInr: number;
  onChangeUsdToInr: (v: number) => void;
  minGpuVram: number;
  onChangeMinGpuVram: (v: number) => void;
  discountPct: number;
  onChangeDiscountPct: (v: number) => void;
  includeGst: boolean;
  onChangeIncludeGst: (v: boolean) => void;
  onApplyPreset: (preset: StrategyPreset) => void;
  onResetDefaults: () => void;
  onSubmit: (e: FormEvent) => void;
  loading: boolean;
}

function PresetBadgeIcon({ icon, color }: { icon: StrategyPreset["icon"]; color: string }) {
  return (
    <span
      className="strategy-icon-circle"
      style={{
        backgroundColor: `color-mix(in oklab, ${color} 18%, var(--surface-alt))`,
        borderColor: `color-mix(in oklab, ${color} 45%, var(--border))`,
        color,
      }}
      aria-hidden="true"
    >
      {icon === "startup" && (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
        </svg>
      )}
      {icon === "production" && (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="4" width="18" height="6" rx="1.5" />
          <rect x="3" y="14" width="18" height="6" rx="1.5" />
          <circle cx="7" cy="7" r="1" fill="currentColor" />
          <circle cx="7" cy="17" r="1" fill="currentColor" />
        </svg>
      )}
      {icon === "scale" && (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 17l6-6 4 4 8-8" />
          <path d="M15 7h6v6" />
        </svg>
      )}
      {icon === "enterprise" && (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z" />
          <path d="M9.5 12l2 2 3.5-4" />
        </svg>
      )}
      {icon === "gpu" && (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <rect x="6" y="6" width="12" height="12" rx="2" />
          <path d="M9 1v3M15 1v3M9 20v3M15 20v3M1 9h3M1 15h3M20 9h3M20 15h3" />
        </svg>
      )}
      {icon === "batch" && (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="8" />
          <path d="M12 8v8M9.5 10.5c0-1 1.1-1.5 2.5-1.5s2.5.6 2.5 1.5-1.1 1.4-2.5 1.5-2.5.6-2.5 1.5 1.1 1.5 2.5 1.5 2.5-.5 2.5-1.5" />
        </svg>
      )}
    </span>
  );
}

export function StrategyBar({
  selectedProviders,
  onToggleProvider,
  regionScope,
  onChangeRegionScope,
  vcpus,
  onChangeVcpus,
  ramGb,
  onChangeRamGb,
  maxSlaBreach,
  onChangeMaxSlaBreach,
  downtimeLimit,
  onChangeDowntimeLimit,
  usdToInr,
  onChangeUsdToInr,
  minGpuVram,
  onChangeMinGpuVram,
  discountPct,
  onChangeDiscountPct,
  includeGst,
  onChangeIncludeGst,
  onApplyPreset,
  onResetDefaults,
  onSubmit,
  loading,
}: StrategyBarProps) {
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);

  const activePresetId =
    STRATEGY_PRESETS.find(
      (p) =>
        p.vcpus === vcpus &&
        p.ram === ramGb &&
        Math.abs(p.maxSlaBreach - maxSlaBreach) < 0.05 &&
        p.minGpuVram === minGpuVram
    )?.id ?? null;

  return (
    <section className="panel strategy-panel" aria-labelledby="strategy-heading">
      <div className="strategy-header-row">
        <h2 id="strategy-heading" className="strategy-title">
          Quickly define your cluster strategy
        </h2>
        <span className="strategy-current-summary">
          {vcpus} vCPU · {ramGb} GB · ≤{maxSlaBreach.toFixed(1)}% SLA ·{" "}
          {regionScope === "india" ? "India" : "Global"}
        </span>
      </div>

      <div className="strategy-grid" role="group" aria-label="Cluster strategy presets">
        {STRATEGY_PRESETS.map((preset) => {
          const isSelected = activePresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              className={`strategy-card ${isSelected ? "is-selected" : ""}`}
              aria-pressed={isSelected}
              onClick={() => onApplyPreset(preset)}
            >
              <span className="strategy-card-name">{preset.title}</span>
              <PresetBadgeIcon icon={preset.icon} color={preset.accent} />
              <span className="strategy-card-desc">{preset.description}</span>
            </button>
          );
        })}
      </div>

      <form onSubmit={onSubmit}>
        {advancedOpen && (
          <div className="advanced-drawer" id="advanced-strategy-fields">
            <div className="advanced-grid">
              <fieldset className="fieldset-group">
                <legend>Cloud Providers</legend>
                <div className="provider-checks">
                  {ALL_PROVIDERS.map((prov) => (
                    <label
                      key={prov.id}
                      htmlFor={`prov-${prov.id}`}
                      className={`check-label provider-pill ${selectedProviders.includes(prov.id) ? "selected" : ""}`}
                    >
                      <input
                        id={`prov-${prov.id}`}
                        type="checkbox"
                        checked={selectedProviders.includes(prov.id)}
                        onChange={() => onToggleProvider(prov.id)}
                      />
                      <span>{prov.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className="fieldset-group">
                <legend>Region Scope</legend>
                <div className="scope-options">
                  <label htmlFor="scope-india" className="radio-label">
                    <input
                      id="scope-india"
                      type="radio"
                      name="region-scope"
                      checked={regionScope === "india"}
                      onChange={() => onChangeRegionScope("india")}
                    />
                    <span>India Only (6 regions)</span>
                  </label>
                  <label htmlFor="scope-all" className="radio-label">
                    <input
                      id="scope-all"
                      type="radio"
                      name="region-scope"
                      checked={regionScope === "all"}
                      onChange={() => onChangeRegionScope("all")}
                    />
                    <span>India + US (9 regions)</span>
                  </label>
                </div>
              </fieldset>

              <div className="field-group">
                <label htmlFor="vcpus-input">Target vCPUs</label>
                <input
                  id="vcpus-input"
                  type="number"
                  min={1}
                  max={4096}
                  required
                  value={vcpus}
                  onChange={(e) => onChangeVcpus(Math.max(1, Number(e.target.value) || 1))}
                />
              </div>

              <div className="field-group">
                <label htmlFor="ram-input">Target RAM (GB)</label>
                <input
                  id="ram-input"
                  type="number"
                  min={1}
                  max={32768}
                  step={1}
                  required
                  value={ramGb}
                  onChange={(e) => onChangeRamGb(Math.max(1, Number(e.target.value) || 1))}
                />
              </div>

              <div className="field-group">
                <div className="field-label-row">
                  <label htmlFor="sla-range">Max SLA Breach</label>
                  <span>{maxSlaBreach.toFixed(1)}%</span>
                </div>
                <input
                  id="sla-range"
                  type="range"
                  min={0}
                  max={15}
                  step={0.5}
                  value={maxSlaBreach}
                  onChange={(e) => onChangeMaxSlaBreach(Number(e.target.value))}
                />
              </div>

              <div className="field-group">
                <label htmlFor="downtime-input">Downtime Cap (h)</label>
                <input
                  id="downtime-input"
                  type="number"
                  min={0.1}
                  max={720}
                  step={0.1}
                  required
                  value={downtimeLimit}
                  onChange={(e) =>
                    onChangeDowntimeLimit(Math.max(0.1, Number(e.target.value) || 0.1))
                  }
                />
              </div>

              <div className="field-group">
                <label htmlFor="fx-input">USD → INR Rate</label>
                <input
                  id="fx-input"
                  type="number"
                  min={50}
                  max={200}
                  step={0.25}
                  required
                  value={usdToInr}
                  onChange={(e) =>
                    onChangeUsdToInr(Math.max(50, Number(e.target.value) || 84.5))
                  }
                />
              </div>

              <div className="field-group">
                <label htmlFor="gpu-select">GPU Requirement</label>
                <select
                  id="gpu-select"
                  value={minGpuVram}
                  onChange={(e) => onChangeMinGpuVram(Number(e.target.value))}
                >
                  <option value={0}>Any (CPU / GPU)</option>
                  <option value={16}>16+ GB VRAM</option>
                  <option value={24}>24+ GB VRAM</option>
                </select>
              </div>

              <div className="field-group">
                <label htmlFor="discount-input">EDP / CUD Disc. (%)</label>
                <input
                  id="discount-input"
                  type="number"
                  min={0}
                  max={60}
                  step={1}
                  value={discountPct}
                  onChange={(e) =>
                    onChangeDiscountPct(Math.max(0, Math.min(60, Number(e.target.value) || 0)))
                  }
                />
              </div>

              <div className="field-group field-checkbox-align">
                <label htmlFor="gst-checkbox" className="check-label">
                  <input
                    id="gst-checkbox"
                    type="checkbox"
                    checked={includeGst}
                    onChange={(e) => onChangeIncludeGst(e.target.checked)}
                  />
                  <span>18% India GST (SAC 998315)</span>
                </label>
              </div>
            </div>
          </div>
        )}

        <div className="strategy-footer-bar">
          <div className="strategy-footer-spacer" aria-hidden="true" />
          <button
            type="button"
            className={`advanced-toggle-btn ${advancedOpen ? "is-active" : ""}`}
            aria-expanded={advancedOpen}
            aria-controls="advanced-strategy-fields"
            onClick={() => setAdvancedOpen((prev) => !prev)}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M2 4h12M4 8h8M6 12h4" />
            </svg>
            <span>Advanced mode</span>
          </button>

          <div className="strategy-cta-group">
            <button type="button" className="ghost-clear-btn" onClick={onResetDefaults}>
              Clear All
            </button>
            <button type="submit" className="cyan-search-btn" disabled={loading}>
              {loading ? "Running..." : "Optimize"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
