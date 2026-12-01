
"""Monitoring settings API routes."""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db, require_role
from app.models import User
from app.schemas import UserRole
from app.schemas_settings import (
    MonitorSettingsOut,
    MonitorSettingsUpdate,
)
from app.services.settings_service import (
    get_monitor_settings,
    update_monitor_settings,
)

router = APIRouter(
    prefix="/settings",
    tags=["Monitoring Settings"],
)


@router.get("/monitor", response_model=MonitorSettingsOut)
def read_monitor_settings(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return get_monitor_settings(db)


@router.put("/monitor", response_model=MonitorSettingsOut)
def save_monitor_settings(
    payload: MonitorSettingsUpdate,
    db: Session = Depends(get_db),
    current_admin: User = Depends(require_role(UserRole.admin)),
):
    return update_monitor_settings(
        db=db,
        admin=current_admin,
        payload=payload,
    )
