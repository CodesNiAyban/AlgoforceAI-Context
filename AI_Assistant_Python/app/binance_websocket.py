# app/binance_websocket.py
# pip install httpx websockets
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import hmac
import json
import os
import random
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode

import httpx
import pandas as pd
import websockets

from .binance_client import get_binance_positions
from .compare_positions import compare_df
from .config import ACCOUNTS, BINANCE_RETRY_SEC
from .logging import log_info
from .redis_binance_cache import binance_position_df
from .redis_io import refresh_redis_cache
from .util.accounts import redis_account_name

REST: str = "https://fapi.binance.com"
WS_BASE_WS: str = "wss://fstream.binance.com/ws"  # single stream
WS_BASE_COMBINED: str = "wss://fstream.binance.com/stream"  # combined streams

KEEP_ALIVE_LOOP_SEC: int = 30 * 60
DEDUPE_WINDOW_SEC: int = 1
ONLY_ON_FILLS: bool = True

testing_accounts = ["af2", "janus", "mirrorx5"]

# ─────────────────────────────────────────────────────────────
# Only these accounts are allowed to talk to Binance / need keys.
# For all others, we completely skip listenKey creation and WS logic.
# This matches the requirement: "only fund3 and 2, keys not required for others".
# ─────────────────────────────────────────────────────────────
BINANCE_ENABLED_ACCOUNTS = {"fund2", "fund3"}


def _binance_enabled(account: str) -> bool:
    return str(account or "").strip().lower() in BINANCE_ENABLED_ACCOUNTS


# --- signing + REST helpers -----------------------------------------------
async def new_listen_key(account: str, client: httpx.AsyncClient) -> str:
    """
    Create a new listenKey for the given account.
    Assumes account is in BINANCE_ENABLED_ACCOUNTS.
    """
    key_env = f"{account}_key"
    try:
        key = os.environ[key_env]
    except KeyError as e:
        # Make the error explicit for enabled accounts
        raise KeyError(
            f"Missing API key env var {key_env} for Binance-enabled account {account}"
        ) from e

    r = await client.post(
        f"{REST}/fapi/v1/listenKey",
        headers={"X-MBX-APIKEY": key},
        timeout=10,
    )
    r.raise_for_status()
    lk = r.json()["listenKey"]
    log_info(account, "new_listen_key", f"listen_key.created account={account}")
    return lk


async def keepalive_loop(
    account: str, client: httpx.AsyncClient, listen_key_ref: "ListenKeyRef"
) -> None:
    if not _binance_enabled(account):
        log_info(
            account,
            "keepalive_loop",
            "binance disabled for this account (keepalive skip)",
        )
        return

    key_env = f"{account}_key"
    try:
        key = os.environ[key_env]
    except KeyError as e:
        log_info(
            account,
            "keepalive_loop",
            f"missing API key env var {key_env}, keepalive disabled",
        )
        return

    # jitter start so many accounts don't ping at the same instant
    await asyncio.sleep(random.uniform(0, 5))
    while True:
        try:
            lk = listen_key_ref.value
            r = await client.put(
                f"{REST}/fapi/v1/listenKey",
                headers={"X-MBX-APIKEY": key},
                params={"listenKey": lk},
                timeout=10,
            )
            if r.status_code == 400:
                with contextlib.suppress(Exception):
                    j = r.json()
                    if j.get("code") == -1125:
                        new = await new_listen_key(account, client)
                        listen_key_ref.value = new
                        log_info(
                            account,
                            "keepalive_loop",
                            f"listen_key.rotated account={account}",
                        )
            r.raise_for_status()
        except Exception as e:
            log_info(
                account,
                "keepalive_loop",
                f"listen_key.keepalive.failed account={account} err={e}",
            )
        await asyncio.sleep(
            KEEP_ALIVE_LOOP_SEC + random.randint(-10, 10)
        )  # slight jitter


# 2) robust signed GET with drift/429 handling and rich logging
async def _server_time(client: httpx.AsyncClient) -> int:
    r = await client.get(f"{REST}/fapi/v1/time", timeout=5)
    r.raise_for_status()
    return int(r.json()["serverTime"])


