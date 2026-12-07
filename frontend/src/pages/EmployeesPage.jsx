import { useState, useEffect, useCallback } from 'react';
import { getUrlQueryParam } from '../lib/globalSearchService';
import { Camera, Clock, RefreshCw, AlertCircle } from 'lucide-react';
import { EmployeeStatusTable } from '../components/dashboard/EmployeeStatusTable';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { EmployeeScreenshotsModal } from '../components/screenshots/EmployeeScreenshotsModal';
import {
  getTeamAttendanceToday,
  subscribeToAttendance,
  formatTime,
} from '../lib/attendanceService';

const STATUS_CFG = {
  working: { label: 'Working', variant: 'active', pulse: true },
  on_break: { label: 'On Break', variant: 'idle', pulse: true },
  completed: { label: 'Checked Out', variant: 'info', pulse: false },
  not_checked_in: { label: 'Not Checked In', variant: 'neutral', pulse: false },
};

export function EmployeesPage() {
  const initialSearch = getUrlQueryParam('search');
  const [realEmployees, setRealEmployees] = useState([]);
  const [loadingReal, setLoadingReal] = useState(true);
  const [realError, setRealError] = useState('');
  const [selected, setSelected] = useState(null);

  const loadEmployees = useCallback(async () => {
    setRealError('');
    try {
      const { data, error } = await getTeamAttendanceToday();
      if (error) {
        setRealError(error.message || 'Failed to load employees.');
      } else {
        setRealEmployees((data || []).filter((emp) => emp.role === 'employee'));
      }
    } catch (err) {
      setRealError(err?.message || 'Unexpected error loading employees.');
    } finally {
      setLoadingReal(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      setLoadingReal(true);
      try {
        const { data, error } = await getTeamAttendanceToday();
        if (cancelled) return;
        if (error) {
          setRealError(error.message || 'Failed to load employees.');
        } else {
          setRealEmployees((data || []).filter((emp) => emp.role === 'employee'));
          setRealError('');
        }
      } catch (err) {
        if (!cancelled) {
          setRealError(err?.message || 'Unexpected error loading employees.');
        }
      } finally {
        if (!cancelled) setLoadingReal(false);
      }
    }

    init();

    const unsubscribe = subscribeToAttendance(() => {
      if (!cancelled) {
        loadEmployees();
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [loadEmployees]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-ink">
            Employee Directory &amp; Live Attendance
          </h1>
          <p className="text-xs sm:text-sm text-muted mt-1">
            Enrolled employees, departmental assignments, and today&apos;s real-time attendance status (IST).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon={RefreshCw}
            onClick={() => {
              setLoadingReal(true);
              loadEmployees();
            }}
            disabled={loadingReal}
          >
            {loadingReal ? 'Refreshing...' : 'Refresh'}
          </Button>
        </div>
      </div>

      {/* Real employees with today's attendance status & screenshots */}
      <div className="card p-5 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-line">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-ink uppercase tracking-wider">
                Enrolled Employees (Today&apos;s Status)
              </h2>
              <span className="chip text-accent">
                {realEmployees.length} Registered
              </span>
            </div>
            <p className="text-xs text-muted mt-1">
              Click an employee card to inspect captured screenshots.
            </p>
          </div>
        </div>

        {realError && (
          <div className="p-4 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{realError}</span>
            </div>
            <Button
              variant="secondary"
              size="sm"
              icon={RefreshCw}
              onClick={() => {
                setLoadingReal(true);
                loadEmployees();
              }}
            >
              Retry
            </Button>
          </div>
        )}

        {loadingReal ? (
          <p className="text-sm text-muted py-6">Loading employees and today&apos;s attendance...</p>
        ) : realEmployees.length === 0 && !realError ? (
          <p className="text-sm text-muted py-6">No registered employees found.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {realEmployees.map((emp) => {
              const cfg = STATUS_CFG[emp.status] || STATUS_CFG.not_checked_in;
              return (
                <button
                  key={emp.id}
                  type="button"
                  onClick={() => setSelected(emp)}
                  className="text-left p-4 rounded-xl bg-surface2/60 border border-line hover:border-accent/40 transition cursor-pointer group space-y-3"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-accent/15 text-accent border border-accent/25 flex items-center justify-center font-bold text-sm shrink-0">
                      {(emp.fullName || '?')
                        .split(' ')
                        .filter(Boolean)
                        .map((w) => w[0])
                        .join('')
                        .slice(0, 2)
                        .toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink truncate group-hover:text-accent transition-colors">
                        {emp.fullName}
                      </p>
                      <p className="text-[11px] text-muted truncate">
                        {emp.department || 'Unassigned'}
                        {emp.employeeCode ? ` • ${emp.employeeCode}` : ''}
                      </p>
                    </div>
                    <Camera className="w-4 h-4 text-muted group-hover:text-accent shrink-0" />
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-line/60 text-[11px]">
                    <Badge variant={cfg.variant} size="sm" pulse={cfg.pulse}>
                      {cfg.label}
                    </Badge>
                    <span className="font-mono text-muted flex items-center gap-1">
                      <Clock className="w-3 h-3 text-accent" />
                      {emp.clockIn ? formatTime(emp.clockIn) : '--:--'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Attendance Status Table */}
      <EmployeeStatusTable searchQuery={initialSearch} />

      {/* Screenshots modal */}
      <EmployeeScreenshotsModal
        isOpen={Boolean(selected)}
        employeeId={selected ? selected.id : null}
        employeeName={selected ? selected.fullName : ''}
        onClose={() => setSelected(null)}
      />
    </div>
  );
}
