"""Core attendance business logic for MySQL."""

import logging
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from fastapi import HTTPException, status
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import settings
from app.models import (
    AttendanceCorrection,
    AttendanceRecheckinRequest,
    AttendanceRecord,
    User,
)
from app.schemas_attendance import MAX_ATTENDANCE_PAGE_LIMIT, normalize_break_entries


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

    if role in ("hr", "admin", "super_admin"):
        return base

    if role == "manager":
        dept = (current_user.department or "").strip().lower()
        preds = [User.id == current_user.id, User.reporting_manager_id == current_user.id]
        if dept:
            preds.append(func.lower(User.department) == dept)
        return base.filter(or_(*preds))

    if role == "team_lead":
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
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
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
                .order_by(AttendanceRecord.clock_in.desc())
                .first()
            )

            approved_request = None
            if existing_today:
                today_requests = (
                    db.query(AttendanceRecheckinRequest)
                    .filter(
                        AttendanceRecheckinRequest.employee_id == user_id,
                        AttendanceRecheckinRequest.working_date == today,
                    )
                    .order_by(AttendanceRecheckinRequest.requested_at.desc())
                    .with_for_update()
                    .all()
                )

                rejected_req = next(
                    (req for req in today_requests if req.status == "rejected"),
                    None,
                )
                if rejected_req is not None:
                    reason_text = (
                        f" Reason: {rejected_req.rejection_reason}"
                        if rejected_req.rejection_reason
                        else ""
                    )
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail=f"Your re-check-in request for today was rejected by HR.{reason_text}",
                    )

                approved_request = next(
                    (
                        req
                        for req in today_requests
                        if req.status == "approved" and req.consumed_attendance_id is None
                    ),
                    None,
                )

                if approved_request is None:
                    pending_req = next(
                        (req for req in today_requests if req.status == "pending"),
                        None,
                    )
                    if pending_req is not None:
                        raise HTTPException(
                            status_code=status.HTTP_403_FORBIDDEN,
                            detail="You have already checked out for today. Your request for another check-in has been sent to HR. Please wait for approval.",
                        )
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="You have already checked out for today. HR approval is required before checking in again.",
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
                notes=(
                    f"Approved same-day re-check-in (Request {approved_request.id})"
                    if approved_request is not None
                    else None
                ),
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
            # Persist the new attendance row inside this transaction before setting
            # consumed_attendance_id so MySQL fk_recheckin_consumed_att is satisfied.
            db.flush()

            if approved_request is not None:
                approved_request.status = "consumed"
                approved_request.consumed_attendance_id = record.id
                approved_request.updated_at = now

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
        .order_by(AttendanceRecord.clock_in.desc())
        .first()
    )


def _build_user_attendance_history_query(
    db: Session,
    user_id: str,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    status_filter: Optional[str] = None,
    include_overnight: bool = True,
):
    """Build filtered read-only query for one employee's attendance history."""

    if start_date and end_date and start_date > end_date:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="start_date cannot be after end_date.",
        )

    clean_status = (status_filter or "all").strip().lower() or "all"
    query = db.query(AttendanceRecord).filter(AttendanceRecord.user_id == user_id)

    date_clauses = []
    if start_date is not None:
        date_clauses.append(AttendanceRecord.work_date >= start_date)
    if end_date is not None:
        date_clauses.append(AttendanceRecord.work_date <= end_date)

    if date_clauses:
        date_condition = date_clauses[0] if len(date_clauses) == 1 else (date_clauses[0] & date_clauses[1])
        today = ist_today()
        if (
            include_overnight
            and (end_date is None or end_date >= today)
            and clean_status in ("all", "working", "on_break")
        ):
            date_condition = or_(
                date_condition,
                AttendanceRecord.status.in_(ACTIVE_STATUSES),
            )
        query = query.filter(date_condition)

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

    return query


