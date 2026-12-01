-- ============================================================================
-- MIGRATION: 20261124_rev11_corrections.sql
-- Module: Hardened Monitoring Settings, Idle Approvals, & Multi-Tier Escalations
-- Target: Staging Only
-- Base: Runs strictly after 20261117_idle_detection_revision7_fixes.sql
-- ============================================================================

-- ############################################################################
-- SECTION 1: SECURITY DEFINER Helper Functions (RLS Recursion Defense)
-- ############################################################################

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS pg_catalog.text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT role FROM public.profiles 
  WHERE id = auth.uid() AND is_active = true;
$$;

ALTER FUNCTION public.current_user_role() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;

CREATE OR REPLACE FUNCTION public.current_user_department()
RETURNS pg_catalog.text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT department FROM public.profiles 
  WHERE id = auth.uid() AND is_active = true;
$$;

ALTER FUNCTION public.current_user_department() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.current_user_department() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_department() TO authenticated;

CREATE OR REPLACE FUNCTION public.profile_department(p_user pg_catalog.uuid)
RETURNS pg_catalog.text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT department FROM public.profiles 
  WHERE id = p_user;
$$;

ALTER FUNCTION public.profile_department(pg_catalog.uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.profile_department(pg_catalog.uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.profile_department(pg_catalog.uuid) TO authenticated;

-- ############################################################################
-- SECTION 2: System Monitoring Settings Table & Constraints
-- ############################################################################

CREATE TABLE IF NOT EXISTS public.monitor_settings (
  id pg_catalog.int4 PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  screenshot_interval_minutes pg_catalog.int4 NOT NULL DEFAULT 5,
  idle_threshold_minutes pg_catalog.int4 NOT NULL DEFAULT 5,
  idle_approval_required pg_catalog.bool NOT NULL DEFAULT false,
  idle_approvers pg_catalog.text NOT NULL DEFAULT 'both',
  stage1_alert_minutes pg_catalog.int4 NOT NULL DEFAULT 5,
  stage2_alert_minutes pg_catalog.int4 NOT NULL DEFAULT 15,
  stage2_notify_employee pg_catalog.bool NOT NULL DEFAULT true,
  stage2_cc_manager pg_catalog.bool NOT NULL DEFAULT true,
  stage2_cc_hr pg_catalog.bool NOT NULL DEFAULT true,
  stage2_cc_admin pg_catalog.bool NOT NULL DEFAULT false,
  updated_by pg_catalog.uuid REFERENCES auth.users(id),
  updated_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now()
);

-- Existing-Table Column Reconciliation
ALTER TABLE public.monitor_settings
  ADD COLUMN IF NOT EXISTS screenshot_interval_minutes pg_catalog.int4 NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS idle_threshold_minutes pg_catalog.int4 NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS idle_approval_required pg_catalog.bool NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS idle_approvers pg_catalog.text NOT NULL DEFAULT 'both',
  ADD COLUMN IF NOT EXISTS stage1_alert_minutes pg_catalog.int4 NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS stage2_alert_minutes pg_catalog.int4 NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS stage2_notify_employee pg_catalog.bool NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS stage2_cc_manager pg_catalog.bool NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS stage2_cc_hr pg_catalog.bool NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS stage2_cc_admin pg_catalog.bool NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_by pg_catalog.uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS updated_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  ADD COLUMN IF NOT EXISTS created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now();

-- Idempotent Plain CHECK Constraints
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ck_monitor_settings_stage_order'
  ) THEN
    ALTER TABLE public.monitor_settings
      ADD CONSTRAINT ck_monitor_settings_stage_order
      CHECK (stage1_alert_minutes >= idle_threshold_minutes AND stage2_alert_minutes > stage1_alert_minutes);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ck_monitor_settings_ranges'
  ) THEN
    ALTER TABLE public.monitor_settings
      ADD CONSTRAINT ck_monitor_settings_ranges
      CHECK (screenshot_interval_minutes BETWEEN 1 AND 30
             AND idle_threshold_minutes BETWEEN 1 AND 60
             AND idle_approvers IN ('manager', 'hr', 'both'));
  END IF;
END $$;

-- Seed singleton row
INSERT INTO public.monitor_settings (
  id, screenshot_interval_minutes, idle_threshold_minutes,
  idle_approval_required, idle_approvers,
  stage1_alert_minutes, stage2_alert_minutes,
  stage2_notify_employee, stage2_cc_manager, stage2_cc_hr, stage2_cc_admin
) VALUES (
  1, 5, 5,
  false, 'both',
  5, 15,
  true, true, true, false
) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.monitor_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read monitor settings" ON public.monitor_settings;
CREATE POLICY "Authenticated users can read monitor settings"
  ON public.monitor_settings FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Admins can update monitor settings" ON public.monitor_settings;
