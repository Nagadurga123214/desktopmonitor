"""RBAC-enforced parameterized MySQL global search across TIME DOCTOR entities."""

from __future__ import annotations

from typing import Optional
from urllib.parse import quote

from sqlalchemy import String, cast, func, or_
from sqlalchemy.orm import Session

from app.models import (
    AppUsage,
    AttendanceRecheckinRequest,
    AttendanceRecord,
    AuditLog,
    Department,
    IdleApproval,
    IdleSession,
    Screenshot,
    Team,
    Timesheet,
    TimesheetAdjustment,
    User,
)
from app.schemas_attendance import serialize_ist_datetime

DEFAULT_CATEGORY_LIMIT = 5
MAX_CATEGORY_LIMIT = 20

VALID_SEARCH_CATEGORIES = (
    "employees",
    "departments",
    "attendance",
    "timesheets",
    "approvals",
    "screenshots",
    "activities",
    "usage",
)

CATEGORY_LABELS = {
    "employees": "Employees",
    "departments": "Departments & Teams",
    "attendance": "Attendance Records",
    "timesheets": "Timesheets",
    "approvals": "User & Operational Approvals",
    "screenshots": "Screenshots",
    "activities": "Activity & Security Records",
    "usage": "App & Web Usage",
}


def _normalize_role(raw_role: Optional[str]) -> str:
    clean = (raw_role or "employee").strip().lower().replace("-", "_").replace(" ", "_")
    if clean in ("admin", "administrator", "super_admin", "superadmin"):
        return "super_admin" if clean in ("super_admin", "superadmin") else "admin"
    if clean in ("hr", "human_resources", "hr_manager"):
        return "hr"
    if clean in ("manager", "fleet_manager"):
        return "manager"
    if clean in ("team_lead", "teamlead", "lead"):
        return "team_lead"
    return "employee"


def _escape_like(term: str) -> str:
    """Escape SQL LIKE wildcards so literal %, _, and \\ match safely."""
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _like_pattern(term: str) -> str:
    return f"%{_escape_like(term)}%"


def _q_param(value: Optional[str]) -> str:
    return quote(str(value or "").strip(), safe="")


def _resolve_visible_user_ids(db: Session, current_user: User, role: str) -> list[str]:
    """Return user IDs strictly visible to the caller based on role & department."""
    if role in ("admin", "super_admin"):
        return [row.id for row in db.query(User.id).all()]

    if role == "hr":
        rows = (
            db.query(User.id)
            .filter(User.account_status == "approved", User.is_active.is_(True))
            .all()
        )
        ids = {row.id for row in rows}
        ids.add(current_user.id)
        return list(ids)

    if role in ("manager", "team_lead"):
        base = db.query(User.id).filter(
            User.account_status == "approved",
            User.is_active.is_(True),
        )
        dept_name = (current_user.department or "").strip()
        dept_id = current_user.department_id
        filters = [User.id == current_user.id]
        if dept_id:
            filters.append(User.department_id == dept_id)
        if dept_name:
            filters.append(func.lower(User.department) == dept_name.lower())
        rows = base.filter(or_(*filters)).all()
        ids = {row.id for row in rows}
        ids.add(current_user.id)
        return list(ids)

    return [current_user.id]


def _search_employees(
    db: Session,
    current_user: User,
    role: str,
    pattern: str,
    visible_user_ids: list[str],
    limit: int,
    offset: int,
) -> tuple[int, list[dict]]:
    query = db.query(User).filter(
        User.id.in_(visible_user_ids),
        or_(
            User.full_name.ilike(pattern, escape="\\"),
            User.employee_code.ilike(pattern, escape="\\"),
            User.email.ilike(pattern, escape="\\"),
            User.department.ilike(pattern, escape="\\"),
            User.designation.ilike(pattern, escape="\\"),
            User.role.ilike(pattern, escape="\\"),
        ),
    )

    total = int(query.count())
    rows = query.order_by(User.full_name.asc()).offset(offset).limit(limit).all()

    items: list[dict] = []
    for emp in rows:
        search_token = emp.employee_code or emp.email or emp.full_name
        if role in ("admin", "super_admin"):
            route = f"/admin/employees?search={_q_param(search_token)}"
        elif role in ("hr", "manager"):
            route = f"/employees?search={_q_param(emp.full_name)}"
        elif role == "team_lead":
            route = f"/team-attendance?search={_q_param(emp.full_name)}"
        else:
            route = "/profile"

        parts = [p for p in [emp.employee_code, emp.department, emp.designation, emp.email] if p]
        badge = emp.account_status if emp.account_status != "approved" else emp.role
        items.append(
            {
                "id": f"emp:{emp.id}",
                "entity_id": emp.id,
                "category": "employees",
                "category_label": CATEGORY_LABELS["employees"],
                "title": emp.full_name,
                "subtitle": " · ".join(parts) if parts else emp.email,
                "badge": str(badge or "employee").replace("_", " "),
                "route": route,
                "timestamp": serialize_ist_datetime(emp.created_at),
            }
        )
    return total, items


