"""Savepoint-isolated MySQL integration tests for Employee Suspension, Revocation, and Reactivation."""

import asyncio
import base64
import json
import sys
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.orm import Session

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import engine
from app.deps import get_db
from app.main import app
from app.models import AgentDevice, AppUsage, AttendanceRecord, AuditLog, Screenshot, User
from app.security import create_access_token, hash_password

IST = timezone(timedelta(hours=5, minutes=30))
TINY_PNG_B64 = (
    "data:image/png;base64,"
    + base64.b64encode(
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\nIDATx\x9cc`\x00\x00\x00"
        b"\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"
    ).decode("ascii")
)


async def asgi_call(method: str, path: str, token: str | None = None, json_body: dict | None = None):
    body_bytes = b""
    headers = []
    if json_body is not None:
        body_bytes = json.dumps(json_body).encode("utf-8")
        headers.append((b"content-type", b"application/json"))
    if token:
        headers.append((b"authorization", f"Bearer {token}".encode("utf-8")))

    query_string = b""
    raw_path = path
    if "?" in path:
        raw_path, qs = path.split("?", 1)
        query_string = qs.encode("utf-8")

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method.upper(),
        "scheme": "http",
        "path": raw_path,
        "raw_path": raw_path.encode("utf-8"),
        "query_string": query_string,
        "headers": headers,
        "client": ("127.0.0.1", 50300),
        "server": ("127.0.0.1", 8001),
    }

    sent_body = False
    response_status = None
    response_headers = {}
    response_chunks = []

    async def receive():
        nonlocal sent_body
        if not sent_body:
            sent_body = True
            return {"type": "http.request", "body": body_bytes, "more_body": False}
        return {"type": "http.disconnect"}

    async def send(message):
        nonlocal response_status, response_headers
        if message["type"] == "http.response.start":
            response_status = message["status"]
            response_headers = {
                k.decode("latin1").lower(): v.decode("latin1")
                for k, v in message.get("headers", [])
            }
        elif message["type"] == "http.response.body":
            response_chunks.append(message.get("body", b""))

    await app(scope, receive, send)
    raw = b"".join(response_chunks)
    ctype = response_headers.get("content-type", "")
    parsed = json.loads(raw.decode("utf-8")) if ("application/json" in ctype and raw) else raw.decode("utf-8", errors="replace")
    return response_status, parsed


class EmployeeSuspensionMySQLTests(unittest.TestCase):
    def test_suspension_validation_revocation_and_reactivation(self):
        asyncio.run(self._run_suite())

    async def _run_suite(self):
        with engine.connect() as c:
            users_before = int(c.execute(text("SELECT COUNT(1) FROM users")).scalar() or 0)
            att_before = int(c.execute(text("SELECT COUNT(1) FROM attendance_records")).scalar() or 0)
            usage_before = int(c.execute(text("SELECT COUNT(1) FROM app_usage")).scalar() or 0)
            shots_before = int(c.execute(text("SELECT COUNT(1) FROM screenshots")).scalar() or 0)

        conn = engine.connect()
        outer_tx = conn.begin()
        db = Session(bind=conn, join_transaction_mode="create_savepoint")
        original_overrides = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = lambda: db

        try:
                    now_ist = datetime.now(IST).replace(tzinfo=None, microsecond=0)
                    tag = uuid.uuid4().hex[:8]
                    pwd_raw = "SuspendTest@123"
                    pwd_hash = hash_password(pwd_raw)

                    admin_id = str(uuid.uuid4())
                    hr_id = str(uuid.uuid4())
                    tl_id = str(uuid.uuid4())
                    emp_id = str(uuid.uuid4())
                    emp_email = f"susp.emp.{tag}@example.com"

                    db.add_all(
                        [
                            User(
                                id=admin_id,
                                employee_code=f"SADM-{tag}",
                                full_name=f"Suspend Admin {tag}",
                                email=f"susp.admin.{tag}@example.com",
                                role="admin",
                                department="Administration",
                                password_hash=pwd_hash,
                                must_change_password=False,
                                account_status="approved",
                                is_active=True,
                                created_at=now_ist,
                                updated_at=now_ist,
                            ),
                            User(
                                id=hr_id,
                                employee_code=f"SHR-{tag}",
                                full_name=f"Suspend HR {tag}",
                                email=f"susp.hr.{tag}@example.com",
                                role="hr",
                                department="Human Resources",
                                password_hash=pwd_hash,
                                must_change_password=False,
                                account_status="approved",
                                is_active=True,
                                created_at=now_ist,
                                updated_at=now_ist,
                            ),
                            User(
                                id=tl_id,
                                employee_code=f"STL-{tag}",
                                full_name=f"Suspend TL {tag}",
                                email=f"susp.tl.{tag}@example.com",
                                role="team_lead",
                                department="Engineering",
                                password_hash=pwd_hash,
                                must_change_password=False,
                                account_status="approved",
                                is_active=True,
                                created_at=now_ist,
                                updated_at=now_ist,
                            ),
                            User(
                                id=emp_id,
                                employee_code=f"SEMP-{tag}",
                                full_name=f"Suspend Target {tag}",
                                email=emp_email,
                                role="employee",
                                department="Engineering",
                                password_hash=pwd_hash,
                                must_change_password=False,
                                account_status="approved",
                                is_active=True,
                                created_at=now_ist,
                                updated_at=now_ist,
                            ),
                        ]
                    )
                    db.flush()

                    # Seed open working shift (yesterday's overnight shift) + historical usage & screenshot + registered device
                    open_shift_id = str(uuid.uuid4())
                    db.add(
                        AttendanceRecord(
                            id=open_shift_id,
                            user_id=emp_id,
                            work_date=(now_ist - timedelta(days=1)).date(),
                            status="working",
                            clock_in=now_ist - timedelta(hours=10),
                            total_break_seconds=0,
                            breaks=[],
                            auto_closed=False,
                            created_at=now_ist - timedelta(hours=10),
                            updated_at=now_ist,
                        )
                    )
                    db.flush()
                    hist_usage_id = str(uuid.uuid4())
                    db.add(
                        AppUsage(
                            id=hist_usage_id,
                            user_id=emp_id,
                            attendance_id=open_shift_id,
                            app_name="VS Code",
                            window_title="work.py",
                            started_at=now_ist - timedelta(minutes=30),
                            duration_seconds=300,
                            created_at=now_ist - timedelta(minutes=30),
                        )
                    )
                    hist_shot_id = str(uuid.uuid4())
                    db.add(
                        Screenshot(
                            id=hist_shot_id,
                            employee_id=emp_id,
                            file_path=f"hist-{tag}/shot.png",
                            captured_at=now_ist - timedelta(minutes=20),
                            created_at=now_ist - timedelta(minutes=20),
                        )
                    )
                    dev_id = str(uuid.uuid4())
                    db.add(
                        AgentDevice(
                            id=dev_id,
                            user_id=emp_id,
                            device_id=f"win-{tag}",
                            device_name="EMP-WIN",
                            client_type="desktop_agent",
                            status="online",
                            is_revoked=False,
                            last_heartbeat_at=now_ist,
                            metadata_json={},
                            created_at=now_ist,
                            updated_at=now_ist,
                        )
                    )
                    db.flush()

                    admin_tok = create_access_token({"sub": admin_id, "role": "admin"})
                    hr_tok = create_access_token({"sub": hr_id, "role": "hr"})
                    tl_tok = create_access_token({"sub": tl_id, "role": "team_lead"})

                    # Employee logs in before suspension -> obtains session JWT `tok_before`
                    st, login_pre = await asgi_call("POST", "/auth/login", json_body={"identifier": emp_email, "password": pwd_raw})
                    self.assertEqual(st, 200)
                    tok_before = login_pre["access_token"]

                    # 1. Unauthorized roles (HR, Team Lead, Employee) receive 403 on suspend & reinstate
                    for bad_tok in (hr_tok, tl_tok, tok_before):
                        st, _ = await asgi_call("POST", f"/users/{emp_id}/suspend", bad_tok, {"reason": "Unauthorized attempt"})
                        self.assertEqual(st, 403)
                        st, _ = await asgi_call("POST", f"/users/{emp_id}/reinstate", bad_tok)
                        self.assertEqual(st, 403)

                    # 2. Validation checks: blank reason -> 422, past until -> 422
                    st, err_reason = await asgi_call("POST", f"/users/{emp_id}/suspend", admin_tok, {"reason": "  "})
                    self.assertEqual(st, 422)
                    self.assertIn("reason", json.dumps(err_reason).lower())

                    past_until = (now_ist - timedelta(hours=2)).replace(tzinfo=IST).isoformat()
                    st, err_past = await asgi_call("POST", f"/users/{emp_id}/suspend", admin_tok, {"reason": "Valid reason", "until": past_until})
                    self.assertEqual(st, 422)
                    self.assertIn("future", json.dumps(err_past).lower())

                    # 3. Indefinite suspension succeeds & revokes access immediately
                    st, susp_res = await asgi_call("POST", f"/users/{emp_id}/suspend", admin_tok, {"reason": "Security policy audit", "until": None})
                    self.assertEqual(st, 200)
                    self.assertEqual(susp_res["account_status"], "suspended")
                    self.assertFalse(susp_res["is_active"])
                    self.assertEqual(susp_res["suspended_by"], admin_id)
                    self.assertIsNone(susp_res["suspended_until"])

                    # Open shift closed cleanly + Device revoked + Audit log created
                    closed_shift = db.query(AttendanceRecord).filter(AttendanceRecord.id == open_shift_id).first()
                    self.assertEqual(closed_shift.status, "completed")
                    self.assertEqual(closed_shift.close_type, "suspended")

                    rev_dev = db.query(AgentDevice).filter(AgentDevice.id == dev_id).first()
                    self.assertTrue(rev_dev.is_revoked)
                    self.assertEqual(rev_dev.status, "revoked")

                    susp_audit = db.query(AuditLog).filter(AuditLog.target_id == emp_id, AuditLog.action == "user_suspended").first()
                    self.assertIsNotNone(susp_audit)
                    self.assertEqual(susp_audit.actor_id, admin_id)

                    # Historical records untouched
                    self.assertIsNotNone(db.query(AppUsage).filter(AppUsage.id == hist_usage_id).first())
                    self.assertIsNotNone(db.query(Screenshot).filter(Screenshot.id == hist_shot_id).first())

                    # Existing token & all protected endpoints rejected immediately (403)
                    st, _ = await asgi_call("GET", "/auth/me", tok_before)
                    self.assertEqual(st, 403)
                    st, _ = await asgi_call("GET", "/attendance/today", tok_before)
                    self.assertEqual(st, 403)
                    st, _ = await asgi_call("POST", "/activities/batch", tok_before, {"items": [{"app_name": "Chrome", "started_at": now_ist.replace(tzinfo=IST).isoformat(), "duration_seconds": 30}]})
                    self.assertEqual(st, 403)
                    st, _ = await asgi_call("POST", "/activities/heartbeat", tok_before, {"device_id": f"win-{tag}", "device_name": "EMP-WIN", "client_type": "desktop_agent", "status": "online"})
                    self.assertEqual(st, 403)
                    st, _ = await asgi_call("POST", "/screenshots", tok_before, {"image_base64": TINY_PNG_B64})
                    self.assertEqual(st, 403)

                    # Login rejected while suspended (403)
                    st, _ = await asgi_call("POST", "/auth/login", json_body={"identifier": emp_email, "password": pwd_raw})
                    self.assertEqual(st, 403)

                    # 4. Reinstate restores access, but PRE-SUSPENSION token MUST STAY REVOKED (401)
                    st, rein_res = await asgi_call("POST", f"/users/{emp_id}/reinstate", admin_tok)
                    self.assertEqual(st, 200)
                    self.assertEqual(rein_res["account_status"], "approved")
                    self.assertTrue(rein_res["is_active"])

                    db.refresh(rev_dev)
                    self.assertFalse(rev_dev.is_revoked)

                    # Pre-suspension token still rejected -> 401!
                    st, _ = await asgi_call("GET", "/auth/me", tok_before)
                    self.assertEqual(st, 401)

                    # Fresh login works -> issues tok_after
                    st, login_post = await asgi_call("POST", "/auth/login", json_body={"identifier": emp_email, "password": pwd_raw})
                    self.assertEqual(st, 200)
                    tok_after = login_post["access_token"]

                    # Start new shift & verify stale pre-suspension telemetry is REJECTED (409), while fresh sample succeeds (200)
                    st, new_shift_res = await asgi_call("POST", "/attendance/action", tok_after, {"action": "start_work"})
                    self.assertEqual(st, 200)

                    pre_susp_ts = (now_ist - timedelta(minutes=10)).replace(tzinfo=IST).isoformat()
                    st, _ = await asgi_call("POST", "/activities/batch", tok_after, {
                        "items": [{"app_name": "Chrome", "domain": "example.com", "started_at": pre_susp_ts, "duration_seconds": 30}]
                    })
                    self.assertEqual(st, 409)

                    fresh_ts = (datetime.now(IST) + timedelta(seconds=2)).isoformat()
                    st, batch_ok = await asgi_call("POST", "/activities/batch", tok_after, {
                        "items": [{"app_name": "VS Code", "started_at": fresh_ts, "duration_seconds": 30}]
                    })
                    self.assertEqual(st, 200)
                    self.assertEqual(batch_ok["accepted_count"], 1)

                    # 5. Scheduled suspension blocks until elapsed, then auto-restores on login after expiry
                    fut_until = (datetime.now(IST) + timedelta(hours=3)).isoformat()
                    st, sched_res = await asgi_call("POST", f"/users/{emp_id}/suspend", admin_tok, {"reason": "Scheduled leave", "until": fut_until})
                    self.assertEqual(st, 200)
                    self.assertIsNotNone(sched_res["suspended_until"])

                    st, _ = await asgi_call("POST", "/auth/login", json_body={"identifier": emp_email, "password": pwd_raw})
                    self.assertEqual(st, 403)

                    # Simulate scheduled expiry passing
                    emp_row = db.query(User).filter(User.id == emp_id).first()
                    emp_row.suspended_until = datetime.now(IST).replace(tzinfo=None) - timedelta(minutes=1)
                    db.flush()

                    st, expired_login = await asgi_call("POST", "/auth/login", json_body={"identifier": emp_email, "password": pwd_raw})
                    self.assertEqual(st, 200)
                    self.assertEqual(expired_login["user"]["account_status"], "approved")
                    self.assertTrue(expired_login["user"]["is_active"])

        finally:
            app.dependency_overrides = original_overrides
            db.close()
            outer_tx.rollback()
            conn.close()

        with engine.connect() as c:
            self.assertEqual(int(c.execute(text("SELECT COUNT(1) FROM users")).scalar() or 0), users_before)
            self.assertEqual(int(c.execute(text("SELECT COUNT(1) FROM attendance_records")).scalar() or 0), att_before)
            self.assertEqual(int(c.execute(text("SELECT COUNT(1) FROM app_usage")).scalar() or 0), usage_before)
            self.assertEqual(int(c.execute(text("SELECT COUNT(1) FROM screenshots")).scalar() or 0), shots_before)


if __name__ == "__main__":
    unittest.main()
