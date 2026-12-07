"""Pydantic request and response schemas for TIME DOCTOR Admin Dashboard APIs."""

from datetime import date, datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, field_validator


class DepartmentCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    code: Optional[str] = Field(default=None, max_length=30)
    description: Optional[str] = Field(default=None, max_length=2000)
    head_user_id: Optional[str] = None
    is_active: bool = True

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        clean = v.strip()
        if not clean:
            raise ValueError("Department name cannot be blank.")
        return clean


class DepartmentUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    code: Optional[str] = Field(default=None, max_length=30)
    description: Optional[str] = Field(default=None, max_length=2000)
    head_user_id: Optional[str] = None
    is_active: Optional[bool] = None


class TeamCreate(BaseModel):
    department_id: str
    name: str = Field(..., min_length=1, max_length=100)
    team_lead_id: Optional[str] = None
    description: Optional[str] = Field(default=None, max_length=2000)
    is_active: bool = True

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        clean = v.strip()
        if not clean:
            raise ValueError("Team name cannot be blank.")
        return clean


class TeamUpdate(BaseModel):
    department_id: Optional[str] = None
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    team_lead_id: Optional[str] = None
    description: Optional[str] = Field(default=None, max_length=2000)
    is_active: Optional[bool] = None


class ShiftCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    code: Optional[str] = Field(default=None, max_length=30)
    start_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    end_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    is_overnight: bool = False
    grace_minutes: int = Field(default=15, ge=0, le=180)
    early_checkout_grace_minutes: int = Field(default=15, ge=0, le=180)
    break_minutes: int = Field(default=60, ge=0, le=240)
    work_days: list[str] = Field(default_factory=lambda: ["mon", "tue", "wed", "thu", "fri"])
    is_default: bool = False
    is_active: bool = True


class ShiftUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    code: Optional[str] = Field(default=None, max_length=30)
    start_time: Optional[str] = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    end_time: Optional[str] = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    is_overnight: Optional[bool] = None
    grace_minutes: Optional[int] = Field(default=None, ge=0, le=180)
    early_checkout_grace_minutes: Optional[int] = Field(default=None, ge=0, le=180)
    break_minutes: Optional[int] = Field(default=None, ge=0, le=240)
    work_days: Optional[list[str]] = None
    is_default: Optional[bool] = None
    is_active: Optional[bool] = None


class HolidayCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=150)
    holiday_date: date
    holiday_type: Literal["company", "national", "regional", "optional"] = "company"
    is_optional: bool = False
    description: Optional[str] = Field(default=None, max_length=2000)
    department_id: Optional[str] = None


class HolidayUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=150)
    holiday_date: Optional[date] = None
    holiday_type: Optional[Literal["company", "national", "regional", "optional"]] = None
    is_optional: Optional[bool] = None
    description: Optional[str] = Field(default=None, max_length=2000)
    department_id: Optional[str] = None


class OrganizationSettingsUpdate(BaseModel):
    organization_name: str = Field(..., min_length=2, max_length=150)
    timezone: str = Field(default="Asia/Kolkata", min_length=2, max_length=64)
    work_week_days: list[str] = Field(default_factory=lambda: ["mon", "tue", "wed", "thu", "fri"])
    daily_work_hours_target: int = Field(default=8, ge=1, le=24)
    min_password_length: int = Field(default=8, ge=8, le=32)
    require_password_rotation_days: int = Field(default=90, ge=0, le=3650)
    session_timeout_minutes: int = Field(default=480, ge=15, le=10080)
    allow_manual_timesheet_adjustments: bool = True


class ApplicationCategoryCreate(BaseModel):
    pattern: str = Field(..., min_length=1, max_length=255)
    match_type: Literal["app", "domain"]
    category: Literal["productive", "unproductive", "neutral"]
    notes: Optional[str] = Field(default=None, max_length=255)
    is_active: bool = True

    @field_validator("pattern")
    @classmethod
    def clean_pattern(cls, v: str) -> str:
        clean = v.strip().lower()
        if not clean:
            raise ValueError("Pattern cannot be blank.")
        return clean


