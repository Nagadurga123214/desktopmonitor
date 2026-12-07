import { apiRequest } from '../services/apiClient.js';

export function getRouteTitle(path = '') {
  if (path.startsWith('/dashboard/employee')) return 'Employee Portal';
  if (path.startsWith('/dashboard/team-lead')) return 'Team Lead Portal';
  if (path.startsWith('/dashboard/hr')) return 'HRM Portal';
  if (path.startsWith('/dashboard/manager')) return 'Manager Portal';
  if (path.startsWith('/dashboard/super-admin')) return 'Super Admin Portal';
  if (path.startsWith('/super-admin/admins')) return 'Administrator Governance';
  if (path.startsWith('/super-admin/system')) return 'System Health & Backup';
  if (path.startsWith('/dashboard/admin')) return 'Admin Portal';
  if (path.startsWith('/admin/users')) return 'User Approvals';
  if (path.startsWith('/admin/employees')) return 'Employees';
  if (path.startsWith('/admin/organization')) return 'Departments & Teams';
  if (path.startsWith('/admin/attendance')) return 'Attendance Management';
  if (path.startsWith('/admin/timesheets')) return 'Timesheets';
  if (path.startsWith('/admin/productivity')) return 'Productivity & Rules';
  if (path.startsWith('/admin/usage')) return 'App & Web Usage';
  if (path.startsWith('/admin/idle-alerts')) return 'Idle & Alerts';
  if (path.startsWith('/admin/shifts')) return 'Shifts & Holidays';
  if (path.startsWith('/admin/devices')) return 'Devices & Agents';
  if (path.startsWith('/admin/reports')) return 'Reports & Exports';
  if (path.startsWith('/admin/notifications')) return 'Notifications';
  if (path.startsWith('/admin/rbac')) return 'Roles & Permissions';
  if (path.startsWith('/admin/audit-logs')) return 'Security & Audit Logs';
  if (path.startsWith('/dashboard')) return 'Overview Portal';
  if (path.startsWith('/monitoring')) return 'Live Monitoring';
  if (path.startsWith('/live-status')) return 'Live Status';
  if (path.startsWith('/attendance')) return 'Attendance & Shifts';
  if (path.startsWith('/team-attendance')) return 'Team Attendance Reports';
  if (path.startsWith('/employees')) return 'Employee Status';
  if (path.startsWith('/app-usage')) return 'App & Web Usage';
  if (path.startsWith('/activity')) return 'Activity Logs';
  if (path.startsWith('/alerts')) return 'Alerts & Reports';
  if (path.startsWith('/screenshots')) return 'Workstation Screenshots';
  if (path.startsWith('/settings')) return 'System Settings';
  if (path.startsWith('/profile')) return 'Employee Profile';
  return 'Workforce Telemetry';
}

export function getUrlQueryParam(key, fallback = '') {
  try {
    const search =
      typeof window !== 'undefined' && window.location && window.location.search
        ? window.location.search
        : '';
    if (!search) return fallback;
    const val = new URLSearchParams(search).get(key);
    return val !== null && val !== '' ? val : fallback;
  } catch {
    return fallback;
  }
}

export const SEARCH_CATEGORY_META = {
  employees: { label: 'Employees' },
  departments: { label: 'Departments & Teams' },
  attendance: { label: 'Attendance Records' },
  timesheets: { label: 'Timesheets' },
  approvals: { label: 'Approvals' },
  screenshots: { label: 'Screenshots' },
  activities: { label: 'Activity & Security' },
  usage: { label: 'App & Web Usage' },
};

/**
 * Compute next highlighted result index for ArrowUp / ArrowDown keyboard navigation.
 */
export function getNextSearchIndex(currentIndex, key, totalItems) {
  if (!totalItems || totalItems <= 0) return -1;
  if (key === 'ArrowDown') {
    return currentIndex < totalItems - 1 ? currentIndex + 1 : 0;
  }
  if (key === 'ArrowUp') {
    return currentIndex > 0 ? currentIndex - 1 : totalItems - 1;
  }
  return currentIndex;
}

/**
 * Query FastAPI GET /search with authenticated JWT & role-based filtering.
 */
export async function executeGlobalSearch(
  query,
  { category = '', limit = 5, offset = 0, signal } = {}
) {
  const clean = String(query || '').trim();
  if (!clean) {
    return {
      query: '',
      role: 'employee',
      total: 0,
      limit,
      offset,
      has_more: false,
      categories: [],
      results: [],
    };
  }

  const params = new URLSearchParams({
    q: clean,
    limit: String(limit),
    offset: String(offset),
  });
  if (category) {
    params.set('category', category);
  }

  return apiRequest(`/search?${params.toString()}`, signal ? { signal } : {});
}
