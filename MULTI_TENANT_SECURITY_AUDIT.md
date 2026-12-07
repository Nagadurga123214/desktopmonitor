# TIME DOCTOR – Multi-Tenant Security & Auth Audit (`MULTI_TENANT_SECURITY_AUDIT.md`)

**Audit Scope:** Inspection of [security.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/security.py), [deps.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/deps.py), [auth.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/auth.py), [users.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/routers/users.py), [r2_service.py](file:///c:/Users/DURGA/Downloads/TIME_DOCTOR_MySQL_Structure/TIME_DOCTOR/backend/app/services/r2_service.py), and escalation controls across `admin.py` / `super_admin.py`.

---

## 1. Current Authentication & Authorization Assessment

1. **Login & Registration:**
   - `POST /auth/login` verifies email or `employee_code` globally against `users`, validates bcrypt hash, blocks `suspended`/`unapproved`/`inactive` users, and issues HS256 JWT (`sub`, `role`, `iat_ms`, `exp`).
   - **Gap:** Does not check whether the user's parent `Organization` is `active` or `suspended`, nor does `POST /auth/login` embed `organization_id` into the JWT!
   - `POST /users/register` allows anonymous self-registration with no company identifier or invite token — dangerous in multi-tenant mode because a public user wouldn't know which tenant they belong to or could land in a default tenant.
2. **Session Invalidation:**
   - `get_current_user` checks `AuditLog` (`user_suspended`, `user_disabled`) comparing `revoked_at_ms` against `tok_iat_ms` on every authenticated request. Works well per user, and **must be extended** to check `Organization.status != 'active'` (blocking all tokens belonging to a suspended organization immediately!).
3. **Role Resolution:**
   - Authoritative role comes from the MySQL `User.role` column loaded in `get_current_user` (NOT trusting JWT `role` blindly). The exact same discipline must apply to **`organization_id`**: resolve the authoritative tenant from `User.organization_id` (and verify against JWT `organization_id` claim to reject stale/mismatched tokens!).

---

## 2. Proposed Tenant-Aware JWT Structure

```json
{
  "sub": "<user_uuid>",
  "role": "admin",
  "organization_id": "<organization_uuid_or_null_for_platform_sa>",
  "organization_slug": "technomold",
  "scope": "tenant",
  "iat_ms": 1764761400000,
  "exp": 1764790200
}
```

### Verification Rules in `get_current_user` & `get_current_tenant`
1. Extract and verify HMAC signature + `exp` + `sub` UUID.
2. Load `user = db.query(User).filter(User.id == user_id).first()`.
3. For non-platform users (`user.role != "super_admin"` or tenant-bound users):
   - Require `user.organization_id` is non-null.
   - If the token contains `organization_id` (`org_id`), verify `token.organization_id == user.organization_id` (reject `401` on mismatch to stop stale or forged tenant context!).
   - Load `Organization` row (`db.query(Organization).filter(Organization.id == user.organization_id).first()`) and block with `403` if `org is None` or `org.status != "active"`!
4. For `super_admin`:
   - `organization_id` may be TechnoMold's UUID (when acting as TechnoMold's Super Admin) or `null` (platform scope), with explicit `get_tenant_context(requested_org_id)` dependency enforcing that regular `admin`/`hr`/`manager`/`team_lead`/`employee` **can NEVER override** `organization_id` via headers, query params, or JSON body!

---

## 3. Explicit Security Vulnerability Assessment (9 Threat Vectors)

| Threat Vector | Current Risk Rating | Observed Root Cause in Codebase | Required Backend Mitigation |
|---|---|---|---|
| **1. Cross-tenant API access** | **CRITICAL** | `/admin/*`, `/users/*`, `/reports/*`, `/search`, `/idle/alerts`, `/attendance/team/*` lack `organization_id` filtering | Introduce mandatory `tenant_id` (`get_current_org_id`) injected into every tenant service/query; enforce composite `(id, organization_id)` lookups (`404`/`403`). |
| **2. Cross-tenant database queries** | **CRITICAL** | `team_lead` role scopes by string `User.department == current_user.department`; `hr`/`manager`/`admin` query `db.query(User)` globally | Add `User.organization_id == tenant_id` to **every** query (`User`, `Department`, `Team`, `AttendanceRecord`, `AppUsage`, `Screenshot`, `IdleSession`, `SystemAlert`, `Timesheet`, `AuditLog`). |
| **3. Cross-tenant screenshot access** | **CRITICAL** | `GET /screenshots/{screenshot_id}/image` verifies role without tenant check; local/R2 path uses `{employee_id}/{file}` | Check `Screenshot.organization_id == caller.organization_id`; prefix new storage paths `{organization_id}/{employee_id}/{file}` (`storage/screenshots/<org_id>/...` or R2 `<prefix>/<org_id>/...`). |
| **4. Cross-tenant exports** | **CRITICAL** | `/admin/employees/export`, `/admin/timesheets/export`, `/admin/usage/export`, `/admin/audit-logs/export`, `/super-admin/backup-retention/snapshot` export whole-DB rows | Scope every export query by `organization_id` and record actor + `organization_id` in `audit_logs`. |
| **5. Cross-tenant background jobs / purges** | **HIGH** | `purge_expired_screenshots` & `auto_close_stale_shifts` use global `MonitorSettings.id == 1` and touch all shifts/screenshots | Scope `auto_close` and retention cleanup per organization using each org's own `MonitorSettings` row (`retention_days`, shift thresholds). |
| **6. Tenant identity spoofing** | **HIGH** | Future risk if UI/agent sends `organization_id` in body/query/header (`X-Organization-ID`) and backend trusts it | **Never** accept `organization_id` from client payload/header for non-Super-Admin callers; always overwrite from authenticated `current_user.organization_id` on server. |
| **7. JWT tenant manipulation** | **MEDIUM** | Unsigned claims wouldn't pass HMAC, but future admin reassignments or missing claim validation could create drift | Always derive authoritative `organization_id` from `User.organization_id` in MySQL inside `get_current_user` AND verify JWT `organization_id == User.organization_id`. |
| **8. Suspended organization access** | **CRITICAL** | No `organizations` table or status check exists; disabling a company currently requires suspending every user individually | Check `Organization.status == 'active'` inside BOTH `POST /auth/login` AND `get_current_user` (plus agent/extension sync loops treat `403 Organization suspended` identically to account revocation). |
| **9. Agent authentication & device revocation** | **HIGH** | Desktop agent & Chrome extension store bearer JWT locally (`keyring` / `~/.time_doctor/agent_session.json` / `chrome.storage.local`); `agent_devices` has no `organization_id`; `POST /activities/heartbeat` returns revocation status, while `/activities/batch` doesn't check `AgentDevice.is_revoked` directly! | Add `organization_id` to `agent_devices`; require `device_id` validation cleanly; verify `AttendanceRecord.organization_id == current_user.organization_id` inside `/activities/batch`, `/idle/start`, `/screenshots` so no cross-org event linkage is possible. |

### Immediate Bonus Hardening Discovered
- `GET /auth/avatars/{user_id}` currently requires **zero authentication**. Gate it behind `get_current_user` + `target_user.organization_id == current_user.organization_id` (or signed per-tenant token if used on public login).
- `POST /users/register` should require a valid **organization slug/domain** (in Phase 1 locked strictly to TechnoMold or invite/admin approval; public unknown-org signups disabled unless an org allows self-registration).
