
"""Business logic for monitoring settings."""

import logging
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import MonitorSettings, MonitorSettingsAudit
from app.security import verify_password

logger = logging.getLogger(__name__)

IST = timezone(timedelta(hours=5, minutes=30))


def _now():
    return datetime.now(IST).replace(tzinfo=None)


def get_monitor_settings(db: Session):
    """Retrieve the existing monitoring settings."""

    settings = (
        db.query(MonitorSettings)
        .filter(MonitorSettings.id == 1)
        .first()
    )

    if settings is None:
        raise HTTPException(
            status_code=404,
            detail="Monitoring settings record not found.",
        )

    return settings


def update_monitor_settings(
    db: Session,
    admin,
    payload,
):
    """Verify administrator password, update settings and audit changes."""

    try:
        settings = (
            db.query(MonitorSettings)
            .filter(MonitorSettings.id == 1)
            .with_for_update()
            .first()
        )

        if settings is None:
            raise HTTPException(
                status_code=404,
                detail="Monitoring settings record not found.",
            )

        if not verify_password(
            payload.current_password,
            admin.password_hash,
        ):
            raise HTTPException(
                status_code=400,
                detail="Incorrect administrator password.",
            )

        fields = [
            "screenshot_interval_minutes",
            "idle_threshold_minutes",
            "idle_approval_required",
            "idle_approvers",
            "stage1_alert_minutes",
            "stage2_alert_minutes",
            "stage2_notify_employee",
            "stage2_cc_manager",
            "stage2_cc_hr",
            "stage2_cc_admin",
            "app_tracking_enabled",
        ]

        old_settings = {
            field: getattr(settings, field)
            for field in fields
        }

        new_settings = payload.model_dump(
            exclude={"current_password"}
        )

        changes = {
            field: {
                "old": old_settings[field],
                "new": new_settings[field],
            }
            for field in fields
            if old_settings[field] != new_settings[field]
        }

        if not changes:
            raise HTTPException(
                status_code=400,
                detail="No monitoring settings changes were submitted.",
            )

        now = _now()

        for field, value in new_settings.items():
            setattr(settings, field, value)

        settings.updated_by = admin.id
        settings.updated_at = now

        audit = MonitorSettingsAudit(
            id=str(uuid.uuid4()),
            changed_by=admin.id,
            changed_by_email=admin.email,
            action="monitor_settings_updated",
            old_settings=old_settings,
            new_settings=new_settings,
            changes_diff=changes,
            created_at=now,
        )

        db.add(audit)
        db.commit()
        db.refresh(settings)

        return settings

    except Exception as exc:
        db.rollback()

        if isinstance(exc, HTTPException):
            raise

        logger.exception("Failed to update monitoring settings")

        raise HTTPException(
            status_code=500,
            detail="Could not update monitoring settings.",
        ) from exc
