# app/status_ws.py
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import time
from datetime import datetime
from typing import Any, Awaitable, Callable, Dict, List, Optional, Set, Tuple, TypedDict
from zoneinfo import ZoneInfo

import httpx
import numpy as np
import pygame
import pygame.sndarray  # noqa
from dotenv import dotenv_values, find_dotenv

from .errors import ErrorStore, errors_hash

# NOTE: we no longer import play_success; we speak resolved explicitly below.

log = logging.getLogger("status_ws")
logger = logging.getLogger("sound")

PH_TZ = ZoneInfo("Asia/Manila")


def ph_now() -> datetime:
    return datetime.now(PH_TZ)


# -------------------------------------------------------------------
# External integration hooks (installed by webapp.create_app)
# -------------------------------------------------------------------
_BROADCAST: Optional[Callable[[dict], Awaitable[None]]] = None
_PRESENCE_FN: Optional[Callable[[], bool]] = None  # "is any frontend connected?"


def install_broadcaster(broadcast_fn: Callable[[dict], Awaitable[None]]) -> None:
    """Webapp provides a coroutine to fan out messages to clients."""
    global _BROADCAST
    _BROADCAST = broadcast_fn
    log.info("status_ws: broadcaster installed")


def install_presence(presence_fn: Callable[[], bool]) -> None:
    """Webapp provides a function indicating if any frontend is connected."""
    global _PRESENCE_FN
    _PRESENCE_FN = presence_fn
    log.info("status_ws: presence detector installed")


async def _send(payload: dict) -> None:
    """Send to clients via the installed broadcaster, if any."""
    if _BROADCAST is None:
        log.debug(
            "status_ws: no broadcaster; dropping message type=%s",
            payload.get("type") or payload.get("kind"),
        )
        return
    try:
        await _BROADCAST(payload)
    except Exception:
        log.exception("status_ws: broadcast failed")


def _now_ms() -> int:
    return int(time.time() * 1000)


# ── helpers ─────────────────────────────────────────────────────────
def _feed_line(
    level: str, text: str, ts_ms: Optional[int] = None, role: str = "watchdog"
) -> dict:
    # role is surfaced to the UI so it can render "WATCHDOG" vs "SYSTEM" bubbles.
    return {"level": level, "text": text, "ts": ts_ms or _now_ms(), "role": role}


from collections import deque

# Keep a small replay buffer so new clients see the most recent feed lines.
_FEED_RING: deque[dict] = deque(maxlen=200)

# async def _emit_feed(level: str, text: str) -> None:
#     """Emit a single-line system feed event and persist it in a ring buffer."""
#     line = _feed_line(level, text, ts_ms=None, role="watchdog")
#     _FEED_RING.append(line)
#     await _send({"type": "system_feed", "kind": "system_feed", "lines": [line]})


async def _emit_feed(level: str, text: str, *, persist: bool = True) -> None:
    """Emit a single-line system feed event; optionally persist it for replay."""
    line = _feed_line(level, text, ts_ms=None, role="watchdog")
    if persist:
        _FEED_RING.append(line)
    await _send({"type": "system_feed", "kind": "system_feed", "lines": [line]})


# -------------------------------------------------------------------
# Error store + snapshots
# -------------------------------------------------------------------
_store = ErrorStore()
_last_hash: str = ""
last_payload: Optional[dict] = None  # webapp may peek at it


# Severity policy helpers (text-based)
def _norm(s: Optional[str]) -> str:
    return (s or "").strip().lower()


def _level_for_type(type_raw: str) -> str:
    t = _norm(type_raw)
    if (
        ("internet" in t and ("offline" in t or "down" in t or "connection" in t))
        or ("binance" in t)
        or (
            ("ssh" in t and "redis" in t)
            or t == "redis offline"
            or t == "redis is offline"
        )
    ):
        return "crit"
    if "readonly" in t:
        return "warn"
    return "error"


def _attach_severity(rows: List[dict]) -> List[dict]:
    out: List[dict] = []
    for r in rows:
        typ = r.get("type", "")
        sev = _level_for_type(typ)
        o = dict(r)
        o["severity"] = sev
        out.append(o)
    return out


async def _maybe_broadcast_errors() -> None:
    global _last_hash, last_payload
    errors = _store.as_list()
    # Include severity in the payload rows for clients that want it
    enriched = _attach_severity(errors)
    h = errors_hash(enriched)
    if h == _last_hash:
        return
    _last_hash = h
    payload = {"type": "error_update", "status": bool(enriched), "errors": enriched}
    last_payload = payload
    await _send(payload)


