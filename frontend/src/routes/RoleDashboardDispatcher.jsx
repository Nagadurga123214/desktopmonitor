import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { getRoleDashboardPath } from '../lib/roleUtils';
import { Shield } from 'lucide-react';

export function RoleDashboardDispatcher() {
  const { profile, loading } = useAuth();

  // Show loading indicator while reading role from Supabase profiles
  if (loading || !profile) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center p-8 space-y-4">
        <div className="w-10 h-10 rounded-2xl bg-blue-600/10 border border-blue-500/20 flex items-center justify-center text-blue-400">
          <Shield className="w-5 h-5 animate-pulse" />
        </div>
        <div className="text-center space-y-1">
          <p className="text-xs font-semibold text-white">Routing to Authorized Dashboard</p>
          <p className="text-[11px] text-slate-400">Resolving role permissions from Supabase profile...</p>
        </div>
        <div className="w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // Redirect to dedicated role dashboard
  const destination = getRoleDashboardPath(profile.role);
  return <Navigate to={destination} replace />;
}
