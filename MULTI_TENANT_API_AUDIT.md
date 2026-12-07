# TIME DOCTOR – Multi-Tenant Backend API Audit (`MULTI_TENANT_API_AUDIT.md`)

**Audit Scope:** Read-only inspection of `app.main.app` across all **12 FastAPI router registrations** (**134 endpoint operations**, of which **133** are in OpenAPI and 1 `/screenshots/upload` alias is schema-hidden), dependencies ([deps.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/deps.py)), and all backend services.

---

## 1. Router & Endpoint Inventory Summary

| Router / Module | Mounted Prefix | Endpoints | Current Auth Dependency Pattern | Tenant Filtering Status (Pre-Migration) |
|---|---|---:|---|---|
| [main.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/main.py) | Root (`/health`) | 1 | Public (`get_db`) | Global health check (`SELECT 1`) — safe |
| [auth.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/auth.py) | `/auth` | 11 | `login`, `branding`, `branding/logo`, `avatars/{user_id}` public; `/me*`, `/change-password` use `get_current_user` | **Critical Gaps:** `/auth/avatars/{user_id}` is unauthenticated; `/auth/branding` & `/auth/branding/logo` serve single-tenant `id=1` / disk `branding.json` |
| [users.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/users.py) | `/users` | 11 | `/register` public; others `require_role(admin)` | **Critical Gaps:** Queries `User` table globally; `get_user`, `update_user`, `approve/reject/suspend/disable/reinstate/reset-password` fetch by UUID without org check; `/register` has no tenant binding |
| [attendance.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/attendance.py) | `/attendance` | 17 | `get_current_user` + in-handler `require_roles(...)` | Self endpoints scoped by `user_id`; **Admin/HR/Manager/Team Lead** endpoints (`/team/*`, `/admin/*`, `/hr/*`, `/report`) lack `organization_id` filtering and accept cross-org `attendance_id` / `request_id` |
| [idle.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/idle.py) | `/idle` | 10 | `get_current_user` (+ role checks in [idle_service.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/idle_service.py)) | Self endpoints (`/active`, `/start`, `/end`) filter `user_id`; `/alerts*`, `/sessions`, `/remediations` query all users globally for HR/Manager/Admin |
| [screenshots.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/screenshots.py) | `/screenshots` | 4 | `get_current_user` | **Critical Gap:** `GET /screenshots/{screenshot_id}/image` checks role only — an HR/Manager/Admin of Company A could download Company B's image by UUID! |
| [activities.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/activities.py) | `/activities` | 3 | `get_current_user` | `/batch` & `/heartbeat` scope by `current_user.id` (must also stamp `organization_id`); `/usage` (`employee_id` filter) lacks `organization_id` guard for HR/Manager/Team Lead/Admin |
| [reports.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/reports.py) | `/reports` | 3 | `get_current_user` + `_visible_employees()` | `_visible_employees` queries `db.query(User)` globally for `manager`/`hr`/`admin`/`super_admin` and by `department` string for `team_lead`! |
| [admin.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/admin.py) | `/admin` | 56 | `require_role(UserRole.admin)` or `(admin, hr)` | **All 56 endpoints** assume single-company global queries (`User`, `Department`, `Team`, `Shift`, `Holiday`, `Timesheet`, `AppUsage`, `Screenshot`, `AuditLog`, `MonitorSettings.id==1`, `OrganizationSettings.id==1`, CSV exports) |
| [admin.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/admin.py) (`notifications_router`) | `/notifications` | 2 | `get_current_user` | `/notifications/me` fetches global `notifications` with `target_scope='all'` across all users unless filtered by `organization_id` |
| [super_admin.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/super_admin.py) | `/super-admin` | 12 | `require_role(UserRole.super_admin)` | Currently operates platform-wide; once multi-tenant is active, `/super-admin/overview`, `/admins`, `/backup-retention*` need explicit tenant context (`?organization_id=`) vs global platform mode |
| [settings.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/settings.py) | `/settings` | 2 | `get_current_user` / `require_role(admin)` | `GET/PUT /settings/monitor` hardcodes `GLOBAL_SETTINGS_ID = 1` in [settings_service.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/settings_service.py) |
| [search.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/search.py) | `/search` | 1 | `get_current_user` | `_resolve_visible_user_ids` + `Department`/`Team` queries in [search_service.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/search_service.py) run globally without `organization_id` |
| **Total** | **12 Routers + `/health`** | **134** | | |

---

## 2. Classification of APIs by Multi-Tenant Enforcement Requirement

