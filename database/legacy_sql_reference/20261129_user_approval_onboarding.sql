-- ============================================================================
-- MIGRATION: 20261129_user_approval_onboarding.sql
-- Application: Desktop Monitor
-- RUN THIS FIRST. Then run the admin update query at the very bottom.
-- ============================================================================

-- 1. Extend public.profiles with approval & onboarding columns
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_active boolean DEFAULT true,
  ADD COLUMN IF NOT EXISTS full_name pg_catalog.text,
  ADD COLUMN IF NOT EXISTS department pg_catalog.text,
  ADD COLUMN IF NOT EXISTS employee_code pg_catalog.text,
  ADD COLUMN IF NOT EXISTS created_at pg_catalog.timestamptz DEFAULT pg_catalog.now(),
  ADD COLUMN IF NOT EXISTS updated_at pg_catalog.timestamptz DEFAULT pg_catalog.now(),
  ADD COLUMN IF NOT EXISTS email pg_catalog.text,
  ADD COLUMN IF NOT EXISTS designation pg_catalog.text,
  ADD COLUMN IF NOT EXISTS account_status pg_catalog.text,
  ADD COLUMN IF NOT EXISTS approved_by pg_catalog.uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at pg_catalog.timestamptz;

UPDATE public.profiles
SET account_status = 'active',
    is_active = COALESCE(is_active, true)
WHERE account_status IS NULL;

UPDATE public.profiles p
SET email = u.email
FROM auth.users u
WHERE u.id = p.id
  AND (p.email IS NULL OR pg_catalog.btrim(p.email) = '');

ALTER TABLE public.profiles
  ALTER COLUMN account_status SET DEFAULT 'pending',
  ALTER COLUMN account_status SET NOT NULL;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS ck_profiles_account_status;
ALTER TABLE public.profiles
  ADD CONSTRAINT ck_profiles_account_status
  CHECK (account_status IN ('pending', 'active', 'disabled'));

CREATE INDEX IF NOT EXISTS idx_profiles_account_status
  ON public.profiles (account_status, created_at DESC);

-- 2. Role helper functions
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS pg_catalog.text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT LOWER(pg_catalog.btrim(role))
  FROM public.profiles
  WHERE id = auth.uid()
    AND COALESCE(is_active, true) = true
    AND account_status = 'active';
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
  SELECT department
  FROM public.profiles
  WHERE id = auth.uid()
    AND COALESCE(is_active, true) = true
    AND account_status = 'active';
$$;

ALTER FUNCTION public.current_user_department() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.current_user_department() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_department() TO authenticated;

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
      AND LOWER(pg_catalog.btrim(role)) = 'admin'
      AND COALESCE(is_active, true) = true
      AND account_status = 'active'
  );
$$;

ALTER FUNCTION public.is_admin() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

-- 3. Auto-create pending profile on signup
CREATE OR REPLACE FUNCTION public.handle_new_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_full_name pg_catalog.text;
BEGIN
  v_full_name := COALESCE(
    NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data->>'full_name'), ''),
    NULLIF(pg_catalog.split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    'New User'
  );

  INSERT INTO public.profiles (
    id, email, full_name, role, department, employee_code, designation,
    account_status, is_active, created_at, updated_at
  ) VALUES (
    NEW.id, NEW.email, v_full_name, 'employee', NULL, NULL, NULL,
    'pending', false, pg_catalog.now(), pg_catalog.now()
  )
  ON CONFLICT (id) DO UPDATE
  SET email = COALESCE(NULLIF(pg_catalog.btrim(public.profiles.email), ''), EXCLUDED.email),
      full_name = COALESCE(NULLIF(pg_catalog.btrim(public.profiles.full_name), ''), EXCLUDED.full_name),
      updated_at = pg_catalog.now();

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user_profile() OWNER TO postgres;

DROP TRIGGER IF EXISTS on_auth_user_created_profile ON auth.users;
CREATE TRIGGER on_auth_user_created_profile
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user_profile();

