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
import { AUTH_PORTALS, type AuthPortalId } from '../../config/authPortals';
import { AuthPortalShell } from './AuthPortalShell';

interface ForgotPasswordPageProps {
  onNavigate: (path: string) => void;
  portalId?: AuthPortalId;
}

export function ForgotPasswordPage({ onNavigate, portalId = 'client' }: ForgotPasswordPageProps) {
  const portal = AUTH_PORTALS[portalId];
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
      setError('Enter the email address associated with your TASKPAY.COM account.');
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
    <AuthPortalShell
      portal={portal}
      onNavigate={onNavigate}
      backPath={portal.route}
      backLabel={`Return to ${portal.shortLabel}`}
    >
      <div className="mb-6 space-y-2">
        <div className="w-10 h-10 rounded-xl bg-[#22C55E]/15 border border-[#22C55E]/30 text-[#4ADE80] flex items-center justify-center mb-3">
          <KeyRound className="w-5 h-5" />
        </div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-[#F8FAFC] leading-tight">
          Forgot Your Password?
        </h1>
        <p className="text-xs sm:text-[13.5px] text-[#94A3B8] leading-relaxed">
          Enter the email address associated with your TASKPAY.COM account and we will send a secure Firebase password reset link.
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
            className="p-4 rounded-xl bg-[#22C55E]/10 border border-[#22C55E]/30 space-y-2"
          >
            <div className="flex items-center gap-2 text-[#4ADE80] text-sm font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Check your email inbox</span>
            </div>
            <p className="text-xs text-[#E2E8F0] leading-relaxed">
              If an account with a password sign-in method exists for{' '}
              <span className="font-semibold text-[#F8FAFC] break-all">{submittedEmail}</span>,
              we have sent a secure password reset link. Please check your inbox and spam or junk folder.
            </p>
            <p className="text-[11px] text-[#94A3B8] leading-relaxed">
              Reset links expire automatically and can only be used once. Resetting a password never changes your account role, permissions, profile, or wallet balance.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={() => onNavigate(portal.route)}
              className="cta-lime-emerald flex-1 py-3 px-4 rounded-xl text-sm font-semibold cursor-pointer"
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
              {cooldown > 0 ? `Resend in ${cooldown}s` : 'Send another link'}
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
              Registered Email Address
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
                placeholder="name@example.com"
                className="tp-auth-input pl-10"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || cooldown > 0}
            className="cta-lime-emerald w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>
              {submitting
                ? 'Sending Reset Link...'
                : cooldown > 0
                  ? `Try again in ${cooldown}s`
                  : 'Send Password Reset Link'}
            </span>
          </button>

          <div className="pt-1 text-center">
            <button
              type="button"
              onClick={() => onNavigate(portal.route)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#4ADE80] transition-colors py-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Return to {portal.shortLabel}
            </button>
          </div>
        </form>
      )}

      <div className="mt-6 p-3.5 rounded-xl bg-[#060B14]/80 border border-white/[0.08] flex items-start gap-2.5 text-[11px] text-[#94A3B8] leading-relaxed">
        <ShieldAlert className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
        <p>
          <span className="font-semibold text-[#E2E8F0]">Registered with Google?</span> Sign in using{' '}
          <button
            type="button"
            onClick={() => onNavigate(portal.route)}
            className="text-[#4ADE80] hover:underline font-medium cursor-pointer"
          >
            Continue with Google
          </button>
          . To change your Google password, visit{' '}
          <a
            href="https://myaccount.google.com/security"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#38BDF8] hover:underline"
          >
            Google Account Security
          </a>
          .
        </p>
      </div>
    </AuthPortalShell>
  );
}
