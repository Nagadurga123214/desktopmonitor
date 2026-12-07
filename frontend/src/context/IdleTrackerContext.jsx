import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAuth } from './useAuth';
import { IdleTrackerContext } from './idleTrackerContextDef';
import { getTodayAttendance } from '../lib/attendanceService';
import {
  getActiveIdleSession,
  startIdleSession,
  endIdleSession,
  subscribeToIdleSessions,
} from '../lib/idleService';
import { notifyAlertsUpdated } from '../lib/alertsService';
import { apiRequest } from '../services/apiClient';
import { useScreenshotUploader } from '../hooks/useScreenshotUploader';
import { isScreenshotCapturePermitted } from '../lib/screenshotPolicy';

const IDLE_START_THRESHOLD_SECONDS = 60;
const IDLE_RESUME_THRESHOLD_SECONDS = 15;
const POLICY_REFRESH_MS = 60000;

export function IdleTrackerProvider({ children }) {
  const { user, profile } = useAuth();
  const [todayRecord, setTodayRecord] = useState(null);
  const [attendanceLoading, setAttendanceLoading] = useState(true);
  const [attendanceError, setAttendanceError] = useState(null);
  const [checkedUserId, setCheckedUserId] = useState(null);
  const [activeSession, setActiveSession] = useState(null);
  const [monitorSettings, setMonitorSettings] = useState(null);
  const [localIdleSeconds, setLocalIdleSeconds] = useState(0);
  const [lastActivityTimestamp, setLastActivityTimestamp] = useState(0);
  const [isIdleWarningActive, setIsIdleWarningActive] = useState(false);
  const [idleWarningDetails, setIdleWarningDetails] = useState(null);

  const lastActiveRef = useRef(0);
  const stage1TriggeredRef = useRef(false);
  const todayRecordRef = useRef(null);
  const activeSessionRef = useRef(null);
  const monitorSettingsRef = useRef(null);
  const startingSessionRef = useRef(false);
  const endingSessionRef = useRef(false);

  const acknowledgeLocalIdleWarning = useCallback(() => {
    setIsIdleWarningActive(false);
    setIdleWarningDetails(null);
    stage1TriggeredRef.current = true;
  }, []);

  useEffect(() => {
    todayRecordRef.current = todayRecord;
  }, [todayRecord]);

  useEffect(() => {
    activeSessionRef.current = activeSession;
  }, [activeSession]);

  useEffect(() => {
    monitorSettingsRef.current = monitorSettings;
  }, [monitorSettings]);

  const isAccountActive = Boolean(
    user?.id &&
      (profile?.account_status === 'approved' || profile?.account_status === 'active')
  );
  const isTracking = Boolean(isAccountActive && todayRecord?.status === 'working');
  const effectiveIdleSeconds = isTracking ? localIdleSeconds : 0;
  const screenshotsPermitted = Boolean(
    isTracking &&
      profile?.role === 'employee' &&
      isScreenshotCapturePermitted(monitorSettings)
  );

  // Screenshots only for active working employees when monitor_settings.screenshots_enabled === true
  useScreenshotUploader(
    screenshotsPermitted ? user : null,
    monitorSettings?.screenshot_interval_minutes || 5,
    screenshotsPermitted
  );

  const refreshAttendanceRecord = useCallback(async () => {
    if (!isAccountActive) {
      setTodayRecord(null);
      setActiveSession(null);
      setMonitorSettings(null);
      setAttendanceError(null);
      setAttendanceLoading(false);
      return null;
    }

    try {
      const [attRes, sessionRes, settingsRes] = await Promise.all([
        getTodayAttendance(user.id),
        getActiveIdleSession(user.id).catch(() => ({ data: null })),
        apiRequest('/settings/monitor').catch(() => null),
      ]);

      if (attRes?.error) {
        setAttendanceError(attRes.error.message || 'Failed to load attendance status.');
      } else {
        setAttendanceError(null);
        setTodayRecord(attRes?.data ?? null);
      }

      setActiveSession(sessionRes?.data ?? null);
      setMonitorSettings(settingsRes || null);

      return attRes?.data ?? null;
    } catch (err) {
      console.warn('[Idle Tracker] Attendance synchronization error:', err);
      setAttendanceError(err?.message || 'Failed to load attendance status.');
      return null;
    } finally {
      setAttendanceLoading(false);
    }
  }, [isAccountActive, user]);

  const applyAttendanceRecord = useCallback((record) => {
    setTodayRecord(record ?? null);
    setAttendanceError(null);
    setAttendanceLoading(false);
  }, []);

  useEffect(() => {
    if (!isAccountActive) {
      return;
    }
    let isCancelled = false;

    async function loadInitial() {
      try {
        const [attRes, sessionRes, settingsRes] = await Promise.all([
          getTodayAttendance(user.id),
          getActiveIdleSession(user.id).catch(() => ({ data: null })),
          apiRequest('/settings/monitor').catch(() => null),
        ]);
        if (!isCancelled) {
          if (attRes?.error) {
            setAttendanceError(attRes.error.message || 'Failed to load attendance status.');
          } else {
            setAttendanceError(null);
            setTodayRecord(attRes?.data ?? null);
          }
          setActiveSession(sessionRes?.data ?? null);
          setMonitorSettings(settingsRes || null);
        }
      } catch (err) {
        console.warn('[Idle Tracker] Attendance/Settings load error:', err);
        if (!isCancelled) {
          setMonitorSettings(null);
          setAttendanceError(err?.message || 'Failed to load attendance status.');
        }
      } finally {
        if (!isCancelled) {
          setAttendanceLoading(false);
        }
      }
    }

    loadInitial();
    const policyTimer = window.setInterval(() => {
      apiRequest('/settings/monitor')
        .then((settingsRes) => {
          if (!isCancelled) {
            setMonitorSettings(settingsRes || null);
          }
        })
        .catch(() => {
          if (!isCancelled) {
            // Fail closed when monitor policy cannot be verified
            setMonitorSettings(null);
          }
        });
    }, POLICY_REFRESH_MS);
    return () => {
      isCancelled = true;
      window.clearInterval(policyTimer);
    };
  }, [isAccountActive, user]);

  useEffect(() => {
    if (!isAccountActive) return;

    const unsubscribe = subscribeToIdleSessions(user.id, (payload) => {
      if (payload?.new && payload.new.status === 'active') {
        setActiveSession(payload.new);
      } else {
        setActiveSession(null);
      }
    });

    return () => {
      unsubscribe();
    };
  }, [isAccountActive, user]);

  const ensureIdleStarted = useCallback(async (idleSec, lastActiveMs, sourceMode) => {
    if (
      activeSessionRef.current ||
      startingSessionRef.current ||
      todayRecordRef.current?.status !== 'working'
    ) {
      return activeSessionRef.current;
    }

    startingSessionRef.current = true;
    try {
      const nowIso = new Date().toISOString();
      const startIso = new Date(
        lastActiveMs || Date.now() - Math.max(0, idleSec) * 1000
      ).toISOString();
      const res = await startIdleSession({
        idle_start: startIso,
        first_observed_at: nowIso,
        initial_idle_seconds: Math.max(0, Math.round(idleSec)),
        os_idle_seconds: Math.max(0, Math.round(idleSec)),
        connectivity_state: navigator.onLine ? 'online' : 'offline',
        client_metadata: { source: sourceMode },
      });
      if (res?.data) {
        activeSessionRef.current = res.data;
        setActiveSession(res.data);
        return res.data;
      }
    } catch (err) {
      console.warn('[Idle Tracker] Failed to start backend idle session:', err?.message || err);
    } finally {
      startingSessionRef.current = false;
    }
    return null;
  }, []);

  const ensureIdleEnded = useCallback(async (accumulatedSec, osIdleSec = 0) => {
    if (!activeSessionRef.current || endingSessionRef.current) {
      return null;
    }

    endingSessionRef.current = true;
    try {
      const res = await endIdleSession({
        idle_end: new Date().toISOString(),
        accumulated_idle_seconds: Math.max(0, Math.round(accumulatedSec)),
        os_idle_seconds: Math.max(0, Math.round(osIdleSec)),
        unverified_gap_seconds: 0,
      });
      activeSessionRef.current = null;
      setActiveSession(null);
      notifyAlertsUpdated();
      return res?.data ?? null;
    } catch (err) {
      console.warn('[Idle Tracker] Failed to end backend idle session:', err?.message || err);
    } finally {
      endingSessionRef.current = false;
    }
    return null;
  }, []);

  // Close active idle session if employee leaves 'working' status (break or clock-out)
  useEffect(() => {
    if (!isTracking && activeSessionRef.current) {
      const elapsed = Math.max(0, Math.floor((Date.now() - (lastActiveRef.current || Date.now())) / 1000));
      ensureIdleEnded(elapsed, elapsed);
    }
  }, [isTracking, ensureIdleEnded]);

  // OS-level Electron idle subscription with browser fallback
  useEffect(() => {
    if (!isTracking) {
      return;
    }

    lastActiveRef.current = Date.now();
    const hasIdleAPI = typeof window !== 'undefined' && Boolean(window.idleAPI?.onIdleTick);

    if (hasIdleAPI) {
      const unsubscribeTick = window.idleAPI.onIdleTick((payload) => {
        const idleSec = typeof payload === 'number' ? payload : (payload?.idleSeconds ?? 0);
        const currentNow = Date.now();
        const computedLastActive =
          typeof payload === 'object' && payload?.lastActivityTimestamp
            ? payload.lastActivityTimestamp
            : currentNow - idleSec * 1000;

        setLocalIdleSeconds(idleSec);
        setLastActivityTimestamp(computedLastActive);
        lastActiveRef.current = computedLastActive;

        const currentShift = todayRecordRef.current;
        const settings = monitorSettingsRef.current;
        const stage1Min = Number(settings?.stage1_alert_minutes) || 5;
        const stage1Sec = stage1Min * 60;

        if (currentShift?.status === 'working') {
          if (idleSec >= IDLE_START_THRESHOLD_SECONDS && !activeSessionRef.current) {
            ensureIdleStarted(idleSec, computedLastActive, 'electron_os_idle');
          } else if (idleSec < IDLE_RESUME_THRESHOLD_SECONDS && activeSessionRef.current) {
            const startedAtMs = new Date(activeSessionRef.current.idle_start).getTime();
            const dur = Number.isFinite(startedAtMs)
              ? Math.max(0, Math.floor((currentNow - startedAtMs) / 1000))
              : idleSec;
            ensureIdleEnded(dur, idleSec);
          }

          if (idleSec >= stage1Sec) {
            if (!stage1TriggeredRef.current) {
              stage1TriggeredRef.current = true;
              setIsIdleWarningActive(true);
              setIdleWarningDetails({
                idleSeconds: idleSec,
                thresholdMinutes: stage1Min,
                triggeredAt: new Date(currentNow).toISOString(),
              });
            }
          } else if (idleSec < 60 && stage1TriggeredRef.current) {
            stage1TriggeredRef.current = false;
            setIsIdleWarningActive(false);
            setIdleWarningDetails(null);
          }
        }
      });

      const unsubscribeWake =
        typeof window.idleAPI.onWake === 'function'
          ? window.idleAPI.onWake(async (wakePayload) => {
              const currentShift = todayRecordRef.current;
              if (!user?.id || !currentShift?.id || currentShift.status !== 'working') {
                return;
              }

              const idleDuration = Number(wakePayload?.idleDurationSeconds) || 0;
              const lastActiveTime =
                wakePayload?.lastActivityTimestamp || Date.now() - idleDuration * 1000;

              try {
                if (idleDuration >= IDLE_START_THRESHOLD_SECONDS || activeSessionRef.current) {
                  if (!activeSessionRef.current) {
                    await ensureIdleStarted(
                      idleDuration,
                      lastActiveTime,
                      `electron_wake:${wakePayload?.reason || 'wake'}`
                    );
                  }
                  if (activeSessionRef.current) {
                    await ensureIdleEnded(idleDuration, idleDuration);
                  }
                }
              } finally {
                setLocalIdleSeconds(0);
                const nowMs = Date.now();
                setLastActivityTimestamp(nowMs);
                lastActiveRef.current = nowMs;
              }
            })
          : null;

      return () => {
        if (typeof unsubscribeTick === 'function') unsubscribeTick();
        if (typeof unsubscribeWake === 'function') unsubscribeWake();
      };
    }

    // Browser fallback mode (passive event timestamps only — never captures keystrokes)
    const handleUserActivity = () => {
      const currentNow = Date.now();

      if (activeSessionRef.current) {
        const prevDur = Math.max(
          0,
          Math.floor((currentNow - (lastActiveRef.current || currentNow)) / 1000)
        );
        ensureIdleEnded(prevDur, 0);
      }

      lastActiveRef.current = currentNow;
      setLastActivityTimestamp(currentNow);
      setLocalIdleSeconds(0);

      if (stage1TriggeredRef.current) {
        stage1TriggeredRef.current = false;
        setIsIdleWarningActive(false);
        setIdleWarningDetails(null);
      }
    };

    const activityEvents = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'wheel',
      'touchstart',
      'pointerdown',
    ];

    let throttleTimeout = null;
    const throttledHandler = () => {
      if (!throttleTimeout) {
        handleUserActivity();
        throttleTimeout = setTimeout(() => {
          throttleTimeout = null;
        }, 500);
      }
    };

    activityEvents.forEach((evt) => {
      window.addEventListener(evt, throttledHandler, { passive: true });
    });

    const ticker = setInterval(() => {
      const currentNow = Date.now();
      const lastActive = lastActiveRef.current || currentNow;
      const idle = Math.max(0, Math.floor((currentNow - lastActive) / 1000));
      setLocalIdleSeconds(idle);
      setLastActivityTimestamp((prev) => (prev ? prev : lastActive));

      const currentShift = todayRecordRef.current;
      const settings = monitorSettingsRef.current;
      const stage1Min = Number(settings?.stage1_alert_minutes) || 5;
      const stage1Sec = stage1Min * 60;

      if (currentShift?.status === 'working') {
        if (idle >= IDLE_START_THRESHOLD_SECONDS && !activeSessionRef.current) {
          ensureIdleStarted(idle, lastActive, 'browser_fallback');
        }

        if (idle >= stage1Sec) {
          if (!stage1TriggeredRef.current) {
            stage1TriggeredRef.current = true;
            setIsIdleWarningActive(true);
            setIdleWarningDetails({
              idleSeconds: idle,
              thresholdMinutes: stage1Min,
              triggeredAt: new Date(currentNow).toISOString(),
            });
          }
        } else if (idle < 60 && stage1TriggeredRef.current) {
          stage1TriggeredRef.current = false;
          setIsIdleWarningActive(false);
          setIdleWarningDetails(null);
        }
      }
    }, 1000);

    return () => {
      activityEvents.forEach((evt) => {
        window.removeEventListener(evt, throttledHandler);
      });
      if (throttleTimeout) clearTimeout(throttleTimeout);
      clearInterval(ticker);
    };
  }, [isTracking, user, ensureIdleStarted, ensureIdleEnded]);

  const markStaleCheckComplete = useCallback((uid) => {
    setCheckedUserId(uid || null);
  }, []);

  const effectiveTodayRecord = isAccountActive ? todayRecord : null;
  const effectiveActiveSession = isAccountActive ? activeSession : null;
  const effectiveAttendanceError = isAccountActive ? attendanceError : null;
  const effectiveAttendanceLoading = isAccountActive && attendanceLoading;

  const value = useMemo(
    () => ({
      isTracking,
      todayRecord: effectiveTodayRecord,
      attendanceLoading: effectiveAttendanceLoading,
      attendanceError: effectiveAttendanceError,
      staleCheckPending: isAccountActive && checkedUserId !== user?.id,
      activeSession: effectiveActiveSession,
      monitorSettings,
      localIdleSeconds: effectiveIdleSeconds,
      lastActivityTimestamp,
      isIdleWarningActive,
      idleWarningDetails,
      acknowledgeLocalIdleWarning,
      refreshAttendanceRecord,
      applyAttendanceRecord,
      markStaleCheckComplete,
    }),
    [
      isTracking,
      isAccountActive,
      user,
      effectiveTodayRecord,
      effectiveAttendanceLoading,
      effectiveAttendanceError,
      checkedUserId,
      effectiveActiveSession,
      monitorSettings,
      effectiveIdleSeconds,
      lastActivityTimestamp,
      isIdleWarningActive,
      idleWarningDetails,
      acknowledgeLocalIdleWarning,
      refreshAttendanceRecord,
      applyAttendanceRecord,
      markStaleCheckComplete,
    ]
  );

  return (
    <IdleTrackerContext.Provider value={value}>
      {children}
    </IdleTrackerContext.Provider>
  );
}
