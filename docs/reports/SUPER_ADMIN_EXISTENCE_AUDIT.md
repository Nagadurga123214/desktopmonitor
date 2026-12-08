# TIME DOCTOR – Super Admin Dashboard Existence Audit (Read-Only)

**Audit Date:** 2026-12-03  
**Scope:** Strictly read-only inspection of Frontend (`TIME_DOCTOR/frontend/src`), Backend (`TIME_DOCTOR/backend/app`), and MySQL (`time_doctor_db`). No source files or database records were modified.

---

## Executive Summary Verdict

| Audit Question | Status | Verified Finding |
|---|---|---|
| 1. Separate Super Admin Dashboard | **NO** | No `SuperAdminDashboard.jsx` or `/dashboard/super-admin` route exists. |
| 2. Super Admin Sidebar | **NO** | `Sidebar.jsx` has no `ROLES.SUPER_ADMIN` branch; `super_admin` collapses into `case ROLES.ADMIN`. |
| 3. Super Admin Login Redirection | **NO** | `LoginPage.jsx` -> `/dashboard` -> `RoleDashboardDispatcher.jsx` redirects `super_admin` to `/dashboard/admin`. |
| 4. Super Admin Backend Permissions | **PARTIAL** | `super_admin` exists in schemas, `roles` table, and `require_role(UserRole.admin)`, **but** shares identical permissions (`22/22`) with `admin`, cannot be protected from regular `admin` edits/suspensions, and hits `403`/self-only bugs in modules checking `"admin"` literally. |
| 5. Super Admin Account Exists in MySQL | **NO** | `users` has 8 rows (`1 admin`, `1 hr`, `6 employee`) and **0 `super_admin` rows**. |

---

## 1. Frontend Inspection Findings

### Inspected Files
- `TIME_DOCTOR/frontend/src/lib/roleUtils.js`
- `TIME_DOCTOR/frontend/src/routes/AppRoutes.jsx`
- `TIME_DOCTOR/frontend/src/routes/RoleRoute.jsx`
- `TIME_DOCTOR/frontend/src/routes/RoleDashboardDispatcher.jsx`
- `TIME_DOCTOR/frontend/src/components/navigation/Sidebar.jsx`
- `TIME_DOCTOR/frontend/src/components/navigation/Header.jsx` (`getRouteTitle` in `globalSearchService.js`)
- `TIME_DOCTOR/frontend/src/layouts/DashboardLayout.jsx`
- `TIME_DOCTOR/frontend/src/pages/LoginPage.jsx`
- `TIME_DOCTOR/frontend/src/pages/AdminDashboard.jsx`
- `TIME_DOCTOR/frontend/src/pages/AdminEmployeesPage.jsx`
- `TIME_DOCTOR/frontend/src/pages/AdminRbacPage.jsx`
- `TIME_DOCTOR/frontend/src/lib/userApprovalService.js`

### Detailed Findings
- **Role Normalization (`roleUtils.js`):**
  - `ROLES` only defines 5 canonical roles: `employee`, `team_lead`, `hr`, `manager`, `admin`.
  - Line 15 explicitly collapses `super_admin` and `superadmin` into `ROLES.ADMIN` (`if (clean === 'admin' || clean === 'administrator' || clean === 'superadmin' || clean === 'super_admin') return ROLES.ADMIN;`).
  - `getRoleDisplayName('super_admin')` returns `'Administrator'`.
  - `getRoleDashboardPath('super_admin')` returns `'/dashboard/admin'`.
- **Routing (`AppRoutes.jsx`, `RoleRoute.jsx`, `RoleDashboardDispatcher.jsx`):**
  - Protected dashboard routes exist only for: `/dashboard/employee`, `/dashboard/team-lead`, `/dashboard/hr`, `/dashboard/manager`, and `/dashboard/admin` (plus 14 `/admin/*` pages guarded by `<RoleRoute allowedRoles={[ROLES.ADMIN]} />`).
  - No `/dashboard/super-admin` or `/super-admin/*` route exists.
  - Because `RoleRoute.jsx` calls `normalizeRole(profile?.role)`, `super_admin` is treated identically to `admin` everywhere on the frontend.
