
"""Reusable FastAPI dependencies for database sessions, authentication, and role checks."""

from typing import Callable, Generator
from uuid import UUID

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models import User
from app.schemas import UserRole
from app.security import decode_access_token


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

    return user


def require_role(*allowed_roles: UserRole) -> Callable[[User], User]:
    """Restrict API access to the specified user roles."""

    allowed_values = {
        role.value if isinstance(role, UserRole) else str(role)
        for role in allowed_roles
    }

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
