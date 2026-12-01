"""Core attendance business logic for MySQL."""

import logging
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from fastapi import HTTPException, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.config import settings
from app.models import (
    AttendanceCorrection,
    AttendanceRecord,
    User,
)
from app.schemas_attendance import normalize_break_entries


logger = logging.getLogger(__name__)

IST = timezone(timedelta(hours=5, minutes=30))

ACTIVE_STATUSES = ("working", "on_break")


# ============================================================
# TIMEZONE HELPERS
# ============================================================

def ist_now() -> datetime:
    """Return current IST time as naive datetime for MySQL."""
    return datetime.now(IST).replace(tzinfo=None)


def ist_today() -> date:
    """Return today's date in Asia/Kolkata."""
    return datetime.now(IST).date()


def _normalize_ist_datetime(value: datetime) -> datetime:
    """Convert incoming datetime to naive IST for MySQL."""
    if value.tzinfo is None:
        return value

    return value.astimezone(IST).replace(tzinfo=None)


def _parse_break_end(entry: dict) -> Optional[datetime]:
    """Parse break end timestamp to naive IST datetime if valid."""
    raw = entry.get("end_time") or entry.get("end")
    if not raw:
        return None
    if isinstance(raw, datetime):
        return _normalize_ist_datetime(raw)
    if isinstance(raw, str):
        try:
            parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            return _normalize_ist_datetime(parsed)
        except ValueError:
            return None
    return None


# ============================================================
# COMMON DATABASE & RBAC HELPERS
# ============================================================

def _lock_user(db: Session, user_id: str) -> User:
    """Lock employee row to serialize attendance transitions."""

    user = (
        db.query(User)
        .filter(User.id == user_id)
        .with_for_update()
        .first()
    )

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Employee account not found.",
        )

    if user.account_status != "approved" or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account is not authorized to manage attendance.",
        )

    return user


def _get_active_shift(db: Session, user_id: str):
    """Find employee's latest active attendance record."""

    return (
        db.query(AttendanceRecord)
        .filter(
            AttendanceRecord.user_id == user_id,
            AttendanceRecord.status.in_(ACTIVE_STATUSES),
        )
        .order_by(AttendanceRecord.clock_in.desc())
        .first()
    )


def _get_authorized_users_query(db: Session, current_user: User):
    """
    Scope visible approved/active users strictly by caller role:
    - hr / admin: organization-wide approved & active users
    - manager / team_lead: approved & active users in caller's own department
      (or self-only if caller has no department assigned)
    - employee: self only
    """

    base = db.query(User).filter(
        User.account_status == "approved",
        User.is_active.is_(True),
    )

    role = (current_user.role or "").strip().lower()

    if role in ("hr", "admin"):
        return base

    if role in ("manager", "team_lead"):
        dept = (current_user.department or "").strip()
        if dept:
            return base.filter(func.lower(User.department) == dept.lower())
        return base.filter(User.id == current_user.id)

    return base.filter(User.id == current_user.id)


def _rollback_and_raise(db: Session, exc):
    """Rollback failed transaction and preserve error details in logs."""

    db.rollback()

    if isinstance(exc, HTTPException):
        raise exc

    logger.exception(
        "Attendance operation failed: %s",
        exc,
        exc_info=(type(exc), exc, exc.__traceback__),
    )

    raise HTTPException(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        detail="Attendance operation failed. Check backend terminal logs.",
    ) from exc


# ============================================================
# EMPLOYEE ATTENDANCE ACTIONS
# ============================================================

