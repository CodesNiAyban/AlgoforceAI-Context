"""
watchdog.next_health_bridge – Windows-only bridge between the Next.js
SSE health stream and the watchdog error system, with automatic
re-launch of the SSH tunnel.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import subprocess
import sys
import time
from typing import Any, Dict, Optional

import httpx

from .sound import speak_resolved
from .status_ws import _emit_feed, update_error_state

# ────────────────────────────────────────────────────────────────────────────
# logging
# ────────────────────────────────────────────────────────────────────────────
log = logging.getLogger("watchdog.next_health_bridge")

# ────────────────────────────────────────────────────────────────────────────
# cadence / timers
# ────────────────────────────────────────────────────────────────────────────
_RAW_READD_SEC = float(os.getenv("HEALTH_READD_EVERY_SEC", "60"))
READD_EVERY_SEC: float = max(15.0, _RAW_READD_SEC)

INTERNET_GRACE_SEC = float(os.getenv("INTERNET_GRACE_SEC", "15"))
REDIS_TCP_GRACE_SEC = float(os.getenv("REDIS_TCP_GRACE_SEC", "120"))
REDIS_RO_GRACE_SEC = float(os.getenv("REDIS_RO_GRACE_SEC", "120"))

SUPPRESS_AFTER_TRANSITION_SEC: float = READD_EVERY_SEC
RECONNECT_ATTEMPT_COOLDOWN_SEC: float = float(
    os.getenv("SSH_RECONNECT_ATTEMPT_COOLDOWN_SEC", "60")
)

# ────────────────────────────────────────────────────────────────────────────
# reconnect configuration
# ────────────────────────────────────────────────────────────────────────────
SSH_KILL_MODULE: str = os.getenv("SSH_KILL_MODULE", "app.scripts.ssh_kill")
SSH_RECON_MODULE: str = os.getenv("SSH_RECON_MODULE", "app.scripts.ssh_recon")

# ────────────────────────────────────────────────────────────────────────────
# internal state
# ────────────────────────────────────────────────────────────────────────────
_first_unhealthy_at: Dict[str, float] = {"redis_tcp": 0.0, "redis_ro": 0.0}
_first_bad_at: Dict[str, float] = {"internet": 0.0, "redis_tcp": 0.0, "redis_ro": 0.0}
_last_reconnect_attempt_at: Dict[str, float] = {"redis_tcp": 0.0, "redis_ro": 0.0}

# ────────────────────────────────────────────────────────────────────────────
# Windows-specific constant
# ────────────────────────────────────────────────────────────────────────────
from subprocess import CREATE_NEW_CONSOLE


# ────────────────────────────────────────────────────────────────────────────
# helpers
# ────────────────────────────────────────────────────────────────────────────
def _spawn_in_terminal(argv: list[str], *, visible: bool = True) -> None:
    """
    Windows helper.

    • visible = False → detached background process
    • visible = True  → opens its own cmd.exe window that closes automatically
    """
    env = os.environ.copy()

    if argv[:3] == ["conda", "run", "-n"]:
        py_idx = argv.index("python")
        argv.insert(py_idx + 1, "-u")

    if not visible:
        subprocess.Popen(
            argv,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
            env=env,
        )
        return

    if argv and argv[0] == "conda":
        env["CONDA_NO_PLUGINS"] = "1"

    subprocess.Popen(["cmd", "/c"] + argv, env=env, creationflags=CREATE_NEW_CONSOLE)


def _build_reconnect_commands() -> list[list[str]]:
    python = sys.executable
    base = [python, "-u", "-m"]
    return [base + [SSH_KILL_MODULE], base + [SSH_RECON_MODULE]]


async def _launch_reconnect_terminal() -> None:
    kill_cmd, recon_cmd = _build_reconnect_commands()
    try:
        _spawn_in_terminal(kill_cmd, visible=False)
        _spawn_in_terminal(recon_cmd, visible=True)
        log.info("spawned %s", " ".join(recon_cmd))
    except Exception as exc:
        log.warning("reconnect_launch_failed %s", exc.__class__.__name__)


async def _maybe_trigger_ssh_reconnect(
    now_mono: float,
    last: Dict[str, Optional[bool]],
    reason: Optional[str] = None,
) -> None:
    if last.get("internetOk") is not True:
        return

    tcp_down = last.get("redisTcpOk") is False
    ro_down = last.get("redisReadonly") is True
    if not (tcp_down or ro_down):
        return

    last_attempt = max(_last_reconnect_attempt_at.values())
    if (now_mono - last_attempt) < RECONNECT_ATTEMPT_COOLDOWN_SEC:
        return

    reason = reason or ("tcp-down" if tcp_down else "readonly")
    await _emit_feed("info", f"Re-connecting SSH tunnel to Redis ({reason}) …")
    log.info("TRY RECONNECT reason=%s", reason)

    await _launch_reconnect_terminal()
    _last_reconnect_attempt_at["redis_tcp"] = now_mono
    _last_reconnect_attempt_at["redis_ro"] = now_mono


async def _apply_health(
    s: Dict[str, Any],
    last: Dict[str, Optional[bool]],
    suppress_until: Dict[str, float],
) -> None:
    now_mono = time.monotonic()

    raw_int_ok = bool(s.get("internetOk", False))
    raw_tcp_ok = bool(s.get("redisTcpOk", False))
    raw_ro_bad = bool(s.get("redisReadonly", False))

    if raw_int_ok:
        _first_bad_at["internet"] = 0.0
    elif _first_bad_at["internet"] == 0.0:
        _first_bad_at["internet"] = now_mono
    int_ok = raw_int_ok or (now_mono - _first_bad_at["internet"] < INTERNET_GRACE_SEC)

    if raw_tcp_ok:
        _first_bad_at["redis_tcp"] = 0.0
    elif _first_bad_at["redis_tcp"] == 0.0:
        _first_bad_at["redis_tcp"] = now_mono
    tcp_ok = raw_tcp_ok or (now_mono - _first_bad_at["redis_tcp"] < REDIS_TCP_GRACE_SEC)

    if not raw_ro_bad:
        _first_bad_at["redis_ro"] = 0.0
    elif _first_bad_at["redis_ro"] == 0.0:
        _first_bad_at["redis_ro"] = now_mono
    ro_bad = raw_ro_bad and (now_mono - _first_bad_at["redis_ro"] >= REDIS_RO_GRACE_SEC)

    log.info("apply internet=%s redisTcp=%s redisReadonly=%s", int_ok, tcp_ok, ro_bad)

    # Internet
    if last["internetOk"] is None:
        last["internetOk"] = int_ok
        if not int_ok:
            await update_error_state("add", "Internet Connection issue", "")
            suppress_until["internet"] = now_mono + SUPPRESS_AFTER_TRANSITION_SEC

    elif int_ok != last["internetOk"]:
        if int_ok:
            for lbl in ("Internet Connection issue", "internet offline", "no internet"):
                await update_error_state("clear", lbl, "")
            try:
                await speak_resolved("Internet Connection issue", "")
            except Exception:
                pass
            suppress_until["internet"] = 0.0
        else:
            await update_error_state("add", "Internet Connection issue", "")
            suppress_until["internet"] = now_mono + SUPPRESS_AFTER_TRANSITION_SEC
        last["internetOk"] = int_ok

    # Redis TCP
    if last["redisTcpOk"] is None:
        last["redisTcpOk"] = tcp_ok
        if not tcp_ok:
            await update_error_state("add", "redis offline", "")
            suppress_until["redis_tcp"] = now_mono + SUPPRESS_AFTER_TRANSITION_SEC

    elif tcp_ok != last["redisTcpOk"]:
        if tcp_ok:
            for lbl in ("redis offline", "ssh redis offline"):
                await update_error_state("clear", lbl, "")
            try:
                await speak_resolved("redis offline", "")
            except Exception:
                pass
            suppress_until["redis_tcp"] = 0.0
            _first_unhealthy_at["redis_tcp"] = 0.0
        else:
            if _first_unhealthy_at["redis_tcp"] <= 0.0:
                _first_unhealthy_at["redis_tcp"] = now_mono
            await update_error_state("add", "redis offline", "")
            suppress_until["redis_tcp"] = now_mono + SUPPRESS_AFTER_TRANSITION_SEC
            await _maybe_trigger_ssh_reconnect(now_mono, last, reason="tcp-down")
        last["redisTcpOk"] = tcp_ok

    # Redis READONLY
    if last["redisReadonly"] is None:
        last["redisReadonly"] = ro_bad
        if ro_bad:
            await update_error_state("add", "Redis is on READONLY mode", "")
            suppress_until["redis_ro"] = now_mono + SUPPRESS_AFTER_TRANSITION_SEC
            if _first_unhealthy_at["redis_ro"] <= 0.0:
                _first_unhealthy_at["redis_ro"] = now_mono

    elif ro_bad != last["redisReadonly"]:
        if not ro_bad:
            for lbl in ("Redis is on READONLY mode", "redis readonly"):
                await update_error_state("clear", lbl, "")
            suppress_until["redis_ro"] = 0.0
            _first_unhealthy_at["redis_ro"] = 0.0
        else:
            await update_error_state("add", "Redis is on READONLY mode", "")
            suppress_until["redis_ro"] = now_mono + SUPPRESS_AFTER_TRANSITION_SEC
            if _first_unhealthy_at["redis_ro"] <= 0.0:
                _first_unhealthy_at["redis_ro"] = now_mono
            await _maybe_trigger_ssh_reconnect(now_mono, last, reason="readonly")
        last["redisReadonly"] = ro_bad


async def _periodic_readd(
    last: Dict[str, Optional[bool]],
    suppress_until: Dict[str, float],
    every_sec: float,
) -> None:
    last_emit: Dict[str, float] = {"internet": 0.0, "redis_tcp": 0.0, "redis_ro": 0.0}

    await asyncio.sleep(2.0)
    tick = max(1.0, min(5.0, every_sec / 6.0))

    while True:
        try:
            now = time.monotonic()
            await _maybe_trigger_ssh_reconnect(now, last)

            if (
                last.get("internetOk") is False
                and now >= suppress_until.get("internet", 0.0)
                and (now - last_emit["internet"]) >= every_sec
            ):
                await update_error_state("add", "Internet Connection issue", "")
                last_emit["internet"] = now
                suppress_until["internet"] = now + every_sec

            if (
                last.get("redisTcpOk") is False
                and now >= suppress_until.get("redis_tcp", 0.0)
                and (now - last_emit["redis_tcp"]) >= every_sec
            ):
                await update_error_state("add", "redis offline", "")
                last_emit["redis_tcp"] = now
                suppress_until["redis_tcp"] = now + every_sec

            if (
                last.get("redisReadonly") is True
                and now >= suppress_until.get("redis_ro", 0.0)
                and (now - last_emit["redis_ro"]) >= every_sec
            ):
                await update_error_state("add", "Redis is on READONLY mode", "")
                last_emit["redis_ro"] = now
                suppress_until["redis_ro"] = now + every_sec

        except Exception as exc:
            log.warning("readd_loop.error %s", exc.__class__.__name__)

        await asyncio.sleep(tick)


async def next_health_bridge(base_url: str, retry_delay: float = 3.0) -> None:
    url = f"{base_url.rstrip('/')}/api/health/stream"
    last: Dict[str, Optional[bool]] = {
        "internetOk": None,
        "redisTcpOk": None,
        "redisReadonly": None,
    }
    suppress_until: Dict[str, float] = {
        "internet": 0.0,
        "redis_tcp": 0.0,
        "redis_ro": 0.0,
    }

    timeout = httpx.Timeout(connect=10.0, read=65.0, write=10.0, pool=None)
    readd_task = asyncio.create_task(
        _periodic_readd(last, suppress_until, READD_EVERY_SEC)
    )

    try:
        while True:
            try:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    log.info("connecting %s", url)
                    async with client.stream(
                        "GET", url, headers={"Accept": "text/event-stream"}
                    ) as resp:
                        resp.raise_for_status()
                        log.info("connected %s", url)

                        event: Optional[str] = None
                        data_buf: Optional[str] = None

                        async for line in resp.aiter_lines():
                            if line is None:
                                continue
                            if not line:
                                ev = (event or "health").strip().lower()
                                if ev in {"health", "message"} and data_buf:
                                    try:
                                        payload = json.loads(data_buf)
                                        await _apply_health(
                                            payload, last, suppress_until
                                        )
                                    except Exception as exc:
                                        log.warning(
                                            "bad_payload %s %s",
                                            exc.__class__.__name__,
                                            (data_buf or "")[:160],
                                        )
                                event, data_buf = None, None
                                continue
                            if line.startswith(":"):
                                continue
                            if line.startswith("event:"):
                                event = line.split(":", 1)[1].strip()
                                continue
                            if line.startswith("data:"):
                                part = line.split(":", 1)[1].lstrip()
                                data_buf = (
                                    (data_buf + "\n" + part) if data_buf else part
                                )
                                continue
            except Exception as exc:
                log.info("disconnected %s err=%s", url, exc.__class__.__name__)
            await asyncio.sleep(retry_delay)
    finally:
        try:
            readd_task.cancel()
        except Exception:
            pass
