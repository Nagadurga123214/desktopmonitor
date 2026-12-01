
"""Pydantic schemas for Time Doctor API."""

from datetime import datetime
from enum import Enum
from typing import Optional

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    field_validator,
)


class UserRole(str, Enum):
    employee = "employee"
    team_lead = "team_lead"
    hr = "hr"
    manager = "manager"
    admin = "admin"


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
    role: UserRole
    account_status: AccountStatus
    is_active: bool
    must_change_password: bool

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
