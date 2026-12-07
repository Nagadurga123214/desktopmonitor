import { useState, useEffect, useCallback, useMemo } from 'react';
import { Monitor, Clock, Coffee, RefreshCw, AlertCircle, Eye } from 'lucide-react';
import { Badge } from '../components/common/Badge';
import { Button } from '../components/common/Button';
import { ShiftDetailsModal } from '../components/dashboard/ShiftDetailsModal';
import {
  getTeamAttendanceToday,
  subscribeToAttendance,
  computeLiveWorkDuration,
  computeLiveBreakDuration,
  formatSecondsToHHMMSS,
  formatSecondsToFriendly,
  formatTime,
} from '../lib/attendanceService';

const STATUS_CFG = {
  working: { label: 'Working', variant: 'active', pulse: true },
  on_break: { label: 'On Break', variant: 'idle', pulse: true },
  completed: { label: 'Checked Out', variant: 'info', pulse: false },
  not_checked_in: { label: 'Not Checked In', variant: 'neutral', pulse: false },
};

export function LiveMonitoringPage() {
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [filter, setFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [now, setNow] = useState(() => new Date());

  const loadData = useCallback(async () => {
    try {
      const { data, error: fetchErr } = await getTeamAttendanceToday();
      if (fetchErr) {
        setError(fetchErr.message || 'Failed to load live attendance monitor.');
      } else {
        setEmployees(data || []);
        setError(null);
      }
    } catch (err) {
      setError(err?.message || 'Unexpected error loading live attendance monitor.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      setLoading(true);
      try {
        const { data, error: fetchErr } = await getTeamAttendanceToday();
        if (cancelled) return;
        if (fetchErr) {
          setError(fetchErr.message || 'Failed to load live attendance monitor.');
        } else {
          setEmployees(data || []);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'Unexpected error loading live attendance monitor.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    init();

    const unsubscribe = subscribeToAttendance(() => {
      if (!cancelled) {
        loadData();
      }
    });

    const timer = setInterval(() => {
      setNow(new Date());
    }, 5000);

    return () => {
      cancelled = true;
      unsubscribe();
      clearInterval(timer);
    };
  }, [loadData]);

  const departments = useMemo(() => {
    const unique = new Set(
      employees.map((e) => e.department).filter((d) => Boolean(d && d.trim()))
    );
    return ['all', ...Array.from(unique).sort((a, b) => a.localeCompare(b))];
  }, [employees]);

  const counts = useMemo(() => {
    return {
      all: employees.length,
      working: employees.filter((e) => e.status === 'working').length,
      on_break: employees.filter((e) => e.status === 'on_break').length,
      completed: employees.filter((e) => e.status === 'completed').length,
      not_checked_in: employees.filter((e) => e.status === 'not_checked_in').length,
    };
  }, [employees]);

  const filtered = useMemo(() => {
    return employees.filter((emp) => {
      if (filter !== 'all' && emp.status !== filter) return false;
      if (departmentFilter !== 'all' && emp.department !== departmentFilter) return false;
      return true;
    });
  }, [employees, filter, departmentFilter]);

  return (
    <div className="space-y-6 text-ink">
      {/* Header Bar */}
      <div className="card p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-full bg-accent/15 text-accent border border-accent/25">
              <Monitor className="w-5 h-5" strokeWidth={1.8} />
            </div>
            <div>
              <h2 className="card-title !text-xl">
                Live Attendance &amp; Shift Monitor
              </h2>
              <p className="card-sub">
                Real-time check-in, active break, and check-out status across visible personnel (IST)
              </p>
            </div>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center p-1 rounded-full bg-surface2 border border-line text-xs">
            {[
              { id: 'all', label: `All (${counts.all})` },
              { id: 'working', label: `Working (${counts.working})` },
              { id: 'on_break', label: `On Break (${counts.on_break})` },
              { id: 'completed', label: `Checked Out (${counts.completed})` },
              { id: 'not_checked_in', label: `Not Checked In (${counts.not_checked_in})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilter(t.id)}
                aria-pressed={filter === t.id}
                className="tab !text-xs !py-1.5 !px-3"
              >
                {t.label}
              </button>
            ))}
          </div>

          <select
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            className="px-3.5 py-1.5 rounded-full bg-surface2 border border-line text-xs text-ink focus:outline-none focus:ring-2 focus:ring-accent cursor-pointer"
          >
            {departments.map((dept) => (
              <option key={dept} value={dept} className="bg-surface text-ink">
                {dept === 'all' ? 'All Departments' : dept}
              </option>
            ))}
          </select>

          <Button
            variant="secondary"
            size="sm"
            icon={RefreshCw}
            onClick={() => {
              setLoading(true);
              loadData();
            }}
            disabled={loading}
          >
            Sync
          </Button>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="card p-5 border-bad/30 bg-bad/10 text-bad text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
              loadData();
            }}
          >
            Retry
          </Button>
        </div>
      )}

      {/* Content Grid */}
      {loading ? (
        <div className="card p-12 text-center text-xs text-muted">
          Loading live attendance telemetry...
        </div>
      ) : filtered.length === 0 && !error ? (
        <div className="card p-12 text-center text-xs text-muted">
          No personnel match the selected attendance filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.map((emp) => {
            const cfg = STATUS_CFG[emp.status] || STATUS_CFG.not_checked_in;
            const liveWorkSec = emp.attendance
              ? computeLiveWorkDuration(emp.attendance, now)
              : 0;
            const liveBreakSec = emp.attendance
              ? computeLiveBreakDuration(emp.attendance, now)
              : 0;
            const initials = (emp.fullName || '?')
              .split(' ')
              .filter(Boolean)
              .map((w) => w[0])
              .join('')
              .slice(0, 2)
              .toUpperCase();

            return (
              <div
                key={emp.id}
                onClick={() => setSelectedEmployee(emp)}
                className="card p-4 space-y-3 cursor-pointer hover:border-accent/50 transition-all duration-200 group"
              >
                {/* Card Header: User & Status */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="avatar w-9 h-9 bg-accent/15 text-accent border border-accent/25 text-xs font-bold shrink-0">
                      {initials}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-ink truncate group-hover:text-accent transition-colors">
                        {emp.fullName}
                      </p>
                      <p className="text-[10px] text-muted truncate">
                        {emp.department}
                        {emp.employeeCode ? ` • ${emp.employeeCode}` : ''}
                      </p>
                    </div>
                  </div>

                  <Badge variant={cfg.variant} size="sm" pulse={cfg.pulse}>
                    {cfg.label}
                  </Badge>
                </div>

                {/* Shift Metrics Box */}
                <div className="rounded-xl bg-surface2/70 border border-line p-3 space-y-2 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-muted flex items-center gap-1">
                      <Clock className="w-3 h-3 text-accent" />
                      Clock In
                    </span>
                    <span className="font-data font-semibold text-ink">
                      {emp.clockIn ? formatTime(emp.clockIn) : '--:--'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-muted">Clock Out</span>
                    <span className="font-data text-muted">
                      {emp.clockOut
                        ? formatTime(emp.clockOut)
                        : emp.status === 'working' || emp.status === 'on_break'
                        ? 'In Progress'
                        : '--:--'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between border-t border-line/60 pt-1.5">
                    <span className="text-muted flex items-center gap-1">
                      <Coffee className="w-3 h-3 text-warn" />
                      Breaks ({emp.breaks.length})
                    </span>
                    <span className="font-data font-semibold text-warn">
                      {formatSecondsToFriendly(liveBreakSec)}
                    </span>
                  </div>
                </div>

                {/* Footer Telemetry */}
                <div className="flex items-center justify-between text-[11px] text-muted pt-1 border-t border-dashed border-line">
                  <span className="font-data font-semibold text-good">
                    Net: {emp.attendance ? formatSecondsToHHMMSS(liveWorkSec) : '--:--:--'}
                  </span>
                  <span className="inline-flex items-center gap-1 text-accent group-hover:underline">
                    <Eye className="w-3.5 h-3.5" />
                    Details
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Shift & Break Details Modal */}
      <ShiftDetailsModal
        employee={selectedEmployee}
        now={now}
        onClose={() => setSelectedEmployee(null)}
        titlePrefix="Live Shift Summary"
      />
    </div>
  );
}

export default LiveMonitoringPage;
