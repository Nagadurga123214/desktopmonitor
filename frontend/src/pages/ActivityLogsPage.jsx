import { useState, useEffect, useCallback, useMemo } from 'react';
import { Download, Search, RefreshCw, AlertCircle, Clock } from 'lucide-react';
import { supabase } from '../lib/supabase';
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

function toISTDateString(isoString) {
  if (!isoString) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(isoString));
  } catch {
    return '';
  }
}

export function ActivityLogsPage() {
  const todayIST = getLocalTodayDateString();
  const [selectedDate, setSelectedDate] = useState(todayIST);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState('all');
  const [filterType, setFilterType] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');

  const [profiles, setProfiles] = useState([]);
  const [records, setRecords] = useState([]);
  const [corrections, setCorrections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    setError('');
    try {
      let attQuery = supabase
        .from('attendance_records')
        .select('*')
        .order('clock_in', { ascending: false })
        .limit(500);

      if (selectedDate) {
        if (selectedDate === todayIST) {
          attQuery = attQuery.or(`work_date.eq.${selectedDate},status.in.(working,on_break)`);
        } else {
          attQuery = attQuery.eq('work_date', selectedDate);
        }
      }

      if (selectedEmployeeId !== 'all') {
        attQuery = attQuery.eq('user_id', selectedEmployeeId);
      }

      let corrQuery = supabase
        .from('attendance_corrections')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500);

      if (selectedEmployeeId !== 'all') {
        corrQuery = corrQuery.eq('user_id', selectedEmployeeId);
      }

      const [profRes, attRes, corrRes] = await Promise.all([
        supabase.from('profiles').select('id, full_name, department, employee_code, role').order('full_name'),
        attQuery,
        corrQuery,
      ]);

      if (profRes.error) {
        setError(profRes.error.message || 'Failed to load profiles.');
        return;
      }
      if (attRes.error) {
        setError(attRes.error.message || 'Failed to load attendance timeline.');
        return;
      }
      if (corrRes.error) {
        setError(corrRes.error.message || 'Failed to load attendance corrections.');
        return;
      }

      setProfiles(profRes.data || []);
      setRecords(attRes.data || []);
      setCorrections(corrRes.data || []);
    } catch (err) {
      setError(err?.message || 'Unexpected error loading activity timeline.');
    } finally {
      setLoading(false);
    }
  }, [selectedDate, selectedEmployeeId, todayIST]);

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

  const profileMap = useMemo(() => {
    const map = {};
    profiles.forEach((p) => {
      map[p.id] = p;
    });
    return map;
  }, [profiles]);

  const timelineEvents = useMemo(() => {
    const events = [];
    const recordMap = new Map();
    const recordIdsWithCorrections = new Set();

    records.forEach((r) => {
      recordMap.set(r.id, r);
    });

    for (const c of corrections) {
      const linkedRec = recordMap.get(c.attendance_id);
      const createdIST = toISTDateString(c.created_at);
      if (selectedDate && !linkedRec && createdIST !== selectedDate) {
        continue;
      }

      recordIdsWithCorrections.add(c.attendance_id);
      const prof = profileMap[c.user_id] || {};
      const employeeName = prof.full_name || 'Unknown Employee';
      const department = prof.department || 'Unassigned';
      const performerName = c.performed_by
        ? profileMap[c.performed_by]?.full_name || 'HR / Admin'
        : 'System';
      const workDate = linkedRec?.work_date || toISTDateString(c.new_clock_out) || createdIST;

      if (c.action === 'auto_close') {
        events.push({
          id: `corr-${c.id}`,
          timestamp: c.created_at,
          timeDisplay: formatTime(c.created_at),
          workDate,
          userId: c.user_id,
          employeeName,
          department,
          type: 'auto_close',
          action: 'Auto-closed',
          detail: `${c.reason} (Check-out set to ${formatTime(c.new_clock_out)} IST)`,
          severity: 'warning',
        });
      } else if (c.action === 'hr_correction') {
        const clockOutTransition = c.old_clock_out
          ? `${formatTime(c.old_clock_out)} → ${formatTime(c.new_clock_out)}`
          : formatTime(c.new_clock_out);
        events.push({
          id: `corr-${c.id}`,
          timestamp: c.created_at,
          timeDisplay: formatTime(c.created_at),
          workDate,
          userId: c.user_id,
          employeeName,
          department,
          type: 'hr_correction',
          action: 'HR Correction',
          detail: `Check-out: ${clockOutTransition} IST by ${performerName} • ${c.reason}`,
          severity: 'info',
        });
      }
    }

    for (const r of records) {
      const prof = profileMap[r.user_id] || {};
      const employeeName = prof.full_name || 'Unknown Employee';
      const department = prof.department || 'Unassigned';

      if (r.clock_in) {
        events.push({
          id: `${r.id}-checkin`,
          timestamp: r.clock_in,
          timeDisplay: formatTime(r.clock_in),
          workDate: r.work_date,
          userId: r.user_id,
          employeeName,
          department,
          type: 'check_in',
          action: 'Check-in',
          detail: `Shift started (${formatDateDisplay(r.work_date)})`,
          severity: 'success',
        });
      }

      const breaks = Array.isArray(r.breaks) ? r.breaks : [];
      breaks.forEach((brk, idx) => {
        const brkNum = brk.break_number || idx + 1;
        if (brk.start_time) {
          events.push({
            id: `${r.id}-brk-${idx}-start`,
            timestamp: brk.start_time,
            timeDisplay: formatTime(brk.start_time),
            workDate: r.work_date,
            userId: r.user_id,
            employeeName,
            department,
            type: 'break_started',
            action: 'Break started',
            detail: `Break #${brkNum} began`,
            severity: 'warning',
          });
        }
        if (brk.end_time) {
          events.push({
            id: `${r.id}-brk-${idx}-end`,
            timestamp: brk.end_time,
            timeDisplay: formatTime(brk.end_time),
            workDate: r.work_date,
            userId: r.user_id,
            employeeName,
            department,
            type: 'break_ended',
            action: 'Break ended',
            detail: `Break #${brkNum} concluded (${formatSecondsToFriendly(brk.duration_seconds || 0)})`,
            severity: 'info',
          });
        }
      });

      if (r.status === 'on_break' && r.current_break_start) {
        events.push({
          id: `${r.id}-brk-active`,
          timestamp: r.current_break_start,
          timeDisplay: formatTime(r.current_break_start),
          workDate: r.work_date,
          userId: r.user_id,
          employeeName,
          department,
          type: 'break_started',
          action: 'Break started',
          detail: `Break #${breaks.length + 1} currently in progress`,
          severity: 'warning',
        });
      }

      if (r.clock_out && !r.auto_closed && r.close_type !== 'hr_corrected') {
        events.push({
          id: `${r.id}-checkout`,
          timestamp: r.clock_out,
          timeDisplay: formatTime(r.clock_out),
          workDate: r.work_date,
          userId: r.user_id,
          employeeName,
          department,
          type: 'check_out',
          action: 'Check-out',
          detail: `Shift completed • Net work: ${formatSecondsToFriendly(r.total_work_seconds || 0)}`,
          severity: 'neutral',
        });
      } else if (r.clock_out && !recordIdsWithCorrections.has(r.id)) {
        // Fallback if an auto-closed / HR-corrected record has no audit row fetched
        const isHr = r.close_type === 'hr_corrected';
        events.push({
          id: `${r.id}-checkout-fallback`,
          timestamp: r.corrected_at || r.clock_out,
          timeDisplay: formatTime(r.corrected_at || r.clock_out),
          workDate: r.work_date,
          userId: r.user_id,
          employeeName,
          department,
          type: isHr ? 'hr_correction' : 'auto_close',
          action: isHr ? 'HR Correction' : 'Auto-closed',
          detail: isHr
            ? `Check-out set to ${formatTime(r.clock_out)} IST • ${r.correction_reason || ''}`
            : `Auto-closed at ${formatTime(r.clock_out)} IST`,
          severity: isHr ? 'info' : 'warning',
        });
      }
    }

    events.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return events;
  }, [records, corrections, profileMap, selectedDate]);

  const filtered = useMemo(() => {
    return timelineEvents.filter((item) => {
      if (filterType !== 'all' && item.type !== filterType) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        return (
          item.employeeName.toLowerCase().includes(q) ||
          item.department.toLowerCase().includes(q) ||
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
    link.download = `Attendance_Activity_Timeline_${selectedDate || 'all'}.csv`;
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
            Attendance Activity Timeline
          </h1>
          <p className="text-xs sm:text-sm text-muted mt-1">
            Chronological check-in, break, check-out, auto-close, and HR correction events in IST (Asia/Kolkata).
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
              onChange={(e) => setSelectedDate(e.target.value)}
              className={inputCls}
              aria-label="Filter by date"
            />
            {selectedDate && (
              <button
                type="button"
                onClick={() => setSelectedDate('')}
                className="text-xs text-accent hover:underline cursor-pointer"
              >
                All Dates
              </button>
            )}

            <select
              value={selectedEmployeeId}
              onChange={(e) => setSelectedEmployeeId(e.target.value)}
              className={inputCls}
              aria-label="Filter by employee"
            >
              <option value="all" className="bg-bg text-ink">All Employees</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id} className="bg-bg text-ink">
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

      {/* Error State */}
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

      {/* Log Table */}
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
                    Loading attendance timeline...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan="6" className="py-12 text-center text-muted">
                    No attendance timeline events found for the selected filters.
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
