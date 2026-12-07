export const ROLES = {
  EMPLOYEE: 'employee',
  TEAM_LEAD: 'team_lead',
  HR: 'hr',
  MANAGER: 'manager',
  ADMIN: 'admin',
  SUPER_ADMIN: 'super_admin',
};

/**
 * Normalizes any database role string into one of the 6 canonical roles
 */
export function normalizeRole(role) {
  if (!role) return ROLES.EMPLOYEE;
  const clean = String(role).trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (clean === 'super_admin' || clean === 'superadmin') return ROLES.SUPER_ADMIN;
  if (clean === 'admin' || clean === 'administrator') return ROLES.ADMIN;
  if (clean === 'manager' || clean === 'fleet_manager') return ROLES.MANAGER;
  if (clean === 'hr' || clean === 'human_resources' || clean === 'hr_manager') return ROLES.HR;
  if (clean === 'team_lead' || clean === 'teamlead' || clean === 'lead') return ROLES.TEAM_LEAD;
  return ROLES.EMPLOYEE;
}

export function isAdminOrSuperAdmin(role) {
  const norm = normalizeRole(role);
  return norm === ROLES.ADMIN || norm === ROLES.SUPER_ADMIN;
}

/**
 * Get user-friendly capitalized display label for a role
 */
export function getRoleDisplayName(role) {
  const norm = normalizeRole(role);
  switch (norm) {
    case ROLES.SUPER_ADMIN:
      return 'Super Administrator';
    case ROLES.ADMIN:
      return 'Administrator';
    case ROLES.MANAGER:
      return 'Manager';
    case ROLES.HR:
      return 'Human Resources';
    case ROLES.TEAM_LEAD:
      return 'Team Lead';
    case ROLES.EMPLOYEE:
    default:
      return 'Employee';
  }
}

/**
 * Return dedicated dashboard route path for each role
 */
export function getRoleDashboardPath(role) {
  const norm = normalizeRole(role);
  switch (norm) {
    case ROLES.SUPER_ADMIN:
      return '/dashboard/super-admin';
    case ROLES.ADMIN:
      return '/dashboard/admin';
    case ROLES.MANAGER:
      return '/dashboard/manager';
    case ROLES.HR:
      return '/dashboard/hr';
    case ROLES.TEAM_LEAD:
      return '/dashboard/team-lead';
    case ROLES.EMPLOYEE:
    default:
      return '/dashboard/employee';
  }
}
