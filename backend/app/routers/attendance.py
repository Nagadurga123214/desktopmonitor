"""Authenticated employee, team, and admin attendance API routes."""

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.deps import check_user_permission, get_current_user, get_db
from app.models import User
from app.schemas_attendance import (
    MAX_ATTENDANCE_PAGE_LIMIT,
    AttendanceActionRequest,
    AttendanceActionResponse,
    AttendanceCorrectionHistoryResponse,
    AttendanceCorrectionRequest,
    AttendanceHistoryResponse,
    AttendanceRecordOut,
    AttendanceReportResponse,
    AttendanceSummaryResponse,
    AutoCloseRequest,
    AutoCloseResponse,
    DepartmentOverviewOut,
    HrRecheckinListResponse,
    RecheckinRejectRequest,
    RecheckinRequestResponse,
    RecheckinStatusResponse,
    StaleShiftsResponse,
    TeamAttendanceRecordsResponse,
    TeamAttendanceTodayResponse,
)
from app.services.attendance_service import (
    auto_close_stale_attendance,
    correct_attendance_checkout,
    get_attendance_corrections,
    get_attendance_history_paginated,
    get_attendance_overview,
    get_attendance_report,
    get_attendance_summary,
    get_recheckin_status_for_user,
    get_stale_active_shifts,
    get_team_attendance_records,
    get_team_attendance_today,
    get_today_attendance,
    ist_today,
    list_hr_recheckin_requests,
    perform_attendance_action,
    request_same_day_recheckin,
    review_recheckin_request,
)


router = APIRouter(
    prefix="/attendance",
    tags=["Attendance"],
)


# ============================================================
# PERMISSION HELPERS
# ============================================================

def require_roles(
    current_user: User,
    allowed_roles: tuple[str, ...],
    message: str,
    *,
    db: Session | None = None,
    permission_code: str | None = None,
) -> str:
    """Verify current user's role and optional dynamic permission are permitted."""
    role = (current_user.role or "").strip().lower()
    if role not in allowed_roles:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=message,
        )
    if db is not None and permission_code:
        check_user_permission(db, current_user, permission_code)
    return role


# ============================================================
# EMPLOYEE ATTENDANCE APIs
# ============================================================

