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
  Globe,
  Building2,
  ClipboardCheck,
  TrendingUp,
  Camera,
  ShieldAlert,
  CalendarDays,
  Laptop,
  FileBarChart,
  Megaphone,
  ShieldCheck,
  FileText,
  PanelLeftClose,
  PanelLeftOpen,
  Crown,
  UserCog,
  HardDrive,
} from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { normalizeRole, getRoleDisplayName, isAdminOrSuperAdmin } from '../../lib/roleUtils';
import { buildSidebarNavItems } from '../../lib/rbacPolicy';
import { getUserAlerts, subscribeToSystemAlerts } from '../../lib/alertsService';
import {
  getPendingUserCount,
  subscribeToProfileChanges,
  USER_APPROVALS_UPDATED_EVENT,
} from '../../lib/userApprovalService';
import fallbackBrandAsset from '../../assets/technomold-logo-light.png';
import { formatDisplayName } from '../../lib/formatName';
import { UserAvatar } from '../AvatarUploader';
import { API_BASE_URL } from '../../services/apiClient';
import { BRANDING_UPDATED_EVENT, fetchPublicBranding, prepareLogoVariants } from '../../lib/brandingService';

export function Sidebar({ isOpen, onClose, isCollapsed = false, onToggleCollapse }) {
  const navigate = useNavigate();
  const { user, profile, signOut } = useAuth();
  const [activeAlertCount, setActiveAlertCount] = useState(0);
  const [pendingUserCount, setPendingUserCount] = useState(0);
  const [apiStatus, setApiStatus] = useState('checking'); // 'online' | 'offline' | 'checking'
  const [branding, setBranding] = useState({ organization_name: 'TIME DOCTOR Workspace', resolved_logo_url: null, has_custom_logo: false });
  const [logoVariants, setLogoVariants] = useState({ fullUrl: null, compactUrl: null, isDarkBackground: false });
  const [isDesktopShell] = useState(
    () =>
      typeof window !== 'undefined' &&
      Boolean(window?.desktopAPI || window?.idleAPI || window?.screenshotAPI)
  );

  useEffect(() => {
    let cancelled = false;
    async function applyBranding(brandObj) {
      if (cancelled || !brandObj) return;
      const rawSrc = brandObj.resolved_logo_url || fallbackBrandAsset;
      const variants = await prepareLogoVariants(rawSrc, { lightSurface: true });
      if (!cancelled) {
        setBranding(brandObj);
        setLogoVariants(variants);
      }
    }

    async function loadBranding(evt) {
      if (evt?.detail && typeof evt.detail === 'object') {
        await applyBranding(evt.detail);
        return;
      }
      const b = await fetchPublicBranding();
      await applyBranding(b);
    }

    loadBranding();
    window.addEventListener(BRANDING_UPDATED_EVENT, loadBranding);
    return () => {
      cancelled = true;
      window.removeEventListener(BRANDING_UPDATED_EVENT, loadBranding);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function checkApi() {
      try {
        const res = await fetch(`${API_BASE_URL}/health`);
        if (!cancelled) {
          setApiStatus(res.ok ? 'online' : 'offline');
        }
      } catch {
        if (!cancelled) setApiStatus('offline');
      }
    }

    const handleOffline = () => {
      if (!cancelled) setApiStatus('offline');
    };

    checkApi();
    window.addEventListener('online', checkApi);
    window.addEventListener('offline', handleOffline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', checkApi);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const userRole = normalizeRole(profile?.role);
  const isActiveAdmin =
    isAdminOrSuperAdmin(userRole) &&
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

  const ICON_MAP = {
    dashboard: LayoutDashboard,
    monitor: Monitor,
    clock: Clock,
    users: Users,
    activity: Activity,
    bell: Bell,
    settings: Settings,
    userCheck: UserCheck,
    calendarCheck: CalendarCheck,
    userPlus: UserPlus,
    globe: Globe,
    building2: Building2,
    clipboardCheck: ClipboardCheck,
    trendingUp: TrendingUp,
    camera: Camera,
    shieldAlert: ShieldAlert,
    calendarDays: CalendarDays,
    laptop: Laptop,
    fileBarChart: FileBarChart,
    megaphone: Megaphone,
    shieldCheck: ShieldCheck,
    fileText: FileText,
    crown: Crown,
    userCog: UserCog,
    hardDrive: HardDrive,
  };

  // Dynamic Navigation Items based on effective role + backend role_permissions
  const navItems = buildSidebarNavItems(
    profile || { role: user?.user_metadata?.role || userRole },
    { alertsBadge, pendingUsersBadge }
  ).map((item) => ({
    ...item,
    icon: ICON_MAP[item.iconKey] || LayoutDashboard,
  }));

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

  const effectiveCollapsed = Boolean(isCollapsed && !isOpen);
  const fullLogoSrc = logoVariants.fullUrl || fallbackBrandAsset;
  const compactLogoSrc = logoVariants.compactUrl || fullLogoSrc;
  const logoAlt = branding.organization_name
    ? `${branding.organization_name} Logo`
    : 'Company Logo';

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
        title={effectiveCollapsed ? item.label : undefined}
        className={({ isActive }) =>
          `flex items-center rounded-xl text-[14px] font-medium border transition-all duration-150 ${
            effectiveCollapsed
              ? 'justify-center px-0 py-2.5 mx-auto w-11 h-11 relative'
              : 'justify-between gap-3 px-3.5 py-2.5'
          } ${
            isActive
              ? 'bg-accent/10 text-accent border-accent/20 font-semibold shadow-xs'
              : 'text-muted border-transparent hover:text-ink hover:bg-surface-hover'
          }`
        }
      >
        <div className={`flex items-center min-w-0 ${effectiveCollapsed ? 'justify-center' : 'gap-3'}`}>
          <Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={1.85} />
          {!effectiveCollapsed && <span className="truncate">{item.label}</span>}
        </div>
        {!effectiveCollapsed && item.badge && (
          <span
            className={`text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
              item.badge === 'Live'
                ? 'bg-accent/12 text-accent border border-accent/25'
                : 'bg-accent2 text-white'
            }`}
          >
            {item.badge}
          </span>
        )}
        {effectiveCollapsed && item.badge && item.badge !== 'Live' && (
          <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-accent2 ring-2 ring-surface" />
        )}
      </NavLink>
    );
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-ink/35 backdrop-blur-xs lg:hidden"
          onClick={onClose}
        />
      )}

      {/* Sidebar Container */}
      <aside
        data-collapsed={effectiveCollapsed ? 'true' : 'false'}
        className={`fixed top-0 bottom-0 left-0 z-50 flex flex-col border-r border-line bg-[#FCF8F6] shadow-[1px_0_16px_rgba(15,33,61,0.04)] transition-all duration-300 ease-in-out lg:translate-x-0 ${
          effectiveCollapsed ? 'w-[var(--sidebar-w)] lg:w-[var(--sidebar-collapsed-w)]' : 'w-[var(--sidebar-w)]'
        } ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Full-width Branding Header (directly integrated onto soft cream sidebar without borders or boxes) */}
        <div
          className={`relative w-full shrink-0 flex items-center justify-center ${
            effectiveCollapsed ? 'h-[82px] px-2 pt-3 pb-1' : 'h-[86px] px-4 pt-3.5 pb-1.5'
          }`}
        >
          <div className="w-full h-full flex items-center justify-center overflow-hidden">
            {effectiveCollapsed ? (
              <img
                src={compactLogoSrc}
                alt={logoAlt}
                title={branding.organization_name || 'Company Workspace'}
                className="max-h-[46px] max-w-[46px] w-auto h-auto object-contain select-none"
                draggable={false}
              />
            ) : (
              <img
                src={fullLogoSrc}
                alt={logoAlt}
                className="max-h-[62px] max-w-full w-auto h-auto object-contain select-none"
                draggable={false}
              />
            )}
          </div>

          <button
            onClick={onClose}
            className="absolute right-2 top-2 p-1.5 text-muted hover:text-ink rounded-lg hover:bg-surface-hover lg:hidden cursor-pointer"
            aria-label="Close sidebar"
          >
            <X className="w-5 h-5" />
          </button>

          {typeof onToggleCollapse === 'function' && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="hidden lg:inline-flex items-center justify-center w-6 h-6 rounded-full bg-surface border border-line text-muted hover:text-ink hover:border-accent/50 absolute -right-3 -bottom-3 shadow-sm transition-colors cursor-pointer z-10"
              aria-label={effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {effectiveCollapsed ? <PanelLeftOpen className="w-3.5 h-3.5" /> : <PanelLeftClose className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        {/* Backend connectivity status */}
        {effectiveCollapsed ? (
          <div
            className="mx-auto mt-3 mb-1 w-10 h-8 rounded-full bg-surface2 border border-line flex items-center justify-center"
            title={`${apiStatus === 'online' ? 'API: Connected' : apiStatus === 'offline' ? 'API: Offline' : 'API: Checking'} (${isDesktopShell ? 'DESKTOP' : 'WEB'})`}
          >
            <Radio className={`w-3.5 h-3.5 ${apiStatus === 'online' ? 'text-good' : apiStatus === 'offline' ? 'text-bad' : 'text-muted'}`} />
          </div>
        ) : (
          <div className="mx-4 mt-3 mb-2 px-3 py-1.5 rounded-full bg-surface2 border border-line flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <Radio className={`w-3.5 h-3.5 ${apiStatus === 'online' ? 'text-good' : apiStatus === 'offline' ? 'text-bad' : 'text-muted'}`} />
              <span className="text-ink font-medium">
                {apiStatus === 'online' ? 'API: Connected' : apiStatus === 'offline' ? 'API: Offline' : 'API: Checking'}
              </span>
            </div>
            <span className="text-[11px] text-muted font-mono">
              {isDesktopShell ? 'DESKTOP' : 'WEB'}
            </span>
          </div>
        )}

        {/* Navigation */}
        <nav className={`flex-1 py-3 overflow-y-auto space-y-1 ${effectiveCollapsed ? 'px-2' : 'px-3'}`}>
          {!effectiveCollapsed && (
            <p className="px-3 pt-2 pb-1.5 text-[11px] font-bold tracking-[0.12em] text-muted uppercase">
              Main
            </p>
          )}
          {mainItems.map(renderItem)}

          {workItems.length > 0 && (
            <>
              {!effectiveCollapsed ? (
                <p className="px-3 pt-4 pb-1.5 text-[11px] font-bold tracking-[0.12em] text-muted uppercase">
                  Work
                </p>
              ) : (
                <div className="my-2 border-t border-line" />
              )}
              {workItems.map(renderItem)}
            </>
          )}
        </nav>

        {/* User card + Sign out */}
        <div className="p-3 border-t border-line space-y-2.5 bg-surface2/50">
          <div
            className={`flex items-center rounded-xl border border-line bg-surface min-w-0 select-none ${
              effectiveCollapsed ? 'justify-center p-1.5' : 'gap-3 p-2'
            }`}
            title={effectiveCollapsed ? `${displayName} (${displayRole})` : undefined}
          >
            <UserAvatar url={profile?.avatar_url} name={displayName} size={36} className="shrink-0" />
            {!effectiveCollapsed && (
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink truncate">{displayName}</p>
                <p className="text-xs text-muted truncate">{displayRole}</p>
              </div>
            )}
          </div>

          <button
            onClick={handleLogout}
            title={effectiveCollapsed ? 'Sign out' : undefined}
            aria-label="Sign out"
            className="w-full flex items-center justify-center gap-2 py-2 rounded-xl border border-line bg-surface text-muted hover:text-bad hover:border-bad/30 hover:bg-bad/5 text-xs font-medium transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!effectiveCollapsed && <span>Sign out</span>}
          </button>
        </div>
      </aside>
    </>
  );
}