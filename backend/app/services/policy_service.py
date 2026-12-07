"""Organization security & operational policy enforcement helpers."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, status
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.config import settings as app_settings
from app.models import AuditLog, MonitorSettings, OrganizationSettings, User
from app.services.audit_service import record_audit_log

IST = timezone(timedelta(hours=5, minutes=30))
PASSWORD_EVENT_ACTIONS = (
    "password_changed",
    "user_password_reset",
    "super_admin_reset_admin_password",
    "user_created",
    "super_admin_created_admin",
    "super_admin_bootstrapped",
)


def _now_ist() -> datetime:
    return datetime.now(IST).replace(tzinfo=None)


def get_org_policy_row(db: Session) -> OrganizationSettings | None:
    """Safely fetch singleton OrganizationSettings (returns None if table is absent in unit fixtures)."""
    try:
        return db.query(OrganizationSettings).filter(OrganizationSettings.id == 1).first()
    except OperationalError as exc:
        if "no such table" in str(exc).lower():
            return None
        raise


def get_session_timeout_minutes(db: Session) -> int:
    """Return configured organization session timeout in minutes (fallback to app JWT_EXPIRE_MINUTES)."""
    org = get_org_policy_row(db)
    if org and org.session_timeout_minutes and int(org.session_timeout_minutes) >= 15:
        return int(org.session_timeout_minutes)
    return max(15, int(app_settings.JWT_EXPIRE_MINUTES))


def validate_password_against_org_policy(db: Session, password: str) -> None:
    """Enforce organization_settings.min_password_length and bcrypt 72-byte ceiling."""
    if not password:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Password cannot be empty.",
        )
    if len(password.encode("utf-8")) > 72:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Password cannot exceed 72 UTF-8 bytes.",
        )
    org = get_org_policy_row(db)
    min_len = int(org.min_password_length) if (org and org.min_password_length) else 8
    min_len = max(8, min_len)
    if len(password) < min_len:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Password must be at least {min_len} characters long per organization policy.",
        )


def is_password_rotation_due(db: Session, user: User, now_ist: datetime | None = None) -> bool:
    """Check whether user's password age meets or exceeds require_password_rotation_days."""
    org = get_org_policy_row(db)
    if not org or not org.require_password_rotation_days or int(org.require_password_rotation_days) <= 0:
        return False

    rotation_days = int(org.require_password_rotation_days)
    now = now_ist or _now_ist()
    last_pw_dt = None
    try:
        latest_pw_log = (
            db.query(AuditLog)
            .filter(
                AuditLog.target_id == user.id,
                AuditLog.action.in_(PASSWORD_EVENT_ACTIONS),
            )
            .order_by(AuditLog.created_at.desc())
            .first()
        )
        if latest_pw_log and latest_pw_log.created_at:
            last_pw_dt = latest_pw_log.created_at
    except OperationalError as exc:
        if "no such table" not in str(exc).lower():
            raise

    if last_pw_dt is None:
        last_pw_dt = user.created_at
    if last_pw_dt is None:
        return False

    return (now - last_pw_dt) >= timedelta(days=rotation_days)


def ensure_manual_timesheet_adjustments_allowed(db: Session) -> None:
    """Block manual timesheet adjustments when disabled in organization_settings."""
    org = get_org_policy_row(db)
    if org is not None and not bool(org.allow_manual_timesheet_adjustments):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Manual timesheet adjustments are disabled by organization policy.",
        )


def get_monitor_policy_row(db: Session) -> tuple[MonitorSettings | None, bool]:
    """Safely fetch singleton MonitorSettings row and indicate whether table exists."""
    try:
        return db.query(MonitorSettings).filter(MonitorSettings.id == 1).first(), True
    except OperationalError as exc:
        if "no such table" in str(exc).lower():
            return None, False
        raise


def ensure_screenshots_enabled(
    db: Session,
    current_user: User | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
) -> MonitorSettings | None:
    """Reject screenshot upload if monitor_settings.screenshots_enabled is disabled or unavailable."""
    ms, table_exists = get_monitor_policy_row(db)
    if not table_exists:
        return None
    if ms is None or not bool(ms.screenshots_enabled):
        reason = (
            "Blocked screenshot upload: screenshots_enabled is false in monitor policy."
            if ms is not None
            else "Blocked screenshot upload: monitor policy row unavailable."
        )
        record_audit_log(
            db,
            actor=current_user,
            action="screenshot_upload_blocked",
            module="screenshots",
            target_type="user",
            target_id=current_user.id if current_user else None,
            status="denied",
            ip_address=ip_address,
            user_agent=user_agent,
            details=reason,
            auto_commit=True,
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Screenshot capture is disabled by organization monitoring policy.",
        )
    return ms