def get_attendance_history_paginated(
    db: Session,
    user_id: str,
    limit: int = 30,
    offset: int = 0,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    status_filter: Optional[str] = None,
    include_overnight: bool = True,
) -> dict:
    """Return paginated employee attendance history and total matching count, newest first."""

    safe_limit = max(1, min(int(limit), MAX_ATTENDANCE_PAGE_LIMIT))
    safe_offset = max(0, int(offset))

    query = _build_user_attendance_history_query(
        db=db,
        user_id=user_id,
        start_date=start_date,
        end_date=end_date,
        status_filter=status_filter,
        include_overnight=include_overnight,
    )

    total_count = query.count()
    records = (
        query.order_by(AttendanceRecord.clock_in.desc())
        .offset(safe_offset)
        .limit(safe_limit)
        .all()
    )

    return {
        "data": records,
        "total_count": total_count,
        "limit": safe_limit,
        "offset": safe_offset,
    }


def get_attendance_history(
    db: Session,
    user_id: str,
    limit: int = 30,
):
    """Return employee attendance history, newest first."""

    return get_attendance_history_paginated(
        db=db,
        user_id=user_id,
        limit=limit,
        offset=0,
    )["data"]


def get_attendance_report(
    db: Session,
    user_id: str,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    status_filter: Optional[str] = None,
    page: int = 1,
    page_size: int = 10,
    include_overnight: bool = True,
) -> dict:
    """Return page-based attendance report records with total count."""

    safe_page = max(1, int(page))
    safe_page_size = max(1, min(int(page_size), MAX_ATTENDANCE_PAGE_LIMIT))
    offset = (safe_page - 1) * safe_page_size

    res = get_attendance_history_paginated(
        db=db,
        user_id=user_id,
        limit=safe_page_size,
        offset=offset,
        start_date=start_date,
        end_date=end_date,
        status_filter=status_filter,
        include_overnight=include_overnight,
    )

    return {
        "data": res["data"],
        "total_count": res["total_count"],
        "page": safe_page,
        "page_size": res["limit"],
    }


def get_attendance_summary(
    db: Session,
    user_id: str,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    include_overnight: bool = True,
) -> dict:
    """Compute read-only attendance summary totals for the employee's filtered shifts."""

    records = (
        _build_user_attendance_history_query(
            db=db,
            user_id=user_id,
            start_date=start_date,
            end_date=end_date,
            status_filter="all",
            include_overnight=include_overnight,
        )
        .order_by(AttendanceRecord.clock_in.desc())
        .all()
    )

    now = ist_now()
    today = ist_today()
    total_work_seconds = 0
    total_break_seconds = 0
    completed_count = 0
    active_count = 0
    overnight_count = 0

    for rec in records:
        brk = int(rec.total_break_seconds or 0)
        if rec.status == "on_break" and rec.current_break_start:
            brk += max(0, int((now - rec.current_break_start).total_seconds()))
        total_break_seconds += brk

        if rec.total_work_seconds is not None:
            total_work_seconds += int(rec.total_work_seconds)
        elif rec.status in ACTIVE_STATUSES and rec.clock_in is not None:
            end_ref = (
                rec.current_break_start
                if rec.status == "on_break" and rec.current_break_start
                else now
            )
            elapsed = max(0, int((end_ref - rec.clock_in).total_seconds()))
            total_work_seconds += max(0, elapsed - int(rec.total_break_seconds or 0))

        if rec.status == "completed":
            completed_count += 1
        elif rec.status in ACTIVE_STATUSES:
            active_count += 1

        if rec.clock_in and rec.clock_out:
            if _normalize_ist_datetime(rec.clock_in).date() != _normalize_ist_datetime(rec.clock_out).date():
                overnight_count += 1
        elif rec.status in ACTIVE_STATUSES and rec.clock_in:
            if _normalize_ist_datetime(rec.clock_in).date() < today or (rec.work_date and rec.work_date < today):
                overnight_count += 1

    total_records = len(records)
    return {
        "total_records": total_records,
        "completed_count": completed_count,
        "active_count": active_count,
        "total_work_seconds": total_work_seconds,
        "total_break_seconds": total_break_seconds,
        "avg_daily_work_seconds": round(total_work_seconds / total_records) if total_records > 0 else 0,
        "overnight_count": overnight_count,
    }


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
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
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

        if record.user_id == performed_by and caller_role.strip().lower() not in ("admin", "super_admin"):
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
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Checkout time must be later than clock-in time.",
            )

        if corrected_checkout > now:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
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
                        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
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
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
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
    if role not in ("hr", "admin", "super_admin") and record.user_id != current_user.id:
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
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="threshold_hours must be greater than 0.",
        )

    if eff_credit <= 0 or eff_credit > eff_threshold:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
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



