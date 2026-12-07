import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { getUrlQueryParam } from '../lib/globalSearchService';
import { ShieldAlert, CheckCircle2, XCircle, RefreshCw, AlertCircle, Settings, Clock } from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { useAuth } from '../context/useAuth';
import { ROLES, normalizeRole } from '../lib/roleUtils';
import { fetchIdleApprovals, approveIdleApproval, rejectIdleApproval, formatDurationCompact } from '../lib/adminService';
import { getUserAlerts, acknowledgeAlert, resolveAlert, dismissAlert, getRecentRemediations } from '../lib/alertsService';
import { apiRequest } from '../services/apiClient';
import { formatDateTimeIST } from '../lib/userApprovalService';

export function AdminIdleAlertsPage() {
  const { user, profile } = useAuth();
  const userRole = normalizeRole(profile?.role || user?.role);
  const canOpenSettings = [ROLES.ADMIN, ROLES.SUPER_ADMIN, ROLES.MANAGER].includes(userRole);
  const [tab, setTab] = useState('approvals');
  const [filterText, setFilterText] = useState(() => getUrlQueryParam('search'));
  const [approvalStatus, setApprovalStatus] = useState('pending');
  const [approvals, setApprovals] = useState([]);
  const [approvalPolicyNotice, setApprovalPolicyNotice] = useState('');
  const [alerts, setAlerts] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [remediations, setRemediations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const userId = user?.id;

  const fetchIdleBundle = useCallback(async () => {
    if (!userId) return null;
    let policyNote = '';
    const [appRes, altRes, sesRes, remRes] = await Promise.all([
      fetchIdleApprovals({ status: approvalStatus === 'all' ? undefined : approvalStatus, limit: 100 }).catch((err) => {
        if (err?.status === 403) {
          policyNote = err?.message || 'Idle approval access is restricted by monitoring policy.';
          return { data: [] };
        }
        throw err;
      }),
      getUserAlerts(userId, { status: 'active_or_ack', assignedOnly: false, limit: 100 }),
      apiRequest('/idle/sessions?limit=100').catch(() => ({ data: [] })),
      getRecentRemediations(20),
    ]);
    return { appRes, altRes, sesRes, remRes, policyNote };
  }, [userId, approvalStatus]);

  const loadData = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetchIdleBundle();
      if (!res) return;
      setApprovals(res.appRes?.data || []);
      setApprovalPolicyNotice(res.policyNote || '');
      setAlerts(res.altRes?.data || []);
      setSessions(res.sesRes?.data || []);
      setRemediations(res.remRes?.data || []);
    } catch (err) {
      setError(err?.message || 'Failed to load idle approvals and alerts.');
    } finally {
      setLoading(false);
    }
  }, [userId, fetchIdleBundle]);

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    fetchIdleBundle()
      .then((res) => {
        if (cancelled || !res) return;
        setApprovals(res.appRes?.data || []);
        setApprovalPolicyNotice(res.policyNote || '');
        setAlerts(res.altRes?.data || []);
        setSessions(res.sesRes?.data || []);
        setRemediations(res.remRes?.data || []);
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Failed to load idle approvals and alerts.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [userId, fetchIdleBundle]);

  const handleApproveIdle = async (a) => {
    try {
      await approveIdleApproval(a.id, 'Approved by Administrator');
      setNotice(`Approved idle session for ${a.employee?.full_name || a.user_id}.`);
      loadData();
    } catch (err) {
      setError(err?.message || 'Failed to approve idle session.');
    }
  };

  const handleRejectIdle = async (e) => {
    e.preventDefault();
    try {
      await rejectIdleApproval(rejectTarget.id, rejectReason);
      setRejectTarget(null);
      setRejectReason('');
      setNotice('Idle approval rejected.');
      loadData();
    } catch (err) {
      setError(err?.message || 'Failed to reject idle request.');
    }
  };

  const handleAlertAction = async (alertId, action) => {
    const fn = action === 'acknowledge' ? acknowledgeAlert : action === 'resolve' ? resolveAlert : dismissAlert;
    const res = await fn(alertId, `Admin ${action} action`);
    if (res.error) setError(res.error.message);
    else {
      setNotice(`Alert ${action}d.`);
      loadData();
    }
  };

  return (
    <div className="space-y-5 text-ink">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display flex items-center gap-2">
            <ShieldAlert className="w-6 h-6 text-accent" />
            Idle Approvals, Thresholds & Alert Escalations
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Review employee idle approval requests, monitor active idle sessions, and remediate Stage 1/2/3 alerts
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canOpenSettings && (
            <Link to="/settings">
              <Button variant="secondary" size="sm" icon={Settings}>Configure Thresholds</Button>
            </Link>
          )}
          <Button variant="ghost" size="sm" icon={RefreshCw} onClick={loadData}>Refresh</Button>
        </div>
      </div>

      {notice && <div className="p-3 rounded-xl bg-good/10 border border-good/30 text-good text-xs">{notice}</div>}
      {approvalPolicyNotice && <div className="p-3 rounded-xl bg-warn/10 border border-warn/30 text-warn text-xs">{approvalPolicyNotice}</div>}
      {error && <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center gap-2"><AlertCircle className="w-4 h-4" />{error}</div>}

      <div className="flex flex-wrap gap-2">
        {[
          { key: 'approvals', label: `Idle Approvals (${approvals.length})` },
          { key: 'alerts', label: `Active Escalations (${alerts.length})` },
          { key: 'sessions', label: `Idle Sessions (${sessions.length})` },
          { key: 'remediations', label: `Alert History (${remediations.length})` },
        ].map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key)} className={`px-4 py-1.5 rounded-full text-xs border cursor-pointer ${tab === t.key ? 'bg-accent text-on-accent font-semibold border-accent' : 'bg-surface2 text-muted border-line'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="card p-10 text-center text-xs text-muted">Loading idle monitoring data...</div>
      ) : tab === 'approvals' ? (
        <div className="card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
            {['pending', 'approved', 'rejected', 'all'].map((s) => (
              <button key={s} type="button" onClick={() => setApprovalStatus(s)} className={`px-3 py-1 rounded-full border capitalize cursor-pointer ${approvalStatus === s ? 'bg-accent/20 text-accent border-accent/40 font-semibold' : 'bg-surface2 text-muted border-line'}`}>
                {s}
              </button>
            ))}
            </div>
            {filterText && (
              <button type="button" onClick={() => setFilterText('')} className="px-3 py-1 rounded-full bg-accent/15 text-accent border border-accent/30">
                Filter: {filterText} ×
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2 px-3">Employee</th><th className="py-2 px-3">Idle Start (IST)</th><th className="py-2 px-3">Duration</th><th className="py-2 px-3">Required Role</th><th className="py-2 px-3">Status</th><th className="py-2 px-3 text-right">Actions</th></tr></thead>
              <tbody className="divide-y divide-dashed divide-line">
                {approvals
                  .filter((a) => !filterText.trim() || `${a.employee?.full_name || ''} ${a.employee?.department || ''} ${a.justification || ''}`.toLowerCase().includes(filterText.trim().toLowerCase()))
                  .map((a) => (
                  <tr key={a.id}>
                    <td className="py-2.5 px-3"><div className="font-semibold">{a.employee?.full_name || a.user_id}</div><div className="text-[11px] text-muted">{a.employee?.department || ''}</div></td>
                    <td className="py-2.5 px-3 font-mono">{formatDateTimeIST(a.idle_start)}</td>
                    <td className="py-2.5 px-3 font-mono text-warn">{formatDurationCompact(a.idle_duration_seconds || 0)}</td>
                    <td className="py-2.5 px-3 capitalize">{a.required_approver_role}</td>
                    <td className="py-2.5 px-3"><Badge variant={a.status === 'approved' ? 'active' : a.status === 'rejected' ? 'warning' : 'warn'} size="sm">{a.status}</Badge></td>
                    <td className="py-2.5 px-3 text-right">
                      {a.status === 'pending' ? (
                        <div className="flex justify-end gap-1">
                          <Button variant="secondary" size="sm" icon={CheckCircle2} onClick={() => handleApproveIdle(a)}>Approve</Button>
                          <Button variant="danger" size="sm" icon={XCircle} onClick={() => { setRejectTarget(a); setRejectReason(''); }}>Reject</Button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-muted">{a.justification || 'Reviewed'}</span>
                      )}
                    </td>
                  </tr>
                ))}
                {approvals.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-muted">No idle approvals match this filter.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'alerts' ? (
        <div className="card p-5 space-y-3">
          {alerts.map((al) => (
            <div key={al.id} className="p-3.5 rounded-xl bg-surface2/60 border border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div>
                <div className="flex items-center gap-2">
                  <Badge variant={al.level >= 3 ? 'warning' : 'warn'} size="sm">Level {al.level}</Badge>
                  <span className="font-semibold">{al.subject_name}</span>
                  <span className="text-muted">({al.subject_department}) • {al.time}</span>
                </div>
                <p className="text-muted mt-1">{al.title} • Recipient: {al.recipient_name}</p>
              </div>
              <div className="flex gap-1.5">
                {al.status === 'active' && <Button variant="secondary" size="sm" onClick={() => handleAlertAction(al.id, 'acknowledge')}>Acknowledge</Button>}
                <Button variant="primary" size="sm" onClick={() => handleAlertAction(al.id, 'resolve')}>Resolve</Button>
                <Button variant="ghost" size="sm" onClick={() => handleAlertAction(al.id, 'dismiss')}>Dismiss</Button>
              </div>
            </div>
          ))}
          {alerts.length === 0 && <p className="py-8 text-center text-xs text-muted">No active escalation alerts.</p>}
        </div>
      ) : tab === 'sessions' ? (
        <div className="card p-5 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2 px-3">Employee</th><th className="py-2 px-3">Idle Start</th><th className="py-2 px-3">Idle End</th><th className="py-2 px-3">Duration</th><th className="py-2 px-3">Status</th></tr></thead>
            <tbody className="divide-y divide-dashed divide-line">
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="py-2.5 px-3 font-semibold">{s.employee_name || s.user_id}</td>
                  <td className="py-2.5 px-3 font-mono">{formatDateTimeIST(s.idle_start)}</td>
                  <td className="py-2.5 px-3 font-mono">{s.idle_end ? formatDateTimeIST(s.idle_end) : 'Ongoing'}</td>
                  <td className="py-2.5 px-3 font-mono"><Clock className="w-3 h-3 inline mr-1" />{formatDurationCompact(s.accumulated_idle_seconds)}</td>
                  <td className="py-2.5 px-3"><Badge variant={s.status === 'active' ? 'warn' : 'neutral'} size="sm">{s.status}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="card p-5 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead><tr className="border-b border-line text-muted uppercase text-[10px]"><th className="py-2 px-3">Time</th><th className="py-2 px-3">Operator</th><th className="py-2 px-3">Action</th><th className="py-2 px-3">Reason</th></tr></thead>
            <tbody className="divide-y divide-dashed divide-line">
              {remediations.map((r) => (
                <tr key={r.id}><td className="py-2.5 px-3 font-mono">{r.timestamp}</td><td className="py-2.5 px-3 font-semibold">{r.employeeName}</td><td className="py-2.5 px-3">{r.actionLabel}</td><td className="py-2.5 px-3 text-muted">{r.reason}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal isOpen={Boolean(rejectTarget)} onClose={() => setRejectTarget(null)} title="Reject Idle Approval" maxWidth="max-w-md">
        <form onSubmit={handleRejectIdle} className="space-y-3 text-xs">
          <textarea required rows={3} placeholder="Enter rejection justification *" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setRejectTarget(null)}>Cancel</Button>
            <Button type="submit" variant="danger" size="sm">Reject Request</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default AdminIdleAlertsPage;
