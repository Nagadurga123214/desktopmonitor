-- Phase 2: Employee suspension
BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS suspended_at pg_catalog.timestamptz,
  ADD COLUMN IF NOT EXISTS suspended_until pg_catalog.timestamptz,
  ADD COLUMN IF NOT EXISTS suspension_reason pg_catalog.text,
  ADD COLUMN IF NOT EXISTS suspended_by pg_catalog.uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS ck_profiles_account_status;
ALTER TABLE public.profiles ADD CONSTRAINT ck_profiles_account_status
  CHECK (account_status IN ('pending', 'active', 'disabled', 'suspended'));

-- Protect the new metadata from direct profile updates, including HR updates.
CREATE OR REPLACE FUNCTION public.fn_guard_suspension_metadata()
RETURNS pg_catalog.trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'service_role')
     AND ROW(NEW.suspended_at, NEW.suspended_until, NEW.suspension_reason, NEW.suspended_by)
         IS DISTINCT FROM
         ROW(OLD.suspended_at, OLD.suspended_until, OLD.suspension_reason, OLD.suspended_by) THEN
    RAISE EXCEPTION 'Suspension metadata must be changed through an account lifecycle RPC.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_guard_suspension_metadata() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_suspension_metadata ON public.profiles;
CREATE TRIGGER trg_guard_suspension_metadata
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.fn_guard_suspension_metadata();

CREATE OR REPLACE FUNCTION public.admin_suspend_user(
  p_target_user_id pg_catalog.uuid,
  p_until pg_catalog.timestamptz,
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
  v_caller_status pg_catalog.text;
  v_caller_active pg_catalog.bool;
  v_now pg_catalog.timestamptz := pg_catalog.now();
  v_result pg_catalog.jsonb;
  v_rec public.attendance_records%ROWTYPE;
  v_close_at pg_catalog.timestamptz;
  v_breaks pg_catalog.jsonb;
  v_total_break_seconds pg_catalog.int4;
  v_extra_break pg_catalog.int4;
  v_new_break pg_catalog.jsonb;
  v_total_work_seconds pg_catalog.int4;
  v_reason CONSTANT pg_catalog.text := 'Auto-closed: account suspended';
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT LOWER(pg_catalog.btrim(p.role)), p.account_status, COALESCE(p.is_active, true)
  INTO v_caller_role, v_caller_status, v_caller_active
  FROM public.profiles p
  WHERE p.id = v_caller_id;

  IF NOT FOUND OR v_caller_role <> 'admin' OR v_caller_status <> 'active' OR v_caller_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Access Denied: Only active administrators can suspend accounts.'
      USING ERRCODE = '42501';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'Target user ID is required.' USING ERRCODE = '22004';
  END IF;

  IF p_target_user_id = v_caller_id THEN
    RAISE EXCEPTION 'You cannot suspend your own account.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('attendance_user_' || p_target_user_id::pg_catalog.text)::pg_catalog.int8
  );
  v_now := pg_catalog.clock_timestamp();
  IF p_until IS NOT NULL AND p_until <= pg_catalog.clock_timestamp() THEN
    RAISE EXCEPTION 'Suspension end time must be in the future.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.profiles p
  SET account_status = 'suspended',
      is_active = false,
      suspended_at = v_now,
      suspended_until = p_until,
      suspension_reason = NULLIF(pg_catalog.btrim(p_reason), ''),
      suspended_by = v_caller_id,
      updated_at = v_now
  WHERE p.id = p_target_user_id AND p.account_status = 'active'
  RETURNING pg_catalog.to_jsonb(p.*) INTO v_result;

  IF NOT FOUND THEN
    IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_target_user_id) THEN
      RAISE EXCEPTION 'Target user profile not found.' USING ERRCODE = '02000';
    END IF;
    RAISE EXCEPTION 'Only active accounts can be suspended.' USING ERRCODE = '22023';
  END IF;

  FOR v_rec IN
    SELECT ar.* FROM public.attendance_records ar
    WHERE ar.user_id = p_target_user_id AND ar.status IN ('working', 'on_break')
    ORDER BY ar.clock_in
    FOR UPDATE
  LOOP
    v_close_at := GREATEST(v_now, v_rec.clock_in, v_rec.current_break_start);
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
        notes = pg_catalog.concat_ws(E'\n', NULLIF(ar.notes, ''), v_reason),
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
      v_caller_id
    );

  END LOOP;

  RETURN v_result;
