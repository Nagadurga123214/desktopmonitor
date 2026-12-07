import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Menu,
  Search,
  Bell,
  Clock,
  X,
  Loader2,
  AlertCircle,
  Users,
  Building2,
  CalendarCheck,
  ClipboardCheck,
  UserCheck,
  Camera,
  Activity,
  Globe,
  CornerDownLeft,
} from 'lucide-react';
import { NotificationsDrawer } from './NotificationsDrawer';
import { ShiftControlPill } from '../attendance/ShiftControlPill';
import { useAuth } from '../../context/useAuth';
import { getRoleDisplayName, isAdminOrSuperAdmin } from '../../lib/roleUtils';
import { getUserAlerts, subscribeToSystemAlerts } from '../../lib/alertsService';
import {
  listUsersForApproval,
  subscribeToProfileChanges,
  USER_APPROVALS_UPDATED_EVENT,
} from '../../lib/userApprovalService';
import { formatDisplayName } from '../../lib/formatName';
import { UserAvatar } from '../AvatarUploader';
import {
  executeGlobalSearch,
  getNextSearchIndex,
  getRouteTitle,
} from '../../lib/globalSearchService';

const CATEGORY_ICONS = {
  employees: Users,
  departments: Building2,
  attendance: CalendarCheck,
  timesheets: ClipboardCheck,
  approvals: UserCheck,
  screenshots: Camera,
  activities: Activity,
  usage: Globe,
};