# -------------------------------------------------------------------
# Offline gating (suppress noisy L1/L2/L3 when infra is down)
# -------------------------------------------------------------------
OFFLINE_BLOCKERS: Set[str] = {
    "internet connection issue",
    "internet offline",
    "internet down",
    "no internet",
    "redis offline",
    "redis is offline",
    "ssh offline",
    "ssh redis offline",
    "ssh redis is disconnected",
    "ssh redis disconnected issue",
}

L123_TYPES: Set[str] = {"l1 aws error", "l2 aws error", "l3 aws error"}


def _blockers_active() -> bool:
    try:
        active = {_norm(e.get("type")) for e in _store.as_list()}
        blockers = {_norm(b) for b in OFFLINE_BLOCKERS}
        return bool(active & blockers)
    except Exception:
        return False


# Export a public check so other modules (mismatch/AWS loops) can pause themselves.
def blockers_active() -> bool:
    return _blockers_active()


# -------------------------------------------------------------------
# Env resolution (.env > os.environ) for audio/TTS
# (kept here for presence-aware beeps/tts; Manila quiet hours enforced)
# -------------------------------------------------------------------
_DOTENV_PATH = find_dotenv(usecwd=True)
_ENV_DOT = dotenv_values(_DOTENV_PATH) if _DOTENV_PATH else {}


def _getenv(name: str, default: str | None = None) -> str | None:
    if name in _ENV_DOT and _ENV_DOT[name] is not None:
        return _ENV_DOT[name]
    return os.environ.get(name, default)


def _getenv_bool(name: str, default: bool) -> bool:
    v = _getenv(name)
    if v is None:
        return default
    return str(v).strip().lower() in ("1", "true", "yes", "on")


def _getenv_int(name: str, default: int) -> int:
    v = _getenv(name)
    if v is None:
        return default
    try:
        return int(str(v).strip())
    except (TypeError, ValueError):
        return default  # fail-safe instead of crashing at import


def _getenv_tuple_ints(name: str, default: Tuple[int, int]) -> Tuple[int, int]:
    v = _getenv(name)
    if not v:
        return default
    try:
        parts = [int(x.strip()) for x in str(v).split(",")]
        if len(parts) != 2:
            return default
        a, b = parts[0], parts[1]
        a = max(0, min(23, a))
        b = max(0, min(23, b))
        return (a, b)
    except (TypeError, ValueError):
        return default


VOICE_TTS_ENABLED: bool = _getenv_bool("VOICE_TTS_ENABLED", True)
TTS_MODEL: str = _getenv("VOICE_TTS_MODEL", "gpt-4o-mini-tts")
TTS_VOICE: str = _getenv("TTS_VOICE", "onyx")
TTS_COOLDOWN_SEC: int = _getenv_int("VOICE_TTS_COOLDOWN_SEC", 60)
TTS_MIN_SEVERITY: int = _getenv_int("VOICE_TTS_MIN_SEVERITY", 1)
QUIET_HOURS: Tuple[int, int] = _getenv_tuple_ints(
    "VOICE_TTS_QUIET_HOURS", (22, 7)
)  # start,end
NOTIFY_IN_QUIET_HOURS: bool = _getenv_bool("VOICE_TTS_NOTIFY_DURING_QUIET_HOURS", True)
ALWAYS_NOTIFY: bool = _getenv_bool("VOICE_TTS_ALWAYS_NOTIFY", False)

TTS_CACHE_DIR = os.path.join(os.getcwd(), "sound", "tts_cache")
os.makedirs(TTS_CACHE_DIR, exist_ok=True)

_LAST_TTS_AT: float = 0.0
_LAST_BEEP_AT: float = 0.0
_MIN_BEEP_COOLDOWN_SEC: int = 5  # guardrail so we can't spam

SEVERITY_BY_TYPE: Dict[str, int] = {
    "l1 aws error": 3,
    "l2 aws error": 3,
    "l3 aws error": 3,
    # blockers severe
    **{b: 4 for b in OFFLINE_BLOCKERS},
}


def _beep_level_for(sev: int) -> str:
    if sev >= 4:
        return "crit"
    if sev == 3:
        return "error"
    if sev == 2:
        return "warn"
    return "info"


def _init_mixer_safe(
    default_frequency: int = 44100, default_size: int = -16, default_channels: int = 2
):
    try:
        init = pygame.mixer.get_init()
        if not init:
            pygame.mixer.init(
                frequency=default_frequency,
                size=default_size,
                channels=default_channels,
            )
            init = pygame.mixer.get_init()
        return init or (default_frequency, default_size, default_channels)
    except Exception:
        return (default_frequency, default_size, default_channels)


