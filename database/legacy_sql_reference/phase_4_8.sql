-- ============================================================================
-- READ-ONLY COMPREHENSIVE PRE-MIGRATION CATALOG AUDIT SCRIPT (PHASE 4.8)
-- Application: Desktop Monitor
-- Mode: Strictly Diagnostic (Zero Mutations, Version-Resilient, Read-Only)
--
-- [PRIVACY & SECURITY NOTICE]:
-- Function definitions (pg_get_functiondef) and trigger definitions retrieved
-- by this audit may contain sensitive internal URLs, configuration values, or
-- hardcoded parameters if authored insecurely. Review output locally and redact
-- any confidential credentials, tokens, or connection strings before sharing logs.
-- Antigravity never requires and will never request unredacted private secrets.
-- ============================================================================

-- ============================================================================
-- BLOCK 1: EXECUTION CONTEXT, CURRENT ROLE & CRITICAL ROLE ATTRIBUTES
-- [CONFIRMED FACTS]
-- ============================================================================
SELECT 
  r.rolname,
  r.rolsuper AS is_superuser,
  r.rolinherit AS inherits_privileges,
  r.rolcreaterole AS can_create_roles,
  r.rolcreatedb AS can_create_db,
  r.rolcanlogin AS can_login,
  r.rolbypassrls AS bypasses_rls,
  current_user AS session_current_user,
  session_user AS session_connection_user,
  current_database() AS database_name,
  has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_in_public,
  has_schema_privilege(current_user, 'public', 'USAGE') AS can_use_public
FROM pg_catalog.pg_roles r
WHERE r.rolname IN (current_user, session_user, 'postgres', 'authenticated', 'anon', 'service_role')
ORDER BY r.rolname;

-- ============================================================================
-- BLOCK 2: INHERITED ROLE MEMBERSHIP HIERARCHY
-- [INFERRED PERMISSIONS PATHWAY]
-- ============================================================================
WITH RECURSIVE role_tree AS (
  SELECT 
    m.roleid AS parent_role_oid,
    p.rolname AS parent_role_name,
    m.member AS member_role_oid,
    u.rolname AS member_role_name,
    m.admin_option,
    1 AS depth
  FROM pg_catalog.pg_auth_members m
  JOIN pg_catalog.pg_roles p ON p.oid = m.roleid
  JOIN pg_catalog.pg_roles u ON u.oid = m.member
  UNION ALL
  SELECT 
    m.roleid,
    p.rolname,
    t.member_role_oid,
    t.member_role_name,
    m.admin_option,
    t.depth + 1
  FROM pg_catalog.pg_auth_members m
  JOIN pg_catalog.pg_roles p ON p.oid = m.roleid
  JOIN role_tree t ON m.member = t.parent_role_oid
)
SELECT 
  parent_role_name, 
  member_role_name, 
  admin_option,
  depth 
FROM role_tree
ORDER BY depth, parent_role_name, member_role_name;

-- ============================================================================
-- BLOCK 3: CATALOG-LEVEL TABLE-COLUMN INVENTORY
-- [CONFIRMED FACTS: pg_attribute, pg_type, pg_attrdef with dropped-column handling]
-- ============================================================================
SELECT 
  cls.relname AS table_name,
  att.attname AS column_name,
  att.attnum AS ordinal_position,
  pg_catalog.format_type(att.atttypid, att.atttypmod) AS formatted_type,
  typ.typname AS underlying_postgres_type,
  NOT att.attnotnull AS is_nullable,
  pg_catalog.pg_get_expr(def.adbin, def.adrelid) AS column_default
FROM pg_catalog.pg_attribute att
JOIN pg_catalog.pg_class cls ON cls.oid = att.attrelid
JOIN pg_catalog.pg_namespace nsp ON nsp.oid = cls.relnamespace
JOIN pg_catalog.pg_type typ ON typ.oid = att.atttypid
LEFT JOIN pg_catalog.pg_attrdef def ON def.adrelid = att.attrelid AND def.adnum = att.attnum
WHERE nsp.nspname = 'public' 
  AND cls.relname IN ('attendance_records', 'profiles', 'idle_sessions', 'system_alerts', 'system_alert_remediations')
  AND att.attnum > 0
  AND NOT att.attisdropped
ORDER BY cls.relname, att.attnum;

-- ============================================================================
-- BLOCK 4: TABLE OWNERS, RAW ACLs & RLS ENFORCEMENT STATUS
-- [CONFIRMED FACTS]
-- ============================================================================
SELECT 
  c.relname AS table_name,
  pg_catalog.pg_get_userbyid(c.relowner) AS table_owner,
  c.relacl AS raw_table_acl,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' 
  AND c.relname IN ('attendance_records', 'profiles', 'idle_sessions', 'system_alerts', 'system_alert_remediations')
ORDER BY c.relname;

