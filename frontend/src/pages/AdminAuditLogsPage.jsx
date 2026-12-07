import { useState, useEffect, useCallback } from 'react';
import { getUrlQueryParam } from '../lib/globalSearchService';
import { FileText, Search, Download, RefreshCw, AlertCircle } from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { fetchAuditLogs, downloadAdminCsv } from '../lib/adminService';
import { formatDateTimeIST } from '../lib/userApprovalService';

export function AdminAuditLogsPage() {
  const [moduleFilter, setModuleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState(() => getUrlQueryParam('search'));
  const [logs, setLogs] = useState({ total: 0, data: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchLogsQuery = useCallback(async () => {
    return fetchAuditLogs({
      module: moduleFilter,
      status: statusFilter,
      search: search || undefined,
      limit: 100,
    });
  }, [moduleFilter, statusFilter, search]);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchLogsQuery();
      setLogs(res || { total: 0, data: [] });
    } catch (err) {
      setError(err?.message || 'Failed to load security & audit logs.');
    } finally {
      setLoading(false);
    }
  }, [fetchLogsQuery]);

  useEffect(() => {
    let cancelled = false;
    fetchLogsQuery()
      .then((res) => {
        if (!cancelled) {
          setLogs(res || { total: 0, data: [] });
          setError('');
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load security & audit logs.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [fetchLogsQuery]);

  return (
    <div className="space-y-5 text-ink">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <FileText className="w-6 h-6 text-accent" />
            Security & Unified System Audit Logs
          </h1>
          <p className="text-xs text-muted mt-0.5">Tracks login history, failed attempts, RBAC changes, user suspensions, settings updates & screenshot actions</p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search email, action, detail..." className="bg-surface2 border border-line rounded-lg pl-8 pr-3 py-1.5 text-ink" />
          </div>
          <select value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value)} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink">
            <option value="all">All Modules</option>
            {['auth', 'employees', 'departments', 'timesheets', 'productivity', 'screenshots', 'idle', 'shifts', 'settings', 'rbac', 'devices', 'notifications', 'dashboard'].map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="bg-surface2 border border-line rounded-lg px-2.5 py-1.5 text-ink">
            <option value="all">All Status</option>
            <option value="success">Success</option>
            <option value="failure">Failure</option>
            <option value="denied">Denied</option>
          </select>
          <Button variant="secondary" size="sm" icon={Download} onClick={() => downloadAdminCsv(`/admin/audit-logs/export?module=${moduleFilter}`, 'audit_logs.csv')}>Export CSV</Button>
          <Button variant="ghost" size="sm" icon={RefreshCw} onClick={loadLogs} />
        </div>
      </div>

      {error && <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2"><AlertCircle className="w-4 h-4" />{error}</div>}

      <div className="card p-5 overflow-x-auto">
        <div className="text-xs text-muted mb-3">Total logged security/audit events: <strong>{logs.total}</strong></div>
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-line text-muted uppercase text-[10px]">
              <th className="py-2 px-3">Timestamp (IST)</th>
              <th className="py-2 px-3">Actor</th>
              <th className="py-2 px-3">Module</th>
              <th className="py-2 px-3">Action</th>
              <th className="py-2 px-3">Status</th>
              <th className="py-2 px-3">IP</th>
              <th className="py-2 px-3">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-dashed divide-line">
            {loading ? <tr><td colSpan={7} className="py-8 text-center text-muted">Loading audit events...</td></tr> : (logs.data || []).map((l) => (
              <tr key={l.id} className="hover:bg-surface-hover transition-colors">
                <td className="py-2.5 px-3 font-mono text-[11px]">{formatDateTimeIST(l.created_at)}</td>
                <td className="py-2.5 px-3"><div>{l.actor_email || 'Anonymous'}</div><div className="text-[10px] text-muted">{l.actor_role || '—'}</div></td>
                <td className="py-2.5 px-3 uppercase font-mono text-[11px]">{l.module}</td>
                <td className="py-2.5 px-3 font-semibold">{l.action}</td>
                <td className="py-2.5 px-3"><Badge variant={l.status === 'success' ? 'active' : 'warning'} size="sm">{l.status}</Badge></td>
                <td className="py-2.5 px-3 font-mono text-[11px] text-muted">{l.ip_address || '—'}</td>
                <td className="py-2.5 px-3 text-muted">{l.details || '—'}</td>
              </tr>
            ))}
            {!loading && (logs.data || []).length === 0 && <tr><td colSpan={7} className="py-8 text-center text-muted">No matching audit logs found.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default AdminAuditLogsPage;
