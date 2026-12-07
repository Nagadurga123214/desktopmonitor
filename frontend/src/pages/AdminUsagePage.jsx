import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { getUrlQueryParam } from '../lib/globalSearchService';
import { Globe, Monitor, Download, RefreshCw, AlertCircle, ArrowRight } from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { fetchOrgUsageSummary, fetchDepartments, downloadAdminCsv, formatDurationCompact } from '../lib/adminService';
import { getLocalTodayDateString, formatTime } from '../lib/attendanceService';

export function AdminUsagePage() {
  const today = getLocalTodayDateString();
  const initialDate = getUrlQueryParam('date', today);
  const [startDate, setStartDate] = useState(initialDate);
  const [endDate, setEndDate] = useState(initialDate);
  const [filterText] = useState(() => getUrlQueryParam('search'));
  const [department, setDepartment] = useState('all');
  const [departments, setDepartments] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchUsageBundle = useCallback(async () => {
    const [res, depts] = await Promise.all([
      fetchOrgUsageSummary({ start_date: startDate, end_date: endDate, department }),
      fetchDepartments().catch(() => ({ data: [] })),
    ]);
    return { res, depts };
  }, [startDate, endDate, department]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { res, depts } = await fetchUsageBundle();
      setData(res);
      setDepartments(depts?.data || []);
    } catch (err) {
      setError(err?.message || 'Failed to load application & website usage.');
    } finally {
      setLoading(false);
    }
  }, [fetchUsageBundle]);

  useEffect(() => {
    let cancelled = false;
    fetchUsageBundle()
      .then(({ res, depts }) => {
        if (cancelled) return;
        setData(res);
        setDepartments(depts?.data || []);
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load application & website usage.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [fetchUsageBundle]);

  const s = data?.summary || {};

  return (
    <div className="space-y-5 text-ink">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <Globe className="w-6 h-6 text-accent" />
            Organization App & Website Usage Reports
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Aggregated Desktop Agent & Chrome Extension usage across employees, departments, and custom date ranges
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink" />
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink" />
          <select value={department} onChange={(e) => setDepartment(e.target.value)} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink">
            <option value="all">All Departments</option>
            {departments.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
          </select>
          <Button variant="secondary" size="sm" icon={Download} onClick={() => downloadAdminCsv(`/admin/usage/export?start_date=${startDate}&end_date=${endDate}&department=${encodeURIComponent(department)}`, 'org_usage_report.csv')}>
            Export CSV
          </Button>
          <Link to="/app-usage">
            <Button variant="ghost" size="sm" icon={ArrowRight} iconPosition="right">Per-Employee Drilldown</Button>
          </Link>
          <Button variant="ghost" size="sm" icon={RefreshCw} onClick={loadData} />
        </div>
      </div>

      {error && <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2"><AlertCircle className="w-4 h-4" />{error}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="card p-4"><span className="text-xs text-muted">Total Tracked</span><div className="text-xl font-bold mt-1">{formatDurationCompact(s.total_seconds)}</div></div>
        <div className="card p-4"><span className="text-xs text-muted">Productive</span><div className="text-xl font-bold text-good mt-1">{formatDurationCompact(s.productive_seconds)}</div></div>
        <div className="card p-4"><span className="text-xs text-muted">Neutral</span><div className="text-xl font-bold text-info mt-1">{formatDurationCompact(s.neutral_seconds)}</div></div>
        <div className="card p-4"><span className="text-xs text-muted">Unproductive</span><div className="text-xl font-bold text-bad mt-1">{formatDurationCompact(s.unproductive_seconds)}</div></div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <div className="card p-5 overflow-x-auto">
          <h2 className="card-title !text-base mb-3 flex items-center gap-2"><Monitor className="w-4 h-4 text-accent" />Application Usage Report</h2>
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2 px-2">Application</th><th className="py-2 px-2">Category</th><th className="py-2 px-2">Employees</th><th className="py-2 px-2">First / Last Used</th><th className="py-2 px-2 text-right">Duration</th></tr></thead>
            <tbody className="divide-y divide-dashed divide-line">
              {loading ? <tr><td colSpan={5} className="py-6 text-center text-muted">Loading...</td></tr> : (data?.applications || [])
                .filter((a) => !filterText.trim() || (a.app_name || '').toLowerCase().includes(filterText.trim().toLowerCase()))
                .map((a) => (
                <tr key={a.app_name}>
                  <td className="py-2.5 px-2 font-semibold">{a.app_name}</td>
                  <td className="py-2.5 px-2"><Badge variant={a.category === 'productive' ? 'active' : a.category === 'unproductive' ? 'warning' : 'neutral'} size="sm">{a.category}</Badge></td>
                  <td className="py-2.5 px-2 font-mono">{a.employee_count}</td>
                  <td className="py-2.5 px-2 text-[11px] text-muted">{formatTime(a.first_used_at)} - {formatTime(a.last_used_at)}</td>
                  <td className="py-2.5 px-2 text-right font-mono text-accent">{formatDurationCompact(a.duration_seconds)}</td>
                </tr>
              ))}
              {!loading && (data?.applications || []).length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted">No application samples recorded.</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="card p-5 overflow-x-auto">
          <h2 className="card-title !text-base mb-3 flex items-center gap-2"><Globe className="w-4 h-4 text-accent" />Website Usage Report</h2>
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2 px-2">Domain</th><th className="py-2 px-2">Category</th><th className="py-2 px-2">Employees</th><th className="py-2 px-2">First / Last Used</th><th className="py-2 px-2 text-right">Duration</th></tr></thead>
            <tbody className="divide-y divide-dashed divide-line">
              {loading ? <tr><td colSpan={5} className="py-6 text-center text-muted">Loading...</td></tr> : (data?.websites || [])
                .filter((w) => !filterText.trim() || (w.domain || '').toLowerCase().includes(filterText.trim().toLowerCase()))
                .map((w) => (
                <tr key={w.domain}>
                  <td className="py-2.5 px-2 font-semibold">{w.domain}</td>
                  <td className="py-2.5 px-2"><Badge variant={w.category === 'productive' ? 'active' : w.category === 'unproductive' ? 'warning' : 'neutral'} size="sm">{w.category}</Badge></td>
                  <td className="py-2.5 px-2 font-mono">{w.employee_count}</td>
                  <td className="py-2.5 px-2 text-[11px] text-muted">{formatTime(w.first_used_at)} - {formatTime(w.last_used_at)}</td>
                  <td className="py-2.5 px-2 text-right font-mono text-accent">{formatDurationCompact(w.duration_seconds)}</td>
                </tr>
              ))}
              {!loading && (data?.websites || []).length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted">No website domain samples recorded.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default AdminUsagePage;
