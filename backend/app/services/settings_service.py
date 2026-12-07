"""Business logic for single-row monitoring settings initialization, retrieval, and audited updates."""

import logging
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import MonitorSettings, MonitorSettingsAudit
from app.security import verify_password

logger = logging.getLogger(__name__)

IST = timezone(timedelta(hours=5, minutes=30))
GLOBAL_SETTINGS_ID = 1

SETTINGS_FIELDS = (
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
    "blur_screenshots",
    "screenshot_retention_days",
    "screenshots_enabled",
)

DEFAULT_MONITOR_SETTINGS = {
    "screenshot_interval_minutes": 5,
    "idle_threshold_minutes": 5,
    "idle_approval_required": True,
    "idle_approvers": "both",
    "stage1_alert_minutes": 5,
    "stage2_alert_minutes": 15,
    "stage2_notify_employee": False,
    "stage2_cc_manager": True,
    "stage2_cc_hr": True,
    "stage2_cc_admin": True,
    "app_tracking_enabled": True,
    "blur_screenshots": False,
    "screenshot_retention_days": 30,
    "screenshots_enabled": True,
}


def _now() -> datetime:
    return datetime.now(IST).replace(tzinfo=None)


def _snapshot(settings: MonitorSettings) -> dict:
    return {field: getattr(settings, field) for field in SETTINGS_FIELDS}


def _create_default_settings_row(db: Session) -> MonitorSettings:
    """Safely initialize the singleton monitoring settings record (id=1)."""
    now = _now()
    row = MonitorSettings(
        id=GLOBAL_SETTINGS_ID,
        **DEFAULT_MONITOR_SETTINGS,
        updated_by=None,
        created_at=now,
        updated_at=now,
    )
    audit = MonitorSettingsAudit(
        id=str(uuid.uuid4()),
        changed_by=None,
        changed_by_email=None,
        action="monitor_settings_initialized",
        old_settings=None,
        new_settings=dict(DEFAULT_MONITOR_SETTINGS),
        changes_diff={
            field: {"old": None, "new": value}
            for field, value in DEFAULT_MONITOR_SETTINGS.items()
        },
        created_at=now,
    )
    try:
        db.add(row)
        db.add(audit)
        db.commit()
        db.refresh(row)
        return row
    except IntegrityError:
        db.rollback()
        existing = (
            db.query(MonitorSettings)
            .filter(MonitorSettings.id == GLOBAL_SETTINGS_ID)
            .first()
        )
        if existing is not None:
            return existing
        raise


def get_monitor_settings(db: Session) -> MonitorSettings:
    """Retrieve global monitoring settings, auto-initializing defaults if unseeded."""
    settings = (
        db.query(MonitorSettings)
        .filter(MonitorSettings.id == GLOBAL_SETTINGS_ID)
        .first()
    )

    if settings is None:
        try:
            settings = _create_default_settings_row(db)
        except Exception as exc:
            db.rollback()
            logger.exception("Failed to initialize default monitoring settings")
            raise HTTPException(
                status_code=500,
                detail="Could not initialize monitoring settings.",
            ) from exc

    return settings


def update_monitor_settings(
    db: Session,
    admin,
    payload,
) -> MonitorSettings:
    """Verify administrator password, then create (if missing) or update singleton settings with audit log."""
    if not verify_password(payload.current_password, admin.password_hash):
        raise HTTPException(
            status_code=400,
            detail="Incorrect administrator password.",
        )

    new_settings = payload.model_dump(exclude={"current_password"}, exclude_none=True)
    now = _now()

    try:
        settings = (
            db.query(MonitorSettings)
            .filter(MonitorSettings.id == GLOBAL_SETTINGS_ID)
            .with_for_update()
            .first()
        )

        if settings is None:
            init_values = {**DEFAULT_MONITOR_SETTINGS, **new_settings}
            # First-time initialization by Admin
            settings = MonitorSettings(
                id=GLOBAL_SETTINGS_ID,
                **init_values,
                updated_by=admin.id,
                created_at=now,
                updated_at=now,
            )
            audit = MonitorSettingsAudit(
                id=str(uuid.uuid4()),
                changed_by=admin.id,
                changed_by_email=admin.email,
                action="monitor_settings_created",
                old_settings=None,
                new_settings=init_values,
                changes_diff={
                    field: {"old": None, "new": init_values[field]}
                    for field in SETTINGS_FIELDS
                },
                created_at=now,
            )
            try:
                db.add(settings)
                db.add(audit)
                db.commit()
                db.refresh(settings)
                return settings
            except IntegrityError:
                # Concurrent initialization occurred; recover and apply update to singleton row
                db.rollback()
                settings = (
                    db.query(MonitorSettings)
                    .filter(MonitorSettings.id == GLOBAL_SETTINGS_ID)
                    .with_for_update()
                    .first()
                )
                if settings is None:
                    raise

        old_settings = _snapshot(settings)
        merged_new = {**old_settings, **new_settings}
        changes = {
            field: {
                "old": old_settings[field],
                "new": merged_new[field],
            }
            for field in SETTINGS_FIELDS
            if old_settings[field] != merged_new[field]
        }

        for field, value in new_settings.items():
            setattr(settings, field, value)

        settings.updated_by = admin.id
        settings.updated_at = now

        if changes:
            audit = MonitorSettingsAudit(
                id=str(uuid.uuid4()),
                changed_by=admin.id,
                changed_by_email=admin.email,
                action="monitor_settings_updated",
                old_settings=old_settings,
                new_settings=merged_new,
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

        logger.exception("Failed to create or update monitoring settings")

        raise HTTPException(
            status_code=500,
            detail="Could not save monitoring settings.",
        ) from exc
