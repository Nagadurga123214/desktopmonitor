"""Business logic for employee idle sessions, alerts, and approvals."""
import logging
import uuid
from datetime import datetime, timedelta, timezone
from fastapi import HTTPException
from sqlalchemy.orm import Session
from app.models import (
    AttendanceRecord,
    IdleApproval,
    IdleSession,
    MonitorSettings,
    SystemAlert,
    User,
)
logger = logging.getLogger(__name__)
IST = timezone(timedelta(hours=5, minutes=30))
def ist_now() -> datetime:
    """Return current IST as a naive datetime for MySQL DATETIME."""
    return datetime.now(IST).replace(tzinfo=None)
def _validate_employee(db: Session, user_id: str) -> User:
    user = (
        db.query(User)
        .filter(User.id == user_id)
        .with_for_update()
        .first()
    )
    if user is None:
        raise HTTPException(status_code=404, detail="Employee not found.")
    if user.account_status != "approved" or not user.is_active:
        raise HTTPException(
            status_code=403,
            detail="Employee account is not active.",
        )
    return user
def _active_shift(db: Session, user_id: str):
    return (
        db.query(AttendanceRecord)
        .filter(
            AttendanceRecord.user_id == user_id,
            AttendanceRecord.status == "working",
        )
        .order_by(AttendanceRecord.clock_in.desc())
        .first()
    )
def get_active_idle_session(db: Session, user_id: str):
    return (
        db.query(IdleSession)
        .filter(
            IdleSession.user_id == user_id,
            IdleSession.status == "active",
        )
        .order_by(IdleSession.created_at.desc())
        .first()
    )
def start_idle_session(db: Session, user_id: str, payload):
    try:
        employee = _validate_employee(db, user_id)
        shift = _active_shift(db, user_id)
        if shift is None:
            raise HTTPException(
                status_code=409,
                detail="Idle tracking requires an active working shift.",
            )
        existing = get_active_idle_session(db, user_id)
        if existing:
            return existing
        now = ist_now()
        # Client-reported idle time is untrusted.
        client_idle = max(0, int(payload.initial_idle_seconds))
        os_idle = max(0, int(payload.os_idle_seconds))
        # Never allow reconstructed idle time to precede clock-in.
        seconds_since_clock_in = max(
            0,
            int((now - shift.clock_in).total_seconds()),
        )
        initial_idle = min(client_idle, seconds_since_clock_in)
        actual_idle_start = now - timedelta(seconds=initial_idle)
        session = IdleSession(
            id=str(uuid.uuid4()),
            user_id=employee.id,
            attendance_id=shift.id,
            status="active",
            connectivity_state=payload.connectivity_state,
            idle_start=actual_idle_start,
            idle_end=None,
            first_observed_at=now,
            # Legacy schema column; no heartbeat request is sent.
            last_heartbeat_at=now,
            untrusted_initial_client_idle_seconds=client_idle,
            accumulated_idle_seconds=initial_idle,
            last_reported_os_idle_seconds=os_idle,
            unverified_gap_seconds=0,
            channel_progress={},
            client_metadata=payload.client_metadata or {},
            created_at=now,
            updated_at=now,
            active_flag=None,
        )
        db.add(session)
        db.commit()
        db.refresh(session)
        return session
    except Exception as exc:
        db.rollback()
        if isinstance(exc, HTTPException):
            raise
        logger.exception("Failed to start idle session")
        raise HTTPException(
            status_code=500,
            detail="Could not start idle session.",
        ) from exc
def _find_stage2_recipient(db: Session, employee: User):
    if employee.department:
        manager = (
            db.query(User)
            .filter(
                User.department == employee.department,
                User.role == "manager",
                User.is_active.is_(True),
                User.account_status == "approved",
                User.id != employee.id,
            )
            .first()
        )
        if manager:
            return manager, "primary"
    hr = (
        db.query(User)
        .filter(
            User.role == "hr",
            User.is_active.is_(True),
            User.account_status == "approved",
            User.id != employee.id,
        )
        .first()
    )
    if hr:
        return hr, "hr_fallback"
    admin = (
        db.query(User)
        .filter(
            User.role == "admin",
            User.is_active.is_(True),
            User.account_status == "approved",
            User.id != employee.id,
        )
        .first()
    )
    if admin:
        return admin, "admin_fallback"
    return None, None
