
"""Password hashing and JWT token creation/verification."""

from datetime import datetime, timedelta, timezone
import time
from typing import Any, Dict, Optional
import uuid

import bcrypt
from jose import JWTError, jwt

from app.config import settings

ALGORITHM = "HS256"


def hash_password(plain_password: str) -> str:
    """Hash a password using bcrypt."""

    password_bytes = plain_password.encode("utf-8")

    if len(password_bytes) > 72:
        raise ValueError("Password cannot exceed 72 bytes.")

    salt = bcrypt.gensalt()
    hashed_bytes = bcrypt.hashpw(password_bytes, salt)

    return hashed_bytes.decode("utf-8")


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a password against its bcrypt hash."""

    if not plain_password or not password_hash:
        return False

    password_bytes = plain_password.encode("utf-8")

    if len(password_bytes) > 72:
        return False

    try:
        return bcrypt.checkpw(
            password_bytes,
            password_hash.encode("utf-8"),
        )
    except (ValueError, TypeError):
        return False


def create_access_token(
    data: Dict[str, Any],
    expires_delta: Optional[timedelta] = None,
) -> str:
    """Create a signed JWT access token."""

    if not settings.JWT_SECRET:
        raise ValueError("JWT_SECRET is not configured.")

    to_encode = data.copy()

    subject = to_encode.get("sub")

    if not isinstance(subject, str) or not subject.strip():
        raise ValueError("JWT subject must be a non-empty string.")

    now_utc = datetime.now(timezone.utc)
    expire = now_utc + (
        expires_delta
        if expires_delta is not None
        else timedelta(minutes=settings.JWT_EXPIRE_MINUTES)
    )

    to_encode["exp"] = expire
    to_encode.setdefault("iat", int(now_utc.timestamp()))
    to_encode.setdefault("iat_ms", int(time.time() * 1000))
    to_encode.setdefault("jti", str(uuid.uuid4()))

    return jwt.encode(
        to_encode,
        settings.JWT_SECRET,
        algorithm=ALGORITHM,
    )


def decode_access_token(token: str) -> Dict[str, Any]:
    """Decode and verify a JWT access token."""

    if not token:
        raise JWTError("Missing authentication token.")

    payload = jwt.decode(
        token,
        settings.JWT_SECRET,
        algorithms=[ALGORITHM],
    )

    subject = payload.get("sub")

    if not isinstance(subject, str) or not subject.strip():
        raise JWTError("Invalid token subject.")

    return payload
