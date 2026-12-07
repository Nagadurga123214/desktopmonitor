import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { buildManifestAndConfig } from './package-extension.mjs';

const BG_PATH = path.resolve(import.meta.dirname, 'background.js');

function createExtensionHarness({
  initialStorage = {},
  activeTabUrl = 'https://www.github.com/org/repo?token=secret#frag',
  normalWinFocused = false,
  fetchImpl,
  extensionConfig = null,
} = {}) {
  const storage = new Map(Object.entries(structuredClone(initialStorage)));
  const listeners = {
    onInstalled: [],
    onStartup: [],
    onAlarm: [],
    onActivated: [],
    onUpdated: [],
    onFocusChanged: [],
    onIdleChanged: [],
    onMessage: [],
  };

  const chrome = {
    storage: {
      local: {
        async get(keys) {
          const list = Array.isArray(keys) ? keys : [keys];
          const out = {};
          for (const k of list) {
            if (storage.has(k)) out[k] = structuredClone(storage.get(k));
          }
          return out;
        },
        async set(obj) {
          for (const [k, v] of Object.entries(obj)) {
            storage.set(k, structuredClone(v));
          }
        },
      },
    },
    alarms: {
      async get() {
        return null;
      },
      create() {},
      onAlarm: { addListener: (fn) => listeners.onAlarm.push(fn) },
    },
    idle: {
      setDetectionInterval() {},
      onStateChanged: { addListener: (fn) => listeners.onIdleChanged.push(fn) },
    },
    tabs: {
      async query() {
        return activeTabUrl ? [{ active: true, url: activeTabUrl }] : [];
      },
      onActivated: { addListener: (fn) => listeners.onActivated.push(fn) },
      onUpdated: { addListener: (fn) => listeners.onUpdated.push(fn) },
    },
    windows: {
      WINDOW_ID_NONE: -1,
      async getLastFocused() {
        return {
          focused: normalWinFocused,
          state: 'normal',
          tabs: activeTabUrl ? [{ active: true, url: activeTabUrl }] : [],
        };
      },
      async get() {
        return { type: 'popup' };
      },
      onFocusChanged: { addListener: (fn) => listeners.onFocusChanged.push(fn) },
    },
    runtime: {
      onInstalled: { addListener: (fn) => listeners.onInstalled.push(fn) },
      onStartup: { addListener: (fn) => listeners.onStartup.push(fn) },
      onMessage: { addListener: (fn) => listeners.onMessage.push(fn) },
    },
  };

  const context = {
    chrome,
    fetch: fetchImpl,
    URL,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Boolean,
    JSON,
    Promise,
    Error,
    URL,
    globalThis: extensionConfig ? { TD_EXTENSION_CONFIG: extensionConfig } : {},
    self: { navigator: { userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36' } },
  };
  if (extensionConfig) {
    context.TD_EXTENSION_CONFIG = extensionConfig;
  }
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(BG_PATH, 'utf8'), context, { filename: 'background.js' });

  function sendMessage(msg) {
    return new Promise((resolve) => {
      for (const fn of listeners.onMessage) {
        const isAsync = fn(msg, {}, (resp) => resolve(resp));
        if (!isAsync) break;
      }
    });
  }

  return { storage, listeners, sendMessage, context };
}

function make140Visits() {
  const baseMs = Date.parse('2026-12-03T04:00:00.000Z');
  return Array.from({ length: 140 }, (_, i) => ({
    app_name: 'Google Chrome',
    window_title: null,
    domain: i % 2 === 0 ? 'github.com' : 'docs.python.org',
    started_at: new Date(baseMs + i * 60000).toISOString(),
    duration_seconds: 60,
  }));
}

test('extension detects active domain when popup opens, preserves failed queued visits, and syncs 140 visits cleanly', async () => {
  // 1. Offline/failure preserves all 140 queued visits and keeps Last Sync = null
  const hFail = createExtensionHarness({
    initialStorage: {
      accessToken: 'jwt-abc',
      usageQueue: make140Visits(),
      lastSyncAt: null,
    },
    activeTabUrl: 'https://www.github.com/org/repo?secret=123',
    normalWinFocused: false,
    fetchImpl: async (url) => {
      if (url.endsWith('/attendance/today')) {
        return new Response(JSON.stringify({ id: 'shift-1', status: 'completed' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error('Unexpected call');
    },
  });

  const state1 = await hFail.sendMessage({ type: 'TD_GET_STATE' });
  assert.equal(state1.activeDomain, 'github.com');
  assert.equal(state1.browserName, 'Google Chrome');
  assert.equal(state1.usageQueue.length, 140);
  assert.equal(state1.lastSyncAt, null);

  const flushFail = await hFail.sendMessage({ type: 'TD_FLUSH_NOW' });
  assert.equal(flushFail.ok, false);
  assert.equal(flushFail.flushed, 0);
  assert.equal(hFail.storage.get('usageQueue').length, 140);
  assert.equal(hFail.storage.get('lastSyncAt'), null);

  // 2. Partial failure after chunk 1 (50) preserves remaining 90, then retry syncs remaining 90
  let batchCallCount = 0;
  const postedBatches = [];
  const hPartial = createExtensionHarness({
    initialStorage: {
      accessToken: 'jwt-abc',
      usageQueue: make140Visits(),
      lastSyncAt: null,
    },
    activeTabUrl: 'https://docs.python.org/3/library/',
    normalWinFocused: false,
    fetchImpl: async (url, init = {}) => {
      if (url.endsWith('/attendance/today')) {
        // Flat AttendanceRecordOut response
        return new Response(
          JSON.stringify({ id: 'shift-working-1', status: 'working', user_id: 'emp-1' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/activities/batch')) {
        batchCallCount += 1;
        const body = JSON.parse(init.body);
        postedBatches.push(body.items);

        // Verify domain-only and no secrets/paths/titles
        for (const item of body.items) {
          assert.equal(item.attendance_id, 'shift-working-1');
          assert.equal(item.window_title, null);
          assert.ok(!String(item.domain).includes('/'));
          assert.ok(!String(item.domain).includes('?'));
        }

        if (batchCallCount === 2) {
          return new Response(JSON.stringify({ detail: 'Temporary backend error' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        return new Response(
          JSON.stringify({
            message: 'Recorded',
            accepted_count: body.items.length,
            deduplicated_count: 0,
            skipped: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  // First Sync Now: chunk 1 (50) succeeds, chunk 2 fails -> 90 preserved
  const resPartial = await hPartial.sendMessage({ type: 'TD_FLUSH_NOW' });
  assert.equal(resPartial.flushed, 50);
  assert.equal(resPartial.remaining, 90);
  assert.ok(resPartial.error);
  assert.equal(hPartial.storage.get('usageQueue').length, 90);
  assert.ok(hPartial.storage.get('lastSyncAt'));

  // Retry Sync Now: remaining 90 sync across chunks of 50 + 40 -> 0 left
  const resRetry = await hPartial.sendMessage({ type: 'TD_FLUSH_NOW' });
  assert.equal(resRetry.ok, true);
  assert.equal(resRetry.flushed, 90);
  assert.equal(resRetry.remaining, 0);
  assert.equal(hPartial.storage.get('usageQueue').length, 0);
  assert.equal(postedBatches[0].length, 50);
  assert.equal(postedBatches[2].length, 50);
  assert.equal(postedBatches[3].length, 40);

  // 3. Skipped=true when admin paused tracking preserves queue and does NOT update lastSyncAt
  const hSkipped = createExtensionHarness({
    initialStorage: {
      accessToken: 'jwt-abc',
      usageQueue: make140Visits().slice(0, 10),
      lastSyncAt: null,
    },
    fetchImpl: async (url) => {
      if (url.endsWith('/attendance/today')) {
        return new Response(JSON.stringify({ id: 'shift-1', status: 'working' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          message: 'App & website tracking is currently disabled by administrator settings.',
          accepted_count: 0,
          deduplicated_count: 0,
          skipped: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  const resSkipped = await hSkipped.sendMessage({ type: 'TD_FLUSH_NOW' });
  assert.equal(resSkipped.ok, false);
  assert.equal(hSkipped.storage.get('usageQueue').length, 10);
  assert.equal(hSkipped.storage.get('lastSyncAt'), null);
});

test('extension halts on HTTP 403 suspended response and rejects stale or cross-user queued visits after re-auth', async () => {
  // 1. Account suspended mid-session (HTTP 403) -> revokes token, clears active visit, rejects suspended queue
  const hSuspended = createExtensionHarness({
    initialStorage: {
      accessToken: 'jwt-suspended-user',
      sessionUserId: 'emp-susp',
      usageQueue: [
        {
          app_name: 'Google Chrome',
          window_title: null,
          domain: 'github.com',
          started_at: '2026-12-03T06:00:00.000Z',
          duration_seconds: 30,
          owner_user_id: 'emp-susp',
          captured_at_ms: Date.parse('2026-12-03T06:00:00.000Z'),
        },
      ],
      lastSyncAt: null,
    },
    fetchImpl: async (url) => {
      if (url.endsWith('/attendance/today')) {
        return new Response(
          JSON.stringify({ detail: 'Your account is suspended. Please contact an administrator.' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  const suspRes = await hSuspended.sendMessage({ type: 'TD_FLUSH_NOW' });
  assert.equal(suspRes.ok, false);
  assert.match(suspRes.error, /suspended/i);
  assert.equal(hSuspended.storage.get('accessToken'), null);
  assert.equal(hSuspended.storage.get('usageQueue').length, 0);
  assert.equal(hSuspended.storage.get('lastSyncAt'), null);

  // 2. Reactivated user signs in -> stale pre-suspension & other-user items are never auto-uploaded
  const cutoffMs = Date.parse('2026-12-03T08:00:00.000Z');
  const postBatchUrls = [];
  const hReactivated = createExtensionHarness({
    initialStorage: {
      accessToken: 'jwt-fresh-user',
      sessionUserId: 'emp-1',
      revokedCutoffByUser: { 'emp-1': cutoffMs },
      usageQueue: [
        {
          app_name: 'Google Chrome',
          domain: 'stale-before-suspension.example.com',
          started_at: '2026-12-03T07:55:00.000Z',
          duration_seconds: 30,
          owner_user_id: 'emp-1',
          captured_at_ms: Date.parse('2026-12-03T07:55:00.000Z'),
        },
        {
          app_name: 'Google Chrome',
          domain: 'other-user.example.com',
          started_at: '2026-12-03T08:05:00.000Z',
          duration_seconds: 30,
          owner_user_id: 'emp-other',
          captured_at_ms: Date.parse('2026-12-03T08:05:00.000Z'),
        },
        {
          app_name: 'Google Chrome',
          domain: 'fresh-after-reactivation.example.com',
          started_at: '2026-12-03T08:10:00.000Z',
          duration_seconds: 30,
          owner_user_id: 'emp-1',
          captured_at_ms: Date.parse('2026-12-03T08:10:00.000Z'),
        },
      ],
    },
    activeTabUrl: 'about:blank',
    fetchImpl: async (url, init = {}) => {
      if (url.endsWith('/attendance/today')) {
        return new Response(
          JSON.stringify({ id: 'shift-new', status: 'working', user_id: 'emp-1' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/activities/batch')) {
        const body = JSON.parse(init.body);
        postBatchUrls.push(...body.items.map((x) => x.domain));
        return new Response(
          JSON.stringify({ accepted_count: body.items.length, deduplicated_count: 0, skipped: false }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  const okRes = await hReactivated.sendMessage({ type: 'TD_FLUSH_NOW' });
  assert.equal(okRes.ok, true);
  assert.deepEqual(postBatchUrls, ['fresh-after-reactivation.example.com']);
  assert.equal(hReactivated.storage.get('usageQueue').length, 0);
});

test('extension supports explicit production config, forbids wildcard/localhost in production packaging, and validates API URL updates', async () => {
  // 1. Packaging script validation
  assert.throws(() => buildManifestAndConfig({ env: 'production', apiUrl: '', portalUrl: 'https://portal.example.com' }));
  assert.throws(() => buildManifestAndConfig({ env: 'production', apiUrl: 'http://127.0.0.1:8001', portalUrl: 'https://portal.example.com' }));
  assert.throws(() => buildManifestAndConfig({ env: 'production', apiUrl: 'https://*.example.com', portalUrl: 'https://portal.example.com' }));

  const prodPkg = buildManifestAndConfig({
    env: 'production',
    apiUrl: 'https://api.example.com',
    portalUrl: 'https://portal.example.com',
  });
  assert.deepEqual(prodPkg.manifest.host_permissions, ['https://api.example.com/*', 'https://portal.example.com/*']);
  assert.deepEqual(prodPkg.manifest.content_scripts[0].matches, ['https://portal.example.com/*']);
  assert.equal(prodPkg.config.environment, 'production');
  assert.equal(prodPkg.config.productionApiBaseUrl, 'https://api.example.com');

  const devPkg = buildManifestAndConfig({ env: 'development' });
  assert.ok(devPkg.manifest.host_permissions.includes('http://127.0.0.1:8001/*'));
  assert.equal(devPkg.config.environment, 'development');

  // 2. Unconfigured production build fails cleanly instead of falling back to localhost
  const hUnconfigured = createExtensionHarness({
    extensionConfig: { environment: 'production', productionApiBaseUrl: '' },
    initialStorage: {
      accessToken: 'jwt-prod',
      usageQueue: make140Visits().slice(0, 2),
    },
    fetchImpl: async () => {
      throw new Error('Should not call fetch when unconfigured');
    },
  });
  const uncfgFlush = await hUnconfigured.sendMessage({ type: 'TD_FLUSH_NOW' });
  assert.equal(uncfgFlush.ok, false);
  assert.match(uncfgFlush.error, /not configured/i);

  // 3. Configured production build syncs exclusively to production HTTPS API origin
  const calledUrls = [];
  const hProd = createExtensionHarness({
    extensionConfig: {
      environment: 'production',
      productionApiBaseUrl: 'https://api.example.com',
      defaultApiBaseUrl: 'https://api.example.com',
    },
    initialStorage: {
      accessToken: 'jwt-prod',
      sessionUserId: 'emp-1',
      usageQueue: make140Visits().slice(0, 2),
    },
    activeTabUrl: 'about:blank',
    fetchImpl: async (url) => {
      calledUrls.push(url);
      if (url === 'https://api.example.com/attendance/today') {
        return new Response(JSON.stringify({ id: 'shift-prod', status: 'working', user_id: 'emp-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === 'https://api.example.com/activities/batch') {
        return new Response(JSON.stringify({ accepted_count: 2, deduplicated_count: 0, skipped: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });
  const prodRes = await hProd.sendMessage({ type: 'TD_FLUSH_NOW' });
  assert.equal(prodRes.ok, true);
  assert.deepEqual(calledUrls, [
    'https://api.example.com/attendance/today',
    'https://api.example.com/activities/batch',
  ]);

  const badUrlRes = await hProd.sendMessage({ type: 'TD_SET_API_BASE', apiBaseUrl: 'javascript:alert(1)' });
  assert.equal(badUrlRes.ok, false);
  const okUrlRes = await hProd.sendMessage({ type: 'TD_SET_API_BASE', apiBaseUrl: 'https://api2.example.com/v1' });
  assert.equal(okUrlRes.ok, true);
  assert.equal(okUrlRes.apiBaseUrl, 'https://api2.example.com');
});
