# Desktop Monitor — Idle Detection & Alert Escalation: Revision 7 Deployment Guide

**Target Environment**: Supabase PostgreSQL Staging & Production  
**Migration Artifact**: [`supabase/migrations/20261117_idle_detection_revision7_fixes.sql`](file:///c:/Users/DURGA/OneDrive/Desktop/desktop%20monitor/supabase/migrations/20261117_idle_detection_revision7_fixes.sql)  
**Deployment Type**: Online, Zero-Downtime, Non-Destructive Procedural Replacement  

---

## 1. Pre-Deployment Pre-Flight Checks

Before applying this migration to staging or production:

1. **Verify No Destructive Operations**:
   Confirm that the migration script contains zero `DROP TABLE`, `DROP COLUMN`, or `TRUNCATE` operations.
   ```sql
   -- Verification query to verify existing objects remain intact
   SELECT count(*) FROM public.attendance_records;
   SELECT count(*) FROM public.idle_sessions;
   SELECT count(*) FROM public.system_alerts;
   SELECT count(*) FROM public.system_alert_remediations;
   ```

2. **Verify Required Dependent Columns**:
   Confirm that the `system_alerts` table possesses the `metadata` JSONB column:
   ```sql
   SELECT column_name, data_type, is_nullable
   FROM information_schema.columns
   WHERE table_schema = 'public' 
     AND table_name = 'system_alerts'
     AND column_name = 'metadata';
   -- Must return data_type = 'jsonb'
   ```

3. **Verify Existing Function Signatures**:
   Ensure existing function signatures match the replacement signatures exactly:
   ```sql
   SELECT routine_name, routine_type
   FROM information_schema.routines
   WHERE routine_schema = 'public'
     AND routine_name IN (
       'process_pending_idle_escalations',
       'acknowledge_system_alert',
       'fn_sync_attendance_idle_sessions',
       'record_idle_telemetry'
     );
   ```

---

## 2. Deployment Instructions

### Method A: Supabase CLI (Recommended)
Run the migration through the official Supabase CLI from the project root:
```bash
# Push new migration to linked Supabase project
supabase db push
```

### Method B: Supabase Dashboard SQL Editor
1. Open your Supabase Project Dashboard.
2. Navigate to **SQL Editor** -> **New Query**.
3. Paste the contents of [`supabase/migrations/20261117_idle_detection_revision7_fixes.sql`](file:///c:/Users/DURGA/OneDrive/Desktop/desktop%20monitor/supabase/migrations/20261117_idle_detection_revision7_fixes.sql).
4. Click **Run**.
5. Check the output log for `Query returned successfully`.

---

## 3. Post-Deployment Verification Queries

Run the following SQL queries immediately following migration application to verify security and procedural health:

### 1. Function Owners and Execution Permissions
```sql
SELECT 
  p.proname AS function_name,
  pg_get_userbyid(p.proowner) AS owner_name,
  p.prosecdef AS is_security_definer,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_can_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'record_idle_telemetry',
    'acknowledge_system_alert',
    'process_pending_idle_escalations',
    'fn_sync_attendance_idle_sessions'
  );
```
**Expected Results**:
- `owner_name`: `postgres`
- `is_security_definer`: `true`
- `anon_can_execute`: `false` for all functions
- `authenticated_can_execute`: `true` for `record_idle_telemetry` and `acknowledge_system_alert`; `false` for `process_pending_idle_escalations` and `fn_sync_attendance_idle_sessions`
- `service_role_can_execute`: `true` for all functions

### 2. Trigger Active Verification
```sql
SELECT 
  tgname AS trigger_name,
  tgenabled AS is_enabled,
  relname AS table_name
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
WHERE t.tgname = 'trg_attendance_sync_idle_sessions';
-- Expected: is_enabled = 'O' (Enabled), table_name = 'attendance_records'
```

### 3. Verification of Search Path Injection Protection
```sql
SELECT 
  proname, 
  proconfig 
FROM pg_proc 
JOIN pg_namespace ON pg_namespace.oid = pg_proc.pronamespace
WHERE pg_namespace.nspname = 'public' 
  AND proname IN ('process_pending_idle_escalations', 'acknowledge_system_alert', 'fn_sync_attendance_idle_sessions')
  AND proconfig @> ARRAY['search_path='];
-- Must return 3 rows showing explicit empty search_path
```

---

## 4. Rollback Strategy & Considerations

Because the Revision 7 migration is strictly additive and replaces procedural function bodies using `CREATE OR REPLACE FUNCTION` and recreates the attendance trigger, rollback can be achieved without data restoration or downtime:

### Rollback Plan
If an unexpected edge case occurs in staging:
1. Re-apply the previous function definitions from [`supabase/migrations/20261116_idle_detection_module.sql`](file:///c:/Users/DURGA/OneDrive/Desktop/desktop%20monitor/supabase/migrations/20261116_idle_detection_module.sql) for `process_pending_idle_escalations`, `acknowledge_system_alert`, and `fn_sync_attendance_idle_sessions`.
2. Existing data in `idle_sessions`, `system_alerts`, and `system_alert_remediations` remains structurally identical and 100% compatible.
3. No column drops or data migrations are required to roll back.