async def _signed_get_json(
    account: str,
    client: httpx.AsyncClient,
    path: str,
    params: Dict[str, object],
    *,
    max_retries: int = 2,
) -> Any:
    key_env = f"{account}_key"
    sec_env = f"{account}_secret"

    try:
        api_key = os.environ[key_env]
        api_sec = os.environ[sec_env]
    except KeyError as e:
        raise KeyError(
            f"Missing Binance credentials ({key_env}/{sec_env}) for account {account}"
        ) from e

    def _sign(p: Dict[str, object]) -> Tuple[str, str]:
        qs = urlencode(p, doseq=True)
        sig = hmac.new(api_sec.encode(), qs.encode(), hashlib.sha256).hexdigest()
        return qs, sig

    drift_ms = 0
    for attempt in range(max_retries + 1):
        p = {
            **params,
            "timestamp": int(time.time() * 1000) + drift_ms,
            "recvWindow": 10_000,
        }
        qs, sig = _sign(p)
        url = f"{REST}{path}?{qs}&signature={sig}"
        r = await client.get(url, headers={"X-MBX-APIKEY": api_key}, timeout=10)

        if r.status_code == 200:
            return r.json()

        # Try to parse Binance error body
        code: Optional[int] = None
        msg: Optional[str] = None
        body_text: str = ""
        try:
            j = r.json()
            code = j.get("code")
            msg = j.get("msg")
        except Exception:
            body_text = (r.text or "")[:300]

        used = r.headers.get("x-mbx-used-weight-1m")
        retry_after = r.headers.get("Retry-After")

        # Clock drift
        if r.status_code == 400 and code == -1021:
            try:
                srv = await _server_time(client)
                drift_ms = srv - int(time.time() * 1000)
                await asyncio.sleep(0.05)
                continue
            except Exception:
                pass

        # Rate limit
        if r.status_code in (418, 429) or (code in (-1003,)):
            delay = float(retry_after or 1.0) * (1 + attempt)
            log_info(
                account,
                "_signed_get_json",
                f"rest.rate_limit account={account} status={r.status_code} code={code} used={used} retry_after={retry_after}",
            )
            await asyncio.sleep(delay)
            continue

        # Transient server errors
        if r.status_code >= 500:
            await asyncio.sleep(0.25 * (2**attempt))
            continue

        # Non-retriable: log everything and raise
        log_info(
            account,
            "_signed_get_json",
            f"rest.error account={account} path={path} status={r.status_code} code={code} msg={msg} used={used} body={body_text}",
        )
        r.raise_for_status()

    # Final raise after retries exhausted
    r.raise_for_status()  # type: ignore[name-defined]


# 3) use the helper inside your fetch
async def fetch_open_positions_df(
    account: str, client: httpx.AsyncClient
) -> pd.DataFrame:
    rows: List[Dict[str, Any]] = await _signed_get_json(
        account, client, "/fapi/v3/positionRisk", {}
    )
    pos_df = pd.DataFrame(rows)

    if pos_df.empty or "positionAmt" not in pos_df.columns:
        out = pd.DataFrame(columns=["positionAmt", "leverage"]).astype(
            {"positionAmt": float, "leverage": int}
        )
        out.index.name = "symbol"
        return out

    pos_df["positionAmt"] = (
        pd.to_numeric(pos_df["positionAmt"], errors="coerce").fillna(0.0).round(2)
    )
    open_df = pos_df[pos_df["positionAmt"] != 0.0].copy()
    if open_df.empty:
        out = pd.DataFrame(columns=["positionAmt", "leverage"]).astype(
            {"positionAmt": float, "leverage": int}
        )
        out.index.name = "symbol"
        return out

    if "leverage" in open_df.columns:
        open_df["leverage"] = (
            pd.to_numeric(open_df["leverage"], errors="coerce").fillna(0).astype(int)
        )
        out = open_df[["symbol", "positionAmt", "leverage"]].copy()
    else:
        cfg = await _signed_get_json(account, client, "/fapi/v1/symbolConfig", {})
        cfg_df = pd.DataFrame(cfg)
        if {"symbol", "leverage"}.issubset(cfg_df.columns):
            cfg_df["leverage"] = (
                pd.to_numeric(cfg_df["leverage"], errors="coerce").fillna(0).astype(int)
            )
            out = open_df.merge(
                cfg_df[["symbol", "leverage"]],
                on="symbol",
                how="left",
            )[["symbol", "positionAmt", "leverage"]]
            out["leverage"] = (
                pd.to_numeric(out["leverage"], errors="coerce").fillna(0).astype(int)
            )
        else:
            open_df["leverage"] = 0
            out = open_df[["symbol", "positionAmt", "leverage"]].copy()

    out["positionAmt"] = out["positionAmt"].astype(float)
    return out.set_index("symbol").sort_index()


