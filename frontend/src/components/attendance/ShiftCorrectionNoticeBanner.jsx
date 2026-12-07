import { useState, useEffect } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { useIdleTracker } from '../../hooks/useIdleTracker';
import {
  getAttendanceHistory,
  formatDateDisplay,
  formatTime,
} from '../../lib/attendanceService';

function getDismissKey(rec) {
  if (!rec?.id) return null;
  const stamp = rec.corrected_at || rec.clock_out || rec.updated_at || '';
  return `dm_dismissed_notice_${rec.id}_${rec.close_type || (rec.auto_closed ? 'auto' : '')}_${stamp}`;
}

export function ShiftCorrectionNoticeBanner() {
  const { user } = useAuth();
  const { todayRecord } = useIdleTracker();
  const [noticeRecord, setNoticeRecord] = useState(null);
  const [dismissedKey, setDismissedKey] = useState('');

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;

    async function loadLatest() {
      try {
        const { data, error } = await getAttendanceHistory(user.id, 1);
        if (cancelled) return;
        if (error || !data || data.length === 0) {
          setNoticeRecord(null);
          return;
        }
        const latest = data[0];
        if (
          latest.auto_closed === true ||
          latest.close_type === 'hr_corrected' ||
          latest.close_type === 'corrected'
        ) {
          setNoticeRecord(latest);
        } else {
          setNoticeRecord(null);
        }
      } catch {
        // Non-blocking notice banner
      }
    }

    loadLatest();

    return () => {
      cancelled = true;
    };
  }, [
    user,
    todayRecord?.id,
    todayRecord?.status,
    todayRecord?.close_type,
    todayRecord?.auto_closed,
    todayRecord?.corrected_at,
  ]);

  if (!noticeRecord) return null;

  const key = getDismissKey(noticeRecord);
  let alreadyDismissed = false;
  if (key) {
    if (dismissedKey === key) {
      alreadyDismissed = true;
    } else {
      try {
        alreadyDismissed = window.localStorage.getItem(key) === '1';
      } catch {
        alreadyDismissed = false;
      }
    }
  }

  if (alreadyDismissed) return null;

  const handleDismiss = () => {
    if (key) {
      setDismissedKey(key);
      try {
        window.localStorage.setItem(key, '1');
      } catch {
        // Ignore storage restrictions
      }
    }
  };

  const isHrCorrected =
    noticeRecord.close_type === 'hr_corrected' ||
    noticeRecord.close_type === 'corrected';
  const dateLabel = formatDateDisplay(noticeRecord.work_date);
  const timeLabel = formatTime(noticeRecord.clock_out);

  return (
    <div
      className={`card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in ${
        isHrCorrected
          ? 'border-info/40 bg-info/10 text-info'
          : 'border-warn/40 bg-warn/10 text-warn'
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`p-2 rounded-full border shrink-0 mt-0.5 ${
            isHrCorrected
              ? 'bg-info/20 border-info/30 text-info'
              : 'bg-warn/20 border-warn/30 text-warn'
          }`}
        >
          {isHrCorrected ? (
            <CheckCircle2 className="w-4 h-4" strokeWidth={1.8} />
          ) : (
            <AlertTriangle className="w-4 h-4" strokeWidth={1.8} />
          )}
        </div>
        <div className="text-xs space-y-0.5">
          <p className="font-semibold text-ink">
            {isHrCorrected
              ? `Your shift on ${dateLabel} was corrected by HR: ${noticeRecord.correction_reason || 'Check-out updated'}`
              : `Your shift on ${dateLabel} was auto-closed at ${timeLabel} IST`}
          </p>
          <p className="text-[11px] text-muted">
            {isHrCorrected
              ? `Updated check-out time: ${timeLabel} IST`
              : 'No check-out was recorded within 14 hours. Contact HR if your actual check-out time differed.'}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Dismiss notice"
        className="self-end sm:self-center p-1.5 rounded-full text-muted hover:text-ink hover:bg-surface-hover transition-colors cursor-pointer"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

export default ShiftCorrectionNoticeBanner;
