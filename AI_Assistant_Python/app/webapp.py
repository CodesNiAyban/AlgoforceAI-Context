# app/webapp.py
from __future__ import annotations

import asyncio
import json
import logging
import os
import random
import time
from collections import deque
from dataclasses import dataclass
from logging.handlers import TimedRotatingFileHandler
from typing import Any, Deque, Dict, List, Literal, Optional, Set, TypedDict

import httpx
from fastapi import APIRouter, FastAPI, WebSocket
from fastapi.responses import JSONResponse
from starlette.responses import StreamingResponse
from starlette.websockets import WebSocketDisconnect as StarletteWSDC
from starlette.websockets import WebSocketState

from . import monitors, status_ws
from .binance_websocket import binance_websocket_interval
from .next_health_bridge import next_health_bridge
from .redis_binance_watch import regular_redis_binance_check

router = APIRouter()

# ───────────────────────── Config ─────────────────────────
NEXT_API_BASE: str = os.getenv("NEXT_API_BASE", "http://127.0.0.1:3000")
ERROR_INTERVAL_SEC: float = float(os.getenv("ERROR_INTERVAL_SEC", "5"))
ACCOUNTS_REFRESH_SEC: float = float(os.getenv("ACCOUNTS_REFRESH_SEC", "60"))
SINGLE_CLIENT: bool = os.getenv("SINGLE_CLIENT", "FALSE").lower() not in {
    "0",
    "false",
    "no",
}
LOG_RING_SIZE: int = int(os.getenv("LOG_RING_SIZE", "500"))

_rng = random.Random(os.getenv("SIM_SEED", "watchdog-42"))

# ─────────────────────── Logging + WS log fanout ───────────────────────
log_queue: asyncio.Queue[Dict[str, Any]] = asyncio.Queue(maxsize=2048)
log_ring: Deque[Dict[str, Any]] = deque(maxlen=LOG_RING_SIZE)
log_subscribers: Set[asyncio.Queue[Dict[str, Any]]] = set()

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
    handlers=[
        logging.StreamHandler(),  # console
        logging.FileHandler("backend.log", mode="a"),  # file append
    ],
)
logger = logging.getLogger("watchdog")


class AsyncQueueHandler(logging.Handler):
    """Push log records into an asyncio.Queue as JSON-safe dicts."""

    def __init__(self, queue: asyncio.Queue[Dict[str, Any]]) -> None:
        super().__init__()
        self.queue = queue

    def emit(self, record: logging.LogRecord) -> None:
        try:
            payload: Dict[str, Any] = {
                "ts": int(record.created * 1000),
                "level": record.levelname,
                "msg": record.getMessage(),
                "name": record.name,
                "module": record.module,
                "func": record.funcName,
                "line": record.lineno,
            }
            for k, v in record.__dict__.items():
                if k in payload or k.startswith("_"):
                    continue
                if k in (
                    "args",
                    "msg",
                    "created",
                    "msecs",
                    "relativeCreated",
                    "exc_info",
                    "exc_text",
                    "stack_info",
                    "stacklevel",
                    "levelno",
                    "levelname",
                    "name",
                    "pathname",
                    "filename",
                    "module",
                    "lineno",
                    "funcName",
                    "thread",
                    "threadName",
                    "processName",
                    "process",
                ):
                    continue
                try:
                    json.dumps({k: v})
                    payload[k] = v
                except Exception:
                    payload[k] = repr(v)
            try:
                self.queue.put_nowait(payload)
            except asyncio.QueueFull:
                # drop silently on overflow
                pass
        except Exception:
            # Never raise from logging handler
            pass


LOG_DIR = os.path.join(os.getcwd(), "logs")
os.makedirs(LOG_DIR, exist_ok=True)


def setup_logging() -> None:
    root = logging.getLogger()
    root.setLevel(logging.INFO)

    if getattr(root, "_watchdog_handlers_installed", False):
        return

    console = logging.StreamHandler()
    console.setFormatter(
        logging.Formatter(
            "%(asctime)s | %(levelname)s | %(name)s | %(message)s",
            "%Y-%m-%d %H:%M:%S",
        )
    )
    root.addHandler(console)

    root_file = TimedRotatingFileHandler(
        os.path.join(LOG_DIR, "backend.log"),
        when="midnight",
        backupCount=7,
        encoding="utf-8",
    )
    root_file.setFormatter(
        logging.Formatter(
            "%(asctime)s | %(levelname)s | %(name)s | %(message)s",
            "%Y-%m-%d %H:%M:%S",
        )
    )
    root.addHandler(root_file)

    qh = AsyncQueueHandler(log_queue)
    qh.setLevel(logging.INFO)
    root.addHandler(qh)

    # Module-specific files
    for mod in ["redis_watch", "binance", "compare_positions", "next_health_bridge"]:
        fh = TimedRotatingFileHandler(
            os.path.join(LOG_DIR, f"{mod}.log"),
            when="midnight",
            backupCount=7,
            encoding="utf-8",
        )
        fh.setFormatter(
            logging.Formatter(
                "%(asctime)s | %(levelname)s | %(message)s",
                "%Y-%m-%d %H:%M:%S",
            )
        )
        mlog = logging.getLogger(f"watchdog.{mod}")
        mlog.setLevel(logging.INFO)
        mlog.addHandler(fh)
        mlog.propagate = True

    root._watchdog_handlers_installed = True  # type: ignore[attr-defined]
    logging.getLogger("watchdog").info("logging.configured log_dir=%s", LOG_DIR)


