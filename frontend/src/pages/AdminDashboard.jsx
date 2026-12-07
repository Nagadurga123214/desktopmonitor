import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  UserCheck,
  UserX,
  Clock,
  Coffee,
  TrendingUp,
  Laptop,
  RefreshCw,
  SlidersHorizontal,
  ArrowRight,
  AlertCircle,
  Check,
  Building2,
  Globe,
  Monitor,
  Settings,
} from 'lucide-react';
import { Button } from '../components/common/Button';
import { Modal } from '../components/common/Modal';
import { ShiftControlCard } from '../components/attendance/ShiftControlCard';
import { AttentionNeededCard } from '../components/dashboard/AttentionNeededCard';
import {
  fetchAdminOverview,
  fetchDashboardPreferences,
  saveDashboardPreferences,
  formatDurationCompact,
} from '../lib/adminService';
import { getLocalTodayDateString } from '../lib/attendanceService';

const DEFAULT_PREFS = {
  density: 'cozy',
  auto_refresh_seconds: 60,
  default_date_range: 'today',
  widgets: {
    kpis: true,
    shift_control: true,
    attention_needed: true,
    attendance_trends: true,
    department_breakdown: true,
    app_web_overview: true,
    agent_health: true,
  },
};

const WIDGET_LABELS = [
  { key: 'kpis', label: 'Organization KPI Summary Strip' },
  { key: 'attendance_trends', label: 'Weekly & Monthly Attendance Trends' },
  { key: 'department_breakdown', label: 'Departmental Headcount & Hours' },
  { key: 'app_web_overview', label: 'Top Applications & Websites' },
  { key: 'agent_health', label: 'Monitoring Agent Online/Offline Status' },
  { key: 'attention_needed', label: 'Stale Shifts & Attention Needed' },
  { key: 'shift_control', label: 'Personal Shift Control Card' },
];

