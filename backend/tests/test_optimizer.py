"""Unit and API tests for Spot Cost Optimizer backend."""

from fastapi.testclient import TestClient

from app.main import app
from app.optimizer import (
    AWSScraper,
    AzureScraper,
    CloudScraperFactory,
    MonteCarloOptimizer,
    PricingArchiveManager,
    SpecExtractor,
    run_optimization_pipeline,
)
from app.pricing_sources import parse_azure_retail_items

client = TestClient(app)


def test_spec_extractor_parses_valid_and_rejects_malformed():
    scraper = AWSScraper()
    resources, raw_count = scraper.get_normalized_resources("ap-south-1")
    assert raw_count == 4
    assert len(resources) == 3  # t4g.nano-malformed intentionally skipped

    gpu_sku = next(r for r in resources if r.instance_type == "g5.xlarge")
    assert gpu_sku.vcpu == 4
    assert gpu_sku.ram_gb == 16.0
    assert gpu_sku.gpu_vram_gb == 24.0
    assert gpu_sku.spot_volatility > 0


def test_spec_extractor_handles_empty_row():
    assert SpecExtractor.parse_row("AWS", "ap-south-1", {"sku": "bad"}) is None


def test_cloud_scraper_factory_rejects_unknown_provider():
    try:
        CloudScraperFactory.create_scraper("oracle")
        assert False, "Expected ValueError"
    except ValueError as exc:
        assert "Unsupported cloud provider" in str(exc)


def test_monte_carlo_optimizer_zero_spot_has_zero_breach():
    opt = MonteCarloOptimizer(n_simulations=1000, seed=42)
    assert opt.simulate_sla_breach(spot_ratio=0.0, volatility=0.02) == 0.0


def test_archive_manager_creates_json_and_parquet(tmp_path):
    scraper = AWSScraper()
    resources, _ = scraper.get_normalized_resources("ap-south-1")
    mgr = PricingArchiveManager(archive_dir=str(tmp_path))
    stats = mgr.save_snapshot(resources)

    assert mgr.json_path.exists()
    assert mgr.parquet_path.exists()
    assert stats["json_bytes"] > 0
    assert stats["parquet_bytes"] > 0
    assert stats["compression_ratio"] > 0


def test_pipeline_india_and_global_api_endpoints(tmp_path):
    res_india = run_optimization_pipeline(
        providers=["aws", "azure", "gcp"],
        target_vcpus=64,
        target_ram_gb=256.0,
        max_sla_breach_pct=1.0,
        downtime_limit_hours=1.5,
        archive_dir=str(tmp_path),
        region_scope="india",
        save_archive=True,
    )
    assert res_india["top_recommendation"] is not None
    assert res_india["metrics"]["parsed_skus"] == 14
    assert res_india["metrics"]["total_raw_skus"] == 16
    assert res_india["metrics"]["schema_normalization_rate_pct"] == 87.5
    india_regions = {r["region"] for r in res_india["resources"]}
    assert india_regions == {
        "ap-south-1",
        "ap-south-2",
        "centralindia",
        "southindia",
        "asia-south1",
        "asia-south2",
    }

    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    providers_resp = client.get("/api/providers")
    assert providers_resp.status_code == 200
    assert len(providers_resp.json()["providers"]) == 3
    assert providers_resp.json()["default_usd_to_inr"] > 0

    opt_resp = client.post(
        "/api/optimize",
        json={
            "providers": ["aws", "azure", "gcp"],
            "vcpus": 64,
            "ram_gb": 256.0,
            "max_sla_breach_pct": 1.0,
            "downtime_limit_hours": 1.5,
            "region_scope": "all",
            "usd_to_inr": 84.5,
            "save_archive": False,
        },
    )
    assert opt_resp.status_code == 200
    data = opt_resp.json()
    assert data["top_recommendation"]["Provider"] in {"AWS", "Azure", "GCP"}
    assert len(data["ranked_configurations"]) == 21


