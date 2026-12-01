import { useState, useEffect } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Monitor,
  Clock,
  Users,
  Activity,
  Bell,
  Settings,
  LogOut,
  Radio,
  X,
  UserCheck,
  CalendarCheck,
  UserPlus,
  Globe
} from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { ROLES, normalizeRole, getRoleDisplayName } from '../../lib/roleUtils';
import { getUserAlerts, subscribeToSystemAlerts } from '../../lib/alertsService';
import {
  getPendingUserCount,
  subscribeToProfileChanges,
  USER_APPROVALS_UPDATED_EVENT,
} from '../../lib/userApprovalService';
import logo from '../../assets/technomold-logo.png';
import { formatDisplayName } from '../../lib/formatName';
import { UserAvatar } from '../AvatarUploader';

export function Sidebar({ isOpen, onClose }) {
  const navigate = useNavigate();
  const { user, profile, signOut } = useAuth();
  const [activeAlertCount, setActiveAlertCount] = useState(0);
  const [pendingUserCount, setPendingUserCount] = useState(0);

  const userRole = normalizeRole(profile?.role);
  const isActiveAdmin =
  userRole === ROLES.ADMIN &&
  (profile?.account_status === 'approved' ||
    profile?.account_status === 'active');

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
          setActiveAlertCount(data.length);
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

    async function refreshPendingCount() {
      const { count, error } = await getPendingUserCount();
      if (!isCancelled && !error) {
        setPendingUserCount(count);
      }
    }

    refreshPendingCount();

    const unsubscribeProfiles = subscribeToProfileChanges(() => {
      refreshPendingCount();
    });

    const handleApprovalEvent = () => {
      refreshPendingCount();
    };
    window.addEventListener(USER_APPROVALS_UPDATED_EVENT, handleApprovalEvent);

    return () => {
      isCancelled = true;
      unsubscribeProfiles();
      window.removeEventListener(USER_APPROVALS_UPDATED_EVENT, handleApprovalEvent);
    };
  }, [isActiveAdmin]);

  const alertsBadge = activeAlertCount > 0 ? String(activeAlertCount) : undefined;
  const effectivePendingCount = isActiveAdmin ? pendingUserCount : 0;
  const pendingUsersBadge = effectivePendingCount > 0 ? String(effectivePendingCount) : undefined;

  // Dynamic Navigation Items based on the authenticated user's actual role from Supabase profiles
  const navItems = (() => {
    switch (userRole) {
      case ROLES.EMPLOYEE:
        return [
          { label: 'Employee Dashboard', path: '/dashboard/employee', icon: LayoutDashboard },
          { label: 'Attendance', path: '/attendance', icon: Clock },
          { label: 'App & Web Usage', path: '/app-usage', icon: Globe },
          { label: 'My Alerts', path: '/alerts', icon: Bell, badge: alertsBadge },
          { label: 'My Profile', path: '/profile', icon: UserCheck },
        ];

      case ROLES.TEAM_LEAD:
        return [
          { label: 'Team Lead Dashboard', path: '/dashboard/team-lead', icon: LayoutDashboard },
          { label: 'Live Monitoring', path: '/monitoring', icon: Monitor, badge: 'Live' },
          { label: 'Attendance', path: '/attendance', icon: Clock },
          { label: 'Team Attendance', path: '/team-attendance', icon: CalendarCheck },
          { label: 'Employee Status', path: '/employees', icon: Users },
          { label: 'App & Web Usage', path: '/app-usage', icon: Globe },
          { label: 'Squad Alerts', path: '/alerts', icon: Bell, badge: alertsBadge },
          { label: 'My Profile', path: '/profile', icon: UserCheck },
        ];

      case ROLES.HR:
        return [
          { label: 'HR Dashboard', path: '/dashboard/hr', icon: LayoutDashboard },
          { label: 'Employee Status', path: '/employees', icon: Users },
          { label: 'Attendance', path: '/attendance', icon: Clock },
          { label: 'Team Attendance', path: '/team-attendance', icon: CalendarCheck },
          { label: 'App & Web Usage', path: '/app-usage', icon: Globe },
          { label: 'Activity Logs', path: '/activity', icon: Activity },
          { label: 'Policy Alerts', path: '/alerts', icon: Bell, badge: alertsBadge },
          { label: 'My Profile', path: '/profile', icon: UserCheck },
        ];

      case ROLES.ADMIN:
        return [
          { label: 'Admin Dashboard', path: '/dashboard/admin', icon: LayoutDashboard },
          { label: 'User Approvals', path: '/admin/users', icon: UserPlus, badge: pendingUsersBadge },
          { label: 'Manager Fleet View', path: '/dashboard/manager', icon: LayoutDashboard },
          { label: 'Live Monitoring', path: '/monitoring', icon: Monitor, badge: 'Live' },
          { label: 'Attendance', path: '/attendance', icon: Clock },
          { label: 'Team Attendance', path: '/team-attendance', icon: CalendarCheck },
          { label: 'Employee Status', path: '/employees', icon: Users },
          { label: 'App & Web Usage', path: '/app-usage', icon: Globe },
          { label: 'Activity Logs', path: '/activity', icon: Activity },
          { label: 'Alerts & Reports', path: '/alerts', icon: Bell, badge: alertsBadge },
          { label: 'My Profile', path: '/profile', icon: UserCheck },
          { label: 'System Settings', path: '/settings', icon: Settings },
        ];

      case ROLES.MANAGER:
      default:
        return [
          { label: 'Manager Dashboard', path: '/dashboard/manager', icon: LayoutDashboard },
          { label: 'Live Monitoring', path: '/monitoring', icon: Monitor, badge: 'Live' },
          { label: 'Attendance', path: '/attendance', icon: Clock },
          { label: 'Team Attendance', path: '/team-attendance', icon: CalendarCheck },
          { label: 'Employee Status', path: '/employees', icon: Users },
          { label: 'App & Web Usage', path: '/app-usage', icon: Globe },
          { label: 'Activity Logs', path: '/activity', icon: Activity },
          { label: 'Alerts & Reports', path: '/alerts', icon: Bell, badge: alertsBadge },
          { label: 'My Profile', path: '/profile', icon: UserCheck },
          { label: 'System Settings', path: '/settings', icon: Settings },
        ];
    }
  })();

  const handleLogout = async () => {
    try {
      await signOut();
    } finally {
      navigate('/login');
    }
  };

  // Derive dynamic user display details
  const displayName = formatDisplayName(
    profile?.full_name ||
    user?.user_metadata?.full_name ||
    user?.email?.split('@')[0] ||
    'Authorized User'
  );

  const displayRole = getRoleDisplayName(profile?.role || user?.user_metadata?.role);

  // Split nav into "Main" (first item) and "Work" (rest)
  const mainItems = navItems.slice(0, 1);
  const workItems = navItems.slice(1);

  const renderItem = (item) => {
    const Icon = item.icon;
    return (
      <NavLink
        key={item.path + item.label}
        to={item.path}
        onClick={onClose}
        className={({ isActive }) =>
          `flex items-center justify-between gap-3 px-[1.1rem] py-[0.72rem] rounded-full text-[0.92rem] font-medium border transition-all duration-150 ${
            isActive
              ? 'bg-surface2 text-ink border-line shadow-sm'
              : 'text-muted border-transparent hover:text-ink hover:bg-surface2/50'
          }`
        }
      >
        <div className="flex items-center gap-3 min-w-0">
          <Icon className="w-[1.15rem] h-[1.15rem] shrink-0" />
          <span className="truncate">{item.label}</span>
        </div>
        {item.badge && (
          <span
            className={`text-[0.68rem] font-bold px-2 py-0.5 rounded-full ${
              item.badge === 'Live'
                ? 'bg-accent/20 text-accent border border-accent/30'
                : 'bg-accent2 text-white'
            }`}
          >
            {item.badge}
          </span>
        )}
      </NavLink>
    );
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden"
          onClick={onClose}
        />
      )}

      {/* Sidebar Container */}
      <aside
        className={`fixed top-0 bottom-0 left-0 z-50 flex flex-col w-[var(--sidebar-w)] border-r border-line bg-surface/85 backdrop-blur-xl transition-transform duration-300 ease-in-out lg:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand (Technomold logo, dark box blended into sidebar) */}
        <div className="flex items-center justify-between px-5 pt-6 pb-4">
          <img
            src={logo}
            alt="Technomold IT Solutions Pvt Ltd"
            className="h-[3.4rem] w-auto object-contain select-none [mix-blend-mode:lighten]"
            draggable={false}
          />
          <button
            onClick={onClose}
            className="p-1.5 text-muted hover:text-ink rounded-lg hover:bg-surface2 lg:hidden"
            aria-label="Close sidebar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Gateway status */}
        <div className="mx-4 mb-2 px-3 py-1.5 rounded-full bg-surface2/60 border border-line flex items-center justify-between text-xs">
          <div className="flex items-center gap-2">
            <Radio className="w-3.5 h-3.5 text-accent animate-pulse" />
            <span className="text-ink font-medium">Gateway: Active</span>
          </div>
          <span className="text-[0.65rem] text-muted font-mono">PORT 8080</span>
        </div>

        {/* Navigation */}
        <nav className="flex-1 px-3 py-3 overflow-y-auto space-y-1">
          <p className="px-3 pt-3 pb-2 text-[0.68rem] font-bold tracking-[0.15em] text-muted uppercase">
            Main
          </p>
          {mainItems.map(renderItem)}

          {workItems.length > 0 && (
            <>
              <p className="px-3 pt-5 pb-2 text-[0.68rem] font-bold tracking-[0.15em] text-muted uppercase">
                Work
              </p>
              {workItems.map(renderItem)}
            </>
          )}
        </nav>

        {/* User card + Sign out */}
        <div className="p-3 border-t border-line space-y-2.5">
          <div className="flex items-center gap-3 p-2 rounded-full border border-line bg-surface2/40 min-w-0 select-none">
            <UserAvatar url={profile?.avatar_url} name={displayName} size={36} className="shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink truncate">{displayName}</p>
              <p className="text-xs text-muted truncate">{displayRole}</p>
            </div>
          </div>

          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 py-2 rounded-full border border-line text-muted hover:text-bad hover:border-bad/40 hover:bg-bad/10 text-xs font-medium transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </aside>
    </>
  );
}