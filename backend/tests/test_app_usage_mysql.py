"""Savepoint-isolated MySQL regression tests for App & Web Usage ingestion and reporting."""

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
from app.models import AppUsage, AttendanceRecord, User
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


class AppUsageMySQLTests(unittest.TestCase):
    def test_app_usage_end_to_end_mysql_persistence_and_isolation(self):
        asyncio.run(self._run_suite())

    async def _run_suite(self):
        try:
            with engine.connect() as c:
                att_before = int(c.execute(text("SELECT COUNT(*) FROM attendance_records")).scalar() or 0)
                usage_before = int(c.execute(text("SELECT COUNT(*) FROM app_usage")).scalar() or 0)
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
            pw_hash = hash_password("UsageTest@123")

            emp_a = str(uuid.uuid4())
            emp_b = str(uuid.uuid4())
            shift_a = str(uuid.uuid4())

            db.add_all([
                User(
                    id=emp_a,
                    employee_code=f"USA_{uuid.uuid4().hex[:5]}",
                    full_name="Usage Employee A",
                    email=f"usage_a_{uuid.uuid4().hex[:6]}@example.com",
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
                    id=emp_b,
                    employee_code=f"USB_{uuid.uuid4().hex[:5]}",
                    full_name="Usage Employee B",
                    email=f"usage_b_{uuid.uuid4().hex[:6]}@example.com",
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
            ])
            db.flush()

            db.add(
                AttendanceRecord(
                    id=shift_a,
                    user_id=emp_a,
                    work_date=today,
                    status="working",
                    clock_in=now - timedelta(minutes=15),
                    clock_out=None,
                    total_break_seconds=0,
                    total_work_seconds=None,
                    breaks=[],
                    auto_closed=False,
                    close_type=None,
                    created_at=now - timedelta(minutes=15),
                    updated_at=now - timedelta(minutes=15),
                    open_flag=True,
                )
            )
            db.flush()

            token_a = create_access_token({"sub": emp_a})
            token_b = create_access_token({"sub": emp_b})

            # 1. Before any samples arrive, GET /activities/usage reports working shift + 0 samples
            st_pre, _, pre_body = await asgi_call(
                "GET",
                f"/activities/usage?employee_id={emp_a}&date={today.isoformat()}",
                token=token_a,
            )
            self.assertEqual(st_pre, 200)
            self.assertEqual(pre_body["total_count"], 0)
            self.assertEqual(pre_body["summary"]["attendance_status"], "working")
            self.assertEqual(pre_body["summary"]["active_attendance_id"], shift_a)
            self.assertIsNone(pre_body["summary"]["last_sample_at"])

            # 2. Check /attendance/today matches flat AttendanceRecordOut
            st_att, _, att_body = await asgi_call("GET", "/attendance/today", token=token_a)
            self.assertEqual(st_att, 200)
            self.assertEqual(att_body["id"], shift_a)
            self.assertEqual(att_body["status"], "working")

            # 3. Post activity batch (both desktop app and browser domain)
            t1 = (now - timedelta(seconds=90)).replace(tzinfo=IST).isoformat()
            t2 = (now - timedelta(seconds=60)).replace(tzinfo=IST).isoformat()
            batch_payload = {
                "items": [
                    {
                        "attendance_id": shift_a,
                        "app_name": "VS Code",
                        "window_title": "agent.py - TIME_DOCTOR",
                        "domain": None,
                        "started_at": t1,
                        "duration_seconds": 30,
                    },
                    {
                        "attendance_id": shift_a,
                        "app_name": "Google Chrome",
                        "window_title": "GitHub",
                        "domain": "https://github.com/org/repo?tab=1",
                        "started_at": t2,
                        "duration_seconds": 30,
                    },
                ]
            }
            st_post, _, post_body = await asgi_call(
                "POST", "/activities/batch", token=token_a, json_body=batch_payload
            )
            self.assertEqual(st_post, 200)
            self.assertEqual(post_body["accepted_count"], 2)
            self.assertEqual(post_body["deduplicated_count"], 0)

            # Re-posting identical batch deduplicates cleanly
            st_dup, _, dup_body = await asgi_call(
                "POST", "/activities/batch", token=token_a, json_body=batch_payload
            )
            self.assertEqual(st_dup, 200)
            self.assertEqual(dup_body["accepted_count"], 0)
            self.assertEqual(dup_body["deduplicated_count"], 2)

            # 4. Verify persisted rows in MySQL and GET /activities/usage
            saved_rows = db.query(AppUsage).filter(AppUsage.user_id == emp_a).all()
            self.assertEqual(len(saved_rows), 2)

            st_get, _, get_body = await asgi_call(
                "GET",
                f"/activities/usage?employee_id={emp_a}&date={today.isoformat()}&limit=2000",
                token=token_a,
            )
            self.assertEqual(st_get, 200)
            self.assertEqual(get_body["total_count"], 2)
            self.assertEqual(len(get_body["data"]), 2)
            self.assertEqual(get_body["summary"]["total_seconds"], 60)
            self.assertEqual(get_body["summary"]["web_seconds"], 30)
            self.assertEqual(get_body["summary"]["productive_seconds"], 60)
            self.assertEqual(len(get_body["summary"]["top_apps"]), 2)
            self.assertEqual(len(get_body["summary"]["top_websites"]), 1)
            self.assertEqual(get_body["summary"]["top_websites"][0]["domain"], "github.com")
            self.assertIsNotNone(get_body["summary"]["last_sample_at"])

            # 5. Employee B cannot inspect Employee A's usage (403)
            st_forb, _, _ = await asgi_call(
                "GET",
                f"/activities/usage?employee_id={emp_a}&date={today.isoformat()}",
                token=token_b,
            )
            self.assertEqual(st_forb, 403)

            # 6. Browser extension chunked sync (140 UTC-timestamped items + 1 intra-batch duplicate)
            base_utc = datetime.combine(today, datetime.min.time(), tzinfo=IST).astimezone(timezone.utc) + timedelta(hours=1)
            ext_items = [
                {
                    "attendance_id": shift_a,
                    "app_name": "Google Chrome",
                    "window_title": None,
                    "domain": "stackoverflow.com" if i % 2 == 0 else "react.dev",
                    "started_at": (base_utc + timedelta(minutes=i)).isoformat().replace("+00:00", "Z"),
                    "duration_seconds": 60,
                }
                for i in range(140)
            ]
            # Include an intra-batch duplicate of item 0
            ext_items.append(dict(ext_items[0]))

            total_ext_accepted = 0
            total_ext_dedup = 0
            for idx in range(0, len(ext_items), 50):
                chunk = ext_items[idx : idx + 50]
                st_c, _, body_c = await asgi_call(
                    "POST",
                    "/activities/batch",
                    token=token_a,
                    json_body={"items": chunk},
                )
                self.assertEqual(st_c, 200)
                total_ext_accepted += body_c["accepted_count"]
                total_ext_dedup += body_c["deduplicated_count"]

            self.assertEqual(total_ext_accepted, 140)
            self.assertEqual(total_ext_dedup, 1)

            st_after, _, body_after = await asgi_call(
                "GET",
                f"/activities/usage?employee_id={emp_a}&date={today.isoformat()}&limit=2000",
                token=token_a,
            )
            self.assertEqual(st_after, 200)
            self.assertEqual(body_after["total_count"], 142)
            self.assertEqual(body_after["summary"]["total_seconds"], 60 + 140 * 60)
            self.assertEqual(len(body_after["summary"]["top_websites"]), 3)
        finally:
            app.dependency_overrides.clear()
            app.dependency_overrides.update(original_overrides)
            db.close()
            outer_tx.rollback()
            conn.close()

        with engine.connect() as c:
            att_after = int(c.execute(text("SELECT COUNT(*) FROM attendance_records")).scalar() or 0)
            usage_after = int(c.execute(text("SELECT COUNT(*) FROM app_usage")).scalar() or 0)
            self.assertEqual(att_before, att_after)
            self.assertEqual(usage_before, usage_after)


if __name__ == "__main__":
    unittest.main()
