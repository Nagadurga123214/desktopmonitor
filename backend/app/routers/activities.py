"""Authenticated application and website activity tracking API routes."""

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models import User
from app.schemas_activities import (
    AppUsageBatchRequest,
    AppUsageBatchResponse,
    AppUsageReportResponse,
)
from app.schemas_admin import AgentHeartbeatRequest
from app.services.activity_service import (
    get_app_usage_report,
    ingest_app_usage_batch,
)
from app.services.admin_ops_service import record_agent_heartbeat
from app.services.audit_service import extract_request_meta

router = APIRouter(
    prefix="/activities",
    tags=["Application & Website Usage"],
)


@router.post(
    "/batch",
    response_model=AppUsageBatchResponse,
    summary="Ingest App & Website Usage Batch",
)
def submit_usage_batch(
    payload: AppUsageBatchRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Persist foreground application & domain usage batches for the signed-in employee."""
    return ingest_app_usage_batch(db=db, current_user=current_user, items=payload.items)


@router.get(
    "/usage",
    response_model=AppUsageReportResponse,
    summary="Get Application & Website Usage Report",
)
def read_usage_report(
    employee_id: Optional[str] = Query(default=None),
    target_date: Optional[date] = Query(default=None, alias="date"),
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    category: Optional[str] = Query(default="all"),
    limit: int = Query(default=500, ge=1, le=2000),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Fetch RBAC-scoped app & website usage history and category summary."""
    return get_app_usage_report(
        db=db,
        current_user=current_user,
        employee_id=employee_id,
        target_date=target_date,
        start_date=start_date,
        end_date=end_date,
        category_filter=category,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/heartbeat",
    summary="Record Monitoring Agent or Extension Heartbeat",
)
def post_agent_heartbeat(
    payload: AgentHeartbeatRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Record live device/extension telemetry heartbeat and check revocation status."""
    ip_addr, _ = extract_request_meta(request)
    return record_agent_heartbeat(db, current_user, payload, ip_addr)
