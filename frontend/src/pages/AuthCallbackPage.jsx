import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Monitor, ShieldCheck } from 'lucide-react';

export function AuthCallbackPage() {
  const navigate = useNavigate();

  useEffect(() => {
    navigate('/login', {
      replace: true,
      state: {
        message:
          'Email verification is not part of the current registration process. Your account must be approved by an administrator before you can sign in.',
      },
    });
  }, [navigate]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 text-ink relative">
      <div className="card w-full max-w-sm p-8 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-surface2 border border-line flex items-center justify-center text-accent shadow-xl mx-auto">
          <Monitor className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface2 border border-line text-accent text-xs font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Administrator Approval</span>
          </div>
          <h3 className="text-base font-semibold font-display text-ink">
            Email Verification Not Required
          </h3>
          <p className="text-xs text-muted">
            Registration is handled by the backend. Your account must be approved
            by an administrator before you can sign in.
          </p>
          <p className="text-[11px] text-muted">Redirecting to sign-in...</p>
          <div className="pt-2">
            <div className="w-6 h-6 border-2 border-accent border-t-transparent rounded-full animate-spin mx-auto" />
          </div>
        </div>
      </div>
    </div>
  );
}
