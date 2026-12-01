import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAuth } from './useAuth';
import { IdleTrackerContext } from './idleTrackerContextDef';
import { getTodayAttendance } from '../lib/attendanceService';
import {
  getActiveIdleSession,
  subscribeToIdleSessions,
} from '../lib/idleService';
import { supabase } from '../lib/supabase';
import { useScreenshotUploader } from '../hooks/useScreenshotUploader';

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

  const acknowledgeLocalIdleWarning = useCallback(() => {
    setIsIdleWarningActive(false);
    setIdleWarningDetails(null);
    stage1TriggeredRef.current = true;
  }, []);

  // Synchronize refs in effect, not during render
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

  // Screenshots only for active employees, only while shift is 'working'
  useScreenshotUploader(isTracking && profile?.role === 'employee' ? user : null);

  // Synchronize today's attendance record and optional idle/settings state
  const refreshAttendanceRecord = useCallback(async () => {
    if (!isAccountActive) {
      setTodayRecord(null);
      setActiveSession(null);
      setAttendanceError(null);
      setAttendanceLoading(false);
      return null;
    }

    try {
      const [attRes, sessionRes, settingsRes] = await Promise.all([
        getTodayAttendance(user.id),
        getActiveIdleSession(user.id).catch(() => ({ data: null })),
        Promise.resolve(
          supabase.from('monitor_settings').select('*').eq('id', 1).maybeSingle()
        ).catch(() => ({ data: null })),
      ]);

      if (attRes?.error) {
        setAttendanceError(attRes.error.message || 'Failed to load attendance status.');
      } else {
        setAttendanceError(null);
        setTodayRecord(attRes?.data ?? null);
      }

      setActiveSession(sessionRes?.data ?? null);
      if (settingsRes?.data) {
        setMonitorSettings(settingsRes.data);
      }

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

  // Initial load on login/account activation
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
          Promise.resolve(
            supabase.from('monitor_settings').select('*').eq('id', 1).maybeSingle()
          ).catch(() => ({ data: null })),
        ]);
        if (!isCancelled) {
          if (attRes?.error) {
            setAttendanceError(attRes.error.message || 'Failed to load attendance status.');
          } else {
            setAttendanceError(null);
            setTodayRecord(attRes?.data ?? null);
          }
          setActiveSession(sessionRes?.data ?? null);
          if (settingsRes?.data) {
            setMonitorSettings(settingsRes.data);
          }
        }
      } catch (err) {
        console.warn('[Idle Tracker] Attendance/Settings load error:', err);
        if (!isCancelled) {
          setAttendanceError(err?.message || 'Failed to load attendance status.');
        }
      } finally {
        if (!isCancelled) {
          setAttendanceLoading(false);
        }
      }
    }

    loadInitial();

    return () => {
      isCancelled = true;
    };
  }, [isAccountActive, user]);

  // Realtime subscription for idle_sessions updates
  useEffect(() => {
    if (!isAccountActive) return;

    const unsubscribe = subscribeToIdleSessions(user.id, (payload) => {
  if (payload.new && payload.new.status === 'active') {
    setActiveSession(payload.new);
  } else {
    setActiveSession(null);
  }
});

    return () => {
      unsubscribe();
    };
  }, [isAccountActive, user]);

  // OS-level Electron idle subscription with browser fallback
  useEffect(() => {
    if (!isTracking) {
      return;
    }

    lastActiveRef.current = Date.now();

    const hasIdleAPI = typeof window !== 'undefined' && Boolean(window.idleAPI?.onIdleTick);

    if (hasIdleAPI) {
      // 1. ELECTRON OS-LEVEL MODE:
      // Uses powerMonitor.getSystemIdleTime() polled in the main process.
      // DOM event listeners are omitted to prevent window-focus bias.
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

        // 1. Real-time idle threshold evaluation (5 minutes / monitor_settings)
        const currentShift = todayRecordRef.current;
        const settings = monitorSettingsRef.current;
        const stage1Min = Number(settings?.stage1_alert_minutes) || 5;
        const stage1Sec = stage1Min * 60;

        if (currentShift?.status === 'working') {
          if (idleSec >= stage1Sec) {
            // Trigger warning only once per continuous idle period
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
            // When mouse or keyboard activity resumes, reset local warning state
            stage1TriggeredRef.current = false;
            setIsIdleWarningActive(false);
            setIdleWarningDetails(null);
          }
        }
      });

      // 2. ELECTRON WAKE LISTENER:
      // Handles machine wake from lock-screen or sleep when screen was off.
      // Evaluates idle duration against monitor_settings thresholds to dispatch
      // Stage 1 / Stage 2 alerts and create idle_approvals records BEFORE resetting to Active.
      const unsubscribeWake = typeof window.idleAPI.onWake === 'function' ? window.idleAPI.onWake(async (wakePayload) => {
        const currentShift = todayRecordRef.current;
        // Do not create alerts if the employee was clocked out or on a break
        if (!user?.id || !currentShift?.id || currentShift.status !== 'working') {
          return;
        }

        const idleDuration = Number(wakePayload?.idleDurationSeconds) || 0;
        const lastActiveTime = wakePayload?.lastActivityTimestamp || (Date.now() - idleDuration * 1000);
        const wakeTime = wakePayload?.wakeTimestamp || Date.now();

        // Dynamic thresholds from monitor_settings (already loaded)
        const settings = monitorSettingsRef.current;
        const stage1Min = Number(settings?.stage1_alert_minutes) || 5;
        const stage2Min = Number(settings?.stage2_alert_minutes) || 15;
        const idleThresholdMin = Number(settings?.idle_threshold_minutes) || 5;
        const approvalRequired = Boolean(settings?.idle_approval_required);

        const stage1Sec = stage1Min * 60;
        const stage2Sec = stage2Min * 60;
        const idleThresholdSec = idleThresholdMin * 60;

        // Short lock (< 5 min / below stage 1 and approval thresholds): no alert. Reset to Active.
        if (idleDuration < stage1Sec && (!approvalRequired || idleDuration < idleThresholdSec)) {
          setLocalIdleSeconds(0);
          setLastActivityTimestamp(Date.now());
          lastActiveRef.current = Date.now();
          return;
        }

        try {
          let sessionId = activeSessionRef.current?.id;
          if (!sessionId) {
            const { data: sessData } = await getActiveIdleSession(user.id);
            sessionId = sessData?.id;
          }

          if (sessionId) {
            // Verify existing alerts for this idle session to prevent duplicate creation
            const { data: existingAlerts } = await supabase
              .from('system_alerts')
              .select('id, level')
              .eq('idle_session_id', sessionId)
              .in('status', ['active', 'acknowledged']);

            const existingLevels = new Set(existingAlerts?.map((a) => a.level) || []);

            // Stage 1 Alert (Level 1 In-Portal Reminder)
            if (idleDuration >= stage1Sec && !existingLevels.has(1)) {
              await supabase.from('system_alerts').insert({
                idle_session_id: sessionId,
                user_id: user.id,
                level: 1,
                escalation_channel: 'employee',
                recipient_id: user.id,
                recipient_role: 'employee',
                recipient_tier: 'primary',
                status: 'active',
                delivery_status: 'pending',
              });
            }

            // Stage 2 Alert (Level 3 Manager / HR Escalation)
            if (idleDuration >= stage2Sec && !existingLevels.has(3)) {
              let recipientId = null;
              let recipientRole = 'manager';
              let recipientTier = 'primary';

              if (profile?.department) {
                const { data: mgr } = await supabase
                  .from('profiles')
                  .select('id, role')
                  .eq('department', profile.department)
                  .eq('role', 'manager')
                  .eq('is_active', true)
                  .neq('id', user.id)
                  .limit(1)
                  .maybeSingle();

                if (mgr) {
                  recipientId = mgr.id;
                  recipientRole = mgr.role;
                }
              }

              if (!recipientId) {
                const { data: hr } = await supabase
                  .from('profiles')
                  .select('id, role')
                  .eq('role', 'hr')
                  .eq('is_active', true)
                  .neq('id', user.id)
                  .limit(1)
                  .maybeSingle();

                if (hr) {
                  recipientId = hr.id;
                  recipientRole = hr.role;
                  recipientTier = 'hr_fallback';
                }
              }

              if (!recipientId) {
                const { data: admin } = await supabase
                  .from('profiles')
                  .select('id, role')
                  .eq('role', 'admin')
                  .eq('is_active', true)
                  .neq('id', user.id)
                  .limit(1)
                  .maybeSingle();

                if (admin) {
                  recipientId = admin.id;
                  recipientRole = admin.role;
                  recipientTier = 'admin_fallback';
                }
              }

              if (recipientId) {
                await supabase.from('system_alerts').insert({
                  idle_session_id: sessionId,
                  user_id: user.id,
                  level: 3,
                  escalation_channel: recipientRole === 'manager' ? 'manager' : (recipientRole === 'hr' ? 'hr' : 'admin'),
                  recipient_id: recipientId,
                  recipient_role: recipientRole,
                  recipient_tier: recipientTier,
                  status: 'active',
                  delivery_status: 'pending',
                });
              }
            }

            // Idle Approvals record creation
            if (approvalRequired && idleDuration >= idleThresholdSec) {
              const { data: existingApproval } = await supabase
                .from('idle_approvals')
                .select('id')
                .eq('idle_session_id', sessionId)
                .maybeSingle();

              if (!existingApproval) {
                await supabase.from('idle_approvals').insert({
                  idle_session_id: sessionId,
                  user_id: user.id,
                  attendance_id: currentShift.id,
                  idle_start: new Date(lastActiveTime).toISOString(),
                  idle_end: new Date(wakeTime).toISOString(),
                  idle_duration_seconds: idleDuration,
                  required_approver_role: settings?.idle_approvers || 'both',
                  status: 'pending',
                });
              }
            }
          }
        } catch (wakeErr) {
          console.warn('[Idle Tracker] Wake alert/approval handling error:', wakeErr);
        } finally {
          // After handling wake alert evaluation, reset to Active
          setLocalIdleSeconds(0);
          setLastActivityTimestamp(Date.now());
          lastActiveRef.current = Date.now();
        }
      }) : null;

      return () => {
        if (typeof unsubscribeTick === 'function') {
          unsubscribeTick();
        }
        if (typeof unsubscribeWake === 'function') {
          unsubscribeWake();
        }
      };
    }

    // 2. BROWSER FALLBACK MODE:
    // In standalone browser dev mode without Electron, use DOM event listeners and local interval.
    const handleUserActivity = () => {
      const currentNow = Date.now();

      lastActiveRef.current = currentNow;
      setLastActivityTimestamp(currentNow);
      setLocalIdleSeconds(0);

      // Reset local idle warning state on resumed activity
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

      // Real-time threshold evaluation for browser fallback
      const currentShift = todayRecordRef.current;
      const settings = monitorSettingsRef.current;
      const stage1Min = Number(settings?.stage1_alert_minutes) || 5;
      const stage1Sec = stage1Min * 60;

      if (currentShift?.status === 'working') {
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
  }, [isTracking, user, profile]);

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
