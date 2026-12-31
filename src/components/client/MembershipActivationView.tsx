import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  computeEffectiveMembershipStatus,
  currentBillingPeriodKey,
  initializeActivationPayment,
  loadClientMembershipBundle,
  verifyAndActivateMembershipPayment,
} from '../../lib/membership';
import { advanceReferralActivationSatisfied } from '../../lib/referrals';
import type {
  ClientMembershipRecord,
  MembershipPaymentRecord,
  MembershipRenewalRecord,
  MembershipSettings,
} from '../../types/membershipReferral';

interface MembershipActivationViewProps {
  search?: string;
  onNavigate?: (path: string, replace?: boolean) => void;
  onToast: (type: 'success' | 'error', text: string) => void;
}

const STATUS_BADGE: Record<string, string> = {
  ACTIVE: 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30',
  EXPIRING_SOON: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  EXPIRED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  AWAITING_PAYMENT: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  PAYMENT_PENDING: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
  EXEMPT_OFF: 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30',
  ADMIN_EXEMPT: 'bg-[#8B5CF6]/15 text-[#C4B5FD] border-[#8B5CF6]/30',
};

const PAY_STATUS_BADGE: Record<string, string> = {
  verified: 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30',
  pending_verification: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
  initiated: 'bg-white/10 text-[#CBD5E1] border-white/15',
  failed: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  refunded: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  reversed: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

function fmtDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function MembershipActivationView({
  search = '',
  onNavigate,
  onToast,
}: MembershipActivationViewProps) {
  const { firebaseUser, profile, accountStatus } = useAuth();
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<MembershipSettings | null>(null);
  const [membership, setMembership] = useState<ClientMembershipRecord | null>(null);
  const [payments, setPayments] = useState<MembershipPaymentRecord[]>([]);
  const [renewals, setRenewals] = useState<MembershipRenewalRecord[]>([]);
  const [paying, setPaying] = useState(false);
  const [verifyingRef, setVerifyingRef] = useState<string | null>(null);
  const [verifyBanner, setVerifyBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [historyTab, setHistoryTab] = useState<'payments' | 'renewals'>('payments');

  const refresh = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    try {
      const bundle = await loadClientMembershipBundle(firebaseUser.uid);
      setSettings(bundle.settings);
      setMembership(bundle.membership);
      setPayments(bundle.payments);
      setRenewals(bundle.renewals);
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Failed to load membership status.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, onToast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Auto-verify Paystack redirect callback (?activationPayRef=...) strictly via backend
  useEffect(() => {
    if (!firebaseUser || !settings || loading) return;
    const params = new URLSearchParams(search);
    const refParam = params.get('activationPayRef') || params.get('reference');
    if (!refParam || !refParam.startsWith('TPACT-')) return;
    if (verifyingRef === refParam) return;

    let cancelled = false;
    setVerifyingRef(refParam);
    setVerifyBanner(null);

    void (async () => {
      try {
        const res = await verifyAndActivateMembershipPayment({
          userId: firebaseUser.uid,
          clientName: profile?.displayName || firebaseUser.displayName || 'Client',
          clientEmail: firebaseUser.email || '',
          reference: refParam,
          expectedAmount: settings.monthlyFee,
          expectedCurrency: settings.currency,
          billingPeriodKey: currentBillingPeriodKey(),
          existingRenewalCount: membership?.renewalCount || 0,
        });
        if (cancelled) return;
        if (res.verified) {
          await advanceReferralActivationSatisfied(firebaseUser.uid).catch(() => undefined);
          setVerifyBanner({ ok: true, text: res.message });
          onToast('success', res.message);
        } else {
          setVerifyBanner({ ok: false, text: res.message });
          onToast('error', res.message);
        }
        if (onNavigate) {
          onNavigate('/client', true);
        }
        await refresh();
      } catch (err) {
        if (!cancelled) {
          const msg = (err as Error)?.message || 'Payment verification failed.';
          setVerifyBanner({ ok: false, text: msg });
          onToast('error', msg);
        }
      } finally {
        if (!cancelled) setVerifyingRef(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [firebaseUser, settings, loading, search, verifyingRef, profile, membership?.renewalCount, onNavigate, onToast, refresh]);

  const handlePayNow = async () => {
    if (!firebaseUser || !settings) return;
    if (!settings.activationRequired) {
      onToast('error', 'Monthly account activation is currently disabled by administration.');
      return;
    }
    if (settings.monthlyFee <= 0) {
      onToast('error', 'Monthly activation fee is currently set to zero.');
      return;
    }
    setPaying(true);
    try {
      const init = await initializeActivationPayment({
        userId: firebaseUser.uid,
        clientName: profile?.displayName || firebaseUser.displayName || 'Client',
        clientEmail: firebaseUser.email || '',
        amount: settings.monthlyFee,
        currency: settings.currency,
        billingPeriodKey: currentBillingPeriodKey(),
      });
      if (init.authorizationUrl && init.authorizationUrl.startsWith('https://')) {
        window.location.assign(init.authorizationUrl);
      } else {
        throw new Error('Payment gateway did not return a valid secure checkout URL.');
      }
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Unable to launch Paystack checkout.');
    } finally {
      setPaying(false);
    }
  };

  const handleManualVerify = async (reference: string) => {
    if (!firebaseUser || !settings) return;
    setVerifyingRef(reference);
    try {
      const res = await verifyAndActivateMembershipPayment({
        userId: firebaseUser.uid,
        clientName: profile?.displayName || firebaseUser.displayName || 'Client',
        clientEmail: firebaseUser.email || '',
        reference,
        expectedAmount: settings.monthlyFee,
        expectedCurrency: settings.currency,
        existingRenewalCount: membership?.renewalCount || 0,
      });
      if (res.verified) {
        await advanceReferralActivationSatisfied(firebaseUser.uid).catch(() => undefined);
        onToast('success', res.message);
      } else {
        onToast('error', res.message);
      }
      await refresh();
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Verification failed.');
    } finally {
      setVerifyingRef(null);
    }
  };

  if (loading) {
    return (
      <div className="glass-panel rounded-2xl p-10 flex items-center justify-center gap-3 text-sm text-[#94A3B8]">
        <Loader2 className="w-5 h-5 animate-spin text-[#00D98B]" />
        Loading membership &amp; activation details...
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-sm text-rose-300">
        Unable to load membership settings. Please refresh the page.
      </div>
    );
  }

  const effective = computeEffectiveMembershipStatus(
    membership,
    settings,
    profile?.registrationSubmittedAt || undefined,
  );
  const needsPayment =
    settings.activationRequired &&
    (effective.status === 'AWAITING_PAYMENT' ||
      effective.status === 'EXPIRED' ||
      effective.status === 'EXPIRING_SOON' ||
      effective.status === 'PAYMENT_PENDING');

  const approvalLabel = (profile?.approvalStatus || (accountStatus === 'active' ? 'approved' : accountStatus))
    .replace(/_/g, ' ')
    .toUpperCase();

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
            Account Membership &amp; Billing
          </p>
          <h1 className="tp-page-title text-[#F8FAFC] mt-1">Membership &amp; Activation</h1>
          <p className="text-xs text-[#94A3B8] mt-1 max-w-2xl">
            Manage your monthly client account activation, review exact calendar-month billing periods, and track verified Paystack receipts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          className="glass-btn inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Status
        </button>
      </div>

      {/* Verification Callback Banner */}
      {verifyBanner && (
        <div
          className={`rounded-2xl p-4 border text-xs flex items-start gap-3 ${
            verifyBanner.ok
              ? 'bg-[#00D98B]/10 border-[#00D98B]/30 text-[#00D98B]'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
          }`}
        >
          {verifyBanner.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{verifyBanner.text}</span>
        </div>
      )}

      {/* Honest Waiver Banner when Admin switches activation OFF */}
      {!settings.activationRequired && (
        <div className="rounded-2xl p-4 bg-[#00D98B]/10 border border-[#00D98B]/30 text-xs text-[#A7F3D0] flex items-start gap-3">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#00D98B]" />
          <div>
            <p className="font-semibold text-[#F8FAFC]">Monthly Account Activation Fee Is Currently Waived</p>
            <p className="mt-0.5 text-[#CBD5E1]">
              Administration has temporarily disabled the monthly activation requirement. You are not required to pay right now to keep your account active. All previous verified payment records remain safely preserved below.
            </p>
          </div>
        </div>
      )}

      {/* KPI & Status Cards (separating Account Approval Status vs Membership Payment Status) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="glass-panel rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wider text-[#94A3B8] font-semibold">
              Account Approval Status
            </span>
            <ShieldCheck className="w-4 h-4 text-[#38BDF8]" />
          </div>
          <p className="text-lg font-bold text-[#F8FAFC]">{approvalLabel}</p>
          <p className="text-[11px] text-[#94A3B8]">
            Managed independently from your monthly activation payment status.
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wider text-[#94A3B8] font-semibold">
              Membership Status
            </span>
            <CreditCard className="w-4 h-4 text-[#00D98B]" />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`px-2.5 py-1 text-xs font-bold rounded-lg border ${
                STATUS_BADGE[effective.status] || 'bg-white/10 text-[#CBD5E1] border-white/15'
              }`}
            >
              {effective.status.replace(/_/g, ' ')}
            </span>
            {effective.inGracePeriod && (
              <span className="text-[11px] font-medium text-amber-300">Grace period active</span>
            )}
          </div>
          <p className="text-[11px] text-[#94A3B8]">
            {effective.daysRemaining !== null
              ? `${effective.daysRemaining} day(s) remaining in current calendar-month cycle.`
              : settings.activationRequired
                ? 'Activate your account to begin your calendar-month membership period.'
                : 'Access is currently waived by administration.'}
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wider text-[#94A3B8] font-semibold">
              Monthly Activation Fee
            </span>
            <Calendar className="w-4 h-4 text-[#00D98B]" />
          </div>
          <p className="text-2xl font-bold text-[#F8FAFC] tabular-nums">
            {settings.currency} {Number(settings.monthlyFee).toLocaleString()}
          </p>
          <p className="text-[11px] text-[#94A3B8]">
            Per exact calendar month · {settings.gracePeriodDays}-day grace window
          </p>
        </div>
      </div>

      {/* Billing Summary & Paystack Action Card */}
      <div className="glass-panel rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2">
          <h2 className="text-base font-bold text-[#F8FAFC]">
            {effective.status === 'ACTIVE'
              ? 'Active Membership Cycle'
              : effective.status === 'EXPIRING_SOON'
                ? 'Renewal Recommended Soon'
                : effective.status === 'EXEMPT_OFF'
                  ? 'Activation Currently Waived'
                  : effective.status === 'ADMIN_EXEMPT'
                    ? 'Administrative Exemption Granted'
                    : 'Activate Your Client Account'}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1 text-xs">
            <div>
              <p className="text-[#94A3B8]">Current Period</p>
              <p className="font-semibold text-[#F8FAFC] tabular-nums">
                {membership?.billingPeriodKey || currentBillingPeriodKey()}
              </p>
            </div>
            <div>
              <p className="text-[#94A3B8]">Period Start</p>
              <p className="font-semibold text-[#F8FAFC]">{fmtDate(membership?.periodStartIso)}</p>
            </div>
            <div>
              <p className="text-[#94A3B8]">Expiry Date</p>
              <p className="font-semibold text-[#F8FAFC]">{fmtDate(membership?.periodEndIso)}</p>
            </div>
          </div>
          <p className="text-[11px] text-[#94A3B8] pt-1">
            All payments are securely verified server-side via Paystack before activation. Returning from checkout alone never activates an account without confirmed settlement.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row lg:flex-col gap-2.5 shrink-0">
          {settings.activationRequired && (
            <button
              type="button"
              onClick={() => void handlePayNow()}
              disabled={paying}
              className="cta-emerald-glow inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-bold disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {paying ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}
              {paying
                ? 'Connecting Paystack...'
                : needsPayment
                  ? `Pay ${settings.currency} ${settings.monthlyFee} Now`
                  : `Renew Early (${settings.currency} ${settings.monthlyFee})`}
            </button>
          )}
          {verifyingRef && (
            <span className="inline-flex items-center justify-center gap-2 text-xs text-[#38BDF8]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Verifying {verifyingRef}...
            </span>
          )}
        </div>
      </div>

      {/* Payment & Renewal History Tabs */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setHistoryTab('payments')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                historyTab === 'payments'
                  ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
              }`}
            >
              Payment History ({payments.length})
            </button>
            <button
              type="button"
              onClick={() => setHistoryTab('renewals')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                historyTab === 'renewals'
                  ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
              }`}
            >
              Renewal Cycles ({renewals.length})
            </button>
          </div>
          <span className="text-[11px] text-[#64748B] flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            Verified ledger records
          </span>
        </div>

        {historyTab === 'payments' ? (
          <div className="overflow-x-auto">
            {payments.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#94A3B8]">
                No membership activation payments recorded yet.
              </div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="px-5 py-3">Reference</th>
                    <th className="px-5 py-3">Period</th>
                    <th className="px-5 py-3">Amount</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Date</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {payments.map((p) => (
                    <tr key={p.id} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3.5 font-mono text-[#F8FAFC]">{p.reference}</td>
                      <td className="px-5 py-3.5 text-[#CBD5E1]">{p.billingPeriodKey}</td>
                      <td className="px-5 py-3.5 font-semibold text-[#F8FAFC] tabular-nums">
                        {p.currency} {Number(p.amountPaid || p.amountExpected).toLocaleString()}
                      </td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold rounded border ${
                            PAY_STATUS_BADGE[p.status] || 'bg-white/10 text-[#CBD5E1] border-white/15'
                          }`}
                        >
                          {p.status.replace(/_/g, ' ').toUpperCase()}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-[#94A3B8]">{fmtDate(p.paidAtIso || p.createdAtIso)}</td>
                      <td className="px-5 py-3.5 text-right">
                        {p.status === 'pending_verification' || p.status === 'initiated' ? (
                          <button
                            type="button"
                            disabled={verifyingRef === p.reference}
                            onClick={() => void handleManualVerify(p.reference)}
                            className="text-[#38BDF8] hover:underline font-semibold cursor-pointer"
                          >
                            {verifyingRef === p.reference ? 'Verifying...' : 'Verify Now'}
                          </button>
                        ) : (
                          <span className="text-[#64748B]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            {renewals.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#94A3B8]">
                No renewal cycles recorded yet.
              </div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="px-5 py-3">Period</th>
                    <th className="px-5 py-3">Type</th>
                    <th className="px-5 py-3">Start</th>
                    <th className="px-5 py-3">Expiry</th>
                    <th className="px-5 py-3">Amount</th>
                    <th className="px-5 py-3">Reference</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {renewals.map((r) => (
                    <tr key={r.id} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3.5 font-semibold text-[#F8FAFC]">{r.billingPeriodKey}</td>
                      <td className="px-5 py-3.5 text-[#CBD5E1] capitalize">
                        {r.type.replace(/_/g, ' ')}
                      </td>
                      <td className="px-5 py-3.5 text-[#94A3B8]">{fmtDate(r.periodStartIso)}</td>
                      <td className="px-5 py-3.5 text-[#94A3B8]">{fmtDate(r.periodEndIso)}</td>
                      <td className="px-5 py-3.5 font-semibold text-[#00D98B] tabular-nums">
                        {r.currency} {Number(r.amountPaid).toLocaleString()}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-[#94A3B8]">{r.paymentReference}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