def test_live_volatility_endpoint_advances_ticks():
    r1 = client.get("/api/volatility/live?providers=aws,azure,gcp&region_scope=india&advance=true")
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["summary"]["sku_count"] == 14
    assert len(b1["items"]) == 14

    r2 = client.get("/api/volatility/live?providers=aws,azure,gcp&region_scope=india&advance=true")
    assert r2.status_code == 200
    b2 = r2.json()
    assert b2["tick_count"] == b1["tick_count"] + 1
    assert b2["items"][0]["risk_level"] in {"Low", "Moderate", "Elevated"}

    live_opt = client.post(
        "/api/optimize",
        json={
            "providers": ["aws", "azure", "gcp"],
            "vcpus": 64,
            "ram_gb": 256.0,
            "max_sla_breach_pct": 1.0,
            "downtime_limit_hours": 1.5,
            "region_scope": "india",
            "use_live_feed": True,
            "save_archive": False,
        },
    )
    assert live_opt.status_code == 200
    assert live_opt.json()["top_recommendation"] is not None


def test_gpu_filter_gst_and_discount_controls():
    gpu_resp = client.post(
        "/api/optimize",
        json={
            "providers": ["aws", "azure", "gcp"],
            "vcpus": 32,
            "ram_gb": 128.0,
            "max_sla_breach_pct": 1.0,
            "downtime_limit_hours": 1.5,
            "region_scope": "india",
            "min_gpu_vram_gb": 24.0,
            "include_gst": True,
            "discount_pct": 10.0,
            "save_archive": False,
        },
    )
    assert gpu_resp.status_code == 200
    data = gpu_resp.json()
    assert len(data["ranked_configurations"]) == 2  # g5.xlarge in ap-south-1 & ap-south-2
    assert all(row["GPU_VRAM_GB"] >= 24.0 for row in data["ranked_configurations"])
    assert data["workload"]["include_gst"] is True
    assert data["workload"]["discount_pct"] == 10.0


def test_pricing_mode_demo_sets_data_source_everywhere(monkeypatch):
    monkeypatch.delenv("PRICING_MODE", raising=False)
    opt_resp = client.post(
        "/api/optimize",
        json={
            "providers": ["aws", "azure", "gcp"],
            "vcpus": 64,
            "ram_gb": 256.0,
            "region_scope": "india",
            "save_archive": False,
        },
    )
    assert opt_resp.status_code == 200
    body = opt_resp.json()
    assert body["data_source"] == "demo"
    assert body["workload"]["pricing_mode"] == "demo"
    assert body["top_recommendation"]["data_source"] == "demo"
    assert all(r["data_source"] == "demo" for r in body["resources"])
    assert all(r["data_source"] == "demo" for r in body["ranked_configurations"])

    live_resp = client.get("/api/volatility/live?providers=aws,azure,gcp&region_scope=india&advance=false")
    assert live_resp.status_code == 200
    live = live_resp.json()
    assert live["data_source"] == "demo"
    assert all(item["data_source"] == "demo" for item in live["items"])


def test_azure_parser_filters_windows_reservation_and_low_priority():
    sample_items = [
        {
            "armRegionName": "centralindia",
            "armSkuName": "Standard_D8s_v5",
            "skuName": "Standard_D8s_v5",
            "meterName": "D8s v5",
            "productName": "Virtual Machines Dsv5 Series",
            "retailPrice": 0.404,
            "unitOfMeasure": "1 Hour",
            "type": "Consumption",
            "currencyCode": "USD",
        },
        {
            "armRegionName": "centralindia",
            "armSkuName": "Standard_D8s_v5",
            "skuName": "Standard_D8s_v5 Spot",
            "meterName": "D8s v5 Spot",
            "productName": "Virtual Machines Dsv5 Series",
            "retailPrice": 0.075,
            "unitOfMeasure": "1 Hour",
            "type": "Consumption",
            "currencyCode": "USD",
        },
        {
            "armRegionName": "centralindia",
            "armSkuName": "Standard_D8s_v5",
            "skuName": "Standard_D8s_v5",
            "meterName": "D8s v5",
            "productName": "Virtual Machines Dsv5 Series Windows",
            "retailPrice": 0.772,
            "unitOfMeasure": "1 Hour",
            "type": "Consumption",
            "currencyCode": "USD",
        },
        {
            "armRegionName": "centralindia",
            "armSkuName": "Standard_D8s_v5",
            "skuName": "Standard_D8s_v5",
            "meterName": "D8s v5",
            "productName": "Virtual Machines Dsv5 Series",
            "retailPrice": 2184.0,
            "unitOfMeasure": "1 Hour",
            "type": "Reservation",
            "currencyCode": "USD",
        },
        {
            "armRegionName": "centralindia",
            "armSkuName": "Standard_D8s_v5",
            "skuName": "Standard_D8s_v5 Low Priority",
            "meterName": "D8s v5 Low Priority",
            "productName": "Virtual Machines Dsv5 Series",
            "retailPrice": 0.05,
            "unitOfMeasure": "1 Hour",
            "type": "Consumption",
            "currencyCode": "USD",
        },
    ]
    parsed = parse_azure_retail_items(sample_items, region="centralindia")
    assert parsed == {"Standard_D8s_v5": {"on_demand_price": 0.404, "spot_price": 0.075}}


