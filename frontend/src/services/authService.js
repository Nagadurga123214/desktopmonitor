
import { apiRequest } from './apiClient';

// Employee/Admin login
export async function login(identifier, password) {
  const data = await apiRequest('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier, password }),
  });

  if (data?.access_token) {
    localStorage.setItem('access_token', data.access_token);
  }

  return data;
}

// Employee registration (always creates a pending employee)
export async function registerEmployee({
  full_name,
  email,
  phone,
  designation,
  department,
  password,
}) {
  return apiRequest('/users/register', {
    method: 'POST',
    body: JSON.stringify({
      full_name,
      email,
      phone,
      designation,
      department,
      password,
    }),
  });
}

// Get currently authenticated user
export async function getCurrentUser() {
  return apiRequest('/auth/me');
}

// Update currently authenticated user's permitted profile fields
export async function updateCurrentUserProfile(updates) {
  return apiRequest('/auth/me', {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
}

// Logout
export function logout() {
  localStorage.removeItem('access_token');
}

// Change password
export async function changePassword(old_password, new_password) {
  return apiRequest('/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ old_password, new_password }),
  });
}
