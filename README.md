# BharatSpot FinOps (`bharathspot`)

India-first **Multi-Cloud Spot Instance Pricing & SLA Cost Optimizer** built with FastAPI, NumPy/Pandas, PyArrow, and React + TypeScript + Vite.

## Key Capabilities

- **India Cloud Regions First**: Evaluates AWS (`ap-south-1` Mumbai, `ap-south-2` Hyderabad), Azure (`centralindia` Pune, `southindia` Chennai), and GCP (`asia-south1` Mumbai, `asia-south2` Delhi NCR), with an optional toggle for US benchmark regions.
- **INR (`₹`) & India FinOps Controls**: `en-IN` lakh/thousand currency formatting, configurable USD→INR FX rate, **18% India GST (SAC 998315)** toggle, **EDP / CUD enterprise discount (%)**, and **Min GPU VRAM** filtering.
- **10,000-Run Monte Carlo SLA Engine**: Simulates 30-day (`720h`) spot eviction risk across Spot + On-Demand cluster mixes and ranks configurations via a Pandas multi-index pivot.
- **Live Spot Price Volatility Telemetry**: Real-time Server-Sent Events (`/api/volatility/stream`) with rolling 48-tick sparklines, risk classification (`Low` / `Moderate` / `Elevated`), and one-click optimizer sync.
- **Automated Archival**: Writes raw JSON and Snappy-compressed Parquet snapshots (`PricingArchiveManager`).

## Project Structure

```text
├── backend/
│   ├── app/
│   │   ├── scraping/
│   │   │   ├── __init__.py
│   │   │   ├── live_feed.py       # LiveVolatilityFeed stochastic spot simulator
│   │   │   ├── scheduler.py       # PriceScrapeScheduler automated scrape loop
│   │   │   ├── scraper_factory.py # Multi-cloud scraper interface & CloudScraperFactory
│   │   │   └── spec_normalizer.py # ComputeResource model, region metadata & SpecExtractor regex parser
│   │   ├── api.py                 # API router, request schemas & /api/* endpoints
│   │   ├── archive_manager.py     # Atomic JSON & Snappy-Parquet snapshot archiver
│   │   ├── main.py                # FastAPI app, lifecycle scheduler, CORS & static SPA hosting
│   │   ├── monte_carlo.py         # 10,000-run NumPy Monte Carlo simulator & Pandas pivot ranker
│   │   └── optimizer.py           # Pipeline orchestration & compatibility re-exports
│   ├── cli.py                 # Standalone CLI entrypoint
│   └── requirements.txt
├── frontend/
│   ├── index.html
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   └── src/                   # React + TypeScript FinOps dashboard
├── scripts/
│   ├── start-app.ps1          # One-step setup & web server launcher
│   └── run-cli.ps1            # One-step CLI runner
├── Dockerfile                 # Multi-stage production container
├── .dockerignore
└── .env.example
```

## Quick Start

### Web App (Local)
```powershell
.\scripts\start-app.ps1
```
Open `http://127.0.0.1:8000`.

### CLI Mode
```powershell
.\scripts\run-cli.ps1
```

### Docker
```bash
docker build -t bharathspot .
docker run -p 8000:8000 bharathspot
```
