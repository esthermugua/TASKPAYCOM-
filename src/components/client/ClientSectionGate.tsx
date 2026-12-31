import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { authedFetch } from '../../lib/apiAuth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  FileText,
  Headphones,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  buildClientAccessDocId,
  evaluateClientSectionAccess,
  formatAccessDuration,
  formatSectionAmount,
  generateSectionPaymentReference,
  getEffectiveSectionAmount,
  loadClientAccessRecords,
  loadClientSectionPayments,
  loadSectionConfigs,
} from '../../lib/sectionAccess';
import type {
  ClientSectionAccess,
  SectionAccessConfig,
  SectionAccessPayment,
} from '../../types';
import type { ClientTab } from './ClientShell';
import { StatusLabel } from '../StatusLabel';

interface ClientSectionGateProps {
  tabKey: ClientTab;
  search?: string;
  onSelectClientTab: (tab: ClientTab) => void;
  onNavigate: (path: string, replace?: boolean) => void;
  onToast: (type: 'success' | 'error', text: string) => void;
  children: React.ReactNode;
}

const EXEMPT_TABS: ReadonlySet<ClientTab> = new Set([
  'support',
  'notifications',
  'profile',
]);

function isSafePaystackUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'checkout.paystack.com' ||
      host === 'paystack.com' ||
      host.endsWith('.paystack.com')
    );
  } catch {
    return false;
  }
}

function sanitizeReference(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
}

