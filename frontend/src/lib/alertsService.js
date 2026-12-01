import { supabase } from './supabase';

// Must match process_pending_idle_escalations in SQL
export const ESCALATION_THRESHOLD_MINUTES = {
  level1: 5,
  level2: 10,
  level3: 15,
};

/**
 * Formats ISO timestamp to human friendly relative time or formatted date.
 * E.g., "Just now", "5m ago", "1h ago", or formatted time.
 */
export function formatAlertTime(isoString) {
  if (!isoString) return '--:--';
  try {
    const date = new Date(isoString);
    const now = new Date();
    const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);

    if (diffSec < 45) return 'Just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;

    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '--:--';
  }
}

/**
 * Returns human-readable alert title and level description.
 */
export function getAlertMetadata(alert) {
  const level = alert?.level || 1;
  const channel = alert?.escalation_channel || 'employee';

  let title = 'System Alert';
  let badgeVariant = 'warning';

  if (level === 1) {
    title = 'Level 1: Workstation Idle Warning';
    badgeVariant = 'warning';
  } else if (level === 2) {
    title = `Level 2: Escalation to ${channel === 'team_lead' ? 'Team Lead' : 'Supervisor'}`;
    badgeVariant = 'danger';
  } else if (level === 3) {
    title = `Level 3: Policy Breach Alert (${channel.toUpperCase()})`;
    badgeVariant = 'critical';
  }

  return { title, badgeVariant };
}

/**
 * Resolves profile details for a list of user IDs.
 * Queries `employee_directory` first (security barrier view), falling back to `profiles`.
 */
async function resolveUserProfiles(userIds) {
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  const profileMap = {};
  if (uniqueIds.length === 0) return profileMap;

  try {
    // Try employee_directory view first
    const { data, error } = await supabase
      .from('employee_directory')
      .select('id, full_name, department, role')
      .in('id', uniqueIds);

    if (!error && data) {
      data.forEach((p) => {
        profileMap[p.id] = p;
      });
      return profileMap;
    }

    // Fallback directly to profiles table if view is not accessible
    const { data: profData } = await supabase
      .from('profiles')
      .select('id, full_name, department, role')
      .in('id', uniqueIds);

    if (profData) {
      profData.forEach((p) => {
        profileMap[p.id] = p;
      });
    }
  } catch (err) {
    console.warn('[alertsService] Could not resolve profiles for IDs:', uniqueIds, err);
  }

  return profileMap;
}

/**
 * Fetch alerts from `public.system_alerts`.
 * 
 * @param {string} userId - Current authenticated user ID
 * @param {Object} options
 * @param {string|string[]} [options.status='active_or_ack'] - 'active', 'acknowledged', 'resolved', 'dismissed', 'active_or_ack', 'all'
 * @param {string} [options.channel] - 'employee', 'team_lead', 'manager', 'hr'
 * @param {number} [options.level] - 1, 2, 3
 * @param {boolean} [options.assignedOnly=true] - If true, restricts to recipient_id = userId. If false, queries all visible alerts under RLS.
 * @param {number} [options.limit=50] - Result limit
 */
export async function getUserAlerts(userId, options = {}) {
  const {
    status = 'active_or_ack',
    channel = null,
    level = null,
    assignedOnly = true,
    limit = 50,
  } = options;

  try {
    let query = supabase
      .from('system_alerts')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (assignedOnly && userId) {
      query = query.eq('recipient_id', userId);
    }

    // Status filtering
    if (status === 'active_or_ack') {
      query = query.in('status', ['active', 'acknowledged']);
    } else if (Array.isArray(status)) {
      query = query.in('status', status);
    } else if (status && status !== 'all') {
      query = query.eq('status', status);
    }

    // Channel filtering
    if (channel) {
      query = query.eq('escalation_channel', channel);
    }

    // Level filtering
    if (level) {
      query = query.eq('level', level);
    }

    const { data, error } = await query;

    if (error) {
      return { data: null, error };
    }

    const alerts = data || [];

    // Enrich alerts with subject and recipient profiles
    const userIds = alerts.flatMap((a) => [a.user_id, a.recipient_id]);
    const profiles = await resolveUserProfiles(userIds);

    const enrichedAlerts = alerts.map((alert) => {
      const { title, badgeVariant } = getAlertMetadata(alert);
      const subject = profiles[alert.user_id] || null;
      const recipient = profiles[alert.recipient_id] || null;

      return {
        ...alert,
        title,
        badgeVariant,
        time: formatAlertTime(alert.created_at),
        subject_name: subject?.full_name || 'Workstation Node',
        subject_department: subject?.department || 'Operations',
        recipient_name: recipient?.full_name || (alert.recipient_id === userId ? 'You' : 'Assigned Supervisor'),
      };
    });

    return { data: enrichedAlerts, error: null };
  } catch (err) {
    return { data: null, error: err };
  }
}

/**
 * Fetch full details and remediation history for a specific alert.
 */
