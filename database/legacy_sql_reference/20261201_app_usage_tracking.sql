-- ============================================================================
-- MIGRATION: 20261201_app_usage_tracking.sql (Phase 1)
-- Application: Desktop Monitor
-- Purpose:
--   1. Create public.app_usage table for active window app & domain tracking.
--   2. Enable strict RLS:
--        - Users see own data
--        - Team Leads see own department team data (case-insensitive role)
--        - Managers, HR, and Admins see all data (case-insensitive role)
--        - Only active users (account_status = 'active') can insert own rows
--          for their own attendance_records shift.
--   3. Add monitor_settings.app_tracking_enabled (Admin setting) and log
--      changes in monitor_settings_audit via fn_audit_monitor_settings().
-- Idempotent: Yes
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Create public.app_usage table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_usage (
  id pg_catalog.uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id pg_catalog.uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  attendance_id pg_catalog.uuid NOT NULL REFERENCES public.attendance_records(id) ON DELETE CASCADE,
  app_name pg_catalog.text NOT NULL,
  window_title pg_catalog.text,
  domain pg_catalog.text,
  started_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  duration_seconds pg_catalog.int4 NOT NULL DEFAULT 30
    CONSTRAINT ck_app_usage_duration_positive CHECK (duration_seconds > 0 AND duration_seconds <= 86400),
  created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_app_usage_user_started
  ON public.app_usage (user_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_app_usage_attendance
  ON public.app_usage (attendance_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_app_usage_started_at
  ON public.app_usage (started_at);

-- ----------------------------------------------------------------------------
-- 2. RLS & Grants on public.app_usage
-- ----------------------------------------------------------------------------
ALTER TABLE public.app_usage ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.app_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.app_usage TO authenticated;
GRANT ALL ON TABLE public.app_usage TO service_role;

DROP POLICY IF EXISTS "Users can view own app usage" ON public.app_usage;
CREATE POLICY "Users can view own app usage"
  ON public.app_usage
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Team leads can view own team app usage" ON public.app_usage;
CREATE POLICY "Team leads can view own team app usage"
  ON public.app_usage
  FOR SELECT
  TO authenticated
  USING (
    LOWER(pg_catalog.btrim(COALESCE(public.current_user_role(), ''))) = 'team_lead'
    AND public.current_user_department() IS NOT NULL
    AND public.profile_department(user_id) = public.current_user_department()
  );

DROP POLICY IF EXISTS "Managers, HR, and Admins can view all app usage" ON public.app_usage;
CREATE POLICY "Managers, HR, and Admins can view all app usage"
  ON public.app_usage
  FOR SELECT
  TO authenticated
  USING (
    LOWER(pg_catalog.btrim(COALESCE(public.current_user_role(), ''))) IN ('manager', 'hr', 'admin')
  );

DROP POLICY IF EXISTS "Active users can insert own app usage" ON public.app_usage;
CREATE POLICY "Active users can insert own app usage"
  ON public.app_usage
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.account_status = 'active'
        AND COALESCE(p.is_active, true) = true
    )
    AND EXISTS (
      SELECT 1
      FROM public.attendance_records ar
      WHERE ar.id = attendance_id
        AND ar.user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 3. Admin Setting: monitor_settings.app_tracking_enabled + audit trigger update
-- ----------------------------------------------------------------------------
ALTER TABLE public.monitor_settings
  ADD COLUMN IF NOT EXISTS app_tracking_enabled pg_catalog.bool NOT NULL DEFAULT true;

UPDATE public.monitor_settings
SET app_tracking_enabled = COALESCE(app_tracking_enabled, true)
WHERE id = 1;

-- Ensure monitor_settings UPDATE policy accepts case-insensitive 'admin' role
DROP POLICY IF EXISTS "Admin only update monitor settings" ON public.monitor_settings;
CREATE POLICY "Admin only update monitor settings"
  ON public.monitor_settings
  FOR UPDATE
  TO authenticated
  USING (LOWER(pg_catalog.btrim(COALESCE(public.current_user_role(), ''))) = 'admin')
  WITH CHECK (LOWER(pg_catalog.btrim(COALESCE(public.current_user_role(), ''))) = 'admin');

-- Update audit trigger function so app_tracking_enabled edits are audited too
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

    IF OLD.app_tracking_enabled IS DISTINCT FROM NEW.app_tracking_enabled THEN
      v_diff := v_diff || pg_catalog.jsonb_build_object(
        'app_tracking_enabled', pg_catalog.jsonb_build_object('old', OLD.app_tracking_enabled, 'new', NEW.app_tracking_enabled)
      );
    END IF;

    IF v_diff <> '{}'::pg_catalog.jsonb THEN
      INSERT INTO public.monitor_settings_audit (
        changed_by,
        changed_by_email,
        action,
        old_settings,
        new_settings,
        changes_diff
      ) VALUES (
        v_user_id,
        v_user_email,
        'UPDATE_SETTINGS',
        pg_catalog.to_jsonb(OLD),
        pg_catalog.to_jsonb(NEW),
        v_diff
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_audit_monitor_settings() OWNER TO postgres;
