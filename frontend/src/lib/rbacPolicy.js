import { ROLES, normalizeRole } from './roleUtils.js';

export const DEFAULT_PERMISSIONS_BY_ROLE = {
  [ROLES.SUPER_ADMIN]: ['*'],
  [ROLES.ADMIN]: [
    'dashboard.view',
    'employees.view',
    'employees.create',
    'employees.edit',
    'employees.export',
    'departments.manage',
    'attendance.view',
    'attendance.approve',
    'timesheets.view',
    'timesheets.approve',
    'productivity.manage',
    'screenshots.view',
    'screenshots.delete',
    'idle.manage',
    'shifts.manage',
    'settings.manage',
    'rbac.manage',
    'devices.manage',
    'reports.export',
    'notifications.broadcast',
    'audit.view',
  ],
  [ROLES.MANAGER]: [
    'dashboard.view',
    'employees.view',
    'attendance.view',
    'timesheets.view',
    'productivity.manage',
    'screenshots.view',
    'idle.manage',
    'reports.export',
  ],
  [ROLES.HR]: [
    'dashboard.view',
    'employees.view',
    'employees.edit',
    'employees.export',
    'attendance.view',
    'attendance.approve',
    'timesheets.view',
    'timesheets.approve',
    'shifts.manage',
    'screenshots.view',
    'idle.manage',
    'reports.export',
    'notifications.broadcast',
  ],
  [ROLES.TEAM_LEAD]: [
    'dashboard.view',
    'employees.view',
    'attendance.view',
    'timesheets.view',
    'screenshots.view',
    'idle.manage',
    'reports.export',
  ],
  [ROLES.EMPLOYEE]: ['attendance.view', 'timesheets.view'],
};

export function hasEffectivePermission(profile, permissionCode) {
  if (!permissionCode) return true;
  if (!profile) return false;

  const role = normalizeRole(profile.role);
  if (role === ROLES.SUPER_ADMIN) {
    return true;
  }

  if (Array.isArray(profile.permissions)) {
    return profile.permissions.includes(permissionCode);
  }

  const fallback = DEFAULT_PERMISSIONS_BY_ROLE[role] || [];
  return fallback.includes('*') || fallback.includes(permissionCode);
}

export function canAccessRoute(
  profile,
  { allowedRoles = [], requiredPermission = null } = {}
) {
  if (!profile) return false;
  const userRole = normalizeRole(profile.role);

  if (Array.isArray(allowedRoles) && allowedRoles.length > 0) {
    const normalizedAllowed = allowedRoles.map(normalizeRole);
    if (!normalizedAllowed.includes(userRole)) {
      return false;
    }
  }

  if (requiredPermission && !hasEffectivePermission(profile, requiredPermission)) {
    return false;
  }

  return true;
}

export function shouldEnforcePasswordRotation(profile) {
  return Boolean(profile && profile.must_change_password === true);
}

export function getProtectedRouteDecision({ user, profile, loading, pathname }) {
  if (loading || (user && !profile)) {
    return 'loading';
  }
  if (!user || !profile) {
    return 'unauthenticated';
  }

  const isApproved =
    profile?.account_status === 'approved' || profile?.account_status === 'active';
  if (!isApproved) {
    return 'pending_approval';
  }

  if (shouldEnforcePasswordRotation(profile)) {
    return pathname === '/change-password' ? 'allow' : 'redirect_change_password';
  }

  if (pathname === '/change-password') {
    return 'redirect_dashboard';
  }

  return 'allow';
}

