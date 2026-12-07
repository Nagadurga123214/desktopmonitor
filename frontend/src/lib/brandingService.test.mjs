import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';
import { computeLogoMetrics, convertDarkLogoToLight } from './brandingService.js';

test('computeLogoMetrics trims uniform dark margins and isolates compact icon from wide wordmarks', () => {
  // Synthetic 120x40 dark-background banner (#0d192b) with a left 20x20 emblem + right 50x16 wordmark
  const width = 120;
  const height = 40;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      rgba[i] = 13;
      rgba[i + 1] = 25;
      rgba[i + 2] = 43;
      rgba[i + 3] = 255;
    }
  }
  // Draw emblem block x=[10..30], y=[10..30]
  for (let y = 10; y < 30; y++) {
    for (let x = 10; x < 30; x++) {
      const i = (y * width + x) * 4;
      rgba[i] = 225;
      rgba[i + 1] = 29;
      rgba[i + 2] = 72;
    }
  }
  // Draw wordmark block x=[42..105], y=[12..28]
  for (let y = 12; y < 28; y++) {
    for (let x = 42; x < 105; x++) {
      const i = (y * width + x) * 4;
      rgba[i] = 248;
      rgba[i + 1] = 250;
      rgba[i + 2] = 252;
    }
  }

  const m = computeLogoMetrics(rgba, width, height, 4);
  assert.equal(m.isDarkBackground, true);
  assert.equal(m.cropX, 6);
  assert.equal(m.cropY, 6);
  assert.ok(m.cropW < width);
  assert.ok(m.cropH < height);
  assert.ok(m.compactW < m.cropW && m.compactW <= 34);

  // Also verify dark-background -> transparent light-surface conversion
  const lightRgba = convertDarkLogoToLight(rgba, width, height, m);
  // Corner background becomes transparent
  assert.equal(lightRgba[3], 0);
  // Left emblem red mark remains red
  const emblemIdx = (20 * width + 20) * 4;
  assert.ok(lightRgba[emblemIdx + 3] > 200);
  assert.ok(lightRgba[emblemIdx] > lightRgba[emblemIdx + 1]);
  // Right white wordmark maps to deep navy (#0F213D)
  const wordIdx = (20 * width + 70) * 4;
  assert.equal(lightRgba[wordIdx], 15);
  assert.equal(lightRgba[wordIdx + 1], 33);
  assert.equal(lightRgba[wordIdx + 2], 61);
  assert.ok(lightRgba[wordIdx + 3] > 200);

  // Simulate corner alpha feathering (like real company_logo.png where BR corner alpha=100)
  const feathered = new Uint8ClampedArray(rgba);
  feathered[0] = 20;
  feathered[1] = 0;
  feathered[2] = 20;
  feathered[(height * width - 1) * 4 + 3] = 100;
  const mFeathered = computeLogoMetrics(feathered, width, height, 4);
  assert.equal(mFeathered.isDarkBackground, true);
});

test('Sidebar renders expanded full-width branding header and collapsed compact logo across roles', async () => {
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
    const sidebarMod = await vite.ssrLoadModule('/src/components/navigation/Sidebar.jsx');
    const Sidebar = sidebarMod.Sidebar;

    for (const role of ['admin', 'hr', 'team_lead', 'employee']) {
      const authVal = {
        user: { id: `${role}-1`, email: `${role}@example.com`, user_metadata: { role } },
        profile: { id: `${role}-1`, full_name: `Test ${role}`, role, account_status: 'approved', is_active: true },
        signOut: async () => {},
      };

      const expandedHtml = renderToStaticMarkup(
        React.createElement(
          authDef.AuthContext.Provider,
          { value: authVal },
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(Sidebar, { isOpen: false, onClose: () => {}, isCollapsed: false, onToggleCollapse: () => {} })
          )
        )
      );
      assert.ok(expandedHtml.includes('data-collapsed="false"'));
      assert.ok(expandedHtml.includes('max-h-[62px]'));
      assert.ok(expandedHtml.includes('object-contain'));
      assert.ok(expandedHtml.includes('Collapse sidebar'));

      const collapsedHtml = renderToStaticMarkup(
        React.createElement(
          authDef.AuthContext.Provider,
          { value: authVal },
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(Sidebar, { isOpen: false, onClose: () => {}, isCollapsed: true, onToggleCollapse: () => {} })
          )
        )
      );
      assert.ok(collapsedHtml.includes('data-collapsed="true"'));
      assert.ok(collapsedHtml.includes('max-h-[46px]'));
      assert.ok(collapsedHtml.includes('Expand sidebar'));
    }
  } finally {
    await vite.close();
  }
});