def test_azure_real_mode_caches_and_falls_back_on_error(monkeypatch, tmp_path):
    import httpx
    from app import pricing_sources

    monkeypatch.setenv("PRICING_MODE", "real")
    monkeypatch.setenv("PRICE_CACHE_DIR", str(tmp_path))
    monkeypatch.setenv("AZURE_PRICE_CACHE_TTL_SEC", "3600")

    calls = {"count": 0}
    sample_payload = {
        "Items": [
            {
                "armRegionName": "centralindia",
                "armSkuName": "Standard_D8s_v5",
                "skuName": "Standard_D8s_v5",
                "meterName": "D8s v5",
                "productName": "Virtual Machines Dsv5 Series",
                "retailPrice": 0.404,
                "unitOfMeasure": "1 Hour",
                "type": "Consumption",
                "currencyCode": "USD",
            },
            {
                "armRegionName": "centralindia",
                "armSkuName": "Standard_D8s_v5",
                "skuName": "Standard_D8s_v5 Spot",
                "meterName": "D8s v5 Spot",
                "productName": "Virtual Machines Dsv5 Series",
                "retailPrice": 0.0747,
                "unitOfMeasure": "1 Hour",
                "type": "Consumption",
                "currencyCode": "USD",
            },
            {
                "armRegionName": "centralindia",
                "armSkuName": "Standard_F16s_v2",
                "skuName": "Standard_F16s_v2",
                "meterName": "F16s v2",
                "productName": "Virtual Machines Fsv2 Series",
                "retailPrice": 0.712,
                "unitOfMeasure": "1 Hour",
                "type": "Consumption",
                "currencyCode": "USD",
            },
            {
                "armRegionName": "centralindia",
                "armSkuName": "Standard_F16s_v2",
                "skuName": "Standard_F16s_v2 Spot",
                "meterName": "F16s v2 Spot",
                "productName": "Virtual Machines Fsv2 Series",
                "retailPrice": 0.142,
                "unitOfMeasure": "1 Hour",
                "type": "Consumption",
                "currencyCode": "USD",
            },
        ],
        "NextPageLink": None,
    }

    def mock_handler(request):
        calls["count"] += 1
        return httpx.Response(200, json=sample_payload)

    real_client_cls = httpx.Client
    monkeypatch.setattr(
        pricing_sources.httpx,
        "Client",
        lambda **kwargs: real_client_cls(transport=httpx.MockTransport(mock_handler), **kwargs),
    )

    scraper = AzureScraper()
    res1, _ = scraper.get_normalized_resources("centralindia")
    assert calls["count"] == 1
    assert len(res1) == 2
    assert all(r.data_source == "real" for r in res1)
    d8 = next(r for r in res1 if r.instance_type == "Standard_D8s_v5")
    assert d8.on_demand_price == 0.404
    assert d8.spot_price == 0.0747
    assert d8.vcpu == 8 and d8.ram_gb == 32.0

    # Second call within TTL must hit disk cache, not HTTP
    res2, _ = scraper.get_normalized_resources("centralindia")
    assert calls["count"] == 1
    assert all(r.data_source == "real" for r in res2)

    # On failure for another uncached region, falls back to demo data cleanly
    def failing_handler(request):
        raise httpx.ConnectTimeout("Simulated Azure timeout")

    monkeypatch.setattr(
        pricing_sources.httpx,
        "Client",
        lambda **kwargs: real_client_cls(transport=httpx.MockTransport(failing_handler), **kwargs),
    )
    res_fallback, _ = scraper.get_normalized_resources("southindia")
    assert len(res_fallback) == 2
    assert all(r.data_source == "demo" for r in res_fallback)