### 2.1 Self-Service Employee Endpoints (Strict `user_id` + `organization_id` Stamping)
Must enforce `organization_id == current_tenant_id` on reads AND automatically stamp `organization_id = current_user.organization_id` on writes (ignoring any client-supplied `organization_id`):
- `GET/PATCH /auth/me`, `POST/DELETE /auth/me/avatar`, `GET/PUT /auth/me/dashboard-preferences`, `POST /auth/change-password`
- `GET /attendance/today`, `GET /attendance/history`, `GET /attendance/summary`, `POST /attendance/action`, `POST /attendance/recheckin/request`, `GET /attendance/recheckin/status`
- `GET /idle/active`, `POST /idle/start`, `POST /idle/end`
- `POST /activities/batch`, `POST /activities/heartbeat`
- `POST /screenshots`, `POST /screenshots/upload`
- `GET /notifications/me`, `POST /notifications/{notif_id}/read`
- `GET /settings/monitor` *(must return settings for `current_user.organization_id`, not `id == 1`!)*

### 2.2 Company-Scoped Admin / HR / Manager / Team Lead Endpoints (**Critical Leakage Risks Today**)
Currently **80+ routes** return organization-wide data without an `organization_id` predicate, enabling cross-company leakage the moment multiple tenants exist:
- **User Lifecycle (`/users/*`):** `GET /users`, `GET /users/pending`, `POST /users`, `GET /users/{id}`, `PATCH /users/{id}`, `POST /users/{id}/approve|reject|disable|suspend|reinstate|reset-password`.
- **Admin Operations (`/admin/*` — all 56 endpoints):**
  - Directory, bulk import, CSV exports (`/admin/employees*`, `/admin/timesheets/export`, `/admin/usage/export`, `/admin/audit-logs/export`)
  - Org structure (`/admin/departments*`, `/admin/teams*`, `/admin/org-hierarchy`, `/admin/shifts*`, `/admin/holidays*`)
  - Operations (`/admin/dashboard/overview`, `/admin/attendance/analytics`, `/admin/timesheets*`, `/admin/productivity*`, `/admin/usage/summary`, `/admin/idle-approvals*`, `/admin/devices*`, `/admin/notifications*`, `/admin/audit-logs`)
  - Policies & Retention (`/admin/organization-settings`, `/admin/branding*`, `/admin/screenshots/policy-stats`, `/admin/screenshots/{id}`, `/admin/screenshots/retention-cleanup`)
- **Cross-Role Reporting & Search:**
  - `GET /reports/daily-activity`, `GET /reports/activity-logs`, `GET /reports/monitoring-status`
  - `GET /search` (`execute_global_search`)
  - `GET /activities/usage` (`get_app_usage_report`)
  - `GET /screenshots`, `GET /screenshots/{screenshot_id}/image`
  - `GET /attendance/report`, `GET /attendance/team/*`, `GET /attendance/admin/*`, `POST /attendance/admin/*`, `GET/POST /attendance/hr/recheckin-requests*`
  - `GET /idle/alerts*`, `POST /idle/alerts/{id}/acknowledge|dismiss|resolve`, `GET /idle/sessions`, `GET /idle/remediations`

### 2.3 Platform Super Admin Endpoints (`/super-admin/*` — 12 Endpoints)
- Currently operates across the single company. In SaaS architecture:
  - `/super-admin/system-health` stays **Platform-only** (reports cluster DB health, per-organization row summaries, storage footprint).
  - `/super-admin/admins*`, `/super-admin/overview`, `/super-admin/backup-retention*` must distinguish **Platform overview** vs **explicit `organization_id` tenant target** so a Super Admin inspecting Company A never accidentally mixes Company A & Company B config snapshots or retention purges.

---

## 3. Background Tasks, Implicit Jobs & File Access Findings
- **Background Schedulers:** No external Celery/cron worker exists in `backend/app/`; automated state changes run inside HTTP paths:
  1. `auth.py` `login`: auto-expires scheduled user suspensions (`user.suspended_until <= now_ist`). Safe (user-row scoped), but must also check parent `Organization.status`!
  2. `attendance_service.py`: stale shift detection (`AUTO_CLOSE_THRESHOLD_HOURS`) & auto-close (`POST /attendance/admin/auto-close`) currently scan `AttendanceRecord.status.in_(["working", "on_break"])` globally! Must filter by `organization_id`.
  3. `admin_ops_service.py`: `purge_expired_screenshots` reads `MonitorSettings.id == 1` and deletes from `Screenshot` globally! Must iterate/scope by `organization_id` so Company A's 7-day retention setting never deletes Company B's 90-day screenshots!
- **File & Binary Endpoints:**
  1. `GET /screenshots/{screenshot_id}/image`: Fetches by `screenshot_id` only; must verify `Screenshot.organization_id == caller_org_id` AND RBAC (`employee` own only, `team_lead` same dept + same org, `hr/manager/admin` same org).
  2. `GET /auth/avatars/{user_id}`: **Currently public (no JWT)!** Exposes active employees' photos by UUID enumeration. Must require authenticated same-tenant access (or signed time-limited token / organization-scoped check).
  3. `GET /auth/branding` & `GET /auth/branding/logo`: Read single `BRANDING_META_FILE` (`storage/branding/branding.json`) on disk and `OrganizationSettings.id == 1`. Must resolve tenant by `?org=<slug>` / host / authenticated `organization_id` and store per-org assets under `storage/branding/<organization_id>/`.