DROP POLICY IF EXISTS "Admin only update monitor settings" ON public.monitor_settings;
CREATE POLICY "Admin only update monitor settings"
  ON public.monitor_settings FOR UPDATE
  TO authenticated
  USING (public.current_user_role() = 'admin')
  WITH CHECK (public.current_user_role() = 'admin');

-- ############################################################################
-- SECTION 3: Settings Audit Log & Trigger (Skips No-Op Updates)
-- ############################################################################

CREATE TABLE IF NOT EXISTS public.monitor_settings_audit (
  id pg_catalog.uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  changed_by pg_catalog.uuid REFERENCES auth.users(id),
  changed_by_email pg_catalog.text,
  action pg_catalog.text NOT NULL,
  old_settings pg_catalog.jsonb,
  new_settings pg_catalog.jsonb,
  changes_diff pg_catalog.jsonb,
  created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now()
);

ALTER TABLE public.monitor_settings_audit ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view monitor settings audit" ON public.monitor_settings_audit;
CREATE POLICY "Admins can view monitor settings audit"
  ON public.monitor_settings_audit FOR SELECT
  TO authenticated
  USING (public.current_user_role() = 'admin');

CREATE OR REPLACE FUNCTION public.fn_audit_monitor_settings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id pg_catalog.uuid;
  v_user_email pg_catalog.text;
  v_diff pg_catalog.jsonb := '{}'::pg_catalog.jsonb;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NOT NULL THEN
    SELECT email INTO v_user_email FROM auth.users WHERE id = v_user_id;
  ELSE
    v_user_email := 'system/scheduler';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.screenshot_interval_minutes IS DISTINCT FROM NEW.screenshot_interval_minutes THEN
      v_diff := v_diff || pg_catalog.jsonb_build_object(
        'screenshot_interval_minutes', pg_catalog.jsonb_build_object('old', OLD.screenshot_interval_minutes, 'new', NEW.screenshot_interval_minutes)
      );
    END IF;

    IF OLD.idle_threshold_minutes IS DISTINCT FROM NEW.idle_threshold_minutes THEN
      v_diff := v_diff || pg_catalog.jsonb_build_object(
        'idle_threshold_minutes', pg_catalog.jsonb_build_object('old', OLD.idle_threshold_minutes, 'new', NEW.idle_threshold_minutes)
      );
    END IF;

    IF OLD.idle_approval_required IS DISTINCT FROM NEW.idle_approval_required THEN
      v_diff := v_diff || pg_catalog.jsonb_build_object(
        'idle_approval_required', pg_catalog.jsonb_build_object('old', OLD.idle_approval_required, 'new', NEW.idle_approval_required)
      );
    END IF;

    IF OLD.idle_approvers IS DISTINCT FROM NEW.idle_approvers THEN
      v_diff := v_diff || pg_catalog.jsonb_build_object(
        'idle_approvers', pg_catalog.jsonb_build_object('old', OLD.idle_approvers, 'new', NEW.idle_approvers)
      );
    END IF;

    IF OLD.stage1_alert_minutes IS DISTINCT FROM NEW.stage1_alert_minutes THEN
      v_diff := v_diff || pg_catalog.jsonb_build_object(
        'stage1_alert_minutes', pg_catalog.jsonb_build_object('old', OLD.stage1_alert_minutes, 'new', NEW.stage1_alert_minutes)
      );
    END IF;

    IF OLD.stage2_alert_minutes IS DISTINCT FROM NEW.stage2_alert_minutes THEN
      v_diff := v_diff || pg_catalog.jsonb_build_object(
        'stage2_alert_minutes', pg_catalog.jsonb_build_object('old', OLD.stage2_alert_minutes, 'new', NEW.stage2_alert_minutes)
      );
    END IF;

    IF OLD.stage2_notify_employee IS DISTINCT FROM NEW.stage2_notify_employee THEN
      v_diff := v_diff || pg_catalog.jsonb_build_object(
        'stage2_notify_employee', pg_catalog.jsonb_build_object('old', OLD.stage2_notify_employee, 'new', NEW.stage2_notify_employee)
      );
    END IF;

    IF OLD.stage2_cc_manager IS DISTINCT FROM NEW.stage2_cc_manager THEN
      v_diff := v_diff || pg_catalog.jsonb_build_object(
        'stage2_cc_manager', pg_catalog.jsonb_build_object('old', OLD.stage2_cc_manager, 'new', NEW.stage2_cc_manager)
      );
    END IF;

    IF OLD.stage2_cc_hr IS DISTINCT FROM NEW.stage2_cc_hr THEN
      v_diff := v_diff || pg_catalog.jsonb_build_object(
        'stage2_cc_hr', pg_catalog.jsonb_build_object('old', OLD.stage2_cc_hr, 'new', NEW.stage2_cc_hr)
      );
    END IF;

    IF OLD.stage2_cc_admin IS DISTINCT FROM NEW.stage2_cc_admin THEN
      v_diff := v_diff || pg_catalog.jsonb_build_object(
        'stage2_cc_admin', pg_catalog.jsonb_build_object('old', OLD.stage2_cc_admin, 'new', NEW.stage2_cc_admin)
      );
    END IF;

    -- Only insert into audit table when actual differences exist
    IF v_diff <> '{}'::pg_catalog.jsonb THEN
      INSERT INTO public.monitor_settings_audit (
        changed_by, changed_by_email, action,
        old_settings, new_settings, changes_diff
      ) VALUES (
        v_user_id, v_user_email, 'UPDATE',
        pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW), v_diff
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_audit_monitor_settings() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_audit_monitor_settings() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_audit_monitor_settings ON public.monitor_settings;
CREATE TRIGGER trg_audit_monitor_settings
  AFTER UPDATE ON public.monitor_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_audit_monitor_settings();

