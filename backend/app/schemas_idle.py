"""Pydantic schemas for idle tracking APIs."""
from datetime import datetime
from typing import Any, Optional
from pydantic import BaseModel, ConfigDict, Field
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
    model_config = ConfigDict(from_attributes=True)
class IdleSessionResponse(BaseModel):
    message: str
    data: Optional[IdleSessionOut] = None
