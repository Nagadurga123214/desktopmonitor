
"""Business logic for Admin idle approval workflow."""

import logging
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.models import IdleApproval, MonitorSettings, User

logger = logging.getLogger(__name__)

IST = timezone(timedelta(hours=5, minutes=30))


def _now() -> datetime:
    """Return current IST as a naive datetime for MySQL DATETIME."""
    return datetime.now(IST).replace(tzinfo=None)


def _get_approval_with_employee(db: Session, approval_id: str):
    """Retrieve one approval and its employee."""

    result = (
        db.query(IdleApproval, User)
        .join(User, IdleApproval.user_id == User.id)
        .filter(IdleApproval.id == approval_id)
        .first()
    )

    if result is None:
        raise HTTPException(
            status_code=404,
            detail="Idle approval request not found.",
        )

    approval, employee = result
    return approval, employee


def _approval_response(approval: IdleApproval, employee: User) -> dict:
    """Build the approval response with employee details."""

    return {
        "id": approval.id,
        "idle_session_id": approval.idle_session_id,
        "user_id": approval.user_id,
        "attendance_id": approval.attendance_id,
        "idle_start": approval.idle_start,
        "idle_end": approval.idle_end,
        "idle_duration_seconds": approval.idle_duration_seconds,
        "required_approver_role": approval.required_approver_role,
        "status": approval.status,
        "reviewed_by": approval.reviewed_by,
        "reviewed_at": approval.reviewed_at,
        "justification": approval.justification,
        "created_at": approval.created_at,
        "updated_at": approval.updated_at,
        "employee": {
            "id": employee.id,
            "full_name": employee.full_name,
            "email": employee.email,
            "employee_code": employee.employee_code,
            "department": employee.department,
            "designation": employee.designation,
        },
    }


def _get_configured_idle_approvers(db: Session) -> str:
    """Return the active monitor_settings.idle_approvers policy."""
    ms = db.query(MonitorSettings).filter(MonitorSettings.id == 1).first()
    val = (ms.idle_approvers if ms and ms.idle_approvers else "both").strip().lower()
    return val or "both"


def _is_manager_authorized_for_employee(reviewer: User, employee: User) -> bool:
    """Verify a Manager only accesses employees in their department or direct reporting line."""
    if employee.id == reviewer.id:
        return False
    if employee.reporting_manager_id and employee.reporting_manager_id == reviewer.id:
        return True
    mgr_dept = (reviewer.department or "").strip().lower()
    emp_dept = (employee.department or "").strip().lower()
    return bool(mgr_dept and emp_dept and mgr_dept == emp_dept)


def _validate_policy_role(db: Session, reviewer: User) -> str:
    """Ensure caller role is allowed to access idle approvals under monitor_settings.idle_approvers."""
    role = (reviewer.role or "").strip().lower()
    policy = _get_configured_idle_approvers(db)

    if role in ("admin", "super_admin"):
        return policy
    if role == "manager":
        if policy not in ("manager", "both"):
            raise HTTPException(
                status_code=403,
                detail=f"Manager idle approval access is disabled by policy (idle_approvers={policy}).",
            )
        return policy
    if role == "hr":
        if policy not in ("hr", "both"):
            raise HTTPException(
                status_code=403,
                detail=f"HR idle approval access is disabled by policy (idle_approvers={policy}).",
            )
        return policy

    raise HTTPException(
        status_code=403,
        detail="You are not authorized to access idle approvals.",
    )


def _validate_approver(db: Session, approval: IdleApproval, reviewer: User, employee: User) -> None:
    """Ensure reviewer is authorized by policy, role, and department/team scope."""
    _validate_policy_role(db, reviewer)
    role = (reviewer.role or "").strip().lower()

    if role == "manager":
        if not _is_manager_authorized_for_employee(reviewer, employee):
            raise HTTPException(
                status_code=403,
                detail="Managers can only review idle approvals for their own team or department.",
            )