# ============================================================
# SAME-DAY RE-CHECK-IN HR APPROVAL WORKFLOW
# ============================================================

STANDARD_DAILY_WORK_SECONDS = 8 * 3600


def _serialize_recheckin_request(
    req: AttendanceRecheckinRequest,
    emp: Optional[User],
    reviewer: Optional[User],
    first_clock_in: Optional[datetime],
) -> dict:
    return {
        "id": req.id,
        "employee_id": req.employee_id,
        "employee_name": emp.full_name if emp else None,
        "employee_code": emp.employee_code if emp else None,
        "department": (emp.department if emp and emp.department else "Unassigned"),
        "attendance_id": req.attendance_id,
        "working_date": req.working_date,
        "first_clock_in": first_clock_in,
        "previous_checkout_at": req.previous_checkout_at,
        "requested_at": req.requested_at,
        "status": req.status,
        "reviewed_by": req.reviewed_by,
        "reviewed_by_name": reviewer.full_name if reviewer else None,
        "reviewed_at": req.reviewed_at,
        "rejection_reason": req.rejection_reason,
        "consumed_attendance_id": req.consumed_attendance_id,
        "created_at": req.created_at,
        "updated_at": req.updated_at,
    }


def _get_first_clock_in_for_day(
    db: Session,
    employee_id: str,
    working_date: date,
) -> Optional[datetime]:
    rec = (
        db.query(AttendanceRecord.clock_in)
        .filter(
            AttendanceRecord.user_id == employee_id,
            AttendanceRecord.work_date == working_date,
        )
        .order_by(AttendanceRecord.clock_in.asc())
        .first()
    )
    return rec[0] if rec else None


def request_same_day_recheckin(db: Session, user_id: str) -> dict:
    """Create a pending HR approval request for same-day re-check-in after check-out."""
    try:
        emp = _lock_user(db, user_id)
        now = ist_now()
        today = ist_today()

        active = _get_active_shift(db, user_id)
        if active is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An active work shift already exists.",
            )

        today_records = (
            db.query(AttendanceRecord)
            .filter(
                AttendanceRecord.user_id == user_id,
                AttendanceRecord.work_date == today,
            )
            .order_by(AttendanceRecord.clock_in.desc())
            .all()
        )
        completed = [r for r in today_records if r.status == "completed" and r.clock_out is not None]
        if not completed:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="You have not checked out for today yet. Check in directly.",
            )

        latest_completed = completed[0]
        first_clock_in = today_records[-1].clock_in

        existing_requests = (
            db.query(AttendanceRecheckinRequest)
            .filter(
                AttendanceRecheckinRequest.employee_id == user_id,
                AttendanceRecheckinRequest.working_date == today,
            )
            .order_by(AttendanceRecheckinRequest.requested_at.desc())
            .with_for_update()
            .all()
        )

        rejected_req = next((r for r in existing_requests if r.status == "rejected"), None)
        if rejected_req is not None:
            reason_msg = (
                f" Reason: {rejected_req.rejection_reason}"
                if rejected_req.rejection_reason
                else ""
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Re-check-in is blocked for today because HR rejected your request.{reason_msg}",
            )

        pending_req = next((r for r in existing_requests if r.status == "pending"), None)
        if pending_req is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="You have already checked out for today. Your request for another check-in has already been sent to HR.",
            )

        approved_req = next(
            (
                r
                for r in existing_requests
                if r.status == "approved" and r.consumed_attendance_id is None
            ),
            None,
        )
        if approved_req is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Your re-check-in request is already approved. You can check in now.",
            )

        dup_for_shift = next(
            (r for r in existing_requests if r.attendance_id == latest_completed.id),
            None,
        )
        if dup_for_shift is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A re-check-in request already exists for this completed shift.",
            )

        new_req = AttendanceRecheckinRequest(
            id=str(uuid.uuid4()),
            employee_id=user_id,
            attendance_id=latest_completed.id,
            working_date=today,
            previous_checkout_at=latest_completed.clock_out,
            requested_at=now,
            status="pending",
            reviewed_by=None,
            reviewed_at=None,
            rejection_reason=None,
            consumed_attendance_id=None,
            created_at=now,
            updated_at=now,
        )
        db.add(new_req)
        try:
            db.commit()
        except IntegrityError as ie:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A duplicate re-check-in request was prevented.",
            ) from ie

        db.refresh(new_req)
        return {
            "message": "You have already checked out for today. Your request for another check-in has been sent to HR. Please wait for approval.",
            "data": _serialize_recheckin_request(new_req, emp, None, first_clock_in),
        }
    except Exception as exc:
        _rollback_and_raise(db, exc)