export function buildSidebarNavItems(
  profile,
  { alertsBadge, pendingUsersBadge } = {}
) {
  const userRole = normalizeRole(profile?.role);

  let candidates;
  switch (userRole) {
    case ROLES.EMPLOYEE:
      candidates = [
        { label: 'Employee Dashboard', path: '/dashboard/employee', iconKey: 'dashboard', allowedRoles: [ROLES.EMPLOYEE] },
        { label: 'Attendance', path: '/attendance', iconKey: 'clock', allowedRoles: [ROLES.EMPLOYEE] },
        { label: 'App & Web Usage', path: '/app-usage', iconKey: 'globe', allowedRoles: [ROLES.EMPLOYEE] },
        { label: 'My Alerts', path: '/alerts', iconKey: 'bell', badge: alertsBadge, allowedRoles: [ROLES.EMPLOYEE] },
        { label: 'My Profile', path: '/profile', iconKey: 'userCheck', allowedRoles: [ROLES.EMPLOYEE] },
      ];
      break;

    case ROLES.TEAM_LEAD:
      candidates = [
        { label: 'Team Lead Dashboard', path: '/dashboard/team-lead', iconKey: 'dashboard', allowedRoles: [ROLES.TEAM_LEAD] },
        { label: 'Live Monitoring', path: '/monitoring', iconKey: 'monitor', badge: 'Live', allowedRoles: [ROLES.TEAM_LEAD], requiredPermission: 'screenshots.view' },
        { label: 'Attendance', path: '/attendance', iconKey: 'clock', allowedRoles: [ROLES.TEAM_LEAD] },
        { label: 'Team Attendance', path: '/team-attendance', iconKey: 'calendarCheck', allowedRoles: [ROLES.TEAM_LEAD], requiredPermission: 'attendance.view' },
        { label: 'Employee Status', path: '/employees', iconKey: 'users', allowedRoles: [ROLES.TEAM_LEAD], requiredPermission: 'employees.view' },
        { label: 'App & Web Usage', path: '/app-usage', iconKey: 'globe', allowedRoles: [ROLES.TEAM_LEAD] },
        { label: 'Squad Alerts', path: '/alerts', iconKey: 'bell', badge: alertsBadge, allowedRoles: [ROLES.TEAM_LEAD] },
        { label: 'My Profile', path: '/profile', iconKey: 'userCheck', allowedRoles: [ROLES.TEAM_LEAD] },
      ];
      break;

    case ROLES.HR:
      candidates = [
        { label: 'HR Dashboard', path: '/dashboard/hr', iconKey: 'dashboard', allowedRoles: [ROLES.HR] },
        { label: 'Employee Status', path: '/employees', iconKey: 'users', allowedRoles: [ROLES.HR], requiredPermission: 'employees.view' },
        { label: 'Attendance', path: '/attendance', iconKey: 'clock', allowedRoles: [ROLES.HR] },
        { label: 'Team Attendance', path: '/team-attendance', iconKey: 'calendarCheck', allowedRoles: [ROLES.HR], requiredPermission: 'attendance.view' },
        { label: 'Timesheets', path: '/admin/timesheets', iconKey: 'clipboardCheck', allowedRoles: [ROLES.HR], requiredPermission: 'timesheets.view' },
        { label: 'Screenshots', path: '/screenshots', iconKey: 'camera', allowedRoles: [ROLES.HR], requiredPermission: 'screenshots.view' },
        { label: 'Idle & Alerts', path: '/admin/idle-alerts', iconKey: 'shieldAlert', badge: alertsBadge, allowedRoles: [ROLES.HR], requiredPermission: 'idle.manage' },
        { label: 'App & Web Usage', path: '/app-usage', iconKey: 'globe', allowedRoles: [ROLES.HR] },
        { label: 'Activity Logs', path: '/activity', iconKey: 'activity', allowedRoles: [ROLES.HR], requiredPermission: 'employees.view' },
        { label: 'Policy Alerts', path: '/alerts', iconKey: 'bell', badge: alertsBadge, allowedRoles: [ROLES.HR] },
        { label: 'My Profile', path: '/profile', iconKey: 'userCheck', allowedRoles: [ROLES.HR] },
      ];
      break;

    case ROLES.SUPER_ADMIN:
      candidates = [
        { label: 'Super Admin Portal', path: '/dashboard/super-admin', iconKey: 'crown', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Admin Governance', path: '/super-admin/admins', iconKey: 'userCog', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Employees', path: '/admin/employees', iconKey: 'users', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'User Approvals', path: '/admin/users', iconKey: 'userPlus', badge: pendingUsersBadge, allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Departments & Teams', path: '/admin/organization', iconKey: 'building2', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Attendance Management', path: '/admin/attendance', iconKey: 'calendarCheck', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Timesheets', path: '/admin/timesheets', iconKey: 'clipboardCheck', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Productivity & Rules', path: '/admin/productivity', iconKey: 'trendingUp', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'App & Web Usage', path: '/admin/usage', iconKey: 'globe', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Screenshots', path: '/screenshots', iconKey: 'camera', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Live Monitoring', path: '/monitoring', iconKey: 'monitor', badge: 'Live', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Idle & Alerts', path: '/admin/idle-alerts', iconKey: 'shieldAlert', badge: alertsBadge, allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Shifts & Holidays', path: '/admin/shifts', iconKey: 'calendarDays', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Devices & Agents', path: '/admin/devices', iconKey: 'laptop', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Reports & Exports', path: '/admin/reports', iconKey: 'fileBarChart', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Notifications', path: '/admin/notifications', iconKey: 'megaphone', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Roles & Permissions', path: '/admin/rbac', iconKey: 'shieldCheck', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Settings & Branding', path: '/settings', iconKey: 'settings', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'Security & Audit Logs', path: '/admin/audit-logs', iconKey: 'fileText', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'System & Retention', path: '/super-admin/system', iconKey: 'hardDrive', allowedRoles: [ROLES.SUPER_ADMIN] },
        { label: 'My Profile', path: '/profile', iconKey: 'userCheck', allowedRoles: [ROLES.SUPER_ADMIN] },
      ];
      break;

    case ROLES.ADMIN:
      candidates = [
        { label: 'Dashboard Overview', path: '/dashboard/admin', iconKey: 'dashboard', allowedRoles: [ROLES.ADMIN], requiredPermission: 'dashboard.view' },
        { label: 'Employees', path: '/admin/employees', iconKey: 'users', allowedRoles: [ROLES.ADMIN], requiredPermission: 'employees.view' },
        { label: 'User Approvals', path: '/admin/users', iconKey: 'userPlus', badge: pendingUsersBadge, allowedRoles: [ROLES.ADMIN], requiredPermission: 'employees.edit' },
        { label: 'Departments & Teams', path: '/admin/organization', iconKey: 'building2', allowedRoles: [ROLES.ADMIN], requiredPermission: 'departments.manage' },
        { label: 'Attendance Management', path: '/admin/attendance', iconKey: 'calendarCheck', allowedRoles: [ROLES.ADMIN], requiredPermission: 'attendance.view' },
        { label: 'Timesheets', path: '/admin/timesheets', iconKey: 'clipboardCheck', allowedRoles: [ROLES.ADMIN], requiredPermission: 'timesheets.view' },
        { label: 'Productivity & Rules', path: '/admin/productivity', iconKey: 'trendingUp', allowedRoles: [ROLES.ADMIN], requiredPermission: 'productivity.manage' },
        { label: 'App & Web Usage', path: '/admin/usage', iconKey: 'globe', allowedRoles: [ROLES.ADMIN], requiredPermission: 'reports.export' },
        { label: 'Screenshots', path: '/screenshots', iconKey: 'camera', allowedRoles: [ROLES.ADMIN], requiredPermission: 'screenshots.view' },
        { label: 'Idle & Alerts', path: '/admin/idle-alerts', iconKey: 'shieldAlert', badge: alertsBadge, allowedRoles: [ROLES.ADMIN], requiredPermission: 'idle.manage' },
        { label: 'Shifts & Holidays', path: '/admin/shifts', iconKey: 'calendarDays', allowedRoles: [ROLES.ADMIN], requiredPermission: 'shifts.manage' },
        { label: 'Devices & Agents', path: '/admin/devices', iconKey: 'laptop', allowedRoles: [ROLES.ADMIN], requiredPermission: 'devices.manage' },
        { label: 'Reports & Exports', path: '/admin/reports', iconKey: 'fileBarChart', allowedRoles: [ROLES.ADMIN], requiredPermission: 'reports.export' },
        { label: 'Notifications', path: '/admin/notifications', iconKey: 'megaphone', allowedRoles: [ROLES.ADMIN], requiredPermission: 'notifications.broadcast' },
        { label: 'Roles & Permissions', path: '/admin/rbac', iconKey: 'shieldCheck', allowedRoles: [ROLES.ADMIN], requiredPermission: 'rbac.manage' },
        { label: 'Settings & Branding', path: '/settings', iconKey: 'settings', allowedRoles: [ROLES.ADMIN], requiredPermission: 'settings.manage' },
        { label: 'Security & Audit Logs', path: '/admin/audit-logs', iconKey: 'fileText', allowedRoles: [ROLES.ADMIN], requiredPermission: 'audit.view' },
        { label: 'My Profile', path: '/profile', iconKey: 'userCheck', allowedRoles: [ROLES.ADMIN] },
      ];
      break;

    case ROLES.MANAGER:
    default:
      candidates = [
        { label: 'Manager Dashboard', path: '/dashboard/manager', iconKey: 'dashboard', allowedRoles: [ROLES.MANAGER] },
        { label: 'Screenshots', path: '/screenshots', iconKey: 'camera', allowedRoles: [ROLES.MANAGER], requiredPermission: 'screenshots.view' },
        { label: 'Live Monitoring', path: '/monitoring', iconKey: 'monitor', badge: 'Live', allowedRoles: [ROLES.MANAGER], requiredPermission: 'screenshots.view' },
        { label: 'Attendance', path: '/attendance', iconKey: 'clock', allowedRoles: [ROLES.MANAGER] },
        { label: 'Team Attendance', path: '/team-attendance', iconKey: 'calendarCheck', allowedRoles: [ROLES.MANAGER], requiredPermission: 'attendance.view' },
        { label: 'Employee Status', path: '/employees', iconKey: 'users', allowedRoles: [ROLES.MANAGER], requiredPermission: 'employees.view' },
        { label: 'Timesheets', path: '/admin/timesheets', iconKey: 'clipboardCheck', allowedRoles: [ROLES.MANAGER], requiredPermission: 'timesheets.view' },
        { label: 'Idle & Alerts', path: '/admin/idle-alerts', iconKey: 'shieldAlert', badge: alertsBadge, allowedRoles: [ROLES.MANAGER], requiredPermission: 'idle.manage' },
        { label: 'App & Web Usage', path: '/app-usage', iconKey: 'globe', allowedRoles: [ROLES.MANAGER] },
        { label: 'Activity Logs', path: '/activity', iconKey: 'activity', allowedRoles: [ROLES.MANAGER], requiredPermission: 'employees.view' },
        { label: 'Alerts & Reports', path: '/alerts', iconKey: 'bell', badge: alertsBadge, allowedRoles: [ROLES.MANAGER] },
        { label: 'My Profile', path: '/profile', iconKey: 'userCheck', allowedRoles: [ROLES.MANAGER] },
        { label: 'System Settings', path: '/settings', iconKey: 'settings', allowedRoles: [ROLES.MANAGER] },
      ];
      break;
  }

  return candidates.filter((item) =>
    canAccessRoute(profile, {
      allowedRoles: item.allowedRoles,
      requiredPermission: item.requiredPermission || null,
    })
  );
}
