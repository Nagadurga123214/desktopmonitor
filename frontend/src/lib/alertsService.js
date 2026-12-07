import { apiRequest } from '../services/apiClient';

export const ALERTS_UPDATED_EVENT = 'td-alerts-updated';

// Must match monitor_settings defaults / backend idle_service thresholds
export const ESCALATION_THRESHOLD_MINUTES = {
  level1: 5,
  level2: 10,
  level3: 15,
};

export function notifyAlertsUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(ALERTS_UPDATED_EVENT));
  }
}

export function formatAlertTime(isoString) {
  if (!isoString) return '--:--';
  try {
    const date = new Date(isoString);
    const now = new Date();
    const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);

    if (diffSec < 45) return 'Just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;

    return date.toLocaleDateString('en-IN', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    });
  } catch {
    return '--:--';
  }
}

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

function decorateAlert(alert) {
  const { title, badgeVariant } = getAlertMetadata(alert);
  return {
    ...alert,
    title,
    badgeVariant,
    time: formatAlertTime(alert.created_at),
    subject_name: alert.subject_name || 'Workstation Node',
    subject_department: alert.subject_department || 'Operations',
    recipient_name: alert.recipient_name || 'Assigned Supervisor',
  };
}

export async function getUserAlerts(userId, options = {}) {
  const {
    status = 'active_or_ack',
    channel = null,
    level = null,
    assignedOnly = true,
    limit = 50,
  } = options;

  try {
    const params = new URLSearchParams();
    if (status) {
      params.set('status', Array.isArray(status) ? status[0] : status);
    }
    if (channel) params.set('channel', channel);
    if (level !== null && level !== undefined) params.set('level', String(level));
    params.set('assigned_only', String(Boolean(assignedOnly)));
    params.set('limit', String(limit));

    const res = await apiRequest(`/idle/alerts?${params.toString()}`);
    const list = (res?.data || []).map((a) => ({
      ...decorateAlert(a),
      recipient_name: a.recipient_name || (a.recipient_id === userId ? 'You' : 'Assigned Supervisor'),
    }));
    return { data: list, error: null };
  } catch (err) {
    return { data: null, error: err };
  }
}

export async function getAlertDetails(alertId) {
  if (!alertId) {
    return { data: null, error: new Error('Alert ID is required.') };
  }

  try {
    const res = await apiRequest(`/idle/alerts/${encodeURIComponent(alertId)}`);
    const alert = res?.data;
    if (!alert) return { data: null, error: new Error('Alert not found.') };

    return {
      data: {
        ...decorateAlert(alert),
        remediations: (alert.remediations || []).map((r) => ({
          ...r,
          remediator_name: r.remediator_name || 'System Operator',
          time: formatAlertTime(r.created_at),
        })),
      },
      error: null,
    };
  } catch (err) {
    return { data: null, error: err };
  }
}

async function performAlertAction(alertId, action, reason) {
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
    const res = await apiRequest(`/idle/alerts/${encodeURIComponent(alertId)}/${action}`, {
      method: 'POST',
      body: JSON.stringify({ reason: cleanReason }),
    });
    notifyAlertsUpdated();
    return { data: res?.data ?? null, error: null };
  } catch (err) {
    return { data: null, error: err };
  }
}

export async function acknowledgeAlert(alertId, reason = 'Acknowledged by recipient') {
  return performAlertAction(alertId, 'acknowledge', reason);
}

export async function resolveAlert(alertId, reason) {
  return performAlertAction(alertId, 'resolve', reason);
}

export async function dismissAlert(alertId, reason) {
  return performAlertAction(alertId, 'dismiss', reason);
}

export async function getRecentRemediations(limit = 10) {
  try {
    const res = await apiRequest(`/idle/remediations?limit=${encodeURIComponent(String(limit))}`);
    const enriched = (res?.data || []).map((rem) => ({
      ...rem,
      employeeName: rem.remediator_name || 'System Administrator',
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

export function subscribeToSystemAlerts(onPayload) {
  if (typeof window === 'undefined' || typeof onPayload !== 'function') {
    return () => {};
  }
  const handler = () => onPayload();
  window.addEventListener(ALERTS_UPDATED_EVENT, handler);
  return () => {
    window.removeEventListener(ALERTS_UPDATED_EVENT, handler);
  };
}

export function subscribeToRemediations(onPayload) {
  return subscribeToSystemAlerts(onPayload);
}
