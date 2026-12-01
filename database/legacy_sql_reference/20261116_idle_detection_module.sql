-- ============================================================================
-- SUPABASE MIGRATION: IDLE DETECTION & ALERT ESCALATION MODULE (FINAL SECURITY CORRECTIONS)
-- Application: Desktop Monitor
-- Module: Workstation Idle Inactivity Tracking & Multi-Tier Escalation
-- Target Schema: public
-- Extensions Required: "pgcrypto"
-- Dependencies: auth.users, public.profiles, public.attendance_records
-- Security Profile: Principle of Least Privilege, Defended RPCs, Non-Bypassable Triggers
-- Timezone: Asia/Kolkata (IST)
-- Status: REVISION 7 (static-reviewed). Run in Supabase SQL Editor as postgres.
-- Rev 7: recipient-bound alert authorization; attendance trigger no longer resolves
--        alerts (it only closes idle sessions); NULL-safe channel_progress checks.
--
-- SECURITY CORRECTIONS & INVARIANTS ENFORCED:
-- 1. Stale Alert Authorization & Non-Bypassable Lifecycle:
--    record_idle_telemetry() does NOT permit an employee to resolve alerts assigned
--    to Team Lead, Manager, or HR. When a user with a prior stale session reconnects,
--    the stale session is closed (idle_end = last_heartbeat_at), and existing open alerts
--    are annotated in metadata with telemetry_resumed_at. They remain in their assigned
--    active or acknowledged status awaiting authorized remediation via acknowledge_system_alert()
--    or shift conclusion via fn_sync_attendance_idle_sessions(), with immutable audit entries.
-- 2. Untrusted Activity Signal & Stale Reconciliation:
--    Client-reported p_os_idle_seconds < 60 is treated as untrusted telemetry and is NOT
--    treated as server-verified activity. Resuming telemetry does NOT automatically resolve
--    stale alerts. An active session is NOT closed solely because p_os_idle_seconds < 60,
--    preventing spoofed client input from suppressing pending alert escalations.
-- 3. Counter Regression & Activity Baseline:
--    When p_os_idle_seconds decreases (p_os_idle_seconds < last_reported_os_idle_seconds),
--    intervening physical input occurred on the workstation, breaking continuous idle silence.
--    The unverified interval is logged, the previous idle session is closed, and open alerts
--    are annotated with counter_regression_detected_at. If p_os_idle_seconds >= 60, a fresh
--    idle session is initialized with baseline accumulated_idle_seconds = 0, ensuring subsequent
--    heartbeats evaluate progression against the new activity baseline without crediting false time.
-- 4. Inactive Profile Restrictions:
--    fn_guard_profile_lifecycle() explicitly checks the caller's active status and rejects
--    profile updates from inactive users, including inactive Admin and HR accounts. Active
--    administrators retain full authority; active HR retains subordinate update authority;
--    active employees retain safe self-update of full_name with protected column preservation.
-- 5. Scheduler Authorization & Fair Batch Processing:
--    process_pending_idle_escalations() is granted to postgres and service_role (denied to
--    authenticated/anon). It selects ONLY active sessions with pending escalation work, ordered
--    by s.updated_at ASC, s.id ASC (FIFO fairness, eliminating batch monopolization).
-- 6. Attendance Module Integrity:
--    public.manage_attendance(p_action text) and public.attendance_records are preserved
--    without alteration, utilizing the identical advisory lock key.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- SECTION 1: Extensions & Base Table Enhancements
-- ----------------------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.profiles (
  id pg_catalog.uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name pg_catalog.text,
  role pg_catalog.text NOT NULL DEFAULT 'employee',
  department pg_catalog.text,
  employee_code pg_catalog.text,
  is_active pg_catalog.bool NOT NULL DEFAULT true,
  created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now()
);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS full_name pg_catalog.text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS role pg_catalog.text NOT NULL DEFAULT 'employee';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS department pg_catalog.text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS employee_code pg_catalog.text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now();

ALTER TABLE public.profiles 
  ADD COLUMN IF NOT EXISTS is_active pg_catalog.bool NOT NULL DEFAULT true;

ALTER TABLE public.profiles 
  ADD COLUMN IF NOT EXISTS updated_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now();

CREATE INDEX IF NOT EXISTS idx_profiles_active_role_dept 
  ON public.profiles (department, role, is_active)
  WHERE is_active = true;