- **Sidebar & Navigation (`Sidebar.jsx`, `Header.jsx`, `DashboardLayout.jsx`):**
  - `Sidebar.jsx` has no `case ROLES.SUPER_ADMIN`. A logged-in `super_admin` renders the 18-item `ROLES.ADMIN` sidebar (`Dashboard Overview`, `Employees`, `User Approvals`, ..., `Security & Audit Logs`, `My Profile`).
  - `DashboardLayout.jsx` is role-agnostic; `getRouteTitle` contains no Super Admin portal title.
- **Login Redirection (`LoginPage.jsx`):**
  - On sign-in (`mode === 'signin'`) or existing session (`if (user)`), `LoginPage.jsx` navigates to `/dashboard`, which `RoleDashboardDispatcher.jsx` resolves via `getRoleDashboardPath(profile.role)` -> `/dashboard/admin`.
- **Role Assignment UI (`AdminEmployeesPage.jsx` vs `AdminUsersPage.jsx`):**
  - `AdminEmployeesPage.jsx` (`ROLE_OPTIONS`) allows a regular Admin to select `Super Admin` (`super_admin`) when creating or editing an employee, and lists `super_admin` in the HR dropdown filter.
  - `AdminUsersPage.jsx` (`ASSIGNABLE_ROLES` in `userApprovalService.js`) only offers `employee`, `team_lead`, `hr`, and `manager` during pending-account approval.

---

## 2. Backend Inspection Findings

### Inspected Files
- `TIME_DOCTOR/backend/app/schemas.py` & `TIME_DOCTOR/backend/app/schemas_admin.py` & `TIME_DOCTOR/backend/app/schemas_settings.py`
- `TIME_DOCTOR/backend/app/models.py`
- `TIME_DOCTOR/backend/app/deps.py`
- `TIME_DOCTOR/backend/app/migrations_admin.py`
- `TIME_DOCTOR/backend/app/routers/auth.py`
- `TIME_DOCTOR/backend/app/routers/admin.py`
- `TIME_DOCTOR/backend/app/routers/users.py`
- `TIME_DOCTOR/backend/app/routers/attendance.py`
- `TIME_DOCTOR/backend/app/routers/reports.py`
- `TIME_DOCTOR/backend/app/routers/settings.py`
- `TIME_DOCTOR/backend/app/services/admin_ops_service.py`
- `TIME_DOCTOR/backend/app/services/approval_service.py`
- `TIME_DOCTOR/backend/app/services/attendance_service.py`
- `TIME_DOCTOR/backend/app/services/activity_service.py`
- `TIME_DOCTOR/backend/app/services/idle_service.py`
- `TIME_DOCTOR/backend/app/services/screenshot_service.py`
- `TIME_DOCTOR/backend/app/services/search_service.py`

### Detailed Findings
- **Schema & Database Role Support:** **IMPLEMENTED**
  - `UserRole.super_admin = "super_admin"` is defined in `app/schemas.py` (line 36).
  - `BulkEmployeeImportRow.role` in `app/schemas_admin.py` (line 192) allows `"super_admin"`.
  - `migrations_admin.py` seeds `"super_admin"` (`"Super Administrator"`) into `roles` and assigns all 22 permissions in `role_permissions`.
- **Dedicated Super Admin APIs:** **NONE**
  - There is no `/super-admin` router, no dedicated Super Admin analytics/governance endpoints, and no multi-admin hierarchy isolation endpoints.
- **`require_role` Inheritance (`deps.py`):**
  - Lines 127–128: `if UserRole.admin.value in allowed_values: allowed_values.add(UserRole.super_admin.value)`. Any route using `require_role(UserRole.admin)` grants access to both `admin` and `super_admin` interchangeably.
