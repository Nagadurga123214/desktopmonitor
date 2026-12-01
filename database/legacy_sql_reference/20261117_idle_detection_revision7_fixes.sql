-- ============================================================================
-- Supabase Database Migration
-- Application: Desktop Monitor
-- Module: Idle Detection & Alert Escalation (Revision 7 Defect Fixes)
-- Timestamp: 20261117
-- Migration File: 20261117_idle_detection_revision7_fixes.sql
--
-- PURPOSE & REVISION 7 FIX SUMMARY:
-- 1. Scheduler NULL Handling (Defect A):
--    - Hardens public.process_pending_idle_escalations(integer) against NULL
--      channel_progress JSONB values and missing channel keys.
--    - Uses COALESCE to safely initialize v_progress with default values.
--    - Employs COALESCE in both the batch candidate selection WHERE clause and
--      all four procedural channel checks (employee, team_lead, manager, hr).
--    - Guarantees jsonb_set() operates on a valid JSONB object and persists updates.
--
-- 2. Alert Recipient Authorization (Defect B):
--    - Hardens public.acknowledge_system_alert(uuid, text, text) to enforce
--      strict recipient-level authorization.
--    - Verifies that Team Lead, Manager, and HR callers are the exact assigned
--      recipient (recipient_id = auth.uid()) and match channel/level rules.
--    - Preserves legitimate multi-tier fallbacks:
--        * Team Lead primary (Level 2)
--        * Manager fallback (Level 2 team_lead channel, manager_fallback tier)
--        * Manager primary (Level 3 manager channel)
--        * Admin fallback (Level 2/3 channels, admin_fallback tier)
--        * Admin administrative override authority
--    - Preserves Employee restriction to own Level 1 acknowledge-only alerts.
--    - Maintains immutable audit trail in public.system_alert_remediations.
--
-- 3. Attendance Trigger Alert Preservation (Defect C):
--    - Corrects public.fn_sync_attendance_idle_sessions().
--    - On attendance transition to 'on_break' or 'completed', closes active and
--      stale idle sessions.
--    - CRITICAL: Does NOT automatically resolve active or acknowledged alerts.
--    - CRITICAL: Does NOT insert false employee remediation records.
--    - Annotates system_alerts.metadata with monitoring suspension timestamps.
--
-- 4. Preserved Telemetry Function:
--    - public.record_idle_telemetry() is preserved verbatim from baseline to
--      guarantee uninterrupted heartbeat validation, counter regression handling,
--      untrusted input tracking, and advisory lock serialization.
--
-- SAFETY & CONCURRENCY:
-- - All functions run as SECURITY DEFINER with SET search_path = ''.
-- - All database objects and types are fully schema-qualified.
-- - No destructive operations (NO DROP TABLE, DROP COLUMN, or TRUNCATE).
-- ============================================================================

-- ############################################################################
-- SECTION 1: Preserved Telemetry RPC (Verbatim Baseline Consistency)
-- ############################################################################
CREATE OR REPLACE FUNCTION public.record_idle_telemetry(
  p_attendance_id pg_catalog.uuid,
  p_client_timestamp pg_catalog.timestamptz,
  p_os_idle_seconds pg_catalog.int4,
  p_client_metadata pg_catalog.jsonb DEFAULT '{}'::pg_catalog.jsonb
)
RETURNS pg_catalog.jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id pg_catalog.uuid;
  v_caller_is_active pg_catalog.bool;
  v_attendance_status pg_catalog.text;
  v_session public.idle_sessions%ROWTYPE;
  v_now pg_catalog.timestamptz := pg_catalog.now();
  v_elapsed_seconds pg_catalog.int4;
  v_idle_diff pg_catalog.int4;
  v_increment pg_catalog.int4 := 0;
  v_unverified_gap pg_catalog.int4 := 0;
