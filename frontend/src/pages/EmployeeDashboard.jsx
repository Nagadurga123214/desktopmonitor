import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Clock,
  Coffee,
  Calendar,
  ArrowRight,
  ShieldCheck,
  User,
  Activity,
  Radio,
  Timer,
  AlertTriangle,
  CheckCircle
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { Button } from '../components/common/Button';
import {
  getAttendanceHistory,
  computeLiveWorkDuration,
  formatSecondsToHHMMSS,
  formatSecondsToFriendly,
  formatTime
} from '../lib/attendanceService';
import { ShiftControlCard } from '../components/attendance/ShiftControlCard';
import { ShiftCorrectionNoticeBanner } from '../components/attendance/ShiftCorrectionNoticeBanner';
import {
  getUserAlerts,
  acknowledgeAlert,
  subscribeToSystemAlerts,
  ESCALATION_THRESHOLD_MINUTES
} from '../lib/alertsService';
import { useIdleTracker } from '../hooks/useIdleTracker';

/**
 * Formats idle duration with seconds: "1m 23s", and "1h 02m 05s" once over an hour
 */
function formatLiveIdle(totalSeconds) {
  if (totalSeconds == null || isNaN(totalSeconds) || totalSeconds < 0) {
    return '0m 00s';
  }
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
  }
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

