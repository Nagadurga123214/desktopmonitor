-- ============================================================================
-- MIGRATION: 20261127_attendance_autoclose_and_corrections.sql (reviewed)
-- Application: Desktop Monitor
-- Purpose: Auto-close stale attendance shifts (>14h) with 9h credit,
--          HR/Admin check-out correction RPC, and an audit trail table.
-- Timezone: Asia/Kolkata (IST)
-- Idempotent: Yes
-- Changes vs. first draft:
--   1. Lock order fixed: advisory lock FIRST, then row lock (same order as
--      manage_attendance), so the two can never deadlock.
--   2. auto_close_stale_attendance() takes NO parameters. Thresholds are fixed
--      at 14h / 9h so no caller can choose their own credit hours.
-- Paste this ENTIRE file into the Supabase SQL Editor and run once.
-- Requires: public.current_user_role() (created by 20261126_attendance_visibility.sql)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend public.attendance_records with auto-close and HR correction columns
-- ----------------------------------------------------------------------------
ALTER TABLE public.attendance_records
  ADD COLUMN IF NOT EXISTS auto_closed pg_catalog.bool NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS close_type pg_catalog.text,
  ADD COLUMN IF NOT EXISTS corrected_by pg_catalog.uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS corrected_at pg_catalog.timestamptz,
  ADD COLUMN IF NOT EXISTS correction_reason pg_catalog.text;

ALTER TABLE public.attendance_records
  DROP CONSTRAINT IF EXISTS ck_attendance_records_close_type;
ALTER TABLE public.attendance_records
  ADD CONSTRAINT ck_attendance_records_close_type
  CHECK (close_type IS NULL OR close_type IN ('manual', 'auto', 'hr_corrected'));

