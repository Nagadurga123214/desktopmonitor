import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, KeyRound, Eye, EyeOff, AlertCircle, CheckCircle2, LogOut, ShieldAlert } from 'lucide-react';
import { Button } from '../components/common/Button';
import { useAuth } from '../context/useAuth';
import { changePassword } from '../services/authService';
import { getRoleDisplayName } from '../lib/roleUtils';

export function ForcePasswordChangePage() {
  const navigate = useNavigate();
  const { profile, refreshProfile, signOut } = useAuth();

  const minLength = Math.max(8, Number(profile?.min_password_length) || 8);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    if (!currentPassword) {
      setErrorMsg('Please enter your current password.');
      return;
    }
    if (newPassword.length < minLength) {
      setErrorMsg(`New password must be at least ${minLength} characters long per organization policy.`);
      return;
    }
    if (newPassword === currentPassword) {
      setErrorMsg('New password must be different from your current password.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('New password and confirmation do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await changePassword(currentPassword, newPassword);
      const updated = await refreshProfile();
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');

      if (updated && updated.must_change_password === false) {
        setSuccessMsg('Password updated successfully. Redirecting to your workspace...');
        navigate('/dashboard', { replace: true });
      } else {
        setErrorMsg('Password change could not clear your rotation requirement. Please retry or contact IT.');
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to update password. Please verify your inputs and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen text-ink flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md card p-6 sm:p-8 space-y-6">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-warn/15 border border-warn/30 flex items-center justify-center text-warn shrink-0">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-bold font-display text-ink">Password Rotation Required</h1>
            <p className="text-xs text-muted leading-relaxed">
              Your account ({profile?.email || 'authenticated user'}, {getRoleDisplayName(profile?.role)}) must rotate its password before accessing protected workspace modules.
            </p>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-bad/10 border border-bad/30 text-bad text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div className="p-3 rounded-xl bg-good/10 border border-good/30 text-good text-xs flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="fp-current" className="block text-xs font-semibold text-ink">
              Current Password
            </label>
            <div className="relative flex items-center">
              <Lock className="w-4 h-4 text-muted absolute left-3 pointer-events-none" />
              <input
                id="fp-current"
                type={showCurrent ? 'text' : 'password'}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                required
                className="w-full pl-9 pr-10 py-2.5 rounded-xl bg-surface2 border border-line text-sm text-ink focus:outline-none focus:border-accent"
                placeholder="Enter current password"
              />
              <button
                type="button"
                onClick={() => setShowCurrent((v) => !v)}
                className="absolute right-3 text-muted hover:text-ink cursor-pointer"
                aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
              >
                {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="fp-new" className="block text-xs font-semibold text-ink">
                New Password
              </label>
              <span className="text-[11px] text-muted">Minimum {minLength} characters</span>
            </div>
            <div className="relative flex items-center">
              <KeyRound className="w-4 h-4 text-muted absolute left-3 pointer-events-none" />
              <input
                id="fp-new"
                type={showNew ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                required
                minLength={minLength}
                className="w-full pl-9 pr-10 py-2.5 rounded-xl bg-surface2 border border-line text-sm text-ink focus:outline-none focus:border-accent"
                placeholder={`At least ${minLength} characters`}
              />
              <button
                type="button"
                onClick={() => setShowNew((v) => !v)}
                className="absolute right-3 text-muted hover:text-ink cursor-pointer"
                aria-label={showNew ? 'Hide new password' : 'Show new password'}
              >
                {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="fp-confirm" className="block text-xs font-semibold text-ink">
              Confirm New Password
            </label>
            <div className="relative flex items-center">
              <KeyRound className="w-4 h-4 text-muted absolute left-3 pointer-events-none" />
              <input
                id="fp-confirm"
                type={showNew ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                required
                minLength={minLength}
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-surface2 border border-line text-sm text-ink focus:outline-none focus:border-accent"
                placeholder="Re-enter new password"
              />
            </div>
          </div>

          <div className="pt-2 flex flex-col gap-2.5">
            <Button type="submit" variant="primary" disabled={submitting} className="w-full">
              {submitting ? 'Updating Password...' : 'Update Password & Continue'}
            </Button>
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full flex items-center justify-center gap-2 py-2 rounded-full border border-line text-muted hover:text-bad hover:border-bad/40 text-xs font-medium cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