def perform_attendance_action(
    db: Session,
    user_id: str,
    action: str,
) -> AttendanceRecord:
    """
    Execute one attendance state transition.

    Supported actions:
    start_work, start_break, end_break, end_work
    """

    valid_actions = {
        "start_work",
        "start_break",
        "end_break",
        "end_work",
    }

    if action not in valid_actions:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid attendance action.",
        )

    try:
        _lock_user(db, user_id)

        now = ist_now()
        today = ist_today()

        active = _get_active_shift(db, user_id)

        if action == "start_work":

            if active:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="An active work shift already exists.",
                )

            existing_today = (
                db.query(AttendanceRecord)
                .filter(
                    AttendanceRecord.user_id == user_id,
                    AttendanceRecord.work_date == today,
                )
                .first()
            )

            if existing_today:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Attendance has already been recorded for today.",
                )

            record = AttendanceRecord(
                id=str(uuid.uuid4()),
                user_id=user_id,
                work_date=today,
                status="working",
                clock_in=now,
                clock_out=None,
                current_break_start=None,
                total_break_seconds=0,
                total_work_seconds=None,
                breaks=[],
                notes=None,
                auto_closed=False,
                close_type=None,
                corrected_by=None,
                corrected_at=None,
                correction_reason=None,
                created_at=now,
                updated_at=now,
                open_flag=None,
            )

            db.add(record)
            db.commit()
            db.refresh(record)

            return record

        if active is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="No active work shift exists.",
            )

        if action == "start_break":

            if active.status != "working":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="A break cannot be started in the current state.",
                )

            active.status = "on_break"
            active.current_break_start = now

        elif action == "end_break":

            if active.status != "on_break" or not active.current_break_start:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="There is no active break to end.",
                )

            break_start = active.current_break_start

            duration = max(
                0,
                int((now - break_start).total_seconds()),
            )

            breaks = list(active.breaks or [])
            start_iso = break_start.replace(tzinfo=IST).isoformat()
            end_iso = now.replace(tzinfo=IST).isoformat()

            breaks.append({
                "break_number": len(breaks) + 1,
                "start": start_iso,
                "end": end_iso,
                "start_time": start_iso,
                "end_time": end_iso,
                "duration_seconds": duration,
            })

            active.breaks = breaks

            active.total_break_seconds = (
                (active.total_break_seconds or 0) + duration
            )

            active.current_break_start = None
            active.status = "working"

        elif action == "end_work":

            if active.status == "on_break":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Please end your active break before clocking out.",
                )

            elapsed = max(
                0,
                int((now - active.clock_in).total_seconds()),
            )

            total_break = active.total_break_seconds or 0

            active.total_work_seconds = max(
                0,
                elapsed - total_break,
            )

            active.clock_out = now
            active.status = "completed"
            active.current_break_start = None
            active.close_type = "manual"

        active.updated_at = now

        db.commit()
        db.refresh(active)

        return active

    except Exception as exc:
        _rollback_and_raise(db, exc)


# ============================================================
# EMPLOYEE ATTENDANCE READ OPERATIONS
# ============================================================

def get_today_attendance(
    db: Session,
    user_id: str,
):
    """Return active shift first, including overnight shifts."""

    active = _get_active_shift(db, user_id)

    if active:
        return active

    return (
        db.query(AttendanceRecord)
        .filter(
            AttendanceRecord.user_id == user_id,
            AttendanceRecord.work_date == ist_today(),
        )
        .first()
    )


def get_attendance_history(
    db: Session,
    user_id: str,
    limit: int = 30,
):
    """Return employee attendance history, newest first."""

    safe_limit = max(1, min(int(limit), 100))

    return (
        db.query(AttendanceRecord)
        .filter(AttendanceRecord.user_id == user_id)
        .order_by(AttendanceRecord.clock_in.desc())
        .limit(safe_limit)
        .all()
    )


# ============================================================
# TEAM ATTENDANCE (ROLE-SCOPED)
# ============================================================

def get_team_attendance_today(
    db: Session,
    current_user: User,
):
    """Return authorized employees joined with today's or active overnight shifts."""

    today = ist_today()
    employees = (
        _get_authorized_users_query(db, current_user)
        .order_by(User.full_name.asc())
        .all()
    )

    if not employees:
        return []

    user_ids = [emp.id for emp in employees]

    records = (
        db.query(AttendanceRecord)
        .filter(
            AttendanceRecord.user_id.in_(user_ids),
            or_(
                AttendanceRecord.work_date == today,
                AttendanceRecord.status.in_(ACTIVE_STATUSES),
            ),
        )
        .order_by(AttendanceRecord.clock_in.desc())
        .all()
    )

    record_by_user: dict[str, AttendanceRecord] = {}
    for rec in records:
        existing = record_by_user.get(rec.user_id)
        if existing is None:
            record_by_user[rec.user_id] = rec
            continue
        rec_active = rec.status in ACTIVE_STATUSES
        existing_active = existing.status in ACTIVE_STATUSES
        if rec_active and not existing_active:
            record_by_user[rec.user_id] = rec

    items = []
    for emp in employees:
        rec = record_by_user.get(emp.id)
        items.append({
            "id": emp.id,
            "user_id": emp.id,
            "employee_code": emp.employee_code,
            "full_name": emp.full_name,
            "department": emp.department or "Unassigned",
            "designation": emp.designation,
            "role": emp.role,
            "status": rec.status if rec else "not_checked_in",
            "attendance": rec,
        })

    return items


