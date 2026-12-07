import { apiRequest } from '../services/apiClient';

/**
 * Fetch the authenticated user's profile from FastAPI + MySQL (/auth/me).
 */
export async function getMyProfile() {
  return apiRequest('/auth/me');
}

/**
 * Update permitted self-service fields (full_name, phone, avatar_url) in MySQL.
 */
export async function updateMyProfile(updates) {
  const payload = {};
  if (Object.prototype.hasOwnProperty.call(updates, 'full_name')) {
    payload.full_name = updates.full_name;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'phone')) {
    payload.phone = updates.phone;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'avatar_url')) {
    payload.avatar_url = updates.avatar_url;
  }

  return apiRequest('/auth/me', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}