-- ============================================================================
-- BLOCK 5: HEURISTIC SOURCE-CODE FUNCTION & TRIGGER FUNCTION DISCOVERY
-- [HEURISTIC DISCOVERY: Pattern matching on pg_proc.prosrc]
-- LIMITATION: Captures statically detectable references in pg_proc.prosrc.
-- Cannot discover dynamic SQL (EXECUTE format), cross-schema RPC calls,
-- or direct client REST mutations.
-- [PRIVACY WARNING]: full_function_definition may contain sensitive hardcoded
-- parameters if written insecurely. Redact secrets before sharing.
-- ============================================================================
SELECT 
  p.proname AS function_name,
  pg_catalog.pg_get_userbyid(p.proowner) AS function_owner,
  pg_catalog.pg_get_function_identity_arguments(p.oid) AS arguments,
  pg_catalog.pg_get_function_result(p.oid) AS return_type,
  p.prosecdef AS is_security_definer,
  p.provolatile AS volatility_code,
  p.proconfig AS search_path_config,
  CASE WHEN p.prosrc ILIKE '%attendance_records%' THEN 'attendance_records ' ELSE '' END ||
  CASE WHEN p.prosrc ILIKE '%idle_sessions%' THEN 'idle_sessions ' ELSE '' END ||
  CASE WHEN p.prosrc ILIKE '%system_alerts%' THEN 'system_alerts ' ELSE '' END ||
  CASE WHEN p.prosrc ILIKE '%system_alert_remediations%' THEN 'system_alert_remediations ' ELSE '' END AS referenced_tables,
  pg_catalog.pg_get_functiondef(p.oid) AS full_function_definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' 
  AND (
    p.prosrc ILIKE '%attendance_records%'
    OR p.prosrc ILIKE '%idle_sessions%'
    OR p.prosrc ILIKE '%system_alerts%'
    OR p.prosrc ILIKE '%system_alert_remediations%'
    OR p.proname IN (
      'manage_attendance', 'record_idle_telemetry', 'acknowledge_system_alert', 
      'process_pending_idle_escalations', 'is_employee_in_caller_department', 
      'admin_remediate_alert_conflict'
    )
  )
ORDER BY p.proname;

-- ============================================================================
-- BLOCK 6: HEURISTIC HELPER-FUNCTION DEPENDENCY SURVEY
-- [HEURISTIC DISCOVERY: Statically referenced public helper functions in prosrc]
-- LIMITATION: Captures statically detectable references. Cannot resolve dynamic
-- invocations (EXECUTE format), overloaded signatures, or trigger events.
-- [RUNTIME SAFETY]: Evaluates function privileges using verified role OIDs.
-- Guards against missing 'postgres' or 'authenticated' roles without aborting.
-- ============================================================================
SELECT 
  p.proname AS caller_function,
  p.oid AS caller_oid,
  pg_catalog.pg_get_function_identity_arguments(p.oid) AS caller_identity_arguments,
  pg_catalog.pg_get_userbyid(p.proowner) AS caller_owner,
  helper_proc.proname AS referenced_helper,
  helper_proc.oid AS helper_oid,
  pg_catalog.pg_get_function_identity_arguments(helper_proc.oid) AS helper_identity_arguments,
  pg_catalog.pg_get_userbyid(helper_proc.proowner) AS helper_owner,
  helper_proc.prosecdef AS helper_is_secdef,
  CASE 
    WHEN p.proowner IS NULL THEN 'OWNER_NOT_FOUND'
    WHEN has_function_privilege(p.proowner, helper_proc.oid, 'EXECUTE') THEN 'GRANTED'
    ELSE 'DENIED'
  END AS caller_owner_can_execute_helper,
  CASE 
    WHEN (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'postgres') IS NULL THEN 'ROLE_NOT_PRESENT'
    WHEN has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'postgres'), helper_proc.oid, 'EXECUTE') THEN 'GRANTED'
    ELSE 'DENIED'
  END AS postgres_can_execute_helper,
  CASE 
    WHEN (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') IS NULL THEN 'ROLE_NOT_PRESENT'
    WHEN has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'authenticated'), helper_proc.oid, 'EXECUTE') THEN 'GRANTED'
    ELSE 'DENIED'
  END AS authenticated_can_execute_helper
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
CROSS JOIN (
  SELECT hp.oid, hp.proname, hp.proowner, hp.prosecdef
  FROM pg_catalog.pg_proc hp
  JOIN pg_catalog.pg_namespace hn ON hn.oid = hp.pronamespace
  WHERE hn.nspname = 'public'
    AND hp.proname IN (
      'is_employee_in_caller_department', 'record_idle_telemetry', 
      'acknowledge_system_alert', 'manage_attendance', 'admin_remediate_alert_conflict'
    )
) helper_proc
WHERE n.nspname = 'public'
  AND p.proname IN ('process_pending_idle_escalations', 'record_idle_telemetry', 'manage_attendance')
  AND p.prosrc ILIKE '%' || helper_proc.proname || '%'
ORDER BY p.proname, helper_proc.proname, helper_proc.oid;

