"""Operational Admin services: Departments, Teams, Hierarchy, Shifts, Holidays, Settings, Branding, Preferences, RBAC, Devices, Notifications, Audit & Screenshots."""

from __future__ import annotations

import base64
import binascii
import json
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException, status
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.migrations_admin import DEFAULT_ROLE_PERMISSION_MAP, PERMISSION_CATALOG, ROLE_DEFINITIONS
from app.models import (
    AgentDevice,
    ApplicationCategory,
    AppUsage,
    AuditLog,
    Department,
    Holiday,
    MonitorSettings,
    Notification,
    NotificationRead,
    OrganizationSettings,
    Permission,
    Role,
    RolePermission,
    Screenshot,
    ScreenshotAccessLog,
    Shift,
    Team,
    User,
)
from app.schemas_attendance import serialize_ist_datetime
from app.services.audit_service import record_audit_log
from app.services.r2_service import _get_storage_root, get_storage_status

IST = timezone(timedelta(hours=5, minutes=30))
BACKEND_ROOT = Path(__file__).resolve().parent.parent.parent
BRANDING_DIR = (BACKEND_ROOT / "storage" / "branding").resolve()
PREFS_DIR = (BACKEND_ROOT / "storage" / "preferences").resolve()
BRANDING_META_FILE = BRANDING_DIR / "branding.json"
MAX_LOGO_BYTES = 2 * 1024 * 1024

DEFAULT_DASHBOARD_PREFS = {
    "density": "cozy",
    "auto_refresh_seconds": 60,
    "default_date_range": "today",
    "widgets": {
        "kpis": True,
        "shift_control": True,
        "attention_needed": True,
        "attendance_trends": True,
        "department_breakdown": True,
        "app_web_overview": True,
        "agent_health": True,
    },
    "widget_order": [
        "kpis",
        "shift_control",
        "attention_needed",
        "attendance_trends",
        "department_breakdown",
        "app_web_overview",
        "agent_health",
    ],
}


def now_ist() -> datetime:
    return datetime.now(IST).replace(tzinfo=None)


# -------------------- DEPARTMENTS & TEAMS --------------------

def list_departments(db: Session) -> list[dict]:
    depts = db.query(Department).order_by(Department.name.asc()).all()
    users = db.query(User).all()
    teams = db.query(Team).all()
    user_map = {u.id: u for u in users}

    emp_counts: dict[str, int] = {}
    for u in users:
        if u.department_id:
            emp_counts[u.department_id] = emp_counts.get(u.department_id, 0) + 1
    team_counts: dict[str, int] = {}
    for t in teams:
        team_counts[t.department_id] = team_counts.get(t.department_id, 0) + 1

    return [
        {
            "id": d.id,
            "name": d.name,
            "code": d.code,
            "description": d.description,
            "head_user_id": d.head_user_id,
            "head_user_name": user_map[d.head_user_id].full_name if d.head_user_id and d.head_user_id in user_map else None,
            "is_active": bool(d.is_active),
            "employee_count": emp_counts.get(d.id, 0),
            "team_count": team_counts.get(d.id, 0),
            "created_at": serialize_ist_datetime(d.created_at),
            "updated_at": serialize_ist_datetime(d.updated_at),
        }
        for d in depts
    ]


