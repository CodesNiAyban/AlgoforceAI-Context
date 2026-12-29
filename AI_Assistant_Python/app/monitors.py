from __future__ import annotations

import asyncio
import logging
from collections import defaultdict
from typing import Dict, List, Optional, Tuple

from .config import (
    AWS_ACCOUNTS,
    PING_INTERVAL_SEC,
    REDIS_FAILURE_THRESHOLD,
    REDIS_HEALTHY_THRESHOLD,
)
from .redis_io import ERROR_SENTINEL, get_aws_with_timeout, get_client
from .sound import speak_resolved
from .status_ws import blockers_active, update_error_state

# Keep import for compatibility if your UI needs it (safe even if unused)
from .util.accounts import ui_account_name  # noqa: F401

log = logging.getLogger(__name__)

# ─────────────────────────────────────────────────────────────
# Policy:
#   • L3 = ENV heartbeat truly NULL (key missing) with hysteresis
#          (transport errors/timeouts are ignored)
#          AND we "double-check" NULL once before counting it
#   • L2 = either per-account dead flag present OR ENV says 'dead' (with hysteresis)
#   • L1 = per-account {acct}_error key present (any *non-empty* value means "error")
#   • We never treat ENV 'dead' as L3; it's L2 (env-scoped fan-out)
# ─────────────────────────────────────────────────────────────

# Probe timeout for Redis GETs (seconds)
L3_PROBE_TIMEOUT_SEC: float = 5.0

# L3 thresholds (NULL heartbeat detection, env-scoped)
L3_MISS_THRESHOLD: int = max(2, REDIS_FAILURE_THRESHOLD)  # consec NULL samples → ADD L3
L3_CLEAR_THRESHOLD: int = max(
    2, REDIS_HEALTHY_THRESHOLD
)  # consec non-NULL (alive/dead) → CLEAR L3

# ENV 'dead' gating L2 (env-scoped)
L2_ENV_DEAD_THRESHOLD: int = max(
    2, REDIS_FAILURE_THRESHOLD
)  # consec 'dead' → env contributes L2
L2_ENV_CLEAR_THRESHOLD: int = max(
    2, REDIS_HEALTHY_THRESHOLD
)  # consec 'alive' → env stops contributing


def _dec(b: Optional[bytes]) -> Optional[str]:
    """Decode Redis bytes to normalized lowercase string; None if missing/invalid."""
    if b is None:
        return None
    try:
        return b.decode("utf-8", "ignore").strip().lower()
    except Exception:
        return None


def _has_nonempty_value(b: Optional[bytes]) -> bool:
    """
    Treat only *non-empty* values as "present":

      - None or b"" or whitespace-only → False (no error)
      - Any other bytes → True (error)

    NOTE: caller must handle ERROR_SENTINEL separately; we treat that as a
    transport error and skip it entirely.
    """
    if b is None:
        return False
    try:
        return bool(b.strip())
    except Exception:
        # If strip fails for some weird reason, be conservative and treat as present.
        return True


async def _read_env_status_with_double_check(env: str) -> Tuple[Optional[str], bool]:
    """
    Read {env}_status with:
      • ERROR_SENTINEL -> (None, False)   (no sample; transport error)
      • None on first read -> sleep 0.5s and re-read once.
         - If still None -> (None, True)  (real NULL heartbeat)
         - If alive/dead -> ("alive"/"dead", True)
      • 'alive'/'dead' -> (value, True)

    Returns:
        (value, has_sample)
    """
    key = f"{env}_status"
    raw = await get_aws_with_timeout(key, L3_PROBE_TIMEOUT_SEC)
    if raw is ERROR_SENTINEL:
        log.debug("aws_checks env=%s_status transport_error (first read)", env)
        return None, False

    if raw is None:
        # Possibly slow writer / slight delay — double check once before
        # we treat this as a true NULL heartbeat.
        await asyncio.sleep(0.5)
        raw2 = await get_aws_with_timeout(key, L3_PROBE_TIMEOUT_SEC)
        if raw2 is ERROR_SENTINEL:
            log.debug("aws_checks env=%s_status transport_error (second read)", env)
            return None, False
        raw = raw2

    # Now raw is either None (real missing) or actual bytes
    val = _dec(raw)  # 'alive' | 'dead' | None
    return val, True


