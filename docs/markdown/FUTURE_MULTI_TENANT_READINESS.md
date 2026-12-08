# TIME DOCTOR – Future Multi-Tenant Migration Readiness Guide (`FUTURE_MULTI_TENANT_READINESS.md`)

**Current Baseline:** Single-organization FastAPI + MySQL + React/Vite + Electron + Python Desktop Agent + Chrome/Edge Extension deployment for **TechnoMold IT Solutions Pvt Ltd** (`time_doctor_db`, `28` tables, `58` foreign keys, `134` FastAPI API routes, `100` frontend source files).  
**Deferred Assets Safely Preserved:**
- SQL Migration Script: [20261203_multi_tenant_technomold.sql](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/database/20261203_multi_tenant_technomold.sql)
- Migration Review: [MULTI_TENANT_MIGRATION_REVIEW.md](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/MULTI_TENANT_MIGRATION_REVIEW.md)
- Audit Package: [MULTI_TENANT_DATABASE_AUDIT.md](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/MULTI_TENANT_DATABASE_AUDIT.md), [MULTI_TENANT_API_AUDIT.md](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/MULTI_TENANT_API_AUDIT.md), [MULTI_TENANT_SECURITY_AUDIT.md](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/MULTI_TENANT_SECURITY_AUDIT.md), [MULTI_TENANT_FRONTEND_AUDIT.md](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/MULTI_TENANT_FRONTEND_AUDIT.md), [MULTI_TENANT_AGENT_EXTENSION_AUDIT.md](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/MULTI_TENANT_AGENT_EXTENSION_AUDIT.md), [MULTI_TENANT_ARCHITECTURE.md](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/MULTI_TENANT_ARCHITECTURE.md), [MULTI_TENANT_IMPLEMENTATION_PLAN.md](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/MULTI_TENANT_IMPLEMENTATION_PLAN.md).

---

## 1. Purpose of This Guide
This document describes the clean, zero-downtime upgrade path to transition the production **TechnoMold** single-organization TIME DOCTOR deployment into a multi-tenant SaaS platform **after** single-organization stabilization and deployment are complete.

---

## 2. Current Single-Organization Readiness Checklist Before Upgrading
Before starting any future multi-tenant migration:
1. Ensure all single-organization regression tests (`backend`, `frontend`, `desktop-agent`, `browser-extension`) and `npm run lint` / `npm run build` pass cleanly on TechnoMold.
2. Confirm clean user hygiene in `time_doctor_db` (every employee has a valid `role`, `account_status`, and parent references — `sp_mt_check_orphans` reports `0` orphan rows).
3. Remove any residual Supabase UI fallbacks/dependencies so the codebase is 100% FastAPI + MySQL native.

---

## 3. Staged Upgrade Sequence (Single-Organization -> Multi-Tenant)

### Stage 1 – Database Schema & TechnoMold Backfill (MySQL Workbench)
1. **Pause Application Writes:** Stop Uvicorn/FastAPI and background Desktop Agent / Extension traffic briefly so no inserts arrive between backfill and `NOT NULL` enforcement.
2. **Full Backup:**
   ```bash
   mysqldump --single-transaction --routines --triggers --hex-blob time_doctor_db > time_doctor_db_pre_multitenant_backup.sql
   ```
3. **Execute Revised Migration:** Run [20261203_multi_tenant_technomold.sql](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/database/20261203_multi_tenant_technomold.sql) via administrative MySQL Workbench (`HAS_DDL_GRANTS` is disabled on the backend runtime DB user):
   - Creates `organizations` and seeds **TechnoMold IT Solutions Pvt Ltd** (`slug = 'technomold'`, `status = 'active'`).
   - Adds `organization_id` across **25** existing tables (`23` tenant-owned -> `NOT NULL` after `sp_mt_assert_not_null_ready`; `2` hybrid `application_categories` and `audit_logs` -> nullable; `3` global RBAC tables `roles`, `permissions`, `role_permissions` preserved untouched).
   - Widens `organization_settings.id` and `monitor_settings.id` from `TINYINT` to `INT AUTO_INCREMENT` while preserving `id = 1`.
   - Upgrades 8 global unique indexes to tenant-scoped composite unique keys using create-before-drop verification.
   - Binds all **25** `fk_<table>_organization` keys and **23** composite `(organization_id, fk)` consistency constraints while preserving all **58** existing FKs.
   - Verifies exact 28-table before/after row counts and 0 cross-org mismatches.

