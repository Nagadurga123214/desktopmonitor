import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { PendingApprovalPage } from '../pages/PendingApprovalPage';
import { Monitor } from 'lucide-react';

export function ProtectedRoute() {
  const { user, profile, loading } = useAuth();
  const location = useLocation();

  if (loading || (user && !profile)) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-4 text-slate-100">
        <div className="flex flex-col items-center gap-4 animate-in fade-in duration-300">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-xl shadow-blue-500/20 border border-blue-400/30">
            <Monitor className="w-6 h-6 animate-pulse" />
          </div>
          <div className="text-center space-y-1">
            <p className="text-sm font-semibold text-white">Desktop Monitor</p>
            <p className="text-xs text-slate-400">Verifying security credentials...</p>
          </div>
          <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  const isApproved =
    profile?.account_status === 'approved' ||
    profile?.account_status === 'active';

  if (!isApproved) {
    return <PendingApprovalPage />;
  }

  return <Outlet />;
}