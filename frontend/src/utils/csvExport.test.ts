import { describe, expect, it } from "vitest";
import { escapeCsvCell } from "./csvExport";

describe("csvExport", () => {
  it("neutralizes spreadsheet formula prefixes", () => {
    expect(escapeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell("+cmd")).toBe("'+cmd");
    expect(escapeCsvCell("-10")).toBe("'-10");
    expect(escapeCsvCell("@evil")).toBe("'@evil");
  });

  it("quotes cells containing commas or quotes", () => {
    expect(escapeCsvCell('Mumbai, "India"')).toBe('"Mumbai, ""India"""');
    expect(escapeCsvCell("ap-south-1")).toBe("ap-south-1");
  });
});
