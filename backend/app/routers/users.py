
"""User registration and admin user-management routes."""

from datetime import datetime, timedelta, timezone
import time
from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from sqlalchemy import and_, func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.deps import get_db, require_permission, require_role_and_permission
from app.models import AgentDevice, AttendanceRecord, AuditLog, Department, Shift, User
from app.schemas import (
    ApproveUserRequest,
    EmployeeRegistration,
    MessageResponse,
    ResetPasswordRequest,
    SuspendUserRequest,
    UserCreate,
    UserOut,
    UserRole,
    UserUpdate,
)
from app.security import hash_password
from app.services.audit_service import record_audit_log
from app.services.policy_service import validate_password_against_org_policy

IST = timezone(timedelta(hours=5, minutes=30))

router = APIRouter(prefix="/users", tags=["Users"])


def current_db_time() -> datetime:
    """Return an IST timestamp without tzinfo matching MySQL DATETIME columns."""
    return datetime.now(IST).replace(tzinfo=None)


def get_user_or_404(db: Session, user_id: UUID) -> User:
    user = db.query(User).filter(User.id == str(user_id)).first()

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    return user


def _enforce_admin_target_hierarchy(
    db: Session,
    *,
    actor: User,
    target: Optional[User] = None,
    requested_role: Optional[str] = None,
) -> None:
    """Enforce privilege separation: only Super Admin can create or manage Admin/Super Admin accounts."""
    actor_role = (actor.role or "").strip().lower()
    is_super = actor_role == UserRole.super_admin.value

    if requested_role is not None:
        req = requested_role.strip().lower()
        if req in (UserRole.admin.value, UserRole.super_admin.value) and not is_super:
            record_audit_log(
                db,
                actor=actor,
                action="privilege_escalation_blocked",
                module="rbac",
                target_type="user",
                target_id=target.id if target else None,
                status="denied",
                details=f"Admin '{actor.email}' attempted to assign privileged role '{req}'",
                auto_commit=True,
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only a Super Administrator can create or assign Administrator or Super Administrator roles.",
            )

    if target is not None:
        target_role = (target.role or "").strip().lower()
        if target_role == UserRole.super_admin.value and not is_super:
            record_audit_log(
                db,
                actor=actor,
                action="privilege_escalation_blocked",
                module="rbac",
                target_type="user",
                target_id=target.id,
                status="denied",
                details=f"Admin '{actor.email}' attempted unauthorized action on Super Admin '{target.email}'",
                auto_commit=True,
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Administrators cannot view-for-mutation, modify, suspend, disable, or reset credentials of a Super Administrator.",
            )
        if target_role == UserRole.admin.value and target.id != actor.id and not is_super:
            record_audit_log(
                db,
                actor=actor,
                action="privilege_escalation_blocked",
                module="rbac",
                target_type="user",
                target_id=target.id,
                status="denied",
                details=f"Admin '{actor.email}' attempted unauthorized management of Admin '{target.email}'",
                auto_commit=True,
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only a Super Administrator can modify, suspend, disable, or reset credentials of Administrator accounts.",
            )


def check_duplicate_account(
    db: Session,
    email: str,
    employee_code: Optional[str] = None,
) -> None:
    conditions = [func.lower(User.email) == email.lower()]

    if employee_code:
        conditions.append(
            func.lower(User.employee_code) == employee_code.lower()
        )

    existing = db.query(User).filter(or_(*conditions)).first()

    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email or employee code already exists.",
        )


# ---------------------------------------------------------
# PUBLIC EMPLOYEE REGISTRATION
# ---------------------------------------------------------

@router.post(
    "/register",
    response_model=UserOut,
    status_code=status.HTTP_201_CREATED,
)
def register_employee(
    payload: EmployeeRegistration,
    db: Session = Depends(get_db),
):
    """Register an employee. Admin approval is required before login."""

    email = payload.email.strip().lower()
    full_name = payload.full_name.strip()

    check_duplicate_account(db, email)
    validate_password_against_org_policy(db, payload.password)

    employee = User(
        employee_code=None,
        full_name=full_name,
        email=email,
        phone=payload.phone.strip() if payload.phone else None,
        designation=(
            payload.designation.strip() if payload.designation else None
        ),
        department=(
            payload.department.strip() if payload.department else None
        ),
        role=UserRole.employee.value,
        password_hash=hash_password(payload.password),
        must_change_password=True,
        account_status="pending",
        is_active=False,
    )

    db.add(employee)

    try:
        db.commit()
        db.refresh(employee)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    return employee


