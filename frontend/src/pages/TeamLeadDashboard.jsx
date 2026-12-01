import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  Clock,
  Activity,
  AlertTriangle,
  CheckCircle,
  ArrowRight,
  Bell
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { Button } from '../components/common/Button';
import { Modal } from '../components/common/Modal';
import { AttendanceOverview } from '../components/dashboard/AttendanceOverview';
import { ShiftControlCard } from '../components/attendance/ShiftControlCard';
import {
  getUserAlerts,
  acknowledgeAlert,
  resolveAlert,
  subscribeToSystemAlerts,
  ESCALATION_THRESHOLD_MINUTES
} from '../lib/alertsService';

export function TeamLeadDashboard() {
  const { user, profile } = useAuth();
  const department = profile?.department || 'Operations';

  const [alerts, setAlerts] = useState([]);
  const [loadingAlerts, setLoadingAlerts] = useState(true);
  const [actionMessage, setActionMessage] = useState(null);

  // Resolution Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [resolvingAlert, setResolvingAlert] = useState(null);
  const [resolveReason, setResolveReason] = useState('');
  const [modalError, setModalError] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!user?.id) return;
    let isCancelled = false;

    async function load() {
      try {
        const { data, error } = await getUserAlerts(user.id, {
          status: 'active_or_ack',
          level: 2,
          assignedOnly: true,
          limit: 10,
        });
        if (!isCancelled && !error && data) {
          setAlerts(data);
        }
      } catch (err) {
        console.warn('[TeamLeadDashboard] Error loading squad alerts:', err);
      } finally {
        if (!isCancelled) setLoadingAlerts(false);
      }
    }

    load();

    const unsubscribe = subscribeToSystemAlerts(() => {
      load();
    });

    return () => {
      isCancelled = true;
      unsubscribe();
    };
  }, [user]);

  const handleAcknowledge = async (alertId) => {
    setActionMessage(null);
    try {
      const { error } = await acknowledgeAlert(alertId, 'Acknowledged by Team Lead');
      if (error) {
        setActionMessage({ type: 'error', text: error.message || 'Failed to acknowledge alert.' });
      } else {
        setActionMessage({ type: 'success', text: 'Alert acknowledged successfully.' });
        if (user?.id) {
          const { data } = await getUserAlerts(user.id, { status: 'active_or_ack', level: 2, assignedOnly: true, limit: 10 });
          if (data) setAlerts(data);
        }
        setTimeout(() => setActionMessage(null), 4000);
      }
    } catch (err) {
      setActionMessage({ type: 'error', text: err.message || 'Execution error.' });
    }
  };

  const handleOpenResolve = (alert) => {
    setResolvingAlert(alert);
    setResolveReason('');
    setModalError(null);
    setModalOpen(true);
  };

  const handleResolveSubmit = async (e) => {
    e.preventDefault();
    if (!resolveReason || resolveReason.trim().length < 5) {
      setModalError('Resolution reason must be at least 5 characters long.');
      return;
    }

    setIsSubmitting(true);
    setModalError(null);

    try {
      const { error } = await resolveAlert(resolvingAlert.id, resolveReason.trim());
      if (error) {
        setModalError(error.message || 'Failed to resolve alert.');
      } else {
        setModalOpen(false);
        setActionMessage({ type: 'success', text: 'Alert resolved successfully.' });
        if (user?.id) {
          const { data } = await getUserAlerts(user.id, { status: 'active_or_ack', level: 2, assignedOnly: true, limit: 10 });
          if (data) setAlerts(data);
        }
        setTimeout(() => setActionMessage(null), 4000);
      }
    } catch (err) {
      setModalError(err.message || 'Resolution RPC call failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeAlertCount = alerts.filter((a) => a.status === 'active').length;

  return (
    <div className="space-y-6 text-ink">
      {/* Action Notification Message */}
      {actionMessage && (
        <div
          className={`p-3.5 rounded-tpl text-xs flex items-center justify-between gap-2 animate-in fade-in ${
            actionMessage.type === 'error'
              ? 'bg-bad/15 border border-bad/30 text-bad font-medium'
              : 'bg-good/15 border border-good/30 text-good font-medium'
          }`}
        >
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 shrink-0" strokeWidth={1.8} />
            <span>{actionMessage.text}</span>
          </div>
          <button
            onClick={() => setActionMessage(null)}
            className="text-muted hover:text-ink cursor-pointer text-base"
          >
            &times;
          </button>
        </div>
      )}

      {/* Shift Controls */}
      <ShiftControlCard />

      {/* Overview Grid Layout */}
      <div className="overview-grid">
        {/* Area 'hello': Hero Greeting Card */}
        <div className="card p-6 [grid-area:hello]">
          <div className="grid grid-cols-1 md:grid-cols-[1.3fr_1fr] gap-6 items-center">
            <div className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="chip text-accent font-semibold">{department} Squad</span>
                <span className="chip text-muted">Team Lead Portal</span>
                <span className="status status-office">Squad Active</span>
              </div>
              <h1 className="card-title !text-2xl lg:!text-3xl">
                Team Lead Command &bull; {department}
              </h1>
              <p className="card-sub !text-sm">
                Real-time squad availability, sprint shift progress, and departmental productivity indices.
              </p>
              <div className="pt-2 flex items-center gap-2 flex-wrap">
                <Link to="/alerts">
                  <Button variant="secondary" size="sm" icon={Bell}>
                    Alerts Hub {activeAlertCount > 0 && `(${activeAlertCount})`}
                  </Button>
                </Link>
                <Link to="/monitoring">
                  <Button variant="primary" size="sm" icon={Activity}>
                    Squad Live Feed
                  </Button>
                </Link>
                <Link to="/attendance">
                  <Button variant="secondary" size="sm" icon={Clock}>
                    My Attendance
                  </Button>
                </Link>
              </div>
            </div>

            <div className="p-4 rounded-tpl bg-surface2 border border-line space-y-3">
              <div className="flex items-center justify-between">
                <span className="eyebrow">Level 2 Threshold</span>
                <span className="chip !text-[10px] text-warn font-semibold">
                  {ESCALATION_THRESHOLD_MINUTES.level2}m Idle
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted">Pending Escalations:</span>
                <span className="font-data font-bold text-ink">{activeAlertCount} active</span>
              </div>
              <div className="flex items-center justify-between border-t border-line pt-2 text-xs">
                <span className="text-muted">Concurrency:</span>
                <span className="font-data text-good">83% Online</span>
              </div>
            </div>
          </div>
        </div>

        {/* Area 'kpis': 4 KPI Cards */}
        <div className="[grid-area:kpis] grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-[var(--gap)]">
          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
                <span>Squad Members</span>
              </span>
              <span className="chip !text-[10px]">{department}</span>
            </div>
            <p className="kpi-value">12</p>
            <p className="card-sub !text-[11px] mt-2">Assigned fleet size</p>
          </div>

          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-good" strokeWidth={1.8} />
                <span>Active Workstations</span>
              </span>
              <span className="chip !text-[10px] text-good">83%</span>
            </div>
            <p className="kpi-value text-good">10</p>
            <p className="card-sub !text-[11px] mt-2">Real-time concurrency</p>
          </div>

          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-warn" strokeWidth={1.8} />
                <span>On Break</span>
              </span>
              <span className="chip !text-[10px] text-warn">Paused</span>
            </div>
            <p className="kpi-value text-warn">2</p>
            <p className="card-sub !text-[11px] mt-2">Active lunch / rest</p>
          </div>

          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-accent2" strokeWidth={1.8} />
                <span>Squad Alerts</span>
              </span>
              <span className="chip !text-[10px] text-accent2">L2 Esc</span>
            </div>
            <p className="kpi-value text-accent2">
              {loadingAlerts ? '--' : alerts.length}
            </p>
            <p className="card-sub !text-[11px] mt-2">
              {activeAlertCount > 0 ? `${activeAlertCount} active L2 alerts` : 'All alerts resolved'}
            </p>
          </div>
        </div>

        {/* Area 'inbox': Squad Escalations & Alerts */}
        <div className="card p-6 [grid-area:inbox] space-y-6">
          <div className="flex items-center justify-between pb-3 border-b border-line">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-warn" strokeWidth={1.8} />
              <h2 className="card-title !text-base">
                Pending Squad Escalations (Level 2)
              </h2>
            </div>
            <Link to="/alerts" className="text-xs text-accent hover:underline flex items-center gap-1 font-semibold">
              <span>View All Alerts</span>
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.8} />
            </Link>
          </div>

          {alerts.length === 0 ? (
            <p className="text-xs text-muted py-8 text-center">
              {loadingAlerts ? 'Loading squad escalations...' : 'Zero pending squad alerts. All team members active.'}
            </p>
          ) : (
            <div className="space-y-3">
              {alerts.map((alert) => (
                <div
                  key={alert.id}
                  className="p-4 rounded-tpl bg-surface2 border border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-ink">{alert.subject_name}</span>
                      <span className="chip !text-[10px] text-warn font-semibold">
                        L2 ({ESCALATION_THRESHOLD_MINUTES.level2}m Idle)
                      </span>
                      <span className={`status ${alert.status === 'active' ? 'status-late' : 'status-remote'}`}>
                        {alert.status}
                      </span>
                    </div>
                    <p className="text-muted text-[11px]">
                      Department: {alert.subject_department} • Escalated {alert.time}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-center">
                    {alert.status === 'active' && (
                      <button
                        onClick={() => handleAcknowledge(alert.id)}
                        className="btn-secondary !text-xs !py-1 !px-3"
                      >
                        Acknowledge
                      </button>
                    )}
                    <button
                      onClick={() => handleOpenResolve(alert)}
                      className="btn-primary !text-xs !py-1 !px-3"
                    >
                      Resolve
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Area 'trend': Workstation Monitoring Quick Link */}
        <div className="card p-6 [grid-area:trend] space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-line">
            <Activity className="w-4 h-4 text-accent" strokeWidth={1.8} />
            <h3 className="card-title !text-sm">
              Live Fleet Stream
            </h3>
          </div>
          <p className="text-xs text-muted leading-relaxed">
            Monitor real-time application usage and focus telemetry for all members in {department}.
          </p>
          <Link to="/monitoring" className="block">
            <Button variant="primary" size="sm" className="w-full">
              Open Monitoring &rarr;
            </Button>
          </Link>
        </div>

        {/* Area 'comp': Department Guidelines */}
        <div className="card p-6 [grid-area:comp] space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-line">
            <Clock className="w-4 h-4 text-good" strokeWidth={1.8} />
            <h3 className="card-title !text-sm">
              Shift Policy
            </h3>
          </div>
          <div className="space-y-2 text-xs text-muted">
            <div className="p-3 rounded-tpl bg-surface2 border border-line space-y-1">
              <span className="font-semibold text-ink">9-Hour Shift Target</span>
              <p className="text-[11px] text-muted">Core working hours tracked continuously via attendance.</p>
            </div>
          </div>
        </div>
      </div>

      {/* Department-Scoped Live Attendance Overview */}
      <AttendanceOverview title={`${department} Attendance Overview`} />

      {/* Resolution Modal */}
      {modalOpen && (
        <Modal
          isOpen={modalOpen}
          onClose={() => setModalOpen(false)}
          title="Resolve Squad Alert"
          subtitle={`Subject: ${resolvingAlert?.subject_name} • Alert #${resolvingAlert?.alert_number || resolvingAlert?.id?.slice(0, 8)}`}
        >
          <form onSubmit={handleResolveSubmit} className="space-y-4">
            {modalError && (
              <div className="p-3 rounded-xl bg-bad/15 border border-bad/30 text-bad text-xs">
                {modalError}
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="resolve-reason-tl" className="block text-xs font-medium text-ink">
                Resolution Reason <span className="text-bad">*</span>
              </label>
              <textarea
                id="resolve-reason-tl"
                rows={3}
                value={resolveReason}
                onChange={(e) => setResolveReason(e.target.value)}
                placeholder="Explain the resolution reason (min 5 characters)..."
                className="w-full p-3 rounded-tpl bg-surface2 border border-line text-ink text-xs focus:outline-none focus:ring-2 focus:ring-accent"
                required
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setModalOpen(false)}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={isSubmitting}
              >
                {isSubmitting ? 'Resolving...' : 'Confirm Resolution'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

export default TeamLeadDashboard;