def test_fx_rate_fetch_caches_and_calculates_inr_fields(monkeypatch, tmp_path):
    import httpx
    from app import pricing_sources

    monkeypatch.setenv("PRICING_MODE", "real")
    monkeypatch.setenv("PRICE_CACHE_DIR", str(tmp_path))
    monkeypatch.setenv("FX_CACHE_TTL_SEC", "86400")

    fx_calls = {"count": 0}
    real_client_cls = httpx.Client

    def mock_fx_handler(request):
        fx_calls["count"] += 1
        return httpx.Response(200, json={"result": "success", "rates": {"INR": 91.25}})

    monkeypatch.setattr(
        pricing_sources.httpx,
        "Client",
        lambda **kwargs: real_client_cls(transport=httpx.MockTransport(mock_fx_handler), **kwargs),
    )

    prov = client.get("/api/providers")
    assert prov.status_code == 200
    assert prov.json()["default_usd_to_inr"] == 91.25
    assert prov.json()["fx_source"] == "real"
    assert fx_calls["count"] == 1

    # Explicit usd_to_inr overrides default and drives backend INR calculations
    opt_custom = client.post(
        "/api/optimize",
        json={
            "providers": ["gcp"],
            "vcpus": 64,
            "ram_gb": 256.0,
            "region_scope": "india",
            "usd_to_inr": 100.0,
            "save_archive": False,
        },
    )
    assert opt_custom.status_code == 200
    top = opt_custom.json()["top_recommendation"]
    assert top["Optimized_Hourly(INR)"] == round(top["Optimized_Hourly($)"] * 100.0, 2)
    expected_monthly_savings_inr = round((top["Pure_OD_Hourly($)"] - top["Optimized_Hourly($)"]) * 720 * 100.0, 2)
    assert top["Monthly_Savings(INR)"] == expected_monthly_savings_inr

    # Cached FX used when usd_to_inr omitted (still fx_calls["count"] == 1)
    opt_auto = client.post(
        "/api/optimize",
        json={
            "providers": ["gcp"],
            "vcpus": 64,
            "ram_gb": 256.0,
            "region_scope": "india",
            "save_archive": False,
        },
    )
    assert opt_auto.status_code == 200
    assert opt_auto.json()["workload"]["usd_to_inr"] == 91.25
    assert fx_calls["count"] == 1

    # On uncached FX failure, fallback to 84.50
    (tmp_path / "fx_usd_inr.json").unlink()
    monkeypatch.setattr(
        pricing_sources.httpx,
        "Client",
        lambda **kwargs: real_client_cls(
            transport=httpx.MockTransport(lambda req: (_ for _ in ()).throw(httpx.ConnectTimeout("FX down"))),
            **kwargs,
        ),
    )
    rate, src = pricing_sources.fetch_usd_to_inr(force_refresh=True)
    assert rate == 84.50
    assert src == "demo"