def log_info(event: str, **fields: object) -> None:
    logger.info(event, extra=fields)


def log_warn(event: str, **fields: object) -> None:
    logger.warning(event, extra=fields)


# ─────────────── WebSocket contracts (severity + role) ───────────────
class ErrorInfo(TypedDict, total=False):
    type: str
    accounts: List[str]
    severity: Literal["info", "warn", "error", "crit"]
    role: Literal["system", "watchdog", "assistant"]


class ErrorUpdate(TypedDict):
    type: Literal["error_update"]
    status: bool
    errors: List[ErrorInfo]


class InboundMsg(TypedDict, total=False):
    type: str
    minutes: Optional[int]
    app: Optional[str]
    version: Optional[int]


# ───────────────────────── Helpers ─────────────────────────
def _now_ms() -> int:
    return int(time.time() * 1000)


def _map_account_id(a: Dict[str, Any]) -> str:
    # Prefer binanceName, then redisName, then dbName, then id
    for k in ("binanceName", "redisName", "dbName", "id"):
        v = (a.get(k) or "").strip()
        if v:
            return v.lower()
    return "acct"


@dataclass
class AccountBook:
    ids: List[str]

    @classmethod
    def empty(cls) -> "AccountBook":
        return cls(ids=[])


async def fetch_accounts(client: httpx.AsyncClient) -> AccountBook:
    url = f"{NEXT_API_BASE.rstrip('/')}/api/accounts/public"
    try:
        r = await client.get(url, timeout=10)
        r.raise_for_status()
        payload = r.json()
        raw_accounts: List[Dict[str, Any]] = payload.get("accounts", [])
        ids = [_map_account_id(a) for a in raw_accounts]
        seen: Set[str] = set()
        uniq = [x for x in ids if not (x in seen or seen.add(x))]
        log_info("accounts.fetched", count=len(uniq), url=url)
        return AccountBook(ids=uniq)
    except Exception as e:
        log_warn("accounts.fetch_failed", url=url, error=str(e))
        return AccountBook.empty()


# ───────────────────── WS hub (with logging) ─────────────────────
class Hub:
    def __init__(self) -> None:
        self._clients: Set[WebSocket] = set()
        self._accounts: AccountBook = AccountBook.empty()
        self._occupied: Optional[WebSocket] = None

    def count(self) -> int:
        return len(self._clients)

    async def accept(self, ws: WebSocket, peer: str) -> bool:
        """
        Accept a new websocket client.

        When SINGLE_CLIENT is False: allow multiple concurrent UIs.
        When SINGLE_CLIENT is True: reject if an existing client is active.
        """
        if (
            SINGLE_CLIENT
            and self._occupied
            and self._occupied.application_state == WebSocketState.CONNECTED
        ):
            await ws.accept()
            await ws.close(code=1008)
            log_info("ws.reject", peer=peer, reason="occupied", code=1008)
            return False

        await ws.accept()
        if SINGLE_CLIENT:
            self._occupied = ws
        self._clients.add(ws)
        log_info("ws.open", peer=peer, clients=self.count())
        return True

    def drop(self, ws: WebSocket, peer: str) -> None:
        self._clients.discard(ws)
        if SINGLE_CLIENT and self._occupied is ws:
            self._occupied = None
        log_info("ws.close", peer=peer, clients=self.count())

    def set_accounts(self, book: AccountBook) -> None:
        self._accounts = book

    def get_accounts(self) -> AccountBook:
        return self._accounts

    async def broadcast(self, msg: Dict[str, Any]) -> None:
        """
        Broadcast a JSON-serializable message to all connected clients.
        """
        data = json.dumps(msg)
        dead: List[WebSocket] = []
        for ws in list(self._clients):
            try:
                await ws.send_text(data)
            except Exception:
                dead.append(ws)
        for d in dead:
            self._clients.discard(d)
        log_info(
            "ws.broadcast",
            size=len(data),
            clients=self.count(),
            type=msg.get("type"),
        )