-- ============================================================================
-- BLOCK 7A: DYNAMIC DISCOVERY & OWNER AUDIT OF process_pending_idle_escalations
-- [CONFIRMED FACTS & RUNTIME GUARDS: Inspects overloads, identity arguments,
--  and owner attributes. Uses to_regclass() to guard against missing tables,
--  clearly distinguishing TABLE_NOT_PRESENT from DENIED without aborting.]
-- ============================================================================
SELECT 
  p.oid AS function_oid,
  p.proname AS function_name,
  pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_arguments,
  pg_catalog.pg_get_function_result(p.oid) AS return_type,
  p.prosecdef AS is_security_definer,
  p.provolatile AS volatility_code,
  p.proconfig AS search_path_config,
  pg_catalog.pg_get_userbyid(p.proowner) AS function_owner_name,
  r.rolsuper AS owner_is_superuser,
  r.rolbypassrls AS owner_bypasses_rls,
  r.rolinherit AS owner_inherits,
  r.rolcanlogin AS owner_can_login,
  has_schema_privilege(r.rolname, 'public', 'USAGE') AS owner_has_public_usage,
  -- Table Privileges Required by Escalation Worker (Guarded against missing tables)
  CASE 
    WHEN to_regclass('public.idle_sessions') IS NULL THEN 'TABLE_NOT_PRESENT'
    WHEN has_table_privilege(r.rolname, to_regclass('public.idle_sessions'), 'SELECT') THEN 'GRANTED'
    ELSE 'DENIED'
  END AS owner_can_select_idle_sessions,
  CASE 
    WHEN to_regclass('public.idle_sessions') IS NULL THEN 'TABLE_NOT_PRESENT'
    WHEN has_table_privilege(r.rolname, to_regclass('public.idle_sessions'), 'UPDATE') THEN 'GRANTED'
    ELSE 'DENIED'
  END AS owner_can_update_idle_sessions,
  CASE 
    WHEN to_regclass('public.system_alerts') IS NULL THEN 'TABLE_NOT_PRESENT'
    WHEN has_table_privilege(r.rolname, to_regclass('public.system_alerts'), 'SELECT') THEN 'GRANTED'
    ELSE 'DENIED'
  END AS owner_can_select_system_alerts,
  CASE 
    WHEN to_regclass('public.system_alerts') IS NULL THEN 'TABLE_NOT_PRESENT'
    WHEN has_table_privilege(r.rolname, to_regclass('public.system_alerts'), 'INSERT') THEN 'GRANTED'
    ELSE 'DENIED'
  END AS owner_can_insert_system_alerts,
  CASE 
    WHEN to_regclass('public.system_alerts') IS NULL THEN 'TABLE_NOT_PRESENT'
    WHEN has_table_privilege(r.rolname, to_regclass('public.system_alerts'), 'UPDATE') THEN 'GRANTED'
    ELSE 'DENIED'
  END AS owner_can_update_system_alerts,
  CASE 
    WHEN to_regclass('public.profiles') IS NULL THEN 'TABLE_NOT_PRESENT'
    WHEN has_table_privilege(r.rolname, to_regclass('public.profiles'), 'SELECT') THEN 'GRANTED'
    ELSE 'DENIED'
  END AS owner_can_select_profiles,
  CASE 
    WHEN to_regclass('public.attendance_records') IS NULL THEN 'TABLE_NOT_PRESENT'
    WHEN has_table_privilege(r.rolname, to_regclass('public.attendance_records'), 'SELECT') THEN 'GRANTED'
    ELSE 'DENIED'
  END AS owner_can_select_attendance,
  CASE 
    WHEN to_regclass('public.system_alert_remediations') IS NULL THEN 'TABLE_NOT_PRESENT'
    WHEN has_table_privilege(r.rolname, to_regclass('public.system_alert_remediations'), 'SELECT') THEN 'GRANTED'
    ELSE 'DENIED'
  END AS owner_can_select_remediations,
  pg_catalog.pg_get_functiondef(p.oid) AS full_definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
WHERE n.nspname = 'public' 
  AND p.proname = 'process_pending_idle_escalations'
ORDER BY p.oid;

-- ============================================================================
-- BLOCK 7B: WORKER OWNER TABLE-LEVEL OWNERSHIP, RLS STATUS & EXECUTION-CONTEXT ASSESSMENT
-- [CONFIRMED FACTS & INFERRED PRIVILEGES: Inspects table ownership, relrowsecurity,
--  relforcerowsecurity, and owner attributes. Evaluates structural execution context.
--  LIMITATION: Broad execution-context assessment only; does not simulate dynamic
--  row-level policy quals (e.g. auth.uid() expressions) under a live session.]
-- ============================================================================
SELECT 
  p.oid AS function_oid,
  p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' AS worker_signature,
  pg_catalog.pg_get_userbyid(p.proowner) AS worker_owner,
  r.rolsuper AS owner_is_superuser,
  r.rolbypassrls AS owner_bypasses_rls,
  t.relname AS target_table,
  pg_catalog.pg_get_userbyid(t.relowner) AS table_owner,
  (p.proowner = t.relowner) AS owner_is_table_owner,
  t.relrowsecurity AS table_rls_enabled,
  t.relforcerowsecurity AS table_rls_forced,
  CASE 
    WHEN NOT t.relrowsecurity THEN 'RLS_DISABLED (Table does not have Row Level Security enabled)'
    WHEN r.rolsuper THEN 'BYPASSES_RLS (Role possesses superuser attribute)'
    WHEN r.rolbypassrls THEN 'BYPASSES_RLS (Role possesses rolbypassrls attribute)'
    WHEN t.relforcerowsecurity THEN 'SUBJECT_TO_RLS (FORCE RLS enabled; applies even to table owner)'
    WHEN p.proowner = t.relowner THEN 'BYPASSES_RLS (Table owner exempt; FORCE RLS is disabled)'
    ELSE 'SUBJECT_TO_RLS (Non-owner role subject to active table policies)'
  END AS execution_context_rls_assessment,
  has_table_privilege(r.rolname, t.oid, 'SELECT') AS owner_can_select,
  has_table_privilege(r.rolname, t.oid, 'INSERT') AS owner_can_insert,
  has_table_privilege(r.rolname, t.oid, 'UPDATE') AS owner_can_update,
  has_table_privilege(r.rolname, t.oid, 'DELETE') AS owner_can_delete
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
CROSS JOIN (
  SELECT c.oid, c.relname, c.relowner, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace tn ON tn.oid = c.relnamespace
  WHERE tn.nspname = 'public' 
    AND c.relname IN ('idle_sessions', 'system_alerts', 'profiles', 'attendance_records', 'system_alert_remediations')
) t
WHERE n.nspname = 'public' 
  AND p.proname = 'process_pending_idle_escalations'
