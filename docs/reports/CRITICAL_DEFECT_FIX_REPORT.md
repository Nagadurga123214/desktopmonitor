# TIME DOCTOR – Critical Defect Fix Report

**Project:** TIME DOCTOR (TechnoMold IT Solutions Pvt Ltd — Single Organization)  
**Project Root:** `C:\Users\DURGA\Downloads\TIME_DOCTOR_MySQL_Structure\TIME_DOCTOR`  
**Date:** 2026-12-07  
**Scope:** Resolution of `DEFECT-AGENT-01`, `DEFECT-SS-POLICY-01`, `DEFECT-UI-01`, and `DEFECT-UI-02` identified in `LIVE_VERIFICATION_REPORT.md` and `REMAINING_BLOCKERS.md`. Preserved TechnoMold single-organization architecture with zero SQL migrations, zero production data mutations, and intact Admin / Super Admin security boundaries.

---

## 1. Fixes Implemented & Root Causes

### 1.1 `DEFECT-AGENT-01` – Desktop Agent Startup Crash Without Cached Session
- **Root Cause:** `authenticate_client()` in [desktop-agent/agent.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/desktop-agent/agent.py#L541-L543) raised `RuntimeError("No cached JWT token and no --email/--password supplied in non-interactive mode.")` before entering the portal-session polling loop. When running `npm run electron:dev` (`concurrently -k`), `agent.py` exited with code `1` whenever no active JWT was cached, terminating Vite and Electron.
- **Implementation Details:**
  - Updated `authenticate_client(client, args)` so non-interactive daemon startups (`not args.once` without `--email` / `AGENT_IDENTIFIER`) enter a clean `AUTH_REQUIRED` waiting state (`return None`) instead of crashing.
  - Added `_rejected_portal_token` and `_auth_wait_logged` tracking on `FastAPIAgentClient` so expired/revoked tokens are cleared once and ignored until Electron writes a new login session to `~/.time_doctor/agent_session.json`, preventing `/auth/me` polling storms or leaking tokens/passwords in logs.
  - Updated `main()` loop unauthenticated branch to poll `sync_portal_session_if_changed()` every `AUTH_WAIT_SECONDS` (`5s`), automatically resuming monitoring upon Electron sign-in, pausing on logout, and recovering cleanly across restarts.
  - Synchronized identical bytes across [desktop-agent/agent.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/desktop-agent/agent.py), [desktop-agent/agent_dist_reference.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/desktop-agent/agent_dist_reference.py), and [frontend/public/desktop_agent/agent.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/public/desktop_agent/agent.py).

### 1.2 `DEFECT-SS-POLICY-01` – Screenshot Privacy Policy Not Enforced
- **Root Cause:** Neither `IdleTrackerContext.jsx` / `useScreenshotUploader.js` nor `screenshot_service.py` checked `monitor_settings.screenshots_enabled` before capturing or persisting employee screenshots.
- **Implementation Details:**
  - **Backend:** Added `get_monitor_policy_row()` and `ensure_screenshots_enabled()` in [policy_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/policy_service.py#L112-L149). When `screenshots_enabled` is `false` (or the singleton policy row is unavailable), `ensure_screenshots_enabled()` records an audit log (`action="screenshot_upload_blocked"`, `module="screenshots"`, `status="denied"`) and raises HTTP `403`. Wired into `upload_employee_screenshot()` ([screenshot_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/screenshot_service.py#L62-L74)) and [screenshots.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/screenshots.py#L39-L51) before image decoding or storage.
  - **Frontend / Electron:** Created [screenshotPolicy.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/screenshotPolicy.js) (`isScreenshotCapturePermitted()` failing closed on `null`/unavailable/false policy + `createScreenshotCaptureController()`), updated [useScreenshotUploader.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/hooks/useScreenshotUploader.js) to stop `window.screenshotAPI` and clear queues whenever policy disables capture, and updated [IdleTrackerContext.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/context/IdleTrackerContext.jsx#L65-L176) to poll `/settings/monitor` every `60s` and fail closed to `null` if policy retrieval fails.

### 1.3 `DEFECT-UI-01` – HR / Manager Frontend Route & Sidebar Access Parity
- **Root Cause:** Backend RBAC supported HR and Manager on `/admin/idle-approvals*` and HR on `/admin/timesheets*`, while [AppRoutes.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/AppRoutes.jsx) locked both routes inside `[ROLES.ADMIN, ROLES.SUPER_ADMIN]`, `Sidebar.jsx` used static role switches without `/admin/timesheets` or `/admin/idle-alerts` for HR/Manager, and `UserOut` did not expose effective permissions to the UI.
- **Implementation Details:**
  - **Backend:** Added `permissions: list[str]` and `min_password_length: int` to `UserOut` ([schemas.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/schemas.py#L79-L80)), populated from live MySQL `role_permissions` & `organization_settings` via `attach_user_profile_context()` ([deps.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/deps.py#L233-L259)) in `/auth/login`, `/auth/me`, and `PATCH /auth/me` ([auth.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/auth.py#L240-L280)). Extended `/admin/timesheets*` (`timesheets.view`, `timesheets.approve`) to permit `Manager` strictly scoped to their own department/direct reports ([admin.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/admin.py#L130-L535), [admin_dashboard_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/admin_dashboard_service.py#L552-L580)) and scoped `Manager` in `list_idle_sessions()`, `list_system_alerts()`, and `_check_alert_access()` ([idle_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/idle_service.py#L322-L497)).
  - **Frontend:** Created [rbacPolicy.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/rbacPolicy.js) (`hasEffectivePermission`, `canAccessRoute`, `buildSidebarNavItems`), updated [RoleRoute.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/RoleRoute.jsx), [AppRoutes.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/AppRoutes.jsx), [Sidebar.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/components/navigation/Sidebar.jsx), [AdminTimesheetsPage.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/pages/AdminTimesheetsPage.jsx), and [AdminIdleAlertsPage.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/pages/AdminIdleAlertsPage.jsx). HR and Manager can navigate to `/admin/timesheets` and `/admin/idle-alerts` when their effective MySQL permissions (`timesheets.view`, `idle.manage`) allow it; Team Lead and Employee remain blocked; Super Admin governance isolation remains intact.

### 1.4 `DEFECT-UI-02` – Mandatory Password Rotation Frontend Enforcement
- **Root Cause:** Backend `/auth/login` set `must_change_password = True` per `require_password_rotation_days`, but the React frontend had zero checks or dedicated UI blocking protected routes until password rotation completed.
- **Implementation Details:**
  - Created [ForcePasswordChangePage.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/pages/ForcePasswordChangePage.jsx) mapped to `/change-password` inside `ProtectedRoute` and outside `DashboardLayout` ([AppRoutes.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/AppRoutes.jsx#L74-L81)).
  - Added `shouldEnforcePasswordRotation()` and `getProtectedRouteDecision()` in [rbacPolicy.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/rbacPolicy.js#L106-L132) and wired them in [ProtectedRoute.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/ProtectedRoute.jsx) so any user with `must_change_password === true` is unconditionally redirected to `/change-password` across direct URL navigation and page reloads.
  - On password submit (`POST /auth/change-password`), `ForcePasswordChangePage` enforces `profile.min_password_length`, surfaces backend errors cleanly, calls `refreshProfile()` (`GET /auth/me`), and unlocks `/dashboard` only after confirming `must_change_password === false` from the backend without storing passwords in browser storage or logs.

---

## 2. Files Modified and Created

### Modified
- [backend/app/deps.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/deps.py)
- [backend/app/schemas.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/schemas.py)
- [backend/app/routers/auth.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/auth.py)
- [backend/app/routers/admin.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/admin.py)
- [backend/app/routers/screenshots.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/screenshots.py)
- [backend/app/services/policy_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/policy_service.py)
- [backend/app/services/screenshot_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/screenshot_service.py)
- [backend/app/services/admin_dashboard_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/admin_dashboard_service.py)
- [backend/app/services/idle_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/idle_service.py)
- [desktop-agent/agent.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/desktop-agent/agent.py)
- [desktop-agent/agent_dist_reference.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/desktop-agent/agent_dist_reference.py)
- [desktop-agent/test_agent_attendance.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/desktop-agent/test_agent_attendance.py)
- [frontend/public/desktop_agent/agent.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/public/desktop_agent/agent.py)
- [frontend/src/context/IdleTrackerContext.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/context/IdleTrackerContext.jsx)
- [frontend/src/hooks/useScreenshotUploader.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/hooks/useScreenshotUploader.js)
- [frontend/src/routes/ProtectedRoute.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/ProtectedRoute.jsx)
- [frontend/src/routes/RoleRoute.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/RoleRoute.jsx)
- [frontend/src/routes/AppRoutes.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/AppRoutes.jsx)
- [frontend/src/components/navigation/Sidebar.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/components/navigation/Sidebar.jsx)
- [frontend/src/pages/AdminTimesheetsPage.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/pages/AdminTimesheetsPage.jsx)
- [frontend/src/pages/AdminIdleAlertsPage.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/pages/AdminIdleAlertsPage.jsx)

### Created
- [backend/test_critical_defects_mysql.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/test_critical_defects_mysql.py)
- [frontend/src/lib/screenshotPolicy.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/screenshotPolicy.js)
- [frontend/src/lib/rbacPolicy.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/rbacPolicy.js)
- [frontend/src/pages/ForcePasswordChangePage.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/pages/ForcePasswordChangePage.jsx)
- [frontend/src/lib/criticalDefects.test.mjs](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/criticalDefects.test.mjs)
- [CRITICAL_DEFECT_FIX_REPORT.md](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/CRITICAL_DEFECT_FIX_REPORT.md)
- [CRITICAL_DEFECT_REGRESSION_RESULTS.md](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/CRITICAL_DEFECT_REGRESSION_RESULTS.md)
- [UPDATED_PRODUCTION_READINESS_CHECKLIST.md](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/UPDATED_PRODUCTION_READINESS_CHECKLIST.md)

---

## 3. Manual Testing Instructions (Windows Desktop & Isolated Staging)

1. **`DEFECT-AGENT-01` (Electron + Agent Startup):**
   - Clear or sign out `~/.time_doctor/agent_session.json`. Run `npm run electron:dev` in `TIME_DOCTOR/frontend`.
   - Confirm Electron opens `/login`, Vite stays online, and agent logs `AUTH_REQUIRED: Waiting for Electron/portal authentication handoff.` without exiting.
   - Sign in with an approved Employee account, check in, wait `<= 60s`, confirm app/domain telemetry logs without `401`/`403` errors; sign out, close, and reopen Electron to verify resume.
2. **`DEFECT-SS-POLICY-01` (Screenshot Privacy):**
   - As Admin, set Settings -> `Screenshots Enabled = OFF` (`screenshots_enabled: false`). In an active Employee Electron session, confirm no `desktopCapturer` frames capture or queue and direct `POST /screenshots` returns `403` + writes `screenshot_upload_blocked` in Audit Logs. Re-enable and verify captures resume.
3. **`DEFECT-UI-01` (HR / Manager UI Parity):**
   - On an isolated staging DB seeded with `hr` and `manager` accounts, verify both roles see `Timesheets` and `Idle & Alerts` in the Sidebar when `timesheets.view` and `idle.manage` are enabled, Manager sees only department/direct-report rows, and revoking those permissions in Admin RBAC removes both navigation links and blocks direct URLs.
4. **`DEFECT-UI-02` (Mandatory Password Rotation):**
   - Sign in with an account where `must_change_password = true`; verify automatic redirect to `/change-password`, verify navigating directly to `/dashboard` or refreshing stays on `/change-password`, test an invalid current password and `< min_password_length`, then submit a valid new password and confirm redirect to `/dashboard` + login with new password.

---

## 4. Remaining Blockers Before Production Sign-Off

Automated test suites and lint/build checks passing **do not** establish production readiness on their own. Remaining external/deployment prerequisites before cutover:
1. Interactive UI & Windows desktop verification in an unlocked interactive Windows session across all 6 staging roles (confirming live `desktopCapturer` non-zero JPEG thumbnails and Windows UIA browser domain extraction).
2. Real HTTPS production API/portal domain packaging for the Chrome Extension (`node package-extension.mjs --env=production ...`).
3. Cloudflare R2 credentials & live smoke test (if R2 object storage will be enabled in production).
4. Optional Phase 3 operational safeguards (scheduled CLI maintenance runner, agent/extension heartbeats, CSV formula injection protection, signed/authenticated avatar URLs).
