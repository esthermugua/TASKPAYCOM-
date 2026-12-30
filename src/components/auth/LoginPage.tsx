import { useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Mail, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  COUNTRIES,
  DIAL_CODES,
  evaluatePasswordStrength,
  normalizeUsername,
} from '../../config/locations';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';

interface LoginPageProps {
  onNavigate: (path: string) => void;
  initialMode?: AuthMode;
  resetSuccessBanner?: boolean;
}

export type AuthMode = 'signin' | 'register';

function GoogleGlyph() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M21.8 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.5a4.7 4.7 0 0 1-2.04 3.09v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.48Z"
      />
      <path
        fill="currentColor"
        d="M12 22c2.76 0 5.07-.91 6.76-2.47l-3.3-2.56c-.91.61-2.08.98-3.46.98-2.66 0-4.91-1.8-5.72-4.21H2.87v2.64A10 10 0 0 0 12 22Z"
      />
      <path
        fill="currentColor"
        d="M6.28 13.74a5.98 5.98 0 0 1 0-3.82V7.28H2.87a10 10 0 0 0 0 9.1l3.41-2.64Z"
      />
      <path
        fill="currentColor"
        d="M12 5.71c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.07 2.66 14.76 1.66 12 1.66A10 10 0 0 0 2.87 7.28l3.41 2.64C7.09 7.51 9.34 5.71 12 5.71Z"
      />
    </svg>
  );
}

