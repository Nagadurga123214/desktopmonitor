
import { apiRequest } from '../services/apiClient';

// ============================================================
// Common helpers
// ============================================================

const API_ERROR = (message) => new Error(message);

function normalizeArray(response) {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.data)) return response.data;
  if (Array.isArray(response?.items)) return response.items;
  return [];
}

function normalizeError(error, fallback) {
  return error instanceof Error ? error : new Error(fallback);
}

function result(data, error = null, extra = {}) {
  return { data, error, ...extra };
}

function buildQuery(params) {
  const search = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  });

  return search.toString();
}

// ============================================================
// Date and time utilities (IST)
// ============================================================

export function parseISTDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  const str = String(value).trim();
  if (!str) return null;

  // Treat naive ISO datetimes (without Z or ±HH:MM) from MySQL/FastAPI as IST (+05:30).
  const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(str);
  const normalized = !hasOffset && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(str)
    ? `${str.replace(' ', 'T')}+05:30`
    : str;

  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function getLocalTodayDateString() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function formatSecondsToHHMMSS(totalSeconds) {
  if (
    totalSeconds == null ||
    Number.isNaN(Number(totalSeconds)) ||
    Number(totalSeconds) < 0
  ) {
    return '00:00:00';
  }

  const total = Math.floor(Number(totalSeconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n) => String(n).padStart(2, '0');

  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export function formatSecondsToFriendly(totalSeconds) {
  if (
    totalSeconds == null ||
    Number.isNaN(Number(totalSeconds)) ||
    Number(totalSeconds) < 0
  ) {
    return '0m';
  }

  const total = Math.floor(Number(totalSeconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);

  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

export function formatTime(isoString) {
  if (!isoString) return '--:--';

  try {
    const parsed = parseISTDate(isoString);
    if (!parsed) return '--:--';
    return parsed.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    });
  } catch {
    return '--:--';
  }
}

export function formatDateTimeIST(isoString) {
  if (!isoString) return '';

  try {
    const parsed = parseISTDate(isoString);
    if (!parsed) return '';
    return parsed.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    });
  } catch {
    return '';
  }
}

export function formatDateDisplay(dateStr) {
  if (!dateStr) return '--';

  try {
    const [year, month, day] = dateStr.split('-').map(Number);
    const date = new Date(year, month - 1, day);

    return date.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

export function computeLiveWorkDuration(record, now = new Date()) {
  if (!record?.clock_in) return 0;

  const clockInDate = parseISTDate(record.clock_in);
  if (!clockInDate) return 0;

  const clockInMs = clockInDate.getTime();
  const nowMs = now.getTime();
  const completedBreakSec = Number(record.total_break_seconds || 0);

  if (record.status === 'completed') {
    if (record.total_work_seconds != null) {
      return Number(record.total_work_seconds);
    }

    const clockOutDate = record.clock_out ? parseISTDate(record.clock_out) : null;
    const clockOutMs = clockOutDate ? clockOutDate.getTime() : nowMs;

    return Math.max(
      0,
      Math.floor((clockOutMs - clockInMs) / 1000) - completedBreakSec
    );
  }

  if (record.status === 'on_break') {
    const breakStartDate = record.current_break_start
      ? parseISTDate(record.current_break_start)
      : null;
    const breakStartMs = breakStartDate ? breakStartDate.getTime() : nowMs;

    return Math.max(
      0,
      Math.floor((breakStartMs - clockInMs) / 1000) - completedBreakSec
    );
  }

  return Math.max(
    0,
    Math.floor((nowMs - clockInMs) / 1000) - completedBreakSec
  );
}

export function computeLiveBreakDuration(record, now = new Date()) {
  if (!record) return 0;

  const completed = Number(record.total_break_seconds || 0);

  if (record.status === 'on_break' && record.current_break_start) {
    const startDate = parseISTDate(record.current_break_start);
    const startMs = startDate ? startDate.getTime() : now.getTime();
    const currentBreakSec = Math.max(
      0,
      Math.floor((now.getTime() - startMs) / 1000)
    );

    return completed + currentBreakSec;
  }

  return completed;
}

export function isOvernightShift(clockIn, clockOut) {
  if (!clockIn || !clockOut) return false;

  try {
    const inDate = parseISTDate(clockIn);
    const outDate = parseISTDate(clockOut);
    if (!inDate || !outDate) return false;

    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });

    return formatter.format(inDate) !== formatter.format(outDate);
  } catch {
    return false;
  }
}

