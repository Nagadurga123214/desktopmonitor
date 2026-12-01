"""
Desktop Monitor - Windows app/website usage agent (v0.2)

Every USAGE_SAMPLE_SECONDS (30s) while the signed-in active employee has a shift in
'working' status and Admin setting monitor_settings.app_tracking_enabled is true:
records the foreground app name, window title, and (for Chrome/Edge/Firefox/etc.)
the website domain only (no URL paths or query strings) and sends batched rows to
public.app_usage.

Never records passwords, keystrokes, typed text, or full URL query strings.
Uses the anon key + the employee's own login. Never use the service_role key here.
"""
import base64
import ctypes
import getpass
import json
import logging
import os
import re
import sys
import time
from ctypes import wintypes
from datetime import datetime, timezone
from urllib.parse import urlparse

import keyring
import requests

try:
    import uiautomation as auto
except ImportError:  # Graceful fallback if uiautomation is not installed yet
    auto = None

APP_VERSION = "0.2"
AGENT_DIR = os.path.dirname(os.path.abspath(__file__))
LEGACY_KEYRING_SERVICE = "DesktopMonitorAgent"
USAGE_SAMPLE_SECONDS = 30
USAGE_BATCH_SIZE = 2  # Flush batched records (~every 60s) or immediately on shift stop/exit
MAX_BUFFERED_USAGE = 200
SETTINGS_CACHE_SECONDS = 60
HTTP_TIMEOUT = 15

PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

BROWSER_EXECUTABLES = {
    "chrome.exe": "Google Chrome",
    "msedge.exe": "Microsoft Edge",
    "firefox.exe": "Mozilla Firefox",
    "brave.exe": "Brave",
    "opera.exe": "Opera",
    "vivaldi.exe": "Vivaldi",
}

APP_DISPLAY_NAMES = {
    **BROWSER_EXECUTABLES,
    "code.exe": "VS Code",
    "devenv.exe": "Visual Studio",
    "explorer.exe": "File Explorer",
    "slack.exe": "Slack",
    "teams.exe": "Microsoft Teams",
    "ms-teams.exe": "Microsoft Teams",
    "outlook.exe": "Microsoft Outlook",
    "olk.exe": "Microsoft Outlook",
    "excel.exe": "Microsoft Excel",
    "winword.exe": "Microsoft Word",
    "powerpnt.exe": "Microsoft PowerPoint",
    "postman.exe": "Postman",
    "windowsterminal.exe": "Windows Terminal",
    "cmd.exe": "Command Prompt",
    "powershell.exe": "PowerShell",
    "pwsh.exe": "PowerShell",
    "notepad.exe": "Notepad",
    "electron.exe": "Desktop Monitor",
}

DOMAIN_REGEX = re.compile(
    r"^(?:localhost|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$"
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
    handlers=[
        logging.StreamHandler(),
        logging.FileHandler(os.path.join(AGENT_DIR, "agent.log"), encoding="utf-8"),
    ],
)
log = logging.getLogger("agent")


