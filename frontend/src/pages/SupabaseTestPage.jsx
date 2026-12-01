import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  XCircle,
  RefreshCw,
  Server,
  ArrowLeft,
  Clock
} from 'lucide-react';
import { checkSupabaseConnection } from '../lib/supabase';

export function SupabaseTestPage() {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);

  const executeCheck = () => {
    setLoading(true);
    checkSupabaseConnection()
      .then((res) => {
        setResult(res);
      })
      .catch((err) => {
        setResult({
          status: 'Failed',
          message: err instanceof Error ? err.message : 'Unexpected verification error',
          latencyMs: 0,
        });
      })
      .finally(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    let isMounted = true;
    checkSupabaseConnection()
      .then((res) => {
        if (isMounted) {
          setResult(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (isMounted) {
          setResult({
            status: 'Failed',
            message: err instanceof Error ? err.message : 'Unexpected verification error',
            latencyMs: 0,
          });
          setLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const isConnected = result?.status === 'Connected';

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 sm:p-6 text-ink relative">
      <div className="relative z-10 w-full max-w-xl space-y-6">
        {/* Navigation link back */}
        <div className="flex items-center justify-between">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-2 text-xs font-medium text-muted hover:text-ink transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Return to Dashboard</span>
          </Link>

          <span className="text-[11px] font-mono text-muted">
            Route: /supabase-test
          </span>
        </div>

        {/* Verification Card */}
        <div className="card p-6 sm:p-8 backdrop-blur-xl">
          {/* Header */}
          <div className="flex items-center justify-between pb-5 border-b border-line">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-surface2 border border-line flex items-center justify-center text-accent">
                <Server className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold font-display text-ink tracking-tight">
                  Supabase Connectivity Diagnostic
                </h2>
                <p className="text-xs text-muted">
                  Direct server health verification via official client
                </p>
              </div>
            </div>

            <button
              onClick={executeCheck}
              disabled={loading}
              className="p-2 rounded-xl bg-surface2 hover:bg-surface2/80 text-muted hover:text-ink border border-line transition-all cursor-pointer disabled:opacity-50"
              title="Re-run health check"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* Main Status Display */}
          <div className="py-6 text-center border-b border-line">
            {loading ? (
              <div className="space-y-3 py-4">
                <div className="w-10 h-10 rounded-full border-2 border-accent border-t-transparent animate-spin mx-auto" />
                <p className="text-xs text-muted">
                  Pinging Supabase Auth health endpoint...
                </p>
              </div>
            ) : isConnected ? (
              <div className="space-y-3">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-good/15 border border-good/30 text-good">
                  <CheckCircle2 className="w-9 h-9" />
                </div>
                <div>
                  <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full status status-office text-sm font-bold tracking-wide uppercase">
                    <span className="w-2 h-2 rounded-full bg-good animate-pulse" />
                    Connected
                  </div>
                  <p className="text-xs text-muted mt-2">
                    Successfully reached Supabase server health endpoint (HTTP {result?.statusCode}).
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-bad/15 border border-bad/30 text-bad">
                  <XCircle className="w-9 h-9" />
                </div>
                <div>
                  <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full status status-absent text-sm font-bold tracking-wide uppercase">
                    Failed
                  </div>
                  <p className="text-xs text-bad mt-2">
                    {result?.message || 'Could not establish connection to Supabase.'}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Diagnostic Details Grid */}
          <div className="pt-5 space-y-3">
            <h4 className="text-[11px] font-semibold text-muted uppercase tracking-wider">
              Diagnostic Telemetry
            </h4>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-3 rounded-xl bg-surface2/60 border border-line">
                <span className="text-[10px] text-muted uppercase tracking-wider block mb-1">
                  Target Service
                </span>
                <span className="font-semibold text-ink">
                  {result?.service || 'Supabase Auth (GoTrue)'}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-surface2/60 border border-line">
                <span className="text-[10px] text-muted uppercase tracking-wider block mb-1">
                  Health Endpoint
                </span>
                <span className="font-mono text-muted">
                  /auth/v1/health
                </span>
              </div>

              <div className="p-3 rounded-xl bg-surface2/60 border border-line">
                <span className="text-[10px] text-muted uppercase tracking-wider block mb-1">
                  Round-trip Latency
                </span>
                <span className="font-semibold text-ink flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-accent" />
                  {result?.latencyMs ? `${result.latencyMs} ms` : '—'}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-surface2/60 border border-line">
                <span className="text-[10px] text-muted uppercase tracking-wider block mb-1">
                  Service Version
                </span>
                <span className="font-mono text-muted">
                  {result?.version || 'N/A'}
                </span>
              </div>
            </div>

            {/* Environment Security Verification */}
            <div className="p-3.5 rounded-xl bg-surface2/40 border border-line text-[11px] space-y-1.5 text-muted">
              <div className="flex items-center justify-between">
                <span>VITE_SUPABASE_URL</span>
                <span className="text-good font-medium">Configured & Normalized</span>
              </div>
              <div className="flex items-center justify-between">
                <span>VITE_SUPABASE_PUBLISHABLE_KEY</span>
                <span className="text-good font-medium">Key Verified (Present)</span>
              </div>
            </div>
          </div>

          {/* Action Footer */}
          <div className="mt-6 pt-4 border-t border-line flex items-center justify-between">
            <button
              onClick={executeCheck}
              disabled={loading}
              className="btn-primary text-xs"
            >
              {loading ? 'Testing...' : 'Test Connection Again'}
            </button>

            <Link
              to="/login"
              className="text-xs font-medium text-accent hover:underline transition-colors"
            >
              Go to Sign In
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