export function isOvernightAttendanceRecord(
  record,
  todayStr = getLocalTodayDateString()
) {
  if (!record) return false;
  if (isOvernightShift(record.clock_in, record.clock_out)) {
    return true;
  }

  const isActive =
    record.status === 'working' || record.status === 'on_break';
  if (!isActive || record.clock_out) {
    return false;
  }

  if (record.work_date && record.work_date < todayStr) {
    return true;
  }

  const clockInDate = parseISTDate(record.clock_in);
  if (!clockInDate) return false;

  const clockInYMD = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(clockInDate);

  return clockInYMD < todayStr;
}

export function isStaleActiveShift(
  record,
  now = new Date(),
  thresholdHours = 12
) {
  if (
    !record ||
    (record.status !== 'working' && record.status !== 'on_break') ||
    !record.clock_in
  ) {
    return false;
  }
  const clockInDate = parseISTDate(record.clock_in);
  if (!clockInDate) return false;
  return (
    now.getTime() - clockInDate.getTime() > thresholdHours * 3600 * 1000
  );
}

export function formatShiftTimestamp(isoString, referenceWorkDate) {
  if (!isoString) {
    return { timeStr: '--:--', isNextDay: false, isPrevDay: false };
  }

  try {
    const date = parseISTDate(isoString);
    if (!date) {
      return { timeStr: '--:--', isNextDay: false, isPrevDay: false };
    }

    const timeStr = date.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    });

    if (!referenceWorkDate) {
      return { timeStr, isNextDay: false, isPrevDay: false };
    }

    const dateInIST = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);

    return {
      timeStr,
      isNextDay: dateInIST > referenceWorkDate,
      isPrevDay: dateInIST < referenceWorkDate,
    };
  } catch {
    return { timeStr: '--:--', isNextDay: false, isPrevDay: false };
  }
}

export function getDateRangePresets() {
  const todayStr = getLocalTodayDateString();
  const [year, month, day] = todayStr.split('-').map(Number);
  const localDate = new Date(year, month - 1, day);

  const dayOfWeek = localDate.getDay();
  const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;

  const monday = new Date(localDate);
  monday.setDate(localDate.getDate() - diffToMonday);

  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);

  const pad = (n) => String(n).padStart(2, '0');
  const formatYMD = (d) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  const thisWeekStart = formatYMD(monday);
  const thisWeekEnd = formatYMD(sunday);
  const monthStart = `${year}-${pad(month)}-01`;
  const monthEnd = `${year}-${pad(month)}-${pad(
    new Date(year, month, 0).getDate()
  )}`;

  return {
    today: {
      id: 'today',
      label: 'Today',
      startDate: todayStr,
      endDate: todayStr,
    },
    this_week: {
      id: 'this_week',
      label: 'This Week',
      startDate: thisWeekStart,
      endDate: thisWeekEnd,
    },
    this_month: {
      id: 'this_month',
      label: 'This Month',
      startDate: monthStart,
      endDate: monthEnd,
    },
  };
}

export function toISTDateTimeLocalValue(isoOrDate) {
  if (!isoOrDate) return '';

  try {
    const date = parseISTDate(isoOrDate);

    if (!date) return '';

    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);

    const get = (type) =>
      parts.find((part) => part.type === type)?.value || '00';

    return `${get('year')}-${get('month')}-${get('day')}T${get(
      'hour'
    )}:${get('minute')}`;
  } catch {
    return '';
  }
}

export function istDateTimeLocalToIso(localValue) {
  if (!localValue || typeof localValue !== 'string') return null;

  const trimmed = localValue.trim();

  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    return null;
  }

  const normalized =
    trimmed.length === 16 ? `${trimmed}:00` : trimmed;

  const date = new Date(`${normalized}+05:30`);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

// ============================================================
// Employee Attendance APIs - FastAPI
// ============================================================

export async function getTodayAttendance(userId) {
  if (!userId) {
    return result(null, API_ERROR('User authentication is required.'), {
      tableMissing: false,
    });
  }

  try {
    const response = await apiRequest('/attendance/today');

    return result(response?.data ?? response ?? null, null, {
      tableMissing: false,
    });
  } catch (error) {
    console.error('[Attendance] Today API error:', error);
    return result(null, normalizeError(error, 'Unable to fetch today attendance.'), {
      tableMissing: false,
    });
  }
}

