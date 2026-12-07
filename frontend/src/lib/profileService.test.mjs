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

test('profileService, avatarService, and EmployeeProfilePage use FastAPI + MySQL with zero Supabase calls', async () => {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    ssr: {
      external: ['react', 'react-dom', 'react-dom/server', 'react-router-dom', 'lucide-react'],
    },
  });

  try {
    const profileSvc = await vite.ssrLoadModule('/src/lib/profileService.js');
    const avatarSvc = await vite.ssrLoadModule('/src/lib/avatarService.js');
    const authDef = await vite.ssrLoadModule('/src/context/authContextDef.js');
    const pageMod = await vite.ssrLoadModule('/src/pages/EmployeeProfilePage.jsx');

    const mockUser = {
      id: '11111111-1111-1111-1111-111111111111',
      employee_code: 'EMP-101',
      full_name: 'Aarav Sharma',
      email: 'aarav@example.com',
      phone: '+91 9876543210',
      avatar_url: '/auth/avatars/11111111-1111-1111-1111-111111111111?v=1',
      designation: 'Software Engineer',
      department: 'Engineering',
      role: 'employee',
      account_status: 'approved',
      is_active: true,
      must_change_password: false,
      created_at: '2026-11-15T10:00:00+05:30',
      updated_at: '2026-12-03T10:00:00+05:30',
    };

    const requests = [];
    installBrowserGlobals({
      fetchImpl: async (url, init = {}) => {
        requests.push({ url, method: init.method || 'GET', body: init.body });
        assert.ok(!url.includes('54321'), `Unexpected Supabase URL called: ${url}`);
        assert.equal(init.headers?.Authorization, 'Bearer test-jwt-token');

        if (url.endsWith('/auth/me') && (!init.method || init.method === 'GET')) {
          return new Response(JSON.stringify(mockUser), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (url.endsWith('/auth/me') && init.method === 'PATCH') {
          const patch = JSON.parse(init.body);
          return new Response(JSON.stringify({ ...mockUser, ...patch }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (url.endsWith('/auth/me/avatar') && init.method === 'DELETE') {
          return new Response(JSON.stringify({ ...mockUser, avatar_url: null }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        return new Response(JSON.stringify({ detail: 'Not Found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    // 1. Fetch profile from /auth/me
    const loaded = await profileSvc.getMyProfile();
    assert.equal(loaded.id, mockUser.id);
    assert.equal(loaded.full_name, 'Aarav Sharma');

    // 2. Update profile via PATCH /auth/me (strips non-permitted fields)
    const updated = await profileSvc.updateMyProfile({
      full_name: 'Aarav S.',
      phone: '+91 9123456780',
      role: 'admin',
      employee_code: 'HACK',
    });
    assert.equal(updated.full_name, 'Aarav S.');
    assert.equal(updated.phone, '+91 9123456780');
    const patchReq = requests.find((r) => r.method === 'PATCH');
    assert.ok(patchReq);
    assert.deepEqual(JSON.parse(patchReq.body), {
      full_name: 'Aarav S.',
      phone: '+91 9123456780',
    });

    // 3. Avatar URL resolution and DELETE /auth/me/avatar
    assert.match(avatarSvc.resolveAvatarUrl(mockUser.avatar_url), /\/auth\/avatars\//);
    await avatarSvc.removeProfileAvatar(mockUser.id);
    assert.ok(requests.some((r) => r.url.endsWith('/auth/me/avatar') && r.method === 'DELETE'));

    // 4. SSR check for EmployeeProfilePage (FastAPI JWT & RBAC copy, zero Supabase/RLS text)
    const html = renderToStaticMarkup(
      React.createElement(
        authDef.AuthContext.Provider,
        {
          value: {
            user: mockUser,
            profile: mockUser,
            refreshProfile: async () => mockUser,
            updateProfile: async (u) => ({ ...mockUser, ...u }),
          },
        },
        React.createElement(pageMod.EmployeeProfilePage)
      )
    );

    assert.match(html, /Aarav Sharma/);
    assert.match(html, /FastAPI JWT Authentication/);
    assert.match(html, /Backend Role-Based Authorization/);
    assert.match(html, /Authenticated User UUID/);
    assert.doesNotMatch(html, /Supabase/i);
    assert.doesNotMatch(html, /Row Level Security/i);
    assert.doesNotMatch(html, /auth\.uid\(\)/i);
  } finally {
    await vite.close();
  }
});
