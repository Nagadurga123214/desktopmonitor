import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAuth } from '../context/useAuth';
import { useIdleTracker } from './useIdleTracker';
import {
  performAttendanceAction,
  computeLiveWorkDuration,
  computeLiveBreakDuration,
  getLocalTodayDateString,
} from '../lib/attendanceService';

export const SHIFT_STATUS_CONFIG = {
  not_started: {
    label: 'Not Started',
    badgeVariant: 'neutral',
    pulse: false,
    dotClass: 'bg-muted',
  },
  working: {
    label: 'Working',
    badgeVariant: 'active',
    pulse: true,
    dotClass: 'bg-good shadow-[0_0_8px_var(--color-good)]',
  },
  on_break: {
    label: 'On Break',
    badgeVariant: 'idle',
    pulse: true,
    dotClass: 'bg-warn animate-pulse',
  },
  completed: {
    label: 'Completed',
    badgeVariant: 'info',
    pulse: false,
    dotClass: 'bg-info',
  },
};

const ACTION_SUCCESS_MESSAGES = {
  start_work: 'Work session started. Timer active.',
  start_break: 'Break started. Work timer paused.',
  end_break: 'Break ended. Work timer resumed.',
  end_work: 'Work session ended. Shift completed for today.',
};

const ALREADY_STATE_REGEX = /already\s+(started|ended)|already\s+in\s+progress/i;

export function useShiftControls() {
  const { user } = useAuth();
  const {
    todayRecord,
    attendanceLoading,
    attendanceError,
    staleCheckPending,
    refreshAttendanceRecord,
    applyAttendanceRecord,
  } = useIdleTracker();

  const [now, setNow] = useState(() => new Date());
  const [actionLoading, setActionLoading] = useState(false);
  const [activeAction, setActiveAction] = useState(null);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');

  const submittingRef = useRef(false);
  const successTimerRef = useRef(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => {
      clearInterval(timer);
      if (successTimerRef.current) {
        clearTimeout(successTimerRef.current);
      }
    };
  }, []);

  const status = todayRecord?.status || 'not_started';
  const statusConfig = SHIFT_STATUS_CONFIG[status] || SHIFT_STATUS_CONFIG.not_started;

  const liveWorkSeconds = useMemo(
    () => computeLiveWorkDuration(todayRecord, now),
    [todayRecord, now]
  );

  const liveBreakSeconds = useMemo(
    () => computeLiveBreakDuration(todayRecord, now),
    [todayRecord, now]
  );

  const todayIST = getLocalTodayDateString();
  const isOvernightActive = Boolean(
    todayRecord &&
      (status === 'working' || status === 'on_break') &&
      todayRecord.work_date &&
      todayRecord.work_date < todayIST
  );

  const elapsedShiftMs =
    (status === 'working' || status === 'on_break') && todayRecord?.clock_in
      ? Math.max(0, now.getTime() - new Date(todayRecord.clock_in).getTime())
      : 0;
  const runningHours = Math.floor(elapsedShiftMs / 3600000);
  const isStaleWarning = elapsedShiftMs > 12 * 3600 * 1000;
  const staleWarningMessage = isStaleWarning
    ? `Your shift has been running for ${runningHours}h. If you forgot to end work, contact HR. It will auto-close at 14h.`
    : '';

  const breaksList = useMemo(
    () => (Array.isArray(todayRecord?.breaks) ? todayRecord.breaks : []),
    [todayRecord]
  );

  const clearFeedback = useCallback(() => {
    setActionError('');
    setActionSuccess('');
  }, []);

  const executeAction = useCallback(
    async (action) => {
      if (!user?.id || submittingRef.current) return false;

      submittingRef.current = true;
      setActionLoading(true);
      setActiveAction(action);
      setActionError('');
      setActionSuccess('');

      if (successTimerRef.current) {
        clearTimeout(successTimerRef.current);
      }

      try {
        const result = await performAttendanceAction(user.id, action);

        if (result?.data && typeof applyAttendanceRecord === 'function') {
          applyAttendanceRecord(result.data);
        }

        if (typeof refreshAttendanceRecord === 'function') {
          await refreshAttendanceRecord();
        }

        setActionSuccess(ACTION_SUCCESS_MESSAGES[action] || 'Attendance updated.');
        successTimerRef.current = setTimeout(() => {
          setActionSuccess('');
        }, 4000);

        return true;
      } catch (err) {
        const msg = err?.message || 'Failed to update attendance.';
        if (ALREADY_STATE_REGEX.test(msg) && typeof refreshAttendanceRecord === 'function') {
          await refreshAttendanceRecord();
        }
        setActionError(msg);
        return false;
      } finally {
        submittingRef.current = false;
        setActionLoading(false);
        setActiveAction(null);
      }
    },
    [user, applyAttendanceRecord, refreshAttendanceRecord]
  );

  return {
    todayRecord,
    status,
    statusConfig,
    liveWorkSeconds,
    liveBreakSeconds,
    breaksList,
    breakCount: breaksList.length + (status === 'on_break' && todayRecord?.current_break_start ? 1 : 0),
    isOvernightActive,
    isStaleWarning,
    runningHours,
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
  };
}
