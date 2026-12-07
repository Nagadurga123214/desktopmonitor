import { API_BASE_URL, apiRequest } from '../services/apiClient';
import { getTeamAttendanceToday } from './attendanceService';

export async function fetchScreenshotEmployees() {
  const { data, error } = await getTeamAttendanceToday();
  if (error) return { data: [], error };

  const list = (data || [])
    .map((emp) => ({
      id: emp.userId,
      full_name: emp.fullName,
      department: emp.department,
      employee_code: emp.employeeCode,
      role: emp.role,
    }))
    .sort((a, b) => (a.full_name || '').localeCompare(b.full_name || ''));

  return { data: list, error: null };
}

export async function fetchScreenshots({
  employeeId = null,
  date = null,
  limit = 40,
  offset = 0,
} = {}) {
  try {
    const params = new URLSearchParams();
    if (employeeId) params.set('employee_id', employeeId);
    if (date) params.set('date', date);
    params.set('limit', String(limit));
    params.set('offset', String(offset));

    const res = await apiRequest(`/screenshots?${params.toString()}`);
    return {
      data: res?.data || [],
      totalCount: Number(res?.total_count || 0),
      screenshotIntervalMinutes: Number(res?.screenshot_interval_minutes || 5),
      error: null,
    };
  } catch (err) {
    return {
      data: [],
      totalCount: 0,
      screenshotIntervalMinutes: 5,
      error: err,
    };
  }
}

export async function fetchProtectedScreenshotBlobUrl(screenshotId) {
  const token = localStorage.getItem('access_token');
  const response = await fetch(
    `${API_BASE_URL}/screenshots/${encodeURIComponent(screenshotId)}/image`,
    {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }
  );
  if (!response.ok) {
    throw new Error(`Failed to fetch screenshot image (${response.status})`);
  }
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}
