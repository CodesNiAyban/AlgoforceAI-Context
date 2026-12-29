"""
ssh_tunnel.py – Windows-only self-healing SSH local port-forward with idle cleanup.

Rough equivalent of:

    ssh -f -N \
      -L 6381:redis.example.invalid:6379 \
      Administrator@ssh.example.invalid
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
from typing import Optional, Tuple

from pathlib import Path
from dotenv import load_dotenv

import paramiko
from paramiko.ssh_exception import ChannelException, AuthenticationException

# ────────────────────────────────────────────────────────────────────────
# silence Paramiko deprecation noise
# ────────────────────────────────────────────────────────────────────────
warnings.filterwarnings("ignore", category=DeprecationWarning)
logging.getLogger("paramiko.transport").setLevel(logging.CRITICAL)

# ────────────────────────────────────────────────────────────────────────
# .env (password + host) – OVERRIDE existing env vars
# ────────────────────────────────────────────────────────────────────────
env_path = Path(__file__).resolve().parents[2] / ".env"
if env_path.exists():
    # override=True is CRITICAL so an old `set SSH_PASSWORD=...` doesn't win
    load_dotenv(env_path, override=True)
else:
    print(f"[WARN] .env not found at {env_path}", flush=True)

# ────────────────────────────────────────────────────────────────────────
# USER CONFIG (override via .env if you want)
# ────────────────────────────────────────────────────────────────────────
LOCAL_PORT = int(os.getenv("SSH_LOCAL_PORT", "6381"))

REDIS_HOST = os.getenv(
    "SSH_REDIS_HOST",
    "redis.example.invalid",
)
REDIS_PORT = int(os.getenv("SSH_REDIS_PORT", "6379"))  # must match your ssh -L command

SSH_HOST = os.getenv(
    "SSH_HOST",
    "ssh.example.invalid",
)
SSH_PORT = int(os.getenv("SSH_PORT", "22"))
SSH_USER = os.getenv("SSH_USER", "Administrator")

SSH_PASSWORD = os.getenv("SSH_PASSWORD")  # REQUIRED

# ────────────────────────────────────────────────────────────────────────
# tunables
# ────────────────────────────────────────────────────────────────────────
KEEPALIVE_SEC = 10
HEALTHCHECK_SEC = 15
# MAX_SESSION_LIFETIME_SEC = 30 * 60  # refresh after 30 minutes # ORIGINAL
MAX_SESSION_LIFETIME_SEC = 2 * 60 * 60 # pick either 2 or 3 hrs, 2 hrs is when it usually timeouts base kay boss gpt

# RECON_BASE_DELAY_SEC = 30.0
RECON_BASE_DELAY_SEC = 1 * 60
# RECON_MAX_DELAY_SEC = 30.0
RECON_MAX_DELAY_SEC = 30 * 60
# MAX_SSH_RECONNECTS = 100  # hard cap so we never spam logins forever # ORIGINAL
MAX_SSH_RECONNECTS = 3

# Breaker thresholds (channel-level errors only; we do NOT tear down SSH).
MAX_CONSECUTIVE_CHANNEL_ERRORS = 10
COOLDOWN_AFTER_BREAKER_SEC = 15.0

# Channel open timeout (Redis side)
CHANNEL_OPEN_TIMEOUT_SEC = 20.0

# Concurrency limits
MAX_WORKER_THREADS = 64
MAX_LIVE_CHANNELS = 32

# IO pump timeouts
FIRST_DATA_TIMEOUT_SEC = 1.0
CHANNEL_IDLE_TIMEOUT_SEC = 300  # idle channels closed after 5 minutes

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
        # Non-fatal on platforms where this isn't available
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
            now = time.monotonic()
            idle_left = CHANNEL_IDLE_TIMEOUT_SEC - (now - last_activity)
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
# SSH session wrapper (paramiko.Transport + auth_password fallback)
# ────────────────────────────────────────────────────────────────────────
class SSHSession:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._transport: Optional[paramiko.Transport] = None
        self._established_at = 0.0

        self._stop_wd = threading.Event()
        self._total_reconnects = 0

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
            self._transport = None

    def close(self) -> None:
        self._stop_wd.set()
        self.force_refresh()

    def _reconnect(self) -> None:
        if not SSH_PASSWORD:
            log(
                "FATAL",
                "SSH_PASSWORD is empty – set SSH_PASSWORD in your .env file.",
            )
            _close_console_and_exit(1)

        with self._lock:
            if self._transport and self._transport.is_active():
                return

            delay = RECON_BASE_DELAY_SEC

            # helpful but safe debug: length only
            log("INFO", f"using SSH_PASSWORD from .env (len={SSH_PASSWORD})")

            while True:
                if self._total_reconnects >= MAX_SSH_RECONNECTS:
                    log(
                        "FATAL",
                        "maximum SSH reconnect attempts reached "
                        f"({MAX_SSH_RECONNECTS}) – exiting to avoid login spam.",
                    )
                    _close_console_and_exit(1)

                self._total_reconnects += 1
                attempt = self._total_reconnects

                try:
                    log(
                        "INFO",
                        f"connecting SSH to {SSH_HOST}:{SSH_PORT} "
                        f"(try {attempt}/{MAX_SSH_RECONNECTS})",
                    )

                    # Explicit IPv4 socket, same as your ssh.exe TCP connect.
                    raw_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                    raw_sock.settimeout(15)
                    raw_sock.connect((SSH_HOST, SSH_PORT))

                    t = paramiko.Transport(raw_sock)
                    t.start_client(timeout=15)

                    # This will try "password" and, if the server prefers it,
                    # automatically fall back to keyboard-interactive using
                    # the same SSH_PASSWORD.
                    t.auth_password(SSH_USER, SSH_PASSWORD, fallback=True)

                    if not t.is_authenticated():
                        raise AuthenticationException("Auth failed (not authenticated)")

                    _harden_socket(raw_sock)
                    t.set_keepalive(KEEPALIVE_SEC)

                    self._transport = t
                    self._established_at = time.monotonic()
                    log("OK", "SSH session established")
                    return

                except AuthenticationException as exc:
                    log("FATAL", f"SSH authentication failed: {exc}")
                    log(
                        "FATAL",
                        "Check SSH_USER/SSH_PASSWORD in your .env. "
                        "Not retrying to avoid account lockout.",
                    )
                    _close_console_and_exit(1)

                except Exception as exc:
                    try:
                        raw_sock.close()
                    except Exception:
                        pass
                    jitter = random.uniform(0, 0.5 * delay) # Random timing reduces giant simultaneous spikes of connection attempts
                    wait_for = delay + jitter
                    log(
                        "WARN",
                        f"SSH connect failed: {exc} – retry in {wait_for:.1f}s",
                    )
                    time.sleep(wait_for)
                    delay = min(RECON_MAX_DELAY_SEC, delay * 2) # Exponential backoff with a max cap


# ────────────────────────────────────────────────────────────────────────
# Tunnel server
# ────────────────────────────────────────────────────────────────────────
class TunnelServer:
    def __init__(self) -> None:
        self.session = SSHSession()
        self._stop = threading.Event()

        self._breaker_errs = 0
        self._breaker_lock = threading.Lock()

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

    def _inc_breaker(self) -> None:
        with self._breaker_lock:
            self._breaker_errs += 1
            if self._breaker_errs >= MAX_CONSECUTIVE_CHANNEL_ERRORS:
                log(
                    "WARN",
                    "too many channel errors – entering cooldown "
                    f"for {COOLDOWN_AFTER_BREAKER_SEC:.0f}s (SSH kept alive)",
                )
                self._breaker_errs = 0
                self._cooldown_until = time.monotonic() + COOLDOWN_AFTER_BREAKER_SEC

    def _reset_breaker(self) -> None:
        with self._breaker_lock:
            self._breaker_errs = 0

    def _worker(self, client_sock: socket.socket) -> None:
        global _live_channels, _total_accepted, _total_rejected, _last_conn_report

        try:
            # quick sanity check: require some data quickly, otherwise drop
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
            except ChannelException as exc:
                log("ERR", f"open_channel failed (code={exc.code}): {exc}")
                client_sock.close()
                self._inc_breaker()
                return
            except Exception as exc:
                log("ERR", f"open_channel failed: {exc}")
                client_sock.close()
                self._inc_breaker()
                return

            self._reset_breaker()

            with _conn_lock:
                now = time.monotonic()
                if (
                    PRINT_CONN_EVERY_SEC <= 0
                    or (now - _last_conn_report) >= PRINT_CONN_EVERY_SEC
                ):
                    log(
                        "INFO",
                        f"open channel OK → {REDIS_HOST}:{REDIS_PORT} "
                        f"(live={_live_channels}, total={_total_accepted})",
                    )
                    _last_conn_report = now

            up, down, reason, dur = _pump(chan, client_sock)
            log(
                "INFO",
                f"channel closed [{reason}] after {dur:.1f}s  ↑{up}B ↓{down}B",
            )

        finally:
            with _conn_lock:
                _live_channels = max(0, _live_channels - 1)
            self._sem.release()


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
