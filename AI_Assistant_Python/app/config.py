# app/config.py
from __future__ import annotations

import logging
import os
import ssl
import time
from typing import Any, Dict, List, Optional, Tuple

import httpx
from dotenv import dotenv_values

logger = logging.getLogger("config")

# ──────────────────────────────────────────────────────────────
# .env precedence over OS env (fallback)
# ──────────────────────────────────────────────────────────────
_DOTENV = dotenv_values(".env")  # values from .env; missing keys -> None


def _env(name: str, default: Optional[str] = None) -> str:
    """Return value with .env taking precedence over OS env; fall back to default."""
    v = _DOTENV.get(name)
    if v is None:
        v = os.getenv(name, default)
    return str(v) if v is not None else ("" if default is None else str(default))


def _env_int(name: str, default: int) -> int:
    try:
        return int(_env(name, str(default)))
    except Exception:
        return default


def _env_bool(name: str, default: bool) -> bool:
    raw = _env(name, "1" if default else "0").strip().lower()
    return raw in ("1", "true", "t", "yes", "y", "on")


# ──────────────────────────────────────────────────────────────
# Redis dynamic TLS (unchanged behavior)
# ──────────────────────────────────────────────────────────────
REDIS_HOST: str = _env("REDIS_HOST", "localhost")
REDIS_PORT: int = _env_int("REDIS_PORT", 6381)

# REDIS_TLS: auto | true | false
REDIS_TLS_MODE: str = _env("REDIS_TLS", "auto").strip().lower()
# 0 = skip verify (dev / self-signed / SSH tunnel), 1 = strict verify
REDIS_SSL_VERIFY: int = _env_int("REDIS_SSL_VERIFY", 0)

# Optional full URL takes precedence if provided
REDIS_URL_ENV: Optional[str] = _env("REDIS_URL") or None


def _resolve_tls(port: int, mode: str) -> bool:
    if mode == "true":
        return True
    if mode == "false":
        return False
    # auto: standard convention 6380 = TLS; we mirror prior behavior using configured REDIS_PORT
    return port == REDIS_PORT


def build_redis_url() -> Tuple[str, Dict[str, Any]]:
    """
    Returns (url, pool_kwargs) for redis.asyncio.ConnectionPool.from_url.
    We DO NOT pass `ssl=`; we rely on the scheme (redis/rediss) and apply
    verification knobs via pool kwargs.
    """
    if REDIS_URL_ENV:
        url = REDIS_URL_ENV
        tls = url.startswith("rediss://")
    else:
        use_tls = _resolve_tls(REDIS_PORT, REDIS_TLS_MODE)
        scheme = "rediss" if use_tls else "redis"
        url = f"{scheme}://{REDIS_HOST}:{REDIS_PORT}"
        tls = use_tls

    pool_kwargs: Dict[str, Any] = {
        "max_connections": 50,
        "socket_keepalive": True,
        "retry_on_timeout": True,
        "health_check_interval": 30,
    }

    if tls:
        if REDIS_SSL_VERIFY:
            # strict verification (production)
            pool_kwargs["ssl_cert_reqs"] = ssl.CERT_REQUIRED
            pool_kwargs["ssl_check_hostname"] = True
        else:
            # dev / SSH tunnel / self-signed / hostname mismatch
            pool_kwargs["ssl_cert_reqs"] = ssl.CERT_NONE
            pool_kwargs["ssl_check_hostname"] = False

    return url, pool_kwargs


# Export URL + pool kwargs for any module that expects them
REDIS_URL, REDIS_POOL_KWARGS = build_redis_url()
USE_TLS: bool = REDIS_URL.startswith("rediss://")
BASE_URL: str = REDIS_URL

# Global timeout used by probes/redis ops
PROBE_TIMEOUT_SEC: int = _env_int("PROBE_TIMEOUT_SEC", 30)

# ──────────────────────────────────────────────────────────────
# Intervals / thresholds used by monitors
# ──────────────────────────────────────────────────────────────
PING_INTERVAL_SEC: int = _env_int("PING_INTERVAL_SEC", 10)
FAILURE_THRESHOLD: int = _env_int("FAILURE_THRESHOLD", 8)
HEALTHY_THRESHOLD: int = _env_int("HEALTHY_THRESHOLD", 5)
REDIS_FAILURE_THRESHOLD: int = _env_int("REDIS_FAILURE_THRESHOLD", 8)
REDIS_HEALTHY_THRESHOLD: int = _env_int("REDIS_HEALTHY_THRESHOLD", 5)

