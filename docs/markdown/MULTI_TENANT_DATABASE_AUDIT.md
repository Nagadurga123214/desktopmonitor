# TIME DOCTOR – Multi-Tenant Database Audit (`MULTI_TENANT_DATABASE_AUDIT.md`)

**Audit Scope:** Read-only inspection of live MySQL schema `time_doctor_db`, SQLAlchemy models ([models.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/models.py)), and seed/migration definitions ([migrations_admin.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/migrations_admin.py)). No schema or data changes were executed.

---

## 1. Executive Summary
- **Total Existing MySQL Tables Inspected:** **28**
- **Total Existing Foreign Keys Inspected:** **58**
- **Total Existing Non-Primary Unique Indexes Inspected:** **18**
- **Existing Tenant Records (`TechnoMold IT Solutions Pvt Ltd`):**
  - `users`: **9** rows (`employee=6`, `hr=1`, `admin=1`, `super_admin=1`, all `approved`)
  - `departments`: **5** rows | `teams`: **0** | `shifts`: **1** | `holidays`: **0**
  - `attendance_records`: **14** | `attendance_corrections`: **2** | `attendance_recheckin_requests`: **4**
  - `app_usage`: **1,343** (live active telemetry) | `application_categories`: **67**
  - `screenshots`: **38** | `screenshot_access_logs`: **0**
  - `idle_sessions`: **76** | `idle_approvals`: **21** | `system_alerts`: **31** | `system_alert_remediations`: **39**
  - `audit_logs`: **37** | `monitor_settings`: **1** (`id=1`) | `monitor_settings_audit`: **1** | `organization_settings`: **1** (`id=1`, `'Technomold IT SOLUTIONS PVT LTD'`)
  - `roles`: **6** | `permissions`: **24** | `role_permissions`: **144**
  - `timesheets`: **0** | `timesheet_adjustments`: **1** | `notifications`: **0** | `notification_reads`: **0** | `agent_devices`: **0**
- **Database Privilege Observation (`HAS_DDL_GRANTS = False`):** The backend `.env` MySQL user holds DML-only grants (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) and cannot execute `CREATE TABLE` or `ALTER TABLE`. Any SQL migration must be executed via the administrative MySQL Workbench connection before deploying updated SQLAlchemy models.

---

## 2. Complete 28-Table Classification Matrix

