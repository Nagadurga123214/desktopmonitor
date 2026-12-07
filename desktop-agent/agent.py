"""
Desktop Monitor - Windows foreground application & domain tracking agent (FastAPI + MySQL)

Every USAGE_SAMPLE_SECONDS (30s) while the signed-in approved employee has an active
attendance shift in 'working' status and monitor_settings.app_tracking_enabled is true:
captures the foreground app name, window title, and (for supported browsers via Windows
UI Automation) website domain only (no URL paths, query strings, form contents, or
keystrokes) and posts batched samples to FastAPI POST /activities/batch.
"""

import argparse
import ctypes
import getpass
import json
import logging
import os
import re
import sys
import time
from ctypes import wintypes
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

import keyring
import requests

try:
    import uiautomation as auto
except ImportError:
    auto = None

APP_VERSION = "1.0-fastapi"
AGENT_DIR = os.path.dirname(os.path.abspath(__file__))
PORTAL_SESSION_FILE = os.path.join(os.path.expanduser("~"), ".time_doctor", "agent_session.json")
DEFAULT_API_BASE_URL = "http://127.0.0.1:8001"
USAGE_SAMPLE_SECONDS = 30
USAGE_BATCH_SIZE = 2
AUTH_WAIT_SECONDS = 5
MAX_BUFFERED_USAGE = 200
SETTINGS_CACHE_SECONDS = 60
HTTP_TIMEOUT = 15
IST = timezone(timedelta(hours=5, minutes=30))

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
log = logging.getLogger("desktop-agent")


def load_env(path=None):
    target = path or os.path.join(AGENT_DIR, ".env")
    if os.path.exists(target):
        with open(target, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def extract_domain_only(raw_value: str):
    """Extract hostname/domain ONLY; never retain URL paths, queries, or internal schemes."""
    if not raw_value:
        return None
    text = raw_value.strip()
    if not text or any(ch.isspace() for ch in text):
        return None

    lower = text.lower()
    if lower.startswith(
        (
            "chrome://",
            "edge://",
            "about:",
            "file://",
            "chrome-extension://",
            "moz-extension://",
            "view-source:",
        )
    ):
        return None

    candidate = text if "://" in text else f"https://{text}"
    try:
        parsed = urlparse(candidate)
    except ValueError:
        return None

    host = (parsed.hostname or "").lower().rstrip(".")
    if host.startswith("www."):
        host = host[4:]

    if not host:
        return None
    if host == "127.0.0.1" or DOMAIN_REGEX.match(host):
        return host
    return None


def _read_browser_address_bar_domain(hwnd: int):
    """Read domain-only value from browser address bar via Windows UI Automation."""
    if auto is None or not hwnd:
        return None

    try:
        with auto.UIAutomationInitializerInThread():
            window = auto.ControlFromHandle(hwnd)
            if not window:
                return None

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
    """Return foreground app_name, window_title, and domain for Windows."""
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
        exe_name[:-4].replace("-", " ").title()
        if exe_name.endswith(".exe")
        else (exe_name or "Unknown App"),
    )

    domain = None
    if exe_name in BROWSER_EXECUTABLES:
        domain = _read_browser_address_bar_domain(hwnd)

    return {
        "app_name": app_name,
        "window_title": window_title or None,
        "domain": domain,
    }


