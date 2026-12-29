# app/binance_client.py
from __future__ import annotations

import hashlib
import hmac
import os
import time
from typing import Any, Dict, Optional
from urllib.parse import urlencode

import httpx
import pandas as pd

from .config import REST_BASE

def _sign(account: str, params: Dict[str, Any]) -> str:
    sec = os.environ[f"{account}_secret"].encode()
    qs = urlencode(params, doseq=True)
    return hmac.new(sec, qs.encode(), hashlib.sha256).hexdigest()


def _signed_get(
    account: str, path: str, params: Optional[Dict[str, Any]] = None
) -> Any:
    key = os.environ[f"{account}_key"]
    p: Dict[str, Any] = {
        **(params or {}),
        "timestamp": int(time.time() * 1000),
        "recvWindow": 5000,
    }
    sig = _sign(account, p)

    def do_req() -> httpx.Response:
        return httpx.get(
            f"{REST_BASE}{path}",
            params={**p, "signature": sig},
            headers={"X-MBX-APIKEY": key},
            timeout=10,
        )

    r = do_req()

    # One retry for clock drift (-1021)
    if r.status_code == 400 and r.headers.get("content-type", "").lower().startswith(
        "application/json"
    ):
        try:
            j = r.json()
        except Exception:
            j = {}
        if j.get("code") == -1021:
            srv = httpx.get(f"{REST_BASE}/fapi/v1/time", timeout=5).json()["serverTime"]
            drift = srv - int(time.time() * 1000)
            p["timestamp"] = int(time.time() * 1000) + drift
            sig = _sign(account, p)
            r = do_req()

    r.raise_for_status()
    return r.json()


async def get_binance_positions(account: str) -> pd.DataFrame:
    # 1) Positions snapshot (V3) => qty, positionSide, PnL, etc. (no leverage here)
    pos_raw = _signed_get(
        account, "/fapi/v3/positionRisk"
    )  # only symbols with positions OR open orders
    try:
        pos_df = pd.DataFrame(pos_raw)
        # log_info(account, "get_binance_positions", "successful: pos_df  = pd.DataFrame(pos_raw)")
    except Exception as e:
        # log_info(account, "get_binance_positions", f"failed: pos_df  = pd.DataFrame(pos_raw): {e}")
        pass

    if pos_df.empty:
        out = pd.DataFrame(columns=["positionAmt", "leverage"]).astype(
            {"positionAmt": float, "leverage": int}
        )
        out.index.name = "symbol"
        return out

    if not pos_df.empty:
        # numeric
        for c in ["positionAmt", "notional"]:
            if c in pos_df.columns:
                pos_df[c] = pd.to_numeric(pos_df[c], errors="coerce")

        # keep active positions only (optional)
        pos_df = pos_df[pos_df["positionAmt"] != 0].copy()

        # normalize side (for one-way mode BOTH → derive from qty sign)
        if "positionSide" not in pos_df.columns:
            pos_df["positionSide"] = "BOTH"
        pos_df["side"] = pos_df.apply(
            lambda r: r["positionSide"]
            if r["positionSide"] != "BOTH"
            else ("LONG" if r["positionAmt"] > 0 else "SHORT"),
            axis=1,
        )

    # 2) Per-symbol config => leverage, marginType
    cfg_raw = _signed_get(
        account, "/fapi/v1/symbolConfig"
    )  # USER_DATA, can filter with ?symbol=... if you want
    cfg_df = pd.DataFrame(cfg_raw)
    # keep the fields we need
    cfg_df = cfg_df[["symbol", "leverage"]]

    out = pos_df.merge(cfg_df, on="symbol", how="left")

    out.index = out["symbol"].astype(str) + "_" + out["side"].astype(str)
    out = out.set_index(out.index)[["positionAmt", "leverage"]].sort_index()

    # For testing only, adding discrepancy on purpose
    position_amt_discrepancy = 0
    # if account in ["af1", "team", "mirrorx3", "mirrorx4", "fund3", "office", "af5"]:
    # position_amt_discrepancy = 100
    leverage_discrepancy = 0
    # if account in ["af1", "team", "mirrorx3", "mirrorx4", "fund3"]:
    #     leverage_discrepancy = 2

    out["positionAmt"] = (
        pd.to_numeric(out["positionAmt"], errors="coerce")
        .fillna(0.0)
        .astype(float)
        .round(2)
        + position_amt_discrepancy
    )
    out["leverage"] = (
        pd.to_numeric(out["leverage"], errors="coerce").fillna(0).astype(int)
        + leverage_discrepancy
    )
    # out["leverage"]    = pd.to_numeric(out["leverage"], errors="coerce").fillna(0).astype(int)
    return out
