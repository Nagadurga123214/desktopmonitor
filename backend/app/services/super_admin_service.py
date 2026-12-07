"""Business logic for Super Admin system governance, admin lifecycle, health, and retention."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import time
from typing import Optional
import uuid

from fastapi import HTTPException, status
from sqlalchemy import func, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import Base
from app.models import (
    AgentDevice,
    ApplicationCategory,
    AttendanceRecord,
    AuditLog,
    Department,
    Holiday,
    MonitorSettings,
    OrganizationSettings,
    Shift,
    Team,
    User,
)
from app.routers.users import (
    _close_open_shifts,
    _ensure_unique_employee_code,
    _to_ist_naive,
    check_duplicate_account,
)
from app.schemas import UserOut
from app.schemas_attendance import serialize_ist_datetime
from app.security import hash_password
from app.services.admin_dashboard_service import get_admin_dashboard_overview
from app.services.admin_ops_service import (
    get_organization_settings,
    get_rbac_matrix,
    get_screenshot_storage_stats,
    list_departments,
    list_shifts,
    list_teams,
    purge_expired_screenshots,
)
from app.services.audit_service import record_audit_log
from app.services.policy_service import validate_password_against_org_policy

IST = timezone(timedelta(hours=5, minutes=30))


def _now_ist() -> datetime:
    return datetime.now(IST).replace(tzinfo=None)


def list_privileged_accounts(db: Session) -> list[dict]:
    """List all Administrator and Super Administrator accounts cleanly (no password hashes)."""
    rows = (
        db.query(User)
        .filter(User.role.in_(["super_admin", "admin"]))
        .order_by(User.role.desc(), User.full_name.asc())
        .all()
    )
    return [UserOut.model_validate(u).model_dump() for u in rows]


def create_privileged_account(db: Session, payload, super_admin: User) -> dict:
    """Super Admin creates a new approved Administrator or Super Administrator account."""
    target_role = payload.role.value if hasattr(payload.role, "value") else str(payload.role)
    if target_role not in ("admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Administrator management only creates 'admin' or 'super_admin' roles.",
        )

    email = payload.email.strip().lower()
    employee_code = payload.employee_code.strip() if payload.employee_code else None
    check_duplicate_account(db, email, employee_code)
    validate_password_against_org_policy(db, payload.temporary_password)

    dept_name = payload.department.strip() if payload.department else None
    dept_id = payload.department_id
    if dept_id:
        d_row = db.query(Department).filter(Department.id == dept_id).first()
        if d_row:
            dept_name = d_row.name
    elif dept_name:
        d_row = db.query(Department).filter(func.lower(Department.name) == dept_name.lower()).first()
        if d_row:
            dept_id = d_row.id

    shift_id = payload.shift_id
    if not shift_id:
        def_shift = db.query(Shift).filter(Shift.is_default.is_(True)).first()
        if def_shift:
            shift_id = def_shift.id

    now = _now_ist()
    user = User(
        id=str(uuid.uuid4()),
        employee_code=employee_code,
        full_name=payload.full_name.strip(),
        email=email,
        phone=payload.phone.strip() if payload.phone else None,
        avatar_url=payload.avatar_url,
        designation=payload.designation.strip() if payload.designation else None,
        department=dept_name,
        department_id=dept_id,
        team_id=payload.team_id,
        reporting_manager_id=payload.reporting_manager_id,
        hr_id=payload.hr_id,
        team_lead_id=payload.team_lead_id,
        shift_id=shift_id,
        employment_status=(payload.employment_status or "full_time").strip(),
        role=target_role,
        password_hash=hash_password(payload.temporary_password),
        must_change_password=True,
        account_status="approved",
        is_active=True,
        approved_by=super_admin.id,
        approved_at=now,
        created_at=now,
        updated_at=now,
    )
    db.add(user)
    record_audit_log(
        db,
        actor=super_admin,
        action="super_admin_created_admin",
        module="admins",
        target_type="user",
        target_id=user.id,
        details=f"Super Admin created {target_role} account {user.email}",
        metadata={"assigned_role": target_role},
    )
    try:
        db.commit()
        db.refresh(user)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Administrator account already exists.") from exc
    return UserOut.model_validate(user).model_dump()


def update_privileged_account(db: Session, user_id: str, payload, super_admin: User) -> dict:
    """Super Admin updates role, placement, or status of an Administrator account."""
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found.")

    updates = payload.model_dump(exclude_unset=True)
    if user.id == super_admin.id:
        if "role" in updates and updates["role"] is not None and updates["role"].value != user.role:
            raise HTTPException(status_code=403, detail="Super Administrators cannot demote their own role.")
        if updates.get("is_active") is False:
            raise HTTPException(status_code=403, detail="Super Administrators cannot deactivate their own account.")

    if "employee_code" in updates and updates["employee_code"]:
        _ensure_unique_employee_code(db, updates["employee_code"], user.id)

    for field, value in updates.items():
        if field == "role" and value is not None:
            setattr(user, field, value.value)
        elif field in ("phone", "designation", "department", "employment_status"):
            setattr(user, field, value.strip() or None if value else None)
        else:
            setattr(user, field, value)

    record_audit_log(
        db,
        actor=super_admin,
        action="super_admin_updated_admin",
        module="admins",
        target_type="user",
        target_id=user.id,
        details=f"Super Admin updated {user.email} ({', '.join(sorted(updates.keys()))})",
    )
    try:
        db.commit()
        db.refresh(user)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Employee code conflicts with an existing account.") from exc
    return UserOut.model_validate(user).model_dump()


def suspend_privileged_account(db: Session, user_id: str, payload, super_admin: User) -> dict:
    """Super Admin suspends an Administrator account and revokes active tokens/devices."""
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found.")
    if user.id == super_admin.id:
        raise HTTPException(status_code=403, detail="Super Administrators cannot suspend their own account.")
    if user.account_status != "approved" or not user.is_active:
        raise HTTPException(status_code=409, detail="Only active accounts can be suspended.")

    reason_clean = (payload.reason or "").strip()
    if len(reason_clean) < 3:
        raise HTTPException(status_code=422, detail="Suspension reason is required (minimum 3 characters).")

    now = _now_ist()
    clean_until = _to_ist_naive(payload.until)
    if clean_until is not None and clean_until <= now:
        raise HTTPException(status_code=422, detail="Suspension end time must be in the future.")

    revoked_at_ms = int(time.time() * 1000)
    _close_open_shifts(db, user.id, now, close_type="suspended")
    for dev in db.query(AgentDevice).filter(AgentDevice.user_id == user.id, AgentDevice.is_revoked.is_(False)).all():
        meta = dict(dev.metadata_json) if isinstance(dev.metadata_json, dict) else {}
        meta["revoked_by_suspension"] = True
        dev.is_revoked = True
        dev.status = "revoked"
        dev.metadata_json = meta
        dev.updated_at = now

    user.account_status = "suspended"
    user.is_active = False
    user.suspended_at = now
    user.suspended_until = clean_until
    user.suspension_reason = reason_clean
    user.suspended_by = super_admin.id

    record_audit_log(
        db,
        actor=super_admin,
        action="user_suspended",
        module="admins",
        target_type="user",
        target_id=user.id,
        details=f"Super Admin suspended {user.email}: {reason_clean}",
        metadata={
            "revoked_at_ms": revoked_at_ms,
            "reason": reason_clean,
            "until": clean_until.isoformat() if clean_until else None,
        },
    )
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user).model_dump()


def reinstate_privileged_account(db: Session, user_id: str, super_admin: User) -> dict:
    """Super Admin reinstates a suspended Administrator account."""
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found.")
    if user.account_status != "suspended":
        raise HTTPException(status_code=409, detail="Only suspended accounts can be reinstated.")

    now = _now_ist()
    user.account_status = "approved"
    user.is_active = True
    user.suspended_at = None
    user.suspended_until = None
    user.suspension_reason = None
    user.suspended_by = None

    for dev in db.query(AgentDevice).filter(AgentDevice.user_id == user.id, AgentDevice.is_revoked.is_(True)).all():
        meta = dict(dev.metadata_json) if isinstance(dev.metadata_json, dict) else {}
        if meta.pop("revoked_by_suspension", False):
            dev.is_revoked = False
            dev.status = "offline"
            dev.metadata_json = meta
            dev.updated_at = now

    record_audit_log(
        db,
        actor=super_admin,
        action="user_reinstated",
        module="admins",
        target_type="user",
        target_id=user.id,
        details=f"Super Admin reinstated {user.email}",
    )
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user).model_dump()


def disable_privileged_account(db: Session, user_id: str, super_admin: User) -> dict:
    """Super Admin disables an Administrator account."""
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found.")
    if user.id == super_admin.id:
        raise HTTPException(status_code=403, detail="Super Administrators cannot disable their own account.")

    now = _now_ist()
    revoked_at_ms = int(time.time() * 1000)
    _close_open_shifts(db, user.id, now, close_type="disabled")
    for dev in db.query(AgentDevice).filter(AgentDevice.user_id == user.id, AgentDevice.is_revoked.is_(False)).all():
        meta = dict(dev.metadata_json) if isinstance(dev.metadata_json, dict) else {}
        meta["revoked_by_suspension"] = True
        dev.is_revoked = True
        dev.status = "revoked"
        dev.metadata_json = meta
        dev.updated_at = now

    user.account_status = "disabled"
    user.is_active = False
    user.suspended_at = None
    user.suspended_until = None
    user.suspension_reason = None
    user.suspended_by = None

    record_audit_log(
        db,
        actor=super_admin,
        action="user_disabled",
        module="admins",
        target_type="user",
        target_id=user.id,
        details=f"Super Admin disabled {user.email}",
        metadata={"revoked_at_ms": revoked_at_ms},
    )
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user).model_dump()


def reset_privileged_password(db: Session, user_id: str, new_temp_password: str, super_admin: User) -> dict:
    """Super Admin resets temporary password for an Administrator account."""
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found.")
    validate_password_against_org_policy(db, new_temp_password)
    user.password_hash = hash_password(new_temp_password)
    user.must_change_password = True
    record_audit_log(
        db,
        actor=super_admin,
        action="super_admin_reset_admin_password",
        module="admins",
        target_type="user",
        target_id=user.id,
        details=f"Super Admin reset temporary password for {user.email}",
    )
    db.commit()
    return {"message": "Administrator temporary password reset successfully."}


def get_system_health_report(db: Session) -> dict:
    """Collect real MySQL connectivity, version, 28-table row counts, and device/storage telemetry."""
    db_name = None
    db_version = None
    try:
        db_name = db.execute(text("SELECT DATABASE()")).scalar()
        db_version = db.execute(text("SELECT VERSION()")).scalar()
    except SQLAlchemyError:
        pass

    table_counts: list[dict] = []
    for tname in sorted(Base.metadata.tables.keys()):
        try:
            # Strict table whitelist from SQLAlchemy Base.metadata.tables keys
            cnt = int(db.execute(text(f"SELECT COUNT(1) FROM `{tname}`")).scalar() or 0)
        except SQLAlchemyError:
            cnt = 0
        table_counts.append({"table": tname, "rows": cnt})

    storage_stats = get_screenshot_storage_stats(db)
    devices = db.query(AgentDevice).all()
    now = _now_ist()
    cutoff = now - timedelta(minutes=10)
    online_devices = sum(1 for d in devices if not d.is_revoked and d.last_heartbeat_at and d.last_heartbeat_at >= cutoff)
    revoked_devices = sum(1 for d in devices if d.is_revoked)

    return {
        "status": "healthy" if db_name else "degraded",
        "generated_at": serialize_ist_datetime(now),
        "database": {
            "engine": "MySQL",
            "schema": db_name,
            "version": db_version,
            "mapped_tables_count": len(table_counts),
            "table_counts": table_counts,
        },
        "storage": storage_stats,
        "devices": {
            "total": len(devices),
            "online": online_devices,
            "revoked": revoked_devices,
        },
    }


def get_super_admin_overview(db: Session) -> dict:
    """Build Super Admin system overview combining org KPIs, admin counts, and security telemetry."""
    all_users = db.query(User).all()
    role_counts: dict[str, int] = {}
    for u in all_users:
        r = (u.role or "employee").strip().lower()
        role_counts[r] = role_counts.get(r, 0) + 1

    admin_rows = [u for u in all_users if u.role in ("admin", "super_admin")]
    security_logs = (
        db.query(AuditLog)
        .filter(
            or_filter := AuditLog.action.in_(
                [
                    "privilege_escalation_blocked",
                    "super_admin_created_admin",
                    "super_admin_updated_admin",
                    "super_admin_reset_admin_password",
                    "super_admin_bootstrapped",
                    "user_suspended",
                    "user_disabled",
                    "user_reinstated",
                    "rbac_permissions_updated",
                    "login_blocked_suspended",
                    "login_failed",
                ]
            )
        )
        .order_by(AuditLog.created_at.desc())
        .limit(12)
        .all()
    )
    del or_filter

    org_ov = get_admin_dashboard_overview(db)
    health = get_system_health_report(db)
    open_shifts = db.query(AttendanceRecord).filter(AttendanceRecord.status.in_(["working", "on_break"])).count()

    return {
        "generated_at": serialize_ist_datetime(_now_ist()),
        "governance": {
            "super_admin_count": role_counts.get("super_admin", 0),
            "admin_count": role_counts.get("admin", 0),
            "active_privileged_count": sum(1 for u in admin_rows if u.account_status == "approved" and u.is_active),
            "suspended_privileged_count": sum(1 for u in admin_rows if u.account_status == "suspended"),
            "users_by_role": role_counts,
            "departments_count": db.query(Department).count(),
            "teams_count": db.query(Team).count(),
            "shifts_count": db.query(Shift).count(),
            "holidays_count": db.query(Holiday).count(),
            "open_shifts_count": open_shifts,
            "audit_logs_total": db.query(AuditLog).count(),
        },
        "kpis": org_ov.get("kpis", {}),
        "system_health": health,
        "recent_security_events": [
            {
                "id": log.id,
                "action": log.action,
                "module": log.module,
                "actor_email": log.actor_email,
                "actor_role": log.actor_role,
                "status": log.status,
                "details": log.details,
                "created_at": serialize_ist_datetime(log.created_at),
            }
            for log in security_logs
        ],
    }


def get_backup_retention_summary(db: Session) -> dict:
    """Return retention configuration, storage footprint, and sanitized configuration snapshot metadata."""
    mon = db.query(MonitorSettings).filter(MonitorSettings.id == 1).first()
    org = get_organization_settings(db)
    storage = get_screenshot_storage_stats(db)
    return {
        "generated_at": serialize_ist_datetime(_now_ist()),
        "monitor_policy": {
            "screenshots_enabled": True if mon is None else bool(mon.screenshots_enabled),
            "blur_screenshots": False if mon is None else bool(mon.blur_screenshots),
            "screenshot_retention_days": 30 if mon is None else int(mon.screenshot_retention_days),
            "screenshot_interval_minutes": 5 if mon is None else int(mon.screenshot_interval_minutes),
            "app_tracking_enabled": True if mon is None else bool(mon.app_tracking_enabled),
        },
        "organization_policy": org,
        "storage": storage,
        "counts": {
            "departments": db.query(Department).count(),
            "teams": db.query(Team).count(),
            "shifts": db.query(Shift).count(),
            "holidays": db.query(Holiday).count(),
            "application_categories": db.query(ApplicationCategory).count(),
            "audit_logs": db.query(AuditLog).count(),
        },
    }


def export_config_snapshot(db: Session, super_admin: User) -> dict:
    """Produce a sanitized non-credential organization configuration backup snapshot."""
    snapshot = {
        "exported_at": serialize_ist_datetime(_now_ist()),
        "exported_by": super_admin.email,
        "organization_settings": get_organization_settings(db),
        "departments": list_departments(db),
        "teams": list_teams(db),
        "shifts": list_shifts(db),
        "rbac_matrix": get_rbac_matrix(db),
        "retention": get_backup_retention_summary(db),
    }
    record_audit_log(
        db,
        actor=super_admin,
        action="system_config_snapshot_exported",
        module="system",
        target_type="backup",
        details="Super Admin exported organization configuration snapshot",
        auto_commit=True,
    )
    return snapshot


def run_super_admin_retention_purge(db: Session, super_admin: User) -> dict:
    """Run audited expired screenshot cleanup."""
    return purge_expired_screenshots(db, super_admin)
