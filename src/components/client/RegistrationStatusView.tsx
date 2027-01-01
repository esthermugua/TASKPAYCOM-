import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  Edit3,
  HelpCircle,
  Loader2,
  LogOut,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { BRAND } from '../../config/brand';
import { authedFetch } from '../../lib/apiAuth';
import {
  ACCOUNT_LIFECYCLE_LABELS,
  CORRECTABLE_FIELDS,
  computeRegistrationState,
  getRegistrationReference,
  getResendCooldownState,
  purgeStaleRegistrationStorage,
  recordEmailVerifiedTimestamp,
  recordResendAttempt,
  resubmitClientCorrections,
} from '../../lib/registration';
import { DEFAULT_MEMBERSHIP_SETTINGS } from '../../lib/membership';
import {
  autoActivateClientAccount,
  recordClientPoliciesViaBackend,
} from '../../lib/activationChecklist';
import { loadUserAcceptances } from '../../lib/policyAcceptance';
import { POLICY_DEFAULT_VERSION } from '../../data/policies/types';
import type { UserProfile } from '../../types';
import type { ClientMembershipRecord, MembershipSettings } from '../../types/membershipReferral';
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
  onOpenActivation,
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
  const [membership, setMembership] = useState<ClientMembershipRecord | null>(null);
  const [membershipSettings, setMembershipSettings] = useState<MembershipSettings>({
    ...DEFAULT_MEMBERSHIP_SETTINGS,
  });
  const [refreshing, setRefreshing] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [resubmitting, setResubmitting] = useState(false);
  const [policyDocsState, setPolicyDocsState] = useState<{
    checked: boolean;
    termsRecorded: boolean;
    privacyRecorded: boolean;
  }>({ checked: false, termsRecorded: true, privacyRecorded: true });
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);
  const [savingPolicies, setSavingPolicies] = useState(false);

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
    if (!uid || !firebaseUser?.emailVerified) {
      setPolicyDocsState({ checked: false, termsRecorded: true, privacyRecorded: true });
      return;
    }
    let cancelled = false;
    void loadUserAcceptances(uid)
      .then((records) => {
        if (cancelled) return;
        const termsRecorded = records.some((r) => r.policyId === 'TP-GEN-001' && r.status === 'accepted');
        const privacyRecorded = records.some((r) => r.policyId === 'TP-GEN-002' && r.status === 'accepted');
        setPolicyDocsState({ checked: true, termsRecorded, privacyRecorded });
      })
      .catch(() => {
        if (!cancelled) {
          setPolicyDocsState({ checked: true, termsRecorded: true, privacyRecorded: true });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [uid, firebaseUser?.emailVerified]);

  useEffect(() => {
    if (!uid) return;
    const sync = () => setCooldownLeft(getResendCooldownState(uid).waitSeconds);
    sync();
    const timer = window.setInterval(sync, 1000);
    return () => window.clearInterval(timer);
  }, [uid]);

  // Seed correction form values whenever a correction request is active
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
    if (standalone && uid && computed.workplaceGranted && isActiveState && onEnterWorkplace) {
      purgeStaleRegistrationStorage(uid);
      onEnterWorkplace();
    }
  }, [standalone, uid, computed.workplaceGranted, isActiveState, onEnterWorkplace]);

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
      // Verify server-side eligibility using Firebase ID token
      try {
        const res = await authedFetch('/api/registration/access-check', {
          method: 'POST',
          body: JSON.stringify({
            displayName: liveProfile?.displayName,
            termsAccepted: Boolean(liveProfile?.termsAccepted),
            privacyAccepted: Boolean(liveProfile?.privacyAccepted),
            onboardingComplete: Boolean(liveProfile?.onboardingComplete),
            approvalStatus: liveProfile?.approvalStatus,
            accountStatus: liveProfile?.status,
            accountLifecycleStatus: liveProfile?.accountLifecycleStatus,
            postActivationReviewStatus: liveProfile?.postActivationReviewStatus,
          }),
        });
        if (res.ok) {
          const check = (await res.json()) as { allowed?: boolean; lifecycleStatus?: string };
          setNotice(
            check.allowed
              ? `Status verified: your account is ${check.lifecycleStatus || computed.lifecycleStatus} and ready for the Client Workplace.`
              : `Status synchronized with Firebase Authentication and Cloud Firestore (${check.lifecycleStatus || computed.lifecycleStatus}).`,
          );
          onToast?.('success', 'Status refreshed.');
          return;
        }
      } catch {
        // Offline or server check unavailable — fall back to Firestore sync message
      }
      setNotice('Status synchronized with Firebase Authentication and Cloud Firestore.');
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
        setNotice(`Verification link sent to ${firebaseUser?.email}. Check your inbox and spam folder.`);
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
      const msg = 'Corrections resubmitted successfully. Your registration is back under administrator review.';
      setNotice(msg);
      onToast?.('success', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to resubmit corrections.';
      setError(msg);
      onToast?.('error', msg);
    } finally {
      setResubmitting(false);
    }
  };

  const handleCompletePolicies = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!liveProfile || !uid || !acceptTerms || !acceptPrivacy) return;
    setSavingPolicies(true);
    setError(null);
    setNotice(null);
    try {
      const rec = await recordClientPoliciesViaBackend({
        termsVersion: liveProfile.termsVersion || POLICY_DEFAULT_VERSION,
        privacyVersion: liveProfile.privacyVersion || POLICY_DEFAULT_VERSION,
        event: 'reacceptance',
      });
      if (!rec.recorded) {
        const msg = rec.error || 'Unable to record your policy acceptance right now.';
        setError(msg);
        onToast?.('error', msg);
        return;
      }
      setPolicyDocsState({ checked: true, termsRecorded: true, privacyRecorded: true });
      await refreshAccount();
      const act = await autoActivateClientAccount({
        uid,
        email: liveProfile.email || firebaseUser?.email || '',
        profile: {
          ...liveProfile,
          termsAccepted: true,
          privacyAccepted: true,
          termsVersion: rec.termsVersion || POLICY_DEFAULT_VERSION,
          privacyVersion: rec.privacyVersion || POLICY_DEFAULT_VERSION,
        },
      });
      if (act.activated) {
        const msg = 'Terms & Privacy Policy recorded. Your account is now active — welcome to TASKPAY.COM!';
        setNotice(msg);
        onToast?.('success', msg);
        await refreshAccount();
        onEnterWorkplace?.();
      } else {
        const msg = 'Policy acceptance recorded. Complete any remaining essential requirement shown below to activate.';
        setNotice(msg);
        onToast?.('success', msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save policy acceptance.';
      setError(msg);
      onToast?.('error', msg);
    } finally {
      setSavingPolicies(false);
    }
  };

  const needsPolicyCompletion =
    Boolean(firebaseUser?.emailVerified) &&
    liveProfile?.role === 'client' &&
    liveProfile?.status !== 'suspended' &&
    liveProfile?.status !== 'disabled' &&
    liveProfile?.approvalStatus !== 'rejected' &&
    !isActiveState &&
    (
      !liveProfile?.termsAccepted ||
      !liveProfile?.privacyAccepted ||
      (policyDocsState.checked && (!policyDocsState.termsRecorded || !policyDocsState.privacyRecorded))
    );

  const refNumber = getRegistrationReference(liveProfile);
  const historyList = [...(liveProfile?.registrationHistory || [])].reverse();

  const body = (
    <div className="space-y-6">
      {/* Header Card */}
      <div className="glass-panel rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
            Client Registration Status Centre
          </p>
          <h1 className="tp-page-title text-[#F8FAFC]">Registration Status</h1>
          <p className="text-xs text-[#94A3B8]">
            Reference: <span className="font-mono text-[#F8FAFC] font-semibold">{refNumber}</span>
            {liveProfile?.registrationSubmittedAt ? ` · Submitted ${fmtDate(liveProfile.registrationSubmittedAt)}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className={`px-3 py-1.5 text-xs font-bold rounded-lg border ${computed.badgeTone}`}>
            {computed.label}
          </span>
          <span className="px-2.5 py-1.5 text-[11px] font-mono font-semibold rounded-lg border border-white/10 bg-white/[0.04] text-[#CBD5E1]">
            {ACCOUNT_LIFECYCLE_LABELS[computed.lifecycleStatus]}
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

      {/* Stage Guidance Banner */}
      <div className="glass-panel rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-sm font-bold text-[#F8FAFC]">{computed.label}</p>
          <p className="text-xs text-[#94A3B8] leading-relaxed">{computed.description}</p>
          <p className="text-[11px] text-[#64748B]">
            Administrative statuses are read-only for clients and updated strictly by verified TASKPAY.COM workflows.
          </p>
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
          {(computed.status === 'approved_awaiting_activation' || computed.status === 'activation_payment_pending') &&
            onOpenActivation && (
              <button
                type="button"
                onClick={onOpenActivation}
                className="cta-emerald-glow inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                Activate Your TASKPAY.COM Account
              </button>
            )}
          {computed.workplaceGranted && onEnterWorkplace && (
            <button
              type="button"
              onClick={onEnterWorkplace}
              className="cta-emerald-glow inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Enter My Workplace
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

      {/* Rejected / Suspended Reason Alert */}
      {(computed.status === 'rejected' || computed.status === 'suspended') && (
        <div className="rounded-2xl p-5 bg-rose-500/12 border border-rose-500/35 space-y-2">
          <div className="flex items-center gap-2 text-rose-200 font-bold text-sm">
            <AlertTriangle className="w-4 h-4" />
            {computed.status === 'rejected' ? 'Rejection Reason' : 'Suspension Reason'}
          </div>
          <p className="text-xs text-rose-100/90 leading-relaxed">
            {computed.status === 'rejected'
              ? liveProfile?.rejectionReason || liveProfile?.statusReason || 'No specific reason recorded.'
              : liveProfile?.suspensionReason || liveProfile?.statusReason || 'Contact support for details.'}
          </p>
          <p className="text-[11px] text-rose-200/80">
            Need help? Contact {BRAND.publicSupportEmail} quoting reference {refNumber}.
          </p>
        </div>
      )}

      {/* Safe existing-client Terms & Privacy Policy completion card */}
      {needsPolicyCompletion && (
        <form onSubmit={(e) => void handleCompletePolicies(e)} className="glass-panel rounded-2xl p-6 space-y-4 border border-[#00D98B]/30">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-[#00D98B] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-[#F8FAFC]">
                Complete Terms &amp; Privacy Acceptance
              </h2>
              <p className="text-xs text-[#94A3B8] mt-1 leading-relaxed">
                Your existing account and data are completely preserved. Confirm both agreements below to save your verified acceptance records (version <span className="font-mono text-[#CBD5E1]">v{liveProfile?.termsVersion || POLICY_DEFAULT_VERSION}</span>) and unlock automatic activation into your workplace.
              </p>
            </div>
          </div>
          <div className="space-y-2.5 pt-1">
            <label className="flex items-start gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={acceptTerms}
                onChange={(e) => setAcceptTerms(e.target.checked)}
                className="accent-[#00D98B] mt-0.5"
              />
              <span>
                I have read and accept the{' '}
                <a href="/policies/TP-GEN-001" className="text-[#38BDF8] hover:underline font-medium">
                  TASKPAY.COM Terms and Conditions (v{liveProfile?.termsVersion || POLICY_DEFAULT_VERSION})
                </a>
                .
              </span>
            </label>
            <label className="flex items-start gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={acceptPrivacy}
                onChange={(e) => setAcceptPrivacy(e.target.checked)}
                className="accent-[#00D98B] mt-0.5"
              />
              <span>
                I acknowledge and accept the{' '}
                <a href="/policies/TP-GEN-002" className="text-[#38BDF8] hover:underline font-medium">
                  Client Privacy Policy (v{liveProfile?.privacyVersion || POLICY_DEFAULT_VERSION})
                </a>
                .
              </span>
            </label>
          </div>
          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={!acceptTerms || !acceptPrivacy || savingPolicies}
              className="cta-emerald-glow inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              {savingPolicies ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              {savingPolicies ? 'Recording & Activating...' : 'Accept & Activate My Account'}
            </button>
          </div>
        </form>
      )}

      {/* Corrections Requested Editable Form (ONLY flagged fields) */}
      {liveProfile?.approvalStatus === 'changes_requested' && liveProfile.correctionRequest && (
        <form onSubmit={(e) => void handleResubmit(e)} className="glass-panel rounded-2xl p-6 space-y-4 border border-amber-500/30">
          <div className="flex items-start gap-3">
            <Edit3 className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-[#F8FAFC]">
                Corrections Requested (Round {liveProfile.correctionRequest.round})
              </h2>
              <p className="text-xs text-amber-200/90 mt-1 leading-relaxed">
                {liveProfile.correctionRequest.instructions}
              </p>
              <p className="text-[11px] text-[#94A3B8] mt-1">
                Requested {fmtDate(liveProfile.correctionRequest.requestedAt)} by administration.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            {liveProfile.correctionRequest.affectedFields.map((fieldKey) => {
              const spec = CORRECTABLE_FIELDS.find((f) => f.key === fieldKey);
              if (!spec) return null;
              const val = fieldValues[fieldKey] ?? '';
              return (
                <div key={fieldKey} className={spec.inputType === 'textarea' ? 'sm:col-span-2' : ''}>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                    {spec.label} {spec.required ? '*' : ''}
                  </label>
                  {spec.inputType === 'textarea' ? (
                    <textarea
                      rows={3}
                      value={val}
                      onChange={(e) => setFieldValues((prev) => ({ ...prev, [fieldKey]: e.target.value }))}
                      className="tp-input"
                    />
                  ) : spec.inputType === 'select' && fieldKey === 'preferredContact' ? (
                    <select
                      value={val || 'email'}
                      onChange={(e) => setFieldValues((prev) => ({ ...prev, [fieldKey]: e.target.value }))}
                      className="tp-input"
                    >
                      <option value="email" className="bg-[#080F1B]">Email</option>
                      <option value="phone" className="bg-[#080F1B]">Phone Call / SMS</option>
                      <option value="whatsapp" className="bg-[#080F1B]">WhatsApp</option>
                    </select>
                  ) : (
                    <input
                      type={spec.inputType}
                      value={val}
                      onChange={(e) => setFieldValues((prev) => ({ ...prev, [fieldKey]: e.target.value }))}
                      className="tp-input"
                    />
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={resubmitting}
              className="cta-emerald-glow inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold disabled:opacity-60 cursor-pointer"
            >
              {resubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {resubmitting ? 'Resubmitting...' : 'Resubmit for Review'}
            </button>
          </div>
        </form>
      )}

      {/* Two-column Tracker & 5 Essential Activation Requirements */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="glass-panel rounded-2xl p-6 space-y-4">
          <h2 className="text-sm font-bold text-[#F8FAFC]">Verification &amp; Activation Timeline</h2>
          <div className="space-y-3">
            {computed.steps.map((step) => {
              const icon =
                step.state === 'done' || step.state === 'not_required' ? (
                  <CheckCircle2 className="w-5 h-5 text-[#00D98B]" />
                ) : step.state === 'error' ? (
                  <XCircle className="w-5 h-5 text-rose-400" />
                ) : step.state === 'active' ? (
                  <Loader2 className="w-5 h-5 text-[#38BDF8] animate-spin" />
                ) : (
                  <Clock className="w-5 h-5 text-[#64748B]" />
                );
              return (
                <div
                  key={step.key}
                  className="flex items-start gap-3 p-3 rounded-xl bg-[#080F1B]/60 border border-white/[0.06]"
                >
                  <div className="shrink-0 mt-0.5">{icon}</div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-[#F8FAFC]">
                        {step.num}. {step.title}
                      </p>
                      {step.timestampIso && (
                        <span className="text-[10px] text-[#94A3B8] shrink-0">{fmtDate(step.timestampIso)}</span>
                      )}
                    </div>
                    <p className="text-xs text-[#94A3B8] mt-0.5">{step.detail}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#F8FAFC]">Five Essential Activation Requirements</h2>
            <span className="text-[11px] font-semibold text-[#94A3B8]">
              {computed.conditions.filter((c) => c.passed).length}/{computed.conditions.length} Passed
            </span>
          </div>
          <div className="space-y-2.5">
            {computed.conditions.map((c) => (
              <div
                key={c.key}
                className="flex items-start gap-3 p-3 rounded-xl bg-[#080F1B]/60 border border-white/[0.06]"
              >
                {c.passed ? (
                  <ShieldCheck className="w-4 h-4 text-[#00D98B] shrink-0 mt-0.5" />
                ) : (
                  <Clock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#F8FAFC]">{c.label}</p>
                  <p className="text-[11px] text-[#94A3B8] mt-0.5">{c.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Registration History */}
      <div className="glass-panel rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#F8FAFC]">Registration Event History</h2>
          <button
            type="button"
            onClick={() => (onContactSupport ? onContactSupport() : window.location.assign('/contact'))}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5 text-[#38BDF8]" />
            Contact Support
          </button>
        </div>
        {historyList.length === 0 ? (
          <p className="text-xs text-[#94A3B8]">
            No lifecycle events logged yet. Updates will appear here in real time.
          </p>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {historyList.map((entry) => (
              <div key={entry.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-semibold text-[#F8FAFC]">{entry.title}</p>
                  <p className="text-[#94A3B8] mt-0.5">{entry.detail}</p>
                </div>
                <span className="text-[11px] text-[#64748B] shrink-0">{fmtDate(entry.timestampIso)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  if (!standalone) return body;

  return (
    <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col relative overflow-x-clip">
      <AmbientBackdrop />
      <header className="sticky top-0 z-20 glass-nav px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <BrandMark />
        <div className="flex items-center gap-3">
          {onOpenActivation && (
            <button
              type="button"
              onClick={onOpenActivation}
              className="glass-btn hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
            >
              <CreditCard className="w-3.5 h-3.5 text-[#00D98B]" />
              Activation
            </button>
          )}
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
      <main className="relative z-10 flex-1 max-w-5xl w-full mx-auto px-4 py-8 sm:py-10">{body}</main>
    </div>
  );
}
