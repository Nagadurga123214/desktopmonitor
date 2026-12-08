# TIME DOCTOR – Functional QA Test Cases

**Test Execution Legend:**
- **PASS:** Executed and verified against live MySQL/FastAPI ASGI or automated test runner in this session.
- **FAIL:** Executed and observed defective/mismatched behavior.
- **NOT TESTED:** Live interactive browser, Electron desktop UI, Windows UIA, live Chrome browser, or Cloudflare R2 runtime not available in this audit-only phase.

---

## 1. Authentication, Session & Role-Based Access Control

| Test Case ID | Module | Preconditions | Test Steps | Expected Result | Actual Result | Status | Evidence / Reference |
|---|---|---|---|---|---|---|---|
| **TC-001** | Auth | Approved active employee user exists | `POST /auth/login` with email + valid password | HTTP `200`, signed JWT `access_token` and user profile returned | HTTP `200`, `access_token` issued | **PASS** | `qa_functional_rbac.py` (`QA-AUTH-01`) |
| **TC-002** | Auth | Approved active user has `employee_code` | `POST /auth/login` with `employee_code` + valid password | HTTP `200` with JWT token | HTTP `200` | **PASS** | `qa_functional_rbac.py` (`QA-AUTH-02`) |
| **TC-003** | Auth | Valid user email exists | `POST /auth/login` with wrong password | HTTP `401` and `login_failed` audit entry | HTTP `401` | **PASS** | `qa_functional_rbac.py` (`QA-AUTH-03`) |
| **TC-004** | Auth | User has `account_status='pending'` | `POST /auth/login` with valid password | HTTP `403` blocking login until approved | HTTP `403` | **PASS** | `qa_functional_rbac.py` (`QA-AUTH-04`) |
| **TC-005** | Auth / Session | Unauthenticated request or expired JWT | `GET /auth/me` without Bearer token and with expired JWT | HTTP `401` on both missing and expired JWT | Missing token -> `401`; expired JWT -> `401` | **PASS** | `qa_functional_rbac.py` (`QA-AUTH-05`, `QA-AUTH-06`) |
| **TC-006** | Auth / Revocation | Active user holds valid pre-suspension JWT | Admin calls `POST /users/{id}/suspend`; call `GET /auth/me` with prior JWT; Admin calls `/reinstate`; retry prior JWT | Suspended token rejected (`403`/`401`); prior JWT remains revoked (`401`) even after reinstatement | `susp=200`, during=`403`, `reinst=200`, old_after=`401` | **PASS** | `qa_functional_rbac.py` (`QA-SEC-02`); `test_suspension_mysql.py` |
| **TC-007** | RBAC API Matrix | 6 isolated users (`super_admin`, `admin`, `hr`, `manager`, `team_lead`, `employee`) | Execute 19 representative endpoints across `/super-admin/*`, `/admin/*`, `/users`, `/attendance/*`, `/reports/*`, `/settings/monitor`, `/notifications/me` for all 6 roles | Exact expected `200` / `403` for all `114` role-endpoint pairs | `0` mismatches across all `114` checks | **PASS** | `qa_functional_rbac.py` (`QA-RBAC-01`) |
| **TC-008** | Super Admin Isolation | Live DB with `super_admin=1` | Regular `admin` attempts `/super-admin/*`, `/users` escalation, `/admin/employees/bulk-import` with `super_admin`, or modifying `super_admin` / other `admin` | HTTP `403` and `privilege_escalation_blocked` audit logs; Super Admin succeeds (`200`) | All escalations blocked (`403`), Super Admin `200`, DB untouched | **PASS** | `test_super_admin_mysql.py` |
| **TC-009** | Dynamic RBAC Matrix | Role `hr` exists in MySQL `roles` | Admin calls `PUT /admin/rbac/roles/{hr_id}/permissions` setting `employees.manage=True`; HR calls `GET /users` | API access should respect updated `role_permissions` (or UI should reflect static roles) | `PUT` returned `200`, but HR `GET /users` still returned `403` (routers ignore DB `role_permissions`) | **FAIL** | `qa_functional_rbac.py` (`QA-RBAC-02`); `deps.py:154` |
| **TC-010** | Frontend Role Routing | All 6 role profiles mocked in Vite SSR | Render role portals, Admin pages, and `Sidebar` across roles | Clean SSR HTML, correct dashboard paths (`/dashboard/<role>`) | `12/12` frontend unit/SSR tests passed | **PASS** | `adminService.test.mjs`, `brandingService.test.mjs` |
| **TC-011** | Live UI Auth & Routing | Running frontend + backend in browser | Sign in via `/login`, verify redirect, test direct URL navigation & sign out for all 6 roles | UI redirects, hides restricted links, shows `UnauthorizedPage` on direct restricted URL | Not executed in live browser | **NOT TESTED** | Audit-only phase (no live browser server) |