BEGIN
  -- 1. Validate caller identity
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  -- 2. Verify account is active
  SELECT is_active INTO v_caller_is_active
  FROM public.profiles
  WHERE id = v_user_id;

  IF v_caller_is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Access Denied: User account is inactive.' USING ERRCODE = '42501';
  END IF;

  -- 3. Input Validation
  IF p_os_idle_seconds < 0 THEN
    RAISE EXCEPTION 'Invalid input: p_os_idle_seconds cannot be negative.' USING ERRCODE = '22023';
  END IF;

  IF p_attendance_id IS NULL THEN
    RAISE EXCEPTION 'Invalid input: p_attendance_id cannot be null.' USING ERRCODE = '22004';
  END IF;

  -- JSON Payload Type & Size Validation (Max 8 KB)
  IF p_client_metadata IS NOT NULL THEN
    IF pg_catalog.jsonb_typeof(p_client_metadata) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Invalid client metadata: expected a JSON object.' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.octet_length(p_client_metadata::text) > 8192 THEN
      RAISE EXCEPTION 'Payload size violation: client metadata exceeds maximum allowable size (8 KB).'
        USING ERRCODE = '22023';
    END IF;
  ELSE
    p_client_metadata := '{}'::pg_catalog.jsonb;
  END IF;

  -- Client timestamp sanity validation (bounded clock skew check)
  -- Server wall-clock time (v_now) is strictly authoritative for all durations and boundaries.
  IF p_client_timestamp IS NOT NULL THEN
    IF p_client_timestamp > v_now + interval '10 minutes' 
       OR p_client_timestamp < v_now - interval '24 hours' THEN
      RAISE EXCEPTION 'Invalid client timestamp: excessive clock skew detected.'
        USING ERRCODE = '22008';
    END IF;
  END IF;

  -- 4. Tier 1 Advisory Lock: Universal User Advisory Lock
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('attendance_user_' || v_user_id::pg_catalog.text)::pg_catalog.int8
  );

  -- 5. Tier 2 Row Lock: Re-validate active attendance shift
  SELECT status INTO v_attendance_status
  FROM public.attendance_records
  WHERE id = p_attendance_id 
    AND user_id = v_user_id
  FOR UPDATE;

  IF v_attendance_status IS NULL OR v_attendance_status <> 'working' THEN
    RAISE EXCEPTION 'Shift validation failed: attendance shift % does not exist, belongs to another user, or is not in working status (Current: %).',
      p_attendance_id, COALESCE(v_attendance_status, 'NOT_FOUND')
      USING ERRCODE = '22000';
  END IF;

  -- 6. Tier 3 Row Lock: Fetch active session
  SELECT * INTO v_session
  FROM public.idle_sessions
  WHERE user_id = v_user_id AND status = 'active'
  FOR UPDATE;

  -- ==========================================================================
  -- CASE A: Reported Peripheral Input Resumed (p_os_idle_seconds < 60)
  -- Client telemetry is untrusted. Do NOT close the idle session solely because
  -- p_os_idle_seconds < 60! This prevents spoofed client input from suppressing
  -- future escalations. Server-verified activity is required to remediate alerts.
  -- Stale alerts are NOT resolved here; an employee cannot resolve supervisor alerts.
  -- ==========================================================================
  IF p_os_idle_seconds < 60 THEN
    IF v_session.id IS NOT NULL THEN
      -- Record reported activity as untrusted telemetry without closing the session
      UPDATE public.idle_sessions
      SET last_heartbeat_at = v_now,
          last_reported_os_idle_seconds = p_os_idle_seconds,
          connectivity_state = 'connected',
          client_metadata = p_client_metadata || pg_catalog.jsonb_build_object(
            'last_reported_active_at', v_now,
            'reported_os_idle_seconds', p_os_idle_seconds
          ),
          updated_at = v_now
      WHERE id = v_session.id;

      -- Annotate open alerts that peripheral input was reported by client
      UPDATE public.system_alerts
      SET metadata = metadata || pg_catalog.jsonb_build_object(
            'reported_input_resumed_at', v_now,
            'reported_os_idle_seconds', p_os_idle_seconds
          ),
          updated_at = v_now
      WHERE idle_session_id = v_session.id 
        AND status IN ('active', 'acknowledged');
    END IF;

    -- Reconcile prior stale session lifecycle:
    -- Close stale session boundary and annotate open alerts in metadata.
    -- Stale alerts remain active/acknowledged awaiting authorized human remediation.
    UPDATE public.system_alerts sa
    SET metadata = sa.metadata || pg_catalog.jsonb_build_object(
          'telemetry_resumed_at', v_now,
          'stale_session_closed_at', v_now
        ),
        updated_at = v_now
    FROM public.idle_sessions s
    WHERE s.id = sa.idle_session_id
      AND s.user_id = v_user_id
      AND s.status = 'stale'
      AND sa.status IN ('active', 'acknowledged');

    UPDATE public.idle_sessions
    SET status = 'closed',
        connectivity_state = 'offline',
        idle_end = last_heartbeat_at,
        updated_at = v_now
    WHERE user_id = v_user_id AND status = 'stale';

    RETURN pg_catalog.json_build_object(
      'status', 'reported_active',
      'session_id', v_session.id,
      'accumulated_idle_seconds', COALESCE(v_session.accumulated_idle_seconds, 0)
    )::pg_catalog.jsonb;
  END IF;

  -- ==========================================================================
  -- CASE B: Reported Inactivity (p_os_idle_seconds >= 60)
  -- ==========================================================================
  IF v_session.id IS NULL THEN
    -- Close any prior stale session cleanly before initializing fresh session.
    -- Annotate open alerts; do NOT resolve them automatically.
    UPDATE public.system_alerts sa
    SET metadata = sa.metadata || pg_catalog.jsonb_build_object(
          'telemetry_resumed_at', v_now,
          'stale_session_closed_at', v_now
        ),
        updated_at = v_now
    FROM public.idle_sessions s
    WHERE s.id = sa.idle_session_id
      AND s.user_id = v_user_id
      AND s.status = 'stale'
      AND sa.status IN ('active', 'acknowledged');

    UPDATE public.idle_sessions
    SET status = 'closed',
        connectivity_state = 'offline',
        idle_end = last_heartbeat_at,
        updated_at = v_now
    WHERE user_id = v_user_id AND status = 'stale';

    -- First heartbeat: Establish baseline with ZERO confirmed seconds credited
    INSERT INTO public.idle_sessions (
      user_id, attendance_id, status, connectivity_state,
      idle_start, first_observed_at, last_heartbeat_at,
      accumulated_idle_seconds, untrusted_initial_client_idle_seconds,
      last_reported_os_idle_seconds, unverified_gap_seconds, client_metadata
    ) VALUES (
      v_user_id, p_attendance_id, 'active', 'connected',
      v_now, v_now, v_now,
      0, p_os_idle_seconds, p_os_idle_seconds, 0, p_client_metadata
    ) RETURNING * INTO v_session;

  ELSIF v_session.last_reported_os_idle_seconds < 60 THEN
    -- Previous heartbeat reported input activity (<60s). The old continuous-idle
    -- interval is broken: close it (alerts stay open for authorized remediation)
    -- and start a fresh idle baseline with zero credited seconds.
    UPDATE public.idle_sessions
    SET status = 'closed',
        connectivity_state = 'offline',
        idle_end = GREATEST(v_now, idle_start),
        unverified_gap_seconds = unverified_gap_seconds
          + GREATEST(0, EXTRACT(epoch FROM (v_now - last_heartbeat_at))::pg_catalog.int4),
        updated_at = v_now
    WHERE id = v_session.id;

    UPDATE public.system_alerts
    SET metadata = metadata || pg_catalog.jsonb_build_object(
          'activity_boundary_detected_at', v_now,
          'previous_reported_os_idle_seconds', v_session.last_reported_os_idle_seconds,
          'new_reported_os_idle_seconds', p_os_idle_seconds,
          'old_idle_session_closed', true
        ),
        updated_at = v_now
    WHERE idle_session_id = v_session.id
      AND status IN ('active', 'acknowledged');

    INSERT INTO public.idle_sessions (
      user_id, attendance_id, status, connectivity_state,
      idle_start, first_observed_at, last_heartbeat_at,
      accumulated_idle_seconds, untrusted_initial_client_idle_seconds,
      last_reported_os_idle_seconds, unverified_gap_seconds, client_metadata
    ) VALUES (
      v_user_id, p_attendance_id, 'active', 'connected',
      v_now, v_now, v_now,
      0, p_os_idle_seconds, p_os_idle_seconds, 0, p_client_metadata
    ) RETURNING * INTO v_session;

  ELSE
    -- Subsequent heartbeat: Evaluate elapsed server wall-clock interval & counter progression
    v_elapsed_seconds := EXTRACT(epoch FROM (v_now - v_session.last_heartbeat_at))::pg_catalog.int4;
    v_idle_diff := p_os_idle_seconds - v_session.last_reported_os_idle_seconds;

    IF v_elapsed_seconds < 1 THEN
      -- Rapid duplicate heartbeat (<1s): ignore without crediting
      v_increment := 0;
      v_unverified_gap := 0;

    -- COUNTER REGRESSION HANDLING:
    -- When p_os_idle_seconds decreases, intervening input occurred, breaking continuous idle.
    -- Close the previous session so its unbroken idle streak terminates cleanly.
    -- Annotate open alerts with counter_regression_detected_at (preserving them for remediation).
    -- Initialize a brand-new idle session starting with 0 accumulated seconds so subsequent
    -- heartbeats correctly evaluate progression against the new activity baseline.
    ELSIF p_os_idle_seconds < v_session.last_reported_os_idle_seconds THEN
      -- 1. Close the broken session
      UPDATE public.idle_sessions
      SET status = 'closed',
          connectivity_state = 'offline',
          idle_end = v_now,
          unverified_gap_seconds = unverified_gap_seconds + v_elapsed_seconds,
          last_heartbeat_at = v_now,
          last_reported_os_idle_seconds = p_os_idle_seconds,
          updated_at = v_now
      WHERE id = v_session.id;

      -- 2. Annotate existing open alerts on the broken session
      UPDATE public.system_alerts
      SET metadata = metadata || pg_catalog.jsonb_build_object(
            'counter_regression_detected_at', v_now,
            'previous_reported_os_idle', v_session.last_reported_os_idle_seconds,
            'new_reported_os_idle', p_os_idle_seconds
          ),
          updated_at = v_now
      WHERE idle_session_id = v_session.id
        AND status IN ('active', 'acknowledged');

      -- 3. Establish fresh activity baseline starting at 0 accumulated seconds
      INSERT INTO public.idle_sessions (
        user_id, attendance_id, status, connectivity_state,
        idle_start, first_observed_at, last_heartbeat_at,
        accumulated_idle_seconds, untrusted_initial_client_idle_seconds,
        last_reported_os_idle_seconds, unverified_gap_seconds, client_metadata
      ) VALUES (
        v_user_id, p_attendance_id, 'active', 'connected',
        v_now, v_now, v_now,
        0, p_os_idle_seconds, p_os_idle_seconds, 0, p_client_metadata
      ) RETURNING * INTO v_session;

      v_increment := 0;
      v_unverified_gap := 0;

    ELSIF v_elapsed_seconds > 45 THEN
      -- Gaps > 45s: Award 0 seconds verified idle; record entire gap as unverified
      v_increment := 0;
      v_unverified_gap := v_elapsed_seconds;

    ELSIF v_idle_diff < (v_elapsed_seconds - 5) THEN
      -- Counter progression indicates intervening input occurred during interval!
      -- Do not credit as continuous verified idle.
      v_increment := 0;
      v_unverified_gap := v_elapsed_seconds;

    ELSIF v_idle_diff > (v_elapsed_seconds + 15) THEN
      -- Abnormal counter leap faster than real time progression: do not credit verified time
      v_increment := 0;
      v_unverified_gap := v_elapsed_seconds;

    ELSE
      -- Valid continuous peripheral silence: credit verified elapsed time
      v_increment := v_elapsed_seconds;
      v_unverified_gap := 0;
    END IF;

    UPDATE public.idle_sessions
    SET accumulated_idle_seconds = accumulated_idle_seconds + v_increment,
        unverified_gap_seconds = unverified_gap_seconds + v_unverified_gap,
        last_reported_os_idle_seconds = p_os_idle_seconds,
        last_heartbeat_at = v_now,
        connectivity_state = CASE WHEN v_elapsed_seconds > 45 THEN 'reconnecting' ELSE 'connected' END,
        client_metadata = p_client_metadata,
        updated_at = v_now
    WHERE id = v_session.id
    RETURNING * INTO v_session;
  END IF;

  RETURN pg_catalog.json_build_object(
    'status', 'idle',
    'session_id', v_session.id,
    'accumulated_idle_seconds', v_session.accumulated_idle_seconds,
    'unverified_gap_seconds', v_session.unverified_gap_seconds
  )::pg_catalog.jsonb;
