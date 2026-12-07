import { useState, useEffect, useCallback } from 'react';
import {
  HardDrive,
  Database,
  Download,
  Trash2,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Search,
  Monitor,
} from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import {
  fetchSystemHealth,
  fetchBackupRetention,
  fetchConfigSnapshot,
  runSuperAdminRetentionPurge,
} from '../lib/adminService';

export function SuperAdminSystemPage() {
  const [health, setHealth] = useState(null);
  const [retention, setRetention] = useState(null);
  const [tableFilter, setTableFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const fetchAll = useCallback(async () => {
    const [hRes, rRes] = await Promise.all([fetchSystemHealth(), fetchBackupRetention()]);
    return { hRes, rRes };
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { hRes, rRes } = await fetchAll();
      setHealth(hRes);
      setRetention(rRes);
    } catch (err) {
      setError(err?.message || 'Failed to load system diagnostics.');
    } finally {
      setLoading(false);
    }
  }, [fetchAll]);

  useEffect(() => {
    let cancelled = false;
    fetchAll()
      .then(({ hRes, rRes }) => {
        if (cancelled) return;
        setHealth(hRes);
        setRetention(rRes);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load system diagnostics.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchAll]);

  const handleExportSnapshot = async () => {
    setBusyAction('export');
    setError('');
    setNotice('');
    try {
      const snapshot = await fetchConfigSnapshot();
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `time_doctor_config_snapshot_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('Exported sanitized organization configuration JSON snapshot.');
    } catch (err) {
      setError(err?.message || 'Failed to export configuration snapshot.');
    } finally {
      setBusyAction('');
    }
  };

  const handlePurge = async () => {
    if (!window.confirm('Run expired screenshot cleanup based on the active retention policy?')) return;
    setBusyAction('purge');
    setError('');
    setNotice('');
    try {
      const res = await runSuperAdminRetentionPurge();
      setNotice(`Retention cleanup completed: ${res?.deleted_records ?? 0} expired records removed.`);
      await reload();
    } catch (err) {
      setError(err?.message || 'Retention cleanup failed.');
    } finally {
      setBusyAction('');
    }
  };

  const db = health?.database || {};
  const storage = health?.storage || {};
  const devices = health?.devices || {};
  const mon = retention?.monitor_policy || {};
  const org = retention?.organization_policy || {};

  const tables = (db.table_counts || []).filter((t) =>
    !tableFilter.trim() ? true : t.table.toLowerCase().includes(tableFilter.trim().toLowerCase()),
  );

  return (
    <div className="space-y-5 text-ink">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <HardDrive className="w-6 h-6 text-accent" />
            System Health, Backup & Retention
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Live MySQL schema diagnostics, agent fleet status, configuration backup export & retention enforcement
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" icon={RefreshCw} onClick={reload} disabled={loading}>
            Refresh
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={Download}
            onClick={handleExportSnapshot}
            disabled={busyAction === 'export' || loading}
          >
            {busyAction === 'export' ? 'Exporting...' : 'Export Config Snapshot'}
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={Trash2}
            onClick={handlePurge}
            disabled={busyAction === 'purge' || loading}
          >
            {busyAction === 'purge' ? 'Cleaning...' : 'Run Retention Cleanup'}
          </Button>
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-xl bg-good/10 border border-good/30 text-good text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && !health ? (
        <div className="card p-10 text-center text-xs text-muted">Collecting MySQL health & retention telemetry...</div>
      ) : (
        <>
          {/* Health Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="card p-4">
              <div className="text-xs text-muted flex items-center justify-between">
                <span>Database Engine</span>
                <Database className="w-4 h-4 text-accent" />
              </div>
              <div className="mt-1 flex items-center gap-2">
                <span className="text-lg font-bold capitalize">{health?.status || 'unknown'}</span>
                <Badge variant={health?.status === 'healthy' ? 'active' : 'warn'} size="sm">
                  {db.schema || 'time_doctor_db'}
                </Badge>
              </div>
              <div className="text-[11px] text-muted mt-1">{db.version || 'MySQL'} • {db.mapped_tables_count ?? 0} tables</div>
            </div>

            <div className="card p-4">
              <div className="text-xs text-muted flex items-center justify-between">
                <span>Desktop Agent Fleet</span>
                <Monitor className="w-4 h-4 text-good" />
              </div>
              <div className="text-2xl font-bold font-display mt-1">
                {devices.online ?? 0} / {devices.total ?? 0}
              </div>
              <div className="text-[11px] text-muted mt-1">
                Online now • {devices.revoked ?? 0} revoked devices
              </div>
            </div>

            <div className="card p-4">
              <div className="text-xs text-muted">Screenshot Storage</div>
              <div className="text-2xl font-bold font-display mt-1">{storage.total_size_mb ?? 0} MB</div>
              <div className="text-[11px] text-muted mt-1">
                {storage.files_on_disk ?? 0} files • {storage.total_records ?? 0} DB rows
              </div>
            </div>

            <div className="card p-4">
              <div className="text-xs text-muted">Retention Policy</div>
              <div className="text-2xl font-bold font-display mt-1">{mon.screenshot_retention_days ?? 30} days</div>
              <div className="text-[11px] text-muted mt-1">
                {storage.expired_records ?? 0} expired awaiting purge • {org.company_name || 'Organization'}
              </div>
            </div>
          </div>

          {/* MySQL Table Inventory */}
          <div className="card p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-ink">MySQL Mapped Table Inventory</h2>
                <p className="text-[11px] text-muted">Live row counts across all SQLAlchemy-mapped schema tables</p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-muted absolute left-3 top-2.5" />
                <input
                  value={tableFilter}
                  onChange={(e) => setTableFilter(e.target.value)}
                  placeholder="Filter tables..."
                  className="w-full bg-surface2 border border-line rounded-lg pl-9 pr-3 py-2 text-xs text-ink"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              {tables.map((t) => (
                <div
                  key={t.table}
                  className="p-3 rounded-xl bg-surface2/50 border border-line flex items-center justify-between gap-2"
                >
                  <span className="font-mono text-muted truncate">{t.table}</span>
                  <Badge variant="neutral" size="sm">
                    {t.rows}
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default SuperAdminSystemPage;
