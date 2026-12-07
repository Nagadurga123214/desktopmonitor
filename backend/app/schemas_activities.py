"""Pydantic schemas for application and website usage tracking."""

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, field_serializer

from app.schemas_attendance import serialize_ist_datetime


class AppUsageItemIn(BaseModel):
    app_name: str = Field(..., min_length=1, max_length=150)
    window_title: Optional[str] = Field(default=None, max_length=255)
    domain: Optional[str] = Field(default=None, max_length=255)
    started_at: datetime
    duration_seconds: int = Field(..., ge=1, le=86400)
    attendance_id: Optional[str] = None


class AppUsageBatchRequest(BaseModel):
    items: list[AppUsageItemIn] = Field(..., min_length=1, max_length=200)


class AppUsageBatchResponse(BaseModel):
    message: str
    accepted_count: int
    deduplicated_count: int
    skipped: bool = False


class AppUsageItemOut(BaseModel):
    id: str
    user_id: str
    attendance_id: str
    app_name: str
    window_title: Optional[str] = None
    domain: Optional[str] = None
    category: str
    started_at: datetime
    ended_at: datetime
    duration_seconds: int
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)

    @field_serializer("started_at", "ended_at", "created_at")
    def serialize_dt(self, value: Optional[datetime]) -> Optional[str]:
        return serialize_ist_datetime(value)


class TopAppOut(BaseModel):
    app_name: str
    category: str
    total_seconds: int
    samples: int


class TopWebsiteOut(BaseModel):
    domain: str
    browser_name: str
    category: str
    total_seconds: int
    visits: int


class AppUsageSummaryOut(BaseModel):
    total_seconds: int
    web_seconds: int
    productive_seconds: int
    unproductive_seconds: int
    neutral_seconds: int
    app_tracking_enabled: bool
    attendance_status: Optional[str] = None
    active_attendance_id: Optional[str] = None
    last_sample_at: Optional[datetime] = None
    top_apps: list[TopAppOut]
    top_websites: list[TopWebsiteOut]

    @field_serializer("last_sample_at")
    def serialize_dt(self, value: Optional[datetime]) -> Optional[str]:
        return serialize_ist_datetime(value)


class AppUsageReportResponse(BaseModel):
    data: list[AppUsageItemOut]
    total_count: int
    summary: AppUsageSummaryOut