export const MAX_ATTENDANCE_HISTORY_LIMIT = 100;

export async function getAttendanceHistory(userId, limit = 30, options = {}) {
  if (!userId) {
    return result([], API_ERROR('User authentication is required.'), {
      totalCount: 0,
      tableMissing: false,
    });
  }

  const parsedLimit = Number.parseInt(limit, 10);
  const safeLimit = Math.min(
    MAX_ATTENDANCE_HISTORY_LIMIT,
    Math.max(1, Number.isNaN(parsedLimit) ? 30 : parsedLimit)
  );
  const parsedOffset = Number.parseInt(options?.offset, 10);
  const safeOffset = Math.max(0, Number.isNaN(parsedOffset) ? 0 : parsedOffset);

  try {
    const query = buildQuery({
      limit: safeLimit,
      offset: safeOffset > 0 ? safeOffset : undefined,
      start_date: options?.startDate,
      end_date: options?.endDate,
      status:
        options?.statusFilter && options.statusFilter !== 'all'
          ? options.statusFilter
          : undefined,
      include_overnight:
        typeof options?.includeOvernight === 'boolean'
          ? options.includeOvernight
          : undefined,
    });
    const response = await apiRequest(`/attendance/history?${query}`);

    return result(normalizeArray(response), null, {
      totalCount: response?.total_count ?? response?.totalCount ?? 0,
      tableMissing: false,
    });
  } catch (error) {
    console.error('[Attendance] History API error:', error);

    return result([], normalizeError(error, 'Unable to fetch attendance history.'), {
      totalCount: 0,
      tableMissing: false,
    });
  }
}

export async function getAllAttendanceHistoryBatched(userId, options = {}) {
  if (!userId) {
    return result([], API_ERROR('User authentication is required.'), {
      totalCount: 0,
      tableMissing: false,
    });
  }

  const batchLimit = MAX_ATTENDANCE_HISTORY_LIMIT;
  const maxBatches = 50;
  const collected = [];
  const seenIds = new Set();
  let offset = 0;
  let totalCount = null;

  for (let batchIdx = 0; batchIdx < maxBatches; batchIdx += 1) {
    const response = await getAttendanceHistory(userId, batchLimit, {
      ...options,
      offset,
    });

    if (response.error) {
      return result([], response.error, {
        totalCount: 0,
        tableMissing: false,
      });
    }

    const batch = response.data || [];
    for (const item of batch) {
      if (item?.id) {
        if (seenIds.has(item.id)) continue;
        seenIds.add(item.id);
      }
      collected.push(item);
    }

    if (typeof response.totalCount === 'number' && response.totalCount >= 0) {
      totalCount = response.totalCount;
    }

    if (batch.length < batchLimit) {
      break;
    }

    if (totalCount !== null && collected.length >= totalCount) {
      break;
    }

    offset += batchLimit;
  }

  return result(collected, null, {
    totalCount: totalCount ?? collected.length,
    tableMissing: false,
  });
}

export async function performAttendanceAction(userId, action) {
  if (!userId) {
    throw API_ERROR('User authentication is required to manage attendance.');
  }

  const validActions = [
    'start_work',
    'start_break',
    'end_break',
    'end_work',
  ];

  if (!validActions.includes(action)) {
    throw API_ERROR(
      `Invalid attendance action "${action}". Allowed: ${validActions.join(', ')}`
    );
  }

  const response = await apiRequest('/attendance/action', {
    method: 'POST',
    body: JSON.stringify({ action }),
  });

  const attendance = response?.data ?? response;

  if (!attendance) {
    throw API_ERROR('Backend returned an empty attendance response.');
  }

  return {
    data: attendance,
    message: response?.message,
    source: 'api',
  };
}

// ============================================================
// Employee attendance reports
// These use the authenticated user's own FastAPI history.
// ============================================================

