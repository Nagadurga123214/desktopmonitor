"""Idempotent MySQL migration and baseline seed runner for Admin Dashboard modules."""

from __future__ import annotations

import logging
from pathlib import Path
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.database import SessionLocal, engine
from app.services.activity_service import (
    PRODUCTIVE_APPS,
    PRODUCTIVE_DOMAINS,
    UNPRODUCTIVE_APPS,
    UNPRODUCTIVE_DOMAINS,
)

logger = logging.getLogger(__name__)
IST = timezone(timedelta(hours=5, minutes=30))

SQL_FILE = Path(__file__).resolve().parent.parent.parent / "database" / "20261203_admin_dashboard_modules.sql"

USER_ALTER_COLUMNS = [
    ("department_id", "char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL", "fk_users_department", "departments(id)"),
    ("team_id", "char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL", "fk_users_team", "teams(id)"),
    ("reporting_manager_id", "char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL", "fk_users_reporting_manager", "users(id)"),
    ("hr_id", "char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL", "fk_users_hr", "users(id)"),
    ("team_lead_id", "char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL", "fk_users_team_lead", "users(id)"),
    ("shift_id", "char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL", "fk_users_shift", "shifts(id)"),
    ("employment_status", "varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'full_time'", None, None),
]

MONITOR_SETTINGS_ALTER_COLUMNS = [
    ("blur_screenshots", "tinyint(1) NOT NULL DEFAULT 0"),
    ("screenshot_retention_days", "int NOT NULL DEFAULT 30"),
    ("screenshots_enabled", "tinyint(1) NOT NULL DEFAULT 1"),
]

PERMISSION_CATALOG = [
    ("dashboard.view", "Dashboard", "view", "View organization dashboard overview and telemetry KPIs"),
    ("employees.view", "Employees", "view", "View employee directory, details, and profiles"),
    ("employees.create", "Employees", "create", "Create new employee accounts and bulk import"),
    ("employees.edit", "Employees", "edit", "Edit employee roles, teams, managers, and status"),
    ("employees.delete", "Employees", "delete", "Suspend, disable, or archive employee accounts"),
    ("employees.export", "Employees", "export", "Export employee directories"),
    ("admins.manage", "Admin Governance", "manage", "Create, edit, suspend, and reset credentials for Administrator accounts"),
    ("departments.manage", "Departments & Teams", "manage", "Create/edit/delete departments, teams, and hierarchy"),
    ("attendance.view", "Attendance", "view", "View daily/weekly/monthly attendance, late, and overnight shifts"),
    ("attendance.approve", "Attendance", "approve", "Approve/reject re-check-in requests and HR checkout corrections"),
    ("timesheets.view", "Timesheets", "view", "View employee daily/weekly/monthly timesheets"),
    ("timesheets.approve", "Timesheets", "approve", "Approve or reject timesheets and manual adjustments"),
    ("productivity.manage", "Productivity", "manage", "View productivity comparison and edit app/domain rules"),
    ("screenshots.view", "Screenshots", "view", "View captured workstation screenshots and storage stats"),
    ("screenshots.delete", "Screenshots", "delete", "Delete captured screenshots with audit reason"),
    ("idle.manage", "Idle & Alerts", "manage", "Review idle approvals and remediate escalation alerts"),
    ("shifts.manage", "Shifts & Holidays", "manage", "Manage work shifts, grace rules, and company holidays"),
    ("settings.manage", "Settings", "manage", "Update organization, monitoring, and security policies"),
    ("rbac.manage", "Roles & RBAC", "manage", "Configure dynamic roles and permission matrix"),
    ("devices.manage", "Devices & Agents", "manage", "Monitor agent heartbeats and revoke workstation sessions"),
    ("reports.export", "Reports & Exports", "export", "Generate and export organization reports"),
    ("notifications.broadcast", "Notifications", "broadcast", "Broadcast announcements and policy updates"),
    ("audit.view", "Security & Audit", "view", "Inspect unified security, login, and system audit logs"),
    ("system.health", "System & Database", "view", "Inspect MySQL database health, storage metrics, and backup retention"),
]

SUPER_ADMIN_ONLY_PERMISSIONS = {"admins.manage", "system.health"}

ROLE_DEFINITIONS = [
    ("super_admin", "Super Administrator", "Full unrestricted organization, security, admin governance, and RBAC control"),
    ("admin", "Administrator", "Organization administrator with monitoring, employee, and policy management"),
    ("manager", "Manager", "Fleet and department operations oversight"),
    ("hr", "Human Resources", "Attendance corrections, re-check-ins, timesheets, and workforce policies"),
    ("team_lead", "Team Lead", "Team supervision, attendance monitoring, and alerts"),
    ("employee", "Employee", "Personal dashboard, attendance, timesheet, profile, and activity view"),
]