def test_aws_streaming_pricelist_parser_and_derived_spot_with_cache(monkeypatch, tmp_path):
    import json
    import httpx
    from app import pricing_sources

    sample_pricelist = {
        "formatVersion": "v1.0",
        "products": {
            "SKIP_WINDOWS": {
                "sku": "SKIP_WINDOWS",
                "productFamily": "Compute Instance",
                "attributes": {
                    "instanceType": "m6i.2xlarge",
                    "vcpu": "8",
                    "memory": "32 GiB",
                    "tenancy": "Shared",
                    "operatingSystem": "Windows",
                    "licenseModel": "No License required",
                    "preInstalledSw": "NA",
                    "capacitystatus": "Used",
                    "operation": "RunInstances",
                },
            },
            "SKIP_UNSUPPORTED": {
                "sku": "SKIP_UNSUPPORTED",
                "productFamily": "Compute Instance",
                "attributes": {
                    "instanceType": "t4g.nano",
                    "vcpu": "2",
                    "memory": "0.5 GiB",
                    "tenancy": "Shared",
                    "operatingSystem": "Linux",
                    "licenseModel": "No License required",
                    "preInstalledSw": "NA",
                    "capacitystatus": "Used",
                    "operation": "RunInstances",
                },
            },
            "SKU_M6I": {
                "sku": "SKU_M6I",
                "productFamily": "Compute Instance",
                "attributes": {
                    "instanceType": "m6i.2xlarge",
                    "vcpu": "8",
                    "memory": "32 GiB",
                    "gpuMemory": "NA",
                    "tenancy": "Shared",
                    "operatingSystem": "Linux",
                    "licenseModel": "No License required",
                    "preInstalledSw": "NA",
                    "capacitystatus": "Used",
                    "operation": "RunInstances",
                },
            },
            "SKU_G5": {
                "sku": "SKU_G5",
                "productFamily": "Compute Instance",
                "attributes": {
                    "instanceType": "g5.xlarge",
                    "vcpu": "4",
                    "memory": "16 GiB",
                    "gpuMemory": "24 GiB",
                    "tenancy": "Shared",
                    "operatingSystem": "Linux",
                    "licenseModel": "No License required",
                    "preInstalledSw": "NA",
                    "capacitystatus": "Used",
                    "operation": "RunInstances",
                },
            },
        },
        "terms": {
            "OnDemand": {
                "SKIP_WINDOWS": {
                    "OFFER_W": {"priceDimensions": {"D": {"unit": "Hrs", "pricePerUnit": {"USD": "0.9000"}}}}
                },
                "SKU_M6I": {
                    "OFFER_1": {"priceDimensions": {"D": {"unit": "Hrs", "pricePerUnit": {"USD": "0.4000"}}}}
                },
                "SKU_G5": {
                    "OFFER_2": {"priceDimensions": {"D": {"unit": "Hrs", "pricePerUnit": {"USD": "1.0000"}}}}
                },
            },
            "Reserved": {},
        },
    }
    pretty_lines = json.dumps(sample_pricelist, indent=2).replace('": {', '" : {').splitlines()
    parsed = pricing_sources.parse_aws_pricelist_lines(pretty_lines)
    assert set(parsed.keys()) == {"m6i.2xlarge", "g5.xlarge"}
    assert parsed["m6i.2xlarge"]["on_demand_price"] == 0.4
    assert parsed["g5.xlarge"]["gpu_vram_gb"] == 24.0

    # Test real mode AWS fetch + Spot Advisor derivation + caching + fallback
    monkeypatch.setenv("PRICING_MODE", "real")
    monkeypatch.setenv("PRICE_CACHE_DIR", str(tmp_path))
    monkeypatch.setenv("AWS_PRICE_CACHE_TTL_SEC", "86400")

    advisor_payload = {
        "ranges": [
            {"index": 0, "label": "<5%"},
            {"index": 1, "label": "5-10%"},
            {"index": 2, "label": "10-15%"},
            {"index": 3, "label": "15-20%"},
            {"index": 4, "label": ">20%"},
        ],
        "spot_advisor": {
            "ap-south-1": {
                "Linux": {
                    "m6i.2xlarge": {"s": 60, "r": 1},
                    "g5.xlarge": {"s": 50, "r": 3},
                }
            }
        },
    }

    http_calls = {"pricelist": 0, "advisor": 0}
    real_client_cls = httpx.Client

    def mock_aws_handler(request):
        url = str(request.url)
        if "spot-advisor" in url or "advisor" in url:
            http_calls["advisor"] += 1
            return httpx.Response(200, json=advisor_payload)
        http_calls["pricelist"] += 1
        return httpx.Response(200, text="\n".join(pretty_lines))

    monkeypatch.setattr(
        pricing_sources.httpx,
        "Client",
        lambda **kwargs: real_client_cls(transport=httpx.MockTransport(mock_aws_handler), **kwargs),
    )

    aws_scraper = AWSScraper()
    res1, _ = aws_scraper.get_normalized_resources("ap-south-1")
    assert http_calls["pricelist"] == 1
    assert http_calls["advisor"] == 1

    m6i = next(r for r in res1 if r.instance_type == "m6i.2xlarge")
    assert m6i.data_source == "derived"
    assert m6i.on_demand_price == 0.4
    assert m6i.spot_price == round(0.4 * (1.0 - 60 / 100.0), 4)
    assert m6i.eviction_source == "aws_advisor"

    # Second call hits disk cache (no extra HTTP requests)
    res2, _ = aws_scraper.get_normalized_resources("ap-south-1")
    assert http_calls["pricelist"] == 1
    assert http_calls["advisor"] == 1
    assert any(r.data_source == "derived" for r in res2)

    # Fallback on error for an uncached region
    def failing_aws(request):
        raise httpx.ReadTimeout("AWS timeout")

    monkeypatch.setattr(
        pricing_sources.httpx,
        "Client",
        lambda **kwargs: real_client_cls(transport=httpx.MockTransport(failing_aws), **kwargs),
    )
    res_fb, _ = aws_scraper.get_normalized_resources("ap-south-2")
    assert len(res_fb) == 3
    assert all(r.data_source == "demo" for r in res_fb)