-- ----------------------------------------------------------------------------
-- 2. Audit log table: public.attendance_corrections
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance_corrections (
  id pg_catalog.uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id pg_catalog.uuid NOT NULL REFERENCES public.attendance_records(id) ON DELETE CASCADE,
  user_id pg_catalog.uuid NOT NULL,
  action pg_catalog.text NOT NULL CHECK (action IN ('auto_close', 'hr_correction')),
  old_status pg_catalog.text,
  old_clock_out pg_catalog.timestamptz,
  new_clock_out pg_catalog.timestamptz NOT NULL,
  old_total_work_seconds pg_catalog.int4,
  new_total_work_seconds pg_catalog.int4,
  reason pg_catalog.text NOT NULL,
  performed_by pg_catalog.uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_attendance_corrections_attendance_id
  ON public.attendance_corrections (attendance_id);

CREATE INDEX IF NOT EXISTS idx_attendance_corrections_user_created
  ON public.attendance_corrections (user_id, created_at DESC);

ALTER TABLE public.attendance_corrections ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.attendance_corrections FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.attendance_corrections TO authenticated;

DROP POLICY IF EXISTS "Users can view own attendance corrections" ON public.attendance_corrections;
CREATE POLICY "Users can view own attendance corrections"
  ON public.attendance_corrections
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "HR, Admin, and Manager can view all attendance corrections" ON public.attendance_corrections;
CREATE POLICY "HR, Admin, and Manager can view all attendance corrections"
  ON public.attendance_corrections
  FOR SELECT
  TO authenticated
  USING (public.current_user_role() IN ('hr', 'admin', 'manager'));

-- ----------------------------------------------------------------------------
-- 3. Internal auto-close function (NOT granted to authenticated)
--    Lock order: advisory lock first, then row lock (same as manage_attendance)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auto_close_stale_attendance_internal(
  p_threshold_hours pg_catalog.int4 DEFAULT 14,
  p_credit_hours pg_catalog.int4 DEFAULT 9,
  p_user pg_catalog.uuid DEFAULT NULL
)
RETURNS TABLE (
  attendance_id pg_catalog.uuid,
  user_id pg_catalog.uuid,
  work_date pg_catalog.date,
  clock_out pg_catalog.timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_cutoff pg_catalog.timestamptz;
  v_candidate pg_catalog.record;
  v_rec public.attendance_records%ROWTYPE;
  v_close_at pg_catalog.timestamptz;
  v_breaks pg_catalog.jsonb;
  v_total_break_seconds pg_catalog.int4;
  v_extra_break pg_catalog.int4;
  v_new_break pg_catalog.jsonb;
  v_total_work_seconds pg_catalog.int4;
  v_reason pg_catalog.text;
BEGIN
  IF p_threshold_hours IS NULL OR p_threshold_hours <= 0 THEN
    RAISE EXCEPTION 'p_threshold_hours must be greater than 0.' USING ERRCODE = '22023';
  END IF;

  IF p_credit_hours IS NULL OR p_credit_hours <= 0 OR p_credit_hours > p_threshold_hours THEN
    RAISE EXCEPTION 'p_credit_hours must be > 0 and <= p_threshold_hours.' USING ERRCODE = '22023';
  END IF;

  v_cutoff := pg_catalog.now() - pg_catalog.make_interval(hours => p_threshold_hours);
  v_reason := 'Auto-closed: no check-out recorded within ' || p_threshold_hours::pg_catalog.text || ' hours';

  -- Step 1: find candidates WITHOUT locking rows
  FOR v_candidate IN
    SELECT ar.id AS cid, ar.user_id AS cuid
    FROM public.attendance_records ar
    WHERE ar.status IN ('working', 'on_break')
      AND ar.clock_in < v_cutoff
      AND (p_user IS NULL OR ar.user_id = p_user)
    ORDER BY ar.clock_in ASC
  LOOP
    -- Step 2: advisory lock first (same key as manage_attendance)
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('attendance_user_' || v_candidate.cuid::pg_catalog.text)::pg_catalog.int8
    );

    -- Step 3: row lock, re-verifying the record is still stale and active
    SELECT ar.* INTO v_rec
    FROM public.attendance_records ar
    WHERE ar.id = v_candidate.cid
      AND ar.status IN ('working', 'on_break')
      AND ar.clock_in < v_cutoff
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_close_at := v_rec.clock_in + pg_catalog.make_interval(hours => p_credit_hours);
    v_breaks := COALESCE(v_rec.breaks, '[]'::pg_catalog.jsonb);
    v_total_break_seconds := COALESCE(v_rec.total_break_seconds, 0);

    IF v_rec.status = 'on_break' AND v_rec.current_break_start IS NOT NULL THEN
      IF v_rec.current_break_start < v_close_at THEN
        v_extra_break := GREATEST(
          0,
          EXTRACT(epoch FROM (v_close_at - v_rec.current_break_start))::pg_catalog.int4
        );
        v_new_break := pg_catalog.jsonb_build_object(
          'break_number', pg_catalog.jsonb_array_length(v_breaks) + 1,
          'start_time', v_rec.current_break_start,
          'end_time', v_close_at,
          'duration_seconds', v_extra_break
        );
        v_breaks := pg_catalog.jsonb_concat(v_breaks, pg_catalog.jsonb_build_array(v_new_break));
        v_total_break_seconds := v_total_break_seconds + v_extra_break;
      END IF;
      -- If the open break started at/after the close time it is discarded
      -- (current_break_start is cleared in the UPDATE below).
    END IF;

    v_total_work_seconds := GREATEST(
      0,
      EXTRACT(epoch FROM (v_close_at - v_rec.clock_in))::pg_catalog.int4 - v_total_break_seconds
    );

    UPDATE public.attendance_records ar
    SET status = 'completed',
        clock_out = v_close_at,
        current_break_start = NULL,
        breaks = v_breaks,
        total_break_seconds = v_total_break_seconds,
        total_work_seconds = v_total_work_seconds,
        auto_closed = true,
        close_type = 'auto',
        updated_at = pg_catalog.now()
    WHERE ar.id = v_rec.id;

    INSERT INTO public.attendance_corrections (
      attendance_id,
      user_id,
      action,
      old_status,
      old_clock_out,
      new_clock_out,
      old_total_work_seconds,
      new_total_work_seconds,
      reason,
      performed_by
    ) VALUES (
      v_rec.id,
      v_rec.user_id,
      'auto_close',
      v_rec.status,
      v_rec.clock_out,
      v_close_at,
      v_rec.total_work_seconds,
      v_total_work_seconds,
      v_reason,
      NULL
    );

    attendance_id := v_rec.id;
    user_id := v_rec.user_id;
    work_date := v_rec.work_date;
    clock_out := v_close_at;
    RETURN NEXT;
  END LOOP;
END;
$$;

ALTER FUNCTION public.auto_close_stale_attendance_internal(pg_catalog.int4, pg_catalog.int4, pg_catalog.uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.auto_close_stale_attendance_internal(pg_catalog.int4, pg_catalog.int4, pg_catalog.uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_close_stale_attendance_internal(pg_catalog.int4, pg_catalog.int4, pg_catalog.uuid) TO postgres, service_role;

-- ----------------------------------------------------------------------------
-- 4. Wrapper RPC for authenticated callers: public.auto_close_stale_attendance()
--    NO parameters: thresholds are fixed (14h threshold, 9h credit).
--    HR / Admin: closes stale shifts for all users.
--    Other roles: closes only the caller's own stale shift.
-- ----------------------------------------------------------------------------
-- Remove the old parameterised version if it was ever created
DROP FUNCTION IF EXISTS public.auto_close_stale_attendance(pg_catalog.int4, pg_catalog.int4);

CREATE OR REPLACE FUNCTION public.auto_close_stale_attendance()
RETURNS TABLE (
  attendance_id pg_catalog.uuid,
  user_id pg_catalog.uuid,
  work_date pg_catalog.date,
  clock_out pg_catalog.timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id pg_catalog.uuid;
  v_caller_role pg_catalog.text;
  v_target_user pg_catalog.uuid;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  v_caller_role := public.current_user_role();
  IF v_caller_role IN ('hr', 'admin') THEN
    v_target_user := NULL;
  ELSE
    v_target_user := v_caller_id;
  END IF;

  RETURN QUERY
  SELECT t.attendance_id, t.user_id, t.work_date, t.clock_out
  FROM public.auto_close_stale_attendance_internal(14, 9, v_target_user) AS t;
END;
$$;

ALTER FUNCTION public.auto_close_stale_attendance() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.auto_close_stale_attendance() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auto_close_stale_attendance() TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. HR / Admin check-out correction RPC: public.hr_correct_attendance
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.hr_correct_attendance(
  p_attendance_id pg_catalog.uuid,
  p_clock_out pg_catalog.timestamptz,
  p_reason pg_catalog.text
)
RETURNS pg_catalog.jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id pg_catalog.uuid;
  v_caller_role pg_catalog.text;
  v_reason pg_catalog.text;
  v_now pg_catalog.timestamptz := pg_catalog.now();
  v_target_user_id pg_catalog.uuid;
  v_rec public.attendance_records%ROWTYPE;
  v_breaks pg_catalog.jsonb;
  v_total_break_seconds pg_catalog.int4;
  v_last_break_end pg_catalog.timestamptz;
  v_extra_break pg_catalog.int4;
  v_new_break pg_catalog.jsonb;
  v_new_total_work pg_catalog.int4;
  v_result pg_catalog.jsonb;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  v_caller_role := public.current_user_role();
  IF v_caller_role IS NULL OR v_caller_role NOT IN ('hr', 'admin') THEN
    RAISE EXCEPTION 'Access Denied: Only active HR or Admin users may correct attendance check-out times.'
      USING ERRCODE = '42501';
  END IF;

  IF p_attendance_id IS NULL THEN
    RAISE EXCEPTION 'Attendance record ID is required.' USING ERRCODE = '22004';
  END IF;

  IF p_clock_out IS NULL THEN
    RAISE EXCEPTION 'Corrected check-out time is required.' USING ERRCODE = '22004';
  END IF;

  v_reason := pg_catalog.btrim(COALESCE(p_reason, ''));
  IF pg_catalog.char_length(v_reason) < 5 THEN
    RAISE EXCEPTION 'Correction reason must be at least 5 characters.' USING ERRCODE = '22023';
  END IF;

  IF p_clock_out > v_now THEN
    RAISE EXCEPTION 'Corrected check-out time cannot be in the future.' USING ERRCODE = '22023';
  END IF;

  -- Resolve target user first so the advisory lock is taken before the row lock
  SELECT ar.user_id INTO v_target_user_id
  FROM public.attendance_records ar
  WHERE ar.id = p_attendance_id;

  IF v_target_user_id IS NULL THEN
    RAISE EXCEPTION 'Attendance record not found.' USING ERRCODE = '02000';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('attendance_user_' || v_target_user_id::pg_catalog.text)::pg_catalog.int8
  );

  SELECT ar.* INTO v_rec
  FROM public.attendance_records ar
  WHERE ar.id = p_attendance_id
  FOR UPDATE;

  IF v_rec.id IS NULL THEN
    RAISE EXCEPTION 'Attendance record not found.' USING ERRCODE = '02000';
  END IF;

  IF p_clock_out <= v_rec.clock_in THEN
    RAISE EXCEPTION 'Corrected check-out time must be after clock-in time.' USING ERRCODE = '22023';
  END IF;

  v_breaks := COALESCE(v_rec.breaks, '[]'::pg_catalog.jsonb);
  v_total_break_seconds := COALESCE(v_rec.total_break_seconds, 0);

  IF pg_catalog.jsonb_array_length(v_breaks) > 0 THEN
    SELECT MAX((elem->>'end_time')::pg_catalog.timestamptz)
    INTO v_last_break_end
    FROM pg_catalog.jsonb_array_elements(v_breaks) AS elem
    WHERE elem->>'end_time' IS NOT NULL;

    IF v_last_break_end IS NOT NULL AND p_clock_out < v_last_break_end THEN
      RAISE EXCEPTION 'Corrected check-out time cannot be earlier than the last completed break end time.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_rec.status = 'on_break' AND v_rec.current_break_start IS NOT NULL THEN
    IF v_rec.current_break_start > p_clock_out THEN
      RAISE EXCEPTION 'Corrected check-out time cannot be earlier than the active break start time.'
        USING ERRCODE = '22023';
    END IF;

    v_extra_break := GREATEST(
      0,
      EXTRACT(epoch FROM (p_clock_out - v_rec.current_break_start))::pg_catalog.int4
    );
    v_new_break := pg_catalog.jsonb_build_object(
      'break_number', pg_catalog.jsonb_array_length(v_breaks) + 1,
      'start_time', v_rec.current_break_start,
      'end_time', p_clock_out,
      'duration_seconds', v_extra_break
    );
    v_breaks := pg_catalog.jsonb_concat(v_breaks, pg_catalog.jsonb_build_array(v_new_break));
    v_total_break_seconds := v_total_break_seconds + v_extra_break;
  END IF;

  v_new_total_work := GREATEST(
    0,
    EXTRACT(epoch FROM (p_clock_out - v_rec.clock_in))::pg_catalog.int4 - v_total_break_seconds
  );

  UPDATE public.attendance_records ar
  SET status = 'completed',
      clock_out = p_clock_out,
      current_break_start = NULL,
      breaks = v_breaks,
      total_break_seconds = v_total_break_seconds,
      total_work_seconds = v_new_total_work,
      close_type = 'hr_corrected',
      corrected_by = v_caller_id,
      corrected_at = v_now,
      correction_reason = v_reason,
      updated_at = v_now
  WHERE ar.id = v_rec.id
  RETURNING pg_catalog.to_jsonb(ar.*) INTO v_result;

  INSERT INTO public.attendance_corrections (
    attendance_id,
    user_id,
    action,
    old_status,
    old_clock_out,
    new_clock_out,
    old_total_work_seconds,
    new_total_work_seconds,
    reason,
    performed_by,
    created_at
  ) VALUES (
    v_rec.id,
    v_rec.user_id,
    'hr_correction',
    v_rec.status,
    v_rec.clock_out,
    p_clock_out,
    v_rec.total_work_seconds,
    v_new_total_work,
    v_reason,
    v_caller_id,
    v_now
  );

  RETURN v_result;
END;
$$;

ALTER FUNCTION public.hr_correct_attendance(pg_catalog.uuid, pg_catalog.timestamptz, pg_catalog.text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.hr_correct_attendance(pg_catalog.uuid, pg_catalog.timestamptz, pg_catalog.text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hr_correct_attendance(pg_catalog.uuid, pg_catalog.timestamptz, pg_catalog.text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Optional pg_cron schedule (COMMENTED OUT)
--    Enable the pg_cron extension in Supabase first, then uncomment.
--    Without it, stale shifts close when HR/Admin or the employee opens the app.
-- ----------------------------------------------------------------------------
-- SELECT cron.schedule(
--   'auto-close-stale-attendance',
--   '*/15 * * * *',
--   $$SELECT public.auto_close_stale_attendance_internal(14, 9, NULL);$$
-- );
