import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { PendingApprovalPage } from '../pages/PendingApprovalPage';
import { getProtectedRouteDecision } from '../lib/rbacPolicy';
import { Monitor } from 'lucide-react';

export function ProtectedRoute() {
  const { user, profile, loading } = useAuth();
  const location = useLocation();

  const decision = getProtectedRouteDecision({
    user,
    profile,
    loading,
    pathname: location.pathname,
  });

  if (decision === 'loading') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-4 text-ink">
        <div className="card p-8 flex flex-col items-center gap-4 max-w-xs w-full text-center">
          <div className="w-12 h-12 rounded-2xl bg-accent/10 border border-accent/20 flex items-center justify-center text-accent shadow-xs">
            <Monitor className="w-6 h-6 animate-pulse" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-ink">TechnoMold Monitor</p>
            <p className="text-xs text-muted">Verifying security credentials...</p>
          </div>
          <div className="w-6 h-6 border-2 border-accent border-t-transparent rounded-full animate-spin" />
        </div>
      </div>
    );
  }

  if (decision === 'unauthenticated') {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (decision === 'pending_approval') {
    return <PendingApprovalPage />;
  }

  if (decision === 'redirect_change_password') {
    return <Navigate to="/change-password" replace state={{ from: location }} />;
  }

  if (decision === 'redirect_dashboard') {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}
