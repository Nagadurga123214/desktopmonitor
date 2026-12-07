import { useState, useEffect, useRef, useCallback } from 'react';
import { X, Camera } from 'lucide-react';
import {
  fetchProtectedScreenshotBlobUrl,
  fetchScreenshots,
} from '../../lib/screenshotService';

export function EmployeeScreenshotsModal({ employeeId, employeeName, isOpen, onClose }) {
  const [date, setDate] = useState(() =>
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  );
  const [items, setItems] = useState([]);
  const [intervalMinutes, setIntervalMinutes] = useState(5);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);
  const blobUrlsRef = useRef([]);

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
    if (!isOpen || !employeeId) return;
    let cancelled = false;
    revokeBlobUrls();

    async function load() {
      setLoading(true);
      setError('');

      const { data: rows, screenshotIntervalMinutes, error: err } = await fetchScreenshots({
        employeeId,
        date,
        limit: 100,
      });

      if (cancelled) return;
      if (err) {
        setError(err.message || 'Failed to load screenshots.');
        setItems([]);
        setLoading(false);
        return;
      }

      setIntervalMinutes(screenshotIntervalMinutes);

      if (!rows || rows.length === 0) {
        setItems([]);
        setLoading(false);
        return;
      }

      const resolved = await Promise.all(
        rows.map(async (r) => {
          try {
            const url = await fetchProtectedScreenshotBlobUrl(r.id);
            blobUrlsRef.current.push(url);
            return { ...r, url };
          } catch {
            return { ...r, url: null };
          }
        })
      );

      if (!cancelled) {
        setItems(resolved);
        setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
      revokeBlobUrls();
    };
  }, [isOpen, employeeId, date, revokeBlobUrls]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/35 backdrop-blur-xs">
      <div className="w-full max-w-5xl max-h-[90vh] overflow-y-auto rounded-tpl bg-surface border border-line shadow-xl">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 p-5 border-b border-line bg-surface2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-full bg-accent/15 text-accent border border-accent/25 shrink-0">
              <Camera className="w-4 h-4" strokeWidth={1.8} />
            </div>
            <div className="min-w-0">
              <h3 className="card-title !text-base truncate">
                Screenshots: {employeeName}
              </h3>
              <p className="card-sub !text-xs">
                Captured every {intervalMinutes} minute{intervalMinutes === 1 ? '' : 's'} during active desktop shifts
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="px-3.5 py-1.5 rounded-full bg-surface2 border border-line text-xs text-ink focus:outline-none focus:ring-2 focus:ring-accent"
            />
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary !p-1.5 !rounded-full"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" strokeWidth={1.8} />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="p-3.5 rounded-xl bg-bad/15 border border-bad/30 text-bad text-xs font-medium">
              {error}
            </div>
          )}
          {loading && <p className="text-xs text-muted">Loading workstation screenshots...</p>}
          {!loading && !error && items.length === 0 && (
            <p className="text-xs text-muted py-12 text-center">
              No workstation screenshots found for this employee on {date}.
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => s.url && setPreview(s)}
                className="text-left rounded-tpl overflow-hidden bg-surface2 border border-line hover:border-accent/60 transition-all cursor-pointer group"
              >
                {s.url ? (
                  <img
                    src={s.url}
                    alt="Screenshot"
                    className="w-full aspect-video object-cover group-hover:scale-102 transition-transform duration-200"
                  />
                ) : (
                  <div className="w-full aspect-video bg-surface2/50" />
                )}
                <div className="px-3.5 py-2.5 text-xs text-muted font-data flex items-center justify-between">
                  <span>
                    {new Date(s.captured_at).toLocaleTimeString('en-US', {
                      timeZone: 'Asia/Kolkata',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}{' '}
                    IST
                  </span>
                  <span className="text-[10px] text-accent">Inspect &rarr;</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {preview && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-ink/80 backdrop-blur-sm cursor-pointer"
          onClick={() => setPreview(null)}
        >
          <div className="max-w-6xl w-full">
            <img src={preview.url} alt="Screenshot full" className="w-full rounded-tpl border border-line shadow-2xl" />
            <p className="text-center text-xs text-white/90 font-data mt-3">
              {new Date(preview.captured_at).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })} IST &bull; Click anywhere to dismiss
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default EmployeeScreenshotsModal;
