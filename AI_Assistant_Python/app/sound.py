# app/sound.py
from __future__ import annotations

import hashlib
import logging
import os
import time
from datetime import datetime
from typing import Dict, List, Tuple
from zoneinfo import ZoneInfo

import httpx
import numpy as np
import pygame
import pygame.sndarray  # noqa
from dotenv import dotenv_values, find_dotenv

logger = logging.getLogger("sound")

# ──────────────────────────────────────────────────────────────
# Env resolution (.env > os.environ)
# ──────────────────────────────────────────────────────────────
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
        # clamp to 0..23 defensively
        a = max(0, min(23, a))
        b = max(0, min(23, b))
        return (a, b)
    except (TypeError, ValueError):
        return default


# ──────────────────────────────────────────────────────────────
# Config (dotenv > os.environ)
# ──────────────────────────────────────────────────────────────
VOICE_TTS_ENABLED: bool = _getenv_bool("VOICE_TTS_ENABLED", True)
TTS_MODEL: str = _getenv(
    "VOICE_TTS_MODEL", "gpt-4o-mini-tts"
)  # legacy var name supported
TTS_VOICE: str = _getenv("TTS_VOICE", "onyx")
TTS_COOLDOWN_SEC: int = _getenv_int("VOICE_TTS_COOLDOWN_SEC", 60)
TTS_MIN_SEVERITY: int = _getenv_int("VOICE_TTS_MIN_SEVERITY", 1)
QUIET_HOURS: Tuple[int, int] = _getenv_tuple_ints(
    "VOICE_TTS_QUIET_HOURS", (22, 7)
)  # start,end
NOTIFY_IN_QUIET_HOURS: bool = _getenv_bool("VOICE_TTS_NOTIFY_DURING_QUIET_HOURS", True)
# Hard override to force notifications at all times (ignores quiet hours, severity, cooldown)
ALWAYS_NOTIFY: bool = _getenv_bool("VOICE_TTS_ALWAYS_NOTIFY", False)

TTS_CACHE_DIR = os.path.join(os.getcwd(), "sound", "tts_cache")
os.makedirs(TTS_CACHE_DIR, exist_ok=True)

# Deprecated: kept only for backward compatibility; not used in new code paths.
SUCCESS_SOUND_PATH = os.path.join(os.getcwd(), "sound", "cleared.mp3")

# Internal throttles
_LAST_TTS_AT: float = 0.0
_LAST_SUCCESS_AT: float = 0.0
_SUCCESS_COOLDOWN_SEC: float = 2.0  # tiny guard so we don't spam

PH_TZ = ZoneInfo("Asia/Manila")


def ph_now() -> datetime:
    return datetime.now(PH_TZ)


# ──────────────────────────────────────────────────────────────
# Audio helpers
# ──────────────────────────────────────────────────────────────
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
    """
    Convert arbitrary text to a filesystem-safe, deterministic filename stem.
    Lowercase, non-alnum -> underscore, collapse repeats, trim edges.
    If it exceeds max_len, append an 8-char sha1 suffix to avoid collisions.
    """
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


def in_quiet_hours(now: datetime) -> bool:
    start, end = QUIET_HOURS
    h = now.hour
    return (start <= h < end) if start < end else (h >= start or h < end)


async def tts_get_or_generate(text: str, severity: int) -> str:
    api_key = _getenv("OPENAI_API_KEY")
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY is not set")

    voice = TTS_VOICE
    speed = 1.0

    # Deterministic, human-readable filename derived from the spoken words.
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


def play_file(path: str, muted: bool) -> None:
    if muted:
        return
    try:
        _init_mixer_safe()
        pygame.mixer.music.load(path)
        pygame.mixer.music.play()
    except Exception as e:
        logger.exception("[audio] Error playing %s: %s", path, e)


def should_tts(now_ts: float, sev: int, client_count: int, last_tts_at: float) -> bool:
    if not VOICE_TTS_ENABLED:
        return False
    # Hard override: notify at all times.
    if ALWAYS_NOTIFY:
        return True
    # Normal gating (with explicit "0 disables cooldown"):
    if not (NOTIFY_IN_QUIET_HOURS or not in_quiet_hours(ph_now())):
        return False
    if sev < TTS_MIN_SEVERITY and client_count > 0:
        return False
    if TTS_COOLDOWN_SEC > 0 and (now_ts - last_tts_at) < TTS_COOLDOWN_SEC:
        return False
    return True


