"""Automated atomic JSON and Snappy-Parquet pricing snapshot archive manager."""

import json
import os
import tempfile
import threading
from dataclasses import asdict
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List

import pandas as pd

from .scraping.spec_normalizer import IST_TZ, REGION_LABELS, ComputeResource


class PricingArchiveManager:
    """Handles automated archiving of pricing snapshots and volatility logs."""

    _io_lock = threading.Lock()

    def __init__(self, archive_dir: str = "./cloud_pricing_archive"):
        self.archive_dir = Path(archive_dir)
        self.archive_dir.mkdir(parents=True, exist_ok=True)
        self.parquet_path = self.archive_dir / "spot_history.parquet"
        self.json_path = self.archive_dir / "raw_snapshot.json"

    def _atomic_write_json(self, records: List[Dict[str, Any]]) -> None:
        fd, tmp_name = tempfile.mkstemp(
            prefix=".raw_snapshot_", suffix=".tmp", dir=str(self.archive_dir)
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(records, f, indent=2)
            os.replace(tmp_name, self.json_path)
        finally:
            if os.path.exists(tmp_name):
                os.remove(tmp_name)

    def _atomic_write_parquet(self, df: pd.DataFrame, use_pickle_fallback: bool) -> None:
        fd, tmp_name = tempfile.mkstemp(
            prefix=".spot_history_", suffix=".tmp", dir=str(self.archive_dir)
        )
        os.close(fd)
        try:
            if use_pickle_fallback:
                df.to_pickle(tmp_name, compression="gzip")
            else:
                df.to_parquet(tmp_name, compression="snappy", index=False)
            os.replace(tmp_name, self.parquet_path)
        finally:
            if os.path.exists(tmp_name):
                os.remove(tmp_name)

    def save_snapshot(self, resources: List[ComputeResource]) -> Dict[str, Any]:
        timestamp = datetime.now(IST_TZ).isoformat()
        records = []
        for res in resources:
            rec = asdict(res)
            rec["timestamp"] = timestamp
            rec["region_label"] = REGION_LABELS.get(res.region, res.region)
            rec["normalized_compute_cost"] = res.normalized_compute_cost
            rec["spot_volatility"] = res.spot_volatility
            records.append(rec)

        df_new = pd.DataFrame(records)
        archive_format = "parquet"

        with self._io_lock:
            self._atomic_write_json(records)
            try:
                if self.parquet_path.exists():
                    try:
                        df_existing = pd.read_parquet(self.parquet_path)
                        df_combined = pd.concat([df_existing, df_new], ignore_index=True)
                    except (OSError, ValueError, EOFError):
                        df_combined = df_new
                else:
                    df_combined = df_new
                self._atomic_write_parquet(df_combined, use_pickle_fallback=False)
            except ImportError:
                archive_format = "gzip-pickle-fallback"
                if self.parquet_path.exists():
                    try:
                        df_existing = pd.read_pickle(self.parquet_path, compression="gzip")
                        df_combined = pd.concat([df_existing, df_new], ignore_index=True)
                    except (OSError, ValueError, EOFError):
                        df_combined = df_new
                else:
                    df_combined = df_new
                self._atomic_write_parquet(df_combined, use_pickle_fallback=True)

            json_size = os.path.getsize(self.json_path)
            parquet_size = os.path.getsize(self.parquet_path)

        compression_ratio = round(json_size / parquet_size, 2) if parquet_size > 0 else 1.0

        return {
            "timestamp": timestamp,
            "json_bytes": json_size,
            "parquet_bytes": parquet_size,
            "compression_ratio": compression_ratio,
            "archive_format": archive_format,
            "parquet_path": str(self.parquet_path),
            "json_path": str(self.json_path),
            "total_archived_rows": len(df_combined),
        }

    def read_latest_snapshot(self) -> Dict[str, Any]:
        with self._io_lock:
            if not self.json_path.exists():
                return {"exists": False, "records": [], "json_bytes": 0, "parquet_bytes": 0}
            with open(self.json_path, "r", encoding="utf-8") as f:
                records = json.load(f)
            json_size = os.path.getsize(self.json_path)
            parquet_size = os.path.getsize(self.parquet_path) if self.parquet_path.exists() else 0
        compression_ratio = round(json_size / parquet_size, 2) if parquet_size > 0 else 1.0
        return {
            "exists": True,
            "records": records,
            "json_bytes": json_size,
            "parquet_bytes": parquet_size,
            "compression_ratio": compression_ratio,
            "parquet_path": str(self.parquet_path),
            "json_path": str(self.json_path),
        }
