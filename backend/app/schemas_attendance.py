"""Pydantic schemas for attendance APIs."""

from datetime import date, datetime, timedelta, timezone
from enum import Enum
from typing import Optional

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_serializer,
    field_validator,
)


IST = timezone(timedelta(hours=5, minutes=30))
MAX_ATTENDANCE_PAGE_LIMIT = 100


def serialize_ist_datetime(value: Optional[datetime]) -> Optional[str]:
    """Serialize naive MySQL IST datetimes with explicit +05:30 offset."""
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=IST).isoformat()
    return value.astimezone(IST).isoformat()


def normalize_break_entries(breaks: Optional[list]) -> list[dict]:
    """Normalize break interval JSON objects for backward compatibility."""
    if not isinstance(breaks, list):
        return []

    normalized: list[dict] = []
    for idx, entry in enumerate(breaks):
        if not isinstance(entry, dict):
            continue
        start_val = entry.get("start_time") or entry.get("start")
        end_val = entry.get("end_time") or entry.get("end")
        duration = int(entry.get("duration_seconds") or 0)
        normalized.append(
            {
                "break_number": entry.get("break_number") or (idx + 1),
                "start": start_val,
                "end": end_val,
                "start_time": start_val,
                "end_time": end_val,
                "duration_seconds": duration,
            }
        )
    return normalized


class AttendanceAction(str, Enum):
    start_work = "start_work"
    start_break = "start_break"
    end_break = "end_break"
    end_work = "end_work"


class AttendanceStatus(str, Enum):
    working = "working"
    on_break = "on_break"
    completed = "completed"


class AttendanceActionRequest(BaseModel):
    action: AttendanceAction


class AttendanceCorrectionRequest(BaseModel):
    clock_out: datetime
    reason: str = Field(..., min_length=5, max_length=2000)

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 5:
            raise ValueError("Correction reason must contain at least 5 characters.")
        return value


class AutoCloseRequest(BaseModel):
    threshold_hours: Optional[int] = Field(default=None, ge=1, le=72)
    credit_hours: Optional[int] = Field(default=None, ge=1, le=72)


class AttendanceRecordOut(BaseModel):
    id: str
    user_id: str
    work_date: date
    status: AttendanceStatus
    clock_in: datetime
    clock_out: Optional[datetime] = None
    current_break_start: Optional[datetime] = None
    total_break_seconds: int = 0
    total_work_seconds: Optional[int] = None
    breaks: list = Field(default_factory=list)
    notes: Optional[str] = None
    auto_closed: bool = False
    close_type: Optional[str] = None
    corrected_by: Optional[str] = None
    corrected_at: Optional[datetime] = None
    correction_reason: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)

    @field_validator("breaks", mode="before")
    @classmethod
    def validate_breaks(cls, value):
        return normalize_break_entries(value)

    @field_serializer(
        "clock_in",
        "clock_out",
        "current_break_start",
        "corrected_at",
        "created_at",
        "updated_at",
    )
    def serialize_dt(self, value: Optional[datetime]) -> Optional[str]:
        return serialize_ist_datetime(value)


class AttendanceActionResponse(BaseModel):
    message: str
    data: AttendanceRecordOut


class AttendanceHistoryResponse(BaseModel):
    data: list[AttendanceRecordOut]
    total_count: int
    limit: int = Field(default=30, ge=1, le=MAX_ATTENDANCE_PAGE_LIMIT)
    offset: int = Field(default=0, ge=0)


class AttendanceReportResponse(BaseModel):
    data: list[AttendanceRecordOut]
    total_count: int
    page: int = Field(ge=1)
    page_size: int = Field(ge=1, le=MAX_ATTENDANCE_PAGE_LIMIT)


class AttendanceSummaryResponse(BaseModel):
    total_records: int
    completed_count: int
    active_count: int
    total_work_seconds: int
    total_break_seconds: int
    avg_daily_work_seconds: int
    overnight_count: int


class AttendanceCorrectionOut(BaseModel):
    id: str
    attendance_id: str
    user_id: str
    action: str
    old_status: Optional[str] = None
    old_clock_out: Optional[datetime] = None
    new_clock_out: datetime
    old_total_work_seconds: Optional[int] = None
    new_total_work_seconds: Optional[int] = None
    reason: str
    performed_by: Optional[str] = None
    performed_by_name: Optional[str] = None
    performed_by_role: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)

    @field_serializer("old_clock_out", "new_clock_out", "created_at")
    def serialize_dt(self, value: Optional[datetime]) -> Optional[str]:
        return serialize_ist_datetime(value)


class AttendanceCorrectionHistoryResponse(BaseModel):
    data: list[AttendanceCorrectionOut]
    total_count: int


