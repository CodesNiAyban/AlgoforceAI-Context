# app/ui_window.py
# Single-responsibility: manage one front-end "Watchdog/Voice" window.
# - Prefer a *manually opened* Chrome/Chromium tab/window over Selenium.
# - Reuse existing Selenium window; never spawn duplicates.
# - If a manual window is detected (and connected), close Selenium.
# - Focus/flash are rate-limited to avoid being annoying.
# - Safe module-level wrapper functions (ensure_present_and_frontmost, etc.)
#   so old call sites keep working.

import atexit
import ctypes
import logging
import os
import platform
import shutil
import subprocess
import time
import urllib.parse
from contextlib import suppress
from typing import Callable, Optional

from dotenv import dotenv_values, find_dotenv
from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.keys import Keys

logger = logging.getLogger("ui_window")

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


def _getenv_float(name: str, default: float) -> float:
    v = _getenv(name)
    if v is None:
        return default
    try:
        return float(str(v).strip())
    except (TypeError, ValueError):
        return default


def _getenv_int(name: str, default: int) -> int:
    v = _getenv(name)
    if v is None:
        return default
    try:
        return int(str(v).strip())
    except (TypeError, ValueError):
        return default


# ──────────────────────────────────────────────────────────────
# Config (dotenv > os.environ)
# ──────────────────────────────────────────────────────────────
VOICE_PAGE_URL = _getenv("VOICE_PAGE_URL", "http://localhost:3000/watchdog")
WINDOW_TITLE_PREFIX = _getenv("VOICE_WINDOW_TITLE_PREFIX", "Voice Monitor")
CHROME_PROFILE = _getenv("STATUS_CHROME_PROFILE", "Profile 1")
LINUX_CHROME_BIN = _getenv("LINUX_CHROME_BIN", "google-chrome")

ALWAYS_FORCE_FULLSCREEN_ON_FOCUS = _getenv_bool(
    "ALWAYS_FORCE_FULLSCREEN_ON_FOCUS", True
)
FOCUS_TITLE_HINT = _getenv("FOCUS_TITLE_HINT", "") or ""

SPAWN_COOLDOWN_SEC: float = _getenv_float("SPAWN_COOLDOWN_SEC", 6.0)

# Anti-spam throttles for “focus per ping”
FOCUS_THROTTLE_SEC: int = _getenv_int("VOICE_FOCUS_THROTTLE_SEC", 10)
FULLSCREEN_THROTTLE_SEC: int = _getenv_int("VOICE_FULLSCREEN_THROTTLE_SEC", 60)

# Flash behavior (Windows)
VOICE_FLASH_ON_ERROR: bool = _getenv_bool("VOICE_FLASH_ON_ERROR", True)
VOICE_FLASH_ON_PING: bool = _getenv_bool("VOICE_FLASH_ON_PING", True)
VOICE_FLASH_COUNT: int = _getenv_int("VOICE_FLASH_COUNT", 7)  # 0 = until fg
VOICE_FLASH_TIMEOUT_MS: int = _getenv_int("VOICE_FLASH_TIMEOUT_MS", 0)  # 0 = default
FLASH_THROTTLE_SEC: int = _getenv_int("VOICE_FLASH_THROTTLE_SEC", 5)

# New behavior flags
PREFER_MANUAL_FRONTEND: bool = _getenv_bool("PREFER_MANUAL_FRONTEND", True)
CLOSE_SELENIUM_ON_STARTUP: bool = _getenv_bool("CLOSE_SELENIUM_ON_STARTUP", True)


# ──────────────────────────────────────────────────────────────
# Chrome binary
# ──────────────────────────────────────────────────────────────
def _chrome_binary_path() -> Optional[str]:
    sys = platform.system()
    if sys == "Windows":
        path = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
        return path if os.path.exists(path) else None
    if sys == "Linux":
        return (
            shutil.which(LINUX_CHROME_BIN)
            or shutil.which("google-chrome")
            or shutil.which("chromium-browser")
        )
    if sys == "Darwin":
        path = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        return path if os.path.exists(path) else None
    return None


