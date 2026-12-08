# TIME DOCTOR – Multi-Tenant Implementation & TechnoMold Migration Plan (`MULTI_TENANT_IMPLEMENTATION_PLAN.md`)

**Target Outcome:** Convert TIME DOCTOR into a tenant-isolated architecture initially populated and validated **only** for **TechnoMold IT Solutions Pvt Ltd**, ensuring zero regression across all existing TechnoMold users, attendance shifts, app/web telemetry, screenshots, idle alerts, and dashboards. External company onboarding and subscription billing remain out of scope for Phase 1.

---

## 1. Existing TechnoMold Migration Strategy (Zero Data Loss)

### 1.1 Pre-Check & Safety Constraint (`HAS_DDL_GRANTS = False`)
- Our live MySQL inspection confirmed the backend `.env` application DB user has DML-only privileges (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) and **cannot** execute DDL (`CREATE TABLE`, `ALTER TABLE`).
- Therefore, identical to `20261203_admin_dashboard_modules.sql`, the SQL DDL + backfill script must be executed via the administrative **MySQL Workbench** connection BEFORE restarting FastAPI with updated SQLAlchemy models.

### 1.2 Step-by-Step Safe SQL Migration Sequence (TechnoMold-First)
1. **Create `organizations` Table & Insert TechnoMold as Tenant #1:**
   - Generate deterministic or UUID v4 ID (`@technomold_org_id = UUID()`), `name = 'TechnoMold IT Solutions Pvt Ltd'` (sourced/aligned with `organization_settings.organization_name`), `slug = 'technomold'`, `status = 'active'`.
2. **Add Nullable `organization_id CHAR(36) NULL` Columns First (Zero Lock / Zero Failure on Live Data):**
   - Add `organization_id` to all 25 existing tenant/hybrid tables while existing TechnoMold processes continue running safely.
3. **Backfill 100% of Historical Records to `@technomold_org_id`:**
   - Update all 9 existing `users` (`employee=6`, `hr=1`, `admin=1`, `super_admin=1`) -> `SET organization_id = @technomold_org_id WHERE organization_id IS NULL`.
   - Backfill all 5 `departments`, `teams`, `shifts`, `holidays`, 14 `attendance_records`, 2 `attendance_corrections`, 4 `attendance_recheckin_requests`, `timesheets`, 1 `timesheet_adjustments`, 1,343+ `app_usage`, 67 `application_categories`, 38 `screenshots`, `screenshot_access_logs`, 76 `idle_sessions`, 21 `idle_approvals`, 31 `system_alerts`, 39 `system_alert_remediations`, `agent_devices`, 1 `monitor_settings`, 1 `monitor_settings_audit`, 1 `organization_settings`, `notifications`, `notification_reads`, and 37 `audit_logs` -> `SET organization_id = @technomold_org_id WHERE organization_id IS NULL`.
   - **Important:** Preserve every existing primary key (`users.id`, `employee_code`, `attendance_records.id`, `screenshots.file_path`, relationships `reporting_manager_id`, `hr_id`, `team_lead_id`, `shift_id`, `department_id`, `team_id`).
4. **Enforce `NOT NULL`, Indexes & Foreign Keys (Prevent Orphan/NULL Tenant Rows):**
   - Verify `SELECT COUNT(1) FROM <table> WHERE organization_id IS NULL` equals `0` for all 23 strictly tenant-owned tables.
   - Alter those 22 operational tables + `users` (if keeping `users.organization_id` nullable only for future non-tenant platform super admins, keep `CHECK`/trigger or enforce in app layer while leaving existing TechnoMold `super_admin` linked to TechnoMold or platform cleanly!). Wait: keeping `users.organization_id` `NOT NULL` for non-`super_admin` and populated with `@technomold_org_id` for TechnoMold's existing `super_admin` guarantees **zero NULL organization IDs** for TechnoMold today while supporting `organization_id IS NULL` if a future platform-only `super_admin` is added!
   - Add foreign keys `FK_<table>_organization` -> `organizations(id)` and composite unique keys `(organization_id, name)` / `(organization_id, code)` / `(organization_id, employee_code)` / `UNIQUE(organization_id)` on `monitor_settings` & `organization_settings`.
5. **Post-Migration Verification Queries:**
   - Confirm `organizations` has exact count `= 1` (`technomold`).
   - Confirm zero NULL `organization_id` rows across all tenant tables.
   - Confirm live app/agent writes continue seamlessly.

