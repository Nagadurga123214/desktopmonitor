import { API_BASE_URL, apiRequest } from '../services/apiClient.js';

function buildQuery(params = {}) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      sp.set(k, String(v).trim());
    }
  });
  const q = sp.toString();
  return q ? `?${q}` : '';
}

export async function fetchAdminOverview(date) {
  return apiRequest(`/admin/dashboard/overview${buildQuery({ date })}`);
}

export async function fetchDashboardPreferences() {
  return apiRequest('/auth/me/dashboard-preferences');
}

export async function saveDashboardPreferences(prefs) {
  return apiRequest('/auth/me/dashboard-preferences', {
    method: 'PUT',
    body: JSON.stringify(prefs),
  });
}

// Employees
export async function fetchAdminEmployees(params = {}) {
  return apiRequest(`/admin/employees${buildQuery(params)}`);
}

export async function createAdminEmployee(payload) {
  return apiRequest('/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAdminEmployee(userId, payload) {
  return apiRequest(`/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function resetAdminEmployeePassword(userId, newTemporaryPassword) {
  return apiRequest(`/users/${encodeURIComponent(userId)}/reset-password`, {
    method: 'POST',
    body: JSON.stringify({ new_temporary_password: newTemporaryPassword }),
  });
}

export async function bulkImportEmployees(employees) {
  return apiRequest('/admin/employees/bulk-import', {
    method: 'POST',
    body: JSON.stringify({ employees }),
  });
}

// Departments & Teams & Org Hierarchy
export async function fetchDepartments() {
  return apiRequest('/admin/departments');
}
export async function createDepartment(payload) {
  return apiRequest('/admin/departments', { method: 'POST', body: JSON.stringify(payload) });
}
export async function updateDepartment(id, payload) {
  return apiRequest(`/admin/departments/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}
export async function deleteDepartment(id) {
  return apiRequest(`/admin/departments/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchTeams() {
  return apiRequest('/admin/teams');
}
export async function createTeam(payload) {
  return apiRequest('/admin/teams', { method: 'POST', body: JSON.stringify(payload) });
}
export async function updateTeam(id, payload) {
  return apiRequest(`/admin/teams/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}
export async function deleteTeam(id) {
  return apiRequest(`/admin/teams/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchOrgHierarchy() {
  return apiRequest('/admin/org-hierarchy');
}

// Attendance Analytics
export async function fetchAttendanceAnalytics(params = {}) {
  return apiRequest(`/admin/attendance/analytics${buildQuery(params)}`);
}

// Timesheets
export async function fetchTimesheets(params = {}) {
  return apiRequest(`/admin/timesheets${buildQuery(params)}`);
}
export async function reviewTimesheet(payload) {
  return apiRequest('/admin/timesheets/review', { method: 'POST', body: JSON.stringify(payload) });
}
export async function createTimesheetAdjustment(payload) {
  return apiRequest('/admin/timesheets/adjustments', { method: 'POST', body: JSON.stringify(payload) });
}
export async function reviewTimesheetAdjustment(id, payload) {
  return apiRequest(`/admin/timesheets/adjustments/${encodeURIComponent(id)}/review`, { method: 'POST', body: JSON.stringify(payload) });
}

// Productivity
export async function fetchProductivityReport(params = {}) {
  return apiRequest(`/admin/productivity${buildQuery(params)}`);
}
export async function fetchProductivityRules() {
  return apiRequest('/admin/productivity/rules');
}
export async function createProductivityRule(payload) {
  return apiRequest('/admin/productivity/rules', { method: 'POST', body: JSON.stringify(payload) });
}
export async function updateProductivityRule(id, payload) {
  return apiRequest(`/admin/productivity/rules/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}
export async function deleteProductivityRule(id) {
  return apiRequest(`/admin/productivity/rules/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// Org-Wide Usage
export async function fetchOrgUsageSummary(params = {}) {
  return apiRequest(`/admin/usage/summary${buildQuery(params)}`);
}

// Screenshots Policy & Audited Delete
export async function fetchScreenshotPolicyStats() {
  return apiRequest('/admin/screenshots/policy-stats');
}
export async function deleteScreenshotAudited(id, reason) {
  return apiRequest(`/admin/screenshots/${encodeURIComponent(id)}${buildQuery({ reason })}`, { method: 'DELETE' });
}
export async function runScreenshotRetentionCleanup() {
  return apiRequest('/admin/screenshots/retention-cleanup', { method: 'POST' });
}

// Idle Approvals
export async function fetchIdleApprovals(params = {}) {
  return apiRequest(`/admin/idle-approvals${buildQuery(params)}`);
}
export async function approveIdleApproval(id, justification = 'Approved by administrator') {
  return apiRequest(`/admin/idle-approvals/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: JSON.stringify({ justification }),
  });
}
export async function rejectIdleApproval(id, justification) {
  return apiRequest(`/admin/idle-approvals/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: JSON.stringify({ justification }),
  });
}

// Shifts & Holidays
export async function fetchShifts() {
  return apiRequest('/admin/shifts');
}
export async function createShift(payload) {
  return apiRequest('/admin/shifts', { method: 'POST', body: JSON.stringify(payload) });
}
export async function updateShift(id, payload) {
  return apiRequest(`/admin/shifts/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}
export async function deleteShift(id) {
  return apiRequest(`/admin/shifts/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchHolidays(year) {
  return apiRequest(`/admin/holidays${buildQuery({ year })}`);
}
export async function createHoliday(payload) {
  return apiRequest('/admin/holidays', { method: 'POST', body: JSON.stringify(payload) });
}
export async function deleteHoliday(id) {
  return apiRequest(`/admin/holidays/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// Org Settings & Branding
export async function fetchOrganizationSettings() {
  return apiRequest('/admin/organization-settings');
}
export async function updateOrganizationSettings(payload) {
  return apiRequest('/admin/organization-settings', { method: 'PUT', body: JSON.stringify(payload) });
}
export async function updateBranding(payload) {
  return apiRequest('/admin/branding', { method: 'PUT', body: JSON.stringify(payload) });
}
export async function uploadBrandingLogo(imageBase64) {
  return apiRequest('/admin/branding/logo', { method: 'POST', body: JSON.stringify({ image_base64: imageBase64 }) });
}
export async function resetBrandingLogo() {
  return apiRequest('/admin/branding/logo', { method: 'DELETE' });
}

// RBAC
export async function fetchRbacMatrix() {
  return apiRequest('/admin/rbac/matrix');
}
export async function updateRolePermissions(roleId, permissions) {
  return apiRequest(`/admin/rbac/roles/${encodeURIComponent(roleId)}/permissions`, {
    method: 'PUT',
    body: JSON.stringify({ permissions }),
  });
}

// Devices
export async function fetchAgentDevices() {
  return apiRequest('/admin/devices');
}
export async function revokeAgentDevice(id) {
  return apiRequest(`/admin/devices/${encodeURIComponent(id)}/revoke`, { method: 'POST' });
}
export async function restoreAgentDevice(id) {
  return apiRequest(`/admin/devices/${encodeURIComponent(id)}/restore`, { method: 'POST' });
}

// Notifications & Broadcasts
export async function fetchAdminNotifications() {
  return apiRequest('/admin/notifications');
}
export async function createAdminNotification(payload) {
  return apiRequest('/admin/notifications', { method: 'POST', body: JSON.stringify(payload) });
}
export async function deactivateAdminNotification(id) {
  return apiRequest(`/admin/notifications/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
export async function fetchMyNotifications() {
  return apiRequest('/notifications/me');
}
export async function markMyNotificationRead(id) {
  return apiRequest(`/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
}

// Audit Logs
export async function fetchAuditLogs(params = {}) {
  return apiRequest(`/admin/audit-logs${buildQuery(params)}`);
}

// Protected CSV download helper using JWT Authorization header
export async function downloadAdminCsv(endpoint, filename) {
  const token = typeof window !== 'undefined' ? localStorage.getItem('access_token') : null;
  const res = await fetch(`${API_BASE_URL}${endpoint}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    throw new Error(`Export failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function formatDurationCompact(seconds = 0) {
  const sec = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

// Super Admin Governance, Admin Management, Health & Retention APIs
export async function fetchSuperAdminOverview() {
  return apiRequest('/super-admin/overview');
}
export async function fetchPrivilegedAdmins() {
  return apiRequest('/super-admin/admins');
}
export async function createPrivilegedAdmin(payload) {
  return apiRequest('/super-admin/admins', { method: 'POST', body: JSON.stringify(payload) });
}
export async function updatePrivilegedAdmin(userId, payload) {
  return apiRequest(`/super-admin/admins/${encodeURIComponent(userId)}`, { method: 'PATCH', body: JSON.stringify(payload) });
}
export async function suspendPrivilegedAdmin(userId, payload) {
  return apiRequest(`/super-admin/admins/${encodeURIComponent(userId)}/suspend`, { method: 'POST', body: JSON.stringify(payload) });
}
export async function reinstatePrivilegedAdmin(userId) {
  return apiRequest(`/super-admin/admins/${encodeURIComponent(userId)}/reinstate`, { method: 'POST' });
}
export async function disablePrivilegedAdmin(userId) {
  return apiRequest(`/super-admin/admins/${encodeURIComponent(userId)}/disable`, { method: 'POST' });
}
export async function resetPrivilegedAdminPassword(userId, newTemporaryPassword) {
  return apiRequest(`/super-admin/admins/${encodeURIComponent(userId)}/reset-password`, {
    method: 'POST',
    body: JSON.stringify({ new_temporary_password: newTemporaryPassword }),
  });
}
export async function fetchSystemHealth() {
  return apiRequest('/super-admin/system-health');
}
export async function fetchBackupRetention() {
  return apiRequest('/super-admin/backup-retention');
}
export async function fetchConfigSnapshot() {
  return apiRequest('/super-admin/backup-retention/snapshot');
}
export async function runSuperAdminRetentionPurge() {
  return apiRequest('/super-admin/backup-retention/purge', { method: 'POST' });
}