def get_team_attendance_records(
    db: Session,
    current_user: User,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    employee_id: Optional[str] = None,
    department: Optional[str] = None,
    status_filter: Optional[str] = None,
    include_overnight: bool = True,
):
    """Return role-scoped attendance records joined with employee & correction audit history."""

    today = ist_today()
    eff_start = start_date or today
    eff_end = end_date or today

    if eff_start > eff_end:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="start_date cannot be after end_date.",
        )

    authorized_users = (
        _get_authorized_users_query(db, current_user)
        .order_by(User.full_name.asc())
        .all()
    )
    users_by_id = {u.id: u for u in authorized_users}

    employee_options = [
        {
            "id": u.id,
            "employee_code": u.employee_code,
            "full_name": u.full_name,
            "department": u.department or "Unassigned",
            "designation": u.designation,
            "role": u.role,
        }
        for u in authorized_users
    ]

    if not users_by_id:
        return {"data": [], "total_count": 0, "employees": employee_options}

    target_user_ids = list(users_by_id.keys())

    if employee_id and employee_id != "all":
        if employee_id not in users_by_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to view this employee's attendance.",
            )
        target_user_ids = [employee_id]

    if department and department != "all":
        target_user_ids = [
            uid
            for uid in target_user_ids
            if (users_by_id[uid].department or "Unassigned").lower() == department.lower()
        ]

    if not target_user_ids:
        return {"data": [], "total_count": 0, "employees": employee_options}

    date_condition = (
        (AttendanceRecord.work_date >= eff_start)
        & (AttendanceRecord.work_date <= eff_end)
    )

    clean_status = (status_filter or "all").strip().lower()

    if (
        include_overnight
        and eff_end >= today
        and clean_status in ("all", "working", "on_break")
    ):
        date_condition = or_(
            date_condition,
            AttendanceRecord.status.in_(ACTIVE_STATUSES),
        )

    query = db.query(AttendanceRecord).filter(
        AttendanceRecord.user_id.in_(target_user_ids),
        date_condition,
    )

    if clean_status == "auto_closed":
        query = query.filter(
            or_(
                AttendanceRecord.auto_closed.is_(True),
                AttendanceRecord.close_type == "auto",
            )
        )
    elif clean_status in ("hr_corrected", "corrected"):
        query = query.filter(
            AttendanceRecord.close_type.in_(("hr_corrected", "corrected"))
        )
    elif clean_status != "all":
        query = query.filter(AttendanceRecord.status == clean_status)

    records = (
        query.order_by(
            AttendanceRecord.work_date.desc(),
            AttendanceRecord.clock_in.desc(),
        )
        .limit(1000)
        .all()
    )

    corrections_by_att: dict[str, list[dict]] = {}
    if records:
        att_ids = [r.id for r in records]
        corr_rows = (
            db.query(AttendanceCorrection, User)
            .outerjoin(User, User.id == AttendanceCorrection.performed_by)
            .filter(AttendanceCorrection.attendance_id.in_(att_ids))
            .order_by(AttendanceCorrection.created_at.desc())
            .all()
        )
        for corr, performer in corr_rows:
            corrections_by_att.setdefault(corr.attendance_id, []).append({
                "id": corr.id,
                "attendance_id": corr.attendance_id,
                "user_id": corr.user_id,
                "action": corr.action,
                "old_status": corr.old_status,
                "old_clock_out": corr.old_clock_out,
                "new_clock_out": corr.new_clock_out,
                "old_total_work_seconds": corr.old_total_work_seconds,
                "new_total_work_seconds": corr.new_total_work_seconds,
                "reason": corr.reason,
                "performed_by": corr.performed_by,
                "performed_by_name": performer.full_name if performer else None,
                "performed_by_role": performer.role if performer else None,
                "created_at": corr.created_at,
            })

    items = []
    for rec in records:
        emp = users_by_id[rec.user_id]
        items.append({
            "id": emp.id,
            "employee_code": emp.employee_code,
            "full_name": emp.full_name,
            "department": emp.department or "Unassigned",
            "designation": emp.designation,
            "role": emp.role,
            "attendance": rec,
            "corrections": corrections_by_att.get(rec.id, []),
        })

    return {
        "data": items,
        "total_count": len(items),
        "employees": employee_options,
    }


# ============================================================
# DEPARTMENT ATTENDANCE OVERVIEW
# ============================================================

