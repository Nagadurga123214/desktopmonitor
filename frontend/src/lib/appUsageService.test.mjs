import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

function installBrowserGlobals({ token = 'test-jwt-token', fetchImpl }) {
  const store = new Map();
  if (token) store.set('access_token', token);

  globalThis.localStorage = {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
  };

  globalThis.window = {
    localStorage: globalThis.localStorage,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
  };

  globalThis.fetch = fetchImpl;
}

test('appUsageService fetches IST employee usage, aggregates totals, and AppWebUsagePage renders cleanly', async () => {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    ssr: {
      external: ['react', 'react-dom', 'react-dom/server', 'react-router-dom', 'lucide-react'],
    },
  });

  try {
    const svc = await vite.ssrLoadModule('/src/lib/appUsageService.js');
    const authDef = await vite.ssrLoadModule('/src/context/authContextDef.js');
    const pageMod = await vite.ssrLoadModule('/src/pages/AppWebUsagePage.jsx');

    const todayStr = svc.getISTDateInputValue();
    const sampleRows = [
      {
        id: 'u1',
        user_id: 'emp-1',
        attendance_id: 'att-1',
        app_name: 'VS Code',
        window_title: 'agent.py',
        domain: null,
        category: 'productive',
        started_at: `${todayStr}T10:30:00+05:30`,
        ended_at: `${todayStr}T10:30:30+05:30`,
        duration_seconds: 30,
      },
      {
        id: 'u2',
        user_id: 'emp-1',
        attendance_id: 'att-1',
        app_name: 'Google Chrome',
        window_title: 'GitHub',
        domain: 'github.com',
        category: 'productive',
        started_at: `${todayStr}T10:31:00+05:30`,
        ended_at: `${todayStr}T10:31:30+05:30`,
        duration_seconds: 30,
      },
    ];

    const seenUrls = [];
    installBrowserGlobals({
      fetchImpl: async (url) => {
        seenUrls.push(url);
        const parsed = new URL(url);
        assert.equal(parsed.pathname, '/activities/usage');
        assert.equal(parsed.searchParams.get('employee_id'), 'emp-1');
        assert.equal(parsed.searchParams.get('date'), todayStr);
        assert.equal(parsed.searchParams.get('limit'), '2000');

        return new Response(
          JSON.stringify({
            data: sampleRows,
            total_count: 2,
            summary: {
              total_seconds: 60,
              web_seconds: 30,
              productive_seconds: 60,
              unproductive_seconds: 0,
              neutral_seconds: 0,
              app_tracking_enabled: true,
              attendance_status: 'working',
              active_attendance_id: 'att-1',
              last_sample_at: `${todayStr}T10:31:00+05:30`,
              top_apps: [],
              top_websites: [],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    const res = await svc.fetchAppUsageForEmployeeDate('emp-1', todayStr);
    assert.equal(res.error, null);
    assert.equal(res.totalCount, 2);
    assert.equal(res.data.length, 2);
    assert.equal(res.summary.attendance_status, 'working');

    const agg = svc.aggregateAppUsage(res.data);
    assert.equal(agg.totalSeconds, 60);
    assert.equal(agg.totalWebSeconds, 30);
    assert.equal(agg.productiveSeconds, 60);
    assert.equal(agg.topApps.length, 2);
    assert.equal(agg.topWebsites.length, 1);
    assert.equal(agg.topWebsites[0].domain, 'github.com');

    const html = renderToStaticMarkup(
      React.createElement(
        authDef.AuthContext.Provider,
        {
          value: {
            user: { id: 'emp-1', email: 'emp@example.com' },
            profile: { id: 'emp-1', full_name: 'Emp One', role: 'employee' },
          },
        },
        React.createElement(pageMod.AppWebUsagePage)
      )
    );
    assert.match(html, /App &amp; Web Usage/);
  } finally {
    await vite.close();
  }
});