- **Administrator vs Super Admin Permission Differences:** **NONE in practice (and inconsistent in legacy modules)**
  1. **MySQL RBAC Matrix:** Both `super_admin` and `admin` are seeded with the exact same `22 / 22` permissions (`rbac.manage`, `settings.manage`, `audit.view`, `employees.delete`, etc.). Moreover, `admin_ops_service.py` line 802 protects both `super_admin` and `admin` identically from losing `rbac.manage`/`settings.manage`, while **endpoints do not enforce `role_permissions` at runtime** (they enforce hardcoded `require_role(...)` / literal role checks instead).
  2. **Hierarchy & Account Protection Gaps (`users.py`):**
     - **Can Super Admin manage Administrator accounts?** Yes — via `require_role(UserRole.admin)`, `super_admin` can create, edit, reset password, disable, and suspend `admin` accounts (though blocked in several attendance/activity/idle endpoints listed below).
     - **Can Administrator access or modify Super Admin accounts?** **YES (Security Gap)** — `users.py` (`create_user`, `update_user`, `disable_user`, `suspend_user`, `reinstate_user`, `reset_user_password`, `bulk_import`) only guards `user.id == admin.id` (self-modification). Nothing prevents an `admin` from suspending, disabling, demoting, resetting the password of, or creating a `super_admin` account, nor modifying `super_admin` permissions in `PUT /admin/rbac/roles/{role_id}/permissions`.
  3. **Literal `"admin"` Role Check Bugs Blocking `super_admin` (`PARTIAL` Support):**
     - `attendance.py` lines 219, 249, 283, 316, 350, 381, 472, 495, 520 (`require_roles` omits `"super_admin"` -> returns **HTTP 403** for `super_admin`).
     - `attendance_service.py` lines 127, 1049, 1190 (omits `"super_admin"` -> treats `super_admin` as self-only `employee` / denies HR-level correction privileges).
     - `activity_service.py` line 363 (`elif role in ("manager", "hr", "admin"):` omits `"super_admin"` -> returns **HTTP 403** on `GET /activities/usage`).
     - `idle_service.py` lines 144, 176, 343, 457, 485, 613 (omits `"super_admin"` -> excludes `super_admin` from escalation routing and returns **HTTP 403** on `/idle/sessions` and alert remediation).
     - `schemas_settings.py` line 7 (`ALLOWED_IDLE_APPROVERS = {"manager", "hr", "both", "admin"}` omits `"super_admin"`).

---

## 3. MySQL Read-Only Inspection (`time_doctor_db`)

Verified strictly via read-only `SELECT` queries:

- **Users by Role (`users`):**
  - `admin` (`approved`, `is_active=1`): **1**
  - `employee` (`approved`, `is_active=1`): **6**
  - `hr` (`approved`, `is_active=1`): **1**
  - `super_admin`: **0** (`SUPER_ADMINS: []`)
- **System Roles (`roles`):** 6 rows exist: `admin` (`Administrator`), `employee` (`Employee`), `hr` (`Human Resources`), `manager` (`Manager`), `super_admin` (`Super Administrator`), `team_lead` (`Team Lead`).
- **Role Permission Matrix (`role_permissions`):**
  - `super_admin`: **22 / 22** allowed
  - `admin`: **22 / 22** allowed
  - `hr`: **12 / 22** allowed
  - `manager`: **8 / 22** allowed
  - `team_lead`: **7 / 22** allowed
  - `employee`: **2 / 22** allowed
  - `super_admin - admin` diff: **empty (`[]`)**; `admin - super_admin` diff: **empty (`[]`)**.
- **Global Configuration (`organization_settings` & `monitor_settings`):**
  - `organization_settings` (1 row): `'Technomold IT SOLUTIONS PVT LTD'`, `'Asia/Kolkata'`, `8h` daily target, `min_password_length=8`, `session_timeout_minutes=480`.
  - `monitor_settings` (1 row): `screenshot_interval_minutes=5`, `idle_threshold_minutes=5`, `screenshots_enabled=1`, `blur_screenshots=0`, `screenshot_retention_days=30`.
  - No `super_admin`-specific configuration table or columns exist.

---

## 4. Live Super Admin Access Verification Status