def get_attendance_overview(
    db: Session,
    target_date: date,
    current_user: User,
):
    """Return role-scoped department-wise attendance counts for target_date (IST)."""

    employees = _get_authorized_users_query(db, current_user).all()

    if not employees:
        return []

    user_ids = [emp.id for emp in employees]
    today = ist_today()

    date_filter = AttendanceRecord.work_date == target_date
    if target_date == today:
        date_filter = or_(
            date_filter,
            AttendanceRecord.status.in_(ACTIVE_STATUSES),
        )

    records = (
        db.query(AttendanceRecord)
        .filter(
            AttendanceRecord.user_id.in_(user_ids),
            date_filter,
        )
        .order_by(AttendanceRecord.clock_in.desc())
        .all()
    )

    records_by_user: dict[str, AttendanceRecord] = {}
    for record in records:
        existing = records_by_user.get(record.user_id)
        if existing is None:
            records_by_user[record.user_id] = record
            continue
        if record.status in ACTIVE_STATUSES and existing.status not in ACTIVE_STATUSES:
            records_by_user[record.user_id] = record

    departments: dict[str, dict] = {}

    for employee in employees:
        department = employee.department or "Unassigned"

        if department not in departments:
            departments[department] = {
                "department": department,
                "total_headcount": 0,
                "working": 0,
                "on_break": 0,
                "completed": 0,
                "not_checked_in": 0,
            }

        item = departments[department]
        item["total_headcount"] += 1

        attendance = records_by_user.get(employee.id)

        if attendance is None:
            item["not_checked_in"] += 1
        elif attendance.status == "working":
            item["working"] += 1
        elif attendance.status == "on_break":
            item["on_break"] += 1
        elif attendance.status == "completed":
            item["completed"] += 1
        else:
            item["not_checked_in"] += 1

    return sorted(
        departments.values(),
        key=lambda item: item["department"].lower(),
    )


# ============================================================
# STALE ACTIVE SHIFT DETECTION (READ-ONLY)
# ============================================================

def get_stale_active_shifts(
    db: Session,
    threshold_hours: int = 12,
    current_user: Optional[User] = None,
):
    """Find active shifts exceeding threshold_hours without modifying them."""

    now = ist_now()
    threshold_time = now - timedelta(hours=threshold_hours)

    if current_user is not None:
        authorized_users = _get_authorized_users_query(db, current_user).all()
        users_by_id = {u.id: u for u in authorized_users}
        if not users_by_id:
            return []
        records = (
            db.query(AttendanceRecord)
            .filter(
                AttendanceRecord.user_id.in_(list(users_by_id.keys())),
                AttendanceRecord.status.in_(ACTIVE_STATUSES),
                AttendanceRecord.clock_in <= threshold_time,
            )
            .order_by(AttendanceRecord.clock_in.asc())
            .all()
        )
        results = [(rec, users_by_id[rec.user_id]) for rec in records]
    else:
        results = (
            db.query(AttendanceRecord, User)
            .join(User, User.id == AttendanceRecord.user_id)
            .filter(
                AttendanceRecord.status.in_(ACTIVE_STATUSES),
                AttendanceRecord.clock_in <= threshold_time,
                User.account_status == "approved",
                User.is_active.is_(True),
            )
            .order_by(AttendanceRecord.clock_in.asc())
            .all()
        )

    data = []

    for record, employee in results:
        data.append({
            "id": record.id,
            "user_id": record.user_id,
            "employeeName": employee.full_name,
            "employee_name": employee.full_name,
            "employeeCode": employee.employee_code,
            "employee_code": employee.employee_code,
            "department": employee.department or "Unassigned",
            "designation": employee.designation,
            "role": employee.role,
            "status": record.status,
            "work_date": record.work_date,
            "clock_in": record.clock_in,
            "clock_out": record.clock_out,
            "current_break_start": record.current_break_start,
            "total_break_seconds": record.total_break_seconds or 0,
            "total_work_seconds": record.total_work_seconds,
            "breaks": normalize_break_entries(record.breaks),
            "auto_closed": bool(record.auto_closed),
            "close_type": record.close_type,
            "updated_at": record.updated_at,
        })

    return data


# ============================================================
# ADMIN / HR: CORRECT CHECKOUT
# ============================================================

