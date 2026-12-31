import { useEffect, useState } from 'react';
import { LogOut, Mail, RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { BRAND } from '../../config/brand';
import { getResendCooldownState, recordResendAttempt } from '../../lib/registration';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';

interface AccountStatusGateProps {
  reason: 'unverified' | 'pending' | 'suspended' | 'disabled';
}

const COPY = {
  unverified: {
    title: 'Verify Your TASKPAY.COM Account',
    body: 'TASKPAY.COM requires a verified email address before opening onboarding or any protected workplace. Open the verification link sent to your inbox, then click Refresh status.',
    tone: 'text-amber-300 bg-amber-500/12 border-amber-500/25',
  },
  pending: {
    title: 'Account pending approval',
    body: 'Your account is currently awaiting review by the TASKPAY.COM administration team. You will be routed automatically once activated.',
    tone: 'text-[#38BDF8] bg-[#38BDF8]/12 border-[#38BDF8]/25',
  },
  suspended: {
    title: 'Account suspended',
    body: `Your access to TASKPAY.COM workplaces has been temporarily suspended. Contact ${BRAND.publicSupportEmail} if you believe this is an error.`,
    tone: 'text-rose-300 bg-rose-500/12 border-rose-500/25',
  },
  disabled: {
    title: 'Account disabled',
    body: `This account has been disabled and cannot open any protected workplace. Reach out to ${BRAND.publicSupportEmail} for assistance.`,
    tone: 'text-rose-300 bg-rose-500/12 border-rose-500/25',
  },
};

export function AccountStatusGate({ reason }: AccountStatusGateProps) {
  const { firebaseUser, signOut, refreshAccount, resendVerificationEmail, authError } = useAuth();
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [resentNotice, setResentNotice] = useState<string | null>(null);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const info = COPY[reason];

  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid || reason !== 'unverified') return;
    const sync = () => setCooldownLeft(getResendCooldownState(uid).waitSeconds);
    sync();
    const timer = window.setInterval(sync, 1000);
    return () => window.clearInterval(timer);
  }, [firebaseUser?.uid, reason]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setResentNotice(null);
    try {
      await refreshAccount();
    } finally {
      setRefreshing(false);
    }
  };

  const handleResend = async () => {
    const uid = firebaseUser?.uid || '';
    const limitState = getResendCooldownState(uid);
    if (!limitState.allowed) {
      setResentNotice(
        limitState.remainingInHour === 0
          ? 'Hourly resend limit reached. Please wait before trying again.'
          : `Please wait ${limitState.waitSeconds}s before requesting another verification email.`,
      );
      return;
    }
    setSending(true);
    setResentNotice(null);
    try {
      const ok = await resendVerificationEmail();
      if (ok) {
        if (uid) {
          recordResendAttempt(uid);
          setCooldownLeft(getResendCooldownState(uid).waitSeconds);
        }
        setResentNotice(`Verification link sent to ${firebaseUser?.email}. Check your inbox and spam folder.`);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#050A12] text-[#F8FAFC] relative overflow-x-clip">
      <AmbientBackdrop />

      <header className="sticky top-0 z-30 glass-nav h-16">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between">
          <BrandMark variant="public" />
          <span className="text-xs text-[#94A3B8] truncate max-w-[220px]">
            {firebaseUser?.email}
          </span>
        </div>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md glass-panel rounded-2xl p-8 text-center">
          <div className={`w-12 h-12 rounded-2xl border mx-auto mb-5 flex items-center justify-center ${info.tone}`}>
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="tp-page-title text-[#F8FAFC] mb-3">{info.title}</h1>
          <p className="text-sm text-[#94A3B8] leading-relaxed mb-6">{info.body}</p>

          {resentNotice && (
            <div className="mb-5 p-3 rounded-xl bg-[#00D98B]/10 border border-[#00D98B]/25 text-xs text-[#00D98B]">
              {resentNotice}
            </div>
          )}

          {authError && (
            <div className="mb-5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
              {authError}
            </div>
          )}

          <div className="space-y-3">
            {reason === 'unverified' && (
              <button
                type="button"
                onClick={handleResend}
                disabled={sending || cooldownLeft > 0}
                className="cta-emerald-glow w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] rounded-xl disabled:opacity-60 cursor-pointer"
              >
                <Mail className="w-4 h-4" />
                {sending
                  ? 'Sending link...'
                  : cooldownLeft > 0
                    ? `Resend in ${cooldownLeft}s`
                    : 'Resend verification email'}
              </button>
            )}

            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="glass-btn flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-[#F8FAFC] rounded-xl disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh status
              </button>
              <button
                type="button"
                onClick={signOut}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-rose-200 bg-rose-500/12 hover:bg-rose-500/20 border border-rose-500/25 rounded-xl transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Sign out
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
