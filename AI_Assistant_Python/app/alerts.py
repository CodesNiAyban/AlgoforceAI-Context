# ──────────────────────────────────────────────────────────────
# common helpers for TTS summarization severity (keep file as-is if you store it)
# ──────────────────────────────────────────────────────────────
from __future__ import annotations

from typing import Dict, List

SEVERITY: Dict[str, int] = {
    "info": 1,
    "warn": 2,
    "error": 3,
    "crit": 4,
}

# Canonical, policy-aligned mapping:
# - Internet/SSH/Binance -> crit(4)
# - Read-only -> warn(2)
# - Everything else significant -> error(3)
TYPE_SEVERITY: Dict[str, int] = {
    # SEVERE / CRIT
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
    # WARNING
    "redis is on readonly mode": 2,
    "redis readonly": 2,
    "redis:readonly": 2,
    # ERROR (the rest)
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
