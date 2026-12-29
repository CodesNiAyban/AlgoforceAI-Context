"""
ssh_tunnel.py – Windows-only self-healing SSH local port-forward with idle cleanup.
"""

from __future__ import annotations

import logging
import os
import random
import select
import signal
import socket
import struct
import sys
import threading
import time
import warnings
from pathlib import Path
from typing import Optional, Tuple

import paramiko
from dotenv import load_dotenv

# ────────────────────────────────────────────────────────────────────────
# silence Paramiko deprecation noise
# ────────────────────────────────────────────────────────────────────────
warnings.filterwarnings("ignore", category=DeprecationWarning)
logging.getLogger("paramiko.transport").setLevel(logging.CRITICAL)

# ────────────────────────────────────────────────────────────────────────
# .env (optional)
# ────────────────────────────────────────────────────────────────────────
env_path = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(env_path)

# ────────────────────────────────────────────────────────────────────────
# USER CONFIG
# ────────────────────────────────────────────────────────────────────────
PEM_FILE: Path | None = Path("AFPro.pem")
LOCAL_PORT = 6381

REDIS_HOST = "redis.example.invalid"
REDIS_PORT = 6381

SSH_HOST = "ssh.example.invalid"
SSH_PORT = 22
SSH_USER = "Administrator"
SSH_PASSWORD = os.getenv("SSH_PASSWORD_TESTING", "dummy")

# ────────────────────────────────────────────────────────────────────────
# tunables
# ────────────────────────────────────────────────────────────────────────
KEEPALIVE_SEC = 10
HEALTHCHECK_SEC = 15
MAX_SESSION_LIFETIME_SEC = 30 * 60
RECON_BASE_DELAY_SEC = 2.0
RECON_MAX_DELAY_SEC = 30.0
MAX_CONSECUTIVE_CHANNEL_ERRORS = 30
COOLDOWN_AFTER_BREAKER_SEC = 10.0
CHANNEL_OPEN_TIMEOUT_SEC = 8.0
MAX_WORKER_THREADS = 256

FIRST_DATA_TIMEOUT_SEC = 1.0
CHANNEL_IDLE_TIMEOUT_SEC = 20
MAX_LIVE_CHANNELS = 128

PRINT_CONN_EVERY_SEC = 1.0

# ────────────────────────────────────────────────────────────────────────
# logging helper
# ────────────────────────────────────────────────────────────────────────
_log_lock = threading.Lock()


def log(level: str, msg: str | None = None) -> None:
    if msg is None:
        msg, level = level, "INFO"
    with _log_lock:
        ts = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime())
        print(f"{ts} [{level}] {threading.current_thread().name}: {msg}", flush=True)


# ────────────────────────────────────────────────────────────────────────
# TCP keep-alive hardening (Windows only)
# ────────────────────────────────────────────────────────────────────────
def _harden_socket(sock: socket.socket) -> None:
    """
    Enable TCP keep-alive and make it aggressive
    (15 s idle, 5 s interval, 3 retries).
    """
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)

        import ctypes
        import ctypes.wintypes as wt

        SIO_KEEPALIVE_VALS = 0x98000004
        buf = struct.pack("III", 1, 15000, 5000)  # on/off, idle (ms), interval (ms)
        ctypes.windll.ws2_32.WSAIoctl(
            sock.fileno(),
            SIO_KEEPALIVE_VALS,
            buf,
            len(buf),
            None,
            0,
            ctypes.byref(wt.DWORD()),
            None,
            None,
        )
    except Exception:
        pass


# ────────────────────────────────────────────────────────────────────────
# global counters
# ────────────────────────────────────────────────────────────────────────
_conn_lock = threading.Lock()
_live_channels = 0
_total_accepted = 0
_total_rejected = 0
_last_conn_report = 0.0


