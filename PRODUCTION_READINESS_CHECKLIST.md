# TIME DOCTOR – Production Readiness Checklist

**Organization:** TechnoMold (Single-Organization)  
**Target Verdict:** **NO-GO** (Blocked by 4 code/UX defects + missing production config/R2 & live desktop/UI verification)

---

## Checklist

| Category | Check Item | Status | Evidence / Notes |
|---|---|---|---|
| **Backend Fixes** | `QA-SEC-01` Cross-dept remediation scoping | **PASS** | DeptAlpha Team Lead excludes DeptBeta (`has_a=True, has_b=False`) |
| **Backend Fixes** | `QA-RPT-01` Daily multi-shift aggregation | **PASS** | Verified live on `127.0.0.1:8001` (`6555s` & `68045s`, `shifts_count=2`) |
| **Backend Fixes** | `QA-IDLE-03` Policy-driven HR/Manager approvals | **PASS** | Live `idle_approvers=both` + savepoint `manager`/`hr`/dept-scope tested |
| **Backend Fixes** | `QA-RBAC-02` Dynamic `role_permissions` API matrix | **PASS** | All 6 roles verified individually (`super_admin`..`employee`) |
| **Backend Fixes** | `QA-ORG-01` All 4 `organization_settings` policies | **PASS** | Live session timeout `401` + savepoint adjustment/pw-len/rotation verified |
| **Backend Fixes** | `QA-SS-02` Team Lead screenshot access log | **PASS** | Savepoint verified `ScreenshotAccessLog` insert (`action=viewed`) |
| **Backend Fixes** | `QA-SS-03` Unified retention reporting (`30` days) | **PASS** | Live `policy-stats`, `monitoring-status`, `backup-retention` all return `30` |
| **Frontend Live** | Public `/login`, `/auth/branding`, route guards | **PASS** | Browser verified on `http://localhost:5173`, `0` console errors |
| **Frontend Live** | All 6 role dashboards & interactive CRUD flows | **BLOCKED** | Non-mutation rules + `0` Manager/`team_lead` accounts in prod DB |
| **Frontend Parity** | `HR`/`Manager` UI routes for idle approvals/timesheets | **FAIL** | `DEFECT-UI-01`: `AppRoutes.jsx` blocks HR/Manager from `/admin/idle-alerts` |
| **Frontend Parity** | `must_change_password` UI enforcement | **FAIL** | `DEFECT-UI-02`: `0` UI references to `must_change_password` in `frontend/src` |
| **Desktop / Agent** | `npm run electron:dev` documented startup | **FAIL** | `DEFECT-AGENT-01`: `agent.py:577` crashes when signed-out/unauthenticated |
| **Desktop / Agent** | Electron process & `powerMonitor` idle seconds | **PASS** | `electron.exe` stayed alive (`4` procs), `idleSeconds=11` |
| **Desktop / Agent** | Live `desktopCapturer` JPEG & Windows UIA domain grab | **BLOCKED** | Locked/non-input desktop returned `jpegBytes=0` (`err 170`) & `hwnd=NULL` |
| **Desktop / Policy** | Screenshot capture disabled when `screenshots_enabled=false` | **FAIL** | `DEFECT-SS-POLICY-01`: Not enforced in `IdleTrackerContext.jsx` or `screenshot_service.py` |
| **Chrome Extension** | Dev build, 3/3 unit tests & Chrome/Edge unpacked load | **PASS** | Loaded cleanly in Chrome `158.0.8127.89` & Edge `158.0.4370.45` |
| **Chrome Extension** | Production validation rejects localhost/wildcards/HTTP | **PASS** | Verified 4 negative packaging CLI cases fail with `EXIT=1` |
| **Chrome Extension** | Packaged production ZIP with real HTTPS domains | **BLOCKED** | Real production API/portal HTTPS domains not configured |
| **Cloudflare R2** | Upload, download, RBAC, retention & audit in R2 | **BLOCKED** | `R2_*` env vars absent, `boto3` not installed, `provider=local_secure` |
| **Operational** | External cron runner, agent/ext heartbeats, CSV escape, avatar auth | **GAP** | All 4 client/cron/hardening items remain Phase 3 unimplemented proposals |