END;
$$;

ALTER FUNCTION public.record_idle_telemetry(pg_catalog.uuid, pg_catalog.timestamptz, pg_catalog.int4, pg_catalog.jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_idle_telemetry(pg_catalog.uuid, pg_catalog.timestamptz, pg_catalog.int4, pg_catalog.jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_idle_telemetry(pg_catalog.uuid, pg_catalog.timestamptz, pg_catalog.int4, pg_catalog.jsonb) TO authenticated;

-- ############################################################################
-- SECTION 2: Hardened Alert Remediation RPC (Defect B: Recipient Authorization)
-- ############################################################################

CREATE OR REPLACE FUNCTION public.acknowledge_system_alert(
  p_alert_id pg_catalog.uuid,
  p_action pg_catalog.text,
  p_reason pg_catalog.text
)
RETURNS pg_catalog.jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id pg_catalog.uuid;
  v_caller_role pg_catalog.text;
  v_caller_dept pg_catalog.text;
  v_caller_is_active pg_catalog.bool;
  v_subject_role pg_catalog.text;
  v_subject_dept pg_catalog.text;
  v_alert public.system_alerts%ROWTYPE;
  v_new_status pg_catalog.text;
  v_now pg_catalog.timestamptz := pg_catalog.now();
BEGIN
  -- 1. Validate Caller Authentication
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  -- 2. Validate Inputs
  IF p_alert_id IS NULL THEN
    RAISE EXCEPTION 'Invalid alert: p_alert_id cannot be null.' USING ERRCODE = '22004';
  END IF;

  IF p_action IS NULL OR p_action NOT IN ('acknowledge', 'dismiss', 'resolve') THEN
    RAISE EXCEPTION 'Invalid action: "%". Allowed values are acknowledge, dismiss, resolve.', p_action
      USING ERRCODE = '22023';
  END IF;

  IF p_reason IS NULL OR pg_catalog.length(pg_catalog.btrim(p_reason)) < 5 THEN
    RAISE EXCEPTION 'Justification reason (minimum 5 characters) is required.'
      USING ERRCODE = '22023';
  END IF;

  -- 3. Retrieve Caller Profile Credentials & Active Validation (CHECK FIRST)
  SELECT role, department, is_active 
  INTO v_caller_role, v_caller_dept, v_caller_is_active
  FROM public.profiles 
  WHERE id = v_user_id;

  IF NOT FOUND OR v_caller_is_active IS NOT TRUE OR v_caller_role IS NULL THEN
    RAISE EXCEPTION 'Access Denied: Caller account is missing, inactive, or lacks an assigned role.' 
      USING ERRCODE = '42501';
  END IF;

  -- 4. Retrieve Alert & Check Terminal Status (FOR UPDATE Row Lock)
  SELECT * INTO v_alert 
  FROM public.system_alerts 
  WHERE id = p_alert_id 
  FOR UPDATE;

  IF v_alert.id IS NULL THEN
    RAISE EXCEPTION 'Alert % not found.', p_alert_id USING ERRCODE = '02000';
  END IF;

  IF v_alert.status IN ('resolved', 'dismissed', 'archived_conflict') THEN
    RAISE EXCEPTION 'Invalid State Transition: Alert % is already in terminal state "%".',
      p_alert_id, v_alert.status USING ERRCODE = '22000';
  END IF;

  -- 5. Retrieve Subject Profile & Explicit Existence Check
  v_subject_role := NULL;
  v_subject_dept := NULL;

  SELECT role, department 
  INTO v_subject_role, v_subject_dept
  FROM public.profiles 
  WHERE id = v_alert.user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data Integrity Violation: Subject profile does not exist for alert %.', p_alert_id
      USING ERRCODE = '02000';
  END IF;

  IF v_subject_role IS NULL THEN
    RAISE EXCEPTION 'Data Integrity Violation: Subject profile % has an invalid NULL role for alert %.',
      v_alert.user_id, p_alert_id
      USING ERRCODE = '22000';
  END IF;

  -- 6. Role-Scoped Recipient Authorization Matrix Evaluation (NULL-Safe Comparisons)
  IF v_caller_role = 'employee' THEN
    -- Employees may only acknowledge Level 1 reminders addressed to themselves
    IF v_alert.recipient_id IS DISTINCT FROM v_user_id 
       OR v_alert.level IS DISTINCT FROM 1 
       OR v_alert.escalation_channel IS DISTINCT FROM 'employee' 
       OR p_action IS DISTINCT FROM 'acknowledge' THEN
      RAISE EXCEPTION 'Access Denied: Employees may only acknowledge Level 1 reminders addressed to themselves.'
        USING ERRCODE = '42501';
    END IF;

  ELSIF v_caller_role = 'team_lead' THEN
    -- Team Lead must be the exact assigned recipient of this alert
    IF v_alert.recipient_id IS DISTINCT FROM v_user_id THEN
      RAISE EXCEPTION 'Access Denied: Team Leads cannot remediate alerts assigned to another recipient.'
        USING ERRCODE = '42501';
    END IF;

    -- Team Lead may only remediate primary Level 2 team_lead alerts
    IF v_alert.recipient_role IS DISTINCT FROM 'team_lead'
       OR v_alert.recipient_tier IS DISTINCT FROM 'primary'
       OR v_alert.escalation_channel IS DISTINCT FROM 'team_lead'
       OR v_alert.level IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'Access Denied: Team Leads may only remediate primary Level 2 team_lead alerts.'
        USING ERRCODE = '42501';
    END IF;

    -- Department match check
    IF v_caller_dept IS NULL 
       OR v_subject_dept IS NULL 
       OR (v_caller_dept IS DISTINCT FROM v_subject_dept) THEN
      RAISE EXCEPTION 'Access Denied: Supervisors cannot remediate alerts outside their authorized department (Caller: %, Subject: %).',
        COALESCE(v_caller_dept, 'Unassigned'), COALESCE(v_subject_dept, 'Unassigned')
        USING ERRCODE = '42501';
    END IF;

  ELSIF v_caller_role = 'manager' THEN
    -- Manager must be the exact assigned recipient of this alert
    IF v_alert.recipient_id IS DISTINCT FROM v_user_id THEN
      RAISE EXCEPTION 'Access Denied: Managers cannot remediate alerts assigned to another recipient.'
        USING ERRCODE = '42501';
    END IF;

    -- Department match check
    IF v_caller_dept IS NULL 
       OR v_subject_dept IS NULL 
       OR (v_caller_dept IS DISTINCT FROM v_subject_dept) THEN
      RAISE EXCEPTION 'Access Denied: Supervisors cannot remediate alerts outside their authorized department (Caller: %, Subject: %).',
        COALESCE(v_caller_dept, 'Unassigned'), COALESCE(v_subject_dept, 'Unassigned')
        USING ERRCODE = '42501';
    END IF;

    -- Manager may remediate either:
    -- a) Primary Manager alert (channel 'manager', level 3, role 'manager', tier 'primary')
    -- b) Fallback for Team Lead (channel 'team_lead', level 2, role 'manager', tier 'manager_fallback')
    IF NOT (
      (v_alert.escalation_channel = 'manager' AND v_alert.level = 3 AND v_alert.recipient_role = 'manager' AND v_alert.recipient_tier = 'primary')
      OR
      (v_alert.escalation_channel = 'team_lead' AND v_alert.level = 2 AND v_alert.recipient_role = 'manager' AND v_alert.recipient_tier = 'manager_fallback')
    ) THEN
      RAISE EXCEPTION 'Access Denied: Managers may only remediate department alerts assigned to themselves under primary manager (Level 3) or manager_fallback (Level 2) authorization.'
        USING ERRCODE = '42501';
    END IF;

  ELSIF v_caller_role = 'hr' THEN
    -- HR officers cannot acknowledge, dismiss, or resolve alerts for Admin or HR profiles
    IF v_subject_role IN ('admin', 'hr') THEN
      RAISE EXCEPTION 'Access Denied: HR officers cannot acknowledge, dismiss, or resolve alerts for Admin or HR profiles.'
        USING ERRCODE = '42501';
    END IF;

    -- HR must be the exact assigned recipient of this alert
    IF v_alert.recipient_id IS DISTINCT FROM v_user_id THEN
      RAISE EXCEPTION 'Access Denied: HR officers cannot remediate alerts assigned to another recipient.'
        USING ERRCODE = '42501';
    END IF;

    -- HR may only remediate primary Level 3 HR alerts
    IF v_alert.escalation_channel IS DISTINCT FROM 'hr'
       OR v_alert.recipient_role IS DISTINCT FROM 'hr'
       OR v_alert.recipient_tier IS DISTINCT FROM 'primary'
       OR v_alert.level IS DISTINCT FROM 3 THEN
      RAISE EXCEPTION 'Access Denied: HR officers may only remediate primary Level 3 HR alerts.'
        USING ERRCODE = '42501';
    END IF;

  ELSIF v_caller_role = 'admin' THEN
    -- Administrators possess administrative authority across all channels,
    -- including alerts designated for admin_fallback (team_lead, manager, hr)
    -- and global administrative dispute remediation.
    NULL;

  ELSE
    RAISE EXCEPTION 'Access Denied: Caller has unrecognized or unauthorized role "%".', v_caller_role
      USING ERRCODE = '42501';
  END IF;

  -- 7. Idempotency Check: Verified & Authorized duplicate acknowledge returns success
  IF p_action = 'acknowledge' AND v_alert.status = 'acknowledged' THEN
    RETURN pg_catalog.json_build_object(
      'success', true,
      'status', 'already_acknowledged',
      'alert_id', p_alert_id
    )::pg_catalog.jsonb;
  END IF;

  -- 8. Execute State Transition
  IF p_action = 'acknowledge' THEN v_new_status := 'acknowledged';
  ELSIF p_action = 'dismiss' THEN v_new_status := 'dismissed';
  ELSIF p_action = 'resolve' THEN v_new_status := 'resolved';
  END IF;

  UPDATE public.system_alerts
  SET status = v_new_status,
      acknowledged_at = CASE WHEN p_action = 'acknowledge' THEN v_now ELSE acknowledged_at END,
      acknowledged_by = CASE WHEN p_action = 'acknowledge' THEN v_user_id ELSE acknowledged_by END,
      resolved_at = CASE WHEN p_action = 'resolve' THEN v_now ELSE resolved_at END,
      resolved_by = CASE WHEN p_action = 'resolve' THEN v_user_id ELSE resolved_by END,
      resolution_reason = CASE WHEN p_action = 'resolve' THEN p_reason ELSE resolution_reason END,
      dismissed_at = CASE WHEN p_action = 'dismiss' THEN v_now ELSE dismissed_at END,
      dismissed_by = CASE WHEN p_action = 'dismiss' THEN v_user_id ELSE dismissed_by END,
      dismissal_reason = CASE WHEN p_action = 'dismiss' THEN p_reason ELSE dismissal_reason END,
      updated_at = v_now
  WHERE id = p_alert_id;

  -- 9. Append to Immutable Remediation Audit Ledger
  INSERT INTO public.system_alert_remediations (
    alert_id, remediated_by, action, previous_status, new_status, reason, created_at
  ) VALUES (
    p_alert_id, v_user_id, p_action, v_alert.status, v_new_status, p_reason, v_now
  );

  -- 10. Close associated idle session if this resolution resolves the incident
  IF p_action = 'resolve' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.system_alerts
      WHERE idle_session_id = v_alert.idle_session_id
        AND id <> p_alert_id
        AND status IN ('active', 'acknowledged')
    ) THEN
      UPDATE public.idle_sessions
      SET status = 'closed',
          idle_end = v_now,
          updated_at = v_now
      WHERE id = v_alert.idle_session_id AND status = 'active';
    END IF;
  END IF;

  RETURN pg_catalog.json_build_object(
    'success', true,
    'alert_id', p_alert_id,
    'previous_status', v_alert.status,
    'new_status', v_new_status
  )::pg_catalog.jsonb;
