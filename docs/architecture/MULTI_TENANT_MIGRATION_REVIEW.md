# TIME DOCTOR – Multi-Tenant Migration Safety Review (`MULTI_TENANT_MIGRATION_REVIEW.md`)

**Migration Script:** [20261203_multi_tenant_technomold.sql](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/database/20261203_multi_tenant_technomold.sql)  
**Target Database:** `time_doctor_db` (MySQL 8.0+, `InnoDB`, `utf8mb4` / `utf8mb4_unicode_ci`)  
**Execution Status:** **NOT EXECUTED** (Audit & review artifact only; awaiting human approval).

---

## 1. Summary of Safety Corrections Incorporated

1. **Hard `SIGNAL SQLSTATE '45000'` Pre-`NOT NULL` Gate (`sp_mt_assert_not_null_ready`):** Stops migration immediately if **any** of the 23 tenant-owned tables contains a single `NULL organization_id` row, reporting the exact offending table and count.
2. **Pre-Backfill Orphan Prechecks (`sp_mt_check_orphans`):** Inspects all **14 child tables** (`app_usage`, `screenshots`, `agent_devices`, `attendance_corrections`, `attendance_recheckin_requests`, `timesheets`, `timesheet_adjustments`, `idle_sessions`, `idle_approvals`, `system_alerts`, `system_alert_remediations`, `notifications`, `notification_reads`, `screenshot_access_logs`) before backfill and halts via `SIGNAL` on any broken parent user/session/shift reference (distinguishing historical deleted-screenshot logs on `screenshot_access_logs`).
3. **Complete User-Role Mapping Gate (`sp_mt_verify_users_mapped`):** Prints per-`(role, account_status)` counts across `employee`, `hr`, `admin`, `super_admin`, `manager`, and `team_lead`, and aborts via `SIGNAL` if any account is `NULL` or non-TechnoMold or if `organizations` count != `1`.
4. **Full Parent-Child Cross-Organization Consistency Gate (`sp_mt_verify_cross_org_consistency`):** Evaluates **57 parent-child foreign-key joins** (including nullable manager/HR/team-lead/department/shift/reviewer/category/audit links) and aborts if `v_mismatch > 0`.
5. **Composite Cross-Tenant Consistency Foreign Keys (`23` Constraints):** Adds **6** `(organization_id, id)` parent unique keys and **23** composite FKs (`fk_<table>_org_<col>`) on strict `NOT NULL` parent-child edges while preserving all **58** existing single-column FKs untouched.
6. **Create-Before-Drop Unique Index Replacement (`sp_mt_check_unique_replacement_ready` + `sp_mt_assert`):** Pre-checks duplicate composite tuples and `idx_teams_department_id`, creates each new composite unique key first, asserts it exists in `INFORMATION_SCHEMA.STATISTICS`, and **only then** drops the legacy single-column unique key.
7. **Settings Primary-Key Widening Verification:** Pre-checks zero incoming FKs reference `organization_settings` or `monitor_settings`, widens `id` from `TINYINT` to `INT NOT NULL AUTO_INCREMENT` (keeping `id=1` intact), adds `UNIQUE(organization_id)`, and validates `DATA_TYPE = 'int'` + `auto_increment` post-migration.
8. **Exact 28-Table Before/After Row Comparison (`tmp_mt_table_counts`):** Snapshots pre-migration counts for all **28 existing tables** and outputs `(seq_no, table_name, table_category, before_rows, after_rows, row_delta, technomold_rows, null_org_rows)` post-migration, halting if `after_rows < before_rows`.
9. **6-Point Hard Post-Migration Validation (`sp_mt_post_validation`):** Asserts `1` active TechnoMold organization, `23` `NOT NULL` tenant columns (`0` `NULL`s), `0` cross-org mismatches, `25` `fk_<table>_organization` + `23` composite FKs + all `58` original FKs (`>= 106` total FKs), `18` multi-tenant unique keys, and `18` performance indexes.
10. **Implicit DDL Commit & Backup Warning:** Documents MySQL 8.0 DDL auto-commit semantics and explains why reverse DDL cannot replace a pre-migration `mysqldump`.

---

## 2. Every `CREATE TABLE` Statement

