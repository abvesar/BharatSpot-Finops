export type CurrencyCode = "INR" | "USD";
export type RegionScope = "india" | "all";
export type DataSource = "real" | "derived" | "demo";
export type EvictionSource = "aws_advisor" | "assumed";

export interface ProviderInfo {
  id: string;
  label: string;
  india_regions: string[];
  all_regions: string[];
}

export interface ProvidersResponse {
  pricing_mode: "demo" | "real";
  default_usd_to_inr: number;
  fx_source: DataSource;
  region_labels: Record<string, string>;
  providers: ProviderInfo[];
}

export interface RankedConfiguration {
  Provider: string;
  Region: string;
  Region_Label: string;
  Instance_Type: string;
  vCPU_Per_Node: number;
  RAM_Per_Node_GB: number;
  GPU_VRAM_GB: number;
  Total_Nodes: number;
  Spot_Nodes: number;
  OD_Nodes: number;
  "Spot_Price($)": number;
  "Spot_Price(INR)": number;
  "OD_Price($)": number;
  "OD_Price(INR)": number;
  "Pure_OD_Hourly($)": number;
  "Pure_OD_Hourly(INR)": number;
  "Optimized_Hourly($)": number;
  "Optimized_Hourly(INR)": number;
  "Pure_OD_Monthly(INR)": number;
  "Monthly_Optimized(INR)": number;
  "Monthly_Savings($)": number;
  "Monthly_Savings(INR)": number;
  "Annual_Savings(INR)": number;
  "Cost_Reduction(%)": number;
  "Norm_Compute_Cost($)": number;
  "Norm_Compute_Cost(INR)": number;
  Spot_Volatility: number;
  "SLA_Breach_Prob(%)": number;
  data_source: DataSource;
  eviction_source: EvictionSource;
}

export interface ResourceSeries {
  provider: string;
  region: string;
  region_label: string;
  instance_type: string;
  vcpu: number;
  ram_gb: number;
  gpu_vram_gb: number;
  on_demand_price: number;
  on_demand_price_inr: number;
  spot_price: number;
  spot_price_inr: number;
  normalized_compute_cost: number;
  normalized_compute_cost_inr: number;
  spot_volatility: number;
  historical_spot_prices: number[];
  historical_spot_prices_inr: number[];
  data_source: DataSource;
  eviction_source: EvictionSource;
}

export interface OptimizeMetrics {
  total_cost_reduction_pct: number;
  normalized_compute_cost: number;
  normalized_compute_cost_inr: number;
  spot_volatility: number;
  sla_breach_prob_pct: number;
  schema_normalization_rate_pct: number;
  parsed_skus: number;
  total_raw_skus: number;
  storage_compression_ratio: number;
}

export interface StorageStats {
  timestamp: string;
  json_bytes: number;
  parquet_bytes: number;
  compression_ratio: number;
  archive_format: string;
  parquet_path?: string;
  json_path?: string;
  total_archived_rows?: number;
}

export interface LiveVolatilityItem {
  provider: string;
  region: string;
  region_label: string;
  instance_type: string;
  vcpu: number;
  ram_gb: number;
  on_demand_price: number;
  on_demand_price_inr: number;
  spot_price: number;
  spot_price_inr: number;
  prev_spot_price: number;
  prev_spot_price_inr: number;
  delta_pct: number;
  normalized_compute_cost: number;
  normalized_compute_cost_inr: number;
  spot_volatility: number;
  volatility_trend: "rising" | "falling" | "stable";
  risk_level: "Low" | "Moderate" | "Elevated";
  eviction_prob_hourly_pct: number;
  history: number[];
  data_source: DataSource;
  eviction_source: EvictionSource;
}

export interface LiveVolatilitySnapshot {
  tick_count: number;
  updated_at_ist: string;
  region_scope: RegionScope;
  usd_to_inr: number;
  data_source: DataSource;
  summary: {
    sku_count: number;
    avg_volatility: number;
    lowest_volatility_sku: string | null;
    lowest_volatility_value: number;
    highest_volatility_sku: string | null;
    highest_volatility_value: number;
    elevated_risk_count: number;
  };
  items: LiveVolatilityItem[];
}

export interface OptimizeResponse {
  data_source: DataSource;
  workload: {
    providers: string[];
    vcpus: number;
    ram_gb: number;
    max_sla_breach_pct: number;
    downtime_limit_hours: number;
    n_simulations: number;
    region_scope: RegionScope;
    usd_to_inr: number;
    min_gpu_vram_gb?: number;
    include_gst?: boolean;
    discount_pct?: number;
    pricing_mode?: "demo" | "real";
  };
  metrics: OptimizeMetrics;
  storage_stats: StorageStats;
  top_recommendation: RankedConfiguration | null;
  ranked_configurations: RankedConfiguration[];
  pivot_table_text: string;
  resources: ResourceSeries[];
}
