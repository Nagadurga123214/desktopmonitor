"""Unified MySQL audit logging helper for security, Admin, HR, and telemetry operations."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from fastapi import Request
from sqlalchemy.orm import Session

from app.models import AuditLog, User

logger = logging.getLogger(__name__)
IST = timezone(timedelta(hours=5, minutes=30))


def _now_ist() -> datetime:
    return datetime.now(IST).replace(tzinfo=None)


def extract_request_meta(request: Optional[Request]) -> tuple[Optional[str], Optional[str]]:
    if request is None:
        return None, None
    ip = None
    if request.client:
        ip = request.client.host
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        ip = forwarded.split(",")[0].strip()
    ua = request.headers.get("user-agent")
    return (ip[:64] if ip else None), (ua[:255] if ua else None)


def record_audit_log(
    db: Session,
    *,
    action: str,
    module: str,
    actor: Optional[User] = None,
    actor_email: Optional[str] = None,
    actor_role: Optional[str] = None,
    target_type: Optional[str] = None,
    target_id: Optional[str] = None,
    status: str = "success",
    ip_address: Optional[str] = None,
    user_agent: Optional[str] = None,
    details: Optional[str] = None,
    metadata: Optional[dict[str, Any]] = None,
    auto_commit: bool = False,
) -> Optional[AuditLog]:
    """Append an audit log entry safely without breaking primary transactional workflows."""
    try:
        entry = AuditLog(
            id=str(uuid.uuid4()),
            actor_id=actor.id if actor else None,
            actor_email=(actor.email if actor else actor_email),
            actor_role=(actor.role if actor else actor_role),
            action=action[:80],
            module=module[:50],
            target_type=(target_type[:50] if target_type else None),
            target_id=(str(target_id)[:64] if target_id else None),
            status=status[:20],
            ip_address=(ip_address[:64] if ip_address else None),
            user_agent=(user_agent[:255] if user_agent else None),
            details=details,
            metadata_json=metadata or {},
            created_at=_now_ist(),
        )
        db.add(entry)
        if auto_commit:
            db.commit()
        return entry
    except Exception:
        logger.warning("Failed to record audit log for action=%s module=%s", action, module, exc_info=True)
        if auto_commit:
            try:
                db.rollback()
            except Exception:
                pass
        return None