ORDER BY p.oid, t.relname;

-- ============================================================================
-- BLOCK 8: TRIGGER INSPECTION ACROSS ALL RELEVANT TABLES
-- [CONFIRMED FACTS: Includes attendance_records, idle_sessions, alerts, remediations]
-- [PRIVACY WARNING]: Trigger definitions may contain internal column mappings or
-- business rules. Redact any sensitive internal data before sharing.
-- ============================================================================
SELECT 
  cls.relname AS table_name,
  tg.tgname AS trigger_name,
  tg.tgenabled AS trigger_status, -- 'O' = Enabled, 'D' = Disabled, 'A' = Always, 'R' = Replica
  p.proname AS trigger_function,
  pg_catalog.pg_get_userbyid(p.proowner) AS trigger_function_owner,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_search_path,
  pg_catalog.pg_get_triggerdef(tg.oid) AS full_trigger_definition
FROM pg_catalog.pg_trigger tg
JOIN pg_catalog.pg_class cls ON cls.oid = tg.tgrelid
JOIN pg_catalog.pg_namespace nsp ON nsp.oid = cls.relnamespace
JOIN pg_catalog.pg_proc p ON p.oid = tg.tgfoid
WHERE nsp.nspname = 'public' 
  AND cls.relname IN ('attendance_records', 'idle_sessions', 'system_alerts', 'system_alert_remediations')
  AND NOT tg.tgisinternal
ORDER BY cls.relname, tg.tgname;

-- ============================================================================
-- BLOCK 9: CONSTRAINTS, COMPOSITE KEYS & CHECK CONSTRAINTS
-- [CONFIRMED FACTS]
-- ============================================================================
SELECT 
  cls.relname AS table_name,
  con.conname AS constraint_name,
  con.contype AS constraint_type, -- 'p' = PK, 'u' = Unique, 'f' = FK, 'c' = Check
  pg_catalog.pg_get_constraintdef(con.oid) AS definition
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class cls ON cls.oid = con.conrelid
JOIN pg_catalog.pg_namespace nsp ON nsp.oid = cls.relnamespace
WHERE nsp.nspname = 'public' 
  AND cls.relname IN ('attendance_records', 'profiles', 'idle_sessions', 'system_alerts', 'system_alert_remediations')
ORDER BY cls.relname, con.conname;

-- ============================================================================
-- BLOCK 10: INDEXES, EXACT PARTIAL PREDICATES & UNIQUENESS
-- [CONFIRMED FACTS: Inspects pg_get_expr(indpred) for actual WHERE predicates]
-- ============================================================================
SELECT 
  tbl_cls.relname AS table_name,
  idx_cls.relname AS index_name,
  idx.indisunique AS is_unique,
  pg_catalog.pg_get_indexdef(idx.indexrelid) AS full_index_definition,
  pg_catalog.pg_get_expr(idx.indpred, idx.indrelid) AS partial_predicate_expression
FROM pg_catalog.pg_index idx
JOIN pg_catalog.pg_class tbl_cls ON tbl_cls.oid = idx.indrelid
JOIN pg_catalog.pg_class idx_cls ON idx_cls.oid = idx.indexrelid
JOIN pg_catalog.pg_namespace nsp ON nsp.oid = tbl_cls.relnamespace
WHERE nsp.nspname = 'public' 
  AND tbl_cls.relname IN ('attendance_records', 'profiles', 'idle_sessions', 'system_alerts', 'system_alert_remediations')
ORDER BY tbl_cls.relname, idx_cls.relname;

-- ============================================================================
-- BLOCK 11: EXPANDED EFFECTIVE PRIVILEGES MATRIX
-- [CONFIRMED FACTS & INFERRED PRIVILEGES: Standard roles, function owners,
--  and discovered pg_cron execution roles with schema discovery, duplicate
--  elimination and existence validation against pg_roles]
-- ============================================================================
-- 11A. Tabular Query for Standard Roles and Function Owners
WITH base_target_roles AS (
  SELECT rolname FROM pg_catalog.pg_roles 
  WHERE rolname IN ('postgres', 'authenticated', 'anon', 'service_role', current_user, session_user)
  UNION
  SELECT DISTINCT pg_catalog.pg_get_userbyid(p.proowner)
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proowner IS NOT NULL
)
SELECT 
  r.rolname AS evaluated_role,
  c.relname AS table_name,
  has_schema_privilege(r.rolname, 'public', 'USAGE') AS schema_usage,
  has_table_privilege(r.rolname, c.oid, 'SELECT') AS can_select,
  has_table_privilege(r.rolname, c.oid, 'INSERT') AS can_insert,
  has_table_privilege(r.rolname, c.oid, 'UPDATE') AS can_update,
  has_table_privilege(r.rolname, c.oid, 'DELETE') AS can_delete
FROM base_target_roles r
CROSS JOIN pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' 
  AND c.relname IN ('attendance_records', 'profiles', 'idle_sessions', 'system_alerts', 'system_alert_remediations')
  AND EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r.rolname)
ORDER BY c.relname, r.rolname;