class FastAPIAgentClient:
    """HTTP + JWT client communicating exclusively with FastAPI backend."""

    def __init__(self, base_url: str):
        self.base_url = base_url.rstrip("/")
        host = urlparse(self.base_url).netloc or "localhost"
        self.keyring_service = f"DesktopMonitorAgent:fastapi:{host}"
        self.access_token = None
        self.user = None
        self._last_attendance_diag = None
        self._rejected_portal_token = None
        self._auth_wait_logged = False

    def _headers(self) -> dict:
        headers = {
            "Accept": "application/json",
            "Content-Type": "application/json",
        }
        if self.access_token:
            headers["Authorization"] = f"Bearer {self.access_token}"
        return headers

    def sign_in(self, identifier: str, password: str) -> dict:
        resp = requests.post(
            f"{self.base_url}/auth/login",
            json={"identifier": identifier.strip(), "password": password},
            timeout=HTTP_TIMEOUT,
        )
        if not resp.ok:
            try:
                detail = resp.json().get("detail", resp.text)
            except Exception:
                detail = resp.text
            raise RuntimeError(f"Login failed (HTTP {resp.status_code}): {detail}")

        data = resp.json()
        self.access_token = data["access_token"]
        self.user = data.get("user")
        try:
            keyring.set_password(self.keyring_service, "access_token", self.access_token)
            keyring.set_password(self.keyring_service, "identifier", identifier.strip())
        except Exception as exc:
            log.debug("Keyring save skipped: %s", exc)
        return self.user

    def resume_token(self, explicit_token: str | None = None) -> bool:
        token = explicit_token
        if not token:
            try:
                token = keyring.get_password(self.keyring_service, "access_token")
            except Exception:
                token = None
        if not token:
            return False

        self.access_token = token
        try:
            me = self.get_me()
            self.user = me
            return True
        except requests.HTTPError as exc:
            if exc.response is not None and exc.response.status_code in (401, 403):
                self.clear_saved_token()
            return False
        except requests.RequestException:
            return False

    def clear_saved_token(self):
        self.access_token = None
        try:
            keyring.delete_password(self.keyring_service, "access_token")
        except Exception:
            pass

    def get_me(self) -> dict:
        r = requests.get(
            f"{self.base_url}/auth/me",
            headers=self._headers(),
            timeout=HTTP_TIMEOUT,
        )
        r.raise_for_status()
        return r.json()

    @staticmethod
    def _extract_attendance_record(payload) -> dict | None:
        """Accept both flat AttendanceRecordOut responses and {'data': ...} wrappers."""
        if not isinstance(payload, dict):
            return None
        if "data" in payload:
            nested = payload.get("data")
            return nested if isinstance(nested, dict) else None
        if any(k in payload for k in ("id", "status", "user_id")):
            return payload
        return None

    def get_today_attendance(self) -> dict | None:
        r = requests.get(
            f"{self.base_url}/attendance/today",
            headers=self._headers(),
            timeout=HTTP_TIMEOUT,
        )
        r.raise_for_status()
        payload = r.json()
        record = self._extract_attendance_record(payload)
        sanitized = (
            {
                "id": record.get("id"),
                "user_id": record.get("user_id"),
                "work_date": record.get("work_date"),
                "status": record.get("status"),
                "clock_in": record.get("clock_in"),
                "clock_out": record.get("clock_out"),
            }
            if record is not None
            else None
        )
        diag_sig = (
            r.status_code,
            sanitized["id"] if sanitized else None,
            sanitized["status"] if sanitized else None,
            sanitized["work_date"] if sanitized else None,
        )
        if self._last_attendance_diag != diag_sig:
            self._last_attendance_diag = diag_sig
            log.info(
                "Attendance check GET /attendance/today -> HTTP %s, response=%s",
                r.status_code,
                json.dumps(sanitized, default=str),
            )
        return record

    def get_monitor_settings(self) -> dict:
        r = requests.get(
            f"{self.base_url}/settings/monitor",
            headers=self._headers(),
            timeout=HTTP_TIMEOUT,
        )
        r.raise_for_status()
        return r.json()

    def post_usage_batch(self, items: list[dict]) -> dict:
        r = requests.post(
            f"{self.base_url}/activities/batch",
            headers=self._headers(),
            json={"items": items},
            timeout=HTTP_TIMEOUT,
        )
        if not r.ok:
            r.raise_for_status()
            raise RuntimeError(f"POST /activities/batch -> HTTP {r.status_code}: {r.text[:300]}")
        return r.json()


def is_user_approved_and_active(user: dict | None) -> bool:
    if not user:
        return False
    return (
        user.get("account_status") == "approved"
        and user.get("is_active") is True
    )