INTERNET_PROBE_EVERY: int = _env_int("INTERNET_PROBE_EVERY", PING_INTERVAL_SEC)
REDIS_PROBE_EVERY: int = _env_int("REDIS_PROBE_EVERY", PING_INTERVAL_SEC)
BINANCE_HTTP_EVERY: int = _env_int("BINANCE_HTTP_EVERY", 60)

# ──────────────────────────────────────────────────────────────
# Binance constants
# ──────────────────────────────────────────────────────────────
REST_BASE: str = "https://fapi.binance.com"
REST: str = REST_BASE
WS_BASE: str = "wss://fstream.binance.com/ws"

KEEP_ALIVE_LOOP_SEC: int = _env_int("KEEP_ALIVE_LOOP_SEC", 30 * 60)  # 30m
LISTENING_SEC: int = _env_int("LISTENING_SEC", 3 * 60)  # 3m
BINANCE_PERIODIC_SEC: int = _env_int("BINANCE_PERIODIC_SEC", 120)  # 2m
REDIS_PERIODIC_SEC: int = _env_int("REDIS_PERIODIC_SEC", 60)  # 1m

BINANCE_MIN_INTERVAL_SEC: int = _env_int("BINANCE_MIN_INTERVAL_SEC", 120)
BINANCE_STALE_GRACE_SEC: int = _env_int("BINANCE_STALE_GRACE_SEC", 600)
SYMBOLCFG_MIN_INTERVAL_SEC: int = _env_int("SYMBOLCFG_MIN_INTERVAL_SEC", 300)

TRADE_MISMATCH_GRACE: int = _env_int("TRADE_MISMATCH_GRACE", 120)

BINANCE_RETRY_SEC: int = _env_int("BINANCE_RETRY_SEC", 15)
REDIS_RETRY_SEC: int = _env_int("REDIS_RETRY_SEC", 5)

# ──────────────────────────────────────────────────────────────
# Accounts: API-only, no default / env fallback
# ──────────────────────────────────────────────────────────────

# Use 127.0.0.1 explicitly to avoid localhost/IPv6 weirdness on Windows
ACCOUNTS_API_URL: str = _env(
    "ACCOUNTS_API_URL",
    "http://127.0.0.1:3000/api/accounts/public",
).strip()

# Bump timeout to give Next.js dev server plenty of time on first build
ACCOUNTS_API_TIMEOUT_SEC: float = float(_env("ACCOUNTS_API_TIMEOUT_SEC", "15.0"))

ACCOUNTS_API_REFRESH_SEC: int = _env_int("ACCOUNTS_API_REFRESH_SEC", 60)
ACCOUNTS_API_AUTH_HEADER: str = _env(
    "ACCOUNTS_API_AUTH_HEADER", ""
).strip()  # optional "Authorization: Bearer xxx"

# cached data
_cached_accounts: List[str] = []
_cached_aws_map: Dict[str, str] = {}
_cached_at: float = 0.0


def _now() -> float:
    return time.monotonic()


def _needs_refresh() -> bool:
    return (_now() - _cached_at) >= max(5, ACCOUNTS_API_REFRESH_SEC)


def _normalize_name(*vals: Optional[str]) -> Optional[str]:
    for v in vals:
        if v:
            s = v.strip()
            if s:
                return s
    return None