def get_recheckin_status_for_user(db: Session, user_id: str) -> dict:
    """Return employee's same-day re-check-in eligibility, request status, and daily totals."""
    today = ist_today()
    now = ist_now()
    emp = db.query(User).filter(User.id == user_id).first()

    today_records = (
        db.query(AttendanceRecord)
        .filter(
            AttendanceRecord.user_id == user_id,
            AttendanceRecord.work_date == today,
        )
        .order_by(AttendanceRecord.clock_in.asc())
        .all()
    )
    active = _get_active_shift(db, user_id)

    daily_work = 0
    daily_break = 0
    for rec in today_records:
        brk = int(rec.total_break_seconds or 0)
        if rec.status == "on_break" and rec.current_break_start:
            brk += max(0, int((now - rec.current_break_start).total_seconds()))
        daily_break += brk

        if rec.total_work_seconds is not None and rec.status == "completed":
            daily_work += int(rec.total_work_seconds)
        else:
            elapsed = max(0, int((now - rec.clock_in).total_seconds()))
            daily_work += max(0, elapsed - brk)

    daily_overtime = max(0, daily_work - STANDARD_DAILY_WORK_SECONDS)
    first_clock_in = today_records[0].clock_in if today_records else None
    completed = [r for r in today_records if r.status == "completed" and r.clock_out is not None]
    previous_clock_out = completed[-1].clock_out if completed else None

    requests_today = (
        db.query(AttendanceRecheckinRequest)
        .filter(
            AttendanceRecheckinRequest.employee_id == user_id,
            AttendanceRecheckinRequest.working_date == today,
        )
        .order_by(AttendanceRecheckinRequest.requested_at.desc())
        .all()
    )
    latest_req = requests_today[0] if requests_today else None
    reviewer = (
        db.query(User).filter(User.id == latest_req.reviewed_by).first()
        if latest_req and latest_req.reviewed_by
        else None
    )

    rejected_today = any(r.status == "rejected" for r in requests_today)
    has_unconsumed_approval = any(
        r.status == "approved" and r.consumed_attendance_id is None
        for r in requests_today
    )

    has_completed_shift_today = bool(completed)
    active_shift_exists = active is not None
    requires_hr_approval = (not active_shift_exists) and has_completed_shift_today and (not has_unconsumed_approval)
    can_check_in = (not active_shift_exists) and (
        (not today_records) or (has_unconsumed_approval and not rejected_today)
    )

    return {
        "working_date": today,
        "has_completed_shift_today": has_completed_shift_today,
        "active_shift_exists": active_shift_exists,
        "requires_hr_approval": requires_hr_approval,
        "can_check_in": can_check_in,
        "first_clock_in": first_clock_in,
        "previous_clock_out": previous_clock_out,
        "sessions_count": len(today_records),
        "daily_total_work_seconds": daily_work,
        "daily_total_break_seconds": daily_break,
        "daily_overtime_seconds": daily_overtime,
        "request": (
            _serialize_recheckin_request(latest_req, emp, reviewer, first_clock_in)
            if latest_req is not None
            else None
        ),
    }


