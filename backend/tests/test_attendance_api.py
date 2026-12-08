"""ASGI regression tests for Attendance & Shifts pagination, filters, stale/overnight shifts, and RBAC."""

import asyncio
import json
import sys
import unittest
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.deps import get_db
from app.main import app
from app.models import AttendanceCorrection, AttendanceRecord, User
from app.security import create_access_token, hash_password

IST = timezone(timedelta(hours=5, minutes=30))


async def asgi_call(
    method: str,
    path: str,
    token: str | None = None,
    json_body: dict | None = None,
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
        "server": ("127.0.0.1", 8000),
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


def create_sqlite_test_engine():
    eng = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    with eng.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE users (
                    id CHAR(36) PRIMARY KEY,
                    employee_code VARCHAR(50) UNIQUE,
                    full_name VARCHAR(150) NOT NULL,
                    email VARCHAR(255) UNIQUE NOT NULL,
                    phone VARCHAR(30),
                    avatar_url VARCHAR(500),
                    designation VARCHAR(100),
                    department VARCHAR(100),
                    role VARCHAR(20) NOT NULL,
                    password_hash VARCHAR(255) NOT NULL,
                    must_change_password BOOLEAN NOT NULL,
                    account_status VARCHAR(20) NOT NULL,
                    is_active BOOLEAN NOT NULL,
                    approved_by CHAR(36),
                    approved_at DATETIME,
                    suspended_at DATETIME,
                    suspended_until DATETIME,
                    suspension_reason VARCHAR(300),
                    suspended_by CHAR(36),
                    last_login_at DATETIME,
                    department_id CHAR(36),
                    team_id CHAR(36),
                    reporting_manager_id CHAR(36),
                    hr_id CHAR(36),
                    team_lead_id CHAR(36),
                    shift_id CHAR(36),
                    employment_status VARCHAR(30) NOT NULL DEFAULT 'full_time',
                    created_at DATETIME NOT NULL,
                    updated_at DATETIME NOT NULL
                )
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE TABLE attendance_records (
                    id CHAR(36) PRIMARY KEY,
                    user_id CHAR(36) NOT NULL,
                    work_date DATE NOT NULL,
                    status VARCHAR(20) NOT NULL,
                    clock_in DATETIME NOT NULL,
                    clock_out DATETIME,
                    current_break_start DATETIME,
                    total_break_seconds INTEGER NOT NULL,
                    total_work_seconds INTEGER,
                    breaks JSON NOT NULL,
                    notes TEXT,
                    auto_closed BOOLEAN NOT NULL,
                    close_type VARCHAR(20),
                    corrected_by CHAR(36),
                    corrected_at DATETIME,
                    correction_reason TEXT,
                    created_at DATETIME NOT NULL,
                    updated_at DATETIME NOT NULL,
                    open_flag BOOLEAN
                )
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE TABLE attendance_corrections (
                    id CHAR(36) PRIMARY KEY,
                    attendance_id CHAR(36) NOT NULL,
                    user_id CHAR(36) NOT NULL,
                    action VARCHAR(20) NOT NULL,
                    old_status VARCHAR(20),
                    old_clock_out DATETIME,
                    new_clock_out DATETIME NOT NULL,
                    old_total_work_seconds INTEGER,
                    new_total_work_seconds INTEGER,
                    reason TEXT NOT NULL,
                    performed_by CHAR(36),
                    created_at DATETIME NOT NULL
                )
                """
            )
        )
        conn.execute(
            text(
                """
                CREATE TABLE attendance_recheckin_requests (
                    id CHAR(36) PRIMARY KEY,
                    employee_id CHAR(36) NOT NULL,
                    attendance_id CHAR(36) NOT NULL UNIQUE,
                    working_date DATE NOT NULL,
                    previous_checkout_at DATETIME NOT NULL,
                    requested_at DATETIME NOT NULL,
                    status VARCHAR(20) NOT NULL,
                    reviewed_by CHAR(36),
                    reviewed_at DATETIME,
                    rejection_reason TEXT,
                    consumed_attendance_id CHAR(36),
                    created_at DATETIME NOT NULL,
                    updated_at DATETIME NOT NULL
                )
                """
            )
        )
    return eng


class AttendanceApiTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_sqlite_test_engine()
        self.db = Session(bind=self.engine)
        self.original_overrides = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = lambda: self.db

        now = datetime.now(IST).replace(tzinfo=None, microsecond=0)
        self.now = now
        self.today = now.date()
        pw_hash = hash_password("TestPass@123")

        self.emp_id = str(uuid.uuid4())
        self.hr_id = str(uuid.uuid4())
        self.admin_id = str(uuid.uuid4())

        self.db.add_all([
            User(
                id=self.emp_id,
                employee_code="EMP001",
                full_name="Test Employee",
                email="emp_att@example.com",
                role="employee",
                department="Engineering",
                designation="Developer",
                password_hash=pw_hash,
                must_change_password=False,
                account_status="approved",
                is_active=True,
                created_at=now,
                updated_at=now,
            ),
            User(
                id=self.hr_id,
                employee_code="HR001",
                full_name="Test HR",
                email="hr_att@example.com",
                role="hr",
                department="Human Resources",
                designation="HR Lead",
                password_hash=pw_hash,
                must_change_password=False,
                account_status="approved",
                is_active=True,
                created_at=now,
                updated_at=now,
            ),
            User(
                id=self.admin_id,
                employee_code="ADM001",
                full_name="Test Admin",
                email="admin_att@example.com",
                role="admin",
                department="Management",
                designation="Admin",
                password_hash=pw_hash,
                must_change_password=False,
                account_status="approved",
                is_active=True,
                created_at=now,
                updated_at=now,
            ),
        ])
        self.db.commit()

        self.emp_token = create_access_token({"sub": self.emp_id})
        self.hr_token = create_access_token({"sub": self.hr_id})
        self.admin_token = create_access_token({"sub": self.admin_id})

    def tearDown(self):
        app.dependency_overrides.clear()
        app.dependency_overrides.update(self.original_overrides)
        self.db.close()
        self.engine.dispose()

    def _seed_records(self, count: int):
        """Seed completed historical shifts + 1 completed overnight shift + 1 stale active overnight shift."""
        records = []
        for i in range(count):
            work_dt = self.today - timedelta(days=i + 3)
            cin = datetime.combine(work_dt, datetime.min.time()) + timedelta(hours=9)
            cout = cin + timedelta(hours=8, minutes=30)
            records.append(
                AttendanceRecord(
                    id=str(uuid.uuid4()),
                    user_id=self.emp_id,
                    work_date=work_dt,
                    status="completed",
                    clock_in=cin,
                    clock_out=cout,
                    current_break_start=None,
                    total_break_seconds=1800,
                    total_work_seconds=28800,
                    breaks=[],
                    auto_closed=False,
                    close_type="manual",
                    created_at=cin,
                    updated_at=cout,
                    open_flag=None,
                )
            )

        # Completed overnight shift (started 2 days ago 22:00 IST, ended next day 06:00 IST)
        overnight_date = self.today - timedelta(days=2)
        ov_in = datetime.combine(overnight_date, datetime.min.time()) + timedelta(hours=22)
        ov_out = ov_in + timedelta(hours=8)
        self.completed_overnight_id = str(uuid.uuid4())
        records.append(
            AttendanceRecord(
                id=self.completed_overnight_id,
                user_id=self.emp_id,
                work_date=overnight_date,
                status="completed",
                clock_in=ov_in,
                clock_out=ov_out,
                current_break_start=None,
                total_break_seconds=900,
                total_work_seconds=27900,
                breaks=[],
                auto_closed=False,
                close_type="manual",
                created_at=ov_in,
                updated_at=ov_out,
                open_flag=None,
            )
        )

        # Stale active overnight shift (started 15 hours ago, NOT auto-closed)
        stale_in = self.now - timedelta(hours=15)
        self.stale_shift_id = str(uuid.uuid4())
        records.append(
            AttendanceRecord(
                id=self.stale_shift_id,
                user_id=self.emp_id,
                work_date=stale_in.date(),
                status="working",
                clock_in=stale_in,
                clock_out=None,
                current_break_start=None,
                total_break_seconds=600,
                total_work_seconds=None,
                breaks=[],
                auto_closed=False,
                close_type=None,
                created_at=stale_in,
                updated_at=stale_in,
                open_flag=True,
            )
        )

        self.db.add_all(records)
        self.db.commit()
        return len(records)

    def test_pagination_limit_validation_and_batched_history(self):
        async def run():
            total_seeded = self._seed_records(125)  # 125 + 2 = 127 records

            # 1. Sending limit=1000 must still be rejected with 422 (backend enforces le=100)
            st_422, _, body_422 = await asgi_call(
                "GET", "/attendance/history?limit=1000", token=self.emp_token
            )
            self.assertEqual(st_422, 422)
            self.assertIn("100", json.dumps(body_422))

            # 2. Sending limit=100 returns HTTP 200 and first batch
            st_1, _, body_1 = await asgi_call(
                "GET", "/attendance/history?limit=100&offset=0", token=self.emp_token
            )
            self.assertEqual(st_1, 200)
            self.assertEqual(body_1["limit"], 100)
            self.assertEqual(body_1["offset"], 0)
            self.assertEqual(body_1["total_count"], total_seeded)
            self.assertEqual(len(body_1["data"]), 100)

            # 3. Second batch with offset=100 retrieves remaining 27 records with zero overlap
            st_2, _, body_2 = await asgi_call(
                "GET", "/attendance/history?limit=100&offset=100", token=self.emp_token
            )
            self.assertEqual(st_2, 200)
            self.assertEqual(body_2["total_count"], total_seeded)
            self.assertEqual(len(body_2["data"]), total_seeded - 100)

            ids_1 = {r["id"] for r in body_1["data"]}
            ids_2 = {r["id"] for r in body_2["data"]}
            self.assertEqual(len(ids_1 & ids_2), 0)
            self.assertEqual(len(ids_1 | ids_2), total_seeded)

            # 4. Report endpoint enforces page_size <= 100 and returns paginated results
            st_rep_422, _, _ = await asgi_call(
                "GET", "/attendance/report?page=1&page_size=1000", token=self.emp_token
            )
            self.assertEqual(st_rep_422, 422)

            st_rep_ok, _, rep_body = await asgi_call(
                "GET", "/attendance/report?page=2&page_size=50", token=self.emp_token
            )
            self.assertEqual(st_rep_ok, 200)
            self.assertEqual(rep_body["page"], 2)
            self.assertEqual(rep_body["page_size"], 50)
            self.assertEqual(rep_body["total_count"], total_seeded)
            self.assertEqual(len(rep_body["data"]), 50)

        asyncio.run(run())

    def test_date_filters_overnight_stale_and_no_auto_modification(self):
        async def run():
            total_seeded = self._seed_records(5)

            # Invalid custom date range -> 422
            st_inv, _, _ = await asgi_call(
                "GET",
                f"/attendance/history?start_date={self.today}&end_date={self.today - timedelta(days=1)}",
                token=self.emp_token,
            )
            self.assertEqual(st_inv, 422)

            # Today filter includes active stale/overnight shift without modifying it
            st_today, _, today_body = await asgi_call(
                "GET",
                f"/attendance/history?limit=100&start_date={self.today}&end_date={self.today}",
                token=self.emp_token,
            )
            self.assertEqual(st_today, 200)
            today_ids = {r["id"] for r in today_body["data"]}
            self.assertIn(self.stale_shift_id, today_ids)

            # Summary across full period counts completed, active, and overnight shifts
            earliest = (self.today - timedelta(days=30)).isoformat()
            st_sum, _, sum_body = await asgi_call(
                "GET",
                f"/attendance/summary?start_date={earliest}&end_date={self.today.isoformat()}",
                token=self.emp_token,
            )
            self.assertEqual(st_sum, 200)
            self.assertEqual(sum_body["total_records"], total_seeded)
            self.assertEqual(sum_body["completed_count"], 6)
            self.assertEqual(sum_body["active_count"], 1)
            # 1 completed overnight shift + 1 active stale shift if started before today
            expected_overnight = 2 if (self.now - timedelta(hours=15)).date() < self.today else 1
            self.assertEqual(sum_body["overnight_count"], expected_overnight)
            self.assertGreater(sum_body["total_work_seconds"], 6 * 27900)

            # Verify stale shift was NOT auto-closed or modified in database
            stale_row = (
                self.db.query(AttendanceRecord)
                .filter(AttendanceRecord.id == self.stale_shift_id)
                .first()
            )
            self.assertIsNotNone(stale_row)
            self.assertEqual(stale_row.status, "working")
            self.assertIsNone(stale_row.clock_out)
            self.assertFalse(stale_row.auto_closed)

        asyncio.run(run())

    def test_hr_admin_permissions_and_audit_trail_preserved(self):
        async def run():
            self._seed_records(2)

            # Employee is forbidden from HR/Admin stale-shifts & correction endpoints
            st_emp_stale, _, _ = await asgi_call(
                "GET", "/attendance/admin/stale-shifts?threshold_hours=12", token=self.emp_token
            )
            self.assertEqual(st_emp_stale, 403)

            st_emp_corr, _, _ = await asgi_call(
                "POST",
                f"/attendance/admin/{self.stale_shift_id}/correction",
                token=self.emp_token,
                json_body={
                    "clock_out": (self.now - timedelta(hours=1)).replace(tzinfo=IST).isoformat(),
                    "reason": "Unauthorized attempt",
                },
            )
            self.assertEqual(st_emp_corr, 403)

            # HR can view stale shifts (read-only) and record remains active
            st_hr_stale, _, hr_stale_body = await asgi_call(
                "GET", "/attendance/admin/stale-shifts?threshold_hours=12", token=self.hr_token
            )
            self.assertEqual(st_hr_stale, 200)
            self.assertEqual(hr_stale_body["total_count"], 1)
            self.assertEqual(hr_stale_body["data"][0]["id"], self.stale_shift_id)

            # HR can correct checkout and immutable audit entry is saved
            corrected_out = (self.now - timedelta(hours=2)).replace(tzinfo=IST).isoformat()
            st_fix, _, fix_body = await asgi_call(
                "POST",
                f"/attendance/admin/{self.stale_shift_id}/correction",
                token=self.hr_token,
                json_body={
                    "clock_out": corrected_out,
                    "reason": "Employee forgot to punch out at shift end",
                },
            )
            self.assertEqual(st_fix, 200)
            self.assertEqual(fix_body["data"]["close_type"], "hr_corrected")

            st_audit, _, audit_body = await asgi_call(
                "GET",
                f"/attendance/admin/{self.stale_shift_id}/corrections",
                token=self.hr_token,
            )
            self.assertEqual(st_audit, 200)
            self.assertEqual(audit_body["total_count"], 1)
            self.assertEqual(audit_body["data"][0]["action"], "hr_correction")
            self.assertEqual(audit_body["data"][0]["performed_by"], self.hr_id)

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