@router.get(
    "/today",
    response_model=AttendanceRecordOut | None,
)
def read_today_attendance(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get authenticated employee's active or today's attendance."""

    return get_today_attendance(
        db=db,
        user_id=current_user.id,
    )


@router.get(
    "/history",
    response_model=AttendanceHistoryResponse,
)
def read_attendance_history(
    limit: int = Query(default=30, ge=1, le=MAX_ATTENDANCE_PAGE_LIMIT),
    offset: int = Query(default=0, ge=0),
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    include_overnight: bool = Query(default=True),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get authenticated employee's paginated attendance history."""

    return get_attendance_history_paginated(
        db=db,
        user_id=current_user.id,
        limit=limit,
        offset=offset,
        start_date=start_date,
        end_date=end_date,
        status_filter=status_filter,
        include_overnight=include_overnight,
    )


@router.get(
    "/report",
    response_model=AttendanceReportResponse,
)
def read_attendance_report(
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    status_filter: Optional[str] = Query(default="all", alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=MAX_ATTENDANCE_PAGE_LIMIT),
    include_overnight: bool = Query(default=True),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get paginated employee attendance report filtered by IST date range and status."""

    return get_attendance_report(
        db=db,
        user_id=current_user.id,
        start_date=start_date,
        end_date=end_date,
        status_filter=status_filter,
        page=page,
        page_size=page_size,
        include_overnight=include_overnight,
    )


@router.get(
    "/summary",
    response_model=AttendanceSummaryResponse,
)
def read_attendance_summary(
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    include_overnight: bool = Query(default=True),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get read-only summary metrics for authenticated employee's filtered shifts."""

    return get_attendance_summary(
        db=db,
        user_id=current_user.id,
        start_date=start_date,
        end_date=end_date,
        include_overnight=include_overnight,
    )


@router.post(
    "/action",
    response_model=AttendanceActionResponse,
)
def attendance_action(
    payload: AttendanceActionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Perform clock-in, break, or clock-out action."""

    record = perform_attendance_action(
        db=db,
        user_id=current_user.id,
        action=payload.action.value,
    )

    messages = {
        "start_work": "Work shift started successfully.",
        "start_break": "Break started successfully.",
        "end_break": "Break ended successfully.",
        "end_work": "Work shift completed successfully.",
    }

    return {
        "message": messages[payload.action.value],
        "data": record,
    }


# ============================================================
# TEAM ATTENDANCE APIs (ROLE-SCOPED)
# ============================================================

@router.get(
    "/team/today",
    response_model=TeamAttendanceTodayResponse,
    summary="Get Today's Team Attendance Status",
)
def team_attendance_today(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get today's (and active overnight) attendance joined with authorized employees."""

    require_roles(
        current_user,
        ("team_lead", "manager", "hr", "admin", "super_admin"),
        "Only Team Lead, Manager, HR, and Admin can view team attendance.",
        db=db,
        permission_code="attendance.view",
    )

    items = get_team_attendance_today(db=db, current_user=current_user)
    return {
        "data": items,
        "total_count": len(items),
    }


@router.get(
    "/team/records",
    response_model=TeamAttendanceRecordsResponse,
    summary="Get Team Attendance Records with Filters",
)
def team_attendance_records(
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    employee_id: Optional[str] = Query(default=None),
    department: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default="all", alias="status"),
    include_overnight: bool = Query(default=True),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get filtered team attendance records joined with employee details and audit trail."""

    require_roles(
        current_user,
        ("team_lead", "manager", "hr", "admin", "super_admin"),
        "Only Team Lead, Manager, HR, and Admin can view team attendance records.",
        db=db,
        permission_code="attendance.view",
    )

    return get_team_attendance_records(
        db=db,
        current_user=current_user,
        start_date=start_date,
        end_date=end_date,
        employee_id=employee_id,
        department=department,
        status_filter=status_filter,
        include_overnight=include_overnight,
    )


# ============================================================
# ADMIN / SUPERVISOR: DEPARTMENT ATTENDANCE OVERVIEW
# ============================================================

@router.get(
    "/admin/overview",
    response_model=list[DepartmentOverviewOut],
    summary="Get Department Attendance Overview",
)
def admin_attendance_overview(
    target_date: Optional[date] = Query(default=None, alias="date"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get role-scoped department-wise attendance overview."""

    require_roles(
        current_user,
        ("team_lead", "manager", "hr", "admin", "super_admin"),
        "Only Team Lead, Manager, HR, and Admin can access attendance overview.",
        db=db,
        permission_code="attendance.view",
    )

    return get_attendance_overview(
        db=db,
        target_date=target_date or ist_today(),
        current_user=current_user,
    )


# ============================================================
# ADMIN / MANAGER: STALE ACTIVE SHIFTS (READ-ONLY)
# ============================================================

@router.get(
    "/admin/stale-shifts",
    response_model=StaleShiftsResponse,
    summary="Get Stale Active Attendance Shifts",
)
def admin_stale_active_shifts(
    threshold_hours: int = Query(
        default=12,
        ge=1,
        le=72,
    ),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Find authorized employees whose active shifts exceed the threshold."""

    require_roles(
        current_user,
        ("manager", "hr", "admin", "super_admin"),
        "Only Manager, HR, and Admin can view stale active shifts.",
        db=db,
        permission_code="attendance.view",
    )

    records = get_stale_active_shifts(
        db=db,
        threshold_hours=threshold_hours,
        current_user=current_user,
    )

    return {
        "data": records,
        "total_count": len(records),
    }


# ============================================================
# ADMIN / HR: AUTOMATIC STALE SHIFT CLOSURE
# ============================================================

@router.post(
    "/admin/auto-close",
    response_model=AutoCloseResponse,
    summary="Auto-Close Stale Active Shifts",
)
def admin_auto_close_stale_shifts(
    payload: Optional[AutoCloseRequest] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Explicitly auto-close stale active shifts exceeding configured threshold."""

    require_roles(
        current_user,
        ("hr", "admin", "super_admin"),
        "Only HR and Admin can auto-close stale attendance shifts.",
        db=db,
        permission_code="attendance.approve",
    )

    return auto_close_stale_attendance(
        db=db,
        performed_by=current_user.id,
        threshold_hours=payload.threshold_hours if payload else None,
        credit_hours=payload.credit_hours if payload else None,
    )


# ============================================================
# ADMIN / HR: CORRECT CHECKOUT
# ============================================================

@router.post(
    "/admin/{attendance_id}/correction",
    response_model=AttendanceActionResponse,
    summary="Correct Employee Checkout Time",
)
def admin_correct_checkout(
    attendance_id: str,
    payload: AttendanceCorrectionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Correct checkout time and save an audit record."""

    caller_role = require_roles(
        current_user,
        ("hr", "admin", "super_admin"),
        "Only HR and Admin can correct employee attendance.",
        db=db,
        permission_code="attendance.approve",
    )

    record = correct_attendance_checkout(
        db=db,
        attendance_id=attendance_id,
        checkout_time=payload.clock_out,
        reason=payload.reason,
        performed_by=current_user.id,
        caller_role=caller_role,
    )

    return {
        "message": "Attendance checkout corrected successfully.",
        "data": record,
    }


# ============================================================
# ADMIN / HR / AUTHORIZED VIEWERS: CORRECTION AUDIT HISTORY
# ============================================================

@router.get(
    "/admin/{attendance_id}/corrections",
    response_model=AttendanceCorrectionHistoryResponse,
    summary="Get Attendance Correction History",
)
def admin_attendance_correction_history(
    attendance_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get checkout correction audit history."""

    results = get_attendance_corrections(
        db=db,
        attendance_id=attendance_id,
        current_user=current_user,
    )

    return {
        "data": results,
        "total_count": len(results),
    }


# ============================================================
# SAME-DAY RE-CHECK-IN HR APPROVAL WORKFLOW
# ============================================================

@router.post(
    "/recheckin/request",
    response_model=RecheckinRequestResponse,
    summary="Request Same-Day Re-Check-In Approval",
)
def request_recheckin_endpoint(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Submit an HR approval request to re-check-in after checking out today."""
    return request_same_day_recheckin(db=db, user_id=current_user.id)


@router.get(
    "/recheckin/status",
    response_model=RecheckinStatusResponse,
    summary="Get Today's Re-Check-In Approval Status & Daily Totals",
)
def recheckin_status_endpoint(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return employee's re-check-in request status, check-in eligibility, and daily work/break totals."""
    return get_recheckin_status_for_user(db=db, user_id=current_user.id)


@router.get(
    "/hr/recheckin-requests",
    response_model=HrRecheckinListResponse,
    summary="List Employee Re-Check-In Approval Requests (HR / Admin)",
)
def hr_list_recheckin_requests(
    status_filter: Optional[str] = Query(default="all", alias="status"),
    target_date: Optional[date] = Query(default=None, alias="date"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List same-day re-check-in requests for HR and Admin review."""
    require_roles(
        current_user,
        ("hr", "admin", "super_admin"),
        "Only HR and Admin can view re-check-in approval requests.",
        db=db,
        permission_code="attendance.approve",
    )
    return list_hr_recheckin_requests(
        db=db,
        status_filter=status_filter,
        target_date=target_date,
    )


@router.post(
    "/hr/recheckin-requests/{request_id}/approve",
    response_model=RecheckinRequestResponse,
    summary="Approve Re-Check-In Request (HR / Admin)",
)
def hr_approve_recheckin_request(
    request_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Approve an employee's pending same-day re-check-in request."""
    require_roles(
        current_user,
        ("hr", "admin", "super_admin"),
        "Only HR and Admin can approve re-check-in requests.",
        db=db,
        permission_code="attendance.approve",
    )
    return review_recheckin_request(
        db=db,
        reviewer=current_user,
        request_id=request_id,
        approve=True,
    )


@router.post(
    "/hr/recheckin-requests/{request_id}/reject",
    response_model=RecheckinRequestResponse,
    summary="Reject Re-Check-In Request (HR / Admin)",
)
def hr_reject_recheckin_request(
    request_id: str,
    payload: RecheckinRejectRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Reject an employee's pending same-day re-check-in request with mandatory reason."""
    require_roles(
        current_user,
        ("hr", "admin", "super_admin"),
        "Only HR and Admin can reject re-check-in requests.",
        db=db,
        permission_code="attendance.approve",
    )
    return review_recheckin_request(
        db=db,
        reviewer=current_user,
        request_id=request_id,
        approve=False,
        rejection_reason=payload.rejection_reason,
    )