def _dtype_and_scale(sample_size_bits: int):
    b = abs(sample_size_bits)
    if b == 8:
        return (np.int8, 127)
    if b == 16:
        return (np.int16, 32767)
    return (np.int16, 32767)


def _slugify(text: str, max_len: int = 120) -> str:
    import re

    raw = (text or "").strip().lower()
    slug = re.sub(r"[^a-z0-9]+", "_", raw)
    slug = re.sub(r"_+", "_", slug).strip("_")
    if not slug:
        slug = "tts"
    if len(slug) > max_len:
        h = hashlib.sha1(raw.encode("utf-8")).hexdigest()[:8]
        slug = f"{slug[: max_len - 9]}_{h}"
    return slug


def play_file(path: str, muted: bool) -> None:
    if muted:
        return
    try:
        _init_mixer_safe()
        pygame.mixer.music.load(path)
        pygame.mixer.music.play()
    except Exception as e:
        logger.exception("[audio] Error playing %s: %s", path, e)


def in_quiet_hours(now: datetime) -> bool:
    start, end = QUIET_HOURS
    h = now.hour
    return (start <= h < end) if start < end else (h >= start or h < end)


def should_tts(now_ts: float, sev: int, client_count: int, last_tts_at: float) -> bool:
    if not VOICE_TTS_ENABLED:
        return False
    if ALWAYS_NOTIFY:
        return True
    if not (NOTIFY_IN_QUIET_HOURS or not in_quiet_hours(ph_now())):
        return False
    if sev < TTS_MIN_SEVERITY and client_count > 0:
        return False
    if TTS_COOLDOWN_SEC > 0 and (now_ts - last_tts_at) < TTS_COOLDOWN_SEC:
        return False
    return True


async def tts_get_or_generate(text: str, severity: int) -> str:
    api_key = _getenv("OPENAI_API_KEY")
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY is not set")

    voice = TTS_VOICE
    speed = 1.0

    base = _slugify(text)
    out_path = os.path.join(TTS_CACHE_DIR, f"{base}.mp3")
    if os.path.exists(out_path):
        return out_path

    payload = {
        "model": TTS_MODEL,
        "input": text,
        "voice": voice,
        "response_format": "mp3",
        "speed": speed,
    }
    tmp_path = out_path + ".partial"

    async with httpx.AsyncClient(timeout=20.0) as client:
        async with client.stream(
            "POST",
            "https://api.openai.com/v1/audio/speech",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json=payload,
        ) as r:
            r.raise_for_status()
            with open(tmp_path, "wb") as f:
                async for chunk in r.aiter_bytes(4096):
                    if chunk:
                        f.write(chunk)

    os.replace(tmp_path, out_path)
    return out_path


def play_beep(level: str, muted: bool) -> None:
    if muted:
        return

    def _play():
        try:
            freq, size, chans = _init_mixer_safe()
            if level == "crit":
                hz, ms, rpt = 1200, 250, 1
            elif level == "warn":
                hz, ms, rpt = 1000, 180, 1
            elif level == "success":
                hz, ms, rpt = 660, 90, 2
            elif level == "error":
                hz, ms, rpt = 900, 160, 1
            else:
                hz, ms, rpt = 880, 120, 1
            n = int(freq * ms / 1000.0)
            t = np.arange(n, dtype=np.float32)
            fade_n = max(1, int(freq * 0.005))
            fade = np.ones(n, dtype=np.float32)
            fade[:fade_n] = np.linspace(0, 1, fade_n, dtype=np.float32)
            fade[-fade_n:] = np.linspace(1, 0, fade_n, dtype=np.float32)
            wave = 0.6 * np.sin(2 * np.pi * hz * t / freq) * fade
            dtype, scale = _dtype_and_scale(size)
            mono = np.ascontiguousarray((wave * scale).astype(dtype))
            arr = np.repeat(mono[:, None], chans, axis=1)
            _init_mixer_safe()
            sound = pygame.sndarray.make_sound(arr)
            for _ in range(rpt):
                sound.play()
                pygame.time.wait(ms + 40)
        except Exception as e:
            logger.exception("[audio] Beep failed: %s", e)

    import threading

    threading.Thread(target=_play, daemon=True).start()