def correct_attendance_checkout(
    db: Session,
    attendance_id: str,
    checkout_time: datetime,
    reason: str,
    performed_by: str,
    caller_role: str = "admin",
):
    """
    Correct employee checkout time.

    Saves previous and corrected values in attendance_corrections for audit history.
    """

    try:
        record = (
            db.query(AttendanceRecord)
            .filter(AttendanceRecord.id == attendance_id)
            .with_for_update()
            .first()
        )

        if record is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Attendance record not found.",
            )

        if record.user_id == performed_by and caller_role.strip().lower() != "admin":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You cannot correct your own attendance record.",
            )

        if record.status not in ("working", "on_break", "completed"):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This attendance record cannot be corrected.",
            )

        now = ist_now()
        corrected_checkout = _normalize_ist_datetime(checkout_time)

        if corrected_checkout <= record.clock_in:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Checkout time must be later than clock-in time.",
            )

        if corrected_checkout > now:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Checkout time cannot be in the future.",
            )

        old_status = record.status
        old_clock_out = record.clock_out
        old_total_work_seconds = record.total_work_seconds

        breaks = list(record.breaks or [])
        for entry in breaks:
            if isinstance(entry, dict):
                brk_end = _parse_break_end(entry)
                if brk_end is not None and corrected_checkout < brk_end:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        detail="Checkout time cannot be earlier than the last completed break end time.",
                    )

        total_break_seconds = record.total_break_seconds or 0

        # Close an active break at the corrected checkout time.
        if old_status == "on_break":
            if not record.current_break_start:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Active break start time is missing.",
                )

            if corrected_checkout < record.current_break_start:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="Checkout time cannot be earlier than the active break start.",
                )

            active_break_seconds = max(
                0,
                int((corrected_checkout - record.current_break_start).total_seconds()),
            )
            start_iso = record.current_break_start.replace(tzinfo=IST).isoformat()
            end_iso = corrected_checkout.replace(tzinfo=IST).isoformat()

            breaks.append({
                "break_number": len(breaks) + 1,
                "start": start_iso,
                "end": end_iso,
                "start_time": start_iso,
                "end_time": end_iso,
                "duration_seconds": active_break_seconds,
            })

            total_break_seconds += active_break_seconds

        elapsed_seconds = int((corrected_checkout - record.clock_in).total_seconds())
        new_total_work_seconds = max(0, elapsed_seconds - total_break_seconds)
        clean_reason = reason.strip()

        correction = AttendanceCorrection(
            id=str(uuid.uuid4()),
            attendance_id=record.id,
            user_id=record.user_id,
            action="hr_correction",
            old_status=old_status,
            old_clock_out=old_clock_out,
            new_clock_out=corrected_checkout,
            old_total_work_seconds=old_total_work_seconds,
            new_total_work_seconds=new_total_work_seconds,
            reason=clean_reason,
            performed_by=performed_by,
            created_at=now,
        )

        db.add(correction)

        record.clock_out = corrected_checkout
        record.total_break_seconds = total_break_seconds
        record.total_work_seconds = new_total_work_seconds
        record.breaks = breaks
        record.status = "completed"
        record.current_break_start = None
        record.close_type = "hr_corrected"
        record.corrected_by = performed_by
        record.corrected_at = now
        record.correction_reason = clean_reason
        record.updated_at = now

        db.commit()
        db.refresh(record)

        return record

    except Exception as exc:
        _rollback_and_raise(db, exc)


# ============================================================
# ATTENDANCE CORRECTION HISTORY
# ============================================================

def get_attendance_corrections(
    db: Session,
    attendance_id: str,
    current_user: User,
):
    """Return attendance correction history with performer details after RBAC check."""

    record = (
        db.query(AttendanceRecord)
        .filter(AttendanceRecord.id == attendance_id)
        .first()
    )

    if record is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Attendance record not found.",
        )

    role = (current_user.role or "").strip().lower()
    if role not in ("hr", "admin") and record.user_id != current_user.id:
        authorized_ids = {
            u.id for u in _get_authorized_users_query(db, current_user).all()
        }
        if record.user_id not in authorized_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to view this correction history.",
            )

    rows = (
        db.query(AttendanceCorrection, User)
        .outerjoin(User, User.id == AttendanceCorrection.performed_by)
        .filter(AttendanceCorrection.attendance_id == attendance_id)
        .order_by(AttendanceCorrection.created_at.desc())
        .all()
    )

    return [
        {
            "id": corr.id,
            "attendance_id": corr.attendance_id,
            "user_id": corr.user_id,
            "action": corr.action,
            "old_status": corr.old_status,
            "old_clock_out": corr.old_clock_out,
            "new_clock_out": corr.new_clock_out,
            "old_total_work_seconds": corr.old_total_work_seconds,
            "new_total_work_seconds": corr.new_total_work_seconds,
            "reason": corr.reason,
            "performed_by": corr.performed_by,
            "performed_by_name": performer.full_name if performer else None,
            "performed_by_role": performer.role if performer else None,
            "created_at": corr.created_at,
        }
        for corr, performer in rows
    ]


