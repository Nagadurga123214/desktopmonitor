import { Modal } from '../common/Modal';
import { Badge } from '../common/Badge';
import {
  computeLiveWorkDuration,
  computeLiveBreakDuration,
  formatSecondsToHHMMSS,
  formatSecondsToFriendly,
  formatTime,
} from '../../lib/attendanceService';

export function ShiftDetailsModal({ employee, now, onClose, titlePrefix = 'Attendance Details' }) {
  if (!employee) return null;

  return (
    <Modal
      isOpen={Boolean(employee)}
      onClose={onClose}
      title={`${titlePrefix} — ${employee.fullName}`}
      subtitle={`${employee.department}${employee.employeeCode ? ` • ${employee.employeeCode}` : ''} • Work Date: ${employee.workDate}`}
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4 text-xs">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 rounded-xl bg-surface2 border border-line space-y-1">
            <span className="eyebrow">Clock In</span>
            <p className="font-data font-bold text-ink">
              {employee.clockIn ? formatTime(employee.clockIn) : '--:--'}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-surface2 border border-line space-y-1">
            <span className="eyebrow">Clock Out</span>
            <p className="font-data font-bold text-ink">
              {employee.clockOut
                ? formatTime(employee.clockOut)
                : employee.status === 'working' || employee.status === 'on_break'
                ? 'In Progress'
                : '--:--'}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-surface2 border border-line space-y-1">
            <span className="eyebrow">Total Break</span>
            <p className="font-data font-bold text-warn">
              {employee.attendance
                ? formatSecondsToFriendly(computeLiveBreakDuration(employee.attendance, now))
                : '0m'}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-surface2 border border-line space-y-1">
            <span className="eyebrow">Net Work</span>
            <p className="font-data font-bold text-good">
              {employee.attendance
                ? formatSecondsToHHMMSS(computeLiveWorkDuration(employee.attendance, now))
                : '--:--:--'}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <h4 className="eyebrow">Break Intervals</h4>
          {employee.breaks.length === 0 && !employee.currentBreakStart ? (
            <p className="text-muted py-4 text-center bg-surface2/50 rounded-xl border border-line">
              No breaks logged for this shift.
            </p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {employee.breaks.map((brk, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between p-3 rounded-xl bg-surface2 border border-line"
                >
                  <div>
                    <span className="font-semibold text-ink">
                      Break #{brk.break_number || idx + 1}
                    </span>
                    <p className="text-[11px] text-muted font-data">
                      {formatTime(brk.start_time || brk.start)} &rarr; {formatTime(brk.end_time || brk.end)}
                    </p>
                  </div>
                  <span className="font-data font-semibold text-warn">
                    {formatSecondsToFriendly(brk.duration_seconds)}
                  </span>
                </div>
              ))}
              {employee.status === 'on_break' && employee.currentBreakStart && (
                <div className="flex items-center justify-between p-3 rounded-xl bg-warn/10 border border-warn/30">
                  <div>
                    <span className="font-semibold text-warn">
                      Break #{employee.breaks.length + 1} (Ongoing)
                    </span>
                    <p className="text-[11px] text-muted font-data">
                      Started at {formatTime(employee.currentBreakStart)}
                    </p>
                  </div>
                  <Badge variant="idle" size="sm" pulse>
                    Active Break
                  </Badge>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

export default ShiftDetailsModal;