DEFAULT_ROLE_PERMISSION_MAP = {
    "super_admin": {code for code, _, _, _ in PERMISSION_CATALOG},
    "admin": {code for code, _, _, _ in PERMISSION_CATALOG if code not in SUPER_ADMIN_ONLY_PERMISSIONS},
    "manager": {
        "dashboard.view",
        "employees.view",
        "attendance.view",
        "timesheets.view",
        "productivity.manage",
        "screenshots.view",
        "idle.manage",
        "reports.export",
    },
    "hr": {
        "dashboard.view",
        "employees.view",
        "employees.edit",
        "employees.export",
        "attendance.view",
        "attendance.approve",
        "timesheets.view",
        "timesheets.approve",
        "shifts.manage",
        "screenshots.view",
        "idle.manage",
        "reports.export",
        "notifications.broadcast",
    },
    "team_lead": {
        "dashboard.view",
        "employees.view",
        "attendance.view",
        "timesheets.view",
        "screenshots.view",
        "idle.manage",
        "reports.export",
    },
    "employee": {
        "attendance.view",
        "timesheets.view",
    },
}


def _now_ist() -> datetime:
    return datetime.now(IST).replace(tzinfo=None)


def _column_exists(conn, table_name: str, column_name: str) -> bool:
    row = conn.execute(
        text(
            "SELECT COUNT(1) FROM INFORMATION_SCHEMA.COLUMNS "
            "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND COLUMN_NAME = :c"
        ),
        {"t": table_name, "c": column_name},
    ).scalar()
    return bool(row)


def _fk_exists(conn, table_name: str, fk_name: str) -> bool:
    row = conn.execute(
        text(
            "SELECT COUNT(1) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS "
            "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND CONSTRAINT_NAME = :fk "
            "AND CONSTRAINT_TYPE = 'FOREIGN KEY'"
        ),
        {"t": table_name, "fk": fk_name},
    ).scalar()
    return bool(row)


def _idx_exists(conn, table_name: str, idx_name: str) -> bool:
    row = conn.execute(
        text(
            "SELECT COUNT(1) FROM INFORMATION_SCHEMA.STATISTICS "
            "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :t AND INDEX_NAME = :idx"
        ),
        {"t": table_name, "idx": idx_name},
    ).scalar()
    return bool(row)


def _strip_sql_comments(sql_text: str) -> str:
    lines = []
    for line in sql_text.splitlines():
        stripped = line.strip()
        if stripped.startswith("--") or stripped.upper().startswith("USE "):
            continue
        lines.append(line)
    return "\n".join(lines)


def run_admin_migrations(target_engine: Engine = engine, seed_only: bool = False) -> None:
    """Apply all additive Admin Dashboard tables, columns, indexes, and baseline seed rows idempotently."""
    if not seed_only:
        clean_sql = _strip_sql_comments(SQL_FILE.read_text(encoding="utf-8"))
        statements = [s.strip() for s in clean_sql.split(";") if s.strip()]

        with target_engine.begin() as conn:
            for stmt in statements:
                conn.execute(text(stmt))

    db: Session = SessionLocal()
    try:
        seed_admin_baseline(db)
    finally:
        db.close()


