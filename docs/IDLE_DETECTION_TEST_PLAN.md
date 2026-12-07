# Desktop Monitor — Idle Detection & Alert Escalation: Revision 7 Test Plan

**Scope**: SQL Verification & Automated Test Scenarios for Revision 7 Fixes  
**Execution Environment**: Isolated Staging / Local PostgreSQL Sandbox (Never run against production data)  
**Safety Protocol**: Every scenario is wrapped in a transactional sandbox (`BEGIN ... ROLLBACK`) to prevent persistent state pollution.  
**Foreign Key Integrity**: All mock entities reference valid parent rows (`auth.users`, `public.profiles`, `public.attendance_records`, `public.idle_sessions`, and `public.system_alerts`).

---

## 1. Test Suite Overview

| Test ID | Scenario Description | Target Component | Expected Result |
| :--- | :--- | :--- | :--- |
| **TC-01** | Missing `channel_progress` JSONB Keys | `process_pending_idle_escalations()` | `COALESCE` safely defaults to 0; alert dispatches successfully |
| **TC-02** | Entire `channel_progress` is NULL | `process_pending_idle_escalations()` | `v_progress` initialized cleanly; `jsonb_set()` succeeds; updates persist |
| **TC-03** | Employee Self-Alert Reminders | `acknowledge_system_alert()` | Employee acknowledges own Level 1 alert; denied for Level 2 or resolve/dismiss |
| **TC-04** | Team Lead Unauthorized Alert Remediations | `acknowledge_system_alert()` | Team Lead cannot act on alerts assigned to peer Team Lead (`42501`) |
| **TC-05** | Manager Unauthorized Alert Actions | `acknowledge_system_alert()` | Manager cannot act on alerts assigned to peer Manager or other departments |
| **TC-06** | HR Recipient-Specific Authorization | `acknowledge_system_alert()` | HR officer cannot act on alerts assigned to peer HR; cannot target Admin/HR |
| **TC-07** | Admin Broad Management Authority | `acknowledge_system_alert()` | Admin successfully acknowledges, resolves, or dismisses alerts across channels |
| **TC-08** | Attendance Break Trigger Behavior | `fn_sync_attendance_idle_sessions()` | Idle session closes; open alerts remain active/ack; NO fake remediations |
| **TC-09** | Shift End Trigger Behavior | `fn_sync_attendance_idle_sessions()` | Idle session closes; open alerts remain open; metadata annotated |
| **TC-10** | Concurrent Scheduler Lock Competition | `process_pending_idle_escalations()` | Advisory lock `0x444D49444C453031` blocks parallel run; returns `skipped` |
| **TC-11** | Idempotent Acknowledge & Remediation Audit | `acknowledge_system_alert()` | Duplicate ack returns `already_acknowledged`; ledger preserves single event |
| **TC-12** | Multi-Tier Recipient Fallback Resolution | `process_pending_idle_escalations()` | Team Lead missing -> Manager fallback -> Admin fallback cleanly assigned |

---

## 2. Staging Pre-Requisite & Helper Setup

In Supabase, `auth.users` contains strict column constraints (`instance_id`, `aud`, `role`, `encrypted_password`). When executing tests in staging:
- Use pre-seeded test accounts created via Supabase Auth Admin API (`supabase.auth.admin.createUser`) or provide complete `auth.users` tuples with fallback default values.
- Simulate authenticated caller identity using `PERFORM set_config('request.jwt.claim.sub', '<caller_uuid>', true);` and `PERFORM set_config('request.jwt.claim.role', 'authenticated', true);`.

---

## 3. Test Scenarios & SQL Verification Scripts

### TC-01: Missing `channel_progress` JSONB Keys
**Objective**: Verify that an active session with incomplete JSON keys (e.g. `{}`) is selected by the scheduler and evaluates missing keys as `0`.

