# app/positions.py
from __future__ import annotations

import json

import numpy as np
import pandas as pd

from .logging import log_info

# ─────────────────────────────────────────────────────────────
# Only these accounts participate in position mismatch checks.
# For all others, we treat mismatch as disabled and return
# empty dataframes so the rest of the pipeline sees "no data".
# ─────────────────────────────────────────────────────────────
_MISMATCH_ENABLED = {"fund2", "fund3"}


def _mismatch_enabled(account: str) -> bool:
    """
    Returns True only for accounts where we want position mismatch logic
    to be active. Everything is compared in lowercase so you can pass
    FUND2 / Fund2 / fund2 and it still works.
    """
    return str(account or "").strip().lower() in _MISMATCH_ENABLED


async def get_db(account, raw) -> pd.DataFrame:
    """
    Reads key `<acct>` from Redis (your JSON structure with 'pair', qty_0/qty_1,
    leverage, positions==1), normalizes to index 'SYMBOL_SIDE' with columns
    ['positionAmt','leverage'].

    NOTE: Only enabled for fund2 and fund3. For any other account we return
    an empty DataFrame, effectively disabling position mismatch for them.
    """
    if not _mismatch_enabled(account):
        log_info(
            account,
            "get_db",
            "position mismatch disabled for this account (get_db skip)",
        )
        return pd.DataFrame(columns=["positionAmt", "leverage"])

    try:
        df = pd.DataFrame.from_dict(json.loads(raw)).T
        df = df[df.get("positions", 0) == 1]
        if df.empty:
            return pd.DataFrame(columns=["positionAmt", "leverage"])

        sp = df["pair"].astype(str).str.split("_", expand=True)
        df["s0"] = np.where(
            df["qty_0"].astype(float) > 0, sp[0] + "_LONG", sp[0] + "_SHORT"
        )
        df["s1"] = np.where(
            df["qty_1"].astype(float) > 0, sp[1] + "_LONG", sp[1] + "_SHORT"
        )

        agg: dict[str, dict[str, float]] = {}
        for _, r in df.iterrows():
            for k, q in [(r["s0"], float(r["qty_0"])), (r["s1"], float(r["qty_1"]))]:
                d = agg.setdefault(
                    str(k), {"positionAmt": 0.0, "leverage": float(r["leverage"])}
                )
                d["positionAmt"] += q

        out = pd.DataFrame.from_dict(agg, orient="index").sort_index()
        out.index.name = "symbol"
        out["positionAmt"] = pd.to_numeric(out["positionAmt"], errors="coerce").round(2)
        out["leverage"] = pd.to_numeric(out["leverage"], errors="coerce").astype(int)
        log_info(account, "get_db", "successful obtaining of redis_acct data")
        return out[["positionAmt", "leverage"]]
    except Exception as e:
        log_info(account, "get_db", f"failed obtaining of redis_acct data: {e}")
        return pd.DataFrame(columns=["positionAmt", "leverage"])


async def get_live(account, live) -> pd.DataFrame:
    """
    Normalizes live Binance positions (from `<acct>_live`) to the same
    shape as get_db: index 'SYMBOL_SIDE', columns ['positionAmt','leverage'].

    NOTE: Only enabled for fund2 and fund3. For any other account we return
    an empty DataFrame, effectively disabling position mismatch for them.
    """
    if not _mismatch_enabled(account):
        log_info(
            account,
            "get_live",
            "position mismatch disabled for this account (get_live skip)",
        )
        return pd.DataFrame(columns=["positionAmt", "leverage"])

    try:
        live_df = pd.DataFrame.from_dict(json.loads(live))
        live_df = live_df[live_df.initialMargin != "0"]
        if live_df.empty:
            return pd.DataFrame(columns=["positionAmt", "leverage"])

        live_df.updateTime = pd.to_datetime(live_df.updateTime, unit="ms")
        live_df.symbol += "_" + live_df.positionSide
        live_df = live_df.sort_values("symbol")
        live_df2 = live_df[["symbol", "positionAmt", "leverage"]]
        live_df2 = live_df2.set_index("symbol")
        live_df2.positionAmt = live_df2.positionAmt.astype(float).round(2)
        live_df2.leverage = live_df2.leverage.astype(int)
        log_info(account, "get_live", "successful obtaining of redis_live data")
        return live_df2
    except Exception as e:
        log_info(account, "get_live", f"failed obtaining of redis_live data: {e}")
        return pd.DataFrame(columns=["positionAmt", "leverage"])
