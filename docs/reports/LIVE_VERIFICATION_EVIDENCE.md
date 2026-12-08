# TIME DOCTOR – Live Verification Evidence Log

**Audit Timestamp:** 2026-12-07 10:12 – 10:52 IST  
**Live Backend Verified:** `http://127.0.0.1:8001` (PID `6280` / worker `10152`, `uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload`, connected to MySQL `time_doctor_db`, `112` OpenAPI paths)  
**Secrets Handling:** No passwords, JWTs, API keys, or connection strings are printed or stored in this document.

---

## 1. Exact Section 1 Test Matrix (Backend & MySQL Fixes)

Executed via:
```powershell
.\TIME_DOCTOR\backend\venv311\Scripts\python.exe C:\Users\DURGA\.gemini\antigravity\brain\3e14a72e-4587-458b-9574-4d08c498cf78\scratch\run_section1_live_and_savepoint.py
```

| Test ID | Execution Mode | Role | Endpoint | Expected Result | Actual HTTP Status / Result | Database Evidence | Status |
|---|---|---|---|---|---|---|---|
| `LIVE-RPT-01-2026-12-01` | Live HTTP (`127.0.0.1:8001`) | `admin` | `GET /reports/daily-activity?date=2026-12-01` | `200`, `shifts_count=2`, `work_seconds=6555` | `HTTP 200`, `shifts_count=2`, `work_seconds=6555` | 2 MySQL `attendance_records` (`50 + 6505 = 6555`) for `bfedd120` | **PASS** |
| `LIVE-RPT-01-2026-12-02` | Live HTTP (`127.0.0.1:8001`) | `admin` | `GET /reports/daily-activity?date=2026-12-02` | `200`, `shifts_count=2`, `work_seconds=68045` | `HTTP 200`, `shifts_count=2`, `work_seconds=68045` | 2 MySQL `attendance_records` (`661 + 67384 = 68045`) for `bfedd120` | **PASS** |
| `LIVE-IDLE-03-super_admin` | Live HTTP (`127.0.0.1:8001`) | `super_admin` | `GET /admin/idle-approvals` | `HTTP 200` (`idle_approvers=both`) | `HTTP 200` (`rows_returned=18`) | Live `monitor_settings.idle_approvers=both` | **PASS** |
| `LIVE-IDLE-03-admin` | Live HTTP (`127.0.0.1:8001`) | `admin` | `GET /admin/idle-approvals` | `HTTP 200` (`idle_approvers=both`) | `HTTP 200` (`rows_returned=18`) | Live `monitor_settings.idle_approvers=both` | **PASS** |
| `LIVE-IDLE-03-hr` | Live HTTP (`127.0.0.1:8001`) | `hr` | `GET /admin/idle-approvals` | `HTTP 200` (`idle_approvers=both`) | `HTTP 200` (`rows_returned=18`) | Live `monitor_settings.idle_approvers=both` | **PASS** |
| `LIVE-IDLE-03-employee` | Live HTTP (`127.0.0.1:8001`) | `employee` | `GET /admin/idle-approvals` | `HTTP 403` (`idle_approvers=both`) | `HTTP 403` | Blocked by role + `idle.manage` | **PASS** |
| `LIVE-RBAC-super_admin-super-admin_overview` | Live HTTP (`127.0.0.1:8001`) | `super_admin` | `GET /super-admin/overview` | `HTTP 200` | `HTTP 200` | Super Admin isolation intact | **PASS** |
| `LIVE-RBAC-admin-super-admin_overview` | Live HTTP (`127.0.0.1:8001`) | `admin` | `GET /super-admin/overview` | `HTTP 403` | `HTTP 403` | Admin denied Super Admin governance | **PASS** |
| `LIVE-RBAC-admin-admin_audit-logs` | Live HTTP (`127.0.0.1:8001`) | `admin` | `GET /admin/audit-logs` | `HTTP 200` | `HTTP 200` | Live `role_permissions.audit.view=True` | **PASS** |
| `LIVE-RBAC-hr-admin_audit-logs` | Live HTTP (`127.0.0.1:8001`) | `hr` | `GET /admin/audit-logs` | `HTTP 403` | `HTTP 403` | Live `role_permissions.audit.view=False` | **PASS** |
| `LIVE-RBAC-hr-admin_timesheets` | Live HTTP (`127.0.0.1:8001`) | `hr` | `GET /admin/timesheets` | `HTTP 200` | `HTTP 200` | Live `role_permissions.timesheets.approve=True` | **PASS** |
| `LIVE-RBAC-employee-admin_timesheets` | Live HTTP (`127.0.0.1:8001`) | `employee` | `GET /admin/timesheets` | `HTTP 403` | `HTTP 403` | Employee denied admin timesheets | **PASS** |
| `LIVE-RBAC-employee-auth_me` | Live HTTP (`127.0.0.1:8001`) | `employee` | `GET /auth/me` | `HTTP 200` | `HTTP 200` | Valid active approved profile returned | **PASS** |
| `LIVE-SS-03-CONSISTENCY` | Live HTTP (`127.0.0.1:8001`) | `admin` + `super_admin` | `GET /admin/screenshots/policy-stats`, `/reports/monitoring-status`, `/super-admin/backup-retention` | `200`, matching `30` days | `HTTP 200/200/200`, `(30, 30, 30, storage=30)` | Matches `monitor_settings.screenshot_retention_days=30` | **PASS** |
| `LIVE-ORG-01-SESSION-TIMEOUT` | Live HTTP (`127.0.0.1:8001`) | `admin` | `GET /auth/me` (`iat_ms` aged `481m > 480m`) | `HTTP 401` | `HTTP 401`: `Session expired per organization timeout policy. Please sign in again.` | Matches `organization_settings.session_timeout_minutes=480` | **PASS** |
| `LIVE-OP-AVATAR-PUBLIC` | Live HTTP (`127.0.0.1:8001`) | `unauthenticated` | `GET /auth/avatars/{admin_id}` | Public reachability check | `HTTP 404` | Confirms unauthenticated access lacks Bearer auth / signature check | **PASS** (Gap Recorded) |
| `QA-SEC-01-TL-SCOPED` | Savepoint MySQL + ASGI | `team_lead` (`DeptAlpha`) | `GET /idle/remediations` | `200`, includes `rem_a`, excludes `rem_b` | `HTTP 200`, `has_a=True`, `has_b=False` | Savepoint cross-dept isolation verified | **PASS** |
| `QA-IDLE-03-POLICY-MANAGER` | Savepoint MySQL + ASGI | `hr` / `manager` | `POST /admin/idle-approvals/{id}/approve` (`idle_approvers=manager`) | `HR=403`, `DeptB Mgr=403`, `DeptA Mgr=200` | `HR=403`, `MgrB=403`, `MgrA=200` | Savepoint `idle_approvals.status=approved` | **PASS** |
| `QA-IDLE-03-POLICY-HR` | Savepoint MySQL + ASGI | `manager` / `hr` | `POST /admin/idle-approvals/{id}/reject` (`idle_approvers=hr`) | `MgrA=403`, `HR=200` | `MgrA=403`, `HR=200` | Savepoint `idle_approvals.status=rejected` | **PASS** |
| `QA-RBAC-02-HR` | Savepoint MySQL + ASGI | `hr` | `GET /admin/audit-logs` (toggle `audit.view`) | `Pre=403`, `Granted=200`, `Revoked=403` | `Pre=403`, `PUT=200`, `Post=200`, `Revoked=403` | Savepoint `role_permissions` toggled | **PASS** |
| `QA-RBAC-02-MANAGER` | Savepoint MySQL + ASGI | `manager` | `GET /admin/audit-logs` (toggle `audit.view`) | `Pre=403`, `Granted=200`, `Revoked=403` | `Pre=403`, `Post=200`, `Revoked=403` | Savepoint `role_permissions` toggled | **PASS** |
| `QA-RBAC-02-TEAM-LEAD` | Savepoint MySQL + ASGI | `team_lead` | `GET /admin/audit-logs` (toggle `audit.view`) | `Pre=403`, `Granted=200`, `Revoked=403` | `Pre=403`, `Post=200`, `Revoked=403` | Savepoint `role_permissions` toggled | **PASS** |
| `QA-RBAC-02-EMPLOYEE` | Savepoint MySQL + ASGI | `employee` | `GET /admin/rbac/matrix` | `HTTP 403` | `HTTP 403` | Employee blocked from RBAC control | **PASS** |
| `QA-RBAC-02-ADMIN-AND-SA` | Savepoint MySQL + ASGI | `admin` + `super_admin` | `GET /admin/departments` (revoke `departments.manage` from Admin) | `AdmPre=200`, `AdmRev=403`, `SA=200` | `AdmPre=200`, `AdmRev=403`, `SA=200` | Super Admin immune to Admin revocation | **PASS** |
| `QA-ORG-01-ALL-4` | Savepoint MySQL + ASGI | `admin` / `employee` | `POST /admin/timesheets/adjustments`, `/users`, `/auth/login`, `/auth/change-password` | `adj=403`, `pw=422`, `must_chg=True`, `chg_short=422`, `chg_ok=200`, `cleared=False` | `adj=403`, `pw=422`, `must_chg=True`, `chg_short=422`, `chg_ok=200`, `cleared=False` | Savepoint `organization_settings` & `audit_logs` password events verified | **PASS** |
| `QA-SS-02-TL-AUDIT` | Savepoint MySQL + ASGI | `team_lead` | `GET /screenshots/{id}/image` | `200` + `ScreenshotAccessLog` inserted | `HTTP 200`, `log_exists=True`, `action=viewed` | Savepoint `screenshot_access_logs` inserted & rolled back | **PASS** |