# ───────────────────── FastAPI app factory ─────────────────────
def create_app() -> FastAPI:
    setup_logging()
    app = FastAPI(title="Watchdog WS Simulator", version="1.4.1")

    hub = Hub()
    # Let status_ws send events over this hub, and detect presence
    status_ws.install_broadcaster(hub.broadcast)
    status_ws.install_presence(lambda: hub.count() > 0)

    async def log_drain() -> None:
        """
        Drain the global log_queue and fan out to any SSE /logs/stream subscribers.
        """
        while True:
            rec = await log_queue.get()
            log_ring.append(rec)
            dead: List[asyncio.Queue[Dict[str, Any]]] = []
            for q in list(log_subscribers):
                try:
                    q.put_nowait(rec)
                except asyncio.QueueFull:
                    dead.append(q)
            for q in dead:
                log_subscribers.discard(q)

    @app.get("/alive")
    async def alive() -> JSONResponse:
        return JSONResponse({"ok": True, "clients": hub.count()})

    @app.get("/logs/stream")
    async def logs_stream() -> StreamingResponse:
        async def gen():
            # SSE retry hint
            yield "retry: 2000\n\n"
            # Replay ring buffer
            for rec in list(log_ring):
                yield f"event: log\ndata: {json.dumps(rec)}\n\n"
            # Subscribe to new logs
            q: asyncio.Queue[Dict[str, Any]] = asyncio.Queue(maxsize=1024)
            log_subscribers.add(q)
            try:
                while True:
                    rec = await q.get()
                    yield f"event: log\ndata: {json.dumps(rec)}\n\n"
            finally:
                log_subscribers.discard(q)

        return StreamingResponse(gen(), media_type="text/event-stream")

    accounts_ready: asyncio.Event = asyncio.Event()
    _started_for: set[str] = set()

    async def account_refresher() -> None:
        """
        Periodically fetch accounts from Next.js and update the hub's AccountBook.
        """
        async with httpx.AsyncClient() as client:
            book = await fetch_accounts(client)
            ids = book.ids or []
            if ids:
                hub.set_accounts(book)
                if not accounts_ready.is_set():
                    accounts_ready.set()
                log_info("accounts.current", count=len(ids), ids=ids)
                print("[ACCOUNTS]", ", ".join(ids))

    async def error_listeners() -> None:
        """
        Start background watchers:
          - Next.js health SSE → error state
          - Redis/Binance periodic check
          - Binance websocket interval (position mismatch only for enabled accounts)
          - AWS account-level monitors (L1/L2/L3 logic)
        """
        asyncio.create_task(
            next_health_bridge(NEXT_API_BASE), name="next_health_bridge"
        )
        # asyncio.create_task(
        #     regular_redis_binance_check(), name="regular_redis_binance_check"
        # )
        # asyncio.create_task(binance_websocket_interval(), name="binance_ws")
        asyncio.create_task(monitors.aws_checks(), name="aws_checks")

    @app.on_event("startup")
    async def _start_tasks() -> None:
        log_info("app.startup", api_base=NEXT_API_BASE, single_client=SINGLE_CLIENT)
        asyncio.create_task(account_refresher())
        asyncio.create_task(error_listeners())
        asyncio.create_task(log_drain())

    @app.on_event("shutdown")
    async def _shutdown() -> None:
        # Try to close any file handles in redis_binance_watch, if present
        try:
            from . import redis_binance_watch

            redis_binance_watch.log_file.close()
        except Exception:
            pass

    @app.websocket("/ws/status")
    async def ws_status(ws: WebSocket) -> None:
        peer = "unknown"
        try:
            peer = f"{getattr(ws.client, 'host', 'unknown')}:{getattr(ws.client, 'port', '0')}"
            if not await hub.accept(ws, peer=peer):
                return
            # Let status_ws emit point-in-time snapshots on client connect
            try:
                await status_ws.on_frontend_connected()
            except Exception:
                pass
            try:
                await status_ws.emit_system_snapshot()
            except Exception:
                pass
            try:
                await status_ws.emit_feed_snapshot()
            except Exception:
                pass
            try:
                await status_ws.emit_error_snapshot()
            except Exception:
                pass

            # Inbound control messages from UI
            while True:
                raw = await ws.receive_text()
                try:
                    msg: InboundMsg = json.loads(raw)
                except json.JSONDecodeError:
                    log_info("ws.rx.malformed", peer=peer, raw=raw[:200])
                    continue

                t = (msg.get("type") or "").lower()
                if t in {"ping", "client_hello", "hello"}:
                    log_info("ws.rx", peer=peer, type=t)
                    continue

                log_info("ws.rx.unknown", peer=peer, type=t, payload=msg)

        except StarletteWSDC:
            # normal WebSocket disconnect
            pass
        except Exception as e:
            log_warn("ws.error", peer=peer, error=str(e))
        finally:
            hub.drop(ws, peer=peer)

    return app