---

## 2. Employee Management & Profiles

| Test Case ID | Module | Preconditions | Test Steps | Expected Result | Actual Result | Status | Evidence / Reference |
|---|---|---|---|---|---|---|---|
| **TC-012** | Employee Lifecycle | Valid department exists | `POST /users/register` -> Admin `POST /users/{id}/approve` -> `PATCH /users/{id}` -> `POST /users/{id}/disable` | Creates `pending` (`201`), activates (`200`), updates designation (`200`), disables (`200`) | Statuses `(201, 200, 200, 200)`, final `account_status='disabled'` | **PASS** | `qa_functional_rbac.py` (`QA-EMP-01`); `test_user_approvals_mysql.py` |
| **TC-013** | Employee Profile & Avatar | Approved active user | Fetch/update `/auth/me`, upload/delete `/auth/me/avatar`, verify permissions | Profile & avatar persisted cleanly in MySQL + storage | `test_profile_mysql.py` (`1/1`) & `profileService.test.mjs` passed | **PASS** | `test_profile_mysql.py`, `profileService.test.mjs` |
| **TC-014** | Directory & CSV Export | Admin JWT | `GET /admin/employees` with search/filters & `GET /admin/employees/export` | Paginated JSON & `text/csv` attachment without `password_hash` | Export returned `200`; paginated listing verified | **PASS** | `qa_functional_rbac.py` (`QA-EXP-01`), `test_admin_modules_mysql.py` |

---

## 3. Attendance & Shift Management

| Test Case ID | Module | Preconditions | Test Steps | Expected Result | Actual Result | Status | Evidence / Reference |
|---|---|---|---|---|---|---|---|
| **TC-015** | Shift & Multiple Breaks | Approved employee with no shift today | `start_work` -> `start_break` -> `end_break` -> `start_break` -> `end_break` -> `end_work` | Status transitions `working -> on_break -> working -> completed`; `2` break intervals stored | All 6 calls `200`, `len(breaks) == 2` | **PASS** | `qa_functional_rbac.py` (`QA-ATT-01`) |
| **TC-016** | Same-Day Re-Check-In (Approve) | Employee completed Shift 1 today | Attempt `start_work` -> `POST /attendance/recheckin/request` -> HR `POST .../approve` -> `start_work` | Initial re-check-in `403`, request `200`, HR approve `200`, Shift 2 `start_work` `200` | Statuses `(403, 200, 200, 200)` | **PASS** | `qa_functional_rbac.py` (`QA-ATT-02`) |
| **TC-017** | Same-Day Re-Check-In (Reject) | Employee completed Shift 1 today | Request re-check-in -> HR `POST .../reject` with reason -> attempt `start_work` | Reject `200`; subsequent `start_work` remains blocked (`403`) | `rej=200`, `blocked=403` | **PASS** | `qa_functional_rbac.py` (`QA-ATT-03`) |
| **TC-018** | Stale Shift & HR Correction | Active shift >12h old | HR calls `GET /attendance/admin/stale-shifts?threshold_hours=12` -> `POST /attendance/admin/{id}/correction` -> `GET .../corrections` | Stale shift listed; checkout updated (`200`); `AttendanceCorrection` audit row returned (`>=1`) | `stale=True`, `corr=200`, `hist=1` | **PASS** | `qa_functional_rbac.py` (`QA-ATT-04`) |
| **TC-019** | Overnight, History & Pagination | MySQL attendance records | Run `test_attendance_api.py` and `test_attendance_mysql.py` | Date filters, overnight flags, limit<=100 validation, batched frontend history pass | Backend `4/4` tests OK; frontend `attendanceService.test.mjs` passed | **PASS** | `test_attendance_api.py`, `test_attendance_mysql.py`, `attendanceService.test.mjs` |
| **TC-020** | Automatic Stale Auto-Close | Live MySQL `attendance_records` | Inspect open shifts in live production DB | Stale shifts from prior days should auto-close if automatic | `2` shifts from `2026-12-03` remain `working` on `2026-12-07` (no background scheduler) | **FAIL** | `qa_db_integrity.py` (open shifts check) |
| **TC-021** | Live UI Clock-In & Reports | Running Vite frontend | Click Start Work / Break / Clock Out and open Attendance Reports tab | Live timer ticks and CSV downloads work in browser | Not executed in live browser | **NOT TESTED** | Audit-only phase |

