import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

import {
  isScreenshotCapturePermitted,
  createScreenshotCaptureController,
} from './screenshotPolicy.js';
import {
  hasEffectivePermission,
  canAccessRoute,
  getProtectedRouteDecision,
  buildSidebarNavItems,
} from './rbacPolicy.js';
import { ROLES } from './roleUtils.js';

test('DEFECT-SS-POLICY-01: screenshot policy helper fails closed and blocks capture when disabled', async () => {
  assert.equal(isScreenshotCapturePermitted(null), false);
  assert.equal(isScreenshotCapturePermitted(undefined), false);
  assert.equal(isScreenshotCapturePermitted({}), false);
  assert.equal(isScreenshotCapturePermitted({ screenshots_enabled: false }), false);
  assert.equal(isScreenshotCapturePermitted({ screenshots_enabled: true }), true);

  let starts = 0;
  let stops = 0;
  let capturedCallback = null;
  const uploads = [];

  const mockScreenshotAPI = {
    start() {
      starts += 1;
    },
    stop() {
      stops += 1;
    },
    setIntervalMinutes() {},
    onCaptured(cb) {
      capturedCallback = cb;
      return () => {
        capturedCallback = null;
      };
    },
  };

  const ctrl = createScreenshotCaptureController({
    screenshotAPI: mockScreenshotAPI,
    uploadScreenshot: async (body) => {
      uploads.push(body);
    },
  });

  // Disabled initially: handleCaptured drops capture, never uploads
  ctrl.setPolicy({ enabled: false, intervalMinutes: 5 });
  const rBlocked = await ctrl.handleCaptured({ data: 'abc', capturedAt: '2026-12-07T10:00:00Z' });
  assert.equal(rBlocked.queued, false);
  assert.equal(starts, 0);
  assert.equal(uploads.length, 0);

  // Enabled: start() invoked and capture uploads
  ctrl.setPolicy({ enabled: true, intervalMinutes: 5 });
  assert.equal(starts, 1);
  assert.ok(capturedCallback);
  await capturedCallback({ data: 'img1', capturedAt: '2026-12-07T10:05:00Z' });
  assert.equal(uploads.length, 1);

  // Disabled mid-session: stops, drops queue, ignores further captures
  ctrl.setPolicy({ enabled: false, intervalMinutes: 5 });
  assert.ok(stops >= 1);
  const rAfterDisable = await ctrl.handleCaptured({ data: 'img2', capturedAt: '2026-12-07T10:10:00Z' });
  assert.equal(rAfterDisable.queued, false);
  assert.equal(uploads.length, 1);

  // Re-enabled: resumes cleanly
  ctrl.setPolicy({ enabled: true, intervalMinutes: 5 });
  assert.equal(starts, 2);
  await capturedCallback({ data: 'img3', capturedAt: '2026-12-07T10:15:00Z' });
  assert.equal(uploads.length, 2);
  ctrl.dispose();
});