END;
$$;
ALTER FUNCTION public.admin_suspend_user(pg_catalog.uuid, pg_catalog.timestamptz, pg_catalog.text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_suspend_user(pg_catalog.uuid, pg_catalog.timestamptz, pg_catalog.text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_suspend_user(pg_catalog.uuid, pg_catalog.timestamptz, pg_catalog.text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_reinstate_user(p_target_user_id pg_catalog.uuid)
RETURNS pg_catalog.jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id pg_catalog.uuid;
  v_caller_role pg_catalog.text;
  v_caller_status pg_catalog.text;
  v_caller_active pg_catalog.bool;
  v_result pg_catalog.jsonb;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT LOWER(pg_catalog.btrim(p.role)), p.account_status, COALESCE(p.is_active, true)
  INTO v_caller_role, v_caller_status, v_caller_active
  FROM public.profiles p
  WHERE p.id = v_caller_id;

  IF NOT FOUND OR v_caller_role <> 'admin' OR v_caller_status <> 'active' OR v_caller_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Access Denied: Only active administrators can reinstate accounts.'
      USING ERRCODE = '42501';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'Target user ID is required.' USING ERRCODE = '22004';
  END IF;

  UPDATE public.profiles p
  SET account_status = 'active', is_active = true,
      suspended_at = NULL, suspended_until = NULL,
      suspension_reason = NULL, suspended_by = NULL, updated_at = pg_catalog.now()
  WHERE p.id = p_target_user_id AND p.account_status = 'suspended'
  RETURNING pg_catalog.to_jsonb(p.*) INTO v_result;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target account must be suspended.' USING ERRCODE = '22023';
  END IF;


  RETURN v_result;
END;
$$;
ALTER FUNCTION public.admin_reinstate_user(pg_catalog.uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_reinstate_user(pg_catalog.uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reinstate_user(pg_catalog.uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.expire_suspensions()
RETURNS pg_catalog.int4
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count pg_catalog.int4;
BEGIN
  UPDATE public.profiles p
  SET account_status = 'active', is_active = true,
      suspended_at = NULL, suspended_until = NULL,
      suspension_reason = NULL, suspended_by = NULL, updated_at = pg_catalog.now()
  WHERE p.account_status = 'suspended' AND p.suspended_until <= pg_catalog.now();

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
ALTER FUNCTION public.expire_suspensions() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.expire_suspensions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_suspensions() TO postgres, service_role;

DROP FUNCTION IF EXISTS public.admin_list_users();
CREATE OR REPLACE FUNCTION public.admin_list_users()
RETURNS TABLE (
  id pg_catalog.uuid,
  full_name pg_catalog.text,
  email pg_catalog.text,
  role pg_catalog.text,
  designation pg_catalog.text,
  department pg_catalog.text,
  employee_code pg_catalog.text,
  account_status pg_catalog.text,
  is_active pg_catalog.bool,
  approved_by pg_catalog.uuid,
  approved_at pg_catalog.timestamptz,
  created_at pg_catalog.timestamptz,
  updated_at pg_catalog.timestamptz,
  suspended_at pg_catalog.timestamptz,
  suspended_until pg_catalog.timestamptz,
  suspension_reason pg_catalog.text,
  suspended_by pg_catalog.uuid
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id pg_catalog.uuid;
  v_caller_role pg_catalog.text;
  v_caller_status pg_catalog.text;
  v_caller_active pg_catalog.bool;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT LOWER(pg_catalog.btrim(p.role)), p.account_status, COALESCE(p.is_active, true)
  INTO v_caller_role, v_caller_status, v_caller_active
  FROM public.profiles p
  WHERE p.id = v_caller_id;

  IF NOT FOUND OR v_caller_role <> 'admin' OR v_caller_status <> 'active' OR v_caller_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Access Denied: Only active administrators may view user approvals.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM public.expire_suspensions();

  RETURN QUERY
  SELECT
    p.id,
    p.full_name,
    COALESCE(NULLIF(pg_catalog.btrim(p.email), ''), u.email) AS email,
    p.role,
    p.designation,
    p.department,
    p.employee_code,
    p.account_status,
    p.is_active,
    p.approved_by,
    p.approved_at,
    p.created_at,
    p.updated_at,
    p.suspended_at,
    p.suspended_until,
    p.suspension_reason,
    p.suspended_by
  FROM public.profiles p
  LEFT JOIN auth.users u ON u.id = p.id
  ORDER BY
    CASE p.account_status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 WHEN 'suspended' THEN 2 ELSE 3 END ASC,
    p.created_at DESC;
END;
$$;
ALTER FUNCTION public.admin_list_users() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_list_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_approve_user(
  p_target_user_id pg_catalog.uuid,
  p_role pg_catalog.text,
  p_designation pg_catalog.text,
  p_department pg_catalog.text,
  p_employee_code pg_catalog.text
)
RETURNS pg_catalog.jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id pg_catalog.uuid;
  v_caller_role pg_catalog.text;
  v_caller_status pg_catalog.text;
  v_caller_active pg_catalog.bool;
  v_role pg_catalog.text;
  v_designation pg_catalog.text;
  v_department pg_catalog.text;
  v_employee_code pg_catalog.text;
  v_now pg_catalog.timestamptz := pg_catalog.now();
  v_result pg_catalog.jsonb;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT LOWER(pg_catalog.btrim(p.role)), p.account_status, COALESCE(p.is_active, true)
  INTO v_caller_role, v_caller_status, v_caller_active
  FROM public.profiles p
  WHERE p.id = v_caller_id;

  IF NOT FOUND OR v_caller_role <> 'admin' OR v_caller_status <> 'active' OR v_caller_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Access Denied: Only active administrators can approve users or change roles.'
      USING ERRCODE = '42501';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'Target user ID is required.' USING ERRCODE = '22004';
  END IF;

  v_role := LOWER(pg_catalog.btrim(COALESCE(p_role, '')));
  IF v_role NOT IN ('employee', 'team_lead', 'hr', 'manager', 'admin') THEN
    RAISE EXCEPTION 'Invalid role "%". Allowed roles: employee, team_lead, hr, manager, admin.', p_role
      USING ERRCODE = '22023';
  END IF;

  IF p_target_user_id = v_caller_id AND v_role <> 'admin' THEN
    RAISE EXCEPTION 'Administrators cannot downgrade their own admin role.'
      USING ERRCODE = '42501';
  END IF;

  v_designation := NULLIF(pg_catalog.btrim(COALESCE(p_designation, '')), '');
  v_department := NULLIF(pg_catalog.btrim(COALESCE(p_department, '')), '');
  v_employee_code := NULLIF(pg_catalog.btrim(COALESCE(p_employee_code, '')), '');

  UPDATE public.profiles p
  SET role = v_role,
      designation = v_designation,
      department = v_department,
      employee_code = v_employee_code,
      account_status = 'active',
      is_active = true,
      suspended_at = NULL,
      suspended_until = NULL,
      suspension_reason = NULL,
      suspended_by = NULL,
      approved_by = v_caller_id,
      approved_at = v_now,
      updated_at = v_now
  WHERE p.id = p_target_user_id
  RETURNING pg_catalog.to_jsonb(p.*) INTO v_result;

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'Target user profile not found.' USING ERRCODE = '02000';
  END IF;

  RETURN v_result;
END;
$$;
ALTER FUNCTION public.admin_approve_user(pg_catalog.uuid, pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_approve_user(pg_catalog.uuid, pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_user(pg_catalog.uuid, pg_catalog.text, pg_catalog.text, pg_catalog.text, pg_catalog.text) TO authenticated;

CREATE OR REPLACE FUNCTION public.manage_attendance(p_action pg_catalog.text)
RETURNS pg_catalog.jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id pg_catalog.uuid;
  v_today_work_date pg_catalog.date;
  v_record public.attendance_records%ROWTYPE;
  v_break_duration pg_catalog.int4;
  v_total_work pg_catalog.int4;
  v_new_break pg_catalog.jsonb;
  v_result pg_catalog.jsonb;
BEGIN
  -- 1. Validate authenticated caller identity
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to manage attendance.';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('attendance_user_' || v_user_id::pg_catalog.text)::pg_catalog.int8
  );

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_user_id AND p.account_status = 'active' AND COALESCE(p.is_active, true)
  ) THEN
    RAISE EXCEPTION 'Your account is not active.' USING ERRCODE = '42501';
  END IF;

  -- 2. Validate allowed actions strictly
  IF p_action NOT IN ('start_work', 'start_break', 'end_break', 'end_work') THEN
    RAISE EXCEPTION 'Invalid attendance action: %. Allowed actions are start_work, start_break, end_break, end_work.', p_action;
  END IF;

  -- 3. Consistent date calculation in Asia/Kolkata (IST)
  v_today_work_date := (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::pg_catalog.date;

  -- 4. Concurrency Protection:
  -- Acquire transaction-scoped advisory lock for this user.
  -- Serializes simultaneous concurrent requests across midnight boundaries.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('attendance_user_' || v_user_id::pg_catalog.text)::pg_catalog.int8
  );

  -- ============================================================
  -- ACTION: start_work
  -- ============================================================
  IF p_action = 'start_work' THEN
    -- Check 1: Ensure there is no active ongoing shift (e.g. overnight shift still in progress)
    SELECT * INTO v_record
    FROM public.attendance_records
    WHERE user_id = v_user_id AND status IN ('working', 'on_break')
    ORDER BY clock_in DESC
    LIMIT 1
    FOR UPDATE;

    IF v_record.id IS NOT NULL THEN
      RAISE EXCEPTION 'An active work shift is already in progress. Please conclude your ongoing shift before starting a new one.';
    END IF;

    -- Check 2: Prevent duplicate attendance records for the current work date
    SELECT * INTO v_record
    FROM public.attendance_records
    WHERE user_id = v_user_id AND work_date = v_today_work_date
    FOR UPDATE;

    IF v_record.id IS NOT NULL THEN
      RAISE EXCEPTION 'Work shift has already been started for today.';
    END IF;

    -- Concurrency guard: handled with unique_violation trap
    BEGIN
      INSERT INTO public.attendance_records (
        user_id,
        work_date,
        status,
        clock_in,
        total_break_seconds,
        breaks,
        created_at,
        updated_at
      )
      VALUES (
        v_user_id,
        v_today_work_date,
        'working',
        pg_catalog.now(),
        0,
        '[]'::pg_catalog.jsonb,
        pg_catalog.now(),
        pg_catalog.now()
      )
      RETURNING pg_catalog.to_jsonb(attendance_records.*) INTO v_result;

      IF v_result IS NULL THEN
        RAISE EXCEPTION 'Work shift has already been started for today.';
      END IF;

      RETURN v_result;
    EXCEPTION
      WHEN unique_violation THEN
        RAISE EXCEPTION 'Work shift has already been started for today.';
    END;

  -- ============================================================
  -- ACTIONS: start_break, end_break, end_work
  -- Locate the employee's active attendance record even if it started on the previous calendar date
  -- ============================================================
  ELSE
    -- Find the currently active shift (status: 'working' or 'on_break')
    SELECT * INTO v_record
    FROM public.attendance_records
    WHERE user_id = v_user_id AND status IN ('working', 'on_break')
    ORDER BY clock_in DESC
    LIMIT 1
    FOR UPDATE;

    -- ----------------------------------------------------------
    -- ACTION: start_break
    -- ----------------------------------------------------------
    IF p_action = 'start_break' THEN
      IF v_record.id IS NULL THEN
        -- Check if shift for today was already completed
        IF EXISTS (
          SELECT 1 FROM public.attendance_records
          WHERE user_id = v_user_id AND work_date = v_today_work_date AND status = 'completed'
        ) THEN
          RAISE EXCEPTION 'Cannot start a break after the work shift has ended.';
        END IF;
        RAISE EXCEPTION 'Cannot start break before starting work.';
      END IF;

      IF v_record.status = 'on_break' THEN
        RAISE EXCEPTION 'A break is already active. End the current break before starting another.';
      END IF;

      IF v_record.status != 'working' THEN
        RAISE EXCEPTION 'Cannot start break in current shift status: %', v_record.status;
      END IF;

      UPDATE public.attendance_records
      SET status = 'on_break',
          current_break_start = pg_catalog.now(),
          updated_at = pg_catalog.now()
      WHERE id = v_record.id
      RETURNING pg_catalog.to_jsonb(attendance_records.*) INTO v_result;

      RETURN v_result;

    -- ----------------------------------------------------------
    -- ACTION: end_break
    -- ----------------------------------------------------------
    ELSIF p_action = 'end_break' THEN
      IF v_record.id IS NULL THEN
        RAISE EXCEPTION 'Cannot end break before starting work.';
      END IF;

      IF v_record.status != 'on_break' OR v_record.current_break_start IS NULL THEN
        RAISE EXCEPTION 'No active break found to end.';
      END IF;

      -- Calculate duration of this break in seconds
      -- GREATEST and EXTRACT are special PostgreSQL language constructs and must not be schema-prefixed
      v_break_duration := GREATEST(
        0,
        EXTRACT(epoch FROM (pg_catalog.now() - v_record.current_break_start))::pg_catalog.int4
      );

      -- Format break interval object
      v_new_break := pg_catalog.jsonb_build_object(
        'break_number', pg_catalog.jsonb_array_length(v_record.breaks) + 1,
        'start_time', v_record.current_break_start,
        'end_time', pg_catalog.now(),
        'duration_seconds', v_break_duration
      );

      UPDATE public.attendance_records
      SET status = 'working',
          current_break_start = NULL,
          total_break_seconds = v_record.total_break_seconds + v_break_duration,
          breaks = pg_catalog.jsonb_concat(v_record.breaks, pg_catalog.jsonb_build_array(v_new_break)),
          updated_at = pg_catalog.now()
      WHERE id = v_record.id
      RETURNING pg_catalog.to_jsonb(attendance_records.*) INTO v_result;

      RETURN v_result;

    -- ----------------------------------------------------------
    -- ACTION: end_work
    -- ----------------------------------------------------------
    ELSIF p_action = 'end_work' THEN
      IF v_record.id IS NULL THEN
        -- Check if shift for today was already completed
        IF EXISTS (
          SELECT 1 FROM public.attendance_records
          WHERE user_id = v_user_id AND work_date = v_today_work_date AND status = 'completed'
        ) THEN
          RAISE EXCEPTION 'Work shift for today has already been ended.';
        END IF;
        RAISE EXCEPTION 'Cannot end work before starting work.';
      END IF;

      IF v_record.status = 'on_break' THEN
        RAISE EXCEPTION 'Cannot end work while on break. Please end your break first.';
      END IF;

      IF v_record.status != 'working' THEN
        RAISE EXCEPTION 'Cannot end work in current shift status: %', v_record.status;
      END IF;

      -- Calculate net working duration excluding all break time
      -- GREATEST and EXTRACT are special PostgreSQL language constructs and must not be schema-prefixed
      v_total_work := GREATEST(
        0,
        EXTRACT(epoch FROM (pg_catalog.now() - v_record.clock_in))::pg_catalog.int4 - v_record.total_break_seconds
      );

      UPDATE public.attendance_records
      SET status = 'completed',
          clock_out = pg_catalog.now(),
          total_work_seconds = v_total_work,
          updated_at = pg_catalog.now()
      WHERE id = v_record.id
      RETURNING pg_catalog.to_jsonb(attendance_records.*) INTO v_result;

      RETURN v_result;
    END IF;
  END IF;

  RETURN NULL;
END;
$$;
ALTER FUNCTION public.manage_attendance(pg_catalog.text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.manage_attendance(pg_catalog.text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manage_attendance(pg_catalog.text) TO authenticated;

-- Without pg_cron, an admin can reinstate manually; opening User Approvals
-- also expires timed suspensions. There is no background expiry in that case.
DO $$
DECLARE
  v_job_id pg_catalog.int8;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      FOR v_job_id IN SELECT jobid FROM cron.job WHERE jobname = 'expire-user-suspensions'
      LOOP
        PERFORM cron.unschedule(v_job_id);
      END LOOP;
      PERFORM cron.schedule('expire-user-suspensions', '*/5 * * * *', 'SELECT public.expire_suspensions();');
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Could not schedule suspension expiry: %', SQLERRM;
    END;
  END IF;
END;
$$;

-- Refresh the API schema after the new RPCs commit.
NOTIFY pgrst, 'reload schema';

COMMIT;

-- Verification (read-only):
-- SELECT id, account_status, suspended_at, suspended_until FROM public.profiles WHERE account_status = 'suspended';
-- SELECT has_function_privilege('authenticated', 'public.expire_suspensions()', 'EXECUTE'); -- false
-- With pg_cron: SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'expire-user-suspensions';
-- Rollback: unschedule the job, explicitly resolve suspended accounts, restore the
-- previous admin_list_users, admin_approve_user and manage_attendance definitions,
-- then remove the suspension RPCs, metadata trigger/function and columns, and
-- restore the prior status constraint. Preserve attendance and correction history.