def seed_admin_baseline(db: Session) -> None:
    """Seed singleton org settings, default shift, RBAC catalog, departments from users, and app categories."""
    now = _now_ist()

    # 1. Organization settings singleton (id=1)
    org_exists = db.execute(text("SELECT COUNT(1) FROM `organization_settings` WHERE id = 1")).scalar()
    if not org_exists:
        db.execute(
            text(
                "INSERT INTO `organization_settings` "
                "(id, organization_name, timezone, work_week_days, daily_work_hours_target, "
                "min_password_length, require_password_rotation_days, session_timeout_minutes, "
                "allow_manual_timesheet_adjustments, created_at, updated_at) "
                "VALUES (1, 'TIME DOCTOR Workspace', 'Asia/Kolkata', "
                "JSON_ARRAY('mon','tue','wed','thu','fri'), 8, 8, 90, 480, 1, :now, :now)"
            ),
            {"now": now},
        )

    # 2. Default General Shift
    shift_exists = db.execute(text("SELECT id FROM `shifts` WHERE is_default = 1 LIMIT 1")).scalar()
    if not shift_exists:
        any_shift = db.execute(text("SELECT id FROM `shifts` LIMIT 1")).scalar()
        if not any_shift:
            default_shift_id = str(uuid.uuid4())
            db.execute(
                text(
                    "INSERT INTO `shifts` "
                    "(id, name, code, start_time, end_time, is_overnight, grace_minutes, "
                    "early_checkout_grace_minutes, break_minutes, work_days, is_default, is_active, created_at, updated_at) "
                    "VALUES (:id, 'General Day Shift', 'GEN-DAY', '09:30', '18:30', 0, 15, 15, 60, "
                    "JSON_ARRAY('mon','tue','wed','thu','fri'), 1, 1, :now, :now)"
                ),
                {"id": default_shift_id, "now": now},
            )
            shift_exists = default_shift_id
    else:
        default_shift_id = shift_exists

    # 3. Departments synced from existing non-empty users.department values (without overwriting users.department)
    dept_rows = db.execute(
        text("SELECT DISTINCT TRIM(department) AS dept FROM `users` WHERE department IS NOT NULL AND TRIM(department) <> ''")
    ).fetchall()
    for (dept_name,) in dept_rows:
        existing_dept_id = db.execute(
            text("SELECT id FROM `departments` WHERE LOWER(name) = LOWER(:name) LIMIT 1"),
            {"name": dept_name},
        ).scalar()
        if not existing_dept_id:
            existing_dept_id = str(uuid.uuid4())
            code = "".join(ch for ch in dept_name.upper() if ch.isalnum())[:8] or "DEPT"
            dup_code = db.execute(text("SELECT COUNT(1) FROM `departments` WHERE code = :c"), {"c": code}).scalar()
            if dup_code:
                code = f"{code[:5]}{existing_dept_id[:3].upper()}"
            db.execute(
                text(
                    "INSERT INTO `departments` (id, name, code, is_active, created_at, updated_at) "
                    "VALUES (:id, :name, :code, 1, :now, :now)"
                ),
                {"id": existing_dept_id, "name": dept_name, "code": code, "now": now},
            )
        db.execute(
            text(
                "UPDATE `users` SET department_id = :dept_id "
                "WHERE department_id IS NULL AND TRIM(COALESCE(department, '')) = :dept_name"
            ),
            {"dept_id": existing_dept_id, "dept_name": dept_name},
        )

    # Link unassigned shifts gently only where shift_id is NULL if default exists
    if shift_exists:
        db.execute(
            text("UPDATE `users` SET shift_id = :sid WHERE shift_id IS NULL"),
            {"sid": shift_exists},
        )

    # 4. Seed RBAC Roles, Permissions, and Role Permissions
    role_id_map: dict[str, str] = {}
    for name, display_name, desc in ROLE_DEFINITIONS:
        rid = db.execute(text("SELECT id FROM `roles` WHERE name = :n"), {"n": name}).scalar()
        if not rid:
            rid = str(uuid.uuid4())
            db.execute(
                text(
                    "INSERT INTO `roles` (id, name, display_name, description, is_system, created_at, updated_at) "
                    "VALUES (:id, :n, :dn, :d, 1, :now, :now)"
                ),
                {"id": rid, "n": name, "dn": display_name, "d": desc, "now": now},
            )
        role_id_map[name] = rid

    perm_id_map: dict[str, str] = {}
    for code, module, action, desc in PERMISSION_CATALOG:
        pid = db.execute(text("SELECT id FROM `permissions` WHERE code = :c"), {"c": code}).scalar()
        if not pid:
            pid = str(uuid.uuid4())
            db.execute(
                text(
                    "INSERT INTO `permissions` (id, code, module, action, description, created_at) "
                    "VALUES (:id, :c, :m, :a, :d, :now)"
                ),
                {"id": pid, "c": code, "m": module, "a": action, "d": desc, "now": now},
            )
        perm_id_map[code] = pid

    for role_name, allowed_codes in DEFAULT_ROLE_PERMISSION_MAP.items():
        rid = role_id_map[role_name]
        for code, pid in perm_id_map.items():
            exists_rp = db.execute(
                text("SELECT COUNT(1) FROM `role_permissions` WHERE role_id = :rid AND permission_id = :pid"),
                {"rid": rid, "pid": pid},
            ).scalar()
            if not exists_rp:
                db.execute(
                    text(
                        "INSERT INTO `role_permissions` (id, role_id, permission_id, allowed, updated_at) "
                        "VALUES (:id, :rid, :pid, :allowed, :now)"
                    ),
                    {"id": str(uuid.uuid4()), "rid": rid, "pid": pid, "allowed": 1 if code in allowed_codes else 0, "now": now},
                )

    # 5. Seed Application & Domain Categories cleanly from activity_service defaults if empty
    cat_count = db.execute(text("SELECT COUNT(1) FROM `application_categories`")).scalar()
    if not cat_count:
        seed_rules = []
        for d in sorted(PRODUCTIVE_DOMAINS):
            seed_rules.append(("domain", d, "productive", "Default development/work domain"))
        for d in sorted(UNPRODUCTIVE_DOMAINS):
            seed_rules.append(("domain", d, "unproductive", "Default entertainment/social domain"))
        for a in sorted(PRODUCTIVE_APPS):
            seed_rules.append(("app", a, "productive", "Default work application"))
        for a in sorted(UNPRODUCTIVE_APPS):
            seed_rules.append(("app", a, "unproductive", "Default entertainment/gaming application"))

        for match_type, pattern, category, notes in seed_rules:
            db.execute(
                text(
                    "INSERT INTO `application_categories` "
                    "(id, pattern, match_type, category, notes, is_active, created_at, updated_at) "
                    "VALUES (:id, :pattern, :match_type, :category, :notes, 1, :now, :now)"
                ),
                {
                    "id": str(uuid.uuid4()),
                    "pattern": pattern,
                    "match_type": match_type,
                    "category": category,
                    "notes": notes,
                    "now": now,
                },
            )

    db.commit()


if __name__ == "__main__":
    import sys

    seed_only = "--seed-only" in sys.argv[1:]
    run_admin_migrations(seed_only=seed_only)
    print("Admin Dashboard MySQL migration & baseline seed completed successfully.")