-- 4. Profile guard trigger
CREATE OR REPLACE FUNCTION public.fn_guard_profile_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id pg_catalog.uuid;
  v_caller_role pg_catalog.text;
  v_caller_status pg_catalog.text;
  v_caller_is_active pg_catalog.bool;
BEGIN
  v_caller_id := auth.uid();

  IF TG_OP = 'INSERT' THEN
    IF v_caller_id IS NOT NULL THEN
      SELECT LOWER(pg_catalog.btrim(role)), account_status, COALESCE(is_active, true)
      INTO v_caller_role, v_caller_status, v_caller_is_active
      FROM public.profiles
      WHERE id = v_caller_id;

      IF FOUND AND v_caller_role = 'admin' AND v_caller_status = 'active' AND v_caller_is_active = true THEN
        NEW.role := COALESCE(NULLIF(LOWER(pg_catalog.btrim(NEW.role)), ''), 'employee');
        IF NEW.account_status IS NULL THEN NEW.account_status := 'pending'; END IF;
        NEW.is_active := (NEW.account_status = 'active');
        IF NEW.created_at IS NULL THEN NEW.created_at := pg_catalog.now(); END IF;
        NEW.updated_at := pg_catalog.now();
        RETURN NEW;
      END IF;

      IF NEW.id <> v_caller_id THEN
        RAISE EXCEPTION 'Access Denied: Cannot create profile for another user.'
          USING ERRCODE = '42501';
      END IF;

      NEW.role := 'employee';
      NEW.department := NULL;
      NEW.employee_code := NULL;
      NEW.designation := NULL;
      NEW.account_status := 'pending';
      NEW.is_active := false;
      NEW.approved_by := NULL;
      NEW.approved_at := NULL;
      IF NEW.created_at IS NULL THEN NEW.created_at := pg_catalog.now(); END IF;
      NEW.updated_at := pg_catalog.now();
      RETURN NEW;
    ELSE
      IF NEW.account_status IS NULL THEN NEW.account_status := 'pending'; END IF;
      IF NEW.is_active IS NULL THEN NEW.is_active := (NEW.account_status = 'active'); END IF;
      IF NEW.created_at IS NULL THEN NEW.created_at := pg_catalog.now(); END IF;
      NEW.updated_at := pg_catalog.now();
      RETURN NEW;
    END IF;

  ELSIF TG_OP = 'UPDATE' THEN
    NEW.id := OLD.id;
    NEW.created_at := OLD.created_at;
    NEW.updated_at := pg_catalog.now();

    IF v_caller_id IS NOT NULL THEN
      SELECT LOWER(pg_catalog.btrim(role)), account_status, COALESCE(is_active, true)
      INTO v_caller_role, v_caller_status, v_caller_is_active
      FROM public.profiles
      WHERE id = v_caller_id;

      IF NOT FOUND OR v_caller_status IS DISTINCT FROM 'active' OR v_caller_is_active IS NOT TRUE THEN
        RAISE EXCEPTION 'Access Denied: Inactive or pending accounts cannot modify profile records.'
          USING ERRCODE = '42501';
      END IF;

      IF v_caller_role = 'admin' THEN
        RETURN NEW;
      END IF;

      IF NEW.role IS DISTINCT FROM OLD.role THEN
        RAISE EXCEPTION 'Access Denied: Only an administrator can change user roles.'
          USING ERRCODE = '42501';
      END IF;

      IF NEW.account_status IS DISTINCT FROM OLD.account_status OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
        RAISE EXCEPTION 'Access Denied: Only an administrator can change account approval status.'
          USING ERRCODE = '42501';
      END IF;

      IF v_caller_role = 'hr' AND v_caller_id <> OLD.id THEN
        IF LOWER(pg_catalog.btrim(OLD.role)) NOT IN ('employee', 'team_lead', 'manager') THEN
          RAISE EXCEPTION 'Access Denied: HR officers cannot modify Admin or HR profiles.'
            USING ERRCODE = '42501';
        END IF;
        NEW.approved_by := OLD.approved_by;
        NEW.approved_at := OLD.approved_at;
        NEW.account_status := OLD.account_status;
        NEW.is_active := OLD.is_active;
        RETURN NEW;
      END IF;

      NEW.role := OLD.role;
      NEW.department := OLD.department;
      NEW.employee_code := OLD.employee_code;
      NEW.designation := OLD.designation;
      NEW.account_status := OLD.account_status;
      NEW.is_active := OLD.is_active;
      NEW.approved_by := OLD.approved_by;
      NEW.approved_at := OLD.approved_at;
      NEW.email := OLD.email;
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

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can read own profile" ON public.profiles;
CREATE POLICY "Users can read own profile"
  ON public.profiles FOR SELECT TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "Admins can read all profiles" ON public.profiles;
