import { useState, useEffect, useCallback, useRef } from 'react';
import {
  UserCheck,
  CheckCircle2,
  XCircle,
  RefreshCw,
  AlertCircle,
  Clock,
} from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { ROLES, normalizeRole, isAdminOrSuperAdmin } from '../../lib/roleUtils';
import { Badge } from '../common/Badge';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import {
  approveRecheckinRequest,
  formatDateDisplay,
  formatDateTimeIST,
  formatTime,
  getHrRecheckinRequests,
  rejectRecheckinRequest,
  subscribeToAttendance,
} from '../../lib/attendanceService';

const STATUS_BADGE = {
  pending: { label: 'Pending', variant: 'warn' },
  approved: { label: 'Approved', variant: 'active' },
  rejected: { label: 'Rejected', variant: 'bad' },
  consumed: { label: 'Checked In', variant: 'info' },
};

export function RecheckinRequestsCard() {
  const { user, profile } = useAuth();
  const role = normalizeRole(profile?.role ?? user?.user_metadata?.role);
  const canReview = role === ROLES.HR || isAdminOrSuperAdmin(role);

  const [requests, setRequests] = useState([]);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [processingId, setProcessingId] = useState(null);

  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState('');
  const actionLockRef = useRef(false);

  const loadRequests = useCallback(async () => {
    if (!canReview) return;
    try {
      const { data, error: fetchErr } = await getHrRecheckinRequests({
        status: statusFilter,
      });
      if (fetchErr) {
        setError(fetchErr.message || 'Failed to load re-check-in requests.');
      } else {
        setRequests(data || []);
        setError('');
      }
    } catch (err) {
      setError(err?.message || 'Unexpected error loading re-check-in requests.');
    } finally {
      setLoading(false);
    }
  }, [canReview, statusFilter]);

  useEffect(() => {
    if (!canReview) return;
    let cancelled = false;
    async function init() {
      const { data, error: fetchErr } = await getHrRecheckinRequests({
        status: statusFilter,
      });
      if (cancelled) return;
      if (fetchErr) {
        setError(fetchErr.message || 'Failed to load re-check-in requests.');
      } else {
        setRequests(data || []);
        setError('');
      }
      setLoading(false);
    }

    init();
    const unsubscribe = subscribeToAttendance(() => {
      if (!cancelled) loadRequests();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [canReview, statusFilter, loadRequests]);

  if (!canReview) return null;

  const handleApprove = async (req) => {
    if (actionLockRef.current || req.employee_id === user?.id) return;
    actionLockRef.current = true;
    setProcessingId(req.id);
    setNotice('');
    setError('');
    try {
      const { error: err, message } = await approveRecheckinRequest(req.id);
      if (err) {
        setError(err.message || 'Failed to approve request.');
      } else {
        setNotice(message || `Approved re-check-in for ${req.employee_name || 'employee'}.`);
        await loadRequests();
      }
    } finally {
      actionLockRef.current = false;
      setProcessingId(null);
    }
  };

  const handleOpenReject = (req) => {
    if (req.employee_id === user?.id) return;
    setRejectTarget(req);
    setRejectReason('');
    setRejectError('');
  };

  const handleConfirmReject = async (e) => {
    e.preventDefault();
    if (!rejectTarget || actionLockRef.current) return;

    const clean = rejectReason.trim();
    if (clean.length < 5) {
      setRejectError('Rejection reason must contain at least 5 characters.');
      return;
    }

    actionLockRef.current = true;
    setProcessingId(rejectTarget.id);
    setRejectError('');
    setNotice('');

    try {
      const { error: err, message } = await rejectRecheckinRequest(rejectTarget.id, clean);
      if (err) {
        setRejectError(err.message || 'Failed to reject request.');
      } else {
        setRejectTarget(null);
        setRejectReason('');
        setNotice(message || 'Re-check-in request rejected.');
        await loadRequests();
      }
    } finally {
      actionLockRef.current = false;
      setProcessingId(null);
    }
  };

  return (
    <>
      <div className="card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-line">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-full bg-accent/15 text-accent border border-accent/25">
              <UserCheck className="w-4 h-4" strokeWidth={1.8} />
            </div>
            <div>
              <h2 className="card-title !text-base">
                Attendance Re-Check-In Approvals
              </h2>
              <p className="card-sub !text-xs">
                Review same-day employee requests to start another work session after checking out (IST).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center p-1 rounded-full bg-surface2 border border-line text-xs">
              {[
                { id: 'pending', label: 'Pending' },
                { id: 'all', label: 'All' },
                { id: 'approved', label: 'Approved' },
                { id: 'rejected', label: 'Rejected' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1 rounded-full transition-colors cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-accent text-on-accent font-semibold'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={RefreshCw}
              onClick={loadRequests}
              disabled={loading}
            >
              Refresh
            </Button>
          </div>
        </div>

        {notice && (
          <div className="p-3 rounded-xl bg-good/15 border border-good/30 text-good text-xs flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </span>
            <button
              type="button"
              onClick={() => setNotice('')}
              className="text-good hover:text-ink font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {error && (
          <div className="p-3.5 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </span>
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={loadRequests}>
              Retry
            </Button>
          </div>
        )}

        {loading ? (
          <p className="text-xs text-muted py-6 text-center">Loading re-check-in approval requests...</p>
        ) : requests.length === 0 ? (
          <p className="text-xs text-muted py-6 text-center">
            No {statusFilter === 'all' ? '' : statusFilter} same-day re-check-in requests.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-line text-muted uppercase text-[10px] tracking-wider bg-surface2/30">
                  <th className="py-2.5 px-3">Employee</th>
                  <th className="py-2.5 px-3">Department</th>
                  <th className="py-2.5 px-3">First Check-In (IST)</th>
                  <th className="py-2.5 px-3">Previous Check-Out (IST)</th>
                  <th className="py-2.5 px-3">Request Time (IST)</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Review / Reason</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-dashed divide-line text-ink">
                {requests.map((req) => {
                  const cfg = STATUS_BADGE[req.status] || { label: req.status, variant: 'neutral' };
                  const isSelf = req.employee_id === user?.id;
                  const isBusy = processingId === req.id;

                  return (
                    <tr key={req.id} className="hover:bg-surface-hover transition-colors">
                      <td className="py-3 px-3 whitespace-nowrap">
                        <p className="font-semibold text-ink">{req.employee_name || 'Employee'}</p>
                        <p className="text-[10px] text-muted font-mono">
                          {req.employee_code || 'No code'} &bull; {formatDateDisplay(req.working_date)}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-muted whitespace-nowrap">
                        {req.department || 'Unassigned'}
                      </td>
                      <td className="py-3 px-3 font-mono text-ink whitespace-nowrap">
                        {req.first_clock_in ? formatTime(req.first_clock_in) : '--:--'}
                      </td>
                      <td className="py-3 px-3 font-mono text-ink whitespace-nowrap">
                        {formatTime(req.previous_checkout_at)}
                      </td>
                      <td className="py-3 px-3 font-mono text-muted whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-accent" />
                          {formatTime(req.requested_at)}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <Badge variant={cfg.variant} size="sm">
                          {cfg.label}
                        </Badge>
                      </td>
                      <td className="py-3 px-3 max-w-xs">
                        {req.reviewed_by_name ? (
                          <div className="space-y-0.5">
                            <p className="text-[11px] text-muted">
                              By <span className="text-ink font-medium">{req.reviewed_by_name}</span>{' '}
                              {req.reviewed_at ? `(${formatDateTimeIST(req.reviewed_at)} IST)` : ''}
                            </p>
                            {req.rejection_reason && (
                              <p className="text-[11px] text-bad break-words">
                                Reason: {req.rejection_reason}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted text-[11px]">Awaiting HR review</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        {req.status === 'pending' ? (
                          isSelf ? (
                            <span
                              className="text-[11px] text-muted italic"
                              title="Employees cannot approve their own re-check-in request"
                            >
                              Self-record
                            </span>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                icon={CheckCircle2}
                                onClick={() => handleApprove(req)}
                                disabled={isBusy}
                              >
                                {isBusy ? '...' : 'Approve'}
                              </Button>
                              <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                icon={XCircle}
                                onClick={() => handleOpenReject(req)}
                                disabled={isBusy}
                              >
                                Reject
                              </Button>
                            </div>
                          )
                        ) : (
                          <span className="text-[11px] text-muted">Reviewed</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Reject Reason Modal */}
      <Modal
        isOpen={Boolean(rejectTarget)}
        onClose={() => !processingId && setRejectTarget(null)}
        title={`Reject Re-Check-In — ${rejectTarget?.employee_name || 'Employee'}`}
        subtitle={`Work Date: ${formatDateDisplay(rejectTarget?.working_date)} • Keeps re-check-in blocked for today`}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleConfirmReject} className="space-y-4 text-xs">
          {rejectError && (
            <div className="p-3 rounded-xl bg-bad/15 border border-bad/30 text-bad flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{rejectError}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="reject-recheckin-reason" className="block font-semibold text-ink">
              Rejection Reason <span className="text-bad">*</span>
            </label>
            <textarea
              id="reject-recheckin-reason"
              rows={3}
              required
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Explain why same-day re-check-in is rejected (minimum 5 characters)..."
              disabled={Boolean(processingId)}
              className="w-full p-3 rounded-xl bg-surface2 border border-line text-xs text-ink focus:outline-none focus:ring-2 focus:ring-accent"
            />
            <span className="text-[10px] text-muted font-mono">
              {rejectReason.trim().length}/5 minimum characters
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setRejectTarget(null)}
              disabled={Boolean(processingId)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              icon={XCircle}
              disabled={Boolean(processingId) || rejectReason.trim().length < 5}
            >
              {processingId ? 'Rejecting...' : 'Confirm Reject'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export default RecheckinRequestsCard;