export function LoginPage({
  onNavigate,
  initialMode = 'signin',
  resetSuccessBanner = false,
}: LoginPageProps) {
  const {
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    signingIn,
    authError,
    clearAuthError,
  } = useAuth();

  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [showResetSuccess, setShowResetSuccess] = useState<boolean>(resetSuccessBanner);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [dialCode, setDialCode] = useState('+254');
  const [phoneLocal, setPhoneLocal] = useState('');
  const [country, setCountry] = useState('Kenya');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const pwStrength = evaluatePasswordStrength(password);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setLocalError(null);
    setShowResetSuccess(false);
    clearAuthError();
    if (nextMode === 'signin') {
      setConfirmPassword('');
    }
  };

  const handleCountryChange = (nextCountry: string) => {
    setCountry(nextCountry);
    const match = COUNTRIES.find((c) => c.name === nextCountry);
    if (match && match.dialCode !== '+') {
      setDialCode(match.dialCode);
    }
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    if (!email.includes('@') || password.length < 6) {
      setLocalError('Enter your registered email address and password.');
      return;
    }
    await signInWithEmail(email, password);
  };

  const handleEmailRegister = async (e: React.FormEvent) => {
    e.preventDefault();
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
      setLocalError('Choose a username of at least 3 characters (letters, numbers, dot, dash, or underscore).');
      return;
    }
    if (pwStrength.score < 4) {
      setLocalError('Password must be at least 8 characters and include uppercase, lowercase, a number, and a symbol.');
      return;
    }
    if (password !== confirmPassword) {
      setLocalError('Passwords do not match.');
      return;
    }
    await signUpWithEmail({
      fullName: fullName.trim(),
      email: email.trim().toLowerCase(),
      phone: `${dialCode} ${phoneLocal.trim()}`.trim(),
      country,
      username: cleanUser,
      password,
    });
  };

  const activeError = localError || authError;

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
            onClick={() => onNavigate('/')}
            className="glass-btn inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to homepage
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-lg glass-panel rounded-2xl p-6 sm:p-9">
          <div className="flex justify-center mb-5">
            <div className="w-12 h-12 rounded-2xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>
          </div>

          <div className="text-center mb-6">
            <h1 className="tp-page-title text-[#F8FAFC] mb-2">
              {mode === 'signin'
                ? 'Sign in to your TASKPAYCOM account'
                : 'Create your TASKPAYCOM account'}
            </h1>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              {mode === 'signin'
                ? 'Use Google or your registered email and password. Your account type and permissions are recognized automatically.'
                : 'Register with Google or email to create a Client account and continue to the 5-step onboarding. Staff and Admin roles require an authorized invitation.'}
            </p>
          </div>

          {/* Integrated panel switcher: stays strictly inside the same authentication card */}
          <div className="grid grid-cols-2 gap-1 p-1 mb-6 bg-[#080F1B]/80 border border-white/[0.08] rounded-xl text-xs font-medium">
            <button
              type="button"
              onClick={() => switchMode('signin')}
              aria-pressed={mode === 'signin'}
              className={`py-2.5 px-3 rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'signin'
                  ? 'bg-[#00D98B] text-[#050A12] font-semibold'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              aria-pressed={mode === 'register'}
              className={`py-2.5 px-3 rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'register'
                  ? 'bg-[#00D98B] text-[#050A12] font-semibold'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              Create Account
            </button>
          </div>

          {showResetSuccess && (
            <div className="mb-5 p-3.5 rounded-xl bg-[#00D98B]/10 border border-[#00D98B]/30 text-xs text-[#A7F3D0] flex items-start justify-between gap-3">
              <span>Your password has been updated. Sign in below with your new password.</span>
              <button
                type="button"
                onClick={() => setShowResetSuccess(false)}
                className="text-[#00D98B] hover:text-white font-semibold shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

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

          {/* Google Authentication: directly available in BOTH Sign In and Registration modes */}
          <button
            type="button"
            onClick={signInWithGoogle}
            disabled={signingIn}
            className="w-full flex items-center justify-center gap-3 px-5 py-3 rounded-xl bg-white hover:bg-[#F1F5F9] text-[#050A12] text-sm font-semibold transition-all shadow-sm disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            <GoogleGlyph />
            {signingIn ? 'Verifying Google account...' : 'Continue with Google'}
          </button>

          {mode === 'register' && (
            <p className="mt-2.5 text-center text-[11px] text-[#94A3B8]">
              Google registration skips re-entering your verified name, email, and profile photo during onboarding.
            </p>
          )}

          <div className="my-5 flex items-center gap-3" aria-hidden="true">
            <span className="h-px flex-1 bg-white/[0.1]" />
            <span className="text-[11px] uppercase tracking-wider text-[#64748B] font-medium whitespace-nowrap">
              {mode === 'signin' ? 'or sign in with email' : 'or register with email'}
            </span>
            <span className="h-px flex-1 bg-white/[0.1]" />
          </div>

          {mode === 'signin' ? (
            <div className="space-y-4">
              <form onSubmit={handleEmailSignIn} className="space-y-4">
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
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="tp-input"
                  />
                </div>
                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-medium text-[#CBD5E1] mb-1.5"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      autoComplete="current-password"
                      className="tp-input pr-10"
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
                  <div className="mt-2 flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        clearAuthError();
                        setLocalError(null);
                        onNavigate('/forgot-password');
                      }}
                      className="text-xs font-medium text-[#00D98B] hover:text-[#0BE897] underline underline-offset-4 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D98B] rounded cursor-pointer"
                    >
                      Forgot Password?
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={signingIn}
                  className="cta-emerald-glow w-full py-3 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                >
                  {signingIn ? 'Signing in...' : 'Sign In'}
                </button>
              </form>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className="glass-btn w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-semibold text-[#F8FAFC] hover:text-[#00D98B] transition-colors cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5" />
                  Register with Email
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleEmailRegister} className="space-y-3.5">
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
                    className="tp-input"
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
                    placeholder="you@example.com"
                    className="tp-input"
                  />
                </div>
                <div>
                  <label
                    htmlFor="reg-country"
                    className="block text-xs font-medium text-[#CBD5E1] mb-1"
                  >
                    Country *
                  </label>
                  <select
                    id="reg-country"
                    value={country}
                    onChange={(e) => handleCountryChange(e.target.value)}
                    className="tp-input"
                  >
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.name} className="bg-[#080F1B]">
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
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
                    className="tp-input"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="reg-phone"
                    className="block text-xs font-medium text-[#CBD5E1] mb-1"
                  >
                    Phone Number *
                  </label>
                  <div className="flex gap-2">
                    <select
                      aria-label="Country dial code"
                      value={dialCode}
                      onChange={(e) => setDialCode(e.target.value)}
                      className="tp-input w-36 shrink-0"
                    >
                      {DIAL_CODES.map((d) => (
                        <option key={d.label} value={d.code} className="bg-[#080F1B]">
                          {d.label}
                        </option>
                      ))}
                    </select>
                    <input
                      id="reg-phone"
                      type="tel"
                      required
                      autoComplete="tel-national"
                      value={phoneLocal}
                      onChange={(e) => setPhoneLocal(e.target.value)}
                      maxLength={20}
                      placeholder="700 000 000"
                      className="tp-input flex-1"
                    />
                  </div>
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
                      className="tp-input pr-10"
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
                    className="tp-input"
                  />
                </div>
              </div>

              {password.length > 0 && (
                <div className="space-y-1.5 pt-1">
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
                    {[1, 2, 3, 4, 5].map((i) => (
                      <div
                        key={i}
                        className={`h-1 rounded-full ${
                          i <= pwStrength.score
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
                </div>
              )}

              <button
                type="submit"
                disabled={signingIn}
                className="cta-emerald-glow w-full py-3 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
              >
                {signingIn ? 'Creating account...' : 'Create Client Account & Verify Email'}
              </button>

              <p className="pt-2 text-center text-xs text-[#94A3B8]">
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="font-semibold text-[#00D98B] hover:text-[#0BE897] underline underline-offset-4 cursor-pointer"
                >
                  Return to Sign In
                </button>
              </p>
            </form>
          )}

          <p className="mt-6 text-center text-xs text-[#94A3B8] leading-relaxed">
            Access roles and permissions are verified strictly against the central Firestore registry after authentication.
          </p>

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
