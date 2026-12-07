"""Regression tests for Desktop Agent /attendance/today response handling and safe logging."""

import importlib.util
import io
import json
import logging
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

REPO_ROOT = Path(__file__).resolve().parent.parent
AGENT_COPIES = [
    REPO_ROOT / "desktop-agent" / "agent.py",
    REPO_ROOT / "desktop-agent" / "agent_dist_reference.py",
    REPO_ROOT / "frontend" / "public" / "desktop_agent" / "agent.py",
]


def _load_agent_module(path: Path, suffix: str):
    spec = importlib.util.spec_from_file_location(f"agent_mod_{suffix}", str(path))
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    with patch.object(logging, "FileHandler", return_value=logging.NullHandler()):
        spec.loader.exec_module(mod)
    return mod


class DesktopAgentAttendanceTests(unittest.TestCase):
    def test_all_three_agent_copies_match_byte_for_byte(self):
        contents = [p.read_bytes() for p in AGENT_COPIES]
        self.assertEqual(contents[0], contents[1])
        self.assertEqual(contents[0], contents[2])

    def test_flat_working_response_unwrapped_and_logged_safely(self):
        for idx, path in enumerate(AGENT_COPIES):
            mod = _load_agent_module(path, f"flat_{idx}")
            client = mod.FastAPIAgentClient("http://127.0.0.1:8001")
            client.access_token = "super-secret-jwt-token-do-not-log"

            payload = {
                "id": "9d40a80f-a84f-4019-b854-d45b35a00c2d",
                "user_id": "bfedd120-377a-4c0f-b1da-84ef04a20758",
                "work_date": "2026-12-01",
                "status": "working",
                "clock_in": "2026-12-01T15:24:50.495000+05:30",
                "clock_out": None,
                "notes": "private internal note",
            }
            resp = Mock(status_code=200)
            resp.json.return_value = payload
            resp.raise_for_status.return_value = None

            buf = io.StringIO()
            handler = logging.StreamHandler(buf)
            mod.log.addHandler(handler)
            try:
                with patch.object(mod.requests, "get", return_value=resp) as mock_get:
                    att = client.get_today_attendance()
            finally:
                mod.log.removeHandler(handler)

            mock_get.assert_called_once()
            self.assertIsNotNone(att)
            self.assertEqual(att["id"], payload["id"])
            self.assertEqual(att["status"], "working")

            log_output = buf.getvalue()
            self.assertIn("HTTP 200", log_output)
            self.assertIn('"status": "working"', log_output)
            self.assertNotIn("super-secret-jwt-token-do-not-log", log_output)
            self.assertNotIn("private internal note", log_output)

    def test_break_completed_null_and_legacy_wrapped_responses(self):
        mod = _load_agent_module(AGENT_COPIES[0], "variants")
        client = mod.FastAPIAgentClient("http://127.0.0.1:8001")

        # 1. Flat on_break -> returns dict with status != 'working'
        r_break = Mock(status_code=200)
        r_break.json.return_value = {
            "id": "shift-1",
            "user_id": "user-1",
            "work_date": "2026-12-01",
            "status": "on_break",
            "clock_in": "2026-12-01T09:00:00+05:30",
            "clock_out": None,
        }
        with patch.object(mod.requests, "get", return_value=r_break):
            att = client.get_today_attendance()
        self.assertEqual(att["status"], "on_break")

        # 2. Backend returns null (JSON None) -> returns None
        r_none = Mock(status_code=200)
        r_none.json.return_value = None
        with patch.object(mod.requests, "get", return_value=r_none):
            self.assertIsNone(client.get_today_attendance())

        # 3. Legacy wrapped {"data": {...}} -> still supported
        r_wrapped = Mock(status_code=200)
        r_wrapped.json.return_value = {
            "data": {
                "id": "shift-2",
                "user_id": "user-1",
                "work_date": "2026-12-01",
                "status": "working",
                "clock_in": "2026-12-01T15:00:00+05:30",
                "clock_out": None,
            }
        }
        with patch.object(mod.requests, "get", return_value=r_wrapped):
            att2 = client.get_today_attendance()
        self.assertEqual(att2["id"], "shift-2")
        self.assertEqual(att2["status"], "working")

        # 4. Legacy wrapped {"data": None} -> returns None
        r_wrapped_none = Mock(status_code=200)
        r_wrapped_none.json.return_value = {"data": None}
        with patch.object(mod.requests, "get", return_value=r_wrapped_none):
            self.assertIsNone(client.get_today_attendance())

    def test_diagnostic_logging_deduplicates_identical_polls(self):
        mod = _load_agent_module(AGENT_COPIES[0], "dedupe")
        client = mod.FastAPIAgentClient("http://127.0.0.1:8001")

        resp = Mock(status_code=200)
        resp.json.return_value = {
            "id": "shift-1",
            "user_id": "user-1",
            "work_date": "2026-12-01",
            "status": "working",
            "clock_in": "2026-12-01T09:00:00+05:30",
            "clock_out": None,
        }

        buf = io.StringIO()
        handler = logging.StreamHandler(buf)
        mod.log.addHandler(handler)
        try:
            with patch.object(mod.requests, "get", return_value=resp):
                client.get_today_attendance()
                client.get_today_attendance()
        finally:
            mod.log.removeHandler(handler)

        lines = [line for line in buf.getvalue().splitlines() if line.strip()]
        self.assertEqual(len(lines), 1)

    def test_portal_session_handoff_switches_users_and_handles_signout(self):
        mod = _load_agent_module(AGENT_COPIES[0], "portal_sync")
        client = mod.FastAPIAgentClient("http://127.0.0.1:8001")
        client.access_token = "old-token-user-a"
        client.user = {"id": "user-a", "email": "a@example.com"}

        with tempfile.TemporaryDirectory() as tmpdir:
            session_file = Path(tmpdir) / "agent_session.json"
            session_file.write_text(
                json.dumps(
                    {
                        "access_token": "new-token-user-b",
                        "api_base_url": "http://localhost:8001",
                        "signed_out": False,
                    }
                ),
                encoding="utf-8",
            )

            me_resp = Mock(status_code=200)
            me_resp.json.return_value = {
                "id": "user-b",
                "email": "b@example.com",
                "account_status": "approved",
                "is_active": True,
            }
            me_resp.raise_for_status.return_value = None

            post_resp = Mock(status_code=200, ok=True)
            post_resp.json.return_value = {"accepted_count": 1, "deduplicated_count": 0, "skipped": False}

            buffered = [{"attendance_id": "att-a", "app_name": "VS Code", "started_at": "2026-12-03T10:30:00+05:30", "duration_seconds": 30}]

            with (
                patch.object(mod, "PORTAL_SESSION_FILE", str(session_file)),
                patch.object(mod.requests, "get", return_value=me_resp),
                patch.object(mod.requests, "post", return_value=post_resp),
                patch.object(mod.keyring, "set_password"),
                patch.object(mod.keyring, "delete_password"),
            ):
                state = mod.sync_portal_session_if_changed(client, buffered)
                self.assertEqual(state, "switched")
                self.assertEqual(client.access_token, "new-token-user-b")
                self.assertEqual(client.user["id"], "user-b")
                self.assertEqual(buffered, [])

                # Sign out clears active session
                session_file.write_text(
                    json.dumps({"access_token": None, "signed_out": True}),
                    encoding="utf-8",
                )
                state2 = mod.sync_portal_session_if_changed(client, buffered)
                self.assertEqual(state2, "signed_out")
                self.assertIsNone(client.access_token)
                self.assertIsNone(client.user)

    def test_revoked_or_suspended_session_stops_and_clears_buffer(self):
        for idx, path in enumerate(AGENT_COPIES):
            mod = _load_agent_module(path, f"revoked_{idx}")
            client = mod.FastAPIAgentClient("http://127.0.0.1:8001")
            client.access_token = "suspended-jwt"
            client.user = {"id": "user-susp", "email": "susp@example.com"}
            buffered = [{"app_name": "VS Code", "started_at": "2026-12-03T10:00:00+05:30", "duration_seconds": 30}]

            with (
                patch.object(mod.keyring, "delete_password"),
            ):
                mod.revoke_agent_session(client, buffered, "HTTP 403 suspended")

            self.assertEqual(buffered, [])
            self.assertIsNone(client.access_token)
            self.assertIsNone(client.user)

            # post_usage_batch raises HTTPError on 403 so main loop traps suspension immediately
            import requests
            r403 = Mock(status_code=403, ok=False, text='{"detail":"Account suspended"}')
            r403.raise_for_status.side_effect = requests.HTTPError(response=r403)
            with patch.object(mod.requests, "post", return_value=r403):
                with self.assertRaises(requests.HTTPError):
                    client.post_usage_batch([{"app_name": "VS Code", "duration_seconds": 30}])

    def test_auth_required_startup_without_token_or_with_expired_token(self):
        mod = _load_agent_module(AGENT_COPIES[0], "auth_required")
        fake_args = Mock(token=None, email=None, password=None, once=False)

        with tempfile.TemporaryDirectory() as tmpdir:
            missing_session = Path(tmpdir) / "missing_session.json"
            client = mod.FastAPIAgentClient("http://127.0.0.1:8001")
            fake_stdin = Mock()
            fake_stdin.isatty.return_value = False

            buf = io.StringIO()
            handler = logging.StreamHandler(buf)
            mod.log.addHandler(handler)
            try:
                with (
                    patch.object(mod, "PORTAL_SESSION_FILE", str(missing_session)),
                    patch.object(mod.sys, "stdin", fake_stdin),
                    patch.object(mod.keyring, "get_password", return_value=None),
                    patch.dict(mod.os.environ, {}, clear=False),
                ):
                    mod.os.environ.pop("AGENT_IDENTIFIER", None)
                    mod.os.environ.pop("AGENT_PASSWORD", None)
                    user = mod.authenticate_client(client, fake_args)
            finally:
                mod.log.removeHandler(handler)

            self.assertIsNone(user)
            self.assertIsNone(client.access_token)
            self.assertIn("AUTH_REQUIRED", buf.getvalue())

            # Expired portal token should enter AUTH_REQUIRED wait cleanly without hammering /auth/me
            expired_session = Path(tmpdir) / "agent_session.json"
            expired_session.write_text(
                json.dumps(
                    {
                        "access_token": "expired-secret-jwt-value",
                        "api_base_url": "http://127.0.0.1:8001",
                        "signed_out": False,
                    }
                ),
                encoding="utf-8",
            )
            r401 = Mock(status_code=401)
            import requests
            r401.raise_for_status.side_effect = requests.HTTPError(response=r401)
            with (
                patch.object(mod, "PORTAL_SESSION_FILE", str(expired_session)),
                patch.object(mod.sys, "stdin", fake_stdin),
                patch.object(mod.keyring, "get_password", return_value=None),
                patch.object(mod.keyring, "delete_password"),
                patch.object(mod.requests, "get", return_value=r401) as mock_get,
            ):
                user2 = mod.authenticate_client(client, fake_args)
                self.assertIsNone(user2)
                self.assertEqual(client._rejected_portal_token, "expired-secret-jwt-value")
                state_retry = mod.sync_portal_session_if_changed(client, [])
                self.assertEqual(state_retry, "auth_required")
                # Only called once during initial resume attempt; skipped on identical rejected token
                self.assertEqual(mock_get.call_count, 1)

            # Re-login with fresh portal token recovers monitoring cleanly
            expired_session.write_text(
                json.dumps(
                    {
                        "access_token": "fresh-valid-jwt-value",
                        "api_base_url": "http://127.0.0.1:8001",
                        "signed_out": False,
                    }
                ),
                encoding="utf-8",
            )
            r200 = Mock(status_code=200)
            r200.json.return_value = {"id": "user-1", "email": "u1@example.com", "account_status": "approved", "is_active": True}
            r200.raise_for_status.return_value = None
            with (
                patch.object(mod, "PORTAL_SESSION_FILE", str(expired_session)),
                patch.object(mod.keyring, "set_password"),
                patch.object(mod.requests, "get", return_value=r200),
            ):
                state_ok = mod.sync_portal_session_if_changed(client, [])
                self.assertEqual(state_ok, "switched")
                self.assertEqual(client.access_token, "fresh-valid-jwt-value")
                self.assertIsNone(client._rejected_portal_token)

            self.assertNotIn("expired-secret-jwt-value", buf.getvalue())
            self.assertNotIn("fresh-valid-jwt-value", buf.getvalue())


if __name__ == "__main__":
    unittest.main()