def _fetch_accounts_from_api() -> tuple[List[str], Dict[str, str]]:
    """
    Calls the public Next.js API:
      GET /api/accounts/public -> { accounts: [{ binanceName?, redisName?, dbName?, ... }, ...] }

    Returns:
      - accounts: list[str]   (preferred: redisName, fallback: binanceName, then dbName)
      - aws_map: dict[trading_account_name] = dbName   (dbName is the AWS env name)

    If the API is unreachable or returns no usable accounts, this raises RuntimeError
    with a message telling you to start AI_Agent first.
    """
    headers: Dict[str, str] = {}
    if ACCOUNTS_API_AUTH_HEADER:
        # Allow passing the entire line, e.g., "Authorization: Bearer abc"
        if ":" in ACCOUNTS_API_AUTH_HEADER:
            k, v = ACCOUNTS_API_AUTH_HEADER.split(":", 1)
            headers[k.strip()] = v.strip()
        else:
            headers["Authorization"] = ACCOUNTS_API_AUTH_HEADER

    logger.info(
        "[config] Fetching accounts from %s (timeout=%.1fs)",
        ACCOUNTS_API_URL,
        ACCOUNTS_API_TIMEOUT_SEC,
    )

    try:
        with httpx.Client(timeout=ACCOUNTS_API_TIMEOUT_SEC) as client:
            r = client.get(ACCOUNTS_API_URL, headers=headers)
            r.raise_for_status()
            payload = r.json()
    except Exception as e:
        msg = (
            f"accounts api request failed: {e}. "
            "Run AI_Agent first and ensure /api/accounts/public is reachable."
        )
        logger.error("[config] %s", msg)
        raise RuntimeError(msg) from e

    items = payload.get("accounts") or []
    accounts: List[str] = []
    aws_map: Dict[str, str] = {}

    for it in items:
        redis_name_raw = (it.get("redisName") or "").strip()
        binance_name_raw = (it.get("binanceName") or "").strip()
        db_name_raw = (it.get("dbName") or "").strip()

        # Prefer redisName so Redis keys like {redisName}_error line up
        name = _normalize_name(redis_name_raw, binance_name_raw, db_name_raw)
        if not name:
            continue

        accounts.append(name)
        # dbName is the "AWS env" name; monitors lower() it when building keys.
        aws_name = db_name_raw or "unknown"
        aws_map[name] = aws_name

    # de-dup while preserving order
    seen: set[str] = set()
    uniq_accounts: List[str] = []
    for a in accounts:
        if a not in seen:
            uniq_accounts.append(a)
            seen.add(a)

    # Skip some legacy/mirror accounts if needed
    account_skip = [
        "mx1",
        "mx2",
        "mx3",
        "mx4",
        "mx6",
        "mirrorx1",
        "mirrorx2",
        "mirrorx3",
        "mirrorx4",
        "mirrorx6",
    ]
    if account_skip:
        uniq_accounts = [a for a in uniq_accounts if a not in account_skip]
        aws_map = {k: v for k, v in aws_map.items() if k in uniq_accounts}

    if not uniq_accounts:
        msg = (
            "[config] No trading accounts available from API. "
            "Run AI_Agent first so it can create accounts and expose /api/accounts/public."
        )
        logger.error(msg)
        raise RuntimeError(msg)

    logger.info(
        "[config] Accounts fetched from API: %s (env map=%s)",
        ", ".join(uniq_accounts),
        {k: v for k, v in aws_map.items()},
    )
    return uniq_accounts, aws_map


def refresh_accounts_cache(force: bool = False) -> None:
    """
    Refresh account cache from the API only.

    No env/default fallback. If API fails or returns no accounts,
    this raises and the app should not run.
    """
    global _cached_at, _cached_accounts, _cached_aws_map
    if not force and not _needs_refresh():
        return

    accounts, aws_map = _fetch_accounts_from_api()

    _cached_accounts = accounts
    _cached_aws_map = aws_map
    _cached_at = _now()
    logger.info("[config] Fetched %d account(s) from API.", len(accounts))


def get_accounts() -> List[str]:
    refresh_accounts_cache()
    return list(_cached_accounts)


def get_aws_accounts_map() -> Dict[str, str]:
    """
    Returns mapping:
        { redisName | binanceName | dbName : dbName }

    Where redisName is preferred, so with your example payload we get:
        { "fund3": "ZEUS", "fund2": "ZEUS", "af2": "POSEIDON", "mx5": "ARES" }
    (and monitors will lowercase these names when building Redis keys.)
    """
    refresh_accounts_cache()
    return dict(_cached_aws_map)


# Populate globals expected by old code paths
try:
    ACCOUNTS: List[str] = get_accounts()
    AWS_ACCOUNTS: Dict[str, str] = get_aws_accounts_map()
except Exception as e:
    # Fail fast – app should not run without accounts from API
    logger.error("Failed to initialize accounts from API: %s", e)
    raise


# ──────────────────────────────────────────────────────────────
# Misc helpers expected by some modules
# ──────────────────────────────────────────────────────────────
def in_pause_window() -> bool:
    """
    Stub hook. If you have reporting blackout windows, implement logic here.
    Keeping it returning False preserves prior behavior.
    """
    return False
