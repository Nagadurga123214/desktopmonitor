
"""SQLAlchemy mappings for the existing MySQL schema."""
import uuid
from sqlalchemy import (
    Boolean,
    CHAR,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    SmallInteger,
    String,
    Text,
    text,
)

from app.database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(
        CHAR(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
        server_default=text("(uuid())"),
    )
    employee_code = Column(String(50), unique=True, nullable=True)
    full_name = Column(String(150), nullable=False)
    email = Column(String(255), unique=True, nullable=False)
    phone = Column(String(30))
    avatar_url = Column(String(500))
    designation = Column(String(100))
    department = Column(String(100))
    role = Column(String(20), nullable=False)
    password_hash = Column(String(255), nullable=False)
    must_change_password = Column(Boolean, nullable=False)
    account_status = Column(String(20), nullable=False)
    is_active = Column(Boolean, nullable=False)

    approved_by = Column(CHAR(36), ForeignKey("users.id"))
    approved_at = Column(DateTime)
    suspended_at = Column(DateTime)
    suspended_until = Column(DateTime)
    suspension_reason = Column(String(300))
    suspended_by = Column(CHAR(36), ForeignKey("users.id"))
    last_login_at = Column(DateTime)
    department_id = Column(CHAR(36), ForeignKey("departments.id"), nullable=True)
    team_id = Column(CHAR(36), ForeignKey("teams.id"), nullable=True)
    reporting_manager_id = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    hr_id = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    team_lead_id = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    shift_id = Column(CHAR(36), ForeignKey("shifts.id"), nullable=True)
    employment_status = Column(
        String(30),
        nullable=False,
        default="full_time",
        server_default=text("'full_time'"),
    )

    created_at = Column(
        DateTime,
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP(3)"),
    )
    updated_at = Column(
        DateTime,
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP(3)"),
        onupdate=text("CURRENT_TIMESTAMP(3)"),
    )


class AttendanceRecord(Base):
    __tablename__ = "attendance_records"

    id = Column(
    CHAR(36),
    primary_key=True,
    default=lambda: str(uuid.uuid4()),
)
    user_id = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    work_date = Column(Date, nullable=False)
    status = Column(String(20), nullable=False)
    clock_in = Column(DateTime, nullable=False)
    clock_out = Column(DateTime)
    current_break_start = Column(DateTime)
    total_break_seconds = Column(Integer, nullable=False)
    total_work_seconds = Column(Integer)
    breaks = Column(JSON, nullable=False)
    notes = Column(Text)
    auto_closed = Column(Boolean, nullable=False)
    close_type = Column(String(20))
    corrected_by = Column(CHAR(36), ForeignKey("users.id"))
    corrected_at = Column(DateTime)
    correction_reason = Column(Text)
    created_at = Column(DateTime, nullable=False)
    updated_at = Column(DateTime, nullable=False)
    open_flag = Column(Boolean)


class AttendanceCorrection(Base):
    __tablename__ = "attendance_corrections"

    id = Column(CHAR(36), primary_key=True, server_default=text("(uuid())"))
    attendance_id = Column(
        CHAR(36), ForeignKey("attendance_records.id"), nullable=False
    )
    user_id = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    action = Column(String(20), nullable=False)
    old_status = Column(String(20))
    old_clock_out = Column(DateTime)
    new_clock_out = Column(DateTime, nullable=False)
    old_total_work_seconds = Column(Integer)
    new_total_work_seconds = Column(Integer)
    reason = Column(Text, nullable=False)
    performed_by = Column(CHAR(36), ForeignKey("users.id"))
    created_at = Column(DateTime, nullable=False)


class AppUsage(Base):
    __tablename__ = "app_usage"

    id = Column(CHAR(36), primary_key=True, server_default=text("(uuid())"))
    user_id = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    attendance_id = Column(
        CHAR(36), ForeignKey("attendance_records.id"), nullable=False
    )
    app_name = Column(String(150), nullable=False)
    window_title = Column(String(255))
    domain = Column(String(255))
    started_at = Column(DateTime, nullable=False)
    duration_seconds = Column(Integer, nullable=False)
    created_at = Column(DateTime, nullable=False)


class Screenshot(Base):
    __tablename__ = "screenshots"

    id = Column(CHAR(36), primary_key=True, server_default=text("(uuid())"))
    employee_id = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    file_path = Column(String(500), nullable=False, unique=True)
    captured_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, nullable=False)