# ------------------------ Refresh binance data cache --------------------------
async def refresh_binance_position(account: str) -> None:  # redis_watch.py side
    if not _binance_enabled(account):
        log_info(
            account,
            "BINANCE-WEBSOCKET",
            "[refresh_binance_position] skipped (binance disabled for account)",
        )
        return

    while True:
        try:
            binance_position_df[account] = await get_binance_positions(account)
            log_info(
                account,
                "BINANCE-WEBSOCKET",
                "[refresh_binance_position] binance_position_df updated successfully!",
            )
            break
        except Exception as e:
            # Upstream not available; don't emit mismatches
            log_info(
                account,
                "BINANCE-WEBSOCKET",
                f"[refresh_binance_position] skipped (fetch binance error): {e}, Retrying...",
            )
            await asyncio.sleep(BINANCE_RETRY_SEC)


async def update_binance_positions(
    account: str, client: httpx.AsyncClient
) -> None:  # websocket trade detected side
    if not _binance_enabled(account):
        log_info(
            account,
            "update_binance_ws_positions",
            "binance disabled for this account (update skip)",
        )
        return

    try:
        binance_acct_df = await fetch_open_positions_df(account, client)
        await refresh_redis_cache(multi_account=False, acct=account)
        binance_position_df[account] = binance_acct_df
        await compare_df(account)
        log_info(
            account,
            "update_binance_ws_positions",
            f"binance_cache.update for account {account} = {binance_acct_df}",
        )
    except Exception as e:
        log_info(
            account,
            "update_binance_ws_positions",
            f"binance_cache.update.error account={account} err={e}",
        )


async def binance_ws_loop(
    account: str, client: httpx.AsyncClient, interval: int
) -> None:  # only for testing
    if not _binance_enabled(account):
        log_info(account, "loop", "binance_ws_loop disabled for this account")
        return

    while True:
        try:
            await update_binance_positions(account, client)
            break
        except Exception as e:
            log_info(account, "loop", f"binance ws loop fail: {e}")
        await asyncio.sleep(interval)


# ------------------------------ Extra helpers --------------------------------
def _is_qualifying(ev: Dict[str, object]) -> bool:
    o = ev.get("o", {}) if isinstance(ev.get("o"), dict) else {}
    if not ONLY_ON_FILLS:
        return True
    return (o.get("x") == "TRADE") or (o.get("X") in ("PARTIALLY_FILLED", "FILLED"))


def _order_key(ev: Dict[str, object]) -> Tuple[Optional[str], object]:
    o = ev.get("o", {}) if isinstance(ev.get("o"), dict) else {}
    return (o.get("s"), o.get("i") or o.get("c") or o.get("t") or "unknown")


