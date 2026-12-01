import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  RefreshCw,
  Download,
  ShieldAlert,
  Bell,
  Monitor,
  Clock,
  Camera,
  ArrowRight
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { MetricsGrid } from '../components/dashboard/MetricsGrid';
import { EmployeeStatusTable } from '../components/dashboard/EmployeeStatusTable';
import { ActivityFeed } from '../components/dashboard/ActivityFeed';
import { AttendanceOverview } from '../components/dashboard/AttendanceOverview';
import { AttentionNeededCard } from '../components/dashboard/AttentionNeededCard';
import { Button } from '../components/common/Button';
import { ShiftControlCard } from '../components/attendance/ShiftControlCard';
import { getUserAlerts, subscribeToSystemAlerts } from '../lib/alertsService';

export function ManagerDashboard({ searchQuery = '' }) {
  const { user } = useAuth();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState('Just now');
  const [activeAlerts, setActiveAlerts] = useState([]);

  useEffect(() => {
    if (!user?.id) return;
    let isCancelled = false;

    async function load() {
      try {
        const { data } = await getUserAlerts(user.id, {
          status: 'active_or_ack',
          assignedOnly: true,
          limit: 10,
        });
        if (!isCancelled && data) {
          setActiveAlerts(data);
        }
      } catch (err) {
        console.warn('[ManagerDashboard] Error fetching manager alerts:', err);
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

  const handleRefresh = async () => {
    setIsRefreshing(true);
    if (user?.id) {
      try {
        const { data } = await getUserAlerts(user.id, {
          status: 'active_or_ack',
          assignedOnly: true,
          limit: 10,
        });
        if (data) {
          setActiveAlerts(data);
        }
      } catch {
        // Fallback
      }
    }
    setTimeout(() => {
      setIsRefreshing(false);
      setLastRefreshed(new Date().toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' IST');
    }, 600);
  };

  const actionableCount = activeAlerts.filter((a) => a.status === 'active').length;

  return (
    <div className="space-y-6 text-ink">
      {/* Fleet Escalation Notice Banner */}
      {activeAlerts.length > 0 && (
        <div className="card p-4 border-bad/30 bg-bad/10 text-bad flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-in fade-in">
          <div className="flex items-start gap-3.5">
            <div className="p-2.5 rounded-full bg-bad/20 text-bad border border-bad/30 shrink-0 mt-0.5">
              <ShieldAlert className="w-5 h-5 animate-pulse" strokeWidth={1.8} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="card-title !text-sm">Manager Escalation Notice</h3>
                <span className="chip !text-[10px] text-bad font-semibold">
                  {activeAlerts.length} Actionable Alert{activeAlerts.length > 1 ? 's' : ''} ({actionableCount} unacknowledged)
                </span>
              </div>
              <p className="card-sub !text-xs mt-1">
                Workforce workstations have exceeded idle breach thresholds (Level 2 Fallback or Level 3 Breach). Review and remediate on the alerts portal.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
            <Link to="/alerts">
              <Button variant="secondary" size="sm" icon={Bell}>
                Review &amp; Remediate ({activeAlerts.length})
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
                <span className="chip text-accent font-semibold">Enterprise Fleet</span>
                <span className="chip text-muted">Manager Portal</span>
                <span className="status status-office">Fleet Operational</span>
              </div>
              <h1 className="card-title !text-2xl lg:!text-3xl">
                Manager Fleet Overview
              </h1>
              <p className="card-sub !text-sm">
                Real-time workforce activity telemetry, active application tracking, and idle diagnostics across all managed enterprise nodes.
              </p>
              <div className="pt-2 flex items-center gap-2 flex-wrap">
                <Button
                  variant="primary"
                  size="sm"
                  icon={RefreshCw}
                  onClick={handleRefresh}
                  disabled={isRefreshing}
                >
                  {isRefreshing ? 'Syncing...' : 'Sync Fleet'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Download}
                  onClick={() => alert('Shift productivity report exported in CSV format.')}
                >
                  Export Shift CSV
                </Button>
                <Link to="/monitoring">
                  <Button variant="secondary" size="sm" icon={Monitor}>
                    Live Stream
                  </Button>
                </Link>
              </div>
            </div>

            <div className="p-4 rounded-tpl bg-surface2 border border-line space-y-3">
              <div className="flex items-center justify-between">
                <span className="eyebrow">Sync Cadence</span>
                <span className="font-data text-xs text-muted">Last: {lastRefreshed}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted">Workstation Status:</span>
                <span className="status status-office">100% Monitored</span>
              </div>
              <div className="flex items-center justify-between border-t border-line pt-2 text-xs">
                <span className="text-muted">Escalation State:</span>
                <span className="font-data text-ink">{actionableCount} unacknowledged</span>
              </div>
            </div>
          </div>
        </div>

        {/* Area 'kpis': 4 KPI Cards */}
        <div className="[grid-area:kpis]">
          <MetricsGrid activeAlertsCount={activeAlerts.length} />
        </div>

        {/* Area 'inbox': Employee Live Status Table */}
        <div className="[grid-area:inbox]">
          <EmployeeStatusTable searchQuery={searchQuery} />
        </div>

        {/* Area 'trend': Recent Activity Feed */}
        <div className="[grid-area:trend]">
          <ActivityFeed />
        </div>

        {/* Area 'comp': Quick Operations Links */}
        <div className="card p-6 [grid-area:comp] space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-line">
            <Monitor className="w-4 h-4 text-accent" strokeWidth={1.8} />
            <h3 className="card-title !text-sm">
              Operational Fleet Shortcuts
            </h3>
          </div>

          <div className="space-y-2.5">
            <Link to="/monitoring" className="block">
              <div className="list-row hover:bg-white/5 px-2 rounded-lg transition-colors cursor-pointer">
                <span className="text-xs font-semibold text-ink flex items-center gap-2">
                  <Monitor className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
                  Live Workstation Monitor
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-muted" strokeWidth={1.8} />
              </div>
            </Link>
            <Link to="/team-attendance" className="block">
              <div className="list-row hover:bg-white/5 px-2 rounded-lg transition-colors cursor-pointer">
                <span className="text-xs font-semibold text-ink flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-good" strokeWidth={1.8} />
                  Fleet Attendance Timesheet
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-muted" strokeWidth={1.8} />
              </div>
            </Link>
            <Link to="/screenshots" className="block">
              <div className="list-row hover:bg-white/5 px-2 rounded-lg transition-colors cursor-pointer">
                <span className="text-xs font-semibold text-ink flex items-center gap-2">
                  <Camera className="w-3.5 h-3.5 text-accent2" strokeWidth={1.8} />
                  Workstation Screen Audit
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-muted" strokeWidth={1.8} />
              </div>
            </Link>
          </div>
        </div>
      </div>

      {/* Live Departmental Attendance Overview */}
      <AttendanceOverview title="Live Attendance Overview by Department" />

      {/* Stale Active Shifts (>12h, Read-Only for Manager) */}
      <AttentionNeededCard />
    </div>
  );
}

export default ManagerDashboard;