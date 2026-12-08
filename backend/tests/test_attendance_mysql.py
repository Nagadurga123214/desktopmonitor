"""Savepoint-isolated MySQL regression tests for Attendance & Shifts APIs."""

import asyncio
import json
import sys
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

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
    parsed = json.loads(raw_bytes.decode("utf-8")) if ("application/json" in ctype and raw_bytes) else raw_bytes.decode("utf-8", errors="replace")
    return response_status, response_headers, parsed


class AttendanceMySQLTests(unittest.TestCase):
    def test_mysql_attendance_history_report_summary_and_existing_records_unchanged(self):
        asyncio.run(self._run_suite())

    async def _run_suite(self):
        try:
            with engine.connect() as c:
                att_before = int(c.execute(text("SELECT COUNT(*) FROM attendance_records")).scalar() or 0)
                active_before = int(
                    c.execute(
                        text("SELECT COUNT(*) FROM attendance_records WHERE status IN ('working', 'on_break')")
                    ).scalar()
                    or 0
                )
                sample_existing = c.execute(
                    text("SELECT id, user_id, status, clock_out FROM attendance_records ORDER BY created_at DESC LIMIT 1")
                ).fetchone()
        except OperationalError as exc:
            self.skipTest(f"MySQL unavailable: {exc}")
            return

        conn = engine.connect()
        outer_tx = conn.begin()
        db = Session(bind=conn, join_transaction_mode="create_savepoint")
        original_overrides = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = lambda: db

        try:
            now = datetime.now(IST).replace(tzinfo=None, microsecond=0)
            today = now.date()
            pw_hash = hash_password("MysqlTest@123")
            emp_id = str(uuid.uuid4())
            hr_id = str(uuid.uuid4())

            db.add_all([
                User(
                    id=emp_id,
                    employee_code=f"EMP_{uuid.uuid4().hex[:6]}",
                    full_name="MySQL Attendance Tester",
                    email=f"emp_att_{uuid.uuid4().hex[:6]}@example.com",
                    role="employee",
                    department="Engineering",
                    designation="Engineer",
                    password_hash=pw_hash,
                    must_change_password=False,
                    account_status="approved",
                    is_active=True,
                    created_at=now,
                    updated_at=now,
                ),
                User(
                    id=hr_id,
                    employee_code=f"HR_{uuid.uuid4().hex[:6]}",
                    full_name="MySQL HR Tester",
                    email=f"hr_att_{uuid.uuid4().hex[:6]}@example.com",
                    role="hr",
                    department="HR",
                    designation="HR Manager",
                    password_hash=pw_hash,
                    must_change_password=False,
                    account_status="approved",
                    is_active=True,
                    created_at=now,
                    updated_at=now,
                ),
            ])
            db.flush()

            # Insert 105 historical shifts + 1 stale active shift (>13h) + 1 completed overnight shift
            rows = []
            for i in range(105):
                wd = today - timedelta(days=i + 3)
                cin = datetime.combine(wd, datetime.min.time()) + timedelta(hours=9)
                cout = cin + timedelta(hours=8)
                rows.append(
                    AttendanceRecord(
                        id=str(uuid.uuid4()),
                        user_id=emp_id,
                        work_date=wd,
                        status="completed",
                        clock_in=cin,
                        clock_out=cout,
                        total_break_seconds=900,
                        total_work_seconds=27900,
                        breaks=[],
                        auto_closed=False,
                        close_type="manual",
                        created_at=cin,
                        updated_at=cout,
                        open_flag=None,
                    )
                )

            ov_date = today - timedelta(days=2)
            ov_in = datetime.combine(ov_date, datetime.min.time()) + timedelta(hours=22)
            ov_out = ov_in + timedelta(hours=8)
            rows.append(
                AttendanceRecord(
                    id=str(uuid.uuid4()),
                    user_id=emp_id,
                    work_date=ov_date,
                    status="completed",
                    clock_in=ov_in,
                    clock_out=ov_out,
                    total_break_seconds=600,
                    total_work_seconds=28200,
                    breaks=[],
                    auto_closed=False,
                    close_type="manual",
                    created_at=ov_in,
                    updated_at=ov_out,
                    open_flag=None,
                )
            )

            stale_in = now - timedelta(hours=13)
            stale_id = str(uuid.uuid4())
            rows.append(
                AttendanceRecord(
                    id=stale_id,
                    user_id=emp_id,
                    work_date=stale_in.date(),
                    status="working",
                    clock_in=stale_in,
                    clock_out=None,
                    total_break_seconds=300,
                    total_work_seconds=None,
                    breaks=[],
                    auto_closed=False,
                    close_type=None,
                    created_at=stale_in,
                    updated_at=stale_in,
                    open_flag=True,
                )
            )
            db.add_all(rows)
            db.flush()

            emp_token = create_access_token({"sub": emp_id})
            hr_token = create_access_token({"sub": hr_id})

            # Verify limit=1000 -> 422, limit=100 -> 200 across 2 batches
            s422, _, _ = await asgi_call("GET", "/attendance/history?limit=1000", token=emp_token)
            self.assertEqual(s422, 422)

            s1, _, b1 = await asgi_call("GET", "/attendance/history?limit=100&offset=0", token=emp_token)
            s2, _, b2 = await asgi_call("GET", "/attendance/history?limit=100&offset=100", token=emp_token)
            self.assertEqual(s1, 200)
            self.assertEqual(s2, 200)
            self.assertEqual(b1["total_count"], 107)
            self.assertEqual(len(b1["data"]), 100)
            self.assertEqual(len(b2["data"]), 7)

            # Verify /attendance/report and /attendance/summary return HTTP 200
            sr, _, br = await asgi_call("GET", "/attendance/report?page=1&page_size=20", token=emp_token)
            ss, _, bs = await asgi_call("GET", "/attendance/summary", token=emp_token)
            self.assertEqual(sr, 200)
            self.assertEqual(ss, 200)
            self.assertEqual(br["total_count"], 107)
            self.assertEqual(bs["total_records"], 107)
            self.assertEqual(bs["active_count"], 1)
            self.assertGreaterEqual(bs["overnight_count"], 1)

            # Verify HR can read stale shifts and stale shift is NOT modified
            sh, _, bh = await asgi_call("GET", "/attendance/admin/stale-shifts?threshold_hours=12", token=hr_token)
            self.assertEqual(sh, 200)
            self.assertTrue(any(item["id"] == stale_id for item in bh["data"]))

            stale_db = db.query(AttendanceRecord).filter(AttendanceRecord.id == stale_id).first()
            self.assertEqual(stale_db.status, "working")
            self.assertIsNone(stale_db.clock_out)
            self.assertFalse(stale_db.auto_closed)

            # If there was an existing record in MySQL, verify reading real employee's history also returns 200
            if sample_existing is not None:
                existing_user_id = sample_existing[1]
                existing_token = create_access_token({"sub": existing_user_id})
                sx, _, bx = await asgi_call("GET", "/attendance/history?limit=100", token=existing_user_id and existing_token)
                # Approved/active user gets 200; inactive/pending user gets 403
                self.assertIn(sx, (200, 403))
                if sx == 200:
                    self.assertIsInstance(bx["data"], list)
        finally:
            app.dependency_overrides.clear()
            app.dependency_overrides.update(original_overrides)
            db.close()
            outer_tx.rollback()
            conn.close()

        # Verify existing MySQL attendance records remain completely unchanged
        with engine.connect() as c:
            att_after = int(c.execute(text("SELECT COUNT(*) FROM attendance_records")).scalar() or 0)
            active_after = int(
                c.execute(
                    text("SELECT COUNT(*) FROM attendance_records WHERE status IN ('working', 'on_break')")
                ).scalar()
                or 0
            )
            self.assertEqual(att_before, att_after)
            self.assertEqual(active_before, active_after)
            if sample_existing is not None:
                sample_after = c.execute(
                    text("SELECT id, user_id, status, clock_out FROM attendance_records WHERE id = :id"),
                    {"id": sample_existing[0]},
                ).fetchone()
                self.assertEqual(tuple(sample_existing), tuple(sample_after))


if __name__ == "__main__":
    unittest.main()
