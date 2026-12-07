import type { CurrencyCode, RankedConfiguration } from "../types";

export function escapeCsvCell(value: string | number): string {
  const raw = String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function exportRankingCsv(
  rows: RankedConfiguration[],
  currency: CurrencyCode,
  usdToInr: number
): void {
  const headers = [
    "Provider",
    "Region",
    "Region_Label",
    "Instance_Type",
    "Total_Nodes",
    "Spot_Nodes",
    "OD_Nodes",
    `Pure_OD_Hourly_${currency}`,
    `Optimized_Hourly_${currency}`,
    "Cost_Reduction_Pct",
    "Spot_Volatility",
    "SLA_Breach_Prob_Pct",
  ];
  const mult = currency === "INR" ? usdToInr : 1;
  const csvRows = [
    headers.join(","),
    ...rows.map((r) =>
      [
        escapeCsvCell(r.Provider),
        escapeCsvCell(r.Region),
        escapeCsvCell(r.Region_Label),
        escapeCsvCell(r.Instance_Type),
        r.Total_Nodes,
        r.Spot_Nodes,
        r.OD_Nodes,
        (r["Pure_OD_Hourly($)"] * mult).toFixed(2),
        (r["Optimized_Hourly($)"] * mult).toFixed(2),
        r["Cost_Reduction(%)"].toFixed(2),
        r.Spot_Volatility.toFixed(5),
        r["SLA_Breach_Prob(%)"].toFixed(2),
      ].join(",")
    ),
  ];

  const blob = new Blob([csvRows.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `bharatspot-ranking-${currency.toLowerCase()}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
