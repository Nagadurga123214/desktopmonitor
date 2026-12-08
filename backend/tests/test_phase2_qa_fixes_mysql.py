"""Savepoint-isolated MySQL regression tests for Phase 2 QA fixes:
- QA-RBAC-02: Dynamic RBAC permission matrix enforcement (grant & revoke) + Super Admin preservation
- QA-ORG-01: Organization policy enforcement (manual adjustments, min password length, password rotation, session timeout)
- QA-SS-02: Team Lead screenshot view recorded in ScreenshotAccessLog
- QA-SS-03: Unified screenshot retention configuration across policy-stats, monitoring-status, and backup-retention
"""

import asyncio
import json
import sys
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from jose import jwt
from sqlalchemy import text
from sqlalchemy.orm import Session

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import settings
from app.database import engine
from app.deps import get_db
from app.main import app
from app.models import (
    AuditLog,
    Department,
    OrganizationSettings,
    Role,
    Screenshot,
    ScreenshotAccessLog,
    TimesheetAdjustment,
    User,
)
from app.security import ALGORITHM, create_access_token, hash_password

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
        "client": ("127.0.0.1", 50320),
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
    if "application/json" in ctype and raw:
        parsed = json.loads(raw.decode("utf-8"))
    elif ctype.startswith("image/"):
        parsed = raw
    else:
        parsed = raw.decode("utf-8", errors="replace")
    return status_code, resp_headers, parsed


