import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { getRoleDashboardPath } from '../lib/roleUtils';
import { Shield } from 'lucide-react';

export function RoleDashboardDispatcher() {
  const { profile, loading } = useAuth();

  // Show loading indicator while reading role from FastAPI/MySQL session
  if (loading || !profile) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center p-8 space-y-4">
        <div className="w-10 h-10 rounded-2xl bg-accent/10 border border-accent/20 flex items-center justify-center text-accent">
          <Shield className="w-5 h-5 animate-pulse" />
        </div>
        <div className="text-center space-y-1">
          <p className="text-sm font-semibold text-ink">Routing to Authorized Dashboard</p>
          <p className="text-xs text-muted">Resolving role permissions from FastAPI session...</p>
        </div>
        <div className="w-5 h-5 border-2 border-accent border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // Redirect to dedicated role dashboard
  const destination = getRoleDashboardPath(profile.role);
  return <Navigate to={destination} replace />;
}
