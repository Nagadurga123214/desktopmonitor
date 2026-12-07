import { useState, useEffect, useCallback } from 'react';
import { getUrlQueryParam } from '../lib/globalSearchService';
import { ClipboardCheck, Download, Plus, CheckCircle2, XCircle, RefreshCw, AlertCircle } from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { useAuth } from '../context/useAuth';
import { hasEffectivePermission } from '../lib/rbacPolicy';
import {
  fetchTimesheets,
  reviewTimesheet,
  createTimesheetAdjustment,
  reviewTimesheetAdjustment,
  fetchDepartments,
  downloadAdminCsv,
  formatDurationCompact,
} from '../lib/adminService';
import { getLocalTodayDateString } from '../lib/attendanceService';

export function AdminTimesheetsPage() {
  const { profile } = useAuth();
  const canApproveTimesheets = hasEffectivePermission(profile, 'timesheets.approve');
  const [periodType, setPeriodType] = useState('daily');
  const [targetDate, setTargetDate] = useState(() => getUrlQueryParam('date', getLocalTodayDateString()));
  const [filterText, setFilterText] = useState(() => getUrlQueryParam('search'));
  const [department, setDepartment] = useState('all');
  const [departments, setDepartments] = useState([]);
  const [data, setData] = useState({ data: [], adjustments: [], period_start: '', period_end: '' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [adjModal, setAdjModal] = useState(false);
  const [adjForm, setAdjForm] = useState({ user_id: '', work_date: getLocalTodayDateString(), adjustment_minutes: 30, adjustment_type: 'add_work', reason: '' });

  const fetchTsBundle = useCallback(async () => {
    const [ts, depts] = await Promise.all([
      fetchTimesheets({ period_type: periodType, date: targetDate, department }),
      fetchDepartments().catch(() => ({ data: [] })),
    ]);
    return { ts, depts };
  }, [periodType, targetDate, department]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { ts, depts } = await fetchTsBundle();
      setData(ts || { data: [], adjustments: [] });
      setDepartments(depts?.data || []);
    } catch (err) {
      setError(err?.message || 'Failed to load timesheets.');
    } finally {
      setLoading(false);
    }
  }, [fetchTsBundle]);

  useEffect(() => {
    let cancelled = false;
    fetchTsBundle()
      .then(({ ts, depts }) => {
        if (cancelled) return;
        setData(ts || { data: [], adjustments: [] });
        setDepartments(depts?.data || []);
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load timesheets.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [fetchTsBundle]);

  const handleReviewTimesheet = async (row, statusVal) => {
    try {
      await reviewTimesheet({
        user_id: row.user_id,
        period_type: row.period_type,
        period_start: row.period_start,
        period_end: row.period_end,
        status: statusVal,
        review_notes: `Marked ${statusVal} from Admin Timesheets`,
      });
      setNotice(`Timesheet ${statusVal} for ${row.employee_name}.`);
      loadData();
    } catch (err) {
      setError(err?.message || 'Failed to update timesheet status.');
    }
  };

  const handleCreateAdjustment = async (e) => {
    e.preventDefault();
    try {
      await createTimesheetAdjustment(adjForm);
      setAdjModal(false);
      setNotice('Manual time adjustment request submitted.');
      loadData();
    } catch (err) {
      setError(err?.message || 'Failed to submit adjustment.');
    }
  };

  const handleReviewAdjustment = async (adjId, statusVal) => {
    try {
      await reviewTimesheetAdjustment(adjId, { status: statusVal });
      setNotice(`Adjustment ${statusVal}.`);
      loadData();
    } catch (err) {
      setError(err?.message || 'Failed to review adjustment.');
    }
  };

  return (
    <div className="space-y-5 text-ink">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <ClipboardCheck className="w-6 h-6 text-accent" />
            Timesheet Management & Adjustments
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Distinguishes Attendance Duration (check-in/out) from Tracked Active Time (Desktop Agent & Extension samples)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {['daily', 'weekly', 'monthly'].map((p) => (
            <button key={p} type="button" onClick={() => setPeriodType(p)} className={`px-3 py-1.5 rounded-full border capitalize cursor-pointer ${periodType === p ? 'bg-accent text-on-accent font-semibold border-accent' : 'bg-surface2 text-muted border-line'}`}>
              {p}
            </button>
          ))}
          <input type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink" />
          <select value={department} onChange={(e) => setDepartment(e.target.value)} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink">
            <option value="all">All Departments</option>
            {departments.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
          </select>
          {canApproveTimesheets && (
            <Button variant="secondary" size="sm" icon={Plus} onClick={() => { setAdjForm({ user_id: data.data?.[0]?.user_id || '', work_date: targetDate, adjustment_minutes: 30, adjustment_type: 'add_work', reason: '' }); setAdjModal(true); }}>
              Request Adjustment
            </Button>
          )}
          <Button variant="secondary" size="sm" icon={Download} onClick={() => downloadAdminCsv(`/admin/timesheets/export?period_type=${periodType}&date=${targetDate}&department=${encodeURIComponent(department)}`, `timesheets_${periodType}.csv`)}>
            Export CSV
          </Button>
          <Button variant="ghost" size="sm" icon={RefreshCw} onClick={loadData} />
        </div>
      </div>

      {notice && <div className="p-3 rounded-xl bg-good/10 border border-good/30 text-good text-xs">{notice}</div>}
      {error && <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2"><AlertCircle className="w-4 h-4" />{error}</div>}

      <div className="card p-5 overflow-x-auto">
        <div className="flex items-center justify-between gap-2 text-xs text-muted mb-3">
          <span>Period: <span className="font-mono text-ink">{data.period_start}</span> to <span className="font-mono text-ink">{data.period_end}</span></span>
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
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-line text-muted uppercase text-[10px]">
              <th className="py-2.5 px-3">Employee</th>
              <th className="py-2.5 px-3">Attendance Duration</th>
              <th className="py-2.5 px-3">Tracked Active Time</th>
              <th className="py-2.5 px-3">Productive</th>
              <th className="py-2.5 px-3">Idle / Break</th>
              <th className="py-2.5 px-3">Status</th>
              <th className="py-2.5 px-3 text-right">Review</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-dashed divide-line">
            {loading ? (
              <tr><td colSpan={7} className="py-8 text-center text-muted">Calculating timesheets...</td></tr>
            ) : (data.data || [])
              .filter((row) => !filterText.trim() || `${row.employee_name || ''} ${row.department || ''}`.toLowerCase().includes(filterText.trim().toLowerCase()))
              .map((row) => (
              <tr key={row.user_id} className="hover:bg-surface-hover transition-colors">
                <td className="py-3 px-3">
                  <div className="font-semibold">{row.employee_name}</div>
                  <div className="text-[11px] text-muted">{row.department} • {row.shifts_count} shift(s)</div>
                </td>
                <td className="py-3 px-3 font-mono font-semibold">{formatDurationCompact(row.attendance_duration_seconds)}</td>
                <td className="py-3 px-3 font-mono text-accent">{formatDurationCompact(row.tracked_active_seconds)}</td>
                <td className="py-3 px-3 font-mono text-good">{formatDurationCompact(row.productive_seconds)}</td>
                <td className="py-3 px-3 font-mono text-muted">{formatDurationCompact(row.idle_seconds)} / {formatDurationCompact(row.break_seconds)}</td>
                <td className="py-3 px-3">
                  <Badge variant={row.status === 'approved' ? 'active' : row.status === 'rejected' ? 'warning' : 'info'} size="sm">{row.status}</Badge>
                </td>
                <td className="py-3 px-3">
                  {canApproveTimesheets ? (
                    <div className="flex justify-end gap-1.5">
                      <Button variant="secondary" size="sm" icon={CheckCircle2} onClick={() => handleReviewTimesheet(row, 'approved')}>Approve</Button>
                      <Button variant="ghost" size="sm" icon={XCircle} onClick={() => handleReviewTimesheet(row, 'rejected')}>Reject</Button>
                    </div>
                  ) : (
                    <div className="text-right text-[11px] text-muted">View only</div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Adjustments */}
      <div className="card p-5">
        <h2 className="card-title !text-base mb-3">Manual Time Adjustment Requests</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2 px-3">Date</th><th className="py-2 px-3">Employee</th><th className="py-2 px-3">Delta</th><th className="py-2 px-3">Reason</th><th className="py-2 px-3">Status</th><th className="py-2 px-3 text-right">Actions</th></tr></thead>
            <tbody className="divide-y divide-dashed divide-line">
              {(data.adjustments || []).map((a) => (
                <tr key={a.id}>
                  <td className="py-2.5 px-3 font-mono">{a.work_date}</td>
                  <td className="py-2.5 px-3 font-semibold">{a.employee_name}</td>
                  <td className="py-2.5 px-3 font-mono">{a.adjustment_minutes >= 0 ? `+${a.adjustment_minutes}m` : `${a.adjustment_minutes}m`} ({a.adjustment_type})</td>
                  <td className="py-2.5 px-3 text-muted">{a.reason}</td>
                  <td className="py-2.5 px-3"><Badge variant={a.status === 'approved' ? 'active' : a.status === 'rejected' ? 'warning' : 'warn'} size="sm">{a.status}</Badge></td>
                  <td className="py-2.5 px-3 text-right">
                    {canApproveTimesheets && a.status === 'pending' ? (
                      <div className="flex justify-end gap-1">
                        <Button variant="secondary" size="sm" onClick={() => handleReviewAdjustment(a.id, 'approved')}>Approve</Button>
                        <Button variant="ghost" size="sm" onClick={() => handleReviewAdjustment(a.id, 'rejected')}>Reject</Button>
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
              {(data.adjustments || []).length === 0 && <tr><td colSpan={6} className="py-6 text-center text-muted">No adjustment requests in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <Modal isOpen={adjModal} onClose={() => setAdjModal(false)} title="Create Manual Time Adjustment" maxWidth="max-w-md">
        <form onSubmit={handleCreateAdjustment} className="space-y-3 text-xs">
          <select required value={adjForm.user_id} onChange={(e) => setAdjForm({ ...adjForm, user_id: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
            {(data.data || []).map((u) => <option key={u.user_id} value={u.user_id}>{u.employee_name}</option>)}
          </select>
          <input required type="date" value={adjForm.work_date} onChange={(e) => setAdjForm({ ...adjForm, work_date: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <div className="grid grid-cols-2 gap-2">
            <input required type="number" min={-720} max={720} value={adjForm.adjustment_minutes} onChange={(e) => setAdjForm({ ...adjForm, adjustment_minutes: Number(e.target.value) })} className="bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" placeholder="Minutes (+/-)" />
            <select value={adjForm.adjustment_type} onChange={(e) => setAdjForm({ ...adjForm, adjustment_type: e.target.value })} className="bg-surface2 border border-line rounded-lg px-3 py-2 text-ink">
              <option value="add_work">Add Work Time</option>
              <option value="deduct_idle">Deduct Idle</option>
              <option value="break_fix">Break Fix</option>
              <option value="other">Other</option>
            </select>
          </div>
          <textarea required rows={3} placeholder="Audit reason *" value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setAdjModal(false)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm">Submit Request</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default AdminTimesheetsPage;
