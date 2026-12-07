"""Authenticated employee idle tracking, alerts, and remediation API routes."""

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models import User
from app.schemas_idle import (
    AlertRemediationRequest,
    IdleSessionEndRequest,
    IdleSessionListResponse,
    IdleSessionResponse,
    IdleSessionStartRequest,
    RemediationFeedResponse,
    SystemAlertDetailResponse,
    SystemAlertListResponse,
)
from app.services.idle_service import (
    end_idle_session,
    get_active_idle_session,
    get_system_alert_detail,
    list_idle_sessions,
    list_recent_remediations,
    list_system_alerts,
    remediate_system_alert,
    start_idle_session,
)

router = APIRouter(
    prefix="/idle",
    tags=["Idle Tracking"],
)


@router.get(
    "/active",
    response_model=IdleSessionResponse,
)
def read_active_idle_session(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get the authenticated employee's active idle session."""
    session = get_active_idle_session(
        db=db,
        user_id=current_user.id,
    )
    return {
        "message": (
            "Active idle session retrieved."
            if session
            else "No active idle session."
        ),
        "data": session,
    }


@router.post(
    "/start",
    response_model=IdleSessionResponse,
)
def create_idle_session(
    payload: IdleSessionStartRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Start an idle session for the authenticated employee."""
    session = start_idle_session(
        db=db,
        user_id=current_user.id,
        payload=payload,
    )
    return {
        "message": "Idle session started successfully.",
        "data": session,
    }


@router.post(
    "/end",
    response_model=IdleSessionResponse,
)
def close_idle_session(
    payload: IdleSessionEndRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """End the authenticated employee's active idle session."""
    session = end_idle_session(
        db=db,
        user_id=current_user.id,
        payload=payload,
    )
    return {
        "message": (
            "Idle session completed successfully."
            if session
            else "No active idle session found."
        ),
        "data": session,
    }


@router.get(
    "/sessions",
    response_model=IdleSessionListResponse,
    summary="List Idle Sessions (RBAC Isolated)",
)
def get_idle_sessions(
    employee_id: Optional[str] = Query(default=None),
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List idle sessions for self or supervised/company personnel."""
    return list_idle_sessions(
        db=db,
        current_user=current_user,
        employee_id=employee_id,
        start_date=start_date,
        end_date=end_date,
        status_filter=status_filter,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/alerts",
    response_model=SystemAlertListResponse,
    summary="List System Idle Alerts",
)
def get_alerts(
    status_filter: str = Query(default="active_or_ack", alias="status"),
    channel: Optional[str] = Query(default=None),
    level: Optional[int] = Query(default=None),
    assigned_only: bool = Query(default=True),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List idle alerts visible to the signed-in user."""
    return list_system_alerts(
        db=db,
        current_user=current_user,
        status_filter=status_filter,
        channel=channel,
        level=level,
        assigned_only=assigned_only,
        limit=limit,
    )


@router.get(
    "/alerts/{alert_id}",
    response_model=SystemAlertDetailResponse,
    summary="Get System Alert Details",
)
def get_alert_detail(
    alert_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get a specific alert and its remediation history."""
    return get_system_alert_detail(db=db, current_user=current_user, alert_id=alert_id)


@router.post(
    "/alerts/{alert_id}/acknowledge",
    response_model=SystemAlertDetailResponse,
)
def acknowledge_alert_endpoint(
    alert_id: str,
    payload: AlertRemediationRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return remediate_system_alert(
        db=db,
        current_user=current_user,
        alert_id=alert_id,
        action="acknowledge",
        reason=payload.reason,
    )


@router.post(
    "/alerts/{alert_id}/resolve",
    response_model=SystemAlertDetailResponse,
)
def resolve_alert_endpoint(
    alert_id: str,
    payload: AlertRemediationRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return remediate_system_alert(
        db=db,
        current_user=current_user,
        alert_id=alert_id,
        action="resolve",
        reason=payload.reason,
    )


@router.post(
    "/alerts/{alert_id}/dismiss",
    response_model=SystemAlertDetailResponse,
)
def dismiss_alert_endpoint(
    alert_id: str,
    payload: AlertRemediationRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return remediate_system_alert(
        db=db,
        current_user=current_user,
        alert_id=alert_id,
        action="dismiss",
        reason=payload.reason,
    )


@router.get(
    "/remediations",
    response_model=RemediationFeedResponse,
    summary="List Recent Alert Remediations",
)
def get_remediation_feed(
    limit: int = Query(default=10, ge=1, le=50),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return list_recent_remediations(db=db, current_user=current_user, limit=limit)
