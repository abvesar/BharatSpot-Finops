import type { WorkloadConfig } from "../types";

export const ALL_PROVIDERS = [
  { id: "aws", label: "AWS" },
  { id: "azure", label: "Azure" },
  { id: "gcp", label: "GCP" },
] as const;

export const WORKLOAD_PRESETS = [
  { label: "Startup (32 vCPU / 128 GB)", vcpus: 32, ram: 128 },
  { label: "Production (64 vCPU / 256 GB)", vcpus: 64, ram: 256 },
  { label: "Scale-Up (128 vCPU / 512 GB)", vcpus: 128, ram: 512 },
  { label: "Enterprise (256 vCPU / 1 TB)", vcpus: 256, ram: 1024 },
] as const;

export const DEFAULT_WORKLOAD_CONFIG: WorkloadConfig = {
  providers: ["aws", "azure", "gcp"],
  regionScope: "india",
  vcpus: 64,
  ramGb: 256,
  maxSlaBreach: 1.0,
  downtimeLimit: 1.5,
  usdToInr: 84.5,
  currency: "INR",
};
