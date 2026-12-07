# TIME DOCTOR – Complete Functional QA Audit Report

**Audit Type:** Read-Only / Savepoint-Isolated Functional & Security QA Audit (Zero Source, Schema, or Production Data Modifications)  
**Architecture:** TechnoMold Single-Organization (FastAPI + MySQL + React/Vite + Electron + Windows Desktop Agent + Chrome MV3 Extension)  
**Audit Date:** 2026-12-07

---

## 1. Executive Summary

A full-stack functional, RBAC, data-integrity, and security QA audit was conducted across the TIME DOCTOR backend, MySQL database, React frontend, Electron shell, Windows Desktop Agent, and Chrome Extension.

- **Automated & Savepoint-Isolated Verification:** Existing automated regression suites (`32` tests/checks across schema validation, MySQL integration, Super Admin security, frontend unit/SSR, ESLint, Vite build, desktop agent, and browser extension) passed `100%`. New read-only MySQL integrity queries across all `28` tables and `23` new savepoint-isolated ASGI functional/RBAC/security scenarios across all `6` roles uncovered **7 verified functional/security defects** and **2 architecture/deployment gaps**, while confirming strong core authentication, JWT revocation on suspension, cross-employee screenshot/usage IDOR isolation, and attendance/re-check-in state integrity.
- **Audit Boundaries (`NOT TESTED`):** Live interactive browser DOM execution against a running FastAPI+Vite server, live Electron `desktopCapturer`/`powerMonitor` execution on an interactive desktop, live Windows UI Automation browser tracking, live Chrome extension loading in Chrome/Edge, and Cloudflare R2 object storage were **not** executed live in this audit-only phase and are explicitly marked `NOT TESTED` rather than inferred from source inspection.

---

## 2. Modules Audited

1. **Authentication, Session & Profile:** [auth.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/auth.py), [deps.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/deps.py), [security.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/security.py), [AuthContext.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/context/AuthContext.jsx), [apiClient.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/services/apiClient.js)
2. **Role-Based Access & Frontend Routing:** [AppRoutes.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/AppRoutes.jsx), [RoleRoute.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/RoleRoute.jsx), [ProtectedRoute.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/ProtectedRoute.jsx), [Sidebar.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/components/navigation/Sidebar.jsx), [roleUtils.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/roleUtils.js)
3. **Employee Management & Onboarding:** [users.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/users.py), [admin.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/admin.py)
4. **Attendance & Shift Management:** [attendance.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/attendance.py), [attendance_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/attendance_service.py), [AttendancePage.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/pages/AttendancePage.jsx)
5. **Desktop Agent & Electron Shell:** [agent.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/desktop-agent/agent.py), [test_agent_attendance.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/desktop-agent/test_agent_attendance.py), [main.cjs](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/electron/main.cjs), [preload.cjs](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/electron/preload.cjs)
6. **Chrome Extension:** [manifest.json](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/manifest.json), [background.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/background.js), [content-sync.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/content-sync.js), [popup.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/popup.js), [background.test.mjs](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/background.test.mjs)
7. **Screenshots & Storage Policy:** [screenshots.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/screenshots.py), [screenshot_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/screenshot_service.py), [r2_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/r2_service.py)
8. **Idle Detection, Alerts & Approvals:** [idle.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/idle.py), [idle_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/idle_service.py), [approval_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/approval_service.py)
9. **Reports, Usage, Timesheets & CSV Exports:** [reports.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/reports.py), [activities.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/activities.py), [admin_dashboard_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/admin_dashboard_service.py)
10. **Admin & Super Admin Governance:** [super_admin.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/super_admin.py), [super_admin_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/super_admin_service.py), [admin_ops_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/admin_ops_service.py), [settings.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/settings.py)
11. **Global Search:** [search.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/search.py), [search_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/search_service.py), [globalSearchService.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/globalSearchService.js)

---

## 3. Role-Based Access Matrix