function filterAttendanceRecords(
  records,
  {
    startDate,
    endDate,
    statusFilter = 'all',
    includeOvernight = true,
    todayStr = getLocalTodayDateString(),
  } = {}
) {
  const cleanStatus = String(statusFilter || 'all').trim().toLowerCase() || 'all';
  let filtered = Array.isArray(records) ? [...records] : [];

  if (startDate || endDate) {
    const includesTodayOrFuture = !endDate || endDate >= todayStr;
    const allowActiveOvernight =
      includeOvernight &&
      includesTodayOrFuture &&
      ['all', 'working', 'on_break'].includes(cleanStatus);

    filtered = filtered.filter((r) => {
      const inStart = !startDate || (r.work_date && r.work_date >= startDate);
      const inEnd = !endDate || (r.work_date && r.work_date <= endDate);
      if (inStart && inEnd) return true;
      if (
        allowActiveOvernight &&
        (r.status === 'working' || r.status === 'on_break')
      ) {
        return true;
      }
      return false;
    });
  }

  if (cleanStatus === 'auto_closed') {
    filtered = filtered.filter(
      (r) => r.auto_closed === true || r.close_type === 'auto'
    );
  } else if (cleanStatus === 'hr_corrected' || cleanStatus === 'corrected') {
    filtered = filtered.filter(
      (r) =>
        r.close_type === 'hr_corrected' || r.close_type === 'corrected'
    );
  } else if (cleanStatus !== 'all') {
    filtered = filtered.filter((r) => r.status === cleanStatus);
  }

  return filtered;
}

export async function getAttendanceReport({
  userId,
  startDate,
  endDate,
  statusFilter = 'all',
  page = 1,
  pageSize = 10,
  paginate = true,
}) {
  if (!userId) {
    return result([], API_ERROR('User authentication is required.'), {
      totalCount: 0,
      tableMissing: false,
    });
  }

  if (startDate && endDate && startDate > endDate) {
    return result([], API_ERROR('Start date cannot be after end date.'), {
      totalCount: 0,
      tableMissing: false,
    });
  }

  try {
    const response = await getAllAttendanceHistoryBatched(userId, {
      startDate,
      endDate,
      statusFilter,
      includeOvernight: true,
    });

    if (response.error) {
      return result([], response.error, {
        totalCount: 0,
        tableMissing: false,
      });
    }

    const records = filterAttendanceRecords(response.data || [], {
      startDate,
      endDate,
      statusFilter,
      includeOvernight: true,
    });

    records.sort((a, b) =>
      String(b.clock_in || '').localeCompare(String(a.clock_in || ''))
    );

    if (!paginate) {
      return result(records, null, {
        totalCount: records.length,
        tableMissing: false,
      });
    }

    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safePageSize = Math.max(1, Number.parseInt(pageSize, 10) || 10);
    const startIndex = (safePage - 1) * safePageSize;

    return result(
      records.slice(startIndex, startIndex + safePageSize),
      null,
      {
        totalCount: records.length,
        tableMissing: false,
      }
    );
  } catch (error) {
    return result([], normalizeError(error, 'Unable to generate attendance report.'), {
      totalCount: 0,
      tableMissing: false,
    });
  }
}

export async function getAttendanceSummary({ userId, startDate, endDate }) {
  if (!userId) {
    return {
      summary: null,
      error: API_ERROR('User authentication is required.'),
    };
  }

  if (startDate && endDate && startDate > endDate) {
    return {
      summary: null,
      error: API_ERROR('Start date cannot be after end date.'),
    };
  }

  try {
    const response = await getAllAttendanceHistoryBatched(userId, {
      startDate,
      endDate,
      includeOvernight: true,
    });

    if (response.error) {
      return { summary: null, error: response.error };
    }

    const todayStr = getLocalTodayDateString();
    const now = new Date();
    const records = filterAttendanceRecords(response.data || [], {
      startDate,
      endDate,
      statusFilter: 'all',
      includeOvernight: true,
      todayStr,
    });

    let totalWorkSeconds = 0;
    let totalBreakSeconds = 0;
    let completedCount = 0;
    let activeCount = 0;
    let overnightCount = 0;

    records.forEach((record) => {
      const workSeconds =
        record.total_work_seconds != null
          ? Number(record.total_work_seconds)
          : record.status === 'working' || record.status === 'on_break'
          ? computeLiveWorkDuration(record, now)
          : 0;
      const breakSeconds =
        record.status === 'on_break'
          ? computeLiveBreakDuration(record, now)
          : Number(record.total_break_seconds || 0);

      totalWorkSeconds += workSeconds;
      totalBreakSeconds += breakSeconds;

      if (record.status === 'completed') {
        completedCount += 1;
      } else if (
        record.status === 'working' ||
        record.status === 'on_break'
      ) {
        activeCount += 1;
      }

      if (isOvernightAttendanceRecord(record, todayStr)) {
        overnightCount += 1;
      }
    });

    return {
      summary: {
        totalRecords: records.length,
        completedCount,
        activeCount,
        totalWorkSeconds,
        totalBreakSeconds,
        avgDailyWorkSeconds:
          records.length > 0
            ? Math.round(totalWorkSeconds / records.length)
            : 0,
        overnightCount,
      },
      error: null,
    };
  } catch (error) {
    return {
      summary: null,
      error: normalizeError(error, 'Unable to calculate attendance summary.'),
    };
  }
}

