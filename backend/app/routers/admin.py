
"""Admin APIs for idle approval management."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.deps import get_db, require_role
from app.models import User
from app.schemas import UserRole
from app.schemas_approval import (
    IdleApprovalDetailOut,
    IdleApprovalListResponse,
    IdleApprovalResponse,
    IdleApprovalReviewRequest,
)
from app.services.approval_service import (
    approve_idle_approval,
    get_idle_approval,
    list_idle_approvals,
    reject_idle_approval,
)

router = APIRouter(
    prefix="/admin",
    tags=["Admin"],
)


admin_required = Depends(require_role(UserRole.admin))


@router.get(
    "/idle-approvals",
    response_model=IdleApprovalListResponse,
)
def read_idle_approvals(
    status: str | None = Query(default="pending"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_admin: User = admin_required,
):
    """List idle approval requests."""

    return list_idle_approvals(
        db=db,
        status=status,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/idle-approvals/{approval_id}",
    response_model=IdleApprovalResponse,
)
def read_idle_approval(
    approval_id: str,
    db: Session = Depends(get_db),
    current_admin: User = admin_required,
):
    """Get individual idle approval details."""

    return get_idle_approval(
        db=db,
        approval_id=approval_id,
    )


@router.post(
    "/idle-approvals/{approval_id}/approve",
    response_model=IdleApprovalResponse,
)
def approve_idle_request(
    approval_id: str,
    payload: IdleApprovalReviewRequest,
    db: Session = Depends(get_db),
    current_admin: User = admin_required,
):
    """Approve a pending idle request."""

    return approve_idle_approval(
        db=db,
        approval_id=approval_id,
        admin=current_admin,
        justification=payload.justification,
    )


@router.post(
    "/idle-approvals/{approval_id}/reject",
    response_model=IdleApprovalResponse,
)
def reject_idle_request(
    approval_id: str,
    payload: IdleApprovalReviewRequest,
    db: Session = Depends(get_db),
    current_admin: User = admin_required,
):
    """Reject a pending idle request."""

    return reject_idle_approval(
        db=db,
        approval_id=approval_id,
        admin=current_admin,
        justification=payload.justification,
    )