export async function getAlertDetails(alertId) {
  if (!alertId) {
    return { data: null, error: new Error('Alert ID is required.') };
  }

  try {
    const { data: alert, error: alertError } = await supabase
      .from('system_alerts')
      .select('*')
      .eq('id', alertId)
      .single();

    if (alertError) {
      return { data: null, error: alertError };
    }

    // Fetch remediations history
    const { data: remediations } = await supabase
      .from('system_alert_remediations')
      .select('*')
      .eq('alert_id', alertId)
      .order('created_at', { ascending: false });

    const userIds = [
      alert.user_id,
      alert.recipient_id,
      ...(remediations ? remediations.map((r) => r.remediated_by) : []),
    ];

    const profiles = await resolveUserProfiles(userIds);

    const enrichedRemediations = (remediations || []).map((r) => ({
      ...r,
      remediator_name: profiles[r.remediated_by]?.full_name || 'System Operator',
      time: formatAlertTime(r.created_at),
    }));

    const subject = profiles[alert.user_id] || null;
    const recipient = profiles[alert.recipient_id] || null;
    const { title, badgeVariant } = getAlertMetadata(alert);

    return {
      data: {
        ...alert,
        title,
        badgeVariant,
        time: formatAlertTime(alert.created_at),
        subject_name: subject?.full_name || 'Workstation Node',
        subject_department: subject?.department || 'Operations',
        recipient_name: recipient?.full_name || 'Assigned Supervisor',
        remediations: enrichedRemediations,
      },
      error: null,
    };
  } catch (err) {
    return { data: null, error: err };
  }
}

/**
 * Acknowledge an assigned system alert via RPC public.acknowledge_system_alert.
 * 
 * @param {string} alertId - UUID of the alert
 * @param {string} [reason='Acknowledged by recipient'] - Justification (min 5 chars)
 */
export async function acknowledgeAlert(alertId, reason = 'Acknowledged by recipient') {
  if (!alertId) {
    return { data: null, error: new Error('Alert ID is required.') };
  }

  const cleanReason = (reason || '').trim();
  if (cleanReason.length < 5) {
    return {
      data: null,
      error: new Error('A justification reason of at least 5 characters is required.'),
    };
  }

  try {
    const { data, error } = await supabase.rpc('acknowledge_system_alert', {
      p_alert_id: alertId,
      p_action: 'acknowledge',
      p_reason: cleanReason,
    });

    if (error) {
      return { data: null, error };
    }

    return { data, error: null };
  } catch (err) {
    return { data: null, error: err };
  }
}

/**
 * Resolve an assigned system alert with a required justification reason.
 * 
 * @param {string} alertId - UUID of the alert
 * @param {string} reason - Required justification reason (minimum 5 characters)
 */
export async function resolveAlert(alertId, reason) {
  if (!alertId) {
    return { data: null, error: new Error('Alert ID is required.') };
  }

  const cleanReason = (reason || '').trim();
  if (cleanReason.length < 5) {
    return {
      data: null,
      error: new Error('A justification reason of at least 5 characters is required to resolve this alert.'),
    };
  }

  try {
    const { data, error } = await supabase.rpc('acknowledge_system_alert', {
      p_alert_id: alertId,
      p_action: 'resolve',
      p_reason: cleanReason,
    });

    if (error) {
      return { data: null, error };
    }

    return { data, error: null };
  } catch (err) {
    return { data: null, error: err };
  }
}

/**
 * Dismiss an assigned system alert with a required justification reason.
 * 
 * @param {string} alertId - UUID of the alert
 * @param {string} reason - Required justification reason (minimum 5 characters)
 */
export async function dismissAlert(alertId, reason) {
  if (!alertId) {
    return { data: null, error: new Error('Alert ID is required.') };
  }

  const cleanReason = (reason || '').trim();
  if (cleanReason.length < 5) {
    return {
      data: null,
      error: new Error('A justification reason of at least 5 characters is required to dismiss this alert.'),
    };
  }

  try {
    const { data, error } = await supabase.rpc('acknowledge_system_alert', {
      p_alert_id: alertId,
      p_action: 'dismiss',
      p_reason: cleanReason,
    });

    if (error) {
      return { data: null, error };
    }

    return { data, error: null };
  } catch (err) {
    return { data: null, error: err };
  }
}

/**
 * Fetch recent audit entries from public.system_alert_remediations.
 * 
 * @param {number} [limit=10] - Number of records
 */
export async function getRecentRemediations(limit = 10) {
  try {
    const { data, error } = await supabase
      .from('system_alert_remediations')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      return { data: null, error };
    }

    const remediations = data || [];
    const userIds = remediations.map((r) => r.remediated_by);
    const profiles = await resolveUserProfiles(userIds);

    const enriched = remediations.map((rem) => ({
      ...rem,
      employeeName: profiles[rem.remediated_by]?.full_name || 'System Administrator',
      timestamp: formatAlertTime(rem.created_at),
      actionLabel: formatRemediationAction(rem.action),
    }));

    return { data: enriched, error: null };
  } catch (err) {
    return { data: null, error: err };
  }
}

export function formatRemediationAction(action) {
  switch (action) {
    case 'acknowledge':
      return 'Acknowledged';
    case 'resolve':
      return 'Resolved';
    case 'dismiss':
      return 'Dismissed';
    default:
      if (typeof action !== 'string' || !action) {
        return 'Unknown';
      }
      return action
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (char) => char.toUpperCase());
  }
}

/**
 * Subscribe to real-time changes on public.system_alerts table.
 * Returns an unsubscription callback function for cleanup.
 * 
 * @param {Function} onPayload - Callback receiving postgres_changes payload
 * @returns {Function} cleanup unsubscription callback
 */
export function subscribeToSystemAlerts(onPayload) {
  const channelName = `realtime_alerts_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'system_alerts',
      },
      (payload) => {
        if (typeof onPayload === 'function') {
          onPayload(payload);
        }
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

/**
 * Subscribe to real-time changes on public.system_alert_remediations table.
 * Returns an unsubscription callback function for cleanup.
 * 
 * @param {Function} onPayload - Callback receiving postgres_changes payload
 * @returns {Function} cleanup unsubscription callback
 */
export function subscribeToRemediations(onPayload) {
  const channelName = `realtime_remediations_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'system_alert_remediations',
      },
      (payload) => {
        if (typeof onPayload === 'function') {
          onPayload(payload);
        }
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
