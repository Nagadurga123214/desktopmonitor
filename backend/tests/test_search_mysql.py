"""Savepoint-isolated MySQL integration & RBAC tests for Global Search (GET /search)."""

import asyncio
import json
import sys
import unittest
import uuid
from datetime import date, datetime, timedelta, timezone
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
    AppUsage,
    AttendanceRecheckinRequest,
    AttendanceRecord,
    AuditLog,
    Department,
    IdleApproval,
    IdleSession,
    Screenshot,
    Team,
    Timesheet,
    TimesheetAdjustment,
    User,
)
from app.security import create_access_token, hash_password

IST = timezone(timedelta(hours=5, minutes=30))


async def asgi_call(method: str, path: str, token: str | None = None):
    headers = []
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
        "client": ("127.0.0.1", 50200),
        "server": ("127.0.0.1", 8001),
    }

    response_status = None
    response_headers = {}
    response_chunks = []

    async def receive():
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


class GlobalSearchMySQLTests(unittest.TestCase):
    def test_global_search_mysql_and_rbac(self):
        asyncio.run(self._run_suite())

    async def _run_suite(self):
        with engine.connect() as c:
            users_before = int(c.execute(text("SELECT COUNT(1) FROM users")).scalar() or 0)
            att_before = int(c.execute(text("SELECT COUNT(1) FROM attendance_records")).scalar() or 0)
            usage_before = int(c.execute(text("SELECT COUNT(1) FROM app_usage")).scalar() or 0)

        conn = engine.connect()
        outer_tx = conn.begin()
        db = Session(bind=conn, join_transaction_mode="create_savepoint")
        original_overrides = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = lambda: db

        try:
            now_ist = datetime.now(IST).replace(tzinfo=None, microsecond=0)
            today_d = now_ist.date()
            tag = uuid.uuid4().hex[:8]
            pwd_hash = hash_password("TestPass@123")

            dept_alpha_id = str(uuid.uuid4())
            dept_beta_id = str(uuid.uuid4())
            dept_alpha_name = f"SearchDeptAlpha_{tag}"
            dept_beta_name = f"SearchDeptBeta_{tag}"

            db.add_all(
                [
                    Department(
                        id=dept_alpha_id,
                        name=dept_alpha_name,
                        code=f"SDA-{tag[:4]}",
                        description="Search verification alpha dept",
                        is_active=True,
                        created_at=now_ist,
                        updated_at=now_ist,
                    ),
                    Department(
                        id=dept_beta_id,
                        name=dept_beta_name,
                        code=f"SDB-{tag[:4]}",
                        description="Search verification beta dept",
                        is_active=True,
                        created_at=now_ist,
                        updated_at=now_ist,
                    ),
                ]
            )
            db.flush()

            team_alpha_id = str(uuid.uuid4())
            db.add(
                Team(
                    id=team_alpha_id,
                    department_id=dept_alpha_id,
                    name=f"SearchTeamAlpha_{tag}",
                    description="Squad Alpha",
                    is_active=True,
                    created_at=now_ist,
                    updated_at=now_ist,
                )
            )
            db.flush()

            admin_id = str(uuid.uuid4())
            emp_alpha_id = str(uuid.uuid4())
            emp_beta_id = str(uuid.uuid4())
            tl_beta_id = str(uuid.uuid4())
            pending_id = str(uuid.uuid4())

            code_alpha = f"SRCH101-{tag}"
            code_beta = f"SRCH202-{tag}"
            code_pending = f"SRCHPND-{tag}"

            db.add_all(
                [
                    User(
                        id=admin_id,
                        employee_code=f"ADM-{tag}",
                        full_name=f"Search Admin {tag}",
                        email=f"search.admin.{tag}@example.com",
                        role="admin",
                        department=dept_alpha_name,
                        department_id=dept_alpha_id,
                        password_hash=pwd_hash,
                        must_change_password=False,
                        account_status="approved",
                        is_active=True,
                        created_at=now_ist,
                        updated_at=now_ist,
                    ),
                    User(
                        id=emp_alpha_id,
                        employee_code=code_alpha,
                        full_name=f"Alpha Person {tag}",
                        email=f"alpha.{tag}@example.com",
                        role="employee",
                        department=dept_alpha_name,
                        department_id=dept_alpha_id,
                        team_id=team_alpha_id,
                        designation="Backend Engineer",
                        password_hash=pwd_hash,
                        must_change_password=False,
                        account_status="approved",
                        is_active=True,
                        created_at=now_ist,
                        updated_at=now_ist,
                    ),
                    User(
                        id=emp_beta_id,
                        employee_code=code_beta,
                        full_name=f"Beta Person {tag}",
                        email=f"beta.{tag}@example.com",
                        role="employee",
                        department=dept_beta_name,
                        department_id=dept_beta_id,
                        designation="QA Analyst",
                        password_hash=pwd_hash,
                        must_change_password=False,
                        account_status="approved",
                        is_active=True,
                        created_at=now_ist,
                        updated_at=now_ist,
                    ),
                    User(
                        id=tl_beta_id,
                        employee_code=f"TLB-{tag}",
                        full_name=f"Beta Lead {tag}",
                        email=f"tl.beta.{tag}@example.com",
                        role="team_lead",
                        department=dept_beta_name,
                        department_id=dept_beta_id,
                        password_hash=pwd_hash,
                        must_change_password=False,
                        account_status="approved",
                        is_active=True,
                        created_at=now_ist,
                        updated_at=now_ist,
                    ),
                    User(
                        id=pending_id,
                        employee_code=code_pending,
                        full_name=f"Pending Candidate {tag}",
                        email=f"pending.{tag}@example.com",
                        role="employee",
                        department=dept_alpha_name,
                        department_id=dept_alpha_id,
                        password_hash=pwd_hash,
                        must_change_password=True,
                        account_status="pending",
                        is_active=False,
                        created_at=now_ist,
                        updated_at=now_ist,
                    ),
                ]
            )
            db.flush()

            att_alpha_id = str(uuid.uuid4())
            att_beta_id = str(uuid.uuid4())
            db.add_all(
                [
                    AttendanceRecord(
                        id=att_alpha_id,
                        user_id=emp_alpha_id,
                        work_date=today_d,
                        status="working",
                        clock_in=now_ist - timedelta(hours=2),
                        total_break_seconds=0,
                        breaks=[],
                        auto_closed=False,
                        created_at=now_ist,
                        updated_at=now_ist,
                    ),
                    AttendanceRecord(
                        id=att_beta_id,
                        user_id=emp_beta_id,
                        work_date=today_d,
                        status="completed",
                        clock_in=now_ist - timedelta(hours=6),
                        clock_out=now_ist - timedelta(hours=1),
                        total_break_seconds=0,
                        total_work_seconds=18000,
                        breaks=[],
                        auto_closed=False,
                        created_at=now_ist,
                        updated_at=now_ist,
                    ),
                ]
            )
            db.flush()

            db.add(
                Timesheet(
                    id=str(uuid.uuid4()),
                    user_id=emp_alpha_id,
                    period_type="daily",
                    period_start=today_d,
                    period_end=today_d,
                    total_work_seconds=7200,
                    active_seconds=6800,
                    idle_seconds=400,
                    break_seconds=0,
                    status="submitted",
                    created_at=now_ist,
                    updated_at=now_ist,
                )
            )
            db.add(
                TimesheetAdjustment(
                    id=str(uuid.uuid4()),
                    user_id=emp_alpha_id,
                    work_date=today_d,
                    adjustment_minutes=30,
                    adjustment_type="add_work",
                    reason=f"Deploy window {tag}",
                    status="pending",
                    requested_by=admin_id,
                    created_at=now_ist,
                    updated_at=now_ist,
                )
            )

            idle_sess_id = str(uuid.uuid4())
            db.add(
                IdleSession(
                    id=idle_sess_id,
                    user_id=emp_alpha_id,
                    attendance_id=att_alpha_id,
                    status="closed",
                    connectivity_state="online",
                    idle_start=now_ist - timedelta(minutes=25),
                    idle_end=now_ist - timedelta(minutes=15),
                    first_observed_at=now_ist - timedelta(minutes=25),
                    last_heartbeat_at=now_ist - timedelta(minutes=15),
                    untrusted_initial_client_idle_seconds=0,
                    accumulated_idle_seconds=600,
                    last_reported_os_idle_seconds=600,
                    unverified_gap_seconds=0,
                    channel_progress={},
                    client_metadata={},
                    created_at=now_ist,
                    updated_at=now_ist,
                )
            )
            db.flush()

            db.add(
                IdleApproval(
                    id=str(uuid.uuid4()),
                    idle_session_id=idle_sess_id,
                    user_id=emp_alpha_id,
                    attendance_id=att_alpha_id,
                    idle_start=now_ist - timedelta(minutes=25),
                    idle_end=now_ist - timedelta(minutes=15),
                    idle_duration_seconds=600,
                    required_approver_role="admin",
                    status="pending",
                    justification=f"Sync review {tag}",
                    created_at=now_ist,
                    updated_at=now_ist,
                )
            )
            db.add(
                AttendanceRecheckinRequest(
                    id=str(uuid.uuid4()),
                    employee_id=emp_alpha_id,
                    attendance_id=att_alpha_id,
                    working_date=today_d,
                    previous_checkout_at=now_ist - timedelta(hours=1),
                    requested_at=now_ist,
                    status="pending",
                    created_at=now_ist,
                    updated_at=now_ist,
                )
            )
            db.add(
                Screenshot(
                    id=str(uuid.uuid4()),
                    employee_id=emp_alpha_id,
                    file_path=f"search-test-{tag}/shot.png",
                    captured_at=now_ist,
                    created_at=now_ist,
                )
            )
            db.add(
                AppUsage(
                    id=str(uuid.uuid4()),
                    user_id=emp_alpha_id,
                    attendance_id=att_alpha_id,
                    app_name="Google Chrome",
                    window_title=f"SearchSpec_{tag}",
                    domain=f"searchspec-{tag}.example.org",
                    started_at=now_ist - timedelta(minutes=5),
                    duration_seconds=300,
                    created_at=now_ist,
                )
            )
            db.add(
                AuditLog(
                    id=str(uuid.uuid4()),
                    actor_id=admin_id,
                    actor_email=f"search.admin.{tag}@example.com",
                    actor_role="admin",
                    action=f"search_audit_{tag}",
                    module="settings",
                    status="success",
                    details=f"Audited {tag}",
                    metadata_json={},
                    created_at=now_ist,
                )
            )
            db.flush()

            admin_token = create_access_token({"sub": admin_id, "role": "admin"})
            beta_token = create_access_token({"sub": emp_beta_id, "role": "employee"})
            tl_beta_token = create_access_token({"sub": tl_beta_id, "role": "team_lead"})

            # 1. Unauthenticated rejected
            st, _ = await asgi_call("GET", f"/search?q={code_alpha}")
            self.assertIn(st, (401, 403))

            # 2. Invalid category rejected cleanly
            st, _ = await asgi_call("GET", "/search?q=test&category=invalid_cat", token=admin_token)
            self.assertEqual(st, 422)

            # 3. Whitespace query returns empty
            st, body = await asgi_call("GET", "/search?q=%20%20", token=admin_token)
            self.assertEqual(st, 200)
            self.assertEqual(body["total"], 0)
            self.assertEqual(body["results"], [])

            # 4. Admin search by Employee Code finds employee, attendance, approvals, screenshots, usage
            st, body = await asgi_call("GET", f"/search?q={code_alpha}", token=admin_token)
            self.assertEqual(st, 200)
            cats = {g["category"] for g in body["categories"]}
            self.assertIn("employees", cats)
            self.assertIn("attendance", cats)
            self.assertIn("timesheets", cats)
            self.assertIn("approvals", cats)
            self.assertIn("screenshots", cats)
            self.assertIn("activities", cats)
            self.assertIn("usage", cats)
            emp_item = next(r for r in body["results"] if r["category"] == "employees")
            self.assertTrue(emp_item["route"].startswith("/admin/employees?search="))

            # 5. Admin search by Department name finds department + team
            st, body = await asgi_call("GET", f"/search?q={dept_alpha_name}", token=admin_token)
            self.assertEqual(st, 200)
            dept_items = [r for r in body["results"] if r["category"] == "departments"]
            self.assertGreaterEqual(len(dept_items), 2)
            self.assertTrue(any(r["route"].startswith("/admin/organization") for r in dept_items))

            # 6. Admin search finds Pending User Approval
            st, body = await asgi_call("GET", f"/search?q={code_pending}", token=admin_token)
            self.assertEqual(st, 200)
            app_items = [r for r in body["results"] if r["category"] == "approvals"]
            self.assertGreaterEqual(len(app_items), 1)
            self.assertTrue(any("/admin/users?tab=pending" in r["route"] for r in app_items))

            # 7. Admin search finds Web Usage domain
            st, body = await asgi_call("GET", f"/search?q=searchspec-{tag}.example.org", token=admin_token)
            self.assertEqual(st, 200)
            self.assertTrue(any(r["category"] == "usage" and r["route"].startswith("/admin/usage") for r in body["results"]))

            # 8. Employee RBAC isolation: Beta employee MUST NOT see Alpha employee, Alpha dept, pending approvals, or Alpha usage
            for forbidden_q in (code_alpha, dept_alpha_name, code_pending, f"searchspec-{tag}.example.org", f"search_audit_{tag}"):
                st, body = await asgi_call("GET", f"/search?q={forbidden_q}", token=beta_token)
                self.assertEqual(st, 200)
                self.assertEqual(body["total"], 0, f"Employee saw forbidden results for {forbidden_q}: {body}")

            # Employee searching self returns only authorized self routes (/profile, /attendance)
            st, body = await asgi_call("GET", f"/search?q={code_beta}", token=beta_token)
            self.assertEqual(st, 200)
            self.assertGreaterEqual(body["total"], 2)
            self.assertTrue(all(not r["route"].startswith("/admin") and not r["route"].startswith("/screenshots") for r in body["results"]))

            # 9. Team Lead Beta RBAC isolation: cannot see Alpha employee, can see Beta dept employee
            st, body = await asgi_call("GET", f"/search?q={code_alpha}", token=tl_beta_token)
            self.assertEqual(st, 200)
            self.assertEqual(body["total"], 0)

            st, body = await asgi_call("GET", f"/search?q={code_beta}", token=tl_beta_token)
            self.assertEqual(st, 200)
            self.assertTrue(any(r["category"] == "employees" and r["route"].startswith("/team-attendance") for r in body["results"]))

            # 10. LIKE wildcard injection safety ('%_' should not return arbitrary records)
            st, body = await asgi_call("GET", "/search?q=%25_unlikely_wildcard_check_%25", token=admin_token)
            self.assertEqual(st, 200)
            self.assertEqual(body["total"], 0)

        finally:
            app.dependency_overrides = original_overrides
            db.close()
            outer_tx.rollback()
            conn.close()

        with engine.connect() as c:
            self.assertEqual(int(c.execute(text("SELECT COUNT(1) FROM users")).scalar() or 0), users_before)
            self.assertEqual(int(c.execute(text("SELECT COUNT(1) FROM attendance_records")).scalar() or 0), att_before)
            self.assertEqual(int(c.execute(text("SELECT COUNT(1) FROM app_usage")).scalar() or 0), usage_before)


if __name__ == "__main__":
    unittest.main()