class Phase2QAFixesMySQLTests(unittest.TestCase):
    def test_phase2_security_policy_and_screenshot_fixes(self):
        asyncio.run(self._run_suite())

    async def _run_suite(self):
        with engine.connect() as c:
            before_counts = {
                t: int(c.execute(text(f"SELECT COUNT(1) FROM `{t}`")).scalar() or 0)
                for t in ("users", "role_permissions", "organization_settings", "screenshots", "screenshot_access_logs", "timesheet_adjustments", "audit_logs")
            }

        conn = engine.connect()
        outer_tx = conn.begin()
        db = Session(bind=conn, join_transaction_mode="create_savepoint")
        orig_overrides = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = lambda: db

        try:
            now = datetime.now(IST).replace(tzinfo=None)
            dept_a = db.query(Department).filter(Department.name == "Engineering").first()
            d_a = dept_a.name if dept_a else "Engineering"

            def mk_user(role, tag, created_at=None, raw_pw="Pass@12345678"):
                u = User(
                    id=str(uuid.uuid4()),
                    employee_code=f"P2{tag}{uuid.uuid4().hex[:5].upper()}",
                    full_name=f"P2 {role} {tag}",
                    email=f"p2-{role}-{tag}-{uuid.uuid4().hex[:6]}@technomold.com",
                    role=role,
                    department=d_a,
                    department_id=dept_a.id if dept_a else None,
                    password_hash=hash_password(raw_pw),
                    must_change_password=False,
                    account_status="approved",
                    is_active=True,
                    created_at=created_at or now,
                    updated_at=now,
                )
                db.add(u)
                return u

            sa = mk_user("super_admin", "SA")
            adm = mk_user("admin", "ADM", raw_pw="AdminPass@12345")
            hr = mk_user("hr", "HR")
            tl = mk_user("team_lead", "TL")
            emp = mk_user("employee", "EMP", created_at=now - timedelta(days=45), raw_pw="OldEmpPass@123")
            db.commit()

            tok = {
                "sa": create_access_token({"sub": sa.id, "role": "super_admin"}),
                "adm": create_access_token({"sub": adm.id, "role": "admin"}),
                "hr": create_access_token({"sub": hr.id, "role": "hr"}),
                "tl": create_access_token({"sub": tl.id, "role": "team_lead"}),
                "emp": create_access_token({"sub": emp.id, "role": "employee"}),
            }

            # 1. QA-RBAC-02: Dynamic RBAC enforcement (grant & revoke)
            hr_role = db.query(Role).filter(Role.name == "hr").first()
            adm_role = db.query(Role).filter(Role.name == "admin").first()

            # Baseline: HR cannot access /admin/audit-logs or /admin/departments
            st, _, _ = await asgi_call("GET", "/admin/audit-logs", token=tok["hr"])
            self.assertEqual(st, 403)
            st, _, _ = await asgi_call("GET", "/admin/departments", token=tok["hr"])
            self.assertEqual(st, 403)

            # Grant audit.view to HR -> 200; revoke -> 403
            st, _, _ = await asgi_call("PUT", f"/admin/rbac/roles/{hr_role.id}/permissions", token=tok["adm"], json_body={"permissions": {"audit.view": True}})
            self.assertEqual(st, 200)
            st, _, _ = await asgi_call("GET", "/admin/audit-logs", token=tok["hr"])
            self.assertEqual(st, 200)

            st, _, _ = await asgi_call("PUT", f"/admin/rbac/roles/{hr_role.id}/permissions", token=tok["adm"], json_body={"permissions": {"audit.view": False}})
            self.assertEqual(st, 200)
            st, _, _ = await asgi_call("GET", "/admin/audit-logs", token=tok["hr"])
            self.assertEqual(st, 403)

            # Revoke departments.manage from Admin -> Admin gets 403, Super Admin retains 200
            st, _, _ = await asgi_call("PUT", f"/admin/rbac/roles/{adm_role.id}/permissions", token=tok["sa"], json_body={"permissions": {"departments.manage": False}})
            self.assertEqual(st, 200)
            st, _, _ = await asgi_call("GET", "/admin/departments", token=tok["adm"])
            self.assertEqual(st, 403)
            st, _, _ = await asgi_call("GET", "/admin/departments", token=tok["sa"])
            self.assertEqual(st, 200)
            # Restore departments.manage for admin
            st, _, _ = await asgi_call("PUT", f"/admin/rbac/roles/{adm_role.id}/permissions", token=tok["sa"], json_body={"permissions": {"departments.manage": True}})
            self.assertEqual(st, 200)

            # 2. QA-ORG-01: Organization Policy Enforcement
            # 2a. allow_manual_timesheet_adjustments=False blocks create and approve
            pending_adj = TimesheetAdjustment(
                id=str(uuid.uuid4()),
                user_id=emp.id,
                work_date=now.date(),
                adjustment_minutes=15,
                adjustment_type="add_work",
                reason="Pending pre-toggle",
                status="pending",
                requested_by=hr.id,
                created_at=now,
                updated_at=now,
            )
            db.add(pending_adj)
            db.commit()

            st, _, _ = await asgi_call("PUT", "/admin/organization-settings", token=tok["adm"], json_body={
                "organization_name": "Technomold IT SOLUTIONS PVT LTD",
                "timezone": "Asia/Kolkata",
                "work_week_days": ["mon", "tue", "wed", "thu", "fri"],
                "daily_work_hours_target": 8,
                "min_password_length": 12,
                "require_password_rotation_days": 30,
                "session_timeout_minutes": 30,
                "allow_manual_timesheet_adjustments": False,
            })
            self.assertEqual(st, 200)

            st, _, _ = await asgi_call("POST", "/admin/timesheets/adjustments", token=tok["hr"], json_body={
                "user_id": emp.id,
                "work_date": now.date().isoformat(),
                "adjustment_minutes": 15,
                "adjustment_type": "add_work",
                "reason": "Blocked by policy",
            })
            self.assertEqual(st, 403)
            st, _, _ = await asgi_call("POST", f"/admin/timesheets/adjustments/{pending_adj.id}/review", token=tok["hr"], json_body={"status": "approved"})
            self.assertEqual(st, 403)

            # Re-enable manual adjustments -> creation succeeds (201)
            st, _, _ = await asgi_call("PUT", "/admin/organization-settings", token=tok["adm"], json_body={
                "organization_name": "Technomold IT SOLUTIONS PVT LTD",
                "timezone": "Asia/Kolkata",
                "work_week_days": ["mon", "tue", "wed", "thu", "fri"],
                "daily_work_hours_target": 8,
                "min_password_length": 12,
                "require_password_rotation_days": 30,
                "session_timeout_minutes": 30,
                "allow_manual_timesheet_adjustments": True,
            })
            self.assertEqual(st, 200)
            st, _, _ = await asgi_call("POST", "/admin/timesheets/adjustments", token=tok["hr"], json_body={
                "user_id": emp.id,
                "work_date": now.date().isoformat(),
                "adjustment_minutes": 15,
                "adjustment_type": "add_work",
                "reason": "Allowed when enabled",
            })
            self.assertEqual(st, 201)

            # 2b. min_password_length=12 enforced on register, create, reset-password, change-password
            st, _, _ = await asgi_call("POST", "/users/register", json_body={"full_name": "Short Pw", "email": f"short-{uuid.uuid4().hex[:6]}@technomold.com", "password": "Short@1234"})
            self.assertEqual(st, 422)
            st, _, _ = await asgi_call("POST", "/users", token=tok["adm"], json_body={"full_name": "Short Admin Create", "email": f"short2-{uuid.uuid4().hex[:6]}@technomold.com", "role": "employee", "temporary_password": "Short@1234"})
            self.assertEqual(st, 422)
            st, _, _ = await asgi_call("POST", f"/users/{emp.id}/reset-password", token=tok["adm"], json_body={"new_temporary_password": "Short@1234"})
            self.assertEqual(st, 422)
            st, _, _ = await asgi_call("POST", "/auth/change-password", token=tok["emp"], json_body={"old_password": "OldEmpPass@123", "new_password": "Short@1234"})
            self.assertEqual(st, 422)

            # 2c. require_password_rotation_days=30 & session_timeout_minutes=30 on /auth/login + /auth/change-password
            st, _, login_res = await asgi_call("POST", "/auth/login", json_body={"identifier": emp.email, "password": "OldEmpPass@123"})
            self.assertEqual(st, 200)
            self.assertTrue(login_res["user"]["must_change_password"])
            claims = jwt.decode(login_res["access_token"], settings.JWT_SECRET, algorithms=[ALGORITHM])
            self.assertEqual(int(claims["exp"]) - int(claims["iat"]), 30 * 60)

            # Expired session per organization timeout (40 min old token vs 30 min policy -> 401)
            old_iat_ms = int((datetime.now(timezone.utc) - timedelta(minutes=40)).timestamp() * 1000)
            stale_sess_tok = create_access_token({"sub": emp.id, "role": "employee", "iat_ms": old_iat_ms})
            st, _, _ = await asgi_call("GET", "/auth/me", token=stale_sess_tok)
            self.assertEqual(st, 401)

            # Rotate password using valid >=12 char password -> clears must_change_password & logs password_changed
            st, _, _ = await asgi_call("POST", "/auth/change-password", token=login_res["access_token"], json_body={"old_password": "OldEmpPass@123", "new_password": "NewStrongPass@123"})
            self.assertEqual(st, 200)
            pw_log = db.query(AuditLog).filter(AuditLog.target_id == emp.id, AuditLog.action == "password_changed").first()
            self.assertIsNotNone(pw_log)

            st, _, login_after = await asgi_call("POST", "/auth/login", json_body={"identifier": emp.email, "password": "NewStrongPass@123"})
            self.assertEqual(st, 200)
            self.assertFalse(login_after["user"]["must_change_password"])

            # 3. QA-SS-02 & QA-SS-03: Team Lead screenshot access logging + unified retention config
            ss = Screenshot(
                id=str(uuid.uuid4()),
                employee_id=emp.id,
                file_path="mem/qa_dummy.jpg",
                captured_at=now,
                created_at=now,
            )
            db.add(ss)
            db.commit()

            with patch("app.services.screenshot_service.read_screenshot_bytes", return_value=(b"\xff\xd8\xff\xd9", "image/jpeg")):
                st, _, _ = await asgi_call("GET", f"/screenshots/{ss.id}/image", token=tok["tl"])
                self.assertEqual(st, 200)
            tl_log = db.query(ScreenshotAccessLog).filter(ScreenshotAccessLog.screenshot_id == ss.id, ScreenshotAccessLog.accessed_by == tl.id).first()
            self.assertIsNotNone(tl_log)

            st, _, _ = await asgi_call("PUT", "/settings/monitor", token=tok["adm"], json_body={
                "current_password": "AdminPass@12345",
                "screenshot_interval_minutes": 5,
                "idle_threshold_minutes": 5,
                "idle_approval_required": True,
                "idle_approvers": "both",
                "stage1_alert_minutes": 5,
                "stage2_alert_minutes": 15,
                "stage2_notify_employee": False,
                "stage2_cc_manager": True,
                "stage2_cc_hr": True,
                "stage2_cc_admin": True,
                "app_tracking_enabled": True,
                "blur_screenshots": False,
                "screenshot_retention_days": 45,
                "screenshots_enabled": True,
            })
            self.assertEqual(st, 200)

            _, _, pol_stats = await asgi_call("GET", "/admin/screenshots/policy-stats", token=tok["adm"])
            _, _, mon_stat = await asgi_call("GET", "/reports/monitoring-status", token=tok["adm"])
            _, _, sa_br = await asgi_call("GET", "/super-admin/backup-retention", token=tok["sa"])
            self.assertEqual(pol_stats["retention_days"], 45)
            self.assertEqual(mon_stat["screenshot_retention_days"], 45)
            self.assertEqual(sa_br["monitor_policy"]["screenshot_retention_days"], 45)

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
