import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  Play,
  Coffee,
  PlayCircle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  AlertCircle,
  AlertTriangle,
} from 'lucide-react';
import { EndWorkConfirmModal } from './EndWorkConfirmModal';
import { useShiftControls } from '../../hooks/useShiftControls';
import {
  formatSecondsToHHMMSS,
  formatTime,
} from '../../lib/attendanceService';

export function ShiftControlPill() {
  const {
    todayRecord,
    status,
    statusConfig,
    liveWorkSeconds,
    isStaleWarning,
    staleWarningMessage,
    staleCheckPending,
    attendanceLoading,
    actionLoading,
    activeAction,
    actionError,
    clearFeedback,
    executeAction,
    recheckinStatus,
    recheckinSubmitting,
    submitRecheckinRequest,
  } = useShiftControls();

  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const containerRef = useRef(null);
  const pillRecheckinStatus = recheckinStatus?.request?.status || null;
  const canApprovedPillCheckin = Boolean(
    status === 'completed' && recheckinStatus?.can_check_in && pillRecheckinStatus === 'approved'
  );

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [menuOpen]);

  const handlePrimaryAction = async () => {
    if (status === 'not_started') {
      await executeAction('start_work');
    } else if (status === 'working') {
      await executeAction('start_break');
    } else if (status === 'on_break') {
      await executeAction('end_break');
    }
  };

  const handleConfirmEndWork = async () => {
    const ok = await executeAction('end_work');
    if (ok) {
      setConfirmEndOpen(false);
      setMenuOpen(false);
    }
  };

  const primaryLabel =
    status === 'not_started'
      ? activeAction === 'start_work'
        ? 'Starting...'
        : 'Start Work'
      : status === 'working'
      ? activeAction === 'start_break'
        ? 'Pausing...'
        : 'Start Break'
      : status === 'on_break'
      ? activeAction === 'end_break'
        ? 'Resuming...'
        : 'End Break'
      : null;

  const PrimaryIcon =
    status === 'not_started'
      ? Play
      : status === 'working'
      ? Coffee
      : PlayCircle;

  return (
    <>
      <div ref={containerRef} className="relative hidden sm:inline-flex items-center">
        <div className="inline-flex items-center gap-2 pl-3 pr-1.5 py-1 rounded-full bg-surface2 border border-line text-xs">
          {/* Status Dot + Running Work Timer */}
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${statusConfig.dotClass}`}
            title={`Shift Status: ${statusConfig.label}`}
          />
          <span className="font-mono tabular-nums font-semibold text-ink">
            {attendanceLoading && !todayRecord
              ? '--:--:--'
              : formatSecondsToHHMMSS(liveWorkSeconds)}
          </span>

          {/* Primary Contextual Action */}
          {primaryLabel ? (
            <button
              type="button"
              onClick={handlePrimaryAction}
              disabled={actionLoading || staleCheckPending || (attendanceLoading && !todayRecord)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                status === 'not_started'
                  ? 'bg-accent text-on-accent hover:opacity-90'
                  : status === 'working'
                  ? 'bg-warn/15 text-warn border border-warn/30 hover:bg-warn/25'
                  : 'bg-good/15 text-good border border-good/30 hover:bg-good/25'
              }`}
            >
              <PrimaryIcon className="w-3 h-3" strokeWidth={2} />
              <span>{staleCheckPending && status === 'not_started' ? 'Checking...' : primaryLabel}</span>
            </button>
          ) : canApprovedPillCheckin ? (
            <button
              type="button"
              onClick={() => executeAction('start_work')}
              disabled={actionLoading}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-good text-bg hover:opacity-90 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3 h-3" strokeWidth={2} />
              <span>Check In</span>
            </button>
          ) : pillRecheckinStatus === 'pending' ? (
            <span className="px-2 py-0.5 rounded-full bg-warn/15 text-warn border border-warn/30 text-[10px] font-semibold">
              Pending HR
            </span>
          ) : pillRecheckinStatus === 'rejected' ? (
            <span className="px-2 py-0.5 rounded-full bg-bad/15 text-bad border border-bad/30 text-[10px] font-semibold">
              Rejected
            </span>
          ) : (
            <button
              type="button"
              onClick={submitRecheckinRequest}
              disabled={recheckinSubmitting}
              className="px-2 py-0.5 rounded-full bg-info/15 text-info border border-info/30 text-[10px] font-semibold hover:bg-info/25 cursor-pointer disabled:opacity-50"
              title="Request HR approval for same-day re-check-in"
            >
              {recheckinSubmitting ? 'Sending...' : 'Re-Check-In'}
            </button>
          )}

          {isStaleWarning && (
            <span title={staleWarningMessage} className="text-warn flex items-center">
              <AlertTriangle className="w-3.5 h-3.5 animate-pulse" />
            </span>
          )}

          {/* Small Menu Trigger */}
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="p-1 rounded-full text-muted hover:text-ink hover:bg-surface-hover transition-colors cursor-pointer"
            aria-label="Shift options menu"
            aria-expanded={menuOpen}
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Dropdown Menu */}
        {menuOpen && (
          <div className="absolute right-0 top-full mt-2 w-64 card p-2.5 shadow-xl z-50 space-y-2 text-xs">
            <div className="px-2 py-1.5 border-b border-line space-y-0.5">
              <div className="flex items-center justify-between">
                <span className="eyebrow">Shift Status</span>
                <span className="font-semibold text-ink">{statusConfig.label}</span>
              </div>
              <p className="text-[11px] text-muted font-data">
                In: {todayRecord?.clock_in ? formatTime(todayRecord.clock_in) : '--:--'}
              </p>
            </div>

            {isStaleWarning && (
              <div className="p-2 rounded-lg bg-warn/15 border border-warn/30 text-warn text-[11px] flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{staleWarningMessage}</span>
              </div>
            )}

            {actionError && (
              <div className="p-2 rounded-lg bg-bad/15 border border-bad/30 text-bad text-[11px] flex items-start justify-between gap-1.5">
                <span className="flex items-start gap-1">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{actionError}</span>
                </span>
                <button
                  type="button"
                  onClick={clearFeedback}
                  className="text-bad hover:text-ink font-semibold cursor-pointer"
                >
                  &times;
                </button>
              </div>
            )}

            {(status === 'working' || status === 'on_break') && (
              <span
                title={status === 'on_break' ? 'End your break first' : undefined}
                className="block"
              >
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setConfirmEndOpen(true);
                  }}
                  disabled={actionLoading || status === 'on_break'}
                  title={status === 'on_break' ? 'End your break first' : undefined}
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left font-semibold text-bad hover:bg-bad/15 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    End Work
                  </span>
                  {status === 'on_break' && (
                    <span className="text-[10px] text-muted font-normal">Break active</span>
                  )}
                </button>
              </span>
            )}

            <Link
              to="/attendance"
              onClick={() => setMenuOpen(false)}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-ink hover:bg-surface2 transition-colors border-t border-line/60 pt-2"
            >
              <span>Open attendance details</span>
              <ExternalLink className="w-3.5 h-3.5 text-accent" />
            </Link>
          </div>
        )}
      </div>

      {/* End Work Confirmation Modal */}
      <EndWorkConfirmModal
        isOpen={confirmEndOpen}
        onClose={() => setConfirmEndOpen(false)}
        onConfirm={handleConfirmEndWork}
        todayRecord={todayRecord}
        liveWorkSeconds={liveWorkSeconds}
        actionLoading={actionLoading}
        activeAction={activeAction}
        actionError={actionError}
      />
    </>
  );
}

export default ShiftControlPill;
