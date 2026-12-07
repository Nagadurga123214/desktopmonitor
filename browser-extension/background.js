/* Time Doctor Chrome / Edge MV3 Website Domain Tracker
 * Captures ONLY: domain, browser name, visit start time, duration.
 * Never captures URL paths, query parameters, page content, forms, or keystrokes.
 */

if (typeof importScripts === 'function') {
  try {
    importScripts('config.js');
  } catch {
    // Fallback to defaults if config.js is unavailable in isolated test runners
  }
}

function getExtensionConfig() {
  const cfg = (typeof globalThis !== 'undefined' && globalThis.TD_EXTENSION_CONFIG) || {};
  const environment = cfg.environment === 'production' ? 'production' : 'development';
  if (environment === 'production') {
    const prodApi = String(cfg.productionApiBaseUrl || cfg.defaultApiBaseUrl || '').trim().replace(/\/+$/, '');
    return {
      environment,
      defaultApiBase: prodApi || null,
    };
  }
  const devApi = String(cfg.devApiBaseUrl || cfg.defaultApiBaseUrl || 'http://127.0.0.1:8001').trim().replace(/\/+$/, '');
  return {
    environment,
    defaultApiBase: devApi || 'http://127.0.0.1:8001',
  };
}

const FLUSH_ALARM = 'td_flush_usage';
const MIN_VISIT_SECONDS = 3;
const MAX_QUEUE_ITEMS = 500;
const BATCH_SIZE = 50;

let activeVisit = null; // { domain, startedAtMs }
let isSystemIdle = false;
let stateHydrated = false;
let flushInProgress = null;

