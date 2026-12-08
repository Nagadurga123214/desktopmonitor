# TIME DOCTOR – DATABASE CHANGES REPORT

**Database:** `time_doctor_db` (MySQL 8.0, `utf8mb4_unicode_ci`)  
**Migration Script:** [20261203_admin_dashboard_modules.sql](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/database/20261203_admin_dashboard_modules.sql)  
**Baseline Seed Runner:** [migrations_admin.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/migrations_admin.py) (`--seed-only`)  
**Result:** Expanded `time_doctor_db` cleanly from **12** to **28 tables**. Zero existing rows dropped, truncated, or overwritten.

---

## 1. New Tables Created (16 Tables)

| # | Table | Purpose | Key Foreign Keys / Unique Constraints |
|---|---|---|---|
| 1 | `departments` | Normalized company departments (`name`, `code`, `head_user_id`, `is_active`) | `fk_departments_head_user -> users(id)`, unique `name`, `code` |
| 2 | `shifts` | Work schedules (`start_time`, `end_time`, `is_overnight`, `grace_minutes`, `early_checkout_grace_minutes`, `work_days`, `is_default`) | Unique `name`, `code` |
| 3 | `teams` | Teams within departments (`department_id`, `team_lead_id`, `is_active`) | `fk_teams_department -> departments(id)`, `fk_teams_team_lead -> users(id)`, unique `(department_id, name)` |
| 4 | `holidays` | Company/national/regional holiday calendar (`holiday_date`, `holiday_type`, `department_id`) | `fk_holidays_department -> departments(id)`, unique `(holiday_date, name)` |
| 5 | `organization_settings` | Singleton organization & password/security policy (`id=1`) | `fk_org_settings_updated_by -> users(id)` |
| 6 | `roles` | Dynamic RBAC role catalog (`super_admin`, `admin`, `manager`, `hr`, `team_lead`, `employee`) | Unique `name` |
| 7 | `permissions` | Fine-grained module/action permission catalog (22 seeded codes) | Unique `code` |
| 8 | `role_permissions` | Boolean permission matrix mapping `roles` x `permissions` | `fk_role_permissions_role -> roles(id)`, `fk_role_permissions_perm -> permissions(id)` |
| 9 | `application_categories` | Configurable app/domain productivity rules (`productive` / `unproductive` / `neutral`) | Unique `(match_type, pattern)`, `fk_app_cat_updated_by -> users(id)` |
| 10 | `timesheets` | Reviewed employee timesheets per Daily/Weekly/Monthly period | `fk_timesheets_user -> users(id)`, unique `(user_id, period_type, period_start, period_end)` |
| 11 | `timesheet_adjustments` | Manual time adjustment requests & approval status | `fk_ts_adj_user -> users(id)`, `fk_ts_adj_timesheet -> timesheets(id)` |
| 12 | `agent_devices` | Desktop Agent & Extension device inventory, heartbeats, versions, sync errors, revocation | `fk_agent_devices_user -> users(id)`, unique `(user_id, device_id, client_type)` |
| 13 | `notifications` | Admin broadcast notifications scoped to all/role/department/team/user | `fk_notifications_created_by -> users(id)` |
| 14 | `notification_reads` | Per-user read receipts for broadcast notifications | `fk_notif_reads_notif -> notifications(id)`, unique `(notification_id, user_id)` |
| 15 | `audit_logs` | Unified security, login history, RBAC, and Admin mutation audit trail | `fk_audit_logs_actor -> users(id)` |
| 16 | `screenshot_access_logs` | Audit trail for protected screenshot image previews and deletions | `fk_ss_access_accessed_by -> users(id)` |

---

## 2. Additive Columns on Existing Tables

### `users` (7 Nullable/Defaulted Columns Added)
- `department_id` (`CHAR(36)`, FK -> `departments(id)`)
- `team_id` (`CHAR(36)`, FK -> `teams(id)`)
- `reporting_manager_id` (`CHAR(36)`, FK -> `users(id)`)
- `hr_id` (`CHAR(36)`, FK -> `users(id)`)
- `team_lead_id` (`CHAR(36)`, FK -> `users(id)`)
- `shift_id` (`CHAR(36)`, FK -> `shifts(id)`)
- `employment_status` (`VARCHAR(30) NOT NULL DEFAULT 'full_time'`)

### `monitor_settings` (3 Policy Columns Added)
- `blur_screenshots` (`TINYINT(1) NOT NULL DEFAULT 0`)
- `screenshot_retention_days` (`INT NOT NULL DEFAULT 30`)
- `screenshots_enabled` (`TINYINT(1) NOT NULL DEFAULT 1`)

---

## 3. Verified Live Seed & Preservation Check (`time_doctor_db`)

Verified post-migration & post-test row counts in MySQL:
- Existing production data preserved intact: `users` = **8** (all linked to matching `department_id` & default `shift_id`), `attendance_records` = **14**, `app_usage` = **945**, `screenshots` = **38**, `idle_sessions` = **49**, `idle_approvals` = **18**
- Seeded baseline data: `departments` = **5**, `shifts` = **1** (`General Day Shift`), `roles` = **6**, `permissions` = **22**, `role_permissions` = **132**, `organization_settings` = **1**, `application_categories` = **67**
- SQLAlchemy schema check (`check_schema.py`): **NULLABILITY CHECK: PASSED** across all 28 mapped tables.
