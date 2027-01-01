import { useEffect, useState } from 'react';
import { Eye, EyeOff, Gift, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  evaluatePasswordStrength,
  normalizeUsername,
  type CountrySpec,
} from '../../config/locations';
import { AUTH_PORTALS, type AuthPortalId } from '../../config/authPortals';
import { normalizeReferralCode, validateReferralCode } from '../../lib/referrals';
import { CountrySelect } from '../shared/CountrySelect';
import { AuthPortalShell } from './AuthPortalShell';
import { PhoneNumberInput } from './PhoneNumberInput';

interface LoginPageProps {
  onNavigate: (path: string) => void;
  portalId?: AuthPortalId;
  initialMode?: AuthMode;
  resetSuccessBanner?: boolean;
}

export type AuthMode = 'signin' | 'register';

function GoogleGlyph() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M21.8 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.5a4.7 4.7 0 0 1-2.04 3.09v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.48Z"
      />
      <path
        fill="#34A853"
        d="M12 22c2.76 0 5.07-.91 6.76-2.47l-3.3-2.56c-.91.61-2.08.98-3.46.98-2.66 0-4.91-1.8-5.72-4.21H2.87v2.64A10 10 0 0 0 12 22Z"
      />
      <path
        fill="#FBBC05"
        d="M6.28 13.74a5.98 5.98 0 0 1 0-3.82V7.28H2.87a10 10 0 0 0 0 9.1l3.41-2.64Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.71c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.07 2.66 14.76 1.66 12 1.66A10 10 0 0 0 2.87 7.28l3.41 2.64C7.09 7.51 9.34 5.71 12 5.71Z"
      />
    </svg>
  );
}