function decodeBase64UrlUtf8(input) {
  const b64 = String(input || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  if (typeof atob === 'function') {
    return atob(pad);
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  let out = '';
  for (let i = 0; i < pad.length; i += 4) {
    const c1 = alphabet.indexOf(pad[i]);
    const c2 = alphabet.indexOf(pad[i + 1]);
    const c3 = alphabet.indexOf(pad[i + 2]);
    const c4 = alphabet.indexOf(pad[i + 3]);
    const bits = (c1 << 18) | (c2 << 12) | ((c3 & 63) << 6) | (c4 & 63);
    out += String.fromCharCode((bits >> 16) & 255);
    if (c3 !== 64) out += String.fromCharCode((bits >> 8) & 255);
    if (c4 !== 64) out += String.fromCharCode(bits & 255);
  }
  return out;
}

function extractTokenMeta(token) {
  if (!token || typeof token !== 'string') return { userId: null, iatMs: null };
  const parts = token.split('.');
  if (parts.length < 2) return { userId: null, iatMs: null };
  try {
    const jsonStr = decodeBase64UrlUtf8(parts[1]);
    const payload = JSON.parse(jsonStr);
    const userId = typeof payload?.sub === 'string' && payload.sub.trim() ? payload.sub.trim() : null;
    const iatMs =
      typeof payload?.iat_ms === 'number'
        ? payload.iat_ms
        : typeof payload?.iat === 'number'
        ? Math.round(payload.iat * 1000)
        : null;
    return { userId, iatMs };
  } catch {
    return { userId: null, iatMs: null };
  }
}

function detectBrowserName() {
  const ua = (self.navigator && self.navigator.userAgent) || '';
  if (ua.includes('Edg/')) return 'Microsoft Edge';
  if (ua.includes('OPR/') || ua.includes('Opera')) return 'Opera';
  if (ua.includes('Brave')) return 'Brave';
  return 'Google Chrome';
}

function extractDomainOnly(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const lower = rawUrl.trim().toLowerCase();
  if (
    lower.startsWith('chrome://') ||
    lower.startsWith('edge://') ||
    lower.startsWith('about:') ||
    lower.startsWith('file://') ||
    lower.startsWith('chrome-extension://') ||
    lower.startsWith('extension://') ||
    lower.startsWith('view-source:')
  ) {
    return null;
  }

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    let host = (parsed.hostname || '').toLowerCase().replace(/\.+$/, '');
    if (host.startsWith('www.')) host = host.slice(4);
    if (!host) return null;
    return host;
  } catch {
    return null;
  }
}

async function hydrateState() {
  if (stateHydrated) return;
  const stored = await chrome.storage.local.get(['activeVisit', 'isSystemIdle']);
  if (
    stored.activeVisit &&
    typeof stored.activeVisit.domain === 'string' &&
    typeof stored.activeVisit.startedAtMs === 'number'
  ) {
    activeVisit = stored.activeVisit;
  }
  if (typeof stored.isSystemIdle === 'boolean') {
    isSystemIdle = stored.isSystemIdle;
  }
  stateHydrated = true;
}

async function persistActiveVisit(nextVisit) {
  activeVisit = nextVisit;
  await chrome.storage.local.set({ activeVisit: nextVisit || null });
}

async function persistIdleState(idle) {
  isSystemIdle = Boolean(idle);
  await chrome.storage.local.set({ isSystemIdle });
}

async function getConfig() {
  await hydrateState();
  const stored = await chrome.storage.local.get([
    'apiBaseUrl',
    'accessToken',
    'sessionUserId',
    'revokedCutoffByUser',
    'usageQueue',
    'lastSyncAt',
    'lastSyncError',
  ]);
  const token = stored.accessToken || null;
  const tokenMeta = extractTokenMeta(token);
  const extCfg = getExtensionConfig();
  const rawBase = stored.apiBaseUrl || extCfg.defaultApiBase || '';
  return {
    environment: extCfg.environment,
    apiBaseUrl: rawBase ? String(rawBase).replace(/\/+$/, '') : null,
    accessToken: token,
    sessionUserId: stored.sessionUserId || tokenMeta.userId || null,
    revokedCutoffByUser:
      stored.revokedCutoffByUser && typeof stored.revokedCutoffByUser === 'object'
        ? stored.revokedCutoffByUser
        : {},
    usageQueue: Array.isArray(stored.usageQueue) ? stored.usageQueue : [],
    lastSyncAt: stored.lastSyncAt || null,
    lastSyncError: stored.lastSyncError || null,
  };
}

async function enqueueVisit(domain, startedAtMs, endedAtMs) {
  if (!domain) return;
  const durationSeconds = Math.round((endedAtMs - startedAtMs) / 1000);
  if (durationSeconds < MIN_VISIT_SECONDS) return;

  const { accessToken, sessionUserId, usageQueue } = await getConfig();
  if (!accessToken) {
    return;
  }

  const next = [
    ...usageQueue,
    {
      app_name: detectBrowserName(),
      window_title: null,
      domain,
      started_at: new Date(startedAtMs).toISOString(),
      duration_seconds: Math.min(86400, durationSeconds),
      owner_user_id: sessionUserId || undefined,
      captured_at_ms: startedAtMs,
    },
  ];
  if (next.length > MAX_QUEUE_ITEMS) {
    next.splice(0, next.length - MAX_QUEUE_ITEMS);
  }
  await chrome.storage.local.set({ usageQueue: next });
}

async function finalizeCurrentVisit(nowMs = Date.now()) {
  await hydrateState();
  if (!activeVisit) return;
  const { domain, startedAtMs } = activeVisit;
  await persistActiveVisit(null);
  await enqueueVisit(domain, startedAtMs, nowMs);
}

async function switchToTabUrl(url) {
  await hydrateState();
  const nowMs = Date.now();
  const nextDomain = isSystemIdle ? null : extractDomainOnly(url);

  if (activeVisit && activeVisit.domain === nextDomain) {
    return;
  }

  await finalizeCurrentVisit(nowMs);
  if (nextDomain) {
    await persistActiveVisit({ domain: nextDomain, startedAtMs: nowMs });
  }
}

async function sampleFocusedTab({ allowPopupFocus = false } = {}) {
  await hydrateState();
  if (isSystemIdle) {
    await finalizeCurrentVisit(Date.now());
    return;
  }
  try {
    let targetUrl = null;
    let shouldTrack = false;

    const normalWin = await chrome.windows.getLastFocused({
      populate: true,
      windowTypes: ['normal'],
    });

    if (normalWin && normalWin.state !== 'minimized') {
      if (normalWin.focused || allowPopupFocus) {
        shouldTrack = true;
        const activeTab = (normalWin.tabs || []).find((t) => t.active);
        targetUrl = activeTab?.url || null;
      }
    }

    if (!shouldTrack && allowPopupFocus) {
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tabs && tabs[0]) {
        shouldTrack = true;
        targetUrl = tabs[0].url || null;
      }
    }

    if (!shouldTrack) {
      await finalizeCurrentVisit(Date.now());
      return;
    }

    await switchToTabUrl(targetUrl);
  } catch {
    // Window/tab query can fail transiently during shutdown or startup
  }
}

