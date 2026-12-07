import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

import {
  executeGlobalSearch,
  getNextSearchIndex,
  getRouteTitle,
  getUrlQueryParam,
} from './globalSearchService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..', '..');

function installStorageStub(token = 'header-test-jwt') {
  const store = new Map();
  if (token) store.set('access_token', token);
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

test('getNextSearchIndex wraps ArrowDown and ArrowUp cleanly', () => {
  assert.equal(getNextSearchIndex(-1, 'ArrowDown', 3), 0);
  assert.equal(getNextSearchIndex(0, 'ArrowDown', 3), 1);
  assert.equal(getNextSearchIndex(2, 'ArrowDown', 3), 0);
  assert.equal(getNextSearchIndex(0, 'ArrowUp', 3), 2);
  assert.equal(getNextSearchIndex(2, 'ArrowUp', 3), 1);
  assert.equal(getNextSearchIndex(-1, 'ArrowDown', 0), -1);
});

test('getRouteTitle resolves all portal and admin paths without conflating search', () => {
  assert.equal(getRouteTitle('/admin/users'), 'User Approvals');
  assert.equal(getRouteTitle('/admin/employees'), 'Employees');
  assert.equal(getRouteTitle('/admin/organization'), 'Departments & Teams');
  assert.equal(getRouteTitle('/admin/timesheets'), 'Timesheets');
  assert.equal(getRouteTitle('/screenshots'), 'Workstation Screenshots');
  assert.equal(getUrlQueryParam('search', 'fallback'), 'fallback');
});

test('executeGlobalSearch short-circuits blank input and queries /search with JWT', async () => {
  installStorageStub('test-jwt-123');
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify({
        query: 'EMP001',
        role: 'admin',
        total: 1,
        limit: 5,
        offset: 0,
        has_more: false,
        categories: [
          {
            category: 'employees',
            label: 'Employees',
            total: 1,
            items: [
              {
                id: 'emp:1',
                category: 'employees',
                category_label: 'Employees',
                title: 'Rahul Sharma',
                subtitle: 'EMP001 · Engineering',
                badge: 'employee',
                route: '/admin/employees?search=EMP001',
              },
            ],
          },
        ],
        results: [
          {
            id: 'emp:1',
            category: 'employees',
            category_label: 'Employees',
            title: 'Rahul Sharma',
            subtitle: 'EMP001 · Engineering',
            badge: 'employee',
            route: '/admin/employees?search=EMP001',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    const empty = await executeGlobalSearch('   ');
    assert.equal(empty.total, 0);
    assert.equal(calls.length, 0);

    const res = await executeGlobalSearch('EMP001');
    assert.equal(res.total, 1);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.includes('/search?q=EMP001&limit=5&offset=0'));
    assert.equal(calls[0].init.headers.Authorization, 'Bearer test-jwt-123');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Header renders clean search input decoupled from active pageTitle ("User Approvals") and supports clear button', async () => {
  installStorageStub('ssr-jwt');
  const vite = await createServer({
    root: frontendRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
    ssr: {
      external: ['react', 'react-dom', 'react-router-dom', 'lucide-react'],
    },
  });

  try {
    const authContextMod = await vite.ssrLoadModule('/src/context/authContextDef.js');
    const idleContextMod = await vite.ssrLoadModule('/src/context/idleTrackerContextDef.js');
    const headerMod = await vite.ssrLoadModule('/src/components/navigation/Header.jsx');
    const AuthContext = authContextMod.AuthContext;
    const IdleTrackerContext = idleContextMod.IdleTrackerContext;
    const Header = headerMod.Header;

    const authValue = {
      user: { id: 'adm-1', email: 'admin@example.com' },
      profile: { id: 'adm-1', full_name: 'Admin User', role: 'admin', account_status: 'approved' },
      signOut: async () => {},
    };

    const idleValue = {
      todayRecord: null,
      attendanceLoading: false,
      attendanceError: null,
      staleCheckPending: false,
      refreshAttendanceRecord: async () => {},
      applyAttendanceRecord: () => {},
    };

    const emptySearchHtml = renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        { value: authValue },
        React.createElement(
          IdleTrackerContext.Provider,
          { value: idleValue },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/admin/users'] },
            React.createElement(Header, { onMenuClick: () => {} })
          )
        )
      )
    );

    assert.ok(emptySearchHtml.includes('>User Approvals</h1>'));
    assert.ok(emptySearchHtml.includes('placeholder="Search employees, departments, activities..."'));
    assert.ok(emptySearchHtml.includes('name="td_global_search"'));
    assert.ok(/autoComplete="off"/i.test(emptySearchHtml));
    assert.ok(emptySearchHtml.includes('value=""'));
    assert.ok(!emptySearchHtml.includes('value="User Approvals"'));

    const activeSearchHtml = renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        { value: authValue },
        React.createElement(
          IdleTrackerContext.Provider,
          { value: idleValue },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/admin/users'] },
            React.createElement(Header, {
              onMenuClick: () => {},
              searchValue: 'Rahul',
              onSearchChange: () => {},
            })
          )
        )
      )
    );

    assert.ok(activeSearchHtml.includes('value="Rahul"'));
    assert.ok(activeSearchHtml.includes('aria-label="Clear search"'));
  } finally {
    await vite.close();
  }
});
