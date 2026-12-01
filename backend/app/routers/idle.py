"""Authenticated employee idle tracking API routes."""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from app.deps import get_current_user, get_db
from app.models import User
from app.schemas_idle import (
    IdleSessionEndRequest,
    IdleSessionResponse,
    IdleSessionStartRequest,
)
from app.services.idle_service import (
    end_idle_session,
    get_active_idle_session,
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