### 2.1 `organizations` (Created Once with `IF NOT EXISTS`)
- `id CHAR(36) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (uuid())` (`PRIMARY KEY`)
- `name VARCHAR(150) COLLATE utf8mb4_unicode_ci NOT NULL` (`UNIQUE KEY uq_organizations_name`)
- `slug VARCHAR(100) COLLATE utf8mb4_unicode_ci NOT NULL` (`UNIQUE KEY uq_organizations_slug`)
- `status VARCHAR(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active'` (`KEY idx_organizations_status`)
- `primary_domain VARCHAR(150) NULL`, `employee_limit INT NULL`
- `suspended_at DATETIME(3) NULL`, `suspension_reason VARCHAR(300) NULL`
- `created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)`, `updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)`
- **Seed:** Inserts **only** `'TechnoMold IT Solutions Pvt Ltd'` (`slug = 'technomold'`, stable default UUID `10000000-0000-4000-8000-000000000001` via `WHERE NOT EXISTS`).

*(Temporary validation procedures `sp_mt_*` and temporary table `tmp_mt_table_counts` are dropped automatically in Section 7 so zero helper artifacts remain.)*

---

## 3. Every `ALTER TABLE` Statement & `organization_id` Scope

1. **23 Strictly Tenant-Owned Tables (`ALTER TABLE ... ADD COLUMN organization_id CHAR(36) DEFAULT NULL` -> Backfill -> Guarded `MODIFY COLUMN ... NOT NULL`):**
   `users`, `departments`, `teams`, `shifts`, `holidays`, `organization_settings`, `monitor_settings`, `monitor_settings_audit`, `attendance_records`, `attendance_corrections`, `attendance_recheckin_requests`, `timesheets`, `timesheet_adjustments`, `app_usage`, `screenshots`, `screenshot_access_logs`, `idle_sessions`, `idle_approvals`, `system_alerts`, `system_alert_remediations`, `agent_devices`, `notifications`, `notification_reads`.
2. **2 Hybrid Tables (`DEFAULT NULL` preserved post-backfill):**
   `application_categories` (67 rules mapped to TechnoMold; NULL allowed for future global default templates) and `audit_logs` (37 rows mapped to TechnoMold; NULL allowed for future platform-level Super Admin logs).
3. **3 Unmodified Global RBAC Tables:**
   `roles`, `permissions`, `role_permissions`.
4. **Settings Table PK Widening (`organization_settings` & `monitor_settings`):**
   - `ALTER TABLE organization_settings MODIFY COLUMN id int NOT NULL AUTO_INCREMENT`
   - `ALTER TABLE monitor_settings MODIFY COLUMN id int NOT NULL AUTO_INCREMENT`
   - Pre-check asserts 0 incoming FKs reference either table; preserves `id=1` row, `PRIMARY KEY (id)`, and sets next `AUTO_INCREMENT = 2`, eliminating the `TINYINT` (127-tenant) limit.

---

## 4. All Index Changes (`18` Multi-Tenant Unique Keys + `18` Performance Indexes)

### 4.1 Safe Replacement of Legacy Global Unique Indexes (`Create First -> Verify -> Drop`)
| Table | New Replacement Unique Key | Legacy Unique Key Dropped After Verification |
|---|---|---|
| `users` | `uq_users_org_employee_code` (`organization_id`, `employee_code`) | `uq_users_employee_code` |
| `departments` | `uq_departments_org_name` (`organization_id`, `name`) | `uq_departments_name` |
| `departments` | `uq_departments_org_code` (`organization_id`, `code`) | `uq_departments_code` |
| `teams` | `uq_teams_org_dept_name` (`organization_id`, `department_id`, `name`) | `uq_teams_dept_name` *(verified `idx_teams_department_id` keeps FK intact)* |
| `shifts` | `uq_shifts_org_name` (`organization_id`, `name`) | `uq_shifts_name` |
| `shifts` | `uq_shifts_org_code` (`organization_id`, `code`) | `uq_shifts_code` |
| `holidays` | `uq_holidays_org_date_name` (`organization_id`, `holiday_date`, `name`) | `uq_holiday_date_name` |
| `application_categories` | `uq_app_cat_org_match` (`organization_id`, `match_type`, `pattern`) | `uq_app_cat_match` |
| `organization_settings` | `uq_org_settings_organization_id` (`organization_id`) | — |
| `monitor_settings` | `uq_monitor_settings_organization_id` (`organization_id`) | — |