- **Status:** **NOT TESTABLE ON A LIVE EXISTING ACCOUNT** (because `0` `super_admin` accounts exist in `time_doctor_db`, and read-only audit rules forbid creating or altering user roles).
- **Verified Statically from Code:**
  - If a `super_admin` user existed and logged in, `/auth/login` would issue a JWT (`role="super_admin"`), `RoleDashboardDispatcher.jsx` would route to `/dashboard/admin`, `AdminDashboard.jsx` & `/admin/*` endpoints would succeed, **but** `/team-attendance` (`/attendance/team-today`, `/attendance/team-records`), `/app-usage` (`GET /activities/usage`), and `/idle/sessions` / alert remediation would fail with **HTTP 403** due to literal `"admin"` checks omitting `"super_admin"`.

---

## 5. Missing Features (Compared to a True Multi-Tier Super Admin System)

1. **No Dedicated Super Admin Role Distinction on Frontend:** `ROLES.SUPER_ADMIN`, dedicated `/dashboard/super-admin` portal, dedicated Super Admin sidebar, and distinct role badge/title are absent (`roleUtils.js` merges `super_admin` into `admin`).
2. **No Admin Governance / Hierarchy Isolation:** Regular `admin` users can create/modify/suspend/disable/reset-password on `super_admin` accounts and can assign themselves or others the `super_admin` role.
3. **No Admin-vs-Super-Admin Permission Separation:** Both roles have identical `22/22` permissions; `role_permissions` in MySQL is managed in UI/DB for display & audit, not enforced dynamically via FastAPI dependencies on API routes.
4. **No Super Admin System Governance Modules:** Missing dedicated system-level controls exclusive to Super Admin (e.g., Admin account lifecycle & Admin activity audit, RBAC lock exclusively for Super Admin, destructive retention/purge & security policy governance, organization-level multi-admin limits/locks).
5. **Broken `super_admin` Access in Legacy Endpoints:** `attendance.py`, `attendance_service.py`, `activity_service.py`, `idle_service.py`, and `schemas_settings.py` reject or downgrade `"super_admin"` when checking `"admin"` literally.

---

## 6. Recommended Implementation Steps

1. **Fix Immediate Backend Role Parity Bugs:** Update literal `"admin"` role checks in `attendance.py`, `attendance_service.py`, `activity_service.py`, `idle_service.py`, and `schemas_settings.py` to recognize `"super_admin"` cleanly (or use a shared `is_admin_or_super_admin(role)` helper).
2. **Enforce Privilege Hierarchy in User Management & RBAC (`users.py`, `admin_ops_service.py`):**
   - Block non-`super_admin` admins from creating, promoting to, editing, suspending, disabling, or resetting passwords of `super_admin` accounts (`403`).
   - Restrict `PUT /admin/rbac/roles/{role_id}/permissions` (and modifying the `super_admin`/`admin` permission rows) to `UserRole.super_admin` (or dynamically enforce MySQL `role_permissions`).
3. **Introduce Runtime Permission Enforcement Dependency:** Add `require_permission(code)` in `deps.py` backed by `roles` + `role_permissions` in MySQL so RBAC matrix edits in `AdminRbacPage.jsx` control actual API authorization, and differentiate `super_admin`-only permissions (e.g., `rbac.manage`, `admins.manage`, `system.security`) from regular `admin`.
4. **Add Dedicated Frontend Super Admin Experience (If Required):**
   - Separate `ROLES.SUPER_ADMIN = 'super_admin'` in `roleUtils.js`, map `getRoleDashboardPath('super_admin')` -> `/dashboard/super-admin`, and create `SuperAdminDashboard.jsx` + a dedicated Super Admin navigation group in `Sidebar.jsx` (including Admin Governance, Security Policies, System Health, and RBAC ownership) while letting `super_admin` retain access to `/admin/*` operational views via `<RoleRoute allowedRoles={[ROLES.SUPER_ADMIN, ROLES.ADMIN]} />`.
5. **Bootstrap Policy for Initial Super Admin Account:** Provide an explicit CLI/migration-only bootstrap or promotion command (`seed.py` / admin CLI) rather than allowing self-registration or non-Super-Admin elevation.