class ApplicationCategoryUpdate(BaseModel):
    category: Optional[Literal["productive", "unproductive", "neutral"]] = None
    notes: Optional[str] = Field(default=None, max_length=255)
    is_active: Optional[bool] = None


class TimesheetReviewRequest(BaseModel):
    user_id: str
    period_type: Literal["daily", "weekly", "monthly"]
    period_start: date
    period_end: date
    status: Literal["approved", "rejected", "submitted"]
    review_notes: Optional[str] = Field(default=None, max_length=2000)


class TimesheetAdjustmentCreate(BaseModel):
    user_id: Optional[str] = None
    work_date: date
    adjustment_minutes: int = Field(..., ge=-720, le=720)
    adjustment_type: Literal["add_work", "deduct_idle", "break_fix", "other"] = "add_work"
    reason: str = Field(..., min_length=3, max_length=2000)


class TimesheetAdjustmentReview(BaseModel):
    status: Literal["approved", "rejected"]
    review_notes: Optional[str] = Field(default=None, max_length=2000)


class RolePermissionsUpdate(BaseModel):
    permissions: dict[str, bool]


class AgentHeartbeatRequest(BaseModel):
    device_id: str = Field(..., min_length=1, max_length=120)
    device_name: str = Field(..., min_length=1, max_length=150)
    os_info: Optional[str] = Field(default=None, max_length=150)
    client_type: Literal["desktop_agent", "chrome_extension", "electron_app"] = "desktop_agent"
    agent_version: Optional[str] = Field(default=None, max_length=50)
    status: Literal["online", "idle", "offline"] = "online"
    last_sync_at: Optional[datetime] = None
    sync_error_count: int = Field(default=0, ge=0)
    last_error: Optional[str] = Field(default=None, max_length=1000)
    metadata: dict[str, Any] = Field(default_factory=dict)


class AdminNotificationCreate(BaseModel):
    title: str = Field(..., min_length=2, max_length=200)
    message: str = Field(..., min_length=3, max_length=4000)
    category: Literal["announcement", "shift_update", "policy_change", "idle_rule", "security"] = "announcement"
    priority: Literal["low", "normal", "high", "critical"] = "normal"
    target_scope: Literal["all", "role", "department", "team", "user"] = "all"
    target_value: Optional[str] = Field(default=None, max_length=150)
    expires_at: Optional[datetime] = None


class BulkEmployeeRow(BaseModel):
    full_name: str = Field(..., min_length=1, max_length=150)
    email: str = Field(..., min_length=3, max_length=255)
    employee_code: Optional[str] = Field(default=None, max_length=50)
    phone: Optional[str] = Field(default=None, max_length=30)
    designation: Optional[str] = Field(default=None, max_length=100)
    department: Optional[str] = Field(default=None, max_length=100)
    role: Literal["employee", "team_lead", "hr", "manager", "admin", "super_admin"] = "employee"
    employment_status: str = Field(default="full_time", max_length=30)
    temporary_password: str = Field(default="Welcome@123", min_length=8)


class BulkEmployeeImportRequest(BaseModel):
    employees: list[BulkEmployeeRow] = Field(..., min_length=1, max_length=200)


class ScreenshotDeleteRequest(BaseModel):
    reason: str = Field(..., min_length=3, max_length=300)


class BrandingUpdateRequest(BaseModel):
    organization_name: Optional[str] = Field(default=None, min_length=2, max_length=150)
    company_tagline: Optional[str] = Field(default=None, max_length=120)
    accent_color: Optional[str] = Field(default=None, max_length=30)


class BrandingLogoUploadRequest(BaseModel):
    image_base64: str = Field(..., min_length=16)


class DashboardPreferencesUpdate(BaseModel):
    density: Literal["cozy", "compact"] = "cozy"
    auto_refresh_seconds: int = Field(default=60, ge=0, le=3600)
    default_date_range: Literal["today", "week", "month"] = "today"
    widgets: dict[str, bool] = Field(default_factory=dict)
    widget_order: list[str] = Field(default_factory=list)