-- 11B. Dynamic Procedural Discovery Incorporating Validated Cron Execution Roles
DO $$
DECLARE
  v_cron_schema text;
  v_job_regclass regclass;
  v_has_job_access boolean;
  v_has_username_col boolean := false;
  v_total_cron_jobs integer := 0;
  v_null_username_jobs integer := 0;
  v_valid_username_jobs integer := 0;
  v_cron_roles text[] := ARRAY[]::text[];
  v_invalid_roles text[] := ARRAY[]::text[];
  v_target_roles text[] := ARRAY[]::text[];
  v_role text;
  v_tbl RECORD;
  v_usage boolean;
  v_select boolean;
  v_insert boolean;
  v_update boolean;
  v_delete boolean;
  v_role_exists boolean;
  v_count_sql text;
  v_distinct_sql text;
  r RECORD;
BEGIN
  -- 1. Collect standard application, administrative and function owner roles
  FOR r IN (
    SELECT rolname FROM pg_catalog.pg_roles 
    WHERE rolname IN ('postgres', 'authenticated', 'anon', 'service_role', current_user, session_user)
    UNION
    SELECT DISTINCT pg_catalog.pg_get_userbyid(p.proowner)
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proowner IS NOT NULL
  ) LOOP
    IF r.rolname IS NOT NULL AND NOT (r.rolname = ANY(v_target_roles)) THEN
      SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r.rolname) INTO v_role_exists;
      IF v_role_exists THEN
        v_target_roles := array_append(v_target_roles, r.rolname);
      END IF;
    END IF;
  END LOOP;

  -- 2. Discover actual installed pg_cron schema from pg_extension
  SELECT nsp.nspname 
  INTO v_cron_schema
  FROM pg_catalog.pg_extension ext
  JOIN pg_catalog.pg_namespace nsp ON nsp.oid = ext.extnamespace
  WHERE ext.extname = 'pg_cron';

  IF v_cron_schema IS NULL THEN
    RAISE NOTICE '[CONFIRMED FACT]: pg_cron extension is not installed. No cron execution roles to discover.';
  ELSE
    -- Resolve job table using discovered schema
    v_job_regclass := to_regclass(quote_ident(v_cron_schema) || '.job');
    
    IF v_job_regclass IS NULL THEN
      RAISE NOTICE '[CONFIRMED FACT]: Relation %.job does not exist in catalog.', v_cron_schema;
    ELSE
      SELECT has_table_privilege(current_user, v_job_regclass, 'SELECT') INTO v_has_job_access;
      IF NOT v_has_job_access THEN
        RAISE NOTICE '[INACCESSIBLE INFORMATION]: Current user (%) lacks SELECT on %.job. Cron execution roles cannot be discovered.', current_user, v_cron_schema;
      ELSE
        -- Check if 'username' column exists on job relation
        SELECT EXISTS (
          SELECT 1 FROM pg_catalog.pg_attribute 
          WHERE attrelid = v_job_regclass AND attname = 'username' AND NOT attisdropped
        ) INTO v_has_username_col;

        -- Count total scheduled jobs dynamically
        v_count_sql := 'SELECT count(*) FROM ' || quote_ident(v_cron_schema) || '.job';
        EXECUTE v_count_sql INTO v_total_cron_jobs;

        IF v_total_cron_jobs = 0 THEN
          RAISE NOTICE '[CONFIRMED FACT]: %.job table is empty (0 scheduled jobs found).', v_cron_schema;
        ELSIF NOT v_has_username_col THEN
          RAISE NOTICE '[CONFIRMED FACT]: %.job contains % scheduled job(s), but lacks a "username" column. Execution roles cannot be discovered.', v_cron_schema, v_total_cron_jobs;
        ELSE
          -- Track jobs with NULL usernames separately
          v_count_sql := 'SELECT count(*) FROM ' || quote_ident(v_cron_schema) || '.job WHERE username IS NULL';
          EXECUTE v_count_sql INTO v_null_username_jobs;
          v_valid_username_jobs := v_total_cron_jobs - v_null_username_jobs;

          RAISE NOTICE '[CONFIRMED FACT]: %.job contains % total job(s) (% with specified username, % with NULL username).',
            v_cron_schema, v_total_cron_jobs, v_valid_username_jobs, v_null_username_jobs;

          -- Iterate distinct non-NULL usernames using dynamically quoted schema
          v_distinct_sql := 'SELECT DISTINCT username FROM ' || quote_ident(v_cron_schema) || '.job WHERE username IS NOT NULL';
          FOR r IN EXECUTE v_distinct_sql LOOP
            -- Validate role existence in pg_catalog.pg_roles before adding to target set
            SELECT EXISTS (
              SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r.username::text
            ) INTO v_role_exists;

            IF NOT v_role_exists THEN
              RAISE WARNING '[SECURITY RISK / INVALID ROLE]: %.job specifies execution username "%", but this role DOES NOT EXIST in pg_roles. Skipping privilege checks.', v_cron_schema, r.username;
              IF NOT (r.username::text = ANY(v_invalid_roles)) THEN
                v_invalid_roles := array_append(v_invalid_roles, r.username::text);
              END IF;
            ELSE
              -- Valid existing role
              IF NOT (r.username::text = ANY(v_target_roles)) THEN
                v_target_roles := array_append(v_target_roles, r.username::text);
                v_cron_roles := array_append(v_cron_roles, r.username::text);
              END IF;
            END IF;
          END LOOP;

          IF array_length(v_cron_roles, 1) IS NOT NULL THEN
            RAISE NOTICE '[CONFIRMED FACT]: Discovered and added valid cron execution role(s) to target set: %',
              pg_catalog.array_to_string(v_cron_roles, ', ');
          ELSIF v_valid_username_jobs > 0 THEN
            RAISE NOTICE '[CONFIRMED FACT]: Discovered cron execution roles are already included in standard target roles.';
          END IF;

          IF array_length(v_invalid_roles, 1) IS NOT NULL THEN
            RAISE WARNING '[AUDIT WARNING]: %.job contains references to non-existent roles: %',
              v_cron_schema, pg_catalog.array_to_string(v_invalid_roles, ', ');
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  -- 3. Evaluate effective privilege matrix for all validated roles
  RAISE NOTICE '--- Evaluated Effective Privileges Matrix (Notices Output) ---';
  FOREACH v_role IN ARRAY v_target_roles LOOP
    SELECT has_schema_privilege(v_role, 'public', 'USAGE') INTO v_usage;
    RAISE NOTICE 'Role "%": public USAGE = %', v_role, v_usage;

    FOR v_tbl IN (
      SELECT c.relname, c.oid FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' 
        AND c.relname IN ('attendance_records', 'profiles', 'idle_sessions', 'system_alerts', 'system_alert_remediations')
      ORDER BY c.relname
    ) LOOP
      SELECT has_table_privilege(v_role, v_tbl.oid, 'SELECT') INTO v_select;
      SELECT has_table_privilege(v_role, v_tbl.oid, 'INSERT') INTO v_insert;
      SELECT has_table_privilege(v_role, v_tbl.oid, 'UPDATE') INTO v_update;
      SELECT has_table_privilege(v_role, v_tbl.oid, 'DELETE') INTO v_delete;

      RAISE NOTICE '   -> Table %: SELECT=%, INSERT=%, UPDATE=%, DELETE=%',
        rpad(v_tbl.relname, 28, ' '), v_select, v_insert, v_update, v_delete;
    END LOOP;
  END LOOP;