def test_advisor_band_to_hourly_probability_and_eviction_source():
    from app.pricing_sources import (
        CONSERVATIVE_HOURLY_EVICTION_PROB,
        advisor_band_to_hourly_prob,
    )

    p_low = advisor_band_to_hourly_prob("<5%")
    p_mid = advisor_band_to_hourly_prob("10-15%")
    p_high = advisor_band_to_hourly_prob(">20%")
    assert 0.0 < p_low < p_mid < p_high < 0.01
    assert advisor_band_to_hourly_prob(0) == p_low
    assert advisor_band_to_hourly_prob(4) == p_high

    # Verify MonteCarloOptimizer uses hourly_eviction_prob instead of volatility * 0.45
    opt_low = MonteCarloOptimizer(n_simulations=2000, seed=7)
    breach_low = opt_low.simulate_sla_breach(
        spot_ratio=1.0,
        volatility=0.05,  # high volatility would breach if volatility * 0.45 were used
        max_downtime_hours=1.0,
        hourly_eviction_prob=p_low,
    )
    opt_high = MonteCarloOptimizer(n_simulations=2000, seed=7)
    breach_high = opt_high.simulate_sla_breach(
        spot_ratio=1.0,
        volatility=0.0,  # zero volatility would not breach if volatility * 0.45 were used
        max_downtime_hours=0.2,
        hourly_eviction_prob=0.05,
    )
    assert breach_low < 5.0
    assert breach_high > 95.0
    assert CONSERVATIVE_HOURLY_EVICTION_PROB > 0.0


def test_live_feed_real_mode_polls_azure_and_labels_aws_gcp_demo(monkeypatch, tmp_path):
    import httpx
    from app import optimizer, pricing_sources

    monkeypatch.setenv("PRICING_MODE", "real")
    monkeypatch.setenv("PRICE_CACHE_DIR", str(tmp_path))
    monkeypatch.setenv("LIVE_AZURE_POLL_INTERVAL_SEC", "180")

    real_client_cls = httpx.Client

    def mock_handler(request):
        url = str(request.url)
        if "open.er-api.com" in url:
            return httpx.Response(200, json={"result": "success", "rates": {"INR": 88.0}})
        region = "centralindia" if "centralindia" in url else ("southindia" if "southindia" in url else "eastus")
        return httpx.Response(
            200,
            json={
                "Items": [
                    {
                        "armRegionName": region,
                        "armSkuName": "Standard_D8s_v5",
                        "skuName": "Standard_D8s_v5",
                        "meterName": "D8s v5",
                        "productName": "Virtual Machines Dsv5 Series",
                        "retailPrice": 0.41,
                        "unitOfMeasure": "1 Hour",
                        "type": "Consumption",
                        "currencyCode": "USD",
                    },
                    {
                        "armRegionName": region,
                        "armSkuName": "Standard_D8s_v5",
                        "skuName": "Standard_D8s_v5 Spot",
                        "meterName": "D8s v5 Spot",
                        "productName": "Virtual Machines Dsv5 Series",
                        "retailPrice": 0.082,
                        "unitOfMeasure": "1 Hour",
                        "type": "Consumption",
                        "currencyCode": "USD",
                    },
                ],
                "NextPageLink": None,
            },
        )

    monkeypatch.setattr(
        pricing_sources.httpx,
        "Client",
        lambda **kwargs: real_client_cls(transport=httpx.MockTransport(mock_handler), **kwargs),
    )

    # Reset poll timestamp so this test exercises the initial real-mode poll cleanly
    optimizer.LIVE_VOLATILITY_FEED._last_azure_poll_ts = 0.0
    resp = client.get("/api/volatility/live?providers=aws,azure,gcp&region_scope=india&advance=true")
    assert resp.status_code == 200
    body = resp.json()
    assert body["usd_to_inr"] == 88.0
    assert body["data_source"] == "derived"  # mix of real Azure + demo AWS/GCP
    azure_d8 = [i for i in body["items"] if i["provider"] == "Azure" and i["instance_type"] == "Standard_D8s_v5"]
    assert azure_d8
    assert all(i["data_source"] == "real" and i["spot_price"] == 0.082 for i in azure_d8)
    aws_gcp = [i for i in body["items"] if i["provider"] in {"AWS", "GCP"}]
    assert aws_gcp
    assert all(i["data_source"] == "demo" for i in aws_gcp)

    # Restore demo state on the singleton feed for subsequent tests
    monkeypatch.setenv("PRICING_MODE", "demo")
    optimizer.LIVE_VOLATILITY_FEED._refresh_azure_if_due()
