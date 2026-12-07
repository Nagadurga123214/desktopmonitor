"""Comprehensive Admin Dashboard APIs + User Notifications endpoints."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db, require_permission, require_role, require_role_and_permission
from app.models import (
    ApplicationCategory,
    Department,
    Notification,
    Shift,
    Timesheet,
    TimesheetAdjustment,
    User,
)
from app.schemas import UserOut, UserRole
from app.schemas_admin import (
    AdminNotificationCreate,
    ApplicationCategoryCreate,
    ApplicationCategoryUpdate,
    BrandingLogoUploadRequest,
    BrandingUpdateRequest,
    BulkEmployeeImportRequest,
    DepartmentCreate,
    DepartmentUpdate,
    HolidayCreate,
    OrganizationSettingsUpdate,
    RolePermissionsUpdate,
    ScreenshotDeleteRequest,
    ShiftCreate,
    ShiftUpdate,
    TeamCreate,
    TeamUpdate,
    TimesheetAdjustmentCreate,
    TimesheetAdjustmentReview,
    TimesheetReviewRequest,
)
from app.schemas_approval import (
    IdleApprovalListResponse,
    IdleApprovalResponse,
    IdleApprovalReviewRequest,
)
from app.security import hash_password
from app.services.admin_dashboard_service import (
    export_csv_string,
    get_admin_attendance_analytics,
    get_admin_dashboard_overview,
    get_admin_org_usage,
    get_admin_productivity,
    get_admin_timesheets,
)
from app.services.admin_ops_service import (
    create_admin_notification,
    create_department,
    create_holiday,
    create_shift,
    create_team,
    delete_branding_logo,
    delete_department,
    delete_holiday,
    delete_screenshot_audited,
    delete_shift,
    delete_team,
    get_branding_info,
    get_org_hierarchy,
    get_organization_settings,
    get_rbac_matrix,
    get_screenshot_storage_stats,
    list_admin_notifications,
    list_agent_devices,
    list_audit_logs,
    list_departments,
    list_holidays,
    list_my_notifications,
    list_shifts,
    list_teams,
    mark_notification_read,
    purge_expired_screenshots,
    set_device_revoked,
    update_branding_metadata,
    update_department,
    update_organization_settings,
    update_role_permissions,
    update_shift,
    update_team,
    upload_branding_logo,
)
from app.services.approval_service import (
    _is_manager_authorized_for_employee,
    approve_idle_approval,
    get_idle_approval,
    list_idle_approvals,
    reject_idle_approval,
)
from app.services.audit_service import record_audit_log
from app.services.policy_service import (
    ensure_manual_timesheet_adjustments_allowed,
    validate_password_against_org_policy,
)

IST = timezone(timedelta(hours=5, minutes=30))

router = APIRouter(
    prefix="/admin",
    tags=["Admin"],
)

notifications_router = APIRouter(
    prefix="/notifications",
    tags=["Notifications"],
)

admin_required = Depends(require_role(UserRole.admin))
hr_or_admin_required = Depends(require_role(UserRole.admin, UserRole.hr))
idle_approver_required = Depends(require_role_and_permission(UserRole.admin, UserRole.hr, UserRole.manager, permission_code="idle.manage"))
dashboard_view_required = Depends(require_role_and_permission(UserRole.admin, permission_code="dashboard.view"))
employees_view_required = Depends(require_role_and_permission(UserRole.admin, permission_code="employees.view"))
employees_create_required = Depends(require_permission("employees.create"))
employees_export_required = Depends(require_permission("employees.export"))
departments_manage_required = Depends(require_permission("departments.manage"))
attendance_analytics_required = Depends(require_role_and_permission(UserRole.admin, UserRole.hr, permission_code="attendance.view"))
timesheets_view_required = Depends(require_role_and_permission(UserRole.admin, UserRole.hr, UserRole.manager, permission_code="timesheets.view"))
timesheets_approve_required = Depends(require_role_and_permission(UserRole.admin, UserRole.hr, UserRole.manager, permission_code="timesheets.approve"))
productivity_manage_required = Depends(require_role_and_permission(UserRole.admin, permission_code="productivity.manage"))
usage_report_required = Depends(require_role_and_permission(UserRole.admin, permission_code="reports.export"))
screenshots_stats_required = Depends(require_role_and_permission(UserRole.admin, permission_code="screenshots.view"))
screenshots_delete_required = Depends(require_permission("screenshots.delete"))
shifts_read_required = Depends(require_permission("shifts.manage"))
shifts_write_required = Depends(require_role_and_permission(UserRole.admin, permission_code="shifts.manage"))
settings_manage_required = Depends(require_permission("settings.manage"))
rbac_manage_required = Depends(require_permission("rbac.manage"))
devices_manage_required = Depends(require_permission("devices.manage"))
notifications_broadcast_required = Depends(require_permission("notifications.broadcast"))
audit_view_required = Depends(require_permission("audit.view"))


def _now_ist() -> datetime:
    return datetime.now(IST).replace(tzinfo=None)


# ---------------------------------------------------------
# EXISTING IDLE APPROVALS (PRESERVED & POLICY-SCOPED)
# ---------------------------------------------------------


@router.get("/idle-approvals", response_model=IdleApprovalListResponse)
def read_idle_approvals(
    status: str | None = Query(default="pending"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_reviewer: User = idle_approver_required,
):
    """List idle approval requests scoped by monitor_settings.idle_approvers and caller role."""
    return list_idle_approvals(
        db=db,
        status=status,
        limit=limit,
        offset=offset,
        reviewer=current_reviewer,
    )


@router.get("/idle-approvals/{approval_id}", response_model=IdleApprovalResponse)
def read_idle_approval(
    approval_id: str,
    db: Session = Depends(get_db),
    current_reviewer: User = idle_approver_required,
):
    """Get individual idle approval details after policy & department scope checks."""
    return get_idle_approval(db=db, approval_id=approval_id, reviewer=current_reviewer)


@router.post("/idle-approvals/{approval_id}/approve", response_model=IdleApprovalResponse)
def approve_idle_request(
    approval_id: str,
    payload: IdleApprovalReviewRequest,
    db: Session = Depends(get_db),
    current_reviewer: User = idle_approver_required,
):
    """Approve a pending idle request."""
    res = approve_idle_approval(
        db=db,
        approval_id=approval_id,
        admin=current_reviewer,
        justification=payload.justification,
    )
    record_audit_log(
        db,
        actor=current_reviewer,
        action="idle_approval_approved",
        module="idle",
        target_type="idle_approval",
        target_id=approval_id,
        details=payload.justification or "Approved idle time",
        auto_commit=True,
    )
    return res


@router.post("/idle-approvals/{approval_id}/reject", response_model=IdleApprovalResponse)
def reject_idle_request(
    approval_id: str,
    payload: IdleApprovalReviewRequest,
    db: Session = Depends(get_db),
    current_reviewer: User = idle_approver_required,
):
    """Reject a pending idle request."""
    res = reject_idle_approval(
        db=db,
        approval_id=approval_id,
        admin=current_reviewer,
        justification=payload.justification,
    )
    record_audit_log(
        db,
        actor=current_reviewer,
        action="idle_approval_rejected",
        module="idle",
        target_type="idle_approval",
        target_id=approval_id,
        details=payload.justification or "Rejected idle time",
        auto_commit=True,
    )
    return res


# ---------------------------------------------------------
# A. DASHBOARD OVERVIEW
# ---------------------------------------------------------


@router.get("/dashboard/overview")
def admin_dashboard_overview(
    target_date: Optional[date] = Query(default=None, alias="date"),
    db: Session = Depends(get_db),
    current_admin: User = dashboard_view_required,
):
    """Real MySQL organization-level overview KPIs, trends, departments, apps/webs, and agent status."""
    return get_admin_dashboard_overview(db, target_date)


# ---------------------------------------------------------
# B. EMPLOYEE DIRECTORY, BULK IMPORT & EXPORT
# ---------------------------------------------------------


@router.get("/employees")
def list_admin_employees(
    search: Optional[str] = Query(default=None),
    account_status: Optional[str] = Query(default=None),
    role: Optional[str] = Query(default=None),
    department: Optional[str] = Query(default=None),
    employment_status: Optional[str] = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_admin: User = employees_view_required,
):
    """Server-paginated Employee Directory with organizational metadata."""
    q = db.query(User)
    if search and search.strip():
        like = f"%{search.strip()}%"
        q = q.filter(
            or_(
                User.full_name.ilike(like),
                User.email.ilike(like),
                User.employee_code.ilike(like),
                User.department.ilike(like),
                User.designation.ilike(like),
            )
        )
    if account_status and account_status != "all":
        norm = account_status.strip().lower()
        if norm in ("active", "approved"):
            q = q.filter(User.account_status == "approved", User.is_active.is_(True))
        elif norm == "disabled":
            q = q.filter(
                or_(
                    User.account_status.in_(["disabled", "rejected"]),
                    (User.account_status == "approved") & (User.is_active.is_(False)),
                )
            )
        else:
            q = q.filter(User.account_status == norm)
    if role and role != "all":
        q = q.filter(User.role == role)
    if department and department != "all":
        q = q.filter(User.department == department)
    if employment_status and employment_status != "all":
        q = q.filter(User.employment_status == employment_status)

    total = q.count()
    items = q.order_by(User.created_at.desc()).offset(offset).limit(limit).all()
    return {
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": [UserOut.model_validate(u).model_dump() for u in items],
    }


@router.post("/employees/bulk-import")
def bulk_import_employees(
    payload: BulkEmployeeImportRequest,
    db: Session = Depends(get_db),
    current_admin: User = employees_create_required,
):
    """Bulk create approved employees securely with hashed temporary passwords."""
    actor_is_super = (current_admin.role or "").strip().lower() == "super_admin"
    for row in payload.employees:
        validate_password_against_org_policy(db, row.temporary_password)
        if row.role in ("admin", "super_admin") and not actor_is_super:
            record_audit_log(
                db,
                actor=current_admin,
                action="privilege_escalation_blocked",
                module="rbac",
                status="denied",
                details=f"Regular admin attempted bulk import assigning privileged role '{row.role}'",
                auto_commit=True,
            )
            raise HTTPException(
                status_code=403,
                detail="Only a Super Administrator can create Administrator or Super Administrator accounts.",
            )

    created = 0
    skipped = []
    default_shift = db.query(Shift).filter(Shift.is_default.is_(True)).first()
    now = _now_ist()

    for idx, row in enumerate(payload.employees, start=1):
        email = row.email.strip().lower()
        code = row.employee_code.strip() if row.employee_code else None
        dup = db.query(User).filter(func.lower(User.email) == email).first()
        if not dup and code:
            dup = db.query(User).filter(func.lower(User.employee_code) == code.lower()).first()
        if dup:
            skipped.append({"row": idx, "email": email, "reason": "Duplicate email or employee_code"})
            continue

        dept_name = row.department.strip() if row.department else None
        dept_id = None
        if dept_name:
            d_obj = db.query(Department).filter(func.lower(Department.name) == dept_name.lower()).first()
            if d_obj:
                dept_id = d_obj.id

        u = User(
            id=str(uuid.uuid4()),
            employee_code=code,
            full_name=row.full_name.strip(),
            email=email,
            phone=row.phone.strip() if row.phone else None,
            designation=row.designation.strip() if row.designation else None,
            department=dept_name,
            department_id=dept_id,
            shift_id=default_shift.id if default_shift else None,
            employment_status=row.employment_status,
            role=row.role,
            password_hash=hash_password(row.temporary_password),
            must_change_password=True,
            account_status="approved",
            is_active=True,
            approved_by=current_admin.id,
            approved_at=now,
        )
        db.add(u)
        created += 1

    record_audit_log(
        db,
        actor=current_admin,
        action="employees_bulk_imported",
        module="employees",
        details=f"Bulk imported {created} employees ({len(skipped)} skipped)",
    )
    db.commit()
    return {"created_count": created, "skipped_count": len(skipped), "skipped": skipped}


@router.get("/employees/export")
def export_employees_csv(
    db: Session = Depends(get_db),
    current_admin: User = employees_export_required,
):
    """Export safe employee directory CSV (never exports password hashes or tokens)."""
    users = db.query(User).order_by(User.full_name.asc()).all()
    csv_data = export_csv_string(
        ["Employee Code", "Full Name", "Email", "Phone", "Department", "Designation", "Role", "Employment Status", "Account Status", "Active"],
        [
            [
                u.employee_code or "",
                u.full_name,
                u.email,
                u.phone or "",
                u.department or "",
                u.designation or "",
                u.role,
                u.employment_status,
                u.account_status,
                "Yes" if u.is_active else "No",
            ]
            for u in users
        ],
    )
    record_audit_log(db, actor=current_admin, action="employees_exported", module="employees", details=f"Exported {len(users)} employee rows", auto_commit=True)
    return Response(content=csv_data, media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="employees_export.csv"'})


# ---------------------------------------------------------
# C. DEPARTMENTS, TEAMS & ORG HIERARCHY
# ---------------------------------------------------------


@router.get("/departments")
def api_list_departments(db: Session = Depends(get_db), current_admin: User = departments_manage_required):
    return {"data": list_departments(db)}


@router.post("/departments", status_code=status.HTTP_201_CREATED)
def api_create_department(payload: DepartmentCreate, db: Session = Depends(get_db), current_admin: User = departments_manage_required):
    return create_department(db, payload, current_admin)


@router.patch("/departments/{dept_id}")
def api_update_department(dept_id: str, payload: DepartmentUpdate, db: Session = Depends(get_db), current_admin: User = departments_manage_required):
    return update_department(db, dept_id, payload, current_admin)


@router.delete("/departments/{dept_id}")
def api_delete_department(dept_id: str, db: Session = Depends(get_db), current_admin: User = departments_manage_required):
    return delete_department(db, dept_id, current_admin)


@router.get("/teams")
def api_list_teams(db: Session = Depends(get_db), current_admin: User = departments_manage_required):
    return {"data": list_teams(db)}


@router.post("/teams", status_code=status.HTTP_201_CREATED)
def api_create_team(payload: TeamCreate, db: Session = Depends(get_db), current_admin: User = departments_manage_required):
    return create_team(db, payload, current_admin)


@router.patch("/teams/{team_id}")
def api_update_team(team_id: str, payload: TeamUpdate, db: Session = Depends(get_db), current_admin: User = departments_manage_required):
    return update_team(db, team_id, payload, current_admin)


@router.delete("/teams/{team_id}")
def api_delete_team(team_id: str, db: Session = Depends(get_db), current_admin: User = departments_manage_required):
    return delete_team(db, team_id, current_admin)


@router.get("/org-hierarchy")
def api_org_hierarchy(db: Session = Depends(get_db), current_admin: User = departments_manage_required):
    return get_org_hierarchy(db)


# ---------------------------------------------------------
# D. ATTENDANCE ANALYTICS & AUDIT
# ---------------------------------------------------------


@router.get("/attendance/analytics")
def api_attendance_analytics(
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    department: Optional[str] = Query(default=None),
    employee_id: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = attendance_analytics_required,
):
    return get_admin_attendance_analytics(db, start_date, end_date, department, employee_id)


# ---------------------------------------------------------
# E. TIMESHEETS & MANUAL ADJUSTMENTS
# ---------------------------------------------------------


def _enforce_manager_timesheet_scope(db: Session, reviewer: User, target_user_id: str) -> None:
    if (reviewer.role or "").strip().lower() != "manager":
        return
    target_emp = db.query(User).filter(User.id == target_user_id).first()
    if target_emp is None:
        raise HTTPException(status_code=404, detail="Target employee not found.")
    if not _is_manager_authorized_for_employee(reviewer, target_emp):
        raise HTTPException(
            status_code=403,
            detail="Managers can only manage timesheets for their own team or department.",
        )


@router.get("/timesheets")
def api_list_timesheets(
    period_type: str = Query(default="daily", pattern="^(daily|weekly|monthly)$"),
    target_date: Optional[date] = Query(default=None, alias="date"),
    department: Optional[str] = Query(default=None),
    employee_id: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = timesheets_view_required,
):
    return get_admin_timesheets(
        db,
        period_type,
        target_date,
        department,
        employee_id,
        scoped_user=current_user,
    )


@router.post("/timesheets/review")
def api_review_timesheet(
    payload: TimesheetReviewRequest,
    db: Session = Depends(get_db),
    current_user: User = timesheets_approve_required,
):
    _enforce_manager_timesheet_scope(db, current_user, payload.user_id)
    summary = get_admin_timesheets(
        db,
        payload.period_type,
        payload.period_start,
        None,
        payload.user_id,
        scoped_user=current_user,
    )
    row_data = summary["data"][0] if summary["data"] else None
    now = _now_ist()
    ts = (
        db.query(Timesheet)
        .filter(
            Timesheet.user_id == payload.user_id,
            Timesheet.period_type == payload.period_type,
            Timesheet.period_start == payload.period_start,
            Timesheet.period_end == payload.period_end,
        )
        .first()
    )
    if ts is None:
        ts = Timesheet(
            id=str(uuid.uuid4()),
            user_id=payload.user_id,
            period_type=payload.period_type,
            period_start=payload.period_start,
            period_end=payload.period_end,
            total_work_seconds=row_data["attendance_duration_seconds"] if row_data else 0,
            active_seconds=row_data["tracked_active_seconds"] if row_data else 0,
            idle_seconds=row_data["idle_seconds"] if row_data else 0,
            break_seconds=row_data["break_seconds"] if row_data else 0,
            status=payload.status,
            reviewed_by=current_user.id,
            reviewed_at=now,
            review_notes=payload.review_notes,
            created_at=now,
            updated_at=now,
        )
        db.add(ts)
    else:
        if row_data:
            ts.total_work_seconds = row_data["attendance_duration_seconds"]
            ts.active_seconds = row_data["tracked_active_seconds"]
            ts.idle_seconds = row_data["idle_seconds"]
            ts.break_seconds = row_data["break_seconds"]
        ts.status = payload.status
        ts.reviewed_by = current_user.id
        ts.reviewed_at = now
        ts.review_notes = payload.review_notes
        ts.updated_at = now

    record_audit_log(
        db,
        actor=current_user,
        action=f"timesheet_{payload.status}",
        module="timesheets",
        target_type="timesheet",
        target_id=ts.id,
        details=f"Timesheet {payload.status} for user={payload.user_id} ({payload.period_start}..{payload.period_end})",
    )
    db.commit()
    return {"message": f"Timesheet marked as {payload.status}.", "id": ts.id, "status": ts.status}


@router.post("/timesheets/adjustments", status_code=status.HTTP_201_CREATED)
def api_create_timesheet_adjustment(
    payload: TimesheetAdjustmentCreate,
    db: Session = Depends(get_db),
    current_user: User = timesheets_approve_required,
):
    ensure_manual_timesheet_adjustments_allowed(db)
    target_uid = payload.user_id or current_user.id
    _enforce_manager_timesheet_scope(db, current_user, target_uid)
    now = _now_ist()
    adj = TimesheetAdjustment(
        id=str(uuid.uuid4()),
        user_id=target_uid,
        work_date=payload.work_date,
        adjustment_minutes=payload.adjustment_minutes,
        adjustment_type=payload.adjustment_type,
        reason=payload.reason.strip(),
        status="pending",
        requested_by=current_user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(adj)
    record_audit_log(
        db,
        actor=current_user,
        action="timesheet_adjustment_requested",
        module="timesheets",
        target_type="timesheet_adjustment",
        target_id=adj.id,
        details=f"Requested {payload.adjustment_minutes}m adjustment on {payload.work_date}",
    )
    db.commit()
    return {"id": adj.id, "status": adj.status, "message": "Adjustment request created."}


@router.post("/timesheets/adjustments/{adj_id}/review")
def api_review_timesheet_adjustment(
    adj_id: str,
    payload: TimesheetAdjustmentReview,
    db: Session = Depends(get_db),
    current_user: User = timesheets_approve_required,
):
    if payload.status == "approved":
        ensure_manual_timesheet_adjustments_allowed(db)
    adj = db.query(TimesheetAdjustment).filter(TimesheetAdjustment.id == adj_id).first()
    if not adj:
        raise HTTPException(status_code=404, detail="Adjustment request not found.")
    _enforce_manager_timesheet_scope(db, current_user, adj.user_id)
    adj.status = payload.status
    adj.reviewed_by = current_user.id
    adj.reviewed_at = _now_ist()
    adj.review_notes = payload.review_notes
    adj.updated_at = _now_ist()
    record_audit_log(
        db,
        actor=current_user,
        action=f"timesheet_adjustment_{payload.status}",
        module="timesheets",
        target_type="timesheet_adjustment",
        target_id=adj.id,
        details=payload.review_notes or f"Adjustment {payload.status}",
    )
    db.commit()
    return {"id": adj.id, "status": adj.status, "message": f"Adjustment {payload.status}."}


@router.get("/timesheets/export")
def api_export_timesheets(
    period_type: str = Query(default="daily", pattern="^(daily|weekly|monthly)$"),
    target_date: Optional[date] = Query(default=None, alias="date"),
    department: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = timesheets_view_required,
):
    res = get_admin_timesheets(db, period_type, target_date, department, None, scoped_user=current_user)
    csv_data = export_csv_string(
        ["Employee", "Code", "Department", "Period", "Attendance Seconds", "Tracked Active Seconds", "Productive Seconds", "Idle Seconds", "Break Seconds", "Adjustment Seconds", "Status"],
        [
            [
                r["employee_name"],
                r["employee_code"] or "",
                r["department"],
                f"{r['period_start']} to {r['period_end']}",
                r["attendance_duration_seconds"],
                r["tracked_active_seconds"],
                r["productive_seconds"],
                r["idle_seconds"],
                r["break_seconds"],
                r["adjustment_seconds"],
                r["status"],
            ]
            for r in res["data"]
        ],
    )
    return Response(content=csv_data, media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="timesheets_{period_type}.csv"'})


# ---------------------------------------------------------
# F. PRODUCTIVITY & CONFIGURABLE RULES
# ---------------------------------------------------------


@router.get("/productivity")
def api_admin_productivity(
    period_type: str = Query(default="daily", pattern="^(daily|weekly|monthly)$"),
    target_date: Optional[date] = Query(default=None, alias="date"),
    department: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_admin: User = productivity_manage_required,
):
    return get_admin_productivity(db, period_type, target_date, department)


@router.get("/productivity/rules")
def api_list_category_rules(db: Session = Depends(get_db), current_admin: User = productivity_manage_required):
    rows = db.query(ApplicationCategory).order_by(ApplicationCategory.match_type.asc(), ApplicationCategory.pattern.asc()).all()
    return {
        "data": [
            {
                "id": r.id,
                "pattern": r.pattern,
                "match_type": r.match_type,
                "category": r.category,
                "notes": r.notes,
                "is_active": bool(r.is_active),
            }
            for r in rows
        ]
    }


@router.post("/productivity/rules", status_code=status.HTTP_201_CREATED)
def api_create_category_rule(payload: ApplicationCategoryCreate, db: Session = Depends(get_db), current_admin: User = productivity_manage_required):
    now = _now_ist()
    rule = ApplicationCategory(
        id=str(uuid.uuid4()),
        pattern=payload.pattern,
        match_type=payload.match_type,
        category=payload.category,
        notes=payload.notes,
        is_active=payload.is_active,
        updated_by=current_admin.id,
        created_at=now,
        updated_at=now,
    )
    try:
        db.add(rule)
        record_audit_log(db, actor=current_admin, action="productivity_rule_created", module="productivity", target_type="application_category", target_id=rule.id, details=f"{rule.match_type}:{rule.pattern} -> {rule.category}")
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Classification rule for this pattern and type already exists.") from exc
    return {"id": rule.id, "pattern": rule.pattern, "match_type": rule.match_type, "category": rule.category}


@router.patch("/productivity/rules/{rule_id}")
def api_update_category_rule(rule_id: str, payload: ApplicationCategoryUpdate, db: Session = Depends(get_db), current_admin: User = productivity_manage_required):
    rule = db.query(ApplicationCategory).filter(ApplicationCategory.id == rule_id).first()
    if not rule:
        raise HTTPException(status_code=404, detail="Classification rule not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(rule, k, v)
    rule.updated_by = current_admin.id
    rule.updated_at = _now_ist()
    record_audit_log(db, actor=current_admin, action="productivity_rule_updated", module="productivity", target_type="application_category", target_id=rule.id, details=f"Updated {rule.pattern} -> {rule.category}")
    db.commit()
    return {"id": rule.id, "pattern": rule.pattern, "category": rule.category, "is_active": bool(rule.is_active)}


@router.delete("/productivity/rules/{rule_id}")
def api_delete_category_rule(rule_id: str, db: Session = Depends(get_db), current_admin: User = productivity_manage_required):
    rule = db.query(ApplicationCategory).filter(ApplicationCategory.id == rule_id).first()
    if not rule:
        raise HTTPException(status_code=404, detail="Classification rule not found.")
    pat = rule.pattern
    db.delete(rule)
    record_audit_log(db, actor=current_admin, action="productivity_rule_deleted", module="productivity", target_type="application_category", target_id=rule_id, details=f"Deleted rule '{pat}'")
    db.commit()
    return {"message": f"Deleted rule '{pat}'."}


# ---------------------------------------------------------
# G. ORG-WIDE APP & WEB USAGE
# ---------------------------------------------------------


@router.get("/usage/summary")
def api_org_usage_summary(
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    department: Optional[str] = Query(default=None),
    employee_id: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_admin: User = usage_report_required,
):
    return get_admin_org_usage(db, start_date, end_date, department, employee_id)


@router.get("/usage/export")
def api_export_org_usage(
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    department: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_admin: User = usage_report_required,
):
    res = get_admin_org_usage(db, start_date, end_date, department, None)
    rows = [
        ["Application", a["app_name"], a["category"], a["duration_seconds"], a["samples"], a["employee_count"], a["first_used_at"] or "", a["last_used_at"] or ""]
        for a in res["applications"]
    ] + [
        ["Website", w["domain"], w["category"], w["duration_seconds"], w["samples"], w["employee_count"], w["first_used_at"] or "", w["last_used_at"] or ""]
        for w in res["websites"]
    ]
    csv_data = export_csv_string(["Type", "Name/Domain", "Category", "Duration Seconds", "Samples", "Employees", "First Used", "Last Used"], rows)
    return Response(content=csv_data, media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="org_usage_report.csv"'})


# ---------------------------------------------------------
# H. SCREENSHOT POLICIES, STORAGE STATS & AUDITED DELETE
# ---------------------------------------------------------


@router.get("/screenshots/policy-stats")
def api_screenshot_policy_stats(db: Session = Depends(get_db), current_admin: User = screenshots_stats_required):
    return get_screenshot_storage_stats(db)


@router.delete("/screenshots/{screenshot_id}")
def api_delete_screenshot(
    screenshot_id: str,
    reason: str = Query(default="Administrative retention/privacy removal", min_length=3, max_length=300),
    db: Session = Depends(get_db),
    current_admin: User = screenshots_delete_required,
):
    return delete_screenshot_audited(db, screenshot_id, reason, current_admin)


@router.post("/screenshots/retention-cleanup")
def api_purge_expired_screenshots(db: Session = Depends(get_db), current_admin: User = screenshots_delete_required):
    return purge_expired_screenshots(db, current_admin)


# ---------------------------------------------------------
# J. SHIFTS & HOLIDAYS
# ---------------------------------------------------------


@router.get("/shifts")
def api_list_shifts(db: Session = Depends(get_db), current_user: User = shifts_read_required):
    return {"data": list_shifts(db)}


@router.post("/shifts", status_code=status.HTTP_201_CREATED)
def api_create_shift(payload: ShiftCreate, db: Session = Depends(get_db), current_admin: User = shifts_write_required):
    return create_shift(db, payload, current_admin)


@router.patch("/shifts/{shift_id}")
def api_update_shift(shift_id: str, payload: ShiftUpdate, db: Session = Depends(get_db), current_admin: User = shifts_write_required):
    return update_shift(db, shift_id, payload, current_admin)


@router.delete("/shifts/{shift_id}")
def api_delete_shift(shift_id: str, db: Session = Depends(get_db), current_admin: User = shifts_write_required):
    return delete_shift(db, shift_id, current_admin)


@router.get("/holidays")
def api_list_holidays(year: Optional[int] = Query(default=None), db: Session = Depends(get_db), current_user: User = shifts_read_required):
    return {"data": list_holidays(db, year)}


@router.post("/holidays", status_code=status.HTTP_201_CREATED)
def api_create_holiday(payload: HolidayCreate, db: Session = Depends(get_db), current_admin: User = shifts_write_required):
    return create_holiday(db, payload, current_admin)


@router.delete("/holidays/{holiday_id}")
def api_delete_holiday(holiday_id: str, db: Session = Depends(get_db), current_admin: User = shifts_write_required):
    return delete_holiday(db, holiday_id, current_admin)


# ---------------------------------------------------------
# K. ORGANIZATION SETTINGS & BRANDING
# ---------------------------------------------------------


@router.get("/organization-settings")
def api_get_org_settings(db: Session = Depends(get_db), current_admin: User = settings_manage_required):
    return get_organization_settings(db)


@router.put("/organization-settings")
def api_update_org_settings(payload: OrganizationSettingsUpdate, db: Session = Depends(get_db), current_admin: User = settings_manage_required):
    return update_organization_settings(db, payload, current_admin)


@router.get("/branding")
def api_get_admin_branding(db: Session = Depends(get_db), current_admin: User = settings_manage_required):
    return get_branding_info(db)


@router.put("/branding")
def api_update_admin_branding(payload: BrandingUpdateRequest, db: Session = Depends(get_db), current_admin: User = settings_manage_required):
    return update_branding_metadata(db, payload, current_admin)


@router.post("/branding/logo")
def api_upload_branding_logo(payload: BrandingLogoUploadRequest, db: Session = Depends(get_db), current_admin: User = settings_manage_required):
    return upload_branding_logo(db, payload.image_base64, current_admin)


@router.delete("/branding/logo")
def api_delete_branding_logo(db: Session = Depends(get_db), current_admin: User = settings_manage_required):
    return delete_branding_logo(db, current_admin)


# ---------------------------------------------------------
# L. DYNAMIC RBAC PERMISSION MATRIX
# ---------------------------------------------------------


@router.get("/rbac/matrix")
def api_get_rbac_matrix(db: Session = Depends(get_db), current_admin: User = rbac_manage_required):
    return get_rbac_matrix(db)


@router.put("/rbac/roles/{role_id}/permissions")
def api_update_rbac_role(role_id: str, payload: RolePermissionsUpdate, db: Session = Depends(get_db), current_admin: User = rbac_manage_required):
    return update_role_permissions(db, role_id, payload.permissions, current_admin)


# ---------------------------------------------------------
# M. AGENT DEVICES & SESSION REVOCATION
# ---------------------------------------------------------


@router.get("/devices")
def api_list_devices(db: Session = Depends(get_db), current_admin: User = devices_manage_required):
    return list_agent_devices(db)


@router.post("/devices/{device_id}/revoke")
def api_revoke_device(device_id: str, db: Session = Depends(get_db), current_admin: User = devices_manage_required):
    return set_device_revoked(db, device_id, True, current_admin)


@router.post("/devices/{device_id}/restore")
def api_restore_device(device_id: str, db: Session = Depends(get_db), current_admin: User = devices_manage_required):
    return set_device_revoked(db, device_id, False, current_admin)


# ---------------------------------------------------------
# O. NOTIFICATIONS & BROADCASTS
# ---------------------------------------------------------


@router.get("/notifications")
def api_list_admin_notifications(db: Session = Depends(get_db), current_admin: User = notifications_broadcast_required):
    return {"data": list_admin_notifications(db)}


@router.post("/notifications", status_code=status.HTTP_201_CREATED)
def api_create_admin_notification(payload: AdminNotificationCreate, db: Session = Depends(get_db), current_admin: User = notifications_broadcast_required):
    return create_admin_notification(db, payload, current_admin)


@router.delete("/notifications/{notif_id}")
def api_deactivate_notification(notif_id: str, db: Session = Depends(get_db), current_admin: User = notifications_broadcast_required):
    n = db.query(Notification).filter(Notification.id == notif_id).first()
    if not n:
        raise HTTPException(status_code=404, detail="Notification not found.")
    n.is_active = False
    record_audit_log(db, actor=current_admin, action="notification_deactivated", module="notifications", target_id=notif_id, details=f"Deactivated broadcast '{n.title}'")
    db.commit()
    return {"message": "Notification deactivated."}


@notifications_router.get("/me")
def api_list_my_notifications(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    return {"data": list_my_notifications(db, current_user)}


@notifications_router.post("/{notif_id}/read")
def api_mark_notification_read(notif_id: str, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    return mark_notification_read(db, notif_id, current_user)


# ---------------------------------------------------------
# P. UNIFIED SECURITY & AUDIT LOGS
# ---------------------------------------------------------


@router.get("/audit-logs")
def api_list_audit_logs(
    module: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    search: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_admin: User = audit_view_required,
):
    return list_audit_logs(db, module, status_filter, search, limit, offset)


@router.get("/audit-logs/export")
def api_export_audit_logs(
    module: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_admin: User = audit_view_required,
):
    res = list_audit_logs(db, module, None, None, limit=500, offset=0)
    csv_data = export_csv_string(
        ["Timestamp (IST)", "Actor Email", "Role", "Module", "Action", "Status", "IP Address", "Details"],
        [
            [
                r["created_at"] or "",
                r["actor_email"] or "",
                r["actor_role"] or "",
                r["module"],
                r["action"],
                r["status"],
                r["ip_address"] or "",
                r["details"] or "",
            ]
            for r in res["data"]
        ],
    )
    return Response(content=csv_data, media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="audit_logs.csv"'})