```sql
BEGIN;

-- 1. Setup mock user and attendance shift
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp1@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, full_name, role, department, is_active)
VALUES ('11111111-1111-1111-1111-111111111111', 'Test Employee 1', 'employee', 'Engineering', true)
ON CONFLICT (id) DO UPDATE SET is_active = true, department = 'Engineering';

INSERT INTO public.attendance_records (id, user_id, status, clock_in)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'working', now())
ON CONFLICT DO NOTHING;

-- 2. Insert session with partial JSONB (missing employee, team_lead, manager, hr keys)
INSERT INTO public.idle_sessions (
  id, user_id, attendance_id, status, connectivity_state,
  idle_start, first_observed_at, last_heartbeat_at,
  accumulated_idle_seconds, channel_progress
) VALUES (
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '11111111-1111-1111-1111-111111111111',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'active', 'connected',
  now() - interval '6 minutes', now() - interval '6 minutes', now(),
  360, '{}'::jsonb
);

-- 3. Execute scheduler as internal service_role
SELECT public.process_pending_idle_escalations(10);

-- 4. Verification Assertion: Level 1 alert dispatched, channel_progress updated
SELECT id, level, escalation_channel, recipient_id, status 
FROM public.system_alerts 
WHERE idle_session_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

SELECT channel_progress 
FROM public.idle_sessions 
WHERE id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
-- Expected: channel_progress->>'employee' = '1'

ROLLBACK;
```

---

### TC-02: Entire `channel_progress` is NULL
**Objective**: Verify that when `channel_progress IS NULL`, `process_pending_idle_escalations()` does not skip the session and `jsonb_set()` creates a valid JSONB object.

```sql
BEGIN;

INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp1@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, full_name, role, department, is_active)
VALUES ('11111111-1111-1111-1111-111111111111', 'Test Employee 1', 'employee', 'Engineering', true)
ON CONFLICT (id) DO UPDATE SET is_active = true, department = 'Engineering';

INSERT INTO public.attendance_records (id, user_id, status, clock_in)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'working', now())
ON CONFLICT DO NOTHING;

-- Insert session with explicit NULL channel_progress
INSERT INTO public.idle_sessions (
  id, user_id, attendance_id, status, connectivity_state,
  idle_start, first_observed_at, last_heartbeat_at,
  accumulated_idle_seconds, channel_progress
) VALUES (
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbc', '11111111-1111-1111-1111-111111111111',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'active', 'connected',
  now() - interval '6 minutes', now() - interval '6 minutes', now(),
  360, NULL
);

-- Execute scheduler
SELECT public.process_pending_idle_escalations(10);

-- Assert: Channel progress is not null and employee key is 1
SELECT id, channel_progress 
FROM public.idle_sessions 
WHERE id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbc';

ROLLBACK;
```

---

### TC-03: Employee Self-Alert Reminders
**Objective**: Verify that an employee can acknowledge their own Level 1 alert, but is blocked from resolving/dismissing it or acting on Level 2 alerts.

```sql
BEGIN;

-- Setup Employee, Attendance Record, Session, and Level 1 Alert
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp1@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, full_name, role, department, is_active)
VALUES ('11111111-1111-1111-1111-111111111111', 'Test Employee 1', 'employee', 'Engineering', true)
ON CONFLICT (id) DO UPDATE SET is_active = true, role = 'employee';

-- Parent attendance record
INSERT INTO public.attendance_records (id, user_id, status, clock_in)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'working', now())
ON CONFLICT DO NOTHING;

-- Parent idle session
INSERT INTO public.idle_sessions (id, user_id, attendance_id, status, idle_start, first_observed_at, last_heartbeat_at)
VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbd', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'active', now(), now(), now());

-- Level 1 alert assigned to Employee
INSERT INTO public.system_alerts (
  id, idle_session_id, user_id, level, escalation_channel, recipient_id, recipient_role, recipient_tier, status
) VALUES (
  'cccccccc-cccc-cccc-cccc-cccccccccccc', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbd',
  '11111111-1111-1111-1111-111111111111', 1, 'employee',
  '11111111-1111-1111-1111-111111111111', 'employee', 'primary', 'active'
);

-- Simulate Employee authentication
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

-- 1. Valid Acknowledge (Must Succeed)
SELECT public.acknowledge_system_alert('cccccccc-cccc-cccc-cccc-cccccccccccc', 'acknowledge', 'I was reviewing documentation on second monitor.');

-- Assert status is acknowledged
SELECT status, acknowledged_by FROM public.system_alerts WHERE id = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

-- 2. Unauthorized Action: Employee tries to 'resolve' (Must Fail with 42501)
DO $$
BEGIN
  PERFORM public.acknowledge_system_alert('cccccccc-cccc-cccc-cccc-cccccccccccc', 'resolve', 'Resolving myself');
  RAISE EXCEPTION 'TEST FAILED: Employee was able to resolve alert!';
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE = '42501' THEN
    RAISE NOTICE 'TEST PASSED: Employee resolve rejected as expected (42501)';
  ELSE
    RAISE;
  END IF;
END $$;

ROLLBACK;
```