export function LoginPage({
  onNavigate,
  portalId = 'client',
  initialMode = 'signin',
  resetSuccessBanner = false,
}: LoginPageProps) {
  const portal = AUTH_PORTALS[portalId];
  const {
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    signingIn,
    authError,
    clearAuthError,
  } = useAuth();

  // Registration is strictly permitted only when configured for the portal (Client only)
  const effectiveInitialMode: AuthMode =
    portal.allowRegistration && initialMode === 'register' ? 'register' : 'signin';

  const [mode, setMode] = useState<AuthMode>(effectiveInitialMode);
  const [showResetSuccess, setShowResetSuccess] = useState<boolean>(resetSuccessBanner);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [dialCode, setDialCode] = useState('+254');
  const [phoneLocal, setPhoneLocal] = useState('');
  const [country, setCountry] = useState('Kenya');
  const [countryCode, setCountryCode] = useState('KE');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [referralCode, setReferralCode] = useState(() => {
    try {
      const refParam = new URLSearchParams(window.location.search).get('ref');
      if (refParam) return normalizeReferralCode(refParam);
      const stored = window.localStorage.getItem('taskpaycom_pending_ref');
      return stored ? normalizeReferralCode(stored) : '';
    } catch {
      return '';
    }
  });
  const [referralHint, setReferralHint] = useState<{ valid: boolean; text: string } | null>(null);
  const [checkingRef, setCheckingRef] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [hasReturnWorkplaceLink] = useState(() => {
    try {
      const target = window.sessionStorage.getItem('tp_return_to_workplace') || '';
      return target.startsWith('/client?wlink=');
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!portal.allowRegistration) return;
    const clean = normalizeReferralCode(referralCode);
    if (!clean) {
      setReferralHint(null);
      return;
    }
    try {
      window.localStorage.setItem('taskpaycom_pending_ref', clean);
    } catch {
      // ignore
    }
    const timer = window.setTimeout(() => {
      if (clean.length < 4) {
        setReferralHint({ valid: false, text: 'Referral code looks too short.' });
        return;
      }
      setCheckingRef(true);
      void validateReferralCode(clean)
        .then((res) => {
          setReferralHint(
            res.valid
              ? { valid: true, text: `Valid code from ${res.record?.ownerName || 'a TASKPAY client'}.` }
              : { valid: false, text: res.error || 'Invalid referral code.' },
          );
        })
        .finally(() => setCheckingRef(false));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [referralCode, portal.allowRegistration]);

  const pwStrength = evaluatePasswordStrength(password);
  const isRegister = portal.allowRegistration && mode === 'register';

  const switchMode = (nextMode: AuthMode) => {
    if (nextMode === 'register' && !portal.allowRegistration) return;
    setMode(nextMode);
    setLocalError(null);
    setShowResetSuccess(false);
    clearAuthError();
    if (nextMode === 'signin') {
      setConfirmPassword('');
    }
  };

  const handleCountryChange = (spec: CountrySpec) => {
    setCountry(spec.name);
    setCountryCode(spec.code);
    if (spec.dialCode) {
      setDialCode(spec.dialCode);
    }
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    if (!email.trim().includes('@')) {
      setLocalError('Enter your registered email address.');
      return;
    }
    if (password.length < 6) {
      setLocalError('Enter your password (at least 6 characters).');
      return;
    }
    await signInWithEmail(email, password);
  };

  const handleEmailRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!portal.allowRegistration) return;
    setLocalError(null);
    clearAuthError();
    const cleanUser = normalizeUsername(username);
    if (fullName.trim().length < 2) {
      setLocalError('Enter your full legal name.');
      return;
    }
    if (!email.trim().includes('@')) {
      setLocalError('Enter a valid email address.');
      return;
    }
    if (phoneLocal.trim().length < 6) {
      setLocalError('Enter a valid phone number.');
      return;
    }
    if (cleanUser.length < 3) {
      setLocalError(
        'Choose a username of at least 3 characters (letters, numbers, dot, dash, or underscore).',
      );
      return;
    }
    if (pwStrength.score < 4) {
      setLocalError(
        'Password must be at least 8 characters and include uppercase, lowercase, a number, and a symbol.',
      );
      return;
    }
    if (password !== confirmPassword) {
      setLocalError('Passwords do not match.');
      return;
    }
    if (!acceptedTerms) {
      setLocalError(
        'Please confirm you have read and accept the Terms and Conditions (TP-GEN-001) and Client Privacy Policy (TP-GEN-002).',
      );
      return;
    }
    const cleanRef = normalizeReferralCode(referralCode);
    if (cleanRef) {
      const refCheck = await validateReferralCode(cleanRef);
      if (!refCheck.valid) {
        setLocalError(refCheck.error || 'The referral code entered is invalid.');
        return;
      }
    }
    await signUpWithEmail({
      fullName: fullName.trim(),
      email: email.trim().toLowerCase(),
      phone: `${dialCode} ${phoneLocal.trim()}`.trim(),
      country,
      username: cleanUser,
      password,
      acceptedTerms: true,
      referralCode: cleanRef || undefined,
    });
  };

  const activeError = localError || authError;
  const forgotPasswordPath =
    portal.id === 'client' ? '/forgot-password' : `/forgot-password?portal=${portal.id}`;

  return (
    <AuthPortalShell portal={portal} onNavigate={onNavigate}>
      {/* Portal Header */}
      <div className="mb-6 space-y-2">
        <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wider uppercase text-[#4ADE80]">
          {portal.id === 'client' ? (
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Lock className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{portal.label}</span>
        </div>

        <h1 className="font-heading text-2xl sm:text-[1.75rem] font-bold tracking-tight text-[#F8FAFC] leading-tight">
          {isRegister ? 'Create Client Account' : portal.welcomeTitle}
        </h1>

        <p className="text-xs sm:text-[13.5px] text-[#94A3B8] leading-relaxed">
          {isRegister
            ? 'Register with Google or email to start using TASKPAY.COM. Staff and Admin roles require an authorized invitation.'
            : portal.welcomeSubtitle}
        </p>
      </div>

      {/* Direct Workplace Link Sign-In Notice */}
      {hasReturnWorkplaceLink && (
        <div
          role="status"
          className="mb-5 p-3.5 rounded-xl bg-[#38BDF8]/10 border border-[#38BDF8]/30 text-xs text-[#BAE6FD]"
        >
          Sign in with your registered TASKPAY.COM account to open your direct workplace link. You will be taken straight to your workplace after verification.
        </div>
      )}

      {/* Password Reset Confirmation Banner */}
      {showResetSuccess && (
        <div
          role="status"
          className="mb-5 p-3.5 rounded-xl bg-[#22C55E]/10 border border-[#22C55E]/30 text-xs text-[#BBF7D0] flex items-start justify-between gap-3"
        >
          <span>Your password has been updated. Sign in below with your new password.</span>
          <button
            type="button"
            onClick={() => setShowResetSuccess(false)}
            className="text-[#4ADE80] hover:text-white font-semibold shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Error Banner */}
      {activeError && (
        <div
          role="alert"
          className="mb-5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-start justify-between gap-3"
        >
          <span>{activeError}</span>
          <button
            type="button"
            onClick={() => {
              setLocalError(null);
              clearAuthError();
            }}
            className="text-rose-300 hover:text-white font-semibold shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Google Authentication */}
      {portal.showGoogleAuth && (
        <>
          <button
            type="button"
            onClick={signInWithGoogle}
            disabled={signingIn}
            className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-xl bg-white hover:bg-[#F1F5F9] text-[#050A12] text-sm font-semibold transition-all shadow-sm disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            <GoogleGlyph />
            <span>{signingIn ? 'Verifying Google account...' : 'Continue with Google'}</span>
          </button>

          {isRegister && (
            <p className="mt-2 text-center text-[11px] text-[#94A3B8]">
              Google registration pre-fills your verified name, email, and profile photo.
            </p>
          )}

          <div className="my-5 flex items-center gap-3" aria-hidden="true">
            <span className="h-px flex-1 bg-white/[0.1]" />
            <span className="text-[11px] uppercase tracking-wider text-[#64748B] font-medium whitespace-nowrap">
              {isRegister ? 'or register with email' : 'or continue with email'}
            </span>
            <span className="h-px flex-1 bg-white/[0.1]" />
          </div>
        </>
      )}

      {/* Sign In or Client Registration Form */}
      {!isRegister ? (
        <form onSubmit={handleEmailSignIn} noValidate className="space-y-4">
          <div>
            <label
              htmlFor="login-email"
              className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
            >
              Email Address
            </label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (localError) setLocalError(null);
              }}
              placeholder="name@example.com"
              className="tp-auth-input"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-[#CBD5E1]"
              >
                Password
              </label>
              <button
                type="button"
                onClick={() => {
                  clearAuthError();
                  setLocalError(null);
                  onNavigate(forgotPasswordPath);
                }}
                className="text-xs font-medium text-[#4ADE80] hover:text-[#86EFAC] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22C55E] rounded cursor-pointer whitespace-nowrap"
              >
                Forgot Password?
              </button>
            </div>
            <div className="relative">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (localError) setLocalError(null);
                }}
                placeholder="Enter your password"
                autoComplete="current-password"
                className="tp-auth-input pr-11"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#F8FAFC] transition-colors cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={signingIn}
            className="cta-lime-emerald w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{signingIn ? 'Signing in...' : portal.primaryButtonLabel}</span>
          </button>

          {portal.allowRegistration ? (
            <p className="pt-2 text-center text-xs text-[#94A3B8]">
              Don’t have a client account?{' '}
              <button
                type="button"
                onClick={() => switchMode('register')}
                className="font-semibold text-[#4ADE80] hover:text-[#86EFAC] underline underline-offset-4 cursor-pointer"
              >
                Sign Up
              </button>
            </p>
          ) : (
            <div className="mt-4 p-3 rounded-xl bg-[#060B14]/80 border border-white/[0.08] text-[11px] text-[#94A3B8] leading-relaxed flex items-start gap-2.5">
              <Lock className="w-3.5 h-3.5 text-[#4ADE80] shrink-0 mt-0.5" />
              <span>{portal.restrictionNote}</span>
            </div>
          )}
        </form>
      ) : (
        <form onSubmit={handleEmailRegister} noValidate className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label
                htmlFor="reg-fullname"
                className="block text-xs font-medium text-[#CBD5E1] mb-1"
              >
                Full Legal Name *
              </label>
              <input
                id="reg-fullname"
                required
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                maxLength={100}
                placeholder="As shown on your payout account"
                className="tp-auth-input"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="reg-email"
                className="block text-xs font-medium text-[#CBD5E1] mb-1"
              >
                Email Address *
              </label>
              <input
                id="reg-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="tp-auth-input"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="reg-country"
                className="block text-xs font-medium text-[#CBD5E1] mb-1"
              >
                Country *
              </label>
              <CountrySelect
                id="reg-country"
                value={country}
                countryCode={countryCode}
                onChange={handleCountryChange}
                mode="country"
                variant="auth"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="reg-username"
                className="block text-xs font-medium text-[#CBD5E1] mb-1"
              >
                Username *
              </label>
              <input
                id="reg-username"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                maxLength={40}
                placeholder="e.g. wanjiku_m"
                className="tp-auth-input box-border h-[46px]"
              />
            </div>

            <div className="sm:col-span-2 min-w-0">
              <label
                htmlFor="reg-phone"
                className="block text-xs font-medium text-[#CBD5E1] mb-1"
              >
                Phone Number *
              </label>
              <PhoneNumberInput
                id="reg-phone"
                dialCode={dialCode}
                countryCode={countryCode}
                onDialCodeChange={setDialCode}
                onCountryChange={handleCountryChange}
                phoneLocal={phoneLocal}
                onPhoneLocalChange={setPhoneLocal}
                variant="auth"
                placeholder="700 000 000"
              />
            </div>

            <div>
              <label
                htmlFor="reg-password"
                className="block text-xs font-medium text-[#CBD5E1] mb-1"
              >
                Password *
              </label>
              <div className="relative">
                <input
                  id="reg-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="8+ chars, mixed"
                  className="tp-auth-input pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="reg-confirm-password"
                className="block text-xs font-medium text-[#CBD5E1] mb-1"
              >
                Confirm Password *
              </label>
              <input
                id="reg-confirm-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat password"
                className="tp-auth-input"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="reg-referral-code"
                className="flex items-center gap-1.5 text-xs font-medium text-[#CBD5E1] mb-1"
              >
                <Gift className="w-3.5 h-3.5 text-[#4ADE80]" />
                <span>Referral code (optional)</span>
              </label>
              <input
                id="reg-referral-code"
                type="text"
                value={referralCode}
                onChange={(e) => {
                  const nextVal = e.target.value.toUpperCase();
                  setReferralCode(nextVal);
                  if (!nextVal.trim()) {
                    try {
                      window.localStorage.removeItem('taskpaycom_pending_ref');
                    } catch {
                      // ignore
                    }
                  }
                }}
                maxLength={24}
                placeholder="e.g. TP-AB3K9Q"
                className="tp-auth-input font-mono tracking-wide"
              />
              {checkingRef && (
                <p className="mt-1 text-[11px] text-[#94A3B8]">Checking referral code...</p>
              )}
              {!checkingRef && referralHint && (
                <p
                  className={`mt-1 text-[11px] ${
                    referralHint.valid ? 'text-[#4ADE80]' : 'text-rose-300'
                  }`}
                >
                  {referralHint.text}
                </p>
              )}
            </div>
          </div>

          {password.length > 0 && (
            <div className="space-y-1.5 pt-0.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#94A3B8]">Password strength</span>
                <span
                  className={
                    pwStrength.score >= 5
                      ? 'text-[#4ADE80] font-semibold'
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
                {[1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    className={`h-1 rounded-full transition-colors ${
                      i <= pwStrength.score
                        ? pwStrength.score >= 5
                          ? 'bg-[#22C55E]'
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
            </div>
          )}

          <label className="flex items-start gap-2.5 text-xs text-[#CBD5E1] pt-1 cursor-pointer leading-relaxed">
            <input
              type="checkbox"
              checked={acceptedTerms}
              onChange={(e) => {
                setAcceptedTerms(e.target.checked);
                if (localError) setLocalError(null);
              }}
              className="mt-0.5 accent-[#22C55E] shrink-0"
              required
            />
            <span>
              I confirm that I am registering as a <strong>CLIENT</strong> and I have read and accept the{' '}
              <button
                type="button"
                onClick={() => onNavigate('/policies/TP-GEN-001')}
                className="text-[#4ADE80] hover:underline font-medium cursor-pointer"
              >
                Terms and Conditions
              </button>{' '}
              and{' '}
              <button
                type="button"
                onClick={() => onNavigate('/policies/TP-GEN-002')}
                className="text-[#4ADE80] hover:underline font-medium cursor-pointer"
              >
                Client Privacy Policy
              </button>
              .
            </span>
          </label>

          <button
            type="submit"
            disabled={signingIn}
            className="cta-lime-emerald w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{signingIn ? 'Creating account...' : 'Create Client Account'}</span>
          </button>

          <p className="pt-1.5 text-center text-xs text-[#94A3B8]">
            Already have an account?{' '}
            <button
              type="button"
              onClick={() => switchMode('signin')}
              className="font-semibold text-[#4ADE80] hover:text-[#86EFAC] underline underline-offset-4 cursor-pointer"
            >
              Sign In
            </button>
          </p>
        </form>
      )}

      {/* Subtle role verification note */}
      {portal.allowRegistration && (
        <p className="mt-5 pt-4 border-t border-white/[0.08] text-center text-[11px] text-[#64748B] leading-relaxed">
          {portal.restrictionNote}
        </p>
      )}
    </AuthPortalShell>
  );
}
