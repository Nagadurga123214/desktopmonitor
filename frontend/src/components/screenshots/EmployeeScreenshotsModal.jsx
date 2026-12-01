import { useState, useEffect } from 'react';
import { X, Camera } from 'lucide-react';
import { supabase } from '../../lib/supabase';

export function EmployeeScreenshotsModal({ employeeId, employeeName, isOpen, onClose }) {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    if (!isOpen || !employeeId) return;
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError('');

      const start = new Date(date + 'T00:00:00');
      const end = new Date(start);
      end.setDate(end.getDate() + 1);

      const { data: rows, error: err } = await supabase
        .from('screenshots')
        .select('id, file_path, captured_at')
        .eq('employee_id', employeeId)
        .gte('captured_at', start.toISOString())
        .lt('captured_at', end.toISOString())
        .order('captured_at', { ascending: false })
        .limit(200);

      if (err) {
        if (!cancelled) {
          setError(err.message);
          setItems([]);
          setLoading(false);
        }
        return;
      }

      if (!rows || rows.length === 0) {
        if (!cancelled) {
          setItems([]);
          setLoading(false);
        }
        return;
      }

      const { data: signed } = await supabase.storage
        .from('screenshots')
        .createSignedUrls(rows.map((r) => r.file_path), 3600);

      if (!cancelled) {
        setItems(
          rows.map((r, i) => ({
            ...r,
            url: signed && signed[i] ? signed[i].signedUrl : null,
          }))
        );
        setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [isOpen, employeeId, date]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-bg/80 backdrop-blur-md">
      <div className="w-full max-w-5xl max-h-[90vh] overflow-y-auto rounded-tpl bg-[#0a222b] border border-line shadow-2xl backdrop-blur-xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 p-5 border-b border-line bg-surface2/80 backdrop-blur-md">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-full bg-accent/15 text-accent border border-accent/25 shrink-0">
              <Camera className="w-4 h-4" strokeWidth={1.8} />
            </div>
            <div className="min-w-0">
              <h3 className="card-title !text-base truncate">
                Screenshots: {employeeName}
              </h3>
              <p className="card-sub !text-xs">Captured every 5 minutes during active telemetry shifts</p>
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

        {/* Body */}
        <div className="p-5 space-y-4">
          {error && (
            <div className="p-3.5 rounded-xl bg-bad/15 border border-bad/30 text-bad text-xs font-medium">
              {error}
            </div>
          )}
          {loading && <p className="text-xs text-muted">Loading telemetry screen captures...</p>}
          {!loading && !error && items.length === 0 && (
            <p className="text-xs text-muted py-12 text-center">
              No workstation screenshots found for this employee on this date.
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
                  <img src={s.url} alt="Screenshot" className="w-full aspect-video object-cover group-hover:scale-102 transition-transform duration-200" />
                ) : (
                  <div className="w-full aspect-video bg-surface2/50" />
                )}
                <div className="px-3.5 py-2.5 text-xs text-muted font-data flex items-center justify-between">
                  <span>{new Date(s.captured_at).toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })} IST</span>
                  <span className="text-[10px] text-accent">Inspect &rarr;</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Full-size preview */}
      {preview && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-bg/90 backdrop-blur-md cursor-pointer"
          onClick={() => setPreview(null)}
        >
          <div className="max-w-6xl w-full">
            <img src={preview.url} alt="Screenshot full" className="w-full rounded-tpl border border-line shadow-2xl" />
            <p className="text-center text-xs text-muted font-data mt-3">
              {new Date(preview.captured_at).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })} IST • Click anywhere to dismiss
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default EmployeeScreenshotsModal;
