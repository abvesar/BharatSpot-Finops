import { useEffect, useMemo, useState } from "react";
import type { CurrencyCode, RankedConfiguration } from "../types";
import { exportRankingCsv } from "../utils/csvExport";
import { formatMoney } from "../utils/formatCurrency";

type SortColumn =
  | "Instance_Type"
  | "Provider"
  | "Region_Label"
  | "Total_Nodes"
  | "Pure_OD_Hourly($)"
  | "Optimized_Hourly($)"
  | "Cost_Reduction(%)"
  | "Norm_Compute_Cost($)"
  | "Spot_Volatility"
  | "SLA_Breach_Prob(%)";

type SortDirection = "ascending" | "descending";

interface RankingTableProps {
  rows: RankedConfiguration[];
  topInstanceKey: string | null;
  currency: CurrencyCode;
  usdToInr: number;
  searchQuery?: string;
  watchlistKeys: Set<string>;
  watchlistOnly?: boolean;
  onToggleWatchlist: (row: RankedConfiguration) => void;
  onCopyRow?: (row: RankedConfiguration) => void;
  onAnnounce: (message: string) => void;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const PAGE_SIZE = 10;

export function rowKeyOf(row: RankedConfiguration): string {
  return `${row.Provider}-${row.Region}-${row.Instance_Type}`;
}

export function RankingTable({
  rows,
  topInstanceKey,
  currency,
  usdToInr,
  searchQuery = "",
  watchlistKeys,
  watchlistOnly = false,
  onToggleWatchlist,
  onCopyRow,
  onAnnounce,
}: RankingTableProps) {
  const [sortCol, setSortCol] = useState<SortColumn>("Optimized_Hourly($)");
  const [sortDir, setSortDir] = useState<SortDirection>("ascending");
  const [providerFilter, setProviderFilter] = useState<string>("all");
  const [page, setPage] = useState<number>(1);

  const columns: Array<{ key: SortColumn; label: string; type: "string" | "number" }> = [
    { key: "Instance_Type", label: "Instance SKU", type: "string" },
    { key: "Provider", label: "Provider", type: "string" },
    { key: "Region_Label", label: "Region", type: "string" },
    { key: "Total_Nodes", label: "Topology (Spot / OD)", type: "number" },
    { key: "Pure_OD_Hourly($)", label: `Pure OD (${currency}/hr)`, type: "number" },
    { key: "Optimized_Hourly($)", label: `Optimized (${currency}/hr)`, type: "number" },
    { key: "Cost_Reduction(%)", label: "Savings", type: "number" },
    { key: "Norm_Compute_Cost($)", label: `Norm. Cost (${currency})`, type: "number" },
    { key: "Spot_Volatility", label: "Volatility (σ)", type: "number" },
    { key: "SLA_Breach_Prob(%)", label: "SLA Breach", type: "number" },
  ];

  const filteredAndSorted = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (watchlistOnly && !watchlistKeys.has(rowKeyOf(r))) return false;
      if (providerFilter !== "all" && r.Provider.toLowerCase() !== providerFilter) return false;
      if (!query) return true;
      return (
        r.Instance_Type.toLowerCase().includes(query) ||
        r.Provider.toLowerCase().includes(query) ||
        r.Region_Label.toLowerCase().includes(query) ||
        r.Region.toLowerCase().includes(query)
      );
    });

    const factor = sortDir === "ascending" ? 1 : -1;
    const isNum = sortCol !== "Instance_Type" && sortCol !== "Provider" && sortCol !== "Region_Label";

    return [...filtered].sort((a, b) => {
      const va = a[sortCol];
      const vb = b[sortCol];
      if (isNum) {
        return factor * (Number(va) - Number(vb));
      }
      return factor * collator.compare(String(va), String(vb));
    });
  }, [rows, providerFilter, searchQuery, watchlistOnly, watchlistKeys, sortCol, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / PAGE_SIZE));

  useEffect(() => {
    setPage(1);
  }, [providerFilter, searchQuery, watchlistOnly, rows.length]);

  const safePage = Math.min(page, totalPages);
  const visibleRows = filteredAndSorted.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );

  function handleSort(col: SortColumn, label: string) {
    const nextDir: SortDirection =
      sortCol === col && sortDir === "ascending" ? "descending" : "ascending";
    setSortCol(col);
    setSortDir(nextDir);
    onAnnounce(`Sorted by ${label}, ${nextDir}, ${filteredAndSorted.length} rows`);
  }

  function handleExportCsv() {
    exportRankingCsv(filteredAndSorted, currency, usdToInr);
    onAnnounce(`Exported ${filteredAndSorted.length} rows to CSV.`);
  }

  const pageNumbers = useMemo(() => {
    if (totalPages <= 5) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const items: Array<number | "ellipsis"> = [1];
    if (safePage > 3) items.push("ellipsis");
    for (let p = Math.max(2, safePage - 1); p <= Math.min(totalPages - 1, safePage + 1); p++) {
      items.push(p);
    }
    if (safePage < totalPages - 2) items.push("ellipsis");
    items.push(totalPages);
    return items;
  }, [safePage, totalPages]);

  return (
    <section className="panel" aria-labelledby="ranking-table-heading">
      <div className="table-header-bar">
        <div>
          <h2 id="ranking-table-heading">
            {watchlistOnly ? "Watchlist Configurations" : "Available Cluster Mixes"}
          </h2>
          <p className="table-sub-caption">
            {filteredAndSorted.length} SLA-compliant topologies ranked by lowest blended spend
          </p>
        </div>
        <div className="table-actions">
          <label htmlFor="provider-filter" className="visually-hidden">
            Filter table by cloud provider
          </label>
          <select
            id="provider-filter"
            className="filter-select"
            value={providerFilter}
            onChange={(e) => setProviderFilter(e.target.value)}
          >
            <option value="all">All Providers ({rows.length})</option>
            <option value="aws">AWS</option>
            <option value="azure">Azure</option>
            <option value="gcp">GCP</option>
          </select>
          <button type="button" className="secondary-btn" onClick={handleExportCsv}>
            Export CSV
          </button>
        </div>
      </div>

      {filteredAndSorted.length === 0 ? (
        <div className="table-empty-state">
          <p>
            {watchlistOnly
              ? "Your watchlist is empty. Click the star icon on any cluster mix to pin it here."
              : "No cluster mixes match the current search or provider filter."}
          </p>
        </div>
      ) : (
        <>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="ranking-table-caption"
            className="table-wrapper"
          >
            <table className="ranking-table">
              <caption id="ranking-table-caption" className="visually-hidden">
                SLA-compliant Spot + On-Demand cluster topologies ranked by lowest hourly spend
              </caption>
              <thead>
                <tr>
                  {columns.map((col) => {
                    const isSorted = sortCol === col.key;
                    return (
                      <th
                        key={col.key}
                        scope="col"
                        data-type={col.type}
                        aria-sort={isSorted ? sortDir : undefined}
                      >
                        <button
                          type="button"
                          className="sort-btn"
                          aria-description="Sortable"
                          onClick={() => handleSort(col.key, col.label)}
                        >
                          <span>{col.label}</span>
                          <svg
                            className="sort-icon"
                            viewBox="0 0 16 16"
                            fill="currentColor"
                            aria-hidden="true"
                          >
                            <path d="M8 3.5l4.5 5.5h-9L8 3.5z" />
                          </svg>
                        </button>
                      </th>
                    );
                  })}
                  <th scope="col" className="th-action-col">
                    Watchlist
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => {
                  const key = rowKeyOf(row);
                  const isTop = key === topInstanceKey;
                  const isStarred = watchlistKeys.has(key);
                  return (
                    <tr key={key} className={isTop ? "top-row" : undefined}>
                      <th scope="row">
                        <span className="sku-cell">
                          {onCopyRow ? (
                            <button
                              type="button"
                              className="sku-link-btn sku-mono"
                              title="Copy configuration summary"
                              onClick={() => onCopyRow(row)}
                            >
                              {row.Instance_Type}
                            </button>
                          ) : (
                            <span className="sku-mono">{row.Instance_Type}</span>
                          )}
                          {isTop && <span className="optimal-tag">Optimal</span>}
                        </span>
                      </th>
                      <td>
                        <span className={`badge-provider provider-${row.Provider.toLowerCase()}`}>
                          {row.Provider}
                        </span>
                      </td>
                      <td>{row.Region_Label}</td>
                      <td>
                        {row.Spot_Nodes} Spot + {row.OD_Nodes} OD ({row.Total_Nodes})
                      </td>
                      <td>{formatMoney(row["Pure_OD_Hourly($)"], currency, usdToInr, 2)}</td>
                      <td>{formatMoney(row["Optimized_Hourly($)"], currency, usdToInr, 2)}</td>
                      <td>
                        <span className="status-pill safe">
                          -{row["Cost_Reduction(%)"].toFixed(1)}%
                        </span>
                      </td>
                      <td>
                        {formatMoney(
                          row["Norm_Compute_Cost($)"],
                          currency,
                          usdToInr,
                          currency === "INR" ? 3 : 5
                        )}
                      </td>
                      <td>{row.Spot_Volatility.toFixed(5)}</td>
                      <td>{row["SLA_Breach_Prob(%)"].toFixed(2)}%</td>
                      <td className="td-action-col">
                        <button
                          type="button"
                          className={`star-btn ${isStarred ? "is-starred" : ""}`}
                          aria-pressed={isStarred}
                          aria-label={
                            isStarred
                              ? `Remove ${row.Instance_Type} from watchlist`
                              : `Add ${row.Instance_Type} to watchlist`
                          }
                          onClick={() => onToggleWatchlist(row)}
                        >
                          <svg
                            viewBox="0 0 20 20"
                            width="16"
                            height="16"
                            fill={isStarred ? "currentColor" : "none"}
                            stroke="currentColor"
                            strokeWidth="1.7"
                            aria-hidden="true"
                          >
                            <path d="M10 2.5l2.3 4.7 5.2.7-3.7 3.7.9 5.2L10 14.3l-4.7 2.5.9-5.2-3.7-3.7 5.2-.7z" />
                          </svg>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <nav className="table-pagination" aria-label="Cluster mixes pagination">
              <button
                type="button"
                className="page-arrow-btn"
                disabled={safePage <= 1}
                aria-label="Previous page"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                ‹
              </button>
              {pageNumbers.map((item, idx) =>
                item === "ellipsis" ? (
                  <span key={`ell-${idx}`} className="page-ellipsis">
                    …
                  </span>
                ) : (
                  <button
                    key={item}
                    type="button"
                    className={`page-num-btn ${safePage === item ? "is-active" : ""}`}
                    aria-current={safePage === item ? "page" : undefined}
                    onClick={() => setPage(item)}
                  >
                    {item}
                  </button>
                )
              )}
              <button
                type="button"
                className="page-arrow-btn"
                disabled={safePage >= totalPages}
                aria-label="Next page"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                ›
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
