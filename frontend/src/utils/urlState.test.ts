import { describe, expect, it } from "vitest";
import { DEFAULT_WORKLOAD_CONFIG } from "../constants/workload";
import { buildSearchParams, readWorkloadFromUrl } from "./urlState";

describe("urlState", () => {
  it("falls back to defaults when query string is empty", () => {
    const cfg = readWorkloadFromUrl("");
    expect(cfg).toEqual(DEFAULT_WORKLOAD_CONFIG);
  });

  it("parses and clamps query parameters safely", () => {
    const cfg = readWorkloadFromUrl(
      "?providers=aws,gcp,invalid&scope=all&vcpus=99999&ram=512&sla=2.5&downtime=3.0&fx=86.25&currency=USD"
    );
    expect(cfg.providers).toEqual(["aws", "gcp"]);
    expect(cfg.regionScope).toBe("all");
    expect(cfg.vcpus).toBe(4096);
    expect(cfg.ramGb).toBe(512);
    expect(cfg.maxSlaBreach).toBe(2.5);
    expect(cfg.downtimeLimit).toBe(3.0);
    expect(cfg.usdToInr).toBe(86.25);
    expect(cfg.currency).toBe("USD");
  });

  it("serializes workload config back to URLSearchParams", () => {
    const params = buildSearchParams(DEFAULT_WORKLOAD_CONFIG);
    expect(params.get("providers")).toBe("aws,azure,gcp");
    expect(params.get("scope")).toBe("india");
    expect(params.get("vcpus")).toBe("64");
    expect(params.get("currency")).toBe("INR");
  });
});
