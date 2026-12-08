"""Savepoint-isolated MySQL regression tests for DEFECT-SS-POLICY-01, DEFECT-UI-01, and DEFECT-UI-02."""

import asyncio
import base64
import json
import sys
import time
import unittest
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import engine
from app.deps import get_db
from app.main import app
from app.models import (
    AttendanceRecord,
    AuditLog,
    MonitorSettings,
    OrganizationSettings,
    Permission,
    Role,
    RolePermission,
    Screenshot,
    User,
)
from app.security import create_access_token, hash_password
from app.services.r2_service import _safe_local_path

IST = timezone(timedelta(hours=5, minutes=30))
TINY_PNG_B64 = base64.b64encode(
    base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
    )
).decode("ascii")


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
    parsed = json.loads(raw.decode("utf-8")) if ("application/json" in ctype and raw) else raw.decode("utf-8", errors="replace")
    return status_code, resp_headers, parsed


class CriticalDefectsMySQLTests(unittest.TestCase):
    def test_critical_defects_savepoint_isolated(self):
        asyncio.run(self._run_suite())

    async def _run_suite(self):
        with engine.connect() as c:
            pre_ss_count = c.execute(text("SELECT COUNT(*) FROM screenshots")).scalar()
            pre_users_count = c.execute(text("SELECT COUNT(*) FROM users")).scalar()
            pre_audit_count = c.execute(text("SELECT COUNT(*) FROM audit_logs")).scalar()

        conn = engine.connect()
        outer = conn.begin()
        SessionSP = sessionmaker(bind=conn, autoflush=False, autocommit=False)
        sp = conn.begin_nested()
        db = SessionSP()

        def override_get_db():
            try:
                yield db
            finally:
                pass

        app.dependency_overrides[get_db] = override_get_db
        tag = uuid.uuid4().hex[:6]
        created_files = []

        def mk_user(role, dept="DeptAlpha", rpt_mgr=None, days_ago=0):
            u = User(
                id=str(uuid.uuid4()),
                full_name=f"CD {role} {tag}",
                employee_code=f"CD{uuid.uuid4().hex[:6].upper()}",
                email=f"cd.{role}.{uuid.uuid4().hex[:6]}@technomold.com",
                password_hash=hash_password("ValidPass#1234"),
                role=role,
                department=dept,
                reporting_manager_id=rpt_mgr,
                account_status="approved",
                is_active=True,
                must_change_password=False,
                created_at=datetime.now(IST).replace(tzinfo=None) - timedelta(days=days_ago),
            )
            db.add(u)
            db.flush()
            tok = create_access_token(
                data={"sub": u.id, "role": u.role, "iat_ms": int(time.time() * 1000) + 5000},
                expires_delta=timedelta(minutes=60),
            )
            return u, tok

        try:
            u_sa, t_sa = mk_user("super_admin", "Executive")
            u_adm, t_adm = mk_user("admin", "Administration")
            u_hr, t_hr = mk_user("hr", "Human Resources")
            u_mgr, t_mgr = mk_user("manager", "DeptAlpha")
            u_tl, t_tl = mk_user("team_lead", "DeptAlpha")
            u_emp_a, t_emp_a = mk_user("employee", "DeptAlpha", rpt_mgr=u_mgr.id)
            u_emp_b, t_emp_b = mk_user("employee", "DeptBeta")

            roles_by_name = {r.name: r.id for r in db.query(Role).all()}
            db.commit()

            # ------------------------------------------------------------------
            # 1. DEFECT-SS-POLICY-01: Enable -> Disable (403 + Audit) -> Re-enable
            # ------------------------------------------------------------------
            ms = db.query(MonitorSettings).filter(MonitorSettings.id == 1).first()
            ms.screenshots_enabled = True
            db.commit()

            t1 = datetime(2026, 12, 6, 10, 0, 0, tzinfo=IST).isoformat()
            st_ok, _, body_ok = await asgi_call(
                "POST", "/screenshots", token=t_emp_a,
                json_body={"image_base64": TINY_PNG_B64, "captured_at": t1},
            )
            self.assertEqual(st_ok, 200)
            if body_ok.get("data", {}).get("file_path"):
                created_files.append(body_ok["data"]["file_path"])
            ss_id_1 = body_ok["data"]["id"]

            # Disable screenshots
            ms.screenshots_enabled = False
            db.commit()
            count_before_block = db.query(Screenshot).count()

            t2 = datetime(2026, 12, 6, 10, 6, 0, tzinfo=IST).isoformat()
            st_blk, _, body_blk = await asgi_call(
                "POST", "/screenshots", token=t_emp_a,
                json_body={"image_base64": TINY_PNG_B64, "captured_at": t2},
            )
            self.assertEqual(st_blk, 403)
            self.assertIn("disabled", body_blk.get("detail", "").lower())
            self.assertEqual(db.query(Screenshot).count(), count_before_block)
            self.assertIsNotNone(db.query(Screenshot).filter(Screenshot.id == ss_id_1).first())

            audit_blk = (
                db.query(AuditLog)
                .filter(AuditLog.actor_id == u_emp_a.id, AuditLog.action == "screenshot_upload_blocked")
                .first()
            )
            self.assertIsNotNone(audit_blk)
            self.assertEqual(audit_blk.status, "denied")

            # Re-enable screenshots
            ms.screenshots_enabled = True
            db.commit()
            t3 = datetime(2026, 12, 6, 10, 12, 0, tzinfo=IST).isoformat()
            st_re, _, body_re = await asgi_call(
                "POST", "/screenshots", token=t_emp_a,
                json_body={"image_base64": TINY_PNG_B64, "captured_at": t3},
            )
            self.assertEqual(st_re, 200)
            if body_re.get("data", {}).get("file_path"):
                created_files.append(body_re["data"]["file_path"])

            # ------------------------------------------------------------------
            # 2. DEFECT-UI-01: /auth/me permissions payload + Manager timesheet scoping
            # ------------------------------------------------------------------
            for role_name, tok in [
                ("super_admin", t_sa),
                ("admin", t_adm),
                ("hr", t_hr),
                ("manager", t_mgr),
                ("team_lead", t_tl),
                ("employee", t_emp_a),
            ]:
                st_me, _, me_data = await asgi_call("GET", "/auth/me", token=tok)
                self.assertEqual(st_me, 200)
                self.assertIsInstance(me_data.get("permissions"), list)
                self.assertGreaterEqual(me_data.get("min_password_length", 0), 8)
                if role_name == "hr":
                    self.assertIn("timesheets.view", me_data["permissions"])
                    self.assertIn("idle.manage", me_data["permissions"])
                if role_name == "manager":
                    self.assertIn("timesheets.view", me_data["permissions"])
                    self.assertIn("idle.manage", me_data["permissions"])
                if role_name == "employee":
                    self.assertNotIn("idle.manage", me_data["permissions"])
                    self.assertNotIn("rbac.manage", me_data["permissions"])

            # Verify Manager sees DeptAlpha on /admin/timesheets and NOT DeptBeta
            now_dt = datetime(2026, 12, 6, 12, 0, 0)
            db.add(AttendanceRecord(
                id=str(uuid.uuid4()), user_id=u_emp_a.id, work_date=date(2026, 12, 6),
                clock_in=datetime(2026, 12, 6, 9, 0, 0), clock_out=datetime(2026, 12, 6, 13, 0, 0),
                total_work_seconds=14400, total_break_seconds=0, status="completed", auto_closed=False,
                created_at=now_dt, updated_at=now_dt,
            ))
            db.add(AttendanceRecord(
                id=str(uuid.uuid4()), user_id=u_emp_b.id, work_date=date(2026, 12, 6),
                clock_in=datetime(2026, 12, 6, 9, 0, 0), clock_out=datetime(2026, 12, 6, 13, 0, 0),
                total_work_seconds=14400, total_break_seconds=0, status="completed", auto_closed=False,
                created_at=now_dt, updated_at=now_dt,
            ))
            db.commit()

            st_mgr_ts, _, mgr_ts = await asgi_call("GET", "/admin/timesheets?date=2026-12-06", token=t_mgr)
            self.assertEqual(st_mgr_ts, 200)
            mgr_ids = [r["user_id"] for r in mgr_ts.get("data", [])]
            self.assertIn(u_emp_a.id, mgr_ids)
            self.assertNotIn(u_emp_b.id, mgr_ids)

            # Even if granted timesheets.approve, Manager remains blocked on cross-department review
            await asgi_call(
                "PUT", f"/admin/rbac/roles/{roles_by_name['manager']}/permissions",
                token=t_adm, json_body={"permissions": {"timesheets.approve": True}},
            )
            st_cross_rev, _, _ = await asgi_call(
                "POST", "/admin/timesheets/review", token=t_mgr,
                json_body={
                    "user_id": u_emp_b.id, "period_type": "daily",
                    "period_start": "2026-12-06", "period_end": "2026-12-06", "status": "approved",
                },
            )
            self.assertEqual(st_cross_rev, 403)
            st_own_rev, _, _ = await asgi_call(
                "POST", "/admin/timesheets/review", token=t_mgr,
                json_body={
                    "user_id": u_emp_a.id, "period_type": "daily",
                    "period_start": "2026-12-06", "period_end": "2026-12-06", "status": "approved",
                },
            )
            self.assertEqual(st_own_rev, 200)

            # HR also accesses timesheets & dynamic revocation blocks it cleanly
            st_hr_ts, _, _ = await asgi_call("GET", "/admin/timesheets?date=2026-12-06", token=t_hr)
            self.assertEqual(st_hr_ts, 200)
            await asgi_call(
                "PUT", f"/admin/rbac/roles/{roles_by_name['hr']}/permissions",
                token=t_adm, json_body={"permissions": {"timesheets.view": False}},
            )
            st_hr_rev, _, _ = await asgi_call("GET", "/admin/timesheets?date=2026-12-06", token=t_hr)
            self.assertEqual(st_hr_rev, 403)
            st_hr_me_rev, _, hr_me_rev = await asgi_call("GET", "/auth/me", token=t_hr)
            self.assertEqual(st_hr_me_rev, 200)
            self.assertNotIn("timesheets.view", hr_me_rev["permissions"])

            # ------------------------------------------------------------------
            # 3. DEFECT-UI-02: Mandatory password rotation backend lifecycle
            # ------------------------------------------------------------------
            org = db.query(OrganizationSettings).filter(OrganizationSettings.id == 1).first()
            org.min_password_length = 12
            org.require_password_rotation_days = 30
            db.commit()

            u_rot, _ = mk_user("hr", "Human Resources", days_ago=45)
            db.commit()

            st_l1, _, b_l1 = await asgi_call(
                "POST", "/auth/login", json_body={"identifier": u_rot.email, "password": "ValidPass#1234"}
            )
            self.assertEqual(st_l1, 200)
            self.assertTrue(b_l1["user"]["must_change_password"])
            self.assertEqual(b_l1["user"]["min_password_length"], 12)
            rot_tok = b_l1["access_token"]

            # Wrong old password -> 400
            st_bad_old, _, _ = await asgi_call(
                "POST", "/auth/change-password", token=rot_tok,
                json_body={"old_password": "WrongPass#1234", "new_password": "LongEnoughPass#123"},
            )
            self.assertEqual(st_bad_old, 400)

            # Too short new password -> 422
            st_short, _, _ = await asgi_call(
                "POST", "/auth/change-password", token=rot_tok,
                json_body={"old_password": "ValidPass#1234", "new_password": "Short1!A"},
            )
            self.assertEqual(st_short, 422)

            # Still must_change_password=True on /auth/me before successful rotation
            _, _, me_pre = await asgi_call("GET", "/auth/me", token=rot_tok)
            self.assertTrue(me_pre["must_change_password"])

            # Valid rotation -> 200 and clears must_change_password
            st_chg, _, _ = await asgi_call(
                "POST", "/auth/change-password", token=rot_tok,
                json_body={"old_password": "ValidPass#1234", "new_password": "RotatedPass#5678"},
            )
            self.assertEqual(st_chg, 200)
            _, _, me_post = await asgi_call("GET", "/auth/me", token=rot_tok)
            self.assertFalse(me_post["must_change_password"])

            # Re-login preserves cleared state
            st_l2, _, b_l2 = await asgi_call(
                "POST", "/auth/login", json_body={"identifier": u_rot.email, "password": "RotatedPass#5678"}
            )
            self.assertEqual(st_l2, 200)
            self.assertFalse(b_l2["user"]["must_change_password"])

        finally:
            for rel in created_files:
                try:
                    p = _safe_local_path(rel)
                    p.unlink(missing_ok=True)
                    try:
                        p.parent.rmdir()
                    except OSError:
                        pass
                except Exception:
                    pass
            app.dependency_overrides.clear()
            db.close()
            if sp.is_active:
                sp.rollback()
            if outer.is_active:
                outer.rollback()
            conn.close()

        with engine.connect() as c:
            self.assertEqual(c.execute(text("SELECT COUNT(*) FROM screenshots")).scalar(), pre_ss_count)
            self.assertEqual(c.execute(text("SELECT COUNT(*) FROM users")).scalar(), pre_users_count)
            self.assertEqual(c.execute(text("SELECT COUNT(*) FROM audit_logs")).scalar(), pre_audit_count)


if __name__ == "__main__":
    unittest.main()
