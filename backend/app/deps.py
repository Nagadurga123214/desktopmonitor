
"""Reusable FastAPI dependencies for database sessions, authentication, and role checks."""

from datetime import timedelta, timezone
import time
from typing import Callable, Generator
from uuid import UUID

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.migrations_admin import DEFAULT_ROLE_PERMISSION_MAP, PERMISSION_CATALOG
from app.models import AuditLog, Permission, Role, RolePermission, User
from app.schemas import UserRole
from app.security import decode_access_token
from app.services.policy_service import get_org_policy_row

IST = timezone(timedelta(hours=5, minutes=30))
ADMIN_ROLES = {UserRole.admin.value, UserRole.super_admin.value}


def is_super_admin_role(role: str | None) -> bool:
    return (role or "").strip().lower() == UserRole.super_admin.value


def is_admin_or_super_admin(role: str | None) -> bool:
    return (role or "").strip().lower() in ADMIN_ROLES


# Bearer token authentication for FastAPI Swagger documentation.
bearer_scheme = HTTPBearer(auto_error=True)


def get_db() -> Generator[Session, None, None]:
    """Provide a database session for one request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    """Validate JWT and return the corresponding approved, active user."""

    unauthorized_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or expired authentication token.",
        headers={"WWW-Authenticate": "Bearer"},
    )

    token = credentials.credentials

    try:
        payload = decode_access_token(token)

        # Validate JWT subject as a UUID, not an integer.
        user_id = str(UUID(payload["sub"]))

    except (JWTError, ValueError, KeyError, TypeError):
        raise unauthorized_error

    # Find user using the UUID stored in MySQL CHAR(36).
    user = db.query(User).filter(User.id == user_id).first()

    if user is None:
        raise unauthorized_error

    if user.account_status == "suspended":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account is suspended. Please contact an administrator.",
        )

    # Only approved accounts can access protected APIs.
    if user.account_status != "approved":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account is not approved. Please contact an administrator.",
        )

    # Inactive or suspended accounts cannot access protected APIs.
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account is inactive or suspended. Please contact an administrator.",
        )

    # Reject tokens issued prior to the latest account suspension or disablement
    try:
        revocation = (
            db.query(AuditLog)
            .filter(
                AuditLog.target_id == user.id,
                AuditLog.action.in_(["user_suspended", "user_disabled"]),
            )
            .order_by(AuditLog.created_at.desc())
            .first()
        )
    except OperationalError as exc:
        if "no such table" in str(exc).lower():
            revocation = None
        else:
            raise
    if revocation is not None:
        meta = revocation.metadata_json if isinstance(revocation.metadata_json, dict) else {}
        revoked_at_ms = meta.get("revoked_at_ms")
        if revoked_at_ms is None and revocation.created_at is not None:
            revoked_at_ms = int(revocation.created_at.replace(tzinfo=IST).timestamp() * 1000)

        tok_iat_ms = payload.get("iat_ms")
        if tok_iat_ms is None and payload.get("iat") is not None:
            tok_iat_ms = int(float(payload["iat"]) * 1000)

        if revoked_at_ms is not None and (tok_iat_ms is None or int(tok_iat_ms) <= int(revoked_at_ms)):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Your session has been revoked due to account suspension. Please sign in again.",
                headers={"WWW-Authenticate": "Bearer"},
            )

    # Enforce configured organization session_timeout_minutes dynamically
    org_policy = get_org_policy_row(db)
    if org_policy and org_policy.session_timeout_minutes and int(org_policy.session_timeout_minutes) >= 15:
        tok_iat_ms = payload.get("iat_ms")
        if tok_iat_ms is None and payload.get("iat") is not None:
            tok_iat_ms = int(float(payload["iat"]) * 1000)
        if tok_iat_ms is not None:
            max_age_ms = int(org_policy.session_timeout_minutes) * 60 * 1000
            if int(time.time() * 1000) - int(tok_iat_ms) > max_age_ms:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Session expired per organization timeout policy. Please sign in again.",
                    headers={"WWW-Authenticate": "Bearer"},
                )

    return user


def require_role(*allowed_roles: UserRole) -> Callable[[User], User]:
    """Restrict API access to the specified user roles."""

    allowed_values = {
        role.value if isinstance(role, UserRole) else str(role)
        for role in allowed_roles
    }
    if UserRole.admin.value in allowed_values:
        allowed_values.add(UserRole.super_admin.value)

    def role_checker(
        current_user: User = Depends(get_current_user),
    ) -> User:

        if current_user.role not in allowed_values:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to perform this action.",
            )

        return current_user

    return role_checker


def has_role_permission(db: Session, role_name: str | None, permission_code: str) -> bool:
    """Evaluate dynamic MySQL RBAC role_permissions (Super Admin always permitted)."""
    norm_role = (role_name or "").strip().lower()
    if is_super_admin_role(norm_role):
        return True

    try:
        row = (
            db.query(RolePermission)
            .join(Role, RolePermission.role_id == Role.id)
            .join(Permission, RolePermission.permission_id == Permission.id)
            .filter(
                Role.name == norm_role,
                Permission.code == permission_code,
            )
            .first()
        )
        if row is not None:
            return bool(row.allowed)
        return False
    except OperationalError as exc:
        if "no such table" in str(exc).lower():
            return permission_code in DEFAULT_ROLE_PERMISSION_MAP.get(norm_role, set())
        raise


def check_user_permission(db: Session, user: User, permission_code: str) -> User:
    """Enforce a dynamic RBAC permission or raise HTTP 403."""
    if not has_role_permission(db, user.role, permission_code):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Missing required permission: {permission_code}.",
        )
    return user


def require_permission(permission_code: str) -> Callable[[User], User]:
    """Enforce fine-grained MySQL RBAC permission (Super Admin retains unrestricted access)."""

    def permission_checker(
        current_user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ) -> User:
        return check_user_permission(db, current_user, permission_code)

    return permission_checker


def require_role_and_permission(*allowed_roles: UserRole, permission_code: str) -> Callable[[User], User]:
    """Enforce both baseline role membership and live MySQL RBAC role_permissions."""
    role_checker = require_role(*allowed_roles)

    def combined_checker(
        current_user: User = Depends(role_checker),
        db: Session = Depends(get_db),
    ) -> User:
        return check_user_permission(db, current_user, permission_code)

    return combined_checker


def get_effective_permissions_for_role(db: Session, role_name: str | None) -> list[str]:
    """Return sorted effective permission codes from role_permissions (all codes for super_admin)."""
    norm_role = (role_name or "").strip().lower()
    if is_super_admin_role(norm_role):
        return sorted(code for code, _, _, _ in PERMISSION_CATALOG)

    try:
        rows = (
            db.query(Permission.code)
            .join(RolePermission, RolePermission.permission_id == Permission.id)
            .join(Role, RolePermission.role_id == Role.id)
            .filter(
                Role.name == norm_role,
                RolePermission.allowed.is_(True),
            )
            .all()
        )
        return sorted({code for (code,) in rows if code})
    except OperationalError as exc:
        if "no such table" in str(exc).lower():
            return sorted(DEFAULT_ROLE_PERMISSION_MAP.get(norm_role, set()))
        raise


def attach_user_profile_context(db: Session, user: User) -> User:
    """Attach effective RBAC permissions and organization min_password_length onto serialized UserOut."""
    user.permissions = get_effective_permissions_for_role(db, user.role)
    org_policy = get_org_policy_row(db)
    min_len = int(org_policy.min_password_length) if (org_policy and org_policy.min_password_length) else 8
    user.min_password_length = max(8, min_len)
    return user
