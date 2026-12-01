import { Outlet } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { normalizeRole } from '../lib/roleUtils';
import { UnauthorizedPage } from '../pages/UnauthorizedPage';
import { Shield } from 'lucide-react';

export function RoleRoute({ allowedRoles = [] }) {
  const { profile, loading } = useAuth();

  // 1. Loading state while fetching user profile and role from Supabase
  if (loading || !profile) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center p-8 space-y-4">
        <div className="w-10 h-10 rounded-2xl bg-blue-600/10 border border-blue-500/20 flex items-center justify-center text-blue-400">
          <Shield className="w-5 h-5 animate-pulse" />
        </div>
        <div className="text-center space-y-1">
          <p className="text-xs font-semibold text-white">Verifying Authorization</p>
          <p className="text-[11px] text-slate-400">Validating role permissions with Supabase profiles...</p>
        </div>
        <div className="w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // 2. Normalize and check roles
  const userRole = normalizeRole(profile?.role);
  const normalizedAllowed = allowedRoles.map(normalizeRole);

  const isAuthorized = normalizedAllowed.includes(userRole);

  if (!isAuthorized) {
    console.warn('[RBAC Security] Blocked unauthorized route access:', {
      userRole,
      allowedRoles: normalizedAllowed,
    });
    return <UnauthorizedPage requiredRoles={allowedRoles} />;
  }

  return <Outlet />;
}