-- ############################################################################
-- SECTION 4: Idle Approvals Table & Plain Constraint Reconciliation
-- ############################################################################

CREATE TABLE IF NOT EXISTS public.idle_approvals (
  id pg_catalog.uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idle_session_id pg_catalog.uuid NOT NULL REFERENCES public.idle_sessions(id) ON DELETE CASCADE,
  user_id pg_catalog.uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  attendance_id pg_catalog.uuid REFERENCES public.attendance_records(id) ON DELETE SET NULL,
  idle_start pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  idle_end pg_catalog.timestamptz,
  idle_duration_seconds pg_catalog.int4,
  required_approver_role pg_catalog.text NOT NULL DEFAULT 'both',
  status pg_catalog.text NOT NULL DEFAULT 'pending',
  reviewed_by pg_catalog.uuid REFERENCES auth.users(id),
  reviewed_at pg_catalog.timestamptz,
  justification pg_catalog.text,
  created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_idle_approval_session UNIQUE (idle_session_id)
);

-- Ensure attendance_id is nullable if table pre-existed on staging
ALTER TABLE public.idle_approvals 
  ALTER COLUMN attendance_id DROP NOT NULL;

-- Existing-Table Column Reconciliation
ALTER TABLE public.idle_approvals
  ADD COLUMN IF NOT EXISTS idle_start pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  ADD COLUMN IF NOT EXISTS idle_end pg_catalog.timestamptz,
  ADD COLUMN IF NOT EXISTS idle_duration_seconds pg_catalog.int4,
  ADD COLUMN IF NOT EXISTS required_approver_role pg_catalog.text NOT NULL DEFAULT 'both',
  ADD COLUMN IF NOT EXISTS status pg_catalog.text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS reviewed_by pg_catalog.uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS reviewed_at pg_catalog.timestamptz,
  ADD COLUMN IF NOT EXISTS justification pg_catalog.text;

-- Idempotent Plain ADD CONSTRAINT for ck_review_justification (requires justification IS NOT NULL)
ALTER TABLE public.idle_approvals 
  DROP CONSTRAINT IF EXISTS ck_review_justification;

ALTER TABLE public.idle_approvals
  ADD CONSTRAINT ck_review_justification CHECK (
    (status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status IN ('approved', 'rejected') 
        AND reviewed_by IS NOT NULL 
        AND reviewed_at IS NOT NULL 
        AND justification IS NOT NULL 
        AND pg_catalog.char_length(trim(justification)) >= 5)
  );

-- Idempotent Plain ADD CONSTRAINT for required_approver_role
ALTER TABLE public.idle_approvals 
  DROP CONSTRAINT IF EXISTS ck_idle_approvals_role;
ALTER TABLE public.idle_approvals 
  DROP CONSTRAINT IF EXISTS idle_approvals_required_approver_role_check;

ALTER TABLE public.idle_approvals
  ADD CONSTRAINT ck_idle_approvals_role CHECK (
    required_approver_role IN ('manager', 'hr', 'both')
  );

-- Idempotent Plain ADD CONSTRAINT for status
ALTER TABLE public.idle_approvals 
  DROP CONSTRAINT IF EXISTS ck_idle_approvals_status;
ALTER TABLE public.idle_approvals 
  DROP CONSTRAINT IF EXISTS idle_approvals_status_check;