---

## 2. Phased Code Implementation Plan

### Phase 1A – Schema Migration & SQLAlchemy Models
- Create `TIME_DOCTOR/backend/migrations/20261203_multi_tenant_technomold.sql` (idempotent MySQL DDL + TechnoMold backfill).
- Execute via MySQL Workbench against `time_doctor_db`.
- Add `Organization` ORM model and `organization_id` mapped columns/relationships/composite uniques in [models.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/models.py).

### Phase 1B – Auth, Tenant Context & Security Isolation (Backend)
- Update `POST /auth/login` in [auth.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/auth.py) to check `Organization.status == 'active'` and include `"organization_id"` and `"organization_slug"` in JWT claims and `UserOut`.
- Update `get_current_user` & add `get_current_org_id` / `require_active_organization` dependencies in [deps.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/deps.py) verifying JWT `organization_id == User.organization_id` and active organization status on every authenticated call.
- Refactor `MonitorSettings.id == 1` & `OrganizationSettings.id == 1` singletons across `settings_service.py`, `admin_ops_service.py`, `activity_service.py`, `idle_service.py`, `screenshot_service.py`, `reports.py`, and `super_admin_service.py` to query `.filter_by(organization_id=org_id)`.
- Add mandatory `organization_id` scoping to **all** queries and writes in:
  - `users.py`, `admin.py`, `attendance.py`, `idle.py`, `screenshots.py`, `activities.py`, `reports.py`, `search.py`, `super_admin.py`
  - `admin_dashboard_service.py`, `admin_ops_service.py`, `attendance_service.py`, `activity_service.py`, `idle_service.py`, `approval_service.py`, `screenshot_service.py`, `search_service.py`
- Require authentication & same-organization verification on `/auth/avatars/{user_id}` and `/screenshots/{id}/image`.
- Scope branding & storage helpers (`r2_service.py`, `admin_ops_service.py`) by `organization_id` while preserving backward-compatible read resolution for TechnoMold's existing screenshots and logo.

### Phase 1C – Frontend, Desktop Agent & Extension Alignment
- Include `organization_id`, `organization_name`, `organization_slug` in `AuthContext.jsx` user state and header badge / profile security summary.
- Ensure `agent.py` & `background.js` track `organization_id` alongside `owner_user_id` in local queues and clear/pause immediately if `403` suspended-org or account mismatch occurs.
- Keep Electron `auth:sync-token` seamless for TechnoMold users.

---

## 3. Testing & Deployment Requirements
1. **Regression Tests (Mandatory Before Completion):**
   - Run all 9 existing TechnoMold MySQL & API test suites (`test_super_admin_mysql.py`, `test_suspension_mysql.py`, `test_user_approvals_mysql.py`, `test_admin_modules_mysql.py`, `test_search_mysql.py`, `test_attendance_api.py`, `test_attendance_mysql.py`, `test_profile_mysql.py`, `test_app_usage_mysql.py`).
2. **New Savepoint-Isolated Cross-Tenant Isolation Suite (`test_multi_tenant_isolation_mysql.py`):**
   - Using rolled-back savepoints ONLY (creating temporary Tenant B strictly inside the uncommitted test transaction so **zero** extra companies ever touch production `time_doctor_db`):
     - Verify Tenant A (`technomold`) Admin/HR/Manager/Team Lead/Employee receives `403`/`404` when querying Tenant B users, attendance, screenshots, screenshot images, usage, idle approvals, exports, search, or notifications.
     - Verify JWT `organization_id` spoofing / body payload `organization_id` injection is blocked/ignored.
     - Verify suspended organization (`status = 'suspended'`) immediately blocks login and all active JWTs (`403`).
     - Verify cross-tenant `POST /activities/batch` with another org's `attendance_id` fails cleanly (`403`/`404`).
     - Verify Tenant A & Tenant B can independently create identical department/shift/employee_code values without collision.
3. **Frontend & Build Verification:**
   - Run `node --test src/lib/*.test.mjs`, `npx eslint`, and `npm run build` cleanly.
4. **Deployment Checklist:**
   - Backup `time_doctor_db` (`mysqldump`) -> Execute `20261203_multi_tenant_technomold.sql` in MySQL Workbench -> Verify 0 NULL `organization_id` rows -> Deploy updated FastAPI backend + Vite/Electron bundle -> Confirm live Desktop Agent & Chrome Extension sync seamlessly for TechnoMold.