function extractAttendanceShift(attJson) {
  if (!attJson || typeof attJson !== 'object') return null;
  if ('data' in attJson) {
    return attJson.data && typeof attJson.data === 'object' ? attJson.data : null;
  }
  if ('id' in attJson || 'status' in attJson) {
    return attJson;
  }
  return null;
}

function normalizeQueuedItem(item, shiftId) {
  const rawDuration = Math.round(Number(item?.duration_seconds) || 1);
  const safeDuration = Math.max(1, Math.min(86400, rawDuration));
  let safeStartedAt = item?.started_at;
  if (!safeStartedAt || Number.isNaN(Date.parse(safeStartedAt))) {
    safeStartedAt = new Date().toISOString();
  }
  return {
    app_name: (item?.app_name && String(item.app_name).trim()) || detectBrowserName(),
    window_title: null,
    domain: item?.domain || null,
    started_at: safeStartedAt,
    duration_seconds: safeDuration,
    attendance_id: shiftId,
  };
}

async function revokeExtensionSession(msg, { rejectUserQueue = false, userId = null, revokedCutoffByUser = {}, usageQueue = [] } = {}) {
  await persistActiveVisit(null);
  const nextCutoffs = { ...(revokedCutoffByUser || {}) };
  if (userId) {
    nextCutoffs[userId] = Date.now();
  }
  const update = {
    accessToken: null,
    sessionUserId: null,
    lastSyncError: msg,
    revokedCutoffByUser: nextCutoffs,
  };
  if (rejectUserQueue) {
    // Reject queued telemetry events from the suspended/revoked account
    update.usageQueue = userId
      ? (usageQueue || []).filter((it) => it?.owner_user_id && it.owner_user_id !== userId)
      : [];
  }
  await chrome.storage.local.set(update);
  return Array.isArray(update.usageQueue) ? update.usageQueue.length : usageQueue.length;
}

async function readErrorDetail(resp, fallback) {
  try {
    const errBody = await resp.json();
    if (typeof errBody?.detail === 'string' && errBody.detail.trim()) {
      return errBody.detail.trim();
    }
  } catch {
    // Fallback below
  }
  return fallback;
}

