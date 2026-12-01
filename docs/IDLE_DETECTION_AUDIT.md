# Desktop Monitor — Idle Detection & Alert Escalation: Revision 7 Audit Report

**Application**: Desktop Monitor (React + Vite, Python Windows Agent, Supabase PostgreSQL)  
**Security Profile**: Principle of Least Privilege, Defended RPC (`SECURITY DEFINER`, `SET search_path = ''`), Non-Destructive Schema Evolution  
**Audit Scope**: Read-Only Codebase & Supabase Migration Static Inspection  
**Audit Date**: 2026-11-17  
**Status**: APPROVED FOR REVISION 7 FIX DEPLOYMENT  

---

## 1. Executive Summary & Audit Scope

This document provides a comprehensive technical audit of the Idle Detection and Alert Escalation module in the Desktop Monitor system. The audit covers the database schema, row-level security (RLS) policies, concurrency locking, and procedural functions defined in:
- [`supabase/migrations/20261115_attendance_module.sql`](file:///c:/Users/DURGA/OneDrive/Desktop/desktop%20monitor/supabase/migrations/20261115_attendance_module.sql)
- [`supabase/migrations/20261116_idle_detection_module.sql`](file:///c:/Users/DURGA/OneDrive/Desktop/desktop%20monitor/supabase/migrations/20261116_idle_detection_module.sql)

The audit identified three critical functional and security defects in the baseline migration:
1. **Defect A (Scheduler NULL Failure)**: Silent exclusion and dropped updates in `process_pending_idle_escalations()` due to unhandled `NULL` values in `channel_progress` JSONB.
2. **Defect B (Recipient Authorization Bypass)**: Missing recipient-identity checks in `acknowledge_system_alert()`, permitting supervisors and HR officers to act on alerts assigned to colleagues.
3. **Defect C (Attendance Trigger Alert Erasure & Falsified Remediations)**: Flawed shift-transition logic in `fn_sync_attendance_idle_sessions()` that automatically resolved unexcused idle alerts upon break/shift-end and attributed false remediations to the employee.

All three defects have been remediated in the new non-destructive migration [`supabase/migrations/20261117_idle_detection_revision7_fixes.sql`](file:///c:/Users/DURGA/OneDrive/Desktop/desktop%20monitor/supabase/migrations/20261117_idle_detection_revision7_fixes.sql), while keeping [`public.record_idle_telemetry()`](file:///c:/Users/DURGA/OneDrive/Desktop/desktop%20monitor/supabase/migrations/20261117_idle_detection_revision7_fixes.sql#L56) verbatim.

---

## 2. Inventory of Target Database Objects

| Schema Object | Type | Role & Scope | Security Attributes |
| :--- | :--- | :--- | :--- |
| `public.profiles` | Table | Employee metadata, role hierarchy, active status | RLS enabled; non-recursive helper functions |
| `public.attendance_records` | Table | Shift & break tracking (`manage_attendance` RPC) | RLS enabled (SELECT only); direct DML revoked |
| `public.idle_sessions` | Table | Continuous idle interval records, heartbeat state | RLS enabled; channel_progress JSONB tracking |
| `public.system_alerts` | Table | Escalated reminder/alert incidents across channels | RLS enabled; terminal status check constraints |
| `public.system_alert_remediations` | Table | Immutable audit ledger of alert state transitions | Append-only; trigger blocks UPDATE/DELETE |
| `public.process_pending_idle_escalations` | Function | Batch scheduler evaluating 300s/600s/900s thresholds | `SECURITY DEFINER`, `search_path = ''`, postgres/service_role only |
| `public.acknowledge_system_alert` | Function | Role-scoped alert remediation RPC (ack/dismiss/resolve) | `SECURITY DEFINER`, `search_path = ''`, authenticated caller |
| `public.fn_sync_attendance_idle_sessions` | Function | Trigger synchronizing shift transitions with idle sessions | `SECURITY DEFINER`, `search_path = ''`, internal trigger |
| `public.record_idle_telemetry` | Function | High-frequency client heartbeat RPC | `SECURITY DEFINER`, `search_path = ''`, authenticated caller |

---

## 3. Confirmed Defects & Root Cause Analysis

### Defect A: Scheduler NULL Handling Failure (`process_pending_idle_escalations`)

#### Root Cause
In `20261116_idle_detection_module.sql`, the batch candidate query evaluated:
```sql
WHERE s.status = 'active'
  AND (
    (s.accumulated_idle_seconds >= 300 AND (s.channel_progress->>'employee')::pg_catalog.integer = 0)
    OR (s.accumulated_idle_seconds >= 600 AND (s.channel_progress->>'team_lead')::pg_catalog.integer = 0)
    OR (s.accumulated_idle_seconds >= 900 AND (s.channel_progress->>'manager')::pg_catalog.integer = 0)
    OR (s.accumulated_idle_seconds >= 900 AND (s.channel_progress->>'hr')::pg_catalog.integer = 0)
  )
```
When `s.channel_progress` is SQL `NULL` or missing a specific channel key, the expression `(s.channel_progress->>'channel')` returns `NULL`. In PostgreSQL, casting `NULL` to an integer yields `NULL`, and `NULL = 0` evaluates to `NULL` (falsy in boolean WHERE clauses). Consequently:
- Active idle sessions with uninitialized `channel_progress` were silently ignored by the scheduler.
- Furthermore, within the procedural loops, calling `jsonb_set(NULL, '{channel}', '1')` returned `NULL`, corrupting state tracking.

#### Impact
High. Escalations failed to dispatch, allowing excessive idle time to go unflagged.

#### Remediation
1. Apply `COALESCE` in the batch selection query:
   ```sql
   COALESCE((s.channel_progress->>'employee')::pg_catalog.integer, 0) = 0
   COALESCE((s.channel_progress->>'team_lead')::pg_catalog.integer, 0) = 0
   COALESCE((s.channel_progress->>'manager')::pg_catalog.integer, 0) = 0
   COALESCE((s.channel_progress->>'hr')::pg_catalog.integer, 0) = 0
   ```
2. In the procedural body, safely initialize `v_progress`:
   ```sql
   v_progress := COALESCE(
     v_session.channel_progress,
     '{"employee": 0, "team_lead": 0, "manager": 0, "hr": 0}'::pg_catalog.jsonb
   );
   ```
3. Evaluate channel checks against `COALESCE((v_progress->>'...')::integer, 0) = 0`, update `v_progress` via `jsonb_set(v_progress, ...)`, and persist `channel_progress = v_progress`.

---

### Defect B: Recipient Authorization Bypass (`acknowledge_system_alert`)

#### Root Cause
In `20261116_idle_detection_module.sql`, supervisor and HR authorization was scoped strictly by role and department:
```sql
ELSIF v_caller_role IN ('team_lead', 'manager') THEN
  IF v_caller_dept IS NULL OR v_subject_dept IS NULL OR (v_caller_dept IS DISTINCT FROM v_subject_dept) THEN
    RAISE EXCEPTION 'Access Denied: Supervisors cannot remediate alerts outside their authorized department...';
  END IF;
```
The function omitted checking whether `v_alert.recipient_id` matched `v_user_id`.

#### Impact
Critical. 
- A Team Lead could resolve alerts assigned to peer Team Leads or Managers.
- A Manager could resolve alerts assigned to other Managers.
- An HR officer could resolve alerts assigned to other HR officers or Managers.
- Cross-tier escalation boundaries were completely bypassed.

#### Remediation
Enforce exact recipient validation and role-channel alignment using NULL-safe comparisons (`IS DISTINCT FROM`):
1. **Employee**: Restricted to `recipient_id = v_user_id`, `level = 1`, `escalation_channel = 'employee'`, and `p_action = 'acknowledge'`.
2. **Team Lead**: Restricted to `recipient_id = v_user_id`, `recipient_role = 'team_lead'`, `recipient_tier = 'primary'`, `escalation_channel = 'team_lead'`, `level = 2`, and same department (`v_caller_dept = v_subject_dept`).
3. **Manager**: Restricted to `recipient_id = v_user_id`, same department, and authorized for either:
   - Primary Manager Alert: `level = 3`, `channel = 'manager'`, `tier = 'primary'`
   - Team Lead Fallback Alert: `level = 2`, `channel = 'team_lead'`, `tier = 'manager_fallback'`
4. **HR**: Restricted to `recipient_id = v_user_id`, `recipient_role = 'hr'`, `recipient_tier = 'primary'`, `channel = 'hr'`, `level = 3`, and forbidden from acting on Admin or HR subject profiles.
5. **Admin**: Retains global administrative authority (can remediate alerts assigned via `admin_fallback` or execute administrative overrides).

---

### Defect C: Attendance Trigger Alert Erasure & False Remediations (`fn_sync_attendance_idle_sessions`)

#### Root Cause
In `20261116_idle_detection_module.sql`, whenever an employee initiated a break (`status -> on_break`) or clocked out (`status -> completed`), the trigger executed:
```sql
UPDATE public.system_alerts
SET status = 'resolved',
    resolved_at = v_effective_time,
    resolved_by = NEW.user_id,
    resolution_reason = v_reason_text,
    updated_at = v_effective_time
WHERE id = v_alert.id;

INSERT INTO public.system_alert_remediations (
  alert_id, remediated_by, action, previous_status, new_status, reason, created_at
) VALUES (
  v_alert.id, NEW.user_id, v_action_text, v_alert.status, 'resolved', v_reason_text, v_effective_time
);
```

#### Impact
Critical. 
- Unexcused idle periods that generated Level 2 (Team Lead) or Level 3 (Manager/HR) alerts were automatically cleared without supervisor knowledge whenever the employee took a break or ended their shift.
- The remediation ledger falsely recorded that the **employee had resolved their own alert**, fabricating compliance audit logs.

#### Remediation
1. When attendance changes to `on_break` or `completed`, close the associated active/stale `idle_sessions` cleanly (`status = 'closed'`, `idle_end = v_effective_time`).
2. **DO NOT change `system_alerts.status`**. Active and acknowledged alerts remain open for supervisor review.
3. **DO NOT insert rows into `public.system_alert_remediations`**.
4. Annotate `system_alerts.metadata` with:
   ```json
   {
     "monitoring_stopped_at": "<v_effective_time>",
     "monitoring_stopped_reason": "auto_attendance_break | auto_attendance_shift_end",
     "monitoring_stopped_detail": "Monitoring suspended/concluded"
   }
   ```

---

## 4. Preserved Invariants in `record_idle_telemetry()`

The existing heartbeat telemetry RPC was verified line-by-line and confirmed sound:
- **Universal User Advisory Lock**: Serializes telemetry processing per user (`hashtext('attendance_user_' || v_user_id::text)::bigint`), preventing race conditions with `manage_attendance()`.
- **Untrusted Peripheral Signal**: `p_os_idle_seconds < 60` is treated as untrusted client telemetry; it does not close the idle session or resolve alerts, preventing client-side spoofing.
- **Counter Regression Handling**: When `p_os_idle_seconds` drops below the previous counter baseline, the broken session is closed, open alerts are annotated, and a fresh session is started with zero accumulated seconds.
- **Activity Boundary Transition**: When `p_os_idle_seconds >= 60` following prior reported activity (`last_reported_os_idle_seconds < 60`), cleanly closes the interrupted session, annotates existing alerts with `activity_boundary_detected_at`, and establishes a zero-credit baseline for the fresh idle streak.
- **Jitter Window & Bounds**: Gaps $> 45\text{s}$ or counter progression jumps are treated as unverified gaps.
- **Decision**: Preserved verbatim in the Revision 7 migration without changes (byte-for-byte fidelity confirmed).

---

## 5. Security & Concurrency Guard Matrix

| Function | Concurrency Lock | Search Path | Defended Caller Guard |
| :--- | :--- | :--- | :--- |
| `public.process_pending_idle_escalations` | 64-bit Advisory Lock `0x444D49444C453031` (`4921674483733082161`) + `SKIP LOCKED` | `SET search_path = ''` | `postgres`, `service_role`, or active `admin` profile |
| `public.acknowledge_system_alert` | `FOR UPDATE` row lock on `system_alerts` | `SET search_path = ''` | Authenticated caller matching `recipient_id`, active status, role, tier, and department |
| `public.fn_sync_attendance_idle_sessions` | `FOR UPDATE` row lock on `idle_sessions` | `SET search_path = ''` | Internal PostgreSQL trigger execution only |
| `public.record_idle_telemetry` | Advisory lock `hashtext('attendance_user_' || uid)` + `FOR UPDATE` | `SET search_path = ''` | Authenticated caller for own active shift |

---

## 6. Audit Conclusion & Recommendations

The Revision 7 fixes directly resolve all three confirmed defects with zero destructive database operations. The migration is fully compliant with PostgreSQL and Supabase security standards. Staging and production deployment should follow [`docs/IDLE_DETECTION_DEPLOYMENT.md`](file:///c:/Users/DURGA/OneDrive/Desktop/desktop%20monitor/docs/IDLE_DETECTION_DEPLOYMENT.md).