ALTER TABLE public.idle_approvals
  ADD CONSTRAINT ck_idle_approvals_status CHECK (
    status IN ('pending', 'approved', 'rejected')
  );

ALTER TABLE public.idle_approvals ENABLE ROW LEVEL SECURITY;

-- Recreated Policy using only SECURITY DEFINER helpers (Recursion Defense)
DROP POLICY IF EXISTS "Scoped view policy on idle approvals" ON public.idle_approvals;
CREATE POLICY "Scoped view policy on idle approvals"
  ON public.idle_approvals FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.current_user_role() = 'admin'
    OR (required_approver_role IN ('hr', 'both') AND public.current_user_role() = 'hr')
    OR (
      required_approver_role IN ('manager', 'both') 
      AND public.current_user_role() = 'manager'
      AND public.current_user_department() IS NOT NULL
      AND public.current_user_department() = public.profile_department(idle_approvals.user_id)
    )
  );

-- Revoke direct writes from clients
REVOKE INSERT, UPDATE, DELETE ON public.idle_approvals FROM PUBLIC, anon, authenticated;

-- ############################################################################
-- SECTION 5: Approval Review RPC with Self-Approval Guard
-- ############################################################################

CREATE OR REPLACE FUNCTION public.approve_idle_time(
  p_approval_id pg_catalog.uuid,
  p_decision pg_catalog.text,
  p_justification pg_catalog.text
)
RETURNS pg_catalog.jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id pg_catalog.uuid;
  v_caller_role pg_catalog.text;
  v_caller_dept pg_catalog.text;
  v_emp_dept pg_catalog.text;
  v_approval public.idle_approvals%ROWTYPE;
  v_now pg_catalog.timestamptz := pg_catalog.now();
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT role, department INTO v_caller_role, v_caller_dept
  FROM public.profiles
  WHERE id = v_caller_id AND is_active = true;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('manager', 'hr', 'admin') THEN
    RAISE EXCEPTION 'Access Denied: Only managers, HR, or administrators can review idle time.'
      USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid decision: % (Must be approved or rejected).', p_decision
      USING ERRCODE = '22023';
  END IF;

  IF p_justification IS NULL OR pg_catalog.char_length(trim(p_justification)) < 5 THEN
    RAISE EXCEPTION 'Invalid input: Justification must be at least 5 characters.'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_approval
  FROM public.idle_approvals
  WHERE id = p_approval_id
  FOR UPDATE;

  IF v_approval.id IS NULL THEN
    RAISE EXCEPTION 'Idle approval record % not found.', p_approval_id USING ERRCODE = '22000';
  END IF;

  -- Self-approval block: applies to all roles including admin
  IF v_approval.user_id = v_caller_id THEN
    RAISE EXCEPTION 'Access Denied: You cannot review your own idle time.' USING ERRCODE = '42501';
  END IF;

  IF v_approval.status <> 'pending' THEN
    RAISE EXCEPTION 'Idle approval % is already processed (Current status: %).',
      p_approval_id, v_approval.status USING ERRCODE = '22000';
  END IF;

  SELECT department INTO v_emp_dept
  FROM public.profiles
  WHERE id = v_approval.user_id;

  -- Department scope check for managers (unless admin)
  IF v_caller_role = 'manager' THEN
    IF v_caller_dept IS DISTINCT FROM v_emp_dept THEN
      RAISE EXCEPTION 'Access Denied: Managers may only review idle records for their own department.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Approver role match verification
  IF v_caller_role <> 'admin' THEN
    IF v_approval.required_approver_role = 'manager' AND v_caller_role <> 'manager' THEN
      RAISE EXCEPTION 'Access Denied: This record requires department manager approval.' USING ERRCODE = '42501';
    ELSIF v_approval.required_approver_role = 'hr' AND v_caller_role <> 'hr' THEN
      RAISE EXCEPTION 'Access Denied: This record requires HR approval.' USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.idle_approvals
  SET status = p_decision,
      reviewed_by = v_caller_id,
      reviewed_at = v_now,
      justification = trim(p_justification),
      updated_at = v_now
  WHERE id = v_approval.id;

  IF p_decision = 'approved' THEN
    UPDATE public.system_alerts
    SET status = 'resolved',
        resolved_at = v_now,
        resolved_by = v_caller_id,
        resolution_reason = 'Idle time approved by supervisor: ' || trim(p_justification),
        updated_at = v_now
    WHERE idle_session_id = v_approval.idle_session_id
      AND status IN ('active', 'acknowledged');
  ELSE
    UPDATE public.system_alerts
    SET metadata = metadata || pg_catalog.jsonb_build_object(
          'idle_rejected_at', v_now,
          'rejected_by', v_caller_id,
          'rejection_reason', trim(p_justification)
        ),
        updated_at = v_now
    WHERE idle_session_id = v_approval.idle_session_id
      AND status IN ('active', 'acknowledged');
  END IF;

  RETURN pg_catalog.json_build_object(
    'success', true,
    'approval_id', v_approval.id,
    'decision', p_decision,
    'reviewed_at', v_now
  )::pg_catalog.jsonb;