END;
$$;

ALTER FUNCTION public.acknowledge_system_alert(pg_catalog.uuid, pg_catalog.text, pg_catalog.text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.acknowledge_system_alert(pg_catalog.uuid, pg_catalog.text, pg_catalog.text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acknowledge_system_alert(pg_catalog.uuid, pg_catalog.text, pg_catalog.text) TO authenticated;

-- ############################################################################
-- SECTION 3: Hardened Scheduler RPC (Defect A: NULL-Safe Channel Progress)
-- ############################################################################

CREATE OR REPLACE FUNCTION public.process_pending_idle_escalations(
  p_batch_size pg_catalog.int4 DEFAULT 50
)
RETURNS pg_catalog.jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c_scheduler_lock_key CONSTANT pg_catalog.int8 := 4921674483733082161; -- 0x444D49444C453031 ('DMIDLE01')
  v_session RECORD;
  v_progress pg_catalog.jsonb;
  v_emp_dept pg_catalog.text;
  v_recipient_id pg_catalog.uuid;
  v_recipient_role pg_catalog.text;
  v_recipient_tier pg_catalog.text;
  v_inserted_id pg_catalog.uuid;
  v_existing_id pg_catalog.uuid;
  v_dispatched_count pg_catalog.int4 := 0;
  v_reconciled_count pg_catalog.int4 := 0;
  v_failed_recipients pg_catalog.int4 := 0;
  v_sessions_processed pg_catalog.int4 := 0;
  v_stale_processed pg_catalog.int4 := 0;
  v_caller_role pg_catalog.text;
BEGIN
  -- 1. Caller Authorization Guard:
  -- Allowed callers:
  -- a) Direct session user is 'postgres' or has 'supabase_admin' / 'service_role'
  -- b) Supabase Edge Function / external worker calling via PostgREST with service_role JWT
  -- c) Authenticated active administrator
  IF auth.uid() IS NOT NULL THEN
    SELECT role INTO v_caller_role FROM public.profiles WHERE id = auth.uid() AND is_active = true;
    IF v_caller_role IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'Access Denied: Only server scheduler or administrators may invoke process_pending_idle_escalations.'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    IF session_user <> 'postgres'
       AND NOT pg_catalog.pg_has_role(session_user, 'supabase_admin', 'USAGE')
       AND NOT pg_catalog.pg_has_role(session_user, 'service_role', 'USAGE')
       AND NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), '') IS DISTINCT FROM 'service_role' THEN
      RAISE EXCEPTION 'Access Denied: Internal execution restricted to postgres, service_role, or administrative scheduler.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- 2. Validate batch size boundary
  IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 100 THEN
    RAISE EXCEPTION 'Invalid batch size: % (Must be between 1 and 100).', p_batch_size
      USING ERRCODE = '22023';
  END IF;

  -- 3. Non-blocking 64-bit Advisory Lock
  IF NOT pg_catalog.pg_try_advisory_xact_lock(c_scheduler_lock_key) THEN
    RETURN pg_catalog.json_build_object(
      'status', 'skipped',
      'reason', 'concurrent_execution_in_progress'
    )::pg_catalog.jsonb;
  END IF;

  -- 4. Bounded Stale Session Processing using SKIP LOCKED
  -- Sessions without telemetry for > 180s transition to 'stale' and freeze escalation.
  WITH stale_candidates AS (
    SELECT id
    FROM public.idle_sessions
    WHERE status = 'active'
      AND last_heartbeat_at < pg_catalog.now() - interval '180 seconds'
    ORDER BY last_heartbeat_at ASC
    LIMIT p_batch_size
    FOR UPDATE SKIP LOCKED
  ),
  updated_stale AS (
    UPDATE public.idle_sessions s
    SET status = 'stale',
        connectivity_state = 'stale',
        updated_at = pg_catalog.now()
    FROM stale_candidates sc
    WHERE s.id = sc.id
    RETURNING s.id
  )
  SELECT count(*)::pg_catalog.int4 INTO v_stale_processed FROM updated_stale;

  -- 5. Bounded Escalation Processing with Fair Batch Selection
  -- Uses NULL-safe COALESCE checks to ensure sessions with NULL channel_progress
  -- or missing keys are properly selected and evaluated.
  FOR v_session IN
    SELECT s.id, s.user_id, s.accumulated_idle_seconds, s.channel_progress, p.department
    FROM public.idle_sessions s
    JOIN public.profiles p ON p.id = s.user_id
    WHERE s.status = 'active'
      AND (
        (s.accumulated_idle_seconds >= 300 AND COALESCE((s.channel_progress->>'employee')::pg_catalog.int4, 0) = 0)
        OR (s.accumulated_idle_seconds >= 600 AND COALESCE((s.channel_progress->>'team_lead')::pg_catalog.int4, 0) = 0)
        OR (s.accumulated_idle_seconds >= 900 AND COALESCE((s.channel_progress->>'manager')::pg_catalog.int4, 0) = 0)
        OR (s.accumulated_idle_seconds >= 900 AND COALESCE((s.channel_progress->>'hr')::pg_catalog.int4, 0) = 0)
      )
    ORDER BY s.updated_at ASC, s.id ASC
    LIMIT p_batch_size
    FOR UPDATE OF s SKIP LOCKED
  LOOP
    v_sessions_processed := v_sessions_processed + 1;
    v_emp_dept := v_session.department;

    -- Safely initialize v_progress using COALESCE with complete default JSON structure
    v_progress := COALESCE(
      v_session.channel_progress,
      '{"employee": 0, "team_lead": 0, "manager": 0, "hr": 0}'::pg_catalog.jsonb
    );

    -- ========================================================================
    -- LEVEL 1: Employee Channel (Threshold: 300s / 5m)
    -- ========================================================================
    IF v_session.accumulated_idle_seconds >= 300 
       AND COALESCE((v_progress->>'employee')::pg_catalog.int4, 0) = 0 THEN

      v_inserted_id := NULL;
      INSERT INTO public.system_alerts (
        idle_session_id, user_id, level, escalation_channel,
        recipient_id, recipient_role, recipient_tier,
        status, delivery_status
      ) VALUES (
        v_session.id, v_session.user_id, 1, 'employee',
        v_session.user_id, 'employee', 'primary',
        'active', 'pending'
      )
      ON CONFLICT (idle_session_id, level, escalation_channel, recipient_id) 
        WHERE status IN ('active', 'acknowledged')
      DO NOTHING
      RETURNING id INTO v_inserted_id;

      IF v_inserted_id IS NOT NULL THEN
        v_progress := pg_catalog.jsonb_set(v_progress, '{employee}', '1');
        v_dispatched_count := v_dispatched_count + 1;
      ELSE
        SELECT id INTO v_existing_id
        FROM public.system_alerts
        WHERE idle_session_id = v_session.id
          AND level = 1 AND escalation_channel = 'employee' AND recipient_id = v_session.user_id
          AND status IN ('active', 'acknowledged');

        IF v_existing_id IS NOT NULL THEN
          v_progress := pg_catalog.jsonb_set(v_progress, '{employee}', '1');
          v_reconciled_count := v_reconciled_count + 1;
        END IF;
      END IF;
    END IF;

    -- ========================================================================
    -- LEVEL 2: Team Lead Channel (Threshold: 600s / 10m)
    -- ========================================================================
    IF v_session.accumulated_idle_seconds >= 600 
       AND COALESCE((v_progress->>'team_lead')::pg_catalog.int4, 0) = 0 THEN

      v_recipient_id := NULL;
      SELECT id, role, 'primary' INTO v_recipient_id, v_recipient_role, v_recipient_tier
      FROM public.profiles
      WHERE department = v_emp_dept AND role = 'team_lead' AND is_active = true AND id <> v_session.user_id
      ORDER BY created_at ASC, id ASC LIMIT 1;

      IF v_recipient_id IS NULL THEN
        SELECT id, role, 'manager_fallback' INTO v_recipient_id, v_recipient_role, v_recipient_tier
        FROM public.profiles
        WHERE department = v_emp_dept AND role = 'manager' AND is_active = true AND id <> v_session.user_id
        ORDER BY created_at ASC, id ASC LIMIT 1;
      END IF;

      IF v_recipient_id IS NULL THEN
        SELECT id, role, 'admin_fallback' INTO v_recipient_id, v_recipient_role, v_recipient_tier
        FROM public.profiles
        WHERE role = 'admin' AND is_active = true AND id <> v_session.user_id
        ORDER BY created_at ASC, id ASC LIMIT 1;
      END IF;

      IF v_recipient_id IS NULL THEN
        v_failed_recipients := v_failed_recipients + 1;
      ELSE
        v_inserted_id := NULL;
        INSERT INTO public.system_alerts (
          idle_session_id, user_id, level, escalation_channel,
          recipient_id, recipient_role, recipient_tier,
          status, delivery_status
        ) VALUES (
          v_session.id, v_session.user_id, 2, 'team_lead',
          v_recipient_id, v_recipient_role, v_recipient_tier,
          'active', 'pending'
        )
        ON CONFLICT (idle_session_id, level, escalation_channel, recipient_id) 
          WHERE status IN ('active', 'acknowledged')
        DO NOTHING
        RETURNING id INTO v_inserted_id;

        IF v_inserted_id IS NOT NULL THEN
          v_progress := pg_catalog.jsonb_set(v_progress, '{team_lead}', '1');
          v_dispatched_count := v_dispatched_count + 1;
        ELSE
          SELECT id INTO v_existing_id
          FROM public.system_alerts
          WHERE idle_session_id = v_session.id
            AND level = 2 AND escalation_channel = 'team_lead' AND recipient_id = v_recipient_id
            AND status IN ('active', 'acknowledged');

          IF v_existing_id IS NOT NULL THEN
            v_progress := pg_catalog.jsonb_set(v_progress, '{team_lead}', '1');
            v_reconciled_count := v_reconciled_count + 1;
          END IF;
        END IF;
      END IF;
    END IF;

    -- ========================================================================
    -- LEVEL 3A: Department Manager Channel (Threshold: 900s / 15m)
    -- ========================================================================
    IF v_session.accumulated_idle_seconds >= 900 
       AND COALESCE((v_progress->>'manager')::pg_catalog.int4, 0) = 0 THEN

      v_recipient_id := NULL;
      SELECT id, role, 'primary' INTO v_recipient_id, v_recipient_role, v_recipient_tier
      FROM public.profiles
      WHERE department = v_emp_dept AND role = 'manager' AND is_active = true AND id <> v_session.user_id
      ORDER BY created_at ASC, id ASC LIMIT 1;

      IF v_recipient_id IS NULL THEN
        SELECT id, role, 'admin_fallback' INTO v_recipient_id, v_recipient_role, v_recipient_tier
        FROM public.profiles
        WHERE role = 'admin' AND is_active = true AND id <> v_session.user_id
        ORDER BY created_at ASC, id ASC LIMIT 1;
      END IF;

      IF v_recipient_id IS NULL THEN
        v_failed_recipients := v_failed_recipients + 1;
      ELSE
        v_inserted_id := NULL;
        INSERT INTO public.system_alerts (
          idle_session_id, user_id, level, escalation_channel,
          recipient_id, recipient_role, recipient_tier,
          status, delivery_status
        ) VALUES (
          v_session.id, v_session.user_id, 3, 'manager',
          v_recipient_id, v_recipient_role, v_recipient_tier,
          'active', 'pending'
        )
        ON CONFLICT (idle_session_id, level, escalation_channel, recipient_id) 
          WHERE status IN ('active', 'acknowledged')
        DO NOTHING
        RETURNING id INTO v_inserted_id;

        IF v_inserted_id IS NOT NULL THEN
          v_progress := pg_catalog.jsonb_set(v_progress, '{manager}', '1');
          v_dispatched_count := v_dispatched_count + 1;
        ELSE
          SELECT id INTO v_existing_id
          FROM public.system_alerts
          WHERE idle_session_id = v_session.id
            AND level = 3 AND escalation_channel = 'manager' AND recipient_id = v_recipient_id
            AND status IN ('active', 'acknowledged');

          IF v_existing_id IS NOT NULL THEN
            v_progress := pg_catalog.jsonb_set(v_progress, '{manager}', '1');
            v_reconciled_count := v_reconciled_count + 1;
          END IF;
        END IF;
      END IF;
    END IF;

    -- ========================================================================
    -- LEVEL 3B: Independent HR Channel (Threshold: 900s / 15m)
    -- ========================================================================
    IF v_session.accumulated_idle_seconds >= 900 
       AND COALESCE((v_progress->>'hr')::pg_catalog.int4, 0) = 0 THEN

      v_recipient_id := NULL;
      SELECT id, role, 'primary' INTO v_recipient_id, v_recipient_role, v_recipient_tier
      FROM public.profiles
      WHERE role = 'hr' AND is_active = true AND id <> v_session.user_id
      ORDER BY created_at ASC, id ASC LIMIT 1;

      IF v_recipient_id IS NULL THEN
        SELECT id, role, 'admin_fallback' INTO v_recipient_id, v_recipient_role, v_recipient_tier
        FROM public.profiles
        WHERE role = 'admin' AND is_active = true AND id <> v_session.user_id
        ORDER BY created_at ASC, id ASC LIMIT 1;
      END IF;

      IF v_recipient_id IS NULL THEN
        v_failed_recipients := v_failed_recipients + 1;
      ELSE
        v_inserted_id := NULL;
        INSERT INTO public.system_alerts (
          idle_session_id, user_id, level, escalation_channel,
          recipient_id, recipient_role, recipient_tier,
          status, delivery_status
        ) VALUES (
          v_session.id, v_session.user_id, 3, 'hr',
          v_recipient_id, v_recipient_role, v_recipient_tier,
          'active', 'pending'
        )
        ON CONFLICT (idle_session_id, level, escalation_channel, recipient_id) 
          WHERE status IN ('active', 'acknowledged')
        DO NOTHING
        RETURNING id INTO v_inserted_id;

        IF v_inserted_id IS NOT NULL THEN
          v_progress := pg_catalog.jsonb_set(v_progress, '{hr}', '1');
          v_dispatched_count := v_dispatched_count + 1;
        ELSE
          SELECT id INTO v_existing_id
          FROM public.system_alerts
          WHERE idle_session_id = v_session.id
            AND level = 3 AND escalation_channel = 'hr' AND recipient_id = v_recipient_id
            AND status IN ('active', 'acknowledged');

          IF v_existing_id IS NOT NULL THEN
            v_progress := pg_catalog.jsonb_set(v_progress, '{hr}', '1');
            v_reconciled_count := v_reconciled_count + 1;
          END IF;
        END IF;
      END IF;
    END IF;

    -- Persist safely updated channel progress
    UPDATE public.idle_sessions
    SET channel_progress = v_progress,
        updated_at = pg_catalog.now()
    WHERE id = v_session.id;

  END LOOP;

  RETURN pg_catalog.json_build_object(
    'status', 'completed',
    'stale_processed', v_stale_processed,
    'sessions_processed', v_sessions_processed,
    'dispatched', v_dispatched_count,
    'reconciled', v_reconciled_count,
    'unresolved_recipients', v_failed_recipients
  )::pg_catalog.jsonb;
