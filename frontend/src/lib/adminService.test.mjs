import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';
import { formatDurationCompact } from './adminService.js';

const ADMIN_PAGES = [
  ['SuperAdminDashboard', '/src/pages/SuperAdminDashboard.jsx'],
  ['SuperAdminAdminsPage', '/src/pages/SuperAdminAdminsPage.jsx'],
  ['SuperAdminSystemPage', '/src/pages/SuperAdminSystemPage.jsx'],
  ['AdminDashboard', '/src/pages/AdminDashboard.jsx'],
  ['AdminEmployeesPage', '/src/pages/AdminEmployeesPage.jsx'],
  ['AdminOrganizationPage', '/src/pages/AdminOrganizationPage.jsx'],
  ['AdminAttendancePage', '/src/pages/AdminAttendancePage.jsx'],
  ['AdminTimesheetsPage', '/src/pages/AdminTimesheetsPage.jsx'],
  ['AdminProductivityPage', '/src/pages/AdminProductivityPage.jsx'],
  ['AdminUsagePage', '/src/pages/AdminUsagePage.jsx'],
  ['AdminIdleAlertsPage', '/src/pages/AdminIdleAlertsPage.jsx'],
  ['AdminShiftsPage', '/src/pages/AdminShiftsPage.jsx'],
  ['AdminDevicesPage', '/src/pages/AdminDevicesPage.jsx'],
  ['AdminReportsPage', '/src/pages/AdminReportsPage.jsx'],
  ['AdminNotificationsPage', '/src/pages/AdminNotificationsPage.jsx'],
  ['AdminRbacPage', '/src/pages/AdminRbacPage.jsx'],
  ['AdminAuditLogsPage', '/src/pages/AdminAuditLogsPage.jsx'],
];

test('formatDurationCompact formats seconds cleanly', () => {
  assert.equal(formatDurationCompact(0), '0m');
  assert.equal(formatDurationCompact(45), '0m');
  assert.equal(formatDurationCompact(3600), '1h 0m');
  assert.equal(formatDurationCompact(5460), '1h 31m');
  assert.equal(formatDurationCompact(-100), '0m');
});

test('all new Admin Dashboard pages render cleanly via Vite SSR', async () => {
  const vite = await createServer({
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
    logLevel: 'silent',
    ssr: {
      external: ['react', 'react-dom', 'react-dom/server', 'react-router-dom', 'lucide-react'],
    },
  });

  try {
    const authDef = await vite.ssrLoadModule('/src/context/authContextDef.js');
    const idleDef = await vite.ssrLoadModule('/src/context/idleTrackerContextDef.js');
    const roleUtils = await vite.ssrLoadModule('/src/lib/roleUtils.js');
    const sidebarMod = await vite.ssrLoadModule('/src/components/navigation/Sidebar.jsx');

    assert.equal(roleUtils.getRoleDashboardPath('super_admin'), '/dashboard/super-admin');
    assert.equal(roleUtils.getRoleDashboardPath('admin'), '/dashboard/admin');
    assert.equal(roleUtils.getRoleDisplayName('super_admin'), 'Super Administrator');
    assert.equal(roleUtils.isAdminOrSuperAdmin('super_admin'), true);
    assert.equal(roleUtils.isAdminOrSuperAdmin('admin'), true);
    assert.equal(roleUtils.isAdminOrSuperAdmin('hr'), false);

    const authValue = {
      user: { id: 'sa-1', email: 'sa@technomold.com', user_metadata: { role: 'super_admin' } },
      profile: { id: 'sa-1', full_name: 'Platform Super Admin', role: 'super_admin', account_status: 'approved', is_active: true },
      loading: false,
      signIn: async () => {},
      signUp: async () => {},
      signOut: async () => {},
      refreshProfile: async () => {},
    };
    const adminAuthValue = {
      user: { id: 'admin-1', email: 'admin@technomold.com', user_metadata: { role: 'admin' } },
      profile: { id: 'admin-1', full_name: 'System Admin', role: 'admin', account_status: 'approved', is_active: true },
      loading: false,
      signIn: async () => {},
      signUp: async () => {},
      signOut: async () => {},
      refreshProfile: async () => {},
    };

    const saSidebarHtml = renderToStaticMarkup(
      React.createElement(
        authDef.AuthContext.Provider,
        { value: authValue },
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(sidebarMod.Sidebar, { isCollapsed: false, isMobileOpen: false, onClose: () => {}, onToggleCollapse: () => {} }),
        ),
      ),
    );
    assert.ok(saSidebarHtml.includes('Super Admin Portal'));
    assert.ok(saSidebarHtml.includes('Admin Governance'));
    assert.ok(saSidebarHtml.includes('System &amp; Retention'));

    const adminSidebarHtml = renderToStaticMarkup(
      React.createElement(
        authDef.AuthContext.Provider,
        { value: adminAuthValue },
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(sidebarMod.Sidebar, { isCollapsed: false, isMobileOpen: false, onClose: () => {}, onToggleCollapse: () => {} }),
        ),
      ),
    );
    assert.ok(!adminSidebarHtml.includes('Super Admin Portal'));
    assert.ok(!adminSidebarHtml.includes('Admin Governance'));
    assert.ok(adminSidebarHtml.includes('Dashboard Overview'));
    const idleValue = {
      isIdle: false,
      idleSeconds: 0,
      activeIdleSession: null,
      pauseIdleTracking: () => {},
      resumeIdleTracking: () => {},
      resetIdleState: () => {},
    };

    for (const [exportName, modPath] of ADMIN_PAGES) {
      const mod = await vite.ssrLoadModule(modPath);
      const Component = mod[exportName] || mod.default;
      assert.equal(typeof Component, 'function', `Expected component export ${exportName}`);
      const html = renderToStaticMarkup(
        React.createElement(
          authDef.AuthContext.Provider,
          { value: authValue },
          React.createElement(
            idleDef.IdleTrackerContext.Provider,
            { value: idleValue },
            React.createElement(
              MemoryRouter,
              null,
              React.createElement(Component)
            )
          )
        )
      );
      assert.ok(html.length > 50, `Expected non-empty SSR markup for ${exportName}`);
    }
  } finally {
    await vite.close();
  }
});
