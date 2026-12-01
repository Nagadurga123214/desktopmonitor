"""Authenticated employee, team, and admin attendance API routes."""

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models import User
from app.schemas_attendance import (
    AttendanceActionRequest,
    AttendanceActionResponse,
    AttendanceCorrectionHistoryResponse,
    AttendanceCorrectionRequest,
    AttendanceHistoryResponse,
    AttendanceRecordOut,
    AutoCloseRequest,
    AutoCloseResponse,
    DepartmentOverviewOut,
    StaleShiftsResponse,
    TeamAttendanceRecordsResponse,
    TeamAttendanceTodayResponse,
)
from app.services.attendance_service import (
    auto_close_stale_attendance,
    correct_attendance_checkout,
    get_attendance_corrections,
    get_attendance_history,
    get_attendance_overview,
    get_stale_active_shifts,
    get_team_attendance_records,
    get_team_attendance_today,
    get_today_attendance,
    ist_today,
    perform_attendance_action,
)


router = APIRouter(
    prefix="/attendance",
    tags=["Attendance"],
)


# ============================================================
# PERMISSION HELPERS
# ============================================================

def require_roles(current_user: User, allowed_roles: tuple[str, ...], message: str) -> str:
    """Verify current user's role is permitted and return normalized role."""
    role = (current_user.role or "").strip().lower()
    if role not in allowed_roles:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=message,
        )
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
    limit: int = Query(default=30, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get authenticated employee's attendance history."""

    records = get_attendance_history(
        db=db,
        user_id=current_user.id,
        limit=limit,
    )

    return {
        "data": records,
        "total_count": len(records),
    }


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
        ("team_lead", "manager", "hr", "admin"),
        "Only Team Lead, Manager, HR, and Admin can view team attendance.",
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
        ("team_lead", "manager", "hr", "admin"),
        "Only Team Lead, Manager, HR, and Admin can view team attendance records.",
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
        ("team_lead", "manager", "hr", "admin"),
        "Only Team Lead, Manager, HR, and Admin can access attendance overview.",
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
        ("manager", "hr", "admin"),
        "Only Manager, HR, and Admin can view stale active shifts.",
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
        ("hr", "admin"),
        "Only HR and Admin can auto-close stale attendance shifts.",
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
        ("hr", "admin"),
        "Only HR and Admin can correct employee attendance.",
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
