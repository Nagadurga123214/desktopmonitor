"""Business logic for employee idle sessions, alerts, and approvals."""
import logging
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Optional
from fastapi import HTTPException
from sqlalchemy.orm import Session
from app.models import (
    AttendanceRecord,
    IdleApproval,
    IdleSession,
    MonitorSettings,
    SystemAlert,
    SystemAlertRemediation,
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
            User.role.in_(["admin", "super_admin"]),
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


def list_idle_sessions(
    db: Session,
    current_user: User,
    employee_id: Optional[str] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    status_filter: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
) -> dict:
    """List idle sessions with RBAC data isolation and IST date filters."""
    role = (current_user.role or "").strip().lower()
    query = db.query(IdleSession)

    if role == "employee":
        if employee_id and employee_id != current_user.id:
            raise HTTPException(
                status_code=403,
                detail="Employees can only inspect their own idle sessions.",
            )
        query = query.filter(IdleSession.user_id == current_user.id)
    elif role in ("team_lead", "manager"):
        dept = (current_user.department or "").strip().lower()
        scope_q = db.query(User.id).filter(User.id == current_user.id)
        if dept or role == "manager":
            preds = [User.id == current_user.id]
            if dept:
                preds.append(func.lower(User.department) == dept)
            if role == "manager":
                preds.append(User.reporting_manager_id == current_user.id)
            scope_q = db.query(User.id).filter(or_(*preds))
        allowed_ids = [uid for (uid,) in scope_q.all()]

        if employee_id:
            if employee_id not in allowed_ids:
                raise HTTPException(
                    status_code=403,
                    detail="You can only inspect idle sessions for employees in your team or department.",
                )
            query = query.filter(IdleSession.user_id == employee_id)
        else:
            query = query.filter(IdleSession.user_id.in_(allowed_ids or [current_user.id]))
    elif role in ("hr", "admin", "super_admin"):
        if employee_id:
            query = query.filter(IdleSession.user_id == employee_id)
    else:
        raise HTTPException(
            status_code=403,
            detail="You do not have permission to view idle sessions.",
        )

    if status_filter and status_filter != "all":
        query = query.filter(IdleSession.status == status_filter)
    if start_date:
        query = query.filter(IdleSession.idle_start >= datetime.combine(start_date, datetime.min.time()))
    if end_date:
        query = query.filter(
            IdleSession.idle_start < datetime.combine(end_date + timedelta(days=1), datetime.min.time())
        )

    all_matching = query.order_by(IdleSession.idle_start.desc()).all()
    total_count = len(all_matching)
    total_idle_seconds = sum(int(s.accumulated_idle_seconds or 0) for s in all_matching)
    rows = all_matching[offset : offset + limit]

    user_ids = {r.user_id for r in rows}
    users = db.query(User).filter(User.id.in_(user_ids)).all() if user_ids else []
    user_map = {u.id: u for u in users}

    serialized = []
    for row in rows:
        emp = user_map.get(row.user_id)
        serialized.append(
            {
                "id": row.id,
                "user_id": row.user_id,
                "attendance_id": row.attendance_id,
                "status": row.status,
                "connectivity_state": row.connectivity_state,
                "idle_start": row.idle_start,
                "idle_end": row.idle_end,
                "first_observed_at": row.first_observed_at,
                "accumulated_idle_seconds": int(row.accumulated_idle_seconds or 0),
                "employee_name": emp.full_name if emp else None,
                "employee_code": emp.employee_code if emp else None,
                "department": emp.department if emp else None,
            }
        )

    return {
        "data": serialized,
        "total_count": total_count,
        "total_idle_seconds": total_idle_seconds,
    }


def _serialize_alert(alert: SystemAlert, user_map: dict[str, User], remediations: list | None = None) -> dict:
    subj = user_map.get(alert.user_id)
    rec = user_map.get(alert.recipient_id)
    return {
        "id": alert.id,
        "idle_session_id": alert.idle_session_id,
        "user_id": alert.user_id,
        "level": alert.level,
        "escalation_channel": alert.escalation_channel,
        "recipient_id": alert.recipient_id,
        "recipient_role": alert.recipient_role,
        "recipient_tier": alert.recipient_tier,
        "status": alert.status,
        "delivery_status": alert.delivery_status,
        "subject_name": subj.full_name if subj else "Workstation Node",
        "subject_department": (subj.department if subj and subj.department else "Operations"),
        "recipient_name": rec.full_name if rec else "Assigned Supervisor",
        "acknowledged_at": alert.acknowledged_at,
        "resolved_at": alert.resolved_at,
        "resolution_reason": alert.resolution_reason,
        "dismissed_at": alert.dismissed_at,
        "dismissal_reason": alert.dismissal_reason,
        "created_at": alert.created_at,
        "updated_at": alert.updated_at,
        "remediations": remediations or [],
    }


def list_system_alerts(
    db: Session,
    current_user: User,
    status_filter: str = "active_or_ack",
    channel: Optional[str] = None,
    level: Optional[int] = None,
    assigned_only: bool = True,
    limit: int = 50,
) -> dict:
    """List system alerts with role-based scope enforcement."""
    role = (current_user.role or "").strip().lower()
    query = db.query(SystemAlert)

    if assigned_only or role == "employee":
        if not assigned_only and role == "employee":
            raise HTTPException(
                status_code=403,
                detail="Employees can only view alerts assigned to them.",
            )
        query = query.filter(
            (SystemAlert.recipient_id == current_user.id) | (SystemAlert.user_id == current_user.id)
        )
    elif role in ("team_lead", "manager"):
        dept = (current_user.department or "").strip().lower()
        preds = [User.id == current_user.id]
        if dept:
            preds.append(func.lower(User.department) == dept)
        if role == "manager":
            preds.append(User.reporting_manager_id == current_user.id)
        dept_ids = [u.id for u in db.query(User.id).filter(or_(*preds)).all()]
        query = query.filter(
            (SystemAlert.recipient_id == current_user.id)
            | (SystemAlert.user_id.in_(dept_ids or [current_user.id]))
        )
    elif role not in ("hr", "admin", "super_admin"):
        raise HTTPException(status_code=403, detail="Not authorized to view alerts.")

    if status_filter == "active_or_ack":
        query = query.filter(SystemAlert.status.in_(("active", "acknowledged")))
    elif status_filter and status_filter != "all":
        query = query.filter(SystemAlert.status == status_filter)

    if channel:
        query = query.filter(SystemAlert.escalation_channel == channel)
    if level is not None:
        query = query.filter(SystemAlert.level == level)

    total_count = query.count()
    rows = query.order_by(SystemAlert.created_at.desc()).limit(limit).all()

    uid_set = {a.user_id for a in rows} | {a.recipient_id for a in rows}
    users = db.query(User).filter(User.id.in_(uid_set)).all() if uid_set else []
    user_map = {u.id: u for u in users}

    return {
        "data": [_serialize_alert(a, user_map) for a in rows],
        "total_count": total_count,
    }


def _check_alert_access(db: Session, current_user: User, alert: SystemAlert) -> None:
    role = (current_user.role or "").strip().lower()
    if role in ("admin", "super_admin", "hr"):
        return
    if alert.recipient_id == current_user.id or alert.user_id == current_user.id:
        return
    if role in ("team_lead", "manager"):
        subj = db.query(User).filter(User.id == alert.user_id).first()
        if subj and role == "manager" and subj.reporting_manager_id == current_user.id:
            return
        if (
            subj
            and subj.department
            and current_user.department
            and subj.department.strip().lower() == current_user.department.strip().lower()
        ):
            return
    raise HTTPException(status_code=403, detail="You do not have permission to access this alert.")


def get_system_alert_detail(db: Session, current_user: User, alert_id: str) -> dict:
    alert = db.query(SystemAlert).filter(SystemAlert.id == alert_id).first()
    if alert is None:
        raise HTTPException(status_code=404, detail="System alert not found.")
    _check_alert_access(db, current_user, alert)

    rems = (
        db.query(SystemAlertRemediation)
        .filter(SystemAlertRemediation.alert_id == alert.id)
        .order_by(SystemAlertRemediation.created_at.desc())
        .all()
    )
    uid_set = {alert.user_id, alert.recipient_id} | {r.remediated_by for r in rems}
    users = db.query(User).filter(User.id.in_(uid_set)).all() if uid_set else []
    user_map = {u.id: u for u in users}

    rem_out = [
        {
            "id": r.id,
            "alert_id": r.alert_id,
            "remediated_by": r.remediated_by,
            "remediator_name": user_map[r.remediated_by].full_name if r.remediated_by in user_map else "System Operator",
            "action": r.action,
            "previous_status": r.previous_status,
            "new_status": r.new_status,
            "reason": r.reason,
            "created_at": r.created_at,
        }
        for r in rems
    ]
    return {"data": _serialize_alert(alert, user_map, rem_out)}


def remediate_system_alert(
    db: Session,
    current_user: User,
    alert_id: str,
    action: str,
    reason: str,
) -> dict:
    """Acknowledge, resolve, or dismiss a system alert with immutable remediation log."""
    try:
        alert = (
            db.query(SystemAlert)
            .filter(SystemAlert.id == alert_id)
            .with_for_update()
            .first()
        )
        if alert is None:
            raise HTTPException(status_code=404, detail="System alert not found.")

        _check_alert_access(db, current_user, alert)

        role = (current_user.role or "").strip().lower()
        if action in ("resolve", "dismiss") and role == "employee":
            raise HTTPException(
                status_code=403,
                detail="Employees cannot resolve or dismiss alerts; acknowledge only.",
            )

        prev_status = alert.status
        now = ist_now()
        clean_reason = reason.strip()

        if action == "acknowledge":
            new_status = "acknowledged"
            alert.acknowledged_at = now
            alert.acknowledged_by = current_user.id
        elif action == "resolve":
            new_status = "resolved"
            alert.resolved_at = now
            alert.resolved_by = current_user.id
            alert.resolution_reason = clean_reason
        elif action == "dismiss":
            new_status = "dismissed"
            alert.dismissed_at = now
            alert.dismissed_by = current_user.id
            alert.dismissal_reason = clean_reason
        else:
            raise HTTPException(status_code=400, detail="Unsupported alert action.")

        alert.status = new_status
        alert.updated_at = now

        db.add(
            SystemAlertRemediation(
                id=str(uuid.uuid4()),
                alert_id=alert.id,
                remediated_by=current_user.id,
                action=action,
                previous_status=prev_status,
                new_status=new_status,
                reason=clean_reason,
                created_at=now,
            )
        )
        db.commit()
        return get_system_alert_detail(db, current_user, alert.id)
    except Exception as exc:
        db.rollback()
        if isinstance(exc, HTTPException):
            raise
        logger.exception("Alert remediation failed")
        raise HTTPException(status_code=500, detail="Failed to update alert.") from exc


def list_recent_remediations(db: Session, current_user: User, limit: int = 10) -> dict:
    role = (current_user.role or "").strip().lower()
    query = db.query(SystemAlertRemediation)
    if role == "employee":
        own_alert_ids = [
            a.id
            for a in db.query(SystemAlert.id)
            .filter((SystemAlert.user_id == current_user.id) | (SystemAlert.recipient_id == current_user.id))
            .all()
        ]
        query = query.filter(SystemAlertRemediation.alert_id.in_(own_alert_ids or ["__none__"]))
    elif role == "team_lead":
        dept = (current_user.department or "").strip()
        if dept:
            dept_ids = [u.id for u in db.query(User.id).filter(User.department == dept).all()]
            allowed_alert_ids = [
                a.id
                for a in db.query(SystemAlert.id)
                .filter(
                    (SystemAlert.recipient_id == current_user.id)
                    | (SystemAlert.user_id == current_user.id)
                    | (SystemAlert.user_id.in_(dept_ids or [current_user.id]))
                )
                .all()
            ]
        else:
            allowed_alert_ids = [
                a.id
                for a in db.query(SystemAlert.id)
                .filter((SystemAlert.recipient_id == current_user.id) | (SystemAlert.user_id == current_user.id))
                .all()
            ]
        query = query.filter(SystemAlertRemediation.alert_id.in_(allowed_alert_ids or ["__none__"]))
    elif role not in ("manager", "hr", "admin", "super_admin"):
        raise HTTPException(status_code=403, detail="Unauthorized.")

    rows = query.order_by(SystemAlertRemediation.created_at.desc()).limit(limit).all()
    uid_set = {r.remediated_by for r in rows}
    users = db.query(User).filter(User.id.in_(uid_set)).all() if uid_set else []
    user_map = {u.id: u for u in users}

    return {
        "data": [
            {
                "id": r.id,
                "alert_id": r.alert_id,
                "remediated_by": r.remediated_by,
                "remediator_name": user_map[r.remediated_by].full_name if r.remediated_by in user_map else "System Operator",
                "action": r.action,
                "previous_status": r.previous_status,
                "new_status": r.new_status,
                "reason": r.reason,
                "created_at": r.created_at,
            }
            for r in rows
        ]
    }