# ════════════════════════════════════════════════════════════════════════
# robust IO-pump
# ════════════════════════════════════════════════════════════════════════
def _pump(
    chan: paramiko.Channel,
    sock: socket.socket,
    buf: int = 65536,
) -> Tuple[int, int, str, float]:
    start_time = time.monotonic()
    last_activity = start_time
    upstream = downstream = 0
    reason = "unknown"

    try:
        while True:
            idle_left = CHANNEL_IDLE_TIMEOUT_SEC - (time.monotonic() - last_activity)
            if idle_left <= 0:
                reason = "idle-timeout"
                break

            rlist, _, _ = select.select([sock, chan], [], [], idle_left)
            if not rlist:
                continue

            # client → redis
            if sock in rlist:
                try:
                    data = sock.recv(buf)
                except ConnectionResetError:
                    reason = "client-reset"
                    break
                if not data:
                    reason = "client-closed"
                    break
                chan.sendall(data)
                upstream += len(data)
                last_activity = time.monotonic()

            # redis → client
            if chan in rlist:
                try:
                    data = chan.recv(buf)
                except ConnectionResetError:
                    reason = "remote-reset"
                    break
                if not data:
                    reason = "remote-closed"
                    break
                sock.sendall(data)
                downstream += len(data)
                last_activity = time.monotonic()
    finally:
        for io in (chan, sock):
            try:
                io.close()
            except Exception:
                pass

    return upstream, downstream, reason, time.monotonic() - start_time


# ────────────────────────────────────────────────────────────────────────
# SSH session wrapper
# ────────────────────────────────────────────────────────────────────────
class SSHSession:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._client: Optional[paramiko.SSHClient] = None
        self._transport: Optional[paramiko.Transport] = None
        self._established_at = 0.0

        self._stop_wd = threading.Event()
        threading.Thread(
            target=self._watchdog, name="ssh-watchdog", daemon=True
        ).start()

    def _watchdog(self) -> None:
        while not self._stop_wd.wait(HEALTHCHECK_SEC):
            try:
                self.transport.global_request("keepalive@openssh.com", wait=True)
            except Exception as exc:
                log("WARN", f"watch-dog: dead session ({exc}); refreshing")
                self.force_refresh()

    @property
    def transport(self) -> paramiko.Transport:
        if self._transport is None or not self._transport.is_active():
            self._reconnect()
        elif (time.monotonic() - self._established_at) > MAX_SESSION_LIFETIME_SEC:
            log("INFO", "session age exceeded – refreshing")
            self._reconnect()
        assert self._transport
        return self._transport

    def force_refresh(self) -> None:
        with self._lock:
            if self._transport:
                try:
                    self._transport.close()
                except Exception:
                    pass
            if self._client:
                try:
                    self._client.close()
                except Exception:
                    pass
            self._transport = self._client = None

    def close(self) -> None:
        self._stop_wd.set()
        self.force_refresh()

    def _reconnect(self) -> None:
        with self._lock:
            if self._transport and self._transport.is_active():
                return
            delay, attempt = RECON_BASE_DELAY_SEC, 0
            while True:
                attempt += 1
                try:
                    log(
                        "INFO",
                        f"connecting SSH to {SSH_HOST}:{SSH_PORT} (try {attempt})",
                    )
                    c = paramiko.SSHClient()
                    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
                    kw: dict[str, object] = dict(
                        hostname=SSH_HOST,
                        port=SSH_PORT,
                        username=SSH_USER,
                        timeout=10,
                    )
                    if PEM_FILE and PEM_FILE.exists():
                        kw["key_filename"] = str(PEM_FILE)
                    else:
                        kw["password"] = SSH_PASSWORD
                    c.connect(**kw)

                    t = c.get_transport()
                    assert t
                    _harden_socket(t.sock)
                    t.set_keepalive(KEEPALIVE_SEC)

                    self._client, self._transport = c, t
                    self._established_at = time.monotonic()
                    log("OK", "SSH session established")
                    return
                except Exception as exc:
                    jitter = random.uniform(0, 0.5 * delay)
                    log(
                        "WARN",
                        f"SSH connect failed: {exc} – retry in {delay + jitter:.1f}s",
                    )
                    time.sleep(delay + jitter)
                    delay = min(RECON_MAX_DELAY_SEC, delay * 2)


