import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  AlertTriangle,
  Clock,
  RefreshCw,
  AlertCircle,
  Edit3,
  CheckCircle2,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { normalizeRole, ROLES, isAdminOrSuperAdmin } from '../../lib/roleUtils';
import { Badge } from '../common/Badge';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import { CorrectCheckoutModal } from '../attendance/CorrectCheckoutModal';
import {
  getStaleActiveShifts,
  autoCloseStaleAttendance,
  subscribeToAttendance,
  parseISTDate,
  formatTime,
  formatDateTimeIST,
  formatDateDisplay,
} from '../../lib/attendanceService';

const AUTO_CLOSE_THRESHOLD_HOURS = 14;
const AUTO_CLOSE_CREDIT_HOURS = 9;

function getElapsedHours(clockInIso, nowMs) {
  const parsed = parseISTDate(clockInIso);
  if (!parsed) return 0;
  return Math.max(0, (nowMs - parsed.getTime()) / 3600000);
}

function formatRunningHours(clockInIso, nowMs) {
  const parsed = parseISTDate(clockInIso);
  if (!parsed) return '--';
  const diffSec = Math.max(0, Math.floor((nowMs - parsed.getTime()) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  return `${hrs}h ${mins}m`;
}

export function AttentionNeededCard({ thresholdHours = 12 }) {
  const { profile, user } = useAuth();
  const rawRole = (profile?.role ?? user?.user_metadata?.role ?? '')
    .toString()
    .trim()
    .toLowerCase();
  const role = normalizeRole(rawRole);
  const canCorrect = role === ROLES.HR || isAdminOrSuperAdmin(role);

  const [staleShifts, setStaleShifts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmAutoCloseOpen, setConfirmAutoCloseOpen] = useState(false);
  const [autoClosing, setAutoClosing] = useState(false);
  const [autoCloseNotice, setAutoCloseNotice] = useState('');
  const [error, setError] = useState('');
  const [correctingRecord, setCorrectingRecord] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const autoCloseSubmittingRef = useRef(false);

  const loadStaleShifts = useCallback(
    async (isManual = false) => {
      if (isManual) setRefreshing(true);
      try {
        const { data, error: fetchErr } = await getStaleActiveShifts(thresholdHours);
        if (fetchErr) {
          setError(fetchErr.message || 'Failed to load stale active shifts.');
        } else {
          setStaleShifts(data || []);
          setError('');
        }
      } catch (err) {
        setError(err?.message || 'Unexpected error loading stale active shifts.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [thresholdHours]
  );

  const qualifyingShifts = useMemo(
    () =>
      staleShifts.filter(
        (rec) => getElapsedHours(rec.clock_in, nowMs) >= AUTO_CLOSE_THRESHOLD_HOURS
      ),
    [staleShifts, nowMs]
  );

  const handleConfirmAutoClose = async () => {
    if (!canCorrect || autoCloseSubmittingRef.current || qualifyingShifts.length === 0) {
      return;
    }

    autoCloseSubmittingRef.current = true;
    setAutoClosing(true);
    setAutoCloseNotice('');
    setError('');

    try {
      const { closedCount, message, error: closeErr } = await autoCloseStaleAttendance({
        thresholdHours: AUTO_CLOSE_THRESHOLD_HOURS,
        creditHours: AUTO_CLOSE_CREDIT_HOURS,
      });

      if (closeErr) {
        setError(closeErr.message || 'Failed to auto-close stale shifts.');
      } else {
        setConfirmAutoCloseOpen(false);
        setAutoCloseNotice(
          message ||
            `Auto-closed ${closedCount} qualifying shift(s) exceeding ${AUTO_CLOSE_THRESHOLD_HOURS} hours with audit entries recorded.`
        );
        await loadStaleShifts(false);
      }
    } catch (err) {
      setError(err?.message || 'Unexpected error auto-closing stale shifts.');
    } finally {
      autoCloseSubmittingRef.current = false;
      setAutoClosing(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    async function init() {
      setLoading(true);
      await loadStaleShifts(false);
    }

    init();

    const unsubscribe = subscribeToAttendance(() => {
      if (!cancelled) {
        loadStaleShifts(false);
      }
    });

    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 30000);

    return () => {
      cancelled = true;
      unsubscribe();
      clearInterval(timer);
    };
  }, [loadStaleShifts]);

  return (
    <>
      <div className="card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-line">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-full bg-warn/15 text-warn border border-warn/25">
              <AlertTriangle className="w-4 h-4" strokeWidth={1.8} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="card-title !text-base">Attention Needed</h2>
                <span className="chip !text-[10px] text-warn font-semibold">
                  {staleShifts.length} Active &gt;{thresholdHours}h
                </span>
                {canCorrect && (
                  <span className="chip !text-[10px] font-mono text-ink">
                    Auto-close threshold: {AUTO_CLOSE_THRESHOLD_HOURS}h ({qualifyingShifts.length}{' '}
                    qualifying)
                  </span>
                )}
              </div>
              <p className="card-sub !text-xs">
                Active shifts exceeding {thresholdHours} hours without check-out. Auto-close threshold is{' '}
                {AUTO_CLOSE_THRESHOLD_HOURS}h (credits {AUTO_CLOSE_CREDIT_HOURS}h with an immutable audit entry).
                {!canCorrect && ' Read-only view (HR / Admin only).'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {canCorrect && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setConfirmAutoCloseOpen(true)}
                disabled={autoClosing || refreshing || qualifyingShifts.length === 0}
                title={
                  qualifyingShifts.length === 0
                    ? `No active shifts have exceeded the ${AUTO_CLOSE_THRESHOLD_HOURS}-hour auto-close threshold yet.`
                    : `Review and auto-close ${qualifyingShifts.length} shift(s) exceeding ${AUTO_CLOSE_THRESHOLD_HOURS} hours.`
                }
              >
                {autoClosing
                  ? 'Closing...'
                  : `Auto-close (${qualifyingShifts.length} >${AUTO_CLOSE_THRESHOLD_HOURS}h)`}
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              icon={RefreshCw}
              onClick={() => loadStaleShifts(true)}
              disabled={refreshing}
            >
              {refreshing ? 'Syncing...' : 'Refresh'}
            </Button>
          </div>
        </div>

        {autoCloseNotice && (
          <div className="p-3 rounded-xl bg-good/15 border border-good/30 text-good text-xs flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{autoCloseNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setAutoCloseNotice('')}
              className="text-good hover:text-ink text-xs font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {error ? (
          <div className="p-4 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
            <Button
              variant="secondary"
              size="sm"
              icon={RefreshCw}
              onClick={() => loadStaleShifts(true)}
            >
              Retry
            </Button>
          </div>
        ) : loading ? (
          <p className="text-xs text-muted py-6 text-center">
            Checking for active shifts older than {thresholdHours} hours...
          </p>
        ) : staleShifts.length === 0 ? (
          <p className="text-xs text-muted py-6 text-center">
            No active shifts running longer than {thresholdHours} hours.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-line text-muted uppercase text-[10px] tracking-wider bg-surface2/30">
                  <th className="py-2.5 px-3">Employee</th>
                  <th className="py-2.5 px-3">Department</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Clock In (IST)</th>
                  <th className="py-2.5 px-3">Running Time</th>
                  <th className="py-2.5 px-3">Auto-Close Eligibility</th>
                  {canCorrect && <th className="py-2.5 px-3 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-dashed divide-line text-ink">
                {staleShifts.map((rec) => {
                  const qualifies =
                    getElapsedHours(rec.clock_in, nowMs) >= AUTO_CLOSE_THRESHOLD_HOURS;
                  const canCorrectRow =
                    canCorrect && (isAdminOrSuperAdmin(role) || rec.user_id !== user?.id);

                  return (
                    <tr key={rec.id} className="hover:bg-surface-hover transition-colors">
                      <td className="py-3 px-3">
                        <p className="font-semibold text-ink">{rec.employeeName}</p>
                        {rec.employeeCode && (
                          <p className="text-[10px] text-muted font-mono">{rec.employeeCode}</p>
                        )}
                      </td>
                      <td className="py-3 px-3 text-muted">{rec.department}</td>
                      <td className="py-3 px-3">
                        <Badge
                          variant={rec.status === 'on_break' ? 'idle' : 'active'}
                          size="sm"
                          pulse
                        >
                          {rec.status === 'on_break' ? 'On Break' : 'Working'}
                        </Badge>
                      </td>
                      <td className="py-3 px-3 font-mono text-muted whitespace-nowrap">
                        <span>{formatDateDisplay(rec.work_date)}</span> &bull;{' '}
                        <span className="text-ink">{formatTime(rec.clock_in)}</span>
                      </td>
                      <td className="py-3 px-3 font-mono font-semibold text-warn whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {formatRunningHours(rec.clock_in, nowMs)}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {qualifies ? (
                          <Badge variant="warn" size="sm">
                            Qualifies (&gt;{AUTO_CLOSE_THRESHOLD_HOURS}h)
                          </Badge>
                        ) : (
                          <Badge variant="neutral" size="sm">
                            Monitoring (&lt;{AUTO_CLOSE_THRESHOLD_HOURS}h)
                          </Badge>
                        )}
                      </td>
                      {canCorrect && (
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          {canCorrectRow ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              icon={Edit3}
                              onClick={() => setCorrectingRecord(rec)}
                            >
                              Correct check-out
                            </Button>
                          ) : (
                            <span
                              className="text-[11px] text-muted italic"
                              title="HR users cannot correct their own attendance"
                            >
                              Self-record
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Explicit Confirmation Modal for HR/Admin Auto-Close */}
      {canCorrect && (
        <Modal
          isOpen={confirmAutoCloseOpen}
          onClose={() => !autoClosing && setConfirmAutoCloseOpen(false)}
          title={`Confirm Auto-Close (${qualifyingShifts.length} Qualifying ${
            qualifyingShifts.length === 1 ? 'Shift' : 'Shifts'
          })`}
          subtitle={`Threshold: ${AUTO_CLOSE_THRESHOLD_HOURS} hours • Credited work limit: ${AUTO_CLOSE_CREDIT_HOURS} hours (IST)`}
          maxWidth="max-w-xl"
        >
          <div className="space-y-4 text-xs">
            <div className="p-3.5 rounded-xl bg-warn/10 border border-warn/30 text-warn flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-ink">
                  Explicit Confirmation Required
                </p>
                <p className="text-[11px] text-muted">
                  This action will close{' '}
                  <strong className="text-ink">{qualifyingShifts.length}</strong> active shift(s)
                  running longer than {AUTO_CLOSE_THRESHOLD_HOURS} hours, set check-out to{' '}
                  {AUTO_CLOSE_CREDIT_HOURS} hours after clock-in, and preserve an immutable{' '}
                  <code className="font-mono text-ink">auto_close</code> audit entry for every closed shift.
                </p>
              </div>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto">
              {qualifyingShifts.map((rec) => (
                <div
                  key={rec.id}
                  className="p-3 rounded-xl bg-surface2 border border-line flex items-center justify-between gap-3"
                >
                  <div>
                    <p className="font-semibold text-ink">
                      {rec.employeeName}
                      {rec.employeeCode ? (
                        <span className="text-muted font-mono ml-1.5">
                          ({rec.employeeCode})
                        </span>
                      ) : null}
                    </p>
                    <p className="text-[11px] text-muted">
                      {rec.department} &bull; Clock-in: {formatDateTimeIST(rec.clock_in)} IST
                    </p>
                  </div>
                  <span className="font-mono font-semibold text-warn shrink-0">
                    {formatRunningHours(rec.clock_in, nowMs)}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setConfirmAutoCloseOpen(false)}
                disabled={autoClosing}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                icon={CheckCircle2}
                onClick={handleConfirmAutoClose}
                disabled={autoClosing || qualifyingShifts.length === 0}
              >
                {autoClosing
                  ? 'Auto-Closing...'
                  : `Confirm Auto-Close (${qualifyingShifts.length})`}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      <CorrectCheckoutModal
        isOpen={Boolean(correctingRecord)}
        record={correctingRecord}
        onClose={() => setCorrectingRecord(null)}
        onSuccess={async (_updated, message) => {
          if (message) setAutoCloseNotice(message);
          await loadStaleShifts(false);
        }}
      />
    </>
  );
}

export default AttentionNeededCard;
