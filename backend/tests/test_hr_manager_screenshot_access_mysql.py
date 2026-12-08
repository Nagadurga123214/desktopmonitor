"""Savepoint-isolated MySQL regression tests for HR & Manager Screenshot Access RBAC Fix."""

import asyncio
import base64
import json
import sys
import time
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import engine
from app.deps import get_db
from app.main import app
from app.migrations_admin import DEFAULT_ROLE_PERMISSION_MAP
from app.models import (
    AuditLog,
    MonitorSettings,
    Role,
    Screenshot,
    ScreenshotAccessLog,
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
        "client": ("127.0.0.1", 50321),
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


class HrManagerScreenshotAccessMySQLTests(unittest.TestCase):
    def test_hr_manager_screenshot_rbac_and_privacy(self):
        asyncio.run(self._run_suite())

    async def _run_suite(self):
        # Verify baseline seed default grants HR screenshots.view only (no delete/settings)
        hr_defaults = DEFAULT_ROLE_PERMISSION_MAP.get("hr", set())
        self.assertIn("screenshots.view", hr_defaults)
        self.assertNotIn("screenshots.delete", hr_defaults)
        self.assertNotIn("settings.manage", hr_defaults)

        with engine.connect() as c:
            pre_ss = c.execute(text("SELECT COUNT(*) FROM screenshots")).scalar()
            pre_sal = c.execute(text("SELECT COUNT(*) FROM screenshot_access_logs")).scalar()
            pre_usr = c.execute(text("SELECT COUNT(*) FROM users")).scalar()
            pre_aud = c.execute(text("SELECT COUNT(*) FROM audit_logs")).scalar()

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

        def mk_user(role, dept="DeptAlpha", rpt_mgr=None):
            u = User(
                id=str(uuid.uuid4()),
                full_name=f"SS {role} {tag}",
                employee_code=f"SS{uuid.uuid4().hex[:6].upper()}",
                email=f"ss.{role}.{uuid.uuid4().hex[:6]}@technomold.com",
                password_hash=hash_password("ValidPass#1234"),
                role=role,
                department=dept,
                reporting_manager_id=rpt_mgr,
                account_status="approved",
                is_active=True,
                must_change_password=False,
                created_at=datetime.now(IST).replace(tzinfo=None),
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
            u_emp_a, t_emp_a = mk_user("employee", "DeptAlpha")
            u_emp_dir, t_emp_dir = mk_user("employee", "DeptBeta", rpt_mgr=u_mgr.id)
            u_emp_b, t_emp_b = mk_user("employee", "DeptBeta")

            roles_by_name = {r.name: r.id for r in db.query(Role).all()}
            ms = db.query(MonitorSettings).filter(MonitorSettings.id == 1).first()
            ms.screenshots_enabled = True
            db.commit()

            # Enable screenshots.view for HR via Admin RBAC endpoint (without granting delete/settings)
            st_put_hr, _, _ = await asgi_call(
                "PUT", f"/admin/rbac/roles/{roles_by_name['hr']}/permissions",
                token=t_adm, json_body={"permissions": {"screenshots.view": True}},
            )
            self.assertEqual(st_put_hr, 200)

            # Ensure Manager & Team Lead have screenshots.view enabled in savepoint
            await asgi_call(
                "PUT", f"/admin/rbac/roles/{roles_by_name['manager']}/permissions",
                token=t_adm, json_body={"permissions": {"screenshots.view": True}},
            )
            await asgi_call(
                "PUT", f"/admin/rbac/roles/{roles_by_name['team_lead']}/permissions",
                token=t_adm, json_body={"permissions": {"screenshots.view": True}},
            )

            # Seed one screenshot for each of emp_a (DeptAlpha), emp_dir (DeptBeta direct report), emp_b (DeptBeta unrelated)
            async def seed_ss(tok, minute_offset):
                cap_iso = datetime(2026, 12, 6, 11, minute_offset, 0, tzinfo=IST).isoformat()
                st, _, body = await asgi_call(
                    "POST", "/screenshots", token=tok,
                    json_body={"image_base64": TINY_PNG_B64, "captured_at": cap_iso},
                )
                self.assertEqual(st, 200)
                created_files.append(body["data"]["file_path"])
                return body["data"]["id"]

            ss_a = await seed_ss(t_emp_a, 1)
            ss_dir = await seed_ss(t_emp_dir, 6)
            ss_b = await seed_ss(t_emp_b, 11)

            # 1. HR org-wide screenshot viewing + no delete/retention admin
            st_hr_list, _, hr_list = await asgi_call("GET", "/screenshots?date=2026-12-06&limit=50", token=t_hr)
            self.assertEqual(st_hr_list, 200)
            hr_ss_ids = {item["id"] for item in hr_list["data"]}
            self.assertTrue({ss_a, ss_dir, ss_b}.issubset(hr_ss_ids))

            st_hr_img_b, _, _ = await asgi_call("GET", f"/screenshots/{ss_b}/image", token=t_hr)
            self.assertEqual(st_hr_img_b, 200)

            st_hr_del, _, _ = await asgi_call("DELETE", f"/admin/screenshots/{ss_b}?reason=Test", token=t_hr)
            self.assertEqual(st_hr_del, 403)
            st_hr_stats, _, _ = await asgi_call("GET", "/admin/screenshots/policy-stats", token=t_hr)
            self.assertEqual(st_hr_stats, 403)
            st_hr_purge, _, _ = await asgi_call("POST", "/admin/screenshots/retention-cleanup", token=t_hr)
            self.assertEqual(st_hr_purge, 403)

            # 2 & 3. Manager department + direct-report scoped viewing & cross-dept denial
            st_mgr_team, _, mgr_team = await asgi_call("GET", "/attendance/team/today", token=t_mgr)
            self.assertEqual(st_mgr_team, 200)
            mgr_emp_ids = {row["user_id"] for row in mgr_team["data"]}
            self.assertIn(u_emp_a.id, mgr_emp_ids)
            self.assertIn(u_emp_dir.id, mgr_emp_ids)
            self.assertNotIn(u_emp_b.id, mgr_emp_ids)

            st_mgr_list, _, mgr_list = await asgi_call("GET", "/screenshots?date=2026-12-06&limit=50", token=t_mgr)
            self.assertEqual(st_mgr_list, 200)
            mgr_ss_ids = {item["id"] for item in mgr_list["data"]}
            self.assertIn(ss_a, mgr_ss_ids)
            self.assertIn(ss_dir, mgr_ss_ids)
            self.assertNotIn(ss_b, mgr_ss_ids)

            st_mgr_ok_dir, _, _ = await asgi_call("GET", f"/screenshots/{ss_dir}/image", token=t_mgr)
            self.assertEqual(st_mgr_ok_dir, 200)
            st_mgr_ok_a, _, _ = await asgi_call("GET", f"/screenshots/{ss_a}/image", token=t_mgr)
            self.assertEqual(st_mgr_ok_a, 200)

            st_mgr_blk_list, _, _ = await asgi_call("GET", f"/screenshots?employee_id={u_emp_b.id}&date=2026-12-06", token=t_mgr)
            self.assertEqual(st_mgr_blk_list, 403)
            st_mgr_blk_img, _, _ = await asgi_call("GET", f"/screenshots/{ss_b}/image", token=t_mgr)
            self.assertEqual(st_mgr_blk_img, 403)
            st_mgr_del, _, _ = await asgi_call("DELETE", f"/admin/screenshots/{ss_a}?reason=Test", token=t_mgr)
            self.assertEqual(st_mgr_del, 403)

            # 4. HR & Manager audit logging in ScreenshotAccessLog (and zero denied access logs)
            hr_log = db.query(ScreenshotAccessLog).filter_by(screenshot_id=ss_b, accessed_by=u_hr.id, action="viewed").first()
            mgr_log_dir = db.query(ScreenshotAccessLog).filter_by(screenshot_id=ss_dir, accessed_by=u_mgr.id, action="viewed").first()
            mgr_log_denied = db.query(ScreenshotAccessLog).filter_by(screenshot_id=ss_b, accessed_by=u_mgr.id).first()
            self.assertIsNotNone(hr_log)
            self.assertIsNotNone(mgr_log_dir)
            self.assertIsNone(mgr_log_denied)

            # 5. Admin & Super Admin retain org-wide access
            for tok in (t_adm, t_sa):
                st_l, _, b_l = await asgi_call("GET", "/screenshots?date=2026-12-06&limit=50", token=tok)
                self.assertEqual(st_l, 200)
                ids = {x["id"] for x in b_l["data"]}
                self.assertTrue({ss_a, ss_dir, ss_b}.issubset(ids))
                st_i, _, _ = await asgi_call("GET", f"/screenshots/{ss_b}/image", token=tok)
                self.assertEqual(st_i, 200)

            # 6. Team Lead retains department-only scope
            st_tl_list, _, tl_list = await asgi_call("GET", "/screenshots?date=2026-12-06&limit=50", token=t_tl)
            self.assertEqual(st_tl_list, 200)
            tl_ids = {x["id"] for x in tl_list["data"]}
            self.assertIn(ss_a, tl_ids)
            self.assertNotIn(ss_b, tl_ids)
            st_tl_img_a, _, _ = await asgi_call("GET", f"/screenshots/{ss_a}/image", token=t_tl)
            self.assertEqual(st_tl_img_a, 200)
            st_tl_img_b, _, _ = await asgi_call("GET", f"/screenshots/{ss_b}/image", token=t_tl)
            self.assertEqual(st_tl_img_b, 403)

            # 7. Employee restricted from other employees' screenshots
            st_emp_self, _, emp_self = await asgi_call("GET", "/screenshots?date=2026-12-06", token=t_emp_a)
            self.assertEqual(st_emp_self, 200)
            self.assertEqual({x["id"] for x in emp_self["data"]}, {ss_a})
            st_emp_other_list, _, _ = await asgi_call("GET", f"/screenshots?employee_id={u_emp_b.id}", token=t_emp_a)
            self.assertEqual(st_emp_other_list, 403)
            st_emp_other_img, _, _ = await asgi_call("GET", f"/screenshots/{ss_b}/image", token=t_emp_a)
            self.assertEqual(st_emp_other_img, 403)

            # Verify dynamic RBAC revocation blocks HR immediately
            await asgi_call(
                "PUT", f"/admin/rbac/roles/{roles_by_name['hr']}/permissions",
                token=t_adm, json_body={"permissions": {"screenshots.view": False}},
            )
            st_hr_rev, _, _ = await asgi_call("GET", "/screenshots?date=2026-12-06", token=t_hr)
            self.assertEqual(st_hr_rev, 403)
            await asgi_call(
                "PUT", f"/admin/rbac/roles/{roles_by_name['hr']}/permissions",
                token=t_adm, json_body={"permissions": {"screenshots.view": True}},
            )

            # 8. Privacy enforcement when screenshots_enabled = False (HR & Manager cannot bypass)
            ms.screenshots_enabled = False
            db.commit()
            for idx, tok_up in enumerate((t_emp_a, t_hr, t_mgr)):
                ts_iso = datetime(2026, 12, 6, 12, idx + 1, 0, tzinfo=IST).isoformat()
                st_up_blk, _, _ = await asgi_call(
                    "POST", "/screenshots", token=tok_up,
                    json_body={"image_base64": TINY_PNG_B64, "captured_at": ts_iso},
                )
                self.assertEqual(st_up_blk, 403)

            # Existing screenshots & audit records remain preserved
            self.assertIsNotNone(db.query(Screenshot).filter(Screenshot.id == ss_a).first())
            self.assertIsNotNone(db.query(ScreenshotAccessLog).filter(ScreenshotAccessLog.id == hr_log.id).first())
            self.assertGreaterEqual(db.query(AuditLog).filter(AuditLog.action == "screenshot_upload_blocked").count(), 3)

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
            self.assertEqual(c.execute(text("SELECT COUNT(*) FROM screenshots")).scalar(), pre_ss)
            self.assertEqual(c.execute(text("SELECT COUNT(*) FROM screenshot_access_logs")).scalar(), pre_sal)
            self.assertEqual(c.execute(text("SELECT COUNT(*) FROM users")).scalar(), pre_usr)
            self.assertEqual(c.execute(text("SELECT COUNT(*) FROM audit_logs")).scalar(), pre_aud)


if __name__ == "__main__":
    unittest.main()
