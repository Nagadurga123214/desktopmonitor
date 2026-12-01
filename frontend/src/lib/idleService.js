
import { apiRequest } from '../services/apiClient';

/**
 * Fetch the authenticated employee's active idle session.
 * The backend identifies the employee using the JWT token.
 */
export async function getActiveIdleSession() {
  try {
    const response = await apiRequest('/idle/active');

    return {
      data: response?.data ?? null,
      error: null,
    };
  } catch (error) {
    console.warn('[Idle Service] Failed to fetch active idle session:', error);

    return {
      data: null,
      error,
    };
  }
}

/**
 * Start an idle session through FastAPI.
 */
export async function startIdleSession(payload) {
  return apiRequest('/idle/start', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/**
 * End the active idle session through FastAPI.
 */
export async function endIdleSession(payload) {
  return apiRequest('/idle/end', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/**
 * Supabase Realtime has been retired.
 * Attendance and idle state will be refreshed through API calls.
 */
export function subscribeToIdleSessions() {
  return () => {};
}