# ---------------------------------------------------------
# ADMIN: CREATE AN APPROVED USER
# ---------------------------------------------------------

@router.post(
    "",
    response_model=UserOut,
    status_code=status.HTTP_201_CREATED,
)
def create_user(
    payload: UserCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_permission("employees.create")),
):
    """Admin creates an already-approved account."""

    _enforce_admin_target_hierarchy(
        db,
        actor=admin,
        requested_role=payload.role.value,
    )
    validate_password_against_org_policy(db, payload.temporary_password)

    email = payload.email.strip().lower()
    employee_code = (
        payload.employee_code.strip()
        if payload.employee_code
        else None
    )

    check_duplicate_account(db, email, employee_code)

    dept_name = payload.department.strip() if payload.department else None
    dept_id = payload.department_id
    if dept_id:
        d_row = db.query(Department).filter(Department.id == dept_id).first()
        if d_row:
            dept_name = d_row.name
    elif dept_name:
        d_row = db.query(Department).filter(func.lower(Department.name) == dept_name.lower()).first()
        if d_row:
            dept_id = d_row.id

    shift_id = payload.shift_id
    if not shift_id:
        def_shift = db.query(Shift).filter(Shift.is_default.is_(True)).first()
        if def_shift:
            shift_id = def_shift.id

    user = User(
        employee_code=employee_code,
        full_name=payload.full_name.strip(),
        email=email,
        phone=payload.phone.strip() if payload.phone else None,
        avatar_url=payload.avatar_url,
        designation=(
            payload.designation.strip() if payload.designation else None
        ),
        department=dept_name,
        department_id=dept_id,
        team_id=payload.team_id,
        reporting_manager_id=payload.reporting_manager_id,
        hr_id=payload.hr_id,
        team_lead_id=payload.team_lead_id,
        shift_id=shift_id,
        employment_status=(payload.employment_status or "full_time").strip(),
        role=payload.role.value,
        password_hash=hash_password(payload.temporary_password),
        must_change_password=True,
        account_status="approved",
        is_active=True,
        approved_by=admin.id,
        approved_at=current_db_time(),
    )

    db.add(user)
    record_audit_log(
        db,
        actor=admin,
        action="user_created",
        module="employees",
        target_type="user",
        target_id=user.id,
        details=f"Created employee {user.email} (role={user.role})",
    )

    try:
        db.commit()
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Account already exists.",
        )

    return user


def _ensure_unique_employee_code(
    db: Session,
    employee_code: Optional[str],
    exclude_user_id: Optional[str] = None,
) -> None:
    if not employee_code:
        return
    query = db.query(User).filter(
        func.lower(User.employee_code) == employee_code.lower()
    )
    if exclude_user_id:
        query = query.filter(User.id != exclude_user_id)
    if query.first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this employee code already exists.",
        )


def _to_ist_naive(value: Optional[datetime]) -> Optional[datetime]:
    if value is None:
        return None
    if value.tzinfo is None:
        return value
    return value.astimezone(IST).replace(tzinfo=None)


def _close_open_shifts(
    db: Session,
    user_id: str,
    now: datetime,
    close_type: str,
) -> None:
    open_shifts = (
        db.query(AttendanceRecord)
        .filter(
            AttendanceRecord.user_id == user_id,
            AttendanceRecord.status.in_(["working", "on_break"]),
        )
        .all()
    )
    for shift in open_shifts:
        total_break = int(shift.total_break_seconds or 0)
        breaks = list(shift.breaks or [])
        if shift.status == "on_break" and shift.current_break_start:
            break_dur = max(0, int((now - shift.current_break_start).total_seconds()))
            total_break += break_dur
            start_iso = shift.current_break_start.replace(tzinfo=IST).isoformat()
            end_iso = now.replace(tzinfo=IST).isoformat()
            breaks.append(
                {
                    "break_number": len(breaks) + 1,
                    "start": start_iso,
                    "end": end_iso,
                    "start_time": start_iso,
                    "end_time": end_iso,
                    "duration_seconds": break_dur,
                }
            )
            shift.breaks = breaks
            shift.total_break_seconds = total_break

        elapsed = max(0, int((now - shift.clock_in).total_seconds()))
        shift.total_work_seconds = max(0, elapsed - total_break)
        shift.clock_out = now
        shift.current_break_start = None
        shift.status = "completed"
        shift.auto_closed = True
        shift.close_type = close_type
        shift.updated_at = now