*(Global `users.uq_users_email` remains intact for unambiguous email authentication.)*

### 4.2 Parent Unique Keys for Composite FKs (`6` Keys) & Performance Indexes (`18` Indexes)
- **Parent Unique Keys:** `uq_users_org_id`, `uq_departments_org_id`, `uq_attendance_records_org_id`, `uq_idle_sessions_org_id`, `uq_system_alerts_org_id`, `uq_notifications_org_id` on `(organization_id, id)`.
- **Performance Indexes (`18`):** `idx_users_org_status`, `idx_att_records_org_work_date`, `idx_att_corrections_org`, `idx_att_recheckin_org_date`, `idx_timesheets_org_period`, `idx_timesheet_adj_org`, `idx_app_usage_org_started`, `idx_screenshots_org_captured`, `idx_ss_access_logs_org`, `idx_idle_sessions_org_status`, `idx_idle_approvals_org_status`, `idx_system_alerts_org_status`, `idx_alert_remediations_org`, `idx_agent_devices_org_status`, `idx_monitor_settings_audit_org`, `idx_notifications_org_active`, `idx_notification_reads_org`, `idx_audit_logs_org_created`.

---

## 5. All Foreign-Key Changes (`58` Existing Preserved + `48` New = `106` Total)

1. **Preserved Existing Foreign Keys:** All **58** existing single-column FKs remain completely intact.
2. **25 Direct Organization Foreign Keys (`fk_<table>_organization`):** `ON DELETE RESTRICT ON UPDATE CASCADE` on the 23 tenant-owned tables; `ON DELETE SET NULL ON UPDATE CASCADE` on `application_categories` and `audit_logs`.
3. **23 Composite Cross-Organization Consistency Foreign Keys:**
   - **Enforced in MySQL InnoDB (`NOT NULL` edges):**
     - `teams`: `(organization_id, department_id)` -> `departments(organization_id, id)` (`RESTRICT`)
     - `attendance_records`: `(organization_id, user_id)` -> `users(organization_id, id)` (`RESTRICT`)
     - `attendance_corrections`: `(organization_id, attendance_id)` & `(organization_id, user_id)` (`RESTRICT`)
     - `attendance_recheckin_requests`: `(organization_id, employee_id)` & `(organization_id, attendance_id)` (`RESTRICT`)
     - `timesheets`: `(organization_id, user_id)` (`CASCADE` matching `fk_timesheets_user`)
     - `timesheet_adjustments`: `(organization_id, user_id)` (`CASCADE` matching `fk_ts_adj_user`) & `(organization_id, requested_by)` (`RESTRICT`)
     - `app_usage`: `(organization_id, user_id)` & `(organization_id, attendance_id)` (`RESTRICT`)
     - `screenshots`: `(organization_id, employee_id)` (`RESTRICT`)
     - `idle_sessions`: `(organization_id, user_id)` (`RESTRICT`)
     - `idle_approvals`: `(organization_id, idle_session_id)` & `(organization_id, user_id)` (`RESTRICT`)
     - `system_alerts`: `(organization_id, idle_session_id)`, `(organization_id, user_id)`, `(organization_id, recipient_id)` (`RESTRICT`)
     - `system_alert_remediations`: `(organization_id, alert_id)` & `(organization_id, remediated_by)` (`RESTRICT`)
     - `agent_devices`: `(organization_id, user_id)` (`CASCADE` matching `fk_agent_devices_user`)
     - `notification_reads`: `(organization_id, notification_id)` & `(organization_id, user_id)` (`CASCADE` matching `fk_notif_reads_*`)
   - **Why Nullable / `ON DELETE SET NULL` FKs Are Not Composite FKs:** InnoDB forbids `ON DELETE SET NULL` when a composite FK contains `NOT NULL organization_id` (parent deletion cannot set `organization_id = NULL`). Those nullable references (`department_id`, `team_id`, `shift_id`, `reporting_manager_id`, `hr_id`, `team_lead_id`, `reviewed_by`, `corrected_by`, `changed_by`, `updated_by`, `created_by`, `idle_sessions.attendance_id`, `timesheet_adjustments.timesheet_id`, etc.) are verified via `sp_mt_verify_cross_org_consistency()` at migration time and enforced in FastAPI service code at runtime.

