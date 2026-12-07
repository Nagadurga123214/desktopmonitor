import { useEffect } from 'react';
import { useAuth } from '../context/useAuth';
import { useIdleTracker } from './useIdleTracker';

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

/**
 * Mounted once in DashboardLayout.
 * Refreshes today's attendance state cleanly on login/app load and every 15 minutes
 * without silently mutating active shifts.
 */
export function useStaleShiftGuard() {
  const { user } = useAuth();
  const { refreshAttendanceRecord, markStaleCheckComplete } = useIdleTracker();
  const userId = user?.id || null;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;

    async function runCheck(isInitial = false) {
      try {
        if (!cancelled && typeof refreshAttendanceRecord === 'function') {
          await refreshAttendanceRecord();
        }
      } catch (err) {
        console.warn('[StaleShiftGuard] Unexpected error:', err);
      } finally {
        if (isInitial && !cancelled && typeof markStaleCheckComplete === 'function') {
          markStaleCheckComplete(userId);
        }
      }
    }

    runCheck(true);

    const timer = setInterval(() => {
      if (!cancelled) {
        runCheck(false);
      }
    }, FIFTEEN_MINUTES_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [userId, refreshAttendanceRecord, markStaleCheckComplete]);
}