Verified via savepoint-isolated ASGI tests (`QA-RBAC-01`, `test_super_admin_mysql.py`, `test_admin_modules_mysql.py`, `test_search_mysql.py`) and frontend route/sidebar inspection ([AppRoutes.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/AppRoutes.jsx), [Sidebar.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/components/navigation/Sidebar.jsx)):

| Module / Endpoint | Super Admin | Admin | HR | Manager | Team Lead | Employee |
|---|---|---|---|---|---|---|
| **Super Admin Portal & Governance (`/super-admin/*`)** | **200 Allow** | 403 Deny | 403 Deny | 403 Deny | 403 Deny | 403 Deny |
| **Admin Dashboard & Directory (`/admin/dashboard/overview`, `/admin/employees`)** | **200 Allow** | **200 Allow** | 403 Deny | 403 Deny | 403 Deny | 403 Deny |
| **User Approvals & Lifecycle (`/users`, `/users/pending`, `/users/{id}/*`)** | **200 Allow** | **200 Allow** (no Admin/SA) | 403 Deny | 403 Deny | 403 Deny | 403 Deny |
| **RBAC Matrix & Audit Logs (`/admin/rbac/matrix`, `/admin/audit-logs`)** | **200 Allow** | **200 Allow** (cannot edit SA/admins.manage) | 403 Deny | 403 Deny | 403 Deny | 403 Deny |
| **Idle Approvals (`/admin/idle-approvals*`)** | **200 Allow** | **200 Allow** | 403 Deny *(Gap)* | 403 Deny *(Gap)* | 403 Deny | 403 Deny |
| **Timesheets, Shifts, Holidays, Att. Analytics (`/admin/timesheets*`, `/admin/shifts`, `/admin/attendance/analytics`)** | **200 Allow** | **200 Allow** | **200 Allow** *(API only; no UI route)* | 403 Deny | 403 Deny | 403 Deny |
| **HR Re-Check-In Approvals & Auto-Close (`/attendance/hr/recheckin-requests*`, `/attendance/admin/auto-close`)** | **200 Allow** | **200 Allow** | **200 Allow** | 403 Deny | 403 Deny | 403 Deny |
| **Stale Active Shifts (`/attendance/admin/stale-shifts`)** | **200 Allow** | **200 Allow** | **200 Allow** | **200 Allow** | 403 Deny | 403 Deny |
| **Team Attendance (`/attendance/team/today`, `/attendance/team/records`, `/attendance/admin/overview`)** | **200 Allow** (All) | **200 Allow** (All) | **200 Allow** (All) | **200 Allow** (All) | **200 Allow** (Dept) | 403 Deny |
| **Monitoring Status (`/reports/monitoring-status`)** | **200 Allow** | **200 Allow** | **200 Allow** | **200 Allow** | 403 Deny | 403 Deny |
| **Daily Activity & Activity Logs (`/reports/daily-activity`, `/reports/activity-logs`)** | **200 Allow** (All) | **200 Allow** (All) | **200 Allow** (All) | **200 Allow** (All) | **200 Allow** (Dept) | **200 Allow** (Self) |
| **Screenshots (`/screenshots`, `/screenshots/{id}/image`)** | **200 Allow** (All) | **200 Allow** (All) | **200 Allow** (All) | **200 Allow** (All) | **200 Allow** (Dept; *unlogged*) | **200 Allow** (Self API; *hidden in UI*) |
| **Idle Remediations (`/idle/remediations`)** | **200 Allow** (All) | **200 Allow** (All) | **200 Allow** (All) | **200 Allow** (All) | **200 Allow** *(BUG: leaks other depts)* | **200 Allow** (Own) |
| **Global Search (`/search`)** | **200 Allow** (All 8 cats) | **200 Allow** (All 8 cats) | **200 Allow** (Scoped) | **200 Allow** (Scoped) | **200 Allow** (Dept) | **200 Allow** (Self) |
| **Monitoring Settings (`GET / PUT /settings/monitor`)** | GET 200 / PUT 200 | GET 200 / PUT 200 | GET 200 / PUT 403 | GET 200 / PUT 403 | GET 200 / PUT 403 | GET 200 / PUT 403 |
| **Own Attendance, Profile, Notifications (`/attendance/*`, `/auth/me*`, `/notifications/me`)** | **200 Allow** | **200 Allow** | **200 Allow** | **200 Allow** | **200 Allow** | **200 Allow** |

