# Desktop Monitor — Technical Handover

**Supabase Project Ref:** `qtihjwqcraymlnetaiqn`  
**Timezone:** `Asia/Kolkata` (IST)  
**Deployed Cleanup Edge Function:** `rapid-worker` (invoked daily by `pg_cron` job `"cleanup-old-screenshots"`)

---

## SQL Migration Order

Run SQL migrations in `supabase/migrations/` in chronological filename order:

1. `supabase/migrations/20261115_attendance_module.sql`
2. `supabase/migrations/20261116_idle_detection_module.sql`
3. `supabase/migrations/20261117_idle_detection_revision7_fixes.sql`
4. `supabase/migrations/20261124_rev11_corrections.sql`
5. `supabase/migrations/20261126_attendance_visibility.sql`
6. `supabase/migrations/20261127_attendance_autoclose_and_corrections.sql`
7. `supabase/migrations/20261128_hr_correct_attendance_roles.sql`
8. `supabase/migrations/20261129_user_approval_onboarding.sql`
9. `supabase/migrations/20261201_app_usage_tracking.sql` *(Phase 1)*

10. `supabase/migrations/20261202_user_suspension.sql` *(Phase 2)*

---

## Completed Phases

### Phase 1: App & Website Usage Tracking
- **Database (`supabase/migrations/20261201_app_usage_tracking.sql`):**
  - Created `public.app_usage` (`id`, `user_id`, `attendance_id`, `app_name`, `window_title`, `domain`, `started_at`, `duration_seconds`, `created_at`) with indexes on `(user_id, started_at DESC)`, `(attendance_id, started_at DESC)`, and `(started_at)`.
  - Enabled RLS on `public.app_usage`:
    - Users can `SELECT` their own rows (`user_id = auth.uid()`).
    - `team_lead` (case-insensitive) can `SELECT` rows for active users in their own department.
    - `manager`, `hr`, and `admin` (case-insensitive) can `SELECT` all rows.
    - Only active users (`profiles.account_status = 'active'` and `is_active = true`) can `INSERT` rows for their own `attendance_records` shift.
  - Added `monitor_settings.app_tracking_enabled` (boolean, default `true`), updated the `Admin only update monitor settings` policy for case-insensitive `'admin'`, and updated `fn_audit_monitor_settings()` to audit `app_tracking_enabled` changes in `monitor_settings_audit`.
- **Edge Function Cleanup (`supabase/functions/rapid-worker/index.ts`):**
  - Preserved 5-day `"screenshots"` Storage + DB metadata cleanup.
  - Added 90-day batch deletion (`100` rows/call) for `public.app_usage` (`started_at < now() - 90 days`).
  - Returns `{ deleted_files, deleted_rows, deleted_app_usage_rows, errors }`.
- **Windows Python Agent (`public/desktop_agent/agent.py`, `public/desktop_agent/requirements.txt`):**
  - Added `uiautomation>=2.0.18` dependency alongside `requests` and `keyring`.
  - Every `30` seconds while `profiles.account_status = 'active'`, `attendance_records.status = 'working'`, and `monitor_settings.app_tracking_enabled = true`: captures foreground app name, window title, and (for Chrome/Edge/Firefox/Brave/Opera/Vivaldi) domain only (`extract_domain_only`, stripping paths/query strings and ignoring typed search queries/password fields).
  - Flushes batched inserts to `public.app_usage` (every 2 samples / ~60s, on shift pause/stop, or on agent exit).
- **Frontend UI:**
  - `src/pages/SettingsPage.jsx`: Added Admin toggle for **App & Website Usage Tracking** (`monitor_settings.app_tracking_enabled`).
  - `src/lib/appUsageService.js` & `src/pages/AppWebUsagePage.jsx`: Added `/app-usage` (**App & Web Usage**) page with employee & IST date selectors, KPI summary, **Top Applications** & **Top Websites** bar charts, breakdown tables, and error/Retry handling.
  - Wired `/app-usage` in `src/routes/AppRoutes.jsx`, `src/components/navigation/Sidebar.jsx`, and `src/components/navigation/Header.jsx`.

### Phase 2 — Employee Suspension

- Admins use `admin_suspend_user` and `admin_reinstate_user` in User Approvals for timed (IST) or indefinite suspensions. Suspension blocks portal access and attendance, stops monitoring, and closes open shifts with an audit note.
- `expire_suspensions` restores timed accounts with their existing role and approval metadata. The `expire-user-suspensions` pg_cron job runs every five minutes if available. Opening User Approvals also processes due suspensions. Indefinite suspensions require manual reinstatement.
- The portal listens for changes to the signed-in user's profile and refreshes it every minute as a fallback.
