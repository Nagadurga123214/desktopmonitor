import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

function installBrowserGlobals({ token = 'test-jwt-token', fetchImpl }) {
  const store = new Map();
  if (token) store.set('access_token', token);
  const events = [];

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

  const listeners = new Map();
  globalThis.window = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      events.push(evt.type);
      listeners.get(evt.type)?.forEach((fn) => fn(evt));
      return true;
    },
  };
  globalThis.Event = class MockEvent {
    constructor(type) {
      this.type = type;
    }
  };
  globalThis.fetch = fetchImpl;
  return { events };
}

test('userApprovalService API success, empty, auth failure, server error, and AdminUsersPage SSR', async () => {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    ssr: {
      external: ['react', 'react-dom', 'react-dom/server', 'react-router-dom', 'lucide-react'],
    },
  });

  try {
    const svc = await vite.ssrLoadModule('/src/lib/userApprovalService.js');
    const authDef = await vite.ssrLoadModule('/src/context/authContextDef.js');
    const pageMod = await vite.ssrLoadModule('/src/pages/AdminUsersPage.jsx');

    // 1. API Success + status normalization (MySQL 'approved' -> 'active', 'rejected'/'disabled' -> 'disabled')
    const realRows = [
      { id: '1', full_name: 'Pending Employee', account_status: 'pending', is_active: false },
      { id: '2', full_name: 'Approved Admin', account_status: 'approved', is_active: true },
      { id: '3', full_name: 'Suspended Emp', account_status: 'suspended', is_active: false },
      { id: '4', full_name: 'Rejected Emp', account_status: 'rejected', is_active: false },
      { id: '5', full_name: 'Disabled Emp', account_status: 'disabled', is_active: false },
    ];
    installBrowserGlobals({
      fetchImpl: async (url, init) => {
        assert.ok(url.endsWith('/users'), `Unexpected URL: ${url}`);
        assert.equal(init.headers.Authorization, 'Bearer test-jwt-token');
        return new Response(JSON.stringify(realRows), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    const okRes = await svc.listUsersForApproval();
    assert.equal(okRes.error, null);
    assert.equal(okRes.data.length, 5);
    assert.equal(svc.getUserApprovalStatus(okRes.data[0]), 'pending');
    assert.equal(svc.getUserApprovalStatus(okRes.data[1]), 'active');
    assert.equal(svc.getUserApprovalStatus(okRes.data[2]), 'suspended');
    assert.equal(svc.getUserApprovalStatus(okRes.data[3]), 'disabled');
    assert.equal(svc.getUserApprovalStatus(okRes.data[4]), 'disabled');

    // 2. Empty result
    installBrowserGlobals({
      fetchImpl: async () =>
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    const emptyRes = await svc.listUsersForApproval();
    assert.equal(emptyRes.error, null);
    assert.deepEqual(emptyRes.data, []);

    // 3. Authentication & RBAC errors (401 / 403)
    installBrowserGlobals({
      fetchImpl: async () =>
        new Response(JSON.stringify({ detail: 'Invalid or expired authentication token.' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    const res401 = await svc.listUsersForApproval();
    assert.equal(res401.data, null);
    assert.equal(res401.error.status, 401);

    installBrowserGlobals({
      fetchImpl: async () =>
        new Response(JSON.stringify({ detail: 'You do not have permission to perform this action.' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    const res403 = await svc.listUsersForApproval();
    assert.equal(res403.data, null);
    assert.equal(res403.error.status, 403);

    // 4. Server failure (500) & Network failure (TypeError: Failed to fetch)
    installBrowserGlobals({
      fetchImpl: async () =>
        new Response(JSON.stringify({ detail: 'Database unavailable' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    const res500 = await svc.listUsersForApproval();
    assert.equal(res500.data, null);
    assert.equal(res500.error.status, 500);
    assert.match(res500.error.message, /Database unavailable/);

    installBrowserGlobals({
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const resNet = await svc.listUsersForApproval();
    assert.equal(resNet.data, null);
    assert.equal(resNet.error.status, 0);
    assert.match(resNet.error.message, /Unable to reach the backend User Approvals API/);

    // 5. Mutations (approve pending -> POST /approve, edit active -> PATCH, disable -> POST /disable)
    const calls = [];
    const { events } = installBrowserGlobals({
      fetchImpl: async (url, init) => {
        calls.push({ url, method: init?.method || 'GET', body: init?.body });
        return new Response(JSON.stringify({ id: '1', account_status: 'approved', is_active: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
    const appPending = await svc.approveUserAccount({
      userId: '1',
      role: 'employee',
      designation: 'Engineer',
      department: 'Engineering',
      employeeCode: 'EMP100',
      isExistingActive: false,
    });
    assert.equal(appPending.error, null);
    assert.ok(calls[0].url.endsWith('/users/1/approve') && calls[0].method === 'POST');

    await svc.approveUserAccount({
      userId: '2',
      role: 'manager',
      designation: 'Eng Manager',
      department: 'Engineering',
      employeeCode: 'EMP101',
      isExistingActive: true,
    });
    assert.ok(calls[1].url.endsWith('/users/2') && calls[1].method === 'PATCH');

    await svc.rejectUserAccount('1');
    assert.ok(calls[2].url.endsWith('/users/1/disable') && calls[2].method === 'POST');

    const suspRes = await svc.suspendUserAccount({
      userId: '1',
      until: '2026-12-10T10:00:00+05:30',
      reason: 'Policy review',
    });
    assert.equal(suspRes.error, null);
    assert.ok(calls[3].url.endsWith('/users/1/suspend') && calls[3].method === 'POST');
    assert.equal(JSON.parse(calls[3].body).reason, 'Policy review');

    const reinstRes = await svc.reinstateUserAccount('1');
    assert.equal(reinstRes.error, null);
    assert.ok(calls[4].url.endsWith('/users/1/reinstate') && calls[4].method === 'POST');
    assert.equal(events.length, 5);

    // Validation error (422) propagates friendly error message for suspend modal display
    installBrowserGlobals({
      fetchImpl: async () =>
        new Response(JSON.stringify({ detail: 'Suspension end time must be in the future.' }), {
          status: 422,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    const susp422 = await svc.suspendUserAccount({
      userId: '1',
      until: '2025-01-01T00:00:00+05:30',
      reason: 'Past test',
    });
    assert.equal(susp422.data, null);
    assert.equal(susp422.error.status, 422);
    assert.match(susp422.error.message, /future/i);

    // 6. AdminUsersPage & AdminEmployeesPage SSR render cleanly
    const html = renderToStaticMarkup(
      React.createElement(
        authDef.AuthContext.Provider,
        { value: { user: { id: 'adm1', role: 'admin' }, refreshProfile: async () => {} } },
        React.createElement(pageMod.default)
      )
    );
    assert.ok(html.includes('User Approvals'));
    assert.equal(html.includes('Pending (0)'), false);
    assert.equal(html.includes('All (0)'), false);

    const empPageMod = await vite.ssrLoadModule('/src/pages/AdminEmployeesPage.jsx');
    const empHtml = renderToStaticMarkup(
      React.createElement(
        authDef.AuthContext.Provider,
        { value: { user: { id: 'adm1', role: 'admin' }, refreshProfile: async () => {} } },
        React.createElement(empPageMod.AdminEmployeesPage)
      )
    );
    assert.ok(empHtml.includes('Employee Directory'));
  } finally {
    await vite.close();
  }
});
