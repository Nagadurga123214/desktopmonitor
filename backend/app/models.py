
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
