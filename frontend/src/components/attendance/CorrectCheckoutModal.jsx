import { useState, useMemo, useRef } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  ShieldAlert,
  ArrowRight,
  Clock,
} from 'lucide-react';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import { useAuth } from '../../context/useAuth';
import { normalizeRole, isAdminOrSuperAdmin } from '../../lib/roleUtils';
import {
  hrCorrectAttendance,
  toISTDateTimeLocalValue,
  istDateTimeLocalToIso,
  parseISTDate,
  formatTime,
  formatDateTimeIST,
  formatDateDisplay,
  formatSecondsToFriendly,
  formatSecondsToHHMMSS,
} from '../../lib/attendanceService';

function validateCheckoutSelection(record, checkoutLocal, reason) {
  if (!record?.clock_in) {
    return { valid: false, error: 'Original clock-in timestamp is missing.' };
  }

  const checkoutIso = istDateTimeLocalToIso(checkoutLocal);
  if (!checkoutIso) {
    return { valid: false, error: 'Please enter a valid check-out date and time in IST.' };
  }

  const inDate = parseISTDate(record.clock_in);
  const outDate = parseISTDate(checkoutIso);
  if (!inDate || !outDate) {
    return { valid: false, error: 'Unable to parse shift timestamps in IST.' };
  }

  const inMs = inDate.getTime();
  const outMs = outDate.getTime();

  if (outMs <= inMs) {
    return {
      valid: false,
      error: 'Corrected check-out time must be later than original clock-in time.',
    };
  }

  if (outMs > Date.now()) {
    return {
      valid: false,
      error: 'Corrected check-out time cannot be in the future.',
    };
  }

  const breaks = Array.isArray(record.breaks) ? record.breaks : [];
  for (let i = 0; i < breaks.length; i += 1) {
    const b = breaks[i];
    if (!b) continue;
    const bStart = parseISTDate(b.start_time || b.start);
    const bEnd = parseISTDate(b.end_time || b.end);
    if (bStart && outMs < bStart.getTime()) {
      return {
        valid: false,
        error: `Corrected check-out time cannot be earlier than Break #${b.break_number || i + 1} start (${formatTime(b.start_time || b.start)} IST).`,
      };
    }
    if (bEnd && outMs < bEnd.getTime()) {
      return {
        valid: false,
        error: `Corrected check-out time cannot be earlier than Break #${b.break_number || i + 1} end (${formatTime(b.end_time || b.end)} IST).`,
      };
    }
  }

  let breakSec = Number(record.total_break_seconds || 0);
  if (record.status === 'on_break' && record.current_break_start) {
    const brkStartDate = parseISTDate(record.current_break_start);
    if (brkStartDate) {
      if (outMs < brkStartDate.getTime()) {
        return {
          valid: false,
          error: `Corrected check-out time cannot be earlier than the active break start (${formatTime(record.current_break_start)} IST).`,
        };
      }
      breakSec += Math.floor((outMs - brkStartDate.getTime()) / 1000);
    }
  }

  const totalSec = Math.floor((outMs - inMs) / 1000);
  const netSec = Math.max(0, totalSec - breakSec);

  const trimmedReason = (reason || '').trim();
  const reasonError =
    trimmedReason.length < 5
      ? 'Audit reason is mandatory and must be at least 5 characters.'
      : '';

  return {
    valid: !reasonError,
    timeValid: true,
    checkoutIso,
    netSeconds: netSec,
    breakSeconds: breakSec,
    error: reasonError,
  };
}

