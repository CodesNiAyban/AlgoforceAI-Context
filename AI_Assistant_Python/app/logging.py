# app/logging_setup.py
from __future__ import annotations

import atexit
import logging
import os
import sys
import threading
from datetime import datetime
from typing import TextIO

LOG_FORMAT = "%(asctime)s %(levelname)s [%(name)s] %(message)s"


def setup_logging(level: int = logging.INFO) -> None:
    h = logging.StreamHandler(sys.stdout)
    h.setFormatter(logging.Formatter(LOG_FORMAT))
    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(h)
    root.setLevel(level)
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access", "httpx"):
        lg = logging.getLogger(name)
        lg.handlers.clear()
        lg.addHandler(h)
        lg.setLevel(level)


def kv(**fields) -> str:
    return " ".join(f"{k}={v}" for k, v in fields.items())


# Using the webapp log doesn't work since this was created later when the accounts are gathered unlike the next_health_bridge.py
# Thus, we'll just append its contents to the backend.log
_LOG_LOCK = threading.Lock()
_LOG_FILE: TextIO | None = None


def _ensure_dir(path: str) -> None:
    os.makedirs(path, exist_ok=True)


def _abs_path(rel: str) -> str:
    base_dir = os.path.dirname(os.path.abspath(__file__))  # .../app
    return os.path.join(base_dir, rel)


def open_log_once(
    rel_filename: str = "../backend.log", *, buffering: int = 1
) -> TextIO:
    global _LOG_FILE
    if _LOG_FILE and not _LOG_FILE.closed:
        return _LOG_FILE
    try:
        log_path = _abs_path(rel_filename)
        parent = os.path.dirname(log_path)
        if parent:
            _ensure_dir(parent)
        _LOG_FILE = open(
            log_path, "a", encoding="utf-8", buffering=buffering
        )  # creates if missing
    except Exception as e:
        # fall back to stderr
        ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        sys.stderr.write(f"{ts} | LOG | fallback to stderr: {e}\n")
        _LOG_FILE = sys.stderr

    # make sure we close on process exit
    try:
        atexit.register(
            lambda: (_LOG_FILE and not _LOG_FILE.closed) and _LOG_FILE.close()
        )
    except Exception:
        pass
    return _LOG_FILE


def append_line(line: str) -> None:
    """
    Append a single line atomically (adds newline if missing).
    Thread-safe across tasks/threads.
    """
    f = open_log_once()
    if not line.endswith("\n"):
        new_line = line + "\n"
    with _LOG_LOCK:
        try:
            print(line)
            f.write(new_line)  # line-buffered -> flushes on '\n'
        except Exception as e:
            # last-chance fallback
            ts = datetime.now()
            sys.stderr.write(f"{ts} | LOG | write_failed: {e} | {new_line}")


def log_info(account: str, op: str, msg: str) -> None:
    ts = datetime.now()
    append_line(f"{ts} | {op} | {account} | {msg}")
