
"""Pydantic schemas for Time Doctor API."""

from datetime import datetime, timedelta, timezone
from enum import Enum
import re
from typing import Optional

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    field_serializer,
    field_validator,
)


IST = timezone(timedelta(hours=5, minutes=30))


def _serialize_ist_datetime(value: Optional[datetime]) -> Optional[str]:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=IST).isoformat()
    return value.astimezone(IST).isoformat()


class UserRole(str, Enum):
    employee = "employee"
    team_lead = "team_lead"
    hr = "hr"
    manager = "manager"
    admin = "admin"
    super_admin = "super_admin"


class AccountStatus(str, Enum):
    pending = "pending"
    approved = "approved"
    suspended = "suspended"
    rejected = "rejected"
    disabled = "disabled"


def validate_password(value: str) -> str:
    """Validate password length for bcrypt compatibility."""
    if len(value) < 8:
        raise ValueError("Password must contain at least 8 characters.")

    if len(value.encode("utf-8")) > 72:
        raise ValueError("Password cannot exceed 72 UTF-8 bytes.")

    return value


class UserOut(BaseModel):
    """Public user representation."""

    id: str
    employee_code: Optional[str] = None
    full_name: str
    email: EmailStr
    phone: Optional[str] = None
    avatar_url: Optional[str] = None
    designation: Optional[str] = None
    department: Optional[str] = None
    department_id: Optional[str] = None
    team_id: Optional[str] = None
    reporting_manager_id: Optional[str] = None
    hr_id: Optional[str] = None
    team_lead_id: Optional[str] = None
    shift_id: Optional[str] = None
    employment_status: str = "full_time"
    role: UserRole
    account_status: AccountStatus
    is_active: bool
    must_change_password: bool
    permissions: list[str] = Field(default_factory=list)
    min_password_length: int = 8

    last_login_at: Optional[datetime] = None

    # Account approval details
    approved_by: Optional[str] = None
    approved_at: Optional[datetime] = None

    # Account suspension details
    suspended_at: Optional[datetime] = None
    suspended_until: Optional[datetime] = None
    suspension_reason: Optional[str] = None
    suspended_by: Optional[str] = None

    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)

    @field_serializer(
        "last_login_at",
        "approved_at",
        "suspended_at",
        "suspended_until",
        "created_at",
        "updated_at",
    )
    def serialize_dt(self, value: Optional[datetime]) -> Optional[str]:
        return _serialize_ist_datetime(value)


class LoginRequest(BaseModel):
    """Login using email or employee code."""

    identifier: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class ChangePasswordRequest(BaseModel):
    old_password: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=8)

    @field_validator("new_password")
    @classmethod
    def check_new_password(cls, value: str) -> str:
        return validate_password(value)


class UserCreate(BaseModel):
    """Admin-created employee account."""

    employee_code: Optional[str] = Field(default=None, max_length=50)
    full_name: str = Field(..., min_length=1, max_length=150)
    email: EmailStr
    phone: Optional[str] = Field(default=None, max_length=30)
    avatar_url: Optional[str] = None
    designation: Optional[str] = Field(default=None, max_length=100)
    department: Optional[str] = Field(default=None, max_length=100)
    department_id: Optional[str] = None
    team_id: Optional[str] = None
    reporting_manager_id: Optional[str] = None
    hr_id: Optional[str] = None
    team_lead_id: Optional[str] = None
    shift_id: Optional[str] = None
    employment_status: Optional[str] = Field(default="full_time", max_length=30)
    role: UserRole = UserRole.employee
    temporary_password: str = Field(..., min_length=8)

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Full name cannot be blank.")
        return value

    @field_validator("temporary_password")
    @classmethod
    def validate_temp_password(cls, value: str) -> str:
        return validate_password(value)