def list_hr_recheckin_requests(
    db: Session,
    status_filter: Optional[str] = "all",
    target_date: Optional[date] = None,
) -> dict:
    """List same-day re-check-in requests for HR / Admin dashboards."""
    query = db.query(AttendanceRecheckinRequest)

    clean_status = (status_filter or "all").strip().lower()
    if clean_status != "all":
        query = query.filter(AttendanceRecheckinRequest.status == clean_status)
    if target_date is not None:
        query = query.filter(AttendanceRecheckinRequest.working_date == target_date)

    rows = (
        query.order_by(AttendanceRecheckinRequest.requested_at.desc())
        .limit(200)
        .all()
    )
    if not rows:
        return {"data": [], "total_count": 0}

    user_ids = {r.employee_id for r in rows} | {r.reviewed_by for r in rows if r.reviewed_by}
    users = db.query(User).filter(User.id.in_(user_ids)).all()
    user_map = {u.id: u for u in users}

    pairs = {(r.employee_id, r.working_date) for r in rows}
    first_clock_map: dict[tuple[str, date], datetime] = {}
    if pairs:
        emp_ids = [p[0] for p in pairs]
        dates = [p[1] for p in pairs]
        att_rows = (
            db.query(AttendanceRecord)
            .filter(
                AttendanceRecord.user_id.in_(emp_ids),
                AttendanceRecord.work_date.in_(dates),
            )
            .order_by(AttendanceRecord.clock_in.asc())
            .all()
        )
        for att in att_rows:
            first_clock_map.setdefault((att.user_id, att.work_date), att.clock_in)

    serialized = [
        _serialize_recheckin_request(
            r,
            user_map.get(r.employee_id),
            user_map.get(r.reviewed_by) if r.reviewed_by else None,
            first_clock_map.get((r.employee_id, r.working_date)),
        )
        for r in rows
    ]
    return {"data": serialized, "total_count": len(serialized)}


def review_recheckin_request(
    db: Session,
    reviewer: User,
    request_id: str,
    approve: bool,
    rejection_reason: Optional[str] = None,
) -> dict:
    """Approve or reject a pending re-check-in request (HR/Admin only, no self-approval)."""
    try:
        req = (
            db.query(AttendanceRecheckinRequest)
            .filter(AttendanceRecheckinRequest.id == request_id)
            .with_for_update()
            .first()
        )
        if req is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Re-check-in approval request not found.",
            )

        if req.employee_id == reviewer.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You cannot approve or reject your own re-check-in request.",
            )

        if req.status != "pending":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"This request has already been processed ({req.status}).",
            )

        now = ist_now()
        req.reviewed_by = reviewer.id
        req.reviewed_at = now
        req.updated_at = now

        if approve:
            req.status = "approved"
            req.rejection_reason = None
            msg = "Re-check-in request approved. Employee can now check in again today."
        else:
            clean_reason = (rejection_reason or "").strip()
            if len(clean_reason) < 5:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Rejection reason must contain at least 5 characters.",
                )
            req.status = "rejected"
            req.rejection_reason = clean_reason
            msg = "Re-check-in request rejected. Re-check-in remains blocked for today."

        db.commit()
        db.refresh(req)

        emp = db.query(User).filter(User.id == req.employee_id).first()
        first_clock_in = _get_first_clock_in_for_day(db, req.employee_id, req.working_date)
        return {
            "message": msg,
            "data": _serialize_recheckin_request(req, emp, reviewer, first_clock_in),
        }
    except Exception as exc:
        _rollback_and_raise(db, exc)
