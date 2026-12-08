"""Savepoint-isolated MySQL regression tests for Employee Profile APIs."""

import asyncio
import base64
import json
import os
import sys
import tempfile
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
from app.models import User
from app.security import create_access_token, hash_password

IST = timezone(timedelta(hours=5, minutes=30))
# Valid 1x1 PNG image bytes
TINY_PNG_B64 = base64.b64encode(
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
    b"\x00\x00\x03\x01\x01\x00\xc9\xfe\x92\xef\x00\x00\x00\x00IEND\xaeB`\x82"
).decode("ascii")


async def asgi_call(method: str, path: str, token: str | None = None, json_body: dict | None = None):
    body_bytes = b""
    headers = []
    if json_body is not None:
        body_bytes = json.dumps(json_body).encode("utf-8")
        headers.append((b"content-type", b"application/json"))
    if token:
        headers.append((b"authorization", f"Bearer {token}".encode("utf-8")))

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method.upper(),
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("utf-8"),
        "query_string": b"",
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
    if "application/json" in ctype and raw_bytes:
        parsed = json.loads(raw_bytes.decode("utf-8"))
    elif ctype.startswith("image/"):
        parsed = raw_bytes
    else:
        parsed = raw_bytes.decode("utf-8", errors="replace")
    return response_status, response_headers, parsed


class EmployeeProfileMySQLTests(unittest.TestCase):
    def test_profile_fetch_edit_avatar_and_permissions_mysql(self):
        asyncio.run(self._run_suite())

    async def _run_suite(self):
        try:
            with engine.connect() as c:
                users_before = int(c.execute(text("SELECT COUNT(*) FROM users")).scalar() or 0)
        except OperationalError as exc:
            self.skipTest(f"MySQL unavailable: {exc}")
            return

        conn = engine.connect()
        outer_tx = conn.begin()
        db = Session(bind=conn, join_transaction_mode="create_savepoint")
        original_overrides = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = lambda: db

        prev_avatar_dir = os.environ.get("AVATAR_STORAGE_DIR")
        with tempfile.TemporaryDirectory() as tmp_avatar_dir:
            os.environ["AVATAR_STORAGE_DIR"] = tmp_avatar_dir
            try:
                now = datetime.now(IST).replace(tzinfo=None, microsecond=0)
                pw_hash = hash_password("ProfileTest@123")
                emp_id = str(uuid.uuid4())
                other_id = str(uuid.uuid4())
                emp_code = f"EMP_{uuid.uuid4().hex[:6]}"
                other_code = f"OTH_{uuid.uuid4().hex[:6]}"

                db.add_all([
                    User(
                        id=emp_id,
                        employee_code=emp_code,
                        full_name="Original Employee",
                        email=f"emp_prof_{uuid.uuid4().hex[:6]}@example.com",
                        phone="+91 9876543210",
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
                        id=other_id,
                        employee_code=other_code,
                        full_name="Other Employee",
                        email=f"oth_prof_{uuid.uuid4().hex[:6]}@example.com",
                        phone=None,
                        role="employee",
                        department="Operations",
                        designation="Analyst",
                        password_hash=pw_hash,
                        must_change_password=False,
                        account_status="approved",
                        is_active=True,
                        created_at=now,
                        updated_at=now,
                    ),
                ])
                db.flush()

                emp_token = create_access_token({"sub": emp_id})

                # 1. Unauthenticated access rejected
                st_unauth, _, _ = await asgi_call("GET", "/auth/me")
                self.assertIn(st_unauth, (401, 403))

                # 2. Fetch own profile from MySQL
                st_me, _, body_me = await asgi_call("GET", "/auth/me", token=emp_token)
                self.assertEqual(st_me, 200)
                self.assertEqual(body_me["id"], emp_id)
                self.assertEqual(body_me["full_name"], "Original Employee")
                self.assertEqual(body_me["employee_code"], emp_code)
                self.assertEqual(body_me["department"], "Engineering")

                # 3. Update permitted fields and verify persistence in MySQL
                st_patch, _, body_patch = await asgi_call(
                    "PATCH",
                    "/auth/me",
                    token=emp_token,
                    json_body={"full_name": "Updated Employee", "phone": "+91 9988776655"},
                )
                self.assertEqual(st_patch, 200)
                self.assertEqual(body_patch["full_name"], "Updated Employee")
                self.assertEqual(body_patch["phone"], "+91 9988776655")
                self.assertEqual(body_patch["role"], "employee")
                self.assertEqual(body_patch["employee_code"], emp_code)

                # Confirm persistence via subsequent GET /auth/me
                st_me2, _, body_me2 = await asgi_call("GET", "/auth/me", token=emp_token)
                self.assertEqual(st_me2, 200)
                self.assertEqual(body_me2["full_name"], "Updated Employee")
                self.assertEqual(body_me2["phone"], "+91 9988776655")

                # 4. Self-privilege escalation / locked field tampering rejected with 422
                for forbidden_payload in (
                    {"role": "admin"},
                    {"employee_code": "HACKED"},
                    {"department": "Executive"},
                    {"email": "hacker@example.com"},
                    {"is_active": False},
                ):
                    st_forb, _, _ = await asgi_call(
                        "PATCH",
                        "/auth/me",
                        token=emp_token,
                        json_body=forbidden_payload,
                    )
                    self.assertEqual(st_forb, 422)

                # 5. Unauthorized user cannot modify another employee's profile via /users/{id}
                st_other, _, _ = await asgi_call(
                    "PATCH",
                    f"/users/{other_id}",
                    token=emp_token,
                    json_body={"full_name": "Tampered Name"},
                )
                self.assertEqual(st_other, 403)
                other_row = db.query(User).filter(User.id == other_id).first()
                self.assertEqual(other_row.full_name, "Other Employee")

                # 6. Upload, fetch, and delete avatar via FastAPI
                st_av_up, _, body_av_up = await asgi_call(
                    "POST",
                    "/auth/me/avatar",
                    token=emp_token,
                    json_body={"image_base64": f"data:image/png;base64,{TINY_PNG_B64}"},
                )
                self.assertEqual(st_av_up, 200)
                self.assertTrue(body_av_up["avatar_url"].startswith(f"/auth/avatars/{emp_id}"))

                avatar_path_only = body_av_up["avatar_url"].split("?", 1)[0]
                st_av_get, hdr_av, raw_av = await asgi_call("GET", avatar_path_only)
                self.assertEqual(st_av_get, 200)
                self.assertEqual(hdr_av.get("content-type"), "image/png")
                self.assertTrue(raw_av.startswith(b"\x89PNG"))

                st_av_del, _, body_av_del = await asgi_call(
                    "DELETE", "/auth/me/avatar", token=emp_token
                )
                self.assertEqual(st_av_del, 200)
                self.assertIsNone(body_av_del["avatar_url"])
            finally:
                if prev_avatar_dir is None:
                    os.environ.pop("AVATAR_STORAGE_DIR", None)
                else:
                    os.environ["AVATAR_STORAGE_DIR"] = prev_avatar_dir
                app.dependency_overrides.clear()
                app.dependency_overrides.update(original_overrides)
                db.close()
                outer_tx.rollback()
                conn.close()

        with engine.connect() as c:
            users_after = int(c.execute(text("SELECT COUNT(*) FROM users")).scalar() or 0)
            self.assertEqual(users_before, users_after)


if __name__ == "__main__":
    unittest.main()
