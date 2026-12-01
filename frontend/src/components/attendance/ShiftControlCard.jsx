import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Play,
  Coffee,
  PlayCircle,
  CheckCircle2,
  Clock,
  Timer,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  ArrowRight,
} from 'lucide-react';
import { Badge } from '../common/Badge';
import { Button } from '../common/Button';
import { EndWorkConfirmModal } from './EndWorkConfirmModal';
import { useShiftControls } from '../../hooks/useShiftControls';
import {
  formatSecondsToHHMMSS,
  formatSecondsToFriendly,
  formatTime,
  formatDateDisplay,
  getLocalTodayDateString,
} from '../../lib/attendanceService';

export function ShiftControlCard() {
  const {
    todayRecord,
    status,
    statusConfig,
    liveWorkSeconds,
    liveBreakSeconds,
    breakCount,
    isOvernightActive,
    isStaleWarning,
    staleWarningMessage,
    staleCheckPending,
    attendanceLoading,
    attendanceError,
    actionLoading,
    activeAction,
    actionError,
    actionSuccess,
    clearFeedback,
    executeAction,
    refreshAttendanceRecord,
  } = useShiftControls();

  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await refreshAttendanceRecord();
    } finally {
      setRetrying(false);
    }
  };

  const handleConfirmEndWork = async () => {
    const ok = await executeAction('end_work');
    if (ok) {
      setConfirmEndOpen(false);
    }
  };

  const displayDate = formatDateDisplay(todayRecord?.work_date || getLocalTodayDateString());

  if (attendanceLoading && !todayRecord) {
    return (
      <div className="card p-5 animate-pulse space-y-4">
        <div className="flex items-center justify-between">
          <div className="h-4 w-44 bg-surface2 rounded" />
          <div className="h-5 w-24 bg-surface2 rounded-full" />
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-16 rounded-xl bg-surface2 border border-line" />
          ))}
        </div>
      </div>
    );
  }

  if (attendanceError && !todayRecord) {
    return (
      <div className="card p-5 border-bad/30 bg-bad/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-bad shrink-0 mt-0.5" />
          <div>
            <h3 className="card-title !text-sm text-bad">Unable to Load Shift Status</h3>
            <p className="text-xs text-bad/90 mt-1">{attendanceError}</p>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={RefreshCw}
          onClick={handleRetry}
          disabled={retrying}
          className="shrink-0 self-end sm:self-center"
        >
          {retrying ? 'Retrying...' : 'Retry'}
        </Button>
      </div>
    );
  }

  return (
    <>
      <div className="card p-5 space-y-4">
        {/* Card Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-line">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="p-2 rounded-full bg-accent/15 text-accent border border-accent/25">
              <Clock className="w-4 h-4" strokeWidth={1.8} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="card-title !text-base">Today&apos;s Shift Controls</h2>
                <Badge variant={statusConfig.badgeVariant} size="sm" pulse={statusConfig.pulse}>
                  {statusConfig.label}
                </Badge>
                {isOvernightActive && (
                  <span className="chip !text-[10px] text-warn font-semibold">
                    Overnight Shift
                  </span>
                )}
              </div>
              <p className="card-sub !text-[11px]">
                {displayDate} (IST) &bull; Live check-in, break &amp; check-out tracker
              </p>
            </div>
          </div>

          <Link
            to="/attendance"
            className="text-xs text-accent hover:underline inline-flex items-center gap-1 font-semibold self-start sm:self-center"
          >
            <span>Attendance Details</span>
            <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.8} />
          </Link>
        </div>

        {/* Stale Shift Warning (>12h active) */}
        {isStaleWarning && (
          <div className="p-3 rounded-xl bg-warn/15 border border-warn/30 text-warn text-xs flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{staleWarningMessage}</span>
          </div>
        )}

        {/* Inline Feedback Messages */}
        {actionError && (
          <div className="p-3 rounded-xl bg-bad/15 border border-bad/30 text-bad text-xs flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{actionError}</span>
            </div>
            <button
              type="button"
              onClick={clearFeedback}
              className="text-bad hover:text-ink text-xs font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {actionSuccess && (
          <div className="p-3 rounded-xl bg-good/15 border border-good/30 text-good text-xs flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{actionSuccess}</span>
            </div>
            <button
              type="button"
              onClick={clearFeedback}
              className="text-good hover:text-ink text-xs font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Shift Metrics + Contextual Action Controls */}
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_auto] gap-4 items-center">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-tpl bg-surface2 border border-line space-y-1">
              <span className="eyebrow flex items-center gap-1">
                <Clock className="w-3 h-3 text-accent" />
                Check-in (IST)
              </span>
              <p className="font-data text-sm sm:text-base font-bold text-ink">
                {todayRecord?.clock_in ? formatTime(todayRecord.clock_in) : '--:--'}
              </p>
            </div>

            <div className="p-3 rounded-tpl bg-surface2 border border-line space-y-1">
              <span className="eyebrow flex items-center gap-1">
                <Timer className="w-3 h-3 text-good" />
                Net Work
              </span>
              <p className="font-data text-sm sm:text-base font-bold text-good tabular-nums">
                {formatSecondsToHHMMSS(liveWorkSeconds)}
              </p>
            </div>

            <div className="p-3 rounded-tpl bg-surface2 border border-line space-y-1">
              <span className="eyebrow flex items-center gap-1">
                <Coffee className="w-3 h-3 text-warn" />
                Total Break
              </span>
              <p className="font-data text-sm sm:text-base font-bold text-warn tabular-nums">
                {formatSecondsToHHMMSS(liveBreakSeconds)}
              </p>
            </div>

            <div className="p-3 rounded-tpl bg-surface2 border border-line space-y-1">
              <span className="eyebrow">Breaks</span>
              <p className="font-data text-sm sm:text-base font-bold text-ink">
                {breakCount} {breakCount === 1 ? 'break' : 'breaks'}
              </p>
            </div>
          </div>

          {/* Action Buttons by Status */}
          <div className="flex flex-wrap items-center gap-2.5">
            {status === 'not_started' && (
              <Button
                variant="primary"
                size="md"
                icon={Play}
                onClick={() => executeAction('start_work')}
                disabled={actionLoading || staleCheckPending}
              >
                {staleCheckPending
                  ? 'Checking shift...'
                  : activeAction === 'start_work'
                  ? 'Starting...'
                  : 'Start Work'}
              </Button>
            )}

            {status === 'working' && (
              <>
                <Button
                  variant="secondary"
                  size="md"
                  icon={Coffee}
                  onClick={() => executeAction('start_break')}
                  disabled={actionLoading}
                  className="!text-warn !border-warn/30"
                >
                  {activeAction === 'start_break' ? 'Starting Break...' : 'Start Break'}
                </Button>
                <Button
                  variant="danger"
                  size="md"
                  icon={CheckCircle2}
                  onClick={() => setConfirmEndOpen(true)}
                  disabled={actionLoading}
                >
                  End Work
                </Button>
              </>
            )}

            {status === 'on_break' && (
              <>
                <Button
                  variant="secondary"
                  size="md"
                  icon={PlayCircle}
                  onClick={() => executeAction('end_break')}
                  disabled={actionLoading}
                  className="!text-good !border-good/30"
                >
                  {activeAction === 'end_break' ? 'Resuming...' : 'End Break'}
                </Button>
                <span title="End your break first" className="inline-flex">
                  <Button
                    variant="danger"
                    size="md"
                    icon={CheckCircle2}
                    disabled
                    title="End your break first"
                  >
                    End Work
                  </Button>
                </span>
              </>
            )}

            {status === 'completed' && (
              <div className="px-4 py-2.5 rounded-tpl bg-info/10 border border-info/30 text-xs text-info space-y-0.5">
                <p className="font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Shift completed
                </p>
                <p className="text-[11px] text-muted font-data">
                  Out: {formatTime(todayRecord?.clock_out)} &bull; Net:{' '}
                  {formatSecondsToFriendly(liveWorkSeconds)}
                </p>
              </div>
            )}
          </div>
        </div>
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

export default ShiftControlCard;