def list_idle_approvals(
    db: Session,
    status: str | None = "pending",
    limit: int = 50,
    offset: int = 0,
    reviewer: User | None = None,
):
    """List idle approvals scoped by monitor_settings.idle_approvers and caller role."""
    if reviewer is not None:
        _validate_policy_role(db, reviewer)

    query = (
        db.query(IdleApproval, User)
        .join(User, IdleApproval.user_id == User.id)
    )

    if reviewer is not None and (reviewer.role or "").strip().lower() == "manager":
        mgr_dept = (reviewer.department or "").strip().lower()
        if mgr_dept:
            query = query.filter(
                User.id != reviewer.id,
                or_(
                    func.lower(User.department) == mgr_dept,
                    User.reporting_manager_id == reviewer.id,
                ),
            )
        else:
            query = query.filter(
                User.id != reviewer.id,
                User.reporting_manager_id == reviewer.id,
            )

    if status is not None:
        query = query.filter(IdleApproval.status == status)

    total = query.count()

    results = (
        query.order_by(IdleApproval.created_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )

    data = [
        _approval_response(approval, employee)
        for approval, employee in results
    ]

    return {
        "message": "Idle approvals retrieved successfully.",
        "total": total,
        "data": data,
    }


def get_idle_approval(db: Session, approval_id: str, reviewer: User | None = None):
    """Retrieve an individual idle approval after policy & scope validation."""
    approval, employee = _get_approval_with_employee(
        db,
        approval_id,
    )
    if reviewer is not None:
        _validate_approver(db, approval, reviewer, employee)

    return {
        "message": "Idle approval retrieved successfully.",
        "data": _approval_response(approval, employee),
    }


def _review_idle_approval(
    db: Session,
    approval_id: str,
    admin: User,
    decision: str,
    justification: str | None = None,
):
    """Approve or reject a pending idle approval."""

    try:
        approval = (
            db.query(IdleApproval)
            .filter(IdleApproval.id == approval_id)
            .with_for_update()
            .first()
        )

        if approval is None:
            raise HTTPException(
                status_code=404,
                detail="Idle approval request not found.",
            )

        employee = db.query(User).filter(User.id == approval.user_id).first()
        if employee is None:
            raise HTTPException(
                status_code=404,
                detail="Employee for idle approval not found.",
            )

        _validate_approver(db, approval, admin, employee)

        if approval.status != "pending":
            raise HTTPException(
                status_code=409,
                detail=(
                    "This idle approval has already been reviewed. "
                    f"Current status: {approval.status}."
                ),
            )

        if decision == "rejected" and not (
            justification and justification.strip()
        ):
            raise HTTPException(
                status_code=422,
                detail="A justification is required when rejecting an approval.",
            )

        now = _now()

        approval.status = decision
        approval.reviewed_by = admin.id
        approval.reviewed_at = now
        approval.justification = (
            justification.strip()
            if justification and justification.strip()
            else None
        )
        approval.updated_at = now

        db.commit()
        db.refresh(approval)

        _, employee = _get_approval_with_employee(
            db,
            approval_id,
        )

        return {
            "message": (
                "Idle approval approved successfully."
                if decision == "approved"
                else "Idle approval rejected successfully."
            ),
            "data": _approval_response(approval, employee),
        }

    except Exception as exc:
        db.rollback()

        if isinstance(exc, HTTPException):
            raise

        logger.exception("Failed to review idle approval")
        raise HTTPException(
            status_code=500,
            detail="Could not process idle approval.",
        ) from exc


def approve_idle_approval(
    db: Session,
    approval_id: str,
    admin: User,
    justification: str | None = None,
):
    """Approve a pending idle approval."""

    return _review_idle_approval(
        db=db,
        approval_id=approval_id,
        admin=admin,
        decision="approved",
        justification=justification,
    )


def reject_idle_approval(
    db: Session,
    approval_id: str,
    admin: User,
    justification: str,
):
    """Reject a pending idle approval."""

    return _review_idle_approval(
        db=db,
        approval_id=approval_id,
        admin=admin,
        decision="rejected",
        justification=justification,
    )
