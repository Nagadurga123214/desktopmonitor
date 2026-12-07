import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CheckCheck, AlertTriangle, ShieldAlert, Info, X, RefreshCw, UserPlus, Megaphone } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import {
  getUserAlerts,
  acknowledgeAlert,
  subscribeToSystemAlerts
} from '../../lib/alertsService';
import { fetchMyNotifications, markMyNotificationRead } from '../../lib/adminService';
import { formatDateTimeIST } from '../../lib/userApprovalService';

export function NotificationsDrawer({
  isOpen,
  onClose,
  onCountChange,
  pendingUsers = [],
}) {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState([]);
  const [broadcasts, setBroadcasts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('all'); // all, unread (active), warning

  useEffect(() => {
    if (!isOpen || !user?.id) return;

    let isCancelled = false;

    async function load() {
      setLoading(true);
      try {
        const [{ data, error }, bRes] = await Promise.all([
          getUserAlerts(user.id, {
            status: 'all',
            assignedOnly: true,
            limit: 30,
          }),
          fetchMyNotifications().catch(() => ({ data: [] })),
        ]);

        if (!isCancelled) {
          if (!error && data) {
            setNotifications(data);
            const activeCount = data.filter((n) => n.status === 'active').length;
            if (onCountChange) onCountChange(activeCount);
          }
          setBroadcasts(bRes?.data || []);
        }
      } catch (err) {
        console.warn('[NotificationsDrawer] Error loading notifications:', err);
      } finally {
        if (!isCancelled) setLoading(false);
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
  }, [isOpen, user, onCountChange]);

  if (!isOpen) return null;

  const markAllAsRead = async () => {
    const activeAlerts = notifications.filter((n) => n.status === 'active');
    for (const a of activeAlerts) {
      await acknowledgeAlert(a.id, 'Acknowledged via notifications drawer');
    }
    if (user?.id) {
      const { data } = await getUserAlerts(user.id, { status: 'all', assignedOnly: true, limit: 30 });
      if (data) {
        setNotifications(data);
        if (onCountChange) onCountChange(0);
      }
    }
  };

  const handleAlertClick = async (alert) => {
    if (alert.status === 'active') {
      await acknowledgeAlert(alert.id, 'Acknowledged via notifications drawer');
      setNotifications((prev) =>
        prev.map((n) => (n.id === alert.id ? { ...n, status: 'acknowledged' } : n))
      );
      if (onCountChange) {
        const remaining = notifications.filter((n) => n.id !== alert.id && n.status === 'active').length;
        onCountChange(remaining);
      }
    }
  };

  const filteredNotifications = notifications.filter((n) => {
    if (filter === 'unread') return n.status === 'active';
    if (filter === 'warning') return n.level >= 2;
    return true;
  });

  const unreadCount = notifications.filter((n) => n.status === 'active').length;

  const getCategoryIcon = (level) => {
    switch (level) {
      case 3:
        return <ShieldAlert className="w-4 h-4 text-bad" strokeWidth={1.8} />;
      case 2:
        return <AlertTriangle className="w-4 h-4 text-warn" strokeWidth={1.8} />;
      case 1:
      default:
        return <Info className="w-4 h-4 text-info" strokeWidth={1.8} />;
    }
  };

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-40 bg-ink/30 backdrop-blur-xs"
        onClick={onClose}
      />

      {/* Drawer Panel */}
      <div className="fixed top-20 right-4 z-50 w-96 max-w-[calc(100vw-2rem)] rounded-tpl bg-surface border border-line shadow-xl overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200">
        <div className="flex items-center justify-between p-4 border-b border-line bg-surface2">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-full bg-accent/10 text-accent border border-accent/20">
              <Bell className="w-4 h-4" strokeWidth={1.8} />
            </div>
            <div>
              <h4 className="card-title !text-sm">Notifications</h4>
              <p className="card-sub !text-[11px]">
                {unreadCount} active alerts
                {pendingUsers.length > 0
                  ? ` • ${pendingUsers.length} pending approval${pendingUsers.length === 1 ? '' : 's'}`
                  : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <button
                onClick={markAllAsRead}
                className="text-[11px] text-accent hover:underline font-medium flex items-center gap-1 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" strokeWidth={1.8} />
                <span>Acknowledge all</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1 text-muted hover:text-ink rounded-full hover:bg-surface-hover transition-colors cursor-pointer"
              aria-label="Close notifications drawer"
            >
              <X className="w-4 h-4" strokeWidth={1.8} />
            </button>
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="flex items-center gap-1.5 px-4 py-2.5 border-b border-line bg-surface2/30 text-xs">
          <button
            onClick={() => setFilter('all')}
            aria-pressed={filter === 'all'}
            className="tab text-xs py-1 px-3"
          >
            All ({notifications.length})
          </button>
          <button
            onClick={() => setFilter('unread')}
            aria-pressed={filter === 'unread'}
            className="tab text-xs py-1 px-3"
          >
            Active ({unreadCount})
          </button>
          <button
            onClick={() => setFilter('warning')}
            aria-pressed={filter === 'warning'}
            className="tab text-xs py-1 px-3"
          >
            Escalations
          </button>
        </div>

        {/* List */}
        <div className="divide-y divide-dashed divide-line max-h-80 overflow-y-auto">
          {pendingUsers.length > 0 && filter !== 'warning' && (
            <div className="bg-warn/[0.06]">
              <div className="px-4 py-2 flex items-center justify-between border-b border-line/60">
                <span className="text-[10px] font-bold uppercase tracking-wider text-warn">
                  Pending User Approvals ({pendingUsers.length})
                </span>
                <Link
                  to="/admin/users"
                  onClick={onClose}
                  className="text-[11px] font-semibold text-accent hover:underline"
                >
                  Review all &rarr;
                </Link>
              </div>
              {pendingUsers.map((pending) => (
                <Link
                  key={`pending-${pending.id}`}
                  to="/admin/users"
                  onClick={onClose}
                  className="p-3.5 flex items-start gap-3 transition-colors hover:bg-surface-hover border-b border-dashed border-line/60 last:border-b-0"
                >
                  <div className="p-2 rounded-full bg-warn/15 border border-warn/30 text-warn shrink-0 mt-0.5">
                    <UserPlus className="w-4 h-4" strokeWidth={1.8} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1 mb-0.5">
                      <p className="text-xs font-semibold text-ink truncate">
                        Approval needed: {pending.full_name || pending.email || 'New User'}
                      </p>
                      <span className="w-2 h-2 rounded-full bg-warn shrink-0 animate-pulse" />
                    </div>
                    <p className="text-[11px] text-muted truncate">
                      {pending.email || 'No email'} • {formatDateTimeIST(pending.created_at)}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          )}

          {broadcasts.length > 0 && filter !== 'warning' && (
            <div className="bg-accent/[0.04]">
              <div className="px-4 py-2 border-b border-line/60">
                <span className="text-[10px] font-bold uppercase tracking-wider text-accent">
                  Organization Announcements ({broadcasts.filter((b) => !b.is_read).length} unread)
                </span>
              </div>
              {broadcasts.slice(0, 5).map((b) => (
                <div
                  key={`bcast-${b.id}`}
                  onClick={async () => {
                    if (!b.is_read) {
                      await markMyNotificationRead(b.id).catch(() => {});
                      setBroadcasts((prev) => prev.map((x) => (x.id === b.id ? { ...x, is_read: true } : x)));
                    }
                  }}
                  className="p-3.5 flex items-start gap-3 transition-colors cursor-pointer hover:bg-surface-hover border-b border-dashed border-line/60 last:border-b-0"
                >
                  <div className="p-2 rounded-full bg-accent/15 border border-accent/30 text-accent shrink-0 mt-0.5">
                    <Megaphone className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <p className={`text-xs font-semibold truncate ${b.is_read ? 'text-muted' : 'text-ink'}`}>{b.title}</p>
                      {!b.is_read && <span className="w-2 h-2 rounded-full bg-accent shrink-0" />}
                    </div>
                    <p className="text-[11px] text-muted line-clamp-2 mt-0.5">{b.message}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {loading ? (
            <div className="p-8 text-center text-xs text-muted flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-accent" strokeWidth={1.8} />
              <span>Loading telemetry notifications...</span>
            </div>
          ) : filteredNotifications.length === 0 && pendingUsers.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted">
              No notifications matching current filter.
            </div>
          ) : (
            filteredNotifications.map((notif) => {
              const isActive = notif.status === 'active';
              return (
                <div
                  key={notif.id}
                  onClick={() => handleAlertClick(notif)}
                  className={`p-3.5 flex items-start gap-3 transition-colors cursor-pointer hover:bg-surface-hover ${
                    isActive ? 'bg-warn/[0.04]' : ''
                  }`}
                  title={isActive ? 'Click to acknowledge alert' : 'Alert acknowledged/resolved'}
                >
                  <div className="p-2 rounded-full bg-surface2 border border-line shrink-0 mt-0.5">
                    {getCategoryIcon(notif.level)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1 mb-0.5">
                      <p className={`text-xs font-semibold truncate ${isActive ? 'text-ink' : 'text-muted'}`}>
                        {notif.title}
                      </p>
                      <span className="text-[10px] text-muted shrink-0 font-data">
                        {notif.time}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted line-clamp-2 leading-relaxed">
                      Subject: {notif.subject_name} ({notif.subject_department}) • Status: {notif.status}
                    </p>
                  </div>
                  {isActive && (
                    <span className="w-2 h-2 rounded-full bg-warn shrink-0 self-center animate-pulse" />
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-3 bg-surface2/60 border-t border-line flex items-center justify-between text-xs px-4">
          <span className="text-[11px] text-muted">
            Click active alert to acknowledge
          </span>
          <Link
            to="/alerts"
            onClick={onClose}
            className="text-[11px] text-accent hover:underline font-semibold"
          >
            Manage alerts &rarr;
          </Link>
        </div>
      </div>
    </>
  );
}

export default NotificationsDrawer;
