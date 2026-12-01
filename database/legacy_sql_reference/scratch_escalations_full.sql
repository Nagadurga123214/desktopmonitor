CREATE OR REPLACE FUNCTION public.process_pending_idle_escalations(
  p_batch_size pg_catalog.integer DEFAULT 50
)
RETURNS pg_catalog.jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c_scheduler_lock_key CONSTANT pg_catalog.bigint := 4921674483733082161; -- 0x444D49444C453031 ('DMIDLE01')
  v_session RECORD;
  v_emp_dept pg_catalog.text;
  v_recipient_id pg_catalog.uuid;
  v_recipient_role pg_catalog.text;
  v_recipient_tier pg_catalog.text;
  v_inserted_id pg_catalog.uuid;
  v_existing_id pg_catalog.uuid;
  v_dispatched_count pg_catalog.integer := 0;
  v_reconciled_count pg_catalog.integer := 0;
  v_failed_recipients pg_catalog.integer := 0;
  v_sessions_processed pg_catalog.integer := 0;
  v_stale_processed pg_catalog.integer := 0;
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
  SELECT count(*)::pg_catalog.integer INTO v_stale_processed FROM updated_stale;

  -- 5. Bounded Escalation Processing with Fair Batch Selection
  -- Selects ONLY active sessions with pending escalation work.
  -- High-idle sessions whose channels are already dispatched are excluded,
  -- preventing monopolization and batch starvation.
  -- Ordered by s.updated_at ASC, s.id ASC for strict FIFO fairness.
  FOR v_session IN
    SELECT s.id, s.user_id, s.accumulated_idle_seconds, s.channel_progress, p.department
    FROM public.idle_sessions s
    JOIN public.profiles p ON p.id = s.user_id
    WHERE s.status = 'active'
      AND (
        (s.accumulated_idle_seconds >= 300 AND (s.channel_progress->>'employee')::pg_catalog.integer = 0)
        OR (s.accumulated_idle_seconds >= 600 AND (s.channel_progress->>'team_lead')::pg_catalog.integer = 0)
        OR (s.accumulated_idle_seconds >= 900 AND (s.channel_progress->>'manager')::pg_catalog.integer = 0)
        OR (s.accumulated_idle_seconds >= 900 AND (s.channel_progress->>'hr')::pg_catalog.integer = 0)
      )
    ORDER BY s.updated_at ASC, s.id ASC
    LIMIT p_batch_size
    FOR UPDATE OF s SKIP LOCKED
  LOOP
    v_sessions_processed := v_sessions_processed + 1;
    v_emp_dept := v_session.department;

    -- ========================================================================
    -- LEVEL 1: Employee Channel (Threshold: 300s / 5m)
    -- ========================================================================
    IF v_session.accumulated_idle_seconds >= 300 
       AND (v_session.channel_progress->>'employee')::pg_catalog.integer = 0 THEN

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
        v_session.channel_progress := pg_catalog.jsonb_set(v_session.channel_progress, '{employee}', '1');
        v_dispatched_count := v_dispatched_count + 1;
      ELSE
        SELECT id INTO v_existing_id
        FROM public.system_alerts
        WHERE idle_session_id = v_session.id
          AND level = 1 AND escalation_channel = 'employee' AND recipient_id = v_session.user_id
          AND status IN ('active', 'acknowledged');

        IF v_existing_id IS NOT NULL THEN
          v_session.channel_progress := pg_catalog.jsonb_set(v_session.channel_progress, '{employee}', '1');
          v_reconciled_count := v_reconciled_count + 1;
        END IF;
      END IF;
    END IF;

    -- ========================================================================
    -- LEVEL 2: Team Lead Channel (Threshold: 600s / 10m)
    -- ========================================================================
    IF v_session.accumulated_idle_seconds >= 600 
       AND (v_session.channel_progress->>'team_lead')::pg_catalog.integer = 0 THEN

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
          v_session.channel_progress := pg_catalog.jsonb_set(v_session.channel_progress, '{team_lead}', '1');
          v_dispatched_count := v_dispatched_count + 1;
        ELSE
          SELECT id INTO v_existing_id
          FROM public.system_alerts
          WHERE idle_session_id = v_session.id
            AND level = 2 AND escalation_channel = 'team_lead' AND recipient_id = v_recipient_id
            AND status IN ('active', 'acknowledged');

          IF v_existing_id IS NOT NULL THEN
            v_session.channel_progress := pg_catalog.jsonb_set(v_session.channel_progress, '{team_lead}', '1');
            v_reconciled_count := v_reconciled_count + 1;
          END IF;
        END IF;
      END IF;
    END IF;

    -- ========================================================================
    -- LEVEL 3A: Department Manager Channel (Threshold: 900s / 15m)
    -- ========================================================================
    IF v_session.accumulated_idle_seconds >= 900 
       AND (v_session.channel_progress->>'manager')::pg_catalog.integer = 0 THEN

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
          v_session.channel_progress := pg_catalog.jsonb_set(v_session.channel_progress, '{manager}', '1');
          v_dispatched_count := v_dispatched_count + 1;
        ELSE
          SELECT id INTO v_existing_id
          FROM public.system_alerts
          WHERE idle_session_id = v_session.id
            AND level = 3 AND escalation_channel = 'manager' AND recipient_id = v_recipient_id
            AND status IN ('active', 'acknowledged');

          IF v_existing_id IS NOT NULL THEN
            v_session.channel_progress := pg_catalog.jsonb_set(v_session.channel_progress, '{manager}', '1');
            v_reconciled_count := v_reconciled_count + 1;
          END IF;
        END IF;
      END IF;
    END IF;

    -- ========================================================================
    -- LEVEL 3B: Independent HR Channel (Threshold: 900s / 15m)
    -- ========================================================================
    IF v_session.accumulated_idle_seconds >= 900 
       AND (v_session.channel_progress->>'hr')::pg_catalog.integer = 0 THEN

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
          v_session.channel_progress := pg_catalog.jsonb_set(v_session.channel_progress, '{hr}', '1');
          v_dispatched_count := v_dispatched_count + 1;
        ELSE
          SELECT id INTO v_existing_id
          FROM public.system_alerts
          WHERE idle_session_id = v_session.id
            AND level = 3 AND escalation_channel = 'hr' AND recipient_id = v_recipient_id
            AND status IN ('active', 'acknowledged');

          IF v_existing_id IS NOT NULL THEN
            v_session.channel_progress := pg_catalog.jsonb_set(v_session.channel_progress, '{hr}', '1');
            v_reconciled_count := v_reconciled_count + 1;
          END IF;
        END IF;
      END IF;
    END IF;

    UPDATE public.idle_sessions
    SET channel_progress = v_session.channel_progress,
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

ALTER FUNCTION public.process_pending_idle_escalations(pg_catalog.integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.process_pending_idle_escalations(pg_catalog.integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_pending_idle_escalations(pg_catalog.integer) TO postgres, service_role;

-- ----------------------------------------------------------------------------
-- SECTION 10: Attendance Shift Synchronization Trigger
-- Integrates seamlessly with manage_attendance() without altering attendance migration.
-- ----------------------------------------------------------------------------

