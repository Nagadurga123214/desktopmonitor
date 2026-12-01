import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Clock,
  Calendar,
  Coffee,
  AlertCircle,
  RefreshCw,
  Hourglass,
  Timer,
  Database,
  Copy,
  Check,
  History,
  ArrowRight,
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { useIdleTracker } from '../hooks/useIdleTracker';
import { Badge } from '../components/common/Badge';
import { Button } from '../components/common/Button';
import { AttendanceHistoryReports } from '../components/attendance/AttendanceHistoryReports';
import { ShiftCorrectionNoticeBanner } from '../components/attendance/ShiftCorrectionNoticeBanner';
import { getRoleDashboardPath } from '../lib/roleUtils';
import {
  getTodayAttendance,
  getAttendanceHistory,
  computeLiveWorkDuration,
  computeLiveBreakDuration,
  formatSecondsToHHMMSS,
  formatSecondsToFriendly,
  formatTime
} from '../lib/attendanceService';

export function AttendancePage() {
  const { user, profile } = useAuth();
  const { todayRecord, refreshAttendanceRecord } = useIdleTracker();
  const [searchParams, setSearchParams] = useSearchParams();

  // Active Tab: 'clock' | 'reports'
  const activeTab = searchParams.get('tab') === 'reports' ? 'reports' : 'clock';
  const setActiveTab = (tab) => {
    setSearchParams(tab === 'reports' ? { tab: 'reports' } : {});
  };

  // State
  const [historyRecords, setHistoryRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tableMissing, setTableMissing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [showSqlDialog, setShowSqlDialog] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [currentNow, setCurrentNow] = useState(() => new Date());

  // Ticking timer updated every second
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentNow(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Initial load & sync history when shared todayRecord changes
  useEffect(() => {
    let isCancelled = false;

    async function loadAttendanceData() {
      if (!user?.id) {
        if (!isCancelled) setLoading(false);
        return;
      }

      try {
        const [todayRes, historyRes] = await Promise.all([
          getTodayAttendance(user.id),
          getAttendanceHistory(user.id),
        ]);

        if (!isCancelled) {
          setTableMissing(Boolean(todayRes.tableMissing));
          setHistoryRecords(historyRes.data || []);
          setErrorMessage(historyRes.error?.message || '');
        }
      } catch (err) {
        if (!isCancelled) {
          setErrorMessage(err?.message || 'Failed to load attendance records.');
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }

    loadAttendanceData();

    return () => {
      isCancelled = true;
    };
  }, [user, todayRecord?.status, todayRecord?.clock_out, todayRecord?.total_break_seconds]);

  // Refresh handler
  const handleRefresh = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    setErrorMessage('');
    try {
      const [todayRes, historyRes] = await Promise.all([
        getTodayAttendance(user.id),
        getAttendanceHistory(user.id),
        typeof refreshAttendanceRecord === 'function' ? refreshAttendanceRecord() : Promise.resolve(null),
      ]);
      setTableMissing(Boolean(todayRes.tableMissing));
      setHistoryRecords(historyRes.data || []);
      if (historyRes.error) {
        setErrorMessage(historyRes.error.message || 'Refresh failed.');
      }
    } catch (err) {
      setErrorMessage(err?.message || 'Refresh failed.');
    } finally {
      setLoading(false);
    }
  }, [user, refreshAttendanceRecord]);

  // Derive Current Shift Status from shared IdleTrackerContext todayRecord
  // 'not_started' | 'working' | 'on_break' | 'completed'
  const currentStatus = todayRecord?.status || 'not_started';

  // Live Durations
  const liveWorkSeconds = useMemo(
    () => computeLiveWorkDuration(todayRecord, currentNow),
    [todayRecord, currentNow]
  );

  const liveBreakSeconds = useMemo(
    () => computeLiveBreakDuration(todayRecord, currentNow),
    [todayRecord, currentNow]
  );

  // Status Presentation Helpers
  const statusConfig = {
    not_started: {
      label: 'Not Started',
      badgeVariant: 'neutral',
      pulse: false,
      description: 'You have not clocked in for today yet.',
      theme: 'slate',
    },
    working: {
      label: 'Working',
      badgeVariant: 'active',
      pulse: true,
      description: 'Productive work session in progress. Break time is excluded.',
      theme: 'emerald',
    },
    on_break: {
      label: 'On Break',
      badgeVariant: 'idle',
      pulse: true,
      description: 'Work timer is paused. Remember to end your break when returning.',
      theme: 'amber',
    },
    completed: {
      label: 'Completed',
      badgeVariant: 'info',
      pulse: false,
      description: 'Work session for today has concluded.',
      theme: 'blue',
    },
  };

  const currentCfg = statusConfig[currentStatus] || statusConfig.not_started;
  const dashboardPath = getRoleDashboardPath(profile?.role || user?.user_metadata?.role);

  // Formatted date string for today (IST)
  const formattedTodayDate = currentNow.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });

  const formattedLiveClock = currentNow.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });

  // Copy SQL Migration Script (Overnight Shift & Concurrency Hardened)
  const SQL_MIGRATION_TEXT = `-- 1. Table: public.attendance_records
CREATE TABLE IF NOT EXISTS public.attendance_records (
  id pg_catalog.uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id pg_catalog.uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  work_date pg_catalog.date NOT NULL DEFAULT ((pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::pg_catalog.date),
  status pg_catalog.text NOT NULL CHECK (status IN ('working', 'on_break', 'completed')) DEFAULT 'working',
  clock_in pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  clock_out pg_catalog.timestamptz,
  current_break_start pg_catalog.timestamptz,
  total_break_seconds pg_catalog.integer NOT NULL DEFAULT 0,
  total_work_seconds pg_catalog.integer,
  breaks pg_catalog.jsonb NOT NULL DEFAULT '[]'::pg_catalog.jsonb,
  notes pg_catalog.text,
  created_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at pg_catalog.timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_attendance_user_work_date UNIQUE (user_id, work_date)
);

-- 2. Indexes & RLS
CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON public.attendance_records (user_id, work_date DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_status ON public.attendance_records (status);
CREATE INDEX IF NOT EXISTS idx_attendance_user_active ON public.attendance_records (user_id, clock_in DESC) WHERE status IN ('working', 'on_break');
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Employees can view own attendance" ON public.attendance_records;
DROP POLICY IF EXISTS "Employees can insert own attendance" ON public.attendance_records;
DROP POLICY IF EXISTS "Employees can update own attendance" ON public.attendance_records;
DROP POLICY IF EXISTS "Employees can delete own attendance" ON public.attendance_records;

-- Employees have SELECT access only to their own attendance records
CREATE POLICY "Employees can view own attendance" ON public.attendance_records FOR SELECT TO authenticated USING (auth.uid() = user_id);

REVOKE ALL ON TABLE public.attendance_records FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.attendance_records FROM authenticated;
GRANT SELECT ON TABLE public.attendance_records TO authenticated;

-- 3. Hardened Atomic RPC with Overnight Shift Support
CREATE OR REPLACE FUNCTION public.manage_attendance(p_action pg_catalog.text)
RETURNS pg_catalog.jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user_id pg_catalog.uuid;
  v_today_work_date pg_catalog.date;
  v_record public.attendance_records%ROWTYPE;
  v_break_duration pg_catalog.integer;
  v_total_work pg_catalog.integer;
  v_new_break pg_catalog.jsonb;
  v_result pg_catalog.jsonb;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required to manage attendance.'; END IF;
  IF p_action NOT IN ('start_work', 'start_break', 'end_break', 'end_work') THEN
    RAISE EXCEPTION 'Invalid attendance action: %. Allowed actions are start_work, start_break, end_break, end_work.', p_action;
  END IF;

  v_today_work_date := (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::pg_catalog.date;

  -- User-level advisory lock serializes simultaneous actions across midnight boundary
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('attendance_user_' || v_user_id::pg_catalog.text)::pg_catalog.bigint
  );

  IF p_action = 'start_work' THEN
    -- Ensure no active shift is running
    SELECT * INTO v_record FROM public.attendance_records
    WHERE user_id = v_user_id AND status IN ('working', 'on_break')
    ORDER BY clock_in DESC LIMIT 1 FOR UPDATE;

    IF v_record.id IS NOT NULL THEN
      RAISE EXCEPTION 'An active work shift is already in progress. Please conclude your ongoing shift before starting a new one.';
    END IF;

    -- Prevent duplicate attendance records for the current work date
    SELECT * INTO v_record FROM public.attendance_records
    WHERE user_id = v_user_id AND work_date = v_today_work_date FOR UPDATE;

    IF v_record.id IS NOT NULL THEN
      RAISE EXCEPTION 'Work shift has already been started for today.';
    END IF;

    BEGIN
      INSERT INTO public.attendance_records (user_id, work_date, status, clock_in, total_break_seconds, breaks, created_at, updated_at)
      VALUES (v_user_id, v_today_work_date, 'working', pg_catalog.now(), 0, '[]'::pg_catalog.jsonb, pg_catalog.now(), pg_catalog.now())
      RETURNING pg_catalog.to_jsonb(attendance_records.*) INTO v_result;
      RETURN v_result;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'Work shift has already been started for today.';
    END;
  ELSE
    -- For start_break, end_break, and end_work: find active ongoing shift (even if started on previous calendar date)
    SELECT * INTO v_record FROM public.attendance_records
    WHERE user_id = v_user_id AND status IN ('working', 'on_break')
    ORDER BY clock_in DESC LIMIT 1 FOR UPDATE;

    IF p_action = 'start_break' THEN
      IF v_record.id IS NULL THEN
        IF EXISTS (SELECT 1 FROM public.attendance_records WHERE user_id = v_user_id AND work_date = v_today_work_date AND status = 'completed') THEN
          RAISE EXCEPTION 'Cannot start a break after the work shift has ended.';
        END IF;
        RAISE EXCEPTION 'Cannot start break before starting work.';
      END IF;
      IF v_record.status = 'on_break' THEN RAISE EXCEPTION 'A break is already active. End the current break before starting another.'; END IF;
      IF v_record.status != 'working' THEN RAISE EXCEPTION 'Cannot start break in current shift status: %', v_record.status; END IF;

      UPDATE public.attendance_records
      SET status = 'on_break', current_break_start = pg_catalog.now(), updated_at = pg_catalog.now()
      WHERE id = v_record.id RETURNING pg_catalog.to_jsonb(attendance_records.*) INTO v_result;
      RETURN v_result;

    ELSIF p_action = 'end_break' THEN
      IF v_record.id IS NULL THEN RAISE EXCEPTION 'Cannot end break before starting work.'; END IF;
      IF v_record.status != 'on_break' OR v_record.current_break_start IS NULL THEN
        RAISE EXCEPTION 'No active break found to end.';
      END IF;

      v_break_duration := GREATEST(0, EXTRACT(epoch FROM (pg_catalog.now() - v_record.current_break_start))::pg_catalog.integer);
      v_new_break := pg_catalog.jsonb_build_object(
        'break_number', pg_catalog.jsonb_array_length(v_record.breaks) + 1,
        'start_time', v_record.current_break_start,
        'end_time', pg_catalog.now(),
        'duration_seconds', v_break_duration
      );

      UPDATE public.attendance_records
      SET status = 'working', current_break_start = NULL,
          total_break_seconds = v_record.total_break_seconds + v_break_duration,
          breaks = pg_catalog.jsonb_concat(v_record.breaks, pg_catalog.jsonb_build_array(v_new_break)),
          updated_at = pg_catalog.now()
      WHERE id = v_record.id RETURNING pg_catalog.to_jsonb(attendance_records.*) INTO v_result;
      RETURN v_result;

    ELSIF p_action = 'end_work' THEN
      IF v_record.id IS NULL THEN
        IF EXISTS (SELECT 1 FROM public.attendance_records WHERE user_id = v_user_id AND work_date = v_today_work_date AND status = 'completed') THEN
          RAISE EXCEPTION 'Work shift for today has already been ended.';
        END IF;
        RAISE EXCEPTION 'Cannot end work before starting work.';
      END IF;
      IF v_record.status = 'on_break' THEN RAISE EXCEPTION 'Cannot end work while on break. Please end your break first.'; END IF;
      IF v_record.status != 'working' THEN RAISE EXCEPTION 'Cannot end work in current shift status: %', v_record.status; END IF;

      v_total_work := GREATEST(0, EXTRACT(epoch FROM (pg_catalog.now() - v_record.clock_in))::pg_catalog.integer - v_record.total_break_seconds);

      UPDATE public.attendance_records
      SET status = 'completed', clock_out = pg_catalog.now(), total_work_seconds = v_total_work, updated_at = pg_catalog.now()
      WHERE id = v_record.id RETURNING pg_catalog.to_jsonb(attendance_records.*) INTO v_result;
      RETURN v_result;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

-- 4. Permissions
REVOKE ALL ON FUNCTION public.manage_attendance(pg_catalog.text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manage_attendance(pg_catalog.text) TO authenticated;`;

  const handleCopySql = () => {
    navigator.clipboard.writeText(SQL_MIGRATION_TEXT);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 2000);
  };

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Page Title & Status Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
              Employee Attendance Tracking
            </h1>
            <Badge variant={currentCfg.badgeVariant} size="sm" pulse={currentCfg.pulse}>
              {currentCfg.label}
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-slate-400 flex items-center gap-2">
            <Calendar className="w-3.5 h-3.5 text-blue-400" />
            <span>{formattedTodayDate}</span>
            <span>•</span>
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            <span className="font-mono text-slate-300">{formattedLiveClock}</span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          {tableMissing && (
            <Button
              variant="secondary"
              size="sm"
              icon={Database}
              onClick={() => setShowSqlDialog(!showSqlDialog)}
              className="text-amber-400 border-amber-500/30 hover:border-amber-500/50"
            >
              SQL Setup Script
            </Button>
          )}

          <Button
            variant="outline"
            size="sm"
            icon={RefreshCw}
            onClick={handleRefresh}
            disabled={loading}
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </Button>
        </div>
      </div>

      {/* Navigation Tabs: Punch Clock vs History & Reports */}
      <div className="flex items-center gap-2 border-b border-line pb-3">
        <button
          onClick={() => setActiveTab('clock')}
          aria-pressed={activeTab === 'clock'}
          className="tab !text-xs !py-2 !px-4 gap-2 flex items-center"
        >
          <Clock className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
          <span>Today&apos;s Shift</span>
        </button>

        <button
          onClick={() => setActiveTab('reports')}
          aria-pressed={activeTab === 'reports'}
          className="tab !text-xs !py-2 !px-4 gap-2 flex items-center"
        >
          <History className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
          <span>Attendance History &amp; Reports</span>
        </button>
      </div>

      {/* Database Setup Notice if table not yet created in Supabase */}
      {tableMissing && (
        <div className="card p-5 border-warn/30 bg-warn/10 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <Database className="w-5 h-5 text-warn shrink-0 mt-0.5" strokeWidth={1.8} />
              <div>
                <h3 className="card-title !text-sm">
                  Supabase Attendance Module Setup Required
                </h3>
                <p className="card-sub !text-xs mt-1">
                  The <code className="font-data text-warn">public.attendance_records</code> table and <code className="font-data text-warn">manage_attendance</code> RPC function have not been created in your Supabase project yet.
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              icon={copiedSql ? Check : Copy}
              onClick={handleCopySql}
              className="shrink-0 text-xs"
            >
              {copiedSql ? 'Copied' : 'Copy SQL'}
            </Button>
          </div>

          {showSqlDialog && (
            <div className="mt-3 p-4 rounded-tpl bg-surface2 border border-line space-y-2">
              <div className="flex items-center justify-between text-xs text-muted">
                <span className="font-semibold text-ink">Migration Script:</span>
                <span>Run in Supabase Dashboard &gt; SQL Editor</span>
              </div>
              <pre className="text-[11px] font-data text-ink overflow-x-auto max-h-48 p-2 bg-bg rounded-lg border border-line">
                {SQL_MIGRATION_TEXT}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* Auto-close / HR Correction Notice */}
      <ShiftCorrectionNoticeBanner />

      {/* Alerts */}
      {errorMessage && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <div className="flex-1">
            <p className="font-semibold">Unable to Load Attendance</p>
            <p className="text-xs text-rose-300/90 mt-0.5">{errorMessage}</p>
          </div>
          <Button variant="secondary" size="sm" icon={RefreshCw} onClick={handleRefresh}>
            Retry
          </Button>
        </div>
      )}

      {/* Tab 1: Punch Clock & Live Shift */}
      {activeTab === 'clock' ? (
        <>
          {/* Main Real-Time Attendance Display Card */}
          <div className="card p-6">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-center">
              {/* Col 1: Net Working Hours Live Ticker */}
              <div className="space-y-2 lg:border-r lg:border-line lg:pr-6">
                <div className="flex items-center gap-2 eyebrow">
                  <Timer className="w-4 h-4 text-accent" strokeWidth={1.8} />
                  <span>Net Working Duration</span>
                </div>
                <div className="flex items-baseline gap-3">
                  <span className="font-display text-4xl sm:text-5xl font-bold text-ink tracking-tight font-data">
                    {formatSecondsToHHMMSS(liveWorkSeconds)}
                  </span>
                </div>
                <p className="card-sub">
                  Excludes completed and ongoing break durations
                </p>
              </div>

              {/* Col 2: Secondary Shift Telemetry */}
              <div className="grid grid-cols-2 gap-4 lg:border-r lg:border-line lg:pr-6">
                <div className="p-3.5 rounded-tpl bg-surface2 border border-line space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted uppercase">
                    <Coffee className="w-3.5 h-3.5 text-warn" strokeWidth={1.8} />
                    <span>Total Break</span>
                  </div>
                  <p className="text-lg font-data font-bold text-warn">
                    {formatSecondsToHHMMSS(liveBreakSeconds)}
                  </p>
                  <p className="text-[10px] text-muted font-data">
                    {todayRecord?.breaks?.length || 0} interval(s)
                  </p>
                </div>

                <div className="p-3.5 rounded-tpl bg-surface2 border border-line space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted uppercase">
                    <Clock className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
                    <span>Clock In Time</span>
                  </div>
                  <p className="text-lg font-data font-bold text-ink">
                    {formatTime(todayRecord?.clock_in)}
                  </p>
                  <p className="text-[10px] text-muted">
                    {todayRecord?.clock_out ? `Out: ${formatTime(todayRecord.clock_out)}` : 'Shift Active'}
                  </p>
                </div>
              </div>

              {/* Col 3: Employee Info & Live Status Badge */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="eyebrow">
                    Workforce Authorization
                  </span>
                  <Badge variant={currentCfg.badgeVariant} size="sm" pulse={currentCfg.pulse}>
                    {currentCfg.label}
                  </Badge>
                </div>

                <div className="p-3.5 rounded-tpl bg-surface2 border border-line space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted">Employee:</span>
                    <span className="font-semibold text-ink">
                      {profile?.full_name || user?.email?.split('@')[0] || 'Employee'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted">Department:</span>
                    <span className="text-ink font-medium">
                      {profile?.department || 'Operations'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted">Employee Code:</span>
                    <span className="font-data text-accent font-semibold">
                      {profile?.employee_code || 'EMP-PENDING'}
                    </span>
                  </div>
                </div>

                <p className="card-sub !text-[11px]">
                  {currentCfg.description}
                </p>
              </div>
            </div>
          </div>

          {/* Shift Controls Redirect Notice */}
          <div className="card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 flex-wrap">
              <Badge variant={currentCfg.badgeVariant} size="sm" pulse={currentCfg.pulse}>
                {currentCfg.label}
              </Badge>
              <p className="text-xs sm:text-sm text-muted">
                Manage your shift from the Dashboard or the header controls
              </p>
            </div>
            <Link to={dashboardPath} className="shrink-0 self-start sm:self-center">
              <Button variant="primary" size="sm" icon={ArrowRight} iconPosition="right">
                Go to Dashboard
              </Button>
            </Link>
          </div>

      {/* Today's Break History Timeline */}
      {todayRecord && todayRecord.breaks && todayRecord.breaks.length > 0 && (
        <div className="card p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-line">
            <div className="flex items-center gap-2">
              <Coffee className="w-4 h-4 text-warn" strokeWidth={1.8} />
              <h3 className="card-title !text-xs uppercase tracking-wider">
                Today&apos;s Break Intervals ({todayRecord.breaks.length})
              </h3>
            </div>
            <span className="font-data text-xs text-warn font-semibold">
              Total: {formatSecondsToFriendly(todayRecord.total_break_seconds)}
            </span>
          </div>

          <div className="space-y-2">
            {todayRecord.breaks.map((b, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between p-3 rounded-tpl bg-surface2 border border-line text-xs"
              >
                <div className="flex items-center gap-3">
                  <span className="w-6 h-6 rounded-full bg-warn/15 text-warn border border-warn/25 flex items-center justify-center font-bold text-[11px]">
                    #{b.break_number || idx + 1}
                  </span>
                  <div>
                    <span className="font-semibold text-ink">
                      Break Interval
                    </span>
                    <p className="text-[11px] text-muted font-data">
                      {formatTime(b.start_time)} &rarr; {formatTime(b.end_time)}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <span className="font-data font-medium text-warn">
                    {formatSecondsToFriendly(b.duration_seconds)}
                  </span>
                  <p className="text-[10px] text-muted font-data">
                    {formatSecondsToHHMMSS(b.duration_seconds)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Attendance History Preview Card */}
      <div className="card p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-line">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-accent" strokeWidth={1.8} />
            <div>
              <h3 className="card-title !text-sm uppercase tracking-wider">
                Recent Shift Overview
              </h3>
              <p className="card-sub">
                Latest attendance shifts. Switch to Reports tab for custom ranges and exports.
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            icon={ArrowRight}
            iconPosition="right"
            onClick={() => setActiveTab('reports')}
            className="text-xs self-start sm:self-auto"
          >
            Open Full Reports &amp; Timesheet
          </Button>
        </div>

        {historyRecords.length === 0 ? (
          <div className="text-center py-12 text-muted space-y-2">
            <Hourglass className="w-8 h-8 text-muted mx-auto" strokeWidth={1.8} />
            <p className="text-sm font-medium text-ink">No previous attendance records found.</p>
            <p className="text-xs">Your completed shifts will appear here.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-line text-muted font-semibold uppercase tracking-wider text-[11px]">
                  <th className="pb-3 pl-2">Date</th>
                  <th className="pb-3">Status</th>
                  <th className="pb-3">Clock In</th>
                  <th className="pb-3">Clock Out</th>
                  <th className="pb-3">Break Duration</th>
                  <th className="pb-3 pr-2">Net Work Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-dashed divide-line text-ink">
                {historyRecords.slice(0, 5).map((rec) => {
                  const isToday = rec.work_date === todayRecord?.work_date;
                  const cfg = statusConfig[rec.status] || statusConfig.not_started;
                  return (
                    <tr
                      key={rec.id || rec.work_date}
                      className={`hover:bg-white/5 transition-colors ${
                        isToday ? 'bg-accent/5' : ''
                      }`}
                    >
                      <td className="py-3.5 pl-2 font-medium text-ink flex items-center gap-2">
                        <span>{rec.work_date}</span>
                        {isToday && (
                          <span className="chip !text-[10px] text-accent font-semibold">
                            Today
                          </span>
                        )}
                      </td>
                      <td className="py-3.5">
                        <Badge variant={cfg.badgeVariant} size="sm">
                          {cfg.label}
                        </Badge>
                      </td>
                      <td className="py-3.5 font-data">
                        {formatTime(rec.clock_in)}
                      </td>
                      <td className="py-3.5 font-data">
                        {rec.clock_out ? formatTime(rec.clock_out) : '--:--'}
                      </td>
                      <td className="py-3.5 font-data text-warn">
                        {rec.total_break_seconds
                          ? formatSecondsToFriendly(rec.total_break_seconds)
                          : '0m'}
                      </td>
                      <td className="py-3.5 pr-2 font-data font-semibold text-good">
                        {rec.total_work_seconds != null
                          ? formatSecondsToFriendly(rec.total_work_seconds)
                          : rec.status === 'working'
                          ? formatSecondsToFriendly(liveWorkSeconds)
                          : '--'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  ) : (
    /* Tab 2: Full Attendance History & Reports Suite */
    <AttendanceHistoryReports
      userId={user?.id}
      employeeName={profile?.full_name || user?.email?.split('@')[0]}
    />
  )}
</div>
);
}
