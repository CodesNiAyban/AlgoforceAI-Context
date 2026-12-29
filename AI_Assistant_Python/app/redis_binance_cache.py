# app/v2_redis_binance_cache.py
from __future__ import annotations

from typing import Dict
from zoneinfo import ZoneInfo

import pandas as pd

from .config import ACCOUNTS
from .util.accounts import redis_account_name

PH_TZ = ZoneInfo("Asia/Manila")
accounts = [redis_account_name(account) for account in ACCOUNTS]
binance_position_df: Dict[str, pd.DataFrame] = {
    acct: pd.DataFrame() for acct in accounts
}
redis_acct_df: Dict[str, pd.DataFrame] = {acct: pd.DataFrame() for acct in accounts}
redis_live_df: Dict[str, pd.DataFrame] = {acct: pd.DataFrame() for acct in accounts}
has_error: Dict[str, bool] = {acct: False for acct in accounts}
