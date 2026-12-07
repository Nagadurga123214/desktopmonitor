import { useState, useEffect, useMemo, useCallback, Fragment } from 'react';
import { getUrlQueryParam } from '../lib/globalSearchService';
import {
  Users,
  Download,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Coffee,
  AlertCircle,
  CheckCircle2,
  Edit3,
  History,
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { normalizeRole, ROLES, isAdminOrSuperAdmin } from '../lib/roleUtils';
import { Badge } from '../components/common/Badge';
import { Button } from '../components/common/Button';
import { CorrectCheckoutModal } from '../components/attendance/CorrectCheckoutModal';
import {
  getDateRangePresets,
  getTeamAttendanceRecords,
  computeLiveWorkDuration,
  computeLiveBreakDuration,
  formatSecondsToFriendly,
  formatSecondsToHHMMSS,
  formatShiftTimestamp,
  formatDateDisplay,
  formatDateTimeIST,
  formatTime,
  parseISTDate,
  subscribeToAttendance,
  getAttendanceCorrections,
} from '../lib/attendanceService';

const STATUS_CFG = {
  working: { label: 'Working', variant: 'active', pulse: true },
  on_break: { label: 'On Break', variant: 'idle', pulse: true },
  completed: { label: 'Checked Out', variant: 'info', pulse: false },
};

function csvCell(v) {
  return `"${String(v ?? '').replace(/"/g, '""')}"`;
}

function formatBreaksForCsv(record) {
  const parts = [];
  const breaks = Array.isArray(record.breaks) ? record.breaks : [];
  breaks.forEach((b, idx) => {
    const num = b.break_number || idx + 1;
    const start = formatTime(b.start_time || b.start);
    const end = formatTime(b.end_time || b.end);
    const dur = formatSecondsToFriendly(b.duration_seconds || 0);
    parts.push(`#${num}: ${start} - ${end} (${dur})`);
  });
  if (record.status === 'on_break' && record.current_break_start) {
    parts.push(
      `#${breaks.length + 1}: ${formatTime(record.current_break_start)} - Ongoing`
    );
  }
  return parts.length > 0 ? parts.join('; ') : 'None';
}

function getCloseTypeLabel(record) {
  if (record.close_type === 'hr_corrected' || record.close_type === 'corrected') {
    return 'Corrected by HR';
  }
  if (record.close_type === 'auto' || record.auto_closed) return 'Auto-closed';
  if (record.status === 'completed') return 'Manual';
  return 'Active';
}

function getCorrectionReasonLabel(record) {
  if (record.correction_reason) return record.correction_reason;
  if (record.auto_closed) return 'Auto-closed: no check-out recorded within 14 hours';
  return '';
}

export function TeamAttendancePage() {
  const { profile, user } = useAuth();
  const rawRole = (profile?.role ?? user?.user_metadata?.role ?? '').toString().trim().toLowerCase();
  const role = normalizeRole(rawRole);
  const canCorrect = role === ROLES.HR || isAdminOrSuperAdmin(role);

  const presets = useMemo(() => getDateRangePresets(), []);

  const [profiles, setProfiles] = useState([]);
  const [employeeId, setEmployeeId] = useState(() => getUrlQueryParam('employee_id', 'all'));
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [startDate, setStartDate] = useState(() => getUrlQueryParam('date', presets.today.startDate));
  const [endDate, setEndDate] = useState(() => getUrlQueryParam('date', presets.today.endDate));
  const [status, setStatus] = useState('all');
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [correctionsByRow, setCorrectionsByRow] = useState({});
  const [correctingRecord, setCorrectingRecord] = useState(null);
  const [now, setNow] = useState(() => new Date());

  const profileMap = useMemo(() => {
    const m = {};
    profiles.forEach((p) => {
      m[p.id] = p;
    });
    return m;
  }, [profiles]);

  const departments = useMemo(() => {
    const unique = new Set(
      profiles.map((p) => p.department).filter((d) => Boolean(d && d.trim()))
    );
    return ['all', ...Array.from(unique).sort((a, b) => a.localeCompare(b))];
  }, [profiles]);

  const filteredProfileOptions = useMemo(() => {
    if (departmentFilter === 'all') return profiles;
    return profiles.filter((p) => (p.department || 'Unassigned') === departmentFilter);
  }, [profiles, departmentFilter]);

  // Attendance records query via FastAPI
  const fetchRecords = useCallback(async () => {
    return getTeamAttendanceRecords({
      startDate,
      endDate,
      employeeId,
      department: departmentFilter,
      status,
      includeOvernight: true,
    });
  }, [employeeId, departmentFilter, startDate, endDate, status]);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchRecords();
      if (res.employees && res.employees.length > 0) {
        setProfiles(res.employees);
      }
      if (res.error) {
        setError(res.error.message || 'Failed to load attendance records.');
        setRecords([]);
      } else {
        setRecords(res.data || []);
      }
    } catch (err) {
      setError(err?.message || 'Failed to load attendance records.');
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }, [fetchRecords]);

  useEffect(() => {
    let cancelled = false;

    Promise.resolve().then(async () => {
      if (cancelled) return;
      setLoading(true);
      setError('');
      try {
        const res = await fetchRecords();
        if (cancelled) return;
        if (res.employees && res.employees.length > 0) {
          setProfiles(res.employees);
        }
        if (res.error) {
          setError(res.error.message || 'Failed to load attendance records.');
          setRecords([]);
        } else {
          setRecords(res.data || []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'Failed to load attendance records.');
          setRecords([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    });

    const unsubscribe = subscribeToAttendance(() => {
      if (!cancelled) {
        loadRecords();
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
  }, [fetchRecords, loadRecords]);

  const loadCorrectionsForRow = useCallback(async (attendanceId) => {
    setCorrectionsByRow((prev) => ({
      ...prev,
      [attendanceId]: {
        loading: true,
        error: '',
        data: prev[attendanceId]?.data || [],
      },
    }));

    const { data, error: corrErr } = await getAttendanceCorrections(attendanceId);

    setCorrectionsByRow((prev) => ({
      ...prev,
      [attendanceId]: {
        loading: false,
        error: corrErr ? corrErr.message || 'Failed to load audit trail.' : '',
        data: data || [],
      },
    }));
  }, []);

  const rows = useMemo(() => {
    return records
      .map((r) => {
        const p = profileMap[r.user_id] || {};
        const dept = r.department || p.department || 'Unassigned';
        const netSeconds =
          r.total_work_seconds != null
            ? r.total_work_seconds
            : computeLiveWorkDuration(r, now);
        const breakSeconds = computeLiveBreakDuration(r, now);
        const fullName = r.full_name || p.full_name || 'Unknown';
        const empCode = r.employee_code || p.employee_code || '-';
        return {
          ...r,
          name: fullName,
          employeeName: fullName,
          department: dept,
          code: empCode,
          netSeconds,
          breakSeconds,
          breaksList: Array.isArray(r.breaks) ? r.breaks : [],
        };
      })
      .filter((r) => {
        if (departmentFilter !== 'all' && r.department !== departmentFilter) {
          return false;
        }
        return true;
      });
  }, [records, profileMap, departmentFilter, now]);

  const summary = useMemo(() => {
    const employees = new Set(rows.map((r) => r.user_id));
    const totalWork = rows.reduce((s, r) => s + (r.netSeconds || 0), 0);
    return {
      records: rows.length,
      employees: employees.size,
      totalWork,
      avgWork: rows.length ? Math.round(totalWork / rows.length) : 0,
      activeNow: rows.filter((r) => r.status === 'working' || r.status === 'on_break').length,
    };
  }, [rows]);

  const applyPreset = (p) => {
    setStartDate(p.startDate);
    setEndDate(p.endDate);
  };

  const toggleExpand = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
        loadCorrectionsForRow(id);
      }
      return next;
    });
  };

  const handleDepartmentChange = (dept) => {
    setDepartmentFilter(dept);
    if (dept !== 'all' && employeeId !== 'all') {
      const currentProf = profileMap[employeeId];
      if (currentProf && (currentProf.department || 'Unassigned') !== dept) {
        setEmployeeId('all');
      }
    }
  };

  const handleExportCsv = () => {
    if (rows.length === 0) return;

    const headers = [
      'Employee',
      'Employee Code',
      'Department',
      'Work Date',
      'Status',
      'Close Type',
      'Correction Reason',
      'Clock In (IST)',
      'Clock Out (IST)',
      'Break Duration',
      'Net Work Duration',
      'Net Work (Seconds)',
      'Break Intervals Count',
      'Break Details (IST)',
    ];

    const lines = rows.map((r) => {
      const inDate = parseISTDate(r.clock_in);
      const outDate = parseISTDate(r.clock_out);
      const inStr = inDate
        ? inDate.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })
        : '';
      const outStr = outDate
        ? outDate.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })
        : r.status === 'completed'
        ? ''
        : 'In Progress';
      const totalBreaksCount =
        r.breaksList.length + (r.status === 'on_break' && r.current_break_start ? 1 : 0);

      return [
        r.name,
        r.code,
        r.department,
        r.work_date,
        (STATUS_CFG[r.status] || {}).label || r.status,
        getCloseTypeLabel(r),
        getCorrectionReasonLabel(r),
        inStr,
        outStr,
        formatSecondsToHHMMSS(r.breakSeconds || 0),
        formatSecondsToHHMMSS(r.netSeconds || 0),
        r.netSeconds || 0,
        totalBreaksCount,
        formatBreaksForCsv(r),
      ]
        .map(csvCell)
        .join(',');
    });

    const csv = [headers.map(csvCell).join(','), ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Team_Attendance_${startDate}_to_${endDate}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleRetry = async () => {
    await loadRecords();
  };

  const inputCls =
    'px-3.5 py-2 rounded-xl bg-surface2/80 border border-line text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent/40';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-line">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Users className="w-5 h-5 text-accent" />
            <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-ink">
              Team Attendance &amp; Break History
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-muted">
            Attendance, per-break intervals, and correction audit history in IST (Asia/Kolkata). Click any row to expand.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" icon={RefreshCw} onClick={handleRetry} disabled={loading}>
            {loading ? 'Loading...' : 'Refresh'}
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={Download}
            onClick={handleExportCsv}
            disabled={rows.length === 0}
          >
            Download CSV
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="card p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={departmentFilter}
            onChange={(e) => handleDepartmentChange(e.target.value)}
            className={inputCls}
            aria-label="Filter by department"
          >
            {departments.map((dept) => (
              <option key={dept} value={dept} className="bg-surface text-ink">
                {dept === 'all' ? 'All Departments' : dept}
              </option>
            ))}
          </select>

          <select
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            className={inputCls}
            aria-label="Filter by employee"
          >
            <option value="all" className="bg-surface text-ink">All Employees</option>
            {filteredProfileOptions.map((p) => (
              <option key={p.id} value={p.id} className="bg-surface text-ink">
                {p.full_name}
                {p.department ? ` (${p.department})` : ''}
              </option>
            ))}
          </select>

          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputCls} />
          <span className="text-muted text-sm font-medium">to</span>
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className={inputCls} />

          <select value={status} onChange={(e) => setStatus(e.target.value)} className={inputCls}>
            <option value="all" className="bg-surface text-ink">All Status</option>
            <option value="working" className="bg-surface text-ink">Working</option>
            <option value="on_break" className="bg-surface text-ink">On Break</option>
            <option value="completed" className="bg-surface text-ink">Checked Out</option>
            <option value="auto_closed" className="bg-surface text-ink">Auto-closed</option>
            <option value="hr_corrected" className="bg-surface text-ink">Corrected by HR</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-line/50">
          <span className="text-xs text-muted font-medium mr-1">Presets:</span>
          {[presets.today, presets.this_week, presets.this_month].map((p) => {
            const isSelected = startDate === p.startDate && endDate === p.endDate;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p)}
                aria-pressed={isSelected}
                className="tab text-xs"
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button variant="secondary" size="sm" icon={RefreshCw} onClick={handleRetry}>
            Retry
          </Button>
        </div>
      )}

      {actionSuccess && (
        <div className="p-3.5 rounded-xl bg-good/15 border border-good/30 text-good text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{actionSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionSuccess('')}
            className="text-good hover:text-ink font-semibold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          { label: 'Records', value: summary.records },
          { label: 'Employees', value: summary.employees },
          { label: 'Total Work', value: formatSecondsToFriendly(summary.totalWork) },
          { label: 'Avg / Record', value: formatSecondsToFriendly(summary.avgWork) },
          { label: 'Active Now', value: summary.activeNow },
        ].map((c) => (
          <div key={c.label} className="card kpi-tile p-4">
            <span className="eyebrow">
              {c.label}
            </span>
            <p className="kpi-value text-2xl mt-1">{c.value}</p>
          </div>
        ))}
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        <div className="card-head border-b border-line px-5 py-4">
          <div>
            <h2 className="card-title text-base">Recorded Attendance Shifts</h2>
            <p className="card-sub text-xs mt-0.5">
              Click a row to expand per-break timestamps and correction audit entries (IST)
            </p>
          </div>
          <span className="chip text-xs">
            {rows.length} {rows.length === 1 ? 'record' : 'records'}
          </span>
        </div>

        {loading ? (
          <p className="text-sm text-muted py-12 text-center">Loading attendance...</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted py-12 text-center">
            No attendance records found for the selected filters.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line text-muted font-semibold uppercase tracking-wider text-[11px] bg-surface2/30">
                  <th className="py-3 pl-5 w-8"></th>
                  <th className="py-3 px-3">Employee</th>
                  <th className="py-3 px-3">Department</th>
                  <th className="py-3 px-3 whitespace-nowrap">Date (IST)</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 font-mono whitespace-nowrap">Clock In (IST)</th>
                  <th className="py-3 px-3 font-mono whitespace-nowrap">Clock Out (IST)</th>
                  <th className="py-3 px-3 font-mono text-right whitespace-nowrap">Break</th>
                  <th className="py-3 px-3 font-mono text-right whitespace-nowrap">Net Work</th>
                  {canCorrect && <th className="py-3 pr-5 text-right whitespace-nowrap">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-line/50 text-ink">
                {rows.map((r) => {
                  const cfg = STATUS_CFG[r.status] || { label: r.status, variant: 'neutral', pulse: false };
                  const cin = formatShiftTimestamp(r.clock_in, r.work_date);
                  const cout = formatShiftTimestamp(r.clock_out, r.work_date);
                  const isExpanded = expandedIds.has(r.id);
                  const hasOngoingBreak = r.status === 'on_break' && r.current_break_start;
                  const breakCount = r.breaksList.length + (hasOngoingBreak ? 1 : 0);
                  const preloadedCorrections = (r.corrections || []).map((c) => ({
                    ...c,
                    performedByName:
                      c.performedByName ||
                      c.performed_by_name ||
                      (c.action === 'auto_close'
                        ? 'System (Auto-close)'
                        : c.performed_by
                        ? profileMap[c.performed_by]?.full_name || 'HR / Admin'
                        : 'System (Auto-close)'),
                  }));
                  const corrState = correctionsByRow[r.id] || {
                    loading: false,
                    error: '',
                    data: preloadedCorrections,
                  };
                  const isAutoClosed = Boolean(
                    r.auto_closed ||
                      r.close_type === 'auto' ||
                      r.corrections?.some((c) => c.action === 'auto_close')
                  );
                  const isHrCorrected =
                    r.close_type === 'hr_corrected' || r.close_type === 'corrected';
                  const correctionCount = corrState.data?.length || 0;
                  const reasonTooltip = getCorrectionReasonLabel(r);
                  const isSelfRow = Boolean(user?.id && r.user_id === user.id);
                  const canCorrectRow =
                    canCorrect && (isAdminOrSuperAdmin(role) || !isSelfRow);

                  return (
                    <Fragment key={r.id}>
                      <tr
                        onClick={() => toggleExpand(r.id)}
                        className="hover:bg-surface2/30 transition-colors cursor-pointer"
                      >
                        <td className="py-3.5 pl-5 text-muted">
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4 text-accent" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </td>
                        <td className="py-3.5 px-3 min-w-[160px]">
                          <p className="font-semibold text-ink">{r.name}</p>
                          <p className="text-[10px] text-muted font-mono">
                            {r.code !== '-' ? r.code : 'No code'}
                          </p>
                        </td>
                        <td className="py-3.5 px-3 text-muted whitespace-nowrap">{r.department}</td>
                        <td className="py-3.5 px-3 text-ink font-medium whitespace-nowrap">
                          <p>{formatDateDisplay(r.work_date)}</p>
                          <p className="text-[10px] font-mono text-muted">{r.work_date}</p>
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={cfg.variant} size="sm" pulse={cfg.pulse}>
                              {cfg.label}
                            </Badge>
                            {isAutoClosed && (
                              <span title={reasonTooltip || 'Auto-closed after 14h without check-out'}>
                                <Badge variant="warn" size="sm">
                                  Auto-closed
                                </Badge>
                              </span>
                            )}
                            {isHrCorrected && (
                              <span title={reasonTooltip || 'Corrected by HR'}>
                                <Badge variant="productive" size="sm">
                                  Corrected by HR
                                </Badge>
                              </span>
                            )}
                            {correctionCount > 1 && (
                              <span className="chip !text-[10px] !py-0 !px-1.5 text-accent font-mono">
                                {correctionCount} edits
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 font-mono tabular-nums text-muted whitespace-nowrap">
                          {cin.timeStr}
                        </td>
                        <td className="py-3.5 px-3 font-mono tabular-nums text-muted whitespace-nowrap">
                          {r.clock_out ? (
                            <>
                              {cout.timeStr}
                              {cout.isNextDay && <span className="text-warn"> (+1d)</span>}
                            </>
                          ) : (
                            <span className="text-muted/60">
                              {r.status === 'working' || r.status === 'on_break'
                                ? 'In Progress'
                                : 'No check-out'}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-3 font-mono tabular-nums text-right text-warn whitespace-nowrap">
                          <span>{formatSecondsToFriendly(r.breakSeconds || 0)}</span>
                          <span className="text-[10px] text-muted ml-1.5">
                            ({breakCount})
                          </span>
                        </td>
                        <td className="py-3.5 px-3 font-mono tabular-nums text-right font-semibold text-accent whitespace-nowrap">
                          {formatSecondsToFriendly(r.netSeconds || 0)}
                        </td>
                        {canCorrect && (
                          <td className="py-3.5 pr-5 text-right whitespace-nowrap">
                            {canCorrectRow ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                icon={Edit3}
                                title={
                                  isHrCorrected
                                    ? 'Add another check-out correction (preserves prior audit history)'
                                    : 'Correct check-out time'
                                }
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setCorrectingRecord(r);
                                }}
                              >
                                {isHrCorrected ? 'Re-correct' : 'Correct check-out'}
                              </Button>
                            ) : (
                              <span
                                className="text-[11px] text-muted italic"
                                title="HR users cannot correct their own attendance"
                              >
                                Self-record
                              </span>
                            )}
                          </td>
                        )}
                      </tr>

                      {isExpanded && (
                        <tr className="bg-surface2/25">
                          <td colSpan={canCorrect ? 10 : 9} className="px-6 py-4 space-y-4">
                            {/* Shift Summary & Status Metadata */}
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-xl bg-surface2/70 border border-line text-[11px]">
                              <div>
                                <span className="eyebrow">Clock In (IST)</span>
                                <p className="font-mono text-ink mt-0.5">
                                  {formatDateTimeIST(r.clock_in) || 'Not available'}
                                </p>
                              </div>
                              <div>
                                <span className="eyebrow">Clock Out (IST)</span>
                                <p className="font-mono text-ink mt-0.5">
                                  {r.clock_out
                                    ? formatDateTimeIST(r.clock_out)
                                    : r.status === 'working' || r.status === 'on_break'
                                    ? 'In Progress'
                                    : 'No check-out recorded'}
                                </p>
                              </div>
                              <div>
                                <span className="eyebrow">Break / Net Work</span>
                                <p className="font-mono text-ink mt-0.5">
                                  <span className="text-warn">
                                    {formatSecondsToHHMMSS(r.breakSeconds || 0)}
                                  </span>{' '}
                                  /{' '}
                                  <span className="text-good font-semibold">
                                    {formatSecondsToHHMMSS(r.netSeconds || 0)}
                                  </span>
                                </p>
                              </div>
                              <div>
                                <span className="eyebrow">Close Type / Edits</span>
                                <p className="text-ink font-medium mt-0.5">
                                  {getCloseTypeLabel(r)}
                                  {correctionCount > 0 ? ` (${correctionCount} audit ${correctionCount === 1 ? 'entry' : 'entries'})` : ''}
                                </p>
                              </div>
                            </div>

                            {/* Badges & Reason Summary in Expanded Details */}
                            {(isAutoClosed || isHrCorrected) && (
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-line/50">
                                <div className="flex flex-wrap items-center gap-2">
                                  {isAutoClosed && (
                                    <span title={reasonTooltip || 'Auto-closed after 14h without check-out'}>
                                      <Badge variant="warn" size="sm">
                                        Auto-closed
                                      </Badge>
                                    </span>
                                  )}
                                  {isHrCorrected && (
                                    <span title={reasonTooltip || 'Corrected by HR'}>
                                      <Badge variant="productive" size="sm">
                                        Corrected by HR
                                      </Badge>
                                    </span>
                                  )}
                                  {reasonTooltip && (
                                    <span className="text-xs text-muted">
                                      Latest Reason: <strong className="text-ink">{reasonTooltip}</strong>
                                    </span>
                                  )}
                                </div>
                                {canCorrectRow && (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    icon={Edit3}
                                    onClick={() => setCorrectingRecord(r)}
                                  >
                                    {isHrCorrected ? 'Add New Correction' : 'Correct check-out'}
                                  </Button>
                                )}
                              </div>
                            )}

                            {/* Break Intervals */}
                            <div className="space-y-2.5">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="eyebrow flex items-center gap-1.5 text-warn">
                                  <Coffee className="w-3.5 h-3.5" />
                                  Break Intervals ({breakCount})
                                </span>
                                <span className="font-mono text-muted">
                                  Total Break: {formatSecondsToHHMMSS(r.breakSeconds || 0)}
                                </span>
                              </div>

                              {breakCount === 0 ? (
                                <p className="text-xs text-muted py-2">
                                  No break intervals recorded for this shift.
                                </p>
                              ) : (
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                  {r.breaksList.map((b, idx) => (
                                    <div
                                      key={idx}
                                      className="p-3 rounded-xl bg-surface2 border border-line flex items-center justify-between gap-3"
                                    >
                                      <div>
                                        <p className="font-semibold text-ink">
                                          Break #{b.break_number || idx + 1}
                                        </p>
                                        <p className="text-[11px] font-mono text-muted">
                                          {formatTime(b.start_time || b.start)} &rarr;{' '}
                                          {formatTime(b.end_time || b.end)}
                                        </p>
                                      </div>
                                      <div className="text-right font-mono">
                                        <span className="font-semibold text-warn">
                                          {formatSecondsToFriendly(b.duration_seconds || 0)}
                                        </span>
                                        <p className="text-[10px] text-muted">
                                          {formatSecondsToHHMMSS(b.duration_seconds || 0)}
                                        </p>
                                      </div>
                                    </div>
                                  ))}

                                  {hasOngoingBreak && (
                                    <div className="p-3 rounded-xl bg-warn/10 border border-warn/30 flex items-center justify-between gap-3">
                                      <div>
                                        <p className="font-semibold text-warn">
                                          Break #{r.breaksList.length + 1} (Ongoing)
                                        </p>
                                        <p className="text-[11px] font-mono text-muted">
                                          {formatTime(r.current_break_start)} &rarr; Active
                                        </p>
                                      </div>
                                      <div className="text-right font-mono">
                                        <Badge variant="idle" size="sm" pulse>
                                          Active
                                        </Badge>
                                        <p className="text-[10px] text-warn mt-1">
                                          {formatSecondsToFriendly(
                                            Math.max(
                                              0,
                                              Math.floor(
                                                (now.getTime() -
                                                  (parseISTDate(r.current_break_start)?.getTime() ||
                                                    now.getTime())) /
                                                  1000
                                              )
                                            )
                                          )}
                                        </p>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Audit Trail from attendance_corrections */}
                            <div className="space-y-2.5 pt-2 border-t border-line/50">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="eyebrow flex items-center gap-1.5 text-accent">
                                  <History className="w-3.5 h-3.5" />
                                  Correction &amp; Auto-Close Audit Trail
                                  {corrState.data.length > 0 && (
                                    <span className="chip !text-[10px] !py-0 !px-2 text-accent font-mono">
                                      {corrState.data.length}{' '}
                                      {corrState.data.length === 1 ? 'entry' : 'entries'}
                                    </span>
                                  )}
                                </span>
                                {corrState.error && (
                                  <button
                                    type="button"
                                    onClick={() => loadCorrectionsForRow(r.id)}
                                    className="text-accent hover:underline font-semibold cursor-pointer"
                                  >
                                    Retry
                                  </button>
                                )}
                              </div>

                              {corrState.loading ? (
                                <p className="text-xs text-muted py-1">Loading audit history...</p>
                              ) : corrState.error ? (
                                <p className="text-xs text-bad py-1">{corrState.error}</p>
                              ) : corrState.data.length === 0 ? (
                                <p className="text-xs text-muted py-1">
                                  No auto-close or HR correction audit entries for this shift.
                                </p>
                              ) : (
                                <div className="space-y-3">
                                  {corrState.data.map((c, idx) => {
                                    const entryNumber = corrState.data.length - idx;
                                    const performerName =
                                      c.performedByName ||
                                      c.performed_by_name ||
                                      (c.action === 'auto_close'
                                        ? 'System (Auto-close)'
                                        : 'Not available');
                                    const performedAtIST = formatDateTimeIST(c.created_at);
                                    const prevOutIST = c.old_clock_out
                                      ? `${formatDateTimeIST(c.old_clock_out)} IST`
                                      : 'No previous check-out';
                                    const newOutIST = c.new_clock_out
                                      ? `${formatDateTimeIST(c.new_clock_out)} IST`
                                      : 'Not available';
                                    const prevNet =
                                      c.old_total_work_seconds != null
                                        ? `${formatSecondsToFriendly(c.old_total_work_seconds)} (${formatSecondsToHHMMSS(c.old_total_work_seconds)})`
                                        : 'Not available';
                                    const newNet =
                                      c.new_total_work_seconds != null
                                        ? `${formatSecondsToFriendly(c.new_total_work_seconds)} (${formatSecondsToHHMMSS(c.new_total_work_seconds)})`
                                        : 'Not available';
                                    const prevStatusLabel = c.old_status
                                      ? STATUS_CFG[c.old_status]?.label || c.old_status
                                      : 'Not available';

                                    return (
                                      <div
                                        key={c.id}
                                        className="p-3.5 rounded-xl bg-surface2 border border-line space-y-3 text-[11px]"
                                      >
                                        {/* Audit Header: Action, Entry #, Performer, Exact IST Timestamp */}
                                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-line/50">
                                          <div className="flex items-center gap-2 flex-wrap">
                                            <Badge
                                              variant={c.action === 'auto_close' ? 'warn' : 'productive'}
                                              size="sm"
                                            >
                                              {c.action === 'auto_close' ? 'Auto-close' : 'HR Correction'}
                                            </Badge>
                                            <span className="font-mono text-[10px] text-muted">
                                              Entry #{entryNumber}
                                            </span>
                                            <span className="font-semibold text-ink">
                                              Performed by: {performerName}
                                            </span>
                                            {c.performed_by_role && (
                                              <span className="chip !text-[9px] !py-0 !px-1.5 uppercase text-muted">
                                                {c.performed_by_role}
                                              </span>
                                            )}
                                          </div>
                                          <span className="text-muted font-mono">
                                            {performedAtIST ? `${performedAtIST} IST` : 'Not available'}
                                          </span>
                                        </div>

                                        {/* Prominent Correction Reason */}
                                        <div className="p-2.5 rounded-lg bg-surface2 border border-line">
                                          <span className="eyebrow block mb-0.5">Correction Reason</span>
                                          <p className="text-xs text-ink font-medium">
                                            {c.reason || 'Not available'}
                                          </p>
                                        </div>

                                        {/* Clear Before / After Comparison Layout */}
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                                          <div className="p-2.5 rounded-lg bg-surface2/60 border border-line space-y-1">
                                            <span className="eyebrow text-muted">Before (Previous)</span>
                                            <p className="text-muted">
                                              Status:{' '}
                                              <span className="text-ink font-medium">{prevStatusLabel}</span>
                                            </p>
                                            <p className="text-muted font-mono">
                                              Check-out:{' '}
                                              <span className="text-ink">{prevOutIST}</span>
                                            </p>
                                            <p className="text-muted font-mono">
                                              Net Work:{' '}
                                              <span className="text-ink">{prevNet}</span>
                                            </p>
                                          </div>

                                          <div className="p-2.5 rounded-lg bg-good/[0.06] border border-good/25 space-y-1">
                                            <span className="eyebrow text-good">After (Corrected)</span>
                                            <p className="text-muted">
                                              Status:{' '}
                                              <span className="text-good font-semibold">Checked Out</span>
                                            </p>
                                            <p className="text-muted font-mono">
                                              Check-out:{' '}
                                              <span className="text-ink font-semibold">{newOutIST}</span>
                                            </p>
                                            <p className="text-muted font-mono">
                                              Net Work:{' '}
                                              <span className="text-good font-semibold">{newNet}</span>
                                            </p>
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {rows.length >= 1000 && (
          <p className="text-[11px] text-warn px-5 py-3 border-t border-line/40">
            Showing first 1000 records. Narrow the date range or select an employee.
          </p>
        )}
      </div>

      {/* HR / Admin Check-Out Correction Modal */}
      <CorrectCheckoutModal
        isOpen={Boolean(correctingRecord)}
        record={correctingRecord}
        onClose={() => setCorrectingRecord(null)}
        onSuccess={async (updated, message) => {
          if (message) setActionSuccess(message);
          await loadRecords();
          if (updated?.id) {
            setExpandedIds((prev) => {
              const next = new Set(prev);
              next.add(updated.id);
              return next;
            });
            await loadCorrectionsForRow(updated.id);
          }
        }}
      />
    </div>
  );
}
