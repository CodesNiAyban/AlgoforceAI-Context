# app/errors.py
from __future__ import annotations

import hashlib
import json
from typing import Dict, List, Set


def errors_hash(rows: List[dict]) -> str:
    payload = json.dumps(
        rows, sort_keys=True, ensure_ascii=False, separators=(",", ":")
    )
    return hashlib.sha1(payload.encode("utf-8")).hexdigest()  # stable + compact


class ErrorStore:
    """
    In-memory error aggregator.
    Structure: { "type": set({"acct1","acct2", ""}) }
    Empty-string account represents 'type-only'.
    """

    def __init__(self) -> None:
        self._map: Dict[str, Set[str]] = {}

    def add(self, typ: str, account: str = "") -> None:
        typ = (typ or "").strip().lower()
        acct = (account or "").strip()
        s = self._map.setdefault(typ, set())
        s.add(acct) if acct else s.add("")
        # print("add_typ", typ)
        # print("add_account", account)
        # print("add_s", s)

    def clear(self, typ: str, account: str = "") -> None:
        typ = (typ or "").strip().lower()
        acct = (account or "").strip()
        if typ not in self._map:
            return
        if acct:
            self._map[typ].discard(acct)
            if not self._map[typ] or self._map[typ] == {""}:
                del self._map[typ]
        else:
            del self._map[typ]
        # print("del_typ", typ)
        # print("del_account", account)
        # print("del_self", self._map[typ])

    def as_list(self) -> List[dict]:
        rows: List[dict] = []
        for t in sorted(self._map.keys()):
            accs = sorted(a for a in self._map[t] if a)  # drop "" from API view
            rows.append({"type": t, "accounts": accs})
        # print("as_list", rows)
        return rows