CREATE POLICY "Admins can read all profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Employees can self-insert own profile" ON public.profiles;
CREATE POLICY "Employees can self-insert own profile"
  ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = id
    AND (role = 'employee' OR role IS NULL)
    AND (account_status = 'pending' OR account_status IS NULL)
    AND (is_active = false OR is_active IS NULL)
  );

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- 5a. admin_list_users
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
  updated_at pg_catalog.timestamptz
)
LANGUAGE plpgsql
STABLE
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
    p.updated_at
  FROM public.profiles p
  LEFT JOIN auth.users u ON u.id = p.id
  ORDER BY
    CASE p.account_status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END ASC,
    p.created_at DESC;
END;
$$;

ALTER FUNCTION public.admin_list_users() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_list_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users() TO authenticated;

-- 5b. admin_get_pending_user_count
CREATE OR REPLACE FUNCTION public.admin_get_pending_user_count()
RETURNS pg_catalog.int4
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id pg_catalog.uuid;
  v_caller_role pg_catalog.text;
  v_caller_status pg_catalog.text;
  v_caller_active pg_catalog.bool;
  v_count pg_catalog.int4;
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
    RAISE EXCEPTION 'Access Denied: Only active administrators may view pending user counts.'
      USING ERRCODE = '42501';
  END IF;

  SELECT COUNT(*)::pg_catalog.int4 INTO v_count
  FROM public.profiles p
  WHERE p.account_status = 'pending';

  RETURN COALESCE(v_count, 0);
END;
$$;

ALTER FUNCTION public.admin_get_pending_user_count() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_get_pending_user_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_pending_user_count() TO authenticated;

-- 5c. admin_approve_user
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

-- 5d. admin_reject_user
CREATE OR REPLACE FUNCTION public.admin_reject_user(
  p_target_user_id pg_catalog.uuid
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
    RAISE EXCEPTION 'Access Denied: Only active administrators can reject or disable accounts.'
      USING ERRCODE = '42501';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'Target user ID is required.' USING ERRCODE = '22004';
  END IF;

  IF p_target_user_id = v_caller_id THEN
    RAISE EXCEPTION 'You cannot disable your own administrator account.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.profiles p
  SET account_status = 'disabled',
      is_active = false,
      updated_at = v_now
  WHERE p.id = p_target_user_id
  RETURNING pg_catalog.to_jsonb(p.*) INTO v_result;

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'Target user profile not found.' USING ERRCODE = '02000';
  END IF;

  RETURN v_result;
END;
$$;

ALTER FUNCTION public.admin_reject_user(pg_catalog.uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_reject_user(pg_catalog.uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reject_user(pg_catalog.uuid) TO authenticated;

-- 6. Realtime on profiles
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;

-- 7. Make sure the main admin account is admin + active
UPDATE public.profiles
SET role = 'admin', account_status = 'active', is_active = true
WHERE id = (SELECT id FROM auth.users WHERE email = 'durgarayapudi177@gmail.com');