---

## 4. Desktop Agent & Electron Shell

| Test Case ID | Module | Preconditions | Test Steps | Expected Result | Actual Result | Status | Evidence / Reference |
|---|---|---|---|---|---|---|---|
| **TC-022** | Agent Attendance & Handoff | Python 3.15 environment | Run `python -m unittest -v TIME_DOCTOR\desktop-agent\test_agent_attendance.py` | All 6 tests pass (payload unwrapping, log dedup, session switch/signout, 403 revocation) | `Ran 6 tests in 1.918s — OK` | **PASS** | `test_agent_attendance.py` |
| **TC-023** | Agent Network Failure & Retry | Historical `agent.log` inspection | Inspect `agent.log` for timeout/refusal/401 events | Agent handles transient errors, clears expired JWT, continues polling | Logged `10054`, `10061`, `401` token clear, `15s` read timeouts and resumed cleanly | **PASS** | `desktop-agent/agent.log` |
| **TC-024** | Agent Heartbeat Registration | Inspect `agent.py`, `electron/main.cjs`, MySQL `agent_devices` | Check if agent sends `/activities/heartbeat` and inspect `agent_devices` count | Agent registers device heartbeat in `agent_devices` | Clients never call `/activities/heartbeat`; `agent_devices=0` | **FAIL** | `qa_db_integrity.py`, repo grep |
| **TC-025** | Live Agent UIA & Electron Shell | Interactive Windows desktop session | Run Electron + `agent.py` live against Chrome/VS Code and trigger OS lock/unlock | Captures foreground apps/domains, screenshots, and OS idle wake events | Not executed in live desktop session | **NOT TESTED** | Audit-only phase |

---

## 5. Chrome Extension

| Test Case ID | Module | Preconditions | Test Steps | Expected Result | Actual Result | Status | Evidence / Reference |
|---|---|---|---|---|---|---|---|
| **TC-026** | Extension Sync, Queue & 403 | Node v26.13.1 | Run `node --test TIME_DOCTOR\browser-extension\background.test.mjs` | Popup sampling, 140-visit batch sync, HTTP 403 halt & cross-user queue rejection pass | `tests 2, pass 2, fail 0` (`297.7ms`) | **PASS** | `background.test.mjs` |
| **TC-027** | Extension Production Origins | Inspect `manifest.json` & `popup.js` | Check `host_permissions` and `content_scripts.matches` | Should support configurable/production portal & API origins | Hardcoded to `localhost:5173` / `127.0.0.1:8001` only | **FAIL** | `manifest.json:12-33`, `popup.js:1` |
| **TC-028** | Live Extension in Browser | Chrome / Edge browser | Load unpacked MV3 extension and browse sites while clocked in | Extension captures active domain and syncs to live FastAPI | Not executed in live Chrome/Edge | **NOT TESTED** | Audit-only phase |

