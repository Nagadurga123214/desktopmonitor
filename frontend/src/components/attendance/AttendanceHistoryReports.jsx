import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Calendar,
  Filter,
  Download,
  RefreshCw,
  Clock,
  Coffee,
  Moon,
  Sun,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Eye,
  Hourglass,
  Layers,
  Sparkles,
} from 'lucide-react';
import { Badge } from '../common/Badge';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import {
  getAttendanceReport,
  getAttendanceSummary,
  getDateRangePresets,
  formatDateDisplay,
  formatShiftTimestamp,
  formatSecondsToFriendly,
  formatSecondsToHHMMSS,
  isOvernightAttendanceRecord,
  isStaleActiveShift,
  exportAttendanceToCSV,
  getLocalTodayDateString,
  computeLiveWorkDuration,
  computeLiveBreakDuration,
} from '../../lib/attendanceService';

export function AttendanceHistoryReports({ userId, employeeName = 'Employee' }) {
  // Preset calculations in Asia/Kolkata
  const datePresets = useMemo(() => getDateRangePresets(), []);

  // Filter State
  const [rangePreset, setRangePreset] = useState('this_month');
  const [customStart, setCustomStart] = useState(datePresets.this_month.startDate);
  const [customEnd, setCustomEnd] = useState(datePresets.this_month.endDate);
  const [appliedCustomRange, setAppliedCustomRange] = useState(() => ({
    startDate: datePresets.this_month.startDate,
    endDate: datePresets.this_month.endDate,
  }));
  const [statusFilter, setStatusFilter] = useState('all');

  // Pagination State
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Data & Telemetry State
  const [records, setRecords] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [error, setError] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [nowTime, setNowTime] = useState(() => new Date());

  // Modal for Break Details
  const [selectedShiftForBreaks, setSelectedShiftForBreaks] = useState(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowTime(new Date());
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  // Compute active date boundaries based on preset vs custom
  const activeDateRange = useMemo(() => {
    if (rangePreset === 'custom') {
      return {
        startDate: appliedCustomRange.startDate || null,
        endDate: appliedCustomRange.endDate || null,
      };
    }
    const preset = datePresets[rangePreset] || datePresets.this_month;
    return {
      startDate: preset.startDate,
      endDate: preset.endDate,
    };
  }, [rangePreset, appliedCustomRange, datePresets]);

  // Main data fetching effect with cancellation protection
  useEffect(() => {
    let isCancelled = false;

    async function fetchData() {
      if (!userId) {
        if (!isCancelled) {
          setLoading(false);
          setSummaryLoading(false);
        }
        return;
      }

      try {
        const [reportRes, summaryRes] = await Promise.all([
          getAttendanceReport({
            userId,
            startDate: activeDateRange.startDate,
            endDate: activeDateRange.endDate,
            statusFilter,
            page,
            pageSize,
          }),
          getAttendanceSummary({
            userId,
            startDate: activeDateRange.startDate,
            endDate: activeDateRange.endDate,
          }),
        ]);

        if (!isCancelled) {
          if (reportRes.error) {
            setError(reportRes.error.message || 'Failed to load attendance records.');
          } else {
            setRecords(reportRes.data);
            setTotalCount(reportRes.totalCount);
            setError(null);
          }

          if (summaryRes.error) {
            setSummary(null);
            if (!reportRes.error) {
              setError(summaryRes.error.message || 'Failed to load attendance summary.');
            }
          } else {
            setSummary(summaryRes.summary);
          }
        }
      } catch (err) {
        if (!isCancelled) {
          setError(err?.message || 'An unexpected error occurred while loading attendance.');
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
          setSummaryLoading(false);
        }
      }
    }

    fetchData();

    return () => {
      isCancelled = true;
    };
  }, [userId, activeDateRange, statusFilter, page, pageSize, refreshTick]);

  // Manual refresh handler
  const handleRefresh = useCallback(() => {
    setLoading(true);
    setSummaryLoading(true);
    setError(null);
    setRefreshTick((t) => t + 1);
  }, []);

  // Handle Preset Switching
  const handlePresetChange = (presetKey) => {
    setError(null);
    setRangePreset(presetKey);
    setPage(1); // Reset to first page
    if (presetKey !== 'custom' && datePresets[presetKey]) {
      const nextStart = datePresets[presetKey].startDate;
      const nextEnd = datePresets[presetKey].endDate;
      setLoading(true);
      setSummaryLoading(true);
      setCustomStart(nextStart);
      setCustomEnd(nextEnd);
      setAppliedCustomRange({ startDate: nextStart, endDate: nextEnd });
    }
  };

  // Handle Custom Date Change with validation
  const handleCustomDateApply = (e) => {
    e.preventDefault();
    if (!customStart || !customEnd) {
      setError('Please select both start and end dates.');
      return;
    }
    if (customStart > customEnd) {
      setError('Start date cannot be after end date.');
      return;
    }
    setError(null);
    setLoading(true);
    setSummaryLoading(true);
    setRangePreset('custom');
    setPage(1);
    setAppliedCustomRange({ startDate: customStart, endDate: customEnd });
    setRefreshTick((t) => t + 1);
  };

  // CSV Export
  const handleExportCSV = async () => {
    if (!userId || exporting) return;
    setExporting(true);
    try {
      // Fetch full set of records matching current date filters in safe batches
      const fullRes = await getAttendanceReport({
        userId,
        startDate: activeDateRange.startDate,
        endDate: activeDateRange.endDate,
        statusFilter,
        paginate: false,
      });

      if (fullRes.data && fullRes.data.length > 0) {
        exportAttendanceToCSV(fullRes.data, employeeName);
      } else {
        setError('No attendance records found for this period to export.');
      }
    } catch (err) {
      setError(err?.message || 'Failed to export attendance CSV.');
    } finally {
      setExporting(false);
    }
  };

  // Status mapping
  const statusMeta = {
    completed: {
      label: 'Completed',
      variant: 'info',
    },
    working: {
      label: 'Actively Working',
      variant: 'active',
    },
    on_break: {
      label: 'On Break',
      variant: 'idle',
    },
  };

  const todayStr = getLocalTodayDateString();
  const totalPages = Math.ceil(totalCount / pageSize) || 1;

  return (
    <div className="space-y-6 text-ink">
      {/* ------------------------------------------------------------ */}
      {/* 1. Header Toolbar: Filters, Presets, Export & Refresh        */}
      {/* ------------------------------------------------------------ */}
      <div className="card p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Quick Date Presets */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="eyebrow flex items-center gap-1.5 mr-1">
              <Filter className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
              <span>Period:</span>
            </span>

            {[
              { id: 'today', label: 'Today' },
              { id: 'this_week', label: 'This Week' },
              { id: 'this_month', label: 'This Month' },
              { id: 'custom', label: 'Custom Range' },
            ].map((p) => {
              const active = rangePreset === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => handlePresetChange(p.id)}
                  aria-pressed={active}
                  className="tab !text-xs !py-1 !px-3"
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          {/* Action Buttons: Status Filter, Refresh, Export */}
          <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
            {/* Status Dropdown */}
            <div className="flex items-center gap-1.5 bg-surface2 border border-line rounded-full px-3 py-1">
              <span className="text-[11px] text-muted font-medium">Status:</span>
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="bg-transparent text-xs text-ink border-none focus:outline-none cursor-pointer"
              >
                <option value="all" className="bg-surface text-ink">
                  All Shifts
                </option>
                <option value="completed" className="bg-surface text-ink">
                  Completed
                </option>
                <option value="working" className="bg-surface text-ink">
                  Actively Working
                </option>
                <option value="on_break" className="bg-surface text-ink">
                  On Break
                </option>
                <option value="auto_closed" className="bg-surface text-ink">
                  Auto-closed
                </option>
                <option value="hr_corrected" className="bg-surface text-ink">
                  Corrected by HR
                </option>
              </select>
            </div>

            <Button
              variant="secondary"
              size="sm"
              icon={RefreshCw}
              onClick={handleRefresh}
              disabled={loading}
              className="text-xs"
            >
              {loading ? 'Refreshing...' : 'Refresh'}
            </Button>

            <Button
              variant="secondary"
              size="sm"
              icon={Download}
              onClick={handleExportCSV}
              disabled={exporting || records.length === 0}
              className="text-xs"
            >
              {exporting ? 'Exporting...' : 'Export CSV'}
            </Button>
          </div>
        </div>

        {/* Custom Date Range Picker Inputs (shown when 'custom' is active) */}
        {rangePreset === 'custom' && (
          <form
            onSubmit={handleCustomDateApply}
            className="pt-3 border-t border-line flex flex-wrap items-center gap-3 text-xs"
          >
            <div className="flex items-center gap-2">
              <label htmlFor="custom-start-date" className="text-muted font-medium flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-accent" />
                <span>From:</span>
              </label>
              <input
                id="custom-start-date"
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="ui-input !w-auto !min-h-[34px] !px-2.5 !py-1 !text-xs font-mono"
                required
              />
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="custom-end-date" className="text-muted font-medium">To:</label>
              <input
                id="custom-end-date"
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="ui-input !w-auto !min-h-[34px] !px-2.5 !py-1 !text-xs font-mono"
                required
              />
            </div>

            <Button type="submit" variant="primary" size="sm" className="text-xs py-1">
              Apply Range
            </Button>
          </form>
        )}
      </div>

      {/* ------------------------------------------------------------ */}
      {/* 2. Period Summary KPI Metric Cards                            */}
      {/* ------------------------------------------------------------ */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-[var(--gap)]">
        {/* Metric 1: Total Shifts */}
        <div className="card kpi-tile">
          <div className="flex items-center justify-between text-xs text-muted mb-2">
            <span className="eyebrow flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
              <span>Total Shifts</span>
            </span>
            <span className="chip !text-[10px]">In Period</span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="kpi-value">
              {summaryLoading ? '--' : summary?.totalRecords || 0}
            </span>
            <span className="text-xs text-muted font-data">
              ({summary?.completedCount || 0} done
              {summary?.activeCount ? `, ${summary.activeCount} active` : ''})
            </span>
          </div>
          <p className="card-sub !text-[11px] mt-2">
            Shifts recorded in selected date range
          </p>
        </div>

        {/* Metric 2: Net Working Hours */}
        <div className="card kpi-tile">
          <div className="flex items-center justify-between text-xs text-muted mb-2">
            <span className="eyebrow flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-good" strokeWidth={1.8} />
              <span>Net Work Hours</span>
            </span>
            <span className="chip !text-[10px] text-good">Net</span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="kpi-value text-good">
              {summaryLoading
                ? '--'
                : formatSecondsToFriendly(summary?.totalWorkSeconds || 0)}
            </span>
            <span className="text-xs text-muted font-data">
              ({formatSecondsToHHMMSS(summary?.totalWorkSeconds || 0)})
            </span>
          </div>
          <p className="card-sub !text-[11px] mt-2">
            Computed strictly from actual shift work seconds
          </p>
        </div>

        {/* Metric 3: Total Break Time & Average Daily Hours */}
        <div className="card kpi-tile">
          <div className="flex items-center justify-between text-xs text-muted mb-2">
            <span className="eyebrow flex items-center gap-1.5">
              <Coffee className="w-3.5 h-3.5 text-warn" strokeWidth={1.8} />
              <span>Break Time</span>
            </span>
            <span className="chip !text-[10px] text-warn">Paused</span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="kpi-value text-warn">
              {summaryLoading
                ? '--'
                : formatSecondsToFriendly(summary?.totalBreakSeconds || 0)}
            </span>
            <span className="text-xs text-muted font-data">
              ({formatSecondsToHHMMSS(summary?.totalBreakSeconds || 0)})
            </span>
          </div>
          <p className="card-sub !text-[11px] mt-2">
            Avg daily: {formatSecondsToFriendly(summary?.avgDailyWorkSeconds || 0)}
          </p>
        </div>

        {/* Metric 4: Overnight Shift Tracking */}
        <div className="card kpi-tile">
          <div className="flex items-center justify-between text-xs text-muted mb-2">
            <span className="eyebrow flex items-center gap-1.5">
              <Moon className="w-3.5 h-3.5 text-accent2" strokeWidth={1.8} />
              <span>Overnight Shifts</span>
            </span>
            <span className="chip !text-[10px] text-accent2">Midnight+</span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="kpi-value text-accent2">
              {summaryLoading ? '--' : summary?.overnightCount || 0}
            </span>
            <span className="text-xs text-muted font-data">crossed midnight</span>
          </div>
          <p className="card-sub !text-[11px] mt-2">
            Detected via clock-in &amp; clock-out timestamps
          </p>
        </div>
      </div>

      {/* ------------------------------------------------------------ */}
      {/* 3. Error Banner (if any)                                     */}
      {/* ------------------------------------------------------------ */}
      {error && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-bad/10 border border-bad/25 text-bad text-xs">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <div className="flex-1">
            <span className="font-semibold">Unable to fetch report data: </span>
            <span>{error}</span>
          </div>
          <button
            onClick={handleRefresh}
            className="text-xs font-semibold underline hover:opacity-80 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* ------------------------------------------------------------ */}
      {/* 4. Professional Attendance Records Table                     */}
      {/* ------------------------------------------------------------ */}
      <div className="card overflow-hidden">
        {/* Table Title Bar */}
        <div className="p-4 sm:p-5 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface2/30">
          <div>
            <h3 className="card-title !text-sm uppercase tracking-wider flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-accent" strokeWidth={1.8} />
              <span>Attendance History &amp; Timesheet</span>
            </h3>
            <p className="card-sub">
              Verified timesheet logs with net working hours excluding breaks.
            </p>
          </div>

          <div className="text-xs text-muted flex items-center gap-3">
            <span>
              Showing <strong className="text-ink">{records.length}</strong> of{' '}
              <strong className="text-ink">{totalCount}</strong> shifts
            </span>
          </div>
        </div>

        {/* Loading Skeleton */}
        {loading ? (
          <div className="p-8 space-y-4">
            <div className="flex items-center justify-center gap-2 text-muted text-xs py-4">
              <RefreshCw className="w-4 h-4 animate-spin text-accent" strokeWidth={1.8} />
              <span>Loading attendance history...</span>
            </div>
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="h-12 rounded-xl bg-surface2/40 animate-pulse border border-line"
              />
            ))}
          </div>
        ) : records.length === 0 ? (
          /* Empty State */
          <div className="text-center py-16 px-4 space-y-3">
            <div className="w-12 h-12 rounded-full bg-surface2 border border-line flex items-center justify-center mx-auto text-muted">
              <Hourglass className="w-6 h-6" strokeWidth={1.8} />
            </div>
            <h4 className="text-sm font-semibold text-ink">
              No Attendance Records Found
            </h4>
            <p className="text-xs text-muted max-w-sm mx-auto">
              There are no attendance shifts recorded for the selected date range and status filter.
            </p>
            <div className="pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  handlePresetChange('this_month');
                  setStatusFilter('all');
                }}
                className="text-xs"
              >
                Reset to This Month
              </Button>
            </div>
          </div>
        ) : (
          /* Data Table */
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-line bg-surface2/30 font-semibold text-muted uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-4 sm:px-6">Shift Date</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Shift Classification</th>
                  <th className="py-3 px-4">Clock In (IST)</th>
                  <th className="py-3 px-4">Clock Out (IST)</th>
                  <th className="py-3 px-4">Break Duration</th>
                  <th className="py-3 px-4">Net Working Hours</th>
                  <th className="py-3 px-4 sm:px-6 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-dashed divide-line text-ink">
                {records.map((rec) => {
                  const isToday = rec.work_date === todayStr;
                  const isOvernight = isOvernightAttendanceRecord(rec, todayStr);
                  const isStale = isStaleActiveShift(rec, nowTime);
                  const isAutoClosed = Boolean(
                    rec.auto_closed || rec.close_type === 'auto'
                  );
                  const isHrCorrected =
                    rec.close_type === 'hr_corrected' ||
                    rec.close_type === 'corrected';
                  const statusInfo = statusMeta[rec.status] || {
                    label: rec.status,
                    variant: 'default',
                  };

                  const clockInInfo = formatShiftTimestamp(rec.clock_in, rec.work_date);
                  const clockOutInfo = formatShiftTimestamp(rec.clock_out, rec.work_date);

                  // Calculate net working time & break time
                  const netWorkSeconds =
                    rec.total_work_seconds != null
                      ? rec.total_work_seconds
                      : rec.status === 'working' || rec.status === 'on_break'
                      ? computeLiveWorkDuration(rec, nowTime)
                      : 0;
                  const breakSeconds =
                    rec.status === 'on_break'
                      ? computeLiveBreakDuration(rec, nowTime)
                      : Number(rec.total_break_seconds || 0);

                  const breakCount =
                    (Array.isArray(rec.breaks) ? rec.breaks.length : 0) +
                    (rec.status === 'on_break' && rec.current_break_start ? 1 : 0);

                  return (
                    <tr
                      key={rec.id || rec.work_date}
                      className={`hover:bg-surface-hover transition-colors ${
                        isToday ? 'bg-accent/5' : ''
                      }`}
                    >
                      {/* Work Date */}
                      <td className="py-3.5 px-4 sm:px-6 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-ink">
                            {formatDateDisplay(rec.work_date)}
                          </span>
                          {isToday && (
                            <span className="chip !text-[10px] text-accent font-semibold">
                              Today
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-muted font-data">
                          {rec.work_date}
                        </span>
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant={statusInfo.variant}
                            size="sm"
                            pulse={rec.status === 'working'}
                          >
                            {statusInfo.label}
                          </Badge>
                          {isStale && (
                            <span title="Active shift running longer than 12 hours without check-out">
                              <Badge variant="warn" size="sm">
                                Stale (&gt;12h)
                              </Badge>
                            </span>
                          )}
                          {isAutoClosed && (
                            <Badge variant="warn" size="sm">
                              Auto-closed
                            </Badge>
                          )}
                          {isHrCorrected && (
                            <Badge variant="productive" size="sm">
                              Corrected by HR
                            </Badge>
                          )}
                        </div>
                      </td>

                      {/* Shift Classification */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {isOvernight ? (
                          <span className="chip !text-[11px] text-accent2 border-accent2/30">
                            <Moon className="w-3 h-3 text-accent2" strokeWidth={1.8} />
                            <span>Overnight (+1d)</span>
                          </span>
                        ) : (
                          <span className="chip !text-[11px] text-muted">
                            <Sun className="w-3 h-3 text-warn" strokeWidth={1.8} />
                            <span>Standard Day</span>
                          </span>
                        )}
                      </td>

                      {/* Clock In */}
                      <td className="py-3.5 px-4 whitespace-nowrap font-data text-ink">
                        <div>{clockInInfo.timeStr}</div>
                      </td>

                      {/* Clock Out */}
                      <td className="py-3.5 px-4 whitespace-nowrap font-data">
                        {rec.clock_out ? (
                          <div className="flex items-center gap-1.5 text-ink">
                            <span>{clockOutInfo.timeStr}</span>
                            {clockOutInfo.isNextDay && (
                              <span
                                title="Clocked out on next day"
                                className="chip !text-[9px] !px-1.5 text-accent2"
                              >
                                +1d
                              </span>
                            )}
                          </div>
                        ) : rec.status === 'working' || rec.status === 'on_break' ? (
                          <span className="text-accent text-[11px] flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-accent animate-ping" />
                            In Progress
                          </span>
                        ) : (
                          <span className="text-muted">--:--:--</span>
                        )}
                      </td>

                      {/* Break Duration */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="font-data text-warn font-medium">
                            {formatSecondsToFriendly(breakSeconds)}
                          </span>
                          {breakCount > 0 && (
                            <button
                              onClick={() => setSelectedShiftForBreaks(rec)}
                              className="chip !text-[10px] hover:border-accent transition-colors cursor-pointer"
                              title="Click to view break intervals breakdown"
                            >
                              {breakCount} {breakCount === 1 ? 'break' : 'breaks'}
                            </button>
                          )}
                        </div>
                        <span className="text-[10px] text-muted font-data">
                          {formatSecondsToHHMMSS(breakSeconds)}
                        </span>
                      </td>

                      {/* Net Working Hours */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-data font-semibold text-good text-sm">
                          {formatSecondsToFriendly(netWorkSeconds)}
                        </div>
                        <span className="text-[10px] text-muted font-data">
                          {formatSecondsToHHMMSS(netWorkSeconds)}
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 sm:px-6 whitespace-nowrap text-right">
                        {breakCount > 0 ? (
                          <button
                            onClick={() => setSelectedShiftForBreaks(rec)}
                            className="inline-flex items-center gap-1 text-xs text-accent hover:underline transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" strokeWidth={1.8} />
                            <span>Intervals</span>
                          </button>
                        ) : (
                          <span className="text-muted text-xs">No breaks</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* ------------------------------------------------------------ */}
        {/* 5. Pagination Bar                                            */}
        {/* ------------------------------------------------------------ */}
        {!loading && totalCount > 0 && (
          <div className="p-4 border-t border-line bg-surface2/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-muted">
            {/* Page Size Selector */}
            <div className="flex items-center gap-2">
              <span>Rows per page:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="bg-surface2 border border-line text-ink rounded-full px-2.5 py-1 text-xs focus:outline-none"
              >
                <option value={10} className="bg-surface text-ink">10</option>
                <option value={20} className="bg-surface text-ink">20</option>
                <option value={50} className="bg-surface text-ink">50</option>
              </select>
              <span className="text-muted font-data">
                (Page {page} of {totalPages})
              </span>
            </div>

            {/* Page Navigation Buttons */}
            <div className="flex items-center gap-1 self-center sm:self-auto">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="!px-3 !py-1 !text-xs"
              >
                <ChevronLeft className="w-4 h-4" strokeWidth={1.8} />
                <span className="hidden sm:inline">Previous</span>
              </Button>

              <div className="flex items-center gap-1 px-1 font-data text-xs">
                {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                  let pageNum = i + 1;
                  if (totalPages > 5) {
                    if (page <= 3) {
                      pageNum = i + 1;
                    } else if (page >= totalPages - 2) {
                      pageNum = totalPages - 4 + i;
                    } else {
                      pageNum = page - 2 + i;
                    }
                  }

                  const isCurrent = page === pageNum;
                  return (
                    <button
                      key={pageNum}
                      onClick={() => setPage(pageNum)}
                      aria-pressed={isCurrent}
                      className="tab !w-8 !h-8 !p-0 !text-xs"
                    >
                      {pageNum}
                    </button>
                  );
                })}
              </div>

              <Button
                variant="secondary"
                size="sm"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className="!px-3 !py-1 !text-xs"
              >
                <span className="hidden sm:inline">Next</span>
                <ChevronRight className="w-4 h-4" strokeWidth={1.8} />
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* ------------------------------------------------------------ */}
      {/* 6. Break Intervals Breakdown Modal                           */}
      {/* ------------------------------------------------------------ */}
      {selectedShiftForBreaks && (
        <Modal
          isOpen={Boolean(selectedShiftForBreaks)}
          onClose={() => setSelectedShiftForBreaks(null)}
          title="Break Intervals Telemetry"
          subtitle={`Shift Date: ${formatDateDisplay(selectedShiftForBreaks.work_date)} (${selectedShiftForBreaks.work_date})`}
        >
          <div className="space-y-4">
            <div className="p-3.5 rounded-tpl bg-surface2 border border-line flex items-center justify-between text-xs">
              <span className="text-muted">Total Recorded Break Time:</span>
              <span className="font-data font-bold text-warn text-sm">
                {formatSecondsToFriendly(selectedShiftForBreaks.total_break_seconds || 0)}
                <span className="text-muted font-normal ml-2">
                  ({formatSecondsToHHMMSS(selectedShiftForBreaks.total_break_seconds || 0)})
                </span>
              </span>
            </div>

            <div className="space-y-2">
              {Array.isArray(selectedShiftForBreaks.breaks) &&
              selectedShiftForBreaks.breaks.length > 0 ? (
                selectedShiftForBreaks.breaks.map((b, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-3 rounded-tpl bg-surface2/60 border border-line text-xs"
                  >
                    <div className="flex items-center gap-3">
                      <span className="w-6 h-6 rounded-full bg-warn/15 text-warn border border-warn/25 flex items-center justify-center font-bold text-[11px]">
                        #{b.break_number || idx + 1}
                      </span>
                      <div>
                        <span className="font-semibold text-ink">Break Interval</span>
                        <p className="text-[11px] text-muted font-data">
                          {formatShiftTimestamp(b.start_time || b.start).timeStr} &rarr;{' '}
                          {formatShiftTimestamp(b.end_time || b.end).timeStr}
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="font-data font-semibold text-warn">
                        {formatSecondsToFriendly(b.duration_seconds)}
                      </span>
                      <p className="text-[10px] text-muted font-data">
                        {formatSecondsToHHMMSS(b.duration_seconds)}
                      </p>
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-xs text-muted text-center py-4">
                  No individual break interval telemetry found.
                </p>
              )}
            </div>

            <div className="pt-2 flex justify-end">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSelectedShiftForBreaks(null)}
              >
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
