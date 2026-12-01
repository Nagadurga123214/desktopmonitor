
"""Pydantic schemas for monitoring settings."""

from pydantic import BaseModel, ConfigDict, Field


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

    model_config = ConfigDict(from_attributes=True)


class MonitorSettingsUpdate(BaseModel):
    current_password: str = Field(..., min_length=1)

    screenshot_interval_minutes: int = Field(..., ge=1)
    idle_threshold_minutes: int = Field(..., ge=1)
    idle_approval_required: bool
    idle_approvers: str = Field(..., min_length=1, max_length=10)
    stage1_alert_minutes: int = Field(..., ge=1)
    stage2_alert_minutes: int = Field(..., ge=1)
    stage2_notify_employee: bool
    stage2_cc_manager: bool
    stage2_cc_hr: bool
    stage2_cc_admin: bool
    app_tracking_enabled: bool
