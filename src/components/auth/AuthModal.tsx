import { ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { BrandMark } from '../BrandMark';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
}

export function AuthModal({ open, onClose }: AuthModalProps) {
  const { signInWithGoogle, signingIn, authError, clearAuthError } = useAuth();

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#050A12]/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        className="w-full max-w-md glass-panel rounded-2xl p-8 relative"
      >
        <button
          type="button"
          onClick={() => {
            clearAuthError();
            onClose();
          }}
          aria-label="Close sign in dialog"
          className="absolute top-4 right-4 p-2 text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/5 rounded-lg cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="mb-6">
          <BrandMark />
        </div>

        <h2 id="auth-modal-title" className="tp-page-title text-[#F8FAFC] mb-2">
          Sign in to your account
        </h2>
        <p className="text-sm text-[#94A3B8] leading-relaxed mb-6">
          Continue with your verified Google account to access your TASKPAYCOM workspace, video queue, and Paystack wallet. New clients complete a quick one-time onboarding profile.
        </p>

        {authError && (
          <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
            {authError}
          </div>
        )}

        <button
          type="button"
          disabled={signingIn}
          onClick={async () => {
            await signInWithGoogle();
            onClose();
          }}
          className="cta-emerald-glow w-full flex items-center justify-center gap-3 py-3 px-4 bg-[#00D98B] hover:bg-[#0BE897] disabled:opacity-60 text-[#050A12] text-sm font-semibold rounded-xl transition-colors cursor-pointer"
        >
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#050A12" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
            <path fill="#050A12" opacity="0.82" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
            <path fill="#050A12" opacity="0.65" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
            <path fill="#050A12" opacity="0.9" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
          </svg>
          {signingIn ? 'Opening Google Sign-In...' : 'Continue with Google'}
        </button>

        <div className="mt-6 pt-5 border-t border-white/[0.08] flex items-start gap-2.5 text-xs text-[#94A3B8]">
          <ShieldCheck className="w-4 h-4 text-[#00D98B] shrink-0 mt-0.5" />
          <span>
            Authenticated via Firebase Auth with isolated private banking profiles. Verified Super Admin accounts unlock the Operations Console automatically.
          </span>
        </div>
      </div>
    </div>
  );
}