# ---------------------------------------------------------
# ADMIN: LIST USERS
# ---------------------------------------------------------

@router.get("", response_model=List[UserOut])
def list_users(
    search: Optional[str] = Query(default=None),
    account_status: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    admin: User = Depends(require_role_and_permission(UserRole.admin, permission_code="employees.view")),
):
    """List users with optional search and account-status filters."""

    query = db.query(User)

    if search and search.strip():
        pattern = f"%{search.strip()}%"
        query = query.filter(
            or_(
                User.full_name.ilike(pattern),
                User.email.ilike(pattern),
                User.employee_code.ilike(pattern),
                User.department.ilike(pattern),
                User.designation.ilike(pattern),
                User.role.ilike(pattern),
            )
        )

    if account_status and account_status.strip():
        normalized_status = account_status.strip().lower()
        if normalized_status in ("active", "approved"):
            query = query.filter(
                User.account_status == "approved",
                User.is_active.is_(True),
            )
        elif normalized_status == "disabled":
            query = query.filter(
                or_(
                    User.account_status.in_(["disabled", "rejected"]),
                    and_(User.account_status == "approved", User.is_active.is_(False)),
                )
            )
        elif normalized_status != "all":
            query = query.filter(User.account_status == normalized_status)

    return query.order_by(User.created_at.desc()).all()


# ---------------------------------------------------------
# ADMIN: LIST PENDING REGISTRATIONS
# ---------------------------------------------------------

@router.get("/pending", response_model=List[UserOut])
def list_pending_users(
    db: Session = Depends(get_db),
    admin: User = Depends(require_role_and_permission(UserRole.admin, permission_code="employees.view")),
):
    """List employees waiting for admin approval."""

    return (
        db.query(User)
        .filter(User.account_status == "pending")
        .order_by(User.created_at.asc())
        .all()
    )


# ---------------------------------------------------------
# ADMIN: APPROVE EMPLOYEE
# ---------------------------------------------------------

@router.post("/{user_id}/approve", response_model=UserOut)
def approve_user(
    user_id: UUID,
    payload: Optional[ApproveUserRequest] = Body(default=None),
    db: Session = Depends(get_db),
    admin: User = Depends(require_role_and_permission(UserRole.admin, permission_code="employees.edit")),
):
    """Approve a pending or disabled account and assign role/placement."""

    user = get_user_or_404(db, user_id)

    _enforce_admin_target_hierarchy(
        db,
        actor=admin,
        target=user,
        requested_role=payload.role.value if payload is not None and payload.role is not None else None,
    )

    if user.account_status == "suspended":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Suspended accounts must be reinstated instead of approved.",
        )

    if user.account_status == "approved" and user.is_active:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Account is already active.",
        )

    if payload is not None:
        if payload.role is not None:
            if user.id == admin.id and payload.role.value != user.role:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Administrators cannot change their own role.",
                )
            user.role = payload.role.value
        if payload.designation is not None:
            user.designation = payload.designation
        if payload.department is not None:
            user.department = payload.department
        if payload.employee_code is not None:
            _ensure_unique_employee_code(db, payload.employee_code, user.id)
            user.employee_code = payload.employee_code

    user.account_status = "approved"
    user.is_active = True
    user.approved_by = admin.id
    user.approved_at = current_db_time()
    user.suspended_at = None
    user.suspended_until = None
    user.suspension_reason = None
    user.suspended_by = None

    if user.department and not user.department_id:
        d_row = db.query(Department).filter(func.lower(Department.name) == user.department.strip().lower()).first()
        if d_row:
            user.department_id = d_row.id

    record_audit_log(
        db,
        actor=admin,
        action="user_approved",
        module="employees",
        target_type="user",
        target_id=user.id,
        details=f"Approved user {user.email} (role={user.role})",
    )

    try:
        db.commit()
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this employee code already exists.",
        )

    return user


# ---------------------------------------------------------
# ADMIN: REJECT / DISABLE EMPLOYEE
# ---------------------------------------------------------

