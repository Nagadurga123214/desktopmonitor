import { useState, useEffect, useCallback, useMemo } from 'react';
import { Users, UserCheck, Coffee, Clock, RefreshCw, AlertCircle } from 'lucide-react';
import { StatCard } from '../common/StatCard';
import { Button } from '../common/Button';
import {
  getAttendanceOverview,
  getTeamAttendanceToday,
  subscribeToAttendance,
  computeLiveWorkDuration,
  formatSecondsToFriendly,
} from '../../lib/attendanceService';

export function MetricsGrid() {
  const [overview, setOverview] = useState([]);
  const [teamToday, setTeamToday] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadMetrics = useCallback(async () => {
    try {
      const [overviewRes, teamRes] = await Promise.all([
        getAttendanceOverview(),
        getTeamAttendanceToday(),
      ]);

      if (overviewRes.error) {
        setError(overviewRes.error.message || 'Failed to load attendance overview.');
      } else if (teamRes.error) {
        setError(teamRes.error.message || 'Failed to load team attendance.');
      } else {
        setOverview(overviewRes.data || []);
        setTeamToday(teamRes.data || []);
        setError(null);
      }
    } catch (err) {
      setError(err?.message || 'Unexpected error loading fleet metrics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let isCancelled = false;

    async function init() {
      setLoading(true);
      try {
        const [overviewRes, teamRes] = await Promise.all([
          getAttendanceOverview(),
          getTeamAttendanceToday(),
        ]);

        if (isCancelled) return;
        if (overviewRes.error) {
          setError(overviewRes.error.message || 'Failed to load attendance overview.');
        } else if (teamRes.error) {
          setError(teamRes.error.message || 'Failed to load team attendance.');
        } else {
          setOverview(overviewRes.data || []);
          setTeamToday(teamRes.data || []);
          setError(null);
        }
      } catch (err) {
        if (!isCancelled) {
          setError(err?.message || 'Unexpected error loading fleet metrics.');
        }
      } finally {
        if (!isCancelled) setLoading(false);
      }
    }

    init();

    const unsubscribe = subscribeToAttendance(() => {
      if (!isCancelled) {
        loadMetrics();
      }
    });

    return () => {
      isCancelled = true;
      unsubscribe();
    };
  }, [loadMetrics]);

  const stats = useMemo(() => {
    const totalHeadcount = overview.reduce((s, d) => s + (d.total_headcount || 0), 0);
    const working = overview.reduce((s, d) => s + (d.working || 0), 0);
    const onBreak = overview.reduce((s, d) => s + (d.on_break || 0), 0);
    const completed = overview.reduce((s, d) => s + (d.completed || 0), 0);
    const notCheckedIn = overview.reduce((s, d) => s + (d.not_checked_in || 0), 0);
    const checkedIn = working + onBreak + completed;
    const rate = totalHeadcount > 0 ? Math.round((checkedIn / totalHeadcount) * 100) : 0;

    const now = new Date();
    const checkedInRecords = teamToday.filter((e) => e.attendance);
    const totalWorkSec = checkedInRecords.reduce(
      (sum, e) => sum + computeLiveWorkDuration(e.attendance, now),
      0
    );
    const avgWorkSeconds =
      checkedInRecords.length > 0 ? Math.round(totalWorkSec / checkedInRecords.length) : 0;

    return {
      totalHeadcount,
      deptCount: overview.length,
      working,
      onBreak,
      completed,
      notCheckedIn,
      checkedIn,
      rate,
      avgWorkFormatted: formatSecondsToFriendly(avgWorkSeconds),
    };
  }, [overview, teamToday]);

  if (error) {
    return (
      <div className="card p-4 border-bad/30 bg-bad/10 text-bad text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={RefreshCw}
          onClick={() => {
            setLoading(true);
            loadMetrics();
          }}
        >
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-[var(--gap)]">
      <StatCard
        title="Total Employees"
        value={loading ? '--' : stats.totalHeadcount}
        subvalue={`${stats.deptCount} dept(s)`}
        change={`${stats.checkedIn} checked in`}
        trend="neutral"
        period="today IST"
        icon={Users}
        badgeText="Enrolled"
      />

      <StatCard
        title="Working Now"
        value={loading ? '--' : stats.working}
        subvalue={`${stats.rate}% attendance`}
        change={`${stats.completed} checked out`}
        trend="up"
        period="today IST"
        icon={UserCheck}
        badgeText="Live"
      />

      <StatCard
        title="On Break"
        value={loading ? '--' : stats.onBreak}
        subvalue={`${stats.notCheckedIn} not checked in`}
        change={`${stats.onBreak} paused`}
        trend={stats.onBreak > 0 ? 'down' : 'neutral'}
        period="live"
        icon={Coffee}
        badgeText="Breaks"
      />

      <StatCard
        title="Avg Net Work"
        value={loading ? '--' : stats.avgWorkFormatted}
        subvalue="per checked-in staff"
        change="Excl. breaks"
        trend="up"
        period="today IST"
        icon={Clock}
        badgeText="IST Shift"
      />
    </div>
  );
}

export default MetricsGrid;
