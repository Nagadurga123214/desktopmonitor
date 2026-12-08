"""Savepoint-isolated MySQL regression tests for User Approvals APIs."""

import asyncio
import json
import sys
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import engine
from app.deps import get_db
from app.main import app
from app.models import AttendanceRecord, User
from app.security import hash_password

IST = timezone(timedelta(hours=5, minutes=30))


async def asgi_call(
    method: str,
    path: str,
    token: str | None = None,
    json_body: dict | None = None,
    raise_app_exceptions: bool = True,
):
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
        "client": ("127.0.0.1", 50000),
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

    try:
        await app(scope, receive, send)
    except Exception:
        if raise_app_exceptions:
            raise
        return 500, response_headers, {"detail": "Internal Server Error"}

    raw_bytes = b"".join(response_chunks)
    ctype = response_headers.get("content-type", "")
    if "application/json" in ctype:
        parsed = json.loads(raw_bytes.decode("utf-8")) if raw_bytes else None
    else:
        parsed = raw_bytes.decode("utf-8", errors="replace")
    return response_status, response_headers, parsed


class UserApprovalsMySQLTests(unittest.TestCase):
    def test_user_approvals_full_mysql_workflow_and_error_cases(self):
        asyncio.run(self._run_suite())

    async def _run_suite(self):
        with engine.connect() as c:
            users_before = int(c.execute(text("SELECT COUNT(*) FROM users")).scalar() or 0)
            att_before = int(c.execute(text("SELECT COUNT(*) FROM attendance_records")).scalar() or 0)

        conn = engine.connect()
        outer_tx = conn.begin()
        db = Session(bind=conn, join_transaction_mode="create_savepoint")
        original_overrides = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = lambda: db

        try:
            now = datetime.now(IST).replace(tzinfo=None, microsecond=0)
            pw_raw = "ApprovalTest@123"
            pw_hash = hash_password(pw_raw)

            admin_id = str(uuid.uuid4())
            emp_id = str(uuid.uuid4())
            pending_id = str(uuid.uuid4())
            admin_email = f"adm_ua_{uuid.uuid4().hex[:6]}@example.com"
            emp_email = f"emp_ua_{uuid.uuid4().hex[:6]}@example.com"
            pending_email = f"pend_ua_{uuid.uuid4().hex[:6]}@example.com"

            db.add(User(
                id=admin_id,
                employee_code=f"ADM_{uuid.uuid4().hex[:5]}",
                full_name="Test Admin UA",
                email=admin_email,
                role="admin",
                department="Admin",
                designation="Administrator",
                password_hash=pw_hash,
                must_change_password=False,
                account_status="approved",
                is_active=True,
                created_at=now,
                updated_at=now,
            ))
            db.add(User(
                id=emp_id,
                employee_code=f"EMP_{uuid.uuid4().hex[:5]}",
                full_name="Active Employee UA",
                email=emp_email,
                role="employee",
                department="Engineering",
                designation="Developer",
                password_hash=pw_hash,
                must_change_password=False,
                account_status="approved",
                is_active=True,
                created_at=now,
                updated_at=now,
            ))
            db.add(User(
                id=pending_id,
                employee_code=None,
                full_name="Pending User UA",
                email=pending_email,
                role="employee",
                department=None,
                designation=None,
                password_hash=pw_hash,
                must_change_password=True,
                account_status="pending",
                is_active=False,
                created_at=now,
                updated_at=now,
            ))
            db.commit()

            # Log in as admin & employee
            st, _, adm_login = await asgi_call("POST", "/auth/login", json_body={"identifier": admin_email, "password": pw_raw})
            self.assertEqual(st, 200)
            admin_tok = adm_login["access_token"]

            st, _, emp_login = await asgi_call("POST", "/auth/login", json_body={"identifier": emp_email, "password": pw_raw})
            self.assertEqual(st, 200)
            emp_tok = emp_login["access_token"]

            # 1. Authentication failure: missing / invalid JWT -> 401/403
            st_unauth, _, _ = await asgi_call("GET", "/users")
            self.assertIn(st_unauth, (401, 403))

            st_bad_tok, _, _ = await asgi_call("GET", "/users", token="invalid.jwt.token")
            self.assertEqual(st_bad_tok, 401)

            # RBAC: employee cannot list or approve users -> 403
            st_emp_list, _, _ = await asgi_call("GET", "/users", token=emp_tok)
            self.assertEqual(st_emp_list, 403)
            st_emp_app, _, _ = await asgi_call("POST", f"/users/{pending_id}/approve", token=emp_tok, json_body={})
            self.assertEqual(st_emp_app, 403)

            # 2. API Success: Admin lists all real DB users + status filters
            st_all, _, all_users = await asgi_call("GET", "/users", token=admin_tok)
            self.assertEqual(st_all, 200)
            ids = {u["id"] for u in all_users}
            self.assertIn(admin_id, ids)
            self.assertIn(emp_id, ids)
            self.assertIn(pending_id, ids)
            # Ensure password hashes are never leaked
            self.assertTrue(all("password_hash" not in u for u in all_users))

            st_pend, _, pend_users = await asgi_call("GET", "/users?account_status=pending", token=admin_tok)
            self.assertEqual(st_pend, 200)
            self.assertIn(pending_id, {u["id"] for u in pend_users})

            st_act, _, act_users = await asgi_call("GET", "/users?account_status=active", token=admin_tok)
            self.assertEqual(st_act, 200)
            self.assertIn(emp_id, {u["id"] for u in act_users})
            self.assertNotIn(pending_id, {u["id"] for u in act_users})

            # 3. Empty result handling
            st_empty, _, empty_users = await asgi_call("GET", "/users?search=nonexistent_user_xyz_99999", token=admin_tok)
            self.assertEqual(st_empty, 200)
            self.assertEqual(empty_users, [])

            # 4. Approve pending user with role, designation, department, employee_code
            new_code = f"NEW_{uuid.uuid4().hex[:5]}"
            st_app, _, approved_user = await asgi_call(
                "POST",
                f"/users/{pending_id}/approve",
                token=admin_tok,
                json_body={
                    "role": "team_lead",
                    "designation": "Tech Lead",
                    "department": "Engineering",
                    "employee_code": new_code,
                },
            )
            self.assertEqual(st_app, 200)
            self.assertEqual(approved_user["account_status"], "approved")
            self.assertTrue(approved_user["is_active"])
            self.assertEqual(approved_user["role"], "team_lead")
            self.assertEqual(approved_user["employee_code"], new_code)

            # Update existing active user via PATCH
            st_patch, _, patched = await asgi_call(
                "PATCH",
                f"/users/{pending_id}",
                token=admin_tok,
                json_body={"role": "manager", "designation": "Engineering Manager"},
            )
            self.assertEqual(st_patch, 200)
            self.assertEqual(patched["role"], "manager")

            # 5. Suspend active user closes any open shift + sets suspended status; Reinstate restores
            open_shift_id = str(uuid.uuid4())
            db.add(AttendanceRecord(
                id=open_shift_id,
                user_id=pending_id,
                work_date=now.date(),
                status="working",
                clock_in=now - timedelta(hours=1),
                total_break_seconds=0,
                breaks=[],
                auto_closed=False,
                created_at=now,
                updated_at=now,
            ))
            db.commit()

            future_until = (now + timedelta(days=2)).replace(tzinfo=IST).isoformat()
            st_susp, _, susp_user = await asgi_call(
                "POST",
                f"/users/{pending_id}/suspend",
                token=admin_tok,
                json_body={"until": future_until, "reason": "Audit hold"},
            )
            self.assertEqual(st_susp, 200)
            self.assertEqual(susp_user["account_status"], "suspended")
            self.assertFalse(susp_user["is_active"])
            self.assertEqual(susp_user["suspension_reason"], "Audit hold")

            closed_shift = db.query(AttendanceRecord).filter(AttendanceRecord.id == open_shift_id).first()
            self.assertEqual(closed_shift.status, "completed")
            self.assertEqual(closed_shift.close_type, "suspended")

            st_susp_filter, _, susp_list = await asgi_call("GET", "/users?account_status=suspended", token=admin_tok)
            self.assertEqual(st_susp_filter, 200)
            self.assertIn(pending_id, {u["id"] for u in susp_list})

            st_reinst, _, reinstated = await asgi_call("POST", f"/users/{pending_id}/reinstate", token=admin_tok)
            self.assertEqual(st_reinst, 200)
            self.assertEqual(reinstated["account_status"], "approved")
            self.assertTrue(reinstated["is_active"])
            self.assertIsNone(reinstated["suspended_until"])

            # 6. Disable & Disabled filter & Re-approve
            st_dis, _, disabled = await asgi_call("POST", f"/users/{pending_id}/disable", token=admin_tok)
            self.assertEqual(st_dis, 200)
            self.assertEqual(disabled["account_status"], "disabled")
            self.assertFalse(disabled["is_active"])

            st_dis_list, _, dis_users = await asgi_call("GET", "/users?account_status=disabled", token=admin_tok)
            self.assertEqual(st_dis_list, 200)
            self.assertIn(pending_id, {u["id"] for u in dis_users})

            # Self-protection guards -> 403
            st_self_dis, _, _ = await asgi_call("POST", f"/users/{admin_id}/disable", token=admin_tok)
            self.assertEqual(st_self_dis, 403)
            st_self_susp, _, _ = await asgi_call("POST", f"/users/{admin_id}/suspend", token=admin_tok, json_body={})
            self.assertEqual(st_self_susp, 403)

            # 7. Server / database error handling -> 500 (never returns fake empty list)
            with patch.object(db, "query", side_effect=OperationalError("SELECT 1", {}, Exception("DB down"))):
                st_err, _, _ = await asgi_call("GET", "/users", token=admin_tok, raise_app_exceptions=False)
                self.assertEqual(st_err, 500)

        finally:
            app.dependency_overrides = original_overrides
            outer_tx.rollback()
            db.close()
            conn.close()

        with engine.connect() as c:
            users_after = int(c.execute(text("SELECT COUNT(*) FROM users")).scalar() or 0)
            att_after = int(c.execute(text("SELECT COUNT(*) FROM attendance_records")).scalar() or 0)
        self.assertEqual(users_before, users_after)
        self.assertEqual(att_before, att_after)


if __name__ == "__main__":
    unittest.main()
