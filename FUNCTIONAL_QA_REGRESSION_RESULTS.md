# TIME DOCTOR – Functional QA Regression Results

**Execution Date:** 2026-12-07  
**Database Integrity:** Savepoint-isolated tests only; zero production MySQL rows modified, zero SQL migrations executed.

---

## 1. Automated Test Suite Results (Post-Fix)

| # | Test Suite | Exact Command | Actual Observed Result | Status |
|---|---|---|---|---|
| 1 | **Backend Schema Validation** | `.\TIME_DOCTOR\backend\venv311\Scripts\python.exe .\TIME_DOCTOR\backend\check_schema.py` | `NULLABILITY CHECK: PASSED` (exit `0`) | **PASS** |
| 2 | **All Backend MySQL & API Tests (11 files, `-W default`)** | `Push-Location TIME_DOCTOR\backend; .\venv311\Scripts\python.exe -W default -m unittest -v test_super_admin_mysql.py test_suspension_mysql.py test_user_approvals_mysql.py test_admin_modules_mysql.py test_search_mysql.py test_attendance_api.py test_attendance_mysql.py test_profile_mysql.py test_app_usage_mysql.py test_phase1_qa_fixes_mysql.py test_phase2_qa_fixes_mysql.py; Pop-Location` | `Ran 13 tests in 68.821s — OK` (`0` failures, `0` errors, `0` deprecation warnings) | **PASS** |
| 3 | **Savepoint-Isolated Functional & Security QA Suite** | `.\TIME_DOCTOR\backend\venv311\Scripts\python.exe C:\Users\DURGA\.gemini\antigravity\brain\3e14a72e-4587-458b-9574-4d08c498cf78\scratch\qa_functional_rbac.py` | `15/15` functional, RBAC, multi-shift report, idle approval, org policy, and screenshot audit checks passed; `ROLLBACK VERIFIED: ALL 16 TABLE COUNTS 100% IDENTICAL` | **PASS** |
| 4 | **Frontend Unit & Vite SSR Tests** | `Push-Location TIME_DOCTOR\frontend; node --test src/lib/*.test.mjs; Pop-Location` | `tests 12, pass 12, fail 0, duration_ms 43649.8193` | **PASS** |
| 5 | **Full Frontend ESLint** | `npm --prefix TIME_DOCTOR\frontend run lint` (`eslint .`) | Exit code `0` (`0` errors, `0` warnings) | **PASS** |
| 6 | **Frontend Production Vite Build** | `npm --prefix TIME_DOCTOR\frontend run build` (`vite build`) | `2185 modules transformed`, `built in 4.82s` (exit `0`) | **PASS** |
| 7 | **Desktop Agent Unit Tests** | `python -m unittest -v TIME_DOCTOR\desktop-agent\test_agent_attendance.py` (`C:\Python315\python.exe`, Python `3.15.2`) | `Ran 6 tests in 2.069s — OK` | **PASS** |
| 8 | **Chrome Extension Tests** | `node --test TIME_DOCTOR\browser-extension\background.test.mjs` (Node `v26.13.1`) | `tests 3, pass 3, fail 0, duration_ms 482.8277` | **PASS** |
| 9 | **Chrome Extension Dev Packaging Check** | `node TIME_DOCTOR\browser-extension\package-extension.mjs --env=development` | Generated dev `manifest.json` & `config.js` cleanly (exit `0`) | **PASS** |

---

## 2. Defect-by-Defect Before/After Verification

| Defect ID | Original Failure Observed | Post-Fix Verification | Status |
|---|---|---|---|
| **QA-SEC-01** | Dept A Team Lead saw Dept B remediation via `GET /idle/remediations` (`leaked=True`) | `test_phase1_qa_fixes_mysql.py` & `qa_functional_rbac.py`: Dept A Team Lead sees Dept A only (`leaked=False`) | **FIXED & PASS** |
| **QA-RPT-01** | `GET /reports/daily-activity` overwrote earlier same-day shift (`work_seconds=0`) | `test_phase1_qa_fixes_mysql.py`: sums multiple shifts (`6600+6900=13500s`, `shifts_count=2`) & includes active overnight shift | **FIXED & PASS** |
| **QA-IDLE-03** | `Manager` (`403`) and `HR` (`403`) blocked from `/admin/idle-approvals*` under `idle_approvers="both"` | `test_phase1_qa_fixes_mysql.py`: verified `"manager"`, `"hr"`, and `"both"` policies, dept-scoped manager approvals, reject reason validation, and Admin/SA preservation | **FIXED & PASS** |
| **EXT-PROD** | Extension hardcoded `localhost:5173` / `127.0.0.1:8001` | `background.test.mjs` (`test 3`): verified production HTTPS API sync, unconfigured prod fail-closed guard, and `package-extension.mjs` wildcard/localhost rejection | **FIXED & PASS** |
| **QA-RBAC-02** | `PUT /admin/rbac/roles/{id}/permissions` had no effect on API authorization | `test_phase2_qa_fixes_mysql.py`: grant `audit.view` -> `200`, revoke `audit.view` -> `403`, revoke `departments.manage` from Admin -> `403` (Super Admin `200`) | **FIXED & PASS** |
| **QA-ORG-01** | `allow_manual_timesheet_adjustments`, `min_password_length`, `require_password_rotation_days`, `session_timeout_minutes` unenforced | `test_phase2_qa_fixes_mysql.py`: all 4 settings enforced (`403` on disabled adjustment, `422` on short password, `must_change_password=True` on expired password age, `exp-iat=1800s` & `401` on stale token) | **FIXED & PASS** |
| **QA-SS-02** | Team Lead screenshot image view (`200`) did not write `ScreenshotAccessLog` | `test_phase2_qa_fixes_mysql.py` & `qa_functional_rbac.py`: `tl_logged=True` (`ScreenshotAccessLog` created) | **FIXED & PASS** |
| **QA-SS-03** | Retention days mismatched (`30` in `policy-stats` vs `90` in `monitoring-status`) | `test_phase2_qa_fixes_mysql.py`: `policy-stats`, `monitoring-status`, and `backup-retention` all return `45` after `PUT /settings/monitor` (and `30` by default) | **FIXED & PASS** |

---

## 3. Non-Blocking Warnings & Untested Live Scope

- **Non-Blocking Warnings:**
  - Rollup/Vite build chunk informational warning: `dist/assets/App-ax2KcM5i.js` (`670.84 kB > 500 kB`).
  - Parallel Vite SSR `node --test` worker notice: `WebSocket server error: Port 24678 is already in use` (all `12/12` assertions passed).
- **Live Interactive Smoke Tests Still Required Before Production Cutover (`NOT TESTED`):**
  - Live interactive browser click-through across React pages, live Electron screen capture + OS idle detection, live Windows Desktop Agent UIA domain capture, live unpacked Chrome Extension execution in Chrome/Edge against packaged production origins, and Cloudflare R2 object storage.
