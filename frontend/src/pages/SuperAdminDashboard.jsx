import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Crown,
  Users,
  ShieldCheck,
  Database,
  Activity,
  SlidersHorizontal,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  UserCog,
  Clock,
  Camera,
  Bell,
  Building2,
  CalendarClock,
  Monitor,
  Settings,
  FileText,
  User,
  HardDrive,
} from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import {
  fetchSuperAdminOverview,
  fetchDashboardPreferences,
  saveDashboardPreferences,
} from '../lib/adminService';
import { formatDateTimeIST } from '../lib/userApprovalService';

const DEFAULT_PREFS = {
  density: 'comfortable',
  default_landing_view: 'overview',
  auto_refresh_seconds: 60,
  widgets: {
    governance_kpis: true,
    system_health: true,
    security_events: true,
    role_distribution: true,
    module_launcher: true,
  },
};

const MODULE_LINKS = [
  { label: 'Administrator Governance', desc: 'Create, promote, suspend & reset admins', path: '/super-admin/admins', icon: UserCog },
  { label: 'System Health & Backup', desc: 'MySQL row counts, retention & JSON backup', path: '/super-admin/system', icon: HardDrive },
  { label: 'Roles & Permissions (RBAC)', desc: 'Full 24-permission matrix control', path: '/admin/rbac', icon: ShieldCheck },
  { label: 'Security & Audit Logs', desc: 'Immutable privilege & system logs', path: '/admin/audit-logs', icon: FileText },
  { label: 'Employee Directory', desc: 'All staff, reporting lines & lifecycle', path: '/admin/employees', icon: Users },
  { label: 'User Approvals', desc: 'Pending account registrations', path: '/admin/users', icon: CheckCircle2 },
  { label: 'Departments & Teams', desc: 'Org hierarchy and leadership', path: '/admin/organization', icon: Building2 },
  { label: 'Attendance Management', desc: 'Company punches, breaks & status', path: '/admin/attendance', icon: Clock },
  { label: 'Timesheets', desc: 'Payroll-ready exports & summaries', path: '/admin/timesheets', icon: CalendarClock },
  { label: 'Productivity & Rules', desc: 'App/domain categorization rules', path: '/admin/productivity', icon: Activity },
  { label: 'App & Web Usage', desc: 'Company-wide usage analytics', path: '/admin/usage', icon: Monitor },
  { label: 'Screenshots', desc: 'Captured proof of work & retention', path: '/screenshots', icon: Camera },
  { label: 'Live Monitoring', desc: 'Real-time employee sessions', path: '/monitoring', icon: Activity },
  { label: 'Idle & Alerts', desc: 'Threshold alerts & re-check-ins', path: '/admin/idle-alerts', icon: AlertCircle },
  { label: 'Shifts & Holidays', desc: 'Work schedules and holiday calendar', path: '/admin/shifts', icon: CalendarClock },
  { label: 'Devices & Agents', desc: 'Desktop agent heartbeats & tokens', path: '/admin/devices', icon: Monitor },
  { label: 'Settings & Branding', desc: 'Company name, logo & tracking defaults', path: '/settings', icon: Settings },
  { label: 'Notifications', desc: 'Broadcast announcements', path: '/admin/notifications', icon: Bell },
  { label: 'My Profile', desc: 'Personal credentials & account info', path: '/profile', icon: User },
];

