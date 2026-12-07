
"""Pydantic schemas for idle approval APIs."""

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class IdleApprovalReviewRequest(BaseModel):
    """Request payload for approving or rejecting an idle session."""

    justification: Optional[str] = Field(
        default=None,
        max_length=2000,
    )


class IdleApprovalEmployeeOut(BaseModel):
    """Employee details associated with an idle approval."""

    id: str
    full_name: str
    email: str
    employee_code: Optional[str] = None
    department: Optional[str] = None
    designation: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class IdleApprovalOut(BaseModel):
    """Idle approval response."""

    id: str
    idle_session_id: str
    user_id: str
    attendance_id: Optional[str] = None
    idle_start: datetime
    idle_end: Optional[datetime] = None
    idle_duration_seconds: Optional[int] = None
    required_approver_role: str
    status: str
    reviewed_by: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    justification: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class IdleApprovalDetailOut(IdleApprovalOut):
    """Idle approval response including employee information."""

    employee: Optional[IdleApprovalEmployeeOut] = None


class IdleApprovalListResponse(BaseModel):
    """List of idle approval records."""

    message: str
    total: int
    data: list[IdleApprovalDetailOut]


class IdleApprovalResponse(BaseModel):
    """Single idle approval response."""

    message: str
    data: IdleApprovalDetailOut