class IdleSession(Base):
    __tablename__ = "idle_sessions"

    id = Column(CHAR(36), primary_key=True, server_default=text("(uuid())"))
    user_id = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    attendance_id = Column(CHAR(36), ForeignKey("attendance_records.id"))
    status = Column(String(10), nullable=False)
    connectivity_state = Column(String(15), nullable=False)
    idle_start = Column(DateTime, nullable=False)
    idle_end = Column(DateTime)
    first_observed_at = Column(DateTime, nullable=False)
    last_heartbeat_at = Column(DateTime, nullable=False)
    untrusted_initial_client_idle_seconds = Column(Integer, nullable=False)
    accumulated_idle_seconds = Column(Integer, nullable=False)
    last_reported_os_idle_seconds = Column(Integer, nullable=False)
    unverified_gap_seconds = Column(Integer, nullable=False)
    channel_progress = Column(JSON, nullable=False)
    client_metadata = Column(JSON, nullable=False)
    created_at = Column(DateTime, nullable=False)
    updated_at = Column(DateTime, nullable=False)
    active_flag = Column(Boolean)


class IdleApproval(Base):
    __tablename__ = "idle_approvals"

    id = Column(CHAR(36), primary_key=True, server_default=text("(uuid())"))
    idle_session_id = Column(
        CHAR(36), ForeignKey("idle_sessions.id"), nullable=False, unique=True
    )
    user_id = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    attendance_id = Column(CHAR(36), ForeignKey("attendance_records.id"))
    idle_start = Column(DateTime, nullable=False)
    idle_end = Column(DateTime)
    idle_duration_seconds = Column(Integer)
    required_approver_role = Column(String(10), nullable=False)
    status = Column(String(10), nullable=False)
    reviewed_by = Column(CHAR(36), ForeignKey("users.id"))
    reviewed_at = Column(DateTime)
    justification = Column(Text)
    created_at = Column(DateTime, nullable=False)
    updated_at = Column(DateTime, nullable=False)


class SystemAlert(Base):
    __tablename__ = "system_alerts"

    id = Column(CHAR(36), primary_key=True, server_default=text("(uuid())"))
    idle_session_id = Column(
        CHAR(36), ForeignKey("idle_sessions.id"), nullable=False
    )
    user_id = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    level = Column(SmallInteger, nullable=False)
    escalation_channel = Column(String(15), nullable=False)
    recipient_id = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    recipient_role = Column(String(15), nullable=False)
    recipient_tier = Column(String(20), nullable=False)
    status = Column(String(25), nullable=False)
    delivery_status = Column(String(15), nullable=False)
    delivered_at = Column(DateTime)
    delivery_attempts = Column(Integer, nullable=False)
    last_delivery_attempt_at = Column(DateTime)
    acknowledged_at = Column(DateTime)
    acknowledged_by = Column(CHAR(36), ForeignKey("users.id"))
    resolved_at = Column(DateTime)
    resolved_by = Column(CHAR(36), ForeignKey("users.id"))
    resolution_reason = Column(Text)
    dismissed_at = Column(DateTime)
    dismissed_by = Column(CHAR(36), ForeignKey("users.id"))
    dismissal_reason = Column(Text)
    alert_metadata = Column("metadata", JSON, nullable=False)
    created_at = Column(DateTime, nullable=False)
    updated_at = Column(DateTime, nullable=False)
    live_flag = Column(Boolean)


class SystemAlertRemediation(Base):
    __tablename__ = "system_alert_remediations"

    id = Column(CHAR(36), primary_key=True, server_default=text("(uuid())"))
    alert_id = Column(
        CHAR(36), ForeignKey("system_alerts.id"), nullable=False
    )
    remediated_by = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    action = Column(String(30), nullable=False)
    previous_status = Column(String(25), nullable=False)
    new_status = Column(String(25), nullable=False)
    reason = Column(Text, nullable=False)
    created_at = Column(DateTime, nullable=False)


class MonitorSettings(Base):
    __tablename__ = "monitor_settings"

    id = Column(SmallInteger, primary_key=True)
    screenshot_interval_minutes = Column(Integer, nullable=False)
    idle_threshold_minutes = Column(Integer, nullable=False)
    idle_approval_required = Column(Boolean, nullable=False)
    idle_approvers = Column(String(10), nullable=False)
    stage1_alert_minutes = Column(Integer, nullable=False)
    stage2_alert_minutes = Column(Integer, nullable=False)
    stage2_notify_employee = Column(Boolean, nullable=False)
    stage2_cc_manager = Column(Boolean, nullable=False)
    stage2_cc_hr = Column(Boolean, nullable=False)
    stage2_cc_admin = Column(Boolean, nullable=False)
    app_tracking_enabled = Column(Boolean, nullable=False)
    blur_screenshots = Column(Boolean, nullable=False, default=False, server_default=text("0"))
    screenshot_retention_days = Column(Integer, nullable=False, default=30, server_default=text("30"))
    screenshots_enabled = Column(Boolean, nullable=False, default=True, server_default=text("1"))
    updated_by = Column(CHAR(36), ForeignKey("users.id"))
    updated_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, nullable=False)


