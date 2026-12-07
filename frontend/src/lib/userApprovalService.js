import { apiRequest } from '../services/apiClient';
import { parseISTDate } from './attendanceService';
import { ROLES } from './roleUtils';

export const USER_APPROVALS_UPDATED_EVENT = 'user-approvals-updated';

export const ASSIGNABLE_ROLES = [
  { value: ROLES.EMPLOYEE, label: 'Employee' },
  { value: ROLES.TEAM_LEAD, label: 'Team Lead' },
  { value: ROLES.HR, label: 'Human Resources (HR)' },
  { value: ROLES.MANAGER, label: 'Manager' },
];

export function notifyUserApprovalsUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(USER_APPROVALS_UPDATED_EVENT));
  }
}

/**
 * Normalize backend MySQL user account_status + is_active into the 4 UI buckets:
 * 'pending' | 'active' | 'suspended' | 'disabled'.
 */
export function getUserApprovalStatus(userRecord) {
  const raw = String(userRecord?.account_status || '').trim().toLowerCase();
  if (raw === 'pending') return 'pending';
  if (raw === 'suspended') return 'suspended';
  if (raw === 'disabled' || raw === 'rejected') return 'disabled';
  if (raw === 'approved' || raw === 'active') {
    return userRecord?.is_active === false ? 'disabled' : 'active';
  }
  return 'pending';
}

function buildQuery(params = {}) {
  const searchParams = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      searchParams.set(key, String(value).trim());
    }
  });
  const qs = searchParams.toString();
  return qs ? `?${qs}` : '';
}

function toFriendlyApiError(err, fallbackMessage) {
  if (err?.status === 401) {
    const error = new Error('Your session is invalid or expired. Please sign in again.');
    error.status = 401;
    return error;
  }
  if (err?.status === 403) {
    const error = new Error(err?.message || 'Administrator access is required to manage users.');
    error.status = 403;
    return error;
  }
  if (err?.status >= 500) {
    const error = new Error(err?.message || 'Server error while communicating with User Approvals API.');
    error.status = err.status;
    return error;
  }
  if (err instanceof TypeError || /failed to fetch|networkerror/i.test(err?.message || '')) {
    const error = new Error(
      'Unable to reach the backend User Approvals API. Verify FastAPI is running and try again.'
    );
    error.status = 0;
    return error;
  }
  if (err instanceof Error) {
    return err;
  }
  return new Error(fallbackMessage);
}

/**
 * Format a timestamp in Asia/Kolkata (IST) for display in User Approvals and Pending views.
 */
export function formatDateTimeIST(isoString) {
  if (!isoString) return '—';
  const date = parseISTDate(isoString);
  if (!date || Number.isNaN(date.getTime())) return '—';

  return (
    date.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    }) + ' (IST)'
  );
}

/**
 * Fetch users (pending, active/approved, suspended, disabled/rejected) from FastAPI GET /users.
 * @returns {Promise<{data: Array|null, error: Error|null}>}
 */
export async function listUsersForApproval({ search, accountStatus } = {}) {
  try {
    const qs = buildQuery({
      search,
      account_status: accountStatus,
    });
    const payload = await apiRequest(`/users${qs}`);
    const list = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.data)
      ? payload.data
      : [];
    return { data: list, error: null };
  } catch (err) {
    return {
      data: null,
      error: toFriendlyApiError(err, 'Failed to load user approval records.'),
    };
  }
}

/**
 * Fetch the count of pending users via FastAPI GET /users/pending.
 * @returns {Promise<{count: number|null, error: Error|null}>}
 */
export async function getPendingUserCount() {
  try {
    const payload = await apiRequest('/users/pending');
    const list = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.data)
      ? payload.data
      : [];
    return { count: list.length, error: null };
  } catch (err) {
    return {
      count: null,
      error: toFriendlyApiError(err, 'Failed to load pending user count.'),
    };
  }
}

/**
 * Approve a pending/disabled user or update an existing approved user's role, designation, department, and employee code.
 */
export async function approveUserAccount({
  userId,
  role,
  designation,
  department,
  employeeCode,
  isExistingActive = false,
}) {
  try {
    const body = JSON.stringify({
      role,
      designation,
      department,
      employee_code: employeeCode,
    });

    const data = isExistingActive
      ? await apiRequest(`/users/${userId}`, { method: 'PATCH', body })
      : await apiRequest(`/users/${userId}/approve`, { method: 'POST', body });

    notifyUserApprovalsUpdated();
    return { data, error: null };
  } catch (err) {
    return {
      data: null,
      error: toFriendlyApiError(err, 'Failed to save user approval.'),
    };
  }
}

/**
 * Reject a pending user or disable an existing user account (sets account_status = 'disabled', is_active = false).
 */
export async function rejectUserAccount(userId) {
  try {
    const data = await apiRequest(`/users/${userId}/disable`, {
      method: 'POST',
    });
    notifyUserApprovalsUpdated();
    return { data, error: null };
  } catch (err) {
    return {
      data: null,
      error: toFriendlyApiError(err, 'Failed to disable user account.'),
    };
  }
}

export async function suspendUserAccount({ userId, until, reason }) {
  try {
    const data = await apiRequest(`/users/${userId}/suspend`, {
      method: 'POST',
      body: JSON.stringify({
        until: until || null,
        reason: reason?.trim() || null,
      }),
    });
    notifyUserApprovalsUpdated();
    return { data, error: null };
  } catch (err) {
    return {
      data: null,
      error: toFriendlyApiError(err, 'Failed to suspend user account.'),
    };
  }
}

export async function reinstateUserAccount(userId) {
  try {
    const data = await apiRequest(`/users/${userId}/reinstate`, {
      method: 'POST',
    });
    notifyUserApprovalsUpdated();
    return { data, error: null };
  } catch (err) {
    return {
      data: null,
      error: toFriendlyApiError(err, 'Failed to reinstate user account.'),
    };
  }
}

/**
 * Subscribe to local User Approvals updates dispatched after admin mutations.
 * @param {Function} onChange
 * @returns {Function} cleanup unsubscribe function
 */
export function subscribeToProfileChanges(onChange) {
  if (typeof window === 'undefined' || typeof onChange !== 'function') {
    return () => {};
  }

  const handler = () => {
    onChange();
  };

  window.addEventListener(USER_APPROVALS_UPDATED_EVENT, handler);
  return () => {
    window.removeEventListener(USER_APPROVALS_UPDATED_EVENT, handler);
  };
}
