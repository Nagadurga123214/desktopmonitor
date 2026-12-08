# TIME DOCTOR – ADMIN & SYSTEM API CATALOG

All Admin endpoints require JWT Bearer authentication (`Authorization: Bearer <token>`) and enforce both FastAPI role checks and live MySQL RBAC permissions (`require_permission(...)` / `require_role_and_permission(...)` against `role_permissions`; `super_admin` retains unrestricted governance access). Verified total OpenAPI path count: **100 paths**.

---

## Dashboard & Personalization
| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| `GET` | `/admin/dashboard/overview` | Admin | Organization KPIs, headcount breakdown, 7d/30d trends, top apps/websites, agent online/offline stats |
| `GET` | `/auth/me/dashboard-preferences` | Authenticated | Retrieve signed-in user's widget visibility, density, and refresh preferences |
| `PUT` | `/auth/me/dashboard-preferences` | Authenticated | Persist signed-in user's dashboard preferences and log audit event |

## Employee Lifecycle & Approvals
| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| `GET` | `/admin/employees` | Admin | Paginated employee listing with `search`, `account_status`, `role`, `department`, `employment_status` filters |
| `POST` | `/admin/employees/bulk-import` | Admin | Bulk import approved employees with hashed temporary passwords & org links |
| `GET` | `/admin/employees/export` | Admin | Download safe Employee Directory CSV (excludes `password_hash` and tokens) |
| `GET` | `/users`, `/users/pending` | Admin | List users and pending self-registrations |
| `POST` | `/users`, `PATCH /users/{user_id}` | Admin | Create/update employees including `department_id`, `team_id`, `reporting_manager_id`, `hr_id`, `team_lead_id`, `shift_id`, `employment_status` |
| `POST` | `/users/{user_id}/approve`, `/disable`, `/reject`, `/suspend`, `/reinstate`, `/reset-password` | Admin | Full user onboarding, suspension, reactivation, and password reset with audit trail |

## Departments, Teams & Org Hierarchy
| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| `GET`, `POST` | `/admin/departments` | Admin | List and create departments |
| `PATCH`, `DELETE` | `/admin/departments/{dept_id}` | Admin | Update department; delete validates zero assigned employees/teams (HTTP 409 otherwise) |
| `GET`, `POST` | `/admin/teams` | Admin | List and create teams linked to departments and Team Leads |
| `PATCH`, `DELETE` | `/admin/teams/{team_id}` | Admin | Update team; delete validates zero assigned members |
| `GET` | `/admin/org-hierarchy` | Admin | Department -> Head -> Teams -> Team Lead -> Members tree |

## Attendance, Timesheets & Productivity
| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| `GET` | `/admin/attendance/analytics` | Admin / HR | Late arrivals, early check-outs, missing check-ins, overnight/stale shifts, correction audit & recheck-in history |
| `GET` | `/admin/timesheets` | Admin / HR | Daily/Weekly/Monthly timesheets distinguishing Attendance Duration from Tracked Active Time |
| `POST` | `/admin/timesheets/review` | Admin / HR | Approve/reject employee period timesheet |
| `POST` | `/admin/timesheets/adjustments`, `POST /admin/timesheets/adjustments/{adj_id}/review` | Admin / HR (`timesheets.approve`) | Submit and approve/reject manual time adjustments (enforces `organization_settings.allow_manual_timesheet_adjustments`) |
| `GET` | `/admin/timesheets/export` | Admin / HR | Export Timesheet summary CSV |
| `GET` | `/admin/productivity` | Admin | Employee, department, and team productivity comparison + documented formula |
| `GET`, `POST`, `PATCH`, `DELETE` | `/admin/productivity/rules`, `/admin/productivity/rules/{rule_id}` | Admin | Manage configurable app/domain productivity classification rules in MySQL |
| `GET` | `/admin/usage/summary`, `/admin/usage/export` | Admin | Org-wide Application & Website usage breakdown across custom date ranges and departments |

## Screenshots & Idle Approvals
| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| `GET` | `/admin/screenshots/policy-stats` | Admin | Storage size, capture/blur/retention policy settings, expired count, and screenshot access audit logs |
| `DELETE` | `/admin/screenshots/{screenshot_id}` | Admin | Delete screenshot with mandatory reason, recording `screenshot_access_logs` + `audit_logs` |
| `POST` | `/admin/screenshots/retention-cleanup` | Admin | Purge screenshots older than configured `screenshot_retention_days` |
| `GET` | `/admin/idle-approvals`, `/admin/idle-approvals/{id}` | Admin / HR / Manager (`idle.manage` + `monitor_settings.idle_approvers`; Manager scoped to dept/direct reports) | List and view pending/reviewed idle approval requests |
| `POST` | `/admin/idle-approvals/{id}/approve`, `/reject` | Admin / HR / Manager (`idle.manage` + `monitor_settings.idle_approvers`; Manager scoped to dept/direct reports) | Approve or reject idle time with audit logging |

## Shifts, Holidays, Settings & Branding
| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| `GET`, `POST`, `PATCH`, `DELETE` | `/admin/shifts`, `/admin/shifts/{shift_id}` | Admin / HR (`GET`), Admin (writes) | Configure shift schedules, overnight flags, grace thresholds, and work days |
| `GET`, `POST`, `DELETE` | `/admin/holidays`, `/admin/holidays/{holiday_id}` | Admin / HR (`GET`), Admin (writes) | Manage company/national/optional holiday calendar |
| `GET`, `PUT` | `/settings/monitor` | Authenticated (`GET`), Admin (`PUT`) | Monitoring frequency, privacy blur, retention days, idle thresholds, and escalation stages (password-verified) |
| `GET`, `PUT` | `/admin/organization-settings` | Admin (`settings.manage`) | Organization name, timezone, work week, target hours, and enforced security/password/session/adjustment policies |
| `GET`, `PUT`, `POST`, `DELETE` | `/admin/branding`, `/admin/branding/logo` | Admin | Update branding metadata and upload/reset custom company logo |
| `GET` | `/auth/branding`, `/auth/branding/logo` | Public | Safe branding metadata & logo image served on Sign-In screen and Sidebar |

## RBAC, Agent Devices, Notifications & Audit
| Method | Path | Auth / Role | Purpose |
|---|---|---|---|
| `GET` | `/admin/rbac/matrix` | Admin | Retrieve roles (`super_admin`, `admin`, `manager`, `hr`, `team_lead`, `employee`), permission catalog, and mappings |
| `PUT` | `/admin/rbac/roles/{role_id}/permissions` | Admin | Update role permission flags (protects critical admin/super_admin RBAC permissions) |
| `POST` | `/activities/heartbeat` | Authenticated | Record Desktop Agent / Browser Extension device heartbeat and check revocation |
| `GET`, `POST` | `/admin/devices`, `/admin/devices/{id}/revoke`, `/restore` | Admin | View agent inventory (heartbeats + inferred telemetry) and revoke/restore devices |
| `GET`, `POST`, `DELETE` | `/admin/notifications`, `/admin/notifications/{id}` | Admin | Create, list (with read counts), and deactivate targeted broadcasts |
| `GET`, `POST` | `/notifications/me`, `/notifications/{id}/read` | Authenticated | Retrieve targeted broadcasts and mark as read |
| `GET` | `/admin/audit-logs`, `/admin/audit-logs/export` | Admin | Query and export unified security, login, and system audit logs |
