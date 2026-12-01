import { CheckCircle2 } from 'lucide-react';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import { formatSecondsToHHMMSS, formatTime } from '../../lib/attendanceService';

export function EndWorkConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  todayRecord,
  liveWorkSeconds,
  actionLoading,
  activeAction,
  actionError,
}) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !actionLoading && onClose()}
      title="Confirm End Work"
      subtitle="Are you sure you want to conclude your work shift for today?"
      maxWidth="max-w-md"
    >
      <div className="space-y-4 text-xs">
        <div className="grid grid-cols-2 gap-3">
          <div className="p-3 rounded-xl bg-surface2 border border-line space-y-1">
            <span className="eyebrow">Clock In (IST)</span>
            <p className="font-data font-bold text-ink">
              {formatTime(todayRecord?.clock_in)}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-surface2 border border-line space-y-1">
            <span className="eyebrow">Net Work</span>
            <p className="font-data font-bold text-good">
              {formatSecondsToHHMMSS(liveWorkSeconds)}
            </p>
          </div>
        </div>

        {actionError && (
          <div className="p-3 rounded-xl bg-bad/15 border border-bad/30 text-bad text-xs">
            {actionError}
          </div>
        )}

        <p className="text-muted">
          Once ended, your shift is marked as completed for today and idle tracking will stop.
        </p>

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={onClose}
            disabled={actionLoading}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            size="sm"
            icon={CheckCircle2}
            onClick={onConfirm}
            disabled={actionLoading}
          >
            {activeAction === 'end_work' ? 'Ending Shift...' : 'Confirm End Work'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export default EndWorkConfirmModal;