# ────────────────────────────────────────────────────────────────────────
# Tunnel server
# ────────────────────────────────────────────────────────────────────────
class TunnelServer:
    def __init__(self) -> None:
        self.session = SSHSession()
        self._stop = threading.Event()
        self._breaker_errs = 0
        self._cooldown_until = 0.0
        self._sem = threading.BoundedSemaphore(MAX_WORKER_THREADS)
        self._listener: Optional[socket.socket] = None

    def _graceful_stop(self, *_a) -> None:
        self._stop.set()
        try:
            if self._listener:
                self._listener.close()
        except Exception:
            pass
        self.session.close()

    def start(self) -> None:
        lsock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        lsock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            lsock.bind(("127.0.0.1", LOCAL_PORT))
            lsock.listen(64)
            lsock.settimeout(1.0)
            self._listener = lsock
            log("OK", f"bound 127.0.0.1:{LOCAL_PORT}")
        except OSError as exc:
            log("FATAL", f"cannot bind 127.0.0.1:{LOCAL_PORT}: {exc}")
            _close_console_and_exit(1)

        log(
            "INFO",
            f"127.0.0.1:{LOCAL_PORT} ⇄ {REDIS_HOST}:{REDIS_PORT} via {SSH_HOST} – Ctrl-C to stop",
        )

        signal.signal(signal.SIGINT, self._graceful_stop)
        signal.signal(signal.SIGTERM, self._graceful_stop)

        while not self._stop.is_set():
            now = time.monotonic()
            if now < self._cooldown_until:
                time.sleep(0.1)
                continue

            try:
                _ = self.session.transport
            except Exception as exc:
                log("WARN", f"transport unavailable: {exc}")
                time.sleep(0.5)
                continue

            try:
                client_sock, _ = lsock.accept()
            except socket.timeout:
                continue
            except OSError:
                break

            if not self._sem.acquire(blocking=False):
                log("WARN", "too many threads – drop")
                client_sock.close()
                with _conn_lock:
                    global _total_rejected
                    _total_rejected += 1
                continue

            threading.Thread(
                target=self._worker,
                name=f"conn-{int(time.time() * 1000) % 100000}",
                args=(client_sock,),
                daemon=True,
            ).start()

        log("DONE", "tunnel stopped")
        _close_console_and_exit(0)

    def _worker(self, client_sock: socket.socket) -> None:
        global _live_channels, _total_accepted, _total_rejected, _last_conn_report
        try:
            client_sock.settimeout(FIRST_DATA_TIMEOUT_SEC)
            try:
                peek = client_sock.recv(1, socket.MSG_PEEK)
                if not peek:
                    client_sock.close()
                    return
            except socket.timeout:
                client_sock.close()
                return
            finally:
                try:
                    client_sock.settimeout(None)
                except OSError:
                    pass

            with _conn_lock:
                if _live_channels >= MAX_LIVE_CHANNELS:
                    _total_rejected += 1
                    log("WARN", "live-channel limit reached – reject")
                    client_sock.close()
                    return
                _live_channels += 1
                _total_accepted += 1

            try:
                chan = self.session.transport.open_channel(
                    "direct-tcpip",
                    dest_addr=(REDIS_HOST, REDIS_PORT),
                    src_addr=client_sock.getsockname(),
                    timeout=CHANNEL_OPEN_TIMEOUT_SEC,
                )
            except Exception as exc:
                log("ERR", f"open_channel failed: {exc}")
                client_sock.close()
                self._breaker_errs += 1
                if self._breaker_errs >= MAX_CONSECUTIVE_CHANNEL_ERRORS:
                    log("WARN", "too many channel errors – refresh & cooldown")
                    self.session.force_refresh()
                    self._breaker_errs = 0
                    self._cooldown_until = time.monotonic() + COOLDOWN_AFTER_BREAKER_SEC
                return

            self._breaker_errs = 0
            with _conn_lock:
                now = time.monotonic()
                if (
                    PRINT_CONN_EVERY_SEC <= 0
                    or (now - _last_conn_report) >= PRINT_CONN_EVERY_SEC
                ):
                    log(
                        "INFO",
                        f"open channel OK → {REDIS_HOST}:{REDIS_PORT} (live={_live_channels}, total={_total_accepted})",
                    )
                    _last_conn_report = now

            up, down, reason, dur = _pump(chan, client_sock)
            log("INFO", f"channel closed [{reason}] after {dur:.1f}s  ↑{up}B ↓{down}B")

        finally:
            with _conn_lock:
                _live_channels = max(0, _live_channels - 1)
            self._sem.release()


# ────────────────────────────────────────────────────────────────────────
# helpers
# ────────────────────────────────────────────────────────────────────────
def _close_console_and_exit(code: int = 0) -> None:
    """
    Close the hosting cmd.exe window and hard-exit the interpreter.
    """
    try:
        import ctypes

        hwnd = ctypes.windll.kernel32.GetConsoleWindow()
        if hwnd:
            ctypes.windll.user32.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE
    except Exception:
        pass

    os._exit(code)


# ────────────────────────────────────────────────────────────────────────
# entry-point
# ────────────────────────────────────────────────────────────────────────
def main() -> None:
    log("INFO", "watch-dog starting Redis SSH auto-heal tunnel")
    TunnelServer().start()


if __name__ == "__main__":
    if sys.platform.startswith("win"):
        os.system("title Redis-SSH-Tunnel")
    main()