END;
$$;

ALTER FUNCTION public.approve_idle_time(pg_catalog.uuid, pg_catalog.text, pg_catalog.text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.approve_idle_time(pg_catalog.uuid, pg_catalog.text, pg_catalog.text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_idle_time(pg_catalog.uuid, pg_catalog.text, pg_catalog.text) TO authenticated;

-- ############################################################################
-- SECTION 6: Closure Synchronization Trigger (Using accumulated_idle_seconds)
-- ############################################################################

CREATE OR REPLACE FUNCTION public.fn_sync_idle_session_closure_to_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'closed' AND (OLD.status IS DISTINCT FROM 'closed' OR OLD.idle_end IS DISTINCT FROM NEW.idle_end) THEN
    UPDATE public.idle_approvals
    SET idle_end = NEW.idle_end,
        idle_duration_seconds = GREATEST(0, NEW.accumulated_idle_seconds::pg_catalog.int4),
        updated_at = pg_catalog.now()
    WHERE idle_session_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_sync_idle_session_closure_to_approval() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_sync_idle_session_closure_to_approval() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_idle_session_closure_to_approval ON public.idle_sessions;
CREATE TRIGGER trg_sync_idle_session_closure_to_approval
  AFTER UPDATE OF status, idle_end ON public.idle_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_sync_idle_session_closure_to_approval();

-- ############################################################################
-- SECTION 7: Outbound Email Queue & Atomic Batch Claiming
-- ############################################################################

CREATE TABLE IF NOT EXISTS public.idle_email_queue (
  id pg_catalog.uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idle_session_id pg_catalog.uuid NOT NULL REFERENCES public.idle_sessions(id) ON DELETE CASCADE,
  user_id pg_catalog.uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  to_email pg_catalog.text NOT NULL,
  cc_emails pg_catalog.jsonb NOT NULL DEFAULT '[]'::pg_catalog.jsonb,
  subject pg_catalog.text NOT NULL,
  idle_duration_minutes pg_catalog.int4 NOT NULL,
  status pg_catalog.text NOT NULL DEFAULT 'pending' 
    CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'dead_letter')),
  retry_count pg_catalog.int4 NOT NULL DEFAULT 0,
  next_retry_at pg_catalog.timestamptz,
  provider_message_id pg_catalog.text,
  last_error pg_catalog.text,
  sent_at pg_catalog.timestamptz,
  created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_idle_email_queue_session UNIQUE (idle_session_id)
);

-- Existing-Table Column Reconciliation
ALTER TABLE public.idle_email_queue
  ADD COLUMN IF NOT EXISTS retry_count pg_catalog.int4 NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_retry_at pg_catalog.timestamptz,
  ADD COLUMN IF NOT EXISTS provider_message_id pg_catalog.text,
  ADD COLUMN IF NOT EXISTS last_error pg_catalog.text,
  ADD COLUMN IF NOT EXISTS sent_at pg_catalog.timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now();

ALTER TABLE public.idle_email_queue ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_idle_email_queue_claim 
  ON public.idle_email_queue (status, retry_count, next_retry_at, created_at)
  WHERE status IN ('pending', 'sending', 'failed');

