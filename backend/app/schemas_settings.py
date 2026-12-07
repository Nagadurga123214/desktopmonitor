"""Pydantic schemas for monitoring settings."""

from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

ALLOWED_IDLE_APPROVERS = {"manager", "hr", "both", "admin", "super_admin"}


class MonitorSettingsOut(BaseModel):
    screenshot_interval_minutes: int
    idle_threshold_minutes: int
    idle_approval_required: bool
    idle_approvers: str
    stage1_alert_minutes: int
    stage2_alert_minutes: int
    stage2_notify_employee: bool
    stage2_cc_manager: bool
    stage2_cc_hr: bool
    stage2_cc_admin: bool
    app_tracking_enabled: bool
    blur_screenshots: bool = False
    screenshot_retention_days: int = 30
    screenshots_enabled: bool = True

    model_config = ConfigDict(from_attributes=True)


class MonitorSettingsUpdate(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)

    screenshot_interval_minutes: int = Field(..., ge=1, le=30)
    idle_threshold_minutes: int = Field(..., ge=1, le=60)
    idle_approval_required: bool
    idle_approvers: str = Field(..., min_length=1, max_length=10)
    stage1_alert_minutes: int = Field(..., ge=1, le=60)
    stage2_alert_minutes: int = Field(..., ge=1, le=120)
    stage2_notify_employee: bool
    stage2_cc_manager: bool
    stage2_cc_hr: bool
    stage2_cc_admin: bool
    app_tracking_enabled: bool
    blur_screenshots: Optional[bool] = None
    screenshot_retention_days: Optional[int] = Field(default=None, ge=1, le=3650)
    screenshots_enabled: Optional[bool] = None

    @field_validator("idle_approvers")
    @classmethod
    def validate_idle_approvers(cls, value: str) -> str:
        clean = (value or "").strip().lower()
        if clean not in ALLOWED_IDLE_APPROVERS:
            allowed_list = ", ".join(sorted(ALLOWED_IDLE_APPROVERS))
            raise ValueError(
                f"idle_approvers must be one of: {allowed_list}."
            )
        return clean

    @model_validator(mode="after")
    def validate_escalation_order(self):
        if self.stage1_alert_minutes < self.idle_threshold_minutes:
            raise ValueError(
                "stage1_alert_minutes must be greater than or equal to idle_threshold_minutes."
            )
        if self.stage2_alert_minutes <= self.stage1_alert_minutes:
            raise ValueError(
                "stage2_alert_minutes must be strictly greater than stage1_alert_minutes."
            )
        return self
