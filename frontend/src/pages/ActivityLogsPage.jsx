import { useState, useEffect, useCallback, useMemo } from 'react';
import { getUrlQueryParam } from '../lib/globalSearchService';
import { Download, Search, RefreshCw, AlertCircle, Clock, Users } from 'lucide-react';
import { apiRequest } from '../services/apiClient';
import { Button } from '../components/common/Button';
import {
  getLocalTodayDateString,
  formatTime,
  formatDateDisplay,
  formatSecondsToFriendly,
  subscribeToAttendance,
} from '../lib/attendanceService';

function csvCell(v) {
  return `"${String(v ?? '').replace(/"/g, '""')}"`;
}

export function ActivityLogsPage() {
  const todayIST = getLocalTodayDateString();
  const [selectedDate, setSelectedDate] = useState(() => getUrlQueryParam('date', todayIST));
  const [selectedEmployeeId, setSelectedEmployeeId] = useState(() => getUrlQueryParam('employee_id', 'all'));
  const [filterType, setFilterType] = useState('all');
  const [searchTerm, setSearchTerm] = useState(() => getUrlQueryParam('search'));

  const [profiles, setProfiles] = useState([]);
  const [events, setEvents] = useState([]);
  const [dailySummary, setDailySummary] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    setError('');
    try {
      const params = new URLSearchParams();
      if (selectedDate) params.set('date', selectedDate);
      if (selectedEmployeeId !== 'all') params.set('employee_id', selectedEmployeeId);

      const [logsRes, dailyRes] = await Promise.all([
        apiRequest(`/reports/activity-logs?${params.toString()}`),
        apiRequest(`/reports/daily-activity?${params.toString()}`),
      ]);

      setProfiles(logsRes?.employees || []);
      setEvents(logsRes?.data || []);
      setDailySummary(dailyRes?.data || []);
    } catch (err) {
      setError(err?.message || 'Unexpected error loading activity timeline.');
    } finally {
      setLoading(false);
    }
  }, [selectedDate, selectedEmployeeId]);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      setLoading(true);
      await loadData();
    }

    init();

    const unsubscribe = subscribeToAttendance(() => {
      if (!cancelled) {
        loadData();
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [loadData]);

  const timelineEvents = useMemo(() => {
    return (events || []).map((ev) => ({
      ...ev,
      timeDisplay: formatTime(ev.timestamp),
      workDate: ev.work_date,
      employeeName: ev.employee_name || 'Unknown Employee',
    }));
  }, [events]);

  const filtered = useMemo(() => {
    return timelineEvents.filter((item) => {
      if (filterType !== 'all' && item.type !== filterType) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        return (
          item.employeeName.toLowerCase().includes(q) ||
          (item.department || '').toLowerCase().includes(q) ||
          item.action.toLowerCase().includes(q) ||
          item.detail.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [timelineEvents, filterType, searchTerm]);

  const handleExportCsv = () => {
    if (filtered.length === 0) return;

    const headers = ['Timestamp (IST)', 'Work Date', 'Employee', 'Department', 'Event Action', 'Details'];
    const lines = filtered.map((ev) =>
      [ev.timeDisplay, ev.workDate, ev.employeeName, ev.department, ev.action, ev.detail]
        .map(csvCell)
        .join(',')
    );

    const csv = [headers.map(csvCell).join(','), ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Activity_Timeline_${selectedDate || todayIST}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const inputCls =
    'px-3 py-1.5 rounded-xl bg-surface2/80 border border-line text-xs text-ink focus:outline-none focus:ring-2 focus:ring-accent/40';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-ink">
            Activity &amp; Monitoring Reports
          </h1>
          <p className="text-xs sm:text-sm text-muted mt-1">
            Employee-wise daily work, idle time, screenshots, app/web totals, and chronological audit timeline (IST).
          </p>
        </div>

        <div className="flex items-center gap-2">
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
            {loading ? 'Loading...' : 'Refresh'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={Download}
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
          >
            Export CSV Log
          </Button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-surface2/80 border border-line">
              <Search className="w-4 h-4 text-muted shrink-0" />
              <input
                type="text"
                placeholder="Search employee or event..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="bg-transparent border-none text-xs text-ink placeholder:text-muted focus:outline-none w-48 sm:w-60"
              />
            </div>

            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value || todayIST)}
              className={inputCls}
              aria-label="Filter by date"
            />

            <select
              value={selectedEmployeeId}
              onChange={(e) => setSelectedEmployeeId(e.target.value)}
              className={inputCls}
              aria-label="Filter by employee"
            >
              <option value="all" className="bg-surface text-ink">All Employees</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id} className="bg-surface text-ink">
                  {p.full_name}
                  {p.department ? ` (${p.department})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 text-xs overflow-x-auto pb-1 sm:pb-0">
            {[
              { id: 'all', label: 'All Events' },
              { id: 'check_in', label: 'Check-in' },
              { id: 'break_started', label: 'Break Started' },
              { id: 'break_ended', label: 'Break Ended' },
              { id: 'idle_session', label: 'Idle Sessions' },
              { id: 'check_out', label: 'Check-out' },
              { id: 'auto_close', label: 'Auto-closed' },
              { id: 'hr_correction', label: 'HR Correction' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilterType(t.id)}
                aria-pressed={filterType === t.id}
                className="tab text-xs whitespace-nowrap"
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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

      {/* Employee-wise Daily Summary */}
      <div className="card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line bg-surface2/30 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-accent" />
            <h2 className="text-sm font-semibold text-ink">
              Employee Daily Activity Summary ({formatDateDisplay(selectedDate)})
            </h2>
          </div>
          <span className="text-[11px] font-mono text-muted">{dailySummary.length} employees</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-line bg-surface2/20 font-semibold text-muted uppercase tracking-wider text-[10px]">
                <th className="py-2.5 px-4">Employee</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Net Work</th>
                <th className="py-2.5 px-4 text-right">Break</th>
                <th className="py-2.5 px-4 text-right">Idle Time</th>
                <th className="py-2.5 px-4 text-right">Screenshots</th>
                <th className="py-2.5 px-4 text-right">App / Web</th>
                <th className="py-2.5 px-4 text-right">Productive</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/40 text-ink">
              {dailySummary.length === 0 ? (
                <tr>
                  <td colSpan="8" className="py-8 text-center text-muted">
                    No daily summary records available.
                  </td>
                </tr>
              ) : (
                dailySummary.map((row) => (
                  <tr key={row.employee_id} className="hover:bg-surface2/30 transition-colors">
                    <td className="py-2.5 px-4">
                      <p className="font-semibold text-ink">{row.full_name}</p>
                      <p className="text-[10px] text-muted">
                        {row.employee_code || 'No code'} &bull; {row.department}
                      </p>
                    </td>
                    <td className="py-2.5 px-4 capitalize text-muted">
                      {row.attendance_status.replace(/_/g, ' ')}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-good">
                      {formatSecondsToFriendly(row.work_seconds)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-warn">
                      {formatSecondsToFriendly(row.break_seconds)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-ink">
                      {formatSecondsToFriendly(row.idle_seconds)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-ink">
                      {row.screenshot_count}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-muted">
                      {formatSecondsToFriendly(row.app_seconds)} ({formatSecondsToFriendly(row.web_seconds)} web)
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-accent">
                      {formatSecondsToFriendly(row.productive_seconds)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Chronological Timeline Table */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-line bg-surface2/30 font-semibold text-muted uppercase tracking-wider text-[11px]">
                <th className="py-3 px-4 sm:px-6">Time (IST)</th>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Employee</th>
                <th className="py-3 px-4">Event Action</th>
                <th className="py-3 px-4">Details</th>
                <th className="py-3 px-4">Classification</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/50 text-ink">
              {loading ? (
                <tr>
                  <td colSpan="6" className="py-12 text-center text-muted">
                    Loading activity timeline...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan="6" className="py-12 text-center text-muted">
                    No activity timeline events found for the selected filters.
                  </td>
                </tr>
              ) : (
                filtered.map((log) => (
                  <tr key={log.id} className="hover:bg-surface2/30 transition-colors">
                    <td className="py-3 px-4 sm:px-6 font-mono text-muted whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-accent" />
                        {log.timeDisplay}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-muted whitespace-nowrap">
                      {formatDateDisplay(log.workDate)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-semibold text-ink">{log.employeeName}</p>
                      <p className="text-[10px] text-muted">{log.department}</p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap font-medium">
                      {log.action}
                    </td>
                    <td className="py-3 px-4 text-muted">
                      {log.detail}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`status text-[10px] font-semibold uppercase ${
                          log.severity === 'warning'
                            ? 'status-late'
                            : log.severity === 'success'
                            ? 'status-office'
                            : log.severity === 'info'
                            ? 'status-remote'
                            : 'status-leave'
                        }`}
                      >
                        {log.action}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