function CorrectCheckoutForm({ record, onClose, onSuccess }) {
  const { user, profile } = useAuth();
  const rawRole = (profile?.role ?? user?.user_metadata?.role ?? '')
    .toString()
    .trim()
    .toLowerCase();
  const role = normalizeRole(rawRole);
  const isSelfBlocked = Boolean(
    user?.id && record?.user_id === user.id && !isAdminOrSuperAdmin(role)
  );

  const [checkoutLocal, setCheckoutLocal] = useState(() =>
    toISTDateTimeLocalValue(record.clock_out || new Date().toISOString())
  );
  const [reason, setReason] = useState('');
  const [step, setStep] = useState('edit'); // 'edit' | 'confirm' | 'success'
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const submittingRef = useRef(false);

  const employeeName = record.employeeName || record.full_name || record.name || 'Employee';
  const employeeCode = record.employeeCode || record.employee_code || 'Not available';
  const department = record.department || 'Unassigned';
  const isAlreadyCorrected =
    record.close_type === 'hr_corrected' || record.close_type === 'corrected';

  const preview = useMemo(() => {
    return validateCheckoutSelection(record, checkoutLocal, reason);
  }, [record, checkoutLocal, reason]);

  const trimmedReason = reason.trim();
  const reasonCount = trimmedReason.length;

  const handleReviewClick = (e) => {
    e.preventDefault();
    if (isSelfBlocked || submittingRef.current) return;

    const validation = validateCheckoutSelection(record, checkoutLocal, reason);
    if (!validation.timeValid) {
      setError(validation.error);
      return;
    }
    if (!validation.valid) {
      setError(validation.error);
      return;
    }

    setError('');
    setStep('confirm');
  };

  const handleConfirmSave = async () => {
    if (isSelfBlocked || submittingRef.current) return;

    const validation = validateCheckoutSelection(record, checkoutLocal, reason);
    if (!validation.valid) {
      setError(validation.error);
      setStep('edit');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setError('');

    try {
      const { data, error: rpcErr } = await hrCorrectAttendance({
        attendanceId: record.id,
        clockOut: validation.checkoutIso,
        reason: trimmedReason,
      });

      if (rpcErr) {
        setError(rpcErr.message || 'Failed to update check-out time.');
        setStep('edit');
        return;
      }

      const msg = `Check-out updated for ${employeeName} (${formatDateTimeIST(data?.clock_out || validation.checkoutIso)} IST).`;
      setSuccessMessage(msg);
      setStep('success');

      if (typeof onSuccess === 'function') {
        await onSuccess(data, msg);
      }
    } catch (err) {
      setError(err?.message || 'Unexpected error saving correction.');
      setStep('edit');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (step === 'success') {
    return (
      <div className="space-y-4 text-xs">
        <div className="p-4 rounded-xl bg-good/15 border border-good/30 text-good flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold text-sm text-ink">Correction Saved Successfully</p>
            <p className="text-xs text-good">{successMessage}</p>
            <p className="text-[11px] text-muted">
              An immutable audit trail entry has been recorded without overwriting prior history.
            </p>
          </div>
        </div>
        <div className="flex justify-end">
          <Button variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs">
      {/* Employee & Shift Context */}
      <div className="p-3.5 rounded-xl bg-surface2/80 border border-line grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div>
          <span className="eyebrow">Employee</span>
          <p className="font-semibold text-ink truncate" title={employeeName}>
            {employeeName}
          </p>
        </div>
        <div>
          <span className="eyebrow">Employee Code</span>
          <p className="font-data font-semibold text-ink">{employeeCode}</p>
        </div>
        <div>
          <span className="eyebrow">Department</span>
          <p className="text-ink truncate" title={department}>
            {department}
          </p>
        </div>
        <div>
          <span className="eyebrow">Attendance Date</span>
          <p className="font-semibold text-ink">{formatDateDisplay(record.work_date)}</p>
        </div>
      </div>

      {isSelfBlocked && (
        <div className="p-3 rounded-xl bg-bad/15 border border-bad/30 text-bad flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Self-Correction Not Permitted</p>
            <p className="text-[11px] mt-0.5">
              HR users cannot correct their own attendance records. Please ask an Administrator to review this shift.
            </p>
          </div>
        </div>
      )}

      {isAlreadyCorrected && !isSelfBlocked && (
        <div className="p-3 rounded-xl bg-info/10 border border-info/30 text-info text-[11px] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-ink">
              This record has already been corrected by HR
            </p>
            <p className="text-muted mt-0.5">
              Current check-out:{' '}
              <span className="font-data text-ink">
                {record.clock_out
                  ? `${formatDateTimeIST(record.clock_out)} IST`
                  : 'No previous check-out'}
              </span>
              {record.correction_reason
                ? ` • Last reason: "${record.correction_reason}"`
                : ''}
              . Submitting a new correction preserves all previous audit entries.
            </p>
          </div>
        </div>
      )}

      {/* Shift Metrics & Net Work Preview */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3 rounded-xl bg-surface2 border border-line space-y-1">
          <span className="eyebrow">Original Clock In (IST)</span>
          <p className="font-data font-bold text-ink">
            {formatDateTimeIST(record.clock_in) || 'Not available'}
          </p>
        </div>
        <div className="p-3 rounded-xl bg-surface2 border border-line space-y-1">
          <span className="eyebrow">Total Break</span>
          <p className="font-data font-bold text-warn">
            {formatSecondsToFriendly(preview.breakSeconds ?? record.total_break_seconds ?? 0)}
          </p>
          <p className="text-[10px] font-data text-muted">
            {formatSecondsToHHMMSS(preview.breakSeconds ?? record.total_break_seconds ?? 0)}
          </p>
        </div>
        <div className="p-3 rounded-xl bg-surface2 border border-line space-y-1">
          <span className="eyebrow">Net Work Preview</span>
          <p className={`font-data font-bold ${preview.timeValid ? 'text-good' : 'text-bad'}`}>
            {preview.timeValid ? formatSecondsToHHMMSS(preview.netSeconds) : 'Invalid'}
          </p>
          <p className="text-[10px] font-data text-muted">
            {preview.timeValid ? formatSecondsToFriendly(preview.netSeconds) : 'Fix check-out time'}
          </p>
        </div>
      </div>

      {record.status === 'on_break' && record.current_break_start && (
        <div className="p-2.5 rounded-xl bg-warn/10 border border-warn/30 text-warn text-[11px]">
          Employee is currently on break (started {formatDateTimeIST(record.current_break_start)} IST). The active break will be closed at your corrected check-out time.
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-bad/15 border border-bad/30 text-bad text-xs flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {step === 'edit' ? (
        <form onSubmit={handleReviewClick} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="correct-checkout-ist" className="block font-semibold text-ink">
              Corrected Check-Out Time (IST, Asia/Kolkata) <span className="text-bad">*</span>
            </label>
            <input
              id="correct-checkout-ist"
              type="datetime-local"
              value={checkoutLocal}
              onChange={(e) => {
                setCheckoutLocal(e.target.value);
                if (error) setError('');
              }}
              max={toISTDateTimeLocalValue(new Date())}
              disabled={isSelfBlocked || submitting}
              required
              className="w-full px-3.5 py-2 rounded-xl bg-surface2 border border-line text-sm text-ink font-mono focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50"
            />
            <p className="text-[11px] text-muted flex items-center gap-1.5">
              <Clock className="w-3 h-3 text-accent" />
              <span>
                Selected IST:{' '}
                <strong className="font-data text-ink">
                  {preview.checkoutIso
                    ? `${formatDateTimeIST(preview.checkoutIso)} IST`
                    : 'Not available'}
                </strong>
              </span>
            </p>
            {!preview.timeValid && preview.error && (
              <p className="text-[11px] text-bad">{preview.error}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="correct-checkout-reason" className="block font-semibold text-ink">
                Audit Reason <span className="text-bad">*</span>
              </label>
              <span
                className={`text-[10px] font-data ${
                  reasonCount >= 5 ? 'text-good' : 'text-muted'
                }`}
              >
                {reasonCount}/5 min chars
              </span>
            </div>
            <textarea
              id="correct-checkout-reason"
              rows={3}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (error) setError('');
              }}
              placeholder="Explain why check-out is being corrected (minimum 5 characters)..."
              disabled={isSelfBlocked || submitting}
              required
              className="w-full p-3 rounded-xl bg-surface2 border border-line text-xs text-ink focus:outline-none focus:ring-2 focus:ring-accent disabled:opacity-50"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              icon={CheckCircle2}
              disabled={isSelfBlocked || submitting || !preview.timeValid || reasonCount < 5}
            >
              Review &amp; Confirm
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-warn/10 border border-warn/30 space-y-3">
            <div className="flex items-center gap-2 text-warn font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Confirm Attendance Check-Out Correction</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
              <div className="p-2.5 rounded-lg bg-surface2/90 border border-line">
                <span className="eyebrow">Previous Check-Out</span>
                <p className="font-data text-muted mt-0.5">
                  {record.clock_out
                    ? `${formatDateTimeIST(record.clock_out)} IST`
                    : 'No previous check-out'}
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-surface2/90 border border-good/30">
                <span className="eyebrow text-good">New Check-Out (IST)</span>
                <p className="font-data font-semibold text-ink mt-0.5 flex items-center gap-1">
                  <ArrowRight className="w-3 h-3 text-good shrink-0" />
                  <span>{formatDateTimeIST(preview.checkoutIso)} IST</span>
                </p>
              </div>
            </div>

            <div className="p-2.5 rounded-lg bg-surface2/90 border border-line text-[11px] space-y-1">
              <p className="text-muted">
                Net Work After Correction:{' '}
                <strong className="font-data text-good">
                  {formatSecondsToFriendly(preview.netSeconds)} ({formatSecondsToHHMMSS(preview.netSeconds)})
                </strong>{' '}
                &bull; Break:{' '}
                <strong className="font-data text-warn">
                  {formatSecondsToFriendly(preview.breakSeconds)}
                </strong>
              </p>
              <p className="text-muted">
                Audit Reason: <strong className="text-ink">{trimmedReason}</strong>
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setStep('edit')}
              disabled={submitting}
            >
              Back to Edit
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              icon={CheckCircle2}
              onClick={handleConfirmSave}
              disabled={submitting || isSelfBlocked}
            >
              {submitting ? 'Saving Correction...' : 'Confirm & Save'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function CorrectCheckoutModal({ isOpen, record, onClose, onSuccess }) {
  if (!record) return null;

  const employeeName = record.employeeName || record.full_name || record.name || 'Employee';
  const employeeCode = record.employeeCode || record.employee_code;
  const department = record.department || 'Unassigned';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Correct Check-Out — ${employeeName}${employeeCode ? ` (${employeeCode})` : ''}`}
      subtitle={`${department} • Attendance Date: ${formatDateDisplay(record.work_date)} (IST)`}
      maxWidth="max-w-xl"
    >
      {isOpen && (
        <CorrectCheckoutForm
          key={`${record.id}-${record.updated_at || record.clock_out || ''}`}
          record={record}
          onClose={onClose}
          onSuccess={onSuccess}
        />
      )}
    </Modal>
  );
}

export default CorrectCheckoutModal;
