
"""Business logic for Admin idle approval workflow."""

import logging
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import IdleApproval, User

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


def _validate_approver(approval: IdleApproval, admin: User) -> None:
    """Ensure the authenticated user is the required approver."""

    if admin.role != "admin":
        raise HTTPException(
            status_code=403,
            detail="Only administrators can review idle approvals.",
        )

    if approval.required_approver_role != admin.role:
        raise HTTPException(
            status_code=403,
            detail=(
                "Your role is not authorized to review this approval. "
                f"Required role: {approval.required_approver_role}."
            ),
        )


def list_idle_approvals(
    db: Session,
    status: str | None = "pending",
    limit: int = 50,
    offset: int = 0,
):
    """List idle approvals with employee information."""

    query = (
        db.query(IdleApproval, User)
        .join(User, IdleApproval.user_id == User.id)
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


def get_idle_approval(db: Session, approval_id: str):
    """Retrieve an individual idle approval."""

    approval, employee = _get_approval_with_employee(
        db,
        approval_id,
    )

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

        _validate_approver(approval, admin)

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
