import { useState, useEffect, useCallback, useMemo } from 'react';
import { getUrlQueryParam } from '../lib/globalSearchService';
import {
  Globe,
  AppWindow,
  Clock,
  RefreshCw,
  AlertCircle,
  BarChart3,
  List,
  Layers,
  CheckCircle2,
  PauseCircle,
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { ROLES, normalizeRole } from '../lib/roleUtils';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import {
  getISTDateInputValue,
  fetchVisibleUsageEmployees,
  fetchAppTrackingSetting,
  fetchAppUsageForEmployeeDate,
  aggregateAppUsage,
  formatDurationHuman,
  formatTimeIST,
} from '../lib/appUsageService';

export function AppWebUsagePage() {
  const { user, profile } = useAuth();
  const role = normalizeRole(profile?.role);
  const isEmployeeOnly = role === ROLES.EMPLOYEE;

  const [employees, setEmployees] = useState([]);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState(() => getUrlQueryParam('employee_id'));
  const [selectedDate, setSelectedDate] = useState(() => getUrlQueryParam('date', getISTDateInputValue()));
  const [trackingEnabled, setTrackingEnabled] = useState(true);

  const [rows, setRows] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [usageSummary, setUsageSummary] = useState(null);
  const [loadingEmployees, setLoadingEmployees] = useState(true);
  const [loadingUsage, setLoadingUsage] = useState(false);
  const [error, setError] = useState('');
  const [activeTableTab, setActiveTableTab] = useState('apps'); // 'apps' | 'websites' | 'timeline'

  const loadHeaderContext = useCallback(async () => {
    setLoadingEmployees(true);
    setError('');
    try {
      const [empRes, settingRes] = await Promise.all([
        fetchVisibleUsageEmployees(user, profile),
        fetchAppTrackingSetting(),
      ]);

      if (empRes.error) {
        setError(empRes.error.message || 'Failed to load visible employees.');
      } else {
        setEmployees(empRes.data);
        setSelectedEmployeeId((prev) => {
          if (prev && empRes.data.some((e) => e.id === prev)) return prev;
          return empRes.data[0]?.id || '';
        });
      }

      if (!settingRes.error) {
        setTrackingEnabled(settingRes.enabled);
      }
    } catch (err) {
      setError(err?.message || 'Unexpected error initializing App & Web Usage.');
    } finally {
      setLoadingEmployees(false);
    }
  }, [user, profile]);

  const loadUsageData = useCallback(async (employeeId, dateStr) => {
    if (!employeeId || !dateStr) {
      setRows([]);
      setTotalCount(0);
      setUsageSummary(null);
      return;
    }

    setLoadingUsage(true);
    setError('');
    try {
      const {
        data,
        totalCount: nextTotal,
        summary: nextSummary,
        error: usageErr,
      } = await fetchAppUsageForEmployeeDate(employeeId, dateStr);
      if (usageErr) {
        setError(usageErr.message || 'Failed to load app and website usage records.');
        setRows([]);
        setTotalCount(0);
        setUsageSummary(null);
      } else {
        setRows(data);
        setTotalCount(nextTotal ?? data.length);
        setUsageSummary(nextSummary || null);
        if (typeof nextSummary?.app_tracking_enabled === 'boolean') {
          setTrackingEnabled(nextSummary.app_tracking_enabled);
        }
      }
    } catch (err) {
      setError(err?.message || 'Unexpected error loading app and website usage.');
      setRows([]);
      setTotalCount(0);
      setUsageSummary(null);
    } finally {
      setLoadingUsage(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const [empRes, settingRes] = await Promise.all([
          fetchVisibleUsageEmployees(user, profile),
          fetchAppTrackingSetting(),
        ]);
        if (cancelled) return;
        if (empRes.error) {
          setError(empRes.error.message || 'Failed to load visible employees.');
        } else {
          setEmployees(empRes.data);
          setSelectedEmployeeId((prev) => {
            if (prev && empRes.data.some((e) => e.id === prev)) return prev;
            return empRes.data[0]?.id || '';
          });
        }
        if (!settingRes.error) {
          setTrackingEnabled(settingRes.enabled);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'Unexpected error initializing App & Web Usage.');
        }
      } finally {
        if (!cancelled) setLoadingEmployees(false);
      }
    }

    init();
    return () => {
      cancelled = true;
    };
  }, [user, profile]);

  useEffect(() => {
    if (!selectedEmployeeId) return;
    let cancelled = false;

    async function load(silent = false) {
      if (!silent) {
        setLoadingUsage(true);
      }
      setError('');
      try {
        const {
          data,
          totalCount: nextTotal,
          summary: nextSummary,
          error: usageErr,
        } = await fetchAppUsageForEmployeeDate(
          selectedEmployeeId,
          selectedDate
        );
        if (cancelled) return;
        if (usageErr) {
          setError(usageErr.message || 'Failed to load app and website usage records.');
          setRows([]);
          setTotalCount(0);
          setUsageSummary(null);
        } else {
          setRows(data);
          setTotalCount(nextTotal ?? data.length);
          setUsageSummary(nextSummary || null);
          if (typeof nextSummary?.app_tracking_enabled === 'boolean') {
            setTrackingEnabled(nextSummary.app_tracking_enabled);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'Unexpected error loading app and website usage.');
          setRows([]);
          setTotalCount(0);
          setUsageSummary(null);
        }
      } finally {
        if (!cancelled && !silent) setLoadingUsage(false);
      }
    }

    load(false);

    const isViewingToday = selectedDate === getISTDateInputValue();
    const timer = isViewingToday
      ? setInterval(() => {
          if (!cancelled && (typeof document === 'undefined' || !document.hidden)) {
            load(true);
          }
        }, 30000)
      : null;

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [selectedEmployeeId, selectedDate]);

  const aggregated = useMemo(() => aggregateAppUsage(rows), [rows]);
  const useBackendTotals = Boolean(usageSummary && totalCount > rows.length);
  const totalSeconds = useBackendTotals ? usageSummary.total_seconds : aggregated.totalSeconds;
  const totalWebSeconds = useBackendTotals ? usageSummary.web_seconds : aggregated.totalWebSeconds;
  const productiveSeconds = useBackendTotals ? usageSummary.productive_seconds : aggregated.productiveSeconds;
  const unproductiveSeconds = useBackendTotals ? usageSummary.unproductive_seconds : aggregated.unproductiveSeconds;
  const neutralSeconds = useBackendTotals ? usageSummary.neutral_seconds : aggregated.neutralSeconds;
  const topApps = aggregated.topApps;
  const topWebsites = aggregated.topWebsites;
  const sampleCount = totalCount > rows.length ? totalCount : rows.length;
  const attendanceStatus = usageSummary?.attendance_status || null;

  const statusBadge = (() => {
    if (!trackingEnabled) {
      return { variant: 'warn', icon: PauseCircle, label: 'Paused by Admin' };
    }
    if (rows.length > 0) {
      return { variant: 'active', icon: CheckCircle2, label: 'Tracking Active' };
    }
    if (attendanceStatus === 'working') {
      return { variant: 'warn', icon: AlertCircle, label: 'Awaiting Agent Telemetry' };
    }
    if (attendanceStatus === 'on_break') {
      return { variant: 'idle', icon: PauseCircle, label: 'On Break (Paused)' };
    }
    return { variant: 'neutral', icon: Clock, label: 'Tracking Ready' };
  })();
  const StatusBadgeIcon = statusBadge.icon;

  const categoryBadgeVariant = (cat) => {
    if (cat === 'productive') return 'active';
    if (cat === 'unproductive') return 'bad';
    return 'neutral';
  };

  const chartTopApps = useMemo(() => topApps.slice(0, 8), [topApps]);
  const chartTopWebsites = useMemo(() => topWebsites.slice(0, 8), [topWebsites]);
  const maxAppSec = chartTopApps[0]?.totalSeconds || 1;
  const maxWebSec = chartTopWebsites[0]?.totalSeconds || 1;

  const handleRetry = () => {
    if (employees.length === 0) {
      loadHeaderContext();
    } else {
      loadUsageData(selectedEmployeeId, selectedDate);
    }
  };

  const inputCls =
    'px-3.5 py-2 rounded-xl bg-surface2/90 border border-line text-xs sm:text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent/40';

  return (
    <div className="space-y-6 text-ink">
      {/* Header & Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-3 border-b border-line">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <Globe className="w-5 h-5 text-accent" />
            <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-ink">
              App &amp; Web Usage
            </h1>
            <Badge variant={statusBadge.variant} size="sm">
              <StatusBadgeIcon className="w-3 h-3" />
              {statusBadge.label}
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-muted mt-1">
            Active foreground applications and website domains recorded while employees are clocked in (IST).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!isEmployeeOnly && (
            <select
              aria-label="Select employee"
              value={selectedEmployeeId}
              onChange={(e) => setSelectedEmployeeId(e.target.value)}
              disabled={loadingEmployees || employees.length === 0}
              className={inputCls}
            >
              {employees.length === 0 ? (
                <option value="">No employees available</option>
              ) : (
                employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.full_name || 'Unnamed'}
                    {emp.department ? ` (${emp.department})` : ''}
                  </option>
                ))
              )}
            </select>
          )}

          <input
            type="date"
            aria-label="Select date (IST)"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className={inputCls}
          />

          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon={RefreshCw}
            onClick={() => loadUsageData(selectedEmployeeId, selectedDate)}
            disabled={loadingUsage || loadingEmployees}
          >
            {loadingUsage ? 'Refreshing...' : 'Refresh'}
          </Button>
        </div>
      </div>

      {/* Error State with Retry */}
      {error && (
        <div className="p-4 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button type="button" variant="secondary" size="sm" icon={RefreshCw} onClick={handleRetry}>
            Retry
          </Button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card kpi-tile">
          <span className="eyebrow flex items-center gap-1.5 text-muted">
            <Clock className="w-3.5 h-3.5 text-accent" />
            Tracked Time
          </span>
          <p className="kpi-value text-ink mt-2">{formatDurationHuman(totalSeconds)}</p>
          <p className="card-sub !text-[11px] mt-1">{sampleCount} samples recorded</p>
        </div>

        <div className="card kpi-tile">
          <span className="eyebrow flex items-center gap-1.5 text-muted">
            <AppWindow className="w-3.5 h-3.5 text-accent2" />
            Apps Used
          </span>
          <p className="kpi-value text-ink mt-2">{topApps.length}</p>
          <p className="card-sub !text-[11px] mt-1">
            Top: {topApps[0]?.appName || '—'}
          </p>
        </div>

        <div className="card kpi-tile">
          <span className="eyebrow flex items-center gap-1.5 text-muted">
            <Globe className="w-3.5 h-3.5 text-good" />
            Websites Visited
          </span>
          <p className="kpi-value text-ink mt-2">{topWebsites.length}</p>
          <p className="card-sub !text-[11px] mt-1">
            Top: {topWebsites[0]?.domain || '—'}
          </p>
        </div>

        <div className="card kpi-tile">
          <span className="eyebrow flex items-center gap-1.5 text-muted">
            <BarChart3 className="w-3.5 h-3.5 text-info" />
            Productivity Mix
          </span>
          <p className="kpi-value text-good mt-2">{formatDurationHuman(productiveSeconds)}</p>
          <p className="card-sub !text-[11px] mt-1">
            Web {formatDurationHuman(totalWebSeconds)} &bull; Unprod {formatDurationHuman(unproductiveSeconds)} &bull; Neutral {formatDurationHuman(neutralSeconds)}
          </p>
        </div>
      </div>

      {/* Bar Charts: Top Apps & Top Websites */}
      {loadingUsage && rows.length === 0 ? (
        <div className="card p-10 text-center text-xs text-muted">
          Loading app and website usage for {selectedDate} (IST)...
        </div>
      ) : rows.length === 0 && !error ? (
        <div className="card p-10 text-center space-y-2">
          <BarChart3 className="w-8 h-8 text-muted/60 mx-auto" />
          <p className="text-sm font-semibold text-ink">No app or website activity recorded</p>
          <p className="text-xs text-muted max-w-xl mx-auto">
            {!trackingEnabled
              ? 'Application and website tracking is currently paused by an administrator.'
              : attendanceStatus === 'working'
              ? 'Shift status is Working and tracking is enabled, but 0 samples have been received for this employee yet. Ensure the Desktop Agent (and Browser Extension) is running and signed in under this employee account.'
              : 'Activity is recorded every 30 seconds by the Desktop Agent while the employee is clocked in (Working).'}
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Top Applications Bar Chart */}
            <div className="card p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-line">
                <div className="flex items-center gap-2">
                  <AppWindow className="w-4 h-4 text-accent" />
                  <h2 className="text-sm font-semibold text-ink uppercase tracking-wider">
                    Top Applications
                  </h2>
                </div>
                <span className="text-[11px] text-muted">{topApps.length} total</span>
              </div>

              {chartTopApps.length === 0 ? (
                <p className="text-xs text-muted py-6 text-center">No application usage yet.</p>
              ) : (
                <div className="space-y-3">
                  {chartTopApps.map((item) => {
                    const widthPct = Math.max(4, Math.round((item.totalSeconds / maxAppSec) * 100));
                    return (
                      <div key={item.appName} className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="font-medium text-ink truncate">{item.appName}</span>
                          <span className="font-mono text-muted shrink-0">
                            {formatDurationHuman(item.totalSeconds)} ({item.sharePct}%)
                          </span>
                        </div>
                        <div className="h-2.5 w-full rounded-full bg-surface2 border border-line/60 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-accent to-accent2 transition-all duration-300"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Top Websites Bar Chart */}
            <div className="card p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-line">
                <div className="flex items-center gap-2">
                  <Globe className="w-4 h-4 text-good" />
                  <h2 className="text-sm font-semibold text-ink uppercase tracking-wider">
                    Top Websites (Domains)
                  </h2>
                </div>
                <span className="text-[11px] text-muted">{topWebsites.length} total</span>
              </div>

              {chartTopWebsites.length === 0 ? (
                <p className="text-xs text-muted py-6 text-center">
                  No website domains recorded for this date.
                </p>
              ) : (
                <div className="space-y-3">
                  {chartTopWebsites.map((item) => {
                    const widthPct = Math.max(4, Math.round((item.totalSeconds / maxWebSec) * 100));
                    return (
                      <div key={item.domain} className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="font-mono text-ink truncate">{item.domain}</span>
                          <span className="font-mono text-muted shrink-0">
                            {formatDurationHuman(item.totalSeconds)} ({item.sharePct}%)
                          </span>
                        </div>
                        <div className="h-2.5 w-full rounded-full bg-surface2 border border-line/60 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-good to-accent transition-all duration-300"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Detailed Breakdown Tables */}
          <div className="card p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-line text-xs">
              <button
                type="button"
                onClick={() => setActiveTableTab('apps')}
                aria-pressed={activeTableTab === 'apps'}
                className="tab text-xs py-1.5 px-3.5 flex items-center gap-1.5"
              >
                <AppWindow className="w-3.5 h-3.5" />
                <span>Apps Table ({topApps.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTableTab('websites')}
                aria-pressed={activeTableTab === 'websites'}
                className="tab text-xs py-1.5 px-3.5 flex items-center gap-1.5"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Websites Table ({topWebsites.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTableTab('timeline')}
                aria-pressed={activeTableTab === 'timeline'}
                className="tab text-xs py-1.5 px-3.5 flex items-center gap-1.5"
              >
                <List className="w-3.5 h-3.5" />
                <span>Activity Log ({rows.length})</span>
              </button>
            </div>

            {activeTableTab === 'apps' && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-line text-muted uppercase text-[10px] tracking-wider bg-surface2/40">
                      <th className="py-2.5 px-3">#</th>
                      <th className="py-2.5 px-3">Application</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3">Latest Window Title</th>
                      <th className="py-2.5 px-3 text-right">Samples</th>
                      <th className="py-2.5 px-3 text-right">Time Spent</th>
                      <th className="py-2.5 px-3 text-right">Share</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-dashed divide-line">
                    {topApps.map((app, idx) => (
                      <tr key={app.appName} className="hover:bg-surface-hover transition-colors">
                        <td className="py-3 px-3 font-mono text-muted">{idx + 1}</td>
                        <td className="py-3 px-3 font-semibold text-ink">{app.appName}</td>
                        <td className="py-3 px-3">
                          <Badge variant={categoryBadgeVariant(app.category)} size="sm">
                            {app.category}
                          </Badge>
                        </td>
                        <td className="py-3 px-3 text-muted max-w-md truncate">
                          {app.latestTitle || '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-muted">{app.samples}</td>
                        <td className="py-3 px-3 text-right font-mono font-semibold text-ink">
                          {formatDurationHuman(app.totalSeconds)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-accent">{app.sharePct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeTableTab === 'websites' && (
              <div className="overflow-x-auto">
                {topWebsites.length === 0 ? (
                  <p className="text-xs text-muted py-6 text-center">
                    No website domains recorded for this employee on {selectedDate}.
                  </p>
                ) : (
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-line text-muted uppercase text-[10px] tracking-wider bg-surface2/40">
                        <th className="py-2.5 px-3">#</th>
                        <th className="py-2.5 px-3">Website Domain</th>
                        <th className="py-2.5 px-3">Category</th>
                        <th className="py-2.5 px-3">Browser(s)</th>
                        <th className="py-2.5 px-3 text-right">Visits / Samples</th>
                        <th className="py-2.5 px-3 text-right">Time Spent</th>
                        <th className="py-2.5 px-3 text-right">Web Share</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-dashed divide-line">
                      {topWebsites.map((site, idx) => (
                        <tr key={site.domain} className="hover:bg-surface-hover transition-colors">
                          <td className="py-3 px-3 font-mono text-muted">{idx + 1}</td>
                          <td className="py-3 px-3 font-mono font-semibold text-ink">
                            {site.domain}
                          </td>
                          <td className="py-3 px-3">
                            <Badge variant={categoryBadgeVariant(site.category)} size="sm">
                              {site.category}
                            </Badge>
                          </td>
                          <td className="py-3 px-3 text-muted">
                            {site.browsers.join(', ')}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-muted">
                            {site.samples}
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-semibold text-ink">
                            {formatDurationHuman(site.totalSeconds)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-good">
                            {site.sharePct}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {activeTableTab === 'timeline' && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-line text-muted uppercase text-[10px] tracking-wider bg-surface2/40">
                      <th className="py-2.5 px-3">Window (IST)</th>
                      <th className="py-2.5 px-3">Application / Browser</th>
                      <th className="py-2.5 px-3">Website Domain</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3">Window Title</th>
                      <th className="py-2.5 px-3 text-right">Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-dashed divide-line">
                    {rows.slice(0, 200).map((row) => (
                      <tr key={row.id} className="hover:bg-surface-hover transition-colors">
                        <td className="py-2.5 px-3 font-mono text-muted whitespace-nowrap">
                          {formatTimeIST(row.started_at)}
                          {row.ended_at ? ` – ${formatTimeIST(row.ended_at)}` : ''}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-ink whitespace-nowrap">
                          {row.app_name}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-accent whitespace-nowrap">
                          {row.domain || '—'}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <Badge variant={categoryBadgeVariant(row.category)} size="sm">
                            {row.category || 'neutral'}
                          </Badge>
                        </td>
                        <td className="py-2.5 px-3 text-muted max-w-md truncate">
                          {row.window_title || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-ink whitespace-nowrap">
                          {formatDurationHuman(row.duration_seconds)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length > 200 && (
                  <p className="text-[11px] text-muted pt-3 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" />
                    Showing latest 200 of {rows.length} samples for this date.
                  </p>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default AppWebUsagePage;