def _search_departments(
    db: Session,
    current_user: User,
    role: str,
    pattern: str,
    limit: int,
    offset: int,
) -> tuple[int, list[dict]]:
    dept_query = db.query(Department).filter(
        Department.is_active.is_(True),
        or_(
            Department.name.ilike(pattern, escape="\\"),
            Department.code.ilike(pattern, escape="\\"),
            Department.description.ilike(pattern, escape="\\"),
        ),
    )

    team_query = (
        db.query(Team, Department)
        .join(Department, Team.department_id == Department.id)
        .filter(
            Team.is_active.is_(True),
            or_(
                Team.name.ilike(pattern, escape="\\"),
                Team.description.ilike(pattern, escape="\\"),
                Department.name.ilike(pattern, escape="\\"),
            ),
        )
    )

    if role in ("manager", "team_lead", "employee"):
        dept_name = (current_user.department or "").strip()
        dept_id = current_user.department_id
        dept_filters = []
        if dept_id:
            dept_filters.append(Department.id == dept_id)
        if dept_name:
            dept_filters.append(func.lower(Department.name) == dept_name.lower())

        if not dept_filters and not current_user.team_id:
            return 0, []

        if dept_filters:
            dept_query = dept_query.filter(or_(*dept_filters))
        else:
            dept_query = dept_query.filter(Department.id == "__none__")

        if role == "employee" and current_user.team_id:
            team_query = team_query.filter(Team.id == current_user.team_id)
        elif role == "employee":
            team_query = team_query.filter(Team.id == "__none__")
        elif dept_filters:
            team_query = team_query.filter(or_(*dept_filters))

    depts = dept_query.order_by(Department.name.asc()).all()
    teams = team_query.order_by(Team.name.asc()).all()

    combined: list[dict] = []
    for dept in depts:
        if role in ("admin", "super_admin"):
            route = f"/admin/organization?tab=departments&search={_q_param(dept.name)}"
        elif role in ("hr", "manager"):
            route = f"/employees?search={_q_param(dept.name)}"
        elif role == "team_lead":
            route = f"/team-attendance?search={_q_param(dept.name)}"
        else:
            route = "/profile"

        combined.append(
            {
                "id": f"dept:{dept.id}",
                "entity_id": dept.id,
                "category": "departments",
                "category_label": CATEGORY_LABELS["departments"],
                "title": dept.name,
                "subtitle": f"Department{f' ({dept.code})' if dept.code else ''}{f' · {dept.description}' if dept.description else ''}",
                "badge": "Department",
                "route": route,
                "timestamp": serialize_ist_datetime(dept.created_at),
            }
        )

    for team, parent_dept in teams:
        if role in ("admin", "super_admin"):
            route = f"/admin/organization?tab=teams&search={_q_param(team.name)}"
        elif role in ("hr", "manager"):
            route = f"/employees?search={_q_param(parent_dept.name)}"
        elif role == "team_lead":
            route = f"/team-attendance?search={_q_param(parent_dept.name)}"
        else:
            route = "/profile"

        combined.append(
            {
                "id": f"team:{team.id}",
                "entity_id": team.id,
                "category": "departments",
                "category_label": CATEGORY_LABELS["departments"],
                "title": team.name,
                "subtitle": f"Team in {parent_dept.name}{f' · {team.description}' if team.description else ''}",
                "badge": "Team",
                "route": route,
                "timestamp": serialize_ist_datetime(team.created_at),
            }
        )

    total = len(combined)
    return total, combined[offset : offset + limit]