END $$;

-- ============================================================================
-- BLOCK 12: ACTIVE ROW LEVEL SECURITY POLICIES
-- [CONFIRMED FACTS]
-- ============================================================================
SELECT 
  schemaname, 
  tablename, 
  policyname, 
  permissive, 
  roles, 
  cmd, 
  qual AS using_expression, 
  with_check AS with_check_expression
FROM pg_catalog.pg_policies 
WHERE schemaname = 'public' 
  AND tablename IN ('attendance_records', 'profiles', 'idle_sessions', 'system_alerts', 'system_alert_remediations')
ORDER BY tablename, policyname;

-- ============================================================================
-- BLOCK 13: RESILIENT pg_cron DEEP AUDIT, DYNAMIC SCHEDULE & PRIVILEGE EVALUATION
-- [CONFIRMED FACTS, INFERRED PRIVILEGES & INACCESSIBLE BOUNDARIES]
-- Dynamically discovers actual pg_cron extension schema, inspects job table
-- with quoted identifiers, redacts command text to prevent secret exposure,
-- and inspects all schedule overloads safely.
-- ============================================================================
-- 13A. Extension Metadata
SELECT 
  extname, 
  extversion, 
  nsp.nspname AS extension_schema
FROM pg_catalog.pg_extension ext
JOIN pg_catalog.pg_namespace nsp ON nsp.oid = ext.extnamespace
WHERE ext.extname = 'pg_cron';

-- 13B. Dynamic Catalog Inspection of All cron.schedule Overloads
-- [RUNTIME SAFETY]: Evaluates postgres role EXECUTE privilege using role OID check.
SELECT 
  p.oid AS schedule_function_oid,
  nsp.nspname AS extension_schema,
  p.proname AS function_name,
  pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_arguments,
  pg_catalog.pg_get_function_result(p.oid) AS return_type,
  pg_catalog.pg_get_userbyid(p.proowner) AS function_owner,
  p.prosecdef AS is_security_definer,
  has_function_privilege(current_user, p.oid, 'EXECUTE') AS current_user_can_execute,
  CASE 
    WHEN (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'postgres') IS NULL THEN 'ROLE_NOT_PRESENT'
    WHEN has_function_privilege((SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'postgres'), p.oid, 'EXECUTE') THEN 'GRANTED'
    ELSE 'DENIED'
  END AS postgres_can_execute
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace nsp ON nsp.oid = p.pronamespace
WHERE p.proname = 'schedule'
  AND nsp.nspname IN (
    SELECT extnsp.nspname 
    FROM pg_catalog.pg_extension ext
    JOIN pg_catalog.pg_namespace extnsp ON extnsp.oid = ext.extnamespace
    WHERE ext.extname = 'pg_cron'
    UNION
    SELECT 'cron'
  )
ORDER BY p.oid;

-- 13C. Procedural Inspection of pg_cron Job Table and Worker Overloads
DO $$
DECLARE
  v_cron_schema text;
  v_job_regclass regclass;
  v_has_job_access boolean;
  v_cols text[];
  v_select_cols text;
  v_sql text;
  r RECORD;
  v_job_json jsonb;
  v_username text;
  v_jobid text;
  v_jobname text;
  v_schedule text;
  v_active text;
  v_command text;
  v_cmd_matches_worker boolean;
  r_role RECORD;
  r_proc RECORD;
  r_sched RECORD;
  v_sched_count integer := 0;
  v_has_schedule_priv boolean;
  v_worker_exec_priv boolean;
  v_cron_schema_usage boolean;
  v_procs_found integer := 0;
  v_tbl RECORD;
  v_tbl_can_select boolean;
  v_tbl_can_insert boolean;
  v_tbl_can_update boolean;
  v_job_count integer := 0;
  v_has_username_col boolean := false;
