# app/util/accounts.py
from __future__ import annotations

def ui_account_name(acct: str) -> str:
    """
    Map internal account identifiers to UI-facing names.

    Current rule:
      - If the account starts with 'af', show 'algoforce...' (prefix replacement).
      - Otherwise, return as-is.

    Centralizing this avoids ad-hoc replacements sprinkled across modules.
    """
    s = (acct or "").lower().strip()
    if s.startswith("af"):
        return "algoforce" + s[2:]
    return s

def redis_account_name(acct: str) -> str:
    return acct.replace("algoforce", "af")