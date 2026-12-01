import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { getTeamAttendanceToday, computeLiveWorkDuration } from '../lib/attendanceService';

const STATE_META = {
  working: { label: 'Working', dot: 'bg-emerald-500', chip: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  idle: { label: 'Idle', dot: 'bg-amber-500', chip: 'bg-amber-50 text-amber-700 ring-amber-200' },
  on_break: { label: 'On break', dot: 'bg-sky-500', chip: 'bg-sky-50 text-sky-700 ring-sky-200' },
  completed: { label: 'Shift done', dot: 'bg-slate-400', chip: 'bg-slate-100 text-slate-600 ring-slate-200' },
  not_started: { label: 'Not started', dot: 'bg-slate-300', chip: 'bg-slate-50 text-slate-500 ring-slate-200' },
};

const FILTERS = ['all', 'working', 'idle', 'on_break', 'not_started'];

const meta = (s) => STATE_META[s] ?? STATE_META.not_started;

function fmtDuration(sec = 0) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

function EmployeeCard({ e }) {
  const m = meta(e.live_state);
  const total = e.active_seconds + e.idle_seconds;
  const activePct = total ? Math.round((e.active_seconds / total) * 100) : 0;

  return (
    <article className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate font-semibold text-slate-900">{e.full_name || 'Unnamed'}</h3>
          <p className="truncate text-sm text-slate-500">
            {[e.employee_code, e.department].filter(Boolean).join(' · ')}
          </p>
        </div>
        <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${m.chip}`}>
          <span className={`h-2 w-2 rounded-full ${m.dot} ${e.live_state === 'working' ? 'animate-pulse' : ''}`} />
          {m.label}
        </span>
      </div>

      {e.live_state !== 'not_started' && (
        <div className="mt-4">
          <div className="flex h-2 overflow-hidden rounded-full bg-slate-100" role="img"
            aria-label={`Active ${fmtDuration(e.active_seconds)}, idle ${fmtDuration(e.idle_seconds)}`}>
            <div className="bg-emerald-500" style={{ width: `${activePct}%` }} />
            <div className="bg-amber-400" style={{ width: `${total ? 100 - activePct : 0}%` }} />
          </div>
          <div className="mt-2 flex justify-between text-xs text-slate-500">
            <span>Active {fmtDuration(e.active_seconds)}</span>
            <span>Idle {fmtDuration(e.idle_seconds)}</span>
          </div>
        </div>
      )}
    </article>
  );
}

async function fetchLiveStatusRows() {
  const [teamRes, idleRes] = await Promise.all([
    getTeamAttendanceToday(),
    supabase
      .from('idle_sessions')
      .select('user_id, accumulated_idle_seconds')
      .eq('status', 'active'),
  ]);

  if (teamRes.error) {
    return { rows: [], error: teamRes.error.message || 'Failed to load live status.', now: null };
  }

  const activeIdleByUser = new Map();
  (idleRes.data || []).forEach((s) => {
    activeIdleByUser.set(s.user_id, Number(s.accumulated_idle_seconds) || 0);
  });

  const now = new Date();
  const mapped = (teamRes.data || []).map((emp) => {
    const idleSec = activeIdleByUser.get(emp.userId) ?? 0;
    const isIdle = emp.status === 'working' && activeIdleByUser.has(emp.userId);
    const liveState =
      emp.status === 'not_checked_in'
        ? 'not_started'
        : isIdle
          ? 'idle'
          : emp.status;

    return {
      user_id: emp.userId,
      full_name: emp.fullName,
      employee_code: emp.employeeCode,
      department: emp.department,
      live_state: liveState,
      active_seconds: emp.attendance ? computeLiveWorkDuration(emp.attendance, now) : 0,
      idle_seconds: idleSec,
    };
  });

  return { rows: mapped, error: '', now };
}

export default function LiveStatus() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [updatedAt, setUpdatedAt] = useState(null);
  const debounce = useRef(null);

  const load = useCallback(async () => {
    try {
      const res = await fetchLiveStatusRows();
      if (res.error) {
        setError(res.error);
      } else {
        setError('');
        setRows(res.rows);
        setUpdatedAt(res.now);
      }
    } catch (err) {
      setError(err?.message || 'Failed to load live status.');
    } finally {
      setLoading(false);
    }
  }, []);

  // Realtime changes arrive in bursts, so debounce by 400ms
  const scheduleLoad = useCallback(() => {
    clearTimeout(debounce.current);
    debounce.current = setTimeout(load, 400);
  }, [load]);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const res = await fetchLiveStatusRows();
        if (cancelled) return;
        if (res.error) {
          setError(res.error);
        } else {
          setError('');
          setRows(res.rows);
          setUpdatedAt(res.now);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'Failed to load live status.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    init();

    const channel = supabase
      .channel('live-status')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'idle_sessions' }, scheduleLoad)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_records' }, scheduleLoad)
      .subscribe();

    return () => {
      cancelled = true;
      clearTimeout(debounce.current);
      supabase.removeChannel(channel);
    };
  }, [scheduleLoad]);

  const counts = useMemo(() => {
    const c = { all: rows.length };
    rows.forEach((r) => { c[r.live_state] = (c[r.live_state] || 0) + 1; });
    return c;
  }, [rows]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => filter === 'all' || r.live_state === filter)
      .filter((r) => !q || `${r.full_name} ${r.employee_code} ${r.department}`.toLowerCase().includes(q))
      .sort((a, b) => (a.full_name || '').localeCompare(b.full_name || ''));
  }, [rows, filter, query]);

  return (
    <div className="p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Live status</h1>
          <p className="text-sm text-slate-500">
            {updatedAt ? `Updated ${updatedAt.toLocaleTimeString()}` : 'Loading…'}
          </p>
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, code, department"
          className="w-64 rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
        />
      </header>

      <div className="mt-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-3 py-1.5 text-sm ring-1 ring-inset focus-visible:ring-2 focus-visible:ring-slate-400 ${
              filter === f ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50'
            }`}
          >
            {f === 'all' ? 'All' : meta(f).label} <span className="opacity-70">{counts[f] || 0}</span>
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-md bg-rose-50 p-3 text-sm text-rose-700">
          Couldn&apos;t load live status: {error}
        </p>
      )}

      {loading ? (
        <p className="mt-8 text-slate-500">Loading employees…</p>
      ) : visible.length === 0 ? (
        <p className="mt-8 text-slate-500">
          {rows.length === 0 ? 'No employees assigned to you yet.' : 'No employees match this filter.'}
        </p>
      ) : (
        <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((e) => <EmployeeCard key={e.user_id} e={e} />)}
        </div>
      )}
    </div>
  );
}