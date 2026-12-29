# app/v2_compare_positions.py
from __future__ import annotations

import pandas as pd

from . import status_ws
from .logging import log_info
from .redis_binance_cache import (
    binance_position_df,
    has_error,
    redis_acct_df,
    redis_live_df,
)
from .sound import speak_error, speak_resolved
from .util.accounts import ui_account_name


async def compare_df(account) -> None:
    try:
        binance_df = binance_position_df[account]
        log_info(account, "compare_df", f"binance_df = {binance_df}")
    except Exception as e:
        log_info(account, "compare_df", f"failed to refresh binance_df: {e}")

    try:
        redis_df = redis_acct_df[account]
        log_info(account, "compare_df", f"redis_df = {redis_df}")
    except Exception as e:
        log_info(account, "compare_df", f"failed to refresh redis_acct_df: {e}")

    try:
        live_df = redis_live_df[account]
        log_info(account, "compare_df", f"live_df = {live_df}")
    except Exception as e:
        log_info(account, "compare_df", f"failed to refresh redis_live_df: {e}")

    # log_info(account, "compare_df", f"binance_df.empty = {binance_df.empty}")
    # log_info(account, "compare_df", f"redis_df.empty = {redis_df.empty}")
    # log_info(account, "compare_df", f"live_df.empty = {live_df.empty}")

    ui_acct = ui_account_name(account)

    if binance_df.empty and redis_df.empty and live_df.empty:
        # Let's assume that all df being empty means all are non-error and equal and thus no discrepancy
        log_info(account, "compare_df", f"no trade mismatch!")
        if has_error[account] == True:
            await status_ws.update_error_state("clear", "TRADE MISMATCH", ui_acct)
            try:
                await speak_resolved(
                    "TRADE MISMATCH", account
                )  # ← speak instead of static mp3
            except Exception:
                pass
            has_error[account] = False
        return
    # elif binance_df.empty or redis_df.empty or live_df.empty:
    #     return

    try:
        compare1 = binance_df.equals(redis_df)
        log_info(
            account,
            "compare_df",
            f"successful compare with binance_df and redis_acct_df",
        )
    except Exception as e:
        log_info(
            account,
            "compare_df",
            f"failed compare with binance_df and redis_acct_df: {e}",
        )

    try:
        compare2 = binance_df.equals(live_df)
        log_info(
            account,
            "compare_df",
            f"successful compare with binance_df and redis_live_df",
        )
    except Exception as e:
        log_info(
            account,
            "compare_df",
            f"failed compare with binance_df and redis_live_df: {e}",
        )

    try:
        compare3 = redis_df.equals(live_df)
        log_info(
            account,
            "compare_df",
            f"successful compare with redis_acct_df and redis_live_df",
        )
    except Exception as e:
        log_info(
            account,
            "compare_df",
            f"failed compare with redis_acct_df and redis_live_df: {e}",
        )

    try:
        all_compares = compare1 and compare2 and compare3
        log_info(account, "compare_df", f"successful compare with all df")
    except Exception as e:
        log_info(account, "compare_df", f"failed compare with all df: {e}")

    # log_info(account, "compare_df", f"compare1 = {compare1}")
    # log_info(account, "compare_df", f"compare2 = {compare2}")
    # log_info(account, "compare_df", f"compare3 = {compare3}")
    # log_info(account, "compare_df", f"all_compares = {all_compares}")

    if all_compares == True:
        log_info(account, "compare_df", f"no trade mismatch!")
        if has_error[account] == True:
            await status_ws.update_error_state("clear", "TRADE MISMATCH", ui_acct)
            try:
                await speak_resolved(
                    "TRADE MISMATCH", account
                )  # ← speak instead of static mp3
            except Exception:
                pass
            has_error[account] = False

    elif all_compares == False:
        log_info(account, "compare_df", f"has trade mismatch!")
        if has_error[account] == False:
            await status_ws.update_error_state("add", "TRADE MISMATCH", ui_acct)
            try:
                await speak_error(
                    "TRADE MISMATCH", account
                )  # ← speak instead of static mp3
            except Exception:
                pass
            has_error[account] = True