@router.post("/{user_id}/reject", response_model=UserOut)
def reject_user(
    user_id: UUID,
    db: Session = Depends(get_db),
    admin: User = Depends(require_permission("employees.delete")),
):
    """Reject a pending employee registration."""

    user = get_user_or_404(db, user_id)

    if user.id == admin.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot reject or disable your own account.",
        )

    _enforce_admin_target_hierarchy(db, actor=admin, target=user)

    if user.account_status != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only pending accounts can be rejected.",
        )

    user.account_status = "rejected"
    user.is_active = False

    db.commit()
    db.refresh(user)

    return user


@router.post("/{user_id}/disable", response_model=UserOut)
def disable_user(
    user_id: UUID,
    db: Session = Depends(get_db),
    admin: User = Depends(require_permission("employees.delete")),
):
    """Reject a pending registration or disable an active account."""

    user = get_user_or_404(db, user_id)

    if user.id == admin.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot disable your own administrator account.",
        )

    _enforce_admin_target_hierarchy(db, actor=admin, target=user)

    now = current_db_time()
    revoked_at_ms = int(time.time() * 1000)
    _close_open_shifts(db, user.id, now, close_type="disabled")

    for dev in db.query(AgentDevice).filter(AgentDevice.user_id == user.id, AgentDevice.is_revoked.is_(False)).all():
        meta = dict(dev.metadata_json) if isinstance(dev.metadata_json, dict) else {}
        meta["revoked_by_suspension"] = True
        dev.is_revoked = True
        dev.status = "revoked"
        dev.metadata_json = meta
        dev.updated_at = now

    user.account_status = "disabled"
    user.is_active = False
    user.suspended_at = None
    user.suspended_until = None
    user.suspension_reason = None
    user.suspended_by = None

    record_audit_log(
        db,
        actor=admin,
        action="user_disabled",
        module="employees",
        target_type="user",
        target_id=user.id,
        details=f"Disabled account {user.email}",
        metadata={"revoked_at_ms": revoked_at_ms},
    )

    db.commit()
    db.refresh(user)

    return user


# ---------------------------------------------------------
# ADMIN: SUSPEND / REINSTATE EMPLOYEE
# ---------------------------------------------------------

@router.post("/{user_id}/suspend", response_model=UserOut)
def suspend_user(
    user_id: UUID,
    payload: SuspendUserRequest = Body(default_factory=SuspendUserRequest),
    db: Session = Depends(get_db),
    admin: User = Depends(require_permission("employees.delete")),
):
    """Suspend an approved user account, close open shifts, and revoke active sessions/devices."""

    user = get_user_or_404(db, user_id)

    if user.id == admin.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot suspend your own administrator account.",
        )

    _enforce_admin_target_hierarchy(db, actor=admin, target=user)

    if user.account_status != "approved" or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only active accounts can be suspended.",
        )

    reason_clean = (payload.reason or "").strip()
    if len(reason_clean) < 3:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Suspension reason is required (minimum 3 characters).",
        )

    now = current_db_time()
    clean_until = _to_ist_naive(payload.until)
    if clean_until is not None and clean_until <= now:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Suspension end time must be in the future.",
        )

    revoked_at_ms = int(time.time() * 1000)
    _close_open_shifts(db, user.id, now, close_type="suspended")

    for dev in db.query(AgentDevice).filter(AgentDevice.user_id == user.id, AgentDevice.is_revoked.is_(False)).all():
        meta = dict(dev.metadata_json) if isinstance(dev.metadata_json, dict) else {}
        meta["revoked_by_suspension"] = True
        dev.is_revoked = True
        dev.status = "revoked"
        dev.metadata_json = meta
        dev.updated_at = now

    user.account_status = "suspended"
    user.is_active = False
    user.suspended_at = now
    user.suspended_until = clean_until
    user.suspension_reason = reason_clean
    user.suspended_by = admin.id

    record_audit_log(
        db,
        actor=admin,
        action="user_suspended",
        module="employees",
        target_type="user",
        target_id=user.id,
        details=f"Suspended user {user.email}: {reason_clean}",
        metadata={
            "revoked_at_ms": revoked_at_ms,
            "reason": reason_clean,
            "until": clean_until.isoformat() if clean_until else None,
        },
    )

    db.commit()
    db.refresh(user)

    return user


