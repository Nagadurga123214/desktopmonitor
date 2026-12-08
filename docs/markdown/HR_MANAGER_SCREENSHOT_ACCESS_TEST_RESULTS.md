# TIME DOCTOR – HR & Manager Screenshot Access Test Results

**Execution Date:** 2026-12-07  
**Project Root:** `C:\Users\DURGA\Downloads\TIME_DOCTOR_MySQL_Structure\TIME_DOCTOR`  
**Database Integrity:** Savepoint-isolated tests only; zero production MySQL records modified (`screenshots=38`, `screenshot_access_logs=0`, `role_permissions=144`, `users=10`, `monitor_settings=1`).

---

## 1. Test Commands Executed & Actual Observed Results

| # | Test Suite | Exact Command | Actual Observed Result | Status |
|---|---|---|---|---|
| 1 | **Backend Schema Validation** | `.\TIME_DOCTOR\backend\venv311\Scripts\python.exe .\TIME_DOCTOR\backend\check_schema.py` | `NULLABILITY CHECK: PASSED` (exit `0`) | **PASS** |
| 2 | **Backend MySQL & API Suites (13 files incl. `test_hr_manager_screenshot_access_mysql.py`, `-W default`)** | `Push-Location TIME_DOCTOR\backend; .\venv311\Scripts\python.exe -W default -m unittest -v test_hr_manager_screenshot_access_mysql.py test_critical_defects_mysql.py test_phase1_qa_fixes_mysql.py test_phase2_qa_fixes_mysql.py test_super_admin_mysql.py test_suspension_mysql.py test_user_approvals_mysql.py test_admin_modules_mysql.py test_search_mysql.py test_attendance_api.py test_attendance_mysql.py test_profile_mysql.py test_app_usage_mysql.py; Pop-Location` | `Ran 15 tests in 69.072s — OK` (`0` errors, `0` failures, `0` warnings) | **PASS** |
| 3 | **Frontend ESLint** | `npm --prefix TIME_DOCTOR\frontend run lint` (`eslint .`) | `LINT_EXIT=0` (`0` errors, `0` warnings) | **PASS** |
| 4 | **Frontend Vite Production Build** | `npm --prefix TIME_DOCTOR\frontend run build` (`vite build`) | `2188 modules transformed`, `built in 5.84s`, `BUILD_EXIT=0` | **PASS** |
| 5 | **Frontend Unit & Vite SSR Tests (incl. HR/Manager `/screenshots` & `ScreenshotsPage` SSR)** | `Push-Location TIME_DOCTOR\frontend; node --test src/lib/*.test.mjs; Pop-Location` | `tests 16, pass 16, fail 0, duration_ms 12747.1984`, `UNIT_EXIT=0` | **PASS** |

*(Note: Vite SSR unit tests logged the non-blocking informational notice `WebSocket server error: Port 24678 is already in use` when concurrent Vite instances started cleanly with `ws: false`, and Vite build emitted the informational chunk-size notice for `dist/assets/App-BSPYDk2F.js`.)*

---

## 2. Verification Coverage Against All 8 Required Test Cases

Verified in [test_hr_manager_screenshot_access_mysql.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/test_hr_manager_screenshot_access_mysql.py) (MySQL + ASGI) and [criticalDefects.test.mjs](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/criticalDefects.test.mjs) (Frontend RBAC + SSR):

1. **HR Organization-Wide Screenshot Viewing:**
   - Verified `DEFAULT_ROLE_PERMISSION_MAP["hr"]` contains `"screenshots.view"` (without `"screenshots.delete"` or `"settings.manage"`).
   - Verified HR `GET /screenshots` returns screenshots from both `DeptAlpha` and `DeptBeta` (`200`), `GET /screenshots/{id}/image` returns `200`, while `DELETE /admin/screenshots/{id}` (`403`), `GET /admin/screenshots/policy-stats` (`403`), and `POST /admin/screenshots/retention-cleanup` (`403`) remain blocked.
   - Verified revoking `"screenshots.view"` via `PUT /admin/rbac/roles/{hr_id}/permissions` returns `403` on `GET /screenshots` and hides `/screenshots` in Sidebar & `RoleRoute`.
2. **Manager Department & Direct-Report Scoped Viewing:**
   - Verified Manager `GET /attendance/team/today` and `GET /screenshots` include same-department (`DeptAlpha`) employees and cross-dept direct reports (`reporting_manager_id == mgr.id`), returning `200` on their `/image` endpoints.
3. **Manager Cross-Department Access Denied:**
   - Verified Manager `GET /screenshots?employee_id={dept_beta_id}` returns `403` and `GET /screenshots/{dept_beta_ss}/image` returns `403`, with no entry written to `ScreenshotAccessLog`.
   - Verified Manager cannot delete screenshots (`DELETE /admin/screenshots/{id}` -> `403`).
4. **HR & Manager `ScreenshotAccessLog` Audit Logging:**
   - Verified `ScreenshotAccessLog` rows (`action="viewed"`, `accessed_by=hr.id` / `manager.id`) persisted inside the savepoint upon viewing employee screenshots.
5. **Admin & Super Admin Organization-Wide Access:**
   - Verified Admin and Super Admin receive `200` on `GET /screenshots` and `GET /screenshots/{id}/image` across all departments.
6. **Team Lead Existing Department Scope:**
   - Verified Team Lead sees `DeptAlpha` screenshots (`200`), is denied `DeptBeta` (`403`), and passes frontend `/screenshots` `canAccessRoute` check.
7. **Employee Access Restrictions:**
   - Verified Employee sees only own screenshots on `GET /screenshots`, receives `403` on other employees' `employee_id` and `/image` requests, and is excluded from `/screenshots` sidebar & `canAccessRoute`.
8. **Screenshot Privacy (`screenshots_enabled = false`):**
   - Verified disabling `monitor_settings.screenshots_enabled = False` rejects `POST /screenshots` with HTTP `403` for Employee, HR, and Manager alike (logging `screenshot_upload_blocked` in `audit_logs`) while preserving existing screenshots and `ScreenshotAccessLog` rows.
