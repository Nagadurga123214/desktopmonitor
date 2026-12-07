"""Business logic for authenticated screenshot uploads and RBAC-isolated queries."""

import logging
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from fastapi import HTTPException, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.deps import check_user_permission
from app.models import MonitorSettings, Screenshot, User
from app.services.policy_service import ensure_screenshots_enabled
from app.services.r2_service import (
    decode_and_validate_image,
    get_storage_status,
    read_screenshot_bytes,
    upload_screenshot_bytes,
)

logger = logging.getLogger(__name__)
IST = timezone(timedelta(hours=5, minutes=30))


def ist_now() -> datetime:
    """Return current IST as naive datetime for MySQL DATETIME columns."""
    return datetime.now(IST).replace(tzinfo=None)


def _normalize_ist(value: Optional[datetime]) -> datetime:
    if value is None:
        return ist_now()
    if value.tzinfo is None:
        return value.replace(microsecond=0)
    return value.astimezone(IST).replace(tzinfo=None, microsecond=0)


def _get_screenshot_interval_minutes(db: Session) -> int:
    settings = db.query(MonitorSettings).filter(MonitorSettings.id == 1).first()
    if settings and settings.screenshot_interval_minutes:
        return max(1, int(settings.screenshot_interval_minutes))
    return 5


def _serialize_screenshot(
    row: Screenshot,
    user_map: dict[str, User],
) -> dict:
    emp = user_map.get(row.employee_id)
    return {
        "id": row.id,
        "employee_id": row.employee_id,
        "employee_name": emp.full_name if emp else None,
        "employee_code": emp.employee_code if emp else None,
        "department": emp.department if emp else None,
        "file_path": row.file_path,
        "image_url": f"/screenshots/{row.id}/image",
        "captured_at": row.captured_at,
        "created_at": row.created_at,
    }


def upload_employee_screenshot(
    db: Session,
    current_user: User,
    image_base64: str,
    captured_at: Optional[datetime] = None,
    ip_address: Optional[str] = None,
    user_agent: Optional[str] = None,
) -> tuple[dict, bool, str]:
    """Validate policy & image, deduplicate, store image bytes, and save MySQL Screenshot row."""
    ensure_screenshots_enabled(
        db,
        current_user=current_user,
        ip_address=ip_address,
        user_agent=user_agent,
    )
    raw_bytes, ext, content_type = decode_and_validate_image(image_base64)
    cap_ist = _normalize_ist(captured_at)
    now = ist_now()

    # Prevent duplicate uploads on client retry within +-5s for same employee
    window_start = cap_ist - timedelta(seconds=5)
    window_end = cap_ist + timedelta(seconds=5)
    existing = (
        db.query(Screenshot)
        .filter(
            Screenshot.employee_id == current_user.id,
            Screenshot.captured_at >= window_start,
            Screenshot.captured_at <= window_end,
        )
        .first()
    )
    if existing is not None:
        provider = get_storage_status()["provider"]
        return _serialize_screenshot(existing, {current_user.id: current_user}), True, provider

    stamp = cap_ist.strftime("%Y%m%d_%H%M%S")
    filename = f"{stamp}_{uuid.uuid4().hex[:8]}.{ext}"
    stored_path, provider = upload_screenshot_bytes(
        employee_id=current_user.id,
        filename=filename,
        data=raw_bytes,
        content_type=content_type,
    )

    try:
        row = Screenshot(
            id=str(uuid.uuid4()),
            employee_id=current_user.id,
            file_path=stored_path,
            captured_at=cap_ist,
            created_at=now,
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        return _serialize_screenshot(row, {current_user.id: current_user}), False, provider
    except Exception as exc:
        db.rollback()
        logger.exception("Failed saving screenshot metadata to MySQL")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to save screenshot metadata.",
        ) from exc


