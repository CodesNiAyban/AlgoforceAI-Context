from __future__ import annotations

import asyncio
import io
import logging
from typing import Any, Dict, List, Optional

import redis
from redis.asyncio import ConnectionPool, Redis

from .config import ACCOUNTS
from .positions import get_db, get_live
from .redis_binance_cache import redis_acct_df, redis_live_df
from .util.accounts import redis_account_name

log = logging.getLogger(__name__)

# Sentinel used to indicate a Redis *transport* error (timeout/connection),
# so callers can distinguish that from a real "key is missing" (None).
ERROR_SENTINEL: bytes = b"__REDIS_ERROR__"

# Pool (keep your existing settings if you prefer)
pool = ConnectionPool(
    host="localhost",
    port=6381,
    socket_keepalive=True,
    retry_on_timeout=True,
    health_check_interval=30,
    socket_connect_timeout=0.25,
    max_connections=50,
)

_client: Redis = Redis(host="localhost", port=6381, db=0)


def get_client() -> Redis:
    return _client


def make_redis() -> Redis:
    return Redis(host="localhost", port=6381, db=0)


r = make_redis()


# ─────────────────────────────────────────────────────────────
# SAFE GETS (AWS / monitoring)
# ─────────────────────────────────────────────────────────────
async def safe_get_aws(name: str, timeout: float) -> Optional[bytes]:
    """
    Get a key with bounded latency.

    Returns:
      - actual bytes value if the GET succeeded (may be None if key missing)
      - ERROR_SENTINEL if we hit a Redis timeout/connection problem

    NEVER returns Exception objects. No noisy tracebacks for expected failures.
    """
    ExpectedTimeouts = (
        asyncio.TimeoutError,
        redis.exceptions.TimeoutError,
    )
    ExpectedConnErrs = (redis.exceptions.ConnectionError,)
    ExpectedCancels = (asyncio.CancelledError,)

    async def _try_get(client: Redis) -> Optional[bytes]:
        try:
            return await asyncio.wait_for(client.get(name), timeout=timeout)
        except ExpectedTimeouts:
            return ERROR_SENTINEL
        except ExpectedConnErrs:
            return ERROR_SENTINEL
        except ExpectedCancels:
            return ERROR_SENTINEL
        except Exception as e:
            # Truly unexpected; keep it quiet but visible for devs.
            log.debug(
                "redis.safe_get: unexpected error key=%s err=%s",
                name,
                e.__class__.__name__,
            )
            return ERROR_SENTINEL

    v = await _try_get(r)
    # If we got a *real* value (including None) return it; if error, maybe retry.
    if v is not ERROR_SENTINEL:
        return v

    # one more chance on same client
    v2 = await _try_get(r)
    if v2 is not ERROR_SENTINEL:
        return v2

    # fallback client
    fb = make_redis()
    return await _try_get(fb)


async def safe_get_compare(name: str, timeout: float):
    try:
        return await asyncio.wait_for(r.get(name), timeout=timeout)
    except (redis.exceptions.ConnectionError, redis.exceptions.TimeoutError):
        try:
            return await asyncio.wait_for(r.get(name), timeout=timeout)
        except (redis.exceptions.ConnectionError, redis.exceptions.TimeoutError):
            fallback = make_redis()
            try:
                return await asyncio.wait_for(fallback.get(name), timeout=timeout)
            except Exception as fallback_err:
                return fallback_err


async def safe_get_compares(keys, timeout: float):
    try:
        return await asyncio.wait_for(r.mget(keys), timeout=timeout)
    except (redis.exceptions.ConnectionError, redis.exceptions.TimeoutError):
        try:
            return await asyncio.wait_for(r.mget(keys), timeout=timeout)
        except (redis.exceptions.ConnectionError, redis.exceptions.TimeoutError):
            fallback = make_redis()
            try:
                return await asyncio.wait_for(fallback.mget(keys), timeout=timeout)
            except Exception as fallback_err:
                return fallback_err


async def get_aws_with_timeout(key: str, timeout: float) -> Optional[bytes]:
    """
    Wrapper used by AWS monitors.

    NOTE: may return ERROR_SENTINEL to indicate a *transport* error;
    callers should treat that as "no sample" instead of "key missing".
    """
    return await safe_get_aws(key, timeout)


async def get_compare_with_timeout(key: str, timeout: float):
    return await safe_get_compare(key, timeout)


async def get_many_as_list_of_dicts(
    r: Redis, keys: List[str]
) -> List[Dict[str, Any]]:
    pipe = r.pipeline(transaction=False)
    for k in keys:
        pipe.get(k)
    values = await pipe.execute()
    # decode or keep bytes; here we decode to UTF-8, keep None for misses
    return [
        {k: (v.decode("utf-8") if v is not None else None)}
        for k, v in zip(keys, values)
    ]


# ─────────────────────────────────────────────────────────────
# REDIS SNAPSHOT CACHE (unchanged)
# ─────────────────────────────────────────────────────────────
r_v2 = r


async def refresh_redis_cache(multi_account: bool, acct: str) -> None:
    from .config import ACCOUNTS as CONFIG_ACCOUNTS  # avoid circular import at top

    accounts = [redis_account_name(account) for account in CONFIG_ACCOUNTS]
    if not multi_account:
        accounts = [redis_account_name(acct)]
    live = [f"{account}_live" for account in accounts]
    keys = accounts + live

    results = await get_many_as_list_of_dicts(r_v2, keys)
    for item in results:
        ((key, value),) = item.items()
        isLive = key.endswith("_live")
        account_name = key.replace("_live", "")
        if isLive:
            redis_live_df[account_name] = await get_live(account_name, value)
        else:
            redis_acct_df[key] = await get_db(key, value)