class UserUpdate(BaseModel):
    """Admin update for user profile and account assignment."""

    employee_code: Optional[str] = Field(default=None, max_length=50)
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=150)
    phone: Optional[str] = Field(default=None, max_length=30)
    avatar_url: Optional[str] = None
    designation: Optional[str] = Field(default=None, max_length=100)
    department: Optional[str] = Field(default=None, max_length=100)
    department_id: Optional[str] = None
    team_id: Optional[str] = None
    reporting_manager_id: Optional[str] = None
    hr_id: Optional[str] = None
    team_lead_id: Optional[str] = None
    shift_id: Optional[str] = None
    employment_status: Optional[str] = Field(default=None, max_length=30)
    role: Optional[UserRole] = None
    is_active: Optional[bool] = None

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None

        value = value.strip()

        if not value:
            raise ValueError("Full name cannot be blank.")

        return value

    @field_validator("employee_code", "phone", "designation", "department")
    @classmethod
    def clean_optional_strings(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return value.strip() or None


class ResetPasswordRequest(BaseModel):
    new_temporary_password: str = Field(..., min_length=8)

    @field_validator("new_temporary_password")
    @classmethod
    def validate_reset_password(cls, value: str) -> str:
        return validate_password(value)


class MessageResponse(BaseModel):
    message: str


class EmployeeRegistration(BaseModel):
    """Public employee self-registration request."""

    full_name: str = Field(..., min_length=1, max_length=150)
    email: EmailStr
    phone: Optional[str] = Field(default=None, max_length=30)
    designation: Optional[str] = Field(default=None, max_length=100)
    department: Optional[str] = Field(default=None, max_length=100)
    password: str = Field(..., min_length=8)

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Full name cannot be blank.")
        return value

    @field_validator("password")
    @classmethod
    def validate_registration_password(cls, value: str) -> str:
        return validate_password(value)


class ApproveUserRequest(BaseModel):
    """Optional assignment fields when admin approves or re-approves a user."""

    role: Optional[UserRole] = None
    designation: Optional[str] = Field(default=None, max_length=100)
    department: Optional[str] = Field(default=None, max_length=100)
    employee_code: Optional[str] = Field(default=None, max_length=50)

    @field_validator("designation", "department", "employee_code")
    @classmethod
    def clean_strings(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return value.strip() or None


class SuspendUserRequest(BaseModel):
    """Admin request to suspend an approved user."""

    until: Optional[datetime] = None
    reason: Optional[str] = Field(default=None, max_length=300)

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return value.strip() or None


SELF_PHONE_PATTERN = re.compile(r"^[+\d\s().-]{7,20}$")


class SelfProfileUpdate(BaseModel):
    """Permitted self-service profile fields for the authenticated user."""

    full_name: Optional[str] = Field(default=None, max_length=150)
    phone: Optional[str] = Field(default=None, max_length=30)
    avatar_url: Optional[str] = Field(default=None, max_length=500)

    model_config = ConfigDict(extra="forbid")

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            raise ValueError("Full name cannot be null.")
        clean = value.strip()
        if len(clean) < 2:
            raise ValueError("Full name must contain at least 2 characters.")
        return clean

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        clean = value.strip()
        if not clean:
            return None
        if not SELF_PHONE_PATTERN.match(clean):
            raise ValueError(
                "Enter a valid phone number (7-20 digits or +, -, spaces, parentheses)."
            )
        return clean

    @field_validator("avatar_url")
    @classmethod
    def validate_avatar_url(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        clean = value.strip()
        if not clean:
            return None
        if not (
            clean.startswith("/auth/avatars/")
            or clean.startswith("https://")
            or clean.startswith("http://")
        ):
            raise ValueError("Invalid avatar URL.")
        return clean


class AvatarUploadRequest(BaseModel):
    """Base64-encoded profile avatar upload payload."""

    image_base64: str = Field(..., min_length=16)


class AvatarUploadResponse(BaseModel):
    """Response returned after storing an authenticated user's avatar."""

    message: str
    avatar_url: str
    user: UserOut