def _search_attendance(
    db: Session,
    role: str,
    pattern: str,
    visible_user_ids: list[str],
    limit: int,
    offset: int,
) -> tuple[int, list[dict]]:
    query = (
        db.query(AttendanceRecord, User)
        .join(User, AttendanceRecord.user_id == User.id)
        .filter(
            AttendanceRecord.user_id.in_(visible_user_ids),
            or_(
                User.full_name.ilike(pattern, escape="\\"),
                User.employee_code.ilike(pattern, escape="\\"),
                User.email.ilike(pattern, escape="\\"),
                User.department.ilike(pattern, escape="\\"),
                AttendanceRecord.status.ilike(pattern, escape="\\"),
                AttendanceRecord.notes.ilike(pattern, escape="\\"),
                AttendanceRecord.correction_reason.ilike(pattern, escape="\\"),
                cast(AttendanceRecord.work_date, String(32)).ilike(pattern, escape="\\"),
            ),
        )
    )

    total = int(query.count())
    rows = (
        query.order_by(AttendanceRecord.work_date.desc(), AttendanceRecord.clock_in.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )

    items: list[dict] = []
    for rec, emp in rows:
        work_date_str = rec.work_date.isoformat() if rec.work_date else ""
        if role in ("admin", "super_admin"):
            route = f"/admin/attendance?date={_q_param(work_date_str)}&search={_q_param(emp.full_name)}"
        elif role in ("hr", "manager", "team_lead"):
            route = f"/team-attendance?employee_id={_q_param(emp.id)}&date={_q_param(work_date_str)}"
        else:
            route = f"/attendance?date={_q_param(work_date_str)}"

        hours_str = ""
        if rec.total_work_seconds is not None:
            hrs = round(rec.total_work_seconds / 3600, 1)
            hours_str = f" · {hrs}h worked"
        items.append(
            {
                "id": f"att:{rec.id}",
                "entity_id": rec.id,
                "category": "attendance",
                "category_label": CATEGORY_LABELS["attendance"],
                "title": f"{emp.full_name} — {work_date_str}",
                "subtitle": f"{emp.employee_code or emp.email} · Status: {rec.status}{hours_str}",
                "badge": rec.status.replace("_", " "),
                "route": route,
                "timestamp": serialize_ist_datetime(rec.clock_in),
            }
        )
    return total, items


def _search_timesheets(
    db: Session,
    role: str,
    pattern: str,
    visible_user_ids: list[str],
    limit: int,
    offset: int,
) -> tuple[int, list[dict]]:
    ts_query = (
        db.query(Timesheet, User)
        .join(User, Timesheet.user_id == User.id)
        .filter(
            Timesheet.user_id.in_(visible_user_ids),
            or_(
                User.full_name.ilike(pattern, escape="\\"),
                User.employee_code.ilike(pattern, escape="\\"),
                User.department.ilike(pattern, escape="\\"),
                Timesheet.status.ilike(pattern, escape="\\"),
                Timesheet.period_type.ilike(pattern, escape="\\"),
                Timesheet.review_notes.ilike(pattern, escape="\\"),
                cast(Timesheet.period_start, String(32)).ilike(pattern, escape="\\"),
                cast(Timesheet.period_end, String(32)).ilike(pattern, escape="\\"),
            ),
        )
    )

    adj_query = (
        db.query(TimesheetAdjustment, User)
        .join(User, TimesheetAdjustment.user_id == User.id)
        .filter(
            TimesheetAdjustment.user_id.in_(visible_user_ids),
            or_(
                User.full_name.ilike(pattern, escape="\\"),
                User.employee_code.ilike(pattern, escape="\\"),
                TimesheetAdjustment.status.ilike(pattern, escape="\\"),
                TimesheetAdjustment.reason.ilike(pattern, escape="\\"),
                cast(TimesheetAdjustment.work_date, String(32)).ilike(pattern, escape="\\"),
            ),
        )
    )

    ts_rows = ts_query.order_by(Timesheet.period_start.desc()).limit(limit + offset).all()
    adj_rows = adj_query.order_by(TimesheetAdjustment.work_date.desc()).limit(limit + offset).all()

    combined: list[dict] = []
    for ts, emp in ts_rows:
        p_start = ts.period_start.isoformat() if ts.period_start else ""
        p_end = ts.period_end.isoformat() if ts.period_end else ""
        if role in ("admin", "super_admin"):
            route = f"/admin/timesheets?date={_q_param(p_start)}&search={_q_param(emp.full_name)}"
        elif role in ("hr", "manager", "team_lead"):
            route = f"/team-attendance?employee_id={_q_param(emp.id)}&date={_q_param(p_start)}"
        else:
            route = f"/attendance?date={_q_param(p_start)}"

        hrs = round((ts.total_work_seconds or 0) / 3600, 1)
        combined.append(
            {
                "id": f"ts:{ts.id}",
                "entity_id": ts.id,
                "category": "timesheets",
                "category_label": CATEGORY_LABELS["timesheets"],
                "title": f"{emp.full_name} ({ts.period_type} timesheet)",
                "subtitle": f"{p_start} to {p_end} · {hrs}h total · {ts.status}",
                "badge": ts.status,
                "route": route,
                "timestamp": serialize_ist_datetime(ts.updated_at or ts.created_at),
            }
        )

    for adj, emp in adj_rows:
        w_date = adj.work_date.isoformat() if adj.work_date else ""
        if role in ("admin", "super_admin"):
            route = f"/admin/timesheets?date={_q_param(w_date)}&search={_q_param(emp.full_name)}"
        elif role in ("hr", "manager", "team_lead"):
            route = f"/team-attendance?employee_id={_q_param(emp.id)}&date={_q_param(w_date)}"
        else:
            route = f"/attendance?date={_q_param(w_date)}"

        combined.append(
            {
                "id": f"tsadj:{adj.id}",
                "entity_id": adj.id,
                "category": "timesheets",
                "category_label": CATEGORY_LABELS["timesheets"],
                "title": f"Adjustment: {emp.full_name} ({w_date})",
                "subtitle": f"{adj.adjustment_type} ({adj.adjustment_minutes}m) · {adj.reason}",
                "badge": adj.status,
                "route": route,
                "timestamp": serialize_ist_datetime(adj.created_at),
            }
        )

    ts_total = int(ts_query.count()) + int(adj_query.count())
    return ts_total, combined[offset : offset + limit]


def _search_approvals(
    db: Session,
    current_user: User,
    role: str,
    pattern: str,
    q_lower: str,
    limit: int,
    offset: int,
) -> tuple[int, list[dict]]:
    combined: list[dict] = []
    total_count = 0

    # 1. Pending / Suspended / Rejected User Approvals -> strictly Admin / Super Admin
    if role in ("admin", "super_admin"):
        keyword_match = any(kw in q_lower for kw in ("approval", "pending", "user", "suspend", "reject"))
        user_filter = User.account_status.in_(["pending", "suspended", "rejected"])
        if not keyword_match:
            user_filter = or_(
                User.full_name.ilike(pattern, escape="\\"),
                User.email.ilike(pattern, escape="\\"),
                User.employee_code.ilike(pattern, escape="\\"),
                User.department.ilike(pattern, escape="\\"),
                User.account_status.ilike(pattern, escape="\\"),
            )
            uq = db.query(User).filter(
                User.account_status.in_(["pending", "suspended", "rejected"]),
                user_filter,
            )
        else:
            uq = db.query(User).filter(user_filter)

        total_count += int(uq.count())
        for u in uq.order_by(User.created_at.desc()).limit(limit + offset).all():
            search_val = u.email or u.full_name
            combined.append(
                {
                    "id": f"uapp:{u.id}",
                    "entity_id": u.id,
                    "category": "approvals",
                    "category_label": CATEGORY_LABELS["approvals"],
                    "title": f"User Approval: {u.full_name}",
                    "subtitle": f"{u.email}{f' · {u.department}' if u.department else ''} · Account {u.account_status}",
                    "badge": u.account_status,
                    "route": f"/admin/users?tab={_q_param(u.account_status)}&search={_q_param(search_val)}",
                    "timestamp": serialize_ist_datetime(u.created_at),
                }
            )

        # 2. Idle Approvals -> Admin / Super Admin
        iq = (
            db.query(IdleApproval, User)
            .join(User, IdleApproval.user_id == User.id)
            .filter(
                or_(
                    User.full_name.ilike(pattern, escape="\\"),
                    User.email.ilike(pattern, escape="\\"),
                    User.employee_code.ilike(pattern, escape="\\"),
                    IdleApproval.status.ilike(pattern, escape="\\"),
                    IdleApproval.justification.ilike(pattern, escape="\\"),
                )
            )
        )
        total_count += int(iq.count())
        for appr, emp in iq.order_by(IdleApproval.created_at.desc()).limit(limit + offset).all():
            mins = round((appr.idle_duration_seconds or 0) / 60)
            combined.append(
                {
                    "id": f"idleapp:{appr.id}",
                    "entity_id": appr.id,
                    "category": "approvals",
                    "category_label": CATEGORY_LABELS["approvals"],
                    "title": f"Idle Approval: {emp.full_name}",
                    "subtitle": f"{mins}m idle · Status: {appr.status}{f' · {appr.justification}' if appr.justification else ''}",
                    "badge": appr.status,
                    "route": f"/admin/idle-alerts?search={_q_param(emp.full_name)}",
                    "timestamp": serialize_ist_datetime(appr.created_at),
                }
            )

    # 3. Attendance Recheckin Approvals (Admin & HR org-wide; Employee self-only)
    if role in ("admin", "super_admin", "hr", "employee"):
        rq = db.query(AttendanceRecheckinRequest, User).join(
            User, AttendanceRecheckinRequest.employee_id == User.id
        )
        if role == "employee":
            rq = rq.filter(AttendanceRecheckinRequest.employee_id == current_user.id)

        rq = rq.filter(
            or_(
                User.full_name.ilike(pattern, escape="\\"),
                User.employee_code.ilike(pattern, escape="\\"),
                AttendanceRecheckinRequest.status.ilike(pattern, escape="\\"),
                AttendanceRecheckinRequest.rejection_reason.ilike(pattern, escape="\\"),
                cast(AttendanceRecheckinRequest.working_date, String(32)).ilike(pattern, escape="\\"),
            )
        )
        total_count += int(rq.count())
        for req, emp in rq.order_by(AttendanceRecheckinRequest.requested_at.desc()).limit(limit + offset).all():
            w_date = req.working_date.isoformat() if req.working_date else ""
            if role in ("admin", "super_admin"):
                route = f"/admin/attendance?tab=recheckin&date={_q_param(w_date)}&search={_q_param(emp.full_name)}"
            elif role == "hr":
                route = f"/team-attendance?employee_id={_q_param(emp.id)}&date={_q_param(w_date)}"
            else:
                route = f"/attendance?date={_q_param(w_date)}"

            combined.append(
                {
                    "id": f"recheckin:{req.id}",
                    "entity_id": req.id,
                    "category": "approvals",
                    "category_label": CATEGORY_LABELS["approvals"],
                    "title": f"Recheck-in Request: {emp.full_name}",
                    "subtitle": f"Date: {w_date} · Status: {req.status}",
                    "badge": req.status,
                    "route": route,
                    "timestamp": serialize_ist_datetime(req.requested_at),
                }
            )

    return total_count, combined[offset : offset + limit]


def _search_screenshots(
    db: Session,
    role: str,
    pattern: str,
    visible_user_ids: list[str],
    limit: int,
    offset: int,
) -> tuple[int, list[dict]]:
    # /screenshots frontend route is restricted to HR, Manager, Team Lead, Admin
    if role not in ("admin", "super_admin", "hr", "manager", "team_lead"):
        return 0, []

    query = (
        db.query(Screenshot, User)
        .join(User, Screenshot.employee_id == User.id)
        .filter(
            Screenshot.employee_id.in_(visible_user_ids),
            or_(
                User.full_name.ilike(pattern, escape="\\"),
                User.employee_code.ilike(pattern, escape="\\"),
                User.department.ilike(pattern, escape="\\"),
                Screenshot.file_path.ilike(pattern, escape="\\"),
                cast(Screenshot.captured_at, String(32)).ilike(pattern, escape="\\"),
            ),
        )
    )

    total = int(query.count())
    rows = query.order_by(Screenshot.captured_at.desc()).offset(offset).limit(limit).all()

    items: list[dict] = []
    for shot, emp in rows:
        cap_date = shot.captured_at.date().isoformat() if shot.captured_at else ""
        cap_iso = serialize_ist_datetime(shot.captured_at)
        items.append(
            {
                "id": f"shot:{shot.id}",
                "entity_id": shot.id,
                "category": "screenshots",
                "category_label": CATEGORY_LABELS["screenshots"],
                "title": f"Screenshot: {emp.full_name}",
                "subtitle": f"Captured {cap_date}{f' · {emp.department}' if emp.department else ''}",
                "badge": cap_date or "Capture",
                "route": f"/screenshots?employee_id={_q_param(emp.id)}&date={_q_param(cap_date)}",
                "timestamp": cap_iso,
            }
        )
    return total, items


def _search_activities(
    db: Session,
    role: str,
    pattern: str,
    visible_user_ids: list[str],
    limit: int,
    offset: int,
) -> tuple[int, list[dict]]:
    idle_q = (
        db.query(IdleSession, User)
        .join(User, IdleSession.user_id == User.id)
        .filter(
            IdleSession.user_id.in_(visible_user_ids),
            or_(
                User.full_name.ilike(pattern, escape="\\"),
                User.employee_code.ilike(pattern, escape="\\"),
                User.department.ilike(pattern, escape="\\"),
                IdleSession.status.ilike(pattern, escape="\\"),
                IdleSession.connectivity_state.ilike(pattern, escape="\\"),
                cast(IdleSession.idle_start, String(32)).ilike(pattern, escape="\\"),
            ),
        )
    )

    total = int(idle_q.count())
    combined: list[dict] = []
    for sess, emp in idle_q.order_by(IdleSession.idle_start.desc()).limit(limit + offset).all():
        start_date = sess.idle_start.date().isoformat() if sess.idle_start else ""
        mins = round((sess.accumulated_idle_seconds or 0) / 60)
        if role in ("admin", "super_admin"):
            route = f"/admin/idle-alerts?search={_q_param(emp.full_name)}"
        elif role in ("hr", "manager"):
            route = f"/activity?employee_id={_q_param(emp.id)}&date={_q_param(start_date)}"
        elif role == "team_lead":
            route = f"/monitoring?search={_q_param(emp.full_name)}"
        else:
            route = "/alerts"

        combined.append(
            {
                "id": f"idle:{sess.id}",
                "entity_id": sess.id,
                "category": "activities",
                "category_label": CATEGORY_LABELS["activities"],
                "title": f"Idle Activity: {emp.full_name}",
                "subtitle": f"{mins}m accumulated · {sess.status} ({sess.connectivity_state})",
                "badge": sess.status,
                "route": route,
                "timestamp": serialize_ist_datetime(sess.idle_start),
            }
        )

    if role in ("admin", "super_admin"):
        audit_q = db.query(AuditLog).filter(
            or_(
                AuditLog.actor_email.ilike(pattern, escape="\\"),
                AuditLog.action.ilike(pattern, escape="\\"),
                AuditLog.module.ilike(pattern, escape="\\"),
                AuditLog.details.ilike(pattern, escape="\\"),
            )
        )
        total += int(audit_q.count())
        for log in audit_q.order_by(AuditLog.created_at.desc()).limit(limit + offset).all():
            combined.append(
                {
                    "id": f"audit:{log.id}",
                    "entity_id": log.id,
                    "category": "activities",
                    "category_label": CATEGORY_LABELS["activities"],
                    "title": f"Audit: {log.action} ({log.module})",
                    "subtitle": f"{log.actor_email or 'system'} · {log.details or log.status}",
                    "badge": log.module,
                    "route": f"/admin/audit-logs?search={_q_param(log.actor_email or log.action)}",
                    "timestamp": serialize_ist_datetime(log.created_at),
                }
            )

    return total, combined[offset : offset + limit]


def _search_usage(
    db: Session,
    role: str,
    pattern: str,
    visible_user_ids: list[str],
    limit: int,
    offset: int,
) -> tuple[int, list[dict]]:
    query = (
        db.query(AppUsage, User)
        .join(User, AppUsage.user_id == User.id)
        .filter(
            AppUsage.user_id.in_(visible_user_ids),
            or_(
                AppUsage.app_name.ilike(pattern, escape="\\"),
                AppUsage.domain.ilike(pattern, escape="\\"),
                AppUsage.window_title.ilike(pattern, escape="\\"),
                User.full_name.ilike(pattern, escape="\\"),
                User.employee_code.ilike(pattern, escape="\\"),
                cast(AppUsage.started_at, String(32)).ilike(pattern, escape="\\"),
            ),
        )
    )

    total = int(query.count())
    rows = query.order_by(AppUsage.started_at.desc()).offset(offset).limit(limit).all()

    items: list[dict] = []
    for sample, emp in rows:
        d_str = sample.started_at.date().isoformat() if sample.started_at else ""
        label = sample.domain or sample.app_name
        if role in ("admin", "super_admin"):
            route = f"/admin/usage?date={_q_param(d_str)}&search={_q_param(label)}"
        elif role in ("hr", "manager", "team_lead"):
            route = f"/app-usage?employee_id={_q_param(emp.id)}&date={_q_param(d_str)}"
        else:
            route = f"/app-usage?date={_q_param(d_str)}"

        mins = round((sample.duration_seconds or 0) / 60, 1)
        items.append(
            {
                "id": f"usage:{sample.id}",
                "entity_id": sample.id,
                "category": "usage",
                "category_label": CATEGORY_LABELS["usage"],
                "title": f"{label} ({emp.full_name})",
                "subtitle": f"{sample.app_name}{f' · {sample.window_title}' if sample.window_title else ''} · {mins}m",
                "badge": "Web" if sample.domain else "App",
                "route": route,
                "timestamp": serialize_ist_datetime(sample.started_at),
            }
        )
    return total, items


def execute_global_search(
    db: Session,
    current_user: User,
    query_text: str,
    category: Optional[str] = None,
    limit: int = DEFAULT_CATEGORY_LIMIT,
    offset: int = 0,
) -> dict:
    """Run role-scoped global search across MySQL modules."""
    clean_query = (query_text or "").strip()
    role = _normalize_role(current_user.role)
    safe_limit = max(1, min(int(limit), MAX_CATEGORY_LIMIT))
    safe_offset = max(0, int(offset))

    if not clean_query:
        return {
            "query": "",
            "role": role,
            "total": 0,
            "limit": safe_limit,
            "offset": safe_offset,
            "has_more": False,
            "categories": [],
            "results": [],
        }

    pattern = _like_pattern(clean_query)
    q_lower = clean_query.lower()
    visible_user_ids = _resolve_visible_user_ids(db, current_user, role)

    target_categories = (
        [category] if category and category in VALID_SEARCH_CATEGORIES else list(VALID_SEARCH_CATEGORIES)
    )

    category_groups: list[dict] = []
    flat_results: list[dict] = []
    grand_total = 0
    has_more = False

    runners = {
        "employees": lambda: _search_employees(db, current_user, role, pattern, visible_user_ids, safe_limit, safe_offset),
        "departments": lambda: _search_departments(db, current_user, role, pattern, safe_limit, safe_offset),
        "attendance": lambda: _search_attendance(db, role, pattern, visible_user_ids, safe_limit, safe_offset),
        "timesheets": lambda: _search_timesheets(db, role, pattern, visible_user_ids, safe_limit, safe_offset),
        "approvals": lambda: _search_approvals(db, current_user, role, pattern, q_lower, safe_limit, safe_offset),
        "screenshots": lambda: _search_screenshots(db, role, pattern, visible_user_ids, safe_limit, safe_offset),
        "activities": lambda: _search_activities(db, role, pattern, visible_user_ids, safe_limit, safe_offset),
        "usage": lambda: _search_usage(db, role, pattern, visible_user_ids, safe_limit, safe_offset),
    }

    for cat in target_categories:
        cat_total, cat_items = runners[cat]()
        grand_total += cat_total
        if cat_total > safe_offset + len(cat_items):
            has_more = True
        if cat_items:
            category_groups.append(
                {
                    "category": cat,
                    "label": CATEGORY_LABELS[cat],
                    "total": cat_total,
                    "items": cat_items,
                }
            )
            flat_results.extend(cat_items)

    return {
        "query": clean_query,
        "role": role,
        "total": grand_total,
        "limit": safe_limit,
        "offset": safe_offset,
        "has_more": has_more,
        "categories": category_groups,
        "results": flat_results,
    }