def revoke_agent_session(client: FastAPIAgentClient, usage_batch: list[dict], reason: str = "Session revoked or suspended"):
    """Stop telemetry uploads, discard unsent samples, and clear cached JWT credentials."""
    rejected = client.access_token
    usage_batch.clear()
    client.clear_saved_token()
    client.user = None
    client._last_attendance_diag = None
    client._rejected_portal_token = rejected
    client._auth_wait_logged = False
    log.warning("%s - monitoring paused and buffered telemetry cleared.", reason)


def flush_usage_batch(client: FastAPIAgentClient, batch: list[dict]):
    if not batch:
        return
    resp = client.post_usage_batch(batch)
    log.info(
        "Synced batch -> accepted=%s deduplicated=%s skipped=%s",
        resp.get("accepted_count", 0),
        resp.get("deduplicated_count", 0),
        resp.get("skipped", False),
    )
    batch.clear()


def _normalize_base_url(url: str | None) -> str:
    if not url:
        return ""
    return url.strip().rstrip("/").replace("://localhost:", "://127.0.0.1:")


def read_portal_session(expected_base_url: str | None = None) -> dict | None:
    """Read active portal/Electron JWT session handoff file if present."""
    if not os.path.exists(PORTAL_SESSION_FILE):
        return None
    try:
        with open(PORTAL_SESSION_FILE, encoding="utf-8") as f:
            data = json.load(f)
        if not isinstance(data, dict):
            return None
        sess_url = _normalize_base_url(data.get("api_base_url"))
        exp_url = _normalize_base_url(expected_base_url)
        if sess_url and exp_url and sess_url != exp_url:
            return None
        token = data.get("access_token")
        return {
            "access_token": token.strip() if isinstance(token, str) and token.strip() else None,
            "signed_out": bool(data.get("signed_out")) or not bool(token),
        }
    except Exception:
        return None


def sync_portal_session_if_changed(client: FastAPIAgentClient, usage_batch: list[dict]) -> str:
    """Keep agent JWT aligned with the user signed into the Electron/Portal app."""
    portal = read_portal_session(client.base_url)
    if portal is None:
        return "unchanged"

    if portal["signed_out"]:
        client._rejected_portal_token = None
        if client.access_token is not None:
            try:
                flush_usage_batch(client, usage_batch)
            except Exception:
                usage_batch.clear()
            client.clear_saved_token()
            client.user = None
            client._last_attendance_diag = None
            client._auth_wait_logged = True
            log.info("AUTH_REQUIRED: Portal user signed out; pausing monitoring until sign-in.")
        return "signed_out"

    new_token = portal["access_token"]
    if not new_token or new_token == client.access_token:
        return "unchanged"

    if new_token == getattr(client, "_rejected_portal_token", None):
        return "auth_required"

    prev_token = client.access_token
    prev_user = client.user
    if prev_token and usage_batch:
        try:
            flush_usage_batch(client, usage_batch)
        except Exception:
            usage_batch.clear()

    if client.resume_token(explicit_token=new_token):
        try:
            keyring.set_password(client.keyring_service, "access_token", new_token)
        except Exception:
            pass
        client._last_attendance_diag = None
        client._rejected_portal_token = None
        client._auth_wait_logged = False
        log.info(
            "Switched active monitoring session to %s (user_id=%s).",
            (client.user or {}).get("email"),
            (client.user or {}).get("id"),
        )
        return "switched"

    client._rejected_portal_token = new_token
    client.access_token = prev_token
    client.user = prev_user
    if not client.access_token and not getattr(client, "_auth_wait_logged", False):
        client._auth_wait_logged = True
        log.warning("AUTH_REQUIRED: Portal token expired or revoked; waiting for fresh sign-in.")
    return "auth_required"