# ---------------------------------------------------------------- config
def load_env(path=None):
    target = path or os.path.join(AGENT_DIR, ".env")
    if os.path.exists(target):
        with open(target, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def normalize_supabase_url(raw_url: str) -> str:
    clean = re.sub(r"/rest/v1/?$", "", (raw_url or "").strip())
    return clean.rstrip("/")


def is_service_role_key(key: str) -> bool:
    if not key:
        return False
    if key.startswith("sb_secret_"):
        return True
    parts = key.split(".")
    if len(parts) == 3:
        try:
            padded = parts[1] + "=" * (-len(parts[1]) % 4)
            claims = json.loads(base64.urlsafe_b64decode(padded))
            return claims.get("role") == "service_role"
        except Exception:
            return False
    return False


def clear_legacy_keyring():
    """Remove any un-scoped token cached from a previous Supabase project."""
    for key_name in ("refresh_token", "email"):
        try:
            keyring.delete_password(LEGACY_KEYRING_SERVICE, key_name)
        except Exception:
            pass


# ---------------------------------------------------------------- Windows active window
def extract_domain_only(raw_value: str):
    """
    Extract hostname/domain ONLY (e.g. 'github.com').
    Rejects search queries (spaces), internal browser pages, and strips paths/query strings.
    """
    if not raw_value:
        return None
    text = raw_value.strip()
    if not text or any(ch.isspace() for ch in text):
        return None

    lower = text.lower()
    if lower.startswith(("chrome://", "edge://", "about:", "file://", "chrome-extension://", "moz-extension://", "view-source:")):
        return None

    candidate = text if "://" in text else f"https://{text}"
    try:
        parsed = urlparse(candidate)
    except ValueError:
        return None

    host = (parsed.hostname or "").lower().rstrip(".")
    if host.startswith("www."):
        host = host[4:]

    if not host or not DOMAIN_REGEX.match(host):
        return None
    return host


def _read_browser_address_bar_domain(hwnd: int):
    """Read only the domain from a Chromium/Firefox address bar via Windows UI Automation."""
    if auto is None or not hwnd:
        return None

    try:
        with auto.UIAutomationInitializerInThread():
            window = auto.ControlFromHandle(hwnd)
            if not window:
                return None

            # Search up to depth 8 for an address bar EditControl (never reading password inputs)
            queue = [(window, 0)]
            while queue:
                ctrl, depth = queue.pop(0)
                if depth > 8:
                    continue

                try:
                    if ctrl.ControlTypeName == "EditControl":
                        name = (ctrl.Name or "").lower()
                        auto_id = (ctrl.AutomationId or "").lower()
                        is_address_bar = (
                            "address" in name
                            or "url" in auto_id
                            or "omnibox" in auto_id
                        )
                        if is_address_bar:
                            try:
                                if getattr(ctrl, "IsPassword", False):
                                    return None
                            except Exception:
                                pass
                            pattern = ctrl.GetValuePattern()
                            if pattern and pattern.Value:
                                return extract_domain_only(pattern.Value)
                except Exception:
                    pass

                try:
                    for child in ctrl.GetChildren():
                        queue.append((child, depth + 1))
                except Exception:
                    pass
    except Exception:
        return None

    return None


def _get_process_exe_name(pid: int) -> str:
    if not pid:
        return ""
    kernel32 = ctypes.windll.kernel32
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(512)
        size = wintypes.DWORD(len(buf))
        if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return os.path.basename(buf.value).lower()
    finally:
        kernel32.CloseHandle(handle)
    return ""


def get_active_window_usage():
    """Return (app_name, window_title, domain) for the current foreground Windows window."""
    user32 = ctypes.windll.user32
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return None

    length = user32.GetWindowTextLengthW(hwnd)
    window_title = ""
    if length > 0:
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        window_title = " ".join(buf.value.split())[:200]

    pid = wintypes.DWORD(0)
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    exe_name = _get_process_exe_name(pid.value)

    if not exe_name and not window_title:
        return None

    app_name = APP_DISPLAY_NAMES.get(
        exe_name,
        exe_name[:-4].replace("-", " ").title() if exe_name.endswith(".exe") else (exe_name or "Unknown App"),
    )

    domain = None
    if exe_name in BROWSER_EXECUTABLES:
        domain = _read_browser_address_bar_domain(hwnd)

    return {
        "app_name": app_name,
        "window_title": window_title or None,
        "domain": domain,
    }


# ---------------------------------------------------------------- Supabase client
class Supabase:
    def __init__(self, url: str, anon_key: str):
        self.url = normalize_supabase_url(url)
        self.anon = anon_key
        host = urlparse(self.url).netloc or "default"
        self.keyring_service = f"DesktopMonitorAgent:{host}"
        self.access_token = None
        self.refresh_token = None
        self.expires_at = 0.0
        self.user_id = None

    def _token_request(self, grant_type: str, body: dict):
        r = requests.post(
            f"{self.url}/auth/v1/token",
            params={"grant_type": grant_type},
            headers={"apikey": self.anon, "Content-Type": "application/json"},
            json=body,
            timeout=HTTP_TIMEOUT,
        )
        r.raise_for_status()
        d = r.json()
        self.access_token = d["access_token"]
        self.refresh_token = d["refresh_token"]
        self.expires_at = time.time() + int(d.get("expires_in", 3600)) - 60
        self.user_id = d["user"]["id"]
        # refresh tokens rotate, so always store the newest one scoped to this Supabase host
        keyring.set_password(self.keyring_service, "refresh_token", self.refresh_token)

    def sign_in(self, email: str, password: str):
        self._token_request("password", {"email": email, "password": password})
        keyring.set_password(self.keyring_service, "email", email)

    def resume(self) -> bool:
        saved = keyring.get_password(self.keyring_service, "refresh_token")
        if not saved:
            return False
        try:
            self._token_request("refresh_token", {"refresh_token": saved})
            return True
        except requests.RequestException:
            return False

    def ensure_token(self):
        if time.time() >= self.expires_at:
            self._token_request("refresh_token", {"refresh_token": self.refresh_token})

    def _headers(self, extra=None):
        headers = {
            "apikey": self.anon,
            "Authorization": f"Bearer {self.access_token}",
            "Content-Type": "application/json",
        }
        if extra:
            headers.update(extra)
        return headers

    def select(self, table: str, params: dict):
        self.ensure_token()
        r = requests.get(f"{self.url}/rest/v1/{table}", headers=self._headers(),
                         params=params, timeout=HTTP_TIMEOUT)
        r.raise_for_status()
        return r.json()

    def insert(self, table: str, rows: list):
        if not rows:
            return
        self.ensure_token()
        r = requests.post(
            f"{self.url}/rest/v1/{table}",
            headers=self._headers({"Prefer": "return=minimal"}),
            json=rows,
            timeout=HTTP_TIMEOUT,
        )
        if not r.ok:
            raise RuntimeError(f"insert {table} -> HTTP {r.status_code}: {r.text[:300]}")


# ---------------------------------------------------------------- agent logic
def find_working_shift(sb: Supabase):
    rows = sb.select("attendance_records", {
        "select": "id",
        "user_id": f"eq.{sb.user_id}",
        "status": "eq.working",
        "order": "work_date.desc",
        "limit": "1",
    })
    return rows[0]["id"] if rows else None


def is_account_active(sb: Supabase) -> bool:
    rows = sb.select("profiles", {
        "select": "account_status,is_active",
        "id": f"eq.{sb.user_id}",
        "limit": "1",
    })
    if not rows:
        return False
    prof = rows[0]
    return prof.get("account_status") == "active" and prof.get("is_active") is not False


def is_app_tracking_enabled(sb: Supabase) -> bool:
    try:
        rows = sb.select("monitor_settings", {
            "select": "app_tracking_enabled",
            "id": "eq.1",
            "limit": "1",
        })
        if not rows:
            return True
        val = rows[0].get("app_tracking_enabled")
        return True if val is None else bool(val)
    except Exception as exc:
        log.warning("Could not read monitor_settings.app_tracking_enabled (%s); disabling app tracking until schema is updated.", exc)
        return False


def flush_usage_batch(sb: Supabase, batch: list):
    if not batch:
        return
    sb.insert("app_usage", batch)
    log.info("Uploaded %d app_usage record(s).", len(batch))
    batch.clear()


def login(sb: Supabase):
    if sb.resume():
        log.info("Resumed saved session.")
        return
    email = input("Employee email: ").strip()
    password = getpass.getpass("Password: ")
    sb.sign_in(email, password)
    log.info("Signed in.")


def main():
    if sys.platform != "win32":
        sys.exit("This agent supports Windows only.")
    load_env()
    url = normalize_supabase_url(
        os.environ.get("SUPABASE_URL") or os.environ.get("VITE_SUPABASE_URL") or ""
    )
    anon = (
        os.environ.get("SUPABASE_ANON_KEY")
        or os.environ.get("VITE_SUPABASE_ANON_KEY")
        or os.environ.get("VITE_SUPABASE_PUBLISHABLE_KEY")
        or ""
    ).strip()
    if not url or not anon:
        sys.exit("Set SUPABASE_URL and SUPABASE_ANON_KEY in public/desktop_agent/.env.")
    if is_service_role_key(anon):
        sys.exit("Refusing to run with a service_role/secret key. Use the anon/publishable key.")

    clear_legacy_keyring()
    sb = Supabase(url, anon)
    log.info("Using Supabase project: %s", sb.url)
    login(sb)
    log.info("Agent running (app/website usage tracking). Ctrl+C to stop.")

    usage_batch = []
    cached_settings_at = 0.0
    cached_tracking_enabled = True
    cached_account_active = False

    next_tick = time.monotonic()
    while True:
        try:
            now_mono = time.monotonic()
            if now_mono - cached_settings_at >= SETTINGS_CACHE_SECONDS:
                cached_account_active = is_account_active(sb)
                cached_tracking_enabled = is_app_tracking_enabled(sb)
                cached_settings_at = now_mono

            if not cached_account_active:
                flush_usage_batch(sb, usage_batch)
                log.info("Account not active - waiting for admin approval.")
            else:
                shift_id = find_working_shift(sb)
                if shift_id is None:
                    flush_usage_batch(sb, usage_batch)
                    log.info("No shift in 'working' status - nothing to report.")
                else:
                    now_iso = datetime.now(timezone.utc).isoformat()

                    if cached_tracking_enabled:
                        active_win = get_active_window_usage()
                        if active_win:
                            usage_batch.append({
                                "user_id": sb.user_id,
                                "attendance_id": shift_id,
                                "app_name": active_win["app_name"],
                                "window_title": active_win["window_title"],
                                "domain": active_win["domain"],
                                "started_at": now_iso,
                                "duration_seconds": USAGE_SAMPLE_SECONDS,
                            })
                            if len(usage_batch) > MAX_BUFFERED_USAGE:
                                del usage_batch[: len(usage_batch) - MAX_BUFFERED_USAGE]
                            log.info(
                                "app=%s domain=%s (buffered=%d)",
                                active_win["app_name"],
                                active_win["domain"] or "-",
                                len(usage_batch),
                            )
                            if len(usage_batch) >= USAGE_BATCH_SIZE:
                                flush_usage_batch(sb, usage_batch)
                    else:
                        flush_usage_batch(sb, usage_batch)
                        log.info("App & website tracking disabled by admin setting.")
        except KeyboardInterrupt:
            try:
                flush_usage_batch(sb, usage_batch)
            except Exception:
                pass
            raise
        except Exception as exc:  # network blips must not kill the agent
            log.warning("App usage sync failed: %s", exc)

        next_tick += USAGE_SAMPLE_SECONDS
        time.sleep(max(0.0, next_tick - time.monotonic()))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        log.info("Stopped.")
