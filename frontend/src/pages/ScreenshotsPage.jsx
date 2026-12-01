import { useState, useEffect } from 'react';
import { Camera } from 'lucide-react';
import { supabase } from '../lib/supabase';

export function ScreenshotsPage() {
  const today = new Date().toISOString().slice(0, 10);

  const [employees, setEmployees] = useState([]);
  const [employeeId, setEmployeeId] = useState('');
  const [date, setDate] = useState(today);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // Employees list
  useEffect(() => {
    async function loadEmployees() {
      const { data, error: err } = await supabase
        .from('profiles')
        .select('id, full_name, department')
        .eq('role', 'employee')
        .order('full_name');
      if (err) {
        setError(err.message);
        return;
      }
      setEmployees(data || []);
      if (data && data.length > 0) setEmployeeId(data[0].id);
    }
    loadEmployees();
  }, []);

  // Screenshots for selected employee + date
  useEffect(() => {
    if (!employeeId) return;
    let cancelled = false;

    async function loadScreenshots() {
      setLoading(true);
      setError(null);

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

    loadScreenshots();
    return () => {
      cancelled = true;
    };
  }, [employeeId, date]);

  const inputCls =
    'px-3.5 py-2 rounded-xl bg-surface2/80 border border-line text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent/40';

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
            Periodic screenshots captured during active shifts (every 5 minutes).
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <select
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            className={inputCls}
          >
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.full_name}
                {emp.department ? ` (${emp.department})` : ''}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={inputCls}
          />
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-bad/10 border border-bad/30 text-bad text-sm">
          {error}
        </div>
      )}

      {loading && <p className="text-sm text-muted py-6">Loading screenshots...</p>}

      {!loading && items.length === 0 && !error && (
        <div className="card p-12 text-center text-muted text-sm">
          No screenshots found for this employee on this date.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {items.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => s.url && window.open(s.url, '_blank')}
            className="card p-0 text-left overflow-hidden hover:border-accent/40 transition cursor-pointer group"
          >
            {s.url ? (
              <img src={s.url} alt="Screenshot" className="w-full aspect-video object-cover" />
            ) : (
              <div className="w-full aspect-video bg-surface2/60 flex items-center justify-center text-muted">
                <Camera className="w-6 h-6 opacity-40" />
              </div>
            )}
            <div className="px-3.5 py-2.5 text-xs text-muted font-mono bg-surface2/40 border-t border-line/40 group-hover:text-ink transition-colors">
              {new Date(s.captured_at).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })} (IST)
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
