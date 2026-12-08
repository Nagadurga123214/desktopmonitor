# TIME DOCTOR – Functional QA Defect Resolution Report

**Project:** TechnoMold Single-Organization TIME DOCTOR (`TIME_DOCTOR`)  
**Scope:** Phase 1 (Critical Fixes), Phase 2 (Security & Policy Fixes), Phase 3 (Operational Improvement Proposals)  
**Multi-Tenancy & Database Restrictions Preserved:** Zero `organization_id` / multi-tenant changes, zero SQL migrations executed, zero production user accounts or historical records altered.

---

## 1. Phase 1 – Critical Fixes Implemented

### 1.1 `QA-SEC-01`: Cross-Department Alert Remediation Leakage
- **Root Cause:** `list_recent_remediations()` in [idle_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/idle_service.py#L602-L654) only filtered `SystemAlertRemediation` for `role == "employee"` and returned global remediation records to `team_lead`.
- **Fix Implemented:** Added explicit `role == "team_lead"` department scoping in `list_recent_remediations()` so Team Leads only retrieve remediations for alerts belonging to employees in their own department (`User.department == dept`), their own alerts (`SystemAlert.user_id == current_user.id`), or alerts assigned to them (`SystemAlert.recipient_id == current_user.id`). Employee self-only and Manager/HR/Admin/Super Admin org-wide access were preserved.
- **Verification:** [test_phase1_qa_fixes_mysql.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/test_phase1_qa_fixes_mysql.py) + `qa_functional_rbac.py` confirmed Dept A Team Lead receives Dept A remediations and does **not** see Dept B remediations (`leaked=False`).

### 1.2 `QA-RPT-01`: Daily Activity Multi-Shift Aggregation
- **Root Cause:** `daily_activity_report()` in [reports.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/reports.py#L71-L210) mapped `att_by_user = {r.user_id: r for r in att_rows}`, overwriting earlier shifts when an employee had multiple shifts on the same `work_date` (e.g. approved same-day re-check-ins).
- **Fix Implemented:**
  - Grouped all `AttendanceRecord` rows per `user_id` (`dict[str, list[AttendanceRecord]]`), ordered chronologically (`clock_in.asc()`).
  - Summed `work_seconds` (using `total_work_seconds` for completed shifts or live elapsed minus breaks for active shifts) and `break_seconds` (including active ongoing break time) across **every** shift for that employee on `report_date`.
  - Preserved active overnight shift visibility when `report_date == today_ist` (`(AttendanceRecord.work_date == report_date) | (AttendanceRecord.status.in_(("working", "on_break")))`), set `clock_in` to earliest shift `clock_in`, `clock_out` to `None` while any shift is active (or latest `clock_out` when all completed), and added `shifts_count`.
- **Verification:** [test_phase1_qa_fixes_mysql.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/test_phase1_qa_fixes_mysql.py) verified 2 same-day completed shifts (`6600s + 6900s = 13500s`, breaks `600s + 300s = 900s`, `shifts_count=2`) and an active overnight shift (`>= 35900s`, `status="working"`).

### 1.3 `QA-IDLE-03`: Idle Approval Permissions
- **Root Cause:** `/admin/idle-approvals*` in [admin.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/admin.py#L140-L215) was restricted to `admin_required` and `_validate_approver()` in [approval_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/approval_service.py#L72-L130) rejected `manager` and `hr` with `403`, ignoring `monitor_settings.idle_approvers`.
- **Fix Implemented:**
  - Updated `/admin/idle-approvals`, `/admin/idle-approvals/{id}`, `/approve`, and `/reject` to permit `Admin`, `HR`, and `Manager` (with dynamic `idle.manage` permission check).
  - Added `_get_configured_idle_approvers()`, `_validate_policy_role()`, and `_is_manager_authorized_for_employee()` in `approval_service.py`:
    - `admin` and `super_admin` retain full access under all policies.
    - `manager` access requires `monitor_settings.idle_approvers in ("manager", "both")` and strictly scopes listing, detail, approve, and reject to employees in the manager's department (`func.lower(User.department)`) or direct reporting line (`User.reporting_manager_id == reviewer.id`), excluding self.
    - `hr` access requires `monitor_settings.idle_approvers in ("hr", "both")`.
- **Verification:** [test_phase1_qa_fixes_mysql.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/test_phase1_qa_fixes_mysql.py) tested all three policies (`"manager"`, `"hr"`, `"both"`), cross-department manager denial (`403`), policy-disabled HR/Manager denial (`403`), approve (`200`), reject (`200`), and Employee/Team Lead denial (`403`).

### 1.4 Chrome Extension Production Configuration
- **Root Cause:** [manifest.json](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/manifest.json), [background.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/background.js), and [popup.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/popup.js) hardcoded `http://127.0.0.1:8001` and `http://localhost:5173`.
- **Fix Implemented:**
  - Added [config.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/config.js) (`TD_EXTENSION_CONFIG` separating `development` and `production` origins; `productionApiBaseUrl` / `productionPortalOrigin` intentionally left blank as required deployment inputs).
  - Added [manifest.template.json](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/manifest.template.json) and [package-extension.mjs](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/package-extension.mjs) supporting `--env=development` and `--env=production --api-url=https://... --portal-url=https://...`. Production packaging strictly rejects wildcards (`*`, `<all_urls>`), non-HTTPS origins, and `localhost`/`127.0.0.1`.
  - Updated `background.js`, [content-sync.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/content-sync.js), [popup.html](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/popup.html), `popup.js`, and [README.md](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/README.md) so production builds fail loudly if unconfigured instead of falling back to `127.0.0.1`, and support explicit API server URL validation (`TD_SET_API_BASE`).
- **Verification:** [background.test.mjs](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/background.test.mjs) (`3/3` tests passing) + `node package-extension.mjs --env=development`.

---

## 2. Phase 2 – Security and Policy Fixes Implemented

### 2.1 `QA-RBAC-02`: Dynamic RBAC Enforcement
- **Root Cause:** `require_permission()` in [deps.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/deps.py) was never wired into any router, and its `no such table` catch fell through to `403` in SQLite unit fixtures.
- **Fix Implemented:**
  - Updated `deps.py` with `has_role_permission()`, `check_user_permission()`, `require_permission()`, and `require_role_and_permission()` (falling back to `DEFAULT_ROLE_PERMISSION_MAP` *only* when `role_permissions` table does not exist in SQLite unit fixtures, while strictly enforcing MySQL `role_permissions` in production/MySQL tests).
  - Connected dynamic `role_permissions` enforcement across [admin.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/admin.py), [users.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/users.py), [attendance.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/attendance.py), [settings.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/settings.py), and [super_admin.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/super_admin.py).
  - Preserved all existing role boundaries (`super_admin` unrestricted & exclusively guarding `/super-admin/*`, `admin` escalation blocks, HR/Manager/Team Lead/Employee baseline scopes).
- **Verification:** [test_phase2_qa_fixes_mysql.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/test_phase2_qa_fixes_mysql.py) verified granting `audit.view` to HR (`403 -> 200`), revoking `audit.view` from HR (`200 -> 403`), and revoking `departments.manage` from Admin (`200 -> 403` while Super Admin retains `200`).

### 2.2 `QA-ORG-01`: Organization Policy Enforcement
- **Root Cause:** `organization_settings` policy columns (`allow_manual_timesheet_adjustments`, `min_password_length`, `require_password_rotation_days`, `session_timeout_minutes`) were stored but never checked during requests.
- **Fix Implemented:** Created [policy_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/policy_service.py) and enforced all four policies across backend APIs:
  - `allow_manual_timesheet_adjustments`: Checked via `ensure_manual_timesheet_adjustments_allowed()` in `POST /admin/timesheets/adjustments` and approval in `POST /admin/timesheets/adjustments/{adj_id}/review` (returns `403` when disabled).
  - `min_password_length`: Checked via `validate_password_against_org_policy()` in `/users/register`, `POST /users`, `POST /users/{id}/reset-password`, `POST /admin/employees/bulk-import`, `POST /auth/change-password`, and `super_admin_service` create/reset (returns `422` if below configured length).
  - `require_password_rotation_days`: Checked via `is_password_rotation_due()` on `POST /auth/login` using `AuditLog` password events (`password_changed`, `user_password_reset`, `super_admin_reset_admin_password`, `user_created`, etc.) with fallback to `user.created_at` (no schema change required). Sets `user.must_change_password = True` when overdue; `/auth/change-password` clears `must_change_password = False` and records `password_changed` in `audit_logs`.
  - `session_timeout_minutes`: Applied as JWT `exp` delta in `POST /auth/login` via `get_session_timeout_minutes()`, and enforced against token `iat_ms` on every authenticated request in `deps.py:get_current_user` (`401` when exceeded).

### 2.3 `QA-SS-02` & `QA-SS-03`: Screenshot Access Logging & Retention Unification
- **Fix Implemented:**
  - [screenshot_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/screenshot_service.py#L241): Added `"team_lead"` to `ScreenshotAccessLog` recording when viewing another employee's screenshot image.
  - [r2_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/r2_service.py#L233-L253) & [reports.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/reports.py#L446): Updated `get_storage_status(db)` to read `MonitorSettings.screenshot_retention_days` (default `30` instead of `90`), unifying `/admin/screenshots/policy-stats`, `/reports/monitoring-status`, and `/super-admin/backup-retention`.

---

## 3. Phase 3 – Operational Improvement Proposals (Inspection & Deployment Design)

These items were inspected without adding an unsafe in-process scheduler or altering production runtime configs:

1. **Automatic Stale Attendance Closure & Scheduled Screenshot Retention Purge:**
   - **Why Not In-Process (`APScheduler` / `asyncio` inside FastAPI):** Multi-worker Uvicorn/Gunicorn deployments would spawn duplicate schedulers, risking concurrent race conditions, partial purge runs, or lost jobs on worker restart.
   - **Recommended Production Architecture:**
     - Create an idempotent CLI entrypoint (`python -m app.jobs.maintenance --auto-close-shifts --purge-screenshots`) invoking `auto_close_stale_attendance()` and `purge_expired_screenshots()`.
     - Acquire a MySQL named advisory lock (`SELECT GET_LOCK('td_maintenance_job', 0)`) at start and release in `finally` (`SELECT RELEASE_LOCK('td_maintenance_job')`) so concurrent nodes/workers never overlap.
     - Batch screenshot purges (e.g., `200` rows per commit) with error-tolerant storage deletion before metadata removal, and schedule via Windows Task Scheduler / Linux `systemd` timer / Kubernetes `CronJob` every 15–60 minutes with structured log monitoring and non-zero exit alerts.
2. **Desktop Agent Device Heartbeats (`desktop-agent/agent.py`):**
   - Generate and persist a deterministic workstation UUID (`~/.time_doctor/device_id`) and call `POST /activities/heartbeat` on startup and every `SETTINGS_CACHE_SECONDS` (`60s`) with `client_type="desktop_agent"`, `status="online"`, `last_sync_at`, `sync_error_count`, and `last_error`. Handle `403` revocation via `revoke_agent_session()`.
3. **Chrome Extension Device Heartbeats (`browser-extension/background.js`):**
   - Persist `extensionDeviceId` in `chrome.storage.local` and emit `POST /activities/heartbeat` (`client_type="chrome_extension"`, `status=isSystemIdle ? "idle" : "online"`) inside the existing 1-minute `FLUSH_ALARM` handler, revoking session on `403`.
4. **CSV Formula Injection Protection (`admin_dashboard_service.py:export_csv_string`):**
   - Prefix string cell values whose stripped content begins with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading single quote (`'`) while leaving numeric types unquoted/unmodified.
5. **Avatar Endpoint Access/Privacy Policy (`auth.py:get_user_avatar`):**
   - Currently `GET /auth/avatars/{user_id}` is unauthenticated to support `<img src>` tags. Recommended hardening: replace raw UUID access with short-lived HMAC-signed URLs (`?expires=...&sig=...`) or authenticated `fetch()` -> `Blob` URLs in `UserAvatar` so active user UUIDs cannot be enumerated unauthenticated.

---

## 4. Files Modified and Created

### Modified
- [backend/app/deps.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/deps.py)
- [backend/app/routers/admin.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/admin.py)
- [backend/app/routers/attendance.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/attendance.py)
- [backend/app/routers/auth.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/auth.py)
- [backend/app/routers/reports.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/reports.py)
- [backend/app/routers/settings.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/settings.py)
- [backend/app/routers/super_admin.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/super_admin.py)
- [backend/app/routers/users.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/users.py)
- [backend/app/services/approval_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/approval_service.py)
- [backend/app/services/idle_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/idle_service.py)
- [backend/app/services/r2_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/r2_service.py)
- [backend/app/services/screenshot_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/screenshot_service.py)
- [backend/app/services/super_admin_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/super_admin_service.py)
- [browser-extension/background.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/background.js)
- [browser-extension/background.test.mjs](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/background.test.mjs)
- [browser-extension/content-sync.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/content-sync.js)
- [browser-extension/manifest.json](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/manifest.json)
- [browser-extension/popup.html](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/popup.html)
- [browser-extension/popup.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/popup.js)
- [browser-extension/README.md](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/README.md)
- [ADMIN_API_CATALOG.md](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/ADMIN_API_CATALOG.md)

### Created
- [backend/app/services/policy_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/policy_service.py)
- [backend/test_phase1_qa_fixes_mysql.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/test_phase1_qa_fixes_mysql.py)
- [backend/test_phase2_qa_fixes_mysql.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/test_phase2_qa_fixes_mysql.py)
- [browser-extension/config.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/config.js)
- [browser-extension/manifest.template.json](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/manifest.template.json)
- [browser-extension/package-extension.mjs](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/package-extension.mjs)
- [FUNCTIONAL_QA_FIX_REPORT.md](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/FUNCTIONAL_QA_FIX_REPORT.md)
- [FUNCTIONAL_QA_REGRESSION_RESULTS.md](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/FUNCTIONAL_QA_REGRESSION_RESULTS.md)

---

## 5. Remaining Issues, Deployment Blockers & Next Steps

- **All 7 Phase 1 & Phase 2 QA Defects Resolved & Verified via Automated Tests.**
- **Required Pre-Deployment Actions:**
  1. **Chrome Extension Production Packaging:** Run `node package-extension.mjs --env=production --api-url=https://<PROD_API_DOMAIN> --portal-url=https://<PROD_PORTAL_DOMAIN> --out=dist/production` with your actual production HTTPS origins before distribution (not run now because production domain is not yet configured in `.env`).
  2. **Live Interactive UI & Client Smoke Verification:** Execute live browser smoke tests across all 6 role portals, live Electron screen capture + OS idle detection, live Windows Desktop Agent UIA tracking, and live unpacked Chrome Extension tracking against the staging/production environment. (Automated tests passing does not substitute for live interactive UI/client verification.)
  3. **Phase 3 Operational Tasks (Optional / Recommended):** Implement the external cron maintenance runner (`auto_close_stale_attendance` + `purge_expired_screenshots`), client heartbeats, CSV formula escaping, and signed avatar URLs prior to large-scale rollout.
