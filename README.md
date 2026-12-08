# BharatSpot FinOps (`bharathspot`)

India-first **Multi-Cloud Spot Instance Pricing & SLA Cost Optimizer** built with FastAPI, NumPy/Pandas, PyArrow, and React + TypeScript + Vite.

## Key Capabilities

- **India Cloud Regions First**: Evaluates AWS (`ap-south-1` Mumbai, `ap-south-2` Hyderabad), Azure (`centralindia` Pune, `southindia` Chennai), and GCP (`asia-south1` Mumbai, `asia-south2` Delhi NCR), with an optional toggle for US benchmark regions.
- **Demo vs. Real Keyless Data Modes (`PRICING_MODE`)**:
  - `demo` (default): Offline deterministic pricing, simulated Ornstein-Uhlenbeck volatility feed, and fixed `84.50` USD→INR fallback.
  - `real`: Pulls live keyless public pricing & FX feeds with disk caching and automatic per-provider fallback to `demo` on HTTP error/timeout.
- **INR (`₹`) & India FinOps Controls**: Backend-computed INR figures (`Optimized_Hourly(INR)`, `Monthly_Savings(INR)`, etc.) using live FX or user-supplied `usd_to_inr`, `en-IN` lakh/thousand formatting, **18% India GST (SAC 998315)** toggle, **EDP / CUD enterprise discount (%)**, and **Min GPU VRAM** filtering.
- **10,000-Run Monte Carlo SLA Engine**: Simulates 30-day (`720h`) spot eviction risk across Spot + On-Demand cluster mixes using AWS Spot Advisor interruption bands (`aws_advisor`) or conservative documented defaults (`assumed`) in `real` mode.
- **Live Spot Price Volatility Telemetry**: Real-time Server-Sent Events (`/api/volatility/stream`) with rolling 48-tick sparklines, risk classification (`Low` / `Moderate` / `Elevated`), and periodic Azure Retail Prices polling in `real` mode.
- **Automated Archival**: Writes raw JSON and Snappy-compressed Parquet snapshots (`PricingArchiveManager`).
- **Overnight Soak & Fuzz Runner**: `backend/tests/soak_overnight.py` with live CLI telemetry and JSON reporting.

## Data Sources & Known Limits (`PRICING_MODE=real`)

All external integrations in `real` mode use **keyless, unauthenticated public endpoints** (no cloud account, credit card, or API key required):

| Domain | Source | `data_source` | Cache TTL | Known Limits |
| --- | --- | --- | --- | --- |
| **Azure VM OD & Spot** | Public Azure Retail Prices API (`prices.azure.com`) | `real` (or `demo` on fallback) | 1h (`3600s`, 3m in live feed) | vCPU/RAM mapped via static SKU spec table (`Standard_D8s_v5`, `Standard_F16s_v2`); eviction uses conservative `assumed` default (`10%`/mo) |
| **AWS EC2 On-Demand** | Public AWS Price List bulk `index.json` (stream-parsed) | `real` (via combined `derived`) | 24h (`86400s`) | Bulk `index.json` files are ~300 MB+; first cold fetch per region streams only supported SKUs and caches reduced JSON to disk |
| **AWS Spot & Eviction** | Public AWS Spot Advisor (`spot-advisor-data.json`) | `derived` (or `demo` on fallback) | 24h (`86400s`) | Spot price is **derived** as `on_demand * (1 - savings%/100)`; eviction band (`<5%`..`>20%`) converts to hourly probability (`aws_advisor`) |
| **GCP Compute Engine** | Local deterministic simulator | `demo` | — | No keyless public GCP pricing API exists without billing credentials; **GCP prices are demo data** |
| **USD → INR FX Rate** | `open.er-api.com/v6/latest/USD` | `real` (or `demo` `84.50` fallback) | 24h (`86400s`) | Can be overridden per request via `usd_to_inr` |
| **Live Feed (`/api/volatility/*`)** | Azure Retail Prices polling + AWS/GCP OU simulator | `real` (Azure) / `demo` (AWS, GCP) | 3m (`180s`) | AWS and GCP live ticks remain simulated (`demo`) |

## Project Structure

```text
├── backend/
│   ├── app/
│   │   ├── main.py            # FastAPI server, SSE stream & static SPA hosting
│   │   ├── optimizer.py       # Scrapers, SpecExtractor, Parquet archiver, Monte Carlo & LiveVolatilityFeed
│   │   └── pricing_sources.py # Keyless Azure, AWS Price List/Advisor, FX fetchers & disk cache
│   ├── tests/
│   │   ├── test_optimizer.py  # Pytest unit & API suite (mocked HTTP)
│   │   └── soak_overnight.py  # Overnight fuzz/soak & live CLI telemetry runner
│   ├── cli.py                 # Standalone CLI entrypoint
│   ├── pyproject.toml
│   └── requirements.txt
├── frontend/
│   ├── index.html
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   └── src/                   # React + TypeScript FinOps dashboard
├── scripts/
│   ├── start-app.ps1          # One-step setup & web server launcher
│   ├── run-cli.ps1            # One-step CLI runner
│   └── run-soak.ps1           # Overnight soak test launcher
├── Dockerfile                 # Multi-stage production container
├── .dockerignore
└── .env.example
```

## Quick Start

### Web App (Demo Mode - Default)
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-app.ps1
```
Open `http://127.0.0.1:8000`.

### Web App (Real Keyless Mode)
```powershell
$env:PRICING_MODE = "real"
powershell -ExecutionPolicy Bypass -File .\scripts\start-app.ps1
```
Or from `backend/`:
```powershell
$env:PRICING_MODE = "real"
.\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000
```

### CLI Mode
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\run-cli.ps1
```

### Tests
```powershell
cd backend
.\.venv\Scripts\pytest.exe -v
```

### Docker
```bash
docker build -t bharathspot .
docker run -p 8000:8000 -e PRICING_MODE=real bharathspot
```