---

## 6. Screenshots & Monitoring Policy

| Test Case ID | Module | Preconditions | Test Steps | Expected Result | Actual Result | Status | Evidence / Reference |
|---|---|---|---|---|---|---|---|
| **TC-029** | Upload, Dedup & IDOR | Active approved employee + second employee | `POST /screenshots` (mocked storage bytes); second employee calls `GET /screenshots/{id}/image` | Upload `200`; cross-employee fetch `403` | `upload=200`, `idor=403` | **PASS** | `qa_functional_rbac.py` (`QA-SS-01`) |
| **TC-030** | Screenshot Access Audit Log | Dept A employee screenshot exists | Dept A `team_lead` and `hr` each call `GET /screenshots/{id}/image`; inspect `ScreenshotAccessLog` | Both Team Lead and HR views should be audited in `ScreenshotAccessLog` | `hr_logged=True`, **`tl_logged=False`** | **FAIL** | `qa_functional_rbac.py` (`QA-SS-02`); `screenshot_service.py:241` |
| **TC-031** | Retention Policy Consistency | Admin JWT | Compare `GET /admin/screenshots/policy-stats` vs `GET /reports/monitoring-status` | Both endpoints report consistent retention days | `policy-stats=30` vs `monitoring-status=90` | **FAIL** | `qa_functional_rbac.py` (`QA-SS-03`) |
| **TC-032** | Auto Retention Purge & R2 | FastAPI lifespan & R2 env | Check for scheduled purge and test R2 object storage | Expired screenshots auto-purged; R2 upload/read verified | No background purge scheduler (manual POST only); R2 unconfigured (`NOT TESTED`) | **NOT TESTED** | `main.py`, `r2_service.py` |

---

## 7. Idle Detection, Alerts & Approvals

| Test Case ID | Module | Preconditions | Test Steps | Expected Result | Actual Result | Status | Evidence / Reference |
|---|---|---|---|---|---|---|---|
| **TC-033** | Idle Session & Alert Escalation | Active shift (`>15m`), `stage1=5m`, `stage2=15m`, `idle_thresh=5m` | `POST /idle/start` -> `POST /idle/end` (duration `950s`) | Server calculates `950s`, creates Stage 1 & Stage 2 `SystemAlert` rows and `IdleApproval` | `dur=950`, `alerts=2`, `approval=True` | **PASS** | `qa_functional_rbac.py` (`QA-IDLE-01`) |
| **TC-034** | Idle Approval Role Access | `IdleApproval` with `required_approver_role='both'` | `manager`, `hr`, and `admin` call `POST /admin/idle-approvals/{id}/approve` | `manager` and `hr` should be able to review idle approvals per setting | `manager=403`, `hr=403`, `admin=200` | **FAIL** | `qa_functional_rbac.py` (`QA-IDLE-03`); `admin.py:156` |
| **TC-035** | Alert Remediation Cross-Dept IDOR | Dept B alert remediated by Admin | Dept A `team_lead` calls `GET /idle/remediations` | Should exclude out-of-department remediations | Dept A Team Lead saw Dept B remediation (`leaked=True`) | **FAIL** | `qa_functional_rbac.py` (`QA-SEC-01`); `idle_service.py:613` |
| **TC-036** | Employee Alert Action Limits | Employee owns Stage 1 alert | Employee calls `/resolve` vs `/acknowledge` | `/resolve` blocked (`403`), `/acknowledge` allowed (`200`) | Verified in savepoint run (`resolve=403`, `ack=200`) | **PASS** | `qa_functional_rbac.py` (Run 1 `QA-IDLE-02`) |