-- ----------------------------------------------------------------------------
-- SECTION 2: Idle Sessions Table
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.idle_sessions (
  id pg_catalog.uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  
  user_id pg_catalog.uuid NOT NULL 
    REFERENCES auth.users(id) ON DELETE RESTRICT,
    
  attendance_id pg_catalog.uuid 
    REFERENCES public.attendance_records(id) ON DELETE SET NULL,
    
  status pg_catalog.text NOT NULL DEFAULT 'active'
    CONSTRAINT ck_idle_sessions_status 
    CHECK (status IN ('active', 'closed', 'stale')),
    
  connectivity_state pg_catalog.text NOT NULL DEFAULT 'connected'
    CONSTRAINT ck_idle_sessions_connectivity 
    CHECK (connectivity_state IN ('connected', 'reconnecting', 'stale', 'offline')),

  idle_start pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  idle_end pg_catalog.timestamptz,
  first_observed_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  last_heartbeat_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),

  untrusted_initial_client_idle_seconds pg_catalog.int4 NOT NULL DEFAULT 0
    CONSTRAINT ck_idle_sessions_initial_client_positive 
    CHECK (untrusted_initial_client_idle_seconds >= 0),

  accumulated_idle_seconds pg_catalog.int4 NOT NULL DEFAULT 0
    CONSTRAINT ck_idle_sessions_accumulated_positive 
    CHECK (accumulated_idle_seconds >= 0),
    
  last_reported_os_idle_seconds pg_catalog.int4 NOT NULL DEFAULT 0
    CONSTRAINT ck_idle_sessions_reported_os_positive 
    CHECK (last_reported_os_idle_seconds >= 0),
    
  unverified_gap_seconds pg_catalog.int4 NOT NULL DEFAULT 0
    CONSTRAINT ck_idle_sessions_gap_positive 
    CHECK (unverified_gap_seconds >= 0),

  channel_progress pg_catalog.jsonb NOT NULL 
    DEFAULT '{"employee": 0, "team_lead": 0, "manager": 0, "hr": 0}'::pg_catalog.jsonb,

  client_metadata pg_catalog.jsonb NOT NULL DEFAULT '{}'::pg_catalog.jsonb
    CONSTRAINT ck_idle_sessions_metadata_type
    CHECK (pg_catalog.jsonb_typeof(client_metadata) = 'object'),

  created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT ck_idle_sessions_chronology 
    CHECK (idle_end IS NULL OR idle_end >= idle_start)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_idle_sessions_user_active
  ON public.idle_sessions (user_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_idle_sessions_stale_detection
  ON public.idle_sessions (status, last_heartbeat_at)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_idle_sessions_user_history
  ON public.idle_sessions (user_id, idle_start DESC);

CREATE INDEX IF NOT EXISTS idx_idle_sessions_attendance
  ON public.idle_sessions (attendance_id);

-- ----------------------------------------------------------------------------
-- SECTION 3: System Alerts Table
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.system_alerts (
  id pg_catalog.uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  
  idle_session_id pg_catalog.uuid NOT NULL 
    REFERENCES public.idle_sessions(id) ON DELETE RESTRICT,
    
  user_id pg_catalog.uuid NOT NULL 
    REFERENCES auth.users(id) ON DELETE RESTRICT,

  level pg_catalog.int4 NOT NULL 
    CONSTRAINT ck_system_alerts_level 
    CHECK (level IN (1, 2, 3)),

  escalation_channel pg_catalog.text NOT NULL 
    CONSTRAINT ck_system_alerts_channel 
    CHECK (escalation_channel IN ('employee', 'team_lead', 'manager', 'hr')),

  recipient_id pg_catalog.uuid NOT NULL 
    REFERENCES auth.users(id) ON DELETE RESTRICT,

  recipient_role pg_catalog.text NOT NULL 
    CONSTRAINT ck_system_alerts_recipient_role 
    CHECK (recipient_role IN ('employee', 'team_lead', 'manager', 'hr', 'admin')),

  recipient_tier pg_catalog.text NOT NULL DEFAULT 'primary'
    CONSTRAINT ck_system_alerts_recipient_tier 
    CHECK (recipient_tier IN ('primary', 'manager_fallback', 'admin_fallback')),

  status pg_catalog.text NOT NULL DEFAULT 'active'
    CONSTRAINT ck_system_alerts_status 
    CHECK (status IN ('active', 'acknowledged', 'resolved', 'dismissed', 'archived_conflict')),

  delivery_status pg_catalog.text NOT NULL DEFAULT 'pending'
    CONSTRAINT ck_system_alerts_delivery_status 
    CHECK (delivery_status IN ('pending', 'delivered', 'failed', 'undeliverable')),

  delivered_at pg_catalog.timestamptz,
  delivery_attempts pg_catalog.int4 NOT NULL DEFAULT 0 
    CONSTRAINT ck_system_alerts_delivery_attempts 
    CHECK (delivery_attempts >= 0),
  last_delivery_attempt_at pg_catalog.timestamptz,

  acknowledged_at pg_catalog.timestamptz,
  acknowledged_by pg_catalog.uuid 
    REFERENCES auth.users(id) ON DELETE SET NULL,

  resolved_at pg_catalog.timestamptz,
  resolved_by pg_catalog.uuid 
    REFERENCES auth.users(id) ON DELETE SET NULL,
  resolution_reason pg_catalog.text,

  dismissed_at pg_catalog.timestamptz,
  dismissed_by pg_catalog.uuid 
    REFERENCES auth.users(id) ON DELETE SET NULL,
  dismissal_reason pg_catalog.text,

  metadata pg_catalog.jsonb NOT NULL DEFAULT '{}'::pg_catalog.jsonb
    CONSTRAINT ck_system_alerts_metadata_type
    CHECK (pg_catalog.jsonb_typeof(metadata) = 'object'),

  created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT ck_alerts_ack_consistency 
    CHECK ((status = 'acknowledged' AND acknowledged_at IS NOT NULL AND acknowledged_by IS NOT NULL) OR (status <> 'acknowledged')),
    
  CONSTRAINT ck_alerts_resolved_consistency 
    CHECK ((status = 'resolved' AND resolved_at IS NOT NULL) OR (status <> 'resolved')),

  CONSTRAINT ck_alerts_dismissed_consistency 
    CHECK ((status = 'dismissed' AND dismissed_at IS NOT NULL AND dismissed_by IS NOT NULL) OR (status <> 'dismissed')),

  CONSTRAINT ck_alerts_delivered_consistency 
    CHECK ((delivery_status = 'delivered' AND delivered_at IS NOT NULL) OR (delivery_status <> 'delivered'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_alerts_active_channel_recipient
  ON public.system_alerts (idle_session_id, level, escalation_channel, recipient_id)
  WHERE status IN ('active', 'acknowledged');

CREATE INDEX IF NOT EXISTS idx_system_alerts_recipient_inbox
  ON public.system_alerts (recipient_id, status, delivery_status)
  WHERE status IN ('active', 'acknowledged');

CREATE INDEX IF NOT EXISTS idx_system_alerts_user_active
  ON public.system_alerts (user_id, status)
  WHERE status IN ('active', 'acknowledged');

CREATE INDEX IF NOT EXISTS idx_system_alerts_session
  ON public.system_alerts (idle_session_id);

CREATE INDEX IF NOT EXISTS idx_system_alerts_pending_delivery
  ON public.system_alerts (delivery_status, delivery_attempts)
  WHERE delivery_status = 'pending';

-- ----------------------------------------------------------------------------
-- SECTION 4: System Alert Remediations (Append-Only Audit Ledger)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.system_alert_remediations (
  id pg_catalog.uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  alert_id pg_catalog.uuid NOT NULL 
    REFERENCES public.system_alerts(id) ON DELETE RESTRICT,

  remediated_by pg_catalog.uuid NOT NULL 
    REFERENCES auth.users(id) ON DELETE RESTRICT,

  action pg_catalog.text NOT NULL 
    CONSTRAINT ck_remediations_action 
    CHECK (action IN (
      'acknowledge', 'dismiss', 'resolve', 'force_resolve', 'archive_conflict',
      'auto_attendance_break', 'auto_attendance_shift_end'
    )),

  previous_status pg_catalog.text NOT NULL,
  new_status pg_catalog.text NOT NULL,
  reason pg_catalog.text NOT NULL,

  created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_remediations_alert_history
  ON public.system_alert_remediations (alert_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.fn_prevent_remediation_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Security Violation: public.system_alert_remediations is an append-only audit ledger. UPDATE and DELETE operations are strictly forbidden.'
    USING ERRCODE = '42501';
END;
$$;

ALTER FUNCTION public.fn_prevent_remediation_mutation() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.fn_prevent_remediation_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_remediation_mutation ON public.system_alert_remediations;
CREATE TRIGGER trg_prevent_remediation_mutation
  BEFORE UPDATE OR DELETE ON public.system_alert_remediations
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_prevent_remediation_mutation();

-- ----------------------------------------------------------------------------
-- SECTION 5: SECURITY DEFINER Authorization Helpers
-- ----------------------------------------------------------------------------

-- Helper 1: Non-Recursive Active Admin Verification
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 
    FROM public.profiles 
    WHERE id = auth.uid() 
      AND role = 'admin' 
      AND is_active = true
  );
$$;

ALTER FUNCTION public.is_admin() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

-- Helper 2: Non-Recursive Active HR Verification
CREATE OR REPLACE FUNCTION public.is_active_hr()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 
    FROM public.profiles 
    WHERE id = auth.uid() 
      AND role = 'hr' 
      AND is_active = true
  );
$$;

ALTER FUNCTION public.is_active_hr() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_active_hr() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_hr() TO authenticated;

-- Helper 3: Non-Recursive Active HR or Admin Verification
CREATE OR REPLACE FUNCTION public.is_hr_or_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 
    FROM public.profiles 
    WHERE id = auth.uid() 
      AND role IN ('hr', 'admin') 
      AND is_active = true
  );
$$;

ALTER FUNCTION public.is_hr_or_admin() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_hr_or_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_hr_or_admin() TO authenticated;

-- Helper 4: Non-Recursive Caller Department Lookup
CREATE OR REPLACE FUNCTION public.get_caller_department()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT department 
  FROM public.profiles 
  WHERE id = auth.uid() 
    AND is_active = true;
$$;

ALTER FUNCTION public.get_caller_department() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_caller_department() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_caller_department() TO authenticated;

-- Helper 5: Non-Recursive Supervisor Permission Check (Fixes RLS Visibility Boundary)
-- Bypasses public.profiles RLS to safely verify supervisor role and matching department.
CREATE OR REPLACE FUNCTION public.can_supervisor_view_user(p_target_user_id pg_catalog.uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 
    FROM public.profiles AS supervisor
    JOIN public.profiles AS target ON target.department = supervisor.department
    WHERE supervisor.id = auth.uid()
      AND supervisor.is_active = true
      AND supervisor.role IN ('team_lead', 'manager')
      AND supervisor.department IS NOT NULL
      AND target.id = p_target_user_id
      AND target.department IS NOT NULL
  );
$$;

ALTER FUNCTION public.can_supervisor_view_user(pg_catalog.uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.can_supervisor_view_user(pg_catalog.uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_supervisor_view_user(pg_catalog.uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- SECTION 6: Employee Directory View (Column-Level Privacy)
-- Exposes safe public fields; permanently omits employee_code.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.employee_directory
WITH (security_barrier = true)
AS
  SELECT 
    p.id,
    p.full_name,
    p.role,
    p.department,
    p.is_active,
    p.created_at
  FROM public.profiles p
  WHERE (
    p.id = auth.uid()
    OR (
      p.is_active = true 
      AND p.department IS NOT NULL 
      AND p.department = public.get_caller_department()
    )
    OR public.is_hr_or_admin()
  );

ALTER VIEW public.employee_directory OWNER TO postgres;
REVOKE ALL ON public.employee_directory FROM PUBLIC, anon;
GRANT SELECT ON public.employee_directory TO authenticated;

-- ----------------------------------------------------------------------------
-- SECTION 7: Profile Lifecycle & Mutation Guards
-- Enforces role protection, department isolation, and inactive-user restrictions.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_guard_profile_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id pg_catalog.uuid;
  v_caller_role pg_catalog.text;
  v_caller_is_active pg_catalog.bool;
BEGIN
  v_caller_id := auth.uid();

  -- ==========================================================================
  -- 1. INSERT PATH
  -- ==========================================================================
  IF TG_OP = 'INSERT' THEN
    IF v_caller_id IS NOT NULL THEN
      SELECT role, is_active INTO v_caller_role, v_caller_is_active
      FROM public.profiles
      WHERE id = v_caller_id;

      -- Inactive Profile Restriction: existing callers who are inactive cannot insert
      IF FOUND AND v_caller_is_active IS NOT TRUE THEN
        RAISE EXCEPTION 'Access Denied: Inactive account "%" is prohibited from creating profile records.',
          v_caller_id USING ERRCODE = '42501';
      END IF;

      -- Active Admin can pre-provision any profile
      IF v_caller_role = 'admin' AND v_caller_is_active = true THEN
        IF NEW.role IS NULL THEN NEW.role := 'employee'; END IF;
        IF NEW.department IS NULL THEN NEW.department := 'Unassigned'; END IF;
        IF NEW.is_active IS NULL THEN NEW.is_active := true; END IF;
        IF NEW.created_at IS NULL THEN NEW.created_at := pg_catalog.now(); END IF;
        RETURN NEW;
      END IF;

      -- Non-Admin Caller (Employee Self-Registration)
      IF NEW.id <> v_caller_id THEN
        RAISE EXCEPTION 'Access Denied: Cannot create profile for identity % (Caller: %)',
          NEW.id, v_caller_id USING ERRCODE = '42501';
      END IF;

      NEW.role := 'employee';
      NEW.department := 'Unassigned';
      NEW.employee_code := NULL;
      NEW.is_active := true;
      NEW.created_at := pg_catalog.now();
      RETURN NEW;

    ELSE
      -- No JWT identity (migrations, SQL editor, service_role, auth signup triggers).
      -- anon has no table privileges on public.profiles (revoked in Section 8), so
      -- unauthenticated API callers can never reach this branch.
      IF NEW.created_at IS NULL THEN NEW.created_at := pg_catalog.now(); END IF;
      RETURN NEW;
    END IF;

  -- ==========================================================================
  -- 2. UPDATE PATH
  -- ==========================================================================
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.id := OLD.id;
    NEW.created_at := OLD.created_at;
    NEW.updated_at := pg_catalog.now();

    IF v_caller_id IS NOT NULL THEN
      SELECT role, is_active INTO v_caller_role, v_caller_is_active
      FROM public.profiles
      WHERE id = v_caller_id;

      -- INACTIVE PROFILE RESTRICTION GUARD:
      -- Unconditionally reject profile updates from inactive users,
      -- including inactive Admin and inactive HR accounts.
      IF v_caller_is_active IS NOT TRUE THEN
        RAISE EXCEPTION 'Access Denied: Inactive account "%" is prohibited from modifying profile records.',
          v_caller_id USING ERRCODE = '42501';
      END IF;

      -- Case 1: Active Administrator (Full Organizational Authority)
      IF v_caller_role = 'admin' AND v_caller_is_active = true THEN
        RETURN NEW;
      END IF;

      -- Case 2: Active HR Officer (Managing Subordinates)
      IF v_caller_role = 'hr' AND v_caller_is_active = true AND v_caller_id <> OLD.id THEN
        IF OLD.role NOT IN ('employee', 'team_lead', 'manager') THEN
          RAISE EXCEPTION 'Access Denied: HR officers cannot modify Admin or HR profiles (Target role: %)',
            OLD.role USING ERRCODE = '42501';
        END IF;

        IF NEW.role IS DISTINCT FROM OLD.role THEN
          RAISE EXCEPTION 'Access Denied: HR officers cannot alter user roles (Attempted: % to %)',
            OLD.role, NEW.role USING ERRCODE = '42501';
        END IF;

        RETURN NEW;
      END IF;

      -- Case 3: Standard Employee Self-Update (AuthContext upsert compatibility)
      NEW.role := OLD.role;
      NEW.department := OLD.department;
      NEW.employee_code := OLD.employee_code;
      NEW.is_active := OLD.is_active;

      RETURN NEW;

    ELSE
      RETURN NEW;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.fn_guard_profile_lifecycle() OWNER TO postgres;

DROP TRIGGER IF EXISTS trg_guard_profile_lifecycle ON public.profiles;
CREATE TRIGGER trg_guard_profile_lifecycle
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_profile_lifecycle();

-- ----------------------------------------------------------------------------
-- SECTION 8: Row Level Security Policies & Table Grants
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.idle_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_alert_remediations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.idle_sessions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.system_alerts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.system_alert_remediations FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT SELECT ON TABLE public.idle_sessions TO authenticated;
GRANT SELECT ON TABLE public.system_alerts TO authenticated;
GRANT SELECT ON TABLE public.system_alert_remediations TO authenticated;

-- Policies: public.profiles
DROP POLICY IF EXISTS "Profiles base read private" ON public.profiles;
CREATE POLICY "Profiles base read private"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = id 
    OR public.is_hr_or_admin()
  );

DROP POLICY IF EXISTS "Employees can self-insert own profile" ON public.profiles;
CREATE POLICY "Employees can self-insert own profile"
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = id
    AND (role = 'employee' OR role IS NULL)
    AND (is_active = true OR is_active IS NULL)
  );

DROP POLICY IF EXISTS "Admins can insert any profile" ON public.profiles;
CREATE POLICY "Admins can insert any profile"
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin()
  );

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "HR can update subordinate profiles" ON public.profiles;
CREATE POLICY "HR can update subordinate profiles"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (
    public.is_active_hr() 
    AND role IN ('employee', 'team_lead', 'manager')
    AND id <> auth.uid()
  )
  WITH CHECK (
    public.is_active_hr() 
    AND role IN ('employee', 'team_lead', 'manager')
    AND id <> auth.uid()
  );

DROP POLICY IF EXISTS "Admins can update any profile" ON public.profiles;
CREATE POLICY "Admins can update any profile"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Policies: public.idle_sessions (SELECT ONLY)
DROP POLICY IF EXISTS "Employees can view own idle sessions" ON public.idle_sessions;
CREATE POLICY "Employees can view own idle sessions"
  ON public.idle_sessions
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Supervisors can view department idle sessions" ON public.idle_sessions;
CREATE POLICY "Supervisors can view department idle sessions"
  ON public.idle_sessions
  FOR SELECT
  TO authenticated
  USING (public.can_supervisor_view_user(user_id));

DROP POLICY IF EXISTS "HR and Admins have global visibility of idle sessions" ON public.idle_sessions;
CREATE POLICY "HR and Admins have global visibility of idle sessions"
  ON public.idle_sessions
  FOR SELECT
  TO authenticated
  USING (public.is_hr_or_admin());

-- Policies: public.system_alerts (SELECT ONLY)
DROP POLICY IF EXISTS "Recipients can view assigned alerts" ON public.system_alerts;
CREATE POLICY "Recipients can view assigned alerts"
  ON public.system_alerts
  FOR SELECT
  TO authenticated
  USING (recipient_id = auth.uid());

DROP POLICY IF EXISTS "Employees can view alerts generated for their sessions" ON public.system_alerts;
CREATE POLICY "Employees can view alerts generated for their sessions"
  ON public.system_alerts
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Supervisors can view department alerts" ON public.system_alerts;
CREATE POLICY "Supervisors can view department alerts"
  ON public.system_alerts
  FOR SELECT
  TO authenticated
  USING (public.can_supervisor_view_user(user_id));

DROP POLICY IF EXISTS "HR and Admins have global visibility of alerts" ON public.system_alerts;
CREATE POLICY "HR and Admins have global visibility of alerts"
  ON public.system_alerts
  FOR SELECT
  TO authenticated
  USING (public.is_hr_or_admin());

-- Policies: public.system_alert_remediations (SELECT ONLY)
DROP POLICY IF EXISTS "Users can view remediations for visible alerts" ON public.system_alert_remediations;
CREATE POLICY "Users can view remediations for visible alerts"
  ON public.system_alert_remediations
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.system_alerts
      WHERE system_alerts.id = public.system_alert_remediations.alert_id
    )
  );

-- ----------------------------------------------------------------------------
-- SECTION 9: Hardened Stored Procedures (RPC Endpoints)
-- ----------------------------------------------------------------------------

-- ============================================================================
-- RPC 1: record_idle_telemetry
-- Ingests 30s heartbeats, validates progression, bounds verified duration.
-- DOES NOT close idle sessions solely based on untrusted client p_os_idle_seconds < 60.
-- DOES NOT resolve alerts assigned to supervisors upon telemetry reconnection.
-- Correctly handles counter regression by closing broken intervals and establishing
-- a fresh activity baseline starting with 0 accumulated seconds.
-- ============================================================================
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

-- ============================================================================
-- RPC 2: confirm_alert_delivery
-- Validates delivery state transitions; strictly forbids delivery on terminal alerts.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.confirm_alert_delivery(
  p_alert_id pg_catalog.uuid,
  p_delivery_metadata pg_catalog.jsonb DEFAULT '{}'::pg_catalog.jsonb
)
RETURNS pg_catalog.jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id pg_catalog.uuid;
  v_caller_is_active pg_catalog.bool;
  v_alert public.system_alerts%ROWTYPE;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF p_alert_id IS NULL THEN
    RAISE EXCEPTION 'Invalid alert: p_alert_id cannot be null.' USING ERRCODE = '22004';
  END IF;

  -- JSON Payload Type & Size Validation (Max 8 KB)
  IF p_delivery_metadata IS NOT NULL THEN
    IF pg_catalog.jsonb_typeof(p_delivery_metadata) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Invalid delivery metadata: expected a JSON object.' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.octet_length(p_delivery_metadata::text) > 8192 THEN
      RAISE EXCEPTION 'Payload size violation: delivery metadata exceeds maximum allowable size (8 KB).'
        USING ERRCODE = '22023';
    END IF;
  ELSE
    p_delivery_metadata := '{}'::pg_catalog.jsonb;
  END IF;

  SELECT is_active INTO v_caller_is_active
  FROM public.profiles
  WHERE id = v_user_id;

  IF v_caller_is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Access Denied: User account is inactive.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_alert 
  FROM public.system_alerts 
  WHERE id = p_alert_id 
  FOR UPDATE;

  IF v_alert.id IS NULL THEN
    RAISE EXCEPTION 'Alert % not found.', p_alert_id USING ERRCODE = '02000';
  END IF;

  -- Recipient Authorization Guard
  IF v_alert.recipient_id <> v_user_id THEN
    RAISE EXCEPTION 'Access Denied: Only designated recipient (%) may confirm delivery for alert %.',
      v_alert.recipient_id, p_alert_id USING ERRCODE = '42501';
  END IF;

  -- State Transition Guard: A delivery receipt must not update a resolved or dismissed alert!
  IF v_alert.status IN ('resolved', 'dismissed', 'archived_conflict') THEN
    RAISE EXCEPTION 'Invalid State Transition: Cannot confirm delivery for alert % in terminal state "%".',
      p_alert_id, v_alert.status USING ERRCODE = '22000';
  END IF;

  -- Idempotency check: Already delivered returns success
  IF v_alert.delivery_status = 'delivered' THEN
    RETURN pg_catalog.json_build_object('success', true, 'status', 'already_delivered', 'alert_id', p_alert_id)::pg_catalog.jsonb;
  END IF;

  -- Transition pending or failed deliveries
  IF v_alert.delivery_status IN ('pending', 'failed') THEN
    UPDATE public.system_alerts
    SET delivery_status = 'delivered',
        delivered_at = pg_catalog.now(),
        metadata = metadata || pg_catalog.jsonb_build_object('delivery_ack', p_delivery_metadata),
        updated_at = pg_catalog.now()
    WHERE id = p_alert_id;
  ELSE
    RAISE EXCEPTION 'Invalid delivery state transition: alert % has delivery status "%".',
      p_alert_id, v_alert.delivery_status USING ERRCODE = '22000';
  END IF;

  RETURN pg_catalog.json_build_object('success', true, 'status', 'delivered', 'alert_id', p_alert_id)::pg_catalog.jsonb;
END;
$$;

ALTER FUNCTION public.confirm_alert_delivery(pg_catalog.uuid, pg_catalog.jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.confirm_alert_delivery(pg_catalog.uuid, pg_catalog.jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_alert_delivery(pg_catalog.uuid, pg_catalog.jsonb) TO authenticated;

-- ============================================================================
-- RPC 3: acknowledge_system_alert
-- Validates caller credentials & role authorization BEFORE checking idempotency.
-- Uses strict NULL-safe IS DISTINCT FROM comparisons throughout.
-- Closes the associated active idle session when all alerts are resolved.
-- ============================================================================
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

  -- 4. Retrieve Alert & Check Terminal Status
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

  -- 6. Role-Scoped Authorization Matrix Evaluation (NULL-Safe Comparisons)
  IF v_caller_role = 'employee' THEN
    IF v_alert.recipient_id IS DISTINCT FROM v_user_id 
       OR v_alert.level IS DISTINCT FROM 1 
       OR v_alert.escalation_channel IS DISTINCT FROM 'employee' 
       OR p_action IS DISTINCT FROM 'acknowledge' THEN
      RAISE EXCEPTION 'Access Denied: Employees may only acknowledge Level 1 reminders addressed to themselves.'
        USING ERRCODE = '42501';
    END IF;

  ELSIF v_caller_role IN ('team_lead', 'manager') THEN
    -- (a) same department, NULL-safe
    IF v_caller_dept IS NULL 
       OR v_subject_dept IS NULL 
       OR (v_caller_dept IS DISTINCT FROM v_subject_dept) THEN
      RAISE EXCEPTION 'Access Denied: Supervisors cannot remediate alerts outside their authorized department (Caller: %, Subject: %).',
        COALESCE(v_caller_dept, 'Unassigned'), COALESCE(v_subject_dept, 'Unassigned')
        USING ERRCODE = '42501';
    END IF;

    -- (b) must be the assigned recipient, still holding the role the alert was
    --     assigned to, on a supervisor channel. A colleague in the same department
    --     cannot act on an alert addressed to someone else.
    IF v_alert.recipient_id IS DISTINCT FROM v_user_id
       OR v_alert.recipient_role IS DISTINCT FROM v_caller_role
       OR v_alert.escalation_channel NOT IN ('team_lead', 'manager') THEN
      RAISE EXCEPTION 'Access Denied: This alert is not assigned to you (assigned role: %, channel: %).',
        v_alert.recipient_role, v_alert.escalation_channel
        USING ERRCODE = '42501';
    END IF;

  ELSIF v_caller_role = 'hr' THEN
    -- HR may act only on alerts assigned to them on the HR channel.
    IF v_alert.recipient_id IS DISTINCT FROM v_user_id
       OR v_alert.recipient_role IS DISTINCT FROM 'hr'
       OR v_alert.escalation_channel IS DISTINCT FROM 'hr' THEN
      RAISE EXCEPTION 'Access Denied: HR officers may act only on HR-channel alerts assigned to them.'
        USING ERRCODE = '42501';
    END IF;

    IF v_subject_role IN ('admin', 'hr') THEN
      RAISE EXCEPTION 'Access Denied: HR officers cannot acknowledge, dismiss, or resolve alerts for Admin or HR profiles.'
        USING ERRCODE = '42501';
    END IF;

  ELSIF v_caller_role = 'admin' THEN
    NULL;

  ELSE
    RAISE EXCEPTION 'Access Denied: Caller has unrecognized or unauthorized role "%".', v_caller_role
      USING ERRCODE = '42501';
  END IF;

  -- 7. Idempotency Check: Verified & Authorized duplicate acknowledge returns success
  IF p_action = 'acknowledge' AND v_alert.status = 'acknowledged' THEN
    RETURN pg_catalog.json_build_object('success', true, 'status', 'already_acknowledged', 'alert_id', p_alert_id)::pg_catalog.jsonb;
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

-- ============================================================================
-- RPC 4: admin_trigger_idle_escalation (Admin Execution Wrapper)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_trigger_idle_escalation(
  p_batch_size pg_catalog.int4 DEFAULT 50
)
RETURNS pg_catalog.jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id pg_catalog.uuid;
  v_caller_is_admin pg_catalog.bool;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  SELECT (role = 'admin' AND is_active = true) INTO v_caller_is_admin
  FROM public.profiles
  WHERE id = v_caller_id;

  IF v_caller_is_admin IS NOT TRUE THEN
    RAISE EXCEPTION 'Access Denied: Only active Administrators may manually trigger idle escalation.'
      USING ERRCODE = '42501';
  END IF;

  IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 100 THEN
    RAISE EXCEPTION 'Invalid batch size: % (Must be an integer between 1 and 100).', p_batch_size
      USING ERRCODE = '22023';
  END IF;

  RETURN public.process_pending_idle_escalations(p_batch_size);
END;
$$;

ALTER FUNCTION public.admin_trigger_idle_escalation(pg_catalog.int4) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_trigger_idle_escalation(pg_catalog.int4) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_trigger_idle_escalation(pg_catalog.int4) TO authenticated;

-- ============================================================================
-- RPC 5: process_pending_idle_escalations (Internal Scheduler Engine)
-- Escalation Thresholds: Employee 300s (5m), Team Lead 600s (10m),
-- Manager 900s (15m), HR 900s (15m) independently.
-- Stale sessions (>180s silence) are frozen and ineligible for escalation.
-- Fair batch processing: Selects ONLY sessions with pending escalation work,
-- ordered by s.updated_at ASC, s.id ASC (FIFO fairness, zero monopolization).
-- Authorized callers: postgres, service_role, or active admin.
-- ============================================================================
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
  v_jwt_role pg_catalog.text;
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
    v_jwt_role := COALESCE(
      NULLIF(pg_catalog.current_setting('request.jwt.claim.role', true), ''),
      (NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '')::pg_catalog.jsonb) ->> 'role'
    );
    IF session_user NOT IN ('postgres', 'supabase_admin')
       AND v_jwt_role IS DISTINCT FROM 'service_role' THEN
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
    v_progress := v_session.channel_progress;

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

-- ----------------------------------------------------------------------------
-- SECTION 10: Attendance Shift Synchronization Trigger
-- Integrates seamlessly with manage_attendance() without altering attendance migration.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_sync_attendance_idle_sessions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_stop_reason pg_catalog.text;
  v_now pg_catalog.timestamptz := pg_catalog.now();
BEGIN
  -- Leaving 'working' (break or shift end) stops idle MONITORING for this shift.
  -- It does NOT resolve alerts: resolving an alert is a decision by an authorized
  -- reviewer (acknowledge_system_alert), never by the employee being monitored.
  IF OLD.status IS NOT DISTINCT FROM 'working'
     AND NEW.status IS DISTINCT FROM 'working' THEN
    IF NEW.status ILIKE '%break%' THEN
      v_stop_reason := 'break_started';
    ELSE
      v_stop_reason := 'shift_ended';
    END IF;
  ELSE
    RETURN NEW;
  END IF;

  -- Annotate (status unchanged) open alerts of this shift's active/stale sessions.
  UPDATE public.system_alerts sa
  SET metadata = sa.metadata || pg_catalog.jsonb_build_object(
        'monitoring_stopped_at', v_now,
        'monitoring_stop_reason', v_stop_reason
      ),
      updated_at = v_now
  FROM public.idle_sessions s
  WHERE s.id = sa.idle_session_id
    AND s.user_id = NEW.user_id
    AND s.attendance_id = NEW.id
    AND s.status IN ('active', 'stale')
    AND sa.status IN ('active', 'acknowledged');

  -- Close both active AND stale sessions for this shift.
  UPDATE public.idle_sessions
  SET status = 'closed',
      connectivity_state = 'offline',
      idle_end = GREATEST(v_now, idle_start),
      updated_at = v_now
  WHERE user_id = NEW.user_id
    AND attendance_id = NEW.id
    AND status IN ('active', 'stale');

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

-- ----------------------------------------------------------------------------
-- SECTION 11: Regulatory Audit Maintenance & PII Redaction Strategy
-- Note: In accordance with statutory labor regulations, system_alert_remediations
-- is an append-only audit trail and records are NOT deleted. This procedure performs
-- PII pseudonymization across profiles, sessions, and alerts for departed employees.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.anonymize_user_audit(
  p_target_user_id pg_catalog.uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id pg_catalog.uuid;
  v_caller_is_admin pg_catalog.bool;
BEGIN
  v_caller_id := auth.uid();

  IF v_caller_id IS NOT NULL THEN
    SELECT (role = 'admin' AND is_active = true) INTO v_caller_is_admin
    FROM public.profiles
    WHERE id = v_caller_id;

    IF v_caller_is_admin IS NOT TRUE THEN
      RAISE EXCEPTION 'Access Denied: Only active Administrators may execute audit anonymization.'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    IF session_user <> 'postgres' AND NOT pg_catalog.pg_has_role(session_user, 'supabase_admin', 'USAGE') THEN
      RAISE EXCEPTION 'Access Denied: Internal execution restricted to postgres administrative role.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid target user: p_target_user_id cannot be null.' USING ERRCODE = '22004';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_target_user_id) THEN
    RAISE EXCEPTION 'Target user % not found.', p_target_user_id USING ERRCODE = '02000';
  END IF;

  -- 1. Pseudonymize Profile PII and deactivate account
  UPDATE public.profiles
  SET full_name = 'Redacted Employee (' || substr(p_target_user_id::text, 1, 8) || ')',
      employee_code = NULL,
      department = 'Redacted',
      is_active = false,
      updated_at = pg_catalog.now()
  WHERE id = p_target_user_id;

  -- 2. Redact Workstation Telemetry in Idle Sessions
  UPDATE public.idle_sessions
  SET client_metadata = pg_catalog.jsonb_build_object('redacted', true, 'redacted_at', pg_catalog.now()),
      updated_at = pg_catalog.now()
  WHERE user_id = p_target_user_id;

  -- 3. Redact Notification Metadata in System Alerts
  UPDATE public.system_alerts
  SET metadata = pg_catalog.jsonb_build_object('redacted', true, 'redacted_at', pg_catalog.now()),
      updated_at = pg_catalog.now()
  WHERE user_id = p_target_user_id;

  -- Note: system_alert_remediations audit ledger records are strictly preserved for regulatory compliance.
END;
$$;

ALTER FUNCTION public.anonymize_user_audit(pg_catalog.uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.anonymize_user_audit(pg_catalog.uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.anonymize_user_audit(pg_catalog.uuid) TO authenticated;

-- ============================================================================
-- END OF MIGRATION DRAFT: 20261116_idle_detection_module.sql
-- ============================================================================