async function runFlushQueue() {
  const { apiBaseUrl, accessToken, sessionUserId, revokedCutoffByUser, usageQueue } = await getConfig();

  if (!accessToken) {
    if (usageQueue.length > 0) {
      await chrome.storage.local.set({
        lastSyncError: 'Sign in required to sync queued visits.',
      });
    }
    return {
      flushed: 0,
      accepted: 0,
      deduplicated: 0,
      remaining: usageQueue.length,
      error: usageQueue.length > 0 ? 'Sign in required to sync queued visits.' : null,
    };
  }

  if (!apiBaseUrl) {
    const msg = 'API server URL is not configured for this extension build.';
    await chrome.storage.local.set({ lastSyncError: msg });
    return {
      flushed: 0,
      accepted: 0,
      deduplicated: 0,
      remaining: usageQueue.length,
      error: msg,
    };
  }

  if (usageQueue.length === 0) {
    return { flushed: 0, accepted: 0, deduplicated: 0, remaining: 0 };
  }

  let totalAccepted = 0;
  let totalDeduplicated = 0;
  let totalFlushed = 0;

  try {
    // Verify active working shift before posting activity batches
    const attResp = await fetch(`${apiBaseUrl}/attendance/today`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });

    if (attResp.status === 401 || attResp.status === 403) {
      const detail = await readErrorDetail(
        attResp,
        attResp.status === 403
          ? 'Account suspended or access revoked. Monitoring stopped.'
          : 'Session expired. Please sign in again.'
      );
      const remaining = await revokeExtensionSession(detail, {
        rejectUserQueue: attResp.status === 403 || /revoked|suspend/i.test(detail),
        userId: sessionUserId,
        revokedCutoffByUser,
        usageQueue,
      });
      return { flushed: 0, accepted: 0, deduplicated: 0, remaining, error: detail };
    }

    if (!attResp.ok) {
      const msg = `Attendance check failed (HTTP ${attResp.status}).`;
      await chrome.storage.local.set({ lastSyncError: msg });
      return { flushed: 0, accepted: 0, deduplicated: 0, remaining: usageQueue.length, error: msg };
    }

    const attJson = await attResp.json();
    const shift = extractAttendanceShift(attJson);

    if (!shift || shift.status !== 'working' || !shift.id) {
      const reason =
        shift?.status === 'on_break'
          ? 'Shift is on break. End break to sync queued visits.'
          : shift?.status === 'completed'
          ? 'Shift is completed. Clock in to sync queued visits.'
          : 'No active working shift. Start Work to sync queued visits.';
      await chrome.storage.local.set({ lastSyncError: reason });
      return { flushed: 0, accepted: 0, deduplicated: 0, remaining: usageQueue.length, error: reason };
    }

    // Validate ownership and pre-suspension timestamps before uploading any queued visits
    const activeOwnerId = shift.user_id || sessionUserId || null;
    const ownerCutoffMs = activeOwnerId && revokedCutoffByUser[activeOwnerId]
      ? Number(revokedCutoffByUser[activeOwnerId])
      : 0;
    const verifiedQueue = usageQueue.filter((item) => {
      if (item?.owner_user_id && activeOwnerId && item.owner_user_id !== activeOwnerId) {
        return false;
      }
      if (ownerCutoffMs > 0) {
        const itemMs = Number(item?.captured_at_ms || Date.parse(item?.started_at) || 0);
        if (!itemMs || itemMs <= ownerCutoffMs) {
          return false;
        }
      }
      return true;
    });

    if (verifiedQueue.length !== usageQueue.length) {
      await chrome.storage.local.set({ usageQueue: verifiedQueue });
    }
    if (verifiedQueue.length === 0) {
      const msg = 'Rejected stale or cross-account queued visits after session verification.';
      await chrome.storage.local.set({ lastSyncError: msg });
      return { flushed: 0, accepted: 0, deduplicated: 0, remaining: 0, error: msg };
    }

    // Flush queued records in batches while preserving any new visits appended mid-sync
    let offset = 0;
    const initialQueueLength = verifiedQueue.length;

    while (offset < initialQueueLength) {
      const chunk = verifiedQueue.slice(offset, offset + BATCH_SIZE);
      if (chunk.length === 0) break;

      const payloadItems = chunk.map((item) => normalizeQueuedItem(item, shift.id));
      const res = await fetch(`${apiBaseUrl}/activities/batch`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ items: payloadItems }),
      });

      if (res.status === 401 || res.status === 403) {
        const detail = await readErrorDetail(
          res,
          res.status === 403
            ? 'Account suspended or access revoked. Monitoring stopped.'
            : 'Session expired. Please sign in again.'
        );
        const latest = await getConfig();
        const remaining = await revokeExtensionSession(detail, {
          rejectUserQueue: res.status === 403 || /revoked|suspend/i.test(detail),
          userId: activeOwnerId,
          revokedCutoffByUser: latest.revokedCutoffByUser,
          usageQueue: latest.usageQueue,
        });
        return {
          flushed: totalFlushed,
          accepted: totalAccepted,
          deduplicated: totalDeduplicated,
          remaining,
          error: detail,
        };
      }

      if (!res.ok) {
        let detail = '';
        try {
          const errBody = await res.json();
          detail =
            typeof errBody?.detail === 'string'
              ? errBody.detail
              : JSON.stringify(errBody?.detail || errBody);
        } catch {
          detail = await res.text();
        }
        const msg = `HTTP ${res.status}: ${String(detail || 'Batch sync failed').slice(0, 140)}`;
        await chrome.storage.local.set({ lastSyncError: msg });
        const latest = await getConfig();
        return {
          flushed: totalFlushed,
          accepted: totalAccepted,
          deduplicated: totalDeduplicated,
          remaining: latest.usageQueue.length,
          error: msg,
        };
      }

      const resJson = await res.json();
      if (resJson?.skipped) {
        const msg = resJson?.message || 'App & website tracking is paused by administrator.';
        await chrome.storage.local.set({ lastSyncError: msg });
        const latest = await getConfig();
        return {
          flushed: totalFlushed,
          accepted: totalAccepted,
          deduplicated: totalDeduplicated,
          remaining: latest.usageQueue.length,
          error: msg,
        };
      }

      const accepted = Number(resJson?.accepted_count || 0);
      const deduplicated = Number(resJson?.deduplicated_count || 0);
      const syncedCount = Math.min(chunk.length, accepted + deduplicated);

      if (syncedCount <= 0) {
        const msg = 'Backend confirmed 0 records; queued visits preserved.';
        await chrome.storage.local.set({ lastSyncError: msg });
        const latest = await getConfig();
        return {
          flushed: totalFlushed,
          accepted: totalAccepted,
          deduplicated: totalDeduplicated,
          remaining: latest.usageQueue.length,
          error: msg,
        };
      }

      // Re-read storage so visits appended during fetch are not overwritten
      const latestStored = await chrome.storage.local.get(['usageQueue']);
      const currentQueue = Array.isArray(latestStored.usageQueue) ? latestStored.usageQueue : [];
      const nextQueue = currentQueue.slice(syncedCount);

      await chrome.storage.local.set({
        usageQueue: nextQueue,
        lastSyncAt: new Date().toISOString(),
        lastSyncError: null,
      });

      totalAccepted += accepted;
      totalDeduplicated += deduplicated;
      totalFlushed += syncedCount;
      offset += chunk.length;

      if (syncedCount < chunk.length) {
        break;
      }
    }

    const finalCfg = await getConfig();
    return {
      flushed: totalFlushed,
      accepted: totalAccepted,
      deduplicated: totalDeduplicated,
      remaining: finalCfg.usageQueue.length,
      error: null,
    };
  } catch (err) {
    const msg = err?.message || 'Backend unreachable';
    await chrome.storage.local.set({ lastSyncError: msg });
    const latest = await getConfig();
    return {
      flushed: totalFlushed,
      accepted: totalAccepted,
      deduplicated: totalDeduplicated,
      remaining: latest.usageQueue.length,
      error: msg,
    };
  }
}

