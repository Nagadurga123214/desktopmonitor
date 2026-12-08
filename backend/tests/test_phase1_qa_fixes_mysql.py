"""Savepoint-isolated MySQL regression tests for Phase 1 QA fixes:
- QA-SEC-01: Cross-department alert remediation isolation for Team Lead
- QA-RPT-01: Daily Activity Report multi-shift & overnight aggregation
- QA-IDLE-03: Idle approval access respecting monitor_settings.idle_approvers (manager/hr/both)
"""

import asyncio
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
from app.models import (
    AttendanceRecord,
    Department,
    IdleApproval,
    IdleSession,
    MonitorSettings,
    SystemAlert,
    SystemAlertRemediation,
    User,
)
from app.security import create_access_token, hash_password

IST = timezone(timedelta(hours=5, minutes=30))


async def asgi_call(method: str, path: str, token: str | None = None, json_body: dict | None = None):
    body_bytes = b""
    headers = []
    if json_body is not None:
        body_bytes = json.dumps(json_body).encode("utf-8")
        headers.append((b"content-type", b"application/json"))
    if token:
        headers.append((b"authorization", f"Bearer {token}".encode("utf-8")))

    raw_path, qs = (path.split("?", 1) + [""])[:2]
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method.upper(),
        "scheme": "http",
        "path": raw_path,
        "raw_path": raw_path.encode("utf-8"),
        "query_string": qs.encode("utf-8"),
        "headers": headers,
        "client": ("127.0.0.1", 50310),
        "server": ("127.0.0.1", 8001),
    }
    sent = False
    status_code = None
    resp_headers = {}
    chunks = []

    async def receive():
        nonlocal sent
        if not sent:
            sent = True
            return {"type": "http.request", "body": body_bytes, "more_body": False}
        return {"type": "http.disconnect"}

    async def send(msg):
        nonlocal status_code, resp_headers
        if msg["type"] == "http.response.start":
            status_code = msg["status"]
            resp_headers = {k.decode("latin1").lower(): v.decode("latin1") for k, v in msg.get("headers", [])}
        elif msg["type"] == "http.response.body":
            chunks.append(msg.get("body", b""))

    await app(scope, receive, send)
    raw = b"".join(chunks)
    ctype = resp_headers.get("content-type", "")
    parsed = json.loads(raw.decode("utf-8")) if ("application/json" in ctype and raw) else raw.decode("utf-8", errors="replace")
    return status_code, resp_headers, parsed


