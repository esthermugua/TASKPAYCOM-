import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Edit3,
  HelpCircle,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { BRAND } from '../../config/brand';
import {
  CORRECTABLE_FIELDS,
  MANUAL_STATUS_BADGES,
  MANUAL_STATUS_DESCRIPTIONS,
  MANUAL_STATUS_LABELS,
  getRegistrationReference,
  getResendCooldownState,
  normalizeManualAccountStatus,
  purgeStaleRegistrationStorage,
  recordEmailVerifiedTimestamp,
  recordResendAttempt,
  resubmitClientCorrections,
} from '../../lib/registration';
import type { UserProfile } from '../../types';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';

interface RegistrationStatusViewProps {
  standalone?: boolean;
  onOpenActivation?: () => void;
  onContactSupport?: () => void;
  onEnterWorkplace?: () => void;
  onToast?: (type: 'success' | 'error', text: string) => void;
}

function fmtDate(iso?: string): string {
  if (!iso) return '—';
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

export function RegistrationStatusView({
  standalone = false,
  onContactSupport,
  onEnterWorkplace,
  onToast,
}: RegistrationStatusViewProps) {
  const {
    firebaseUser,
    profile: ctxProfile,
    privateProfile,
    refreshAccount,
    refreshPrivateProfile,
    resendVerificationEmail,
    signOut,
  } = useAuth();

  const [liveProfile, setLiveProfile] = useState<UserProfile | null>(ctxProfile);
  const [refreshing, setRefreshing] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [resubmitting, setResubmitting] = useState(false);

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
    return () => unsubUser();
  }, [uid]);

  useEffect(() => {
    if (!uid) return;
    const sync = () => setCooldownLeft(getResendCooldownState(uid).waitSeconds);
    sync();
    const timer = window.setInterval(sync, 1000);
    return () => window.clearInterval(timer);
  }, [uid]);

  useEffect(() => {
    if (!liveProfile?.correctionRequest || liveProfile.approvalStatus !== 'changes_requested') return;
    const next: Record<string, string> = {};
    for (const key of liveProfile.correctionRequest.affectedFields) {
      const spec = CORRECTABLE_FIELDS.find((f) => f.key === key);
      if (!spec) continue;
      if (spec.target === 'private') {
        next[key] = String((privateProfile as unknown as Record<string, unknown>)?.[key] || '');
      } else {
        next[key] = String((liveProfile as unknown as Record<string, unknown>)?.[key] || '');
      }
    }
    setFieldValues(next);
  }, [liveProfile?.correctionRequest, liveProfile?.approvalStatus, privateProfile]);

  const manualStatus = normalizeManualAccountStatus(liveProfile);
  const isActive = manualStatus === 'active';
  const refNumber = getRegistrationReference(liveProfile);
  const historyList = [...(liveProfile?.registrationHistory || [])].reverse();
  const hasReviewerAssigned = Boolean(liveProfile?.assignedReviewerUid);

  useEffect(() => {
    if (standalone && uid && isActive && onEnterWorkplace) {
      purgeStaleRegistrationStorage(uid);
      onEnterWorkplace();
    }
  }, [standalone, uid, isActive, onEnterWorkplace]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    setNotice(null);
    try {
      await refreshAccount();
      await refreshPrivateProfile();
      if (firebaseUser?.emailVerified && uid && !liveProfile?.emailVerifiedAt) {
        await recordEmailVerifiedTimestamp(uid);
      }
      setNotice(`Account status synchronized: ${MANUAL_STATUS_LABELS[manualStatus]}.`);
      onToast?.('success', 'Status refreshed.');
    } catch {
      setError('Unable to refresh status right now.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleResend = async () => {
    if (!uid) return;
    const state = getResendCooldownState(uid);
    if (!state.allowed) {
      setError(
        state.remainingInHour === 0
          ? 'Hourly resend limit reached. Please wait before trying again.'
          : `Please wait ${state.waitSeconds}s before requesting another link.`,
      );
      return;
    }
    setSendingEmail(true);
    setError(null);
    setNotice(null);
    try {
      const ok = await resendVerificationEmail();
      if (ok) {
        recordResendAttempt(uid);
        setCooldownLeft(getResendCooldownState(uid).waitSeconds);
        setNotice(`Verification link sent to ${firebaseUser?.email}.`);
        onToast?.('success', 'Verification email sent.');
      } else {
        setError('Could not send verification email right now.');
      }
    } finally {
      setSendingEmail(false);
    }
  };

  const handleResubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!liveProfile) return;
    setResubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await resubmitClientCorrections({
        client: liveProfile,
        privateProfile,
        fieldValues,
      });
      await refreshPrivateProfile();
      const msg = 'Updated information submitted. Your reviewer will continue reviewing your account.';
      setNotice(msg);
      onToast?.('success', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to resubmit information.';
      setError(msg);
      onToast?.('error', msg);
    } finally {
      setResubmitting(false);
    }
  };

  const progressSteps = [
    {
      num: 1,
      title: 'Registration Submitted',
      state: liveProfile?.onboardingComplete ? 'done' : 'active',
      detail: `Reference ${refNumber}${liveProfile?.registrationSubmittedAt ? ` · ${fmtDate(liveProfile.registrationSubmittedAt)}` : ''}`,
    },
    {
      num: 2,
      title: 'Email Confirmed',
      state: firebaseUser?.emailVerified ? 'done' : 'active',
      detail: firebaseUser?.emailVerified
        ? 'Your email address is verified.'
        : 'Open the verification link sent to your email address.',
    },
    {
      num: 3,
      title: 'Administrator / Assigned Staff Review',
      state:
        manualStatus === 'suspended' || manualStatus === 'rejected'
          ? 'error'
          : manualStatus === 'active'
            ? 'done'
            : manualStatus === 'under_review' || manualStatus === 'information_required' || hasReviewerAssigned
              ? 'active'
              : 'pending',
      detail:
        manualStatus === 'active'
          ? 'Your registration was reviewed and approved.'
          : manualStatus === 'information_required'
            ? 'Additional information is required before your account can be activated.'
            : manualStatus === 'under_review'
              ? 'An authorized reviewer is actively evaluating your registration.'
              : hasReviewerAssigned
                ? 'A reviewer has been assigned and will review your registration shortly.'
                : 'Awaiting assignment to an administrator or authorized staff reviewer.',
    },
    {
      num: 4,
      title: 'Account Activation & Workplace Access',
      state:
        manualStatus === 'active'
          ? 'done'
          : manualStatus === 'rejected' || manualStatus === 'suspended'
            ? 'error'
            : 'pending',
      detail:
        manualStatus === 'active'
          ? 'Your account is active. You have full access to the client workplace.'
          : manualStatus === 'rejected'
            ? 'Your registration was not approved for activation.'
            : manualStatus === 'suspended'
              ? 'Account access is currently suspended.'
              : 'You will be notified by email/notification as soon as your account is activated.',
    },
  ] as const;

  const body = (
    <div className="space-y-6">
      {/* Status Header Card */}
      <div className="glass-panel rounded-2xl p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-white/[0.1]">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
            {BRAND.publicName} · Account Activation Status
          </p>
          <h1 className="tp-page-title text-[#F8FAFC]">
            {manualStatus === 'pending_activation'
              ? 'Registration Confirmed — Awaiting Activation'
              : manualStatus === 'under_review'
                ? 'Registration Under Review'
                : manualStatus === 'information_required'
                  ? 'Additional Information Required'
                  : manualStatus === 'active'
                    ? 'Account Activated'
                    : manualStatus === 'rejected'
                      ? 'Registration Not Approved'
                      : 'Account Suspended'}
          </h1>
          <p className="text-xs text-[#94A3B8]">
            Reference: <span className="font-mono text-[#F8FAFC] font-semibold">{refNumber}</span>
            {liveProfile?.email ? ` · ${liveProfile.email}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <span className={`px-3.5 py-1.5 text-xs font-bold rounded-lg border ${MANUAL_STATUS_BADGES[manualStatus]}`}>
            {MANUAL_STATUS_LABELS[manualStatus]}
          </span>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Primary Status Explanation */}
      <div className="glass-panel rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
              manualStatus === 'active'
                ? 'bg-[#00D98B]/15 border-[#00D98B]/30 text-[#00D98B]'
                : manualStatus === 'under_review'
                  ? 'bg-[#38BDF8]/15 border-[#38BDF8]/30 text-[#38BDF8]'
                  : manualStatus === 'information_required'
                    ? 'bg-orange-500/15 border-orange-500/30 text-orange-300'
                    : manualStatus === 'pending_activation'
                      ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                      : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
            }`}
          >
            {manualStatus === 'active' ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : manualStatus === 'under_review' ? (
              <UserCheck className="w-5 h-5" />
            ) : manualStatus === 'information_required' ? (
              <Edit3 className="w-5 h-5" />
            ) : manualStatus === 'pending_activation' ? (
              <Clock className="w-5 h-5" />
            ) : (
              <AlertTriangle className="w-5 h-5" />
            )}
          </div>
          <div className="space-y-1">
            <p className="text-sm font-bold text-[#F8FAFC]">{MANUAL_STATUS_LABELS[manualStatus]}</p>
            <p className="text-xs text-[#CBD5E1]/90 leading-relaxed max-w-2xl">
              {MANUAL_STATUS_DESCRIPTIONS[manualStatus]}
            </p>
            {manualStatus === 'pending_activation' || manualStatus === 'under_review' || manualStatus === 'information_required' ? (
              <p className="text-[11px] text-[#94A3B8]">
                {manualStatus === 'information_required'
                  ? 'Review progress: Please review the requested items below or contact support to continue.'
                  : hasReviewerAssigned
                    ? 'Review progress: An authorized reviewer has been assigned to your registration.'
                    : 'Review progress: Your registration is queued for administrator assignment.'}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          {!firebaseUser?.emailVerified && (
            <button
              type="button"
              onClick={() => void handleResend()}
              disabled={sendingEmail || cooldownLeft > 0}
              className="cta-emerald-glow inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold disabled:opacity-60 cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5" />
              {sendingEmail ? 'Sending...' : cooldownLeft > 0 ? `Resend in ${cooldownLeft}s` : 'Resend Verification'}
            </button>
          )}
          {isActive && onEnterWorkplace && (
            <button
              type="button"
              onClick={onEnterWorkplace}
              className="cta-emerald-glow inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              Enter Client Workplace
            </button>
          )}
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

      {/* Missing Information Request Alert */}
      {liveProfile?.missingInfoRequest && manualStatus !== 'active' && manualStatus !== 'suspended' && (
        <div className="rounded-2xl p-5 bg-amber-500/10 border border-amber-500/30 space-y-2">
          <div className="flex items-center gap-2 text-amber-200 font-bold text-sm">
            <Edit3 className="w-4 h-4" />
            Additional Information Requested
          </div>
          <p className="text-xs text-amber-100/90 leading-relaxed">
            {liveProfile.missingInfoRequest.message}
          </p>
          {liveProfile.missingInfoRequest.requestedItems?.length > 0 && (
            <ul className="list-disc list-inside text-xs text-amber-200/90 space-y-0.5 pt-1">
              {liveProfile.missingInfoRequest.requestedItems.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-[#CBD5E1]/80 pt-1">
            To reply with requested details, contact{' '}
            <a href={`mailto:${BRAND.publicSupportEmail}`} className="text-[#38BDF8] hover:underline">
              {BRAND.publicSupportEmail}
            </a>{' '}
            quoting reference <span className="font-mono">{refNumber}</span>.
          </p>
        </div>
      )}

      {/* Rejection / Suspension Reason */}
      {(manualStatus === 'rejected' || manualStatus === 'suspended') && (
        <div className="rounded-2xl p-5 bg-rose-500/12 border border-rose-500/35 space-y-2">
          <div className="flex items-center gap-2 text-rose-200 font-bold text-sm">
            <AlertTriangle className="w-4 h-4" />
            {manualStatus === 'rejected' ? 'Rejection Reason' : 'Suspension Reason'}
          </div>
          <p className="text-xs text-rose-100/90 leading-relaxed">
            {manualStatus === 'rejected'
              ? liveProfile?.rejectionReason || liveProfile?.statusReason || 'No specific reason recorded.'
              : liveProfile?.suspensionReason || liveProfile?.statusReason || 'Contact support for assistance.'}
          </p>
          <p className="text-[11px] text-rose-200/80">
            Need help? Contact{' '}
            <a href={`mailto:${BRAND.publicSupportEmail}`} className="underline">
              {BRAND.publicSupportEmail}
            </a>{' '}
            quoting reference {refNumber}.
          </p>
        </div>
      )}

      {/* Corrections Form (when specific editable fields are flagged) */}
      {liveProfile?.approvalStatus === 'changes_requested' &&
        liveProfile.correctionRequest &&
        liveProfile.correctionRequest.affectedFields?.length > 0 && (
          <form onSubmit={(e) => void handleResubmit(e)} className="glass-panel rounded-2xl p-6 space-y-4 border border-amber-500/30">
            <div className="flex items-start gap-3">
              <Edit3 className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-bold text-[#F8FAFC]">
                  Update Requested Information (Round {liveProfile.correctionRequest.round})
                </h2>
                <p className="text-xs text-amber-200/90 mt-1 leading-relaxed">
                  {liveProfile.correctionRequest.instructions}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              {liveProfile.correctionRequest.affectedFields.map((fieldKey) => {
                const spec = CORRECTABLE_FIELDS.find((f) => f.key === fieldKey);
                if (!spec) return null;
                const val = fieldValues[fieldKey] ?? '';
                return (
                  <div key={fieldKey} className={spec.inputType === 'textarea' ? 'sm:col-span-2' : ''}>
                    <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                      {spec.label} {spec.required ? '*' : ''}
                    </label>
                    <input
                      type={spec.inputType === 'textarea' ? 'text' : spec.inputType}
                      value={val}
                      onChange={(e) => setFieldValues((prev) => ({ ...prev, [fieldKey]: e.target.value }))}
                      className="tp-input"
                    />
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={resubmitting}
                className="cta-emerald-glow inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold disabled:opacity-60 cursor-pointer"
              >
                {resubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                {resubmitting ? 'Submitting...' : 'Submit Updated Details'}
              </button>
            </div>
          </form>
        )}

      {/* Review Progress & Submitted Details Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="glass-panel rounded-2xl p-6 space-y-4">
          <h2 className="text-sm font-bold text-[#F8FAFC]">Activation Review Progress</h2>
          <div className="space-y-3">
            {progressSteps.map((step) => (
              <div
                key={step.num}
                className="flex items-start gap-3 p-3 rounded-xl bg-[#080F1B]/60 border border-white/[0.06]"
              >
                <div className="shrink-0 mt-0.5">
                  {step.state === 'done' ? (
                    <CheckCircle2 className="w-5 h-5 text-[#00D98B]" />
                  ) : step.state === 'error' ? (
                    <XCircle className="w-5 h-5 text-rose-400" />
                  ) : step.state === 'active' ? (
                    <Loader2 className="w-5 h-5 text-[#38BDF8] animate-spin" />
                  ) : (
                    <Clock className="w-5 h-5 text-[#64748B]" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#F8FAFC]">
                    {step.num}. {step.title}
                  </p>
                  <p className="text-xs text-[#94A3B8] mt-0.5 leading-relaxed">{step.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-6 space-y-4">
          <h2 className="text-sm font-bold text-[#F8FAFC]">Submitted Account Summary</h2>
          <dl className="divide-y divide-white/[0.06] text-xs">
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#94A3B8]">Full Name</dt>
              <dd className="text-[#F8FAFC] font-medium text-right">{liveProfile?.displayName || '—'}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#94A3B8]">Email Address</dt>
              <dd className="text-[#F8FAFC] font-medium text-right truncate">{liveProfile?.email || firebaseUser?.email || '—'}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#94A3B8]">Phone Number</dt>
              <dd className="text-[#F8FAFC] font-medium text-right">{liveProfile?.contactPhone || privateProfile?.phone || '—'}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#94A3B8]">Location</dt>
              <dd className="text-[#F8FAFC] font-medium text-right">
                {[liveProfile?.city, liveProfile?.country].filter(Boolean).join(', ') || '—'}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#94A3B8]">Reviewer Status</dt>
              <dd className="text-[#38BDF8] font-medium text-right">
                {manualStatus === 'active'
                  ? 'Approved'
                  : hasReviewerAssigned
                    ? 'Reviewer Assigned'
                    : 'Awaiting Assignment'}
              </dd>
            </div>
          </dl>

          <div className="pt-2 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-[11px] text-[#94A3B8]">
              Support: <span className="text-[#F8FAFC]">{BRAND.publicSupportEmail}</span>
            </p>
            <button
              type="button"
              onClick={() => (onContactSupport ? onContactSupport() : window.location.assign('/contact'))}
              className="glass-btn inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5 text-[#38BDF8]" />
              Contact Support
            </button>
          </div>
        </div>
      </div>

      {/* Event History */}
      {historyList.length > 0 && (
        <div className="glass-panel rounded-2xl p-6 space-y-3">
          <h2 className="text-sm font-bold text-[#F8FAFC]">Activation &amp; Review History</h2>
          <div className="divide-y divide-white/[0.06]">
            {historyList.map((entry) => (
              <div key={entry.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-semibold text-[#F8FAFC]">{entry.title}</p>
                  <p className="text-[#94A3B8] mt-0.5">{entry.detail}</p>
                </div>
                <span className="text-[11px] text-[#64748B] shrink-0">{fmtDate(entry.timestampIso)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  if (!standalone) return body;

  return (
    <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col relative overflow-x-clip">
      <AmbientBackdrop />
      <header className="sticky top-0 z-20 glass-nav px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <BrandMark variant="public" />
        <button
          type="button"
          onClick={() => void signOut()}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          Sign out
        </button>
      </header>
      <main className="relative z-10 flex-1 max-w-4xl w-full mx-auto px-4 py-8 sm:py-10">{body}</main>
    </div>
  );
}
