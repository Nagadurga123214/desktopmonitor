import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Clock,
  LogOut,
  RefreshCw,
  ShieldAlert,
  AlertCircle,
  Mail,
  User,
  Calendar,
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import {
  formatDateTimeIST,
} from '../lib/userApprovalService';

export function PendingApprovalPage() {
  const { user, profile, signOut, refreshProfile } = useAuth();
  const navigate = useNavigate();
  const [checking, setChecking] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [checkNotice, setCheckNotice] = useState('');

  const accountStatus = profile?.account_status || 'pending';
  const isDisabled = accountStatus === 'disabled';
  const isError = accountStatus === 'error';

  const isSuspended = accountStatus === 'suspended';

  const handleCheckStatus = async () => {
    setChecking(true);
    setCheckNotice('');
    try {
      const latest = await refreshProfile();
      if (latest?.account_status === 'pending') {
        setCheckNotice('Still waiting for admin approval. Please check again shortly.');
      } else if (latest?.account_status === 'suspended') {
        setCheckNotice('Your account is still suspended.');
      }
    } finally {
      setChecking(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      navigate('/login', { replace: true });
    }
  };

  const displayName =
    profile?.full_name ||
    user?.user_metadata?.full_name ||
    user?.email?.split('@')[0] ||
    'Registered User';

  const displayEmail = profile?.email || user?.email || '—';
  const registeredAt = profile?.created_at || user?.created_at;

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 sm:p-6 text-ink relative">
      <div className="card w-full max-w-lg p-6 sm:p-8 space-y-6 backdrop-blur-xl">
        {/* Icon + Status Badge */}
        <div className="flex flex-col items-center text-center space-y-3">
          <div
            className={`w-14 h-14 rounded-2xl border flex items-center justify-center shadow-xl ${
              isDisabled || isError
                ? 'bg-bad/15 border-bad/30 text-bad'
                : 'bg-warn/15 border-warn/30 text-warn'
            }`}
          >
            {isDisabled || isSuspended ? (
              <ShieldAlert className="w-7 h-7" strokeWidth={1.8} />
            ) : isError ? (
              <AlertCircle className="w-7 h-7" strokeWidth={1.8} />
            ) : (
              <Clock className="w-7 h-7" strokeWidth={1.8} />
            )}
          </div>

          <Badge
            variant={isDisabled || isError ? 'offline' : 'warn'}
            size="md"
            pulse={!isDisabled && !isError}
          >
            {isDisabled
              ? 'Account Disabled'
              : isError
              ? 'Verification Error'
              : isSuspended ? 'Suspended' : 'Pending Admin Approval'}
          </Badge>

          <h1 className="text-xl sm:text-2xl font-bold font-display tracking-tight text-ink">
            {isDisabled
              ? 'Account Access Disabled'
              : isError
              ? 'Unable to Verify Account Status'
              : isSuspended ? 'Account Suspended' : 'Waiting for admin approval'}
          </h1>

          <p className="text-xs sm:text-sm text-muted leading-relaxed max-w-md">
            {isDisabled
              ? 'Your registration was rejected or your account has been disabled by an administrator. Contact your administrator if you need access restored.'
              : isError
              ? profile?._loadError ||
                'Could not verify your account approval status from the database. Please retry.'
              : isSuspended
              ? profile?.suspended_until
                ? `Access resumes: ${formatDateTimeIST(profile.suspended_until)}`
                : 'Access is suspended until an administrator reinstates your account.'
              : 'Your account has been created, but dashboard access, attendance controls, and monitoring remain locked until an administrator approves your profile and assigns your role.'}
          </p>
        </div>

        {isSuspended && profile?.suspension_reason && (
          <p className="text-sm text-muted break-words">
            <strong className="text-ink">Reason:</strong> {profile.suspension_reason}
          </p>
        )}

        {/* Account Summary */}
        <div className="p-4 rounded-xl bg-surface2/60 border border-line space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-accent" />
              Name
            </span>
            <span className="font-semibold text-ink truncate">{displayName}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-accent" />
              Email
            </span>
            <span className="font-mono text-ink truncate">{displayEmail}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-accent" />
              Registered
            </span>
            <span className="font-mono text-muted">{formatDateTimeIST(registeredAt)}</span>
          </div>
        </div>

        {checkNotice && (
          <div className="p-3 rounded-xl bg-warn/10 border border-warn/30 text-warn text-xs text-center">
            {checkNotice}
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-1">
          {!isDisabled && (
            <Button
              type="button"
              variant="secondary"
              size="md"
              icon={RefreshCw}
              onClick={handleCheckStatus}
              disabled={checking || signingOut}
              className="flex-1"
            >
              {checking
                ? 'Checking...'
                : isError
                ? 'Retry'
                : 'Refresh Approval Status'}
            </Button>
          )}
          <Button
            type="button"
            variant={isDisabled ? 'danger' : 'primary'}
            size="md"
            icon={LogOut}
            onClick={handleSignOut}
            disabled={signingOut}
            className="flex-1"
          >
            {signingOut ? 'Signing Out...' : 'Sign out'}
          </Button>
        </div>
      </div>
    </div>
  );
}

export default PendingApprovalPage;