class Phase1QAFixesMySQLTests(unittest.TestCase):
    def test_phase1_critical_fixes_savepoint_isolated(self):
        asyncio.run(self._run_suite())

    async def _run_suite(self):
        with engine.connect() as c:
            before_counts = {
                t: int(c.execute(text(f"SELECT COUNT(1) FROM `{t}`")).scalar() or 0)
                for t in ("users", "attendance_records", "idle_sessions", "idle_approvals", "system_alerts", "system_alert_remediations")
            }

        conn = engine.connect()
        outer_tx = conn.begin()
        db = Session(bind=conn, join_transaction_mode="create_savepoint")
        orig_overrides = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = lambda: db

        try:
            now = datetime.now(IST).replace(tzinfo=None)
            today = now.date()
            dept_a = db.query(Department).filter(Department.name == "Engineering").first()
            dept_b = db.query(Department).filter(Department.name == "HR").first()
            d_a = dept_a.name if dept_a else "Engineering"
            d_b = dept_b.name if dept_b else "Human Resources"

            def mk_user(role, dept_name, dept_obj, tag):
                u = User(
                    id=str(uuid.uuid4()),
                    employee_code=f"P1{tag}{uuid.uuid4().hex[:5].upper()}",
                    full_name=f"P1 {role} {tag}",
                    email=f"p1-{role}-{tag}-{uuid.uuid4().hex[:6]}@technomold.com",
                    role=role,
                    department=dept_name,
                    department_id=dept_obj.id if dept_obj else None,
                    password_hash=hash_password("Pass@12345"),
                    must_change_password=False,
                    account_status="approved",
                    is_active=True,
                    created_at=now,
                    updated_at=now,
                )
                db.add(u)
                return u

            sa = mk_user("super_admin", d_a, dept_a, "SA")
            adm = mk_user("admin", d_a, dept_a, "ADM")
            hr = mk_user("hr", d_a, dept_a, "HR")
            mgr_a = mk_user("manager", d_a, dept_a, "MGRA")
            tl_a = mk_user("team_lead", d_a, dept_a, "TLA")
            emp_a = mk_user("employee", d_a, dept_a, "EMPA")
            emp_b = mk_user("employee", d_b, dept_b, "EMPB")
            db.flush()

            tok = {
                "sa": create_access_token({"sub": sa.id, "role": "super_admin"}),
                "adm": create_access_token({"sub": adm.id, "role": "admin"}),
                "hr": create_access_token({"sub": hr.id, "role": "hr"}),
                "mgr_a": create_access_token({"sub": mgr_a.id, "role": "manager"}),
                "tl_a": create_access_token({"sub": tl_a.id, "role": "team_lead"}),
                "emp_a": create_access_token({"sub": emp_a.id, "role": "employee"}),
                "emp_b": create_access_token({"sub": emp_b.id, "role": "employee"}),
            }

            # 1. QA-SEC-01: Cross-department alert remediation isolation
            def seed_alert_rem(target_user: User, tag: str):
                att = AttendanceRecord(
                    id=str(uuid.uuid4()),
                    user_id=target_user.id,
                    work_date=today,
                    status="working",
                    clock_in=now - timedelta(hours=2),
                    total_break_seconds=0,
                    breaks=[],
                    auto_closed=False,
                    created_at=now,
                    updated_at=now,
                )
                db.add(att)
                db.flush()
                idle_s = IdleSession(
                    id=str(uuid.uuid4()),
                    user_id=target_user.id,
                    attendance_id=att.id,
                    status="completed",
                    connectivity_state="online",
                    idle_start=now - timedelta(minutes=20),
                    idle_end=now - timedelta(minutes=5),
                    first_observed_at=now - timedelta(minutes=20),
                    last_heartbeat_at=now - timedelta(minutes=5),
                    untrusted_initial_client_idle_seconds=900,
                    accumulated_idle_seconds=900,
                    last_reported_os_idle_seconds=900,
                    unverified_gap_seconds=0,
                    channel_progress={},
                    client_metadata={},
                    created_at=now,
                    updated_at=now,
                )
                db.add(idle_s)
                db.flush()
                al = SystemAlert(
                    id=str(uuid.uuid4()),
                    idle_session_id=idle_s.id,
                    user_id=target_user.id,
                    level=3,
                    escalation_channel="admin",
                    recipient_id=adm.id,
                    recipient_role="admin",
                    recipient_tier="admin_fallback",
                    status="resolved",
                    delivery_status="delivered",
                    delivery_attempts=1,
                    alert_metadata={},
                    resolved_at=now,
                    resolved_by=adm.id,
                    resolution_reason=f"Resolved {tag}",
                    created_at=now,
                    updated_at=now,
                )
                db.add(al)
                db.flush()
                rem = SystemAlertRemediation(
                    id=str(uuid.uuid4()),
                    alert_id=al.id,
                    remediated_by=adm.id,
                    action="resolve",
                    previous_status="active",
                    new_status="resolved",
                    reason=f"Reason {tag}",
                    created_at=now,
                )
                db.add(rem)
                db.flush()
                return att, idle_s, al, rem

            att_a, idle_a, al_a, _ = seed_alert_rem(emp_a, "DEPT_A")
            att_b, idle_b, al_b, _ = seed_alert_rem(emp_b, "DEPT_B")

            st, _, tl_rems = await asgi_call("GET", "/idle/remediations?limit=50", token=tok["tl_a"])
            self.assertEqual(st, 200)
            tl_alert_ids = {r["alert_id"] for r in tl_rems["data"]}
            self.assertIn(al_a.id, tl_alert_ids)
            self.assertNotIn(al_b.id, tl_alert_ids)

            st, _, emp_rems = await asgi_call("GET", "/idle/remediations?limit=50", token=tok["emp_a"])
            self.assertEqual(st, 200)
            emp_alert_ids = {r["alert_id"] for r in emp_rems["data"]}
            self.assertIn(al_a.id, emp_alert_ids)
            self.assertNotIn(al_b.id, emp_alert_ids)

            st, _, adm_rems = await asgi_call("GET", "/idle/remediations?limit=50", token=tok["adm"])
            self.assertEqual(st, 200)
            adm_alert_ids = {r["alert_id"] for r in adm_rems["data"]}
            self.assertIn(al_a.id, adm_alert_ids)
            self.assertIn(al_b.id, adm_alert_ids)

            # 2. QA-RPT-01: Multi-shift & overnight aggregation in /reports/daily-activity
            # Replace emp_a shifts with 2 same-day completed shifts + 1 active shift (or overnight)
            att_a.status = "completed"
            att_a.clock_in = now - timedelta(hours=6)
            att_a.clock_out = now - timedelta(hours=4)
            att_a.total_work_seconds = 6600
            att_a.total_break_seconds = 600
            shift2 = AttendanceRecord(
                id=str(uuid.uuid4()),
                user_id=emp_a.id,
                work_date=today,
                status="completed",
                clock_in=now - timedelta(hours=3),
                clock_out=now - timedelta(hours=1),
                total_work_seconds=6900,
                total_break_seconds=300,
                breaks=[],
                auto_closed=False,
                created_at=now,
                updated_at=now,
            )
            # Active overnight shift for emp_b started yesterday
            att_b.work_date = today - timedelta(days=1)
            att_b.clock_in = now - timedelta(hours=10)
            att_b.status = "working"
            att_b.total_work_seconds = None
            att_b.total_break_seconds = 0
            db.add(shift2)
            db.flush()

            st, _, rep_a = await asgi_call("GET", f"/reports/daily-activity?employee_id={emp_a.id}&date={today.isoformat()}", token=tok["hr"])
            self.assertEqual(st, 200)
            row_a = rep_a["data"][0]
            self.assertEqual(row_a["work_seconds"], 13500)
            self.assertEqual(row_a["break_seconds"], 900)
            self.assertEqual(row_a["shifts_count"], 2)

            # Active overnight shift visible on today's live report
            st, _, rep_b = await asgi_call("GET", f"/reports/daily-activity?employee_id={emp_b.id}&date={today.isoformat()}", token=tok["hr"])
            self.assertEqual(st, 200)
            row_b = rep_b["data"][0]
            self.assertEqual(row_b["attendance_status"], "working")
            self.assertGreaterEqual(row_b["work_seconds"], 35900)

            # 3. QA-IDLE-03: Idle approvals respect monitor_settings.idle_approvers (manager / hr / both)
            def mk_approval(target_user: User, idle_sess: IdleSession, att_rec: AttendanceRecord):
                ap = IdleApproval(
                    id=str(uuid.uuid4()),
                    idle_session_id=idle_sess.id,
                    user_id=target_user.id,
                    attendance_id=att_rec.id,
                    idle_start=now - timedelta(minutes=20),
                    idle_end=now - timedelta(minutes=5),
                    idle_duration_seconds=900,
                    required_approver_role="both",
                    status="pending",
                    created_at=now,
                    updated_at=now,
                )
                db.add(ap)
                db.flush()
                return ap

            ap_a1 = mk_approval(emp_a, idle_a, att_a)
            ap_b1 = mk_approval(emp_b, idle_b, att_b)
            ms = db.query(MonitorSettings).filter(MonitorSettings.id == 1).first()

            # Policy = "manager": Dept A manager allowed on ap_a1, denied on ap_b1; HR denied; Admin allowed
            ms.idle_approvers = "manager"
            db.commit()
            st, _, list_mgr = await asgi_call("GET", "/admin/idle-approvals", token=tok["mgr_a"])
            self.assertEqual(st, 200)
            mgr_ids = {x["id"] for x in list_mgr["data"]}
            self.assertIn(ap_a1.id, mgr_ids)
            self.assertNotIn(ap_b1.id, mgr_ids)

            st, _, _ = await asgi_call("GET", "/admin/idle-approvals", token=tok["hr"])
            self.assertEqual(st, 403)
            st, _, _ = await asgi_call("POST", f"/admin/idle-approvals/{ap_b1.id}/approve", token=tok["mgr_a"], json_body={"justification": "Out of dept"})
            self.assertEqual(st, 403)
            st, _, _ = await asgi_call("POST", f"/admin/idle-approvals/{ap_a1.id}/approve", token=tok["hr"], json_body={"justification": "HR blocked"})
            self.assertEqual(st, 403)
            st, _, _ = await asgi_call("POST", f"/admin/idle-approvals/{ap_a1.id}/approve", token=tok["mgr_a"], json_body={"justification": "Manager approved"})
            self.assertEqual(st, 200)

            # Policy = "hr": HR allowed to reject ap_b1; Manager denied
            ms.idle_approvers = "hr"
            db.commit()
            st, _, _ = await asgi_call("GET", "/admin/idle-approvals", token=tok["mgr_a"])
            self.assertEqual(st, 403)
            st, _, _ = await asgi_call("GET", "/admin/idle-approvals", token=tok["hr"])
            self.assertEqual(st, 200)
            st, _, _ = await asgi_call("POST", f"/admin/idle-approvals/{ap_b1.id}/reject", token=tok["hr"], json_body={"justification": "Unjustified absence"})
            self.assertEqual(st, 200)

            # Policy = "both": Manager (dept-scoped), HR, Admin, Super Admin all allowed; Employee/Team Lead denied
            idle_a2 = IdleSession(
                id=str(uuid.uuid4()),
                user_id=emp_a.id,
                attendance_id=att_a.id,
                status="completed",
                connectivity_state="online",
                idle_start=now - timedelta(minutes=25),
                idle_end=now - timedelta(minutes=10),
                first_observed_at=now - timedelta(minutes=25),
                last_heartbeat_at=now - timedelta(minutes=10),
                untrusted_initial_client_idle_seconds=900,
                accumulated_idle_seconds=900,
                last_reported_os_idle_seconds=900,
                unverified_gap_seconds=0,
                channel_progress={},
                client_metadata={},
                created_at=now,
                updated_at=now,
            )
            idle_b2 = IdleSession(
                id=str(uuid.uuid4()),
                user_id=emp_b.id,
                attendance_id=att_b.id,
                status="completed",
                connectivity_state="online",
                idle_start=now - timedelta(minutes=25),
                idle_end=now - timedelta(minutes=10),
                first_observed_at=now - timedelta(minutes=25),
                last_heartbeat_at=now - timedelta(minutes=10),
                untrusted_initial_client_idle_seconds=900,
                accumulated_idle_seconds=900,
                last_reported_os_idle_seconds=900,
                unverified_gap_seconds=0,
                channel_progress={},
                client_metadata={},
                created_at=now,
                updated_at=now,
            )
            db.add_all([idle_a2, idle_b2])
            db.flush()
            ap_a2 = mk_approval(emp_a, idle_a2, att_a)
            ap_b2 = mk_approval(emp_b, idle_b2, att_b)
            ms.idle_approvers = "both"
            db.commit()
            for denied_tok in (tok["emp_a"], tok["tl_a"]):
                st, _, _ = await asgi_call("GET", "/admin/idle-approvals", token=denied_tok)
                self.assertEqual(st, 403)
            st, _, _ = await asgi_call("POST", f"/admin/idle-approvals/{ap_a2.id}/approve", token=tok["mgr_a"], json_body={"justification": "Approved in both mode"})
            self.assertEqual(st, 200)
            st, _, _ = await asgi_call("POST", f"/admin/idle-approvals/{ap_b2.id}/approve", token=tok["sa"], json_body={"justification": "SA approved"})
            self.assertEqual(st, 200)

        finally:
            app.dependency_overrides = orig_overrides
            db.close()
            outer_tx.rollback()
            conn.close()

        with engine.connect() as c:
            after_counts = {
                t: int(c.execute(text(f"SELECT COUNT(1) FROM `{t}`")).scalar() or 0)
                for t in before_counts
            }
        self.assertEqual(before_counts, after_counts)


if __name__ == "__main__":
    unittest.main()