async function flushQueue() {
  if (flushInProgress) {
    return flushInProgress;
  }
  flushInProgress = runFlushQueue().finally(() => {
    flushInProgress = null;
  });
  return flushInProgress;
}

async function ensureAlarm() {
  try {
    const existing = await chrome.alarms.get(FLUSH_ALARM);
    if (!existing) {
      chrome.alarms.create(FLUSH_ALARM, { periodInMinutes: 1 });
    }
  } catch {
    chrome.alarms.create(FLUSH_ALARM, { periodInMinutes: 1 });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(FLUSH_ALARM, { periodInMinutes: 1 });
  chrome.idle.setDetectionInterval(60);
  sampleFocusedTab();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(FLUSH_ALARM, { periodInMinutes: 1 });
  chrome.idle.setDetectionInterval(60);
  sampleFocusedTab();
});

ensureAlarm();

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === FLUSH_ALARM) {
    await hydrateState();
    // Rotate active visit chunk every minute so long-lived tabs still flush timely data
    if (activeVisit && !isSystemIdle) {
      const domain = activeVisit.domain;
      const nowMs = Date.now();
      await finalizeCurrentVisit(nowMs);
      await persistActiveVisit({ domain, startedAtMs: nowMs });
    } else if (!isSystemIdle) {
      await sampleFocusedTab();
    }
    await flushQueue();
  }
});

