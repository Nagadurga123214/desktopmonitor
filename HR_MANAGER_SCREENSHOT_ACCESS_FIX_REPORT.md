# TIME DOCTOR – HR & Manager Screenshot Access RBAC Fix Report

**Organization:** TechnoMold IT Solutions Pvt Ltd (Single-Organization)  
**Project Root:** `C:\Users\DURGA\Downloads\TIME_DOCTOR_MySQL_Structure\TIME_DOCTOR`  
**Date:** 2026-12-07  
**Database Policy:** Preserved TechnoMold single-organization architecture with zero production database modifications, zero SQL migrations, and zero automated permission overrides on existing live MySQL rows.

---

## 1. Gaps Identified During Inspection

1. **Manager Unscoped Screenshot Access (`screenshot_service.py`):**
   - `list_screenshots()` and `fetch_screenshot_image_for_user()` in [screenshot_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/screenshot_service.py#L140-L260) grouped `"manager"` with `"hr"`, `"admin"`, and `"super_admin"`, allowing Managers to view cross-department screenshots.
   - `_get_authorized_users_query()` in [attendance_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/attendance_service.py#L130-L135) did not include direct reports (`User.reporting_manager_id == current_user.id`) for Manager dropdown scoping on `GET /attendance/team/today`.
2. **Backend Dynamic RBAC Check Absent on Screenshot Reads:**
   - `list_screenshots()` and `fetch_screenshot_image_for_user()` did not invoke `check_user_permission(db, current_user, "screenshots.view")` for supervisory roles (`hr`, `manager`, `team_lead`, `admin`).
   - `DEFAULT_ROLE_PERMISSION_MAP["hr"]` in [migrations_admin.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/migrations_admin.py#L94-L108) omitted `"screenshots.view"`.
3. **Frontend Sidebar & Control Gating:**
   - [rbacPolicy.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/rbacPolicy.js) (`buildSidebarNavItems`) lacked the `Screenshots` (`/screenshots`) navigation entry for `HR` and `Manager` and omitted `'screenshots.view'` from `DEFAULT_PERMISSIONS_BY_ROLE[ROLES.HR]`.
   - [ScreenshotsPage.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/pages/ScreenshotsPage.jsx) checked only `isAdmin` for deletion/purge controls instead of also verifying `hasEffectivePermission(profile, 'screenshots.delete')`, and only read `blur_screenshots` from Admin-only `/admin/screenshots/policy-stats` instead of also honoring `GET /settings/monitor` for HR, Manager, and Team Lead viewers.

---

## 2. Changes Implemented

### Backend
- **[screenshot_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/screenshot_service.py):**
  - Enforced `check_user_permission(db, current_user, "screenshots.view")` in `list_screenshots()` and `fetch_screenshot_image_for_user()` for all non-employee supervisory roles (`super_admin` unrestricted; `employee` retains self-only checks rejecting other employees with `403`).
  - Restricted `role == "manager"` in both `list_screenshots()` and `fetch_screenshot_image_for_user()` strictly to employees in the Manager's department (`func.lower(User.department)`) or direct reporting line (`User.reporting_manager_id == current_user.id`) or self, returning `HTTP 403` for cross-department queries and image fetches.
  - Preserved org-wide read access for `hr`, `admin`, and `super_admin`, department-level access for `team_lead`, and `ScreenshotAccessLog` (`action="viewed"`) insertion on every non-self view (`hr`, `manager`, `team_lead`, `admin`, `super_admin`). Denied cross-department requests never write `ScreenshotAccessLog`.
  - Preserved `ensure_screenshots_enabled()` enforcement in `upload_employee_screenshot()` so `screenshots_enabled = false` blocks new uploads across all roles (including HR and Manager) while leaving existing screenshots and audit records untouched.
- **[attendance_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/attendance_service.py#L130-L138):**
  - Updated `_get_authorized_users_query()` for `role == "manager"` to include same-department employees, direct reports (`User.reporting_manager_id == current_user.id`), and self so `GET /attendance/team/today` (used by `fetchScreenshotEmployees()`) matches backend screenshot visibility.
- **[migrations_admin.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/migrations_admin.py#L102):**
  - Added `"screenshots.view"` to `DEFAULT_ROLE_PERMISSION_MAP["hr"]` without adding `"screenshots.delete"` or `"settings.manage"`.

### Frontend
- **[rbacPolicy.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/rbacPolicy.js):**
  - Added `'screenshots.view'` to `DEFAULT_PERMISSIONS_BY_ROLE[ROLES.HR]` and added `Screenshots` (`/screenshots`, gated by `screenshots.view`) to both `HR` and `Manager` sections in `buildSidebarNavItems()`.
  - Confirmed [AppRoutes.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/routes/AppRoutes.jsx#L195-L202) guards `/screenshots` via `<RoleRoute allowedRoles={[ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN, ROLES.TEAM_LEAD]} requiredPermission="screenshots.view" />`.
- **[ScreenshotsPage.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/pages/ScreenshotsPage.jsx):**
  - Gated deletion & retention-purge controls with `canDeleteScreenshots = isAdmin && hasEffectivePermission(profile, 'screenshots.delete')` and kept `/admin/screenshots/policy-stats` strictly Admin/Super Admin only (`HR` and `Manager` never receive delete or retention administration controls).
  - Read `GET /settings/monitor` so privacy blur (`blur_screenshots`) and paused-capture informational banner (`screenshots_enabled === false`) display cleanly for all authorized viewers while historical screenshots remain viewable.

---

## 3. Live MySQL RBAC Configuration Note

- Because production MySQL records (`time_doctor_db`) were strictly left untouched during this phase, existing `role_permissions` in `time_doctor_db` currently shows:
  - `('manager', 'screenshots.view', 1)`, `('team_lead', 'screenshots.view', 1)`, `('admin', 'screenshots.view', 1)`, `('employee', 'screenshots.view', 0)`
  - `('hr', 'screenshots.view', 0)` (seeded prior to this update)
  - `('hr', 'screenshots.delete', 0)`, `('manager', 'screenshots.delete', 0)`
- When enabling HR screenshot viewing on an already-seeded MySQL instance, an Administrator or Super Admin enables **View Screenshots (`screenshots.view`)** for **Human Resources** via **Roles & Permissions** (`/admin/rbac` -> `PUT /admin/rbac/roles/{hr_role_id}/permissions`). Freshly seeded databases automatically enable `"screenshots.view"` for HR via `DEFAULT_ROLE_PERMISSION_MAP`.

---

## 4. Files Modified and Created

### Modified
- [backend/app/services/screenshot_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/screenshot_service.py)
- [backend/app/services/attendance_service.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/attendance_service.py)
- [backend/app/migrations_admin.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/migrations_admin.py)
- [frontend/src/lib/rbacPolicy.js](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/rbacPolicy.js)
- [frontend/src/pages/ScreenshotsPage.jsx](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/pages/ScreenshotsPage.jsx)
- [frontend/src/lib/criticalDefects.test.mjs](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/criticalDefects.test.mjs)

### Created
- [backend/test_hr_manager_screenshot_access_mysql.py](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/test_hr_manager_screenshot_access_mysql.py)
- [HR_MANAGER_SCREENSHOT_ACCESS_FIX_REPORT.md](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/HR_MANAGER_SCREENSHOT_ACCESS_FIX_REPORT.md)
- [HR_MANAGER_SCREENSHOT_ACCESS_TEST_RESULTS.md](file:///C:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/HR_MANAGER_SCREENSHOT_ACCESS_TEST_RESULTS.md)