*Frontend Alignment Note:* In [AppRoutes.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/AppRoutes.jsx), `/admin/*` pages require `[ADMIN, SUPER_ADMIN]`, so `HR` has API access to `/admin/timesheets`, `/admin/shifts`, and `/admin/attendance/analytics` without UI pages/sidebar links. Conversely, `ADMIN` has route permission for `/monitoring` in `AppRoutes.jsx` without a sidebar link in [Sidebar.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/components/navigation/Sidebar.jsx).

---

## 4. Feature-Wise Summary & PASS / FAIL / NOT TESTED Status

Detailed step-by-step test cases (`TC-001` through `TC-044`) are documented in [FUNCTIONAL_QA_TEST_CASES.md](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/FUNCTIONAL_QA_TEST_CASES.md).

| Functional Area | Verified Working (`PASS`) | Defective (`FAIL`) | Untested Live (`NOT TESTED`) |
|---|---|---|---|
| **1. RBAC & Auth** | Login (email & employee code), 401/403 on bad/pending/expired/revoked tokens, 19x6 API matrix, Admin cannot escalate/touch Super Admin or other Admins, Super Admin endpoints isolated | Dynamic DB RBAC matrix toggles (`PUT /admin/rbac/roles/{id}/permissions`) do not gate APIs because routers use hardcoded `require_role` (`QA-RBAC-02`) | Live browser UI login/logout, redirect flow, and direct URL entry in browser |
| **2. Employee Management** | Public register (`pending`), approve, edit, bulk import, suspend/reinstate, disable, CSV export, profile/avatar upload/delete | None in backend API/MySQL | Live UI employee modals and bulk-import file upload |
| **3. Attendance & Shifts** | Clock-in, multiple breaks, clock-out, same-day re-check-in gate (HR approve/reject/consume), stale-shift detection, HR checkout correction + audit trail, overnight/pagination tests | Stale open shifts (`2` rows from `2026-12-03`) are not auto-closed automatically; manual `POST /attendance/admin/auto-close` required | Live UI clock-in/break widget ticking and CSV/report UI interactions |
| **4. Desktop Agent** | 6 unit tests (`test_agent_attendance.py`): `/attendance/today` unwrapping, log dedup, portal session switch/sign-out, HTTP 403 revocation & buffer purge | Does not send heartbeats to `/activities/heartbeat`; discards buffered samples if shift leaves `'working'` status | Live Windows UI Automation (`uiautomation`) domain capture and live Electron `desktopCapturer`/`powerMonitor` execution |
| **5. Chrome Extension** | 2 unit tests (`background.test.mjs`): popup active-domain sampling, 140-item batched flush, HTTP 403 queue rejection, cross-user isolation | Manifest/content-script hardcodes `localhost:5173`/`127.0.0.1:8001` (blocks auto-sync on non-localhost production domains); does not call `/activities/heartbeat` | Live unpacked MV3 extension execution inside Chrome/Edge |
| **6. Screenshots & Policy** | Upload validation/dedup, cross-employee & out-of-dept IDOR blocked (`403`), HR/Admin image view writes `ScreenshotAccessLog` | Team Lead image view (`200`) does **not** write `ScreenshotAccessLog` (`QA-SS-02`); retention config mismatch (`30d` in `policy-stats` vs `90d` in `monitoring-status`, `QA-SS-03`); no automatic retention purge scheduler | Live Electron screen capture upload; Cloudflare R2 storage path |
| **7. Idle & Alerts** | Idle start/end reconstructs server-side duration, triggers Stage 1 (`5m`) and Stage 2 (`15m`) alerts + `IdleApproval`, employee cannot resolve/dismiss (`403`) | `Team Lead` calling `/idle/remediations` sees alerts from **other departments** (`QA-SEC-01`); `Manager`/`HR` blocked (`403`) from `/admin/idle-approvals` despite `idle_approvers="both"` (`QA-IDLE-03`) | Live Electron OS idle/lock/wake modal & audio/toast notifications |
| **8. Reports & Timesheets** | Timesheet review, adjustments create/review, org usage summary, CSV exports (`employees`, `timesheets`, `usage`, `audit-logs`), app/web usage batch + dedup | `/reports/daily-activity` overwrites earlier shifts on same `work_date` when same-day re-check-in occurred (`QA-RPT-01`: `work_seconds=0` instead of `>=1800`) | Live UI chart rendering and downloaded CSV inspection in Excel |
| **9. Admin & Super Admin** | Dept/Team/Shift/Holiday/Category Rules/Notifications CRUD, Admin overview KPIs, Super Admin system-health, config snapshot, branding, dashboard preferences | `allow_manual_timesheet_adjustments=False` does not block adjustment creation (`QA-ORG-01`); `min_password_length`, `require_password_rotation_days`, `session_timeout_minutes` not enforced | Live UI branding logo upload & drag/order widget customization |
| **10. Global Search** | Cross-category search across 8 categories, employee isolated to self, team lead isolated to department, 422 on invalid category | None observed in backend API | Live header search dropdown keyboard navigation in browser |