# --- main function and runner ------------------------------------------------
async def combined_ws_task(
    account_by_lk: Dict[str, str],
    listen_keys: List[str],
    client: httpx.AsyncClient,
) -> None:
    """
    Connects to /stream?streams=<lk1>/<lk2>/..., dispatches by stream name.
    If any LK rotates, rebuild URL on next reconnect (keep this task modest).
    """
    backoff = 1
    # Per-account state:
    state: Dict[str, Dict[str, object]] = {
        acct: {
            "last_trade_seen_ts": time.monotonic(),
            "trade_print_armed": True,
            "last_inactivity_fire_ts": 0.0,
            "recent_order_print_ts": {},
        }
        for acct in set(account_by_lk.values())
    }

    while True:
        path = "/".join(listen_keys)
        url = f"{WS_BASE_COMBINED}?streams={path}"
        try:
            async with websockets.connect(
                url,
                max_queue=4096,
                ping_interval=20,
                ping_timeout=60,
            ) as ws:
                log_info(
                    "",
                    "combined_ws_task",
                    f"ws.combined.connected streams={len(listen_keys)}",
                )
                backoff = 1
                while True:
                    msg = await ws.recv()
                    try:
                        payload = json.loads(msg)
                    except Exception:
                        continue
                    stream = payload.get("stream")
                    data = payload.get("data", {})
                    acct = account_by_lk.get(stream or "")
                    if not acct:
                        continue
                    if not _binance_enabled(acct):
                        # Should not happen if inputs are filtered, but be safe
                        continue
                    if data.get("e") != "ORDER_TRADE_UPDATE":
                        continue
                    if not _is_qualifying(data):
                        continue

                    st = state[acct]
                    now_ts = time.monotonic()
                    key = _order_key(data)
                    recent: Dict[Tuple[Optional[str], object], float] = st[
                        "recent_order_print_ts"
                    ]  # type: ignore[assignment]
                    last_print = recent.get(key, 0.0)
                    if now_ts - last_print < DEDUPE_WINDOW_SEC:
                        st["last_trade_seen_ts"] = now_ts  # type: ignore[assignment]
                        continue

                    if st["trade_print_armed"]:  # type: ignore[index]
                        log_info(
                            acct,
                            "combined_ws_task",
                            f"trade.detected account={acct} key={key}",
                        )
                        if acct not in testing_accounts:
                            asyncio.create_task(update_binance_positions(acct, client))
                        else:
                            # Testing path: direct fetch/log, still only for enabled accounts
                            binance_acct_df = await fetch_open_positions_df(
                                acct, client
                            )
                            log_info(
                                acct,
                                "combined_ws_task",
                                f"trade.detected testing_account={acct} df={binance_acct_df}",
                            )

                        st["trade_print_armed"] = False  # type: ignore[index]
                        recent[key] = now_ts
                    else:
                        log_info(
                            acct,
                            "combined_ws_task",
                            f"trade.burst.suppressed account={acct} key={key}",
                        )

                    st["last_trade_seen_ts"] = now_ts  # type: ignore[index]
                    cutoff = now_ts - DEDUPE_WINDOW_SEC
                    st["recent_order_print_ts"] = {
                        k: t for k, t in recent.items() if t >= cutoff
                    }  # type: ignore[assignment]

        except Exception as e:
            log_info("", "combined_ws_task", f"ws.combined.error err={e}")
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 30)
            continue

        await asyncio.sleep(1)


@dataclass
class ListenKeyRef:
    value: str


async def binance_websocket_interval() -> None:
    """
    Main entry point for Binance websockets.

    - Builds the account list from ACCOUNTS + testing_accounts
    - Filters it so that ONLY BINANCE_ENABLED_ACCOUNTS (fund2, fund3) remain
    - Starts listenKey keepalive and combined trade stream for those accounts only
    """
    raw_accounts = [redis_account_name(account) for account in ACCOUNTS]
    raw_accounts += testing_accounts

    # Only keep Binance-enabled accounts (fund2, fund3)
    accounts = []
    for a in raw_accounts:
        if _binance_enabled(a):
            accounts.append(a)

    # De-dupe while preserving order
    seen: set[str] = set()
    accounts = [a for a in accounts if not (a in seen or seen.add(a))]

    if not accounts:
        log_info(
            "",
            "binance_websocket_interval",
            "no binance-enabled accounts; websocket loop not started",
        )
        return

    log_info("", "binance_websocket_interval", f"binance-enabled accounts={accounts}")

    # One shared HTTP client
    limits = httpx.Limits(max_keepalive_connections=50, max_connections=100)
    async with httpx.AsyncClient(http2=True, limits=limits, timeout=15.0) as client:
        # Provision listenKeys
        lk_refs: Dict[str, ListenKeyRef] = {}
        for a in accounts:
            lk = await new_listen_key(a, client)
            lk_refs[a] = ListenKeyRef(lk)

        # Keepalive + (optional) snapshots for each account (staggered)
        tasks: List[asyncio.Task] = []
        for a in accounts:
            log_info("", "binance_websocket_interval", f"a = {a}")
            tasks.append(
                asyncio.create_task(
                    keepalive_loop(a, client, lk_refs[a]),
                    name=f"keepalive:{a}",
                )
            )
            # tasks.append(asyncio.create_task(binance_ws_loop(a, client, 30), name=f"snapshot:{a}"))  # only for testing

        # WS choice
        # Map stream → account; for combined, the stream path is the listenKey
        account_by_stream = {lk_refs[a].value: a for a in accounts}
        tasks.append(
            asyncio.create_task(
                combined_ws_task(
                    account_by_stream, list(account_by_stream.keys()), client
                ),
                name="ws:combined",
            )
        )

        # Run until cancelled
        try:
            await asyncio.gather(*tasks)
        finally:
            for t in tasks:
                t.cancel()
            with contextlib.suppress(Exception):
                await asyncio.gather(*tasks)
