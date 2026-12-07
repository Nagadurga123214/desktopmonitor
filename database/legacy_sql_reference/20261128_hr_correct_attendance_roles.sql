-- ============================================================================
-- MIGRATION: 20261128_hr_correct_attendance_roles.sql
-- Application: Desktop Monitor
-- Purpose: Allow active hr, manager, and admin roles (case-insensitive) to
--          correct employee attendance check-out times via hr_correct_attendance(),
--          while keeping employees and team_leads blocked.
-- Idempotent: Yes (CREATE OR REPLACE FUNCTION)
-- ============================================================================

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

  v_caller_role := LOWER(pg_catalog.btrim(COALESCE(public.current_user_role(), '')));
  IF v_caller_role NOT IN ('hr', 'manager', 'admin') THEN
    RAISE EXCEPTION 'Access Denied: Only active HR, Manager, or Admin users may correct attendance check-out times.'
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

  -- Prevent HR and Manager from correcting their own attendance record (Admin override permitted)
  IF v_target_user_id = v_caller_id AND v_caller_role <> 'admin' THEN
    RAISE EXCEPTION 'You cannot correct your own attendance record.'
      USING ERRCODE = '42501';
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
