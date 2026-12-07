import { FormEvent } from "react";
import { ALL_PROVIDERS, WORKLOAD_PRESETS } from "../constants/workload";
import type { RegionScope } from "../types";

interface WorkloadSidebarProps {
  selectedProviders: string[];
  regionScope: RegionScope;
  vcpus: number;
  ramGb: number;
  maxSlaBreach: number;
  downtimeLimit: number;
  usdToInr: number;
  loading: boolean;
  onToggleProvider: (id: string) => void;
  onRegionScopeChange: (scope: RegionScope) => void;
  onPresetSelect: (vcpus: number, ramGb: number) => void;
  onVcpusChange: (vcpus: number) => void;
  onRamGbChange: (ramGb: number) => void;
  onMaxSlaBreachChange: (val: number) => void;
  onDowntimeLimitChange: (val: number) => void;
  onUsdToInrChange: (val: number) => void;
  onResetDefaults: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function WorkloadSidebar({
  selectedProviders,
  regionScope,
  vcpus,
  ramGb,
  maxSlaBreach,
  downtimeLimit,
  usdToInr,
  loading,
  onToggleProvider,
  onRegionScopeChange,
  onPresetSelect,
  onVcpusChange,
  onRamGbChange,
  onMaxSlaBreachChange,
  onDowntimeLimitChange,
  onUsdToInrChange,
  onResetDefaults,
  onSubmit,
}: WorkloadSidebarProps) {
  return (
    <aside className="panel sidebar-panel" aria-labelledby="workload-config-heading">
      <div className="sidebar-header-row">
        <h2 id="workload-config-heading" className="panel-heading">
          Workload &amp; SLA Parameters
        </h2>
        <button type="button" className="link-reset-btn" onClick={onResetDefaults}>
          Reset
        </button>
      </div>

      <form className="config-form" onSubmit={onSubmit}>
        <fieldset className="fieldset-group">
          <legend>Cloud Providers</legend>
          <div className="provider-checks">
            {ALL_PROVIDERS.map((prov) => (
              <label key={prov.id} htmlFor={`prov-${prov.id}`} className="check-label">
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
                onChange={() => onRegionScopeChange("india")}
              />
              <span>India Data Centres Only (6 regions)</span>
            </label>
            <label htmlFor="scope-all" className="radio-label">
              <input
                id="scope-all"
                type="radio"
                name="region-scope"
                checked={regionScope === "all"}
                onChange={() => onRegionScopeChange("all")}
              />
              <span>India + US Benchmarks (9 regions)</span>
            </label>
          </div>
        </fieldset>

        <div className="field-group">
          <span className="field-hint">Cluster sizing presets</span>
          <div className="preset-row">
            {WORKLOAD_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="preset-btn"
                onClick={() => onPresetSelect(preset.vcpus, preset.ram)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="field-row-2">
          <div className="field-group">
            <label htmlFor="vcpus-input">Target vCPUs</label>
            <input
              id="vcpus-input"
              type="number"
              min={1}
              max={4096}
              required
              value={vcpus}
              onChange={(e) => onVcpusChange(Math.max(1, Number(e.target.value) || 1))}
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
              onChange={(e) => onRamGbChange(Math.max(1, Number(e.target.value) || 1))}
            />
          </div>
        </div>

        <div className="field-group">
          <div className="field-label-row">
            <label htmlFor="sla-range">Max SLA Breach Probability</label>
            <span>{maxSlaBreach.toFixed(1)}%</span>
          </div>
          <p id="sla-hint" className="field-hint">
            Maximum allowed breach rate across 10,000 30-day runs
          </p>
          <input
            id="sla-range"
            type="range"
            min={0}
            max={15}
            step={0.5}
            aria-describedby="sla-hint"
            value={maxSlaBreach}
            onChange={(e) => onMaxSlaBreachChange(Number(e.target.value))}
          />
        </div>

        <div className="field-row-2">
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
              onChange={(e) => onDowntimeLimitChange(Math.max(0.1, Number(e.target.value) || 0.1))}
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
              onChange={(e) => onUsdToInrChange(Math.max(50, Number(e.target.value) || 84.5))}
            />
          </div>
        </div>

        <button type="submit" className="primary-btn" disabled={loading}>
          {loading ? "Running 10,000 Simulations..." : "Run Spot Optimization"}
        </button>
      </form>
    </aside>
  );
}