class MonitorSettingsAudit(Base):
    __tablename__ = "monitor_settings_audit"

    id = Column(CHAR(36), primary_key=True, server_default=text("(uuid())"))
    changed_by = Column(CHAR(36), ForeignKey("users.id"))
    changed_by_email = Column(String(255))
    action = Column(String(50), nullable=False)
    old_settings = Column(JSON)
    new_settings = Column(JSON)
    changes_diff = Column(JSON)
    created_at = Column(DateTime, nullable=False)


class AttendanceRecheckinRequest(Base):
    __tablename__ = "attendance_recheckin_requests"

    id = Column(
        CHAR(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
    )
    employee_id = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    attendance_id = Column(
        CHAR(36), ForeignKey("attendance_records.id"), nullable=False, unique=True
    )
    working_date = Column(Date, nullable=False)
    previous_checkout_at = Column(DateTime, nullable=False)
    requested_at = Column(DateTime, nullable=False)
    status = Column(String(20), nullable=False)
    reviewed_by = Column(CHAR(36), ForeignKey("users.id"))
    reviewed_at = Column(DateTime)
    rejection_reason = Column(Text)
    consumed_attendance_id = Column(CHAR(36), ForeignKey("attendance_records.id"))
    created_at = Column(DateTime, nullable=False)
    updated_at = Column(DateTime, nullable=False)


class Department(Base):
    __tablename__ = "departments"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    name = Column(String(100), nullable=False, unique=True)
    code = Column(String(30), unique=True, nullable=True)
    description = Column(Text, nullable=True)
    head_user_id = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True, server_default=text("1"))
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
    updated_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class Shift(Base):
    __tablename__ = "shifts"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    name = Column(String(100), nullable=False, unique=True)
    code = Column(String(30), unique=True, nullable=True)
    start_time = Column(String(10), nullable=False)
    end_time = Column(String(10), nullable=False)
    is_overnight = Column(Boolean, nullable=False, default=False, server_default=text("0"))
    grace_minutes = Column(Integer, nullable=False, default=15, server_default=text("15"))
    early_checkout_grace_minutes = Column(Integer, nullable=False, default=15, server_default=text("15"))
    break_minutes = Column(Integer, nullable=False, default=60, server_default=text("60"))
    work_days = Column(JSON, nullable=False, default=lambda: ["mon", "tue", "wed", "thu", "fri"])
    is_default = Column(Boolean, nullable=False, default=False, server_default=text("0"))
    is_active = Column(Boolean, nullable=False, default=True, server_default=text("1"))
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
    updated_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class Team(Base):
    __tablename__ = "teams"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    department_id = Column(CHAR(36), ForeignKey("departments.id"), nullable=False)
    name = Column(String(100), nullable=False)
    team_lead_id = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    description = Column(Text, nullable=True)
    is_active = Column(Boolean, nullable=False, default=True, server_default=text("1"))
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
    updated_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class Holiday(Base):
    __tablename__ = "holidays"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    name = Column(String(150), nullable=False)
    holiday_date = Column(Date, nullable=False)
    holiday_type = Column(String(30), nullable=False, default="company", server_default=text("'company'"))
    is_optional = Column(Boolean, nullable=False, default=False, server_default=text("0"))
    description = Column(Text, nullable=True)
    department_id = Column(CHAR(36), ForeignKey("departments.id"), nullable=True)
    created_by = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
    updated_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class OrganizationSettings(Base):
    __tablename__ = "organization_settings"

    id = Column(SmallInteger, primary_key=True)
    organization_name = Column(String(150), nullable=False, default="TIME DOCTOR Workspace")
    timezone = Column(String(64), nullable=False, default="Asia/Kolkata")
    work_week_days = Column(JSON, nullable=False, default=lambda: ["mon", "tue", "wed", "thu", "fri"])
    daily_work_hours_target = Column(Integer, nullable=False, default=8)
    min_password_length = Column(Integer, nullable=False, default=8)
    require_password_rotation_days = Column(Integer, nullable=False, default=90)
    session_timeout_minutes = Column(Integer, nullable=False, default=480)
    allow_manual_timesheet_adjustments = Column(Boolean, nullable=False, default=True)
    updated_by = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
    updated_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class Role(Base):
    __tablename__ = "roles"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    name = Column(String(50), nullable=False, unique=True)
    display_name = Column(String(100), nullable=False)
    description = Column(Text, nullable=True)
    is_system = Column(Boolean, nullable=False, default=True, server_default=text("1"))
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
    updated_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class Permission(Base):
    __tablename__ = "permissions"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    code = Column(String(100), nullable=False, unique=True)
    module = Column(String(60), nullable=False)
    action = Column(String(40), nullable=False)
    description = Column(String(255), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class RolePermission(Base):
    __tablename__ = "role_permissions"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    role_id = Column(CHAR(36), ForeignKey("roles.id"), nullable=False)
    permission_id = Column(CHAR(36), ForeignKey("permissions.id"), nullable=False)
    allowed = Column(Boolean, nullable=False, default=True, server_default=text("1"))
    updated_by = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    updated_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class ApplicationCategory(Base):
    __tablename__ = "application_categories"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    pattern = Column(String(255), nullable=False)
    match_type = Column(String(20), nullable=False)
    category = Column(String(20), nullable=False)
    notes = Column(String(255), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True, server_default=text("1"))
    updated_by = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
    updated_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class Timesheet(Base):
    __tablename__ = "timesheets"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    user_id = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    period_type = Column(String(20), nullable=False)
    period_start = Column(Date, nullable=False)
    period_end = Column(Date, nullable=False)
    total_work_seconds = Column(Integer, nullable=False, default=0)
    active_seconds = Column(Integer, nullable=False, default=0)
    idle_seconds = Column(Integer, nullable=False, default=0)
    break_seconds = Column(Integer, nullable=False, default=0)
    status = Column(String(20), nullable=False, default="submitted")
    reviewed_by = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    reviewed_at = Column(DateTime, nullable=True)
    review_notes = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
    updated_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class TimesheetAdjustment(Base):
    __tablename__ = "timesheet_adjustments"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    user_id = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    timesheet_id = Column(CHAR(36), ForeignKey("timesheets.id"), nullable=True)
    work_date = Column(Date, nullable=False)
    adjustment_minutes = Column(Integer, nullable=False)
    adjustment_type = Column(String(30), nullable=False, default="add_work")
    reason = Column(Text, nullable=False)
    status = Column(String(20), nullable=False, default="pending")
    requested_by = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    reviewed_by = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    reviewed_at = Column(DateTime, nullable=True)
    review_notes = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
    updated_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class AgentDevice(Base):
    __tablename__ = "agent_devices"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    user_id = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    device_id = Column(String(120), nullable=False)
    device_name = Column(String(150), nullable=False)
    os_info = Column(String(150), nullable=True)
    client_type = Column(String(30), nullable=False, default="desktop_agent")
    agent_version = Column(String(50), nullable=True)
    ip_address = Column(String(64), nullable=True)
    status = Column(String(20), nullable=False, default="online")
    is_revoked = Column(Boolean, nullable=False, default=False)
    last_heartbeat_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
    last_sync_at = Column(DateTime, nullable=True)
    sync_error_count = Column(Integer, nullable=False, default=0)
    last_error = Column(Text, nullable=True)
    metadata_json = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
    updated_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class Notification(Base):
    __tablename__ = "notifications"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    title = Column(String(200), nullable=False)
    message = Column(Text, nullable=False)
    category = Column(String(30), nullable=False, default="announcement")
    priority = Column(String(20), nullable=False, default="normal")
    target_scope = Column(String(30), nullable=False, default="all")
    target_value = Column(String(150), nullable=True)
    created_by = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    expires_at = Column(DateTime, nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class NotificationRead(Base):
    __tablename__ = "notification_reads"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    notification_id = Column(CHAR(36), ForeignKey("notifications.id"), nullable=False)
    user_id = Column(CHAR(36), ForeignKey("users.id"), nullable=False)
    read_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    actor_id = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    actor_email = Column(String(255), nullable=True)
    actor_role = Column(String(30), nullable=True)
    action = Column(String(80), nullable=False)
    module = Column(String(50), nullable=False)
    target_type = Column(String(50), nullable=True)
    target_id = Column(String(64), nullable=True)
    status = Column(String(20), nullable=False, default="success")
    ip_address = Column(String(64), nullable=True)
    user_agent = Column(String(255), nullable=True)
    details = Column(Text, nullable=True)
    metadata_json = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))


class ScreenshotAccessLog(Base):
    __tablename__ = "screenshot_access_logs"

    id = Column(CHAR(36), primary_key=True, default=lambda: str(uuid.uuid4()), server_default=text("(uuid())"))
    screenshot_id = Column(CHAR(36), nullable=False)
    employee_id = Column(CHAR(36), nullable=False)
    accessed_by = Column(CHAR(36), ForeignKey("users.id"), nullable=True)
    action = Column(String(30), nullable=False)
    reason = Column(String(300), nullable=True)
    created_at = Column(DateTime, nullable=False, server_default=text("CURRENT_TIMESTAMP(3)"))