def list_screenshots(
    db: Session,
    current_user: User,
    employee_id: Optional[str] = None,
    target_date: Optional[date] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    limit: int = 50,
    offset: int = 0,
) -> dict:
    """List screenshots with strict role-based & dynamic RBAC isolation, date filtering, and pagination."""
    role = (current_user.role or "").strip().lower()
    if role != "employee":
        check_user_permission(db, current_user, "screenshots.view")

    query = db.query(Screenshot)

    if role == "employee":
        if employee_id and employee_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Employees can only view their own screenshots.",
            )
        query = query.filter(Screenshot.employee_id == current_user.id)
    elif role == "team_lead":
        dept = (current_user.department or "").strip()
        if dept:
            allowed_ids = [
                u.id
                for u in db.query(User.id)
                .filter((User.department == dept) | (User.id == current_user.id))
                .all()
            ]
        else:
            allowed_ids = [current_user.id]

        if employee_id:
            if employee_id not in allowed_ids:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You can only view screenshots for employees in your department.",
                )
            query = query.filter(Screenshot.employee_id == employee_id)
        else:
            query = query.filter(Screenshot.employee_id.in_(allowed_ids or [current_user.id]))
    elif role == "manager":
        mgr_dept = (current_user.department or "").strip().lower()
        preds = [User.id == current_user.id, User.reporting_manager_id == current_user.id]
        if mgr_dept:
            preds.append(func.lower(User.department) == mgr_dept)
        allowed_ids = [uid for (uid,) in db.query(User.id).filter(or_(*preds)).all()]

        if employee_id:
            if employee_id not in allowed_ids:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Managers can only view screenshots for employees in their own department or direct reports.",
                )
            query = query.filter(Screenshot.employee_id == employee_id)
        else:
            query = query.filter(Screenshot.employee_id.in_(allowed_ids or [current_user.id]))
    elif role in ("hr", "admin", "super_admin"):
        if employee_id:
            query = query.filter(Screenshot.employee_id == employee_id)
    else:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to view screenshots.",
        )

    eff_start = start_date or target_date
    eff_end = end_date or target_date
    if eff_start:
        start_dt = datetime.combine(eff_start, datetime.min.time())
        query = query.filter(Screenshot.captured_at >= start_dt)
    if eff_end:
        end_dt = datetime.combine(eff_end + timedelta(days=1), datetime.min.time())
        query = query.filter(Screenshot.captured_at < end_dt)

    total_count = query.count()
    rows = (
        query.order_by(Screenshot.captured_at.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )

    user_ids = {r.employee_id for r in rows}
    users = (
        db.query(User).filter(User.id.in_(user_ids)).all()
        if user_ids
        else []
    )
    user_map = {u.id: u for u in users}

    return {
        "data": [_serialize_screenshot(r, user_map) for r in rows],
        "total_count": total_count,
        "limit": limit,
        "offset": offset,
        "screenshot_interval_minutes": _get_screenshot_interval_minutes(db),
    }


def fetch_screenshot_image_for_user(
    db: Session,
    current_user: User,
    screenshot_id: str,
) -> tuple[bytes, str]:
    """Verify RBAC permission and load raw screenshot bytes."""
    row = db.query(Screenshot).filter(Screenshot.id == screenshot_id).first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Screenshot not found.",
        )

    role = (current_user.role or "").strip().lower()
    if role != "employee":
        check_user_permission(db, current_user, "screenshots.view")

    if role == "employee":
        if row.employee_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You cannot access another employee's screenshot.",
            )
    elif role == "team_lead":
        owner = db.query(User).filter(User.id == row.employee_id).first()
        same_dept = (
            owner is not None
            and (owner.department or "").strip() != ""
            and owner.department == current_user.department
        )
        if row.employee_id != current_user.id and not same_dept:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You can only access screenshots within your department.",
            )
    elif role == "manager":
        if row.employee_id != current_user.id:
            owner = db.query(User).filter(User.id == row.employee_id).first()
            mgr_dept = (current_user.department or "").strip().lower()
            is_direct_report = owner is not None and owner.reporting_manager_id == current_user.id
            same_dept = (
                owner is not None
                and mgr_dept != ""
                and (owner.department or "").strip().lower() == mgr_dept
            )
            if not (is_direct_report or same_dept):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Managers can only access screenshots for their own department or direct reports.",
                )
    elif role not in ("hr", "admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to view screenshots.",
        )

    if role in ("team_lead", "manager", "hr", "admin", "super_admin") and row.employee_id != current_user.id:
        try:
            from app.models import ScreenshotAccessLog
            db.add(
                ScreenshotAccessLog(
                    id=str(uuid.uuid4()),
                    screenshot_id=row.id,
                    employee_id=row.employee_id,
                    accessed_by=current_user.id,
                    action="viewed",
                    reason="Protected image preview",
                    created_at=ist_now(),
                )
            )
            db.commit()
        except Exception:
            db.rollback()

    return read_screenshot_bytes(row.file_path)
