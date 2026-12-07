import { useState, useEffect, useCallback } from 'react';
import { Laptop, RefreshCw, Ban, PlayCircle, AlertCircle } from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { fetchAgentDevices, revokeAgentDevice, restoreAgentDevice } from '../lib/adminService';
import { formatDateTimeIST } from '../lib/userApprovalService';

export function AdminDevicesPage() {
  const [summary, setSummary] = useState({ total: 0, online: 0, offline: 0, revoked: 0, data: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchAgentDevices();
      setSummary(res || { total: 0, online: 0, offline: 0, revoked: 0, data: [] });
    } catch (err) {
      setError(err?.message || 'Failed to load monitoring agent devices.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchAgentDevices()
      .then((res) => {
        if (!cancelled) {
          setSummary(res || { total: 0, online: 0, offline: 0, revoked: 0, data: [] });
          setError('');
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load monitoring agent devices.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const handleToggle = async (dev) => {
    try {
      if (dev.is_revoked) await restoreAgentDevice(dev.id);
      else await revokeAgentDevice(dev.id);
      loadData();
    } catch (err) {
      setError(err?.message || 'Device update failed.');
    }
  };

  return (
    <div className="space-y-5 text-ink">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <Laptop className="w-6 h-6 text-accent" />
            Desktop Agent & Extension Devices
          </h1>
          <p className="text-xs text-muted mt-0.5">Live device heartbeats, client versions, sync health, and session revocation controls</p>
        </div>
        <Button variant="secondary" size="sm" icon={RefreshCw} onClick={loadData}>Refresh</Button>
      </div>

      {error && <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2"><AlertCircle className="w-4 h-4" />{error}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="card p-4"><span className="text-xs text-muted">Total Workstations</span><div className="text-2xl font-bold mt-1">{summary.total}</div></div>
        <div className="card p-4"><span className="text-xs text-muted">Online</span><div className="text-2xl font-bold text-good mt-1">{summary.online}</div></div>
        <div className="card p-4"><span className="text-xs text-muted">Offline</span><div className="text-2xl font-bold text-warn mt-1">{summary.offline}</div></div>
        <div className="card p-4"><span className="text-xs text-muted">Revoked</span><div className="text-2xl font-bold text-bad mt-1">{summary.revoked}</div></div>
      </div>

      <div className="card p-5 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-line text-muted uppercase text-[10px]">
              <th className="py-2.5 px-3">Employee</th>
              <th className="py-2.5 px-3">Device / OS</th>
              <th className="py-2.5 px-3">Client & Version</th>
              <th className="py-2.5 px-3">Last Seen (IST)</th>
              <th className="py-2.5 px-3">Sync Errors</th>
              <th className="py-2.5 px-3">Status</th>
              <th className="py-2.5 px-3 text-right">Control</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-dashed divide-line">
            {loading ? <tr><td colSpan={7} className="py-8 text-center text-muted">Loading agent inventory...</td></tr> : (summary.data || []).map((d) => (
              <tr key={d.id} className="hover:bg-surface-hover transition-colors">
                <td className="py-3 px-3"><div className="font-semibold">{d.employee_name}</div><div className="text-[11px] text-muted">{d.department || 'Unassigned'}</div></td>
                <td className="py-3 px-3"><div>{d.device_name}</div><div className="text-[11px] text-muted">{d.os_info || '—'}</div></td>
                <td className="py-3 px-3 font-mono">{d.client_type} • v{d.agent_version}</td>
                <td className="py-3 px-3 font-mono text-[11px]">{formatDateTimeIST(d.last_heartbeat_at)}</td>
                <td className="py-3 px-3 font-mono">{d.sync_error_count}</td>
                <td className="py-3 px-3"><Badge variant={d.status === 'online' ? 'active' : d.status === 'revoked' ? 'warning' : 'warn'} size="sm">{d.status}</Badge></td>
                <td className="py-3 px-3 text-right">
                  {d.source === 'heartbeat' ? (
                    <Button variant={d.is_revoked ? 'secondary' : 'danger'} size="sm" icon={d.is_revoked ? PlayCircle : Ban} onClick={() => handleToggle(d)}>
                      {d.is_revoked ? 'Restore' : 'Revoke'}
                    </Button>
                  ) : (
                    <span className="text-[11px] text-muted">Telemetry Inferred</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default AdminDevicesPage;