def create_department(db: Session, payload, admin: User) -> dict:
    now = now_ist()
    dept = Department(
        id=str(uuid.uuid4()),
        name=payload.name,
        code=(payload.code.strip().upper() if payload.code else None),
        description=payload.description,
        head_user_id=payload.head_user_id,
        is_active=payload.is_active,
        created_at=now,
        updated_at=now,
    )
    try:
        db.add(dept)
        record_audit_log(
            db,
            actor=admin,
            action="department_created",
            module="departments",
            target_type="department",
            target_id=dept.id,
            details=f"Created department '{dept.name}'",
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Department name or code already exists.") from exc
    return next(d for d in list_departments(db) if d["id"] == dept.id)


def update_department(db: Session, dept_id: str, payload, admin: User) -> dict:
    dept = db.query(Department).filter(Department.id == dept_id).first()
    if not dept:
        raise HTTPException(status_code=404, detail="Department not found.")
    old_name = dept.name
    data = payload.model_dump(exclude_unset=True)
    for k, v in data.items():
        if k == "name" and v is not None:
            v = v.strip()
        if k == "code" and v is not None:
            v = v.strip().upper() or None
        setattr(dept, k, v)
    dept.updated_at = now_ist()
    if "name" in data and dept.name != old_name:
        db.query(User).filter(User.department_id == dept.id).update({"department": dept.name})
    record_audit_log(
        db,
        actor=admin,
        action="department_updated",
        module="departments",
        target_type="department",
        target_id=dept.id,
        details=f"Updated department '{dept.name}'",
    )
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Department name or code conflicts with existing record.") from exc
    return next(d for d in list_departments(db) if d["id"] == dept.id)


def delete_department(db: Session, dept_id: str, admin: User) -> dict:
    dept = db.query(Department).filter(Department.id == dept_id).first()
    if not dept:
        raise HTTPException(status_code=404, detail="Department not found.")
    emp_cnt = db.query(User).filter(User.department_id == dept_id).count()
    team_cnt = db.query(Team).filter(Team.department_id == dept_id).count()
    if emp_cnt > 0 or team_cnt > 0:
        raise HTTPException(
            status_code=409,
            detail=f"Cannot delete department '{dept.name}': {emp_cnt} employee(s) and {team_cnt} team(s) are still assigned. Reassign them first.",
        )
    name = dept.name
    db.delete(dept)
    record_audit_log(
        db,
        actor=admin,
        action="department_deleted",
        module="departments",
        target_type="department",
        target_id=dept_id,
        details=f"Deleted department '{name}'",
    )
    db.commit()
    return {"message": f"Department '{name}' deleted."}


def list_teams(db: Session) -> list[dict]:
    teams = db.query(Team).order_by(Team.name.asc()).all()
    depts = {d.id: d.name for d in db.query(Department).all()}
    users = db.query(User).all()
    user_map = {u.id: u for u in users}
    member_counts: dict[str, int] = {}
    for u in users:
        if u.team_id:
            member_counts[u.team_id] = member_counts.get(u.team_id, 0) + 1
    return [
        {
            "id": t.id,
            "department_id": t.department_id,
            "department_name": depts.get(t.department_id, "Unknown"),
            "name": t.name,
            "team_lead_id": t.team_lead_id,
            "team_lead_name": user_map[t.team_lead_id].full_name if t.team_lead_id and t.team_lead_id in user_map else None,
            "description": t.description,
            "is_active": bool(t.is_active),
            "member_count": member_counts.get(t.id, 0),
            "created_at": serialize_ist_datetime(t.created_at),
            "updated_at": serialize_ist_datetime(t.updated_at),
        }
        for t in teams
    ]


def create_team(db: Session, payload, admin: User) -> dict:
    dept = db.query(Department).filter(Department.id == payload.department_id).first()
    if not dept:
        raise HTTPException(status_code=404, detail="Department not found.")
    now = now_ist()
    team = Team(
        id=str(uuid.uuid4()),
        department_id=payload.department_id,
        name=payload.name,
        team_lead_id=payload.team_lead_id,
        description=payload.description,
        is_active=payload.is_active,
        created_at=now,
        updated_at=now,
    )
    try:
        db.add(team)
        record_audit_log(
            db,
            actor=admin,
            action="team_created",
            module="departments",
            target_type="team",
            target_id=team.id,
            details=f"Created team '{team.name}' in department '{dept.name}'",
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Team with this name already exists in this department.") from exc
    return next(t for t in list_teams(db) if t["id"] == team.id)


def update_team(db: Session, team_id: str, payload, admin: User) -> dict:
    team = db.query(Team).filter(Team.id == team_id).first()
    if not team:
        raise HTTPException(status_code=404, detail="Team not found.")
    data = payload.model_dump(exclude_unset=True)
    for k, v in data.items():
        if k == "name" and v is not None:
            v = v.strip()
        setattr(team, k, v)
    team.updated_at = now_ist()
    record_audit_log(
        db,
        actor=admin,
        action="team_updated",
        module="departments",
        target_type="team",
        target_id=team.id,
        details=f"Updated team '{team.name}'",
    )
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Team name conflicts inside department.") from exc
    return next(t for t in list_teams(db) if t["id"] == team.id)


def delete_team(db: Session, team_id: str, admin: User) -> dict:
    team = db.query(Team).filter(Team.id == team_id).first()
    if not team:
        raise HTTPException(status_code=404, detail="Team not found.")
    member_cnt = db.query(User).filter(User.team_id == team_id).count()
    if member_cnt > 0:
        raise HTTPException(
            status_code=409,
            detail=f"Cannot delete team '{team.name}': {member_cnt} employee(s) are assigned.",
        )
    name = team.name
    db.delete(team)
    record_audit_log(
        db,
        actor=admin,
        action="team_deleted",
        module="departments",
        target_type="team",
        target_id=team_id,
        details=f"Deleted team '{name}'",
    )
    db.commit()
    return {"message": f"Team '{name}' deleted."}


def get_org_hierarchy(db: Session) -> dict:
    depts = db.query(Department).order_by(Department.name.asc()).all()
    teams = db.query(Team).order_by(Team.name.asc()).all()
    users = db.query(User).order_by(User.full_name.asc()).all()
    user_map = {u.id: u for u in users}

    def _u_summary(u: User) -> dict:
        return {
            "id": u.id,
            "full_name": u.full_name,
            "employee_code": u.employee_code,
            "role": u.role,
            "designation": u.designation,
            "account_status": u.account_status,
            "is_active": bool(u.is_active),
            "reporting_manager_name": user_map[u.reporting_manager_id].full_name if u.reporting_manager_id in user_map else None,
            "hr_name": user_map[u.hr_id].full_name if u.hr_id in user_map else None,
        }

    tree = []
    assigned_user_ids: set[str] = set()
    for d in depts:
        dept_teams = [t for t in teams if t.department_id == d.id]
        team_nodes = []
        for t in dept_teams:
            members = [u for u in users if u.team_id == t.id]
            assigned_user_ids.update(u.id for u in members)
            team_nodes.append(
                {
                    "id": t.id,
                    "name": t.name,
                    "team_lead": _u_summary(user_map[t.team_lead_id]) if t.team_lead_id in user_map else None,
                    "members": [_u_summary(m) for m in members],
                }
            )
        unassigned_in_dept = [u for u in users if u.department_id == d.id and not u.team_id]
        assigned_user_ids.update(u.id for u in unassigned_in_dept)
        tree.append(
            {
                "id": d.id,
                "name": d.name,
                "code": d.code,
                "head": _u_summary(user_map[d.head_user_id]) if d.head_user_id in user_map else None,
                "teams": team_nodes,
                "unassigned_members": [_u_summary(m) for m in unassigned_in_dept],
            }
        )
    unassigned_global = [_u_summary(u) for u in users if u.id not in assigned_user_ids]
    return {"departments": tree, "unassigned_users": unassigned_global}


# -------------------- SHIFTS & HOLIDAYS --------------------

def list_shifts(db: Session) -> list[dict]:
    shifts = db.query(Shift).order_by(Shift.is_default.desc(), Shift.name.asc()).all()
    counts = dict(db.query(User.shift_id, func.count(User.id)).group_by(User.shift_id).all())
    return [
        {
            "id": s.id,
            "name": s.name,
            "code": s.code,
            "start_time": s.start_time,
            "end_time": s.end_time,
            "is_overnight": bool(s.is_overnight),
            "grace_minutes": s.grace_minutes,
            "early_checkout_grace_minutes": s.early_checkout_grace_minutes,
            "break_minutes": s.break_minutes,
            "work_days": s.work_days or ["mon", "tue", "wed", "thu", "fri"],
            "is_default": bool(s.is_default),
            "is_active": bool(s.is_active),
            "employee_count": counts.get(s.id, 0),
        }
        for s in shifts
    ]


def create_shift(db: Session, payload, admin: User) -> dict:
    now = now_ist()
    if payload.is_default:
        db.query(Shift).update({"is_default": False})
    shift = Shift(
        id=str(uuid.uuid4()),
        name=payload.name.strip(),
        code=(payload.code.strip().upper() if payload.code else None),
        start_time=payload.start_time,
        end_time=payload.end_time,
        is_overnight=payload.is_overnight,
        grace_minutes=payload.grace_minutes,
        early_checkout_grace_minutes=payload.early_checkout_grace_minutes,
        break_minutes=payload.break_minutes,
        work_days=payload.work_days,
        is_default=payload.is_default,
        is_active=payload.is_active,
        created_at=now,
        updated_at=now,
    )
    try:
        db.add(shift)
        record_audit_log(db, actor=admin, action="shift_created", module="shifts", target_type="shift", target_id=shift.id, details=f"Created shift '{shift.name}'")
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Shift name or code already exists.") from exc
    return next(s for s in list_shifts(db) if s["id"] == shift.id)


def update_shift(db: Session, shift_id: str, payload, admin: User) -> dict:
    shift = db.query(Shift).filter(Shift.id == shift_id).first()
    if not shift:
        raise HTTPException(status_code=404, detail="Shift not found.")
    data = payload.model_dump(exclude_unset=True)
    if data.get("is_default"):
        db.query(Shift).filter(Shift.id != shift_id).update({"is_default": False})
    for k, v in data.items():
        if k == "name" and v:
            v = v.strip()
        if k == "code" and v is not None:
            v = v.strip().upper() or None
        setattr(shift, k, v)
    shift.updated_at = now_ist()
    record_audit_log(db, actor=admin, action="shift_updated", module="shifts", target_type="shift", target_id=shift.id, details=f"Updated shift '{shift.name}'")
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Shift name or code conflicts.") from exc
    return next(s for s in list_shifts(db) if s["id"] == shift.id)


def delete_shift(db: Session, shift_id: str, admin: User) -> dict:
    shift = db.query(Shift).filter(Shift.id == shift_id).first()
    if not shift:
        raise HTTPException(status_code=404, detail="Shift not found.")
    if shift.is_default:
        raise HTTPException(status_code=409, detail="Cannot delete the default shift.")
    cnt = db.query(User).filter(User.shift_id == shift_id).count()
    if cnt > 0:
        raise HTTPException(status_code=409, detail=f"Cannot delete shift: {cnt} employee(s) are assigned.")
    name = shift.name
    db.delete(shift)
    record_audit_log(db, actor=admin, action="shift_deleted", module="shifts", target_type="shift", target_id=shift_id, details=f"Deleted shift '{name}'")
    db.commit()
    return {"message": f"Shift '{name}' deleted."}


def list_holidays(db: Session, year: Optional[int] = None) -> list[dict]:
    q = db.query(Holiday)
    if year:
        q = q.filter(Holiday.holiday_date >= date(year, 1, 1), Holiday.holiday_date <= date(year, 12, 31))
    rows = q.order_by(Holiday.holiday_date.asc()).all()
    depts = {d.id: d.name for d in db.query(Department).all()}
    return [
        {
            "id": h.id,
            "name": h.name,
            "holiday_date": h.holiday_date.isoformat(),
            "holiday_type": h.holiday_type,
            "is_optional": bool(h.is_optional),
            "description": h.description,
            "department_id": h.department_id,
            "department_name": depts.get(h.department_id) if h.department_id else "All Departments",
        }
        for h in rows
    ]


def create_holiday(db: Session, payload, admin: User) -> dict:
    now = now_ist()
    hol = Holiday(
        id=str(uuid.uuid4()),
        name=payload.name.strip(),
        holiday_date=payload.holiday_date,
        holiday_type=payload.holiday_type,
        is_optional=payload.is_optional,
        description=payload.description,
        department_id=payload.department_id,
        created_by=admin.id,
        created_at=now,
        updated_at=now,
    )
    try:
        db.add(hol)
        record_audit_log(db, actor=admin, action="holiday_created", module="shifts", target_type="holiday", target_id=hol.id, details=f"Added holiday '{hol.name}' on {hol.holiday_date}")
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Holiday with this name and date already exists.") from exc
    return next(h for h in list_holidays(db) if h["id"] == hol.id)


def delete_holiday(db: Session, holiday_id: str, admin: User) -> dict:
    hol = db.query(Holiday).filter(Holiday.id == holiday_id).first()
    if not hol:
        raise HTTPException(status_code=404, detail="Holiday not found.")
    name = hol.name
    db.delete(hol)
    record_audit_log(db, actor=admin, action="holiday_deleted", module="shifts", target_type="holiday", target_id=holiday_id, details=f"Deleted holiday '{name}'")
    db.commit()
    return {"message": f"Holiday '{name}' deleted."}


# -------------------- ORGANIZATION SETTINGS, BRANDING & PERSONAL PREFS --------------------

def get_organization_settings(db: Session) -> dict:
    row = db.query(OrganizationSettings).filter(OrganizationSettings.id == 1).first()
    if not row:
        now = now_ist()
        row = OrganizationSettings(
            id=1,
            organization_name="TIME DOCTOR Workspace",
            timezone="Asia/Kolkata",
            work_week_days=["mon", "tue", "wed", "thu", "fri"],
            daily_work_hours_target=8,
            min_password_length=8,
            require_password_rotation_days=90,
            session_timeout_minutes=480,
            allow_manual_timesheet_adjustments=True,
            created_at=now,
            updated_at=now,
        )
        db.add(row)
        db.commit()
        db.refresh(row)
    return {
        "id": row.id,
        "organization_name": row.organization_name,
        "timezone": row.timezone,
        "work_week_days": row.work_week_days or ["mon", "tue", "wed", "thu", "fri"],
        "daily_work_hours_target": row.daily_work_hours_target,
        "min_password_length": row.min_password_length,
        "require_password_rotation_days": row.require_password_rotation_days,
        "session_timeout_minutes": row.session_timeout_minutes,
        "allow_manual_timesheet_adjustments": bool(row.allow_manual_timesheet_adjustments),
        "updated_at": serialize_ist_datetime(row.updated_at),
    }


def update_organization_settings(db: Session, payload, admin: User) -> dict:
    row = db.query(OrganizationSettings).filter(OrganizationSettings.id == 1).first()
    now = now_ist()
    if not row:
        get_organization_settings(db)
        row = db.query(OrganizationSettings).filter(OrganizationSettings.id == 1).first()
    for k, v in payload.model_dump().items():
        setattr(row, k, v)
    row.updated_by = admin.id
    row.updated_at = now
    record_audit_log(
        db,
        actor=admin,
        action="organization_settings_updated",
        module="settings",
        target_type="organization_settings",
        target_id="1",
        details=f"Updated organization settings ({row.organization_name}, {row.timezone})",
    )
    db.commit()
    return get_organization_settings(db)


def get_branding_info(db: Session) -> dict:
    org = get_organization_settings(db)
    BRANDING_DIR.mkdir(parents=True, exist_ok=True)
    meta = {}
    if BRANDING_META_FILE.exists():
        try:
            meta = json.loads(BRANDING_META_FILE.read_text(encoding="utf-8"))
        except Exception:
            meta = {}
    logo_file = meta.get("logo_filename")
    has_logo = bool(logo_file and (BRANDING_DIR / logo_file).exists())
    return {
        "organization_name": org["organization_name"],
        "company_tagline": meta.get("company_tagline", "Workforce Intelligence"),
        "accent_color": meta.get("accent_color", "#2dd4bf"),
        "has_custom_logo": has_logo,
        "logo_url": f"/auth/branding/logo?v={meta.get('version', '1')}" if has_logo else None,
        "updated_at": meta.get("updated_at") or org["updated_at"],
    }


def update_branding_metadata(db: Session, payload, admin: User) -> dict:
    BRANDING_DIR.mkdir(parents=True, exist_ok=True)
    if payload.organization_name:
        row = db.query(OrganizationSettings).filter(OrganizationSettings.id == 1).first()
        if not row:
            get_organization_settings(db)
            row = db.query(OrganizationSettings).filter(OrganizationSettings.id == 1).first()
        row.organization_name = payload.organization_name.strip()
        row.updated_by = admin.id
        row.updated_at = now_ist()
    meta = {}
    if BRANDING_META_FILE.exists():
        try:
            meta = json.loads(BRANDING_META_FILE.read_text(encoding="utf-8"))
        except Exception:
            meta = {}
    if payload.company_tagline is not None:
        meta["company_tagline"] = payload.company_tagline.strip()
    if payload.accent_color is not None:
        meta["accent_color"] = payload.accent_color.strip()
    meta["updated_by"] = admin.id
    meta["updated_at"] = serialize_ist_datetime(now_ist())
    BRANDING_META_FILE.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    record_audit_log(db, actor=admin, action="branding_updated", module="settings", target_type="branding", details="Updated company branding metadata")
    db.commit()
    return get_branding_info(db)


def upload_branding_logo(db: Session, image_base64: str, admin: User) -> dict:
    BRANDING_DIR.mkdir(parents=True, exist_ok=True)
    raw_str = image_base64.strip()
    mime = "image/png"
    ext = ".png"
    if raw_str.startswith("data:") and "," in raw_str:
        header, b64_part = raw_str.split(",", 1)
        if "image/jpeg" in header or "image/jpg" in header:
            mime, ext = "image/jpeg", ".jpg"
        elif "image/webp" in header:
            mime, ext = "image/webp", ".webp"
    else:
        b64_part = raw_str

    try:
        raw = base64.b64decode(b64_part, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=422, detail="Invalid base64 logo image.") from exc
    if len(raw) > MAX_LOGO_BYTES:
        raise HTTPException(status_code=413, detail="Company logo exceeds 2 MB limit.")

    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        mime, ext = "image/png", ".png"
    elif raw[:3] == b"\xff\xd8\xff":
        mime, ext = "image/jpeg", ".jpg"
    elif raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        mime, ext = "image/webp", ".webp"
    else:
        raise HTTPException(status_code=422, detail="Logo must be a valid PNG, JPEG, or WEBP image.")

    for old in BRANDING_DIR.glob("company_logo.*"):
        old.unlink(missing_ok=True)
    filename = f"company_logo{ext}"
    (BRANDING_DIR / filename).write_bytes(raw)

    meta = {}
    if BRANDING_META_FILE.exists():
        try:
            meta = json.loads(BRANDING_META_FILE.read_text(encoding="utf-8"))
        except Exception:
            meta = {}
    meta["logo_filename"] = filename
    meta["mime_type"] = mime
    meta["version"] = str(int(now_ist().timestamp()))
    meta["updated_by"] = admin.id
    meta["updated_at"] = serialize_ist_datetime(now_ist())
    BRANDING_META_FILE.write_text(json.dumps(meta, indent=2), encoding="utf-8")

    record_audit_log(db, actor=admin, action="branding_logo_uploaded", module="settings", target_type="branding", details=f"Uploaded company logo ({filename})")
    db.commit()
    return get_branding_info(db)


def delete_branding_logo(db: Session, admin: User) -> dict:
    BRANDING_DIR.mkdir(parents=True, exist_ok=True)
    for old in BRANDING_DIR.glob("company_logo.*"):
        old.unlink(missing_ok=True)
    if BRANDING_META_FILE.exists():
        try:
            meta = json.loads(BRANDING_META_FILE.read_text(encoding="utf-8"))
        except Exception:
            meta = {}
        meta.pop("logo_filename", None)
        meta["updated_at"] = serialize_ist_datetime(now_ist())
        BRANDING_META_FILE.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    record_audit_log(db, actor=admin, action="branding_logo_deleted", module="settings", target_type="branding", details="Reset company logo to default")
    db.commit()
    return get_branding_info(db)


def read_branding_logo_bytes() -> tuple[bytes, str]:
    if not BRANDING_META_FILE.exists():
        raise HTTPException(status_code=404, detail="Custom company logo not configured.")
    meta = json.loads(BRANDING_META_FILE.read_text(encoding="utf-8"))
    fname = meta.get("logo_filename")
    if not fname:
        raise HTTPException(status_code=404, detail="Custom company logo not configured.")
    path = (BRANDING_DIR / fname).resolve()
    if not path.exists() or path.parent != BRANDING_DIR:
        raise HTTPException(status_code=404, detail="Custom company logo file missing.")
    return path.read_bytes(), meta.get("mime_type", "image/png")


def get_dashboard_preferences(user_id: str) -> dict:
    PREFS_DIR.mkdir(parents=True, exist_ok=True)
    p = PREFS_DIR / f"{user_id}.json"
    if not p.exists():
        return dict(DEFAULT_DASHBOARD_PREFS)
    try:
        stored = json.loads(p.read_text(encoding="utf-8"))
        merged = dict(DEFAULT_DASHBOARD_PREFS)
        merged["density"] = stored.get("density", merged["density"])
        merged["auto_refresh_seconds"] = stored.get("auto_refresh_seconds", merged["auto_refresh_seconds"])
        merged["default_date_range"] = stored.get("default_date_range", merged["default_date_range"])
        merged["widgets"] = {**DEFAULT_DASHBOARD_PREFS["widgets"], **(stored.get("widgets") or {})}
        merged["widget_order"] = stored.get("widget_order") or DEFAULT_DASHBOARD_PREFS["widget_order"]
        return merged
    except Exception:
        return dict(DEFAULT_DASHBOARD_PREFS)


def save_dashboard_preferences(db: Session, user: User, payload) -> dict:
    PREFS_DIR.mkdir(parents=True, exist_ok=True)
    current = get_dashboard_preferences(user.id)
    updated = {
        "density": payload.density,
        "auto_refresh_seconds": payload.auto_refresh_seconds,
        "default_date_range": payload.default_date_range,
        "widgets": {**current["widgets"], **(payload.widgets or {})},
        "widget_order": payload.widget_order or current["widget_order"],
    }
    (PREFS_DIR / f"{user.id}.json").write_text(json.dumps(updated, indent=2), encoding="utf-8")
    record_audit_log(db, actor=user, action="dashboard_preferences_updated", module="dashboard", target_type="user", target_id=user.id, details="Updated personal dashboard customization")
    db.commit()
    return updated


# -------------------- RBAC MATRIX --------------------

def _ensure_rbac_seeded(db: Session) -> None:
    now = now_ist()
    role_map = {r.name: r for r in db.query(Role).all()}
    for name, display, desc in ROLE_DEFINITIONS:
        if name not in role_map:
            r = Role(id=str(uuid.uuid4()), name=name, display_name=display, description=desc, is_system=True, created_at=now, updated_at=now)
            db.add(r)
            role_map[name] = r
    perm_map = {p.code: p for p in db.query(Permission).all()}
    for code, module, action, desc in PERMISSION_CATALOG:
        if code not in perm_map:
            p = Permission(id=str(uuid.uuid4()), code=code, module=module, action=action, description=desc, created_at=now)
            db.add(p)
            perm_map[code] = p
    db.flush()
    existing_pairs = {(rp.role_id, rp.permission_id) for rp in db.query(RolePermission).all()}
    for rname, allowed_codes in DEFAULT_ROLE_PERMISSION_MAP.items():
        r = role_map[rname]
        for code, p in perm_map.items():
            if (r.id, p.id) not in existing_pairs:
                db.add(RolePermission(id=str(uuid.uuid4()), role_id=r.id, permission_id=p.id, allowed=(code in allowed_codes), updated_at=now))
    db.commit()


def get_rbac_matrix(db: Session) -> dict:
    _ensure_rbac_seeded(db)
    roles = db.query(Role).order_by(Role.name.asc()).all()
    perms = db.query(Permission).order_by(Permission.module.asc(), Permission.code.asc()).all()
    rps = db.query(RolePermission).all()
    user_counts = dict(db.query(User.role, func.count(User.id)).group_by(User.role).all())
    rp_map = {(rp.role_id, rp.permission_id): bool(rp.allowed) for rp in rps}

    return {
        "roles": [
            {
                "id": r.id,
                "name": r.name,
                "display_name": r.display_name,
                "description": r.description,
                "is_system": bool(r.is_system),
                "user_count": user_counts.get(r.name, 0),
                "permissions": {p.code: rp_map.get((r.id, p.id), False) for p in perms},
            }
            for r in roles
        ],
        "permissions": [
            {"id": p.id, "code": p.code, "module": p.module, "action": p.action, "description": p.description}
            for p in perms
        ],
    }


def update_role_permissions(db: Session, role_id: str, permissions_map: dict[str, bool], admin: User) -> dict:
    role = db.query(Role).filter(Role.id == role_id).first()
    if not role:
        raise HTTPException(status_code=404, detail="Role not found.")
    actor_is_super = (admin.role or "").strip().lower() == "super_admin"
    if role.name == "super_admin" and not actor_is_super:
        record_audit_log(
            db,
            actor=admin,
            action="privilege_escalation_blocked",
            module="rbac",
            target_type="role",
            target_id=role.id,
            status="denied",
            details="Regular admin attempted to modify Super Administrator permissions",
            auto_commit=True,
        )
        raise HTTPException(status_code=403, detail="Only a Super Administrator can modify Super Administrator permissions.")

    perms = {p.code: p for p in db.query(Permission).all()}
    now = now_ist()
    super_only_codes = {"admins.manage", "system.health"}
    for code, allowed in permissions_map.items():
        if code not in perms:
            continue
        if code in super_only_codes and allowed and not actor_is_super:
            record_audit_log(
                db,
                actor=admin,
                action="privilege_escalation_blocked",
                module="rbac",
                target_type="role",
                target_id=role.id,
                status="denied",
                details=f"Regular admin attempted to grant Super Admin permission '{code}' to '{role.name}'",
                auto_commit=True,
            )
            raise HTTPException(status_code=403, detail=f"Only a Super Administrator can grant '{code}'.")
        if role.name in ("super_admin", "admin") and code in ("rbac.manage", "settings.manage", "admins.manage", "system.health") and not allowed:
            raise HTTPException(status_code=422, detail=f"Cannot revoke critical '{code}' permission from {role.display_name}.")
        p = perms[code]
        rp = db.query(RolePermission).filter(RolePermission.role_id == role.id, RolePermission.permission_id == p.id).first()
        if rp:
            rp.allowed = bool(allowed)
            rp.updated_by = admin.id
            rp.updated_at = now
        else:
            db.add(RolePermission(id=str(uuid.uuid4()), role_id=role.id, permission_id=p.id, allowed=bool(allowed), updated_by=admin.id, updated_at=now))
    record_audit_log(db, actor=admin, action="rbac_permissions_updated", module="rbac", target_type="role", target_id=role.id, details=f"Updated permissions for role '{role.name}'")
    db.commit()
    return get_rbac_matrix(db)


# -------------------- AGENT DEVICES & HEARTBEAT --------------------

def record_agent_heartbeat(db: Session, user: User, payload, ip_address: Optional[str]) -> dict:
    now = now_ist()
    dev = (
        db.query(AgentDevice)
        .filter(
            AgentDevice.user_id == user.id,
            AgentDevice.device_id == payload.device_id,
            AgentDevice.client_type == payload.client_type,
        )
        .first()
    )
    if dev and dev.is_revoked:
        raise HTTPException(status_code=403, detail="This monitoring device has been revoked by an administrator.")

    sync_at = None
    if payload.last_sync_at:
        sync_at = payload.last_sync_at.astimezone(IST).replace(tzinfo=None) if payload.last_sync_at.tzinfo else payload.last_sync_at

    if dev:
        dev.device_name = payload.device_name
        dev.os_info = payload.os_info
        dev.agent_version = payload.agent_version
        dev.ip_address = ip_address
        dev.status = payload.status
        dev.last_heartbeat_at = now
        if sync_at:
            dev.last_sync_at = sync_at
        dev.sync_error_count = payload.sync_error_count
        dev.last_error = payload.last_error
        dev.metadata_json = payload.metadata or {}
        dev.updated_at = now
    else:
        dev = AgentDevice(
            id=str(uuid.uuid4()),
            user_id=user.id,
            device_id=payload.device_id,
            device_name=payload.device_name,
            os_info=payload.os_info,
            client_type=payload.client_type,
            agent_version=payload.agent_version,
            ip_address=ip_address,
            status=payload.status,
            is_revoked=False,
            last_heartbeat_at=now,
            last_sync_at=sync_at,
            sync_error_count=payload.sync_error_count,
            last_error=payload.last_error,
            metadata_json=payload.metadata or {},
            created_at=now,
            updated_at=now,
        )
        db.add(dev)
    db.commit()
    return {"message": "Heartbeat recorded.", "device_id": dev.id, "status": dev.status}


def list_agent_devices(db: Session) -> dict:
    now = now_ist()
    online_cutoff = now - timedelta(minutes=10)
    devices = db.query(AgentDevice).order_by(AgentDevice.last_heartbeat_at.desc()).all()
    users = {u.id: u for u in db.query(User).all()}

    items = []
    seen_users: set[str] = set()
    for d in devices:
        emp = users.get(d.user_id)
        seen_users.add(d.user_id)
        computed_status = "revoked" if d.is_revoked else ("online" if d.last_heartbeat_at >= online_cutoff else "offline")
        items.append(
            {
                "id": d.id,
                "user_id": d.user_id,
                "employee_name": emp.full_name if emp else "Unknown",
                "employee_code": emp.employee_code if emp else None,
                "department": emp.department if emp else None,
                "device_id": d.device_id,
                "device_name": d.device_name,
                "os_info": d.os_info,
                "client_type": d.client_type,
                "agent_version": d.agent_version or "1.0-fastapi",
                "ip_address": d.ip_address,
                "status": computed_status,
                "is_revoked": bool(d.is_revoked),
                "last_heartbeat_at": serialize_ist_datetime(d.last_heartbeat_at),
                "last_sync_at": serialize_ist_datetime(d.last_sync_at),
                "sync_error_count": d.sync_error_count,
                "last_error": d.last_error,
                "source": "heartbeat",
            }
        )

    # Also surface active telemetry workstations derived from recent app_usage / screenshots if not registered via heartbeat yet
    latest_usage = (
        db.query(AppUsage.user_id, func.max(AppUsage.started_at).label("last_seen"))
        .group_by(AppUsage.user_id)
        .all()
    )
    for uid, last_seen in latest_usage:
        if uid in seen_users or uid not in users:
            continue
        emp = users[uid]
        is_online = bool(last_seen and last_seen >= online_cutoff)
        items.append(
            {
                "id": f"telemetry-{uid}",
                "user_id": uid,
                "employee_name": emp.full_name,
                "employee_code": emp.employee_code,
                "department": emp.department,
                "device_id": f"workstation-{uid[:8]}",
                "device_name": f"{emp.full_name} Workstation",
                "os_info": "Windows / Browser Telemetry",
                "client_type": "telemetry_inferred",
                "agent_version": "1.0-fastapi",
                "ip_address": None,
                "status": "online" if is_online else "offline",
                "is_revoked": False,
                "last_heartbeat_at": serialize_ist_datetime(last_seen),
                "last_sync_at": serialize_ist_datetime(last_seen),
                "sync_error_count": 0,
                "last_error": None,
                "source": "telemetry",
            }
        )

    return {
        "total": len(items),
        "online": sum(1 for i in items if i["status"] == "online"),
        "offline": sum(1 for i in items if i["status"] == "offline"),
        "revoked": sum(1 for i in items if i["status"] == "revoked"),
        "data": items,
    }


def set_device_revoked(db: Session, device_row_id: str, revoked: bool, admin: User) -> dict:
    dev = db.query(AgentDevice).filter(AgentDevice.id == device_row_id).first()
    if not dev:
        raise HTTPException(status_code=404, detail="Registered device not found.")
    dev.is_revoked = revoked
    dev.status = "revoked" if revoked else "offline"
    dev.updated_at = now_ist()
    record_audit_log(
        db,
        actor=admin,
        action="device_revoked" if revoked else "device_restored",
        module="devices",
        target_type="agent_device",
        target_id=dev.id,
        details=f"{'Revoked' if revoked else 'Restored'} device '{dev.device_name}'",
    )
    db.commit()
    return {"message": f"Device {'revoked' if revoked else 'restored'} successfully."}


# -------------------- NOTIFICATIONS & BROADCASTS --------------------

def create_admin_notification(db: Session, payload, admin: User) -> dict:
    now = now_ist()
    exp = None
    if payload.expires_at:
        exp = payload.expires_at.astimezone(IST).replace(tzinfo=None) if payload.expires_at.tzinfo else payload.expires_at
    notif = Notification(
        id=str(uuid.uuid4()),
        title=payload.title.strip(),
        message=payload.message.strip(),
        category=payload.category,
        priority=payload.priority,
        target_scope=payload.target_scope,
        target_value=(payload.target_value.strip() if payload.target_value else None),
        created_by=admin.id,
        expires_at=exp,
        is_active=True,
        created_at=now,
    )
    db.add(notif)
    record_audit_log(
        db,
        actor=admin,
        action="notification_broadcast",
        module="notifications",
        target_type="notification",
        target_id=notif.id,
        details=f"Broadcast '{notif.title}' to scope={notif.target_scope}",
    )
    db.commit()
    return {"id": notif.id, "title": notif.title, "created_at": serialize_ist_datetime(notif.created_at)}


def list_admin_notifications(db: Session) -> list[dict]:
    notifs = db.query(Notification).order_by(Notification.created_at.desc()).limit(100).all()
    reads = dict(db.query(NotificationRead.notification_id, func.count(NotificationRead.id)).group_by(NotificationRead.notification_id).all())
    users = {u.id: u.full_name for u in db.query(User).all()}
    return [
        {
            "id": n.id,
            "title": n.title,
            "message": n.message,
            "category": n.category,
            "priority": n.priority,
            "target_scope": n.target_scope,
            "target_value": n.target_value,
            "created_by_name": users.get(n.created_by, "System") if n.created_by else "System",
            "expires_at": serialize_ist_datetime(n.expires_at),
            "is_active": bool(n.is_active),
            "read_count": reads.get(n.id, 0),
            "created_at": serialize_ist_datetime(n.created_at),
        }
        for n in notifs
    ]


def list_my_notifications(db: Session, user: User) -> list[dict]:
    now = now_ist()
    notifs = db.query(Notification).filter(Notification.is_active.is_(True)).order_by(Notification.created_at.desc()).limit(50).all()
    read_ids = {r.notification_id for r in db.query(NotificationRead).filter(NotificationRead.user_id == user.id).all()}
    out = []
    for n in notifs:
        if n.expires_at and n.expires_at < now:
            continue
        scope = n.target_scope
        val = (n.target_value or "").strip().lower()
        match = (
            scope == "all"
            or (scope == "role" and val == (user.role or "").lower())
            or (scope == "department" and val in ((user.department or "").lower(), (user.department_id or "").lower()))
            or (scope == "team" and val == (user.team_id or "").lower())
            or (scope == "user" and val == user.id.lower())
        )
        if not match:
            continue
        out.append(
            {
                "id": n.id,
                "title": n.title,
                "message": n.message,
                "category": n.category,
                "priority": n.priority,
                "is_read": n.id in read_ids,
                "created_at": serialize_ist_datetime(n.created_at),
            }
        )
    return out


def mark_notification_read(db: Session, notification_id: str, user: User) -> dict:
    exists = db.query(NotificationRead).filter(NotificationRead.notification_id == notification_id, NotificationRead.user_id == user.id).first()
    if not exists:
        db.add(NotificationRead(id=str(uuid.uuid4()), notification_id=notification_id, user_id=user.id, read_at=now_ist()))
        db.commit()
    return {"message": "Marked as read."}


# -------------------- SCREENSHOT POLICIES & AUDITED DELETION --------------------

def get_screenshot_storage_stats(db: Session) -> dict:
    total = db.query(Screenshot).count()
    settings = db.query(MonitorSettings).filter(MonitorSettings.id == 1).first()
    storage = get_storage_status()
    root = _get_storage_root()
    total_bytes = 0
    if root.exists():
        for p in root.rglob("*"):
            if p.is_file():
                try:
                    total_bytes += p.stat().st_size
                except OSError:
                    pass
    retention_days = int(getattr(settings, "screenshot_retention_days", 30) if settings else 30)
    cutoff = now_ist() - timedelta(days=retention_days)
    expired_count = db.query(Screenshot).filter(Screenshot.captured_at < cutoff).count()
    access_logs = (
        db.query(ScreenshotAccessLog)
        .order_by(ScreenshotAccessLog.created_at.desc())
        .limit(50)
        .all()
    )
    users = {u.id: u.full_name for u in db.query(User).all()}
    return {
        "total_screenshots": total,
        "expired_screenshots": expired_count,
        "retention_days": retention_days,
        "blur_screenshots": bool(getattr(settings, "blur_screenshots", False) if settings else False),
        "screenshots_enabled": bool(getattr(settings, "screenshots_enabled", True) if settings else True),
        "screenshot_interval_minutes": int(settings.screenshot_interval_minutes if settings else 5),
        "storage_provider": storage["provider"],
        "storage_used_bytes": total_bytes,
        "access_logs": [
            {
                "id": l.id,
                "screenshot_id": l.screenshot_id,
                "employee_name": users.get(l.employee_id, l.employee_id),
                "accessed_by_name": users.get(l.accessed_by, "System") if l.accessed_by else "System",
                "action": l.action,
                "reason": l.reason,
                "created_at": serialize_ist_datetime(l.created_at),
            }
            for l in access_logs
        ],
    }


def delete_screenshot_audited(db: Session, screenshot_id: str, reason: str, admin: User) -> dict:
    ss = db.query(Screenshot).filter(Screenshot.id == screenshot_id).first()
    if not ss:
        raise HTTPException(status_code=404, detail="Screenshot not found.")
    file_path = ss.file_path
    emp_id = ss.employee_id
    now = now_ist()
    db.add(
        ScreenshotAccessLog(
            id=str(uuid.uuid4()),
            screenshot_id=screenshot_id,
            employee_id=emp_id,
            accessed_by=admin.id,
            action="deleted",
            reason=reason.strip(),
            created_at=now,
        )
    )
    record_audit_log(
        db,
        actor=admin,
        action="screenshot_deleted",
        module="screenshots",
        target_type="screenshot",
        target_id=screenshot_id,
        details=f"Deleted screenshot for user {emp_id}: {reason.strip()}",
    )
    db.delete(ss)
    db.commit()

    # Safely remove local file if stored locally
    if file_path and not file_path.startswith("r2://"):
        candidate = (_get_storage_root() / file_path).resolve()
        if candidate.exists() and _get_storage_root() in candidate.parents:
            try:
                candidate.unlink()
            except OSError:
                pass
    return {"message": "Screenshot deleted with audit log.", "id": screenshot_id}


def purge_expired_screenshots(db: Session, admin: User) -> dict:
    settings = db.query(MonitorSettings).filter(MonitorSettings.id == 1).first()
    retention_days = int(getattr(settings, "screenshot_retention_days", 30) if settings else 30)
    cutoff = now_ist() - timedelta(days=retention_days)
    expired = db.query(Screenshot).filter(Screenshot.captured_at < cutoff).all()
    deleted = 0
    for ss in expired:
        delete_screenshot_audited(db, ss.id, f"Retention cleanup (>{retention_days} days)", admin)
        deleted += 1
    return {"deleted_count": deleted, "retention_days": retention_days}


# -------------------- UNIFIED AUDIT LOGS --------------------

def list_audit_logs(
    db: Session,
    module: Optional[str] = None,
    status_filter: Optional[str] = None,
    search: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
) -> dict:
    q = db.query(AuditLog)
    if module and module != "all":
        q = q.filter(AuditLog.module == module)
    if status_filter and status_filter != "all":
        q = q.filter(AuditLog.status == status_filter)
    if search and search.strip():
        like = f"%{search.strip()}%"
        q = q.filter(
            AuditLog.action.ilike(like)
            | AuditLog.actor_email.ilike(like)
            | AuditLog.details.ilike(like)
            | AuditLog.module.ilike(like)
        )
    total = q.count()
    rows = q.order_by(AuditLog.created_at.desc()).offset(offset).limit(limit).all()
    return {
        "total": total,
        "data": [
            {
                "id": r.id,
                "actor_id": r.actor_id,
                "actor_email": r.actor_email,
                "actor_role": r.actor_role,
                "action": r.action,
                "module": r.module,
                "target_type": r.target_type,
                "target_id": r.target_id,
                "status": r.status,
                "ip_address": r.ip_address,
                "user_agent": r.user_agent,
                "details": r.details,
                "created_at": serialize_ist_datetime(r.created_at),
            }
            for r in rows
        ],
    }
