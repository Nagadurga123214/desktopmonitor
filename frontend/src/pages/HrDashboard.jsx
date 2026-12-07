import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  Clock,
  ShieldAlert,
  Bell,
  Camera,
  ArrowRight
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { Button } from '../components/common/Button';
import { AttendanceOverview } from '../components/dashboard/AttendanceOverview';
import { AttentionNeededCard } from '../components/dashboard/AttentionNeededCard';
import { RecheckinRequestsCard } from '../components/dashboard/RecheckinRequestsCard';
import { ShiftControlCard } from '../components/attendance/ShiftControlCard';
import { getUserAlerts, subscribeToSystemAlerts, ESCALATION_THRESHOLD_MINUTES } from '../lib/alertsService';
import { getAttendanceOverview, subscribeToAttendance } from '../lib/attendanceService';

export function HrDashboard() {
  const { user } = useAuth();
  const [hrAlerts, setHrAlerts] = useState([]);
  const [fleetStats, setFleetStats] = useState({ total: null, rate: null });

  useEffect(() => {
    if (!user?.id) return;
    let isCancelled = false;

    async function load() {
      try {
        const { data } = await getUserAlerts(user.id, {
          channel: 'hr',
          level: 3,
          status: 'active_or_ack',
          assignedOnly: false,
          limit: 10,
        });
        if (!isCancelled && data) {
          setHrAlerts(data);
        }
      } catch (err) {
        console.warn('[HrDashboard] Error fetching HR alerts:', err);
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

  useEffect(() => {
    let isCancelled = false;

    async function loadOverviewSummary() {
      try {
        const { data, error } = await getAttendanceOverview();
        if (isCancelled || error || !data) return;
        const total = data.reduce((sum, d) => sum + (d.total_headcount || 0), 0);
        const checkedIn = data.reduce(
          (sum, d) => sum + (d.working || 0) + (d.on_break || 0) + (d.completed || 0),
          0
        );
        const rate = total > 0 ? ((checkedIn / total) * 100).toFixed(1) : '0.0';
        setFleetStats({ total, rate });
      } catch {
        // Handled in AttendanceOverview error state
      }
    }

    loadOverviewSummary();
    const unsubscribe = subscribeToAttendance(() => {
      loadOverviewSummary();
    });

    return () => {
      isCancelled = true;
      unsubscribe();
    };
  }, []);

  const activeCount = hrAlerts.filter((a) => a.status === 'active').length;

  return (
    <div className="space-y-6 text-ink">
      {/* HR Policy Breach Compliance Alert Banner */}
      {hrAlerts.length > 0 && (
        <div className="card p-4 border-bad/30 bg-bad/10 text-bad flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-in fade-in">
          <div className="flex items-start gap-3.5">
            <div className="p-2.5 rounded-full bg-bad/20 text-bad border border-bad/30 shrink-0 mt-0.5">
              <ShieldAlert className="w-5 h-5 animate-pulse" strokeWidth={1.8} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="card-title !text-sm">HR Policy Compliance Breach Notice</h3>
                <span className="chip !text-[10px] text-bad font-semibold">
                  {hrAlerts.length} Level 3 Incident{hrAlerts.length > 1 ? 's' : ''} ({activeCount} active)
                </span>
              </div>
              <p className="card-sub !text-xs mt-1">
                Continuous inactivity exceeding {ESCALATION_THRESHOLD_MINUTES.level3} minutes has been logged for enterprise personnel. Formal HR attendance remediation required.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
            <Link to="/alerts">
              <Button variant="secondary" size="sm" icon={ArrowRight}>
                Review &amp; Resolve ({hrAlerts.length})
              </Button>
            </Link>
          </div>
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
                <span className="chip text-accent font-semibold">HR Operations</span>
                <span className="chip text-muted">People &amp; Culture</span>
                <span className="status status-office">Fleet Active</span>
              </div>
              <h1 className="page-heading">
                HR Dashboard
              </h1>
              <p className="card-sub !text-sm">
                Workforce headcount, attendance compliance tracking, shift regularizations, and employee records in Indian Standard Time (IST).
              </p>
              <div className="pt-2 flex items-center gap-2 flex-wrap">
                <Link to="/employees">
                  <Button variant="primary" size="sm" icon={Users}>
                    Employee Directory
                  </Button>
                </Link>
                <Link to="/team-attendance">
                  <Button variant="secondary" size="sm" icon={Clock}>
                    Attendance Logs
                  </Button>
                </Link>
                <Link to="/screenshots">
                  <Button variant="secondary" size="sm" icon={Camera}>
                    Screenshots
                  </Button>
                </Link>
                <Link to="/alerts">
                  <Button variant="secondary" size="sm" icon={Bell}>
                    Alerts {activeCount > 0 && `(${activeCount})`}
                  </Button>
                </Link>
              </div>
            </div>

            <div className="p-4 rounded-tpl bg-surface2 border border-line space-y-3">
              <div className="flex items-center justify-between">
                <span className="eyebrow">Enterprise Fleet</span>
                <span className="chip !text-[10px] text-accent font-semibold">
                  {fleetStats.total != null ? `${fleetStats.total} Monitored` : 'Syncing...'}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted">Attendance Rate:</span>
                <span className="font-data font-bold text-good">
                  {fleetStats.rate != null ? `${fleetStats.rate}% Today` : '--'}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-line pt-2 text-xs">
                <span className="text-muted">Level 3 Alerts:</span>
                <span className="font-data text-ink">{activeCount} active</span>
              </div>
            </div>
          </div>
        </div>

        {/* Area 'kpis': Live Attendance KPI Cards */}
        <div className="[grid-area:kpis]">
          <AttendanceOverview showDepartments={false} />
        </div>

        {/* Area 'inbox': Departmental Headcount & Attendance Status */}
        <div className="[grid-area:inbox]">
          <AttendanceOverview showKpis={false} />
        </div>

        {/* Area 'trend': Compliance Policies */}
        <div className="card p-6 [grid-area:trend] space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-line">
            <ShieldAlert className="w-4 h-4 text-bad" strokeWidth={1.8} />
            <h3 className="card-title !text-sm">
              Escalation Rules
            </h3>
          </div>
          <div className="space-y-2 text-xs text-muted leading-relaxed">
            <div className="p-3 rounded-tpl bg-surface2 border border-line space-y-1">
              <span className="font-semibold text-ink">L3 HR Escalation ({ESCALATION_THRESHOLD_MINUTES.level3}m)</span>
              <p className="text-[11px] text-muted">
                Requires mandatory written remediation reason before alert closure.
              </p>
            </div>
          </div>
        </div>

        {/* Area 'comp': Quick Navigation */}
        <div className="card p-6 [grid-area:comp] space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-line">
            <Users className="w-4 h-4 text-accent" strokeWidth={1.8} />
            <h3 className="card-title !text-sm">
              Direct Access
            </h3>
          </div>
          <div className="space-y-2">
            <Link to="/team-attendance" className="block">
              <Button variant="secondary" size="sm" className="w-full justify-between">
                <span>All Shift Records</span>
                <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.8} />
              </Button>
            </Link>
            <Link to="/screenshots" className="block">
              <Button variant="secondary" size="sm" className="w-full justify-between">
                <span>Workstation Screen Audit</span>
                <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.8} />
              </Button>
            </Link>
          </div>
        </div>
      </div>

      {/* Same-Day Re-Check-In Approval Queue */}
      <RecheckinRequestsCard />

      {/* Stale Active Shifts (>12h) */}
      <AttentionNeededCard />
    </div>
  );
}

export default HrDashboard;