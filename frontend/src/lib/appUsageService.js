import { apiRequest } from '../services/apiClient';
import { getTeamAttendanceToday, parseISTDate } from './attendanceService';
import { ROLES, normalizeRole } from './roleUtils';

export function getISTDateInputValue(date = new Date()) {
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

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

export function formatTimeIST(isoString) {
  if (!isoString) return '—';
  const d = parseISTDate(isoString);
  if (!d) return '—';
  return d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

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
    const { data, error } = await getTeamAttendanceToday();
    if (error) {
      return { data: [], error };
    }

    let list = (data || []).map((emp) => ({
      id: emp.userId,
      full_name: emp.fullName,
      department: emp.department,
      employee_code: emp.employeeCode,
      role: emp.role,
    }));

    if (role === ROLES.TEAM_LEAD && profile?.department) {
      list = list.filter((p) => p.department === profile.department);
    }

    list.sort((a, b) => (a.full_name || '').localeCompare(b.full_name || ''));
    return { data: list, error: null };
  } catch (err) {
    return { data: [], error: err };
  }
}

export async function fetchAppTrackingSetting() {
  try {
    const data = await apiRequest('/settings/monitor');
    return {
      enabled: data?.app_tracking_enabled !== false,
      error: null,
    };
  } catch (err) {
    return { enabled: true, error: err };
  }
}

export async function fetchAppUsageForEmployeeDate(employeeId, dateStr) {
  if (!employeeId || !dateStr) {
    return { data: [], totalCount: 0, summary: null, error: null };
  }

  try {
    const params = new URLSearchParams({
      employee_id: employeeId,
      date: dateStr,
      limit: '2000',
    });
    const res = await apiRequest(`/activities/usage?${params.toString()}`);
    const data = Array.isArray(res?.data) ? res.data : [];
    return {
      data,
      totalCount: Number(res?.total_count ?? data.length),
      summary: res?.summary || null,
      error: null,
    };
  } catch (err) {
    return { data: [], totalCount: 0, summary: null, error: err };
  }
}

export function aggregateAppUsage(rows = []) {
  const appMap = new Map();
  const webMap = new Map();
  let totalSeconds = 0;
  let totalWebSeconds = 0;
  let productiveSeconds = 0;
  let unproductiveSeconds = 0;
  let neutralSeconds = 0;

  for (const row of rows) {
    const dur = Math.max(0, Number(row.duration_seconds) || 0);
    const cat = row.category || 'neutral';
    totalSeconds += dur;

    if (cat === 'productive') productiveSeconds += dur;
    else if (cat === 'unproductive') unproductiveSeconds += dur;
    else neutralSeconds += dur;

    const appName = (row.app_name || 'Unknown App').trim();
    if (!appMap.has(appName)) {
      appMap.set(appName, {
        appName,
        totalSeconds: 0,
        samples: 0,
        latestTitle: row.window_title || null,
        category: cat,
      });
    }
    const appEntry = appMap.get(appName);
    appEntry.totalSeconds += dur;
    appEntry.samples += 1;
    if (!appEntry.latestTitle && row.window_title) {
      appEntry.latestTitle = row.window_title;
    }

    if (row.domain) {
      totalWebSeconds += dur;
      const domain = row.domain.toLowerCase();
      if (!webMap.has(domain)) {
        webMap.set(domain, {
          domain,
          totalSeconds: 0,
          samples: 0,
          browsers: new Set(),
          category: cat,
        });
      }
      const webEntry = webMap.get(domain);
      webEntry.totalSeconds += dur;
      webEntry.samples += 1;
      webEntry.browsers.add(appName);
    }
  }

  const topApps = Array.from(appMap.values())
    .map((item) => ({
      ...item,
      sharePct: totalSeconds > 0 ? Math.round((item.totalSeconds / totalSeconds) * 100) : 0,
    }))
    .sort((a, b) => b.totalSeconds - a.totalSeconds);

  const topWebsites = Array.from(webMap.values())
    .map((item) => ({
      ...item,
      browsers: Array.from(item.browsers),
      sharePct: totalWebSeconds > 0 ? Math.round((item.totalSeconds / totalWebSeconds) * 100) : 0,
    }))
    .sort((a, b) => b.totalSeconds - a.totalSeconds);

  return {
    totalSeconds,
    totalWebSeconds,
    productiveSeconds,
    unproductiveSeconds,
    neutralSeconds,
    topApps,
    topWebsites,
  };
}
