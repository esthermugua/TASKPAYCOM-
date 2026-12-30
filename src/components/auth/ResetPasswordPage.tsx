import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { evaluatePasswordStrength } from '../../config/locations';
import type { ResetCodeFailureReason } from '../../lib/passwordRecovery';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';

interface ResetPasswordPageProps {
  onNavigate: (path: string) => void;
}

type ResetViewState = 'verifying' | 'ready' | 'invalid' | 'expired' | 'disabled' | 'network' | 'success';

export function ResetPasswordPage({ onNavigate }: ResetPasswordPageProps) {
  const { firebaseUser, verifyResetCode, completePasswordReset, signOut } = useAuth();

  // Hold action code strictly in memory (never in localStorage/sessionStorage/logs/Firestore)
  const [oobCode, setOobCode] = useState<string>('');
  const [accountEmail, setAccountEmail] = useState<string>('');
  const [viewState, setViewState] = useState<ResetViewState>('verifying');
  const [stateError, setStateError] = useState<string>('');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const initialReadDone = useRef(false);

  const runVerification = useCallback(
    async (code: string) => {
      setViewState('verifying');
      setStateError('');
      const result = await verifyResetCode(code);
      if (result.ok && result.email) {
        setAccountEmail(result.email);
        setViewState('ready');
        return;
      }
      const reason: ResetCodeFailureReason = result.reason || 'invalid';
      setStateError(result.error || 'This password reset link is invalid or has already been used.');
      if (reason === 'expired') {
        setViewState('expired');
      } else if (reason === 'disabled') {
        setViewState('disabled');
      } else if (reason === 'network') {
        setViewState('network');
      } else {
        setViewState('invalid');
      }
    },
    [verifyResetCode],
  );

  useEffect(() => {
    if (initialReadDone.current) return;
    initialReadDone.current = true;

    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    const code = (params.get('oobCode') || '').trim();

    // Remove sensitive action code from URL bar and history immediately after reading into memory
    if (params.has('oobCode') || params.has('apiKey')) {
      window.history.replaceState({}, '', '/reset-password');
    }

    if ((mode && mode !== 'resetPassword') || !code) {
      setStateError(
        'This password reset link is missing a valid verification code or has already been opened. Please request a new reset link.',
      );
      setViewState('invalid');
      return;
    }

    setOobCode(code);
    void runVerification(code);
  }, [runVerification]);

  const pwStrength = evaluatePasswordStrength(newPassword);
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!oobCode) {
      setViewState('invalid');
      setStateError('This password reset link is no longer valid. Please request a new one.');
      return;
    }
    if (pwStrength.score < 4) {
      setFormError(
        'Password must be at least 8 characters and include uppercase, lowercase, a number, and a symbol.',
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormError('New password and confirmation password do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await completePasswordReset(oobCode, newPassword);
      if (!result.ok) {
        if (result.reason === 'expired') {
          setOobCode('');
          setStateError(result.error || 'This password reset link has expired.');
          setViewState('expired');
          return;
        }
        if (result.reason === 'invalid') {
          setOobCode('');
          setStateError(result.error || 'This password reset link is invalid or has already been used.');
          setViewState('invalid');
          return;
        }
        if (result.reason === 'disabled') {
          setOobCode('');
          setStateError(result.error || 'This account is currently disabled.');
          setViewState('disabled');
          return;
        }
        setFormError(result.error || 'Unable to update your password right now.');
        return;
      }

      // Clear sensitive inputs and consumed one-time code from memory immediately
      const resetEmail = accountEmail.toLowerCase();
      setOobCode('');
      setNewPassword('');
      setConfirmPassword('');
      if (firebaseUser?.email && firebaseUser.email.toLowerCase() === resetEmail) {
        try {
          await signOut();
        } catch {
          // Non-fatal: user will still be prompted to sign in again
        }
      }
      setViewState('success');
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
          {viewState === 'verifying' && (
            <div className="py-8 text-center space-y-4">
              <div className="flex justify-center">
                <div className="w-12 h-12 rounded-2xl bg-[#38BDF8]/12 border border-[#38BDF8]/25 text-[#38BDF8] flex items-center justify-center">
                  <Loader2 className="w-6 h-6 animate-spin" />
                </div>
              </div>
              <h1 className="tp-page-title text-[#F8FAFC]">Verifying Reset Link</h1>
              <p className="text-sm text-[#94A3B8]">
                Please wait while we validate your secure password reset link with Firebase Authentication.
              </p>
            </div>
          )}

          {(viewState === 'expired' || viewState === 'invalid' || viewState === 'disabled' || viewState === 'network') && (
            <div className="space-y-5 text-center">
              <div className="flex justify-center">
                <div
                  className={`w-12 h-12 rounded-2xl flex items-center justify-center border ${
                    viewState === 'expired'
                      ? 'bg-amber-500/12 border-amber-500/30 text-amber-300'
                      : 'bg-rose-500/12 border-rose-500/30 text-rose-300'
                  }`}
                >
                  <AlertTriangle className="w-6 h-6" />
                </div>
              </div>

              <div className="space-y-2">
                <h1 className="tp-page-title text-[#F8FAFC]">
                  {viewState === 'expired'
                    ? 'Reset Link Expired'
                    : viewState === 'disabled'
                      ? 'Account Disabled'
                      : viewState === 'network'
                        ? 'Verification Interrupted'
                        : 'Invalid or Used Reset Link'}
                </h1>
                <p className="text-sm text-[#94A3B8] leading-relaxed">{stateError}</p>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                {viewState === 'network' && oobCode ? (
                  <button
                    type="button"
                    onClick={() => void runVerification(oobCode)}
                    className="cta-emerald-glow flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    Retry Verification
                  </button>
                ) : viewState === 'disabled' ? (
                  <button
                    type="button"
                    onClick={() => onNavigate('/contact')}
                    className="cta-emerald-glow flex-1 py-3 px-4 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold cursor-pointer"
                  >
                    Contact Support
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigate('/forgot-password')}
                    className="cta-emerald-glow flex-1 py-3 px-4 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold cursor-pointer"
                  >
                    Request New Reset Link
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('/login?mode=email')}
                  className="glass-btn py-3 px-4 rounded-xl text-sm font-medium text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
                >
                  Return to Sign In
                </button>
              </div>
            </div>
          )}

          {viewState === 'ready' && (
            <div>
              <div className="flex justify-center mb-5">
                <div className="w-12 h-12 rounded-2xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] flex items-center justify-center">
                  <Lock className="w-6 h-6" />
                </div>
              </div>

              <div className="text-center mb-6">
                <h1 className="tp-page-title text-[#F8FAFC] mb-2">Create a New Password</h1>
                <p className="text-sm text-[#94A3B8] leading-relaxed">
                  Choose a strong new password for{' '}
                  <span className="text-[#F8FAFC] font-medium break-all">{accountEmail}</span>.
                </p>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="mb-5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-start justify-between gap-3"
                >
                  <span>{formError}</span>
                  <button
                    type="button"
                    onClick={() => setFormError(null)}
                    className="text-rose-300 hover:text-white font-semibold shrink-0 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <div>
                  <label
                    htmlFor="new-password"
                    className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
                  >
                    New password
                  </label>
                  <div className="relative">
                    <input
                      id="new-password"
                      type={showNewPassword ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => {
                        setNewPassword(e.target.value);
                        if (formError) setFormError(null);
                      }}
                      placeholder="Create a strong password"
                      className="tp-input pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((v) => !v)}
                      aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                    >
                      {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  {newPassword.length > 0 && (
                    <div className="mt-2.5 space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#94A3B8]">Password strength</span>
                        <span
                          className={
                            pwStrength.score >= 5
                              ? 'text-[#00D98B] font-semibold'
                              : pwStrength.score >= 4
                                ? 'text-[#38BDF8] font-semibold'
                                : pwStrength.score >= 3
                                  ? 'text-amber-300 font-semibold'
                                  : 'text-rose-300 font-semibold'
                          }
                        >
                          {pwStrength.label}
                        </span>
                      </div>
                      <div className="grid grid-cols-5 gap-1">
                        {[1, 2, 3, 4, 5].map((segment) => (
                          <div
                            key={segment}
                            className={`h-1.5 rounded-full transition-colors ${
                              segment <= pwStrength.score
                                ? pwStrength.score >= 5
                                  ? 'bg-[#00D98B]'
                                  : pwStrength.score >= 4
                                    ? 'bg-[#38BDF8]'
                                    : pwStrength.score >= 3
                                      ? 'bg-amber-400'
                                      : 'bg-rose-400'
                                : 'bg-white/10'
                            }`}
                          />
                        ))}
                      </div>
                      <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] pt-0.5">
                        {[
                          { ok: pwStrength.checks.length, label: '8+ characters' },
                          { ok: pwStrength.checks.upper, label: 'Uppercase letter' },
                          { ok: pwStrength.checks.lower, label: 'Lowercase letter' },
                          { ok: pwStrength.checks.number, label: 'Number (0-9)' },
                          { ok: pwStrength.checks.symbol, label: 'Symbol (!@#$...)' },
                        ].map((item) => (
                          <li
                            key={item.label}
                            className={`flex items-center gap-1.5 ${
                              item.ok ? 'text-[#00D98B]' : 'text-[#64748B]'
                            }`}
                          >
                            {item.ok ? (
                              <Check className="w-3 h-3 shrink-0" />
                            ) : (
                              <X className="w-3 h-3 shrink-0" />
                            )}
                            <span>{item.label}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="confirm-new-password"
                    className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
                  >
                    Confirm new password
                  </label>
                  <div className="relative">
                    <input
                      id="confirm-new-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        if (formError) setFormError(null);
                      }}
                      placeholder="Repeat your new password"
                      className={`tp-input pr-10 ${
                        passwordsMismatch
                          ? 'border-rose-500/60 focus:border-rose-400'
                          : passwordsMatch
                            ? 'border-[#00D98B]/60 focus:border-[#00D98B]'
                            : ''
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      aria-label={showConfirmPassword ? 'Hide confirmation password' : 'Show confirmation password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {passwordsMismatch && (
                    <p className="mt-1.5 text-[11px] text-rose-300">Passwords do not match.</p>
                  )}
                  {passwordsMatch && (
                    <p className="mt-1.5 text-[11px] text-[#00D98B]">Passwords match.</p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={submitting || passwordsMismatch}
                  className="cta-emerald-glow w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {submitting ? 'Updating Password...' : 'Reset Password'}
                </button>
              </form>

              <div className="mt-6 p-3.5 rounded-xl bg-[#080F1B]/80 border border-white/[0.08] flex items-start gap-2.5 text-[11px] text-[#94A3B8] leading-relaxed">
                <ShieldCheck className="w-4 h-4 text-[#00D98B] shrink-0 mt-0.5" />
                <span>
                  Updating your password preserves your existing UID, profile, wallet balance, and transaction history. It does not change your assigned role or grant workplace access automatically.
                </span>
              </div>
            </div>
          )}

          {viewState === 'success' && (
            <div className="space-y-5 text-center">
              <div className="flex justify-center">
                <div className="w-12 h-12 rounded-2xl bg-[#00D98B]/15 border border-[#00D98B]/30 text-[#00D98B] flex items-center justify-center">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
              </div>
              <div className="space-y-2">
                <h1 className="tp-page-title text-[#F8FAFC]">Password Updated</h1>
                <p className="text-sm text-[#94A3B8] leading-relaxed">
                  Your TASKPAYCOM password has been reset securely. Return to Sign In and log in using your new password. Your profile, wallet, and transaction history remain intact.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/login?mode=email&reset=success')}
                className="cta-emerald-glow w-full py-3 px-4 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold cursor-pointer"
              >
                Continue to Sign In
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