### Stage 2 – Backend Multi-Tenant Code Upgrade (`FastAPI` + `SQLAlchemy`)
1. **Models ([models.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/models.py)):** Add `Organization` ORM model and `organization_id` mapped columns + composite unique declarations matching the migrated schema.
2. **Tenant-Aware Auth & Dependencies ([auth.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/auth.py), [deps.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/deps.py)):**
   - Include `organization_id` and `organization_slug` in JWT claims and `UserOut`.
   - Validate `Organization.status == 'active'` inside `POST /auth/login` and `get_current_user`.
   - Provide `get_current_org_id()` and verify JWT `organization_id == User.organization_id` on every protected request.
3. **Eliminate Singletons (`id == 1`):** Replace all `MonitorSettings.id == 1` and `OrganizationSettings.id == 1` lookups (`settings_service.py`, `admin_ops_service.py`, `activity_service.py`, `idle_service.py`, `screenshot_service.py`, `reports.py`, `super_admin_service.py`) with `.filter(Model.organization_id == tenant_id)`.
4. **Enforce Query & Storage Isolation:**
   - Add `organization_id == tenant_id` filters across all `/users/*`, `/admin/*`, `/attendance/*`, `/idle/*`, `/screenshots/*`, `/activities/*`, `/reports/*`, `/notifications/*`, and `/search` queries.
   - Authenticate `GET /auth/avatars/{user_id}` and enforce same-tenant checks on `GET /screenshots/{screenshot_id}/image`.
   - Namespace new screenshot/avatar/branding writes by `<organization_id>/...` while keeping TechnoMold's legacy paths readable.

### Stage 3 – Frontend, Desktop Agent & Browser Extension Updates
1. **Frontend:** Surface `organization_name` / `organization_slug` in `AuthContext.jsx` and header/profile views; pass `?org=<slug>` on public login branding fetches; keep **Company Admin** (`/dashboard/admin`) strictly tenant-scoped and upgrade **Super Admin** (`/dashboard/super-admin`) with platform tenant governance when multiple companies are enabled.
2. **Desktop Agent & Extension:** Tag buffered telemetry (`usage_batch`, `usageQueue`) with both `owner_user_id` and `organization_id`; treat `403` suspended-organization responses identically to user suspension (`revoke_agent_session` / `revokeExtensionSession`).

### Stage 4 – SaaS Expansion (Only When External Onboarding Is Approved)
Add `organization_domains`, `organization_invitations`, `subscription_plans`, and `subscriptions` tables plus tenant onboarding/billing APIs without disrupting existing TechnoMold operations.

---

## 4. Verification Gates Required During Future Cutover
1. Run all existing TechnoMold MySQL regression tests (`test_super_admin_mysql.py`, `test_suspension_mysql.py`, `test_user_approvals_mysql.py`, `test_admin_modules_mysql.py`, `test_search_mysql.py`, `test_attendance_api.py`, `test_attendance_mysql.py`, `test_profile_mysql.py`, `test_app_usage_mysql.py`).
2. Add and run a savepoint-isolated `test_multi_tenant_isolation_mysql.py` suite proving Tenant A cannot read/write/export/download Tenant B users, attendance, screenshots, settings, or telemetry, and proving suspended organizations block access immediately.
3. Verify Desktop Agent & Chrome Extension heartbeats and `/activities/batch` persistence against TechnoMold end-to-end.