// ============================================================
// CSV export
// ============================================================

export function exportAttendanceToCSV(records, employeeName = 'Employee') {
  if (!records || records.length === 0) {
    throw API_ERROR('No attendance records available to export.');
  }

  const headers = [
    'Work Date',
    'Status',
    'Shift Classification',
    'Clock In (IST)',
    'Clock Out (IST)',
    'Total Break Duration',
    'Total Break (Seconds)',
    'Net Working Duration',
    'Net Work (Seconds)',
    'Break Intervals Count',
  ];

  const escapeCSV = (value) =>
    `"${String(value ?? '').replace(/"/g, '""')}"`;

  const rows = records.map((record) => {
    const isOvernight = isOvernightAttendanceRecord(record);

    const shiftType = isOvernight
      ? 'Overnight Shift (+1d)'
      : 'Standard Shift';

    const breakCount = Array.isArray(record.breaks)
      ? record.breaks.length
      : 0;

    const workFormatted =
      record.total_work_seconds != null
        ? formatSecondsToHHMMSS(record.total_work_seconds)
        : '--:--:--';

    const breakFormatted = formatSecondsToHHMMSS(
      record.total_break_seconds || 0
    );

    const clockInDate = parseISTDate(record.clock_in);
    const clockOutDate = parseISTDate(record.clock_out);
    const clockIn = clockInDate
      ? clockInDate.toLocaleString('en-US', {
          timeZone: 'Asia/Kolkata',
        })
      : '';

    const clockOut = clockOutDate
      ? clockOutDate.toLocaleString('en-US', {
          timeZone: 'Asia/Kolkata',
        })
      : ['working', 'on_break'].includes(record.status)
        ? 'In Progress'
        : '';

    return [
      escapeCSV(record.work_date),
      escapeCSV(record.status),
      escapeCSV(shiftType),
      escapeCSV(clockIn),
      escapeCSV(clockOut),
      escapeCSV(breakFormatted),
      record.total_break_seconds || 0,
      escapeCSV(workFormatted),
      record.total_work_seconds ?? '',
      breakCount,
    ].join(',');
  });

  const csvContent = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], {
    type: 'text/csv;charset=utf-8;',
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const cleanName = employeeName.replace(/[^a-zA-Z0-9_-]/g, '_');

  link.href = url;
  link.download = `Attendance_Report_${cleanName}_${getLocalTodayDateString()}.csv`;

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ============================================================
// Admin / HR Attendance APIs - FastAPI
// ============================================================

export async function getAttendanceOverview(date) {
  const targetDate = date || getLocalTodayDateString();

  try {
    const response = await apiRequest(
      `/attendance/admin/overview?${buildQuery({ date: targetDate })}`
    );

    const rows = normalizeArray(response);

    const normalized = rows.map((row) => ({
      ...row,
      department: row.department || 'Unassigned',
      total_headcount: Number(row.total_headcount || 0),
      working: Number(row.working || 0),
      on_break: Number(row.on_break || 0),
      completed: Number(row.completed || 0),
      not_checked_in: Number(row.not_checked_in || 0),
    }));

    return result(normalized);
  } catch (error) {
    console.error('[Attendance] Admin overview API error:', error);
    return result([], normalizeError(error, 'Unable to fetch attendance overview.'));
  }
}

export async function getStaleActiveShifts(thresholdHours = 12) {
  try {
    const response = await apiRequest(
      `/attendance/admin/stale-shifts?${buildQuery({
        threshold_hours: thresholdHours,
      })}`
    );

    const rows = normalizeArray(response);

    const normalized = rows.map((record) => ({
      ...record,
      employeeName:
        record.employeeName ||
        record.employee_name ||
        'Unknown Employee',
      employeeCode:
        record.employeeCode ||
        record.employee_code ||
        '',
      department: record.department || 'Unassigned',
    }));

    return result(normalized);
  } catch (error) {
    console.error('[Attendance] Stale shifts API error:', error);
    return result([], normalizeError(error, 'Unable to fetch stale shifts.'));
  }
}

export async function hrCorrectAttendance({
  attendanceId,
  clockOut,
  reason,
}) {
  if (!attendanceId) {
    return result(null, API_ERROR('Attendance record ID is required.'));
  }

  if (!clockOut) {
    return result(null, API_ERROR('Corrected check-out time is required.'));
  }

  const trimmedReason = (reason || '').trim();

  if (trimmedReason.length < 5) {
    return result(
      null,
      API_ERROR('Correction reason must be at least 5 characters.')
    );
  }

  try {
    const response = await apiRequest(
      `/attendance/admin/${encodeURIComponent(attendanceId)}/correction`,
      {
        method: 'POST',
        body: JSON.stringify({
          clock_out: clockOut,
          reason: trimmedReason,
        }),
      }
    );

    return result(response?.data ?? response);
  } catch (error) {
    console.error('[Attendance] Correction API error:', error);
    return result(null, normalizeError(error, 'Unable to correct attendance.'));
  }
}

export async function getAttendanceCorrections(attendanceId) {
  if (!attendanceId) {
    return result([], API_ERROR('Attendance ID is required.'));
  }

  try {
    const response = await apiRequest(
      `/attendance/admin/${encodeURIComponent(attendanceId)}/corrections`
    );

    const rows = normalizeArray(response);

    const normalized = rows.map((row) => ({
      ...row,
      performedByName:
        row.performedByName ||
        row.performed_by_name ||
        (row.action === 'auto_close'
          ? 'System (Auto-close)'
          : row.performed_by
            ? 'HR / Admin'
            : 'System'),
    }));

    return result(normalized);
  } catch (error) {
    console.error('[Attendance] Correction history API error:', error);
    return result(
      [],
      normalizeError(error, 'Unable to fetch attendance correction history.')
    );
  }
}

// ============================================================
// Team Attendance & Auto-Close APIs - FastAPI
// ============================================================

export async function getTeamAttendanceToday() {
  const todayDate = getLocalTodayDateString();

  try {
    const response = await apiRequest('/attendance/team/today');
    const rows = normalizeArray(response);

    const mapped = rows.map((item) => {
      const rec = item.attendance || null;
      return {
        id: item.id,
        userId: item.user_id || item.id,
        fullName: item.full_name || 'Unnamed Employee',
        department: item.department || 'Unassigned',
        designation: item.designation || '',
        employeeCode: item.employee_code || '',
        role: item.role || 'employee',
        avatarUrl: item.avatar_url || null,
        attendance: rec,
        status: item.status || rec?.status || 'not_checked_in',
        clockIn: rec?.clock_in || null,
        clockOut: rec?.clock_out || null,
        currentBreakStart: rec?.current_break_start || null,
        totalBreakSeconds: Number(rec?.total_break_seconds || 0),
        totalWorkSeconds: rec?.total_work_seconds ?? null,
        breaks: Array.isArray(rec?.breaks) ? rec.breaks : [],
        workDate: rec?.work_date || todayDate,
      };
    });

    return result(mapped, null, {
      totalCount: response?.total_count ?? mapped.length,
    });
  } catch (error) {
    console.error('[Attendance] Team today API error:', error);
    return result(
      [],
      normalizeError(error, 'Unable to fetch team attendance status.'),
      { totalCount: 0 }
    );
  }
}

export async function getTeamAttendanceRecords({
  startDate,
  endDate,
  employeeId = 'all',
  department = 'all',
  status = 'all',
  includeOvernight = true,
} = {}) {
  try {
    const query = buildQuery({
      start_date: startDate,
      end_date: endDate,
      employee_id: employeeId && employeeId !== 'all' ? employeeId : undefined,
      department: department && department !== 'all' ? department : undefined,
      status: status && status !== 'all' ? status : 'all',
      include_overnight: includeOvernight,
    });

    const response = await apiRequest(`/attendance/team/records?${query}`);
    const items = normalizeArray(response);

    const records = items
      .filter((item) => item?.attendance)
      .map((item) => ({
        ...item.attendance,
        employee_code: item.employee_code || '',
        full_name: item.full_name || 'Unknown',
        department: item.department || 'Unassigned',
        designation: item.designation || '',
        role: item.role || 'employee',
        corrections: Array.isArray(item.corrections) ? item.corrections : [],
      }));

    return result(records, null, {
      totalCount: response?.total_count ?? records.length,
      employees: Array.isArray(response?.employees) ? response.employees : [],
    });
  } catch (error) {
    console.error('[Attendance] Team records API error:', error);
    return result(
      [],
      normalizeError(error, 'Unable to fetch team attendance records.'),
      { totalCount: 0, employees: [] }
    );
  }
}

export async function autoCloseStaleAttendance({
  thresholdHours,
  creditHours,
} = {}) {
  try {
    const payload = {};
    if (thresholdHours != null) payload.threshold_hours = thresholdHours;
    if (creditHours != null) payload.credit_hours = creditHours;

    const response = await apiRequest('/attendance/admin/auto-close', {
      method: 'POST',
      body: Object.keys(payload).length > 0 ? JSON.stringify(payload) : undefined,
    });

    return result(normalizeArray(response), null, {
      closedCount: response?.closed_count ?? 0,
      message: response?.message || '',
    });
  } catch (error) {
    console.error('[Attendance] Auto-close API error:', error);
    return result(
      [],
      normalizeError(error, 'Unable to auto-close stale attendance shifts.')
    );
  }
}

// ============================================================
// Same-Day Re-Check-In HR Approval APIs - FastAPI
// ============================================================

export async function requestRecheckin() {
  try {
    const response = await apiRequest('/attendance/recheckin/request', {
      method: 'POST',
    });
    return result(response?.data ?? null, null, {
      message:
        response?.message ||
        'You have already checked out for today. Your request for another check-in has been sent to HR. Please wait for approval.',
    });
  } catch (error) {
    return result(null, normalizeError(error, 'Unable to submit re-check-in request.'));
  }
}

export async function getRecheckinStatus() {
  try {
    const response = await apiRequest('/attendance/recheckin/status');
    return result(response ?? null, null);
  } catch (error) {
    return result(null, normalizeError(error, 'Unable to fetch re-check-in status.'));
  }
}

export async function getHrRecheckinRequests({ status = 'all', date = '' } = {}) {
  try {
    const params = new URLSearchParams();
    if (status && status !== 'all') params.set('status', status);
    if (date) params.set('date', date);
    const qs = params.toString();
    const response = await apiRequest(`/attendance/hr/recheckin-requests${qs ? `?${qs}` : ''}`);
    return result(normalizeArray(response), null, {
      totalCount: response?.total_count ?? 0,
    });
  } catch (error) {
    return result([], normalizeError(error, 'Unable to fetch re-check-in approval requests.'), {
      totalCount: 0,
    });
  }
}

export async function approveRecheckinRequest(requestId) {
  try {
    const response = await apiRequest(
      `/attendance/hr/recheckin-requests/${encodeURIComponent(requestId)}/approve`,
      { method: 'POST' }
    );
    return result(response?.data ?? null, null, {
      message: response?.message || 'Re-check-in request approved.',
    });
  } catch (error) {
    return result(null, normalizeError(error, 'Unable to approve re-check-in request.'));
  }
}

export async function rejectRecheckinRequest(requestId, rejectionReason) {
  try {
    const response = await apiRequest(
      `/attendance/hr/recheckin-requests/${encodeURIComponent(requestId)}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({ rejection_reason: (rejectionReason || '').trim() }),
      }
    );
    return result(response?.data ?? null, null, {
      message: response?.message || 'Re-check-in request rejected.',
    });
  } catch (error) {
    return result(null, normalizeError(error, 'Unable to reject re-check-in request.'));
  }
}

// ============================================================
// Polling replacement for real-time attendance updates
// ============================================================

export function subscribeToAttendance(callback, intervalMs = 15000) {
  if (typeof callback !== 'function') {
    return () => {};
  }

  let stopped = false;

  const timerId = setInterval(() => {
    if (stopped) return;
    if (typeof document !== 'undefined' && document.hidden) return;

    callback({
      event: 'poll',
      source: 'api',
      timestamp: new Date().toISOString(),
    });
  }, Math.max(5000, intervalMs));

  return () => {
    stopped = true;
    clearInterval(timerId);
  };
}
