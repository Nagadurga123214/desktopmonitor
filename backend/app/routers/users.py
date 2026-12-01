
"""User registration and admin user-management routes."""

from datetime import datetime, timezone
from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.deps import get_db, require_role
from app.models import User
from app.schemas import (
    EmployeeRegistration,
    MessageResponse,
    ResetPasswordRequest,
    UserCreate,
    UserOut,
    UserRole,
    UserUpdate,
)
from app.security import hash_password


router = APIRouter(prefix="/users", tags=["Users"])


def current_db_time() -> datetime:
    """Return a UTC timestamp without timezone information for MySQL DATETIME."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def get_user_or_404(db: Session, user_id: UUID) -> User:
    user = db.query(User).filter(User.id == str(user_id)).first()

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    return user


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
    admin: User = Depends(require_role(UserRole.admin)),
):
    """Admin creates an already-approved account."""

    email = payload.email.strip().lower()
    employee_code = (
        payload.employee_code.strip()
        if payload.employee_code
        else None
    )

    check_duplicate_account(db, email, employee_code)

    user = User(
        employee_code=employee_code,
        full_name=payload.full_name.strip(),
        email=email,
        phone=payload.phone.strip() if payload.phone else None,
        avatar_url=payload.avatar_url,
        designation=(
            payload.designation.strip() if payload.designation else None
        ),
        department=(
            payload.department.strip() if payload.department else None
        ),
        role=payload.role.value,
        password_hash=hash_password(payload.temporary_password),
        must_change_password=True,
        account_status="approved",
        is_active=True,
        approved_by=admin.id,
        approved_at=current_db_time(),
    )

    db.add(user)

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


# ---------------------------------------------------------
# ADMIN: LIST USERS
# ---------------------------------------------------------

@router.get("", response_model=List[UserOut])
def list_users(
    search: Optional[str] = Query(default=None),
    account_status: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    admin: User = Depends(require_role(UserRole.admin)),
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
            )
        )

    if account_status:
        query = query.filter(User.account_status == account_status.lower())

    return query.order_by(User.created_at.desc()).all()


# ---------------------------------------------------------
# ADMIN: LIST PENDING REGISTRATIONS
# ---------------------------------------------------------

@router.get("/pending", response_model=List[UserOut])
def list_pending_users(
    db: Session = Depends(get_db),
    admin: User = Depends(require_role(UserRole.admin)),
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
    db: Session = Depends(get_db),
    admin: User = Depends(require_role(UserRole.admin)),
):
    """Approve a pending employee account."""

    user = get_user_or_404(db, user_id)

    if user.account_status != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only pending accounts can be approved.",
        )

    user.account_status = "approved"
    user.is_active = True
    user.approved_by = admin.id
    user.approved_at = current_db_time()

    db.commit()
    db.refresh(user)

    return user


# ---------------------------------------------------------
# ADMIN: REJECT EMPLOYEE
# ---------------------------------------------------------

@router.post("/{user_id}/reject", response_model=UserOut)
def reject_user(
    user_id: UUID,
    db: Session = Depends(get_db),
    admin: User = Depends(require_role(UserRole.admin)),
):
    """Reject a pending employee registration."""

    user = get_user_or_404(db, user_id)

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


# ---------------------------------------------------------
# ADMIN: GET USER DETAILS
# ---------------------------------------------------------

@router.get("/{user_id}", response_model=UserOut)
def get_user(
    user_id: UUID,
    db: Session = Depends(get_db),
    admin: User = Depends(require_role(UserRole.admin)),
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
    admin: User = Depends(require_role(UserRole.admin)),
):
    """Admin updates permitted employee fields."""

    user = get_user_or_404(db, user_id)

    updates = payload.model_dump(exclude_unset=True)

    for field, value in updates.items():

        if field == "role" and value is not None:
            setattr(user, field, value.value)

        elif field in ("phone", "designation", "department"):
            setattr(user, field, value.strip() or None if value else None)

        else:
            setattr(user, field, value)

    db.commit()
    db.refresh(user)

    return user


# ---------------------------------------------------------
# ADMIN: RESET USER PASSWORD
# ---------------------------------------------------------

@router.post("/{user_id}/reset-password", response_model=MessageResponse)
def reset_user_password(
    user_id: UUID,
    payload: ResetPasswordRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_role(UserRole.admin)),
):
    """Set a temporary password and require the user to change it."""

    user = get_user_or_404(db, user_id)

    user.password_hash = hash_password(payload.new_temporary_password)
    user.must_change_password = True

    db.commit()

    return MessageResponse(
        message="Temporary password reset successfully."
    )