# ============================================================
# ADMIN / HR: EXPLICIT AUTOMATIC SHIFT CLOSURE
# ============================================================

def auto_close_stale_attendance(
    db: Session,
    performed_by: str,
    threshold_hours: Optional[int] = None,
    credit_hours: Optional[int] = None,
) -> dict:
    """
    Safely auto-close active shifts older than threshold_hours, crediting credit_hours.
    Uses row-level FOR UPDATE locking and re-verification to prevent duplicate execution.
    """

    eff_threshold = (
        threshold_hours
        if threshold_hours is not None
        else settings.AUTO_CLOSE_THRESHOLD_HOURS
    )
    eff_credit = (
        credit_hours
        if credit_hours is not None
        else settings.AUTO_CLOSE_CREDIT_HOURS
    )

    if eff_threshold <= 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="threshold_hours must be greater than 0.",
        )

    if eff_credit <= 0 or eff_credit > eff_threshold:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="credit_hours must be between 1 and threshold_hours.",
        )

    try:
        now = ist_now()
        cutoff = now - timedelta(hours=eff_threshold)
        reason = f"Auto-closed: no check-out recorded within {eff_threshold} hours"

        candidate_ids = [
            row[0]
            for row in (
                db.query(AttendanceRecord.id)
                .filter(
                    AttendanceRecord.status.in_(ACTIVE_STATUSES),
                    AttendanceRecord.clock_in <= cutoff,
                )
                .order_by(AttendanceRecord.clock_in.asc())
                .all()
            )
        ]

        closed_items = []

        for att_id in candidate_ids:
            record = (
                db.query(AttendanceRecord)
                .filter(
                    AttendanceRecord.id == att_id,
                    AttendanceRecord.status.in_(ACTIVE_STATUSES),
                    AttendanceRecord.clock_in <= cutoff,
                )
                .with_for_update()
                .first()
            )

            if record is None:
                continue

            close_at = min(now, record.clock_in + timedelta(hours=eff_credit))
            old_status = record.status
            old_clock_out = record.clock_out
            old_total_work_seconds = record.total_work_seconds

            breaks = list(record.breaks or [])
            total_break_seconds = record.total_break_seconds or 0

            if old_status == "on_break" and record.current_break_start is not None:
                if record.current_break_start < close_at:
                    extra_break = max(
                        0,
                        int((close_at - record.current_break_start).total_seconds()),
                    )
                    start_iso = record.current_break_start.replace(tzinfo=IST).isoformat()
                    end_iso = close_at.replace(tzinfo=IST).isoformat()
                    breaks.append({
                        "break_number": len(breaks) + 1,
                        "start": start_iso,
                        "end": end_iso,
                        "start_time": start_iso,
                        "end_time": end_iso,
                        "duration_seconds": extra_break,
                    })
                    total_break_seconds += extra_break

            elapsed_seconds = max(0, int((close_at - record.clock_in).total_seconds()))
            total_work_seconds = max(0, elapsed_seconds - total_break_seconds)

            correction = AttendanceCorrection(
                id=str(uuid.uuid4()),
                attendance_id=record.id,
                user_id=record.user_id,
                action="auto_close",
                old_status=old_status,
                old_clock_out=old_clock_out,
                new_clock_out=close_at,
                old_total_work_seconds=old_total_work_seconds,
                new_total_work_seconds=total_work_seconds,
                reason=reason,
                performed_by=performed_by,
                created_at=now,
            )
            db.add(correction)

            record.status = "completed"
            record.clock_out = close_at
            record.current_break_start = None
            record.breaks = breaks
            record.total_break_seconds = total_break_seconds
            record.total_work_seconds = total_work_seconds
            record.auto_closed = True
            record.close_type = "auto"
            record.updated_at = now

            closed_items.append({
                "attendance_id": record.id,
                "user_id": record.user_id,
                "work_date": record.work_date,
                "clock_out": close_at,
            })

        db.commit()

        return {
            "message": f"Auto-closed {len(closed_items)} stale attendance shift(s).",
            "threshold_hours": eff_threshold,
            "credit_hours": eff_credit,
            "closed_count": len(closed_items),
            "data": closed_items,
        }

    except Exception as exc:
        _rollback_and_raise(db, exc)
