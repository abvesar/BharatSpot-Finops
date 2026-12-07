import { useState } from "react";
import type { OptimizeResponse } from "../types";
import { formatISTTime } from "../utils/formatCurrency";

interface DashboardToolbarProps {
  data: OptimizeResponse | null;
  onShareUrl: () => Promise<boolean>;
}

export function DashboardToolbar({ data, onShareUrl }: DashboardToolbarProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    const ok = await onShareUrl();
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <div className="page-title-row">
      <div>
        <p className="page-eyebrow">FinOps Execution Dashboard</p>
        <h1 id="main-content" tabIndex={-1}>
          India Cloud Spot Optimization &amp; SLA Risk
        </h1>
      </div>

      <div className="meta-pills">
        {data && (
          <>
            <span className="archive-pill">
              Updated: {formatISTTime(data.storage_stats.timestamp) || "IST"}
            </span>
            <span className="archive-pill">
              {data.storage_stats.archive_format === "skipped"
                ? "Stateless Run (No Disk Write)"
                : `Parquet Snapshot: ${data.storage_stats.parquet_bytes}B (${data.metrics.storage_compression_ratio}x)`}
            </span>
          </>
        )}
        <button type="button" className="secondary-btn compact-btn" onClick={() => void handleCopy()}>
          {copied ? "Link Copied" : "Share Scenario"}
        </button>
      </div>
    </div>
  );
}
