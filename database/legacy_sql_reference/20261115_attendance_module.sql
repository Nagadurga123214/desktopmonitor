-- ============================================================
-- HARDENED ATTENDANCE MODULE SCHEMA & SECURITY POLICIES
-- Application: Desktop Monitor
-- Module: Employee Attendance Management
-- Security Profile: Principle of Least Privilege & Defended RPC
-- Timezone: Asia/Kolkata (IST)
-- Shift Support: Full Overnight Shift & Midnight Boundary Crossing
-- PostgreSQL Compatibility: Handled special expressions (GREATEST, EXTRACT)
-- ============================================================

-- ------------------------------------------------------------
-- 1. Table Creation: public.attendance_records
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance_records (
  id pg_catalog.uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id pg_catalog.uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Consistent date evaluated in Asia/Kolkata (IST)
  work_date pg_catalog.date NOT NULL DEFAULT ((pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::pg_catalog.date),
  status pg_catalog.text NOT NULL CHECK (status IN ('working', 'on_break', 'completed')) DEFAULT 'working',
  clock_in pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  clock_out pg_catalog.timestamptz,
  current_break_start pg_catalog.timestamptz,
  total_break_seconds pg_catalog.int4 NOT NULL DEFAULT 0,
  total_work_seconds pg_catalog.int4,
  breaks pg_catalog.jsonb NOT NULL DEFAULT '[]'::pg_catalog.jsonb,
  notes pg_catalog.text,
  created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  
  -- Database constraint: Guarantees an employee can have at most one attendance record per calendar date
  CONSTRAINT uq_attendance_user_work_date UNIQUE (user_id, work_date)
);

-- ------------------------------------------------------------
-- 2. Performance Indexes
-- ------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_attendance_user_date 
  ON public.attendance_records (user_id, work_date DESC);

CREATE INDEX IF NOT EXISTS idx_attendance_status 
  ON public.attendance_records (status);

CREATE INDEX IF NOT EXISTS idx_attendance_user_active 
  ON public.attendance_records (user_id, clock_in DESC) 
  WHERE status IN ('working', 'on_break');

-- ------------------------------------------------------------
-- 3. Row Level Security (RLS) Configuration
-- ------------------------------------------------------------
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;

-- Clean up any existing legacy policies on this table
DROP POLICY IF EXISTS "Employees can view own attendance" ON public.attendance_records;
DROP POLICY IF EXISTS "Employees can insert own attendance" ON public.attendance_records;
DROP POLICY IF EXISTS "Employees can update own attendance" ON public.attendance_records;
DROP POLICY IF EXISTS "Employees can delete own attendance" ON public.attendance_records;

-- Employees have SELECT access ONLY to their own records.
-- Direct INSERT, UPDATE, and DELETE policies are completely omitted.
CREATE POLICY "Employees can view own attendance"
  ON public.attendance_records
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- Explicitly revoke all DML from public and anon
REVOKE ALL ON TABLE public.attendance_records FROM PUBLIC, anon;

-- Explicitly restrict authenticated users to SELECT only (No direct INSERT/UPDATE/DELETE via PostgREST)
REVOKE ALL ON TABLE public.attendance_records FROM authenticated;
GRANT SELECT ON TABLE public.attendance_records TO authenticated;

-- ------------------------------------------------------------
-- 4. Hardened State-Transition RPC Function: manage_attendance
-- ------------------------------------------------------------
-- Runs with SECURITY DEFINER and SET search_path = '' to eliminate search path injection attacks.
-- Direct mutations are blocked on the table; all attendance actions MUST flow through this RPC.
-- Supports overnight shifts crossing midnight by resolving active shifts by status rather than calendar date alone.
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

-- ------------------------------------------------------------
-- 5. RPC Function Permissions Hardening
-- ------------------------------------------------------------
-- Revoke execution from PUBLIC and anon.
-- Grant execution ONLY to authenticated users.
REVOKE ALL ON FUNCTION public.manage_attendance(pg_catalog.text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manage_attendance(pg_catalog.text) TO authenticated;