# ──────────────────────────────────────────────────────────────
# Windows helpers (ctypes) — Flash + foreground
# ──────────────────────────────────────────────────────────────
def _enum_windows_ctypes(predicate: Callable[[int, str], bool]) -> Optional[int]:
    """Find a top-level window by predicate(title). Returns HWND or None."""
    user32 = ctypes.windll.user32
    EnumWindows = user32.EnumWindows
    EnumWindowsProc = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_int, ctypes.c_int)
    IsWindowVisible = user32.IsWindowVisible
    GetWindowTextW = user32.GetWindowTextW
    GetWindowTextLengthW = user32.GetWindowTextLengthW

    result_hwnd = ctypes.c_int(0)

    def _callback(hwnd, _):
        if not IsWindowVisible(hwnd):
            return True
        length = GetWindowTextLengthW(hwnd)
        buf = ctypes.create_unicode_buffer(length + 1)
        GetWindowTextW(hwnd, buf, length + 1)
        title = buf.value or ""
        try:
            if predicate(hwnd, title):
                result_hwnd.value = hwnd
                return False
        except Exception:
            pass
        return True

    EnumWindows(EnumWindowsProc(_callback), 0)
    return result_hwnd.value or None


def _find_hwnd_by_title_substring(title_substr: str) -> Optional[int]:
    """Try pywin32 first; fall back to ctypes EnumWindows."""
    title_substr = (title_substr or "").lower().strip()
    if not title_substr:
        return None
    with suppress(Exception):
        import win32gui  # type: ignore

        matches = []

        def enum_handler(hwnd, _):
            try:
                if win32gui.IsWindowVisible(hwnd):
                    title = win32gui.GetWindowText(hwnd) or ""
                    if title_substr in title.lower():
                        matches.append(hwnd)
            except Exception:
                pass

        win32gui.EnumWindows(enum_handler, None)
        return matches[0] if matches else None
    return _enum_windows_ctypes(lambda hwnd, t: title_substr in (t or "").lower())


def _find_manual_hwnd_by_title_prefix(title_prefix: str) -> Optional[int]:
    """
    Try to find a *manual* Chrome window (tabbed Chrome) that shows the watchdog page.
    Heuristic: window title contains the prefix AND also contains "Chrome" suffix typical
    of normal Chrome windows (as opposed to --app windows Selenium launches).
    """
    title_prefix = (title_prefix or "").strip().lower()
    if not title_prefix:
        return None

    def _pred(hwnd: int, t: str) -> bool:
        t_low = (t or "").lower()
        if title_prefix not in t_low:
            return False
        # Common suffix variants: " - Google Chrome", " – Google Chrome", " — Google Chrome"
        return ("chrome" in t_low and "- google chrome" in t_low) or (
            "chrome" in t_low and "google chrome" in t_low
        )

    return _enum_windows_ctypes(_pred)


def _flash_taskbar_windows(hwnd: int, count: int, timeout_ms: int) -> None:
    """Flash the taskbar button (and optionally caption) via FlashWindowEx."""
    if not hwnd:
        return
    user32 = ctypes.windll.user32

    class FLASHWINFO(ctypes.Structure):
        _fields_ = [
            ("cbSize", ctypes.c_uint),
            ("hwnd", ctypes.c_void_p),
            ("dwFlags", ctypes.c_uint),
            ("uCount", ctypes.c_uint),
            ("dwTimeout", ctypes.c_uint),
        ]

    FLASHW_TRAY = 0x00000002
    FLASHW_TIMERNOFG = 0x0000000C
    flags = FLASHW_TRAY | FLASHW_TIMERNOFG
    info = FLASHWINFO(
        cbSize=ctypes.sizeof(FLASHWINFO),
        hwnd=hwnd,
        dwFlags=flags,
        uCount=count,
        dwTimeout=timeout_ms,
    )
    with suppress(Exception):
        user32.FlashWindowEx(ctypes.byref(info))


def _force_foreground_windows(hwnd: int) -> None:
    """Best-effort steal focus on Windows (restore + SetForegroundWindow)."""
    if not hwnd:
        return
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    SW_RESTORE = 9
    SW_SHOWMAXIMIZED = 3
    with suppress(Exception):
        user32.ShowWindow(hwnd, SW_RESTORE)
    with suppress(Exception):
        user32.ShowWindow(hwnd, SW_SHOWMAXIMIZED)
    with suppress(Exception):
        user32.AllowSetForegroundWindow(-1)
    with suppress(Exception):
        GetWindowThreadProcessId = user32.GetWindowThreadProcessId
        GetForegroundWindow = user32.GetForegroundWindow
        AttachThreadInput = user32.AttachThreadInput
        BringWindowToTop = user32.BringWindowToTop
        SetForegroundWindow = user32.SetForegroundWindow
        fg = GetForegroundWindow()
        cur_tid = kernel32.GetCurrentThreadId()
        tgt_tid = GetWindowThreadProcessId(hwnd, None)
        fg_tid = GetWindowThreadProcessId(fg, None) if fg else 0
        AttachThreadInput(cur_tid, tgt_tid, True)
        if fg:
            AttachThreadInput(cur_tid, fg_tid, True)
        BringWindowToTop(hwnd)
        SetForegroundWindow(hwnd)
        if fg:
            AttachThreadInput(cur_tid, fg_tid, False)
        AttachThreadInput(cur_tid, tgt_tid, False)
    with suppress(Exception):
        VK_MENU = 0x12  # ALT tap helps foreground
        user32.keybd_event(VK_MENU, 0, 0, 0)
        user32.keybd_event(VK_MENU, 0, 2, 0)


