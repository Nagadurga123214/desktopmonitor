"""Savepoint-isolated MySQL integration, RBAC, and bootstrap security tests for Super Admin."""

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
from app.models import AuditLog, Role, User
from app.security import create_access_token, hash_password
from scripts.bootstrap_super_admin import (
    BootstrapError,
    bootstrap_super_admin_account,
    inspect_super_admin_state,
)

IST = timezone(timedelta(hours=5, minutes=30))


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
        "client": ("127.0.0.1", 50110),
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
    else:
        parsed = raw_bytes.decode("utf-8", errors="replace")
    return response_status, response_headers, parsed


class SuperAdminSecurityMySQLTests(unittest.TestCase):
    def test_super_admin_security_isolation_and_bootstrap(self):
        asyncio.run(self._run_suite())

    async def _run_suite(self):
        with engine.connect() as c:
            users_before = int(c.execute(text("SELECT COUNT(1) FROM users")).scalar() or 0)
            audit_before = int(c.execute(text("SELECT COUNT(1) FROM audit_logs")).scalar() or 0)
            sa_rows_before = c.execute(
                text(
                    "SELECT id, email, role, account_status, is_active, password_hash "
                    "FROM users WHERE role = 'super_admin' ORDER BY id"
                )
            ).fetchall()
            sa_before = len(sa_rows_before)
            perm_rows = c.execute(
                text(
                    "SELECT r.name, COUNT(rp.id) FROM roles r "
                    "JOIN role_permissions rp ON rp.role_id = r.id AND rp.allowed = 1 "
                    "WHERE r.name IN ('admin', 'super_admin') GROUP BY r.name ORDER BY r.name"
                )
            ).fetchall()

        perm_map = {row[0]: int(row[1]) for row in perm_rows}
        self.assertEqual(perm_map.get("admin"), 22)
        self.assertEqual(perm_map.get("super_admin"), 24)
        self.assertGreaterEqual(sa_before, 0)

        conn = engine.connect()
        outer_tx = conn.begin()
        db = Session(bind=conn, join_transaction_mode="create_savepoint")
        original_overrides = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = lambda: db

        try:
            now = datetime.now(IST).replace(tzinfo=None)
            admin_user = db.query(User).filter(User.role == "admin", User.is_active.is_(True)).first()
            self.assertIsNotNone(admin_user, "Expected at least one active admin user in MySQL")
            existing_sa_ids = [row[0] for row in sa_rows_before]

            # 1. Bootstrap validation & one-time creation / already-bootstrapped guard
            init_state = inspect_super_admin_state(db)
            self.assertEqual(init_state["super_admin_count"], sa_before)

            sa_email = f"sa-{uuid.uuid4().hex[:8]}@technomold.com"
            sa_pw = "SuperStrong!Boot987"
            if sa_before == 0:
                with self.assertRaises(BootstrapError):
                    bootstrap_super_admin_account(
                        db,
                        email="weak@example.com",
                        full_name="Weak SA",
                        password="short",
                        commit=False,
                    )

                with self.assertRaises(BootstrapError):
                    bootstrap_super_admin_account(
                        db,
                        email=admin_user.email,
                        full_name="Duplicate Email SA",
                        password="StrongBoot!Password99",
                        commit=False,
                    )

                sa_user = bootstrap_super_admin_account(
                    db,
                    email=sa_email,
                    full_name="Platform Super Owner",
                    password=sa_pw,
                    employee_code=f"SA{uuid.uuid4().hex[:5].upper()}",
                    commit=False,
                )
                self.assertEqual(sa_user.role, "super_admin")
                self.assertEqual(sa_user.account_status, "approved")
                self.assertTrue(sa_user.is_active)

                boot_log = (
                    db.query(AuditLog)
                    .filter(AuditLog.action == "super_admin_bootstrapped", AuditLog.target_id == sa_user.id)
                    .first()
                )
                self.assertIsNotNone(boot_log)
            else:
                # Production DB already has a bootstrapped Super Admin: verify duplicate bootstrap is refused
                with self.assertRaises(BootstrapError):
                    bootstrap_super_admin_account(
                        db,
                        email=f"sa-dup-{uuid.uuid4().hex[:6]}@technomold.com",
                        full_name="Duplicate Boot SA",
                        password=sa_pw,
                        commit=False,
                    )
                # Create an isolated savepoint test Super Admin so existing production Super Admin stays untouched
                sa_user = User(
                    id=str(uuid.uuid4()),
                    employee_code=f"SAT{uuid.uuid4().hex[:5].upper()}",
                    full_name="Savepoint Test Super Admin",
                    email=sa_email,
                    role="super_admin",
                    password_hash=hash_password(sa_pw),
                    must_change_password=False,
                    account_status="approved",
                    is_active=True,
                    created_at=now,
                    updated_at=now,
                )
                db.add(sa_user)
                db.flush()

            # Second bootstrap attempt blocked in both paths
            with self.assertRaises(BootstrapError):
                bootstrap_super_admin_account(
                    db,
                    email=f"sa2-{uuid.uuid4().hex[:6]}@technomold.com",
                    full_name="Second SA",
                    password="AnotherStrong!Boot987",
                    commit=False,
                )

            # Seed an extra test admin & test employee/hr/manager/team_lead inside savepoint
            second_admin = User(
                id=str(uuid.uuid4()),
                employee_code=f"ADM{uuid.uuid4().hex[:5].upper()}",
                full_name="Second Regular Admin",
                email=f"adm2-{uuid.uuid4().hex[:6]}@technomold.com",
                role="admin",
                password_hash=hash_password("TempPass@123"),
                must_change_password=False,
                account_status="approved",
                is_active=True,
                created_at=now,
                updated_at=now,
            )
            emp_user = User(
                id=str(uuid.uuid4()),
                employee_code=f"EMP{uuid.uuid4().hex[:5].upper()}",
                full_name="Normal Staff",
                email=f"emp-{uuid.uuid4().hex[:6]}@technomold.com",
                role="employee",
                password_hash=hash_password("TempPass@123"),
                must_change_password=False,
                account_status="approved",
                is_active=True,
                created_at=now,
                updated_at=now,
            )
            hr_user = User(
                id=str(uuid.uuid4()),
                employee_code=f"HR{uuid.uuid4().hex[:5].upper()}",
                full_name="HR Staff",
                email=f"hr-{uuid.uuid4().hex[:6]}@technomold.com",
                role="hr",
                password_hash=hash_password("TempPass@123"),
                must_change_password=False,
                account_status="approved",
                is_active=True,
                created_at=now,
                updated_at=now,
            )
            mgr_user = User(
                id=str(uuid.uuid4()),
                employee_code=f"MGR{uuid.uuid4().hex[:5].upper()}",
                full_name="Manager Staff",
                email=f"mgr-{uuid.uuid4().hex[:6]}@technomold.com",
                role="manager",
                password_hash=hash_password("TempPass@123"),
                must_change_password=False,
                account_status="approved",
                is_active=True,
                created_at=now,
                updated_at=now,
            )
            tl_user = User(
                id=str(uuid.uuid4()),
                employee_code=f"TL{uuid.uuid4().hex[:5].upper()}",
                full_name="Team Lead Staff",
                email=f"tl-{uuid.uuid4().hex[:6]}@technomold.com",
                role="team_lead",
                password_hash=hash_password("TempPass@123"),
                must_change_password=False,
                account_status="approved",
                is_active=True,
                created_at=now,
                updated_at=now,
            )
            db.add_all([second_admin, emp_user, hr_user, mgr_user, tl_user])
            db.flush()

            sa_tok = create_access_token({"sub": sa_user.id, "role": "super_admin"})
            adm_tok = create_access_token({"sub": admin_user.id, "role": "admin"})
            emp_tok = create_access_token({"sub": emp_user.id, "role": "employee"})
            hr_tok = create_access_token({"sub": hr_user.id, "role": "hr"})
            mgr_tok = create_access_token({"sub": mgr_user.id, "role": "manager"})
            tl_tok = create_access_token({"sub": tl_user.id, "role": "team_lead"})

            # 2. Super Admin login verification
            st, _, login_body = await asgi_call(
                "POST",
                "/auth/login",
                json_body={"identifier": sa_email, "password": sa_pw},
            )
            self.assertEqual(st, 200)
            self.assertEqual(login_body["user"]["role"], "super_admin")

            # 3. Super Admin Governance Endpoints
            st, _, ov = await asgi_call("GET", "/super-admin/overview", token=sa_tok)
            self.assertEqual(st, 200)
            self.assertIn("governance", ov)
            self.assertGreaterEqual(ov["governance"]["super_admin_count"], 1)
            self.assertIn("system_health", ov)

            st, _, health = await asgi_call("GET", "/super-admin/system-health", token=sa_tok)
            self.assertEqual(st, 200)
            self.assertEqual(health["database"]["engine"], "MySQL")
            self.assertGreaterEqual(health["database"]["mapped_tables_count"], 28)

            st, _, br = await asgi_call("GET", "/super-admin/backup-retention", token=sa_tok)
            self.assertEqual(st, 200)
            self.assertIn("monitor_policy", br)

            st, _, snap = await asgi_call("GET", "/super-admin/backup-retention/snapshot", token=sa_tok)
            self.assertEqual(st, 200)
            self.assertNotIn("password_hash", json.dumps(snap))

            # Create new Admin via /super-admin/admins
            new_adm_email = f"created-adm-{uuid.uuid4().hex[:6]}@technomold.com"
            st, _, created_adm = await asgi_call(
                "POST",
                "/super-admin/admins",
                token=sa_tok,
                json_body={
                    "full_name": "Governance Created Admin",
                    "email": new_adm_email,
                    "role": "admin",
                    "temporary_password": "AdminCreate@123",
                },
            )
            self.assertEqual(st, 201)
            self.assertEqual(created_adm["role"], "admin")
            created_adm_id = created_adm["id"]

            # Patch, Reset Password, Suspend, Reinstate, Disable new admin
            st, _, patched_adm = await asgi_call(
                "PATCH",
                f"/super-admin/admins/{created_adm_id}",
                token=sa_tok,
                json_body={"designation": "Regional IT Admin"},
            )
            self.assertEqual(st, 200)
            self.assertEqual(patched_adm["designation"], "Regional IT Admin")

            st, _, _ = await asgi_call(
                "POST",
                f"/super-admin/admins/{created_adm_id}/reset-password",
                token=sa_tok,
                json_body={"new_temporary_password": "AdminReset@123"},
            )
            self.assertEqual(st, 200)

            st, _, _ = await asgi_call(
                "POST",
                f"/super-admin/admins/{created_adm_id}/suspend",
                token=sa_tok,
                json_body={"reason": "Security rotation", "indefinite": True},
            )
            self.assertEqual(st, 200)

            st, _, _ = await asgi_call(
                "POST",
                f"/super-admin/admins/{created_adm_id}/reinstate",
                token=sa_tok,
            )
            self.assertEqual(st, 200)

            st, _, _ = await asgi_call(
                "POST",
                f"/super-admin/admins/{created_adm_id}/disable",
                token=sa_tok,
            )
            self.assertEqual(st, 200)

            # Super Admin cannot suspend or demote self
            st, _, _ = await asgi_call(
                "POST",
                f"/super-admin/admins/{sa_user.id}/suspend",
                token=sa_tok,
                json_body={"reason": "Self check", "indefinite": True},
            )
            self.assertEqual(st, 403)
            st, _, _ = await asgi_call(
                "PATCH",
                f"/super-admin/admins/{sa_user.id}",
                token=sa_tok,
                json_body={"role": "admin"},
            )
            self.assertEqual(st, 403)

            # 4. Strict Regular Admin & Lower Role Isolation on /super-admin/*
            for tok in (adm_tok, hr_tok, mgr_tok, tl_tok, emp_tok):
                st, _, _ = await asgi_call("GET", "/super-admin/overview", token=tok)
                self.assertEqual(st, 403)
                st, _, _ = await asgi_call("GET", "/super-admin/admins", token=tok)
                self.assertEqual(st, 403)
                st, _, _ = await asgi_call("GET", "/super-admin/system-health", token=tok)
                self.assertEqual(st, 403)
                st, _, _ = await asgi_call("GET", "/super-admin/backup-retention", token=tok)
                self.assertEqual(st, 403)
                st, _, _ = await asgi_call("GET", "/super-admin/backup-retention/snapshot", token=tok)
                self.assertEqual(st, 403)

            st, _, _ = await asgi_call(
                "POST",
                "/super-admin/admins",
                token=adm_tok,
                json_body={
                    "full_name": "Unauthorized Admin",
                    "email": "unauth-adm@technomold.com",
                    "role": "admin",
                    "temporary_password": "Password@123",
                },
            )
            self.assertEqual(st, 403)

            # 5. Privilege Escalation Blocking on /users/* & /admin/* for regular admin
            # Admin cannot create admin or super_admin via POST /users
            for target_role in ("admin", "super_admin"):
                st, _, _ = await asgi_call(
                    "POST",
                    "/users",
                    token=adm_tok,
                    json_body={
                        "full_name": "Escalate Attempt",
                        "email": f"esc-{target_role}@technomold.com",
                        "role": target_role,
                        "temporary_password": "Password@123",
                    },
                )
                self.assertEqual(st, 403)

            # Admin cannot promote employee to admin or super_admin
            for target_role in ("admin", "super_admin"):
                st, _, _ = await asgi_call(
                    "PATCH",
                    f"/users/{emp_user.id}",
                    token=adm_tok,
                    json_body={"role": target_role},
                )
                self.assertEqual(st, 403)

            # Admin cannot modify, suspend, disable, or reset password of any Super Admin OR another Admin
            protected_targets = list(dict.fromkeys([sa_user.id, second_admin.id, *existing_sa_ids]))
            for target_uid in protected_targets:
                st, _, _ = await asgi_call("PATCH", f"/users/{target_uid}", token=adm_tok, json_body={"designation": "Hacked"})
                self.assertEqual(st, 403)
                st, _, _ = await asgi_call(
                    "POST",
                    f"/users/{target_uid}/suspend",
                    token=adm_tok,
                    json_body={"reason": "Should fail", "indefinite": True},
                )
                self.assertEqual(st, 403)
                st, _, _ = await asgi_call("POST", f"/users/{target_uid}/disable", token=adm_tok)
                self.assertEqual(st, 403)
                st, _, _ = await asgi_call(
                    "POST",
                    f"/users/{target_uid}/reset-password",
                    token=adm_tok,
                    json_body={"new_temporary_password": "Password@999"},
                )
                self.assertEqual(st, 403)

            # Admin cannot bulk import admin/super_admin
            st, _, _ = await asgi_call(
                "POST",
                "/admin/employees/bulk-import",
                token=adm_tok,
                json_body={
                    "employees": [
                        {
                            "full_name": "Bulk Escalate",
                            "email": "bulk-esc@technomold.com",
                            "role": "super_admin",
                            "temporary_password": "Password@123",
                        }
                    ]
                },
            )
            self.assertEqual(st, 403)

            # Admin cannot modify Super Admin role or grant admins.manage / system.health in RBAC matrix
            sa_role_row = db.query(Role).filter(Role.name == "super_admin").first()
            adm_role_row = db.query(Role).filter(Role.name == "admin").first()
            self.assertIsNotNone(sa_role_row)
            self.assertIsNotNone(adm_role_row)

            st, _, _ = await asgi_call(
                "PUT",
                f"/admin/rbac/roles/{sa_role_row.id}/permissions",
                token=adm_tok,
                json_body={"permissions": {"users.read": False}},
            )
            self.assertEqual(st, 403)

            st, _, _ = await asgi_call(
                "PUT",
                f"/admin/rbac/roles/{adm_role_row.id}/permissions",
                token=adm_tok,
                json_body={"permissions": {"admins.manage": True}},
            )
            self.assertEqual(st, 403)

            # Confirm escalation attempts generated audit logs
            esc_count = (
                db.query(AuditLog)
                .filter(AuditLog.action == "privilege_escalation_blocked")
                .count()
            )
            self.assertGreaterEqual(esc_count, 5)

            # 6. Legacy "admin" role check fixes: Super Admin succeeds cleanly everywhere Admin is allowed
            for endpoint in (
                "/admin/dashboard/overview",
                "/admin/rbac/matrix",
                "/admin/audit-logs",
                "/admin/organization-settings",
                "/admin/idle-approvals",
                "/attendance/admin/overview",
                "/attendance/admin/stale-shifts",
                "/activities/usage",
                "/settings/monitor",
            ):
                st, _, _ = await asgi_call("GET", endpoint, token=sa_tok)
                self.assertEqual(st, 200, f"Expected 200 for super_admin on {endpoint}, got {st}")

        finally:
            app.dependency_overrides = original_overrides
            db.close()
            outer_tx.rollback()
            conn.close()

        # Verify zero leftover rows persisted and existing Super Admin record(s) untouched in MySQL
        with engine.connect() as c:
            users_after = int(c.execute(text("SELECT COUNT(1) FROM users")).scalar() or 0)
            audit_after = int(c.execute(text("SELECT COUNT(1) FROM audit_logs")).scalar() or 0)
            sa_rows_after = c.execute(
                text(
                    "SELECT id, email, role, account_status, is_active, password_hash "
                    "FROM users WHERE role = 'super_admin' ORDER BY id"
                )
            ).fetchall()
        self.assertEqual(users_after, users_before)
        self.assertEqual(audit_after, audit_before)
        self.assertEqual(len(sa_rows_after), sa_before)
        self.assertEqual([tuple(r) for r in sa_rows_after], [tuple(r) for r in sa_rows_before])


if __name__ == "__main__":
    unittest.main()
