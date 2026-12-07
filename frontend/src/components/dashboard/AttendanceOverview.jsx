import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Users,
  CheckCircle2,
  Clock,
  Coffee,
  UserX,
  Building2,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import { Button } from '../common/Button';
import {
  getAttendanceOverview,
  subscribeToAttendance,
  getLocalTodayDateString,
  formatDateDisplay,
} from '../../lib/attendanceService';

export function AttendanceOverview({
  date,
  showKpis = true,
  showDepartments = true,
  title = 'Departmental Attendance & Headcount Breakdown',
}) {
  const targetDate = date || getLocalTodayDateString();
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const loadOverview = useCallback(
    async (isManual = false) => {
      if (isManual) setRefreshing(true);
      try {
        const { data, error: rpcErr } = await getAttendanceOverview(targetDate);
        if (rpcErr) {
          setError(rpcErr.message || 'Failed to load attendance overview.');
        } else {
          setDepartments(data || []);
          setError(null);
        }
      } catch (err) {
        setError(err?.message || 'Unexpected error loading attendance overview.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [targetDate]
  );

  useEffect(() => {
    let cancelled = false;

    async function init() {
      setLoading(true);
      try {
        const { data, error: rpcErr } = await getAttendanceOverview(targetDate);
        if (cancelled) return;
        if (rpcErr) {
          setError(rpcErr.message || 'Failed to load attendance overview.');
        } else {
          setDepartments(data || []);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'Unexpected error loading attendance overview.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    init();

    const unsubscribe = subscribeToAttendance(() => {
      if (!cancelled) {
        loadOverview(false);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [targetDate, loadOverview]);

  const totals = useMemo(() => {
    const agg = departments.reduce(
      (acc, d) => {
        acc.totalHeadcount += d.total_headcount || 0;
        acc.working += d.working || 0;
        acc.onBreak += d.on_break || 0;
        acc.completed += d.completed || 0;
        acc.notCheckedIn += d.not_checked_in || 0;
        return acc;
      },
      { totalHeadcount: 0, working: 0, onBreak: 0, completed: 0, notCheckedIn: 0 }
    );

    const checkedIn = agg.working + agg.onBreak + agg.completed;
    const rate =
      agg.totalHeadcount > 0
        ? ((checkedIn / agg.totalHeadcount) * 100).toFixed(1)
        : '0.0';

    return {
      ...agg,
      checkedIn,
      rate,
      deptCount: departments.length,
    };
  }, [departments]);

  if (loading) {
    return (
      <div className="space-y-4">
        {showKpis && (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-[var(--gap)]">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="card kpi-tile animate-pulse">
                <div className="h-3 w-24 bg-surface2 rounded mb-3" />
                <div className="h-7 w-14 bg-surface2 rounded mb-2" />
                <div className="h-2.5 w-28 bg-surface2 rounded" />
              </div>
            ))}
          </div>
        )}
        {showDepartments && (
          <div className="card p-6 flex items-center justify-center gap-2 text-xs text-muted py-10">
            <RefreshCw className="w-4 h-4 text-accent animate-spin" />
            <span>Loading live attendance overview (IST)...</span>
          </div>
        )}
      </div>
    );
  }

  if (error) {
    return (
      <div className="card p-5 border-bad/30 bg-bad/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-bad shrink-0 mt-0.5" />
          <div>
            <h3 className="card-title !text-sm text-bad">
              Unable to Load Attendance Overview
            </h3>
            <p className="text-xs text-bad/90 mt-1">{error}</p>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={RefreshCw}
          onClick={() => loadOverview(true)}
          disabled={refreshing}
          className="shrink-0 self-end sm:self-center"
        >
          {refreshing ? 'Retrying...' : 'Retry'}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {showKpis && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-[var(--gap)]">
          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
                <span>Total Headcount</span>
              </span>
              <span className="chip !text-[10px]">
                {totals.deptCount} {totals.deptCount === 1 ? 'Dept' : 'Depts'}
              </span>
            </div>
            <p className="kpi-value">{totals.totalHeadcount}</p>
            <p className="card-sub !text-[11px] mt-2">Active enrolled employees</p>
          </div>

          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-good" strokeWidth={1.8} />
                <span>Attendance Rate</span>
              </span>
              <span className="chip !text-[10px] text-good">Today IST</span>
            </div>
            <p className="kpi-value text-good">{totals.rate}%</p>
            <p className="card-sub !text-[11px] mt-2">
              {totals.checkedIn} checked in / {totals.completed} checked out
            </p>
          </div>

          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-good" strokeWidth={1.8} />
                <span>Working</span>
              </span>
              <span className="chip !text-[10px] text-good">Live</span>
            </div>
            <p className="kpi-value text-good">{totals.working}</p>
            <p className="card-sub !text-[11px] mt-2">Currently on active shift</p>
          </div>

          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <Coffee className="w-3.5 h-3.5 text-warn" strokeWidth={1.8} />
                <span>On Break</span>
              </span>
              <span className="chip !text-[10px] text-warn">Paused</span>
            </div>
            <p className="kpi-value text-warn">{totals.onBreak}</p>
            <p className="card-sub !text-[11px] mt-2">Active break intervals</p>
          </div>

          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <UserX className="w-3.5 h-3.5 text-muted" strokeWidth={1.8} />
                <span>Not Checked In</span>
              </span>
              <span className="chip !text-[10px]">Pending</span>
            </div>
            <p className="kpi-value text-ink">{totals.notCheckedIn}</p>
            <p className="card-sub !text-[11px] mt-2">Awaiting clock-in today</p>
          </div>
        </div>
      )}

      {showDepartments && (
        <div className="card p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-line">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-accent" strokeWidth={1.8} />
              <h2 className="card-title !text-base">{title}</h2>
            </div>
            <div className="flex items-center gap-2">
              <span className="chip text-muted font-data text-xs">
                {formatDateDisplay(targetDate)} (IST)
              </span>
              <Button
                variant="secondary"
                size="sm"
                icon={RefreshCw}
                onClick={() => loadOverview(true)}
                disabled={refreshing}
              >
                {refreshing ? 'Syncing...' : 'Refresh'}
              </Button>
            </div>
          </div>

          {departments.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted space-y-1">
              <p className="font-semibold text-ink">No attendance overview data available</p>
              <p>No active department headcount was found for {formatDateDisplay(targetDate)}.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {departments.map((dept) => {
                const presentCount =
                  (dept.working || 0) + (dept.on_break || 0) + (dept.completed || 0);
                const pct =
                  dept.total_headcount > 0
                    ? Math.round((presentCount / dept.total_headcount) * 100)
                    : 0;
                const isLow = pct < 50;

                return (
                  <div
                    key={dept.department}
                    className="p-4 rounded-tpl bg-surface2 border border-line space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-ink truncate">
                        {dept.department}
                      </span>
                      <span
                        className={`chip !text-[10px] font-semibold ${
                          pct >= 80
                            ? 'text-good'
                            : pct >= 50
                            ? 'text-accent'
                            : 'text-warn'
                        }`}
                      >
                        {presentCount} / {dept.total_headcount} In
                      </span>
                    </div>

                    <div className={`progress ${isLow ? 'at-risk' : ''}`}>
                      <div className="progress-fill" style={{ width: `${pct}%` }} />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted">
                      <span>{pct}% checked in</span>
                      <span className="font-data">
                        {dept.working} working &bull; {dept.on_break} break &bull;{' '}
                        {dept.completed} out &bull; {dept.not_checked_in} pending
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default AttendanceOverview;
