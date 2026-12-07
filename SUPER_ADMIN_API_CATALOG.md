# TIME DOCTOR – Super Admin API Catalog

All endpoints under `/super-admin` are defined in [super_admin.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/super_admin.py), backed by [super_admin_service.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/super_admin_service.py), and strictly guarded by `Depends(require_role(UserRole.super_admin))`. Regular `admin`, `hr`, `manager`, `team_lead`, and `employee` tokens receive HTTP `403 Forbidden`.

---

## 1. Exclusive `/super-admin` Endpoints

| Method | Path | Frontend Helper ([adminService.js](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/frontend/src/lib/adminService.js)) | Purpose | Audit Action |
|---|---|---|---|---|
| `GET` | `/super-admin/overview` | `fetchSuperAdminOverview()` | System-wide KPIs, governance counts, MySQL health summary, recent privilege/security audit events | Read-only |
| `GET` | `/super-admin/admins` | `fetchPrivilegedAdmins()` | Lists all `admin` and `super_admin` accounts (no password hashes) | Read-only |
| `POST` | `/super-admin/admins` | `createPrivilegedAdmin(payload)` | Creates an approved `admin` or `super_admin` account with temporary bcrypt password | `super_admin_created_admin` |
| `PATCH` | `/super-admin/admins/{user_id}` | `updatePrivilegedAdmin(userId, payload)` | Updates admin profile, department/shift placement, or role promotion/demotion (blocks self-demotion/self-deactivation with `403`) | `super_admin_updated_admin` |
| `POST` | `/super-admin/admins/{user_id}/suspend` | `suspendPrivilegedAdmin(userId, payload)` | Suspends an Administrator account (indefinite or scheduled IST) and revokes active tokens/devices (blocks self-suspension with `403`) | `user_suspended` |
| `POST` | `/super-admin/admins/{user_id}/reinstate` | `reinstatePrivilegedAdmin(userId)` | Reinstates a suspended Administrator account | `user_reinstated` |
| `POST` | `/super-admin/admins/{user_id}/disable` | `disablePrivilegedAdmin(userId)` | Permanently disables an Administrator account and revokes active devices | `user_disabled` |
| `POST` | `/super-admin/admins/{user_id}/reset-password` | `resetPrivilegedAdminPassword(userId, newTempPwd)` | Issues a new temporary password (`must_change_password = True`) for an Administrator account | `super_admin_reset_admin_password` |
| `GET` | `/super-admin/system-health` | `fetchSystemHealth()` | Returns live MySQL engine/version/schema name, row counts for all mapped SQLAlchemy tables, screenshot disk stats, and device fleet counts | Read-only |
| `GET` | `/super-admin/backup-retention` | `fetchBackupRetention()` | Returns monitoring retention policy, org policy, storage stats, and entity counts | Read-only |
| `GET` | `/super-admin/backup-retention/snapshot` | `fetchConfigSnapshot()` | Exports sanitized non-credential JSON backup of org settings, departments, teams, shifts, RBAC matrix, and retention summary | `system_config_snapshot_exported` |
| `POST` | `/super-admin/backup-retention/purge` | `runSuperAdminRetentionPurge()` | Executes audited cleanup of expired screenshots per active retention policy | `screenshot_retention_purge` |

---

## 2. Hardened Existing Endpoints Governing Privilege Hierarchy

| Endpoint | Security Rule Enforced | Rejection Status & Audit Event |
|---|---|---|
| `POST /users` | Regular `admin` cannot create `admin` or `super_admin` accounts | `403` + `privilege_escalation_blocked` |
| `PATCH /users/{user_id}` | Regular `admin` cannot promote any account to `admin`/`super_admin` or modify existing `admin`/`super_admin` accounts | `403` + `privilege_escalation_blocked` |
| `POST /users/{user_id}/approve`, `/reject`, `/disable`, `/suspend`, `/reinstate`, `/reset-password` | Regular `admin` cannot execute lifecycle or credential actions against `admin` or `super_admin` accounts | `403` + `privilege_escalation_blocked` |
| `POST /admin/employees/bulk-import` | Regular `admin` cannot bulk import rows assigning `admin` or `super_admin` roles | `403` + `privilege_escalation_blocked` |
| `PUT /admin/rbac/roles/{role_id}/permissions` | Regular `admin` cannot alter the `super_admin` role or grant `admins.manage` / `system.health` permissions; privileged codes cannot be removed from `super_admin` | `403` + `privilege_escalation_blocked` (or `422` for protected core capability removal) |
| `/admin/*`, `/attendance/*`, `/activities/*`, `/settings/*` | Every route permitting `admin` now uniformly recognizes `super_admin` without role downgrade | Authorized `200` for `super_admin` |
