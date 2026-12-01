import { supabase } from './supabase';
import { ROLES, normalizeRole } from './roleUtils';

/**
 * Current IST calendar date in YYYY-MM-DD format.
 */
export function getISTDateInputValue(date = new Date()) {
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/**
 * Compute UTC ISO boundaries for an IST calendar day (YYYY-MM-DD).
 */
export function getISTDayBoundsIso(dateStr) {
  const start = new Date(`${dateStr}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return {
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

/**
 * Format duration seconds into compact human-readable text (e.g. "2h 15m" or "4m 30s").
 */
export function formatDurationHuman(totalSeconds) {
  const sec = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;

  if (hrs > 0) {
    return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  }
  if (mins > 0) {
    return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
  }
  return `${remSec}s`;
}

/**
 * Format ISO timestamp to IST time string.
 */
export function formatTimeIST(isoString) {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

/**
 * Fetch active profiles visible to the signed-in user for App & Web Usage inspection.
 */
export async function fetchVisibleUsageEmployees(user, profile) {
  const role = normalizeRole(profile?.role);

  if (role === ROLES.EMPLOYEE && user?.id) {
    return {
      data: [
        {
          id: user.id,
          full_name: profile?.full_name || user.email?.split('@')[0] || 'Me',
          department: profile?.department || null,
          employee_code: profile?.employee_code || null,
          role: profile?.role || 'employee',
        },
      ],
      error: null,
    };
  }

  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, department, employee_code, role, account_status, is_active')
      .eq('account_status', 'active')
      .order('full_name');

    if (error) {
      return { data: [], error };
    }

    let list = (data || []).filter((p) => p.is_active !== false);

    if (role === ROLES.TEAM_LEAD && profile?.department) {
      list = list.filter((p) => p.department === profile.department);
    }

    return { data: list, error: null };
  } catch (err) {
    return { data: [], error: err };
  }
}

/**
 * Fetch whether admin has enabled app & website tracking in monitor_settings.
 */
export async function fetchAppTrackingSetting() {
  try {
    const { data, error } = await supabase
      .from('monitor_settings')
      .select('app_tracking_enabled')
      .eq('id', 1)
      .maybeSingle();

    if (error) {
      return { enabled: true, error };
    }
    return {
      enabled: data?.app_tracking_enabled !== false,
      error: null,
    };
  } catch (err) {
    return { enabled: true, error: err };
  }
}

/**
 * Fetch app_usage rows for a given employee & IST date.
 */
export async function fetchAppUsageForEmployeeDate(employeeId, dateStr) {
  if (!employeeId || !dateStr) {
    return { data: [], error: null };
  }

  try {
    const { startIso, endIso } = getISTDayBoundsIso(dateStr);
    const { data, error } = await supabase
      .from('app_usage')
      .select('id, user_id, attendance_id, app_name, window_title, domain, started_at, duration_seconds')
      .eq('user_id', employeeId)
      .gte('started_at', startIso)
      .lt('started_at', endIso)
      .order('started_at', { ascending: false })
      .limit(5000);

    if (error) {
      return { data: [], error };
    }

    return { data: data || [], error: null };
  } catch (err) {
    return { data: [], error: err };
  }
}

/**
 * Aggregate raw app_usage samples into top applications and top websites.
 */
export function aggregateAppUsage(rows = []) {
  const appMap = new Map();
  const webMap = new Map();
  let totalSeconds = 0;
  let totalWebSeconds = 0;

  for (const row of rows) {
    const duration = Math.max(0, Number(row.duration_seconds) || 0);
    totalSeconds += duration;

    const appName = (row.app_name || 'Unknown App').trim();
    const existingApp = appMap.get(appName) || {
      appName,
      totalSeconds: 0,
      samples: 0,
      latestTitle: '',
      latestAt: '',
    };
    existingApp.totalSeconds += duration;
    existingApp.samples += 1;
    if (
      row.window_title &&
      (!existingApp.latestAt || row.started_at >= existingApp.latestAt)
    ) {
      existingApp.latestTitle = row.window_title;
      existingApp.latestAt = row.started_at;
    }
    appMap.set(appName, existingApp);

    const domain = (row.domain || '').trim().toLowerCase();
    if (domain) {
      totalWebSeconds += duration;
      const existingWeb = webMap.get(domain) || {
        domain,
        totalSeconds: 0,
        samples: 0,
        browsers: new Set(),
      };
      existingWeb.totalSeconds += duration;
      existingWeb.samples += 1;
      existingWeb.browsers.add(appName);
      webMap.set(domain, existingWeb);
    }
  }

  const topApps = Array.from(appMap.values())
    .sort((a, b) => b.totalSeconds - a.totalSeconds)
    .map((item) => ({
      ...item,
      sharePct: totalSeconds > 0 ? Math.round((item.totalSeconds / totalSeconds) * 1000) / 10 : 0,
    }));

  const topWebsites = Array.from(webMap.values())
    .sort((a, b) => b.totalSeconds - a.totalSeconds)
    .map((item) => ({
      domain: item.domain,
      totalSeconds: item.totalSeconds,
      samples: item.samples,
      browsers: Array.from(item.browsers),
      sharePct:
        totalWebSeconds > 0
          ? Math.round((item.totalSeconds / totalWebSeconds) * 1000) / 10
          : 0,
    }));

  return {
    totalSeconds,
    totalWebSeconds,
    topApps,
    topWebsites,
  };
}