test('DEFECT-UI-01: all 6 roles enforce effective backend permissions in routes and sidebar', () => {
  const hrAllowed = {
    role: 'hr',
    account_status: 'approved',
    permissions: ['employees.view', 'attendance.view', 'timesheets.view', 'idle.manage'],
  };
  const managerAllowed = {
    role: 'manager',
    account_status: 'approved',
    permissions: ['employees.view', 'attendance.view', 'timesheets.view', 'screenshots.view', 'idle.manage'],
  };
  const teamLead = {
    role: 'team_lead',
    account_status: 'approved',
    permissions: ['employees.view', 'attendance.view', 'screenshots.view', 'idle.manage'],
  };
  const employee = {
    role: 'employee',
    account_status: 'approved',
    permissions: ['attendance.view', 'timesheets.view'],
  };
  const admin = {
    role: 'admin',
    account_status: 'approved',
    permissions: ['dashboard.view', 'employees.view', 'timesheets.view', 'idle.manage', 'audit.view'],
  };
  const superAdmin = {
    role: 'super_admin',
    account_status: 'approved',
    permissions: [],
  };

  // HR & Manager permitted on /admin/timesheets & /admin/idle-alerts when permission active
  for (const p of [hrAllowed, managerAllowed]) {
    const items = buildSidebarNavItems(p).map((i) => i.path);
    assert.ok(items.includes('/admin/timesheets'));
    assert.ok(items.includes('/admin/idle-alerts'));
    assert.equal(
      canAccessRoute(p, {
        allowedRoles: [ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN],
        requiredPermission: 'timesheets.view',
      }),
      true
    );
    assert.equal(
      canAccessRoute(p, {
        allowedRoles: [ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN],
        requiredPermission: 'idle.manage',
      }),
      true
    );
    assert.equal(
      canAccessRoute(p, {
        allowedRoles: [ROLES.SUPER_ADMIN],
      }),
      false
    );
  }

  // Dynamic revocation hides sidebar link and blocks direct URL
  const hrRevoked = { ...hrAllowed, permissions: ['employees.view', 'attendance.view'] };
  const hrRevPaths = buildSidebarNavItems(hrRevoked).map((i) => i.path);
  assert.equal(hrRevPaths.includes('/admin/timesheets'), false);
  assert.equal(hrRevPaths.includes('/admin/idle-alerts'), false);
  assert.equal(
    canAccessRoute(hrRevoked, {
      allowedRoles: [ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN],
      requiredPermission: 'idle.manage',
    }),
    false
  );

  // Team Lead & Employee remain blocked from /admin/idle-alerts & /admin/timesheets
  for (const p of [teamLead, employee]) {
    const paths = buildSidebarNavItems(p).map((i) => i.path);
    assert.equal(paths.includes('/admin/timesheets'), false);
    assert.equal(paths.includes('/admin/idle-alerts'), false);
    assert.equal(
      canAccessRoute(p, {
        allowedRoles: [ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN],
        requiredPermission: 'idle.manage',
      }),
      false
    );
  }

  // Admin stays blocked from Super Admin exclusive routes; Super Admin retains all
  assert.equal(canAccessRoute(admin, { allowedRoles: [ROLES.SUPER_ADMIN] }), false);
  assert.equal(canAccessRoute(admin, { allowedRoles: [ROLES.ADMIN, ROLES.SUPER_ADMIN], requiredPermission: 'audit.view' }), true);
  assert.equal(hasEffectivePermission(superAdmin, 'admins.manage'), true);
  assert.equal(hasEffectivePermission(superAdmin, 'system.health'), true);
  assert.ok(buildSidebarNavItems(superAdmin).map((i) => i.path).includes('/dashboard/super-admin'));
});

test('DEFECT-UI-02: mandatory password rotation blocks dashboards until cleared and SSR renders ForcePasswordChangePage', async () => {
  const lockedUser = {
    id: 'u1',
    role: 'hr',
    account_status: 'approved',
    must_change_password: true,
    min_password_length: 12,
  };
  const cleanUser = { ...lockedUser, must_change_password: false };

  for (const blockedPath of ['/dashboard', '/dashboard/hr', '/admin/timesheets', '/profile']) {
    assert.equal(
      getProtectedRouteDecision({ user: { id: 'u1' }, profile: lockedUser, loading: false, pathname: blockedPath }),
      'redirect_change_password'
    );
  }
  assert.equal(
    getProtectedRouteDecision({ user: { id: 'u1' }, profile: lockedUser, loading: false, pathname: '/change-password' }),
    'allow'
  );
  assert.equal(
    getProtectedRouteDecision({ user: { id: 'u1' }, profile: cleanUser, loading: false, pathname: '/dashboard/hr' }),
    'allow'
  );
  assert.equal(
    getProtectedRouteDecision({ user: { id: 'u1' }, profile: cleanUser, loading: false, pathname: '/change-password' }),
    'redirect_dashboard'
  );

  const vite = await createServer({
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const [{ ForcePasswordChangePage }, { AuthContext }] = await Promise.all([
      vite.ssrLoadModule('/src/pages/ForcePasswordChangePage.jsx'),
      vite.ssrLoadModule('/src/context/authContextDef.js'),
    ]);
    const html = renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        {
          value: {
            user: { id: 'u1' },
            profile: lockedUser,
            refreshProfile: async () => cleanUser,
            signOut: async () => {},
          },
        },
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/change-password'] },
          React.createElement(ForcePasswordChangePage)
        )
      )
    );
    assert.ok(html.includes('Password Rotation Required'));
    assert.ok(html.includes('Minimum 12 characters'));
  } finally {
    await vite.close();
  }
});

