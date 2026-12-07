import { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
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
  LogIn,
  KeyRound,
  Building2,
} from 'lucide-react';
import { Button } from '../components/common/Button';
import { useAuth } from '../context/useAuth';
import { fetchPublicBranding, prepareLogoVariants } from '../lib/brandingService';
import fallbackBrandAsset from '../assets/technomold-logo-light.png';

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, signIn, signUp } = useAuth();
  const [branding, setBranding] = useState({
    organization_name: 'TechnoMold Workspace',
    company_tagline: 'Enterprise Employee Telemetry & Productivity Suite',
    resolved_logo_url: null,
  });
  const [logoVariant, setLogoVariant] = useState({ fullUrl: null, isDarkBackground: false });

  useEffect(() => {
    let cancelled = false;
    fetchPublicBranding().then(async (b) => {
      if (cancelled || !b) return;
      const rawSrc = b.resolved_logo_url || fallbackBrandAsset;
      const trimmed = await prepareLogoVariants(rawSrc, { lightSurface: true });
      if (!cancelled) {
        setBranding(b);
        setLogoVariant(trimmed);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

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
      } else if (lower.includes('failed to fetch') || lower.includes('network')) {
        friendlyError = 'Unable to connect to the backend. Check that FastAPI is running.';
      }

      setErrorMsg(friendlyError);
    } finally {
      setLoading(false);
    }
  };

  const logoSrc = logoVariant.fullUrl || fallbackBrandAsset;
  const stepOneReady = Boolean(email.trim());
  const stepTwoReady = password.length >= 8;

  return (
    <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center">
      {/* Left Column: TechnoMold Brand Showcase & Credential Progress */}
      <div className="lg:col-span-6 space-y-6 text-left">
        <div className="space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-surface border border-accent2/25 shadow-xs">
            <span className="w-2 h-2 rounded-full bg-accent2" />
            <span className="text-[12px] font-semibold text-accent2 tracking-wide uppercase">
              TechnoMold Enterprise Portal
            </span>
          </div>

          <div className="flex items-center">
            <img
              src={logoSrc}
              alt={branding.organization_name || 'TechnoMold Logo'}
              className="max-h-[58px] max-w-[260px] w-auto object-contain select-none"
              draggable={false}
            />
          </div>

          <div className="space-y-2">
            <h1 className="page-heading text-2xl sm:text-[28px] font-bold text-ink leading-tight">
              {branding.organization_name || 'TechnoMold Workspace'}
            </h1>
            <p className="text-sm text-muted max-w-md leading-relaxed">
              {branding.company_tagline ||
                'Enterprise Workforce Telemetry, Attendance Tracking & Productivity Suite'}
            </p>
            <div className="h-1 w-14 rounded-full bg-accent2" />
          </div>
        </div>

        {/* Authentication Workflow Progress Indicator */}
        <div className="card p-5 space-y-4 bg-surface/95">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted">
              Authentication Workflow
            </span>
            <span className="text-xs font-semibold text-accent">
              {mode === 'signin' ? 'Credentials Sign-In' : 'Account Onboarding'}
            </span>
          </div>

          <div className="space-y-3">
            <div className="flex items-start gap-3">
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 border ${
                  stepOneReady
                    ? 'bg-accent text-on-accent border-accent'
                    : 'bg-surface2 text-ink border-line'
                }`}
              >
                1
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">Work Email Identity</p>
                <p className="text-xs text-muted">
                  Enter your organization email or registered employee credentials.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 border ${
                  stepTwoReady
                    ? 'bg-accent text-on-accent border-accent'
                    : 'bg-surface2 text-ink border-line'
                }`}
              >
                2
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">Password &amp; Policy Verification</p>
                <p className="text-xs text-muted">
                  Role clearance, approval status, and password rotation checks apply automatically.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <div className="w-7 h-7 rounded-full bg-accent2/10 text-accent2 border border-accent2/25 flex items-center justify-center shrink-0">
                <Building2 className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">Role-Scoped Dashboard Access</p>
                <p className="text-xs text-muted">
                  Routes directly to Super Admin, Admin, HR, Manager, Team Lead, or Employee view.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Column: Clean White Authentication Card */}
      <div className="lg:col-span-6 w-full max-w-md mx-auto lg:ml-auto lg:mr-0">
        <div className="card p-6 sm:p-8 bg-surface">
          {/* Card Header */}
          <div className="flex items-start justify-between gap-3 pb-4 mb-5 border-b border-line">
            <div>
              <h2 className="section-heading text-xl font-semibold text-ink">
                {mode === 'signin' ? 'Sign In' : 'Create Account'}
              </h2>
              <p className="text-xs text-muted mt-0.5">
                {mode === 'signin'
                  ? 'Access your TechnoMold enterprise dashboard'
                  : 'Register for admin-approved workspace access'}
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-accent2/10 border border-accent2/20 text-accent2 text-[11px] font-semibold shrink-0">
              <KeyRound className="w-3 h-3" />
              JWT Auth
            </span>
          </div>

          {/* Tab Switcher */}
          <div className="flex p-1 rounded-xl bg-surface2 border border-line mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setErrorMsg('');
                setSuccessMsg('');
                setIsAlreadyExists(false);
              }}
              aria-pressed={mode === 'signin'}
              className="tab flex-1 flex items-center justify-center gap-1.5"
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
              className="tab flex-1 flex items-center justify-center gap-1.5"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Register</span>
            </button>
          </div>

          {/* Error Alert */}
          {errorMsg && (
            <div className="mb-4 p-3.5 rounded-xl bg-bad/8 border border-bad/25 flex flex-col gap-2 text-xs text-bad">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-bad" />
                <div className="flex-1 leading-relaxed font-medium">{errorMsg}</div>
              </div>
              {isAlreadyExists && (
                <div className="pt-2 border-t border-bad/15 flex items-center justify-between">
                  <span className="text-xs text-muted">Already have an account?</span>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signin');
                      setErrorMsg('');
                      setSuccessMsg('');
                      setIsAlreadyExists(false);
                      navigate('/login', { replace: true });
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-bad/10 hover:bg-bad/15 text-bad font-semibold text-xs transition-colors cursor-pointer"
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
            <div className="mb-4 p-3.5 rounded-xl bg-good/8 border border-good/25 flex items-start gap-2.5 text-xs text-good font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-good" />
              <div className="flex-1 leading-relaxed">{successMsg}</div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Full Name field (Only in Registration mode) */}
            {mode === 'signup' && (
              <div>
                <label className="block text-[13px] font-medium text-ink mb-1.5">
                  Full Name
                </label>
                <div className="relative">
                  <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Elena Rostova"
                    className="ui-input !pl-10"
                  />
                </div>
              </div>
            )}

            {/* Email */}
            <div>
              <label className="block text-[13px] font-medium text-ink mb-1.5">
                Work Email
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@technomold.com"
                  className="ui-input !pl-10"
                />
              </div>
            </div>

            {/* Password */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-[13px] font-medium text-ink">
                  Password
                </label>
                {mode === 'signin' && (
                  <span className="text-[12px] text-muted">Minimum 8 characters</span>
                )}
              </div>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="ui-input !pl-10 !pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Role Policy notice during signup */}
            {mode === 'signup' && (
              <div className="p-3 rounded-xl bg-surface2 border border-line text-xs text-muted flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold text-ink">Approval Status: </span>
                  <span className="text-warn font-semibold">Pending Admin Approval</span>
                  <p className="text-muted mt-0.5 leading-relaxed">
                    New accounts require administrator approval and role assignment before dashboard access is enabled.
                  </p>
                </div>
              </div>
            )}

            {/* Remember me & Secured badge (Sign In mode) */}
            {mode === 'signin' && (
              <div className="flex items-center justify-between text-xs text-muted pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="rounded border-line bg-surface text-accent focus:ring-accent accent-accent"
                  />
                  <span className="text-ink font-medium">Remember session</span>
                </label>
                <span className="flex items-center gap-1 text-xs text-accent font-medium">
                  <ShieldCheck className="w-3.5 h-3.5" /> Session Secured
                </span>
              </div>
            )}

            {/* Primary Dark Green Submit Button */}
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full mt-2 py-2.5"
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
                Don&apos;t have an enterprise account?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    setErrorMsg('');
                    setSuccessMsg('');
                  }}
                  className="text-accent2 hover:underline font-semibold cursor-pointer ml-1"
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
    </div>
  );
}