export function EmployeeDashboard() {
  const { user, profile } = useAuth();
  const {
    isTracking,
    todayRecord,
    localIdleSeconds,
    lastActivityTimestamp,
    isIdleWarningActive,
    idleWarningDetails,
    acknowledgeLocalIdleWarning,
    monitorSettings,
  } = useIdleTracker();
  const [recentShifts, setRecentShifts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [currentTime, setCurrentTime] = useState(() => new Date());
  const [activeIdleAlert, setActiveIdleAlert] = useState(null);
  const [acknowledgingAlert, setAcknowledgingAlert] = useState(false);
  const [alertActionMessage, setAlertActionMessage] = useState(null);

  // Live ticking timer
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Fetch employee's recent shift history (re-syncs when shared todayRecord changes)
  useEffect(() => {
    let isCancelled = false;

    async function loadData() {
      if (!user?.id) return;
      try {
        const historyRes = await getAttendanceHistory(user.id, 5);

        if (!isCancelled) {
          setRecentShifts(historyRes.data || []);
        }
      } catch (err) {
        console.warn('[Employee Dashboard] Failed to load attendance history:', err);
      } finally {
        if (!isCancelled) setLoading(false);
      }
    }

    loadData();

    return () => {
      isCancelled = true;
    };
  }, [user, todayRecord?.status, todayRecord?.clock_out]);

  // Fetch active Level 1 idle reminder alerts assigned to this employee
  useEffect(() => {
    if (!user?.id) return;
    let isCancelled = false;

    async function loadIdleAlerts() {
      try {
        const { data } = await getUserAlerts(user.id, {
          status: 'active',
          assignedOnly: true,
          level: 1,
          limit: 1,
        });

        if (!isCancelled) {
          if (data && data.length > 0) {
            setActiveIdleAlert(data[0]);
          } else {
            setActiveIdleAlert(null);
          }
        }
      } catch {
        // Fallback silently
      }
    }

    loadIdleAlerts();

    const unsubscribe = subscribeToSystemAlerts(() => {
      loadIdleAlerts();
    });

    return () => {
      isCancelled = true;
      unsubscribe();
    };
  }, [user]);

  const handleAcknowledgeAlert = async (alertId) => {
    if (!alertId || acknowledgingAlert) return;
    setAcknowledgingAlert(true);
    setAlertActionMessage(null);

    try {
      const { data, error } = await acknowledgeAlert(
        alertId,
        'Employee acknowledged Level 1 idle reminder from dashboard banner'
      );

      if (error) {
        setAlertActionMessage({
          type: 'error',
          text: error.message || 'Failed to acknowledge alert.',
        });
      } else {
        setAlertActionMessage({
          type: 'success',
          text: `Acknowledged alert #${data.alert_number || alertId.slice(0, 8)}. Thank you!`,
        });
        setActiveIdleAlert(null);
      }
    } catch (err) {
      setAlertActionMessage({
        type: 'error',
        text: err.message || 'Error communicating with escalation service.',
      });
    } finally {
      setAcknowledgingAlert(false);
    }
  };

  const handleAcknowledgePresence = async () => {
    if (activeIdleAlert?.id) {
      await handleAcknowledgeAlert(activeIdleAlert.id);
    } else {
      setAlertActionMessage({
        type: 'success',
        text: 'Presence acknowledged. Workstation idle warning cleared.',
      });
    }
    if (acknowledgeLocalIdleWarning) {
      acknowledgeLocalIdleWarning();
    }
  };

  const showIdleWarning = Boolean(activeIdleAlert || isIdleWarningActive);
  const effectiveThresholdMinutes =
    Number(monitorSettings?.stage1_alert_minutes) ||
    Number(idleWarningDetails?.thresholdMinutes) ||
    ESCALATION_THRESHOLD_MINUTES.level1 ||
    5;

  const effectiveName =
    profile?.full_name ||
    user?.user_metadata?.full_name ||
    user?.email?.split('@')[0] ||
    'Employee';

  // Only display real values; suppress placeholder / fallback values
  const rawEmployeeCode = profile?.employee_code?.trim();
  const realEmployeeCode =
    rawEmployeeCode && rawEmployeeCode !== 'EMP-PENDING' ? rawEmployeeCode : null;

  const rawDepartment = profile?.department?.trim();
  const realDepartment =
    rawDepartment && rawDepartment.toLowerCase() !== 'unassigned' ? rawDepartment : null;

  // Live idle duration calculated directly on every 1-second tick: now - lastActivityTimestamp
  const liveIdleSeconds = isTracking && lastActivityTimestamp
    ? Math.max(0, Math.floor((currentTime.getTime() - lastActivityTimestamp) / 1000))
    : (isTracking ? localIdleSeconds : 0);

  const liveWorkSeconds = computeLiveWorkDuration(todayRecord, currentTime);

  // Status mapping
  const status = todayRecord?.status || 'not_started';
  const getStatusBadge = () => {
    switch (status) {
      case 'working':
        return <span className="status status-office">Working</span>;
      case 'on_break':
        return <span className="status status-late">On Break</span>;
      case 'completed':
        return <span className="status status-remote">Completed</span>;
      default:
        return <span className="status status-absent">Not Started</span>;
    }
  };

  const formattedDate = currentTime.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });

  return (
    <div className="space-y-6 text-ink">
      {/* Active Workstation Idle Warning Alert Banner */}
      {showIdleWarning && (
        <div className="card p-4 border-warn/40 bg-warn/10 text-warn flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-in fade-in">
          <div className="flex items-start gap-3.5">
            <div className="p-2.5 rounded-full bg-warn/20 text-warn border border-warn/30 shrink-0 mt-0.5">
              <AlertTriangle className="w-5 h-5 animate-pulse" strokeWidth={1.8} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="card-title !text-sm">Workstation Idle Warning</h3>
                <span className="chip !text-[10px] text-warn font-semibold">
                  Level 1 Reminder ({effectiveThresholdMinutes}m Inactive)
                </span>
                {activeIdleAlert?.alert_number ? (
                  <span className="text-[10px] text-muted font-data">
                    Alert #{activeIdleAlert.alert_number}
                  </span>
                ) : (
                  <span className="chip !text-[10px] text-warn/80 font-mono">
                    Real-time Alert
                  </span>
                )}
              </div>
              <p className="card-sub !text-xs mt-1">
                You have reached {effectiveThresholdMinutes} minutes of uninterrupted inactivity. Please acknowledge your presence to prevent escalation.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
            <Button
              variant="secondary"
              size="sm"
              icon={CheckCircle}
              onClick={handleAcknowledgePresence}
              disabled={acknowledgingAlert}
            >
              {acknowledgingAlert ? 'Confirming...' : 'Acknowledge Presence'}
            </Button>
          </div>
        </div>
      )}

      {/* Action Confirmation Notice */}
      {alertActionMessage && (
        <div
          className={`p-3.5 rounded-tpl text-xs flex items-center justify-between gap-2 animate-in fade-in ${
            alertActionMessage.type === 'error'
              ? 'bg-bad/15 border border-bad/30 text-bad font-medium'
              : 'bg-good/15 border border-good/30 text-good font-medium'
          }`}
        >
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 shrink-0" strokeWidth={1.8} />
            <span>{alertActionMessage.text}</span>
          </div>
          <button
            onClick={() => setAlertActionMessage(null)}
            className="text-muted hover:text-ink cursor-pointer text-base"
          >
            &times;
          </button>
        </div>
      )}

      {/* Auto-close / HR Correction Notice */}
      <ShiftCorrectionNoticeBanner />

      {/* Shift Controls */}
      <ShiftControlCard />

      {/* Overview Grid Layout: hello / kpis / inbox / trend / comp */}
      <div className="overview-grid">
        {/* Area 'hello': Hero Greeting Card */}
        <div className="card p-6 [grid-area:hello]">
          <div className="grid grid-cols-1 md:grid-cols-[1.3fr_1fr] gap-6 items-center">
            <div className="space-y-2">
              {(realEmployeeCode || realDepartment) && (
                <div className="flex items-center gap-2 flex-wrap">
                  {realEmployeeCode && (
                    <span className="chip text-accent font-semibold">{realEmployeeCode}</span>
                  )}
                  {realDepartment && (
                    <span className="chip text-muted">{realDepartment}</span>
                  )}
                </div>
              )}
              <h1 className="card-title !text-2xl lg:!text-3xl">
                Welcome back, {effectiveName}
              </h1>
              <div className="pt-2 flex items-center gap-2">
                <Link to="/profile">
                  <Button variant="secondary" size="sm" icon={User}>
                    My Profile
                  </Button>
                </Link>
              </div>
            </div>

            <div className="p-4 rounded-tpl bg-surface2 border border-line space-y-3">
              <div className="flex items-center justify-between">
                <span className="eyebrow">Shift Calendar</span>
                <span className="text-xs text-muted font-data">{formattedDate}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted">Workstation Sensor:</span>
                <span className={`status ${isTracking ? 'status-office' : 'status-absent'}`}>
                  {isTracking ? 'Active' : 'Standby'}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-line pt-2 text-xs">
                <span className="text-muted">Shift Status:</span>
                {getStatusBadge()}
              </div>
            </div>
          </div>
        </div>

        {/* Area 'kpis': 4 Personal KPI Metric Tiles */}
        <div className="[grid-area:kpis] grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-[var(--gap)]">
          {/* Tile 1: Current Status */}
          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
                <span>Shift Status</span>
              </span>
              <span className="chip !text-[10px]">Today IST</span>
            </div>
            <div className="py-1">
              {getStatusBadge()}
            </div>
            <p className="card-sub !text-[11px] mt-2">
              {todayRecord?.clock_in ? `Clocked in at ${formatTime(todayRecord.clock_in)}` : 'Use Shift Controls above to start'}
            </p>
          </div>

          {/* Tile 2: Net Work Duration */}
          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <Timer className="w-3.5 h-3.5 text-good" strokeWidth={1.8} />
                <span>Net Work Duration</span>
              </span>
              <span className="chip !text-[10px] text-good">Net</span>
            </div>
            <p className="kpi-value text-good">
              {formatSecondsToHHMMSS(liveWorkSeconds)}
            </p>
            <p className="card-sub !text-[11px] mt-2">
              Excludes break durations
            </p>
          </div>

          {/* Tile 3: Today's Breaks */}
          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <Coffee className="w-3.5 h-3.5 text-warn" strokeWidth={1.8} />
                <span>Break Duration</span>
              </span>
              <span className="chip !text-[10px] text-warn">Paused</span>
            </div>
            <p className="kpi-value text-warn">
              {formatSecondsToFriendly(todayRecord?.total_break_seconds || 0)}
            </p>
            <p className="card-sub !text-[11px] mt-2">
              {todayRecord?.breaks?.length || 0} interval(s) taken
            </p>
          </div>

          {/* Tile 4: Workstation Telemetry */}
          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <Radio className={`w-3.5 h-3.5 ${isTracking ? 'text-accent animate-pulse' : 'text-muted'}`} strokeWidth={1.8} />
                <span>Workstation</span>
              </span>
              {realEmployeeCode && <span className="chip !text-[10px]">{realEmployeeCode}</span>}
            </div>
            <p className="kpi-value">
              {isTracking ? (liveIdleSeconds < 60 ? 'Active' : `Idle (${formatLiveIdle(liveIdleSeconds)})`) : 'Standby'}
            </p>
            <p className="card-sub !text-[11px] mt-2">
              {isTracking ? 'Continuous monitoring active' : 'Monitoring starts when you start work'}
            </p>
          </div>
        </div>

        {/* Area 'inbox': Shift Telemetry & Recent Shifts Table */}
        <div className="card p-6 [grid-area:inbox] space-y-6">
          <div className="flex items-center justify-between pb-3 border-b border-line">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-accent" strokeWidth={1.8} />
              <h2 className="card-title !text-base">
                Today&apos;s Workday Shift Details
              </h2>
            </div>
            <Link to="/attendance" className="text-xs text-accent hover:underline flex items-center gap-1 font-semibold">
              <span>Full Attendance</span>
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.8} />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div className="p-4 rounded-tpl bg-surface2 border border-line space-y-1">
              <span className="text-muted font-medium">Clock In</span>
              <p className="text-base font-data font-bold text-ink">
                {formatTime(todayRecord?.clock_in)}
              </p>
              <p className="text-[10px] text-muted">Shift start timestamp</p>
            </div>

            <div className="p-4 rounded-tpl bg-surface2 border border-line space-y-1">
              <span className="text-muted font-medium">Total Breaks</span>
              <p className="text-base font-data font-bold text-warn">
                {formatSecondsToFriendly(todayRecord?.total_break_seconds || 0)}
              </p>
              <p className="text-[10px] text-muted">{todayRecord?.breaks?.length || 0} interval(s)</p>
            </div>

            <div className="p-4 rounded-tpl bg-surface2 border border-line space-y-1">
              <span className="text-muted font-medium">Clock Out</span>
              <p className="text-base font-data font-bold text-ink">
                {todayRecord?.clock_out ? formatTime(todayRecord.clock_out) : 'In Progress'}
              </p>
              <p className="text-[10px] text-muted">{todayRecord?.clock_out ? 'Shift completed' : 'Active shift'}</p>
            </div>
          </div>

          {/* Recent Shifts Table */}
          <div className="space-y-3 pt-2">
            <h3 className="card-title !text-sm flex items-center gap-2">
              <Calendar className="w-4 h-4 text-accent" strokeWidth={1.8} />
              <span>Recent Shift Logs</span>
            </h3>

            {recentShifts.length === 0 ? (
              <p className="text-xs text-muted py-6 text-center">
                {loading ? 'Loading attendance records...' : 'No past shift records logged yet.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-line text-muted uppercase text-[10px] tracking-wider">
                      <th className="pb-2.5">Date</th>
                      <th className="pb-2.5">Status</th>
                      <th className="pb-2.5">Clock In</th>
                      <th className="pb-2.5">Clock Out</th>
                      <th className="pb-2.5">Breaks</th>
                      <th className="pb-2.5">Net Work Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-dashed divide-line text-ink">
                    {recentShifts.map((rec) => (
                      <tr key={rec.id || rec.work_date} className="hover:bg-white/5 transition-colors">
                        <td className="py-2.5 font-medium text-ink">{rec.work_date}</td>
                        <td className="py-2.5">
                          <span className="chip !text-[10px] capitalize">
                            {rec.status}
                          </span>
                        </td>
                        <td className="py-2.5 font-data">{formatTime(rec.clock_in)}</td>
                        <td className="py-2.5 font-data">{rec.clock_out ? formatTime(rec.clock_out) : '--:--'}</td>
                        <td className="py-2.5 font-data text-warn">{formatSecondsToFriendly(rec.total_break_seconds || 0)}</td>
                        <td className="py-2.5 font-data font-semibold text-good">
                          {rec.total_work_seconds != null ? formatSecondsToFriendly(rec.total_work_seconds) : '--'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Area 'trend': Workstation Idle Telemetry Indicator */}
        <div className="card p-6 [grid-area:trend] space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-line">
            <Radio className="w-4 h-4 text-accent animate-pulse" strokeWidth={1.8} />
            <h3 className="card-title !text-sm">
              Workstation Telemetry
            </h3>
          </div>

          <div className="space-y-3 text-xs text-muted">
            <div className="p-3.5 rounded-tpl bg-surface2 border border-line space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="eyebrow">Sensor State</span>
                <span className={`status ${isTracking ? 'status-office' : 'status-absent'}`}>
                  {isTracking ? 'Online' : 'Standby'}
                </span>
              </div>
              <p className="text-xs text-ink font-data font-semibold">
                {isTracking ? (liveIdleSeconds < 60 ? 'Active' : `Idle: ${formatLiveIdle(liveIdleSeconds)}`) : 'Standby'}
              </p>
              <p className="text-[11px] text-muted">
                Escalation tiers: L1 {ESCALATION_THRESHOLD_MINUTES.level1}m • L2 {ESCALATION_THRESHOLD_MINUTES.level2}m • L3 {ESCALATION_THRESHOLD_MINUTES.level3}m
              </p>
            </div>

            <div className="p-3.5 rounded-tpl bg-surface2 border border-line space-y-1">
              <span className="font-semibold text-ink">Active Shift Protection</span>
              <p className="text-[11px] text-muted leading-relaxed">
                Telemetry triggers only when your attendance record is in active working status.
              </p>
            </div>
          </div>
        </div>

        {/* Area 'comp': Transparency & Privacy Guardrails */}
        <div className="card p-6 [grid-area:comp] space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-line">
            <ShieldCheck className="w-4 h-4 text-good" strokeWidth={1.8} />
            <h3 className="card-title !text-sm">
              Privacy Guardrails
            </h3>
          </div>

          <div className="space-y-3 text-xs text-muted leading-relaxed">
            <div className="p-3 rounded-tpl bg-surface2 border border-line space-y-1">
              <span className="font-semibold text-ink">Zero Keystroke Logging</span>
              <p className="text-[11px] text-muted">
                Desktop Monitor does not record keyboard strokes, input buffers, or personal credentials.
              </p>
            </div>

            <div className="p-3 rounded-tpl bg-surface2 border border-line space-y-1">
              <span className="font-semibold text-ink">Row-Level Security (RLS)</span>
              <p className="text-[11px] text-muted">
                Your personal profile and shift data are cryptographically isolated to your credentials.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default EmployeeDashboard;