class TeamEmployeeAttendanceItemOut(BaseModel):
    id: str
    user_id: str
    employee_code: Optional[str] = None
    full_name: str
    department: str
    designation: Optional[str] = None
    role: str
    status: str
    attendance: Optional[AttendanceRecordOut] = None


class TeamAttendanceTodayResponse(BaseModel):
    data: list[TeamEmployeeAttendanceItemOut]
    total_count: int


class TeamAttendanceRecordItemOut(BaseModel):
    id: str
    employee_code: Optional[str] = None
    full_name: str
    department: str
    designation: Optional[str] = None
    role: str
    attendance: AttendanceRecordOut
    corrections: list[AttendanceCorrectionOut] = Field(default_factory=list)


class TeamAttendanceRecordsResponse(BaseModel):
    data: list[TeamAttendanceRecordItemOut]
    total_count: int
    employees: list[dict] = Field(default_factory=list)


class DepartmentOverviewOut(BaseModel):
    department: str
    total_headcount: int
    working: int
    on_break: int
    completed: int
    not_checked_in: int


class StaleShiftOut(BaseModel):
    id: str
    user_id: str
    employeeName: str
    employee_name: str
    employeeCode: Optional[str] = None
    employee_code: Optional[str] = None
    department: str
    designation: Optional[str] = None
    role: str
    status: AttendanceStatus
    work_date: date
    clock_in: datetime
    clock_out: Optional[datetime] = None
    current_break_start: Optional[datetime] = None
    total_break_seconds: int = 0
    total_work_seconds: Optional[int] = None
    breaks: list = Field(default_factory=list)
    auto_closed: bool = False
    close_type: Optional[str] = None
    updated_at: datetime

    @field_validator("breaks", mode="before")
    @classmethod
    def validate_breaks(cls, value):
        return normalize_break_entries(value)

    @field_serializer("clock_in", "clock_out", "current_break_start", "updated_at")
    def serialize_dt(self, value: Optional[datetime]) -> Optional[str]:
        return serialize_ist_datetime(value)


class StaleShiftsResponse(BaseModel):
    data: list[StaleShiftOut]
    total_count: int


class AutoClosedItemOut(BaseModel):
    attendance_id: str
    user_id: str
    work_date: date
    clock_out: datetime

    @field_serializer("clock_out")
    def serialize_dt(self, value: Optional[datetime]) -> Optional[str]:
        return serialize_ist_datetime(value)


class AutoCloseResponse(BaseModel):
    message: str
    threshold_hours: int
    credit_hours: int
    closed_count: int
    data: list[AutoClosedItemOut]


class RecheckinRejectRequest(BaseModel):
    rejection_reason: str = Field(..., min_length=5, max_length=2000)

    @field_validator("rejection_reason")
    @classmethod
    def validate_rejection_reason(cls, value: str) -> str:
        clean = value.strip()
        if len(clean) < 5:
            raise ValueError("Rejection reason must contain at least 5 characters.")
        return clean


class RecheckinRequestOut(BaseModel):
    id: str
    employee_id: str
    employee_name: Optional[str] = None
    employee_code: Optional[str] = None
    department: Optional[str] = None
    attendance_id: str
    working_date: date
    first_clock_in: Optional[datetime] = None
    previous_checkout_at: datetime
    requested_at: datetime
    status: str
    reviewed_by: Optional[str] = None
    reviewed_by_name: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    rejection_reason: Optional[str] = None
    consumed_attendance_id: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)

    @field_serializer(
        "first_clock_in",
        "previous_checkout_at",
        "requested_at",
        "reviewed_at",
        "created_at",
        "updated_at",
    )
    def serialize_dt(self, value: Optional[datetime]) -> Optional[str]:
        return serialize_ist_datetime(value)


class RecheckinRequestResponse(BaseModel):
    message: str
    data: RecheckinRequestOut


class RecheckinStatusResponse(BaseModel):
    working_date: date
    has_completed_shift_today: bool
    active_shift_exists: bool
    requires_hr_approval: bool
    can_check_in: bool
    first_clock_in: Optional[datetime] = None
    previous_clock_out: Optional[datetime] = None
    sessions_count: int
    daily_total_work_seconds: int
    daily_total_break_seconds: int
    daily_overtime_seconds: int
    request: Optional[RecheckinRequestOut] = None

    @field_serializer("first_clock_in", "previous_clock_out")
    def serialize_dt(self, value: Optional[datetime]) -> Optional[str]:
        return serialize_ist_datetime(value)


class HrRecheckinListResponse(BaseModel):
    data: list[RecheckinRequestOut]
    total_count: int
