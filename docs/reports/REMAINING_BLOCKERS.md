# TIME DOCTOR – Remaining Blockers & Production Defects

**Audit Verdict:** **NO-GO**  
Do not deploy to production until the **P0 Runtime/Security Defects** and **Deployment Configuration Blockers** below are resolved and verified in an isolated staging environment.

---

## 1. Confirmed Defects Found During Live Audit (Source Changes Awaiting Approval)

### `[DEFECT-AGENT-01]` `npm run electron:dev` Crashes When Desktop Agent Has No Cached Session (P0)
- **Affected Files:**
  - [desktop-agent/agent.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/desktop-agent/agent.py#L515-L578)
  - [frontend/package.json](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/package.json#L12)
- **Reproduction Steps:**
  1. Ensure no valid unexpired token exists in `~/.time_doctor/agent_session.json` or Windows Keyring.
  2. Run `npm run electron:dev` inside `TIME_DOCTOR/frontend`.
- **Actual Result:** `agent.py` reaches line 577 (`authenticate_client(client, args)`) with `sys.stdin.isatty() == False`, raises `RuntimeError: No cached JWT token and no --email/--password supplied in non-interactive mode.`, exits with code `1`, and `concurrently -k` immediately sends `SIGTERM` killing Vite and Electron.
- **Expected Result:** When launched non-interactively without CLI credentials/cached token, `agent.py` should log wait state and enter the existing `sync_portal_session_if_changed()` loop until the user signs into the Electron portal.

### `[DEFECT-SS-POLICY-01]` Screenshot Capture Ignores `monitor_settings.screenshots_enabled = False` (P0 Privacy/Policy)
- **Affected Files:**
  - [frontend/src/context/IdleTrackerContext.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/context/IdleTrackerContext.jsx#L64-L68)
  - [backend/app/services/screenshot_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/screenshot_service.py#L61-L86)
- **Reproduction Steps:**
  1. Disable screenshots via `PUT /settings/monitor` (`screenshots_enabled: false`).
  2. Signed-in approved employee checks into a `working` shift in Electron.
- **Actual Result:** `IdleTrackerContext.jsx` only checks `isTracking && profile?.role === 'employee'` (never checks `monitorSettings?.screenshots_enabled !== false`), continuing to capture screens via `window.screenshotAPI.start()`, and `upload_employee_screenshot()` stores uploaded screenshots without checking `MonitorSettings.screenshots_enabled`.
- **Expected Result:** Both Electron uploader gating and `POST /screenshots` must stop/reject (`403`) screenshot capture/storage when `screenshots_enabled` is `false`.

### `[DEFECT-UI-01]` Frontend Route Guard Blocks `HR` & `Manager` From Idle Approvals & Timesheets (P1 Functional Parity)
- **Affected Files:**
  - [frontend/src/routes/AppRoutes.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/AppRoutes.jsx#L153-L174)
  - [frontend/src/components/navigation/Sidebar.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/components/navigation/Sidebar.jsx#L193-L250)
- **Details:** Backend `QA-IDLE-03` allows `HR` and `Manager` on `/admin/idle-approvals*` (and `/admin/timesheets*` permits `HR`), but the React router puts `/admin/idle-alerts` and `/admin/timesheets` inside `<RoleRoute allowedRoles={[ROLES.ADMIN, ROLES.SUPER_ADMIN]}>`, and HR/Manager sidebars lack navigation links to them. Additionally, sidebar links are static role lists rather than dynamic `role_permissions`-driven visibility.

### `[DEFECT-UI-02]` Password Rotation `must_change_password` Flag Has No React UI Enforcement (P1 Security Policy)
- **Affected Files:**
  - [backend/app/routers/auth.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/auth.py#L191-L194)
  - [frontend/src/routes/ProtectedRoute.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/ProtectedRoute.jsx)
- **Details:** Backend `QA-ORG-01` sets `must_change_password = True` when `require_password_rotation_days` is exceeded (`7` of `10` users in `time_doctor_db` currently have `must_change_password=True`), yet `frontend/src` has zero references to `must_change_password` and allows full dashboard navigation without forcing a password change.

---

## 2. Deployment, Infrastructure & Verification Blockers (`BLOCKED`)

1. **Cloudflare R2 Unconfigured & Unverified:** No `R2_ENDPOINT`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, or `R2_BUCKET` values in `TIME_DOCTOR/backend/.env`, and `boto3` is not installed (`is_r2_configured() == False`). Live R2 upload/read/deletion cannot be verified.
2. **Chrome Extension Production Domain Missing:** No HTTPS production API or portal origin is available, blocking production extension packaging (`package-extension.mjs --env=production`) and live browser tracking verification against production origins.
3. **Unlocked Windows Desktop Verification Needed:** `desktopCapturer` JPEG thumbnail (`jpegBytes=0`, `desktop.cc:68 err 170`) and Python UIA browser domain extraction (`GetForegroundWindow() == NULL`) must be verified interactively inside an unlocked, active Windows desktop session alongside authenticated backend sync.
4. **Isolated Full-Schema Staging Database Required:** `time_doctor_test_db` currently holds only 11 legacy tables, and `time_doctor_db` has `0` `manager` and `0` `team_lead` users. Provision an isolated staging MySQL database seeded with all 6 roles before running end-to-end interactive browser CRUD/attendance/break/recheck-in QA without touching production records.
5. **Unimplemented Phase 3 Operational Safeguards:**
   - No scheduled external CLI runner (`GET_LOCK`) automating stale attendance closure or screenshot retention deletion.
   - Desktop Agent and Chrome Extension do not call `POST /activities/heartbeat` (`agent_devices` count = `0`).
   - CSV formula injection escaping is absent in `admin_dashboard_service.py:export_csv_string()`.
   - `GET /auth/avatars/{user_id}` serves user avatars unauthenticated (`HTTP 404` / `200` without Bearer auth).
