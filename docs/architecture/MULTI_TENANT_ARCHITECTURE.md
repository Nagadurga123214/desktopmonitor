# TIME DOCTOR – Multi-Tenant Architecture Blueprint (`MULTI_TENANT_ARCHITECTURE.md`)

**Design Strategy:** Single Database, Shared Schema with Row-Level Tenant Isolation (`organization_id`) enforced inside FastAPI dependencies, services, SQLAlchemy models, storage prefixes, and automated cross-tenant tests.

**Clarified Current Scope (`TechnoMold-First Rollout`):**
- **Immediate Implementation Target:** Activate multi-tenant architecture exclusively for **TechnoMold IT Solutions Pvt Ltd** (`slug = "technomold"`), associating 100% of existing employees, departments, shifts, monitoring policies, attendance, usage, screenshots, idle alerts, and audit logs with TechnoMold while verifying zero regression.
- **Explicitly Out of Current Scope:** External company onboarding UIs, public multi-company registration flows, and subscription billing enforcement (`subscription_plans`, `subscriptions`, `organization_domains`, `organization_invitations` are designed below for SaaS readiness but **not** activated in Phase 1).

---

## 1. High-Level Multi-Tenant Architecture

```
+---------------------------------------------------------------------------+
|                         CLIENTS (Zero Tenant Secrets)                     |
|  React Portal (/dashboard/*)  |  Electron App  |  Win Agent  | Chrome Ext |
+---------------------------------------------------------------------------+
                                      | HTTPS + Authorization: Bearer <JWT>
                                      v
+---------------------------------------------------------------------------+
|                         FASTAPI TENANT SECURITY LAYER                     |
|  1. decode_access_token(jwt) -> sub UUID + role + organization_id claim   |
|  2. get_current_user(db) -> verifies User status, revocation, & org match |
|  3. get_current_org(db, user) -> verifies Organization.status == 'active' |
|  4. require_tenant_scope() -> injects immutable `tenant_id` into queries  |
+---------------------------------------------------------------------------+
          |                                           |
          v                                           v
+-----------------------------------+   +-----------------------------------+
|      MYSQL (`time_doctor_db`)     |   |   FILE / R2 STORAGE ISOLATION     |
|  `organizations` (id, slug, ...)  |   |  screenshots/<org_id>/<emp_id>/   |
|  25 tables with `organization_id` |   |  avatars/<org_id>/<user_id>/      |
|  Composite UNIQs + Tenant Indexes |   |  branding/<org_id>/logo.*         |
+-----------------------------------+   +-----------------------------------+
```

---

## 2. SaaS Capability Model (Phase 1 vs. Future SaaS Phases)

| Platform Capability | Current Architecture (`Phase 1: TechnoMold`) | Future Multi-Tenant SaaS (`Phase 2+`) |
|---|---|---|
| **Organizations Lifecycle** | Single active tenant record created by migration: **TechnoMold IT Solutions Pvt Ltd** (`status = 'active'`) | Platform Super Admin UI (`/super-admin/organizations`) to create, activate, suspend, and configure tenants |
| **Company Admin Provisioning** | TechnoMold Super Admin governs TechnoMold Admins via `/super-admin/admins` | Platform Super Admin creates initial Company Admin per new tenant; Company Admin manages internal staff |
| **Employee Invitations** | Admin creates/approves TechnoMold staff via `/admin/employees` & `/admin/users` | Tokenized `organization_invitations` & verified `organization_domains` |
| **Subscription Plans & Limits** | Deferred (no billing tables in Phase 1; optional `employee_limit` column ready on `organizations`) | `subscription_plans` & `subscriptions` enforcing `max_employees`, retention cap, and expiry gates |
| **Monitoring & Retention Policies** | Migrated from `MonitorSettings.id=1` to `organization_id = TechnoMold.id` | Each organization maintains independent `monitor_settings` & `organization_settings` rows |
| **Audit Logs** | Tagged with TechnoMold `organization_id` (platform actions nullable) | Company Admins query own `organization_id` logs; Platform Super Admin inspects platform + per-org logs |

---

## 3. Database Multi-Tenant Design

### 3.1 New Core Table (`Phase 1`)
- **`organizations`**:
  - `id CHAR(36) PRIMARY KEY`
  - `name VARCHAR(150) NOT NULL`
  - `slug VARCHAR(100) NOT NULL UNIQUE`
  - `status VARCHAR(20) NOT NULL DEFAULT 'active'` (`active`, `suspended`, `disabled`)
  - `employee_limit INT NULL`
  - `primary_domain VARCHAR(150) NULL`
  - `suspended_at DATETIME(3) NULL`, `suspension_reason VARCHAR(300) NULL`
  - `created_at DATETIME(3) NOT NULL`, `updated_at DATETIME(3) NOT NULL`

### 3.2 Tenant Scoping on Existing Tables
- **23 strictly tenant-owned tables** add `organization_id CHAR(36) NOT NULL` + FK to `organizations(id)` + index:
  `users` *(nullable ONLY if platform-level Super Admin exists without company affiliation; for TechnoMold Phase 1, TechnoMold's Super Admin and all 8 staff link to TechnoMold)*, `departments`, `teams`, `shifts`, `holidays`, `attendance_records`, `attendance_corrections`, `attendance_recheckin_requests`, `timesheets`, `timesheet_adjustments`, `app_usage`, `screenshots`, `screenshot_access_logs`, `idle_sessions`, `idle_approvals`, `system_alerts`, `system_alert_remediations`, `agent_devices`, `monitor_settings`, `monitor_settings_audit`, `organization_settings`, `notifications`, `notification_reads`.
- **2 hybrid tables** add `organization_id CHAR(36) NULL` + FK to `organizations(id)`:
  `application_categories` *(NULL = platform defaults; non-null = tenant custom rules)* and `audit_logs` *(NULL = platform event; non-null = tenant event)*.
- **3 global RBAC tables** (`roles`, `permissions`, `role_permissions`) stay global in Phase 1.

---

## 4. Storage & Singleton Refactor Design
1. **Monitor & Organization Settings:** Replace all hardcoded `Filter(MonitorSettings.id == 1)` and `Filter(OrganizationSettings.id == 1)` lookups (found across 7 backend files) with `.filter(Model.organization_id == tenant_id)` via centralized helpers `get_org_monitor_settings(db, org_id)` and `get_org_settings(db, org_id)`.
2. **Branding & Preferences:** Key branding files under `storage/branding/<organization_id>/` (with backward-compatible fallback read to existing `storage/branding/` if legacy path exists for TechnoMold until migrated).
3. **Screenshots & Avatars:** Prefix storage object keys with `<organization_id>/<employee_id>/...` for new uploads while keeping existing TechnoMold `file_path` records readable cleanly!