# ──────────────────────────────────────────────────────────────
# Resolution announcer (NEW)
# ──────────────────────────────────────────────────────────────
async def speak_resolved(
    error_type: str, account: str | None = None, *, muted: bool = False
) -> None:
    """
    Announce that a specific error has been resolved, e.g.:
      "Resolved: Internet Connection issue — af02"
    Respects quiet hours and cooldown. Falls back to a short 'success' beep if TTS is gated.
    """
    global _LAST_TTS_AT
    if muted:
        return
    text = f"Resolved: {error_type.strip()}" + (
        f" — {account.strip()}" if account else ""
    )
    try:
        now_ts = time.time()
        # If you can provide UI presence here, pass client_count=1 when connected.
        client_count = 0
        if should_tts(now_ts, 1, client_count, _LAST_TTS_AT):
            path = await tts_get_or_generate(text, severity=1)
            play_file(path, muted=False)
            _LAST_TTS_AT = now_ts
        else:
            play_beep("success", muted=False)
    except Exception:
        # absolute last resort
        try:
            play_beep("success", muted=False)
        except Exception:
            pass


async def speak_error(
    error_type: str, account: str | None = None, *, muted: bool = False
) -> None:
    """
    Announce that a new error occur, e.g.:
      "Resolved: Internet Connection issue — af02"
    Respects quiet hours and cooldown. Falls back to a short 'success' beep if TTS is gated.
    """
    global _LAST_TTS_AT
    if muted:
        return
    text = f"New Error: {error_type.strip()}" + (
        f" — {account.strip()}" if account else ""
    )
    try:
        now_ts = time.time()
        # If you can provide UI presence here, pass client_count=1 when connected.
        client_count = 0
        if should_tts(now_ts, 1, client_count, _LAST_TTS_AT):
            path = await tts_get_or_generate(text, severity=1)
            play_file(path, muted=False)
            _LAST_TTS_AT = now_ts
        else:
            play_beep("success", muted=False)
    except Exception:
        # absolute last resort
        try:
            play_beep("success", muted=False)
        except Exception:
            pass


# ──────────────────────────────────────────────────────────────
# Optional helpers to build TTS content from error sets
# ──────────────────────────────────────────────────────────────
SEVERITY: Dict[str, int] = {
    "info": 1,
    "warn": 2,
    "error": 3,
    "crit": 4,
}

TYPE_SEVERITY: Dict[str, int] = {
    # CRIT
    "internet connection issue": 4,
    "internet offline": 4,
    "internet down": 4,
    "no internet": 4,
    "redis offline": 4,
    "ssh offline": 4,
    "ssh redis offline": 4,
    "ssh redis is disconnected": 4,
    "ssh redis disconnected issue": 4,
    "binance http unavailable": 4,
    # WARN
    "redis is on readonly mode": 2,
    "redis readonly": 2,
    "redis:readonly": 2,
    # ERROR
    "trade mismatch": 3,
    "positions mismatch": 3,
    "positions discrepancy": 3,
}


def max_severity(errors: List[dict]) -> int:
    mx = 1
    for e in errors:
        mx = max(mx, TYPE_SEVERITY.get((e.get("type") or "").lower(), 3))
    return mx


def build_tts_message(errors: List[dict], *, max_items: int = 4) -> str:
    if not errors:
        return ""
    parts = []
    for e in errors[:max_items]:
        et = (e.get("type") or "").lower()
        accts = e.get("accounts") or []
        parts.append(f"{et} — {', '.join(accts)}" if accts else et)
    return "; ".join(parts)


__all__ = [
    "play_beep",
    "play_file",
    "tts_get_or_generate",
    "should_tts",
    "speak_resolved",
    "SEVERITY",
    "TYPE_SEVERITY",
    "max_severity",
    "build_tts_message",
]
