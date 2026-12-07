"""Pydantic schemas for idle tracking, alerts, and remediation APIs."""

from datetime import datetime
from typing import Any, Optional

from pydantic import BaseModel, ConfigDict, Field, field_serializer, field_validator

from app.schemas_attendance import serialize_ist_datetime


class IdleSessionStartRequest(BaseModel):
    idle_start: datetime
    first_observed_at: datetime
    initial_idle_seconds: int = Field(default=0, ge=0)
    os_idle_seconds: int = Field(default=0, ge=0)
    connectivity_state: str = Field(default="online", max_length=15)
    client_metadata: dict[str, Any] = Field(default_factory=dict)


class IdleSessionEndRequest(BaseModel):
    idle_end: datetime
    accumulated_idle_seconds: int = Field(ge=0)
    os_idle_seconds: int = Field(default=0, ge=0)
    unverified_gap_seconds: int = Field(default=0, ge=0)


class IdleSessionOut(BaseModel):
    id: str
    user_id: str
    attendance_id: Optional[str] = None
    status: str
    connectivity_state: str
    idle_start: datetime
    idle_end: Optional[datetime] = None
    first_observed_at: datetime
    accumulated_idle_seconds: int
    employee_name: Optional[str] = None
    employee_code: Optional[str] = None
    department: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)

    @field_serializer("idle_start", "idle_end", "first_observed_at")
    def serialize_dt(self, value: Optional[datetime]) -> Optional[str]:
        return serialize_ist_datetime(value)


class IdleSessionResponse(BaseModel):
    message: str
    data: Optional[IdleSessionOut] = None


class IdleSessionListResponse(BaseModel):
    data: list[IdleSessionOut]
    total_count: int
    total_idle_seconds: int


class AlertRemediationRequest(BaseModel):
    reason: str = Field(..., min_length=5, max_length=2000)

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, value: str) -> str:
        clean = value.strip()
        if len(clean) < 5:
            raise ValueError("Justification reason must contain at least 5 characters.")
        return clean


class AlertRemediationOut(BaseModel):
    id: str
    alert_id: str
    remediated_by: str
    remediator_name: Optional[str] = None
    action: str
    previous_status: str
    new_status: str
    reason: str
    created_at: datetime

    @field_serializer("created_at")
    def serialize_dt(self, value: Optional[datetime]) -> Optional[str]:
        return serialize_ist_datetime(value)


class SystemAlertOut(BaseModel):
    id: str
    idle_session_id: str
    user_id: str
    level: int
    escalation_channel: str
    recipient_id: str
    recipient_role: str
    recipient_tier: str
    status: str
    delivery_status: str
    subject_name: Optional[str] = None
    subject_department: Optional[str] = None
    recipient_name: Optional[str] = None
    acknowledged_at: Optional[datetime] = None
    resolved_at: Optional[datetime] = None
    resolution_reason: Optional[str] = None
    dismissed_at: Optional[datetime] = None
    dismissal_reason: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    remediations: list[AlertRemediationOut] = Field(default_factory=list)

    @field_serializer(
        "acknowledged_at",
        "resolved_at",
        "dismissed_at",
        "created_at",
        "updated_at",
    )
    def serialize_dt(self, value: Optional[datetime]) -> Optional[str]:
        return serialize_ist_datetime(value)


class SystemAlertListResponse(BaseModel):
    data: list[SystemAlertOut]
    total_count: int


class SystemAlertDetailResponse(BaseModel):
    data: SystemAlertOut


class RemediationFeedResponse(BaseModel):
    data: list[AlertRemediationOut]
