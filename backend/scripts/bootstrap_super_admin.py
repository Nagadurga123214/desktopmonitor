"""Secure one-time CLI bootstrap utility for creating the initial Super Administrator account.

Usage examples:
    python scripts/bootstrap_super_admin.py --check-only
    python scripts/bootstrap_super_admin.py --email owner@company.com --full-name "Platform Owner"
    python scripts/bootstrap_super_admin.py --email owner@company.com --full-name "Platform Owner" --password-env SUPER_ADMIN_PASSWORD

Security properties:
- Never stores or hardcodes default passwords or bootstrap tokens.
- Inspects MySQL first and refuses if any `super_admin` account already exists.
- Never auto-promotes or alters any existing Administrator or employee record.
- Validates password length (12-72 bytes) and character diversity, hashing via bcrypt.
- Logs a `super_admin_bootstrapped` security event into `audit_logs`.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import getpass
import os
import re
import sys
import uuid
from pathlib import Path
from typing import Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import SessionLocal
from app.models import Shift, User
from app.security import hash_password
from app.services.audit_service import record_audit_log

IST = timezone(timedelta(hours=5, minutes=30))
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class BootstrapError(RuntimeError):
    """Raised when one-time Super Admin bootstrap preconditions or validations fail."""


def _now_ist() -> datetime:
    return datetime.now(IST).replace(tzinfo=None)


def validate_bootstrap_password(password: str) -> None:
    """Enforce strong initial Super Admin password policy and bcrypt 72-byte ceiling."""
    if not password or len(password) < 12:
        raise BootstrapError("Super Admin password must be at least 12 characters long.")
    if len(password.encode("utf-8")) > 72:
        raise BootstrapError("Super Admin password cannot exceed 72 UTF-8 bytes.")
    has_upper = any(c.isupper() for c in password)
    has_lower = any(c.islower() for c in password)
    has_digit = any(c.isdigit() for c in password)
    has_symbol = any(not c.isalnum() for c in password)
    if not (has_upper and has_lower and has_digit and has_symbol):
        raise BootstrapError(
            "Password must contain uppercase, lowercase, digit, and special character."
        )


def inspect_super_admin_state(db: Session) -> dict:
    """Return current privileged account counts without modifying MySQL."""
    super_admins = db.query(User).filter(User.role == "super_admin").all()
    admins = db.query(User).filter(User.role == "admin").all()
    return {
        "super_admin_count": len(super_admins),
        "admin_count": len(admins),
        "super_admin_emails": [u.email for u in super_admins],
    }


def bootstrap_super_admin_account(
    db: Session,
    *,
    email: str,
    full_name: str,
    password: str,
    employee_code: Optional[str] = None,
    must_change_password: bool = False,
    commit: bool = True,
) -> User:
    """Create the initial Super Administrator account if and only if none exists."""
    state = inspect_super_admin_state(db)
    if state["super_admin_count"] > 0:
        raise BootstrapError(
            "Bootstrap aborted: a super_admin account already exists in MySQL. "
            "Use the Super Admin Governance console to create additional accounts."
        )

    clean_email = (email or "").strip().lower()
    if not EMAIL_RE.match(clean_email):
        raise BootstrapError("A valid email address is required for Super Admin bootstrap.")

    clean_name = (full_name or "").strip()
    if len(clean_name) < 2:
        raise BootstrapError("Full name must be at least 2 characters.")

    validate_bootstrap_password(password)

    existing_email = db.query(User).filter(User.email == clean_email).first()
    if existing_email is not None:
        raise BootstrapError(
            f"Bootstrap aborted: email '{clean_email}' already belongs to an existing "
            f"'{existing_email.role}' account. Existing accounts are never auto-promoted."
        )

    clean_code = (employee_code or "").strip() or None
    if clean_code:
        existing_code = db.query(User).filter(User.employee_code == clean_code).first()
        if existing_code is not None:
            raise BootstrapError(f"Employee code '{clean_code}' is already in use.")

    def_shift = db.query(Shift).filter(Shift.is_default.is_(True)).first()
    now = _now_ist()
    user = User(
        id=str(uuid.uuid4()),
        employee_code=clean_code,
        full_name=clean_name,
        email=clean_email,
        role="super_admin",
        designation="Platform Super Administrator",
        department="Executive",
        shift_id=def_shift.id if def_shift else None,
        employment_status="full_time",
        password_hash=hash_password(password),
        must_change_password=bool(must_change_password),
        account_status="approved",
        is_active=True,
        approved_at=now,
        created_at=now,
        updated_at=now,
    )
    db.add(user)
    db.flush()

    record_audit_log(
        db,
        actor=user,
        action="super_admin_bootstrapped",
        module="system",
        target_type="user",
        target_id=user.id,
        details=f"One-time CLI bootstrap created initial super_admin account {clean_email}",
        metadata={"must_change_password": bool(must_change_password)},
    )
    if commit:
        try:
            db.commit()
            db.refresh(user)
        except IntegrityError as exc:
            db.rollback()
            raise BootstrapError(f"Database conflict while bootstrapping Super Admin: {exc}") from exc
    return user


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="One-time CLI bootstrap for initial Time Doctor Super Administrator"
    )
    parser.add_argument("--check-only", action="store_true", help="Inspect MySQL state without modifying anything")
    parser.add_argument("--email", help="Super Admin email address")
    parser.add_argument("--full-name", help="Super Admin display name")
    parser.add_argument("--employee-code", default=None, help="Optional unique employee code")
    parser.add_argument(
        "--password-env",
        default=None,
        help="Name of environment variable containing the initial password (recommended over plain CLI flags)",
    )
    parser.add_argument(
        "--force-password-change",
        action="store_true",
        help="Require password rotation on first login",
    )
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)

    db = SessionLocal()
    try:
        state = inspect_super_admin_state(db)
        print(
            f"[MySQL Check] super_admin={state['super_admin_count']}, "
            f"admin={state['admin_count']}"
        )
        if args.check_only:
            return 0

        if state["super_admin_count"] > 0:
            print("ABORTED: A super_admin account already exists. Duplicate bootstrap is disallowed.")
            return 1

        email = args.email or input("Super Admin Email: ").strip()
        full_name = args.full_name or input("Full Name: ").strip()

        password = ""
        if args.password_env:
            password = os.environ.get(args.password_env, "")
            if not password:
                print(f"ERROR: Environment variable '{args.password_env}' is empty or unset.")
                return 2
        else:
            pw1 = getpass.getpass("Initial Super Admin Password (min 12 chars, mixed): ")
            pw2 = getpass.getpass("Confirm Password: ")
            if pw1 != pw2:
                print("ERROR: Passwords do not match.")
                return 2
            password = pw1

        user = bootstrap_super_admin_account(
            db,
            email=email,
            full_name=full_name,
            password=password,
            employee_code=args.employee_code,
            must_change_password=args.force_password_change,
        )
        print(f"SUCCESS: Bootstrapped Super Admin '{user.email}' (id={user.id}).")
        return 0
    except BootstrapError as exc:
        print(f"ERROR: {exc}")
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