| Table | Current Rows | Company-specific? | Tenant ID (`organization_id`) required? | Reason |
|---|---:|---|---|---|
| `organizations` *(Proposed)* | — | Global tenant registry | Primary Key `id` (`CHAR(36)`) | Master directory of SaaS tenant companies; Phase 1 initializes **TechnoMold IT Solutions Pvt Ltd** only. |
| `users` | 9 | Yes (`super_admin` can also serve platform scope) | **Yes** (`CHAR(36)` nullable for platform-level `super_admin` OR assigned to TechnoMold for TechnoMold's `super_admin`; mandatory `NOT NULL` for all `admin`/`hr`/`manager`/`team_lead`/`employee` rows) | Every company account, manager/HR hierarchy, shift link, and auth boundary belongs to an organization. |
| `departments` | 5 | Yes | **Yes (`NOT NULL`)** | Department structures (`Engineering`, etc.) belong to a specific company; current global `UNIQUE(name)` / `UNIQUE(code)` must move to composite `(organization_id, name)` and `(organization_id, code)`. |
| `teams` | 0 | Yes | **Yes (`NOT NULL`)** | Child teams within a company's departments; prevents cross-tenant department-team attachment. |
| `shifts` | 1 | Yes | **Yes (`NOT NULL`)** | Work shift timings and default shifts vary per company; global `UNIQUE(name)` / `UNIQUE(code)` must become composite `(organization_id, name)` / `(organization_id, code)`. |
| `holidays` | 0 | Yes | **Yes (`NOT NULL`)** | Company holiday calendars are tenant-owned; `uq_holiday_date_name` must include `organization_id`. |
| `attendance_records` | 14 | Yes | **Yes (`NOT NULL`)** | Employee punch/break/work-hour ledger; direct indexing by `(organization_id, work_date)` avoids expensive joins with `users` on analytics/dashboards. |
| `attendance_corrections` | 2 | Yes | **Yes (`NOT NULL`)** | Audit trail of checkout corrections; actor & subject must both belong to the same `organization_id`. |
| `attendance_recheckin_requests` | 4 | Yes | **Yes (`NOT NULL`)** | Employee same-day re-check-in approvals reviewed by company HR/Admin. |
| `timesheets` | 0 | Yes | **Yes (`NOT NULL`)** | Payroll period aggregations & review status belong solely to the employing tenant. |
| `timesheet_adjustments` | 1 | Yes | **Yes (`NOT NULL`)** | Manual timesheet minute adjustments and review notes are tenant-private. |
| `app_usage` | 1,343 | Yes | **Yes (`NOT NULL`)** | High-volume foreground application & domain telemetry samples; direct `organization_id` enables fast tenant-isolated aggregations & purges. |
| `application_categories` | 67 | Hybrid (Platform defaults + Tenant rules) | **Yes (`CHAR(36)` nullable or cloned per org)** | Global defaults (`organization_id IS NULL`) can bootstrap new tenants while letting each organization customize productive/unproductive rules (`UNIQUE(organization_id, match_type, pattern)`). Phase 1 backfills existing 67 rows to TechnoMold or platform baseline cleanly. |
| `screenshots` | 38 | Yes | **Yes (`NOT NULL`)** | Captured desktop proof-of-work images and disk/R2 storage paths; mandatory for strict tenant storage and retrieval isolation. |
| `screenshot_access_logs` | 0 | Yes | **Yes (`NOT NULL`)** | Privacy audit trail logging who viewed/deleted which company screenshot. |
| `idle_sessions` | 76 | Yes | **Yes (`NOT NULL`)** | OS-level idle start/end tracking linked to shifts. |
| `idle_approvals` | 21 | Yes | **Yes (`NOT NULL`)** | Manager/HR/Admin idle time approval workflow records. |
| `system_alerts` | 31 | Yes | **Yes (`NOT NULL`)** | Stage-1 and Stage-2 escalation alerts routed to managers/HR/admins within the same company. |
| `system_alert_remediations` | 39 | Yes | **Yes (`NOT NULL`)** | Alert acknowledge/resolve/dismiss audit log within a tenant. |
| `agent_devices` | 0 | Yes | **Yes (`NOT NULL`)** | Registered Windows Desktop Agents & Browser Extensions; device binding and revocation must stay tenant-scoped. |
| `monitor_settings` | 1 | Yes | **Yes (`NOT NULL UNIQUE`)** | Currently hardcoded singleton `id=1` (`TINYINT`). Must replace single-row assumption with `UNIQUE(organization_id)` so each company configures screenshot interval, blur, retention days, and idle thresholds independently. |
| `monitor_settings_audit` | 1 | Yes | **Yes (`NOT NULL`)** | Change history of monitoring policies per organization. |
| `organization_settings` | 1 | Yes | **Yes (`NOT NULL UNIQUE`)** | Currently singleton `id=1` storing `'Technomold IT SOLUTIONS PVT LTD'`, timezone, work week, security thresholds. Must transition to one row per `organization_id`. |
| `notifications` | 0 | Yes | **Yes (`NOT NULL`)** | Company-wide / department / role broadcast announcements (`target_scope=all` must NEVER cross tenant boundaries!). |
| `notification_reads` | 0 | Yes | **Yes (`NOT NULL`)** | Per-user read receipts belonging to tenant notifications. |
| `audit_logs` | 37 | Hybrid (Tenant events + Platform events) | **Yes (`CHAR(36)` nullable)** | Tenant admin/user/security actions store the tenant's `organization_id`; platform-level Super Admin events (bootstraps, future tenant lifecycle) leave `organization_id = NULL` or set target org ID. |
| `roles` | 6 | Global (or future custom per-org) | **No** *(Phase 1)* / Optional nullable later | The 6 core system roles (`super_admin`, `admin`, `hr`, `manager`, `team_lead`, `employee`) are platform-standard definitions shared cleanly via RBAC. |
| `permissions` | 24 | Global catalog | **No** | Platform capability catalog (`users.read`, `admins.manage`, `system.health`, etc.) tied to API enforcement code. |
| `role_permissions` | 144 | Global (Phase 1) / Hybrid later | **No** *(Phase 1)* / Optional nullable override | Phase 1 preserves existing global `role_permissions` matrix cleanly (`admin`: 22, `super_admin`: 24) without breaking TechnoMold RBAC; optional per-org overrides can extend this later if companies customize role capabilities. |

### Summary Counts
- **Existing Tables Audited:** **28**
- **Tables Requiring `organization_id` (`NOT NULL` / Tenant-Owned):** **23** (`users`, `departments`, `teams`, `shifts`, `holidays`, `attendance_records`, `attendance_corrections`, `attendance_recheckin_requests`, `timesheets`, `timesheet_adjustments`, `app_usage`, `screenshots`, `screenshot_access_logs`, `idle_sessions`, `idle_approvals`, `system_alerts`, `system_alert_remediations`, `agent_devices`, `monitor_settings`, `monitor_settings_audit`, `organization_settings`, `notifications`, `notification_reads`)
- **Hybrid Tables Requiring Nullable `organization_id` (Global + Tenant Scoped):** **2** (`application_categories`, `audit_logs`) -> **Total 25 existing tables receiving `organization_id`**
- **Global Platform RBAC Tables Preserved Without `organization_id` in Phase 1:** **3** (`roles`, `permissions`, `role_permissions`)

---

## 3. Foreign Key & Unique Constraint Findings

### 3.1 Existing Unique Indexes Requiring Composite Tenant Scoping (`18` Inspected)
Leaving global `UNIQUE` indexes unchanged on tenant-scoped entities breaks multi-tenancy as soon as a second organization creates matching departments, shifts, employee codes, or holidays:
1. `departments.uq_departments_name` (`name`) -> **Must become** `UNIQUE (organization_id, name)`
2. `departments.uq_departments_code` (`code`) -> **Must become** `UNIQUE (organization_id, code)`
3. `shifts.uq_shifts_name` (`name`) -> **Must become** `UNIQUE (organization_id, name)`
4. `shifts.uq_shifts_code` (`code`) -> **Must become** `UNIQUE (organization_id, code)`
5. `holidays.uq_holiday_date_name` (`holiday_date, name`) -> **Must become** `UNIQUE (organization_id, holiday_date, name)`
6. `users.uq_users_employee_code` (`employee_code`) -> **Must become** `UNIQUE (organization_id, employee_code)`
7. `application_categories.uq_app_cat_match` (`match_type, pattern`) -> **Must adjust** for per-org customization vs platform defaults (`UNIQUE (organization_id, match_type, pattern)`).
8. `monitor_settings.PRIMARY` (`id TINYINT`) & `organization_settings.PRIMARY` (`id TINYINT`) -> Currently enforce singleton `id=1`. Transition `id` from single-row `TINYINT` (`= 1`) to `CHAR(36)` UUID PK (keeping TechnoMold's initial row or mapping seamlessly) + `UNIQUE (organization_id)`.
9. `users.uq_users_email` (`email`) -> Keep **globally unique** across the platform for unambiguous `/auth/login` resolution without requiring users to remember a separate company code during Phase 1/future SaaS login (or pair with domain routing).

### 3.2 Composite & Foreign Key Integrity Recommendations
- Every `organization_id` column on tenant tables must have an explicit index (`INDEX ix_<table>_organization_id (organization_id)`) and `FOREIGN KEY (organization_id) REFERENCES organizations(id)`.
- High-volume reporting/lookup tables benefit from composite tenant indexes:
  - `users`: `(organization_id, account_status, is_active)`, `(organization_id, department_id)`
  - `attendance_records`: `(organization_id, work_date)`, `(organization_id, user_id, work_date)`
  - `app_usage`: `(organization_id, user_id, started_at)`
  - `screenshots`: `(organization_id, employee_id, captured_at)`
  - `audit_logs`: `(organization_id, created_at)`

---

## 4. Proposed SaaS Organization & Governance Tables

### 4.1 Core Table Needed Immediately in Phase 1 (TechnoMold)
1. **`organizations`**
   - `id CHAR(36) PRIMARY KEY`
   - `name VARCHAR(150) NOT NULL` *(e.g. `"TechnoMold IT Solutions Pvt Ltd"`)*
   - `slug VARCHAR(100) NOT NULL UNIQUE` *(e.g. `"technomold"`)*
   - `status VARCHAR(20) NOT NULL DEFAULT 'active'` *(`active`, `suspended`, `disabled`)*
   - `primary_domain VARCHAR(150) NULL`
   - `employee_limit INT NULL` *(optional future quota ceiling)*
   - `created_by CHAR(36) NULL`
   - `suspended_at DATETIME(3) NULL`, `suspension_reason VARCHAR(300) NULL`
   - `created_at DATETIME(3) NOT NULL`, `updated_at DATETIME(3) NOT NULL`

### 4.2 Future SaaS Onboarding & Billing Tables *(Out of Current Phase 1 Scope — Blueprint Only)*
Per the clarified scope (**external company onboarding and subscription billing are out of current scope**), the tables below should **not** be activated until external tenant onboarding begins:
2. **`organization_domains`**: Maps verified corporate email domains (`@company.com`) or login subdomains to `organization_id` for SSO/domain-auto-assignment (`domain VARCHAR(255) UNIQUE`, `organization_id`, `is_verified`, `sso_enforced`).
3. **`organization_invitations`**: Cryptographically random single-use invite tokens (`token_hash`, `organization_id`, `email`, `intended_role`, `department_id`, `invited_by`, `expires_at`, `accepted_at`) replacing open `/users/register` in multi-tenant mode.
4. **`subscription_plans`**: Catalog of SaaS plans (`code`, `name`, `max_employees`, `screenshot_retention_max_days`, `features_json`, `monthly_price_cents`).
5. **`subscriptions`**: Active tenant plan link (`organization_id`, `plan_id`, `status` [`trialing`, `active`, `past_due`, `expired`, `canceled`], `current_period_start`, `current_period_end`, `cancel_at_period_end`).
6. **`branding_settings`** *(or columns inside `organizations` / `organization_settings`)*: Stores per-tenant `company_tagline`, `accent_color`, `logo_storage_key` in MySQL rather than a single global `storage/branding/branding.json` disk file.