END;
$$;

ALTER FUNCTION public.process_pending_idle_escalations(pg_catalog.int4) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.process_pending_idle_escalations(pg_catalog.int4) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_pending_idle_escalations(pg_catalog.int4) TO postgres, service_role;

-- ############################################################################
-- SECTION 4: Hardened Attendance Sync Trigger (Defect C: Alert Preservation)
-- ############################################################################

CREATE OR REPLACE FUNCTION public.fn_sync_attendance_idle_sessions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session RECORD;
  v_action_text pg_catalog.text;
  v_reason_text pg_catalog.text;
  v_effective_time pg_catalog.timestamptz;
BEGIN
  -- Determine Attendance Transition Event
  -- Matches actions: 'start_break' (status -> on_break) and 'end_work' (status -> completed)
  IF OLD.status = 'working' AND NEW.status = 'on_break' THEN
    v_action_text := 'auto_attendance_break';
    v_reason_text := 'Monitoring suspended: employee initiated scheduled break';
    v_effective_time := NEW.current_break_start;
  ELSIF NEW.status = 'completed' AND OLD.status <> 'completed' THEN
    v_action_text := 'auto_attendance_shift_end';
    v_reason_text := 'Monitoring concluded: employee concluded work shift';
    v_effective_time := NEW.clock_out;
  ELSE
    RETURN NEW;
  END IF;

  -- Close both active AND stale sessions for this shift
  FOR v_session IN
    SELECT id FROM public.idle_sessions
    WHERE user_id = NEW.user_id 
      AND attendance_id = NEW.id 
      AND status IN ('active', 'stale')
    FOR UPDATE
  LOOP
    UPDATE public.idle_sessions
    SET status = 'closed',
        connectivity_state = 'offline',
        idle_end = v_effective_time,
        updated_at = v_effective_time
    WHERE id = v_session.id;

    -- PRESERVE OPEN ALERTS (DO NOT RESOLVE OR INSERT REMEDIATIONS)
    -- In accordance with Revision 7 requirements:
    -- Clocking out or starting a break must NOT automatically resolve unexcused idle alerts,
    -- and must NEVER falsely credit the employee with remediating supervisor alerts.
    -- Open alerts remain in status 'active' or 'acknowledged' awaiting authorized human remediation.
    -- Metadata is updated to reflect that monitoring was suspended/concluded.
    UPDATE public.system_alerts
    SET metadata = metadata || pg_catalog.jsonb_build_object(
          'monitoring_stopped_at', v_effective_time,
          'monitoring_stopped_reason', v_action_text,
          'monitoring_stopped_detail', v_reason_text
        ),
        updated_at = v_effective_time
    WHERE idle_session_id = v_session.id 
      AND status IN ('active', 'acknowledged');
  END LOOP;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_sync_attendance_idle_sessions() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_sync_attendance_idle_sessions() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_attendance_sync_idle_sessions ON public.attendance_records;
CREATE TRIGGER trg_attendance_sync_idle_sessions
  AFTER UPDATE OF status ON public.attendance_records
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_sync_attendance_idle_sessions();
