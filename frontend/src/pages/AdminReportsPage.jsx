import { useState, useEffect, useCallback } from 'react';
import { FileBarChart, Download, Printer, RefreshCw, AlertCircle } from 'lucide-react';
import { Button } from '../components/common/Button';
import {
  fetchAttendanceAnalytics,
  fetchTimesheets,
  fetchProductivityReport,
  fetchOrgUsageSummary,
  fetchDepartments,
  downloadAdminCsv,
  formatDurationCompact,
} from '../lib/adminService';
import { getLocalTodayDateString } from '../lib/attendanceService';

export function AdminReportsPage() {
  const today = getLocalTodayDateString();
  const [reportType, setReportType] = useState('attendance');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [department, setDepartment] = useState('all');
  const [departments, setDepartments] = useState([]);
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchReportData = useCallback(async () => {
    const depts = await fetchDepartments().catch(() => ({ data: [] }));
    let rep;
    if (reportType === 'attendance' || reportType === 'late') {
      rep = await fetchAttendanceAnalytics({ start_date: startDate, end_date: endDate, department });
    } else if (reportType === 'timesheets') {
      rep = await fetchTimesheets({ period_type: 'daily', date: endDate, department });
    } else if (reportType === 'productivity') {
      rep = await fetchProductivityReport({ period_type: 'weekly', date: endDate, department });
    } else {
      rep = await fetchOrgUsageSummary({ start_date: startDate, end_date: endDate, department });
    }
    return { depts, rep };
  }, [reportType, startDate, endDate, department]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { depts, rep } = await fetchReportData();
      setDepartments(depts?.data || []);
      setPreview(rep);
    } catch (err) {
      setError(err?.message || 'Failed to generate report.');
    } finally {
      setLoading(false);
    }
  }, [fetchReportData]);

  useEffect(() => {
    let cancelled = false;
    fetchReportData()
      .then(({ depts, rep }) => {
        if (cancelled) return;
        setDepartments(depts?.data || []);
        setPreview(rep);
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to generate report.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [fetchReportData]);

  const handleExport = () => {
    if (reportType === 'timesheets') {
      return downloadAdminCsv(`/admin/timesheets/export?period_type=daily&date=${endDate}&department=${encodeURIComponent(department)}`, 'timesheets_report.csv');
    }
    if (reportType === 'usage') {
      return downloadAdminCsv(`/admin/usage/export?start_date=${startDate}&end_date=${endDate}&department=${encodeURIComponent(department)}`, 'org_usage_report.csv');
    }
    return downloadAdminCsv('/admin/employees/export', 'workforce_directory.csv');
  };

  return (
    <div className="space-y-5 text-ink">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <FileBarChart className="w-6 h-6 text-accent" />
            Admin Reports & Export Center
          </h1>
          <p className="text-xs text-muted mt-0.5">Generate real MySQL reports with CSV export and print-ready views</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select value={reportType} onChange={(e) => setReportType(e.target.value)} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink">
            <option value="attendance">Attendance Report</option>
            <option value="late">Late & Missing Check-in Report</option>
            <option value="timesheets">Timesheet Summary</option>
            <option value="productivity">Productivity & Department Comparison</option>
            <option value="usage">App & Website Usage Report</option>
          </select>
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink" />
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink" />
          <select value={department} onChange={(e) => setDepartment(e.target.value)} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink">
            <option value="all">All Departments</option>
            {departments.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
          </select>
          <Button variant="secondary" size="sm" icon={Download} onClick={handleExport}>Export CSV</Button>
          <Button variant="ghost" size="sm" icon={Printer} onClick={() => window.print()}>Print / PDF</Button>
          <Button variant="ghost" size="sm" icon={RefreshCw} onClick={loadReport} />
        </div>
      </div>

      {error && <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2"><AlertCircle className="w-4 h-4" />{error}</div>}

      <div className="card p-5 overflow-x-auto text-xs">
        {loading ? (
          <p className="py-10 text-center text-muted">Generating report from MySQL...</p>
        ) : (reportType === 'attendance' || reportType === 'late') ? (
          <table className="w-full text-left">
            <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2">Date</th><th className="py-2">Employee</th><th className="py-2">Status</th><th className="py-2">Late</th><th className="py-2 text-right">Work Time</th></tr></thead>
            <tbody className="divide-y divide-dashed divide-line">
              {(preview?.records || []).filter((r) => reportType === 'attendance' || r.is_late || r.is_early_checkout).map((r) => (
                <tr key={r.id}><td className="py-2 font-mono">{r.work_date}</td><td className="py-2 font-semibold">{r.employee_name}</td><td className="py-2">{r.status}</td><td className="py-2">{r.is_late ? `${r.late_minutes}m` : 'On time'}</td><td className="py-2 text-right font-mono">{formatDurationCompact(r.total_work_seconds)}</td></tr>
              ))}
            </tbody>
          </table>
        ) : reportType === 'timesheets' ? (
          <table className="w-full text-left">
            <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2">Employee</th><th className="py-2">Attendance</th><th className="py-2">Tracked Active</th><th className="py-2">Idle</th><th className="py-2">Status</th></tr></thead>
            <tbody className="divide-y divide-dashed divide-line">
              {(preview?.data || []).map((t) => (
                <tr key={t.user_id}><td className="py-2 font-semibold">{t.employee_name}</td><td className="py-2 font-mono">{formatDurationCompact(t.attendance_duration_seconds)}</td><td className="py-2 font-mono text-accent">{formatDurationCompact(t.tracked_active_seconds)}</td><td className="py-2 font-mono">{formatDurationCompact(t.idle_seconds)}</td><td className="py-2">{t.status}</td></tr>
              ))}
            </tbody>
          </table>
        ) : reportType === 'productivity' ? (
          <table className="w-full text-left">
            <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2">Employee</th><th className="py-2">Department</th><th className="py-2">Productive</th><th className="py-2">Unproductive</th><th className="py-2 text-right">Score</th></tr></thead>
            <tbody className="divide-y divide-dashed divide-line">
              {(preview?.employees || []).map((e) => (
                <tr key={e.user_id}><td className="py-2 font-semibold">{e.employee_name}</td><td className="py-2">{e.department}</td><td className="py-2 font-mono text-good">{formatDurationCompact(e.productive_seconds)}</td><td className="py-2 font-mono text-bad">{formatDurationCompact(e.unproductive_seconds)}</td><td className="py-2 text-right font-mono text-accent">{e.productivity_pct}%</td></tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left">
            <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2">App / Website</th><th className="py-2">Category</th><th className="py-2">Employees</th><th className="py-2 text-right">Duration</th></tr></thead>
            <tbody className="divide-y divide-dashed divide-line">
              {[...(preview?.applications || []), ...(preview?.websites || [])].map((row, i) => (
                <tr key={i}><td className="py-2 font-semibold">{row.app_name || row.domain}</td><td className="py-2">{row.category}</td><td className="py-2 font-mono">{row.employee_count}</td><td className="py-2 text-right font-mono">{formatDurationCompact(row.duration_seconds)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default AdminReportsPage;
