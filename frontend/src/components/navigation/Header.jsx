import { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Menu,
  Search,
  Bell,
  Clock
} from 'lucide-react';
import { NotificationsDrawer } from './NotificationsDrawer';
import { ShiftControlPill } from '../attendance/ShiftControlPill';
import { useAuth } from '../../context/useAuth';
import { ROLES, normalizeRole, getRoleDisplayName } from '../../lib/roleUtils';
import { getUserAlerts, subscribeToSystemAlerts } from '../../lib/alertsService';
import {
  listUsersForApproval,
  subscribeToProfileChanges,
  USER_APPROVALS_UPDATED_EVENT,
} from '../../lib/userApprovalService';
import { formatDisplayName } from '../../lib/formatName';
import { UserAvatar } from '../AvatarUploader';

export function Header({ onMenuClick, onSearchChange, searchValue = '' }) {
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [currentTime, setCurrentTime] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [pendingUsers, setPendingUsers] = useState([]);
  const { user, profile } = useAuth();
  const location = useLocation();
  const isActiveAdmin =
  normalizeRole(profile?.role) === ROLES.ADMIN &&
  (profile?.account_status === 'approved' ||
    profile?.account_status === 'active');

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setCurrentTime(
        now.toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
          timeZone: 'Asia/Kolkata',
        })
      );
    };
    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    let isCancelled = false;

    async function refresh() {
      try {
        const { data } = await getUserAlerts(user.id, {
          status: 'active',
          assignedOnly: true,
          limit: 50,
        });
        if (!isCancelled && data) {
          setUnreadCount(data.length);
        }
      } catch {
        // Non-blocking fallback
      }
    }

    refresh();

    const unsubscribe = subscribeToSystemAlerts(() => {
      refresh();
    });

    return () => {
      isCancelled = true;
      unsubscribe();
    };
  }, [user]);

  useEffect(() => {
    if (!isActiveAdmin) {
      return;
    }
    let isCancelled = false;

    async function refreshPendingUsers() {
      const { data, error } = await listUsersForApproval();
      if (!isCancelled && !error) {
        setPendingUsers(
          (data || []).filter((u) => u.account_status === 'pending')
        );
      }
    }

    refreshPendingUsers();

    const unsubscribeProfiles = subscribeToProfileChanges(() => {
      refreshPendingUsers();
    });

    const handleApprovalEvent = () => {
      refreshPendingUsers();
    };
    window.addEventListener(USER_APPROVALS_UPDATED_EVENT, handleApprovalEvent);

    return () => {
      isCancelled = true;
      unsubscribeProfiles();
      window.removeEventListener(USER_APPROVALS_UPDATED_EVENT, handleApprovalEvent);
    };
  }, [isActiveAdmin]);

  const effectivePendingUsers = isActiveAdmin ? pendingUsers : [];
  const totalBellCount = unreadCount + effectivePendingUsers.length;

  // Dynamic user details from auth context ("hr" -> "HR")
  const displayName = formatDisplayName(
    profile?.full_name ||
    user?.user_metadata?.full_name ||
    user?.email?.split('@')[0] ||
    'Authorized User'
  );

  const displayRole = `${getRoleDisplayName(profile?.role || user?.user_metadata?.role)}`;

  // Dynamic route heading
  const getRouteTitle = (path) => {
    if (path.startsWith('/dashboard/employee')) return 'Employee Portal';
    if (path.startsWith('/dashboard/team-lead')) return 'Team Lead Portal';
    if (path.startsWith('/dashboard/hr')) return 'HRM Portal';
    if (path.startsWith('/dashboard/manager')) return 'Manager Portal';
    if (path.startsWith('/dashboard/admin')) return 'Admin Portal';
    if (path.startsWith('/admin/users')) return 'User Approvals';
    if (path.startsWith('/dashboard')) return 'Overview Portal';
    if (path.startsWith('/monitoring')) return 'Live Monitoring';
    if (path.startsWith('/attendance')) return 'Attendance & Shifts';
    if (path.startsWith('/team-attendance')) return 'Team Attendance Reports';
    if (path.startsWith('/employees')) return 'Employee Status';
    if (path.startsWith('/app-usage')) return 'App & Web Usage';
    if (path.startsWith('/activity')) return 'Activity Logs';
    if (path.startsWith('/alerts')) return 'Alerts & Reports';
    if (path.startsWith('/screenshots')) return 'Workstation Screenshots';
    if (path.startsWith('/settings')) return 'System Settings';
    if (path.startsWith('/profile')) return 'Employee Profile';
    if (path.startsWith('/supabase-test')) return 'Diagnostics Console';
    return 'Workforce Telemetry';
  };

  const pageTitle = getRouteTitle(location.pathname);

  return (
    <>
      <header className="sticky top-0 z-30 flex items-center justify-between h-20 px-[max(16px,env(safe-area-inset-left))] pr-[max(16px,env(safe-area-inset-right))] bg-surface/80 backdrop-blur-md border-b border-line">
        {/* Left: Mobile hamburger & Page Title */}
        <div className="flex items-center gap-3 sm:gap-6 min-w-0">
          <button
            onClick={onMenuClick}
            className="btn-secondary !p-2 !rounded-full lg:hidden"
            aria-label="Open sidebar"
          >
            <Menu className="w-5 h-5 text-ink" strokeWidth={1.8} />
          </button>

          <div className="min-w-0">
            <h1 className="font-display text-lg sm:text-2xl font-bold text-ink tracking-tight truncate">
              {pageTitle}
            </h1>
          </div>
        </div>

        {/* Center: Search Bar */}
        <div className="hidden lg:flex items-center flex-1 w-full mx-6">
          <div className="relative w-full">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" strokeWidth={1.8} />
            <input
              type="text"
              placeholder="Search workstation, employee, department..."
              value={searchValue}
              onChange={(e) => onSearchChange && onSearchChange(e.target.value)}
              className="w-full pl-9 pr-4 py-1.5 bg-surface2 border border-line rounded-full text-xs text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent transition-all"
            />
          </div>
        </div>

        {/* Right: Shift Control Pill, Clock, Notifications & User */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {/* Live Shift Control Pill */}
          <ShiftControlPill />

          {/* Live Sync Clock */}
          <div className="chip">
            <Clock className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.8} />
            <span className="font-mono tabular-nums text-ink font-semibold">
              {currentTime || '08:30:00 AM'}
            </span>
            <span className="status status-office text-[10px]">LIVE</span>
          </div>

          {/* Notifications Button */}
          <div className="relative">
            <button
              onClick={() => setIsNotifOpen(!isNotifOpen)}
              className="btn-secondary !p-2 !rounded-full relative"
              aria-label="View notifications"
            >
              <Bell className="w-4 h-4 text-ink" strokeWidth={1.8} />
              {totalBellCount > 0 && (
                <span className="absolute -top-1 -right-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-accent2 text-white border border-bg shadow-sm">
                  {totalBellCount}
                </span>
              )}
            </button>
          </div>

          {/* User Badge / Avatar -> Links to Employee Profile */}
          <Link
            to="/profile"
            className="flex items-center gap-2.5 pl-2 sm:border-l sm:border-line group"
            title="View Employee Profile"
            aria-label={`View Employee Profile for ${displayName}`}
          >
            <div className="hidden xl:block text-right">
              <p className="text-xs font-semibold text-ink group-hover:text-accent transition-colors leading-tight">
                {displayName}
              </p>
              <p className="text-[10px] text-muted font-medium leading-tight">
                {displayRole}
              </p>
            </div>
            <div className="relative">
              <UserAvatar url={profile?.avatar_url} name={displayName} size={36} />
              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-good ring-2 ring-bg"></span>
            </div>
          </Link>
        </div>
      </header>

      {/* Notifications Drawer */}
      <NotificationsDrawer
        isOpen={isNotifOpen}
        onClose={() => setIsNotifOpen(false)}
        onCountChange={setUnreadCount}
        pendingUsers={effectivePendingUsers}
      />
    </>
  );
}

export default Header;