test('HR & Manager screenshot RBAC controls sidebar, routes, and renders ScreenshotsPage without admin delete controls', async () => {
  const hrUser = {
    id: 'hr1',
    role: 'hr',
    account_status: 'approved',
    permissions: ['employees.view', 'attendance.view', 'timesheets.view', 'screenshots.view', 'idle.manage'],
  };
  const managerUser = {
    id: 'mgr1',
    role: 'manager',
    account_status: 'approved',
    permissions: ['employees.view', 'attendance.view', 'timesheets.view', 'screenshots.view', 'idle.manage'],
  };
  const employeeUser = {
    id: 'emp1',
    role: 'employee',
    account_status: 'approved',
    permissions: ['attendance.view', 'timesheets.view'],
  };
  const teamLeadUser = {
    id: 'tl1',
    role: 'team_lead',
    account_status: 'approved',
    permissions: ['employees.view', 'attendance.view', 'screenshots.view', 'idle.manage'],
  };

  for (const p of [hrUser, managerUser]) {
    assert.ok(buildSidebarNavItems(p).map((i) => i.path).includes('/screenshots'));
    assert.equal(
      canAccessRoute(p, {
        allowedRoles: [ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN, ROLES.TEAM_LEAD],
        requiredPermission: 'screenshots.view',
      }),
      true
    );
  }

  // Revoking screenshots.view dynamically hides HR & Manager access
  for (const p of [hrUser, managerUser]) {
    const revoked = { ...p, permissions: ['employees.view', 'attendance.view'] };
    assert.equal(buildSidebarNavItems(revoked).map((i) => i.path).includes('/screenshots'), false);
    assert.equal(
      canAccessRoute(revoked, {
        allowedRoles: [ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN, ROLES.TEAM_LEAD],
        requiredPermission: 'screenshots.view',
      }),
      false
    );
  }

  // Employee remains blocked; Team Lead retains scoped /screenshots route
  assert.equal(buildSidebarNavItems(employeeUser).map((i) => i.path).includes('/screenshots'), false);
  assert.equal(
    canAccessRoute(employeeUser, {
      allowedRoles: [ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN, ROLES.TEAM_LEAD],
      requiredPermission: 'screenshots.view',
    }),
    false
  );
  assert.equal(
    canAccessRoute(teamLeadUser, {
      allowedRoles: [ROLES.HR, ROLES.MANAGER, ROLES.ADMIN, ROLES.SUPER_ADMIN, ROLES.TEAM_LEAD],
      requiredPermission: 'screenshots.view',
    }),
    true
  );

  // SSR ScreenshotsPage for HR: renders Employee Screenshots heading, omits Admin Delete/Purge UI
  const vite = await createServer({
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const [{ ScreenshotsPage }, { AuthContext }] = await Promise.all([
      vite.ssrLoadModule('/src/pages/ScreenshotsPage.jsx'),
      vite.ssrLoadModule('/src/context/authContextDef.js'),
    ]);
    for (const actor of [hrUser, managerUser]) {
      const html = renderToStaticMarkup(
        React.createElement(
          AuthContext.Provider,
          { value: { user: actor, profile: actor } },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/screenshots'] },
            React.createElement(ScreenshotsPage)
          )
        )
      );
      assert.ok(html.includes('Employee Screenshots'));
      assert.equal(html.includes('Policy &amp; Storage'), false);
      assert.equal(html.includes('Audited Screenshot Deletion'), false);
    }
  } finally {
    await vite.close();
  }
});
