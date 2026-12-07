"""Analytics, overview, attendance analytics, timesheets, productivity, usage, and report aggregations."""

from __future__ import annotations

import csv
import io
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from fastapi import HTTPException
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.models import (
    AgentDevice,
    ApplicationCategory,
    AppUsage,
    AttendanceCorrection,
    AttendanceRecheckinRequest,
    AttendanceRecord,
    Department,
    Holiday,
    IdleSession,
    Shift,
    Team,
    Timesheet,
    TimesheetAdjustment,
    User,
)
from app.schemas_attendance import serialize_ist_datetime
from app.services.activity_service import classify_usage_category

IST = timezone(timedelta(hours=5, minutes=30))
PRODUCTIVITY_METHODOLOGY = (
    "Productivity % = (Productive Categorized Tracked Time / Total Categorized App & Web Time) * 100. "
    "Classification rules are stored in MySQL `application_categories` (productive, unproductive, neutral) "
    "and evaluated dynamically against each sample's domain and application name."
)


def now_ist() -> datetime:
    return datetime.now(IST).replace(tzinfo=None)


def today_ist() -> date:
    return datetime.now(IST).date()


def load_category_rules(db: Session) -> dict[tuple[str, str], str]:
    rows = (
        db.query(ApplicationCategory)
        .filter(ApplicationCategory.is_active.is_(True))
        .all()
    )
    return {(r.match_type, (r.pattern or "").strip().lower()): r.category for r in rows}


def classify_with_rules(app_name: str, domain: Optional[str], rules: dict[tuple[str, str], str]) -> str:
    clean_domain = (domain or "").strip().lower().removeprefix("www.")
    if clean_domain:
        if ("domain", clean_domain) in rules:
            return rules[("domain", clean_domain)]
        for (mtype, pattern), category in rules.items():
            if mtype == "domain" and pattern and clean_domain.endswith(f".{pattern}"):
                return category
    clean_app = (app_name or "").strip().lower()
    if ("app", clean_app) in rules:
        return rules[("app", clean_app)]
    return classify_usage_category(app_name, domain)


def _compute_record_work_seconds(att: AttendanceRecord, now: datetime) -> int:
    if att.total_work_seconds is not None:
        return max(0, int(att.total_work_seconds))
    elapsed = max(0, int((now - att.clock_in).total_seconds()))
    break_sec = max(0, int(att.total_break_seconds or 0))
    active_brk = 0
    if att.status == "on_break" and att.current_break_start:
        active_brk = max(0, int((now - att.current_break_start).total_seconds()))
    return max(0, elapsed - break_sec - active_brk)


