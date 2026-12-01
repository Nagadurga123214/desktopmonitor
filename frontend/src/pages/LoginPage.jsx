import { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Monitor,
  Lock,
  Mail,
  User,
  ShieldCheck,
  ArrowRight,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  UserPlus,
  LogIn
} from 'lucide-react';
import { Button } from '../components/common/Button';
import { useAuth } from '../context/useAuth';

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, signIn, signUp } = useAuth();

  // Mode: 'signin' | 'signup'
  const [mode, setMode] = useState('signin');

  // Form fields
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Status & Error handling
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(location.state?.error || '');
  const [successMsg, setSuccessMsg] = useState(location.state?.message || '');
  const [isAlreadyExists, setIsAlreadyExists] = useState(false);

  useEffect(() => {
    if (user) {
      navigate('/dashboard', { replace: true });
    }
  }, [user, navigate]);

  
const handleSubmit = async (e) => {
  e.preventDefault();
  setErrorMsg('');
  setSuccessMsg('');
  setIsAlreadyExists(false);
  setLoading(true);

  try {
    if (mode === 'signin') {
      await signIn(email, password);
      navigate('/dashboard', { replace: true });
    } else {
      if (!fullName.trim()) {
        throw new Error('Please enter your full name.');
      }

      if (password.length < 8) {
        throw new Error('Password must be at least 8 characters long.');
      }

      await signUp(email, password, fullName);

      setSuccessMsg(
        'Registration submitted successfully. Your account is pending administrator approval. You can sign in after an administrator approves your account.'
      );

      setMode('signin');
      setPassword('');
    }
  } catch (err) {
    let friendlyError = err?.message || 'An error occurred during authentication.';
    const lower = friendlyError.toLowerCase();

    if (err?.status === 401) {
      friendlyError = 'Invalid email or password. Please verify your credentials.';
    } else if (err?.status === 403) {
      friendlyError =
        'Your account is pending administrator approval or is inactive. Please contact your administrator.';
    } else if (
      err?.status === 409 ||
      lower.includes('already exists') ||
      lower.includes('already registered')
    ) {
      friendlyError = 'An account with this email already exists. Please sign in instead.';
      setIsAlreadyExists(true);
    } else if (
      lower.includes('failed to fetch') ||
      lower.includes('network')
    ) {
      friendlyError =
        'Unable to connect to the backend. Check that FastAPI is running.';
    }

    setErrorMsg(friendlyError);
  } finally {
    setLoading(false);
  }
};


  return (
    <div className="w-full">
      {/* Brand Header */}
      <div className="text-center mb-8">
        <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-surface2 border border-line text-accent shadow-xl mb-4">
          <Monitor className="w-7 h-7" />
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold font-display tracking-tight text-ink">
          Desktop Monitor
        </h1>
        <p className="text-xs sm:text-sm text-muted mt-1">
          Enterprise Employee Telemetry & Productivity Suite
        </p>
      </div>

      {/* Login / Registration Card */}
      <div className="card p-6 sm:p-8 backdrop-blur-xl">
        {/* Card Header & Mode Switcher */}
        <div className="flex items-center justify-between pb-4 mb-6 border-b border-line">
          <div>
            <h2 className="text-lg font-semibold text-ink">
              {mode === 'signin' ? 'Sign In' : 'Create Account'}
            </h2>
            <p className="text-xs text-muted">
              {mode === 'signin'
                ? 'Access your enterprise dashboard'
                : 'Register for admin-approved workspace access'}
            </p>
          </div>
          <span className="chip text-accent">
            FastAPI Authentication
          </span>
        </div>

        {/* Tab Switcher */}
        <div className="flex p-1 rounded-xl bg-surface2/60 border border-line mb-5 text-xs">
          <button
            type="button"
            onClick={() => {
              setMode('signin');
              setErrorMsg('');
              setSuccessMsg('');
              setIsAlreadyExists(false);
            }}
            aria-pressed={mode === 'signin'}
            className="tab flex-1 flex items-center justify-center gap-1.5 text-xs"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Sign In</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setErrorMsg('');
              setSuccessMsg('');
              setIsAlreadyExists(false);
            }}
            aria-pressed={mode === 'signup'}
            className="tab flex-1 flex items-center justify-center gap-1.5 text-xs"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Register</span>
          </button>
        </div>

        {/* Error Alert */}
        {errorMsg && (
          <div className="mb-4 p-3.5 rounded-xl bg-bad/10 border border-bad/30 flex flex-col gap-2 text-xs text-bad animate-in fade-in">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-bad" />
              <div className="flex-1 leading-relaxed">{errorMsg}</div>
            </div>
            {isAlreadyExists && (
              <div className="pt-2 border-t border-bad/20 flex items-center justify-between">
                <span className="text-[11px] text-muted">Already have an account?</span>
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setErrorMsg('');
                    setSuccessMsg('');
                    setIsAlreadyExists(false);
                    navigate('/login', { replace: true });
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-bad/20 hover:bg-bad/30 text-bad font-medium text-[11px] transition-colors cursor-pointer"
                >
                  <LogIn className="w-3 h-3" />
                  <span>Sign in instead</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Success Alert */}
        {successMsg && (
          <div className="mb-4 p-3.5 rounded-xl bg-good/10 border border-good/30 flex items-start gap-2.5 text-xs text-good animate-in fade-in">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-good" />
            <div className="flex-1 leading-relaxed">{successMsg}</div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Full Name field (Only in Registration mode) */}
          {mode === 'signup' && (
            <div>
              <label className="block text-xs font-semibold text-ink mb-1.5">
                Full Name
              </label>
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Elena Rostova"
                  className="w-full pl-9 pr-4 py-2.5 bg-surface2/90 border border-line rounded-xl text-xs sm:text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent/40 focus:border-accent transition-all"
                />
              </div>
            </div>
          )}

          {/* Email */}
          <div>
            <label className="block text-xs font-semibold text-ink mb-1.5">
              Work Email
            </label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@enterprise.internal"
                className="w-full pl-9 pr-4 py-2.5 bg-surface2/90 border border-line rounded-xl text-xs sm:text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent/40 focus:border-accent transition-all"
              />
            </div>
          </div>

          {/* Password */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold text-ink">
                Password
              </label>
              {mode === 'signin' && (
                <span className="text-[11px] text-muted">
                  Minimum 8 characters
                </span>
              )}
            </div>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full pl-9 pr-10 py-2.5 bg-surface2/90 border border-line rounded-xl text-xs sm:text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent/40 focus:border-accent transition-all"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Role Policy notice during signup */}
          {mode === 'signup' && (
            <div className="p-3 rounded-xl bg-surface2/60 border border-line text-[11px] text-muted flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-accent shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-ink">Approval Status: </span>
                <span className="text-warn font-mono">Pending Admin Approval</span>
                <p className="text-muted mt-0.5">
                  New accounts have no dashboard access until an administrator approves your registration and assigns your role, designation, and department.
                </p>
              </div>
            </div>
          )}

          {/* Remember me & 2FA (Sign In mode) */}
          {mode === 'signin' && (
            <div className="flex items-center justify-between text-xs text-muted pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="rounded border-line bg-surface text-accent focus:ring-accent accent-accent"
                />
                <span className="text-ink">Remember session</span>
              </label>
              <span className="flex items-center gap-1 text-[11px] text-muted">
                <ShieldCheck className="w-3.5 h-3.5 text-accent" /> Session Secured
              </span>
            </div>
          )}

          {/* Submit Button */}
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="w-full mt-2"
            disabled={loading}
            icon={ArrowRight}
            iconPosition="right"
          >
            {loading
              ? mode === 'signin'
                ? 'Authenticating...'
                : 'Creating Account...'
              : mode === 'signin'
              ? 'Sign In to Dashboard'
              : 'Complete Registration'}
          </Button>
        </form>

        {/* Card Footer */}
        <div className="mt-6 pt-5 border-t border-line text-center text-xs text-muted">
          {mode === 'signin' ? (
            <p>
              Don't have an enterprise account?{' '}
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setErrorMsg('');
                  setSuccessMsg('');
                    }}
                className="text-accent hover:underline font-semibold cursor-pointer ml-1"
              >
                Register Employee
              </button>
            </p>
          ) : (
            <p>
              Already registered?{' '}
              <button
                type="button"
                onClick={() => {
                  setMode('signin');
                  setErrorMsg('');
                  setSuccessMsg('');
                    }}
                className="text-accent hover:underline font-semibold cursor-pointer ml-1"
              >
                Back to Sign In
              </button>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
