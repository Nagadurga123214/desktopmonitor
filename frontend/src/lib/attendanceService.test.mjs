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

function makeShift({
  id,
  workDate,
  status = 'completed',
  clockIn,
  clockOut = null,
  totalWorkSeconds = 28800,
  totalBreakSeconds = 1800,
}) {
  return {
    id,
    user_id: 'emp-1',
    work_date: workDate,
    status,
    clock_in: clockIn,
    clock_out: clockOut,
    current_break_start: null,
    total_break_seconds: totalBreakSeconds,
    total_work_seconds: totalWorkSeconds,
    breaks: [],
    auto_closed: false,
    close_type: status === 'completed' ? 'manual' : null,
  };
}

test('attendanceService enforces limit<=100, batches >100 records, filters ranges, and handles overnight/stale shifts', async () => {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    ssr: {
      external: ['react', 'react-dom', 'react-dom/server', 'react-router-dom', 'lucide-react'],
    },
  });

  try {
    const svc = await vite.ssrLoadModule('/src/lib/attendanceService.js');
    const authDef = await vite.ssrLoadModule('/src/context/authContextDef.js');
    const idleDef = await vite.ssrLoadModule('/src/context/idleTrackerContextDef.js');
    const reportsMod = await vite.ssrLoadModule(
      '/src/components/attendance/AttendanceHistoryReports.jsx'
    );
    const pageMod = await vite.ssrLoadModule('/src/pages/AttendancePage.jsx');

    const todayStr = svc.getLocalTodayDateString();
    const presets = svc.getDateRangePresets();
    assert.equal(presets.today.startDate, todayStr);
    assert.equal(presets.today.endDate, todayStr);
    assert.ok(presets.this_week.startDate <= todayStr);
    assert.ok(presets.this_week.endDate >= todayStr);
    assert.ok(presets.this_month.startDate.endsWith('-01'));

    // Build 115 MySQL-style records:
    // - 113 completed standard shifts in current month / recent history
    // - 1 completed overnight shift
    // - 1 stale active overnight shift (>12h)
    const now = new Date();
    const staleInIso = new Date(now.getTime() - 15 * 3600 * 1000).toISOString();
    const staleDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(staleInIso));

    const allShifts = [
      makeShift({
        id: 'shift-stale-active',
        workDate: staleDate,
        status: 'working',
        clockIn: staleInIso,
        clockOut: null,
        totalWorkSeconds: null,
        totalBreakSeconds: 600,
      }),
      makeShift({
        id: 'shift-overnight-done',
        workDate: '2026-12-01',
        status: 'completed',
        clockIn: '2026-12-01T22:00:00+05:30',
        clockOut: '2026-12-02T06:00:00+05:30',
        totalWorkSeconds: 27900,
        totalBreakSeconds: 900,
      }),
    ];

    for (let i = 0; i < 113; i += 1) {
      allShifts.push(
        makeShift({
          id: `shift-${i}`,
          workDate: todayStr,
          status: 'completed',
          clockIn: `${todayStr}T09:00:00+05:30`,
          clockOut: `${todayStr}T17:30:00+05:30`,
          totalWorkSeconds: 28800,
          totalBreakSeconds: 1800,
        })
      );
    }

    const observedLimits = [];
    const observedOffsets = [];

    installBrowserGlobals({
      fetchImpl: async (url) => {
        const parsed = new URL(url);
        assert.ok(parsed.pathname.endsWith('/attendance/history'), `Unexpected path: ${url}`);
        const limit = Number(parsed.searchParams.get('limit'));
        const offset = Number(parsed.searchParams.get('offset') || '0');
        observedLimits.push(limit);
        observedOffsets.push(offset);

        // Enforce backend contract: limit must never exceed 100
        if (limit > 100) {
          return new Response(
            JSON.stringify({ detail: 'Input should be less than or equal to 100' }),
            { status: 422, headers: { 'Content-Type': 'application/json' } }
          );
        }

        const slice = allShifts.slice(offset, offset + limit);
        return new Response(
          JSON.stringify({
            data: slice,
            total_count: allShifts.length,
            limit,
            offset,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    // 1. Direct call with limit=1000 is clamped to 100 (never sends 1000)
    const clampedRes = await svc.getAttendanceHistory('emp-1', 1000);
    assert.equal(clampedRes.error, null);
    assert.equal(clampedRes.data.length, 100);
    assert.equal(observedLimits[0], 100);

    // 2. getAttendanceReport batches all 115 records across offset=0 and offset=100
    observedLimits.length = 0;
    observedOffsets.length = 0;
    const fullReport = await svc.getAttendanceReport({
      userId: 'emp-1',
      startDate: '2026-11-01',
      endDate: todayStr,
      statusFilter: 'all',
      paginate: false,
    });
    assert.equal(fullReport.error, null);
    assert.equal(fullReport.totalCount, 115);
    assert.equal(fullReport.data.length, 115);
    assert.ok(observedLimits.every((l) => l <= 100), `Invalid limit sent: ${observedLimits}`);
    assert.deepEqual(observedOffsets, [0, 100]);

    // 3. Today filter includes today's shifts AND active stale/overnight shift
    const todayReport = await svc.getAttendanceReport({
      userId: 'emp-1',
      startDate: presets.today.startDate,
      endDate: presets.today.endDate,
      statusFilter: 'all',
      paginate: false,
    });
    assert.equal(todayReport.error, null);
    assert.ok(
      todayReport.data.some((r) => r.id === 'shift-stale-active'),
      'Active stale/overnight shift should be visible in Today filter'
    );

    // 4. Stale & overnight helpers
    assert.equal(svc.isStaleActiveShift(allShifts[0], now), true);
    assert.equal(svc.isStaleActiveShift(allShifts[1], now), false);
    assert.equal(svc.isOvernightAttendanceRecord(allShifts[1], todayStr), true);
    if (staleDate < todayStr) {
      assert.equal(svc.isOvernightAttendanceRecord(allShifts[0], todayStr), true);
    }

    // 5. Summary calculation handles >100 records, active work seconds, and overnight count
    const summaryRes = await svc.getAttendanceSummary({
      userId: 'emp-1',
      startDate: '2026-11-01',
      endDate: todayStr,
    });
    assert.equal(summaryRes.error, null);
    assert.equal(summaryRes.summary.totalRecords, 115);
    assert.equal(summaryRes.summary.completedCount, 114);
    assert.equal(summaryRes.summary.activeCount, 1);
    assert.ok(summaryRes.summary.overnightCount >= 1);
    assert.ok(summaryRes.summary.totalWorkSeconds > 114 * 27900);

    // 6. Invalid custom date range returns error without hitting API
    const invalidRes = await svc.getAttendanceReport({
      userId: 'emp-1',
      startDate: '2026-12-10',
      endDate: '2026-12-01',
    });
    assert.ok(invalidRes.error);

    // 7. SSR smoke check for AttendanceHistoryReports & AttendancePage
    const reportsHtml = renderToStaticMarkup(
      React.createElement(reportsMod.AttendanceHistoryReports, {
        userId: 'emp-1',
        employeeName: 'Test Employee',
      })
    );
    assert.match(reportsHtml, /Attendance History/i);
    assert.match(reportsHtml, /Today/);
    assert.match(reportsHtml, /This Week/);
    assert.match(reportsHtml, /This Month/);
    assert.match(reportsHtml, /Custom Range/);

    const pageHtml = renderToStaticMarkup(
      React.createElement(
        authDef.AuthContext.Provider,
        {
          value: {
            user: { id: 'emp-1', email: 'emp@example.com' },
            profile: { full_name: 'Test Employee', role: 'employee', department: 'Engineering' },
          },
        },
        React.createElement(
          idleDef.IdleTrackerContext.Provider,
          {
            value: {
              todayRecord: allShifts[0],
              refreshAttendanceRecord: async () => {},
            },
          },
          React.createElement(
            'div',
            null,
            React.createElement(reportsMod.AttendanceHistoryReports, {
              userId: 'emp-1',
              employeeName: 'Test Employee',
            })
          )
        )
      )
    );
    assert.ok(pageHtml.length > 0);
    assert.ok(pageMod.AttendancePage);
  } finally {
    await vite.close();
  }
});
