import { useState, useEffect, useCallback, useRef } from 'react';
import { getUrlQueryParam } from '../lib/globalSearchService';
import { Camera, ChevronLeft, ChevronRight, RefreshCw, X, Trash2, Shield } from 'lucide-react';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { useAuth } from '../context/useAuth';
import { isAdminOrSuperAdmin } from '../lib/roleUtils';
import { hasEffectivePermission } from '../lib/rbacPolicy';
import { apiRequest } from '../services/apiClient';
import {
  fetchProtectedScreenshotBlobUrl,
  fetchScreenshotEmployees,
  fetchScreenshots,
} from '../lib/screenshotService';
import {
  fetchScreenshotPolicyStats,
  deleteScreenshotAudited,
  runScreenshotRetentionCleanup,
} from '../lib/adminService';

const PAGE_SIZE = 24;

export function ScreenshotsPage() {
  const { profile } = useAuth();
  const isAdmin = isAdminOrSuperAdmin(profile?.role);
  const canDeleteScreenshots = isAdmin && hasEffectivePermission(profile, 'screenshots.delete');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  const requestedEmployeeId = getUrlQueryParam('employee_id');
  const [employees, setEmployees] = useState([]);
  const [employeeId, setEmployeeId] = useState(() => requestedEmployeeId);
  const [date, setDate] = useState(() => getUrlQueryParam('date', today));
  const [items, setItems] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [offset, setOffset] = useState(0);
  const [intervalMinutes, setIntervalMinutes] = useState(5);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState(null);
  const [policyStats, setPolicyStats] = useState(null);
  const [monitorPolicy, setMonitorPolicy] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState('');
  const blobUrlsRef = useRef([]);

  const loadPolicyStats = useCallback(async () => {
    apiRequest('/settings/monitor')
      .then((mp) => setMonitorPolicy(mp || null))
      .catch(() => {});
    if (!isAdmin) return;
    try {
      const stats = await fetchScreenshotPolicyStats();
      setPolicyStats(stats);
    } catch {
      // non-fatal
    }
  }, [isAdmin]);

  useEffect(() => {
    let cancelled = false;
    apiRequest('/settings/monitor')
      .then((mp) => {
        if (!cancelled) setMonitorPolicy(mp || null);
      })
      .catch(() => {});
    if (!isAdmin) return () => { cancelled = true; };
    fetchScreenshotPolicyStats()
      .then((stats) => {
        if (!cancelled) setPolicyStats(stats);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isAdmin]);

  const revokeBlobUrls = useCallback(() => {
    blobUrlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore
      }
    });
    blobUrlsRef.current = [];
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadEmployees() {
      const { data, error: err } = await fetchScreenshotEmployees();
      if (cancelled) return;
      if (err) {
        setError(err.message || 'Failed to load visible employees.');
        return;
      }
      setEmployees(data || []);
      if (data && data.length > 0) {
        setEmployeeId((prev) => {
          if (prev && data.some((e) => e.id === prev)) return prev;
          return data[0].id;
        });
      }
    }
    loadEmployees();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadScreenshots = useCallback(async () => {
    if (!employeeId) return;
    setLoading(true);
    setError(null);
    revokeBlobUrls();

    try {
      const { data: rows, totalCount: total, screenshotIntervalMinutes, error: err } =
        await fetchScreenshots({
          employeeId,
          date,
          limit: PAGE_SIZE,
          offset,
        });

      if (err) {
        setError(err.message || 'Failed to fetch screenshots.');
        setItems([]);
        setTotalCount(0);
        return;
      }

      setTotalCount(total);
      setIntervalMinutes(screenshotIntervalMinutes);

      const resolved = await Promise.all(
        rows.map(async (row) => {
          try {
            const url = await fetchProtectedScreenshotBlobUrl(row.id);
            blobUrlsRef.current.push(url);
            return { ...row, url };
          } catch {
            return { ...row, url: null };
          }
        })
      );
      setItems(resolved);
    } finally {
      setLoading(false);
    }
  }, [employeeId, date, offset, revokeBlobUrls]);

  useEffect(() => {
    if (!employeeId) return;
    let cancelled = false;
    revokeBlobUrls();

    async function init() {
      const { data: rows, totalCount: total, screenshotIntervalMinutes, error: err } =
        await fetchScreenshots({
          employeeId,
          date,
          limit: PAGE_SIZE,
          offset,
        });

      if (cancelled) return;
      if (err) {
        setError(err.message || 'Failed to fetch screenshots.');
        setItems([]);
        setTotalCount(0);
        setLoading(false);
        return;
      }

      setTotalCount(total);
      setIntervalMinutes(screenshotIntervalMinutes);

      const resolved = await Promise.all(
        rows.map(async (row) => {
          try {
            const url = await fetchProtectedScreenshotBlobUrl(row.id);
            if (cancelled) {
              URL.revokeObjectURL(url);
              return { ...row, url: null };
            }
            blobUrlsRef.current.push(url);
            return { ...row, url };
          } catch {
            return { ...row, url: null };
          }
        })
      );
      if (!cancelled) {
        setItems(resolved);
        setLoading(false);
      }
    }

    init();
    return () => {
      cancelled = true;
      revokeBlobUrls();
    };
  }, [employeeId, date, offset, revokeBlobUrls]);

  const inputCls =
    'px-3.5 py-2 rounded-xl bg-surface2/80 border border-line text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent/40';

  const currentPage = Math.floor(offset / PAGE_SIZE) + 1;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-line">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Camera className="w-5 h-5 text-accent" />
            <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-ink">
              Employee Screenshots
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-muted">
            Periodic screenshots captured during active desktop shifts (configured every {intervalMinutes} minute{intervalMinutes === 1 ? '' : 's'}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={employeeId}
            onChange={(e) => {
              setOffset(0);
              setEmployeeId(e.target.value);
            }}
            className={inputCls}
            aria-label="Select employee"
          >
            {employees.length === 0 ? (
              <option value="">No employees visible</option>
            ) : (
              employees.map((emp) => (
                <option key={emp.id} value={emp.id} className="bg-surface text-ink">
                  {emp.full_name}
                  {emp.department ? ` (${emp.department})` : ''}
                </option>
              ))
            )}
          </select>
          <input
            type="date"
            value={date}
            onChange={(e) => {
              setOffset(0);
              setDate(e.target.value);
            }}
            className={inputCls}
            aria-label="Filter by date"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon={RefreshCw}
            onClick={loadScreenshots}
            disabled={loading || !employeeId}
          >
            Refresh
          </Button>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 rounded-xl bg-good/10 border border-good/30 text-good text-xs">
          {notice}
        </div>
      )}

      {monitorPolicy?.screenshots_enabled === false && (
        <div className="p-3.5 rounded-xl bg-warn/10 border border-warn/30 text-warn text-xs flex items-center gap-2">
          <Shield className="w-4 h-4 shrink-0" />
          <span>New workstation screenshot capture is currently disabled by organization policy. Historical screenshots remain viewable according to RBAC permissions.</span>
        </div>
      )}

      {isAdmin && policyStats && (
        <div className="card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
              <Shield className="w-4 h-4 text-accent" />
              Policy &amp; Storage:
            </span>
            <Badge variant={policyStats.screenshots_enabled ? 'active' : 'warning'} size="sm">
              {policyStats.screenshots_enabled ? 'Capture Enabled' : 'Capture Paused'}
            </Badge>
            <Badge variant={policyStats.blur_screenshots ? 'info' : 'neutral'} size="sm">
              {policyStats.blur_screenshots ? 'Privacy Blur ON' : 'Unblurred'}
            </Badge>
            <span className="text-muted">Retention: <strong className="text-ink">{policyStats.retention_days} days</strong></span>
            <span className="text-muted">Stored: <strong className="text-ink">{policyStats.total_screenshots}</strong> ({(policyStats.storage_used_bytes / (1024 * 1024)).toFixed(2)} MB)</span>
            <span className="text-muted">Expired: <strong className="text-warn">{policyStats.expired_screenshots}</strong></span>
          </div>
          {canDeleteScreenshots && policyStats.expired_screenshots > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={async () => {
                const res = await runScreenshotRetentionCleanup();
                setNotice(`Purged ${res.deleted_count} expired screenshots (> ${res.retention_days} days).`);
                loadPolicyStats();
                loadScreenshots();
              }}
            >
              Purge Expired ({policyStats.expired_screenshots})
            </Button>
          )}
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-bad/10 border border-bad/30 text-bad text-sm">
          {error}
        </div>
      )}

      {loading && <p className="text-sm text-muted py-6">Loading screenshots...</p>}

      {!loading && items.length === 0 && !error && (
        <div className="card p-12 text-center text-muted text-sm">
          No screenshots found for this employee on {date}.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {items.map((s) => (
          <div
            key={s.id}
            className="card p-0 text-left overflow-hidden hover:border-accent/40 transition group"
          >
            <button
              type="button"
              onClick={() => s.url && setPreview(s)}
              className="w-full text-left cursor-pointer block"
            >
              {s.url ? (
                <img
                  src={s.url}
                  alt="Screenshot"
                  className={`w-full aspect-video object-cover transition ${(policyStats?.blur_screenshots || monitorPolicy?.blur_screenshots) ? 'blur-md hover:blur-none' : ''}`}
                />
              ) : (
                <div className="w-full aspect-video bg-surface2/60 flex items-center justify-center text-muted">
                  <Camera className="w-6 h-6 opacity-40" />
                </div>
              )}
            </button>
            <div className="px-3.5 py-2.5 text-xs text-muted font-mono bg-surface2/40 border-t border-line/40 flex items-center justify-between gap-2">
              <span>{new Date(s.captured_at).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })} (IST)</span>
              {canDeleteScreenshots && (
                <button
                  type="button"
                  onClick={() => { setDeleteTarget(s); setDeleteReason(''); }}
                  className="text-muted hover:text-bad p-1 rounded cursor-pointer"
                  title="Delete screenshot with audit reason"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {totalCount > PAGE_SIZE && (
        <div className="flex items-center justify-between pt-2 text-xs text-muted">
          <span>
            Showing {offset + 1}&ndash;{Math.min(offset + items.length, totalCount)} of {totalCount} screenshots
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={ChevronLeft}
              disabled={offset === 0 || loading}
              onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
            >
              Prev
            </Button>
            <span className="font-mono text-ink">
              Page {currentPage} / {totalPages}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={ChevronRight}
              disabled={offset + PAGE_SIZE >= totalCount || loading}
              onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      {preview && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-ink/80 backdrop-blur-sm"
          onClick={() => setPreview(null)}
        >
          <div className="max-w-6xl w-full relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="absolute top-3 right-3 p-2 rounded-full bg-surface border border-line text-ink hover:bg-surface-hover shadow-md cursor-pointer"
              aria-label="Close preview"
            >
              <X className="w-4 h-4" />
            </button>
            <img src={preview.url} alt="Screenshot preview" className="w-full rounded-tpl border border-line shadow-2xl" />
            <p className="text-center text-xs text-white/90 font-mono mt-3">
              {preview.employee_name || 'Employee'} &bull;{' '}
              {new Date(preview.captured_at).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })} IST
            </p>
          </div>
        </div>
      )}

      <Modal isOpen={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="Audited Screenshot Deletion" maxWidth="max-w-md">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await deleteScreenshotAudited(deleteTarget.id, deleteReason);
              setDeleteTarget(null);
              setNotice('Screenshot removed and access audit log recorded.');
              loadPolicyStats();
              loadScreenshots();
            } catch (err) {
              setError(err?.message || 'Failed to delete screenshot.');
            }
          }}
          className="space-y-3 text-xs"
        >
          <p className="text-muted">Provide an audit reason for removing this screenshot permanently.</p>
          <input
            required
            minLength={3}
            placeholder="Deletion reason *"
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
            className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-ink"
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button type="submit" variant="danger" size="sm">Delete Screenshot</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