chrome.tabs.onActivated.addListener(() => {
  sampleFocusedTab();
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (tab.active && changeInfo.url) {
    switchToTabUrl(changeInfo.url);
  }
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    await finalizeCurrentVisit(Date.now());
    return;
  }
  try {
    const focusedWin = await chrome.windows.get(windowId);
    if (focusedWin && focusedWin.type === 'popup') {
      await sampleFocusedTab({ allowPopupFocus: true });
      return;
    }
  } catch {
    // Ignore transient window lookup errors
  }
  await sampleFocusedTab();
});

chrome.idle.onStateChanged.addListener(async (newState) => {
  if (newState === 'idle' || newState === 'locked') {
    await persistIdleState(true);
    await finalizeCurrentVisit(Date.now());
  } else {
    await persistIdleState(false);
    await sampleFocusedTab();
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'TD_SET_API_BASE') {
    const raw = typeof msg.apiBaseUrl === 'string' ? msg.apiBaseUrl.trim().replace(/\/+$/, '') : '';
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        sendResponse({ ok: false, error: 'API URL must start with http:// or https://' });
        return true;
      }
      chrome.storage.local
        .set({ apiBaseUrl: parsed.origin, lastSyncError: null })
        .then(() => sendResponse({ ok: true, apiBaseUrl: parsed.origin }))
        .catch((err) => sendResponse({ ok: false, error: err?.message || 'Storage error' }));
    } catch {
      sendResponse({ ok: false, error: 'Invalid API server URL.' });
    }
    return true;
  }

  if (msg.type === 'TD_SYNC_TOKEN') {
    const tokenMeta = extractTokenMeta(msg.token);
    const update = {
      accessToken: msg.token || null,
      sessionUserId: msg.userId || tokenMeta.userId || null,
      lastSyncError: null,
    };
    if (!msg.token) {
      activeVisit = null;
      update.activeVisit = null;
    }
    if (msg.apiBaseUrl && typeof msg.apiBaseUrl === 'string') {
      update.apiBaseUrl = msg.apiBaseUrl.replace(/\/+$/, '');
    }
    chrome.storage.local
      .set(update)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Storage error' }));
    return true;
  }

  if (msg.type === 'TD_FLUSH_NOW') {
    (async () => {
      try {
        await hydrateState();
        if (activeVisit && !isSystemIdle) {
          const dom = activeVisit.domain;
          const nowMs = Date.now();
          await finalizeCurrentVisit(nowMs);
          await persistActiveVisit({ domain: dom, startedAtMs: nowMs });
        } else if (!isSystemIdle) {
          await sampleFocusedTab({ allowPopupFocus: true });
        }
        const res = await flushQueue();
        sendResponse({
          ok: !res.error,
          ...res,
          activeDomain: activeVisit?.domain || null,
        });
      } catch (err) {
        sendResponse({
          ok: false,
          flushed: 0,
          error: err?.message || 'Sync failed unexpectedly.',
          activeDomain: activeVisit?.domain || null,
        });
      }
    })();
    return true;
  }

  if (msg.type === 'TD_GET_STATE') {
    (async () => {
      try {
        await hydrateState();
        if (!isSystemIdle) {
          await sampleFocusedTab({ allowPopupFocus: true });
        }
        const cfg = await getConfig();
        sendResponse({
          ...cfg,
          activeDomain: activeVisit?.domain || null,
          browserName: detectBrowserName(),
          isIdle: isSystemIdle,
        });
      } catch (err) {
        sendResponse({
          error: err?.message || 'Failed reading tracker state.',
        });
      }
    })();
    return true;
  }
});