---

## 6. Historical Backfill Order & Expected Before/After Row Counts

All existing records map deterministically to TechnoMold (`@technomold_org_id`) in parent-before-child tiers: **Tier 1** (settings, `departments`, `shifts`, `application_categories`) -> **Tier 2** (`teams`, `holidays`, `users`, `agent_devices`) -> **Tier 3** (`attendance_*`, `timesheets*`) -> **Tier 4** (`app_usage`, `screenshots*`, `idle_*`, `system_alert*`) -> **Tier 5** (`notifications*`, `monitor_settings_audit`, `audit_logs`).

Expected table comparison emitted by `sp_mt_post_validation`:
- **23 tenant-owned tables:** `after_rows = before_rows`, `technomold_rows = after_rows`, `null_org_rows = 0`.
- **2 hybrid tables (`application_categories` = 67, `audit_logs` = 37+):** `after_rows = before_rows`, `technomold_rows = after_rows`, `null_org_rows = 0`.
- **3 global RBAC tables (`roles` = 6, `permissions` = 24, `role_permissions` = 144):** unchanged.
- **`organizations`:** `1` active row (`technomold`).

---

## 7. MySQL Implicit DDL Commits & Why Rollback Script != Backup Substitute

1. **No Atomic DDL Transactions in MySQL:** Every `CREATE TABLE`, `ALTER TABLE`, `CREATE INDEX`, `DROP INDEX`, `CREATE PROCEDURE`, and `DROP PROCEDURE` triggers an **implicit `COMMIT`**. If Step 15 fails after Steps 1–14 have executed, Steps 1–14 remain permanently committed.
2. **Rollback Script Limitations:** Section 8 can reverse the schema **only** if:
   - FastAPI services using `organization_id` are shut down first.
   - No second organization with overlapping department/shift/holiday/employee codes was added (otherwise restoring global unique keys fails with Error `1062`).
   - Settings `id` never exceeded `127` (`TINYINT` rollback intentionally omitted).
3. **Mandatory Recovery Strategy:** Always capture and verify a pre-migration dump before execution:
   ```bash
   mysqldump --single-transaction --routines --triggers --hex-blob time_doctor_db > time_doctor_db_pre_multitenant_backup.sql
   ```

---

## 8. Unresolved Migration Risks Requiring Human Review Before Approval

1. **Zero-Default `NOT NULL` Write Cutover Window:** Once `MODIFY COLUMN organization_id NOT NULL` executes without a default value, the un-migrated FastAPI backend does not supply `organization_id` on new inserts (`app_usage`, `attendance_records`, `screenshots`, `audit_logs`, etc.) and will fail with MySQL Error `1364`. **Required SOP:** Backup `time_doctor_db` -> stop FastAPI & Desktop Agent -> execute SQL in MySQL Workbench -> confirm `sp_mt_post_validation` reports green -> deploy Phase 1B multi-tenant backend immediately before restarting services.
2. **Concurrent Background Agent Flushes Mid-Migration:** If the desktop agent is left running during migration, `app_usage` rows inserted between Section 4 backfill and Section 5 `sp_mt_assert_not_null_ready()` will correctly trigger `HARD NOT NULL GATE BLOCKED` so no `NULL` leaks in. Pausing FastAPI prevents this.
3. **Future Platform-Only `super_admin` Account:** In Phase 1, `users.organization_id` is `NOT NULL` and maps TechnoMold's `super_admin` to TechnoMold. Adding a company-less platform Super Admin in a later SaaS phase will require a single `ALTER TABLE users MODIFY COLUMN organization_id char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL`.
4. **Live `mysqldump` Backup & Staging Dry-Run:** Run first against a restored copy of `time_doctor_db` (or `time_doctor_test_structure`) before executing in production Workbench.