export function SuperAdminDashboard() {
  const navigate = useNavigate();
  const [overview, setOverview] = useState(null);
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [draftPrefs, setDraftPrefs] = useState(DEFAULT_PREFS);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsMsg, setPrefsMsg] = useState('');

  const fetchBundle = useCallback(async () => {
    const [ov, prefRes] = await Promise.all([
      fetchSuperAdminOverview(),
      fetchDashboardPreferences().catch(() => null),
    ]);
    return { ov, prefRes };
  }, []);

  const loadAll = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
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
        setError('');
      } catch (err) {
        setError(err?.message || 'Failed to load Super Admin overview.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [fetchBundle],
  );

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
        if (!cancelled) setError(err?.message || 'Failed to load Super Admin overview.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchBundle]);

  useEffect(() => {
    const sec = Number(prefs.auto_refresh_seconds || 0);
    if (!sec || sec < 15) return undefined;
    const t = setInterval(() => loadAll(true), sec * 1000);
    return () => clearInterval(t);
  }, [prefs.auto_refresh_seconds, loadAll]);

  const openCustomize = () => {
    setDraftPrefs({
      ...prefs,
      widgets: { ...prefs.widgets },
    });
    setPrefsMsg('');
    setCustomizeOpen(true);
  };

  const handleSavePrefs = async () => {
    setSavingPrefs(true);
    try {
      const saved = await saveDashboardPreferences(draftPrefs);
      setPrefs({
        ...DEFAULT_PREFS,
        ...saved,
        widgets: { ...DEFAULT_PREFS.widgets, ...(saved?.widgets || {}) },
      });
      setPrefsMsg('Personal Super Admin layout saved.');
      setTimeout(() => setCustomizeOpen(false), 500);
    } catch (err) {
      setPrefsMsg(err?.message || 'Failed to save preferences.');
    } finally {
      setSavingPrefs(false);
    }
  };

  const gov = overview?.governance || {};
  const kpis = overview?.kpis || {};
  const health = overview?.system_health || {};
  const dbInfo = health.database || {};
  const storage = health.storage || {};
  const devices = health.devices || {};
  const securityEvents = overview?.recent_security_events || [];
  const roleMap = gov.users_by_role || {};
  const w = prefs.widgets || DEFAULT_PREFS.widgets;
  const isCompact = prefs.density === 'compact';

  return (
    <div className={isCompact ? 'space-y-4 text-ink' : 'space-y-6 text-ink'}>
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="page-heading flex items-center gap-2.5">
            <Crown className="w-6 h-6 text-accent2" />
            Super Admin System Portal
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Global platform governance, privileged administrator control, MySQL telemetry & security oversight
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={UserCog} onClick={() => navigate('/super-admin/admins')}>
            Manage Admins
          </Button>
          <Button variant="secondary" size="sm" icon={Database} onClick={() => navigate('/super-admin/system')}>
            System Health
          </Button>
          <Button variant="ghost" size="sm" icon={SlidersHorizontal} onClick={openCustomize}>
            Customize
          </Button>
          <Button variant="primary" size="sm" icon={RefreshCw} onClick={() => loadAll(true)} disabled={refreshing || loading}>
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && !overview ? (
        <div className="card p-10 text-center text-xs text-muted">Loading Super Admin telemetry from MySQL...</div>
      ) : (
        <>
          {/* KPI Strip */}
          {w.governance_kpis !== false && (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="card p-4">
                <div className="flex items-center justify-between text-xs text-muted mb-1">
                  <span>Privileged Accounts</span>
                  <Crown className="w-4 h-4 text-accent" />
                </div>
                <div className="text-2xl font-bold font-display">
                  {(gov.super_admin_count || 0) + (gov.admin_count || 0)}
                </div>
                <div className="text-[11px] text-muted mt-1">
                  {gov.super_admin_count || 0} Super Admin • {gov.admin_count || 0} Admin ({gov.suspended_privileged_count || 0} suspended)
                </div>
              </div>

              <div className="card p-4">
                <div className="flex items-center justify-between text-xs text-muted mb-1">
                  <span>Workforce & Live</span>
                  <Users className="w-4 h-4 text-good" />
                </div>
                <div className="text-2xl font-bold font-display">{kpis.total_employees ?? 0}</div>
                <div className="text-[11px] text-muted mt-1">
                  {kpis.currently_working ?? 0} working now • {gov.open_shifts_count ?? 0} open shifts
                </div>
              </div>

              <div className="card p-4">
                <div className="flex items-center justify-between text-xs text-muted mb-1">
                  <span>Database & Devices</span>
                  <Database className="w-4 h-4 text-accent" />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-bold font-display capitalize">{health.status || 'unknown'}</span>
                  <Badge variant={health.status === 'healthy' ? 'active' : 'warn'} size="sm">
                    {dbInfo.mapped_tables_count ?? 0} tables
                  </Badge>
                </div>
                <div className="text-[11px] text-muted mt-1">
                  {devices.online ?? 0}/{devices.total ?? 0} agents online • {storage.total_size_mb ?? 0} MB screenshots
                </div>
              </div>

              <div className="card p-4">
                <div className="flex items-center justify-between text-xs text-muted mb-1">
                  <span>Governance & Audits</span>
                  <ShieldCheck className="w-4 h-4 text-warn" />
                </div>
                <div className="text-2xl font-bold font-display">{gov.audit_logs_total ?? 0}</div>
                <div className="text-[11px] text-muted mt-1">
                  {kpis.pending_approvals ?? 0} pending approvals • {gov.departments_count ?? 0} depts / {gov.teams_count ?? 0} teams
                </div>
              </div>
            </div>
          )}

          {/* System Health & Security Events */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {w.system_health !== false && (
              <div className="card p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-ink flex items-center gap-2">
                      <Database className="w-4 h-4 text-accent" />
                      MySQL & Storage Telemetry
                    </h2>
                    <p className="text-[11px] text-muted">
                      Schema: <span className="font-mono text-ink">{dbInfo.schema || 'time_doctor_db'}</span> • Engine {dbInfo.version || 'MySQL'}
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => navigate('/super-admin/system')}>
                    Inspect All Tables
                  </Button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2.5 rounded-lg bg-surface2/70 border border-line">
                    <div className="text-[10px] text-muted uppercase">Mapped Tables</div>
                    <div className="font-bold text-ink mt-0.5">{dbInfo.mapped_tables_count ?? 0}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-surface2/70 border border-line">
                    <div className="text-[10px] text-muted uppercase">Screenshot Files</div>
                    <div className="font-bold text-ink mt-0.5">{storage.files_on_disk ?? 0}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-surface2/70 border border-line">
                    <div className="text-[10px] text-muted uppercase">Storage Used</div>
                    <div className="font-bold text-ink mt-0.5">{storage.total_size_mb ?? 0} MB</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-surface2/70 border border-line">
                    <div className="text-[10px] text-muted uppercase">Expired Files</div>
                    <div className="font-bold text-warn mt-0.5">{storage.expired_records ?? 0}</div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                  {(dbInfo.table_counts || []).slice(0, 9).map((t) => (
                    <div key={t.table} className="px-2.5 py-1.5 rounded-lg bg-surface2/40 border border-line flex items-center justify-between gap-2">
                      <span className="font-mono text-muted truncate">{t.table}</span>
                      <span className="font-semibold text-ink">{t.rows}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {w.security_events !== false && (
              <div className="card p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-ink flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-warn" />
                      Recent Security & Privilege Events
                    </h2>
                    <p className="text-[11px] text-muted">Latest privilege escalations, admin lifecycle actions & RBAC edits</p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => navigate('/admin/audit-logs')}>
                    Full Audit Log
                  </Button>
                </div>

                {securityEvents.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted">No privileged security events recorded yet.</div>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {securityEvents.map((ev) => (
                      <div key={ev.id} className="p-2.5 rounded-xl bg-surface2/50 border border-line text-xs flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge
                              variant={ev.status === 'blocked' || ev.status === 'failure' ? 'bad' : 'info'}
                              size="sm"
                            >
                              {ev.action}
                            </Badge>
                            <span className="text-[11px] text-muted">{ev.actor_email || 'system'}</span>
                          </div>
                          <div className="text-[11px] text-ink mt-1 break-words">{ev.details}</div>
                        </div>
                        <div className="text-[10px] text-muted shrink-0 whitespace-nowrap">
                          {ev.created_at ? formatDateTimeIST(ev.created_at) : '—'}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Role Distribution */}
          {w.role_distribution !== false && (
            <div className="card p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs font-semibold text-ink">Account Role Distribution in MySQL</div>
              <div className="flex flex-wrap items-center gap-2">
                {Object.entries(roleMap).map(([roleKey, count]) => (
                  <div key={roleKey} className="px-3 py-1.5 rounded-full bg-surface2 border border-line text-xs flex items-center gap-2">
                    <span className="capitalize text-muted">{roleKey.replace('_', ' ')}</span>
                    <strong className="text-ink">{count}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Complete Super Admin Module Directory */}
          {w.module_launcher !== false && (
            <div className="card p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-ink">Complete Super Admin Control Center</h2>
                <p className="text-[11px] text-muted">Direct access to every governance, monitoring, attendance, and configuration module</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                {MODULE_LINKS.map((mod) => {
                  const Icon = mod.icon;
                  return (
                    <button
                      key={mod.path}
                      type="button"
                      onClick={() => navigate(mod.path)}
                      className="text-left p-3 rounded-xl bg-surface2/50 hover:bg-surface2 border border-line hover:border-accent/50 transition flex items-start gap-3 cursor-pointer"
                    >
                      <div className="p-2 rounded-lg bg-accent/10 text-accent shrink-0">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-ink truncate">{mod.label}</div>
                        <div className="text-[11px] text-muted mt-0.5 line-clamp-2">{mod.desc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* Personal Dashboard Preferences Modal */}
      <Modal
        isOpen={customizeOpen}
        onClose={() => !savingPrefs && setCustomizeOpen(false)}
        title="Customize Super Admin Dashboard"
        subtitle="Saved per user in MySQL"
        maxWidth="max-w-md"
      >
        <div className="space-y-4 text-xs">
          <div>
            <label className="text-muted block mb-1">Layout Density</label>
            <select
              value={draftPrefs.density}
              onChange={(e) => setDraftPrefs({ ...draftPrefs, density: e.target.value })}
              className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
            >
              <option value="comfortable">Comfortable</option>
              <option value="compact">Compact</option>
            </select>
          </div>
          <div>
            <label className="text-muted block mb-1">Auto-Refresh Interval</label>
            <select
              value={draftPrefs.auto_refresh_seconds}
              onChange={(e) => setDraftPrefs({ ...draftPrefs, auto_refresh_seconds: Number(e.target.value) })}
              className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
            >
              <option value={0}>Manual only</option>
              <option value={30}>Every 30 seconds</option>
              <option value={60}>Every 60 seconds</option>
              <option value={120}>Every 2 minutes</option>
            </select>
          </div>
          <div className="space-y-2">
            <div className="text-muted font-semibold">Visible Portal Sections</div>
            {[
              ['governance_kpis', 'Governance & System KPIs'],
              ['system_health', 'MySQL & Storage Telemetry'],
              ['security_events', 'Recent Security & Privilege Events'],
              ['role_distribution', 'Account Role Distribution'],
              ['module_launcher', 'Module Directory Launcher'],
            ].map(([key, label]) => (
              <label key={key} className="flex items-center justify-between p-2 rounded-lg bg-surface2/60 border border-line cursor-pointer">
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={draftPrefs.widgets?.[key] !== false}
                  onChange={(e) =>
                    setDraftPrefs({
                      ...draftPrefs,
                      widgets: { ...(draftPrefs.widgets || {}), [key]: e.target.checked },
                    })
                  }
                  className="accent-accent"
                />
              </label>
            ))}
          </div>
          {prefsMsg && <div className="text-good text-xs">{prefsMsg}</div>}
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <Button variant="secondary" size="sm" onClick={() => setCustomizeOpen(false)} disabled={savingPrefs}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={handleSavePrefs} disabled={savingPrefs}>
              {savingPrefs ? 'Saving...' : 'Save Layout'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default SuperAdminDashboard;