@router.post("/{user_id}/reinstate", response_model=UserOut)
def reinstate_user(
    user_id: UUID,
    db: Session = Depends(get_db),
    admin: User = Depends(require_permission("employees.delete")),
):
    """Reinstate a suspended user account with existing role and placement."""

    user = get_user_or_404(db, user_id)

    _enforce_admin_target_hierarchy(db, actor=admin, target=user)

    if user.account_status != "suspended":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only suspended accounts can be reinstated.",
        )

    now = current_db_time()
    user.account_status = "approved"
    user.is_active = True
    user.suspended_at = None
    user.suspended_until = None
    user.suspension_reason = None
    user.suspended_by = None

    for dev in db.query(AgentDevice).filter(AgentDevice.user_id == user.id, AgentDevice.is_revoked.is_(True)).all():
        meta = dict(dev.metadata_json) if isinstance(dev.metadata_json, dict) else {}
        if meta.pop("revoked_by_suspension", False):
            dev.is_revoked = False
            dev.status = "offline"
            dev.metadata_json = meta
            dev.updated_at = now

    record_audit_log(
        db,
        actor=admin,
        action="user_reinstated",
        module="employees",
        target_type="user",
        target_id=user.id,
        details=f"Reinstated suspended user {user.email}",
    )

    db.commit()
    db.refresh(user)

    return user


# ---------------------------------------------------------
# ADMIN: GET USER DETAILS
# ---------------------------------------------------------

@router.get("/{user_id}", response_model=UserOut)
def get_user(
    user_id: UUID,
    db: Session = Depends(get_db),
    admin: User = Depends(require_role_and_permission(UserRole.admin, permission_code="employees.view")),
):
    return get_user_or_404(db, user_id)


# ---------------------------------------------------------
# ADMIN: UPDATE USER
# ---------------------------------------------------------

@router.patch("/{user_id}", response_model=UserOut)
def update_user(
    user_id: UUID,
    payload: UserUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_role_and_permission(UserRole.admin, permission_code="employees.edit")),
):
    """Admin updates permitted employee fields."""

    user = get_user_or_404(db, user_id)

    updates = payload.model_dump(exclude_unset=True)

    _enforce_admin_target_hierarchy(
        db,
        actor=admin,
        target=user,
        requested_role=updates["role"].value if "role" in updates and updates["role"] is not None else None,
    )

    if user.id == admin.id:
        if "role" in updates and updates["role"] is not None and updates["role"].value != user.role:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Administrators cannot change their own admin role.",
            )
        if updates.get("is_active") is False:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You cannot deactivate your own administrator account.",
            )

    if "employee_code" in updates and updates["employee_code"]:
        _ensure_unique_employee_code(db, updates["employee_code"], user.id)

    for field, value in updates.items():

        if field == "role" and value is not None:
            setattr(user, field, value.value)

        elif field in ("phone", "designation", "department", "employment_status"):
            setattr(user, field, value.strip() or None if value else None)

        else:
            setattr(user, field, value)

    if "department_id" in updates and updates["department_id"]:
        d_row = db.query(Department).filter(Department.id == updates["department_id"]).first()
        if d_row:
            user.department = d_row.name
    elif "department" in updates and updates["department"]:
        d_row = db.query(Department).filter(func.lower(Department.name) == updates["department"].strip().lower()).first()
        if d_row:
            user.department_id = d_row.id

    record_audit_log(
        db,
        actor=admin,
        action="user_updated",
        module="employees",
        target_type="user",
        target_id=user.id,
        details=f"Updated user {user.email} ({', '.join(sorted(updates.keys()))})",
    )

    try:
        db.commit()
        db.refresh(user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this employee code already exists.",
        )

    return user


# ---------------------------------------------------------
# ADMIN: RESET USER PASSWORD
# ---------------------------------------------------------

@router.post("/{user_id}/reset-password", response_model=MessageResponse)
def reset_user_password(
    user_id: UUID,
    payload: ResetPasswordRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_role_and_permission(UserRole.admin, permission_code="employees.edit")),
):
    """Set a temporary password and require the user to change it."""

    user = get_user_or_404(db, user_id)

    _enforce_admin_target_hierarchy(db, actor=admin, target=user)
    validate_password_against_org_policy(db, payload.new_temporary_password)

    user.password_hash = hash_password(payload.new_temporary_password)
    user.must_change_password = True

    record_audit_log(
        db,
        actor=admin,
        action="user_password_reset",
        module="employees",
        target_type="user",
        target_id=user.id,
        details=f"Admin reset temporary password for {user.email}",
    )

    db.commit()

    return MessageResponse(
        message="Temporary password reset successfully."
    )
