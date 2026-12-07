import { useState, useEffect, useCallback } from 'react';
import { getUrlQueryParam } from '../lib/globalSearchService';
import { CalendarCheck, RefreshCw, AlertCircle } from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { RecheckinRequestsCard } from '../components/dashboard/RecheckinRequestsCard';
import { AttentionNeededCard } from '../components/dashboard/AttentionNeededCard';
import { fetchAttendanceAnalytics, fetchDepartments, formatDurationCompact } from '../lib/adminService';
import { getLocalTodayDateString, formatTime } from '../lib/attendanceService';

function getRangeDates(preset, todayStr) {
  const base = new Date(`${todayStr}T00:00:00`);
  if (preset === 'today') return { start: todayStr, end: todayStr };
  if (preset === 'week') {
    const day = base.getDay();
    const diff = (day + 6) % 7;
    const start = new Date(base);
    start.setDate(base.getDate() - diff);
    return { start: start.toISOString().slice(0, 10), end: todayStr };
  }
  const start = `${todayStr.slice(0, 8)}01`;
  return { start, end: todayStr };
}

export function AdminAttendancePage() {
  const today = getLocalTodayDateString();
  const initialDate = getUrlQueryParam('date');
  const [preset, setPreset] = useState(() => (initialDate ? 'custom' : 'week'));
  const [startDate, setStartDate] = useState(() => initialDate || getRangeDates('week', today).start);
  const [endDate, setEndDate] = useState(() => initialDate || today);
  const [department, setDepartment] = useState('all');
  const [departments, setDepartments] = useState([]);
  const [tab, setTab] = useState(() => getUrlQueryParam('tab', 'records'));
  const [filterText, setFilterText] = useState(() => getUrlQueryParam('search'));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const applyPreset = (p) => {
    setPreset(p);
    if (p !== 'custom') {
      const r = getRangeDates(p, today);
      setStartDate(r.start);
      setEndDate(r.end);
    }
  };

  const fetchAnalyticsData = useCallback(async () => {
    const [res, depts] = await Promise.all([
      fetchAttendanceAnalytics({ start_date: startDate, end_date: endDate, department }),
      fetchDepartments().catch(() => ({ data: [] })),
    ]);
    return { res, depts };
  }, [startDate, endDate, department]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { res, depts } = await fetchAnalyticsData();
      setData(res);
      setDepartments(depts?.data || []);
    } catch (err) {
      setError(err?.message || 'Failed to load attendance analytics.');
    } finally {
      setLoading(false);
    }
  }, [fetchAnalyticsData]);

  useEffect(() => {
    let cancelled = false;
    fetchAnalyticsData()
      .then(({ res, depts }) => {
        if (cancelled) return;
        setData(res);
        setDepartments(depts?.data || []);
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load attendance analytics.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [fetchAnalyticsData]);

  const s = data?.summary || {};

  return (
    <div className="space-y-5 text-ink">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <CalendarCheck className="w-6 h-6 text-accent" />
            Admin Attendance & Compliance Center
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Track daily/weekly/monthly shifts, late arrivals, early check-outs, missing check-ins, overnight shifts, and HR audit history
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {['today', 'week', 'month'].map((p) => (
            <button key={p} type="button" onClick={() => applyPreset(p)} className={`px-3 py-1.5 rounded-full border capitalize cursor-pointer ${preset === p ? 'bg-accent text-on-accent font-semibold border-accent' : 'bg-surface2 text-muted border-line'}`}>
              {p === 'week' ? 'This Week' : p === 'month' ? 'This Month' : 'Today'}
            </button>
          ))}
          <input type="date" value={startDate} onChange={(e) => { setPreset('custom'); setStartDate(e.target.value); }} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink" />
          <input type="date" value={endDate} onChange={(e) => { setPreset('custom'); setEndDate(e.target.value); }} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink" />
          <select value={department} onChange={(e) => setDepartment(e.target.value)} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink">
            <option value="all">All Departments</option>
            {departments.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
          </select>
          <Button variant="secondary" size="sm" icon={RefreshCw} onClick={loadData}>Refresh</Button>
        </div>
      </div>

      {error && <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2"><AlertCircle className="w-4 h-4" />{error}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Records', val: s.total_records ?? 0, tone: 'text-ink' },
          { label: 'Late Arrivals', val: s.late_arrivals ?? 0, tone: 'text-warn' },
          { label: 'Early Check-outs', val: s.early_checkouts ?? 0, tone: 'text-warn' },
          { label: 'Missing Check-ins', val: s.missing_checkins ?? 0, tone: 'text-bad' },
          { label: 'Overnight Shifts', val: s.overnight_shifts ?? 0, tone: 'text-info' },
          { label: 'Stale Shifts', val: s.stale_shifts ?? 0, tone: 'text-bad' },
        ].map((card) => (
          <div key={card.label} className="card p-3.5">
            <span className="text-[11px] text-muted">{card.label}</span>
            <div className={`text-2xl font-bold font-display mt-1 ${card.tone}`}>{loading ? '—' : card.val}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { key: 'records', label: 'Attendance Records' },
          { key: 'missing', label: `Missing Check-ins (${(data?.missing_checkin_list || []).length})` },
          { key: 'audit', label: `Correction Audit History (${(data?.audit_history || []).length})` },
          { key: 'recheckin', label: 'Re-check-in & Stale Requests' },
        ].map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key)} className={`px-4 py-1.5 rounded-full text-xs border cursor-pointer ${tab === t.key ? 'bg-accent text-on-accent font-semibold border-accent' : 'bg-surface2 text-muted border-line'}`}>
            {t.label}
          </button>
        ))}
        {filterText && (
          <button
            type="button"
            onClick={() => setFilterText('')}
            className="px-3 py-1 rounded-full text-xs bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25"
          >
            Filter: {filterText} ×
          </button>
        )}
      </div>

      {tab === 'records' ? (
        <div className="card p-5 overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-line text-muted uppercase text-[10px]">
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Employee</th>
                <th className="py-2.5 px-3">Shift</th>
                <th className="py-2.5 px-3">Check-In</th>
                <th className="py-2.5 px-3">Check-Out</th>
                <th className="py-2.5 px-3">Work / Break</th>
                <th className="py-2.5 px-3">Flags</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dashed divide-line">
              {(data?.records || [])
                .filter((r) => !filterText.trim() || `${r.employee_name || ''} ${r.department || ''} ${r.work_date || ''}`.toLowerCase().includes(filterText.trim().toLowerCase()))
                .map((r) => (
                <tr key={r.id} className="hover:bg-surface-hover transition-colors">
                  <td className="py-2.5 px-3 font-mono">{r.work_date}</td>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold">{r.employee_name}</div>
                    <div className="text-[11px] text-muted">{r.department}</div>
                  </td>
                  <td className="py-2.5 px-3 text-muted">{r.shift_name}</td>
                  <td className="py-2.5 px-3 font-mono">{formatTime(r.clock_in)}</td>
                  <td className="py-2.5 px-3 font-mono">{r.clock_out ? formatTime(r.clock_out) : 'Active'}</td>
                  <td className="py-2.5 px-3 font-mono">{formatDurationCompact(r.total_work_seconds)} / {formatDurationCompact(r.total_break_seconds)}</td>
                  <td className="py-2.5 px-3">
                    <div className="flex flex-wrap gap-1">
                      <Badge variant={r.status === 'working' ? 'active' : r.status === 'on_break' ? 'idle' : 'info'} size="sm">{r.status}</Badge>
                      {r.is_late && <Badge variant="warn" size="sm">Late +{r.late_minutes}m</Badge>}
                      {r.is_early_checkout && <Badge variant="warn" size="sm">Early -{r.early_checkout_minutes}m</Badge>}
                      {r.is_overnight && <Badge variant="info" size="sm">Overnight</Badge>}
                      {r.is_stale && <Badge variant="warning" size="sm">Stale</Badge>}
                    </div>
                  </td>
                </tr>
              ))}
              {(data?.records || []).length === 0 && <tr><td colSpan={7} className="py-8 text-center text-muted">No attendance records in range.</td></tr>}
            </tbody>
          </table>
        </div>
      ) : tab === 'missing' ? (
        <div className="card p-5 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2 px-3">Date</th><th className="py-2 px-3">Employee</th><th className="py-2 px-3">Department</th><th className="py-2 px-3">Scheduled Shift</th></tr></thead>
            <tbody className="divide-y divide-dashed divide-line">
              {(data?.missing_checkin_list || []).map((m, idx) => (
                <tr key={`${m.user_id}-${m.date}-${idx}`}><td className="py-2.5 px-3 font-mono">{m.date}</td><td className="py-2.5 px-3 font-semibold">{m.employee_name}</td><td className="py-2.5 px-3 text-muted">{m.department}</td><td className="py-2.5 px-3">{m.shift_name}</td></tr>
              ))}
              {(data?.missing_checkin_list || []).length === 0 && <tr><td colSpan={4} className="py-8 text-center text-muted">No missing check-ins detected for non-holiday scheduled shifts.</td></tr>}
            </tbody>
          </table>
        </div>
      ) : tab === 'audit' ? (
        <div className="card p-5 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2 px-3">Timestamp</th><th className="py-2 px-3">Employee</th><th className="py-2 px-3">Action</th><th className="py-2 px-3">Performed By</th><th className="py-2 px-3">Reason</th></tr></thead>
            <tbody className="divide-y divide-dashed divide-line">
              {(data?.audit_history || []).map((a) => (
                <tr key={a.id}><td className="py-2.5 px-3 font-mono">{a.created_at}</td><td className="py-2.5 px-3 font-semibold">{a.employee_name}</td><td className="py-2.5 px-3 capitalize">{a.action}</td><td className="py-2.5 px-3">{a.performed_by_name}</td><td className="py-2.5 px-3 text-muted">{a.reason}</td></tr>
              ))}
              {(data?.audit_history || []).length === 0 && <tr><td colSpan={5} className="py-8 text-center text-muted">No attendance corrections logged yet.</td></tr>}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <RecheckinRequestsCard />
          <AttentionNeededCard />
        </div>
      )}
    </div>
  );
}

export default AdminAttendancePage;
