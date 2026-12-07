"""Unit and API tests for Spot Cost Optimizer backend."""

from fastapi.testclient import TestClient

from app.main import app
from app.optimizer import (
    AWSScraper,
    CloudScraperFactory,
    LiveVolatilityFeed,
    MonteCarloOptimizer,
    PriceScrapeScheduler,
    PricingArchiveManager,
    SpecExtractor,
    run_optimization_pipeline,
)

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


def test_archive_manager_recovers_from_corrupted_parquet(tmp_path):
    scraper = AWSScraper()
    resources, _ = scraper.get_normalized_resources("ap-south-1")
    mgr = PricingArchiveManager(archive_dir=str(tmp_path))
    mgr.parquet_path.write_bytes(b"corrupted-parquet-bytes")

    stats = mgr.save_snapshot(resources)
    assert stats["total_archived_rows"] == len(resources)
    assert stats["parquet_bytes"] > 0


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


def test_price_scrape_scheduler_updates_prices_and_archives(tmp_path):
    feed = LiveVolatilityFeed(seed=99)
    scheduler = PriceScrapeScheduler(
        feed=feed,
        archive_dir=str(tmp_path),
        interval_sec=10,
        enabled=True,
        save_archive=True,
    )
    initial = scheduler.status()
    assert initial["enabled"] is True
    assert initial["interval_sec"] == 10
    assert initial["run_count"] == 0

    after_run = scheduler.run_once()
    assert after_run["run_count"] == 1
    assert after_run["last_tick_count"] == 1
    assert after_run["last_parsed_skus"] == 21
    assert after_run["last_raw_skus"] == 24
    assert after_run["last_error"] is None
    assert after_run["last_archive_stats"] is not None
    assert after_run["last_archive_stats"]["parquet_bytes"] > 0

    reconfigured = scheduler.configure(enabled=False, interval_sec=45)
    assert reconfigured["enabled"] is False
    assert reconfigured["interval_sec"] == 45
    assert reconfigured["next_run_at_ist"] is None


def test_scraper_automation_api_endpoints():
    with TestClient(app) as live_client:
        status_resp = live_client.get("/api/scraper/status")
        assert status_resp.status_code == 200
        status_body = status_resp.json()
        assert status_body["interval_sec"] == 10
        assert status_body["run_count"] >= 1

        prev_runs = status_body["run_count"]
        run_resp = live_client.post("/api/scraper/run")
        assert run_resp.status_code == 200
        assert run_resp.json()["run_count"] == prev_runs + 1

        cfg_resp = live_client.post(
            "/api/scraper/config",
            json={"enabled": False, "interval_sec": 10},
        )
        assert cfg_resp.status_code == 200
        assert cfg_resp.json()["enabled"] is False

        restore_resp = live_client.post(
            "/api/scraper/config",
            json={"enabled": True, "interval_sec": 10},
        )
        assert restore_resp.status_code == 200
        assert restore_resp.json()["enabled"] is True
