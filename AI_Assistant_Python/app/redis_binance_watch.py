from __future__ import annotations

import asyncio
from typing import Final

from .binance_websocket import refresh_binance_position
from .compare_positions import compare_df
from .config import ACCOUNTS, REDIS_PERIODIC_SEC
from .logging import log_info
from .redis_io import refresh_redis_cache
from .util.accounts import redis_account_name

# from .next_health_bridge import maybe_trigger_ssh_reconnect


# app/redis_watch.py
async def regular_redis_binance_check() -> None:
    # accounts = ["mirrorx1", "mirrorx2", "af5", "office", "mirrorx3", "mirrorx4", "af1", "team", "fund2", "fund3"]
    accounts = [redis_account_name(account) for account in ACCOUNTS]
    log_info("", "REDIS-BINANCE-REGULAR-CHECK", f"[TEST] = {accounts}")
    period: Final[int] = REDIS_PERIODIC_SEC
    log_info(
        "",
        "REDIS-BINANCE-REGULAR-CHECK",
        f"starting; period={period}s (sleeping 5s initial)",
    )
    await asyncio.sleep(5)

    binance_turn_cntr = 0
    while True:
        try:
            await refresh_redis_cache(multi_account=True, acct="")
            log_info("", "REDIS-REGULAR-CHECK", "success await refresh_redis_cache")
        except Exception as e:
            log_info(
                "", "REDIS-REGULAR-CHECK", f"failed await refresh_redis_cache: {e}"
            )

            # now_mono = time.monotonic()
            # await maybe_trigger_ssh_reconnect(now_mono, )

        for account in accounts:
            try:
                if (
                    binance_turn_cntr % 3 == 0
                ):  # circular addition: check binance every 3 mins since there's a websocket
                    await refresh_binance_position(account)
                    log_info(
                        "",
                        "REDIS-BINANCE-CHECK",
                        f"success await refresh_binance_position{account}",
                    )
            except Exception as e:
                log_info(
                    "",
                    "REDIS-BINANCE-CHECK",
                    f"failed await refresh_binance_position{account}: {e}",
                )
            await compare_df(account)
        binance_turn_cntr = (
            binance_turn_cntr + 1
        ) % 3  # circular addition: check binance every 3 mins since there's a websocket
        await asyncio.sleep(60 * 1)  # 1 min
