# Desktop Monitor — Idle Detection & Alert Escalation: Staging Verification Checklist

**Document Version:** 1.0.0  
**Target Environment:** Staging Supabase PostgreSQL Instance & Staging React Frontend  
**Database Migration Under Test:**  
- [`supabase/migrations/20261116_idle_detection_module.sql`](file:///c:/Users/DURGA/OneDrive/Desktop/desktop%20monitor/supabase/migrations/20261116_idle_detection_module.sql)  
- [`supabase/migrations/20261117_idle_detection_revision7_fixes.sql`](file:///c:/Users/DURGA/OneDrive/Desktop/desktop%20monitor/supabase/migrations/20261117_idle_detection_revision7_fixes.sql)  
**Frontend Application Under Test:**  
- React 19 + Tailwind CSS Desktop Monitor Web Application

---

## 1. Already Verified (Static Analysis & Local Build)

The following checks have been completed and verified statically in the local environment. **No runtime verification is claimed for these items.**

| Scope | Check Description | Verification Method | Status |
| :--- | :--- | :--- | :--- |
| **Linting** | Zero ESLint errors or warnings across entire codebase | `npm run lint` | **PASSED (Static)** |
| **Compilation** | Vite client production bundle build succeeds with zero errors | `npm run build` | **PASSED (Static)** |
| **SQL Thresholds** | SQL source of truth confirmed: Level 1 = 300s (5m), Level 2 = 600s (10m), Level 3 = 900s (15m) | Static SQL audit of `process_pending_idle_escalations` | **PASSED (Static)** |
| **Frontend Constant** | `ESCALATION_THRESHOLD_MINUTES` exported and imported across all dashboards | Static code review (`src/lib/alertsService.js`) | **PASSED (Static)** |
| **Audit Action Labels** | Misleading `"Auto-Resolved"` strings removed; canonical actions (`Acknowledged`, `Resolved`, `Dismissed`) enforced | Static review of `formatRemediationAction()` | **PASSED (Static)** |
| **Telemetry Baseline** | `record_idle_telemetry` byte-for-byte baseline match verified against approved Revision 6 | Byte-level diff check (13,810 bytes) | **PASSED (Static)** |

---

## 2. Requires Staging Verification (Runtime Test Matrix)

All items in this section represent **live runtime behaviors** that must be executed and validated in the staging environment before production promotion.

### Staging Test Account Matrix

Ensure the following accounts exist in `auth.users` and `public.profiles` on staging:

| Reference Name | Role | Department | Email | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `User_Emp_A` | `employee` | `Engineering` | `emp.eng@test.local` | Primary subject for Level 1 reminders |
| `User_TL_A` | `team_lead` | `Engineering` | `tl.eng@test.local` | Primary recipient for Level 2 escalations |
| `User_Mgr_A` | `manager` | `Engineering` | `mgr.eng@test.local` | Recipient for Level 3 Manager breach & Level 2 fallback |
| `User_Emp_B` | `employee` | `Logistics` | `emp.log@test.local` | Subject in isolated Department B (no Team Lead assigned) |
| `User_Mgr_B` | `manager` | `Logistics` | `mgr.log@test.local` | Manager in isolated Department B (fallback target) |
| `User_HR` | `hr` | `HR` | `hr.compliance@test.local` | Recipient for Level 3 HR breach |
| `User_Admin` | `admin` | `Operations` | `sysadmin@test.local` | Global fallback & administrative reviewer |

---

### Test Suite 1: Escalation Thresholds & Fallback Routing

#### TC-1.1: Level 1 Employee Reminder Trigger at 300s (5 Minutes)
* **Preconditions:**
  * `User_Emp_A` has an active shift in `public.attendance_records` (`status = 'working'`).
  * An active session exists in `public.idle_sessions` with `accumulated_idle_seconds = 305` and `channel_progress = '{"employee": 0, "team_lead": 0, "manager": 0, "hr": 0}'::jsonb`.
* **Exact Manual Steps:**
  1. Trigger the scheduler RPC:
     ```sql
     SELECT public.process_pending_idle_escalations(50);
     ```
  2. Log in to the frontend as `User_Emp_A` and open the Employee Dashboard (`/dashboard/employee`).
* **Expected DB Result:**
  * A single row is inserted into `public.system_alerts`:
    * `level = 1`
    * `escalation_channel = 'employee'`
    * `recipient_id = User_Emp_A.id`
    * `recipient_role = 'employee'`
    * `recipient_tier = 'primary'`
    * `status = 'active'`
  * `idle_sessions.channel_progress->>'employee'` is updated to `'1'`.
  * **Read-Only Verification Query:**
    ```sql
    SELECT id, level, escalation_channel, recipient_role, recipient_tier, status
    FROM public.system_alerts
    WHERE user_id = '<User_Emp_A_UUID>' AND level = 1;
    ```
* **Expected Frontend Result:**
  * An amber reminder banner appears on the Employee Dashboard: `"Level 1 Reminder (5m Inactive) - Continuous inactivity exceeding 5 minutes has been detected"`.
  * A clickable button `"Acknowledge Presence"` is visible on the banner.
* **Pass/Fail Criteria:**
  * **PASS:** Alert row created with level 1, channel progress set to 1, and Employee Dashboard renders interactive 5m reminder banner.
  * **FAIL:** Level 1 alert missing, duplicate alerts generated, or banner fails to render.

---

#### TC-1.2: Level 2 Team Lead Escalation at 600s (10 Minutes)
* **Preconditions:**
  * `User_Emp_A` has session with `accumulated_idle_seconds = 610` and `channel_progress->>'employee' = '1'`.
  * `User_TL_A` is active in `Engineering`.
* **Exact Manual Steps:**
  1. Trigger scheduler:
     ```sql
     SELECT public.process_pending_idle_escalations(50);
     ```
  2. Log in as `User_TL_A` and navigate to `/dashboard/team-lead`.
* **Expected DB Result:**
  * A new alert is inserted:
    * `level = 2`
    * `escalation_channel = 'team_lead'`
    * `recipient_id = User_TL_A.id`
    * `recipient_role = 'team_lead'`
    * `recipient_tier = 'primary'`
    * `status = 'active'`
  * `idle_sessions.channel_progress->>'team_lead'` is updated to `'1'`.
  * **Read-Only Verification Query:**
    ```sql
    SELECT id, level, escalation_channel, recipient_id, recipient_role, recipient_tier, status
    FROM public.system_alerts
    WHERE user_id = '<User_Emp_A_UUID>' AND level = 2;
    ```
* **Expected Frontend Result:**
  * "Squad Idle Alerts" metric card on Team Lead Dashboard displays `1 active Level 2 escalations` with an amber pulse indicator.
  * Escalation panel renders: `"[User_Emp_A] Level 2 (10m Idle)"` with `"Acknowledge"` and `"Resolve"` buttons.
* **Pass/Fail Criteria:**
  * **PASS:** Level 2 alert routed to department Team Lead with primary tier, and TL Dashboard displays `Level 2 (10m Idle)`.
  * **FAIL:** Alert assigned to wrong user or dashboard indicates 15m instead of 10m.

---

#### TC-1.3: Level 2 Fallback to Department Manager When No Team Lead Exists
* **Preconditions:**
  * `User_Emp_B` belongs to `Logistics`.
  * No profile with `role = 'team_lead'` and `department = 'Logistics'` exists.
  * `User_Mgr_B` is active in `Logistics`.
  * `User_Emp_B` idle session has `accumulated_idle_seconds = 610`.
* **Exact Manual Steps:**
  1. Trigger scheduler:
     ```sql
     SELECT public.process_pending_idle_escalations(50);
     ```
  2. Log in as `User_Mgr_B` and view `/dashboard/manager`.
* **Expected DB Result:**
  * Alert created with:
    * `level = 2`
    * `escalation_channel = 'team_lead'`
    * `recipient_id = User_Mgr_B.id`
    * `recipient_role = 'manager'`
    * `recipient_tier = 'manager_fallback'`
    * `status = 'active'`
  * **Read-Only Verification Query:**
    ```sql
    SELECT id, level, escalation_channel, recipient_id, recipient_role, recipient_tier, status
    FROM public.system_alerts
    WHERE user_id = '<User_Emp_B_UUID>' AND level = 2;
    ```
* **Expected Frontend Result:**
  * `User_Mgr_B` sees the Level 2 fallback alert in `/alerts` and Manager Dashboard banner.
  * Recipient details indicate `(manager_fallback)`.
* **Pass/Fail Criteria:**
  * **PASS:** System gracefully falls back to department manager with tier `manager_fallback`.
  * **FAIL:** Escalation fails, or alert is orphaned without an assigned recipient.

---

#### TC-1.4: Level 3 Independent Dual-Dispatch at 900s (15 Minutes)
* **Preconditions:**
  * `User_Emp_A` session has `accumulated_idle_seconds = 910` and `channel_progress = '{"employee": 1, "team_lead": 1, "manager": 0, "hr": 0}'::jsonb`.
  * `User_Mgr_A` active in `Engineering`, `User_HR` active in `HR`.
* **Exact Manual Steps:**
  1. Trigger scheduler:
     ```sql
     SELECT public.process_pending_idle_escalations(50);
     ```
  2. Log in as `User_Mgr_A` (`/dashboard/manager`) and `User_HR` (`/dashboard/hr`).
* **Expected DB Result:**
  * Exactly **TWO** independent Level 3 alerts are created:
    1. Alert 3A: `level = 3`, `escalation_channel = 'manager'`, `recipient_id = User_Mgr_A.id`, `recipient_role = 'manager'`, `recipient_tier = 'primary'`.
    2. Alert 3B: `level = 3`, `escalation_channel = 'hr'`, `recipient_id = User_HR.id`, `recipient_role = 'hr'`, `recipient_tier = 'primary'`.
  * `channel_progress` is updated to `'{"employee": 1, "team_lead": 1, "manager": 1, "hr": 1}'::jsonb`.
  * **Read-Only Verification Query:**
    ```sql
    SELECT id, level, escalation_channel, recipient_role, recipient_tier, status
    FROM public.system_alerts
    WHERE user_id = '<User_Emp_A_UUID>' AND level = 3;
    -- Must return exactly 2 rows
    ```
* **Expected Frontend Result:**
  * Manager Dashboard displays `"Manager Escalation Notice - Actionable Escalation"`.
  * HR Dashboard displays `"HR Policy Compliance Breach Notice - Level 3 Incident - Continuous inactivity exceeding 15 minutes has been logged"`.
  * `/alerts` shows both alerts with `Level 3 (15m)` badge.
* **Pass/Fail Criteria:**
  * **PASS:** Exactly two independent Level 3 alerts created (one Manager, one HR) and HR portal specifies 15m threshold.
  * **FAIL:** Only one alert created, channel progress omitted, or UI states 30m instead of 15m.

---

### Test Suite 2: Scheduler Engine & Duplicate Prevention

#### TC-2.1: Scheduler Idempotency & Re-Run Duplicate Prevention
* **Preconditions:**
  * Active sessions exist that have already completed all eligible escalations (`channel_progress = '{"employee": 1, "team_lead": 1, "manager": 1, "hr": 1}'::jsonb`).
* **Exact Manual Steps:**
  1. Execute scheduler once:
     ```sql
     SELECT public.process_pending_idle_escalations(50);
     ```
  2. Note the count of alerts in `public.system_alerts`.
  3. Execute scheduler a second time immediately:
     ```sql
     SELECT public.process_pending_idle_escalations(50);
     ```
  4. Execute scheduler a third time.
* **Expected DB Result:**
  * Return JSON on runs 2 and 3 reports `dispatched_count: 0`.
  * Total alert row count in `public.system_alerts` remains identical.
  * **Read-Only Verification Query:**
    ```sql
    SELECT idle_session_id, level, escalation_channel, recipient_id, count(*)
    FROM public.system_alerts
    WHERE status IN ('active', 'acknowledged')
    GROUP BY idle_session_id, level, escalation_channel, recipient_id
    HAVING count(*) > 1;
    -- MUST return 0 rows
    ```
* **Expected Frontend Result:**
  * Alert counts in Header, Sidebar, and AlertsPage remain stable without duplicate card entries.
* **Pass/Fail Criteria:**
  * **PASS:** Zero duplicate alerts created across repeated invocations; `HAVING count(*) > 1` returns 0 rows.
  * **FAIL:** Duplicate alerts generated for same session/channel/recipient.

---

#### TC-2.2: Manual Staging RPC Trigger via `admin_trigger_idle_escalation`
* **Preconditions:**
  * Logged in as `User_Admin` (profile role is `'admin'`, `is_active = true`).
* **Exact Manual Steps:**
  1. Call admin wrapper function via PostgREST / Supabase JS:
     ```javascript
     const { data, error } = await supabase.rpc('admin_trigger_idle_escalation', { p_batch_size: 25 });
     ```
  2. Repeat while logged in as `User_Emp_A` (non-admin).
* **Expected DB Result:**
  * Admin invocation returns `{"status": "completed", ...}`.
  * Non-admin invocation raises SQL exception `42501: Access Denied: Only active Administrators may manually trigger idle escalation.`
* **Expected Frontend Result:**
  * Admin UI confirms execution; non-admin receives permission denied notification.
* **Pass/Fail Criteria:**
  * **PASS:** Active Admin can trigger escalation batch; non-admin is strictly denied with 42501 error.
  * **FAIL:** Non-admin can invoke scheduler, or admin call fails with batch error.

---

### Test Suite 3: Recipients & Role Authorization Matrix

#### TC-3.1: Employee Authorization Boundary (Level 1 Acknowledge Only)
* **Preconditions:**
  * An active Level 1 alert assigned to `User_Emp_A`.
  * An active Level 2 alert assigned to `User_TL_A` for `User_Emp_A`'s session.
* **Exact Manual Steps:**
  1. As `User_Emp_A`, acknowledge own Level 1 alert:
     ```javascript
     await supabase.rpc('acknowledge_system_alert', {
       p_alert_id: '<Level_1_Alert_UUID>',
       p_action: 'acknowledge',
       p_reason: 'Confirming active at desk'
     });
     ```
  2. As `User_Emp_A`, attempt to resolve own Level 1 alert:
     ```javascript
     await supabase.rpc('acknowledge_system_alert', {
       p_alert_id: '<Level_1_Alert_UUID>',
       p_action: 'resolve',
       p_reason: 'Trying to self-resolve'
     });
     ```
  3. As `User_Emp_A`, attempt to acknowledge Level 2 alert:
     ```javascript
     await supabase.rpc('acknowledge_system_alert', {
       p_alert_id: '<Level_2_Alert_UUID>',
       p_action: 'acknowledge',
       p_reason: 'Trying to acknowledge supervisor alert'
     });
     ```
* **Expected DB Result:**
  * Step 1 succeeds: `system_alerts.status` transitions to `'acknowledged'`.
  * Step 2 fails with SQL error `42501`: `'Access Denied: Employees may only acknowledge Level 1 reminders addressed to themselves.'`
  * Step 3 fails with SQL error `42501`.
  * **Read-Only Verification Query:**
    ```sql
    SELECT id, status, acknowledged_at, resolved_at
    FROM public.system_alerts
    WHERE id = '<Level_1_Alert_UUID>';
    ```
* **Expected Frontend Result:**
  * Step 1 updates UI badge to "Acknowledged".
  * Steps 2 and 3 show error dialog in frontend with database 42501 message.
* **Pass/Fail Criteria:**
  * **PASS:** Employee can acknowledge Level 1 reminder, but cannot resolve it or touch Level 2 alerts.
  * **FAIL:** Employee successfully resolves any alert.

---

#### TC-3.2: Cross-Department Supervisor Denial
* **Preconditions:**
  * Level 2 alert exists for `User_Emp_A` (Department: `Engineering`).
  * `User_Mgr_B` (Department: `Logistics`) is logged in.
* **Exact Manual Steps:**
  1. As `User_Mgr_B`, call RPC to resolve `User_Emp_A`'s alert:
     ```javascript
     await supabase.rpc('acknowledge_system_alert', {
       p_alert_id: '<Engineering_Alert_UUID>',
       p_action: 'resolve',
       p_reason: 'Supervisor from other department'
     });
     ```
* **Expected DB Result:**
  * Transaction aborts with SQL exception `42501`:
    `'Access Denied: Managers cannot remediate alerts assigned to another recipient.'` (or cross-department mismatch).
  * Alert row in `public.system_alerts` remains unchanged.
* **Expected Frontend Result:**
  * Error notification appears: `"Failed to resolve alert: Access Denied"`.
* **Pass/Fail Criteria:**
  * **PASS:** Cross-department / unassigned supervisor is blocked with 42501 error.
  * **FAIL:** Supervisor remediates alert for subject outside assigned department.

---

#### TC-3.3: HR Officer Subject Protection (HR Cannot Remediate Admin/HR Alerts)
* **Preconditions:**
  * An alert is generated where subject profile `role` is `'admin'` or `'hr'`.
  * Logged in as `User_HR`.
* **Exact Manual Steps:**
  1. Call `acknowledge_system_alert` as `User_HR` against this alert:
     ```javascript
     await supabase.rpc('acknowledge_system_alert', {
       p_alert_id: '<Admin_Subject_Alert_UUID>',
       p_action: 'resolve',
       p_reason: 'HR investigating admin'
     });
     ```
* **Expected DB Result:**
  * Aborts with SQL exception `42501`:
    `'Access Denied: HR officers cannot acknowledge, dismiss, or resolve alerts for Admin or HR profiles.'`
* **Expected Frontend Result:**
  * Frontend modal displays error banner stating HR officers cannot remediate Admin/HR accounts.
* **Pass/Fail Criteria:**
  * **PASS:** Strict 42501 rejection when HR targets admin or HR accounts.
  * **FAIL:** HR officer resolves alert generated for an admin.

---

### Test Suite 4: Action Lifecycle & Justification Integrity

#### TC-4.1: Database-Enforced Justification Reason Validation ($\ge 5$ Characters)
* **Preconditions:**
  * Active alert assigned to `User_TL_A`.
* **Exact Manual Steps:**
  1. Attempt to resolve with 3-character reason (`"ok "`):
     ```javascript
     await supabase.rpc('acknowledge_system_alert', {
       p_alert_id: '<Alert_UUID>',
       p_action: 'resolve',
       p_reason: 'ok '
     });
     ```
  2. Attempt to resolve with spaces only (`"      "`):
     ```javascript
     await supabase.rpc('acknowledge_system_alert', {
       p_alert_id: '<Alert_UUID>',
       p_action: 'resolve',
       p_reason: '      '
     });
     ```
  3. Resolve with valid reason (`"Employee was attending team architecture review"`):
     ```javascript
     await supabase.rpc('acknowledge_system_alert', {
       p_alert_id: '<Alert_UUID>',
       p_action: 'resolve',
       p_reason: 'Employee was attending team architecture review'
     });
     ```
* **Expected DB Result:**
  * Steps 1 and 2 abort with SQL error `22023`:
    `'Justification reason (minimum 5 characters) is required.'`
  * Step 3 succeeds:
    * `system_alerts.status = 'resolved'`
    * `system_alerts.resolved_by = User_TL_A.id`
    * `system_alerts.resolution_reason = 'Employee was attending team architecture review'`
    * A row is inserted into `public.system_alert_remediations` with `action = 'resolve'`.
  * **Read-Only Verification Query:**
    ```sql
    SELECT alert_id, remediated_by, action, reason, previous_status, new_status
    FROM public.system_alert_remediations
    WHERE alert_id = '<Alert_UUID>';
    ```
* **Expected Frontend Result:**
  * In UI modal: Submit button is disabled when input length $< 5$. If bypassed via console, error banner renders `"Justification reason (minimum 5 characters) is required."`
  * Step 3 closes modal and updates card badge to "Resolved".
* **Pass/Fail Criteria:**
  * **PASS:** Both RPC and UI reject reasons $< 5$ characters; valid reason creates audit ledger entry.
  * **FAIL:** Reason $< 5$ characters accepted by database.

---

#### TC-4.2: Idempotent Duplicate Acknowledge
* **Preconditions:**
  * Alert is in `status = 'acknowledged'`.
* **Exact Manual Steps:**
  1. Call `acknowledge` action a second time with valid reason:
     ```javascript
     const res = await supabase.rpc('acknowledge_system_alert', {
       p_alert_id: '<Alert_UUID>',
       p_action: 'acknowledge',
       p_reason: 'Duplicate acknowledge call'
     });
     ```
* **Expected DB Result:**
  * Returns JSON: `{"success": true, "status": "already_acknowledged", "alert_id": "..."}`.
  * **NO second remediation row** is inserted into `public.system_alert_remediations`.
  * Alert `updated_at` timestamp is not corrupted.
  * **Read-Only Verification Query:**
    ```sql
    SELECT count(*)
    FROM public.system_alert_remediations
    WHERE alert_id = '<Alert_UUID>' AND action = 'acknowledge';
    -- MUST equal 1
    ```
* **Expected Frontend Result:**
  * UI handles response gracefully without error alert.
* **Pass/Fail Criteria:**
  * **PASS:** Returns `already_acknowledged` status; remediation row count remains exactly 1.
  * **FAIL:** Second remediation row inserted or RPC throws unhandled exception.

---

### Test Suite 5: Shift Break & Clock-Out Synchronization

#### TC-5.1: Break Transition Preserves Open Alerts & Appends Metadata
* **Preconditions:**
  * `User_Emp_A` has an active shift (`attendance_records.status = 'working'`).
  * An active Level 1 alert and an active Level 2 alert exist for this session.
* **Exact Manual Steps:**
  1. `User_Emp_A` takes a break via attendance portal (`manage_attendance('start_break')`):
     ```sql
     -- Trigger attendance break transition
     SELECT public.manage_attendance('start_break');
     ```
  2. Inspect database tables `idle_sessions`, `system_alerts`, and `system_alert_remediations`.
  3. Open frontend `/alerts` and `/activity`.
* **Expected DB Result:**
  * `idle_sessions.status` transitions to `'closed'`.
  * `system_alerts.status` **REMAINS `'active'`** (or `'acknowledged'`). **NOT RESOLVED.**
  * `system_alerts.metadata` contains:
    * `monitoring_stopped_reason: "auto_attendance_break"`
    * `monitoring_stopped_detail: "Monitoring suspended: employee initiated scheduled break"`
    * `monitoring_stopped_at: <timestamptz>`
  * **ZERO rows** inserted into `public.system_alert_remediations`.
  * **Read-Only Verification Query:**
    ```sql
    SELECT sa.id, sa.status, sa.metadata->>'monitoring_stopped_reason' AS stop_reason
    FROM public.system_alerts sa
    WHERE sa.user_id = '<User_Emp_A_UUID>';
    
    -- Verify no false remediation entries were created
    SELECT count(*) 
    FROM public.system_alert_remediations 
    WHERE alert_id IN (SELECT id FROM public.system_alerts WHERE user_id = '<User_Emp_A_UUID>');
    ```
* **Expected Frontend Result:**
  * Alerts remain listed as Active/Acknowledged in AlertsPage and Team Lead Dashboard.
  * **NO text** saying "Auto-Resolved: Attendance Break" appears in ActivityFeed or AlertsPage.
* **Pass/Fail Criteria:**
  * **PASS:** Alerts remain open, metadata annotated, zero remediation rows written, zero "auto-resolved" UI claims.
  * **FAIL:** Alerts transition to 'resolved' automatically, or false remediation row inserted.

---

#### TC-5.2: Shift Clock-Out Preserves Open Alerts
* **Preconditions:**
  * `User_Emp_A` has open alerts.
* **Exact Manual Steps:**
  1. `User_Emp_A` clocks out (`manage_attendance('clock_out')`).
  2. Inspect database and frontend.
* **Expected DB Result:**
  * `idle_sessions.status` transitions to `'closed'`.
  * `system_alerts.status` remains `'active'` / `'acknowledged'`.
  * `system_alerts.metadata` records `monitoring_stopped_reason: "auto_attendance_shift_end"`.
  * No remediation records created.
* **Expected Frontend Result:**
  * Alert remains actionable by supervisor for next shift audit.
* **Pass/Fail Criteria:**
  * **PASS:** Shift completion does not clear unexcused idle alerts.
  * **FAIL:** Alerts vanish or automatically mark as resolved upon shift conclusion.

---

### Test Suite 6: Realtime UI Synchronization & Lifecycle

#### TC-6.1: End-to-End Realtime Propagation
* **Preconditions:**
  * Two browser windows side-by-side:
    * Window 1: `User_TL_A` on `/dashboard/team-lead` and `/alerts`.
    * Window 2: Admin SQL console.
* **Exact Manual Steps:**
  1. In SQL console, trigger an escalation that assigns a Level 2 alert to `User_TL_A`.
  2. Observe Window 1 without manual page refresh.
  3. In Window 1, click `"Acknowledge"`.
* **Expected Frontend Result:**
  * Within 1–2 seconds of SQL insert:
    * Header Bell icon displays animated amber pulse badge.
    * Sidebar `"Squad Alerts"` badge increments by 1.
    * Team Lead Dashboard "Squad Idle Alerts" card increments.
    * AlertsPage prepends the new alert card dynamically.
  * Clicking "Acknowledge" updates card status badge to "Acknowledged" and removes ping pulse.
* **Pass/Fail Criteria:**
  * **PASS:** All UI indicators update in real time via Supabase channel without page reload.
  * **FAIL:** Page requires manual reload to reflect new alert or state change.

---

#### TC-6.2: Component Unmount Channel Cleanup (Zero Memory Leaks)
* **Preconditions:**
  * Browser DevTools Console open.
* **Exact Manual Steps:**
  1. Navigate rapidly between `/dashboard/employee`, `/dashboard/team-lead`, `/alerts`, `/profile`, `/attendance` 10 times.
  2. Check active Supabase websocket subscriptions via console:
     ```javascript
     console.log(supabase.getChannels().map(c => ({ name: c.topic, state: c.state })));
     ```
* **Expected Result:**
  * Only currently mounted page channels remain active (`JOINED`).
  * Unmounted channels are removed cleanly (`CLOSED` / unmapped).
* **Pass/Fail Criteria:**
  * **PASS:** No lingering duplicate channel subscriptions; memory stable.
  * **FAIL:** Channel count grows continuously on each navigation.

---

### Test Suite 7: Python Windows Agent Heartbeat & Telemetry

#### TC-7.1: Continuous 30s Heartbeat Progression
* **Preconditions:**
  * Python desktop monitor agent running on Windows workstation with active shift.
* **Exact Manual Steps:**
  1. Leave workstation untouched for 6 minutes (360 seconds).
  2. Observe telemetry logs from Python agent.
  3. Inspect `idle_sessions` table every 60 seconds.
* **Expected DB Result:**
  * Agent posts heartbeat every 30s with increasing `os_idle_seconds`.
  * `accumulated_idle_seconds` increments in bounded intervals ($\le 35$s per heartbeat).
  * `connectivity_state = 'online'`, `last_heartbeat_at` is updated.
  * **Read-Only Verification Query:**
    ```sql
    SELECT id, status, accumulated_idle_seconds, last_reported_os_idle_seconds, last_heartbeat_at
    FROM public.idle_sessions
    WHERE user_id = '<User_Emp_A_UUID>' AND status = 'active';
    ```
* **Pass/Fail Criteria:**
  * **PASS:** Continuous progression accurately recorded; Level 1 threshold reached at 300s.
  * **FAIL:** Telemetry drops, or counter credits full 300s in single jump.

---

#### TC-7.2: Counter Regression Protection (User Resumes Activity)
* **Preconditions:**
  * Workstation was idle for 4 minutes (`accumulated_idle_seconds = 240`).
* **Exact Manual Steps:**
  1. Move mouse and type keys on workstation (`p_os_idle_seconds` drops from 240 to 2).
  2. Agent sends next 30s heartbeat.
  3. Inspect `idle_sessions`.
* **Expected DB Result:**
  * Previous idle session is closed (`status = 'closed'`, `idle_end` recorded).
  * Existing open alerts are **NOT resolved**.
  * A new idle session is created with `accumulated_idle_seconds = 0` as fresh baseline.
* **Pass/Fail Criteria:**
  * **PASS:** Counter regression handled safely; no false alert resolution.
  * **FAIL:** Accumulated idle continues counting up despite user return.

---

#### TC-7.3: Agent Offline & Stale Freezing
* **Preconditions:**
  * Session is active with `accumulated_idle_seconds = 200`.
* **Exact Manual Steps:**
  1. Kill Python desktop agent process or disconnect network on workstation.
  2. Wait 200 seconds ($> 180$s stale timeout).
  3. Run scheduler RPC: `SELECT public.process_pending_idle_escalations(50);`.
* **Expected DB Result:**
  * Session status transitions from `'active'` to `'stale'`.
  * Session is **frozen**: no further alerts are generated while stale.
  * **Read-Only Verification Query:**
    ```sql
    SELECT id, status, last_heartbeat_at
    FROM public.idle_sessions
    WHERE user_id = '<User_Emp_A_UUID>';
    -- status MUST be 'stale'
    ```
* **Pass/Fail Criteria:**
  * **PASS:** Silent session transitions to `stale` and stops escalating.
  * **FAIL:** Session escalates to Level 2 or 3 while agent is offline.

---

### Test Suite 8: Row-Level Security (RLS) Isolation

#### TC-8.1: Direct Table Query Isolation per Role
* **Preconditions:**
  * Populated `system_alerts` and `system_alert_remediations` tables across Engineering and Logistics.
* **Exact Manual Steps:**
  1. Execute `SELECT * FROM public.system_alerts` as:
     - Anonymous (unauthenticated)
     - `User_Emp_A` (Employee)
     - `User_TL_A` (Team Lead)
     - `User_HR` (HR)
* **Expected DB Result:**
  * **Anonymous:** Returns 0 rows (denied).
  * **Employee (`User_Emp_A`):** Returns ONLY alerts where `recipient_id = User_Emp_A.id` OR `user_id = User_Emp_A.id`.
  * **Team Lead (`User_TL_A`):** Returns assigned alerts and department alerts for `Engineering`. ZERO rows from `Logistics`.
  * **HR (`User_HR`):** Returns all fleet alerts.
  * **Read-Only Verification Query (via Supabase Client as Authenticated Role):**
    ```javascript
    const { data, error } = await supabase.from('system_alerts').select('id, user_id, recipient_id');
    ```
* **Pass/Fail Criteria:**
  * **PASS:** Strict multi-tenant department and user boundaries enforced by PostgreSQL RLS.
  * **FAIL:** Employee sees another employee's alerts, or Team Lead sees another department's alerts.

---

## 3. Staging Sign-Off Criteria Checklist

Before final deployment to production, the staging test lead must check all items:

- [ ] **L1, L2, L3 Threshold Timing**: Confirmed at exactly 5m (300s), 10m (600s), and 15m (900s).
- [ ] **Fallback Routing**: Confirmed Level 2 routes to Manager when no Team Lead exists in department.
- [ ] **Scheduler Deduplication**: Confirmed running scheduler multiple times generates zero duplicate alerts.
- [ ] **Reason Length Validation**: Confirmed RPC rejects reasons $< 5$ characters with error `22023`.
- [ ] **Idempotent Acknowledge**: Confirmed second acknowledge returns `already_acknowledged`.
- [ ] **Alert Preservation on Break/Clockout**: Confirmed shift transitions do not auto-resolve alerts or insert false remediation records.
- [ ] **Realtime Header & Sidebar Badges**: Confirmed dynamic live updates across all role dashboards.
- [ ] **Agent Heartbeat Regression**: Confirmed mouse movement closes session and resets counter safely.
- [ ] **Agent Offline Freezing**: Confirmed silence $> 180$s marks session stale and halts escalation.
- [ ] **RLS Security**: Confirmed unauthenticated and cross-department queries strictly isolated.
