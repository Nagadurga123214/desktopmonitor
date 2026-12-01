import { supabase } from './supabase';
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
 * Format a timestamp in Asia/Kolkata (IST) for display in User Approvals and Pending views.
 */
export function formatDateTimeIST(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';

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
 * Fetch all users (pending, active, suspended, disabled) with emails via admin SECURITY DEFINER RPC.
 * @returns {Promise<{data: Array, error: Error|null}>}
 */
export async function listUsersForApproval() {
  try {
    const { data, error } = await supabase.rpc('admin_list_users');
    if (error) {
      return { data: [], error };
    }
    return { data: Array.isArray(data) ? data : [], error: null };
  } catch (err) {
    return { data: [], error: err };
  }
}

/**
 * Fetch the count of pending users via admin SECURITY DEFINER RPC.
 * @returns {Promise<{count: number, error: Error|null}>}
 */
export async function getPendingUserCount() {
  try {
    const { data, error } = await supabase.rpc('admin_get_pending_user_count');
    if (error) {
      return { count: 0, error };
    }
    return { count: Number(data) || 0, error: null };
  } catch (err) {
    return { count: 0, error: err };
  }
}

/**
 * Approve a pending (or update an existing) user's role, designation, department, and employee code.
 */
export async function approveUserAccount({
  userId,
  role,
  designation,
  department,
  employeeCode,
}) {
  try {
    const { data, error } = await supabase.rpc('admin_approve_user', {
      p_target_user_id: userId,
      p_role: role,
      p_designation: designation,
      p_department: department,
      p_employee_code: employeeCode,
    });

    if (error) {
      return { data: null, error };
    }

    notifyUserApprovalsUpdated();
    return { data, error: null };
  } catch (err) {
    return { data: null, error: err };
  }
}

/**
 * Reject or disable a user account (sets account_status = 'disabled', is_active = false).
 */
export async function rejectUserAccount(userId) {
  try {
    const { data, error } = await supabase.rpc('admin_reject_user', {
      p_target_user_id: userId,
    });

    if (error) {
      return { data: null, error };
    }

    notifyUserApprovalsUpdated();
    return { data, error: null };
  } catch (err) {
    return { data: null, error: err };
  }
}

export function suspendUserAccount({ userId, until, reason }) {
  return updateSuspension('admin_suspend_user', {
    p_target_user_id: userId,
    p_until: until,
    p_reason: reason,
  });
}

export function reinstateUserAccount(userId) {
  return updateSuspension('admin_reinstate_user', { p_target_user_id: userId });
}

async function updateSuspension(rpc, args) {
  try {
    const { data, error } = await supabase.rpc(rpc, args);
    if (error) return { data: null, error };

    notifyUserApprovalsUpdated();
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

let profileSubscriptionId = 0;

/**
 * Subscribe to real-time INSERT/UPDATE/DELETE changes on public.profiles.
 * @param {Function} onChange
 * @param {string} [userIdFilter] - Optional user ID to filter (`id=eq.<id>`)
 * @returns {Function} cleanup unsubscribe function
 */
export function subscribeToProfileChanges(onChange, userIdFilter = null) {
  const suffix = userIdFilter ? userIdFilter.slice(0, 8) : 'all';
  const channelName = `realtime_profiles_${suffix}_${Date.now()}_${++profileSubscriptionId}`;
  const filterConfig = {
    event: '*',
    schema: 'public',
    table: 'profiles',
  };

  if (userIdFilter) {
    filterConfig.filter = `id=eq.${userIdFilter}`;
  }

  const channel = supabase
    .channel(channelName)
    .on('postgres_changes', filterConfig, (payload) => {
      if (typeof onChange === 'function') {
        onChange(payload);
      }
    })
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