CREATE OR REPLACE FUNCTION public.claim_idle_email_queue_batch(
  p_batch_size pg_catalog.int4 DEFAULT 25
)
RETURNS SETOF public.idle_email_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  WITH claimable AS (
    SELECT id
    FROM public.idle_email_queue
    WHERE (
      status = 'pending'
      OR (status = 'failed' AND retry_count < 3 AND (next_retry_at IS NULL OR next_retry_at <= pg_catalog.now()))
      OR (status = 'sending' AND updated_at < pg_catalog.now() - interval '15 minutes')
    )
    ORDER BY created_at ASC
    LIMIT p_batch_size
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.idle_email_queue q
  SET status = 'sending',
      updated_at = pg_catalog.now()
  FROM claimable c
  WHERE q.id = c.id
  RETURNING q.*;
END;
$$;

ALTER FUNCTION public.claim_idle_email_queue_batch(pg_catalog.int4) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_idle_email_queue_batch(pg_catalog.int4) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_idle_email_queue_batch(pg_catalog.int4) TO postgres, service_role;

-- ############################################################################
-- SECTION 8: Hardened Escalation Scheduler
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
  v_settings public.monitor_settings%ROWTYPE;
  v_idle_threshold_seconds pg_catalog.int4;
  v_stage1_seconds pg_catalog.int4;
  v_stage2_seconds pg_catalog.int4;
  v_team_lead_seconds pg_catalog.int4;
  v_session RECORD;
  v_progress pg_catalog.jsonb;
  v_emp_dept pg_catalog.text;
  v_recipient_id pg_catalog.uuid;
  v_recipient_role pg_catalog.text;
  v_recipient_tier pg_catalog.text;
  v_inserted_id pg_catalog.uuid;
  v_existing_id pg_catalog.uuid;
  v_to_email pg_catalog.text;
  v_cc_list pg_catalog.jsonb;
  v_mgr_email pg_catalog.text;
  v_hr_email pg_catalog.text;
  v_admin_email pg_catalog.text;
  v_dispatched_count pg_catalog.int4 := 0;
  v_reconciled_count pg_catalog.int4 := 0;
  v_failed_recipients pg_catalog.int4 := 0;
  v_sessions_processed pg_catalog.int4 := 0;
  v_stale_processed pg_catalog.int4 := 0;
  v_orphans_closed pg_catalog.int4 := 0;
  v_stale_abandoned_closed pg_catalog.int4 := 0;
  v_approval_failures pg_catalog.int4 := 0;
  v_caller_role pg_catalog.text;
BEGIN
  -- 1. Caller Authorization Guard
  IF auth.uid() IS NOT NULL THEN
    v_caller_role := public.current_user_role();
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

  -- 4. Load Dynamic Monitoring Settings
  SELECT * INTO v_settings FROM public.monitor_settings WHERE id = 1;
  IF v_settings.id IS NULL THEN
    v_idle_threshold_seconds := 300;
    v_stage1_seconds := 300;
    v_stage2_seconds := 900;
    v_team_lead_seconds := 600;
  ELSE
    v_idle_threshold_seconds := v_settings.idle_threshold_minutes * 60;
    v_stage1_seconds := v_settings.stage1_alert_minutes * 60;
    v_stage2_seconds := v_settings.stage2_alert_minutes * 60;
    v_team_lead_seconds := GREATEST(v_stage1_seconds, (v_stage1_seconds + v_stage2_seconds) / 2);
  END IF;

  -- 5. Stale Session Sweep (Sessions without telemetry for > 180s freeze escalation)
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

  -- 6. Orphan Session Sweep (Close active/stale sessions whose attendance shift has concluded)
  WITH orphan_candidates AS (
    SELECT s.id, a.clock_out
    FROM public.idle_sessions s
    JOIN public.attendance_records a ON a.id = s.attendance_id
    WHERE s.status IN ('active', 'stale')
      AND a.status = 'completed'
    LIMIT p_batch_size
    FOR UPDATE OF s SKIP LOCKED
  ),
  closed_orphans AS (
    UPDATE public.idle_sessions s
    SET status = 'closed',
        connectivity_state = 'offline',
        idle_end = COALESCE(oc.clock_out, pg_catalog.now()),
        updated_at = pg_catalog.now()
    FROM orphan_candidates oc
    WHERE s.id = oc.id
    RETURNING s.id
  )
  SELECT count(*)::pg_catalog.int4 INTO v_orphans_closed FROM closed_orphans;

  -- 7. Long-Abandoned Stale Session Cleanup (> 14 hours even if attendance left 'working')
  WITH long_abandoned_stale AS (
    SELECT id, last_heartbeat_at
    FROM public.idle_sessions
    WHERE status = 'stale'
      AND last_heartbeat_at < pg_catalog.now() - interval '14 hours'
    LIMIT p_batch_size
    FOR UPDATE SKIP LOCKED
  ),
  closed_stale AS (
    UPDATE public.idle_sessions s
    SET status = 'closed',
        connectivity_state = 'offline',
        idle_end = las.last_heartbeat_at,
        updated_at = pg_catalog.now()
    FROM long_abandoned_stale las
    WHERE s.id = las.id
    RETURNING s.id
  )
  SELECT count(*)::pg_catalog.int4 INTO v_stale_abandoned_closed FROM closed_stale;

  -- 8. Main Escalation Processing Loop
  FOR v_session IN
    SELECT s.id, s.user_id, s.attendance_id, s.idle_start, s.accumulated_idle_seconds, s.channel_progress,
           p.department, u.email AS employee_email
    FROM public.idle_sessions s
    JOIN public.profiles p ON p.id = s.user_id
    JOIN auth.users u ON u.id = s.user_id
    WHERE s.status = 'active'
      AND (
        (v_settings.idle_approval_required IS TRUE 
         AND s.accumulated_idle_seconds >= v_idle_threshold_seconds 
         AND COALESCE((s.channel_progress->>'idle_approval')::pg_catalog.int4, 0) = 0)
        OR (s.accumulated_idle_seconds >= v_stage1_seconds AND COALESCE((s.channel_progress->>'employee')::pg_catalog.int4, 0) = 0)
        OR (s.accumulated_idle_seconds >= v_team_lead_seconds AND COALESCE((s.channel_progress->>'team_lead')::pg_catalog.int4, 0) = 0)
        OR (s.accumulated_idle_seconds >= v_stage2_seconds AND COALESCE((s.channel_progress->>'manager')::pg_catalog.int4, 0) = 0)
        OR (s.accumulated_idle_seconds >= v_stage2_seconds AND COALESCE((s.channel_progress->>'hr')::pg_catalog.int4, 0) = 0)
        OR (s.accumulated_idle_seconds >= v_stage2_seconds AND COALESCE((s.channel_progress->>'stage2_email')::pg_catalog.int4, 0) = 0)
      )
    ORDER BY s.updated_at ASC, s.id ASC
    LIMIT p_batch_size
    FOR UPDATE OF s SKIP LOCKED
  LOOP
    v_sessions_processed := v_sessions_processed + 1;
    v_emp_dept := v_session.department;

    v_progress := COALESCE(
      v_session.channel_progress,
      '{"employee": 0, "team_lead": 0, "manager": 0, "hr": 0, "idle_approval": 0, "stage2_email": 0}'::pg_catalog.jsonb
    );

    -- ========================================================================
    -- IDLE APPROVAL CREATION (Exception-Safe with Failure Counter)
    -- ========================================================================
    IF v_settings.idle_approval_required IS TRUE 
       AND v_session.accumulated_idle_seconds >= v_idle_threshold_seconds 
       AND COALESCE((v_progress->>'idle_approval')::pg_catalog.int4, 0) = 0 THEN

      BEGIN
        INSERT INTO public.idle_approvals (
          idle_session_id, user_id, attendance_id,
          idle_start, required_approver_role, status
        ) VALUES (
          v_session.id, v_session.user_id, v_session.attendance_id,
          v_session.idle_start, v_settings.idle_approvers, 'pending'
        )
        ON CONFLICT (idle_session_id) DO NOTHING;

        v_progress := pg_catalog.jsonb_set(v_progress, '{idle_approval}', '1');
      EXCEPTION WHEN OTHERS THEN
        v_approval_failures := v_approval_failures + 1;
        RAISE WARNING 'idle_approval insert failed for session % (SQLSTATE %): %',
          v_session.id, SQLSTATE, SQLERRM;
        -- NOTE: channel_progress->>'idle_approval' = '2' designates a failed approval row insertion.
        -- It marks the channel handled so an uninsertable row does not starve the batch on repeated runs.
        -- Sessions in this state can be inspected with the read-only monitoring query:
        -- SELECT s.id, s.user_id, s.accumulated_idle_seconds, s.updated_at
        -- FROM public.idle_sessions s
        -- LEFT JOIN public.idle_approvals a ON a.idle_session_id = s.id
        -- WHERE (s.channel_progress->>'idle_approval') = '2' AND a.id IS NULL;
        v_progress := pg_catalog.jsonb_set(v_progress, '{idle_approval}', '2');
      END;
    END IF;

    -- ========================================================================
    -- LEVEL 1: Employee In-Portal Alert (Threshold: v_stage1_seconds)
    -- ========================================================================
    IF v_session.accumulated_idle_seconds >= v_stage1_seconds 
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
    -- LEVEL 2: Team Lead In-Portal Alert (Midpoint: v_team_lead_seconds)
    -- ========================================================================
    IF v_session.accumulated_idle_seconds >= v_team_lead_seconds 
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
        v_progress := pg_catalog.jsonb_set(v_progress, '{team_lead}', '2');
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
    -- LEVEL 3A: Department Manager In-Portal Alert (Threshold: v_stage2_seconds)
    -- ========================================================================
    IF v_session.accumulated_idle_seconds >= v_stage2_seconds 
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
        v_progress := pg_catalog.jsonb_set(v_progress, '{manager}', '2');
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
    -- LEVEL 3B: Independent HR In-Portal Alert (Threshold: v_stage2_seconds)
    -- ========================================================================
    IF v_session.accumulated_idle_seconds >= v_stage2_seconds 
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
        v_progress := pg_catalog.jsonb_set(v_progress, '{hr}', '2');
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

    -- ========================================================================
    -- LEVEL 4 / STAGE 2: Automated Email Escalation (Threshold: v_stage2_seconds)
    -- ========================================================================
    IF v_session.accumulated_idle_seconds >= v_stage2_seconds 
       AND COALESCE((v_progress->>'stage2_email')::pg_catalog.int4, 0) = 0 THEN

      v_to_email := NULL;
      v_cc_list := '[]'::pg_catalog.jsonb;

      IF v_settings.stage2_notify_employee IS TRUE THEN
        v_to_email := NULLIF(trim(v_session.employee_email), '');
      END IF;

      IF v_settings.stage2_cc_manager IS TRUE THEN
        SELECT NULLIF(trim(u.email), '') INTO v_mgr_email
        FROM public.profiles p
        JOIN auth.users u ON u.id = p.id
        WHERE p.department = v_emp_dept AND p.role = 'manager' AND p.is_active = true AND p.id <> v_session.user_id
        ORDER BY p.created_at ASC, p.id ASC LIMIT 1;
        
        IF v_mgr_email IS NOT NULL THEN
          v_cc_list := v_cc_list || pg_catalog.jsonb_build_array(v_mgr_email);
        END IF;
      END IF;

      IF v_settings.stage2_cc_hr IS TRUE THEN
        SELECT NULLIF(trim(u.email), '') INTO v_hr_email
        FROM public.profiles p
        JOIN auth.users u ON u.id = p.id
        WHERE p.role = 'hr' AND p.is_active = true AND p.id <> v_session.user_id
        ORDER BY p.created_at ASC, p.id ASC LIMIT 1;
        
        IF v_hr_email IS NOT NULL THEN
          v_cc_list := v_cc_list || pg_catalog.jsonb_build_array(v_hr_email);
        END IF;
      END IF;

      IF v_settings.stage2_cc_admin IS TRUE THEN
        SELECT NULLIF(trim(u.email), '') INTO v_admin_email
        FROM public.profiles p
        JOIN auth.users u ON u.id = p.id
        WHERE p.role = 'admin' AND p.is_active = true AND p.id <> v_session.user_id
        ORDER BY p.created_at ASC, p.id ASC LIMIT 1;
        
        IF v_admin_email IS NOT NULL THEN
          v_cc_list := v_cc_list || pg_catalog.jsonb_build_array(v_admin_email);
        END IF;
      END IF;

      IF v_to_email IS NULL AND pg_catalog.jsonb_array_length(v_cc_list) > 0 THEN
        v_to_email := v_cc_list->>0;
        v_cc_list := v_cc_list - 0;
      END IF;

      IF v_to_email IS NULL THEN
        v_progress := pg_catalog.jsonb_set(v_progress, '{stage2_email}', '2');
      ELSE
        v_inserted_id := NULL;
        INSERT INTO public.idle_email_queue (
          idle_session_id, user_id, to_email, cc_emails,
          subject, idle_duration_minutes, status
        ) VALUES (
          v_session.id, v_session.user_id, v_to_email, v_cc_list,
          'Workstation Inactivity Notification: ' || (v_session.accumulated_idle_seconds / 60)::pg_catalog.text || ' minutes idle',
          (v_session.accumulated_idle_seconds / 60)::pg_catalog.int4,
          'pending'
        )
        ON CONFLICT (idle_session_id) DO NOTHING
        RETURNING id INTO v_inserted_id;

        IF v_inserted_id IS NOT NULL THEN
          v_progress := pg_catalog.jsonb_set(v_progress, '{stage2_email}', '1');
          v_dispatched_count := v_dispatched_count + 1;
        ELSE
          v_progress := pg_catalog.jsonb_set(v_progress, '{stage2_email}', '1');
          v_reconciled_count := v_reconciled_count + 1;
        END IF;
      END IF;
    END IF;

    -- Persist channel progress
    UPDATE public.idle_sessions
    SET channel_progress = v_progress,
        updated_at = pg_catalog.now()
    WHERE id = v_session.id;

  END LOOP;

  RETURN pg_catalog.json_build_object(
    'status', 'completed',
    'stale_processed', v_stale_processed,
    'orphans_closed', v_orphans_closed,
    'stale_abandoned_closed', v_stale_abandoned_closed,
    'sessions_processed', v_sessions_processed,
    'dispatched', v_dispatched_count,
    'reconciled', v_reconciled_count,
    'unresolved_recipients', v_failed_recipients,
    'approval_failures', v_approval_failures
  )::pg_catalog.jsonb;
END;
$$;

ALTER FUNCTION public.process_pending_idle_escalations(pg_catalog.int4) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.process_pending_idle_escalations(pg_catalog.int4) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_pending_idle_escalations(pg_catalog.int4) TO postgres, service_role;
