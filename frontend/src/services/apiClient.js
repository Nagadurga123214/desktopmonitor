
const API_BASE_URL =
  (import.meta.env && import.meta.env.VITE_API_BASE_URL) || 'http://127.0.0.1:8000';

export async function apiRequest(endpoint, options = {}) {
  const token = localStorage.getItem('access_token');

  const headers = {
    Accept: 'application/json',
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...options.headers,
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });

  const responseText = await response.text();

  let data = null;
  if (responseText) {
    try {
      data = JSON.parse(responseText);
    } catch {
      data = { detail: responseText };
    }
  }

  if (!response.ok) {
    const message =
  (data && data.detail) || `API request failed (${response.status})`;

    const error = new Error(
      typeof message === 'string' ? message : JSON.stringify(message)
    );

    error.status = response.status;
    error.data = data;

    if (
      typeof window !== 'undefined' &&
      typeof window.dispatchEvent === 'function' &&
      !endpoint.startsWith('/auth/login') &&
      (response.status === 401 ||
        (response.status === 403 && /suspended|inactive|not approved|revoked/i.test(error.message)))
    ) {
      const evt =
        typeof CustomEvent === 'function'
          ? new CustomEvent('td_session_revoked', {
              detail: { status: response.status, message: error.message },
            })
          : { type: 'td_session_revoked', detail: { status: response.status, message: error.message } };
      window.dispatchEvent(evt);
    }

    throw error;
  }

  return data;
}

export { API_BASE_URL };