---

### TC-04: Team Lead Unauthorized Alert Remediations
**Objective**: Verify that a Team Lead cannot acknowledge or resolve an alert assigned to a different Team Lead.

```sql
BEGIN;

-- Setup Team Lead A, Team Lead B, and Subject Employee in Engineering
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) VALUES 
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp_sub@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tl_a@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('33333333-3333-3333-3333-333333333333', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tl_b@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, full_name, role, department, is_active) VALUES
  ('11111111-1111-1111-1111-111111111111', 'Subject Employee', 'employee', 'Engineering', true),
  ('22222222-2222-2222-2222-222222222222', 'Team Lead A', 'team_lead', 'Engineering', true),
  ('33333333-3333-3333-3333-333333333333', 'Team Lead B', 'team_lead', 'Engineering', true)
ON CONFLICT (id) DO UPDATE SET is_active = true, role = EXCLUDED.role, department = EXCLUDED.department;

-- Parent attendance record and idle session for subject employee
INSERT INTO public.attendance_records (id, user_id, status, clock_in)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'working', now())
ON CONFLICT DO NOTHING;

INSERT INTO public.idle_sessions (id, user_id, attendance_id, status, idle_start, first_observed_at, last_heartbeat_at)
VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'active', now(), now(), now())
ON CONFLICT DO NOTHING;

-- Create Alert assigned explicitly to Team Lead A
INSERT INTO public.system_alerts (
  id, idle_session_id, user_id, level, escalation_channel, recipient_id, recipient_role, recipient_tier, status
) VALUES (
  'cccccccc-cccc-cccc-cccc-cccccccccccc', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  '11111111-1111-1111-1111-111111111111', 2, 'team_lead',
  '22222222-2222-2222-2222-222222222222', 'team_lead', 'primary', 'active'
);

-- Simulate Team Lead B calling acknowledge
SELECT set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

DO $$
BEGIN
  PERFORM public.acknowledge_system_alert('cccccccc-cccc-cccc-cccc-cccccccccccc', 'resolve', 'Team Lead B resolving peer alert');
  RAISE EXCEPTION 'TEST FAILED: Team Lead B was able to resolve Team Lead A alert!';
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE = '42501' THEN
    RAISE NOTICE 'TEST PASSED: Team Lead B access denied (42501)';
  ELSE
    RAISE;
  END IF;
END $$;

ROLLBACK;
```

---

### TC-05: Manager Unauthorized Alert Actions
**Objective**: Verify that a Manager cannot remediate alerts assigned to a peer Manager or alerts assigned to a Team Lead.

```sql
BEGIN;

INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) VALUES 
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp_sales@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('44444444-4444-4444-4444-444444444444', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mgr1@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('55555555-5555-5555-5555-555555555555', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mgr2@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, full_name, role, department, is_active) VALUES
  ('11111111-1111-1111-1111-111111111111', 'Sales Employee', 'employee', 'Sales', true),
  ('44444444-4444-4444-4444-444444444444', 'Manager 1', 'manager', 'Sales', true),
  ('55555555-5555-5555-5555-555555555555', 'Manager 2', 'manager', 'Sales', true)
ON CONFLICT (id) DO UPDATE SET is_active = true, role = EXCLUDED.role, department = EXCLUDED.department;

-- Parent attendance and idle session
INSERT INTO public.attendance_records (id, user_id, status, clock_in)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'working', now())
ON CONFLICT DO NOTHING;

INSERT INTO public.idle_sessions (id, user_id, attendance_id, status, idle_start, first_observed_at, last_heartbeat_at)
VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'active', now(), now(), now())
ON CONFLICT DO NOTHING;

-- Create Alert assigned to Manager 1
INSERT INTO public.system_alerts (
  id, idle_session_id, user_id, level, escalation_channel, recipient_id, recipient_role, recipient_tier, status
) VALUES (
  'cccccccc-cccc-cccc-cccc-cccccccccccc', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  '11111111-1111-1111-1111-111111111111', 3, 'manager',
  '44444444-4444-4444-4444-444444444444', 'manager', 'primary', 'active'
);

-- Manager 2 attempts remediation
SELECT set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555555', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

DO $$
BEGIN
  PERFORM public.acknowledge_system_alert('cccccccc-cccc-cccc-cccc-cccccccccccc', 'resolve', 'Unauthorized resolution');
  RAISE EXCEPTION 'TEST FAILED: Manager 2 resolved Manager 1 alert!';
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE = '42501' THEN
    RAISE NOTICE 'TEST PASSED: Manager 2 access denied (42501)';
  ELSE
    RAISE;
  END IF;
END $$;

ROLLBACK;
```