async def _maybe_audio_notify(error_type: str, account: str) -> None:
    global _LAST_TTS_AT, _LAST_BEEP_AT
    try:
        sev = SEVERITY_BY_TYPE.get(_norm(error_type), 3)
        now_ts = time.time()
        client_count = 1 if (_PRESENCE_FN and _PRESENCE_FN()) else 0

        if should_tts(now_ts, sev, client_count, _LAST_TTS_AT):
            text = f"{error_type}" + (f" — {account}" if account else "")
            path = await tts_get_or_generate(text, severity=sev)
            play_file(path, muted=False)
            _LAST_TTS_AT = now_ts
            return

        if (now_ts - _LAST_BEEP_AT) >= max(
            1, min(TTS_COOLDOWN_SEC, _MIN_BEEP_COOLDOWN_SEC)
        ):
            play_beep(_beep_level_for(sev), muted=False)
            _LAST_BEEP_AT = now_ts
    except Exception:
        logger.exception("[audio] notify failed; falling back to beep")
        try:
            play_beep("warn", muted=False)
        except Exception:
            pass


async def _speak_resolved(error_type_raw: str, account: str) -> None:
    """
    Presence-aware resolution announcer: "Resolved: <type> — <acct>" (or no account).
    """
    global _LAST_TTS_AT
    try:
        sev = 1
        now_ts = time.time()
        client_count = 1 if (_PRESENCE_FN and _PRESENCE_FN()) else 0
        text = f"Resolved: {error_type_raw.strip()}" + (
            f" — {account.strip()}" if account else ""
        )
        if should_tts(now_ts, sev, client_count, _LAST_TTS_AT):
            path = await tts_get_or_generate(text, severity=sev)
            play_file(path, muted=False)
            _LAST_TTS_AT = now_ts
        else:
            play_beep("success", muted=False)
    except Exception:
        try:
            play_beep("success", muted=False)
        except Exception:
            pass


# -------------------------------------------------------------------
# UI/Selenium helper — open only on error if no UI is connected
# -------------------------------------------------------------------
def _maybe_open_ui_on_error() -> None:
    """Open Selenium window only when there is *no* active UI client."""
    try:
        from . import ui_window

        ui_window.notify_new_error()  # will create or focus one Selenium window; no duplicates
    except Exception as e:
        log.info("ui.notify_new_error.failed %s", e.__class__.__name__)


# -------------------------------------------------------------------
# Public API used by monitors and other modules
# -------------------------------------------------------------------
async def update_error_state(action: str, error_type: str, account: str) -> None:
    """
    Idempotent mutation:
      - 'add' only adds if that (type,account) wasn't present
      - 'clear' only clears if it was present
    Emits one system_feed line per real transition, then a consolidated error_update snapshot.

    With offline gating:
      - When a blocker (Internet/SSH) is added, existing L1/L2/L3 are cleared.
      - While any blocker remains active, new L1/L2/L3 adds are suppressed.

    Additionally:
      - On real error *adds*, if no UI is connected, we open Selenium once.
    """
    action = _norm(action)
    et_raw = error_type or ""
    acct = (account or "").strip()
    et = _norm(et_raw)

    if not et_raw.strip():
        return

    before = _store.as_list()

    # If a blocker is added, add it and clear noisy L1/L2/L3
    log.info(f"action={action} et=[{et}] acct=[{acct}]")
    if action == "add" and et in OFFLINE_BLOCKERS:
        prior_accounts = {
            a
            for x in before
            if _norm(x.get("type")) == et
            for a in (x.get("accounts") or [])
        }
        if acct not in prior_accounts:
            _maybe_open_ui_on_error()
            _store.add(et, acct)
            level = _level_for_type(et)
            await _emit_feed(level, f"{et}" + (f" — {acct}" if acct else ""))
            await _maybe_audio_notify(error_type=et_raw, account=acct)
            _maybe_open_ui_on_error()
        else:
            # Re-ADD semantics:
            #  - If no UI is connected, re-open/focus the Selenium window again.
            #  - Optionally notify live clients that the error is still active by
            #    re-broadcasting the current error snapshot (content-identical).
            try:
                if not (_PRESENCE_FN and _PRESENCE_FN()):
                    _maybe_open_ui_on_error()
            except Exception:
                pass
            # Transient feed line so the current session sees activity without polluting replay history.
            await _emit_feed(
                "info",
                f"Still active: {et_raw}" + (f" — {acct}" if acct else ""),
                persist=False,
            )
            # Nudge any connected clients (ChatBell) with the current snapshot.
            try:
                await broadcast_error_snapshot_now()
            except Exception:
                pass

        # Clear all L1/L2/L3 already present (avoid noise during outage)
        for noisy in list(L123_TYPES):
            pa = {
                a
                for x in _store.as_list()
                if _norm(x.get("type")) == noisy
                for a in (x.get("accounts") or [])
            }
            if pa:
                for a in list(pa):
                    _store.clear(noisy, a)
                await _emit_feed("info", f"CLEARED (suppressed): {noisy}")

        await _maybe_broadcast_errors()
        return

    # Suppress L1/L2/L3 adds while blockers are active
    if action == "add" and et in L123_TYPES and _blockers_active():
        await _emit_feed(
            "info", f"SUPPRESSED (offline): {et}" + (f" — {acct}" if acct else "")
        )
        await _maybe_broadcast_errors()
        return

    if action == "add":
        prior_accounts = {
            a
            for x in before
            if _norm(x.get("type")) == et
            for a in (x.get("accounts") or [])
        }
        if acct not in prior_accounts:
            _maybe_open_ui_on_error()
            _store.add(et, acct)
            level = _level_for_type(et)
            await _emit_feed(level, f"{et}" + (f" — {acct}" if acct else ""))
            await _maybe_audio_notify(error_type=et_raw, account=acct)
            _maybe_open_ui_on_error()

    elif action == "clear":
        # Robust clear: if 'acct' is empty and the type exists at all, clear it even if it was a global/no-account entry.
        prior_accounts = {
            a
            for x in before
            if _norm(x.get("type")) == et
            for a in (x.get("accounts") or [])
        }
        present = any((_norm(x.get("type")) == et) for x in before)

        if acct and (acct in prior_accounts):
            _store.clear(et, acct)
            await _emit_feed("info", f"Resolved: {et_raw} — {acct}")
            try:
                await _speak_resolved(et_raw, acct)
            except Exception:
                pass
        elif not acct and present:
            if prior_accounts:
                for a in list(prior_accounts):
                    _store.clear(et, a)
            else:
                _store.clear(et, "")
            await _emit_feed("info", f"Resolved: {et_raw}")
            try:
                await _speak_resolved(et_raw, "")
            except Exception:
                pass

    else:
        log.debug(
            "update_error_state: unknown action=%s type=%s account=%s", action, et, acct
        )
        return

    await _maybe_broadcast_errors()