def authenticate_client(client: FastAPIAgentClient, args) -> dict | None:
    if args.token:
        if client.resume_token(args.token):
            client._auth_wait_logged = False
            log.info(
                "Authenticated via CLI token (%s, user_id=%s).",
                (client.user or {}).get("email"),
                (client.user or {}).get("id"),
            )
            return client.user
        raise RuntimeError("Provided --token is invalid or expired.")

    if not args.email:
        portal = read_portal_session(client.base_url)
        if portal and portal.get("access_token") and not portal.get("signed_out"):
            if client.resume_token(portal["access_token"]):
                try:
                    keyring.set_password(client.keyring_service, "access_token", portal["access_token"])
                except Exception:
                    pass
                client._rejected_portal_token = None
                client._auth_wait_logged = False
                log.info(
                    "Authenticated via active portal session (%s, user_id=%s).",
                    (client.user or {}).get("email"),
                    (client.user or {}).get("id"),
                )
                return client.user
            client._rejected_portal_token = portal["access_token"]
            log.warning("AUTH_REQUIRED: Cached portal token expired or invalid; clearing active credential.")

        if client.resume_token(None):
            client._auth_wait_logged = False
            log.info(
                "Authenticated via existing FastAPI JWT session (%s, user_id=%s).",
                (client.user or {}).get("email"),
                (client.user or {}).get("id"),
            )
            return client.user

    identifier = args.email or os.environ.get("AGENT_IDENTIFIER", "").strip()
    password = args.password or os.environ.get("AGENT_PASSWORD", "").strip()

    if not identifier:
        if not sys.stdin or not sys.stdin.isatty():
            if getattr(args, "once", False):
                raise RuntimeError("AUTH_REQUIRED: No cached JWT token and no --email/--password supplied for --once mode.")
            client.access_token = None
            client.user = None
            client._auth_wait_logged = True
            log.info("AUTH_REQUIRED: Waiting for Electron/portal authentication handoff.")
            return None
        identifier = input("Employee email or code: ").strip()
    if not password:
        if not sys.stdin or not sys.stdin.isatty():
            raise RuntimeError("Password required in non-interactive mode via --password or AGENT_PASSWORD.")
        password = getpass.getpass("Password: ")

    user = client.sign_in(identifier, password)
    client._auth_wait_logged = False
    log.info("Signed in as %s (%s).", user.get("full_name"), user.get("role"))
    return user


