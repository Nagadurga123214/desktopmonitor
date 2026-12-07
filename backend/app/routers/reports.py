"""HR, Manager, Team Lead, and Admin monitoring report & telemetry health endpoints."""

from datetime import date, datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models import (
    AppUsage,
    AttendanceCorrection,
    AttendanceRecord,
    IdleSession,
    MonitorSettings,
    Screenshot,
    SystemAlert,
    SystemAlertRemediation,
    User,
)
from app.schemas_attendance import normalize_break_entries, serialize_ist_datetime
from app.services.activity_service import classify_usage_category
from app.services.r2_service import get_storage_status

router = APIRouter(
    prefix="/reports",
    tags=["Monitoring Reports"],
)

IST = timezone(timedelta(hours=5, minutes=30))


def _visible_employees(db: Session, current_user: User, employee_id: Optional[str], department: Optional[str]) -> list[User]:
    role = (current_user.role or "").strip().lower()
    if role == "employee":
        if employee_id and employee_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Employees can only view their own monitoring reports.",
            )
        return [current_user]

    if role == "team_lead":
        dept = (current_user.department or "").strip()
        q = db.query(User).filter(User.account_status == "approved", User.is_active.is_(True))
        if dept:
            q = q.filter((User.department == dept) | (User.id == current_user.id))
        else:
            q = q.filter(User.id == current_user.id)
        users = q.order_by(User.full_name.asc()).all()
        if employee_id:
            matched = [u for u in users if u.id == employee_id]
            if not matched:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Employee outside department scope.")
            return matched
        return users

    if role in ("manager", "hr", "admin", "super_admin"):
        q = db.query(User).filter(User.account_status == "approved", User.is_active.is_(True))
        if employee_id:
            q = q.filter(User.id == employee_id)
        if department and department != "all":
            q = q.filter(User.department == department)
        return q.order_by(User.full_name.asc()).all()

    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Unauthorized role.")