BEGIN
  -- 1. Discover actual installed pg_cron extension schema
  SELECT nsp.nspname 
  INTO v_cron_schema
  FROM pg_catalog.pg_extension ext
  JOIN pg_catalog.pg_namespace nsp ON nsp.oid = ext.extnamespace
  WHERE ext.extname = 'pg_cron';

  IF v_cron_schema IS NULL THEN
    RAISE NOTICE '[CONFIRMED FACT]: pg_cron extension is NOT installed on this PostgreSQL instance.';
    RETURN;
  END IF;

  RAISE NOTICE '[CONFIRMED FACT]: pg_cron extension is active in schema "%".', v_cron_schema;

  -- 2. Inspect job table existence and read access in the discovered schema
  v_job_regclass := to_regclass(quote_ident(v_cron_schema) || '.job');
  
  IF v_job_regclass IS NULL THEN
    RAISE NOTICE '[CONFIRMED FACT]: Relation %.job does not exist in catalog.', v_cron_schema;
  ELSE
    SELECT has_table_privilege(current_user, v_job_regclass, 'SELECT') INTO v_has_job_access;
    IF NOT v_has_job_access THEN
      RAISE NOTICE '[INACCESSIBLE INFORMATION]: Current role (%) lacks SELECT privilege on %.job. Scheduled jobs and execution roles cannot be inspected.', current_user, v_cron_schema;
    ELSE
      -- Dynamically discover all existing column names of the job relation
      SELECT pg_catalog.array_agg(attname::text) INTO v_cols
      FROM pg_catalog.pg_attribute
      WHERE attrelid = v_job_regclass AND attnum > 0 AND NOT attisdropped;

      RAISE NOTICE '[CONFIRMED FACT]: Discovered columns on %.job: %', v_cron_schema, pg_catalog.array_to_string(v_cols, ', ');

      -- Check if 'username' column exists among discovered columns
      v_has_username_col := COALESCE('username' = ANY(v_cols), false);

      -- Construct safe dynamic SELECT statement using only columns that actually exist
      SELECT pg_catalog.string_agg(pg_catalog.quote_ident(c), ', ')
      INTO v_select_cols
      FROM pg_catalog.unnest(v_cols) c
      WHERE c IN ('jobid', 'jobname', 'schedule', 'command', 'nodename', 'nodeport', 'database', 'username', 'active');

      -- NULL-safe guard: Check whether any recognized columns exist
      IF v_select_cols IS NULL THEN
        RAISE NOTICE '[WARNING]: %.job has NO recognized columns (jobid, jobname, schedule, command, nodename, nodeport, database, username, active). Skipping row inspection.', v_cron_schema;
      ELSE
        v_sql := 'SELECT ' || v_select_cols || ' FROM ' || quote_ident(v_cron_schema) || '.job';
        v_job_count := 0;
        
        FOR r IN EXECUTE v_sql LOOP
          v_job_count := v_job_count + 1;
          v_job_json := pg_catalog.to_jsonb(r);
          
          v_jobid := COALESCE(v_job_json->>'jobid', '[COLUMN NOT PRESENT]');
          v_jobname := COALESCE(v_job_json->>'jobname', '[COLUMN NOT PRESENT]');
          v_schedule := COALESCE(v_job_json->>'schedule', '[COLUMN NOT PRESENT]');
          v_active := COALESCE(v_job_json->>'active', '[COLUMN NOT PRESENT]');
          v_command := COALESCE(v_job_json->>'command', '');
          
          -- Evaluate worker match without exposing secret tokens or connection strings
          v_cmd_matches_worker := (v_command ILIKE '%process_pending_idle_escalations%');

          IF v_has_username_col THEN
            v_username := v_job_json->>'username';
          ELSE
            v_username := NULL;
          END IF;

          RAISE NOTICE '  -> Job ID: %, Name: %, Schedule: %, Active: %, Execution Role: %, References Target Worker: %', 
            v_jobid, v_jobname, v_schedule, v_active, 
            CASE 
              WHEN NOT v_has_username_col THEN '[USERNAME COLUMN NOT PRESENT IN THIS PG_CRON SCHEMA]'
              WHEN v_username IS NULL THEN '[NULL/UNSPECIFIED USERNAME]'
              ELSE v_username 
            END,
            v_cmd_matches_worker;

          IF v_cmd_matches_worker THEN
            RAISE NOTICE '     [TARGET WORKER DETECTED]: Job % calls process_pending_idle_escalations. (Command text redacted for security).', v_jobid;
          END IF;

          IF v_username IS NOT NULL THEN
            -- Check if execution role exists in pg_roles before probing privileges
            SELECT 
              rolname, rolsuper, rolbypassrls, rolcanlogin AS can_login 
            FROM pg_catalog.pg_roles 
            WHERE rolname = v_username
            INTO r_role;

            IF r_role.rolname IS NULL THEN
              RAISE WARNING '     [CRITICAL RISK]: Job execution user "%" DOES NOT EXIST in pg_roles!', v_username;
            ELSE
              RAISE NOTICE '     Role "%": Superuser=%, BypassRLS=%, CanLogin=%', 
                r_role.rolname, r_role.rolsuper, r_role.rolbypassrls, r_role.can_login;

              -- Check schema USAGE for cron execution role
              SELECT has_schema_privilege(v_username, 'public', 'USAGE') INTO v_cron_schema_usage;
              RAISE NOTICE '     Schema public USAGE for "%": %', v_username, v_cron_schema_usage;

              -- Check table privileges for this cron execution role across all target tables
              FOR v_tbl IN (
                SELECT relname, oid FROM pg_catalog.pg_class 
                WHERE relnamespace = 'public'::regnamespace 
                  AND relname IN ('attendance_records', 'idle_sessions', 'system_alerts', 'profiles', 'system_alert_remediations')
              ) LOOP
                SELECT has_table_privilege(v_username, v_tbl.oid, 'SELECT') INTO v_tbl_can_select;
                SELECT has_table_privilege(v_username, v_tbl.oid, 'INSERT') INTO v_tbl_can_insert;
                SELECT has_table_privilege(v_username, v_tbl.oid, 'UPDATE') INTO v_tbl_can_update;
                RAISE NOTICE '       Table % privileges for "%": SELECT=%, INSERT=%, UPDATE=%',
                  v_tbl.relname, v_username, v_tbl_can_select, v_tbl_can_insert, v_tbl_can_update;
              END LOOP;

              -- Inspect EXECUTE privilege against EVERY discovered overload OID of process_pending_idle_escalations
              v_procs_found := 0;
              FOR r_proc IN (
                SELECT p.oid, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid) AS args,
                       p.prosecdef, pg_catalog.pg_get_userbyid(p.proowner) AS owner_name
                FROM pg_catalog.pg_proc p
                JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                WHERE n.nspname = 'public' AND p.proname = 'process_pending_idle_escalations'
              ) LOOP
                v_procs_found := v_procs_found + 1;
                SELECT has_function_privilege(v_username, r_proc.oid, 'EXECUTE') INTO v_worker_exec_priv;
                RAISE NOTICE '     Worker Overload OID % [%(%)]: Owner=%, SecDef=% -> Role "%" EXECUTE: %',
                  r_proc.oid, r_proc.proname, r_proc.args, r_proc.owner_name, r_proc.prosecdef, v_username, v_worker_exec_priv;
                
                IF r_proc.prosecdef THEN
                  RAISE NOTICE '       (Security Definer active: Caller role "%" requires function EXECUTE and schema USAGE. Function executes under owner "%"; owner table privileges, RLS behavior, search_path, and dependencies must also be verified).',
                    v_username, r_proc.owner_name;
                ELSE
                  RAISE NOTICE '       (Security Invoker active: Caller role "%" executes under caller identity; caller directly requires table grants and RLS policy permissions on idle_sessions, system_alerts, and dependencies).',
                    v_username;
                END IF;
              END LOOP;

              IF v_procs_found = 0 THEN
                RAISE NOTICE '     Worker function public.process_pending_idle_escalations does not yet exist in pg_proc.';
              END IF;
            END IF;
          END IF;
        END LOOP;

        -- Distinguish empty table from inaccessible
        IF v_job_count = 0 THEN
          RAISE NOTICE '[CONFIRMED FACT]: %.job table is empty (0 jobs configured).', v_cron_schema;
        ELSE
          RAISE NOTICE '[CONFIRMED FACT]: Total scheduled jobs inspected: %', v_job_count;
        END IF;

        IF NOT v_has_username_col THEN
          RAISE NOTICE '[CONFIRMED FACT]: Note: %.job lacks "username" column; cron execution roles could not be discovered via %.job.', v_cron_schema, v_cron_schema;
        END IF;
      END IF;
    END IF;
  END IF;

  -- 3. Dynamic, version-safe inspection of all schedule overloads in discovered schema
  RAISE NOTICE '--- Discovering schedule Overloads in schema "%" ---', v_cron_schema;
  v_sched_count := 0;
  FOR r_sched IN (
    SELECT 
      p.oid,
      nsp.nspname AS sch_name,
      p.proname,
      pg_catalog.pg_get_function_identity_arguments(p.oid) AS args,
      pg_catalog.pg_get_function_result(p.oid) AS ret_type,
      pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
      p.prosecdef AS is_secdef
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace nsp ON nsp.oid = p.pronamespace
    WHERE p.proname = 'schedule'
      AND nsp.nspname = v_cron_schema
    ORDER BY p.oid
  ) LOOP
    v_sched_count := v_sched_count + 1;
    SELECT has_function_privilege(current_user, r_sched.oid, 'EXECUTE') INTO v_has_schedule_priv;
    RAISE NOTICE '  -> Overload OID %: %.%(%) RETURNS % | Owner: % | SecDef: % | Current User EXECUTE: %',
      r_sched.oid, r_sched.sch_name, r_sched.proname, r_sched.args, r_sched.ret_type, r_sched.owner_name, r_sched.is_secdef, v_has_schedule_priv;
  END LOOP;

  IF v_sched_count = 0 THEN
    RAISE NOTICE '[WARNING]: No schedule function overloads discovered in schema "%".', v_cron_schema;
  ELSE
    RAISE NOTICE '[CONFIRMED FACT]: Discovered % schedule overload(s) in schema "%".', v_sched_count, v_cron_schema;
  END IF;
END $$;