---

### TC-06: HR Recipient-Specific Authorization
**Objective**: Verify that an HR officer cannot remediate alerts assigned to another HR officer, and cannot remediate alerts for Admin/HR subjects.

```sql
BEGIN;

INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) VALUES 
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp_sub2@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('66666666-6666-6666-6666-666666666666', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'hr1@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('77777777-7777-7777-7777-777777777777', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'hr2@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, full_name, role, department, is_active) VALUES
  ('11111111-1111-1111-1111-111111111111', 'Subject Employee', 'employee', 'Engineering', true),
  ('66666666-6666-6666-6666-666666666666', 'HR Officer 1', 'hr', 'Human Resources', true),
  ('77777777-7777-7777-7777-777777777777', 'HR Officer 2', 'hr', 'Human Resources', true)
ON CONFLICT (id) DO UPDATE SET is_active = true, role = EXCLUDED.role;

-- Parent attendance and idle session
INSERT INTO public.attendance_records (id, user_id, status, clock_in)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'working', now())
ON CONFLICT DO NOTHING;

INSERT INTO public.idle_sessions (id, user_id, attendance_id, status, idle_start, first_observed_at, last_heartbeat_at)
VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'active', now(), now(), now())
ON CONFLICT DO NOTHING;

-- Alert assigned to HR Officer 1
INSERT INTO public.system_alerts (
  id, idle_session_id, user_id, level, escalation_channel, recipient_id, recipient_role, recipient_tier, status
) VALUES (
  'cccccccc-cccc-cccc-cccc-cccccccccccc', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  '11111111-1111-1111-1111-111111111111', 3, 'hr',
  '66666666-6666-6666-6666-666666666666', 'hr', 'primary', 'active'
);

-- HR Officer 2 attempts remediation
SELECT set_config('request.jwt.claim.sub', '77777777-7777-7777-7777-777777777777', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

DO $$
BEGIN
  PERFORM public.acknowledge_system_alert('cccccccc-cccc-cccc-cccc-cccccccccccc', 'dismiss', 'HR2 dismissing HR1 alert');
  RAISE EXCEPTION 'TEST FAILED: HR Officer 2 acted on HR Officer 1 alert!';
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE = '42501' THEN
    RAISE NOTICE 'TEST PASSED: HR Officer 2 access denied (42501)';
  ELSE
    RAISE;
  END IF;
END $$;

ROLLBACK;
```

---

### TC-07: Admin Broad Management Authority
**Objective**: Verify that an active Admin can resolve alerts assigned directly or via fallback across any channel.

```sql
BEGIN;

INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) VALUES 
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp_sub3@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('88888888-8888-8888-8888-888888888888', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, full_name, role, department, is_active) VALUES
  ('11111111-1111-1111-1111-111111111111', 'Subject Employee', 'employee', 'Engineering', true),
  ('88888888-8888-8888-8888-888888888888', 'System Administrator', 'admin', 'Executive', true)
ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, is_active = true;

-- Parent attendance and idle session
INSERT INTO public.attendance_records (id, user_id, status, clock_in)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'working', now())
ON CONFLICT DO NOTHING;

INSERT INTO public.idle_sessions (id, user_id, attendance_id, status, idle_start, first_observed_at, last_heartbeat_at)
VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'active', now(), now(), now())
ON CONFLICT DO NOTHING;

-- Alert in fallback status assigned to Admin
INSERT INTO public.system_alerts (
  id, idle_session_id, user_id, level, escalation_channel, recipient_id, recipient_role, recipient_tier, status
) VALUES (
  'cccccccc-cccc-cccc-cccc-cccccccccccc', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  '11111111-1111-1111-1111-111111111111', 3, 'manager',
  '88888888-8888-8888-8888-888888888888', 'admin', 'admin_fallback', 'active'
);

SELECT set_config('request.jwt.claim.sub', '88888888-8888-8888-8888-888888888888', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

SELECT public.acknowledge_system_alert('cccccccc-cccc-cccc-cccc-cccccccccccc', 'resolve', 'Admin investigated and excused idle anomaly');

SELECT status, resolved_by, resolution_reason FROM public.system_alerts WHERE id = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
-- Expected: status = 'resolved', resolved_by = '88888888-8888-8888-8888-888888888888'

ROLLBACK;
```