---

## 8. Reports, App/Web Usage, Timesheets & Exports

| Test Case ID | Module | Preconditions | Test Steps | Expected Result | Actual Result | Status | Evidence / Reference |
|---|---|---|---|---|---|---|---|
| **TC-037** | Daily Activity Multi-Shift Aggregation | Employee has Shift 1 (`1800s`) + active Shift 2 (`0s`) on same `work_date` | `GET /reports/daily-activity?employee_id={id}` | `work_seconds` sums all shifts on that date (`>= 1800`) | Returned `work_seconds=0` (overwrote Shift 1) | **FAIL** | `qa_functional_rbac.py` (`QA-RPT-01`); `reports.py:122` |
| **TC-038** | App/Web Usage Batch & Dedup | Employee on active working shift | `POST /activities/batch` (2 items) twice; `GET /activities/usage` (self & other employee); `POST /activities/heartbeat` | First batch `accepted=2`, duplicate batch `deduplicated=2`, IDOR `403`, heartbeat `200` | `accepted=2`, `deduplicated=2`, `idor=403`, `hb=200` | **PASS** | `qa_functional_rbac.py` (`QA-ACT-01`); `test_app_usage_mysql.py` |
| **TC-039** | Timesheets & Adjustments | HR and Admin JWTs | `POST /admin/timesheets/review` -> `POST /admin/timesheets/adjustments` -> `POST .../review` | `200`, `201`, `200` with audit logs | `ts=200`, `adj=201`, `adj_rev=200` | **PASS** | `qa_functional_rbac.py` (`QA-TS-01`) |
| **TC-040** | CSV Exports | Admin and HR JWTs | `GET /admin/employees/export`, `/admin/timesheets/export`, `/admin/usage/export`, `/admin/audit-logs/export` | All 4 return HTTP `200` `text/csv` | All 4 returned HTTP `200` | **PASS** | `qa_functional_rbac.py` (`QA-EXP-01`) |

---

## 9. Admin, Organization Settings & Global Search

| Test Case ID | Module | Preconditions | Test Steps | Expected Result | Actual Result | Status | Evidence / Reference |
|---|---|---|---|---|---|---|---|
| **TC-041** | Admin Operations CRUD | Admin & Employee JWTs | Create Department, Team, Shift, Holiday, Notification; Employee reads `/notifications/me` & marks read | All operations succeed (`200`/`201`) | Statuses `(201, 201, 201, 201, 201, 200, 200)` | **PASS** | `qa_functional_rbac.py` (`QA-ADM-01`); `test_admin_modules_mysql.py` |
| **TC-042** | Org Policy Enforcement | Admin & HR JWTs | `PUT /admin/organization-settings` (`allow_manual_timesheet_adjustments=False`); HR calls `POST /admin/timesheets/adjustments` | Adjustment creation should be rejected (`400`/`403`) | Returned HTTP `201` (setting ignored) | **FAIL** | `qa_functional_rbac.py` (`QA-ORG-01`) |
| **TC-043** | Global Search RBAC | Dept A employee, Dept A Team Lead, Dept B employee | Employee & Team Lead search Dept B `employee_code` via `GET /search`; Admin passes invalid category | Employee & Team Lead get `total=0`; invalid category returns `422` | `emp total=0`, `tl total=0`, `bad_cat=422` | **PASS** | `qa_functional_rbac.py` (`QA-SRCH-01`, `02`, `QA-VAL-01`); `test_search_mysql.py` |
| **TC-044** | DB Schema & Integrity | Live MySQL `time_doctor_db` | Run `check_schema.py` & `qa_db_integrity.py` | `NULLABILITY CHECK: PASSED`, `0` orphan FKs, `0` duplicate emails/codes | `28` tables passed, `0` orphans/dups/negative durations | **PASS** | `check_schema.py`, `qa_db_integrity.py` |