def main():
    if sys.platform != "win32":
        sys.exit("This desktop monitoring agent supports Windows only.")

    parser = argparse.ArgumentParser(description="Time Doctor Windows Monitoring Agent")
    parser.add_argument("--api-url", default=None, help="FastAPI base URL (default from .env or http://127.0.0.1:8001)")
    parser.add_argument("--email", default=None, help="Employee email or employee_code")
    parser.add_argument("--password", default=None, help="Employee password")
    parser.add_argument("--token", default=None, help="Existing FastAPI JWT access token")
    parser.add_argument("--once", action="store_true", help="Sample once, sync if working, and exit")
    args = parser.parse_args()

    load_env()
    base_url = (
        args.api_url
        or os.environ.get("API_BASE_URL")
        or os.environ.get("VITE_API_BASE_URL")
        or DEFAULT_API_BASE_URL
    ).strip()

    client = FastAPIAgentClient(base_url)
    log.info("FastAPI backend target: %s", client.base_url)
    authenticate_client(client, args)
    log.info("Windows Desktop Agent running (v%s). Ctrl+C to stop.", APP_VERSION)

    usage_batch: list[dict] = []
    explicit_cli_auth = bool(args.token or args.email)
    cached_settings_at = 0.0
    cached_settings = {
        "screenshot_interval_minutes": 5,
        "idle_threshold_minutes": 5,
        "app_tracking_enabled": True,
    }
    cached_tracking_enabled = True
    cached_account_active = is_user_approved_and_active(client.user)

    next_tick = time.monotonic()
    while True:
        try:
            if not explicit_cli_auth:
                sync_state = sync_portal_session_if_changed(client, usage_batch)
                if sync_state == "switched":
                    cached_settings_at = 0.0
                    cached_account_active = is_user_approved_and_active(client.user)
                elif sync_state in ("signed_out", "auth_required") or not client.access_token:
                    if not getattr(client, "_auth_wait_logged", False):
                        client._auth_wait_logged = True
                        log.info("AUTH_REQUIRED: Waiting for Electron/portal authentication handoff.")
                    time.sleep(AUTH_WAIT_SECONDS)
                    next_tick = time.monotonic()
                    continue

            now_mono = time.monotonic()
            if now_mono - cached_settings_at >= SETTINGS_CACHE_SECONDS:
                me = client.get_me()
                client.user = me
                cached_account_active = is_user_approved_and_active(me)
                try:
                    settings_data = client.get_monitor_settings()
                    if isinstance(settings_data, dict):
                        cached_settings = {
                            **cached_settings,
                            **settings_data,
                        }
                        cached_tracking_enabled = bool(
                            cached_settings.get("app_tracking_enabled", True)
                        )
                        log.info(
                            "Monitor settings loaded (app_tracking=%s, screenshot_interval=%sm, idle_threshold=%sm).",
                            cached_tracking_enabled,
                            cached_settings.get("screenshot_interval_minutes", 5),
                            cached_settings.get("idle_threshold_minutes", 5),
                        )
                except requests.HTTPError as settings_exc:
                    sc = (
                        settings_exc.response.status_code
                        if settings_exc.response is not None
                        else None
                    )
                    if sc == 401:
                        raise
                    log.warning(
                        "Failed fetching /settings/monitor (HTTP %s); continuing with cached settings.",
                        sc,
                    )
                except requests.RequestException as settings_exc:
                    log.warning(
                        "Temporary network error fetching /settings/monitor (%s); using cached settings.",
                        settings_exc,
                    )
                cached_settings_at = now_mono

            if not cached_account_active:
                usage_batch.clear()
                log.info("Account not approved, suspended, or inactive - waiting for administrator reinstatement.")
            else:
                attendance = client.get_today_attendance()
                shift_id = (
                    attendance.get("id")
                    if attendance and attendance.get("status") == "working"
                    else None
                )
                if shift_id is None:
                    usage_batch.clear()
                    log.info(
                        "No shift in 'working' status for %s (%s) - idle/paused.",
                        (client.user or {}).get("email") or "unknown",
                        (client.user or {}).get("id") or "-",
                    )
                elif not cached_tracking_enabled:
                    flush_usage_batch(client, usage_batch)
                    log.info("App & website tracking disabled by admin setting.")
                else:
                    active_win = get_active_window_usage()
                    if active_win:
                        started_iso = datetime.now(IST).replace(microsecond=0).isoformat()
                        usage_batch.append(
                            {
                                "attendance_id": shift_id,
                                "app_name": active_win["app_name"],
                                "window_title": active_win["window_title"],
                                "domain": active_win["domain"],
                                "started_at": started_iso,
                                "duration_seconds": USAGE_SAMPLE_SECONDS,
                            }
                        )
                        if len(usage_batch) > MAX_BUFFERED_USAGE:
                            del usage_batch[: len(usage_batch) - MAX_BUFFERED_USAGE]
                        log.info(
                            "Sampled app=%s domain=%s (buffered=%d)",
                            active_win["app_name"],
                            active_win["domain"] or "-",
                            len(usage_batch),
                        )
                        if args.once or len(usage_batch) >= USAGE_BATCH_SIZE:
                            flush_usage_batch(client, usage_batch)
        except KeyboardInterrupt:
            try:
                flush_usage_batch(client, usage_batch)
            except Exception:
                pass
            raise
        except requests.HTTPError as exc:
            status_code = exc.response.status_code if exc.response is not None else None
            if status_code in (401, 403):
                revoke_agent_session(
                    client,
                    usage_batch,
                    f"Access denied or revoked (HTTP {status_code})",
                )
                cached_account_active = False
                cached_settings_at = 0.0
                if args.once:
                    raise
                if explicit_cli_auth:
                    authenticate_client(client, args)
                    cached_account_active = is_user_approved_and_active(client.user)
            else:
                log.warning("HTTP error syncing app usage: %s", exc)
        except Exception as exc:
            log.warning("App usage sync failed (buffered=%d): %s", len(usage_batch), exc)

        if args.once:
            break

        next_tick += USAGE_SAMPLE_SECONDS
        time.sleep(max(0.0, next_tick - time.monotonic()))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        log.info("Desktop Agent stopped.")
