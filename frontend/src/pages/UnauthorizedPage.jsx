import { useNavigate } from 'react-router-dom';
import { ShieldAlert, ArrowLeft, Lock, User } from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { getRoleDisplayName, getRoleDashboardPath } from '../lib/roleUtils';

export function UnauthorizedPage({ requiredRoles = ['manager', 'admin'] }) {
  const navigate = useNavigate();
  const { user, profile } = useAuth();

  const currentRoleName = getRoleDisplayName(profile?.role);
  const homePath = getRoleDashboardPath(profile?.role);

  return (
    <div className="min-h-[70vh] flex items-center justify-center p-4">
      <div className="card w-full max-w-lg p-6 sm:p-8 space-y-6 text-center">
        {/* Lock/Shield Icon */}
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-bad/10 border border-bad/25 text-bad mx-auto shadow-xs">
          <ShieldAlert className="w-8 h-8" />
        </div>

        {/* Heading */}
        <div className="space-y-2">
          <div className="flex items-center justify-center gap-2">
            <span className="status status-absent text-xs font-mono font-semibold">
              HTTP 403 FORBIDDEN
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-ink">
            Restricted Workspace Area
          </h1>
          <p className="text-xs sm:text-sm text-muted max-w-sm mx-auto">
            You do not have clearance to access this view. Route access is guarded by Role-Based Access Control (RBAC).
          </p>
        </div>

        {/* Role Comparison Details */}
        <div className="p-4 rounded-xl bg-surface2/60 border border-line text-left space-y-2.5 text-xs">
          <div className="flex items-center justify-between pb-2 border-b border-line">
            <span className="text-muted flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-accent" />
              Authenticated User:
            </span>
            <span className="font-mono text-ink truncate max-w-[200px]">
              {user?.email || 'Authenticated'}
            </span>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-muted">Your Current Role:</span>
            <Badge variant="neutral" size="sm">
              {currentRoleName}
            </Badge>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-muted">Required Role(s):</span>
            <div className="flex flex-wrap gap-1">
              {requiredRoles.map((r) => (
                <span
                  key={r}
                  className="chip font-mono text-[10px] text-accent uppercase"
                >
                  {r}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Security Notice */}
        <div className="flex items-center justify-center gap-1.5 text-[11px] text-muted">
          <Lock className="w-3.5 h-3.5 text-muted" />
          <span>This security policy is enforced on all internal routes.</span>
        </div>

        {/* Return Button */}
        <div className="pt-2">
          <Button
            variant="primary"
            size="md"
            icon={ArrowLeft}
            onClick={() => navigate(homePath, { replace: true })}
            className="w-full sm:w-auto"
          >
            Return to My {currentRoleName} Dashboard
          </Button>
        </div>
      </div>
    </div>
  );
}
