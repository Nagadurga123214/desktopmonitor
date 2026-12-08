"""Savepoint-isolated MySQL integration and RBAC tests for all TIME DOCTOR Admin Dashboard modules."""

import asyncio
import base64
import json
import sys
import tempfile
import unittest
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from sqlalchemy import text
from sqlalchemy.orm import Session

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import engine
from app.deps import get_db
from app.main import app
from app.models import AttendanceRecord, IdleApproval, IdleSession, Screenshot, User
from app.security import create_access_token, hash_password
from app.services import admin_ops_service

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
        "client": ("127.0.0.1", 50100),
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
    raw_bytes = b"".join(response_chunks)
    ctype = response_headers.get("content-type", "")
    if "application/json" in ctype:
        parsed = json.loads(raw_bytes.decode("utf-8")) if raw_bytes else None
    elif ctype.startswith("image/"):
        parsed = raw_bytes
    else:
        parsed = raw_bytes.decode("utf-8", errors="replace")
    return response_status, response_headers, parsed


class AdminModulesMySQLTests(unittest.TestCase):
    def test_all_admin_modules_mysql_and_rbac(self):
        asyncio.run(self._run_suite())

    async def _run_suite(self):
        with engine.connect() as c:
            users_before = int(c.execute(text("SELECT COUNT(1) FROM users")).scalar() or 0)
            att_before = int(c.execute(text("SELECT COUNT(1) FROM attendance_records")).scalar() or 0)

        conn = engine.connect()
        outer_tx = conn.begin()
        db = Session(bind=conn, join_transaction_mode="create_savepoint")
        original_overrides = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = lambda: db

        try:
            with tempfile.TemporaryDirectory() as tmpdir:
                tmp_path = Path(tmpdir)
                b_dir = tmp_path / "branding"
                p_dir = tmp_path / "prefs"
                s_dir = tmp_path / "screens"
                b_dir.mkdir(parents=True, exist_ok=True)
                p_dir.mkdir(parents=True, exist_ok=True)
                s_dir.mkdir(parents=True, exist_ok=True)

                with (
                    patch.object(admin_ops_service, "BRANDING_DIR", b_dir),
                    patch.object(admin_ops_service, "BRANDING_META_FILE", b_dir / "branding.json"),
                    patch.object(admin_ops_service, "PREFS_DIR", p_dir),
                ):
                    now = datetime.now(IST).replace(tzinfo=None, microsecond=0)
                    today_d = now.date()
                    pw_raw = "AdminSuite@123"
                    pw_hash = hash_password(pw_raw)

                    admin_id = str(uuid.uuid4())
                    emp_id = str(uuid.uuid4())
                    hr_id = str(uuid.uuid4())
                    admin_email = f"adm_suite_{uuid.uuid4().hex[:6]}@example.com"
                    emp_email = f"emp_suite_{uuid.uuid4().hex[:6]}@example.com"
                    hr_email = f"hr_suite_{uuid.uuid4().hex[:6]}@example.com"

                    for uid, code, name, email, role, dept in [
                        (admin_id, f"ADMS_{uuid.uuid4().hex[:4]}", "Suite Admin", admin_email, "admin", "Administration"),
                        (emp_id, f"EMPS_{uuid.uuid4().hex[:4]}", "Suite Employee", emp_email, "employee", "Engineering"),
                        (hr_id, f"HRS_{uuid.uuid4().hex[:4]}", "Suite HR", hr_email, "hr", "Human Resources"),
                    ]:
                        db.add(
                            User(
                                id=uid,
                                employee_code=code,
                                full_name=name,
                                email=email,
                                role=role,
                                department=dept,
                                password_hash=pw_hash,
                                must_change_password=False,
                                account_status="approved",
                                is_active=True,
                                created_at=now,
                                updated_at=now,
                            )
                        )
                    db.flush()

                    # Seed shift, idle session, idle approval & dummy screenshot row in savepoint
                    att_id = str(uuid.uuid4())
                    db.add(
                        AttendanceRecord(
                            id=att_id,
                            user_id=emp_id,
                            work_date=today_d,
                            status="working",
                            clock_in=now - timedelta(hours=2),
                            total_break_seconds=0,
                            breaks=[],
                            auto_closed=False,
                            created_at=now,
                            updated_at=now,
                        )
                    )
                    db.flush()
                    idle_id = str(uuid.uuid4())
                    db.add(
                        IdleSession(
                            id=idle_id,
                            user_id=emp_id,
                            attendance_id=att_id,
                            status="ended",
                            connectivity_state="online",
                            idle_start=now - timedelta(minutes=25),
                            idle_end=now - timedelta(minutes=15),
                            first_observed_at=now - timedelta(minutes=25),
                            last_heartbeat_at=now - timedelta(minutes=15),
                            untrusted_initial_client_idle_seconds=60,
                            accumulated_idle_seconds=600,
                            last_reported_os_idle_seconds=600,
                            unverified_gap_seconds=0,
                            channel_progress={},
                            client_metadata={},
                            created_at=now,
                            updated_at=now,
                        )
                    )
                    db.flush()
                    idle_app_id = str(uuid.uuid4())
                    db.add(
                        IdleApproval(
                            id=idle_app_id,
                            idle_session_id=idle_id,
                            user_id=emp_id,
                            attendance_id=att_id,
                            idle_start=now - timedelta(minutes=25),
                            idle_end=now - timedelta(minutes=15),
                            idle_duration_seconds=600,
                            required_approver_role="both",
                            status="pending",
                            created_at=now,
                            updated_at=now,
                        )
                    )
                    ss_id = str(uuid.uuid4())
                    db.add(
                        Screenshot(
                            id=ss_id,
                            employee_id=emp_id,
                            file_path=f"test/{ss_id}.jpg",
                            captured_at=now - timedelta(minutes=30),
                            created_at=now,
                        )
                    )
                    db.commit()

                    admin_tok = create_access_token({"sub": admin_id, "role": "admin"})
                    emp_tok = create_access_token({"sub": emp_id, "role": "employee"})
                    hr_tok = create_access_token({"sub": hr_id, "role": "hr"})

                    # 1. RBAC protection: Employee & HR cannot access Admin-only endpoints
                    for non_admin_tok in (emp_tok, hr_tok):
                        st, _, _ = await asgi_call("GET", "/admin/dashboard/overview", non_admin_tok)
                        self.assertEqual(st, 403)
                        st, _, _ = await asgi_call("GET", "/admin/rbac/matrix", non_admin_tok)
                        self.assertEqual(st, 403)
                        st, _, _ = await asgi_call("GET", "/admin/audit-logs", non_admin_tok)
                        self.assertEqual(st, 403)

                    # 2. Dashboard Overview (A)
                    st, _, ov = await asgi_call("GET", "/admin/dashboard/overview", admin_tok)
                    self.assertEqual(st, 200)
                    self.assertIn("kpis", ov)
                    self.assertGreaterEqual(ov["kpis"]["total_employees"], 3)
                    self.assertEqual(len(ov["weekly_attendance_trend"]), 7)
                    self.assertEqual(len(ov["monthly_attendance_trend"]), 30)

                    # 3. Departments & Teams + Dependency validation + Hierarchy (C)
                    st, _, dept = await asgi_call("POST", "/admin/departments", admin_tok, {"name": f"QA-{uuid.uuid4().hex[:4]}", "code": f"QA{uuid.uuid4().hex[:3]}", "head_user_id": admin_id})
                    self.assertEqual(st, 201)
                    dept_id = dept["id"]

                    st, _, team = await asgi_call("POST", "/admin/teams", admin_tok, {"department_id": dept_id, "name": "Automation Squad", "team_lead_id": admin_id})
                    self.assertEqual(st, 201)
                    team_id = team["id"]

                    # Cannot delete department with active team
                    st, _, _ = await asgi_call("DELETE", f"/admin/departments/{dept_id}", admin_tok)
                    self.assertEqual(st, 409)

                    st, _, hier = await asgi_call("GET", "/admin/org-hierarchy", admin_tok)
                    self.assertEqual(st, 200)
                    self.assertTrue(any(d["id"] == dept_id for d in hier["departments"]))

                    # 4. Employees paginated + bulk import + export without passwords (B)
                    st, _, emp_list = await asgi_call("GET", "/admin/employees?limit=10&offset=0", admin_tok)
                    self.assertEqual(st, 200)
                    self.assertIn("items", emp_list)
                    self.assertNotIn("password_hash", json.dumps(emp_list))

                    bulk_email = f"bulk_{uuid.uuid4().hex[:5]}@example.com"
                    st, _, bulk_res = await asgi_call("POST", "/admin/employees/bulk-import", admin_tok, {
                        "employees": [{"full_name": "Bulk User", "email": bulk_email, "department": dept["name"], "role": "employee"}]
                    })
                    self.assertEqual(st, 200)
                    self.assertEqual(bulk_res["created_count"], 1)

                    st, _, exp_csv = await asgi_call("GET", "/admin/employees/export", admin_tok)
                    self.assertEqual(st, 200)
                    self.assertIn("Employee Code,Full Name,Email", exp_csv)
                    self.assertNotIn("password_hash", exp_csv)

                    # 5. Shifts & Holidays (J)
                    st, _, sh = await asgi_call("POST", "/admin/shifts", admin_tok, {"name": f"Night-{uuid.uuid4().hex[:4]}", "start_time": "22:00", "end_time": "06:00", "is_overnight": True, "grace_minutes": 10})
                    self.assertEqual(st, 201)
                    shift_id = sh["id"]

                    st, _, hol = await asgi_call("POST", "/admin/holidays", admin_tok, {"name": "Founder Day", "holiday_date": (today_d + timedelta(days=20)).isoformat(), "holiday_type": "company"})
                    self.assertEqual(st, 201)

                    # Assign emp to team & shift
                    st, _, updated_emp = await asgi_call("PATCH", f"/users/{emp_id}", admin_tok, {"department_id": dept_id, "team_id": team_id, "shift_id": shift_id, "employment_status": "probation"})
                    self.assertEqual(st, 200)
                    self.assertEqual(updated_emp["team_id"], team_id)

                    # Clean dependency deletion check after reassigning both emp and bulk user
                    bulk_u = db.query(User).filter(User.email == bulk_email).first()
                    await asgi_call("PATCH", f"/users/{emp_id}", admin_tok, {"team_id": None, "department_id": None})
                    if bulk_u:
                        await asgi_call("PATCH", f"/users/{bulk_u.id}", admin_tok, {"department_id": None})
                    st, _, _ = await asgi_call("DELETE", f"/admin/teams/{team_id}", admin_tok)
                    self.assertEqual(st, 200)
                    st, _, _ = await asgi_call("DELETE", f"/admin/departments/{dept_id}", admin_tok)
                    self.assertEqual(st, 200)

                    # 6. Attendance Analytics (D)
                    st, _, att_an = await asgi_call("GET", f"/admin/attendance/analytics?start_date={today_d}&end_date={today_d}", admin_tok)
                    self.assertEqual(st, 200)
                    self.assertIn("summary", att_an)

                    # 7. Timesheets & Adjustments (E)
                    st, _, ts = await asgi_call("GET", f"/admin/timesheets?period_type=daily&date={today_d}", admin_tok)
                    self.assertEqual(st, 200)
                    st, _, ts_rev = await asgi_call("POST", "/admin/timesheets/review", admin_tok, {
                        "user_id": emp_id, "period_type": "daily", "period_start": today_d.isoformat(), "period_end": today_d.isoformat(), "status": "approved"
                    })
                    self.assertEqual(st, 200)
                    self.assertEqual(ts_rev["status"], "approved")

                    st, _, adj = await asgi_call("POST", "/admin/timesheets/adjustments", admin_tok, {
                        "user_id": emp_id, "work_date": today_d.isoformat(), "adjustment_minutes": 15, "adjustment_type": "add_work", "reason": "Verified offline standup"
                    })
                    self.assertEqual(st, 201)
                    st, _, adj_rev = await asgi_call("POST", f"/admin/timesheets/adjustments/{adj['id']}/review", admin_tok, {"status": "approved"})
                    self.assertEqual(st, 200)
                    self.assertEqual(adj_rev["status"], "approved")

                    # 8. Productivity Rules & Org Usage (F & G)
                    st, _, rule = await asgi_call("POST", "/admin/productivity/rules", admin_tok, {"pattern": "internal-wiki.local", "match_type": "domain", "category": "productive"})
                    self.assertEqual(st, 201)
                    st, _, prod = await asgi_call("GET", f"/admin/productivity?period_type=daily&date={today_d}", admin_tok)
                    self.assertEqual(st, 200)
                    self.assertIn("methodology", prod)
                    st, _, usage = await asgi_call("GET", f"/admin/usage/summary?start_date={today_d}&end_date={today_d}", admin_tok)
                    self.assertEqual(st, 200)

                    # 9. Screenshot Policies & Audited Deletion (H)
                    st, _, ss_stats = await asgi_call("GET", "/admin/screenshots/policy-stats", admin_tok)
                    self.assertEqual(st, 200)
                    st, _, ss_del = await asgi_call("DELETE", f"/admin/screenshots/{ss_id}?reason=Privacy+test+removal", admin_tok)
                    self.assertEqual(st, 200)
                    self.assertEqual(ss_del["id"], ss_id)

                    # 10. Idle Approvals (I)
                    st, _, idle_list = await asgi_call("GET", "/admin/idle-approvals?status=pending", admin_tok)
                    self.assertEqual(st, 200)
                    self.assertTrue(any(x["id"] == idle_app_id for x in idle_list["data"]))
                    st, _, idle_app = await asgi_call("POST", f"/admin/idle-approvals/{idle_app_id}/approve", admin_tok, {"justification": "Valid client meeting"})
                    self.assertEqual(st, 200)
                    self.assertEqual(idle_app["data"]["status"], "approved")

                    # 11. Org Settings, Branding Logo, Personal Dashboard Preferences (K + Customization)
                    st, _, org_upd = await asgi_call("PUT", "/admin/organization-settings", admin_tok, {
                        "organization_name": "Technomold HQ", "timezone": "Asia/Kolkata", "work_week_days": ["mon", "tue", "wed", "thu", "fri"],
                        "daily_work_hours_target": 8, "min_password_length": 8, "require_password_rotation_days": 90, "session_timeout_minutes": 480, "allow_manual_timesheet_adjustments": True
                    })
                    self.assertEqual(st, 200)
                    self.assertEqual(org_upd["organization_name"], "Technomold HQ")

                    st, _, brand_up = await asgi_call("POST", "/admin/branding/logo", admin_tok, {"image_base64": TINY_PNG_B64})
                    self.assertEqual(st, 200)
                    self.assertTrue(brand_up["has_custom_logo"])
                    st, _, pub_brand = await asgi_call("GET", "/auth/branding")
                    self.assertEqual(st, 200)
                    self.assertEqual(pub_brand["organization_name"], "Technomold HQ")

                    st, _, prefs_res = await asgi_call("PUT", "/auth/me/dashboard-preferences", admin_tok, {
                        "density": "compact", "auto_refresh_seconds": 30, "default_date_range": "week", "widgets": {"kpis": True, "agent_health": False}, "widget_order": ["kpis"]
                    })
                    self.assertEqual(st, 200)
                    self.assertEqual(prefs_res["density"], "compact")

                    # 12. RBAC Matrix & Self-Lockout Guard (L)
                    st, _, rbac = await asgi_call("GET", "/admin/rbac/matrix", admin_tok)
                    self.assertEqual(st, 200)
                    admin_role_row = next(r for r in rbac["roles"] if r["name"] == "admin")
                    st, _, _ = await asgi_call("PUT", f"/admin/rbac/roles/{admin_role_row['id']}/permissions", admin_tok, {"permissions": {"rbac.manage": False}})
                    self.assertEqual(st, 422)
                    hr_role_row = next(r for r in rbac["roles"] if r["name"] == "hr")
                    st, _, rbac2 = await asgi_call("PUT", f"/admin/rbac/roles/{hr_role_row['id']}/permissions", admin_tok, {"permissions": {"audit.view": True}})
                    self.assertEqual(st, 200)

                    # 13. Agent Devices Heartbeat & Revocation (M)
                    dev_uuid = f"win-{uuid.uuid4().hex[:8]}"
                    st, _, hb = await asgi_call("POST", "/activities/heartbeat", emp_tok, {
                        "device_id": dev_uuid, "device_name": "EMP-LAPTOP", "os_info": "Windows 11", "client_type": "desktop_agent", "agent_version": "1.0-fastapi", "status": "online"
                    })
                    self.assertEqual(st, 200)
                    st, _, devs = await asgi_call("GET", "/admin/devices", admin_tok)
                    self.assertEqual(st, 200)
                    st, _, _ = await asgi_call("POST", f"/admin/devices/{hb['device_id']}/revoke", admin_tok)
                    self.assertEqual(st, 200)
                    st, _, _ = await asgi_call("POST", "/activities/heartbeat", emp_tok, {
                        "device_id": dev_uuid, "device_name": "EMP-LAPTOP", "client_type": "desktop_agent", "status": "online"
                    })
                    self.assertEqual(st, 403)

                    # 14. Notifications & Broadcasts (O)
                    st, _, notif = await asgi_call("POST", "/admin/notifications", admin_tok, {
                        "title": "Holiday Notice", "message": "Office closed on Founder Day.", "category": "announcement", "priority": "high", "target_scope": "all"
                    })
                    self.assertEqual(st, 201)
                    st, _, my_notifs = await asgi_call("GET", "/notifications/me", emp_tok)
                    self.assertEqual(st, 200)
                    self.assertTrue(any(n["id"] == notif["id"] and not n["is_read"] for n in my_notifs["data"]))
                    st, _, _ = await asgi_call("POST", f"/notifications/{notif['id']}/read", emp_tok)
                    self.assertEqual(st, 200)

                    # 15. Unified Audit Logs (P)
                    st, _, audits = await asgi_call("GET", "/admin/audit-logs?limit=50", admin_tok)
                    self.assertEqual(st, 200)
                    self.assertGreater(audits["total"], 0)
                    st, _, audit_csv = await asgi_call("GET", "/admin/audit-logs/export", admin_tok)
                    self.assertEqual(st, 200)
                    self.assertIn("Timestamp (IST),Actor Email", audit_csv)

                    # Delete holiday cleanup test
                    st, _, _ = await asgi_call("DELETE", f"/admin/holidays/{hol['id']}", admin_tok)
                    self.assertEqual(st, 200)
        finally:
            app.dependency_overrides = original_overrides
            db.close()
            outer_tx.rollback()
            conn.close()

        # Verify zero residual changes in real MySQL
        with engine.connect() as c:
            users_after = int(c.execute(text("SELECT COUNT(1) FROM users")).scalar() or 0)
            att_after = int(c.execute(text("SELECT COUNT(1) FROM attendance_records")).scalar() or 0)
            self.assertEqual(users_before, users_after)
            self.assertEqual(att_before, att_after)


if __name__ == "__main__":
    unittest.main(verbosity=2)
