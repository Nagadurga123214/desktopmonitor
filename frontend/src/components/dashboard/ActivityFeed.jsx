import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Clock,
  ArrowUpRight,
  Monitor,
  CheckCircle,
  ShieldCheck,
  RefreshCw
} from 'lucide-react';
import {
  getRecentRemediations,
  subscribeToRemediations
} from '../../lib/alertsService';

export function ActivityFeed() {
  const [activities, setActivities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let isCancelled = false;

    async function loadData() {
      setLoading(true);
      setError(null);
      try {
        const { data, error: fetchErr } = await getRecentRemediations(10);
        if (!isCancelled) {
          if (fetchErr) {
            console.warn('[ActivityFeed] Remediations query warning:', fetchErr);
            setError(fetchErr.message || 'Audit feed restricted by security policy.');
          } else {
            setActivities(data || []);
          }
        }
      } catch (err) {
        if (!isCancelled) {
          setError(err.message || 'Failed to load audit activity feed.');
        }
      } finally {
        if (!isCancelled) setLoading(false);
      }
    }

    loadData();

    // Subscribe to real-time new remediations
    const unsubscribe = subscribeToRemediations(() => {
      loadData();
    });

    return () => {
      isCancelled = true;
      unsubscribe();
    };
  }, []);

  const getActivityIcon = (action) => {
    switch (action) {
      case 'resolve':
        return <CheckCircle className="w-4 h-4 text-good" strokeWidth={1.8} />;
      case 'acknowledge':
        return <CheckCircle className="w-4 h-4 text-info" strokeWidth={1.8} />;
      case 'force_resolve':
        return <ShieldCheck className="w-4 h-4 text-accent2" strokeWidth={1.8} />;
      case 'auto_attendance_break':
      case 'auto_attendance_shift_end':
        return <Clock className="w-4 h-4 text-warn" strokeWidth={1.8} />;
      case 'dismiss':
      case 'archive_conflict':
        return <AlertTriangle className="w-4 h-4 text-bad" strokeWidth={1.8} />;
      default:
        return <Activity className="w-4 h-4 text-accent" strokeWidth={1.8} />;
    }
  };

  return (
    <div className="card overflow-hidden">
      <div className="p-5 border-b border-line bg-surface2/30 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-full bg-accent/15 text-accent border border-accent/25">
            <Activity className="w-4 h-4" strokeWidth={1.8} />
          </div>
          <div>
            <h3 className="card-title !text-base">
              Recent Activity Feed
            </h3>
            <p className="card-sub">
              Live enterprise audit events &amp; policy remediations
            </p>
          </div>
        </div>
        <span className="chip text-[11px] font-medium text-good">
          <span className="status status-office">Live Sync</span>
        </span>
      </div>

      <div className="divide-y divide-dashed divide-line max-h-[380px] overflow-y-auto">
        {loading ? (
          <div className="p-8 text-center text-xs text-muted space-y-2">
            <RefreshCw className="w-5 h-5 text-accent animate-spin mx-auto" strokeWidth={1.8} />
            <p>Syncing live audit events...</p>
          </div>
        ) : error ? (
          <div className="p-6 text-center text-xs text-muted space-y-1">
            <p className="text-ink font-medium">Activity feed unavailable</p>
            <p className="text-[11px] text-muted">{error}</p>
          </div>
        ) : activities.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted space-y-1">
            <Monitor className="w-6 h-6 text-muted mx-auto mb-1" strokeWidth={1.8} />
            <p className="font-semibold text-ink">No recent remediation events</p>
            <p className="text-[11px] text-muted">
              System alert remediations and attendance sync transitions will appear here in real time.
            </p>
          </div>
        ) : (
          activities.map((act) => (
            <div
              key={act.id}
              className="p-4 flex items-start gap-3 hover:bg-surface-hover transition-colors"
            >
              <div className="p-2 rounded-full bg-surface2 border border-line shrink-0 mt-0.5">
                {getActivityIcon(act.action)}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-xs font-semibold text-ink truncate">
                    {act.employeeName}
                  </span>
                  <span className="text-[11px] text-muted font-data shrink-0">
                    {act.timestamp}
                  </span>
                </div>
                <p className="text-xs text-ink font-medium leading-snug">
                  {act.actionLabel}
                </p>
                <p className="text-[11px] text-muted mt-0.5 truncate" title={act.reason}>
                  {act.reason || `Status changed from ${act.previous_status} to ${act.new_status}`}
                </p>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="p-3 bg-surface2/30 border-t border-line text-center">
        <Link
          to="/alerts"
          className="text-xs font-medium text-accent hover:underline transition-colors inline-flex items-center gap-1 cursor-pointer"
        >
          <span>View complete activity audit log</span>
          <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.8} />
        </Link>
      </div>
    </div>
  );
}

export default ActivityFeed;
