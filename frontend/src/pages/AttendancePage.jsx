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
  formatShiftTimestamp,
  formatTime,
  getLocalTodayDateString,
  isOvernightAttendanceRecord,
  isStaleActiveShift,
} from '../lib/attendanceService';

export function AttendancePage() {
  const { user, profile } = useAuth();
  const { todayRecord, refreshAttendanceRecord } = useIdleTracker();
  const [searchParams, setSearchParams] = useSearchParams();

  // Active Tab: 'clock' | 'reports'
  const activeTab =
    searchParams.get('tab') === 'reports' || Boolean(searchParams.get('date'))
      ? 'reports'
      : 'clock';
  const setActiveTab = (tab) => {
    setSearchParams(tab === 'reports' ? { tab: 'reports' } : {});
  };

  // State
  const [historyRecords, setHistoryRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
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
          void todayRes;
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
      void todayRes;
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

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Page Title & Status Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-line">
        <div>
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <h1 className="page-heading">
              Employee Attendance Tracking
            </h1>
            <Badge variant={currentCfg.badgeVariant} size="sm" pulse={currentCfg.pulse}>
              {currentCfg.label}
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-muted flex items-center gap-2 flex-wrap">
            <Calendar className="w-3.5 h-3.5 text-accent" />
            <span>{formattedTodayDate}</span>
            <span>•</span>
            <Clock className="w-3.5 h-3.5 text-muted" />
            <span className="font-mono text-ink font-medium">{formattedLiveClock}</span>
          </p>
        </div>

        <div className="flex items-center gap-2">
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

      {/* Auto-close / HR Correction Notice */}
      <ShiftCorrectionNoticeBanner />

      {/* Alerts */}
      {errorMessage && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-bad/10 border border-bad/25 text-bad text-sm">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <div className="flex-1">
            <p className="font-semibold">Unable to Load Attendance</p>
            <p className="text-xs text-bad/90 mt-0.5">{errorMessage}</p>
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
                  const todayStr = getLocalTodayDateString();
                  const isToday = rec.work_date === todayStr;
                  const isOvernight = isOvernightAttendanceRecord(rec, todayStr);
                  const isStale = isStaleActiveShift(rec, currentNow);
                  const cfg = statusConfig[rec.status] || statusConfig.not_started;
                  const clockOutInfo = formatShiftTimestamp(rec.clock_out, rec.work_date);
                  const rowBreakSeconds =
                    rec.status === 'on_break'
                      ? computeLiveBreakDuration(rec, currentNow)
                      : Number(rec.total_break_seconds || 0);
                  return (
                    <tr
                      key={rec.id || rec.work_date}
                      className={`hover:bg-surface-hover transition-colors ${
                        isToday ? 'bg-accent/5' : ''
                      }`}
                    >
                      <td className="py-3.5 pl-2 font-medium text-ink">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span>{rec.work_date}</span>
                          {isToday && (
                            <span className="chip !text-[10px] text-accent font-semibold">
                              Today
                            </span>
                          )}
                          {isOvernight && (
                            <span className="chip !text-[10px] text-accent2 font-semibold">
                              Overnight (+1d)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Badge variant={cfg.badgeVariant} size="sm" pulse={cfg.pulse}>
                            {cfg.label}
                          </Badge>
                          {isStale && (
                            <Badge variant="warn" size="sm">
                              Stale (&gt;12h)
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 font-data">
                        {formatTime(rec.clock_in)}
                      </td>
                      <td className="py-3.5 font-data">
                        {rec.clock_out ? (
                          <span>
                            {clockOutInfo.timeStr}
                            {clockOutInfo.isNextDay ? ' (+1d)' : ''}
                          </span>
                        ) : rec.status === 'working' || rec.status === 'on_break' ? (
                          <span className="text-accent">In Progress</span>
                        ) : (
                          '--:--'
                        )}
                      </td>
                      <td className="py-3.5 font-data text-warn">
                        {rowBreakSeconds
                          ? formatSecondsToFriendly(rowBreakSeconds)
                          : '0m'}
                      </td>
                      <td className="py-3.5 pr-2 font-data font-semibold text-good">
                        {rec.total_work_seconds != null
                          ? formatSecondsToFriendly(rec.total_work_seconds)
                          : rec.status === 'working' || rec.status === 'on_break'
                          ? formatSecondsToFriendly(computeLiveWorkDuration(rec, currentNow))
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