---

## 5. API & Database Verification

Read-only MySQL inspection (`qa_db_integrity.py`) and schema validation (`check_schema.py`) verified:
- **Schema & Constraints:** `28` tables; `check_schema.py` -> `NULLABILITY CHECK: PASSED`.
- **Production Row Counts Observed (Unmodified):** `users=9` (`super_admin=1`, `admin=1`, `hr=1`, `employee=6`, `manager=0`, `team_lead=0`), `roles=6`, `permissions=24`, `role_permissions=144` (`super_admin=24/24`, `admin=22/24`, `hr=12/24`, `manager=8/24`, `team_lead=7/24`, `employee=2/24`), `departments=5`, `shifts=1`, `attendance_records=14`, `attendance_recheckin_requests=4`, `attendance_corrections=2`, `idle_sessions=76`, `idle_approvals=21`, `system_alerts=31`, `system_alert_remediations=39`, `screenshots=38`, `screenshot_access_logs=0`, `app_usage=1343`, `application_categories=67`, `audit_logs=37`, `timesheet_adjustments=1`, `timesheets=0`, `agent_devices=0`, `holidays=0`, `teams=0`, `notifications=0`.
- **Integrity Checks:** `duplicate_emails=0`, `duplicate_employee_codes=0`, `invalid_working_with_clockout=0`, `invalid_completed_no_clockout=0`, `invalid_negative_durations=0`, `invalid_clockout_before_clockin=0`, `invalid_app_usage_duration=0`, `invalid_idle_duration=0`, and `0` orphaned FK references across `attendance_records`, `screenshots`, `idle_sessions`, `app_usage`, `system_alerts`, and `timesheets`.
- **Notable Live State Findings:** `multi_attendance_same_user_date=2` (confirms real same-day re-check-in rows exist in production DB, making defect `QA-RPT-01` active in production) and `open_shifts_count=2` (stale unclosed shifts from `2026-12-03` for `hr` and `admin`).
- **Savepoint Rollback Guarantee:** `qa_functional_rbac.py` verified `16/16` table row counts identical before and after execution.

---

## 6. Security Findings with Severity