export function Header({ onMenuClick, onSearchChange, searchValue }) {
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [currentTime, setCurrentTime] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [pendingUsers, setPendingUsers] = useState([]);

  // Global search state (strictly decoupled from pageTitle)
  const [internalQuery, setInternalQuery] = useState('');
  const isControlled = typeof searchValue === 'string' && typeof onSearchChange === 'function';
  const query = isControlled ? searchValue : internalQuery;

  const [openForPath, setOpenForPath] = useState(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchData, setSearchData] = useState({ total: 0, has_more: false, categories: [], results: [] });
  const [resultLimit, setResultLimit] = useState(5);
  const [activeIndex, setActiveIndex] = useState(-1);

  const searchContainerRef = useRef(null);
  const searchInputRef = useRef(null);
  const abortControllerRef = useRef(null);

  const { user, profile } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const currentPathKey = `${location.pathname}${location.search}`;
  const isSearchOpen = openForPath === currentPathKey;

  const isActiveAdmin =
    isAdminOrSuperAdmin(profile?.role) &&
    (profile?.account_status === 'approved' || profile?.account_status === 'active');

  const updateQuery = useCallback(
    (nextValue) => {
      if (typeof onSearchChange === 'function') {
        onSearchChange(nextValue);
      }
      if (!isControlled) {
        setInternalQuery(nextValue);
      }
    },
    [isControlled, onSearchChange]
  );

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
        setPendingUsers((data || []).filter((u) => u.account_status === 'pending'));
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

  // Close search dropdown when clicking outside
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    function handlePointerDown(event) {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target)) {
        setOpenForPath(null);
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  const runSearch = useCallback(
    async (rawTerm, limitOverride = 5) => {
      const trimmed = String(rawTerm || '').trim();
      if (!trimmed) {
        setSearchLoading(false);
        setSearchError('');
        setSearchData({ total: 0, has_more: false, categories: [], results: [] });
        setActiveIndex(-1);
        return;
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setSearchLoading(true);
      setSearchError('');

      try {
        const res = await executeGlobalSearch(trimmed, {
          limit: limitOverride,
          offset: 0,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setSearchData({
            total: res?.total || 0,
            has_more: Boolean(res?.has_more),
            categories: Array.isArray(res?.categories) ? res.categories : [],
            results: Array.isArray(res?.results) ? res.results : [],
          });
          setActiveIndex(res?.results?.length > 0 ? 0 : -1);
          setSearchLoading(false);
        }
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          return;
        }
        setSearchError(err?.message || 'Search failed. Please try again.');
        setSearchData({ total: 0, has_more: false, categories: [], results: [] });
        setActiveIndex(-1);
        setSearchLoading(false);
      }
    },
    []
  );

  // Debounced search fetch whenever query or limit changes
  useEffect(() => {
    const trimmed = String(query || '').trim();
    if (!trimmed) {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      return undefined;
    }

    const timer = setTimeout(() => {
      runSearch(trimmed, resultLimit);
    }, 240);

    return () => clearTimeout(timer);
  }, [query, resultLimit, runSearch]);

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const flatResults = useMemo(() => searchData.results || [], [searchData.results]);

  const handleSelectResult = useCallback(
    (item) => {
      if (!item?.route) return;
      setOpenForPath(null);
      setActiveIndex(-1);
      navigate(item.route, {
        state: { globalSearchNavId: `${item.id}:${Date.now()}` },
      });
    },
    [navigate]
  );

  const handleClearSearch = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    updateQuery('');
    setResultLimit(5);
    setSearchLoading(false);
    setSearchError('');
    setSearchData({ total: 0, has_more: false, categories: [], results: [] });
    setActiveIndex(-1);
    setOpenForPath(null);
    searchInputRef.current?.focus();
  }, [updateQuery]);

  const handleKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpenForPath(null);
      setActiveIndex(-1);
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!isSearchOpen && String(query || '').trim()) {
        setOpenForPath(currentPathKey);
      }
      if (flatResults.length > 0) {
        event.preventDefault();
        setActiveIndex((prev) => getNextSearchIndex(prev, event.key, flatResults.length));
      }
      return;
    }

    if (event.key === 'Enter') {
      if (!String(query || '').trim()) return;
      event.preventDefault();
      if (isSearchOpen && flatResults.length > 0) {
        const chosen = flatResults[activeIndex >= 0 ? activeIndex : 0];
        if (chosen) {
          handleSelectResult(chosen);
          return;
        }
      }
      setOpenForPath(currentPathKey);
      runSearch(query, resultLimit);
    }
  };

  const effectivePendingUsers = isActiveAdmin ? pendingUsers : [];
  const totalBellCount = unreadCount + effectivePendingUsers.length;

  const displayName = formatDisplayName(
    profile?.full_name ||
      user?.user_metadata?.full_name ||
      user?.email?.split('@')[0] ||
      'Authorized User'
  );

  const displayRole = `${getRoleDisplayName(profile?.role || user?.user_metadata?.role)}`;
  const pageTitle = getRouteTitle(location.pathname);

  const hasQuery = String(query || '').trim().length > 0;
  const showDropdown = isSearchOpen && hasQuery;

  // Track flat index offset per category group for keyboard highlight sync
  let runningIdx = 0;

  return (
    <>
      <header className="sticky top-0 z-30 flex items-center justify-between h-20 px-[max(16px,env(safe-area-inset-left))] pr-[max(16px,env(safe-area-inset-right))] bg-surface/95 backdrop-blur-md border-b border-line shadow-[0_1px_4px_rgba(15,33,61,0.04)]">
        {/* Left: Mobile hamburger & Page Title */}
        <div className="flex items-center gap-3 sm:gap-5 min-w-0">
          <button
            onClick={onMenuClick}
            className="btn-secondary !p-2 !rounded-xl lg:hidden"
            aria-label="Open sidebar"
          >
            <Menu className="w-5 h-5 text-ink" strokeWidth={1.8} />
          </button>

          <div className="min-w-0">
            <h1 className="page-heading text-lg sm:text-2xl font-bold text-ink tracking-tight truncate">
              {pageTitle}
            </h1>
          </div>
        </div>

        {/* Center: Global Search Bar with Live Dropdown */}
        <div ref={searchContainerRef} className="hidden md:flex items-center flex-1 max-w-xl mx-4 lg:mx-6 relative">
          <div className="relative w-full">
            <Search
              className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted pointer-events-none"
              strokeWidth={1.8}
            />
            <input
              ref={searchInputRef}
              type="text"
              name="td_global_search"
              autoComplete="off"
              spellCheck={false}
              aria-label="Global search"
              aria-expanded={showDropdown}
              aria-controls="td-global-search-results"
              role="combobox"
              aria-autocomplete="list"
              placeholder="Search employees, departments, activities..."
              value={query}
              onFocus={() => {
                if (hasQuery) setOpenForPath(currentPathKey);
              }}
              onChange={(e) => {
                const next = e.target.value;
                setResultLimit(5);
                updateQuery(next);
                if (!next.trim()) {
                  setSearchLoading(false);
                  setSearchError('');
                  setSearchData({ total: 0, has_more: false, categories: [], results: [] });
                  setActiveIndex(-1);
                  setOpenForPath(null);
                } else {
                  setOpenForPath(currentPathKey);
                }
              }}
              onKeyDown={handleKeyDown}
              className="w-full pl-9 pr-9 py-2 bg-surface2 border border-line rounded-xl text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent/25 focus:border-accent transition-all"
            />
            {hasQuery && (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="Clear search"
                title="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-muted hover:text-ink hover:bg-surface-hover transition-colors"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2} />
              </button>
            )}
          </div>

          {/* Search Results Dropdown */}
          {showDropdown && (
            <div
              id="td-global-search-results"
              role="listbox"
              className="absolute left-0 right-0 top-[calc(100%+8px)] z-50 rounded-2xl border border-line bg-surface shadow-xl overflow-hidden max-h-[440px] flex flex-col"
            >
              <div className="px-4 py-2.5 border-b border-line bg-surface2/70 flex items-center justify-between text-[11px] text-muted">
                <span>
                  {searchLoading
                    ? `Searching "${query.trim()}"...`
                    : searchError
                    ? 'Search error'
                    : `${searchData.total} matching ${searchData.total === 1 ? 'record' : 'records'}`}
                </span>
                <span className="hidden xl:inline-flex items-center gap-1.5 text-[10px]">
                  <span>↑↓ navigate</span>
                  <span>·</span>
                  <span>Enter open</span>
                  <span>·</span>
                  <span>Esc close</span>
                </span>
              </div>

              <div className="overflow-y-auto flex-1 divide-y divide-line/60">
                {searchLoading && flatResults.length === 0 ? (
                  <div className="p-6 flex items-center justify-center gap-2.5 text-xs text-muted">
                    <Loader2 className="w-4 h-4 animate-spin text-accent" />
                    <span>Searching records...</span>
                  </div>
                ) : searchError ? (
                  <div className="p-4 flex items-center justify-between gap-3 bg-bad/10 text-bad text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span className="truncate">{searchError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => runSearch(query, resultLimit)}
                      className="px-2.5 py-1 rounded-md bg-bad/20 hover:bg-bad/30 font-semibold shrink-0"
                    >
                      Retry
                    </button>
                  </div>
                ) : flatResults.length === 0 ? (
                  <div className="p-6 text-center space-y-1.5">
                    <p className="text-xs font-semibold text-ink">
                      No matching records found for &ldquo;{query.trim()}&rdquo;
                    </p>
                    <p className="text-[11px] text-muted">
                      Try searching by employee name, code, email, department, domain, or date (YYYY-MM-DD).
                    </p>
                  </div>
                ) : (
                  searchData.categories.map((group) => {
                    const GroupIcon = CATEGORY_ICONS[group.category] || Search;
                    return (
                      <div key={group.category} className="py-1.5">
                        <div className="px-4 py-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-muted">
                          <span className="inline-flex items-center gap-1.5">
                            <GroupIcon className="w-3.5 h-3.5 text-accent" strokeWidth={1.8} />
                            {group.label}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-surface2 text-muted font-mono">
                            {group.total}
                          </span>
                        </div>
                        <div className="px-2 space-y-0.5">
                          {group.items.map((item) => {
                            const itemIndex = runningIdx++;
                            const isActive = itemIndex === activeIndex;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                role="option"
                                aria-selected={isActive}
                                onMouseEnter={() => setActiveIndex(itemIndex)}
                                onClick={() => handleSelectResult(item)}
                                className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-3 transition-colors border ${
                                  isActive
                                    ? 'bg-accent/10 border-accent/30 text-ink'
                                    : 'border-transparent hover:bg-surface-hover text-ink'
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-semibold text-ink truncate">
                                    {item.title}
                                  </p>
                                  <p className="text-[11px] text-muted truncate">
                                    {item.subtitle}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  {item.badge && (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface2 border border-line text-muted capitalize">
                                      {item.badge}
                                    </span>
                                  )}
                                  {isActive && (
                                    <CornerDownLeft className="w-3.5 h-3.5 text-accent" />
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {!searchLoading && !searchError && searchData.has_more && (
                <div className="px-4 py-2 border-t border-line bg-surface2/60 flex items-center justify-between">
                  <span className="text-[11px] text-muted">
                    Showing top {resultLimit} per category
                  </span>
                  <button
                    type="button"
                    onClick={() => setResultLimit((prev) => Math.min(20, prev + 5))}
                    className="text-[11px] font-semibold text-accent hover:underline"
                  >
                    Show more results
                  </button>
                </div>
              )}
            </div>
          )}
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
                <span className="absolute -top-1 -right-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-accent2 text-white border border-surface shadow-sm">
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
              <p className="text-[11px] text-muted font-medium leading-tight">
                {displayRole}
              </p>
            </div>
            <div className="relative">
              <UserAvatar url={profile?.avatar_url} name={displayName} size={36} />
              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-good ring-2 ring-surface"></span>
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
