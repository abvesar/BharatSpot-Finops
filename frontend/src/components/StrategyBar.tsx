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
          Workload Configuration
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