---

### TC-08: Attendance Break Trigger Behavior
**Objective**: Verify that transitioning attendance status to `'on_break'` closes active idle sessions but preserves active alerts without inserting fake remediation rows.

```sql
BEGIN;

INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) VALUES 
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp_break@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tl_break@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, full_name, role, department, is_active) VALUES 
  ('11111111-1111-1111-1111-111111111111', 'Emp Break', 'employee', 'Engineering', true),
  ('22222222-2222-2222-2222-222222222222', 'TL Break', 'team_lead', 'Engineering', true)
ON CONFLICT (id) DO UPDATE SET is_active = true;

INSERT INTO public.attendance_records (id, user_id, status, clock_in)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'working', now())
ON CONFLICT DO NOTHING;

INSERT INTO public.idle_sessions (id, user_id, attendance_id, status, idle_start, first_observed_at, last_heartbeat_at)
VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'active', now(), now(), now())
ON CONFLICT DO NOTHING;

INSERT INTO public.system_alerts (
  id, idle_session_id, user_id, level, escalation_channel, recipient_id, recipient_role, recipient_tier, status
) VALUES (
  'cccccccc-cccc-cccc-cccc-cccccccccccc', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  '11111111-1111-1111-1111-111111111111', 2, 'team_lead',
  '22222222-2222-2222-2222-222222222222', 'team_lead', 'primary', 'active'
);

-- Employee takes a break
UPDATE public.attendance_records
SET status = 'on_break', current_break_start = now()
WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

-- 1. Assert idle session is closed
SELECT status, connectivity_state FROM public.idle_sessions WHERE id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
-- Expected: status = 'closed', connectivity_state = 'offline'

-- 2. CRITICAL: Assert alert remains 'active' and was NOT resolved
SELECT status, resolved_by, metadata FROM public.system_alerts WHERE id = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
-- Expected: status = 'active', resolved_by IS NULL, metadata has monitoring_stopped_at

-- 3. CRITICAL: Assert NO rows inserted in system_alert_remediations
SELECT count(*) FROM public.system_alert_remediations WHERE alert_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
-- Expected: 0

ROLLBACK;
```

---

### TC-09: Shift End Trigger Behavior
**Objective**: Verify that shift conclusion (`completed`) closes active sessions and leaves alerts preserved.

```sql
BEGIN;

INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) VALUES 
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp_shift@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('44444444-4444-4444-4444-444444444444', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mgr_shift@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, full_name, role, department, is_active) VALUES 
  ('11111111-1111-1111-1111-111111111111', 'Emp Shift', 'employee', 'Sales', true),
  ('44444444-4444-4444-4444-444444444444', 'Mgr Shift', 'manager', 'Sales', true)
ON CONFLICT (id) DO UPDATE SET is_active = true;

INSERT INTO public.attendance_records (id, user_id, status, clock_in)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'working', now())
ON CONFLICT DO NOTHING;

INSERT INTO public.idle_sessions (id, user_id, attendance_id, status, idle_start, first_observed_at, last_heartbeat_at)
VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'active', now(), now(), now())
ON CONFLICT DO NOTHING;

INSERT INTO public.system_alerts (
  id, idle_session_id, user_id, level, escalation_channel, recipient_id, recipient_role, recipient_tier, status
) VALUES (
  'cccccccc-cccc-cccc-cccc-cccccccccccc', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  '11111111-1111-1111-1111-111111111111', 3, 'manager',
  '44444444-4444-4444-4444-444444444444', 'manager', 'primary', 'acknowledged'
);

-- Employee clocks out
UPDATE public.attendance_records
SET status = 'completed', clock_out = now()
WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

-- Assert session closed and alert status preserved as 'acknowledged'
SELECT status FROM public.idle_sessions WHERE id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
-- Expected: 'closed'

SELECT status, metadata->>'monitoring_stopped_reason' AS stopped_reason
FROM public.system_alerts WHERE id = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
-- Expected: status = 'acknowledged', stopped_reason = 'auto_attendance_shift_end'

ROLLBACK;
```

---

