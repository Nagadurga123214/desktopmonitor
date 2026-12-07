import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Clock,
  Coffee,
  Eye,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import { Badge } from '../common/Badge';
import { Button } from '../common/Button';
import { ShiftDetailsModal } from './ShiftDetailsModal';
import {
  getTeamAttendanceToday,
  subscribeToAttendance,
  computeLiveWorkDuration,
  computeLiveBreakDuration,
  formatSecondsToHHMMSS,
  formatSecondsToFriendly,
  formatTime,
  getLocalTodayDateString,
} from '../../lib/attendanceService';

const STATUS_CFG = {
  working: { label: 'Working', variant: 'active', pulse: true },
  on_break: { label: 'On Break', variant: 'idle', pulse: true },
  completed: { label: 'Checked Out', variant: 'info', pulse: false },
  not_checked_in: { label: 'Not Checked In', variant: 'neutral', pulse: false },
};

const FILTER_TABS = [
  { id: 'all', label: 'All' },
  { id: 'working', label: 'Working' },
  { id: 'on_break', label: 'On Break' },
  { id: 'completed', label: 'Checked Out' },
  { id: 'not_checked_in', label: 'Not Checked In' },
];

export function EmployeeStatusTable({ searchQuery = '' }) {
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [now, setNow] = useState(() => new Date());

  const todayIST = getLocalTodayDateString();

  const loadData = useCallback(async () => {
    try {
      const { data, error: fetchErr } = await getTeamAttendanceToday();
      if (fetchErr) {
        setError(fetchErr.message || 'Failed to load employee status.');
      } else {
        setEmployees(data || []);
        setError(null);
      }
    } catch (err) {
      setError(err?.message || 'Unexpected error loading employee status.');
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
          setError(fetchErr.message || 'Failed to load employee status.');
        } else {
          setEmployees(data || []);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'Unexpected error loading employee status.');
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
    }, 10000);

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

  const filteredEmployees = useMemo(() => {
    return employees.filter((emp) => {
      if (statusFilter !== 'all' && emp.status !== statusFilter) return false;
      if (departmentFilter !== 'all' && emp.department !== departmentFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = emp.fullName.toLowerCase().includes(q);
        const matchDept = (emp.department || '').toLowerCase().includes(q);
        const matchCode = (emp.employeeCode || '').toLowerCase().includes(q);
        const matchRole = (emp.role || '').toLowerCase().includes(q);
        return matchName || matchDept || matchCode || matchRole;
      }
      return true;
    });
  }, [employees, statusFilter, departmentFilter, searchQuery]);

  return (
    <div className="card overflow-hidden">
      {/* Table Header Controls */}
      <div className="p-5 border-b border-line bg-surface2/30 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="card-title !text-base">
              Employee Live Attendance Status
            </h3>
            <span className="chip !text-[11px] font-semibold text-accent">
              {filteredEmployees.length} Personnel
            </span>
          </div>
          <p className="card-sub">
            Real-time check-in, break intervals, and check-out telemetry in IST (Asia/Kolkata)
          </p>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center p-1 rounded-full bg-surface2 border border-line text-xs">
            {FILTER_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                aria-pressed={statusFilter === tab.id}
                className="tab !text-xs !py-1 !px-3"
              >
                {tab.label}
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
        <div className="m-5 p-4 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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

      {/* Table Element */}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-line bg-surface2/20 text-[11px] font-semibold text-muted uppercase tracking-wider">
              <th className="py-3.5 px-4 sm:px-6">Employee</th>
              <th className="py-3.5 px-4">Status</th>
              <th className="py-3.5 px-4">Clock In (IST)</th>
              <th className="py-3.5 px-4">Clock Out (IST)</th>
              <th className="py-3.5 px-4">Break Time</th>
              <th className="py-3.5 px-4">Net Work Time</th>
              <th className="py-3.5 px-4 text-right">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-dashed divide-line text-xs sm:text-sm text-ink font-normal">
            {loading ? (
              <tr>
                <td colSpan="7" className="py-12 text-center text-muted text-xs">
                  Loading today&apos;s attendance status...
                </td>
              </tr>
            ) : filteredEmployees.length === 0 ? (
              <tr>
                <td colSpan="7" className="py-12 text-center text-muted text-xs">
                  No employee records found matching your filter criteria.
                </td>
              </tr>
            ) : (
              filteredEmployees.map((emp) => {
                const cfg = STATUS_CFG[emp.status] || STATUS_CFG.not_checked_in;
                const liveWorkSec = emp.attendance
                  ? computeLiveWorkDuration(emp.attendance, now)
                  : 0;
                const liveBreakSec = emp.attendance
                  ? computeLiveBreakDuration(emp.attendance, now)
                  : 0;
                const isOvernightActive =
                  emp.attendance &&
                  (emp.status === 'working' || emp.status === 'on_break') &&
                  emp.workDate < todayIST;
                const initials = (emp.fullName || '?')
                  .split(' ')
                  .filter(Boolean)
                  .map((w) => w[0])
                  .join('')
                  .slice(0, 2)
                  .toUpperCase();

                return (
                  <tr
                    key={emp.id}
                    className="hover:bg-surface-hover transition-colors group"
                  >
                    {/* Employee identity */}
                    <td className="py-3.5 px-4 sm:px-6">
                      <div className="flex items-center gap-3">
                        <div className="avatar w-9 h-9 bg-accent/15 text-accent border border-accent/25 text-xs font-bold shrink-0">
                          {initials}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-ink group-hover:text-accent transition-colors truncate">
                            {emp.fullName}
                          </div>
                          <div className="text-[11px] text-muted flex items-center gap-1.5 truncate">
                            <span>{emp.department}</span>
                            {emp.employeeCode && (
                              <>
                                <span className="text-muted/60">&bull;</span>
                                <span className="font-mono">{emp.employeeCode}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Status Badge */}
                    <td className="py-3.5 px-4 shrink-0">
                      <Badge variant={cfg.variant} size="sm" pulse={cfg.pulse}>
                        {cfg.label}
                      </Badge>
                    </td>

                    {/* Clock In */}
                    <td className="py-3.5 px-4 whitespace-nowrap font-data text-xs">
                      {emp.clockIn ? (
                        <div className="flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
                          <span>{formatTime(emp.clockIn)}</span>
                          {isOvernightActive && (
                            <span className="chip !text-[9px] !py-0 !px-1.5 text-warn">
                              Overnight
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-muted">--:--</span>
                      )}
                    </td>

                    {/* Clock Out */}
                    <td className="py-3.5 px-4 whitespace-nowrap font-data text-xs text-muted">
                      {emp.clockOut
                        ? formatTime(emp.clockOut)
                        : emp.status === 'working' || emp.status === 'on_break'
                        ? 'In Progress'
                        : '--:--'}
                    </td>

                    {/* Break Time */}
                    <td className="py-3.5 px-4 whitespace-nowrap font-data text-xs">
                      <div className="flex items-center gap-1.5 text-warn">
                        <Coffee className="w-3.5 h-3.5" strokeWidth={1.8} />
                        <span>{formatSecondsToFriendly(liveBreakSec)}</span>
                        <span className="text-[10px] text-muted">
                          ({emp.breaks.length})
                        </span>
                      </div>
                    </td>

                    {/* Net Work Time */}
                    <td className="py-3.5 px-4 whitespace-nowrap font-data text-xs font-semibold text-good">
                      {emp.attendance ? formatSecondsToHHMMSS(liveWorkSec) : '--:--:--'}
                    </td>

                    {/* Actions */}
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedEmployee(emp)}
                        className="btn-secondary !py-1.5 !px-3 !text-xs"
                        aria-label={`View shift and break details for ${emp.fullName}`}
                      >
                        <Eye className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
                        <span>Shift Info</span>
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Table Footer Info */}
      <div className="p-4 border-t border-line bg-surface2/30 flex items-center justify-between text-xs text-muted">
        <span>
          Showing {filteredEmployees.length} of {employees.length} visible personnel
        </span>
        <span className="font-data text-[11px] text-muted">
          Live Attendance Sync Active (IST)
        </span>
      </div>

      {/* Shift & Break Details Modal */}
      <ShiftDetailsModal
        employee={selectedEmployee}
        now={now}
        onClose={() => setSelectedEmployee(null)}
      />
    </div>
  );
}

export default EmployeeStatusTable;