*Script Exit Code:* `0` (`"db_diff": {}`, `"tables_checked": 28`).

---

## 2. Live Frontend Browser Verification Evidence

- **Command / Tool:** Vite Dev Server (`npm --prefix TIME_DOCTOR\frontend run dev`) + Built-in Browser Subagent (`d15602b7-b52d-494f-8024-ce56e4ec2148`).
- **Host-Verified Browser Facts (`BROWSER_HOST_FACTS`):**
  - `visited_origins: http://localhost:5173`
  - `blocked_origins: none`
  - `latest_screenshot`: [final_step_14.png](file:///C:/Users/DURGA/.gemini/antigravity/brain/3e14a72e-4587-458b-9574-4d08c498cf78/browser_evidence/d15602b7-b52d-494f-8024-ce56e4ec2148/final_step_14.png)
- **Observed UI Behavior:**
  - `http://localhost:5173/login` loaded with `Technomold IT SOLUTIONS PVT LTD` (`Smart Workforce`) branding served live from `GET http://127.0.0.1:8001/auth/branding` (`HTTP 200 OK`).
  - Zero uncaught browser console errors.
  - Direct unauthenticated visits to `/dashboard/admin` and `/dashboard/super-admin` redirected to `/login`.

---

## 3. Electron, Desktop Agent & Browser Extension Exact Command Evidence

1. **Documented Electron + Agent Dev Startup (`DEFECT-AGENT-01` REPRODUCED):**
   ```powershell
   # Executed in TIME_DOCTOR\frontend
   npm run electron:dev
   ```
   Observed output:
   - `[vite] VITE v8.3.8 ready in 1872 ms`
   - `[agent] RuntimeError: No cached JWT token and no --email/--password supplied in non-interactive mode.` (`desktop-agent/agent.py`, line 543)
   - `[agent] python ../desktop-agent/agent.py exited with code 1`
   - `--> Sending SIGTERM to other processes..` (Electron and Vite killed by `concurrently -k`).

2. **Direct Electron Binary Launch (while Vite running):**
   - `TIME_DOCTOR\frontend\node_modules\electron\dist\electron.exe .` (`ELECTRON_DEV=1`) -> `ELEC_PID=19232`, `HASEXITED=False`, `COUNT=4`.

3. **Electron Screen Capture & OS Idle Hardware Probe (`probe_electron.cjs`):**
   - Observed stdout: `{"idleSeconds":11,"displaySize":{"width":1280,"height":720},"sourcesCount":1,"firstSourceName":"Entire screen","jpegBytes":0}`
   - Observed stderr: `desktop.cc:68 Failed to assign the desktop to the current thread: 170` (`ERROR_BUSY` due to locked/non-input-active desktop session).

4. **Windows Foreground & Chrome UIA Probe (`test_win_uia_desktop.py`):**
   - Chrome launched with `--load-extension=...\browser-extension` (`CHROME_ALIVE=True`, Edge `EDGE_ALIVE=True`).
   - Across `t+1s..t+6s`, `ctypes.windll.user32.GetForegroundWindow()` returned `None` (`NULL HWND`) and `agent.get_active_window_usage()` returned `None` under the locked desktop session.
   - Historical `desktop-agent/agent.log` (lines 3021–3037 from `2026-12-03`) confirms prior capture entries such as `Sampled app=Lockapp` and `Sampled app=Desktop Monitor`.

5. **Chrome Extension CLI Packaging Validation (`package-extension.mjs`):**
   - `node TIME_DOCTOR\browser-extension\package-extension.mjs --env=production` -> `Error: Origin URL is required.` (`EXIT=1`)
   - `node TIME_DOCTOR\browser-extension\package-extension.mjs --env=production --api-url=http://localhost:8001 --portal-url=https://portal.example.com` -> `Error: Production origin must use https:// (http://localhost:8001)` (`EXIT=1`)
   - `node TIME_DOCTOR\browser-extension\package-extension.mjs --env=production --api-url=https://*.example.com --portal-url=https://portal.example.com` -> `Error: Wildcard origins are prohibited: https://*.example.com` (`EXIT=1`)
   - `node TIME_DOCTOR\browser-extension\package-extension.mjs --env=production --api-url=http://api.example.com --portal-url=https://portal.example.com` -> `Error: Production origin must use https:// (http://api.example.com)` (`EXIT=1`)
   - `node --test TIME_DOCTOR\browser-extension\background.test.mjs` -> `tests 3, pass 3, fail 0` (`692.79ms`).
   - `python -m unittest -v TIME_DOCTOR\desktop-agent\test_agent_attendance.py` -> `Ran 6 tests in 2.326s — OK`.

---

## 4. Database Baseline vs Post-Audit Snapshot (`time_doctor_db`)

| Table | Pre-Audit (`10:23:35`) | Post-Savepoint (`10:40:53`) | Final Read (`10:49:52`) | Attribution |
|---|---|---|---|---|
| `users` | `9` | `9` (`db_diff: {}`) | `10` | +1 (`durgarayapudi177@gmail.com` registered interactively at `10:45:40` by user operator) |
| `attendance_records` | `14` | `14` (`db_diff: {}`) | `15` | +1 (`5ef97d2d` interactive check-in at `10:48:29`) |
| `audit_logs` | `37` | `37` (`db_diff: {}`) | `43` | +6 (interactive login attempts, user approval, HR login between `10:44:32`–`10:48:01`) |
| All other 25 tables | Identical | Identical | Identical | `agent_devices=0`, `screenshots=38`, `screenshot_access_logs=0`, `role_permissions=144` unchanged |