async def aws_checks() -> None:
    """
    Watch AWS/Redis keys and fan out into L1/L2/L3 error states.

    Key schema (all lowercase):
      • {dbName}_status                # env heartbeat: "alive" | "dead" | missing
      • {dbName}_{redisName}_status    # per-account dead flag (any *non-empty* value means "dead")
      • {redisName}_error              # L1 per-account error flag (any *non-empty* value means "error")

    dbName and redisName here come from config.AWS_ACCOUNTS, which is built from
    Next.js /api/accounts/public where we PREFER redisName and map it to dbName.
    """
    # One early probe just to surface connectivity in logs; not required for logic.
    try:
        _ = get_client()
        log.info("aws_checks get_client succeeded!")
    except Exception as e:
        log.info("aws_checks failed due to: %s", e)

    # Lowercased views
    accounts_l = [a.lower() for a in AWS_ACCOUNTS.keys()]
    env_to_accounts: Dict[str, List[str]] = defaultdict(list)
    for acct, env in AWS_ACCOUNTS.items():
        env_to_accounts[env.lower()].append(acct.lower())

    # ── L1 counters (per account) ──
    l1_cnt: Dict[str, int] = {a: 0 for a in accounts_l}

    # ── L2 sources ──
    # (a) per-account dead-flag presence counters
    l2_key_cnt: Dict[str, int] = {a: 0 for a in accounts_l}
    # (b) env 'dead'/'alive' streaks and active flag
    env_dead_streak: Dict[str, int] = {env: 0 for env in env_to_accounts}
    env_alive_streak: Dict[str, int] = {env: 0 for env in env_to_accounts}
    env_dead_active: Dict[str, bool] = {env: False for env in env_to_accounts}
    # final per-account L2 active state (for edge-triggered add/clear)
    l2_active_prev: Dict[str, bool] = {a: False for a in accounts_l}

    # ── L3 (env NULL heartbeat) streaks and active flag ──
    l3_null_streak: Dict[str, int] = {env: 0 for env in env_to_accounts}
    l3_nonnull_streak: Dict[str, int] = {env: 0 for env in env_to_accounts}
    l3_active_env: Dict[str, bool] = {env: False for env in env_to_accounts}

    while True:
        try:
            # Respect global blockers (internet/redis offline) to avoid noisy cascades.
            if blockers_active():
                log.info("aws_checks.paused (offline blocker active)")
                await asyncio.sleep(PING_INTERVAL_SEC)
                continue

            # ─────────────────────────────
            # ENV heartbeat read (once per env) with double-check
            # ─────────────────────────────
            env_value: Dict[str, Optional[str]] = {}
            env_has_sample: Dict[str, bool] = {}
            for env in env_to_accounts.keys():
                val, has_sample = await _read_env_status_with_double_check(env)
                env_value[env] = val
                env_has_sample[env] = has_sample

            # ─────────────────────────────
            # L3: ENV heartbeat truly NULL ⇒ L3 (env fan-out)
            # (transport errors are ignored via env_has_sample=False)
            # ─────────────────────────────
            for env in env_to_accounts.keys():
                if not env_has_sample.get(env, False):
                    # No sample this tick (transport error): don't touch streaks.
                    continue

                val = env_value.get(env)
                if val is None:
                    # Real NULL/missing key after double-check.
                    l3_null_streak[env] += 1
                    l3_nonnull_streak[env] = 0
                    if (
                        not l3_active_env[env]
                        and l3_null_streak[env] >= L3_MISS_THRESHOLD
                    ):
                        l3_active_env[env] = True
                        for acct in env_to_accounts[env]:
                            await update_error_state("add", "L3 AWS ERROR", acct)
                else:
                    # 'alive' or 'dead'
                    l3_nonnull_streak[env] += 1
                    l3_null_streak[env] = 0
                    if (
                        l3_active_env[env]
                        and l3_nonnull_streak[env] >= L3_CLEAR_THRESHOLD
                    ):
                        l3_active_env[env] = False
                        for acct in env_to_accounts[env]:
                            await update_error_state("clear", "L3 AWS ERROR", acct)
                            try:
                                await speak_resolved("L3 AWS ERROR", acct)
                            except Exception:
                                pass

            # ─────────────────────────────
            # L2 (combined): per-account dead OR env 'dead'
            # ─────────────────────────────
            # 1) update env 'dead' streaks/flag
            for env in env_to_accounts.keys():
                if not env_has_sample.get(env, False):
                    # skip; transport error
                    continue

                val = env_value.get(env)
                if val == "dead":
                    env_dead_streak[env] += 1
                    env_alive_streak[env] = 0
                    if (
                        not env_dead_active[env]
                        and env_dead_streak[env] >= L2_ENV_DEAD_THRESHOLD
                    ):
                        env_dead_active[env] = True
                elif val == "alive":
                    env_alive_streak[env] += 1
                    env_dead_streak[env] = 0
                    if (
                        env_dead_active[env]
                        and env_alive_streak[env] >= L2_ENV_CLEAR_THRESHOLD
                    ):
                        env_dead_active[env] = False
                else:
                    # NULL heartbeat does not change L2 env flag (handled by L3)
                    pass

            # 2) per-account dead-flag presence and combine with env flag
            for acct, env in AWS_ACCOUNTS.items():
                a, e = acct.lower(), env.lower()

                # Per-account dead flag (any *non-empty* value present means 'dead' for that acct)
                try:
                    v2 = await get_aws_with_timeout(
                        f"{e}_{a}_status", L3_PROBE_TIMEOUT_SEC
                    )
                    if v2 is ERROR_SENTINEL:
                        # Transport error – skip this tick, don't move counters.
                        continue

                    if _has_nonempty_value(v2):
                        l2_key_cnt[a] += 1
                    else:
                        if l2_key_cnt[a] > 0:
                            l2_key_cnt[a] = 0
                except Exception as ex:
                    log.info("aws L2 read acct=%s err=%s", a, ex.__class__.__name__)

                key_source_active = l2_key_cnt[a] >= REDIS_FAILURE_THRESHOLD
                env_source_active = env_dead_active[e]
                combined_active = bool(key_source_active or env_source_active)

                # Edge-triggered add/clear for L2
                if combined_active and not l2_active_prev[a]:
                    await update_error_state("add", "L2 AWS ERROR", a)
                    l2_active_prev[a] = True
                elif (not combined_active) and l2_active_prev[a]:
                    await update_error_state("clear", "L2 AWS ERROR", a)
                    try:
                        await speak_resolved("L2 AWS ERROR", a)
                    except Exception:
                        pass
                    l2_active_prev[a] = False

            # ─────────────────────────────
            # L1 per-account: {acct}_error present
            # ─────────────────────────────
            for acct in AWS_ACCOUNTS.keys():
                a = acct.lower()
                try:
                    v1 = await get_aws_with_timeout(f"{a}_error", L3_PROBE_TIMEOUT_SEC)
                    if v1 is ERROR_SENTINEL:
                        # Transport error – don't move counters.
                        continue

                    if _has_nonempty_value(v1):
                        # Non-empty value = error present
                        l1_cnt[a] += 1
                        if l1_cnt[a] >= REDIS_FAILURE_THRESHOLD:
                            await update_error_state("add", "L1 AWS ERROR", a)
                    else:
                        # Missing or empty = healthy / cleared
                        if l1_cnt[a] >= REDIS_HEALTHY_THRESHOLD:
                            await update_error_state("clear", "L1 AWS ERROR", a)
                            try:
                                await speak_resolved("L1 AWS ERROR", a)
                            except Exception:
                                pass
                        l1_cnt[a] = 0
                except Exception as ex:
                    log.info("aws L1 read acct=%s err=%s", a, ex.__class__.__name__)

        except Exception as loop_err:
            log.error("aws_checks.loop_error %s", loop_err.__class__.__name__)

        await asyncio.sleep(PING_INTERVAL_SEC)