| ID | Severity | Finding & Evidence |
|---|---|---|
| **SEC-01** | **High** | **Cross-Department Alert Remediation Leakage (`GET /idle/remediations`):** [idle_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/idle_service.py#L602-L636) only restricts `employee` and returns global `SystemAlertRemediation` rows to `team_lead`. Savepoint test `QA-SEC-01` confirmed a Dept A Team Lead received a Dept B employee's alert remediation record (`leaked=True`). |
| **SEC-02** | **High** | **Dynamic RBAC Matrix Disconnected from Enforcement:** [deps.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/deps.py#L154-L191) defines `require_permission()`, which is never used by any router. Modifying permissions in `AdminRbacPage` (`PUT /admin/rbac/roles/{id}/permissions`) does not revoke or grant API access (`QA-RBAC-02`), creating a false sense of security for administrators adjusting role capabilities. |
| **SEC-03** | **Medium** | **Unenforced Organization Security Policies:** [organization_settings](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/models.py#L361-L375) fields `min_password_length`, `require_password_rotation_days`, `session_timeout_minutes`, and `allow_manual_timesheet_adjustments` are persisted via `/admin/organization-settings` but ignored by enforcement logic (`QA-ORG-01` confirmed `POST /admin/timesheets/adjustments` returned `201` even when `allow_manual_timesheet_adjustments=False`). |
| **SEC-04** | **Medium** | **Missing Audit Log for Team Lead Screenshot Access:** [screenshot_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/screenshot_service.py#L241) omits `team_lead` from `ScreenshotAccessLog` recording. Confirmed via `QA-SS-02` (`tl_status=200`, `tl_logged=False`). |
| **SEC-05** | **Medium** | **Device Revocation Unavailable Without Client Heartbeats:** Because desktop agent, extension, and Electron never call `POST /activities/heartbeat`, `agent_devices` has `0` rows; inferred workstations listed by `list_agent_devices()` cannot be individually revoked via `/admin/devices/{id}/revoke` (user-level suspension still revokes JWTs). |
| **SEC-06** | **Low** | **CSV Formula Injection Risk:** `export_csv_string()` in [admin_dashboard_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/admin_dashboard_service.py#L937-L942) writes raw string cells without prefix-escaping leading `=`, `+`, `-`, `@` characters. |
| **SEC-07** | **Low** | **Unauthenticated Avatar Endpoint:** `GET /auth/avatars/{user_id}` ([auth.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/auth.py#L305-L324)) serves active user avatar bytes without requiring a JWT (unlike `/screenshots/{id}/image`). |

*Positive Security Controls Verified:* JWT signature/expiry validation, immediate pre-suspension token revocation surviving reinstatement (`QA-SEC-02`), Super Admin governance & privilege-escalation blocking (`test_super_admin_mysql.py`), cross-employee screenshot & app-usage IDOR blocks (`403`), parameterized SQLAlchemy queries, bcrypt password hashing, and sanitized error responses (no stack traces leaked).

---

## 7. Technical Verification, Runtime Errors & Logs

### Test Execution Inventory (Newly Executed vs. Reused)
| Suite | Status | Execution Context |
|---|---|---|
| Backend Schema Validation (`check_schema.py`) | **PASS** | Reused from earlier in this session (no code edits since) |
| Backend MySQL & Security Integration Suite (9 files, `11` tests, `-W default`) | **PASS** (`17.577s`, 0 warnings) | Reused from earlier in this session |
| Super Admin Regression Test (`test_super_admin_mysql.py`) | **PASS** (`7.760s`) | Reused from earlier in this session |
| Frontend Unit & Vite SSR Tests (`node --test src/lib/*.test.mjs`, `12` tests) | **PASS** (`17.62s`) | Reused from earlier in this session |
| Frontend ESLint (`npm run lint`) & Vite Build (`npm run build`) | **PASS** (`0` errors / `3.31s`) | Reused from earlier in this session |
| Desktop Agent Unit Tests (`test_agent_attendance.py`, `6` tests) | **PASS** (`1.918s`) | Reused from earlier in this session |
| Browser Extension Unit Tests (`background.test.mjs`, `2` tests) | **PASS** (`297.7ms`) | Reused from earlier in this session |
| Read-Only MySQL Data Integrity Audit (`qa_db_integrity.py`) | **PASS** (`28` tables, `0` orphans/invalid rows) | **Newly executed** in this QA audit |
| Savepoint-Isolated 6-Role Functional/Security QA (`qa_functional_rbac.py`) | **MIXED** (`17` PASS / `6` FAIL findings; `16/16` table rollback verified) | **Newly executed** in this QA audit |

### Logs Inspected
- **Desktop Agent Log ([agent.log](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/desktop-agent/agent.log)):**
  - Historical `2026-12-01`: `404` on `/settings/monitor`, `HTTP 503`, `ConnectionResetError(10054)`, and `WinError 10061` when backend was restarting/stopped.
  - Historical `2026-12-03`: `WARNING JWT expired or invalid (401). Clearing cached token.` (`09:14:43`) and two `Read timed out. (read timeout=15)` warnings syncing app usage (`12:41:51`, `15:35:17`). Agent recovered cleanly and resumed polling.
- **Frontend / Vite SSR Output:** Non-fatal `WebSocket server error: Port 24678 is already in use` during parallel `node --test` SSR workers, and Rollup chunk warning (`dist/assets/App-ax2KcM5i.js` at `670.84 kB`).

---

## 8. Evidence & Artifacts

- **Database State:** Verified via `qa_db_integrity.py` (`28` tables, `0` orphaned FKs, `2` stale shifts, `2` multi-shift dates).
- **Savepoint QA Output:** Verified via `qa_functional_rbac.py` with `outer_tx.rollback()` and pre/post count assertion across `16` tables.
- **Live Screenshots:** No live browser/Electron UI sessions were captured during this audit-only phase (`NOT TESTED` for visual UI click-through).

---

## 9. Issues Requiring Fixes & Deployment Blockers

### Deployment Blockers (Must Fix Before Production Rollout)
1. **Fix `QA-SEC-01` (High):** Scope `list_recent_remediations()` in `idle_service.py` to the Team Lead's department (and self), preventing cross-department alert data exposure.
2. **Fix `QA-RPT-01` (High):** Aggregate all `AttendanceRecord` rows per `user_id` on `report_date` in `reports.py:daily_activity_report()` instead of dictionary-overwriting `att_by_user[r.user_id]`.
3. **Fix `QA-IDLE-03` (Medium-High):** Enable `Manager` and `HR` roles to view and review `IdleApproval` items matching `monitor_settings.idle_approvers` (`manager`/`hr`/`both`), or align UI/settings with actual backend policy.
4. **Update Chrome Extension Production Origins (`manifest.json` / `popup.js`):** Replace hardcoded `localhost:5173`/`127.0.0.1:8001` host permissions and `content_scripts` matches with production domain origins before distributing the extension.

### Non-Blocking Issues Recommended for Stabilization
5. Wire `require_permission()` (or remove misleading toggle UI) so `AdminRbacPage` reflects actual API enforcement (`QA-RBAC-02`).
6. Enforce `organization_settings` policy flags (`allow_manual_timesheet_adjustments`, `min_password_length`, `session_timeout_minutes`, `require_password_rotation_days`) (`QA-ORG-01`).
7. Record `ScreenshotAccessLog` when `team_lead` views a department employee's screenshot (`QA-SS-02`).
8. Unify screenshot retention setting (`monitor_settings.screenshot_retention_days` vs `SCREENSHOT_RETENTION_DAYS` env) and add scheduled background jobs (or documented cron scripts) for stale-shift auto-close and screenshot retention purge (`QA-SS-03`).
9. Emit `POST /activities/heartbeat` from `desktop-agent/agent.py` and `browser-extension/background.js` so `/admin/devices` supports live heartbeats and device-level revocation.
10. Neutralize CSV formula prefixes in `export_csv_string()` (`SEC-06`).

---

## 10. Final Readiness Assessment

**Verdict: CONDITIONAL NO-GO (4 Pre-Production Blockers + Live E2E UI/Client Verification Pending)**

While the core FastAPI + MySQL architecture, authentication/JWT revocation, Super Admin governance, schema integrity, and automated unit/integration test suites (`32/32`) are solid, TIME DOCTOR is **not yet cleared for production** until:
1. The **4 blockers** above (`QA-SEC-01` cross-dept remediation leak, `QA-RPT-01` same-day multi-shift report undercounting, `QA-IDLE-03` Manager/HR idle approval access, and Chrome Extension production origins) are resolved.
2. An interactive **live smoke test** is completed for the React web UI, Electron screen capture + OS idle, Windows Desktop Agent UIA domain tracking, and Chrome Extension against the production/staging origin.
