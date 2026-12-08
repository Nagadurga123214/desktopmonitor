# TIME DOCTOR – Desktop Agent, Electron & Chrome Extension Multi-Tenant Audit (`MULTI_TENANT_AGENT_EXTENSION_AUDIT.md`)

**Audit Scope:** Inspected [agent.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/desktop-agent/agent.py), [main.cjs](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/electron/main.cjs), [preload.cjs](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/electron/preload.cjs), [background.js](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/background.js), [content-sync.js](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/content-sync.js), [popup.js](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/popup.js), and [manifest.json](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/manifest.json).

---

## 1. Current Telemetry Flow & Identity Binding

1. **Electron App ([main.cjs](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/electron/main.cjs), [preload.cjs](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/electron/preload.cjs)):**
   - Captures screen thumbnails (`desktopAPI` / `screenshotAPI`), monitors OS lock/suspend (`powerMonitor`), and writes the signed-in portal user's bearer JWT and `api_base_url` atomically to `~/.time_doctor/agent_session.json`.
   - Uploads screenshots from the React renderer (`useScreenshotUploader.js`) via `POST /screenshots` (`Authorization: Bearer <jwt>`).
2. **Python Windows Desktop Agent ([agent.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/desktop-agent/agent.py)):**
   - Authenticates via Electron handoff file (`~/.time_doctor/agent_session.json`), Windows keyring (`DesktopMonitorAgent:fastapi:<host>`), CLI token, or `POST /auth/login`.
   - Polls `GET /auth/me`, `GET /settings/monitor`, `GET /attendance/today`, and posts foreground app/domain samples in batches to `POST /activities/batch` with `{"items": [{"attendance_id", "app_name", "window_title", "domain", "started_at", "duration_seconds"}]}`.
   - Buffers up to `MAX_BUFFERED_USAGE = 200` samples in memory and calls `usage_batch.clear()` whenever the user switches accounts, signs out, or receives HTTP `401`/`403`.
3. **Chrome / Edge MV3 Extension ([background.js](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/background.js), [content-sync.js](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/content-sync.js)):**
   - Reads portal JWT from `localStorage.access_token` on portal origins (`content-sync.js`) or signs in directly via `popup.js` -> `POST /auth/login`.
   - Queues domain visits (`usageQueue` max 500 items) tagged with `owner_user_id` and `captured_at_ms`.
   - Before syncing to `POST /activities/batch`, validates active working shift via `GET /attendance/today`, drops visits whose `owner_user_id !== shift.user_id` or captured prior to `revokedCutoffByUser[userId]`, and handles `401`/`403` by calling `revokeExtensionSession()`.

---

## 2. How an Agent Belonging to Company A Could Submit or Leak Data Across Tenants

| Attack / Edge Scenario | Current Exposure | Required Defense |
|---|---|---|
| **1. Shared Workstation Offline Queue Crossing (`usageQueue` / `agent_session.json`)** | Currently `background.js` tags queued items with `owner_user_id` (not `organization_id`) and `agent.py` caches `usage_batch` in RAM. If User A (Company A) signs out or User B (Company B) logs in without full queue isolation, OR if a token lacks org claim verification, buffered samples must never attach to Company B's attendance/org. | Tag client-side buffered queues with both `owner_user_id` AND `organization_id` (decoded from JWT / `/auth/me`); flush or purge cleanly on `owner_user_id` OR `organization_id` mismatch. |
| **2. Cross-Organization `attendance_id` Injection in `POST /activities/batch`** | Currently [activity_service.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/activity_service.py) checks `AttendanceRecord.user_id == current_user.id`. If an employee row were ever moved or forged, `app_usage` doesn't validate or stamp `organization_id`. | Backend MUST look up `AttendanceRecord.id == item.attendance_id` AND verify `AttendanceRecord.user_id == current_user.id` AND `AttendanceRecord.organization_id == current_user.organization_id`, and ALWAYS stamp `AppUsage.organization_id = current_user.organization_id`. |
| **3. Device Registration / Heartbeat (`POST /activities/heartbeat`) Without Tenant Binding** | `agent_devices` uses `(user_id, device_id, client_type)` without `organization_id`. Re-using a shared machine across tenants or revoking a device at Company A wouldn't reflect tenant scoping. | Add `organization_id` to `agent_devices`; scope `/admin/devices*` strictly by `organization_id`; treat `403` suspended-org errors identically to `403` suspended-user revocation in both `agent.py` and `background.js`. |
| **4. Shared Local Storage / Settings Poll (`/settings/monitor`)** | Agent caches `/settings/monitor` (`GLOBAL_SETTINGS_ID = 1`). All organizations currently share TechnoMold's single row! | Once `monitor_settings` is keyed per `organization_id`, `GET /settings/monitor` returns `current_user.organization_id`'s rules automatically via the bearer JWT; agent cache resets whenever user or `organization_id` switches. |
| **5. Manifest / Portal Host Permissions ([manifest.json](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/browser-extension/manifest.json))** | Currently hardcoded to `http://127.0.0.1:8001/*`, `localhost:5173/*`, etc. | Production multi-tenant SaaS deployment will add the hosted API/portal domain (`https://*.yourdomain.com/*`) without embedding any company-specific credentials or secrets in the extension package. |

---

## 3. Secure Multi-Tenant Association Design (Zero Shared Company Secrets)
1. **No Company API Keys Embedded in Agent/Extension Builds:** Installers and Chrome extensions remain generic binaries/packages. Tenant identity is **never** stored as a shared company secret in `.env` or Chrome storage.
2. **Strict Server-Derived Tenant Identity via Employee JWT:**
   - Employee logs in via `POST /auth/login` -> FastAPI resolves `User.organization_id` -> embeds `organization_id` & `organization_slug` inside the signed JWT and `user` JSON payload.
   - Electron `auth:sync-token` passes `token` + `apiBaseUrl` (plus optional read-only `organization_id` display metadata) to `~/.time_doctor/agent_session.json`.
   - Desktop Agent & Chrome Extension attach `Authorization: Bearer <jwt>` on every call (`/auth/me`, `/settings/monitor`, `/attendance/today`, `/activities/heartbeat`, `/activities/batch`, `/screenshots`).
   - Backend **ignores** any client-provided `organization_id` and stamps `current_user.organization_id` directly from MySQL (`users.organization_id`) onto `agent_devices`, `attendance_records`, `app_usage`, `screenshots`, and `idle_sessions`.
3. **Organization Suspension Enforcement on Agents:**
   - If Company A is suspended (`organizations.status != 'active'`), `get_current_user` returns HTTP `403`.
   - Both `revoke_agent_session()` in `agent.py` and `revokeExtensionSession()` in `background.js` already clear buffered samples, delete keyring/storage tokens, and halt telemetry immediately upon `401`/`403`!
