import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  CheckCircle2,
  Clock,
  HelpCircle,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { BRAND } from '../../config/brand';
import {
  ACCOUNT_LIFECYCLE_LABELS,
  computeRegistrationState,
  getRegistrationReference,
  getResendCooldownState,
  purgeStaleRegistrationStorage,
  recordEmailVerifiedTimestamp,
  recordResendAttempt,
} from '../../lib/registration';
import { DEFAULT_MEMBERSHIP_SETTINGS } from '../../lib/membership';
import type { UserProfile } from '../../types';
import type { ClientMembershipRecord, MembershipSettings } from '../../types/membershipReferral';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';

interface RegistrationSuccessPageProps {
  onViewStatus: () => void;
  onContactSupport: () => void;
  onEnterWorkplace?: () => void;
  onToast?: (type: 'success' | 'error', text: string) => void;
}

function fmtDate(iso?: string): string {
  if (!iso) return 'Just now';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function RegistrationSuccessPage({
  onViewStatus,
  onContactSupport,
  onEnterWorkplace,
  onToast,
}: RegistrationSuccessPageProps) {
  const { firebaseUser, profile: ctxProfile, privateProfile, refreshAccount, resendVerificationEmail, signOut } =
    useAuth();
  const [liveProfile, setLiveProfile] = useState<UserProfile | null>(ctxProfile);
  const [membership, setMembership] = useState<ClientMembershipRecord | null>(null);
  const [membershipSettings, setMembershipSettings] = useState<MembershipSettings>({
    ...DEFAULT_MEMBERSHIP_SETTINGS,
  });
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cooldownLeft, setCooldownLeft] = useState(0);

  const uid = firebaseUser?.uid || '';

  useEffect(() => {
    setLiveProfile(ctxProfile);
  }, [ctxProfile]);

  useEffect(() => {
    if (!uid) return;
    const unsubUser = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (snap.exists()) setLiveProfile(snap.data() as UserProfile);
      },
      () => undefined,
    );
    const unsubMem = onSnapshot(
      doc(db, 'clientMemberships', uid),
      (snap) => {
        setMembership(snap.exists() ? (snap.data() as ClientMembershipRecord) : null);
      },
      () => undefined,
    );
    const unsubSettings = onSnapshot(
      doc(db, 'membershipSettings', 'default'),
      (snap) => {
        if (snap.exists()) {
          setMembershipSettings({
            ...DEFAULT_MEMBERSHIP_SETTINGS,
            ...(snap.data() as Partial<MembershipSettings>),
          });
        }
      },
      () => undefined,
    );
    return () => {
      unsubUser();
      unsubMem();
      unsubSettings();
    };
  }, [uid]);

  useEffect(() => {
    if (!uid) return;
    const syncCooldown = () => {
      const state = getResendCooldownState(uid);
      setCooldownLeft(state.waitSeconds);
    };
    syncCooldown();
    const timer = window.setInterval(syncCooldown, 1000);
    return () => window.clearInterval(timer);
  }, [uid]);

  const computed = computeRegistrationState({
    firebaseEmailVerified: Boolean(firebaseUser?.emailVerified),
    profile: liveProfile,
    membership,
    membershipSettings,
  });

  const isActiveState =
    computed.lifecycleStatus === 'ACTIVE_REVIEW_PENDING' ||
    computed.lifecycleStatus === 'ACTIVE_VERIFIED';

  useEffect(() => {
    if (uid && computed.workplaceGranted && isActiveState && onEnterWorkplace) {
      purgeStaleRegistrationStorage(uid);
      onEnterWorkplace();
    }
  }, [uid, computed.workplaceGranted, isActiveState, onEnterWorkplace]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    setNotice(null);
    try {
      await refreshAccount();
      if (firebaseUser?.emailVerified && uid && !liveProfile?.emailVerifiedAt) {
        await recordEmailVerifiedTimestamp(uid);
      }
      setNotice('Status refreshed from Firebase Authentication and Cloud Firestore.');
      onToast?.('success', 'Registration status refreshed.');
    } catch {
      setError('Unable to refresh status right now. Please try again.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleResendVerification = async () => {
    if (!uid) return;
    const limitState = getResendCooldownState(uid);
    if (!limitState.allowed) {
      setError(
        limitState.remainingInHour === 0
          ? 'Hourly resend limit reached. Please wait before requesting another verification email.'
          : `Please wait ${limitState.waitSeconds}s before resending the verification email.`,
      );
      return;
    }
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const ok = await resendVerificationEmail();
      if (ok) {
        recordResendAttempt(uid);
        setCooldownLeft(getResendCooldownState(uid).waitSeconds);
        const msg = `Verification link sent to ${firebaseUser?.email}. Subject: Verify Your TASKPAY.COM Account. Check your inbox and spam folder.`;
        setNotice(msg);
        onToast?.('success', 'Verification email sent.');
      } else {
        setError('Could not resend verification email right now. Please try again shortly.');
      }
    } finally {
      setSending(false);
    }
  };

  const refNumber = getRegistrationReference(liveProfile);

  return (
    <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col relative overflow-x-clip">
      <AmbientBackdrop />

      <header className="sticky top-0 z-20 glass-nav px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <BrandMark />
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onViewStatus}
            className="glass-btn px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            Registration Status
          </button>
          <button
            type="button"
            onClick={signOut}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 flex items-start justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-3xl space-y-6">
          {/* Hero Confirmation Card */}
          <div className="glass-panel rounded-2xl p-6 sm:p-9 text-center space-y-4">
            <div className="w-16 h-16 rounded-2xl bg-[#00D98B]/15 border border-[#00D98B]/30 text-[#00D98B] flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg border text-xs font-semibold mx-auto"
              style={{ borderColor: 'rgba(0,217,139,0.3)', background: 'rgba(0,217,139,0.1)', color: '#00D98B' }}
            >
              Ref: {refNumber}
            </div>
            <h1 className="tp-page-title text-[#F8FAFC]">Registration Submitted Successfully!</h1>
            <p className="text-sm text-[#94A3B8] leading-relaxed max-w-xl mx-auto">
              Thank you for registering with TASKPAY.COM. Your submission is recorded and now moving through our secure verification, administrator review, and activation workflow.
            </p>
            <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
              <span className={`px-3 py-1 text-xs font-bold rounded-lg border ${computed.badgeTone}`}>
                {computed.label}
              </span>
              <span className="px-2.5 py-1 text-[11px] font-mono font-semibold rounded-lg border border-white/10 bg-white/[0.04] text-[#CBD5E1]">
                Status: {ACCOUNT_LIFECYCLE_LABELS[computed.lifecycleStatus]}
              </span>
            </div>
          </div>

          {notice && (
            <div className="p-3.5 rounded-xl bg-[#00D98B]/10 border border-[#00D98B]/25 text-xs text-[#00D98B]">
              {notice}
            </div>
          )}
          {error && (
            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
              {error}
            </div>
          )}

          {/* Real-Time 5-Step Progress Tracker */}
          <div className="glass-panel rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-[#F8FAFC]">Real-Time Registration Progress</h2>
                <p className="text-xs text-[#94A3B8] mt-0.5">
                  Updates automatically as verification, administrator review, and activation complete.
                </p>
              </div>
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void handleRefresh()}
                className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            <div className="space-y-3">
              {computed.steps.map((step) => {
                const icon =
                  step.state === 'done' ? (
                    <CheckCircle2 className="w-5 h-5 text-[#00D98B]" />
                  ) : step.state === 'error' ? (
                    <XCircle className="w-5 h-5 text-rose-400" />
                  ) : step.state === 'active' ? (
                    <Loader2 className="w-5 h-5 text-[#38BDF8] animate-spin" />
                  ) : step.state === 'not_required' ? (
                    <ShieldCheck className="w-5 h-5 text-[#00D98B]" />
                  ) : (
                    <Clock className="w-5 h-5 text-[#64748B]" />
                  );
                return (
                  <div
                    key={step.key}
                    className={`flex items-start gap-3.5 p-3.5 rounded-xl border ${
                      step.state === 'done' || step.state === 'not_required'
                        ? 'bg-[#00D98B]/[0.06] border-[#00D98B]/25'
                        : step.state === 'active'
                          ? 'bg-[#38BDF8]/[0.08] border-[#38BDF8]/30'
                          : step.state === 'error'
                            ? 'bg-rose-500/10 border-rose-500/30'
                            : 'bg-[#080F1B]/60 border-white/[0.06]'
                    }`}
                  >
                    <div className="shrink-0 mt-0.5">{icon}</div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-bold text-[#F8FAFC]">
                          {step.num}. {step.title}
                        </p>
                        {step.timestampIso && (
                          <span className="text-[11px] text-[#94A3B8]">{fmtDate(step.timestampIso)}</span>
                        )}
                      </div>
                      <p className="text-xs text-[#94A3B8] mt-0.5">{step.detail}</p>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-4 border-t border-white/[0.08] grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[11px]">
              {[
                { label: 'Account Created', value: computed.statuses.accountCreated ? 'Yes' : 'No', ok: computed.statuses.accountCreated },
                { label: 'Email Verified', value: computed.statuses.emailVerified ? 'Verified' : 'Pending', ok: computed.statuses.emailVerified },
                { label: 'Registration Status', value: computed.statuses.registrationStatus.replace(/_/g, ' '), ok: computed.statuses.registrationStatus === 'submitted' },
                { label: 'Admin Approval', value: computed.statuses.adminApprovalStatus.replace(/_/g, ' '), ok: computed.statuses.adminApprovalStatus === 'approved' || computed.statuses.adminApprovalStatus === 'legacy_approved' },
                { label: 'Activation Fee', value: computed.activationFeeLabel, ok: computed.statuses.activationStatus === 'off_waived' || computed.statuses.activationStatus === 'active' || computed.statuses.activationStatus === 'exempt' || computed.statuses.activationStatus === 'not_required' },
                { label: 'Workplace Access', value: computed.statuses.workplaceAccess.replace(/_/g, ' '), ok: computed.statuses.workplaceAccess === 'granted' },
              ].map((item) => (
                <div key={item.label} className="p-2.5 rounded-xl bg-[#080F1B]/70 border border-white/[0.06]">
                  <p className="text-[#64748B]">{item.label}</p>
                  <p className={`font-semibold capitalize mt-0.5 truncate ${item.ok ? 'text-[#00D98B]' : 'text-amber-300'}`}>
                    {item.value}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Registration Information Summary */}
          <div className="glass-panel rounded-2xl p-6 space-y-4">
            <h2 className="text-sm font-bold text-[#F8FAFC]">Registration Summary</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <p className="text-[#94A3B8]">Full Name</p>
                <p className="text-[#F8FAFC] font-semibold mt-0.5">{liveProfile?.displayName || '—'}</p>
              </div>
              <div>
                <p className="text-[#94A3B8]">Username</p>
                <p className="text-[#00D98B] font-semibold mt-0.5">
                  {liveProfile?.handle ? `@${liveProfile.handle}` : '—'}
                </p>
              </div>
              <div>
                <p className="text-[#94A3B8]">Email Address</p>
                <p className="text-[#F8FAFC] font-semibold mt-0.5 truncate">
                  {firebaseUser?.email || liveProfile?.email || '—'}
                </p>
              </div>
              <div>
                <p className="text-[#94A3B8]">Phone Number (private)</p>
                <p className="text-[#F8FAFC] font-semibold mt-0.5">{privateProfile?.phone || 'Saved securely'}</p>
              </div>
              <div>
                <p className="text-[#94A3B8]">Registration Reference</p>
                <p className="text-[#F8FAFC] font-mono font-semibold mt-0.5">{refNumber}</p>
              </div>
              <div>
                <p className="text-[#94A3B8]">Submission Date</p>
                <p className="text-[#F8FAFC] font-semibold mt-0.5">
                  {fmtDate(liveProfile?.registrationSubmittedAt)}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-[#64748B] pt-2 border-t border-white/[0.06]">
              Support enquiries: {BRAND.publicSupportEmail}. Your private contact and payout records are strictly protected.
            </p>
          </div>

          {/* Action Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {!firebaseUser?.emailVerified && (
              <>
                <button
                  type="button"
                  onClick={() => void handleRefresh()}
                  disabled={refreshing}
                  className="cta-emerald-glow inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  Verify Email (Refresh Status)
                </button>
                <button
                  type="button"
                  onClick={() => void handleResendVerification()}
                  disabled={sending || cooldownLeft > 0}
                  className="glass-btn inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-[#F8FAFC] text-sm font-medium disabled:opacity-60 cursor-pointer"
                >
                  <Mail className="w-4 h-4 text-[#38BDF8]" />
                  {sending
                    ? 'Sending...'
                    : cooldownLeft > 0
                      ? `Resend in ${cooldownLeft}s`
                      : 'Resend Verification Email'}
                </button>
              </>
            )}

            {computed.workplaceGranted && onEnterWorkplace && (
              <button
                type="button"
                onClick={onEnterWorkplace}
                className="cta-emerald-glow sm:col-span-2 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-bold cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                Enter My Workplace
              </button>
            )}

            <button
              type="button"
              onClick={onViewStatus}
              className="glass-btn inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-[#F8FAFC] text-sm font-medium cursor-pointer"
            >
              <Clock className="w-4 h-4 text-[#00D98B]" />
              View Registration Status
            </button>
            <button
              type="button"
              onClick={onContactSupport}
              className="glass-btn inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-[#CBD5E1] hover:text-[#F8FAFC] text-sm font-medium cursor-pointer"
            >
              <HelpCircle className="w-4 h-4 text-[#38BDF8]" />
              Contact Support
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