export function AdminDashboard() {
  const [selectedDate, setSelectedDate] = useState(getLocalTodayDateString());
  const [trendMode, setTrendMode] = useState('weekly');
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [draftPrefs, setDraftPrefs] = useState(DEFAULT_PREFS);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsSavedMsg, setPrefsSavedMsg] = useState('');

  const fetchBundle = useCallback(async () => {
    const [ov, prefRes] = await Promise.all([
      fetchAdminOverview(selectedDate),
      fetchDashboardPreferences().catch(() => DEFAULT_PREFS),
    ]);
    return { ov, prefRes };
  }, [selectedDate]);

  const loadAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const { ov, prefRes } = await fetchBundle();
      setOverview(ov);
      if (prefRes) {
        setPrefs({
          ...DEFAULT_PREFS,
          ...prefRes,
          widgets: { ...DEFAULT_PREFS.widgets, ...(prefRes.widgets || {}) },
        });
      }
    } catch (err) {
      setError(err?.message || 'Failed to load Admin overview from MySQL.');
    } finally {
      setLoading(false);
    }
  }, [fetchBundle]);

  useEffect(() => {
    let cancelled = false;
    fetchBundle()
      .then(({ ov, prefRes }) => {
        if (cancelled) return;
        setOverview(ov);
        if (prefRes) {
          setPrefs({
            ...DEFAULT_PREFS,
            ...prefRes,
            widgets: { ...DEFAULT_PREFS.widgets, ...(prefRes.widgets || {}) },
          });
        }
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load Admin overview from MySQL.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [fetchBundle]);

  useEffect(() => {
    const intervalSec = Number(prefs.auto_refresh_seconds || 0);
    if (!intervalSec || intervalSec < 15) return undefined;
    const timer = setInterval(() => {
      loadAll(true);
    }, intervalSec * 1000);
    return () => clearInterval(timer);
  }, [prefs.auto_refresh_seconds, loadAll]);

  const kpis = overview?.kpis || {};
  const trendSeries = useMemo(() => {
    if (!overview) return [];
    return trendMode === 'monthly'
      ? overview.monthly_attendance_trend || []
      : overview.weekly_attendance_trend || [];
  }, [overview, trendMode]);

  const maxTrendCheckedIn = useMemo(() => {
    return Math.max(1, ...trendSeries.map((d) => Number(d.checked_in_count || 0)));
  }, [trendSeries]);

  const openCustomize = () => {
    setDraftPrefs({
      ...prefs,
      widgets: { ...prefs.widgets },
    });
    setPrefsSavedMsg('');
    setCustomizeOpen(true);
  };

  const handleSavePrefs = async () => {
    setSavingPrefs(true);
    try {
      const saved = await saveDashboardPreferences(draftPrefs);
      setPrefs(saved);
      setPrefsSavedMsg('Dashboard layout preferences saved.');
      setTimeout(() => setCustomizeOpen(false), 600);
    } catch (err) {
      setPrefsSavedMsg(err?.message || 'Failed to save preferences.');
    } finally {
      setSavingPrefs(false);
    }
  };

  const isCompact = prefs.density === 'compact';
  const w = prefs.widgets || DEFAULT_PREFS.widgets;

  return (
    <div className={isCompact ? 'space-y-4 text-ink' : 'space-y-6 text-ink'}>
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="page-heading">
            Admin Organization Overview
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Live MySQL telemetry, workforce attendance, productivity, and agent health for {selectedDate} (IST)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="bg-surface2 border border-line rounded-full px-3 py-1.5 text-xs text-ink"
            aria-label="Overview Date"
          />
          <Button variant="secondary" size="sm" icon={SlidersHorizontal} onClick={openCustomize}>
            Customize Dashboard
          </Button>
          <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => loadAll(false)} disabled={loading}>
            Refresh
          </Button>
          <Link to="/settings">
            <Button variant="primary" size="sm" icon={Settings}>
              Settings
            </Button>
          </Link>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Primary KPI Grid */}
      {w.kpis !== false && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3.5">
          <div className="card p-4">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Total Employees</span>
              <Users className="w-4 h-4 text-accent" />
            </div>
            <div className="text-2xl font-bold font-display mt-2">{loading ? '—' : kpis.total_employees ?? 0}</div>
            <div className="text-[11px] text-muted mt-1">
              {kpis.active_employees ?? 0} Active • {kpis.inactive_employees ?? 0} Inactive
            </div>
          </div>

          <div className="card p-4">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Currently Working</span>
              <UserCheck className="w-4 h-4 text-good" />
            </div>
            <div className="text-2xl font-bold font-display text-good mt-2">{loading ? '—' : kpis.currently_working ?? 0}</div>
            <div className="text-[11px] text-muted mt-1">
              {kpis.on_break ?? 0} On Break • {kpis.checked_out ?? 0} Checked Out
            </div>
          </div>

          <div className="card p-4">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Not Checked In</span>
              <UserX className="w-4 h-4 text-warn" />
            </div>
            <div className="text-2xl font-bold font-display text-warn mt-2">{loading ? '—' : kpis.not_checked_in ?? 0}</div>
            <div className="text-[11px] text-muted mt-1">
              {kpis.pending_approvals ?? 0} Pending Approvals
            </div>
          </div>

          <div className="card p-4">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Work Hours Today</span>
              <Clock className="w-4 h-4 text-info" />
            </div>
            <div className="text-2xl font-bold font-display mt-2">
              {loading ? '—' : formatDurationCompact(kpis.total_working_seconds_today)}
            </div>
            <div className="text-[11px] text-muted mt-1">
              Active Tracked: {formatDurationCompact(kpis.total_active_seconds_today)}
            </div>
          </div>

          <div className="card p-4">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Idle Time Today</span>
              <Coffee className="w-4 h-4 text-warn" />
            </div>
            <div className="text-2xl font-bold font-display mt-2">
              {loading ? '—' : formatDurationCompact(kpis.total_idle_seconds_today)}
            </div>
            <div className="text-[11px] text-muted mt-1">
              {kpis.suspended_employees ?? 0} Suspended Accounts
            </div>
          </div>

          <div className="card p-4">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Avg Productivity</span>
              <TrendingUp className="w-4 h-4 text-accent" />
            </div>
            <div className="text-2xl font-bold font-display text-accent mt-2">
              {loading ? '—' : `${kpis.average_productivity_pct ?? 0}%`}
            </div>
            <div className="text-[11px] text-muted mt-1">
              Agents: {kpis.agents_online ?? 0} Online / {kpis.agents_offline ?? 0} Offline
            </div>
          </div>
        </div>
      )}

      {/* Attendance Trends + Agent Status */}
      {(w.attendance_trends !== false || w.agent_health !== false) && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
          {w.attendance_trends !== false && (
            <div className="card p-5 xl:col-span-2">
              <div className="card-head">
                <div>
                  <h2 className="card-title !text-base">Attendance & Productivity Trends</h2>
                  <p className="card-sub">
                    Checked-in employees and productivity % derived from MySQL attendance & app usage
                  </p>
                </div>
                <div className="flex items-center gap-1 p-1 rounded-full bg-surface2 border border-line text-xs">
                  <button
                    type="button"
                    onClick={() => setTrendMode('weekly')}
                    className={`px-3 py-1 rounded-full transition-colors cursor-pointer ${
                      trendMode === 'weekly' ? 'bg-accent text-on-accent font-semibold' : 'text-muted hover:text-ink'
                    }`}
                  >
                    7 Days
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrendMode('monthly')}
                    className={`px-3 py-1 rounded-full transition-colors cursor-pointer ${
                      trendMode === 'monthly' ? 'bg-accent text-on-accent font-semibold' : 'text-muted hover:text-ink'
                    }`}
                  >
                    30 Days
                  </button>
                </div>
              </div>

              {trendSeries.length === 0 ? (
                <p className="text-xs text-muted py-10 text-center">No trend records available.</p>
              ) : (
                <div className="mt-4 space-y-3">
                  <div className="flex items-end gap-1.5 h-44 pt-4 border-b border-line pb-2 overflow-x-auto">
                    {trendSeries.map((pt) => {
                      const heightPct = Math.round(((pt.checked_in_count || 0) / maxTrendCheckedIn) * 100);
                      return (
                        <div key={pt.date} className="flex-1 min-w-[22px] flex flex-col items-center gap-1 group">
                          <div className="text-[10px] text-muted opacity-0 group-hover:opacity-100 transition-opacity font-mono">
                            {pt.checked_in_count} ({pt.productivity_pct}%)
                          </div>
                          <div className="w-full max-w-[28px] h-28 flex items-end bg-surface2/50 rounded-t-md overflow-hidden">
                            <div
                              className="w-full bg-accent/80 hover:bg-accent transition-all rounded-t-md"
                              style={{ height: `${Math.max(4, heightPct)}%` }}
                              title={`${pt.date}: ${pt.checked_in_count} checked in, ${formatDurationCompact(pt.total_work_seconds)} work, ${pt.productivity_pct}% productivity`}
                            />
                          </div>
                          <span className="text-[9px] text-muted font-mono truncate max-w-full">
                            {pt.date.slice(5)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap items-center justify-between text-[11px] text-muted">
                    <span>Showing {trendSeries.length} IST calendar days ending {selectedDate}</span>
                    <Link to="/admin/attendance" className="text-accent hover:underline inline-flex items-center gap-1">
                      Open Attendance Analytics <ArrowRight className="w-3 h-3" />
                    </Link>
                  </div>
                </div>
              )}
            </div>
          )}

          {w.agent_health !== false && (
            <div className="card p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h2 className="card-title !text-base flex items-center gap-2">
                    <Laptop className="w-4 h-4 text-accent" />
                    Monitoring Agent Status
                  </h2>
                  <Link to="/admin/devices" className="text-xs text-accent hover:underline">
                    Manage Devices
                  </Link>
                </div>
                <div className="space-y-3 text-xs">
                  <div className="p-3 rounded-xl bg-surface2/60 border border-line flex items-center justify-between">
                    <span className="text-muted">Agents Online (Last 10m)</span>
                    <span className="font-bold text-good font-mono">{kpis.agents_online ?? 0}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-surface2/60 border border-line flex items-center justify-between">
                    <span className="text-muted">Agents Offline</span>
                    <span className="font-bold text-warn font-mono">{kpis.agents_offline ?? 0}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-surface2/60 border border-line flex items-center justify-between">
                    <span className="text-muted">Registered Device Heartbeats</span>
                    <span className="font-bold text-ink font-mono">{kpis.registered_devices ?? 0}</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-3 border-t border-line text-xs">
                <Link to="/admin/idle-alerts" className="p-2.5 rounded-xl bg-surface2 hover:bg-surface-hover border border-line flex items-center justify-between transition-colors">
                  <span>Idle & Alerts</span>
                  <ArrowRight className="w-3.5 h-3.5 text-accent" />
                </Link>
                <Link to="/screenshots" className="p-2.5 rounded-xl bg-surface2 hover:bg-surface-hover border border-line flex items-center justify-between transition-colors">
                  <span>Screenshots</span>
                  <ArrowRight className="w-3.5 h-3.5 text-accent" />
                </Link>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Departmental Breakdown */}
      {w.department_breakdown !== false && (
        <div className="card p-5">
          <div className="card-head">
            <div>
              <h2 className="card-title !text-base flex items-center gap-2">
                <Building2 className="w-4 h-4 text-accent" />
                Department-Wise Attendance & Headcount
              </h2>
              <p className="card-sub">Live status distribution across organization departments</p>
            </div>
            <Link to="/admin/organization">
              <Button variant="secondary" size="sm">Manage Departments & Teams</Button>
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-line text-muted uppercase text-[10px] tracking-wider bg-surface2/40">
                  <th className="py-2.5 px-3">Department</th>
                  <th className="py-2.5 px-3">Employees</th>
                  <th className="py-2.5 px-3">Working</th>
                  <th className="py-2.5 px-3">On Break</th>
                  <th className="py-2.5 px-3">Checked Out</th>
                  <th className="py-2.5 px-3">Not Checked In</th>
                  <th className="py-2.5 px-3 text-right">Work Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-dashed divide-line">
                {(overview?.department_breakdown || []).map((dept) => (
                  <tr key={dept.department} className="hover:bg-surface-hover transition-colors">
                    <td className="py-2.5 px-3 font-semibold text-ink">{dept.department}</td>
                    <td className="py-2.5 px-3 font-mono">{dept.total_employees}</td>
                    <td className="py-2.5 px-3 text-good font-mono">{dept.working}</td>
                    <td className="py-2.5 px-3 text-info font-mono">{dept.on_break}</td>
                    <td className="py-2.5 px-3 text-muted font-mono">{dept.checked_out}</td>
                    <td className="py-2.5 px-3 text-warn font-mono">{dept.not_checked_in}</td>
                    <td className="py-2.5 px-3 text-right font-mono">{formatDurationCompact(dept.total_work_seconds)}</td>
                  </tr>
                ))}
                {(overview?.department_breakdown || []).length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-muted">No department data found.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Application & Website Overview */}
      {w.app_web_overview !== false && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="card p-5">
            <div className="card-head">
              <div>
                <h2 className="card-title !text-base flex items-center gap-2">
                  <Monitor className="w-4 h-4 text-accent" />
                  Application Usage Overview
                </h2>
                <p className="card-sub">Most active desktop applications on {selectedDate}</p>
              </div>
              <Link to="/admin/usage" className="text-xs text-accent hover:underline">Full Report</Link>
            </div>
            <div className="space-y-2.5">
              {(overview?.top_apps_today || []).map((a) => (
                <div key={a.app_name} className="p-3 rounded-xl bg-surface2/50 border border-line flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-ink">{a.app_name}</p>
                    <p className="text-[11px] text-muted">{a.employee_count} employee(s) • {a.samples} samples • {a.category}</p>
                  </div>
                  <span className="font-mono font-semibold text-accent">{formatDurationCompact(a.duration_seconds)}</span>
                </div>
              ))}
              {(overview?.top_apps_today || []).length === 0 && (
                <p className="text-xs text-muted py-6 text-center">No app usage samples logged for {selectedDate}.</p>
              )}
            </div>
          </div>

          <div className="card p-5">
            <div className="card-head">
              <div>
                <h2 className="card-title !text-base flex items-center gap-2">
                  <Globe className="w-4 h-4 text-accent" />
                  Website Usage Overview
                </h2>
                <p className="card-sub">Most visited domains tracked cleanly without URL paths</p>
              </div>
              <Link to="/admin/usage" className="text-xs text-accent hover:underline">Full Report</Link>
            </div>
            <div className="space-y-2.5">
              {(overview?.top_websites_today || []).map((site) => (
                <div key={site.domain} className="p-3 rounded-xl bg-surface2/50 border border-line flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-ink">{site.domain}</p>
                    <p className="text-[11px] text-muted">{site.employee_count} employee(s) • {site.samples} visits • {site.category}</p>
                  </div>
                  <span className="font-mono font-semibold text-accent">{formatDurationCompact(site.duration_seconds)}</span>
                </div>
              ))}
              {(overview?.top_websites_today || []).length === 0 && (
                <p className="text-xs text-muted py-6 text-center">No website domain samples logged for {selectedDate}.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Personal Shift Control & Stale Shift Attention Card */}
      {(w.shift_control !== false || w.attention_needed !== false) && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {w.attention_needed !== false && <AttentionNeededCard />}
          {w.shift_control !== false && <ShiftControlCard />}
        </div>
      )}

      {/* Personal Dashboard Customization Modal */}
      <Modal
        isOpen={customizeOpen}
        onClose={() => !savingPrefs && setCustomizeOpen(false)}
        title="Customize Personal Dashboard"
        subtitle="Configure your visible widgets, layout density, and live auto-refresh rate"
        maxWidth="max-w-md"
      >
        <div className="space-y-4 text-xs">
          <div className="space-y-2">
            <label className="font-semibold text-ink block">Visible Modules</label>
            <div className="space-y-2">
              {WIDGET_LABELS.map((item) => (
                <label key={item.key} className="flex items-center justify-between p-2.5 rounded-xl bg-surface2/60 border border-line cursor-pointer">
                  <span>{item.label}</span>
                  <input
                    type="checkbox"
                    checked={draftPrefs.widgets?.[item.key] !== false}
                    onChange={(e) =>
                      setDraftPrefs((prev) => ({
                        ...prev,
                        widgets: { ...(prev.widgets || {}), [item.key]: e.target.checked },
                      }))
                    }
                    className="accent-accent"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold text-ink block mb-1">Layout Density</label>
              <select
                value={draftPrefs.density}
                onChange={(e) => setDraftPrefs((prev) => ({ ...prev, density: e.target.value }))}
                className="w-full bg-surface2 border border-line rounded-lg px-2.5 py-2 text-ink"
              >
                <option value="cozy">Cozy (Spacious)</option>
                <option value="compact">Compact</option>
              </select>
            </div>
            <div>
              <label className="font-semibold text-ink block mb-1">Auto Refresh</label>
              <select
                value={draftPrefs.auto_refresh_seconds}
                onChange={(e) => setDraftPrefs((prev) => ({ ...prev, auto_refresh_seconds: Number(e.target.value) }))}
                className="w-full bg-surface2 border border-line rounded-lg px-2.5 py-2 text-ink"
              >
                <option value={0}>Manual Only</option>
                <option value={30}>Every 30 seconds</option>
                <option value={60}>Every 60 seconds</option>
                <option value={120}>Every 2 minutes</option>
              </select>
            </div>
          </div>

          {prefsSavedMsg && (
            <div className="p-2.5 rounded-lg bg-good/10 border border-good/30 text-good flex items-center gap-2">
              <Check className="w-4 h-4" />
              <span>{prefsSavedMsg}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-line">
            <Button variant="secondary" size="sm" onClick={() => setCustomizeOpen(false)} disabled={savingPrefs}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={handleSavePrefs} disabled={savingPrefs}>
              {savingPrefs ? 'Saving...' : 'Save Preferences'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default AdminDashboard;
