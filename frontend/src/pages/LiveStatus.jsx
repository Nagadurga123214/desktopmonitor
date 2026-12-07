import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../services/apiClient';
import { getTeamAttendanceToday, computeLiveWorkDuration, subscribeToAttendance } from '../lib/attendanceService';

const STATE_META = {
  working: { label: 'Working', dot: 'bg-good', chip: 'bg-good/10 text-good border border-good/25' },
  idle: { label: 'Idle', dot: 'bg-warn', chip: 'bg-warn/10 text-warn border border-warn/25' },
  on_break: { label: 'On break', dot: 'bg-info', chip: 'bg-info/10 text-info border border-info/25' },
  completed: { label: 'Shift done', dot: 'bg-muted', chip: 'bg-surface2 text-muted border border-line' },
  not_started: { label: 'Not started', dot: 'bg-muted/60', chip: 'bg-surface2 text-muted border border-line' },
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
    <article className="card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate font-semibold text-ink text-sm">{e.full_name || 'Unnamed'}</h3>
          <p className="truncate text-xs text-muted mt-0.5">
            {[e.employee_code, e.department].filter(Boolean).join(' · ')}
          </p>
        </div>
        <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${m.chip}`}>
          <span className={`h-2 w-2 rounded-full ${m.dot} ${e.live_state === 'working' ? 'animate-pulse' : ''}`} />
          {m.label}
        </span>
      </div>

      {e.live_state !== 'not_started' && (
        <div className="mt-4">
          <div className="flex h-2 overflow-hidden rounded-full bg-surface2 border border-line/60" role="img"
            aria-label={`Active ${fmtDuration(e.active_seconds)}, idle ${fmtDuration(e.idle_seconds)}`}>
            <div className="bg-good" style={{ width: `${activePct}%` }} />
            <div className="bg-warn" style={{ width: `${total ? 100 - activePct : 0}%` }} />
          </div>
          <div className="mt-2 flex justify-between text-xs text-muted">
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
    apiRequest('/idle/sessions?status=active').catch(() => ({ data: [] })),
  ]);

  if (teamRes.error) {
    return { rows: [], error: teamRes.error.message || 'Failed to load live status.', now: null };
  }

  const activeIdleByUser = new Map();
  (idleRes?.data || []).forEach((s) => {
    const startMs = new Date(s.idle_start).getTime();
    const derivedSec = Number.isFinite(startMs)
      ? Math.max(Number(s.accumulated_idle_seconds) || 0, Math.floor((Date.now() - startMs) / 1000))
      : Number(s.accumulated_idle_seconds) || 0;
    activeIdleByUser.set(s.user_id, derivedSec);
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

  const load = useCallback(async () => {
    setLoading(true);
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
        if (!cancelled) setLoading(false);
      }
    }

    init();
    const unsubscribe = subscribeToAttendance(() => {
      load();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [load]);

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
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-heading">Live status</h1>
          <p className="text-xs text-muted mt-1">
            {updatedAt ? `Updated ${updatedAt.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : 'Loading…'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, code, department"
            className="ui-input !w-64"
          />
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="btn-secondary"
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </header>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            aria-pressed={filter === f}
            className={`tab border ${
              filter === f
                ? 'bg-accent text-on-accent border-accent font-semibold'
                : 'bg-surface text-muted border-line hover:bg-surface-hover hover:text-ink'
            }`}
          >
            {f === 'all' ? 'All' : meta(f).label} <span className="ml-1 opacity-75">{counts[f] || 0}</span>
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-bad/10 border border-bad/25 p-3 text-sm text-bad">
          Couldn&apos;t load live status: {error}
        </p>
      )}

      {loading ? (
        <div className="card p-8 text-center text-sm text-muted">Loading employees…</div>
      ) : visible.length === 0 ? (
        <div className="card p-8 text-center text-sm text-muted">
          {rows.length === 0 ? 'No employees assigned to you yet.' : 'No employees match this filter.'}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((e) => <EmployeeCard key={e.user_id} e={e} />)}
        </div>
      )}
    </div>
  );
}