def get_admin_dashboard_overview(db: Session, target_date: Optional[date] = None) -> dict:
    """Build real organization-wide overview KPIs, trends, department counts, usage, and agent status."""
    selected = target_date or today_ist()
    now = now_ist()
    day_start = datetime.combine(selected, datetime.min.time())
    day_end = day_start + timedelta(days=1)

    all_users = db.query(User).all()
    approved_active = [u for u in all_users if u.account_status == "approved" and u.is_active]
    inactive_users = [u for u in all_users if u.account_status != "approved" or not u.is_active]
    pending_count = sum(1 for u in all_users if u.account_status == "pending")
    suspended_count = sum(1 for u in all_users if u.account_status == "suspended")

    att_today = (
        db.query(AttendanceRecord)
        .filter(AttendanceRecord.work_date == selected)
        .order_by(AttendanceRecord.clock_in.desc())
        .all()
    )
    latest_att_by_user: dict[str, AttendanceRecord] = {}
    work_sec_by_user: dict[str, int] = {}
    for row in att_today:
        work_sec_by_user[row.user_id] = work_sec_by_user.get(row.user_id, 0) + _compute_record_work_seconds(row, now)
        if row.user_id not in latest_att_by_user:
            latest_att_by_user[row.user_id] = row

    working_cnt = 0
    on_break_cnt = 0
    checked_out_cnt = 0
    not_checked_in_cnt = 0

    dept_buckets: dict[str, dict] = {}
    for emp in approved_active:
        dept_name = (emp.department or "Unassigned").strip() or "Unassigned"
        bucket = dept_buckets.setdefault(
            dept_name,
            {
                "department": dept_name,
                "total_employees": 0,
                "working": 0,
                "on_break": 0,
                "checked_out": 0,
                "not_checked_in": 0,
                "total_work_seconds": 0,
            },
        )
        bucket["total_employees"] += 1
        bucket["total_work_seconds"] += work_sec_by_user.get(emp.id, 0)
        att = latest_att_by_user.get(emp.id)
        if not att:
            not_checked_in_cnt += 1
            bucket["not_checked_in"] += 1
        elif att.status == "working":
            working_cnt += 1
            bucket["working"] += 1
        elif att.status == "on_break":
            on_break_cnt += 1
            bucket["on_break"] += 1
        else:
            checked_out_cnt += 1
            bucket["checked_out"] += 1

    total_work_today = sum(work_sec_by_user.values())

    idle_rows_today = (
        db.query(IdleSession)
        .filter(IdleSession.idle_start >= day_start, IdleSession.idle_start < day_end)
        .all()
    )
    total_idle_today = sum(max(0, int(s.accumulated_idle_seconds or 0)) for s in idle_rows_today)

    rules = load_category_rules(db)
    usage_rows_today = (
        db.query(AppUsage)
        .filter(AppUsage.started_at >= day_start, AppUsage.started_at < day_end)
        .all()
    )
    total_active_today = 0
    prod_sec = 0
    unprod_sec = 0
    neutral_sec = 0
    app_agg: dict[str, dict] = {}
    web_agg: dict[str, dict] = {}

    for u in usage_rows_today:
        dur = max(0, int(u.duration_seconds or 0))
        total_active_today += dur
        cat = classify_with_rules(u.app_name, u.domain, rules)
        if cat == "productive":
            prod_sec += dur
        elif cat == "unproductive":
            unprod_sec += dur
        else:
            neutral_sec += dur

        app_key = (u.app_name or "Unknown").strip()
        a_entry = app_agg.setdefault(
            app_key,
            {"app_name": app_key, "duration_seconds": 0, "samples": 0, "category": cat, "users": set()},
        )
        a_entry["duration_seconds"] += dur
        a_entry["samples"] += 1
        a_entry["users"].add(u.user_id)

        if u.domain:
            dom = u.domain.strip().lower()
            w_entry = web_agg.setdefault(
                dom,
                {"domain": dom, "duration_seconds": 0, "samples": 0, "category": cat, "users": set()},
            )
            w_entry["duration_seconds"] += dur
            w_entry["samples"] += 1
            w_entry["users"].add(u.user_id)

    avg_prod_pct = round((prod_sec / total_active_today) * 100, 1) if total_active_today > 0 else 0.0

    # Weekly (7d) & Monthly (30d) real trends
    month_start = selected - timedelta(days=29)
    month_att = (
        db.query(AttendanceRecord)
        .filter(AttendanceRecord.work_date >= month_start, AttendanceRecord.work_date <= selected)
        .all()
    )
    month_usage = (
        db.query(AppUsage)
        .filter(
            AppUsage.started_at >= datetime.combine(month_start, datetime.min.time()),
            AppUsage.started_at < day_end,
        )
        .all()
    )

    att_by_day: dict[date, dict] = {}
    for row in month_att:
        entry = att_by_day.setdefault(row.work_date, {"users": set(), "work_seconds": 0})
        entry["users"].add(row.user_id)
        entry["work_seconds"] += _compute_record_work_seconds(row, now)

    usage_by_day: dict[date, dict] = {}
    for u in month_usage:
        d_key = u.started_at.date()
        dur = max(0, int(u.duration_seconds or 0))
        entry = usage_by_day.setdefault(d_key, {"total": 0, "productive": 0})
        entry["total"] += dur
        if classify_with_rules(u.app_name, u.domain, rules) == "productive":
            entry["productive"] += dur

    monthly_trend = []
    for offset in range(29, -1, -1):
        d_val = selected - timedelta(days=offset)
        a_info = att_by_day.get(d_val, {"users": set(), "work_seconds": 0})
        u_info = usage_by_day.get(d_val, {"total": 0, "productive": 0})
        monthly_trend.append(
            {
                "date": d_val.isoformat(),
                "checked_in_count": len(a_info["users"]),
                "total_work_seconds": a_info["work_seconds"],
                "productivity_pct": round((u_info["productive"] / u_info["total"]) * 100, 1) if u_info["total"] > 0 else 0.0,
            }
        )
    weekly_trend = monthly_trend[-7:]

    # Agent online/offline inventory: combine registered agent_devices + recent 10-min telemetry fallback
    devices = db.query(AgentDevice).all()
    recent_cutoff = now - timedelta(minutes=10)
    recent_telemetry_users = {
        u.user_id for u in db.query(AppUsage.user_id).filter(AppUsage.started_at >= recent_cutoff).distinct().all()
    }
    device_online_users = {
        d.user_id
        for d in devices
        if not d.is_revoked and d.last_heartbeat_at and d.last_heartbeat_at >= recent_cutoff
    }
    online_agents = len(device_online_users | recent_telemetry_users)
    offline_agents = max(0, len(approved_active) - online_agents)

    top_apps = sorted(
        [
            {
                "app_name": v["app_name"],
                "duration_seconds": v["duration_seconds"],
                "samples": v["samples"],
                "category": v["category"],
                "employee_count": len(v["users"]),
            }
            for v in app_agg.values()
        ],
        key=lambda x: x["duration_seconds"],
        reverse=True,
    )[:8]

    top_websites = sorted(
        [
            {
                "domain": v["domain"],
                "duration_seconds": v["duration_seconds"],
                "samples": v["samples"],
                "category": v["category"],
                "employee_count": len(v["users"]),
            }
            for v in web_agg.values()
        ],
        key=lambda x: x["duration_seconds"],
        reverse=True,
    )[:8]

    return {
        "date": selected.isoformat(),
        "generated_at": serialize_ist_datetime(now),
        "kpis": {
            "total_employees": len(all_users),
            "active_employees": len(approved_active),
            "inactive_employees": len(inactive_users),
            "pending_approvals": pending_count,
            "suspended_employees": suspended_count,
            "currently_working": working_cnt,
            "on_break": on_break_cnt,
            "not_checked_in": not_checked_in_cnt,
            "checked_out": checked_out_cnt,
            "total_working_seconds_today": total_work_today,
            "total_active_seconds_today": total_active_today,
            "total_idle_seconds_today": total_idle_today,
            "average_productivity_pct": avg_prod_pct,
            "productive_seconds_today": prod_sec,
            "unproductive_seconds_today": unprod_sec,
            "neutral_seconds_today": neutral_sec,
            "agents_online": online_agents,
            "agents_offline": offline_agents,
            "registered_devices": len(devices),
        },
        "department_breakdown": sorted(dept_buckets.values(), key=lambda d: d["total_employees"], reverse=True),
        "weekly_attendance_trend": weekly_trend,
        "monthly_attendance_trend": monthly_trend,
        "top_apps_today": top_apps,
        "top_websites_today": top_websites,
        "productivity_methodology": PRODUCTIVITY_METHODOLOGY,
    }


