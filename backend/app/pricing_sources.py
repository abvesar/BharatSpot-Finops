"""
Real keyless multi-cloud pricing, FX, and Spot Advisor data providers with disk caching
and automatic fallback to demo data.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
from pathlib import Path
from typing import Any, Dict, Iterable, List, Literal, Optional, Tuple

import httpx

DataSource = Literal["real", "derived", "demo"]
EvictionSource = Literal["aws_advisor", "assumed"]

DEFAULT_USD_TO_INR = 84.50
DEFAULT_CACHE_DIR = Path(__file__).resolve().parent.parent / "cloud_pricing_archive" / "cache"

DEFAULT_AZURE_RETAIL_PRICES_URL = "https://prices.azure.com/api/retail/prices"
DEFAULT_FX_API_URL = "https://open.er-api.com/v6/latest/USD"
DEFAULT_AWS_PRICELIST_URL_TEMPLATE = (
    "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/{region}/index.json"
)
DEFAULT_AWS_SPOT_ADVISOR_URL = "https://spot-bid-advisor.s3.amazonaws.com/spot-advisor-data.json"

AWS_SUPPORTED_SKUS: Dict[str, Dict[str, float]] = {
    "m6i.2xlarge": {"vcpu": 8, "ram_gb": 32.0, "gpu_vram_gb": 0.0},
    "c6i.4xlarge": {"vcpu": 16, "ram_gb": 32.0, "gpu_vram_gb": 0.0},
    "g5.xlarge": {"vcpu": 4, "ram_gb": 16.0, "gpu_vram_gb": 24.0},
}

AWS_ADVISOR_BAND_LABELS: Dict[int, str] = {
    0: "<5%",
    1: "5-10%",
    2: "10-15%",
    3: "15-20%",
    4: ">20%",
}

# Monthly interruption rate midpoints (30d / 720h) per Spot Advisor band
AWS_BAND_MONTHLY_RATES: Dict[str, float] = {
    "<5%": 0.025,
    "5-10%": 0.075,
    "10-15%": 0.125,
    "15-20%": 0.175,
    ">20%": 0.25,
}

# Static hardware spec table for supported Azure VM SKUs when Retail Prices API
# omits vCPU/RAM fields.
AZURE_SKU_SPECS: Dict[str, Dict[str, float]] = {
    "Standard_D8s_v5": {"vcpu": 8, "ram_gb": 32.0, "gpu_vram_gb": 0.0},
    "Standard_F16s_v2": {"vcpu": 16, "ram_gb": 32.0, "gpu_vram_gb": 0.0},
}

# Conservative documented hourly eviction probability for providers without a keyless
# public spot-interruption API (Azure and GCP in real mode).
# Equivalent to ~10.0% monthly (720h) interruption rate: 1 - (1 - 0.10)**(1/720).
CONSERVATIVE_MONTHLY_EVICTION_RATE = 0.10
CONSERVATIVE_HOURLY_EVICTION_PROB = round(
    1.0 - (1.0 - CONSERVATIVE_MONTHLY_EVICTION_RATE) ** (1.0 / 720.0), 8
)


def get_pricing_mode() -> Literal["demo", "real"]:
    """Return active pricing mode from PRICING_MODE env var (default: demo)."""
    raw = os.getenv("PRICING_MODE", "demo").strip().lower()
    return "real" if raw == "real" else "demo"


def get_http_timeout_sec() -> float:
    try:
        return max(1.0, float(os.getenv("HTTP_TIMEOUT_SEC", "10.0")))
    except ValueError:
        return 10.0


def get_azure_cache_ttl_sec() -> int:
    try:
        return max(0, int(os.getenv("AZURE_PRICE_CACHE_TTL_SEC", "3600")))
    except ValueError:
        return 3600


def get_fx_cache_ttl_sec() -> int:
    try:
        return max(0, int(os.getenv("FX_CACHE_TTL_SEC", "86400")))
    except ValueError:
        return 86400


def get_aws_cache_ttl_sec() -> int:
    try:
        return max(0, int(os.getenv("AWS_PRICE_CACHE_TTL_SEC", "86400")))
    except ValueError:
        return 86400


def get_aws_pricelist_timeout_sec() -> float:
    try:
        return max(5.0, float(os.getenv("AWS_PRICELIST_TIMEOUT_SEC", "1800.0")))
    except ValueError:
        return 1800.0


def get_aws_pricelist_wait_sec() -> float:
    try:
        return max(0.0, float(os.getenv("AWS_PRICELIST_WAIT_SEC", "3.0")))
    except ValueError:
        return 3.0


def get_live_azure_poll_interval_sec() -> int:
    try:
        return max(1, int(os.getenv("LIVE_AZURE_POLL_INTERVAL_SEC", "180")))
    except ValueError:
        return 180


def get_cache_dir() -> Path:
    """Return directory for cached external pricing and FX payloads."""
    custom = os.getenv("PRICE_CACHE_DIR", "").strip()
    if custom:
        path = Path(custom)
    else:
        archive_dir = os.getenv("ARCHIVE_DIR", "").strip()
        path = (Path(archive_dir) / "cache") if archive_dir else DEFAULT_CACHE_DIR
    path.mkdir(parents=True, exist_ok=True)
    return path


def read_disk_cache(cache_path: Path, ttl_sec: int) -> Optional[Dict[str, Any]]:
    """Read cached JSON payload if present and younger than ttl_sec."""
    if ttl_sec <= 0 or not cache_path.exists():
        return None
    try:
        with open(cache_path, "r", encoding="utf-8") as f:
            payload = json.load(f)
        fetched_at = float(payload.get("fetched_at", 0))
        if (time.time() - fetched_at) < ttl_sec:
            return payload
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        return None
    return None


def write_disk_cache(cache_path: Path, data: Dict[str, Any]) -> None:
    """Persist JSON cache payload atomically where possible."""
    try:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"fetched_at": time.time(), **data}
        with open(cache_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2)
    except OSError:
        pass


def summarize_data_source(sources: Iterable[str]) -> DataSource:
    """Collapse per-item data_source labels into a valid top-level data_source."""
    unique = {s for s in sources if s in {"real", "derived", "demo"}}
    if not unique or unique == {"demo"}:
        return "demo"
    if unique == {"real"}:
        return "real"
    return "derived"


def parse_azure_retail_items(
    items: List[Dict[str, Any]],
    region: str,
    target_skus: Iterable[str] = AZURE_SKU_SPECS.keys(),
) -> Dict[str, Dict[str, float]]:
    """
    Parse Azure Retail Prices API items into {sku: {on_demand_price, spot_price}}
    for Linux Virtual Machines Consumption meters in the requested region.
    """
    target_set = set(target_skus)
    parsed: Dict[str, Dict[str, float]] = {}

    for item in items:
        if not isinstance(item, dict):
            continue
        item_region = str(item.get("armRegionName", "")).strip().lower()
        if item_region and item_region != region.lower():
            continue
        sku = str(item.get("armSkuName", "")).strip()
        if sku not in target_set:
            continue
        currency = str(item.get("currencyCode", "USD")).strip().upper()
        if currency != "USD":
            continue

        item_type = str(item.get("type") or item.get("priceType") or "Consumption").strip()
        if item_type != "Consumption":
            continue

        uom = str(item.get("unitOfMeasure", "1 Hour")).strip().lower()
        if "hour" not in uom:
            continue

        product_name = str(item.get("productName", "")).lower()
        meter_name = str(item.get("meterName", "")).lower()
        sku_name = str(item.get("skuName", "")).lower()

        # Exclude Windows images and Low Priority tiers
        if "windows" in product_name or "windows" in meter_name:
            continue
        if "low priority" in sku_name or "low priority" in meter_name:
            continue

        try:
            price = float(item.get("retailPrice") or item.get("unitPrice") or 0.0)
        except (TypeError, ValueError):
            continue
        if price <= 0.0:
            continue

        bucket = parsed.setdefault(sku, {})
        is_spot = "spot" in sku_name or "spot" in meter_name
        key = "spot_price" if is_spot else "on_demand_price"
        if key not in bucket or price < bucket[key]:
            bucket[key] = round(price, 6)

    # Keep only SKUs that have both valid On-Demand and Spot prices
    return {
        sku: prices
        for sku, prices in parsed.items()
        if prices.get("on_demand_price", 0.0) > 0.0 and prices.get("spot_price", 0.0) > 0.0
    }


def fetch_azure_region_prices(
    region: str,
    ttl_sec: Optional[int] = None,
    force_refresh: bool = False,
) -> Optional[Dict[str, Dict[str, float]]]:
    """
    Fetch real Linux VM On-Demand & Spot prices for an Azure region from the public
    Azure Retail Prices API, using disk cache and returning None on failure.
    """
    cache_ttl = get_azure_cache_ttl_sec() if ttl_sec is None else ttl_sec
    cache_path = get_cache_dir() / f"azure_prices_{region.lower()}.json"

    if not force_refresh:
        cached = read_disk_cache(cache_path, cache_ttl)
        if cached and isinstance(cached.get("skus"), dict) and cached["skus"]:
            return cached["skus"]

    base_url = os.getenv("AZURE_RETAIL_PRICES_URL", DEFAULT_AZURE_RETAIL_PRICES_URL).strip()
    sku_filter = " or ".join(f"armSkuName eq '{sku}'" for sku in AZURE_SKU_SPECS)
    odata_filter = (
        f"serviceName eq 'Virtual Machines' and armRegionName eq '{region}' and ({sku_filter})"
    )

    all_items: List[Dict[str, Any]] = []
    next_url: Optional[str] = base_url
    params: Optional[Dict[str, str]] = {"$filter": odata_filter}
    timeout = get_http_timeout_sec()

    try:
        with httpx.Client(timeout=timeout) as client:
            for _ in range(5):
                if not next_url:
                    break
                resp = client.get(next_url, params=params)
                resp.raise_for_status()
                payload = resp.json()
                items = payload.get("Items", [])
                if isinstance(items, list):
                    all_items.extend(items)
                next_url = payload.get("NextPageLink")
                params = None  # NextPageLink already contains query parameters
    except (httpx.HTTPError, ValueError, TypeError):
        return None

    parsed = parse_azure_retail_items(all_items, region=region)
    if not parsed:
        return None

    write_disk_cache(cache_path, {"region": region, "skus": parsed})
    return parsed


def fetch_usd_to_inr(
    ttl_sec: Optional[int] = None,
    force_refresh: bool = False,
) -> Tuple[float, DataSource]:
    """
    Fetch live USD->INR exchange rate from a keyless FX API (open.er-api.com or frankfurter),
    cached for 24h. Returns (rate, source) and falls back to 84.50 in demo mode or on error.
    """
    if get_pricing_mode() != "real":
        return DEFAULT_USD_TO_INR, "demo"

    cache_ttl = get_fx_cache_ttl_sec() if ttl_sec is None else ttl_sec
    cache_path = get_cache_dir() / "fx_usd_inr.json"

    if not force_refresh:
        cached = read_disk_cache(cache_path, cache_ttl)
        if cached:
            try:
                rate = float(cached.get("rate", 0.0))
                if 50.0 <= rate <= 200.0:
                    return round(rate, 4), "real"
            except (TypeError, ValueError):
                pass

    fx_url = os.getenv("FX_API_URL", DEFAULT_FX_API_URL).strip()
    timeout = get_http_timeout_sec()
    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.get(fx_url)
            resp.raise_for_status()
            payload = resp.json()
        rates = payload.get("rates", {}) if isinstance(payload, dict) else {}
        rate = float(rates.get("INR", 0.0))
        if not (50.0 <= rate <= 200.0):
            return DEFAULT_USD_TO_INR, "demo"
        rounded = round(rate, 4)
        write_disk_cache(cache_path, {"rate": rounded, "url": fx_url})
        return rounded, "real"
    except (httpx.HTTPError, ValueError, TypeError):
        return DEFAULT_USD_TO_INR, "demo"


def _extract_aws_product_spec(product: Dict[str, Any], target_set: set[str]) -> Optional[Dict[str, Any]]:
    if product.get("productFamily") != "Compute Instance":
        return None
    attrs = product.get("attributes")
    if not isinstance(attrs, dict):
        return None
    inst_type = str(attrs.get("instanceType", "")).strip()
    if inst_type not in target_set:
        return None
    if attrs.get("operatingSystem") != "Linux":
        return None
    if attrs.get("tenancy") != "Shared":
        return None
    if attrs.get("preInstalledSw", "NA") != "NA":
        return None
    if attrs.get("capacitystatus", "Used") != "Used":
        return None
    if attrs.get("licenseModel", "No License required") != "No License required":
        return None
    op = str(attrs.get("operation", "RunInstances")).strip()
    if op and op != "RunInstances":
        return None

    defaults = AWS_SUPPORTED_SKUS[inst_type]
    try:
        vcpu = int(attrs.get("vcpu") or defaults["vcpu"])
    except (TypeError, ValueError):
        vcpu = int(defaults["vcpu"])

    mem_match = re.search(r"(\d+(?:\.\d+)?)", str(attrs.get("memory", "")))
    ram_gb = float(mem_match.group(1)) if mem_match else float(defaults["ram_gb"])

    gpu_match = re.search(r"(\d+(?:\.\d+)?)", str(attrs.get("gpuMemory", "")))
    gpu_vram_gb = float(gpu_match.group(1)) if gpu_match else float(defaults["gpu_vram_gb"])

    return {
        "instance_type": inst_type,
        "vcpu": vcpu,
        "ram_gb": ram_gb,
        "gpu_vram_gb": gpu_vram_gb,
    }


def _extract_ondemand_usd_price(sku_terms: Dict[str, Any]) -> Optional[float]:
    if not isinstance(sku_terms, dict):
        return None
    for offer in sku_terms.values():
        if not isinstance(offer, dict):
            continue
        dims = offer.get("priceDimensions")
        if not isinstance(dims, dict):
            continue
        for dim in dims.values():
            if not isinstance(dim, dict):
                continue
            unit = str(dim.get("unit", "Hrs")).strip().lower()
            if unit not in {"hrs", "hr", "hour", "hours"}:
                continue
            usd_raw = (dim.get("pricePerUnit") or {}).get("USD")
            try:
                price = float(usd_raw)
                if price > 0.0:
                    return round(price, 6)
            except (TypeError, ValueError):
                continue
    return None


def parse_aws_pricelist_dict(
    data: Dict[str, Any],
    target_skus: Iterable[str] = AWS_SUPPORTED_SKUS.keys(),
) -> Dict[str, Dict[str, Any]]:
    """Parse an in-memory AWS Price List dict for target Linux Shared On-Demand SKUs."""
    target_set = set(target_skus)
    matched_products: Dict[str, Dict[str, Any]] = {}
    for sku, product in (data.get("products") or {}).items():
        if not isinstance(product, dict):
            continue
        spec = _extract_aws_product_spec(product, target_set)
        if spec:
            matched_products[sku] = spec

    ondemand_terms = (data.get("terms") or {}).get("OnDemand") or {}
    results: Dict[str, Dict[str, Any]] = {}
    for sku, spec in matched_products.items():
        price = _extract_ondemand_usd_price(ondemand_terms.get(sku, {}))
        if price is not None:
            inst = spec["instance_type"]
            if inst not in results or price < results[inst]["on_demand_price"]:
                results[inst] = {**spec, "on_demand_price": price}
    return results


def parse_aws_pricelist_lines(
    lines: Iterable[str],
    target_skus: Iterable[str] = AWS_SUPPORTED_SKUS.keys(),
) -> Dict[str, Dict[str, Any]]:
    """
    Stream-parse an AWS Price List index.json line iterator with O(1) memory overhead.
    Supports both pretty-printed AWS bulk files and compact single-line JSON mocks.
    """
    target_set = set(target_skus)
    matched_products: Dict[str, Dict[str, Any]] = {}
    results: Dict[str, Dict[str, Any]] = {}

    section = "preamble"
    in_product_block = False
    product_sku = ""
    product_depth = 0
    product_lines: List[str] = []
    product_has_target = False

    in_term_block = False
    term_sku = ""
    term_depth = 0
    term_lines: List[str] = []
    skip_term_block = False

    product_key_re = re.compile(r'^\s{4}"([^"]+)"\s*:\s*\{')
    term_key_re = re.compile(r'^\s{6}"([^"]+)"\s*:\s*\{')

    buffered_compact: List[str] = []
    seen_pretty_products = False

    for raw_line in lines:
        line = raw_line.rstrip("\r\n")

        if section == "preamble":
            buffered_compact.append(line)
            if '"products" : {' in line or '"products": {' in line:
                section = "products"
                seen_pretty_products = True
                buffered_compact.clear()
                continue
            # Handle compact JSON payloads (e.g. mocked test responses)
            if len(buffered_compact) == 1 and len(line) > 4000:
                continue
            continue

        if section == "products":
            if not in_product_block:
                if line.startswith("  },") or line.strip() == "}":
                    section = "terms"
                    continue
                if line.startswith('    "') and line.endswith("{"):
                    end_quote = line.find('"', 5)
                    if end_quote > 5:
                        in_product_block = True
                        product_sku = line[5:end_quote]
                        product_depth = line.count("{") - line.count("}")
                        product_lines = ["{"]
                        product_has_target = '"instanceType"' in line and any(
                            t in line for t in target_set
                        )
                        if product_depth <= 0:
                            in_product_block = False
                continue

            product_depth += line.count("{") - line.count("}")
            if not product_has_target and '"instanceType"' in line:
                product_has_target = any(t in line for t in target_set)
            product_lines.append(line)

            if product_depth <= 0:
                if product_has_target:
                    product_lines[-1] = "}"
                    try:
                        product_obj = json.loads("\n".join(product_lines))
                        spec = _extract_aws_product_spec(product_obj, target_set)
                        if spec:
                            matched_products[product_sku] = spec
                    except ValueError:
                        pass
                in_product_block = False
                product_lines = []
                product_has_target = False
            continue

        if section == "terms":
            if '"OnDemand" : {' in line or '"OnDemand": {' in line:
                section = "ondemand"
            continue

        if section == "ondemand":
            if not in_term_block:
                if line.startswith("    },") or line.startswith("    }"):
                    break
                if line.startswith('      "') and line.endswith("{"):
                    end_quote = line.find('"', 7)
                    if end_quote > 7:
                        in_term_block = True
                        term_sku = line[7:end_quote]
                        term_depth = line.count("{") - line.count("}")
                        skip_term_block = term_sku not in matched_products
                        term_lines = [] if skip_term_block else ["{"]
                        if term_depth <= 0:
                            in_term_block = False
                continue

            term_depth += line.count("{") - line.count("}")
            if not skip_term_block:
                term_lines.append(line)

            if term_depth <= 0:
                if not skip_term_block:
                    term_lines[-1] = "}"
                    try:
                        sku_terms = json.loads("\n".join(term_lines))
                        price = _extract_ondemand_usd_price(sku_terms)
                        if price is not None:
                            spec = matched_products[term_sku]
                            inst = spec["instance_type"]
                            if inst not in results or price < results[inst]["on_demand_price"]:
                                results[inst] = {**spec, "on_demand_price": price}
                            if len(results) == len(target_set):
                                break
                    except ValueError:
                        pass
                in_term_block = False
                term_lines = []
                skip_term_block = False

    if not seen_pretty_products and buffered_compact:
        try:
            data = json.loads("\n".join(buffered_compact))
            if isinstance(data, dict):
                return parse_aws_pricelist_dict(data, target_skus=target_set)
        except ValueError:
            return {}

    return results


def advisor_band_to_hourly_prob(band_or_index: Any) -> float:
    """
    Convert an AWS Spot Advisor monthly interruption band (<5%, 5-10%, 10-15%, 15-20%, >20%)
    or range index (0..4) into an hourly eviction probability: 1 - (1 - p_month)**(1/720).
    """
    if isinstance(band_or_index, int):
        label = AWS_ADVISOR_BAND_LABELS.get(band_or_index, "10-15%")
    else:
        raw = str(band_or_index).strip()
        if raw.isdigit():
            label = AWS_ADVISOR_BAND_LABELS.get(int(raw), "10-15%")
        else:
            label = raw
    monthly_rate = AWS_BAND_MONTHLY_RATES.get(label, 0.125)
    return round(1.0 - (1.0 - monthly_rate) ** (1.0 / 720.0), 8)


_aws_inflight_lock = threading.Lock()
_aws_inflight: Dict[str, Dict[str, Any]] = {}


def _download_and_cache_aws_ondemand(
    region: str,
    cache_path: Path,
    url: str,
    client_cls: Any,
    total_timeout_sec: float,
    state: Dict[str, Any],
) -> None:
    try:
        timeout = httpx.Timeout(connect=10.0, read=30.0, write=10.0, pool=10.0)
        deadline = time.monotonic() + total_timeout_sec

        def _bounded_lines(line_iter: Iterable[str]) -> Iterable[str]:
            for idx, ln in enumerate(line_iter):
                if (idx & 4095) == 0 and time.monotonic() > deadline:
                    raise httpx.ReadTimeout("AWS Price List exceeded total download deadline")
                yield ln

        with client_cls(timeout=timeout) as client:
            with client.stream("GET", url) as resp:
                resp.raise_for_status()
                parsed = parse_aws_pricelist_lines(_bounded_lines(resp.iter_lines()))
        if parsed:
            write_disk_cache(cache_path, {"region": region, "skus": parsed})
            state["result"] = parsed
    except (httpx.HTTPError, ValueError, TypeError):
        state["result"] = None
    finally:
        state["event"].set()
        with _aws_inflight_lock:
            if _aws_inflight.get(region) is state:
                _aws_inflight.pop(region, None)


def fetch_aws_ondemand_prices(
    region: str,
    ttl_sec: Optional[int] = None,
    force_refresh: bool = False,
    wait_sec: Optional[float] = None,
) -> Optional[Dict[str, Dict[str, Any]]]:
    """
    Fetch and cache (24h) reduced On-Demand prices for supported AWS instance types
    from the public AWS Price List bulk file via streaming line parsing.
    Uses bounded wait + background disk cache warming so large files never stall API requests.
    """
    cache_ttl = get_aws_cache_ttl_sec() if ttl_sec is None else ttl_sec
    cache_path = get_cache_dir() / f"aws_ondemand_{region.lower()}.json"

    if not force_refresh:
        cached = read_disk_cache(cache_path, cache_ttl)
        if cached and isinstance(cached.get("skus"), dict) and cached["skus"]:
            return cached["skus"]

    url_tpl = os.getenv("AWS_PRICELIST_URL_TEMPLATE", DEFAULT_AWS_PRICELIST_URL_TEMPLATE).strip()
    url = url_tpl.format(region=region)
    wait_timeout = get_aws_pricelist_wait_sec() if wait_sec is None else max(0.0, wait_sec)
    total_timeout = get_aws_pricelist_timeout_sec()
    client_cls = httpx.Client

    with _aws_inflight_lock:
        state = _aws_inflight.get(region)
        if state is None:
            state = {"event": threading.Event(), "result": None}
            _aws_inflight[region] = state
            worker = threading.Thread(
                target=_download_and_cache_aws_ondemand,
                args=(region, cache_path, url, client_cls, total_timeout, state),
                daemon=True,
                name=f"aws-pricelist-{region}",
            )
            worker.start()

    if wait_timeout <= 0.0:
        return None
    if state["event"].wait(timeout=wait_timeout):
        return state.get("result")
    return None


def warm_aws_cache_background(regions: Iterable[str] = ("ap-south-1", "ap-south-2")) -> None:
    """Kick off non-blocking background cache warming for AWS regions in real mode."""
    if get_pricing_mode() != "real":
        return
    for reg in regions:
        fetch_aws_ondemand_prices(reg, wait_sec=0.0)


def fetch_aws_spot_advisor(
    ttl_sec: Optional[int] = None,
    force_refresh: bool = False,
) -> Optional[Dict[str, Any]]:
    """
    Fetch and cache (24h) AWS Spot Instance Advisor savings % and interruption bands
    for supported regions and Linux instance types.
    """
    cache_ttl = get_aws_cache_ttl_sec() if ttl_sec is None else ttl_sec
    cache_path = get_cache_dir() / "aws_spot_advisor.json"

    if not force_refresh:
        cached = read_disk_cache(cache_path, cache_ttl)
        if cached and isinstance(cached.get("spot_advisor"), dict) and cached["spot_advisor"]:
            return cached

    url = os.getenv("AWS_SPOT_ADVISOR_URL", DEFAULT_AWS_SPOT_ADVISOR_URL).strip()
    timeout = get_http_timeout_sec()
    try:
        with httpx.Client(timeout=timeout) as client:
            resp = client.get(url)
            resp.raise_for_status()
            payload = resp.json()
    except (httpx.HTTPError, ValueError, TypeError):
        return None

    raw_advisor = payload.get("spot_advisor") if isinstance(payload, dict) else None
    if not isinstance(raw_advisor, dict):
        return None

    ranges = payload.get("ranges", [])
    index_to_label = dict(AWS_ADVISOR_BAND_LABELS)
    if isinstance(ranges, list):
        for r in ranges:
            if isinstance(r, dict) and "index" in r and "label" in r:
                try:
                    index_to_label[int(r["index"])] = str(r["label"])
                except (TypeError, ValueError):
                    pass

    reduced: Dict[str, Dict[str, Dict[str, Any]]] = {}
    for reg in ("ap-south-1", "ap-south-2", "us-east-1"):
        linux_map = (raw_advisor.get(reg) or {}).get("Linux") or {}
        if not isinstance(linux_map, dict):
            continue
        reg_out: Dict[str, Dict[str, Any]] = {}
        for sku in AWS_SUPPORTED_SKUS:
            entry = linux_map.get(sku)
            if not isinstance(entry, dict):
                continue
            try:
                savings_pct = float(entry["s"])
            except (KeyError, TypeError, ValueError):
                continue
            raw_r = entry.get("r", 2)
            band_label = (
                index_to_label.get(int(raw_r), "10-15%")
                if isinstance(raw_r, int) or str(raw_r).isdigit()
                else str(raw_r)
            )
            reg_out[sku] = {
                "savings_pct": savings_pct,
                "band": band_label,
                "eviction_prob_hourly": advisor_band_to_hourly_prob(band_label),
            }
        if reg_out:
            reduced[reg] = reg_out

    if not reduced:
        return None

    data = {"spot_advisor": reduced}
    write_disk_cache(cache_path, data)
    return data


def fetch_aws_region_prices(
    region: str,
    ttl_sec: Optional[int] = None,
    force_refresh: bool = False,
) -> Optional[Dict[str, Dict[str, Any]]]:
    """
    Combine AWS Price List On-Demand prices with Spot Advisor savings % to compute
    derived Spot prices and hourly eviction probabilities for supported SKUs.
    """
    od_map = fetch_aws_ondemand_prices(region, ttl_sec=ttl_sec, force_refresh=force_refresh)
    advisor_data = fetch_aws_spot_advisor(ttl_sec=ttl_sec, force_refresh=force_refresh)
    if not od_map or not advisor_data:
        return None

    reg_advisor = (advisor_data.get("spot_advisor") or {}).get(region) or {}
    combined: Dict[str, Dict[str, Any]] = {}
    for sku, od_info in od_map.items():
        adv = reg_advisor.get(sku)
        if not adv:
            continue
        od_price = float(od_info["on_demand_price"])
        savings_pct = float(adv["savings_pct"])
        if od_price <= 0.0 or not (0.0 <= savings_pct < 100.0):
            continue
        derived_spot = round(od_price * (1.0 - savings_pct / 100.0), 4)
        combined[sku] = {
            **od_info,
            "spot_price": derived_spot,
            "savings_pct": savings_pct,
            "advisor_band": adv["band"],
            "eviction_prob_hourly": float(adv["eviction_prob_hourly"]),
        }
    return combined or None