function formatIsoDate(raw: string | undefined): string {
  if (!raw) return '—';
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return raw;
  return new Date(parsed).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function ClientSectionGate({
  tabKey,
  search = '',
  onSelectClientTab,
  onNavigate,
  onToast,
  children,
}: ClientSectionGateProps) {
  const { firebaseUser, profile } = useAuth();
  const uid = firebaseUser?.uid || '';

  const [loading, setLoading] = useState(true);
  const [configs, setConfigs] = useState<SectionAccessConfig[]>([]);
  const [accessRecords, setAccessRecords] = useState<ClientSectionAccess[]>([]);
  const [payments, setPayments] = useState<SectionAccessPayment[]>([]);

  const [initializing, setInitializing] = useState(false);
  const [verifyingRef, setVerifyingRef] = useState<string | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState('');
  const [activeRef, setActiveRef] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const [verificationNotice, setVerificationNotice] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  const [manualRefInput, setManualRefInput] = useState('');
  const [submittingManual, setSubmittingManual] = useState(false);

  const [showGraceRenewal, setShowGraceRenewal] = useState(false);
  const [refundTarget, setRefundTarget] = useState<SectionAccessPayment | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [submittingRefund, setSubmittingRefund] = useState(false);

  const autoVerifiedRef = useRef<string>('');

  const refreshAccessData = useCallback(async () => {
    if (!uid) {
      setLoading(false);
      return;
    }
    try {
      const [nextConfigs, nextAccess, nextPayments] = await Promise.all([
        loadSectionConfigs(),
        loadClientAccessRecords(uid),
        loadClientSectionPayments(uid),
      ]);
      setConfigs(nextConfigs);
      setAccessRecords(nextAccess);
      setPayments(nextPayments);
    } finally {
      setLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    setLoading(true);
    void refreshAccessData();
  }, [refreshAccessData]);

  // Reset transient checkout state when switching sections
  useEffect(() => {
    setCheckoutUrl('');
    setActiveRef('');
    setCheckoutError('');
    setShowGraceRenewal(false);
  }, [tabKey]);

  const activeConfig = useMemo(
    () => configs.find((c) => c.clientTabKey === tabKey) || null,
    [configs, tabKey],
  );

  const activeAccessRecord = useMemo(() => {
    if (!activeConfig || !uid) return null;
    const expectedId = buildClientAccessDocId(uid, activeConfig.id);
    return (
      accessRecords.find((r) => r.id === expectedId || r.sectionId === activeConfig.id) || null
    );
  }, [accessRecords, activeConfig, uid]);

  const sectionPayments = useMemo(() => {
    if (!activeConfig) return [];
    return payments
      .filter((p) => p.sectionId === activeConfig.id)
      .sort((a, b) => {
        const aMs = a.createdAt?.toMillis?.() ?? 0;
        const bMs = b.createdAt?.toMillis?.() ?? 0;
        return bMs - aMs;
      });
  }, [payments, activeConfig]);

  const evaluation = useMemo(
    () =>
      evaluateClientSectionAccess({
        config: activeConfig,
        accessRecord: activeAccessRecord,
        profile,
      }),
    [activeConfig, activeAccessRecord, profile],
  );

  const handleVerifyPayment = useCallback(
    async (reference: string, targetConfig?: SectionAccessConfig | null) => {
      const cleanRef = sanitizeReference(reference);
      if (!cleanRef || !uid) return;
      const cfg = targetConfig ?? activeConfig;
      setVerifyingRef(cleanRef);
      setCheckoutError('');
      setVerificationNotice(null);

      try {
        const expectedAmount = cfg ? getEffectiveSectionAmount(cfg) : 0;
        const expectedCurrency = cfg?.currency || 'KES';

        const response = await authedFetch('/api/section-payments/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reference: cleanRef,
            expectedAmount: expectedAmount > 0 ? expectedAmount : undefined,
            expectedCurrency: cfg ? expectedCurrency : undefined,
            sectionId: cfg?.id || '',
            userId: uid,
          }),
        });
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          verified?: boolean;
          status?: string;
          gatewayStatus?: string;
          amountPaid?: number;
          currency?: string;
          paidAt?: string;
          currencyMatch?: boolean;
          amountMatch?: boolean;
          receipt?: string;
        };

        if (!response.ok) {
          const msg = data.error || 'Unable to verify payment with Paystack right now.';
          setVerificationNotice({ tone: 'error', text: msg });
          onToast('error', msg);
          return;
        }

        const payDocRef = doc(db, 'sectionAccessPayments', cleanRef);
        const existingSnap = await getDoc(payDocRef);

        if (data.verified && data.receipt) {
          if (existingSnap.exists()) {
            const existingStatus = existingSnap.data().status;
            if (existingStatus === 'initiated' || existingStatus === 'pending_verification') {
              await updateDoc(payDocRef, {
                status: 'pending_verification',
                amountPaid: Number(data.amountPaid || 0),
                gatewayStatus: String(data.gatewayStatus || 'success').slice(0, 60),
                paidAt: String(data.paidAt || '').slice(0, 60),
                verificationReceipt: String(data.receipt).slice(0, 128),
                failureReason: '',
                updatedAt: serverTimestamp(),
              });
            }
          }
          const msg =
            'Payment confirmed by Paystack and recorded for administrator verification. Access unlocks once approved by platform administration.';
          setVerificationNotice({ tone: 'success', text: msg });
          onToast('success', 'Payment confirmed by Paystack and queued for approval.');
          await refreshAccessData();
        } else if (data.status === 'failed') {
          const reason =
            data.currencyMatch === false
              ? 'Payment currency did not match the required section currency.'
              : data.amountMatch === false
                ? 'Payment amount was lower than the required section amount.'
                : `Paystack reported transaction status: ${data.gatewayStatus || 'failed'}.`;
          if (existingSnap.exists()) {
            const existingStatus = existingSnap.data().status;
            if (existingStatus === 'initiated' || existingStatus === 'pending_verification') {
              await updateDoc(payDocRef, {
                status: 'failed',
                gatewayStatus: String(data.gatewayStatus || 'failed').slice(0, 60),
                failureReason: reason.slice(0, 400),
                updatedAt: serverTimestamp(),
              });
            }
          }
          setVerificationNotice({ tone: 'error', text: reason });
          onToast('error', reason);
          await refreshAccessData();
        } else {
          const msg = `Payment status is currently "${data.gatewayStatus || 'pending'}". Complete checkout or check again shortly.`;
          setVerificationNotice({ tone: 'warning', text: msg });
          onToast('error', 'Payment not yet confirmed by Paystack.');
        }
      } catch {
        const msg = 'Network error verifying payment status. Please try again.';
        setVerificationNotice({ tone: 'error', text: msg });
        onToast('error', msg);
      } finally {
        setVerifyingRef(null);
      }
    },
    [uid, activeConfig, onToast, refreshAccessData],
  );

  // Handle Paystack callback return query params (?sectionPayRef=...&sectionId=...)
  useEffect(() => {
    if (loading || !search || !uid) return;
    const params = new URLSearchParams(search);
    const refParam = sanitizeReference(params.get('sectionPayRef') || '');
    const secIdParam = (params.get('sectionId') || '').trim();
    if (!refParam || autoVerifiedRef.current === refParam) return;
    autoVerifiedRef.current = refParam;

    const matchedCfg = configs.find((c) => c.id === secIdParam) || null;
    if (matchedCfg?.clientTabKey && matchedCfg.clientTabKey !== tabKey) {
      onSelectClientTab(matchedCfg.clientTabKey as ClientTab);
    }

    setActiveRef(refParam);
    void handleVerifyPayment(refParam, matchedCfg).finally(() => {
      onNavigate('/client', true);
    });
  }, [
    loading,
    search,
    uid,
    configs,
    tabKey,
    onSelectClientTab,
    onNavigate,
    handleVerifyPayment,
  ]);

  const handleInitializePaystack = async () => {
    if (!activeConfig || !firebaseUser || !uid) return;
    const effectiveAmount = getEffectiveSectionAmount(activeConfig);
    if (effectiveAmount <= 0) {
      onToast('error', 'No payment amount is configured for this section.');
      return;
    }
    const email = firebaseUser.email || profile?.email || '';
    if (!email) {
      onToast('error', 'A verified account email is required to initiate payment.');
      return;
    }

    setInitializing(true);
    setCheckoutError('');
    setVerificationNotice(null);

    const reference = sanitizeReference(
      generateSectionPaymentReference(activeConfig.paymentReferencePrefix, activeConfig.id),
    );

    try {
      const response = await authedFetch('/api/section-payments/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          amount: effectiveAmount,
          currency: activeConfig.currency,
          reference,
          sectionId: activeConfig.id,
          sectionName: activeConfig.name,
          userId: uid,
          paymentType: activeConfig.paymentType,
          billingPeriod: activeConfig.billingPeriod,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        authorizationUrl?: string;
        reference?: string;
      };

      if (!response.ok || !data.authorizationUrl) {
        const msg =
          data.error || 'Could not initialize Paystack checkout for this section.';
        setCheckoutError(msg);
        onToast('error', msg);
        return;
      }

      if (!isSafePaystackUrl(data.authorizationUrl)) {
        const msg = 'Received an invalid payment checkout URL. Payment was aborted for security.';
        setCheckoutError(msg);
        onToast('error', msg);
        return;
      }

      const finalRef = sanitizeReference(data.reference || reference);
      await setDoc(doc(db, 'sectionAccessPayments', finalRef), {
        id: finalRef,
        reference: finalRef,
        userId: uid,
        clientName: (profile?.displayName || email.split('@')[0] || 'Client').slice(0, 160),
        clientEmail: email.slice(0, 160),
        sectionId: activeConfig.id,
        sectionName: activeConfig.name.slice(0, 160),
        expectedAmount: effectiveAmount,
        amountPaid: 0,
        currency: activeConfig.currency,
        paymentType: activeConfig.paymentType,
        billingPeriod: activeConfig.billingPeriod,
        gateway: 'paystack',
        status: 'initiated',
        gatewayStatus: 'initialized',
        accessActivated: false,
        paidAt: '',
        failureReason: '',
        refundReason: '',
        verifiedBy: '',
        verificationReceipt: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setCheckoutUrl(data.authorizationUrl);
      setActiveRef(finalRef);
      onToast('success', 'Paystack checkout ready. Open the link below to complete payment.');
      await refreshAccessData();
    } catch {
      const msg = 'Network error initializing Paystack checkout. Please try again.';
      setCheckoutError(msg);
      onToast('error', msg);
    } finally {
      setInitializing(false);
    }
  };

  const handleSubmitManualReference = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConfig || !firebaseUser || !uid) return;
    const cleanRef = sanitizeReference(manualRefInput);
    if (cleanRef.length < 4) {
      onToast('error', 'Enter a valid payment reference (at least 4 letters or numbers).');
      return;
    }

    setSubmittingManual(true);
    setCheckoutError('');
    setVerificationNotice(null);
    try {
      const existingSnap = await getDoc(doc(db, 'sectionAccessPayments', cleanRef));
      if (existingSnap.exists()) {
        onToast('error', 'That payment reference has already been submitted.');
        return;
      }

      const effectiveAmount = getEffectiveSectionAmount(activeConfig);
      const email = firebaseUser.email || profile?.email || '';
      await setDoc(doc(db, 'sectionAccessPayments', cleanRef), {
        id: cleanRef,
        reference: cleanRef,
        userId: uid,
        clientName: (profile?.displayName || email.split('@')[0] || 'Client').slice(0, 160),
        clientEmail: email.slice(0, 160),
        sectionId: activeConfig.id,
        sectionName: activeConfig.name.slice(0, 160),
        expectedAmount: effectiveAmount,
        amountPaid: 0,
        currency: activeConfig.currency,
        paymentType: activeConfig.paymentType,
        billingPeriod: activeConfig.billingPeriod,
        gateway: 'manual_reference',
        status: 'pending_verification',
        gatewayStatus: 'awaiting_admin_verification',
        accessActivated: false,
        paidAt: '',
        failureReason: '',
        refundReason: '',
        verifiedBy: '',
        verificationReceipt: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setManualRefInput('');
      setVerificationNotice({
        tone: 'success',
        text: `Reference ${cleanRef} submitted for verification. Access unlocks once confirmed by platform administration.`,
      });
      onToast('success', 'Payment reference submitted for verification.');
      await refreshAccessData();
    } catch {
      onToast('error', 'Could not submit payment reference. Please check and try again.');
    } finally {
      setSubmittingManual(false);
    }
  };

  const handleRequestRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTarget) return;
    const cleanReason = refundReason.trim();
    if (cleanReason.length < 5) {
      onToast('error', 'Provide a brief reason (at least 5 characters) for the refund request.');
      return;
    }

    setSubmittingRefund(true);
    try {
      await updateDoc(doc(db, 'sectionAccessPayments', refundTarget.id), {
        status: 'refund_requested',
        refundReason: cleanReason.slice(0, 400),
        updatedAt: serverTimestamp(),
      });
      onToast('success', 'Refund request submitted for review.');
      setRefundTarget(null);
      setRefundReason('');
      await refreshAccessData();
    } catch {
      onToast('error', 'Unable to submit refund request right now.');
    } finally {
      setSubmittingRefund(false);
    }
  };

  // Support, notifications, and profile remain accessible so clients can always seek help
  if (EXEMPT_TABS.has(tabKey)) {
    return <>{children}</>;
  }

  if (loading) {
    return (
      <div className="glass-card rounded-2xl p-10 flex items-center justify-center gap-3 text-sm text-[#94A3B8]">
        <Loader2 className="w-4 h-4 animate-spin text-[#00D98B]" />
        <span>Checking section access permissions...</span>
      </div>
    );
  }

  const renderPaymentPanel = (cfg: SectionAccessConfig, heading?: string) => {
    const effectiveAmount = getEffectiveSectionAmount(cfg);
    const hasPromo =
      typeof cfg.promotionalAmount === 'number' &&
      cfg.promotionalAmount >= 0 &&
      cfg.promotionalAmount < cfg.amount;

    const paymentTypeLabel =
      cfg.paymentType === 'recurring' ? 'Recurring payment' : 'One-time payment';
    const billingLabel =
      cfg.paymentType === 'recurring' && cfg.billingPeriod !== 'none'
        ? cfg.billingPeriod.charAt(0).toUpperCase() + cfg.billingPeriod.slice(1)
        : 'Single cycle';

    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="glass-card rounded-3xl p-6 sm:p-8 border border-white/[0.08] space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 max-w-xl">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
                <Lock className="w-3.5 h-3.5" />
                <span>Access Payment Required</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold text-[#F8FAFC] tracking-tight">
                {heading || cfg.name}
              </h1>
              <p className="text-sm text-[#94A3B8] leading-relaxed">
                {cfg.description ||
                  `Access to ${cfg.name} is managed by platform administration.`}
              </p>
            </div>

            <div className="rounded-2xl bg-[#050A12]/80 border border-[#00D98B]/25 px-5 py-4 text-right min-w-[180px]">
              <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">
                Required Amount
              </p>
              <p className="text-2xl font-bold text-[#00D98B] mt-1">
                {formatSectionAmount(effectiveAmount, cfg.currency)}
              </p>
              {hasPromo && (
                <div className="mt-1 space-y-0.5">
                  <p className="text-xs text-[#64748B] line-through">
                    {formatSectionAmount(cfg.amount, cfg.currency)}
                  </p>
                  {cfg.promotionalLabel && (
                    <p className="text-[11px] font-medium text-emerald-300">
                      {cfg.promotionalLabel}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-white/[0.03] border border-white/[0.06] px-4 py-3 text-sm text-[#CBD5E1]">
            This section requires an access payment of{' '}
            <strong className="text-[#F8FAFC]">
              {formatSectionAmount(effectiveAmount, cfg.currency)}
            </strong>
            . Complete payment to unlock access.
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-[#050A12]/60 border border-white/[0.06] p-3.5">
              <p className="text-[11px] text-[#64748B] uppercase tracking-wider">Payment Type</p>
              <p className="text-sm font-semibold text-[#F8FAFC] mt-1">{paymentTypeLabel}</p>
            </div>
            <div className="rounded-xl bg-[#050A12]/60 border border-white/[0.06] p-3.5">
              <p className="text-[11px] text-[#64748B] uppercase tracking-wider">Billing Cycle</p>
              <p className="text-sm font-semibold text-[#F8FAFC] mt-1">{billingLabel}</p>
            </div>
            <div className="rounded-xl bg-[#050A12]/60 border border-white/[0.06] p-3.5">
              <p className="text-[11px] text-[#64748B] uppercase tracking-wider">Access Duration</p>
              <p className="text-sm font-semibold text-[#F8FAFC] mt-1">
                {formatAccessDuration(cfg)}
              </p>
            </div>
            <div className="rounded-xl bg-[#050A12]/60 border border-white/[0.06] p-3.5">
              <p className="text-[11px] text-[#64748B] uppercase tracking-wider">Payment Method</p>
              <p className="text-sm font-semibold text-[#F8FAFC] mt-1">
                {cfg.paymentGateway === 'paystack'
                  ? 'Paystack Checkout'
                  : 'Manual Reference'}
              </p>
            </div>
          </div>

          {cfg.manualApprovalRequired && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-4 py-3 text-xs text-amber-200 flex items-start gap-2.5">
              <Clock className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
              <span>
                Administrator approval is required after payment verification before this section
                opens for your account.
              </span>
            </div>
          )}

          {checkoutError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-xs text-rose-200 flex items-start gap-2.5">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{checkoutError}</span>
            </div>
          )}

          {verificationNotice && (
            <div
              className={`rounded-xl px-4 py-3 text-xs border flex items-start gap-2.5 ${
                verificationNotice.tone === 'success'
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                  : verificationNotice.tone === 'warning'
                    ? 'bg-amber-500/10 border-amber-500/25 text-amber-200'
                    : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
              }`}
            >
              {verificationNotice.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              ) : verificationNotice.tone === 'warning' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              )}
              <span>{verificationNotice.text}</span>
            </div>
          )}

          {cfg.paymentGateway === 'paystack' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleInitializePaystack}
                  disabled={initializing}
                  className="inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold text-[#050A12] bg-gradient-to-r from-[#84CC16] to-[#00D98B] hover:brightness-110 transition cursor-pointer disabled:opacity-60"
                >
                  {initializing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CreditCard className="w-4 h-4" />
                  )}
                  <span>
                    Pay {formatSectionAmount(effectiveAmount, cfg.currency)} via Paystack
                  </span>
                </button>

                {activeRef && (
                  <button
                    type="button"
                    onClick={() => void handleVerifyPayment(activeRef, cfg)}
                    disabled={verifyingRef === activeRef}
                    className="glass-btn inline-flex items-center gap-2 rounded-xl px-4 py-3 text-xs font-semibold text-[#F8FAFC] cursor-pointer disabled:opacity-60"
                  >
                    {verifyingRef === activeRef ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>Verify Payment Status</span>
                  </button>
                )}
              </div>

              {checkoutUrl && isSafePaystackUrl(checkoutUrl) && (
                <div className="rounded-2xl bg-[#050A12]/80 border border-[#00D98B]/30 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-xs font-semibold text-[#F8FAFC]">
                      Paystack Checkout Link Ready
                    </p>
                    <p className="text-[11px] text-[#94A3B8] truncate">
                      Reference: <span className="text-[#CBD5E1] font-mono">{activeRef}</span>
                    </p>
                  </div>
                  <a
                    href={checkoutUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/35 hover:bg-[#00D98B]/25 transition"
                  >
                    <span>Open Secure Checkout</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmitManualReference} className="space-y-3">
              <label className="block text-xs font-medium text-[#CBD5E1]">
                Submit Payment Transaction Reference
              </label>
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  value={manualRefInput}
                  onChange={(e) => setManualRefInput(e.target.value)}
                  placeholder={`e.g. ${cfg.paymentReferencePrefix || 'TP-ACC'}-123456`}
                  maxLength={100}
                  className="flex-1 rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-4 py-2.5 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00D98B]"
                />
                <button
                  type="submit"
                  disabled={submittingManual}
                  className="inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-[#050A12] bg-gradient-to-r from-[#84CC16] to-[#00D98B] hover:brightness-110 transition cursor-pointer disabled:opacity-60"
                >
                  {submittingManual ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ArrowRight className="w-4 h-4" />
                  )}
                  <span>Submit for Verification</span>
                </button>
              </div>
              <p className="text-[11px] text-[#64748B]">
                After completing transfer outside this page, submit your unique receipt reference.
                Access activates only after verification by platform administration.
              </p>
            </form>
          )}

          <div className="pt-4 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3 text-xs text-[#94A3B8]">
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => onNavigate('/policies/TP-FIN-041')}
                className="inline-flex items-center gap-1.5 text-[#CBD5E1] hover:text-[#00D98B] cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Payment Policy (TP-FIN-041)</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/policies/TP-FIN-052')}
                className="inline-flex items-center gap-1.5 text-[#CBD5E1] hover:text-[#00D98B] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Refund &amp; Cancellation Policy (TP-FIN-052)</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => onSelectClientTab('support')}
              className="inline-flex items-center gap-1.5 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
            >
              <Headphones className="w-3.5 h-3.5" />
              <span>Contact Support</span>
            </button>
          </div>
        </div>

        {sectionPayments.length > 0 && (
          <div className="glass-card rounded-2xl p-5 sm:p-6 border border-white/[0.08] space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-[#F8FAFC]">
                Your Recent Payments for {cfg.name}
              </h2>
              <button
                type="button"
                onClick={() => void refreshAccessData()}
                className="text-xs text-[#94A3B8] hover:text-[#00D98B] inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Refresh</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[#64748B] uppercase tracking-wider text-[10px]">
                    <th className="py-2 pr-3">Reference</th>
                    <th className="py-2 pr-3">Amount</th>
                    <th className="py-2 pr-3">Gateway</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {sectionPayments.map((p) => (
                    <tr key={p.id} className="text-[#CBD5E1]">
                      <td className="py-2.5 pr-3 font-mono text-[11px]">{p.reference}</td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {formatSectionAmount(p.amountPaid || p.expectedAmount, p.currency)}
                      </td>
                      <td className="py-2.5 pr-3 capitalize">
                        {p.gateway.replace('_', ' ')}
                      </td>
                      <td className="py-2.5 pr-3">
                        <StatusLabel status={p.status} />
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        {p.gateway === 'paystack' &&
                          (p.status === 'initiated' || p.status === 'pending_verification') && (
                            <button
                              type="button"
                              onClick={() => void handleVerifyPayment(p.reference, cfg)}
                              disabled={verifyingRef === p.reference}
                              className="text-[#00D98B] hover:underline cursor-pointer disabled:opacity-50"
                            >
                              {verifyingRef === p.reference ? 'Checking...' : 'Check Status'}
                            </button>
                          )}
                        {p.status === 'verified' && (
                          <button
                            type="button"
                            onClick={() => {
                              setRefundTarget(p);
                              setRefundReason('');
                            }}
                            className="text-amber-300 hover:underline cursor-pointer"
                          >
                            Request Refund
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {refundTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm">
            <div className="glass-card w-full max-w-md rounded-2xl border border-white/[0.1] p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-[#F8FAFC]">
                    Request Payment Refund
                  </h3>
                  <p className="text-xs text-[#94A3B8] mt-0.5 font-mono">
                    {refundTarget.reference}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRefundTarget(null)}
                  className="text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleRequestRefund} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#CBD5E1]">
                    Reason for Refund Request
                  </label>
                  <textarea
                    value={refundReason}
                    onChange={(e) => setRefundReason(e.target.value)}
                    rows={3}
                    maxLength={400}
                    placeholder="Briefly describe why you are requesting a refund..."
                    className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] p-3 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00D98B]"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setRefundTarget(null)}
                    className="glass-btn rounded-xl px-4 py-2 text-xs text-[#CBD5E1] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingRefund}
                    className="rounded-xl px-4 py-2 text-xs font-semibold text-[#050A12] bg-amber-400 hover:bg-amber-300 cursor-pointer disabled:opacity-60"
                  >
                    {submittingRefund ? 'Submitting...' : 'Submit Refund Request'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  };

  if (evaluation.allowed && activeConfig) {
    if (evaluation.inGracePeriod) {
      return (
        <div className="space-y-5">
          <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
              <span>
                Your access to <strong>{activeConfig.name}</strong> expired on{' '}
                {formatIsoDate(evaluation.expiresAt)} and is currently within the grace period.
                Complete renewal payment to avoid interruption.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowGraceRenewal((prev) => !prev)}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold bg-amber-400 text-[#050A12] hover:bg-amber-300 cursor-pointer"
            >
              {showGraceRenewal ? 'Hide Renewal' : 'Renew Access'}
            </button>
          </div>
          {showGraceRenewal && renderPaymentPanel(activeConfig, `Renew ${activeConfig.name}`)}
          {children}
        </div>
      );
    }
    return <>{children}</>;
  }

  if (!activeConfig) {
    return <>{children}</>;
  }

  if (evaluation.reason === 'restricted') {
    return (
      <div className="max-w-2xl mx-auto glass-card rounded-3xl p-8 border border-white/[0.08] text-center space-y-4">
        <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/25 flex items-center justify-center text-amber-300">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-bold text-[#F8FAFC]">{activeConfig.name}</h1>
        <p className="text-sm text-[#94A3B8] max-w-lg mx-auto leading-relaxed">
          {activeConfig.restrictedMessage ||
            'This section is temporarily unavailable to client accounts while platform administration updates availability.'}
        </p>
        <div className="pt-2 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => onSelectClientTab('support')}
            className="glass-btn inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-[#F8FAFC] cursor-pointer"
          >
            <Headphones className="w-3.5 h-3.5" />
            <span>Contact Support</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/policies/TP-GEN-001')}
            className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-[#00D98B] px-3 py-2 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Terms of Service</span>
          </button>
        </div>
      </div>
    );
  }

  if (evaluation.reason === 'account_restricted') {
    return (
      <div className="max-w-2xl mx-auto glass-card rounded-3xl p-8 border border-white/[0.08] text-center space-y-4">
        <div className="mx-auto w-12 h-12 rounded-2xl bg-sky-500/15 border border-sky-500/25 flex items-center justify-center text-sky-300">
          <Lock className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-bold text-[#F8FAFC]">{activeConfig.name}</h1>
        <p className="text-sm text-[#94A3B8] max-w-lg mx-auto leading-relaxed">
          {activeConfig.restrictedMessage ||
            'Access to this section is limited to individually approved client accounts or eligible account groups.'}
        </p>
        <div className="pt-2 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => onSelectClientTab('support')}
            className="inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold text-[#050A12] bg-gradient-to-r from-[#84CC16] to-[#00D98B] hover:brightness-110 cursor-pointer"
          >
            <Headphones className="w-3.5 h-3.5" />
            <span>Request Account Access</span>
          </button>
        </div>
      </div>
    );
  }

  if (evaluation.reason === 'pending_approval') {
    return (
      <div className="max-w-2xl mx-auto glass-card rounded-3xl p-8 border border-white/[0.08] text-center space-y-4">
        <div className="mx-auto w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center text-[#00D98B]">
          <ShieldCheck className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-bold text-[#F8FAFC]">
          Verification &amp; Approval Pending
        </h1>
        <p className="text-sm text-[#94A3B8] max-w-lg mx-auto leading-relaxed">
          Your access request or payment for <strong className="text-[#F8FAFC]">{activeConfig.name}</strong>{' '}
          is awaiting final administrator approval. You will be able to open this section once
          approved.
        </p>
        <div className="pt-2 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => void refreshAccessData()}
            className="glass-btn inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-[#F8FAFC] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh Status</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectClientTab('support')}
            className="text-xs text-[#94A3B8] hover:text-[#00D98B] px-3 py-2 cursor-pointer"
          >
            Contact Support
          </button>
        </div>
      </div>
    );
  }

  const heading =
    evaluation.reason === 'expired'
      ? `${activeConfig.name} — Renewal Required`
      : evaluation.reason === 'revoked'
        ? `${activeConfig.name} — Access Revoked`
        : activeConfig.name;

  return renderPaymentPanel(activeConfig, heading);
}