def _shift_window(shift: Optional[Shift], work_date: date) -> tuple[datetime, datetime, int, int, bool]:
    start_hh, start_mm = (int(x) for x in (shift.start_time if shift else "09:30").split(":"))
    end_hh, end_mm = (int(x) for x in (shift.end_time if shift else "18:30").split(":"))
    grace = int(shift.grace_minutes) if shift else 15
    early_grace = int(shift.early_checkout_grace_minutes) if shift else 15
    is_overnight = bool(shift.is_overnight) if shift else False

    start_dt = datetime.combine(work_date, datetime.min.time()).replace(hour=start_hh, minute=start_mm)
    end_date = work_date + timedelta(days=1) if (is_overnight or (end_hh, end_mm) <= (start_hh, start_mm)) else work_date
    end_dt = datetime.combine(end_date, datetime.min.time()).replace(hour=end_hh, minute=end_mm)
    return start_dt, end_dt, grace, early_grace, is_overnight


def get_admin_attendance_analytics(
    db: Session,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    department: Optional[str] = None,
    employee_id: Optional[str] = None,
) -> dict:
    """Compute real attendance records, late arrivals, early check-outs, missing check-ins, overnight/stale shifts, and audit logs."""
    end_d = end_date or today_ist()
    start_d = start_date or end_d
    if start_d > end_d:
        raise HTTPException(status_code=422, detail="start_date cannot exceed end_date.")
    if (end_d - start_d).days > 93:
        raise HTTPException(status_code=422, detail="Date range cannot exceed 93 days.")

    now = now_ist()
    user_q = db.query(User).filter(User.account_status == "approved", User.is_active.is_(True))
    if department and department != "all":
        user_q = user_q.filter(User.department == department)
    if employee_id and employee_id != "all":
        user_q = user_q.filter(User.id == employee_id)
    employees = user_q.order_by(User.full_name.asc()).all()
    emp_map = {u.id: u for u in employees}
    emp_ids = list(emp_map.keys())

    shifts = {s.id: s for s in db.query(Shift).all()}
    default_shift = next((s for s in shifts.values() if s.is_default), None)
    holiday_dates = {
        h.holiday_date
        for h in db.query(Holiday).filter(Holiday.holiday_date >= start_d, Holiday.holiday_date <= end_d).all()
    }

    records = (
        db.query(AttendanceRecord)
        .filter(
            AttendanceRecord.user_id.in_(emp_ids or ["__none__"]),
            AttendanceRecord.work_date >= start_d,
            AttendanceRecord.work_date <= end_d,
        )
        .order_by(AttendanceRecord.work_date.desc(), AttendanceRecord.clock_in.desc())
        .all()
    )

    present_keys: set[tuple[str, date]] = set()
    items = []
    late_count = 0
    early_checkout_count = 0
    overnight_count = 0
    stale_count = 0
    missing_checkout_count = 0

    for r in records:
        emp = emp_map.get(r.user_id)
        if not emp:
            continue
        present_keys.add((r.user_id, r.work_date))
        shift = shifts.get(emp.shift_id) or default_shift
        exp_start, exp_end, grace, early_grace, shift_overnight = _shift_window(shift, r.work_date)

        late_minutes = max(0, int((r.clock_in - exp_start).total_seconds() // 60))
        is_late = late_minutes > grace
        if is_late:
            late_count += 1

        early_minutes = 0
        is_early_checkout = False
        if r.clock_out:
            diff_early = int((exp_end - r.clock_out).total_seconds() // 60)
            if diff_early > early_grace:
                is_early_checkout = True
                early_minutes = diff_early
                early_checkout_count += 1
        elif r.work_date < today_ist():
            missing_checkout_count += 1

        is_overnight = shift_overnight or (r.clock_out is not None and r.clock_out.date() > r.clock_in.date())
        if is_overnight:
            overnight_count += 1

        elapsed_hours = (now - r.clock_in).total_seconds() / 3600.0
        is_stale = r.status in ("working", "on_break") and elapsed_hours >= 12.0
        if is_stale:
            stale_count += 1

        work_sec = _compute_record_work_seconds(r, now)
        items.append(
            {
                "id": r.id,
                "user_id": r.user_id,
                "employee_name": emp.full_name,
                "employee_code": emp.employee_code,
                "department": emp.department or "Unassigned",
                "shift_name": shift.name if shift else "General Day Shift",
                "work_date": r.work_date.isoformat(),
                "status": r.status,
                "clock_in": serialize_ist_datetime(r.clock_in),
                "clock_out": serialize_ist_datetime(r.clock_out),
                "total_work_seconds": work_sec,
                "total_break_seconds": int(r.total_break_seconds or 0),
                "is_late": is_late,
                "late_minutes": late_minutes if is_late else 0,
                "is_early_checkout": is_early_checkout,
                "early_checkout_minutes": early_minutes,
                "is_overnight": is_overnight,
                "is_stale": is_stale,
                "auto_closed": bool(r.auto_closed),
                "close_type": r.close_type,
                "correction_reason": r.correction_reason,
            }
        )

    # Missing check-ins per active employee across non-holiday scheduled workdays <= today
    missing_checkins = []
    weekday_map = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    check_end = min(end_d, today_ist())
    cursor_d = start_d
    while cursor_d <= check_end:
        if cursor_d not in holiday_dates:
            wd_code = weekday_map[cursor_d.weekday()]
            for emp in employees:
                shift = shifts.get(emp.shift_id) or default_shift
                work_days = (shift.work_days if shift and shift.work_days else ["mon", "tue", "wed", "thu", "fri"])
                if wd_code in work_days and (emp.id, cursor_d) not in present_keys:
                    missing_checkins.append(
                        {
                            "user_id": emp.id,
                            "employee_name": emp.full_name,
                            "employee_code": emp.employee_code,
                            "department": emp.department or "Unassigned",
                            "date": cursor_d.isoformat(),
                            "shift_name": shift.name if shift else "General Day Shift",
                        }
                    )
        cursor_d += timedelta(days=1)

    # Audit history (corrections + recheckin requests)
    corrections = (
        db.query(AttendanceCorrection)
        .filter(AttendanceCorrection.user_id.in_(emp_ids or ["__none__"]))
        .order_by(AttendanceCorrection.created_at.desc())
        .limit(100)
        .all()
    )
    all_users_map = {u.id: u.full_name for u in db.query(User).all()}
    audit_history = [
        {
            "id": c.id,
            "attendance_id": c.attendance_id,
            "employee_name": all_users_map.get(c.user_id, "Employee"),
            "performed_by_name": all_users_map.get(c.performed_by, "System") if c.performed_by else "System",
            "action": c.action,
            "old_status": c.old_status,
            "new_clock_out": serialize_ist_datetime(c.new_clock_out),
            "new_total_work_seconds": c.new_total_work_seconds,
            "reason": c.reason,
            "created_at": serialize_ist_datetime(c.created_at),
        }
        for c in corrections
    ]

    recheckin_rows = (
        db.query(AttendanceRecheckinRequest)
        .filter(AttendanceRecheckinRequest.employee_id.in_(emp_ids or ["__none__"]))
        .order_by(AttendanceRecheckinRequest.requested_at.desc())
        .limit(100)
        .all()
    )
    recheckin_history = [
        {
            "id": rr.id,
            "employee_id": rr.employee_id,
            "employee_name": all_users_map.get(rr.employee_id, "Employee"),
            "working_date": rr.working_date.isoformat(),
            "status": rr.status,
            "requested_at": serialize_ist_datetime(rr.requested_at),
            "reviewed_by_name": all_users_map.get(rr.reviewed_by) if rr.reviewed_by else None,
            "reviewed_at": serialize_ist_datetime(rr.reviewed_at),
            "rejection_reason": rr.rejection_reason,
        }
        for rr in recheckin_rows
    ]

    return {
        "start_date": start_d.isoformat(),
        "end_date": end_d.isoformat(),
        "summary": {
            "total_records": len(items),
            "late_arrivals": late_count,
            "early_checkouts": early_checkout_count,
            "missing_checkins": len(missing_checkins),
            "missing_checkouts": missing_checkout_count,
            "overnight_shifts": overnight_count,
            "stale_shifts": stale_count,
        },
        "records": items,
        "missing_checkin_list": missing_checkins[:200],
        "audit_history": audit_history,
        "recheckin_requests": recheckin_history,
    }


def _period_bounds(period_type: str, ref_date: date) -> tuple[date, date]:
    if period_type == "daily":
        return ref_date, ref_date
    if period_type == "weekly":
        start_d = ref_date - timedelta(days=ref_date.weekday())
        return start_d, start_d + timedelta(days=6)
    # monthly
    start_d = ref_date.replace(day=1)
    if ref_date.month == 12:
        end_d = ref_date.replace(year=ref_date.year + 1, month=1, day=1) - timedelta(days=1)
    else:
        end_d = ref_date.replace(month=ref_date.month + 1, day=1) - timedelta(days=1)
    return start_d, end_d


def get_admin_timesheets(
    db: Session,
    period_type: str = "daily",
    target_date: Optional[date] = None,
    department: Optional[str] = None,
    employee_id: Optional[str] = None,
    scoped_user: Optional[User] = None,
) -> dict:
    """Compute employee timesheets directly from attendance_records, app_usage, idle_sessions, and approved adjustments."""
    ref = target_date or today_ist()
    start_d, end_d = _period_bounds(period_type, ref)
    dt_start = datetime.combine(start_d, datetime.min.time())
    dt_end = datetime.combine(end_d + timedelta(days=1), datetime.min.time())
    now = now_ist()

    q = db.query(User).filter(User.account_status == "approved", User.is_active.is_(True))
    if scoped_user is not None and (scoped_user.role or "").strip().lower() == "manager":
        mgr_dept = (scoped_user.department or "").strip().lower()
        if mgr_dept:
            q = q.filter(
                User.id != scoped_user.id,
                or_(
                    func.lower(User.department) == mgr_dept,
                    User.reporting_manager_id == scoped_user.id,
                ),
            )
        else:
            q = q.filter(
                User.id != scoped_user.id,
                User.reporting_manager_id == scoped_user.id,
            )
    if department and department != "all":
        q = q.filter(User.department == department)
    if employee_id and employee_id != "all":
        q = q.filter(User.id == employee_id)
    employees = q.order_by(User.full_name.asc()).all()
    emp_ids = [u.id for u in employees]

    att_rows = (
        db.query(AttendanceRecord)
        .filter(
            AttendanceRecord.user_id.in_(emp_ids or ["__none__"]),
            AttendanceRecord.work_date >= start_d,
            AttendanceRecord.work_date <= end_d,
        )
        .all()
    )
    usage_rows = (
        db.query(AppUsage)
        .filter(
            AppUsage.user_id.in_(emp_ids or ["__none__"]),
            AppUsage.started_at >= dt_start,
            AppUsage.started_at < dt_end,
        )
        .all()
    )
    idle_rows = (
        db.query(IdleSession)
        .filter(
            IdleSession.user_id.in_(emp_ids or ["__none__"]),
            IdleSession.idle_start >= dt_start,
            IdleSession.idle_start < dt_end,
        )
        .all()
    )
    saved_ts = (
        db.query(Timesheet)
        .filter(
            Timesheet.user_id.in_(emp_ids or ["__none__"]),
            Timesheet.period_type == period_type,
            Timesheet.period_start == start_d,
            Timesheet.period_end == end_d,
        )
        .all()
    )
    adjustments = (
        db.query(TimesheetAdjustment)
        .filter(
            TimesheetAdjustment.user_id.in_(emp_ids or ["__none__"]),
            TimesheetAdjustment.work_date >= start_d,
            TimesheetAdjustment.work_date <= end_d,
        )
        .order_by(TimesheetAdjustment.created_at.desc())
        .all()
    )

    work_by_user: dict[str, int] = {}
    break_by_user: dict[str, int] = {}
    shifts_count_by_user: dict[str, int] = {}
    for a in att_rows:
        work_by_user[a.user_id] = work_by_user.get(a.user_id, 0) + _compute_record_work_seconds(a, now)
        break_by_user[a.user_id] = break_by_user.get(a.user_id, 0) + max(0, int(a.total_break_seconds or 0))
        shifts_count_by_user[a.user_id] = shifts_count_by_user.get(a.user_id, 0) + 1

    rules = load_category_rules(db)
    tracked_by_user: dict[str, int] = {}
    productive_by_user: dict[str, int] = {}
    for u in usage_rows:
        dur = max(0, int(u.duration_seconds or 0))
        tracked_by_user[u.user_id] = tracked_by_user.get(u.user_id, 0) + dur
        if classify_with_rules(u.app_name, u.domain, rules) == "productive":
            productive_by_user[u.user_id] = productive_by_user.get(u.user_id, 0) + dur

    idle_by_user: dict[str, int] = {}
    for s in idle_rows:
        idle_by_user[s.user_id] = idle_by_user.get(s.user_id, 0) + max(0, int(s.accumulated_idle_seconds or 0))

    approved_adj_sec: dict[str, int] = {}
    for adj in adjustments:
        if adj.status == "approved":
            approved_adj_sec[adj.user_id] = approved_adj_sec.get(adj.user_id, 0) + int(adj.adjustment_minutes) * 60

    ts_map = {t.user_id: t for t in saved_ts}
    reviewer_names = {u.id: u.full_name for u in db.query(User).all()}

    items = []
    for emp in employees:
        ts_rec = ts_map.get(emp.id)
        att_work = work_by_user.get(emp.id, 0) + approved_adj_sec.get(emp.id, 0)
        tracked_sec = tracked_by_user.get(emp.id, 0)
        idle_sec = idle_by_user.get(emp.id, 0)
        break_sec = break_by_user.get(emp.id, 0)
        prod_sec = productive_by_user.get(emp.id, 0)
        items.append(
            {
                "timesheet_id": ts_rec.id if ts_rec else None,
                "user_id": emp.id,
                "employee_name": emp.full_name,
                "employee_code": emp.employee_code,
                "department": emp.department or "Unassigned",
                "period_type": period_type,
                "period_start": start_d.isoformat(),
                "period_end": end_d.isoformat(),
                "shifts_count": shifts_count_by_user.get(emp.id, 0),
                "attendance_duration_seconds": max(0, att_work),
                "tracked_active_seconds": tracked_sec,
                "productive_seconds": prod_sec,
                "idle_seconds": idle_sec,
                "break_seconds": break_sec,
                "adjustment_seconds": approved_adj_sec.get(emp.id, 0),
                "status": ts_rec.status if ts_rec else "submitted",
                "reviewed_by_name": reviewer_names.get(ts_rec.reviewed_by) if ts_rec and ts_rec.reviewed_by else None,
                "reviewed_at": serialize_ist_datetime(ts_rec.reviewed_at) if ts_rec else None,
                "review_notes": ts_rec.review_notes if ts_rec else None,
            }
        )

    adj_list = [
        {
            "id": a.id,
            "user_id": a.user_id,
            "employee_name": reviewer_names.get(a.user_id, "Employee"),
            "work_date": a.work_date.isoformat(),
            "adjustment_minutes": a.adjustment_minutes,
            "adjustment_type": a.adjustment_type,
            "reason": a.reason,
            "status": a.status,
            "requested_by_name": reviewer_names.get(a.requested_by, "User"),
            "reviewed_by_name": reviewer_names.get(a.reviewed_by) if a.reviewed_by else None,
            "reviewed_at": serialize_ist_datetime(a.reviewed_at),
            "review_notes": a.review_notes,
            "created_at": serialize_ist_datetime(a.created_at),
        }
        for a in adjustments
    ]

    return {
        "period_type": period_type,
        "period_start": start_d.isoformat(),
        "period_end": end_d.isoformat(),
        "data": items,
        "adjustments": adj_list,
    }


def get_admin_productivity(
    db: Session,
    period_type: str = "daily",
    target_date: Optional[date] = None,
    department: Optional[str] = None,
) -> dict:
    """Employee, department, and team productivity analytics backed by MySQL application_categories."""
    ref = target_date or today_ist()
    start_d, end_d = _period_bounds(period_type, ref)
    dt_start = datetime.combine(start_d, datetime.min.time())
    dt_end = datetime.combine(end_d + timedelta(days=1), datetime.min.time())

    q = db.query(User).filter(User.account_status == "approved", User.is_active.is_(True))
    if department and department != "all":
        q = q.filter(User.department == department)
    employees = q.order_by(User.full_name.asc()).all()
    emp_ids = [u.id for u in employees]
    teams = {t.id: t.name for t in db.query(Team).all()}

    usage_rows = (
        db.query(AppUsage)
        .filter(
            AppUsage.user_id.in_(emp_ids or ["__none__"]),
            AppUsage.started_at >= dt_start,
            AppUsage.started_at < dt_end,
        )
        .all()
    )
    idle_rows = (
        db.query(IdleSession)
        .filter(
            IdleSession.user_id.in_(emp_ids or ["__none__"]),
            IdleSession.idle_start >= dt_start,
            IdleSession.idle_start < dt_end,
        )
        .all()
    )

    rules = load_category_rules(db)
    by_user: dict[str, dict] = {}
    for u in usage_rows:
        dur = max(0, int(u.duration_seconds or 0))
        cat = classify_with_rules(u.app_name, u.domain, rules)
        b = by_user.setdefault(u.user_id, {"productive": 0, "unproductive": 0, "neutral": 0, "total": 0})
        b[cat] += dur
        b["total"] += dur

    idle_by_user: dict[str, int] = {}
    for s in idle_rows:
        idle_by_user[s.user_id] = idle_by_user.get(s.user_id, 0) + max(0, int(s.accumulated_idle_seconds or 0))

    emp_rows = []
    dept_agg: dict[str, dict] = {}
    team_agg: dict[str, dict] = {}
    for emp in employees:
        u_stats = by_user.get(emp.id, {"productive": 0, "unproductive": 0, "neutral": 0, "total": 0})
        idle_sec = idle_by_user.get(emp.id, 0)
        tot = u_stats["total"]
        pct = round((u_stats["productive"] / tot) * 100, 1) if tot > 0 else 0.0
        dept_name = emp.department or "Unassigned"
        team_name = teams.get(emp.team_id, "Unassigned") if emp.team_id else "Unassigned"
        emp_rows.append(
            {
                "user_id": emp.id,
                "employee_name": emp.full_name,
                "employee_code": emp.employee_code,
                "department": dept_name,
                "team_name": team_name,
                "active_seconds": tot,
                "idle_seconds": idle_sec,
                "productive_seconds": u_stats["productive"],
                "unproductive_seconds": u_stats["unproductive"],
                "neutral_seconds": u_stats["neutral"],
                "productivity_pct": pct,
            }
        )

        da = dept_agg.setdefault(
            dept_name,
            {"department": dept_name, "employees": 0, "active_seconds": 0, "idle_seconds": 0, "productive_seconds": 0, "unproductive_seconds": 0, "neutral_seconds": 0},
        )
        da["employees"] += 1
        da["active_seconds"] += tot
        da["idle_seconds"] += idle_sec
        da["productive_seconds"] += u_stats["productive"]
        da["unproductive_seconds"] += u_stats["unproductive"]
        da["neutral_seconds"] += u_stats["neutral"]

        ta = team_agg.setdefault(
            team_name,
            {"team_name": team_name, "department": dept_name, "employees": 0, "active_seconds": 0, "idle_seconds": 0, "productive_seconds": 0},
        )
        ta["employees"] += 1
        ta["active_seconds"] += tot
        ta["idle_seconds"] += idle_sec
        ta["productive_seconds"] += u_stats["productive"]

    for d in dept_agg.values():
        d["productivity_pct"] = round((d["productive_seconds"] / d["active_seconds"]) * 100, 1) if d["active_seconds"] > 0 else 0.0
    for t in team_agg.values():
        t["productivity_pct"] = round((t["productive_seconds"] / t["active_seconds"]) * 100, 1) if t["active_seconds"] > 0 else 0.0

    return {
        "period_type": period_type,
        "period_start": start_d.isoformat(),
        "period_end": end_d.isoformat(),
        "methodology": PRODUCTIVITY_METHODOLOGY,
        "employees": sorted(emp_rows, key=lambda x: x["productive_seconds"], reverse=True),
        "departments": sorted(dept_agg.values(), key=lambda x: x["productivity_pct"], reverse=True),
        "teams": sorted(team_agg.values(), key=lambda x: x["productivity_pct"], reverse=True),
    }


def get_admin_org_usage(
    db: Session,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    department: Optional[str] = None,
    employee_id: Optional[str] = None,
) -> dict:
    """Organization-wide Application & Website usage breakdown across custom IST date range."""
    end_d = end_date or today_ist()
    start_d = start_date or end_d
    if start_d > end_d:
        raise HTTPException(status_code=422, detail="start_date cannot exceed end_date.")
    dt_start = datetime.combine(start_d, datetime.min.time())
    dt_end = datetime.combine(end_d + timedelta(days=1), datetime.min.time())

    q = db.query(User).filter(User.account_status == "approved", User.is_active.is_(True))
    if department and department != "all":
        q = q.filter(User.department == department)
    if employee_id and employee_id != "all":
        q = q.filter(User.id == employee_id)
    employees = q.all()
    emp_ids = [u.id for u in employees]
    rules = load_category_rules(db)

    rows = (
        db.query(AppUsage)
        .filter(
            AppUsage.user_id.in_(emp_ids or ["__none__"]),
            AppUsage.started_at >= dt_start,
            AppUsage.started_at < dt_end,
        )
        .order_by(AppUsage.started_at.asc())
        .all()
    )

    apps: dict[str, dict] = {}
    websites: dict[str, dict] = {}
    totals = {"total_seconds": 0, "productive_seconds": 0, "unproductive_seconds": 0, "neutral_seconds": 0}

    for r in rows:
        dur = max(0, int(r.duration_seconds or 0))
        cat = classify_with_rules(r.app_name, r.domain, rules)
        totals["total_seconds"] += dur
        totals[f"{cat}_seconds"] += dur

        app_name = (r.app_name or "Unknown").strip()
        a = apps.setdefault(
            app_name,
            {
                "app_name": app_name,
                "category": cat,
                "duration_seconds": 0,
                "samples": 0,
                "users": set(),
                "first_used_at": r.started_at,
                "last_used_at": r.started_at,
            },
        )
        a["duration_seconds"] += dur
        a["samples"] += 1
        a["users"].add(r.user_id)
        if r.started_at < a["first_used_at"]:
            a["first_used_at"] = r.started_at
        if r.started_at > a["last_used_at"]:
            a["last_used_at"] = r.started_at

        if r.domain:
            dom = r.domain.strip().lower()
            w = websites.setdefault(
                dom,
                {
                    "domain": dom,
                    "category": cat,
                    "duration_seconds": 0,
                    "samples": 0,
                    "users": set(),
                    "first_used_at": r.started_at,
                    "last_used_at": r.started_at,
                },
            )
            w["duration_seconds"] += dur
            w["samples"] += 1
            w["users"].add(r.user_id)
            if r.started_at < w["first_used_at"]:
                w["first_used_at"] = r.started_at
            if r.started_at > w["last_used_at"]:
                w["last_used_at"] = r.started_at

    def _serialize_entries(bucket: dict[str, dict], key_name: str) -> list[dict]:
        out = []
        for entry in bucket.values():
            out.append(
                {
                    key_name: entry[key_name],
                    "category": entry["category"],
                    "duration_seconds": entry["duration_seconds"],
                    "samples": entry["samples"],
                    "employee_count": len(entry["users"]),
                    "first_used_at": serialize_ist_datetime(entry["first_used_at"]),
                    "last_used_at": serialize_ist_datetime(entry["last_used_at"]),
                }
            )
        return sorted(out, key=lambda item: item["duration_seconds"], reverse=True)

    return {
        "start_date": start_d.isoformat(),
        "end_date": end_d.isoformat(),
        "summary": totals,
        "applications": _serialize_entries(apps, "app_name"),
        "websites": _serialize_entries(websites, "domain"),
    }


def export_csv_string(headers: list[str], rows: list[list]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(headers)
    writer.writerows(rows)
    return buf.getvalue()