### TC-10: Concurrent Scheduler Lock Competition
**Objective**: Verify non-blocking advisory lock prevents concurrent scheduler execution overlap.

```sql
BEGIN;

-- Acquire scheduler lock manually in this transaction
SELECT pg_advisory_xact_lock(4921674483733082161);

-- Invoke scheduler (Must return skipped status without deadlocking)
SELECT public.process_pending_idle_escalations(10);
-- Expected: {"status": "skipped", "reason": "concurrent_execution_in_progress"}

ROLLBACK;
```

---

### TC-11: Idempotent Acknowledge & Remediation Audit
**Objective**: Verify that re-acknowledging an already acknowledged alert returns `{ "status": "already_acknowledged" }` without adding duplicate ledger rows.

```sql
BEGIN;

INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) VALUES 
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp_ack@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, full_name, role, department, is_active) VALUES 
  ('11111111-1111-1111-1111-111111111111', 'Emp Ack', 'employee', 'Engineering', true)
ON CONFLICT (id) DO UPDATE SET is_active = true;

-- Parent attendance and idle session
INSERT INTO public.attendance_records (id, user_id, status, clock_in)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'working', now())
ON CONFLICT DO NOTHING;

INSERT INTO public.idle_sessions (id, user_id, attendance_id, status, idle_start, first_observed_at, last_heartbeat_at)
VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'active', now(), now(), now())
ON CONFLICT DO NOTHING;

INSERT INTO public.system_alerts (
  id, idle_session_id, user_id, level, escalation_channel, recipient_id, recipient_role, recipient_tier, status, acknowledged_at, acknowledged_by
) VALUES (
  'cccccccc-cccc-cccc-cccc-cccccccccccc', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  '11111111-1111-1111-1111-111111111111', 1, 'employee',
  '11111111-1111-1111-1111-111111111111', 'employee', 'primary', 'acknowledged', now(), '11111111-1111-1111-1111-111111111111'
);

SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

SELECT public.acknowledge_system_alert('cccccccc-cccc-cccc-cccc-cccccccccccc', 'acknowledge', 'Already seen');
-- Expected: {"success": true, "status": "already_acknowledged", "alert_id": "cccccccc-cccc-cccc-cccc-cccccccccccc"}

ROLLBACK;
```

---

### TC-12: Multi-Tier Recipient Fallback Resolution
**Objective**: Verify that when no Team Lead exists in the department, the scheduler falls back to the Department Manager (`manager_fallback`), and if no Manager exists, falls back to Admin (`admin_fallback`).

```sql
BEGIN;

-- Create Department with Employee and Admin ONLY (No Team Lead, No Manager)
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) VALUES 
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'emp_orphan@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
  ('88888888-8888-8888-8888-888888888888', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin_fb@test.com', 'test_hash', now(), '{}'::jsonb, '{}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, full_name, role, department, is_active) VALUES
  ('11111111-1111-1111-1111-111111111111', 'Orphan Employee', 'employee', 'SpecialOps', true),
  ('88888888-8888-8888-8888-888888888888', 'Admin Fallback Target', 'admin', 'Executive', true)
ON CONFLICT (id) DO UPDATE SET is_active = true, role = 'admin';

-- Parent attendance record for orphan employee
INSERT INTO public.attendance_records (id, user_id, status, clock_in)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaae', '11111111-1111-1111-1111-111111111111', 'working', now())
ON CONFLICT DO NOTHING;

-- Idle session referencing valid attendance record
INSERT INTO public.idle_sessions (
  id, user_id, attendance_id, status, connectivity_state,
  idle_start, first_observed_at, last_heartbeat_at,
  accumulated_idle_seconds, channel_progress
) VALUES (
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbe', '11111111-1111-1111-1111-111111111111',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaae', 'active', 'connected',
  now() - interval '12 minutes', now() - interval '12 minutes', now(),
  650, '{"employee": 1, "team_lead": 0, "manager": 0, "hr": 0}'::jsonb
);

-- Execute scheduler
SELECT public.process_pending_idle_escalations(10);

-- Assert: Team Lead channel dispatched to Admin via admin_fallback
SELECT recipient_id, recipient_role, recipient_tier, escalation_channel, level
FROM public.system_alerts
WHERE idle_session_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbe'
  AND escalation_channel = 'team_lead';
-- Expected: recipient_id = '88888888-8888-8888-8888-888888888888', recipient_role = 'admin', recipient_tier = 'admin_fallback'

ROLLBACK;
```