@router.get("/daily-activity", summary="Employee-Wise Daily Activity Summary")
def daily_activity_report(
    target_date: Optional[date] = Query(default=None, alias="date"),
    employee_id: Optional[str] = Query(default=None),
    department: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregate attendance, idle time, screenshots, and categorized app/web usage per employee."""
    report_date = target_date or datetime.now(IST).date()
    day_start = datetime.combine(report_date, datetime.min.time())
    day_end = day_start + timedelta(days=1)

    employees = _visible_employees(db, current_user, employee_id, department)
    emp_ids = [u.id for u in employees]
    if not emp_ids:
        return {"date": report_date.isoformat(), "data": [], "total_count": 0}

    today_ist = datetime.now(IST).date()
    att_query = db.query(AttendanceRecord).filter(AttendanceRecord.user_id.in_(emp_ids))
    if report_date == today_ist:
        att_query = att_query.filter(
            (AttendanceRecord.work_date == report_date)
            | (AttendanceRecord.status.in_(("working", "on_break")))
        )
    else:
        att_query = att_query.filter(AttendanceRecord.work_date == report_date)

    att_rows = att_query.order_by(AttendanceRecord.clock_in.asc()).all()
    idle_rows = (
        db.query(IdleSession)
        .filter(
            IdleSession.user_id.in_(emp_ids),
            IdleSession.idle_start >= day_start,
            IdleSession.idle_start < day_end,
        )
        .all()
    )
    ss_rows = (
        db.query(Screenshot)
        .filter(
            Screenshot.employee_id.in_(emp_ids),
            Screenshot.captured_at >= day_start,
            Screenshot.captured_at < day_end,
        )
        .all()
    )
    usage_rows = (
        db.query(AppUsage)
        .filter(
            AppUsage.user_id.in_(emp_ids),
            AppUsage.started_at >= day_start,
            AppUsage.started_at < day_end,
        )
        .all()
    )

    att_by_user: dict[str, list[AttendanceRecord]] = {}
    for r in att_rows:
        att_by_user.setdefault(r.user_id, []).append(r)
    idle_by_user: dict[str, int] = {}
    for s in idle_rows:
        idle_by_user[s.user_id] = idle_by_user.get(s.user_id, 0) + int(s.accumulated_idle_seconds or 0)

    ss_count_by_user: dict[str, int] = {}
    for s in ss_rows:
        ss_count_by_user[s.employee_id] = ss_count_by_user.get(s.employee_id, 0) + 1

    usage_stats: dict[str, dict] = {}
    for u in usage_rows:
        bucket = usage_stats.setdefault(
            u.user_id,
            {"app_seconds": 0, "web_seconds": 0, "productive_seconds": 0, "unproductive_seconds": 0, "neutral_seconds": 0},
        )
        dur = max(0, int(u.duration_seconds or 0))
        bucket["app_seconds"] += dur
        if u.domain:
            bucket["web_seconds"] += dur
        cat = classify_usage_category(u.app_name, u.domain)
        bucket[f"{cat}_seconds"] += dur

    items = []
    now_ist = datetime.now(IST).replace(tzinfo=None)
    for emp in employees:
        shifts = att_by_user.get(emp.id, [])
        work_seconds = 0
        break_seconds = 0
        status_val = "not_checked_in"
        first_clock_in = None
        latest_clock_out = None
        if shifts:
            latest_shift = shifts[-1]
            active_shift = next(
                (s for s in reversed(shifts) if s.status in ("working", "on_break")),
                None,
            )
            status_val = active_shift.status if active_shift is not None else latest_shift.status
            first_clock_in = min((s.clock_in for s in shifts if s.clock_in is not None), default=None)
            if active_shift is None:
                latest_clock_out = max(
                    (s.clock_out for s in shifts if s.clock_out is not None),
                    default=None,
                )
            for s in shifts:
                completed_brk = max(0, int(s.total_break_seconds or 0))
                active_brk = (
                    max(0, int((now_ist - s.current_break_start).total_seconds()))
                    if s.status == "on_break" and s.current_break_start
                    else 0
                )
                break_seconds += completed_brk + active_brk
                if s.total_work_seconds is not None:
                    work_seconds += max(0, int(s.total_work_seconds))
                else:
                    elapsed = max(0, int((now_ist - s.clock_in).total_seconds()))
                    work_seconds += max(0, elapsed - completed_brk - active_brk)

        ust = usage_stats.get(
            emp.id,
            {"app_seconds": 0, "web_seconds": 0, "productive_seconds": 0, "unproductive_seconds": 0, "neutral_seconds": 0},
        )
        items.append(
            {
                "employee_id": emp.id,
                "employee_code": emp.employee_code,
                "full_name": emp.full_name,
                "department": emp.department or "Unassigned",
                "role": emp.role,
                "attendance_status": status_val,
                "clock_in": serialize_ist_datetime(first_clock_in) if first_clock_in else None,
                "clock_out": serialize_ist_datetime(latest_clock_out) if latest_clock_out else None,
                "work_seconds": work_seconds,
                "break_seconds": break_seconds,
                "shifts_count": len(shifts),
                "idle_seconds": idle_by_user.get(emp.id, 0),
                "screenshot_count": ss_count_by_user.get(emp.id, 0),
                **ust,
            }
        )

    return {"date": report_date.isoformat(), "data": items, "total_count": len(items)}


@router.get("/activity-logs", summary="Chronological Attendance, Idle & Audit Activity Timeline")
def activity_logs_report(
    target_date: Optional[date] = Query(default=None, alias="date"),
    employee_id: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Build chronological IST audit timeline from MySQL attendance, idle, correction, and alert records."""
    selected_date = target_date or datetime.now(IST).date()
    today_ist = datetime.now(IST).date()
    day_start = datetime.combine(selected_date, datetime.min.time())
    day_end = day_start + timedelta(days=1)

    employees = _visible_employees(db, current_user, employee_id, None)
    emp_ids = [u.id for u in employees]
    if not emp_ids:
        return {"date": selected_date.isoformat(), "employees": [], "data": []}

    all_users = db.query(User).all()
    user_map = {u.id: u for u in all_users}

    att_q = db.query(AttendanceRecord).filter(AttendanceRecord.user_id.in_(emp_ids))
    if selected_date == today_ist:
        att_q = att_q.filter(
            (AttendanceRecord.work_date == selected_date)
            | (AttendanceRecord.status.in_(("working", "on_break")))
        )
    else:
        att_q = att_q.filter(AttendanceRecord.work_date == selected_date)
    att_rows = att_q.order_by(AttendanceRecord.clock_in.desc()).limit(500).all()

    att_ids = [r.id for r in att_rows]
    corr_rows = (
        db.query(AttendanceCorrection)
        .filter(
            (AttendanceCorrection.attendance_id.in_(att_ids or ["__none__"]))
            | (
                (AttendanceCorrection.user_id.in_(emp_ids))
                & (AttendanceCorrection.created_at >= day_start)
                & (AttendanceCorrection.created_at < day_end)
            )
        )
        .order_by(AttendanceCorrection.created_at.desc())
        .all()
    )

    idle_rows = (
        db.query(IdleSession)
        .filter(
            IdleSession.user_id.in_(emp_ids),
            IdleSession.idle_start >= day_start,
            IdleSession.idle_start < day_end,
        )
        .order_by(IdleSession.idle_start.desc())
        .all()
    )

    events = []
    att_by_id = {r.id: r for r in att_rows}

    for r in att_rows:
        emp = user_map.get(r.user_id)
        emp_name = emp.full_name if emp else "Unknown Employee"
        dept = (emp.department if emp and emp.department else "Unassigned")
        wd_str = r.work_date.isoformat()

        if r.clock_in:
            events.append(
                {
                    "id": f"{r.id}-checkin",
                    "timestamp": serialize_ist_datetime(r.clock_in),
                    "work_date": wd_str,
                    "user_id": r.user_id,
                    "employee_name": emp_name,
                    "department": dept,
                    "type": "check_in",
                    "action": "Check-in",
                    "detail": f"Shift started ({wd_str})",
                    "severity": "success",
                }
            )

        for idx, brk in enumerate(normalize_break_entries(r.breaks)):
            bnum = brk.get("break_number") or (idx + 1)
            if brk.get("start_time"):
                events.append(
                    {
                        "id": f"{r.id}-brk-{idx}-start",
                        "timestamp": str(brk["start_time"]),
                        "work_date": wd_str,
                        "user_id": r.user_id,
                        "employee_name": emp_name,
                        "department": dept,
                        "type": "break_started",
                        "action": "Break started",
                        "detail": f"Break #{bnum} began",
                        "severity": "warning",
                    }
                )
            if brk.get("end_time"):
                dur = int(brk.get("duration_seconds") or 0)
                events.append(
                    {
                        "id": f"{r.id}-brk-{idx}-end",
                        "timestamp": str(brk["end_time"]),
                        "work_date": wd_str,
                        "user_id": r.user_id,
                        "employee_name": emp_name,
                        "department": dept,
                        "type": "break_ended",
                        "action": "Break ended",
                        "detail": f"Break #{bnum} concluded ({dur}s)",
                        "severity": "info",
                    }
                )

        if r.status == "on_break" and r.current_break_start:
            events.append(
                {
                    "id": f"{r.id}-brk-active",
                    "timestamp": serialize_ist_datetime(r.current_break_start),
                    "work_date": wd_str,
                    "user_id": r.user_id,
                    "employee_name": emp_name,
                    "department": dept,
                    "type": "break_started",
                    "action": "Break started",
                    "detail": "Break currently in progress",
                    "severity": "warning",
                }
            )

        if r.clock_out:
            label = (
                "Auto-closed"
                if r.close_type == "auto" or r.auto_closed
                else "HR-corrected check-out"
                if r.close_type in ("hr_corrected", "corrected")
                else "Check-out"
            )
            events.append(
                {
                    "id": f"{r.id}-checkout",
                    "timestamp": serialize_ist_datetime(r.clock_out),
                    "work_date": wd_str,
                    "user_id": r.user_id,
                    "employee_name": emp_name,
                    "department": dept,
                    "type": "check_out",
                    "action": label,
                    "detail": f"Net work: {int(r.total_work_seconds or 0)}s",
                    "severity": "warning" if r.auto_closed else "neutral",
                }
            )

    for c in corr_rows:
        emp = user_map.get(c.user_id)
        perf = user_map.get(c.performed_by) if c.performed_by else None
        linked = att_by_id.get(c.attendance_id)
        events.append(
            {
                "id": f"corr-{c.id}",
                "timestamp": serialize_ist_datetime(c.created_at),
                "work_date": linked.work_date.isoformat() if linked else selected_date.isoformat(),
                "user_id": c.user_id,
                "employee_name": emp.full_name if emp else "Unknown Employee",
                "department": emp.department if emp and emp.department else "Unassigned",
                "type": "auto_close" if c.action == "auto_close" else "hr_correction",
                "action": "Auto-closed" if c.action == "auto_close" else "HR Correction",
                "detail": f"{c.reason} ({perf.full_name if perf else 'System'})",
                "severity": "warning" if c.action == "auto_close" else "info",
            }
        )

    for s in idle_rows:
        emp = user_map.get(s.user_id)
        events.append(
            {
                "id": f"idle-{s.id}",
                "timestamp": serialize_ist_datetime(s.idle_start),
                "work_date": selected_date.isoformat(),
                "user_id": s.user_id,
                "employee_name": emp.full_name if emp else "Unknown Employee",
                "department": emp.department if emp and emp.department else "Unassigned",
                "type": "idle_session",
                "action": "Idle session",
                "detail": f"Status: {s.status} • Duration: {int(s.accumulated_idle_seconds or 0)}s",
                "severity": "warning",
            }
        )

    events.sort(key=lambda item: item["timestamp"] or "", reverse=True)

    return {
        "date": selected_date.isoformat(),
        "employees": [
            {
                "id": e.id,
                "full_name": e.full_name,
                "department": e.department,
                "employee_code": e.employee_code,
                "role": e.role,
            }
            for e in employees
        ],
        "data": events,
    }


@router.get("/monitoring-status", summary="Real Backend & Telemetry Status Diagnostics")
def monitoring_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return real FastAPI, MySQL, storage, and recent telemetry ingestion timestamps."""
    role = (current_user.role or "").strip().lower()
    if role not in ("admin", "hr", "manager", "super_admin"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Restricted to Management/HR/Admin.")

    db_connected = False
    try:
        db.execute(text("SELECT 1"))
        db_connected = True
    except SQLAlchemyError:
        db_connected = False

    active_working_shifts = db.query(AttendanceRecord).filter(AttendanceRecord.status == "working").count()
    active_idle_sessions = db.query(IdleSession).filter(IdleSession.status == "active").count()
    open_alerts = db.query(SystemAlert).filter(SystemAlert.status.in_(("active", "acknowledged"))).count()
    last_ss = db.query(Screenshot).order_by(Screenshot.captured_at.desc()).first()
    last_usage = db.query(AppUsage).order_by(AppUsage.created_at.desc()).first()
    settings = db.query(MonitorSettings).filter(MonitorSettings.id == 1).first()
    storage = get_storage_status(db)

    return {
        "api_status": "online",
        "database_engine": "MySQL",
        "database_connected": db_connected,
        "storage_provider": storage["provider"],
        "screenshot_retention_days": storage["retention_days"],
        "active_working_shifts": active_working_shifts,
        "active_idle_sessions": active_idle_sessions,
        "open_alerts_count": open_alerts,
        "last_screenshot_at": serialize_ist_datetime(last_ss.captured_at) if last_ss else None,
        "last_app_usage_at": serialize_ist_datetime(last_usage.created_at) if last_usage else None,
        "screenshot_interval_minutes": int(settings.screenshot_interval_minutes) if settings else 5,
        "idle_threshold_minutes": int(settings.idle_threshold_minutes) if settings else 5,
        "app_tracking_enabled": bool(settings.app_tracking_enabled) if settings else True,
    }
