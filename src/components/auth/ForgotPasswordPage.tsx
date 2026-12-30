import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Loader2,
  Mail,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  getRemainingCooldownSeconds,
  isValidRecoveryEmail,
  normalizeRecoveryEmail,
} from '../../lib/passwordRecovery';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';

interface ForgotPasswordPageProps {
  onNavigate: (path: string) => void;
}

export function ForgotPasswordPage({ onNavigate }: ForgotPasswordPageProps) {
  const { requestPasswordReset } = useAuth();

  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState<number>(() => getRemainingCooldownSeconds());

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanEmail = normalizeRecoveryEmail(email);
    if (!cleanEmail) {
      setError('Enter the email address associated with your TASKPAYCOM account.');
      return;
    }
    if (!isValidRecoveryEmail(cleanEmail)) {
      setError('Enter a valid email address (for example, name@example.com).');
      return;
    }

    setSubmitting(true);
    try {
      const result = await requestPasswordReset(cleanEmail);
      if (!result.ok) {
        setError(result.error || 'Unable to send password reset link right now.');
        if (result.cooldownSeconds && result.cooldownSeconds > 0) {
          setCooldown(result.cooldownSeconds);
        }
        return;
      }
      setSubmittedEmail(cleanEmail);
      setCooldown(result.cooldownSeconds || 60);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#050A12] text-[#F8FAFC] relative overflow-x-clip">
      <AmbientBackdrop />

      <header className="sticky top-0 z-30 glass-nav h-16">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D98B] rounded-lg cursor-pointer"
          >
            <BrandMark />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/login?mode=email')}
            className="glass-btn inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Return to Sign In
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-lg glass-panel rounded-2xl p-6 sm:p-9">
          <div className="flex justify-center mb-5">
            <div className="w-12 h-12 rounded-2xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] flex items-center justify-center">
              <KeyRound className="w-6 h-6" />
            </div>
          </div>

          <div className="text-center mb-6">
            <h1 className="tp-page-title text-[#F8FAFC] mb-2">Forgot Your Password?</h1>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              Enter the email address associated with your TASKPAYCOM account. We will send you a secure password reset link.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-start justify-between gap-3"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-rose-300 hover:text-white font-semibold shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {submittedEmail ? (
            <div className="space-y-5">
              <div
                role="status"
                className="p-4 sm:p-5 rounded-xl bg-[#00D98B]/10 border border-[#00D98B]/30 space-y-2.5"
              >
                <div className="flex items-center gap-2 text-[#00D98B] text-sm font-semibold">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Check your email inbox</span>
                </div>
                <p className="text-xs sm:text-sm text-[#E2E8F0] leading-relaxed">
                  If an account with a password sign-in method exists for{' '}
                  <span className="font-semibold text-[#F8FAFC] break-all">{submittedEmail}</span>,
                  we have sent a secure password reset link. Please check your inbox and spam or junk folder.
                </p>
                <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                  For your security, reset links expire automatically and can only be used once. Resetting a password never changes your account role, permissions, profile, or wallet balance.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('/login?mode=email')}
                  className="cta-emerald-glow flex-1 py-3 px-4 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold cursor-pointer"
                >
                  Return to Sign In
                </button>
                <button
                  type="button"
                  disabled={cooldown > 0}
                  onClick={() => {
                    setSubmittedEmail(null);
                    setError(null);
                  }}
                  className="glass-btn py-3 px-4 rounded-xl text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {cooldown > 0 ? `Resend available in ${cooldown}s` : 'Send another link'}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="recovery-email"
                  className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
                >
                  Registered email address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="recovery-email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    inputMode="email"
                    maxLength={254}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="you@example.com"
                    className="tp-input pl-10"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || cooldown > 0}
                className="cta-emerald-glow w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                {submitting
                  ? 'Sending Reset Link...'
                  : cooldown > 0
                    ? `Try again in ${cooldown}s`
                    : 'Send Password Reset Link'}
              </button>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => onNavigate('/login?mode=email')}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#00D98B] transition-colors py-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Return to Sign In
                </button>
              </div>
            </form>
          )}

          {/* Google-registered accounts guidance (never leaks account existence) */}
          <div className="mt-6 p-4 rounded-xl bg-[#080F1B]/80 border border-white/[0.08] space-y-2">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
              <div className="space-y-1.5 text-xs text-[#94A3B8] leading-relaxed">
                <p className="font-semibold text-[#E2E8F0]">Registered with Google?</p>
                <p>
                  If you created your account with Google, you normally sign in using{' '}
                  <button
                    type="button"
                    onClick={() => onNavigate('/login')}
                    className="text-[#00D98B] hover:underline font-medium cursor-pointer"
                  >
                    Continue with Google
                  </button>
                  . TASKPAYCOM password recovery does not change your Google Account password.
                </p>
                <p>
                  To change a Google password, visit{' '}
                  <a
                    href="https://myaccount.google.com/security"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#38BDF8] hover:underline"
                  >
                    Google Account Security
                  </a>
                  . If you previously linked an email and password to your account, this form will send a reset link for that password.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-white/[0.08] flex items-center justify-center gap-5 text-xs text-[#64748B]">
            <button
              type="button"
              onClick={() => onNavigate('/terms')}
              className="hover:text-[#CBD5E1] transition-colors cursor-pointer"
            >
              Terms of Service
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onNavigate('/privacy')}
              className="hover:text-[#CBD5E1] transition-colors cursor-pointer"
            >
              Privacy Policy
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
