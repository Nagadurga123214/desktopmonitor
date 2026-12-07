"""Pydantic schemas for employee screenshot upload and reporting APIs."""

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, field_serializer

from app.schemas_attendance import serialize_ist_datetime


class ScreenshotUploadRequest(BaseModel):
    image_base64: str = Field(..., min_length=16)
    captured_at: Optional[datetime] = None


class ScreenshotOut(BaseModel):
    id: str
    employee_id: str
    employee_name: Optional[str] = None
    employee_code: Optional[str] = None
    department: Optional[str] = None
    file_path: str
    image_url: str
    captured_at: datetime
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)

    @field_serializer("captured_at", "created_at")
    def serialize_dt(self, value: Optional[datetime]) -> Optional[str]:
        return serialize_ist_datetime(value)


class ScreenshotUploadResponse(BaseModel):
    message: str
    data: ScreenshotOut
    deduplicated: bool = False
    storage_provider: str


class ScreenshotListResponse(BaseModel):
    data: list[ScreenshotOut]
    total_count: int
    limit: int
    offset: int
    screenshot_interval_minutes: int