# -------------------------------------------------------------------
# Optional helpers webapp calls during lifecycle
# -------------------------------------------------------------------
async def emit_system_boot_messages() -> None:
    await _emit_feed("info", "Watchdog server (status_ws) started")
    if _PRESENCE_FN:
        await _emit_feed(
            "info", f"UI presence: {'connected' if _PRESENCE_FN() else 'disconnected'}"
        )


async def on_frontend_connected() -> None:
    # await _emit_feed("info", "WebSocket connected")
    # Transient info: don’t pollute the replay buffer or cause duplicates.
    await _emit_feed("info", "Watchdog connected to a client.", persist=False)


async def emit_system_snapshot() -> None:
    payload = {
        "type": "system_snapshot",
        "ui_connected": bool(_PRESENCE_FN() if _PRESENCE_FN else False),
        "ts": _now_ms(),
    }
    await _send(payload)


async def emit_error_snapshot() -> None:
    if last_payload is None:
        await _maybe_broadcast_errors()
    else:
        await _send(last_payload)


async def broadcast_error_snapshot_now() -> None:
    """
    Re-send the latest error snapshot (if any), even if nothing changed.
    Useful for 're-add' semantics so live clients get a fresh push.
    """
    try:
        if last_payload:
            await _send(last_payload)
    except Exception:
        log.exception("status_ws: forced error snapshot broadcast failed")


async def ensure_ui_attention_if_errors() -> None:
    """
    If there are active errors and no UI is connected, nudge the Selenium window
    to (re)open. Call periodically from the webapp.
    """
    try:
        if _PRESENCE_FN and _PRESENCE_FN():
            return
    except Exception:
        pass
    try:
        active = bool(_store.as_list())
    except Exception:
        active = False
    if active:
        _maybe_open_ui_on_error()


async def emit_feed_snapshot() -> None:
    """
    Replay recent feed lines for late-joiners, without mutating any state.
    Frontend can treat this the same as 'system_feed'.
    """
    if not _FEED_RING:
        return
    await _send(
        {
            "type": "system_feed_snapshot",
            "kind": "system_feed",
            "lines": list(_FEED_RING),
        }
    )


__all__ = [
    "install_broadcaster",
    "install_presence",
    "update_error_state",
    "emit_system_boot_messages",
    "on_frontend_connected",
    "emit_system_snapshot",
    "emit_error_snapshot",
    "emit_feed_snapshot",
    "ensure_ui_attention_if_errors",
    "broadcast_error_snapshot_now",
    "last_payload",
    "blockers_active",
    "emit_feed_snapshot",
]