# ──────────────────────────────────────────────────────────────
# UIWindow
# ──────────────────────────────────────────────────────────────
class UIWindow:
    """
    - Singleton Selenium Chrome "app window".
    - Prefer manual Chrome tab if present/connected; otherwise manage Selenium.
    - Reopen logic: if connection/UI closes and no manual window, reopen one Selenium instance.
    """

    def __init__(
        self,
        url: str = VOICE_PAGE_URL,
        title_prefix: str = WINDOW_TITLE_PREFIX,
        profile: str = CHROME_PROFILE,
    ) -> None:
        self.url = url
        self.title_prefix = title_prefix
        self.profile = profile

        self._driver: Optional[webdriver.Chrome] = None
        self._last_spawn_at: float = 0.0

        # Throttling timestamps
        self._last_focus_at: float = 0.0
        self._last_fullscreen_at: float = 0.0
        self._last_flash_at: float = 0.0

    # ── Driver / window basics ─────────────────────────────────
    def _driver_alive(self) -> bool:
        d = self._driver
        if not d:
            return False
        try:
            _ = d.current_url
            return True
        except Exception:
            return False

    def _build_url(self) -> str:
        # Include a tag to help the FE if it wants to know we're Selenium/opened-by-watchdog
        qs = urllib.parse.urlencode({"tag": "voice"})
        return f"{self.url}?{qs}"

    @staticmethod
    def _cdp_bring_to_front(driver: webdriver.Chrome) -> None:
        with suppress(Exception):
            driver.execute_cdp_cmd("Page.bringToFront", {})

    @staticmethod
    def _cdp_fullscreen(driver: webdriver.Chrome) -> None:
        with suppress(Exception):
            res = driver.execute_cdp_cmd("Browser.getWindowForTarget", {})
            wid = res.get("windowId")
            if wid is not None:
                driver.execute_cdp_cmd(
                    "Browser.setWindowBounds",
                    {"windowId": wid, "bounds": {"windowState": "fullscreen"}},
                )

    @staticmethod
    def _search_linux_window(title_hint: str) -> Optional[str]:
        try:
            out = (
                subprocess.check_output(
                    f"xdotool search --name '{title_hint}'",
                    shell=True,
                    stderr=subprocess.DEVNULL,
                )
                .decode()
                .split()
            )
            return out[0] if out else None
        except Exception:
            return None

    def _guess_title_hint(self) -> str:
        if FOCUS_TITLE_HINT:
            return FOCUS_TITLE_HINT
        if self._driver_alive():
            with suppress(Exception):
                t = (self._driver.title or "").strip()  # type: ignore[union-attr]
                if t:
                    return t
        return self.title_prefix

    def _manual_window_present(self) -> bool:
        """Heuristically detect a manual Chrome window showing our page."""
        if platform.system() == "Windows":
            hwnd = _find_manual_hwnd_by_title_prefix(self._guess_title_hint())
            return hwnd is not None
        # Best-effort on Linux/macOS: any Chrome window with our title
        title_hint = self._guess_title_hint()
        if platform.system() == "Linux":
            try:
                wid = self._search_linux_window(title_hint)
                if not wid:
                    return False
                # We can't differentiate app vs tab easily; assume that if *any* is present and FE is connected, it's manual.
                return True
            except Exception:
                return False
        if platform.system() == "Darwin":
            # Fallback: presence of Chrome + title hint
            try:
                # osascript to get front window name is overkill; just return False here.
                # Caller should also use ui_connected to decide.
                return False
            except Exception:
                return False
        return False

    def _create_driver(self, *, force: bool = False) -> Optional[webdriver.Chrome]:
        now = time.time()
        if not force and (now - self._last_spawn_at < SPAWN_COOLDOWN_SEC):
            return None
        self._last_spawn_at = now

        chrome_path = _chrome_binary_path()
        opts = Options()
        app_url = self._build_url()
        opts.add_argument(f"--app={app_url}")
        opts.add_argument(f"--profile-directory={self.profile}")
        opts.add_argument("--kiosk")
        opts.add_argument("--start-maximized")
        opts.add_argument("--start-fullscreen")
        opts.add_argument("--disable-infobars")
        opts.add_argument("--disable-blink-features=AutomationControlled")
        opts.add_argument("--no-first-run")
        opts.add_argument("--no-default-browser-check")
        opts.add_argument("--test-type")
        opts.add_experimental_option(
            "excludeSwitches", ["enable-automation", "enable-logging"]
        )
        opts.add_experimental_option("useAutomationExtension", False)
        opts.add_experimental_option(
            "prefs",
            {
                "credentials_enable_service": False,
                "profile.password_manager_enabled": False,
            },
        )
        if chrome_path:
            opts.binary_location = chrome_path

        driver = webdriver.Chrome(options=opts)
        with suppress(Exception):
            driver.execute_cdp_cmd(
                "Page.addScriptToEvaluateOnNewDocument",
                {
                    "source": "Object.defineProperty(navigator, 'webdriver', {get: () => undefined});"
                },
            )
        time.sleep(0.4)
        self._cdp_bring_to_front(driver)
        self._cdp_fullscreen(driver)
        with suppress(Exception):
            ActionChains(driver).send_keys(Keys.F11).perform()

        # Record that we just focused/fullscreened
        self._last_focus_at = now
        self._last_fullscreen_at = now

        self._os_force_front_strong()
        logger.info("[UIWindow] Selenium app window started.")
        return driver

    # ── Focus/flash primitives ────────────────────────────────
    def _os_force_front_strong(self) -> None:
        sys = platform.system()
        title_hint = self._guess_title_hint()

        if sys == "Windows":
            hwnd = _find_hwnd_by_title_substring(title_hint)
            if hwnd:
                _force_foreground_windows(hwnd)
        elif sys == "Linux":
            try:
                wid = self._search_linux_window(title_hint)
                if wid:
                    os.system(f"xdotool windowactivate --sync {wid} >/dev/null 2>&1")
                    os.system(f"wmctrl -i -r {wid} -b add,fullscreen >/dev/null 2>&1")
                else:
                    os.system("wmctrl -xa google-chrome || wmctrl -xa chromium || true")
                    if ALWAYS_FORCE_FULLSCREEN_ON_FOCUS:
                        os.system("xdotool key F11 >/dev/null 2>&1")
            except Exception as e:
                logger.debug("[focus][linux] fallback failed: %s", e)
        elif sys == "Darwin":
            try:
                script = """
                tell application "Google Chrome" to activate
                tell application "System Events"
                    keystroke "f" using {control down, command down}
                end tell
                """
                subprocess.run(
                    ["osascript", "-e", script],
                    check=False,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            except Exception as e:
                logger.debug("[focus][mac] fallback failed: %s", e)

    def _flash_if_allowed(self) -> None:
        now = time.time()
        if now - self._last_flash_at < FLASH_THROTTLE_SEC:
            return
        self._last_flash_at = now
        if platform.system() == "Windows":
            title_hint = self._guess_title_hint()
            hwnd = _find_hwnd_by_title_substring(title_hint)
            if hwnd:
                _flash_taskbar_windows(hwnd, VOICE_FLASH_COUNT, VOICE_FLASH_TIMEOUT_MS)

    # ── Public API ─────────────────────────────────────────────
    def _force_focus_fullscreen(self) -> None:
        """Aggressive focus + fullscreen (no throttling)."""
        if not self._driver_alive():
            return
        d = self._driver  # type: ignore[assignment]
        self._cdp_bring_to_front(d)
        self._cdp_fullscreen(d)
        if ALWAYS_FORCE_FULLSCREEN_ON_FOCUS:
            with suppress(Exception):
                ActionChains(d).send_keys(Keys.F11).perform()
        self._os_force_front_strong()

    def focus_front_rate_limited(self) -> None:
        """Bring front with throttles; fullscreen less frequently."""
        if not self._driver_alive():
            return
        now = time.time()
        if now - self._last_focus_at < FOCUS_THROTTLE_SEC:
            return
        self._last_focus_at = now

        d = self._driver  # type: ignore[assignment]
        self._cdp_bring_to_front(d)
        if ALWAYS_FORCE_FULLSCREEN_ON_FOCUS and (
            now - self._last_fullscreen_at >= FULLSCREEN_THROTTLE_SEC
        ):
            self._cdp_fullscreen(d)
            with suppress(Exception):
                ActionChains(d).send_keys(Keys.F11).perform()
            self._last_fullscreen_at = now
        self._os_force_front_strong()

    # Core policy entrypoint
    def ensure_present_and_frontmost(self, _seed_text: str, ui_connected: bool) -> None:
        """
        Non-error flows and generic pings.
        Policy:
          - If UI connected and manual Chrome window present: ensure focus; close Selenium if open.
          - Else if Selenium window exists: focus it (no new spawn).
          - Else if not connected and no manual window: spawn Selenium (single instance).
        """
        manual_present = (
            self._manual_window_present() if PREFER_MANUAL_FRONTEND else False
        )

        if ui_connected:
            if manual_present:
                # Manual tab takes priority; make sure Selenium is closed.
                if self._driver_alive():
                    self.shutdown_if_alive()
                self._os_force_front_strong()
                return
            # No manual; if Selenium exists, prefer it (assume connection is via Selenium).
            if self._driver_alive():
                self.focus_front_rate_limited()
                return
            # Connected but neither manual nor Selenium detected: nothing to do.
            return

        # Not connected (or unknown): prefer a manual window if visible.
        if manual_present:
            if self._driver_alive():
                self.shutdown_if_alive()
            self._os_force_front_strong()
            return

        # No manual window: use Selenium (reuse or open one).
        if self._driver_alive():
            self.focus_front_rate_limited()
            return
        try:
            d = self._create_driver(force=False)
            if d is not None:
                self._driver = d
        except Exception as e:
            logger.error("[UIWindow] Failed to start Selenium window: %s", e)
            self._driver = None

    def notify_new_error(self) -> None:
        """
        New error set arrived: force focus (per policy) and flash taskbar.
        """
        # If manual is visible, prefer it and close Selenium.
        manual_present = (
            self._manual_window_present() if PREFER_MANUAL_FRONTEND else False
        )
        if manual_present:
            if self._driver_alive():
                self.shutdown_if_alive()
            self._os_force_front_strong()
        else:
            if not self._driver_alive():
                try:
                    d = self._create_driver(force=True)
                    if d is not None:
                        self._driver = d
                except Exception as e:
                    logger.error("[UIWindow] Failed to start Selenium window: %s", e)
                    self._driver = None
                    return
            else:
                self._force_focus_fullscreen()

        if VOICE_FLASH_ON_ERROR:
            self._flash_if_allowed()

    def ping_notify(self) -> None:
        """Per 'error ping': rate-limited nudge and optional flash."""
        # Respect manual-first policy
        if self._manual_window_present():
            if self._driver_alive():
                self.shutdown_if_alive()
            self._os_force_front_strong()
            if VOICE_FLASH_ON_PING:
                self._flash_if_allowed()
            return

        if not self._driver_alive():
            return
        self.focus_front_rate_limited()
        if VOICE_FLASH_ON_PING:
            self._flash_if_allowed()

    def reopen_singleton(self) -> None:
        """
        Close any existing Selenium session and start exactly one new instance.
        Ignores SPAWN_COOLDOWN for immediate recovery.
        """
        if self._driver_alive():
            with suppress(Exception):
                self._driver.quit()
        self._driver = None
        try:
            d = self._create_driver(force=True)
            if d is not None:
                self._driver = d
        except Exception as e:
            logger.error("[UIWindow] Reopen failed: %s", e)
            self._driver = None

    def shutdown_if_alive(self) -> None:
        if self._driver_alive():
            with suppress(Exception):
                self._driver.quit()  # type: ignore[union-attr]
        self._driver = None


# ──────────────────────────────────────────────────────────────
# Module-level singleton + wrappers (back-compat with old call sites)
# ──────────────────────────────────────────────────────────────
_singleton = UIWindow()


def notify_new_error() -> None:
    _singleton.notify_new_error()


def ping_notify() -> None:
    _singleton.ping_notify()


def ensure_present_and_frontmost(seed_text: str, ui_connected: bool = False) -> None:
    _singleton.ensure_present_and_frontmost(seed_text, ui_connected)


def reopen_singleton() -> None:
    _singleton.reopen_singleton()


def shutdown_if_alive() -> None:
    _singleton.shutdown_if_alive()


# Close Selenium when the process exits (prevents orphan windows).
atexit.register(shutdown_if_alive)

# Optionally close Selenium immediately on fresh start/rerun, so a new run
# won’t inherit a lingering instance from earlier in *this* process.
if CLOSE_SELENIUM_ON_STARTUP:
    with suppress(Exception):
        shutdown_if_alive()
