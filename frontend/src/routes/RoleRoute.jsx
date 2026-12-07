import { Outlet } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { normalizeRole } from '../lib/roleUtils';
import { canAccessRoute } from '../lib/rbacPolicy';
import { UnauthorizedPage } from '../pages/UnauthorizedPage';
import { Shield } from 'lucide-react';

export function RoleRoute({ allowedRoles = [], requiredPermission = null }) {
  const { profile, loading } = useAuth();

  if (loading || !profile) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center p-8 space-y-4">
        <div className="w-10 h-10 rounded-2xl bg-accent/10 border border-accent/20 flex items-center justify-center text-accent">
          <Shield className="w-5 h-5 animate-pulse" />
        </div>
        <div className="text-center space-y-1">
          <p className="text-sm font-semibold text-ink">Verifying Authorization</p>
          <p className="text-xs text-muted">Validating role permissions with FastAPI...</p>
        </div>
        <div className="w-5 h-5 border-2 border-accent border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const userRole = normalizeRole(profile?.role);
  const isAuthorized = canAccessRoute(profile, {
    allowedRoles,
    requiredPermission,
  });

  if (!isAuthorized) {
    console.warn('[RBAC Security] Blocked unauthorized route access:', {
      userRole,
      allowedRoles: allowedRoles.map(normalizeRole),
      requiredPermission,
    });
    return <UnauthorizedPage requiredRoles={allowedRoles} />;
  }

  return <Outlet />;
}