def _create_alert(
    db: Session,
    session: IdleSession,
    employee: User,
    now: datetime,
    level: int,
    recipient: User,
    tier: str,
):
    existing = (
        db.query(SystemAlert)
        .filter(
            SystemAlert.idle_session_id == session.id,
            SystemAlert.level == level,
            SystemAlert.status.in_(("active", "acknowledged")),
        )
        .first()
    )
    if existing:
        return
    role = recipient.role
    channel = (
        role if role in ("employee", "manager", "hr", "admin") else "admin"
    )
    db.add(
        SystemAlert(
            id=str(uuid.uuid4()),
            idle_session_id=session.id,
            user_id=employee.id,
            level=level,
            escalation_channel=channel,
            recipient_id=recipient.id,
            recipient_role=role,
            recipient_tier=tier,
            status="active",
            delivery_status="pending",
            delivery_attempts=0,
            alert_metadata={},
            created_at=now,
            updated_at=now,
            live_flag=None,
        )
    )
def _process_alerts_and_approval(
    db: Session,
    session: IdleSession,
    employee: User,
    settings: MonitorSettings,
    idle_duration: int,
    now: datetime,
):
    stage1_seconds = max(1, settings.stage1_alert_minutes) * 60
    stage2_seconds = max(1, settings.stage2_alert_minutes) * 60
    approval_seconds = max(1, settings.idle_threshold_minutes) * 60
    if idle_duration >= stage1_seconds:
        _create_alert(
            db, session, employee, now, 1, employee, "primary"
        )
    if idle_duration >= stage2_seconds:
        recipient, tier = _find_stage2_recipient(db, employee)
        if recipient:
            _create_alert(
                db, session, employee, now, 3, recipient, tier
            )
    if settings.idle_approval_required and idle_duration >= approval_seconds:
        existing = (
            db.query(IdleApproval)
            .filter(IdleApproval.idle_session_id == session.id)
            .first()
        )
        if not existing:
            db.add(
                IdleApproval(
                    id=str(uuid.uuid4()),
                    idle_session_id=session.id,
                    user_id=employee.id,
                    attendance_id=session.attendance_id,
                    idle_start=session.idle_start,
                    idle_end=now,
                    idle_duration_seconds=idle_duration,
                    required_approver_role=settings.idle_approvers,
                    status="pending",
                    created_at=now,
                    updated_at=now,
                )
            )
def end_idle_session(db: Session, user_id: str, payload):
    try:
        employee = _validate_employee(db, user_id)
        # Lock the active session to prevent concurrent closure.
        session = (
            db.query(IdleSession)
            .filter(
                IdleSession.user_id == user_id,
                IdleSession.status == "active",
            )
            .order_by(IdleSession.created_at.desc())
            .with_for_update()
            .first()
        )
        if session is None:
            return None
        now = ist_now()
        # Calculate duration from the reconstructed idle start.
        # Do not trust the client-reported accumulated duration.
        duration = max(
            0,
            int((now - session.idle_start).total_seconds()),
        )
        session.idle_end = now
        session.status = "completed"
        session.accumulated_idle_seconds = duration
        session.last_reported_os_idle_seconds = max(
            0, int(payload.os_idle_seconds)
        )
        session.unverified_gap_seconds = max(
            0, int(payload.unverified_gap_seconds)
        )
        session.updated_at = now
        settings = (
            db.query(MonitorSettings)
            .filter(MonitorSettings.id == 1)
            .first()
        )
        if settings:
            _process_alerts_and_approval(
                db,
                session,
                employee,
                settings,
                duration,
                now,
            )
        db.commit()
        db.refresh(session)
        return session
    except Exception as exc:
        db.rollback()
        if isinstance(exc, HTTPException):
            raise
        logger.exception("Failed to end idle session")
        raise HTTPException(
            status_code=500,
            detail="Could not end idle session.",
        ) from exc
