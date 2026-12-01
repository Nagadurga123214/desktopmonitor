import { useState, useEffect } from 'react';
import {
  AlertTriangle,
  CheckCircle,
  CheckCheck,
  ShieldAlert,
  Clock,
  User,
  Building2,
  RefreshCw,
  AlertCircle,
  Filter,
  Check,
  XCircle
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import {
  getUserAlerts,
  acknowledgeAlert,
  resolveAlert,
  dismissAlert,
  subscribeToSystemAlerts,
  ESCALATION_THRESHOLD_MINUTES
} from '../lib/alertsService';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';

export function AlertsPage() {
  const { user, profile } = useAuth();
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState('active_or_ack'); // 'active_or_ack', 'active', 'acknowledged', 'resolved', 'all'
  const [scopeFilter, setScopeFilter] = useState('assigned'); // 'assigned' or 'all_visible'
  
  // Resolution / Dismissal Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [targetAlert, setTargetAlert] = useState(null);
  const [modalAction, setModalAction] = useState('resolve'); // 'resolve' or 'dismiss'
  const [reason, setReason] = useState('');
  const [modalError, setModalError] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Action status message
  const [actionSuccess, setActionSuccess] = useState(null);

  const isSupervisorOrAdmin = ['team_lead', 'manager', 'hr', 'admin'].includes(profile?.role);

  // Manual or refresh trigger
  const loadAlerts = async (isSilent = false) => {
    if (!user?.id) return;
    if (!isSilent) setLoading(true);
    setError(null);

    try {
      const assignedOnly = scopeFilter === 'assigned';
      const { data, error: fetchErr } = await getUserAlerts(user.id, {
        status: statusFilter,
        assignedOnly,
        limit: 100,
      });

      if (fetchErr) {
        setError(fetchErr.message || 'Failed to fetch alerts from database.');
      } else {
        setAlerts(data || []);
      }
    } catch (err) {
      setError(err.message || 'Unexpected error while loading alerts.');
    } finally {
      if (!isSilent) setLoading(false);
      setRefreshing(false);
    }
  };

  // Initial and reactive fetch with real-time subscription
  useEffect(() => {
    if (!user?.id) return;
    let isCancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const assignedOnly = scopeFilter === 'assigned';
        const { data, error: fetchErr } = await getUserAlerts(user.id, {
          status: statusFilter,
          assignedOnly,
          limit: 100,
        });

        if (!isCancelled) {
          if (fetchErr) {
            setError(fetchErr.message || 'Failed to fetch alerts from database.');
          } else {
            setAlerts(data || []);
          }
        }
      } catch (err) {
        if (!isCancelled) {
          setError(err.message || 'Unexpected error while loading alerts.');
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }

    load();

    const unsubscribe = subscribeToSystemAlerts((payload) => {
      const { eventType, new: newRecord, old: oldRecord } = payload;

      if (eventType === 'INSERT') {
        load();
      } else if (eventType === 'UPDATE') {
        setAlerts((prev) =>
          prev.map((item) => {
            if (item.id === newRecord.id) {
              return {
                ...item,
                ...newRecord,
              };
            }
            return item;
          })
        );
      } else if (eventType === 'DELETE') {
        setAlerts((prev) => prev.filter((item) => item.id !== oldRecord.id));
      }
    });

    return () => {
      isCancelled = true;
      unsubscribe();
    };
  }, [user, statusFilter, scopeFilter]);

  // Acknowledge single alert directly
  const handleAcknowledge = async (alertId) => {
    setError(null);
    setActionSuccess(null);
    try {
      const { error: rpcErr } = await acknowledgeAlert(alertId, 'Acknowledged by recipient');
      if (rpcErr) {
        setError(rpcErr.message || 'Failed to acknowledge alert.');
      } else {
        setActionSuccess('Alert successfully acknowledged.');
        setAlerts((prev) =>
          prev.map((a) => (a.id === alertId ? { ...a, status: 'acknowledged' } : a))
        );
        setTimeout(() => setActionSuccess(null), 4000);
      }
    } catch (err) {
      setError(err.message || 'Error executing acknowledge RPC.');
    }
  };

  // Acknowledge all active alerts assigned to current user
  const handleAcknowledgeAll = async () => {
    const activeAssigned = alerts.filter(
      (a) => a.status === 'active' && a.recipient_id === user?.id
    );

    if (activeAssigned.length === 0) {
      setActionSuccess('No active alerts pending your acknowledgment.');
      setTimeout(() => setActionSuccess(null), 3000);
      return;
    }

    setRefreshing(true);
    let successCount = 0;
    for (const a of activeAssigned) {
      const { error: rpcErr } = await acknowledgeAlert(a.id, 'Bulk acknowledged by recipient');
      if (!rpcErr) successCount += 1;
    }

    setActionSuccess(`Successfully acknowledged ${successCount} alert(s).`);
    await loadAlerts(true);
    setTimeout(() => setActionSuccess(null), 4000);
  };

  // Open modal for resolve or dismiss
  const openActionModal = (alert, action) => {
    setTargetAlert(alert);
    setModalAction(action);
    setReason('');
    setModalError(null);
    setModalOpen(true);
  };

  // Submit resolve / dismiss with required reason
  const handleModalSubmit = async (e) => {
    e.preventDefault();
    if (!targetAlert) return;

    const trimmedReason = reason.trim();
    if (trimmedReason.length < 5) {
      setModalError('A justification reason of at least 5 characters is required.');
      return;
    }

    setIsSubmitting(true);
    setModalError(null);

    try {
      const rpcCall = modalAction === 'resolve' ? resolveAlert : dismissAlert;
      const { error: rpcErr } = await rpcCall(targetAlert.id, trimmedReason);

      if (rpcErr) {
        setModalError(rpcErr.message || `Failed to ${modalAction} alert.`);
        setIsSubmitting(false);
      } else {
        setModalOpen(false);
        setIsSubmitting(false);
        setActionSuccess(`Alert successfully ${modalAction}d.`);
        setTimeout(() => setActionSuccess(null), 4000);
        loadAlerts(true);
      }
    } catch (err) {
      setModalError(err.message || 'Unexpected error executing action.');
      setIsSubmitting(false);
    }
  };

  // Status badge config
  const getStatusBadge = (status) => {
    switch (status) {
      case 'active':
        return <Badge variant="idle" size="sm" pulse>Active</Badge>;
      case 'acknowledged':
        return <Badge variant="info" size="sm">Acknowledged</Badge>;
      case 'resolved':
        return <Badge variant="active" size="sm">Resolved</Badge>;
      case 'dismissed':
        return <Badge variant="neutral" size="sm">Dismissed</Badge>;
      case 'archived_conflict':
        return <Badge variant="offline" size="sm">Archived</Badge>;
      default:
        return <Badge variant="neutral" size="sm">{status}</Badge>;
    }
  };

  // Severity badge config
  const getSeverityBadge = (level) => {
    switch (level) {
      case 1:
        return (
          <span className="status status-late text-[10px]">
            Level 1 ({ESCALATION_THRESHOLD_MINUTES.level1}m)
          </span>
        );
      case 2:
        return (
          <span className="status status-leave text-[10px]">
            Level 2 ({ESCALATION_THRESHOLD_MINUTES.level2}m)
          </span>
        );
      case 3:
        return (
          <span className="status status-absent text-[10px]">
            Level 3 ({ESCALATION_THRESHOLD_MINUTES.level3}m)
          </span>
        );
      default:
        return (
          <span className="status status-remote text-[10px]">
            Level {level}
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-line">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-ink">
              System Alerts & Policy Thresholds
            </h1>
            <span className="chip bg-accent2 text-white">
              Supabase Live
            </span>
          </div>
          <p className="text-xs sm:text-sm text-muted mt-1">
            Real-time threshold notifications, idle warnings, and security compliance events.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            icon={RefreshCw}
            onClick={() => {
              setRefreshing(true);
              loadAlerts();
            }}
            disabled={loading || refreshing}
            className={refreshing ? 'animate-spin' : ''}
          >
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </Button>

          <Button
            variant="primary"
            size="sm"
            icon={CheckCheck}
            onClick={handleAcknowledgeAll}
            disabled={loading || alerts.filter((a) => a.status === 'active' && a.recipient_id === user?.id).length === 0}
          >
            Acknowledge Assigned
          </Button>
        </div>
      </div>

      {/* Action Notification Banner */}
      {actionSuccess && (
        <div className="p-3.5 rounded-xl bg-good/10 border border-good/20 text-good text-xs flex items-center justify-between animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 shrink-0" />
            <span className="font-medium">{actionSuccess}</span>
          </div>
          <button
            onClick={() => setActionSuccess(null)}
            className="text-good hover:text-ink cursor-pointer text-base leading-none"
          >
            &times;
          </button>
        </div>
      )}

      {/* Error Alert Banner */}
      {error && (
        <div className="p-4 rounded-xl bg-bad/10 border border-bad/20 text-bad text-xs flex items-start justify-between gap-3 animate-in fade-in">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-bad shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-bad">Alert Query Failed</p>
              <p className="text-bad/90 mt-0.5">{error}</p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => loadAlerts()}
          >
            Retry
          </Button>
        </div>
      )}

      {/* Filter and Scope Toolbar */}
      <div className="card p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted font-medium flex items-center gap-1.5 mr-1">
            <Filter className="w-3.5 h-3.5" /> Filter:
          </span>
          {[
            { id: 'active_or_ack', label: 'Active & Acknowledged' },
            { id: 'active', label: 'Active Only' },
            { id: 'resolved', label: 'Resolved' },
            { id: 'all', label: 'All History' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id)}
              aria-pressed={statusFilter === tab.id}
              className="tab text-xs"
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Supervisor Scope Toggle */}
        {isSupervisorOrAdmin && (
          <div className="flex items-center gap-1 bg-surface2/80 p-1 rounded-xl border border-line">
            <button
              onClick={() => setScopeFilter('assigned')}
              aria-pressed={scopeFilter === 'assigned'}
              className="tab text-[11px]"
            >
              Assigned to Me
            </button>
            <button
              onClick={() => setScopeFilter('all_visible')}
              aria-pressed={scopeFilter === 'all_visible'}
              className="tab text-[11px]"
            >
              Department / Fleet
            </button>
          </div>
        )}
      </div>

      {/* Alerts Content List */}
      <div className="space-y-3">
        {loading ? (
          <div className="card p-12 text-center text-muted text-xs space-y-3">
            <RefreshCw className="w-6 h-6 text-accent animate-spin mx-auto" />
            <p className="font-semibold text-ink">Loading system telemetry alerts...</p>
            <p className="text-muted">Querying real-time policy thresholds from Supabase.</p>
          </div>
        ) : alerts.length === 0 ? (
          <div className="card p-12 text-center text-muted text-xs">
            <CheckCircle className="w-8 h-8 text-good mx-auto mb-2" />
            <p className="font-semibold text-ink">All alerts resolved</p>
            <p className="text-muted mt-1">
              No outstanding threshold alerts or compliance flags matching current filter.
            </p>
          </div>
        ) : (
          alerts.map((alert) => {
            const isAssignedToUser = alert.recipient_id === user?.id;
            const canAcknowledge = alert.status === 'active' && (isAssignedToUser || isSupervisorOrAdmin);
            const canResolveOrDismiss = ['active', 'acknowledged'].includes(alert.status) && isSupervisorOrAdmin;

            return (
              <div
                key={alert.id}
                className="card p-5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  {/* Alert Header & Details */}
                  <div className="flex items-start gap-3.5">
                    <div className="p-2.5 rounded-xl bg-warn/10 text-warn border border-warn/20 shrink-0 mt-0.5">
                      {alert.level === 3 ? (
                        <ShieldAlert className="w-5 h-5 text-bad" />
                      ) : (
                        <AlertTriangle className="w-5 h-5" />
                      )}
                    </div>

                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-sm font-semibold text-ink">
                          {alert.title}
                        </h4>
                        {getSeverityBadge(alert.level)}
                        {getStatusBadge(alert.status)}
                        <span className="text-[10px] font-mono text-muted flex items-center gap-1">
                          <Clock className="w-3 h-3 text-muted" />
                          {alert.time}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-muted pt-0.5">
                        <span className="flex items-center gap-1 text-ink font-medium">
                          <User className="w-3.5 h-3.5 text-accent" />
                          Employee: {alert.subject_name}
                        </span>
                        <span>•</span>
                        <span className="flex items-center gap-1 text-muted">
                          <Building2 className="w-3.5 h-3.5 text-accent2" />
                          Dept: {alert.subject_department}
                        </span>
                        <span>•</span>
                        <span className="text-[11px] text-muted">
                          Recipient: <span className="text-ink font-medium">{alert.recipient_name}</span> ({alert.recipient_tier})
                        </span>
                      </div>

                      {/* Resolution / Dismissal Notes */}
                      {alert.resolution_reason && (
                        <div className="mt-2 p-2.5 rounded-lg bg-good/10 border border-good/20 text-xs text-good flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-good shrink-0 mt-0.5" />
                          <div>
                            <span className="font-semibold text-good">Resolution Reason:</span> {alert.resolution_reason}
                          </div>
                        </div>
                      )}

                      {alert.dismissal_reason && (
                        <div className="mt-2 p-2.5 rounded-lg bg-surface2 border border-line text-xs text-muted flex items-start gap-2">
                          <XCircle className="w-3.5 h-3.5 text-muted shrink-0 mt-0.5" />
                          <div>
                            <span className="font-semibold text-ink">Dismissal Reason:</span> {alert.dismissal_reason}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Actions Column */}
                  <div className="flex items-center gap-2 self-start sm:self-center shrink-0 pt-2 sm:pt-0">
                    {canAcknowledge && (
                      <button
                        onClick={() => handleAcknowledge(alert.id)}
                        className="px-3 py-1.5 rounded-full bg-accent/15 hover:bg-accent/25 text-accent text-xs font-medium border border-accent/30 shrink-0 cursor-pointer transition-colors"
                      >
                        Acknowledge
                      </button>
                    )}

                    {canResolveOrDismiss && (
                      <>
                        <button
                          onClick={() => openActionModal(alert, 'resolve')}
                          className="px-3 py-1.5 rounded-full bg-good/15 hover:bg-good/25 text-good text-xs font-medium border border-good/30 shrink-0 cursor-pointer transition-colors"
                        >
                          Resolve
                        </button>

                        <button
                          onClick={() => openActionModal(alert, 'dismiss')}
                          className="px-3 py-1.5 rounded-full bg-surface2 hover:bg-surface2/80 text-muted hover:text-ink text-xs font-medium border border-line shrink-0 cursor-pointer transition-colors"
                        >
                          Dismiss
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Justification Modal (Resolve / Dismiss) */}
      <Modal
        isOpen={modalOpen}
        onClose={() => {
          if (!isSubmitting) setModalOpen(false);
        }}
        title={`${modalAction === 'resolve' ? 'Resolve' : 'Dismiss'} System Alert`}
        subtitle="Action requires an immutable audit justification reason (minimum 5 characters)."
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleModalSubmit} className="space-y-4">
          {modalError && (
            <div className="p-3 rounded-lg bg-bad/10 border border-bad/20 text-bad text-xs">
              {modalError}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-ink flex items-center justify-between">
              <span>Justification Reason <span className="text-bad">*</span></span>
              <span className={`text-[10px] font-mono ${reason.trim().length >= 5 ? 'text-good' : 'text-muted'}`}>
                {reason.trim().length} / 5 min characters
              </span>
            </label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                modalAction === 'resolve'
                  ? 'e.g. Employee was engaged in scheduled whiteboarding session.'
                  : 'e.g. Workstation false-positive during test deployment.'
              }
              className="w-full px-3.5 py-2.5 bg-surface2/90 border border-line rounded-xl text-xs text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent/40"
              required
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setModalOpen(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant={modalAction === 'resolve' ? 'primary' : 'secondary'}
              size="sm"
              disabled={isSubmitting || reason.trim().length < 5}
            >
              {isSubmitting ? 'Submitting...' : `Confirm ${modalAction === 'resolve' ? 'Resolution' : 'Dismissal'}`}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
