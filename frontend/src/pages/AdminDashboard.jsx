import { Link } from 'react-router-dom';
import {
  ShieldCheck,
  Server,
  Settings,
  Database,
  ArrowRight,
  Radio,
  Lock
} from 'lucide-react';
import { Button } from '../components/common/Button';
import { AttendanceOverview } from '../components/dashboard/AttendanceOverview';
import { AttentionNeededCard } from '../components/dashboard/AttentionNeededCard';
import { ShiftControlCard } from '../components/attendance/ShiftControlCard';

export function AdminDashboard() {
  return (
    <div className="space-y-6 text-ink">
      {/* Shift Controls */}
      <ShiftControlCard />

      {/* Overview Grid Layout */}
      <div className="overview-grid">
        {/* Area 'hello': Hero Greeting Card */}
        <div className="card p-6 [grid-area:hello]">
          <div className="grid grid-cols-1 md:grid-cols-[1.3fr_1fr] gap-6 items-center">
            <div className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="chip text-accent font-semibold">Root Admin</span>
                <span className="chip text-muted">Tier-0 Clearance</span>
                <span className="status status-office">Gateway Online</span>
              </div>
              <h1 className="card-title !text-2xl lg:!text-3xl">
                System Administration &amp; Security Console
              </h1>
              <p className="card-sub !text-sm">
                Enterprise gateway orchestration, PostgreSQL Row-Level Security enforcement, and cryptographic telemetry audit trails.
              </p>
              <div className="pt-2 flex items-center gap-2 flex-wrap">
                <Link to="/settings">
                  <Button variant="primary" size="sm" icon={Settings}>
                    System Settings
                  </Button>
                </Link>
                <Link to="/supabase-test">
                  <Button variant="secondary" size="sm" icon={Database}>
                    Supabase Diagnostics
                  </Button>
                </Link>
                <Link to="/dashboard/manager">
                  <Button variant="secondary" size="sm" icon={Server}>
                    Fleet View
                  </Button>
                </Link>
              </div>
            </div>

            <div className="p-4 rounded-tpl bg-surface2 border border-line space-y-3">
              <div className="flex items-center justify-between">
                <span className="eyebrow">Gateway Port</span>
                <span className="chip !text-[10px] text-accent font-data font-semibold">PORT 8080</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted">Security Architecture:</span>
                <span className="status status-office">RLS Enforced</span>
              </div>
            </div>
          </div>
        </div>

        {/* Area 'kpis': 4 KPI Cards */}
        <div className="[grid-area:kpis] grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-[var(--gap)]">
          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
                <span>Gateway Status</span>
              </span>
              <span className="chip !text-[10px] text-good">Port 8080</span>
            </div>
            <p className="kpi-value text-good">Online</p>
            <p className="card-sub !text-[11px] mt-2">100% operational uptime</p>
          </div>

          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-good" strokeWidth={1.8} />
                <span>Row-Level Security</span>
              </span>
              <span className="chip !text-[10px] text-good">RLS Active</span>
            </div>
            <p className="kpi-value text-good">Enforced</p>
            <p className="card-sub !text-[11px] mt-2">Postgres Kernel Isolation</p>
          </div>

          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-accent2" strokeWidth={1.8} />
                <span>Client Sockets</span>
              </span>
              <span className="chip !text-[10px] text-accent2">Live</span>
            </div>
            <p className="kpi-value text-accent2">48</p>
            <p className="card-sub !text-[11px] mt-2">Telemetry connected nodes</p>
          </div>

          <div className="card kpi-tile">
            <div className="flex items-center justify-between text-xs text-muted mb-2">
              <span className="eyebrow flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
                <span>Security Clearance</span>
              </span>
              <span className="chip !text-[10px]">Root</span>
            </div>
            <p className="kpi-value">Tier-0</p>
            <p className="card-sub !text-[11px] mt-2">Full superuser governance</p>
          </div>
        </div>

        {/* Area 'inbox': Manager Fleet Console Direct View */}
        <div className="card p-6 [grid-area:inbox] space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-line">
            <div className="flex items-center gap-2">
              <Server className="w-4 h-4 text-accent" strokeWidth={1.8} />
              <h2 className="card-title !text-base">
                Operational Manager Fleet View
              </h2>
            </div>
            <Link to="/dashboard/manager" className="text-xs text-accent hover:underline flex items-center gap-1 font-semibold">
              <span>Open Fleet</span>
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.8} />
            </Link>
          </div>
          <p className="text-xs text-muted leading-relaxed">
            Directly inspect live employee screen thumbnails, workstation telemetry, and real-time idle diagnostics from the central manager fleet console.
          </p>
          <div className="pt-2">
            <Link to="/dashboard/manager">
              <Button variant="secondary" size="sm">
                Open Manager Fleet Console &rarr;
              </Button>
            </Link>
          </div>
        </div>

        {/* Area 'trend': Access Governance */}
        <div className="card p-6 [grid-area:trend] space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-line">
            <ShieldCheck className="w-4 h-4 text-good" strokeWidth={1.8} />
            <h3 className="card-title !text-sm">
              Security &amp; Audit Logs
            </h3>
          </div>
          <p className="text-xs text-muted leading-relaxed">
            Review security audit logs, employee enrollment records, and workstation telemetric escalation rules.
          </p>
          <Link to="/activity" className="block">
            <Button variant="secondary" size="sm" className="w-full">
              Audit Trails &rarr;
            </Button>
          </Link>
        </div>

        {/* Area 'comp': System Configuration & Diagnostics */}
        <div className="card p-6 [grid-area:comp] space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-line">
            <Settings className="w-4 h-4 text-accent" strokeWidth={1.8} />
            <h3 className="card-title !text-sm">
              Console Tools
            </h3>
          </div>
          <div className="space-y-2">
            <Link to="/settings" className="block">
              <Button variant="secondary" size="sm" className="w-full justify-between">
                <span>System Settings</span>
                <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.8} />
              </Button>
            </Link>
            <Link to="/supabase-test" className="block">
              <Button variant="secondary" size="sm" className="w-full justify-between">
                <span>Supabase Verification</span>
                <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.8} />
              </Button>
            </Link>
          </div>
        </div>
      </div>

      {/* Live Organization-Wide Attendance Overview */}
      <AttendanceOverview title="Enterprise Attendance Overview (IST)" />

      {/* Stale Active Shifts (>12h) */}
      <AttentionNeededCard />
    </div>
  );
}

export default AdminDashboard;
