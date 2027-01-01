import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  FileUp,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  computeEffectiveMembershipStatus,
  loadClientMembershipBundle,
} from '../../lib/membership';
import {
  fetchManualPaymentConfig,
  listManualPayments,
  resubmitManualPayment,
  submitManualPayment,
  uploadPaymentEvidence,
} from '../../lib/manualPayments';
import {
  DEFAULT_MANUAL_PAYMENT_CONFIG,
  MANUAL_PAYMENT_CATEGORY_LABELS,
  MANUAL_PAYMENT_METHOD_LABELS,
  MANUAL_PAYMENT_STATUS_LABELS,
  type ManualPaymentCategory,
  type ManualPaymentConfig,
  type ManualPaymentMethod,
  type ManualPaymentRecord,
} from '../../types/manualPayment';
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

const MANUAL_STATUS_STYLE: Record<string, string> = {
  PENDING_VERIFICATION: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
  UNDER_REVIEW: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  APPROVED: 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30',
  REJECTED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  CORRECTION_REQUIRED: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
};

const MEMBERSHIP_STATUS_STYLE: Record<string, string> = {
  ACTIVE: 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30',
  EXPIRING_SOON: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  EXPIRED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  AWAITING_PAYMENT: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  PAYMENT_PENDING: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
  EXEMPT_OFF: 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30',
  ADMIN_EXEMPT: 'bg-[#8B5CF6]/15 text-[#C4B5FD] border-[#8B5CF6]/30',
};

function fmtDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function MembershipActivationView({ onToast }: MembershipActivationViewProps) {
  const { firebaseUser, profile, accountStatus } = useAuth();
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<MembershipSettings | null>(null);
  const [membership, setMembership] = useState<ClientMembershipRecord | null>(null);
  const [legacyPayments, setLegacyPayments] = useState<MembershipPaymentRecord[]>([]);
  const [renewals, setRenewals] = useState<MembershipRenewalRecord[]>([]);
  const [manualConfig, setManualConfig] = useState<ManualPaymentConfig>(DEFAULT_MANUAL_PAYMENT_CONFIG);
  const [manualPayments, setManualPayments] = useState<ManualPaymentRecord[]>([]);
  const [configError, setConfigError] = useState<string>('');
  const [historyTab, setHistoryTab] = useState<'manual' | 'renewals' | 'legacy'>('manual');

  // Submission form state
  const [category, setCategory] = useState<ManualPaymentCategory>('activation_fee');
  const [paymentMethod, setPaymentMethod] = useState<ManualPaymentMethod>('mpesa');
  const [transactionCode, setTransactionCode] = useState('');
  const [submittedAmount, setSubmittedAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayIsoDate());
  const [clientNote, setClientNote] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Resubmission modal state (for CORRECTION_REQUIRED records)
  const [resubmitTarget, setResubmitTarget] = useState<ManualPaymentRecord | null>(null);
  const [resubCode, setResubCode] = useState('');
  const [resubAmount, setResubAmount] = useState('');
  const [resubDate, setResubDate] = useState(todayIsoDate());
  const [resubNote, setResubNote] = useState('');
  const [resubFile, setResubFile] = useState<File | null>(null);
  const [resubmitting, setResubmitting] = useState(false);

  const refresh = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setConfigError('');
    try {
      const [bundle, cfgRes, mpRes] = await Promise.all([
        loadClientMembershipBundle(firebaseUser.uid),
        fetchManualPaymentConfig().catch((err: Error) => {
          setConfigError(err.message || 'Unable to load payment instructions.');
          return DEFAULT_MANUAL_PAYMENT_CONFIG;
        }),
        listManualPayments().catch(() => ({ payments: [], duplicates: [] })),
      ]);
      setSettings(bundle.settings);
      setMembership(bundle.membership);
      setLegacyPayments(bundle.payments);
      setRenewals(bundle.renewals);
      setManualConfig(cfgRes);
      setManualPayments(mpRes.payments);

      const defaultAmt =
        category === 'activation_fee'
          ? cfgRes.activationFee
          : category === 'renewal_fee'
            ? cfgRes.renewalFee
            : cfgRes.serviceFeeDefault;
      if (defaultAmt > 0 && !submittedAmount) {
        setSubmittedAmount(String(defaultAmt));
      }
      if (!cfgRes.mpesaEnabled && cfgRes.bankEnabled) setPaymentMethod('bank_transfer');
      else if (!cfgRes.mpesaEnabled && !cfgRes.bankEnabled && cfgRes.otherEnabled) setPaymentMethod('other');
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Failed to load membership & payment details.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, category, submittedAmount, onToast]);

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firebaseUser]);

  const expectedAmount = useMemo(() => {
    if (category === 'activation_fee') return manualConfig.activationFee;
    if (category === 'renewal_fee') return manualConfig.renewalFee;
    if (category === 'service_fee') return manualConfig.serviceFeeDefault;
    return 0;
  }, [category, manualConfig]);

  useEffect(() => {
    if (expectedAmount > 0) {
      setSubmittedAmount(String(expectedAmount));
    }
  }, [expectedAmount]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    if (!firebaseUser.emailVerified) {
      onToast('error', 'Please verify your email address before submitting a manual payment.');
      return;
    }
    const cleanCode = transactionCode.trim();
    if (cleanCode.length < 4) {
      onToast('error', 'Enter your transaction reference or M-PESA confirmation code (min 4 characters).');
      return;
    }
    const amt = Number(submittedAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onToast('error', 'Enter a valid positive amount paid.');
      return;
    }
    if (manualConfig.requireEvidence && !evidenceFile) {
      onToast('error', 'Please attach your payment receipt or screenshot (PDF, PNG, JPG, or WEBP).');
      return;
    }

    setSubmitting(true);
    try {
      let evidencePayload: {
        evidenceUrl?: string;
        evidencePath?: string;
        evidenceName?: string;
        evidenceContentType?: string;
        evidenceSizeBytes?: number;
      } = {};
      if (evidenceFile) {
        evidencePayload = await uploadPaymentEvidence(firebaseUser.uid, evidenceFile);
      }

      const res = await submitManualPayment({
        category,
        paymentMethod,
        transactionCode: cleanCode,
        expectedAmount: expectedAmount > 0 ? expectedAmount : amt,
        submittedAmount: amt,
        paymentDate,
        clientNote: clientNote.trim(),
        ...evidencePayload,
      });

      onToast(
        'success',
        `Payment submitted (Ref: ${res.paymentReference}). Status is Pending Verification until personally approved by an administrator.`,
      );
      setTransactionCode('');
      setClientNote('');
      setEvidenceFile(null);
      setHistoryTab('manual');
      await refresh();
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Unable to submit payment for verification.');
    } finally {
      setSubmitting(false);
    }
  };

  const openResubmit = (record: ManualPaymentRecord) => {
    setResubmitTarget(record);
    setResubCode(record.transactionCode);
    setResubAmount(String(record.submittedAmount));
    setResubDate(record.paymentDate || todayIsoDate());
    setResubNote(record.clientNote || '');
    setResubFile(null);
  };

  const handleResubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !resubmitTarget) return;
    setResubmitting(true);
    try {
      let evidenceUrl = resubmitTarget.evidenceUrl;
      let evidencePath = resubmitTarget.evidencePath;
      let evidenceName = resubmitTarget.evidenceName;
      if (resubFile) {
        const up = await uploadPaymentEvidence(firebaseUser.uid, resubFile, resubmitTarget.id);
        evidenceUrl = up.evidenceUrl;
        evidencePath = up.evidencePath;
        evidenceName = up.evidenceName;
      }
      await resubmitManualPayment(resubmitTarget.id, {
        transactionCode: resubCode.trim(),
        submittedAmount: Number(resubAmount),
        paymentDate: resubDate,
        clientNote: resubNote.trim(),
        evidenceUrl,
        evidencePath,
        evidenceName,
      });
      onToast('success', `Corrections resubmitted for ${resubmitTarget.paymentReference}. Back in Pending Verification.`);
      setResubmitTarget(null);
      await refresh();
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Failed to resubmit payment correction.');
    } finally {
      setResubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="glass-panel rounded-2xl p-10 flex items-center justify-center gap-3 text-sm text-[#94A3B8]">
        <Loader2 className="w-5 h-5 animate-spin text-[#00D98B]" />
        Loading membership &amp; manual payment details...
      </div>
    );
  }

  const effective = settings
    ? computeEffectiveMembershipStatus(membership, settings, profile?.registrationSubmittedAt || undefined)
    : { status: 'EXEMPT_OFF', hasAccess: true, daysRemaining: null as number | null, inGracePeriod: false };

  const approvalLabel = (profile?.approvalStatus || (accountStatus === 'active' ? 'approved' : accountStatus))
    .replace(/_/g, ' ')
    .toUpperCase();

  const hasAnyMethodConfigured =
    (manualConfig.mpesaEnabled && (manualConfig.mpesaPaybill || manualConfig.mpesaTillNumber || manualConfig.mpesaRecipientName || manualConfig.mpesaInstructions)) ||
    (manualConfig.bankEnabled && (manualConfig.bankAccountNumber || manualConfig.bankName || manualConfig.bankInstructions)) ||
    (manualConfig.otherEnabled && manualConfig.otherInstructions);

  const pendingCount = manualPayments.filter((p) => p.status === 'PENDING_VERIFICATION' || p.status === 'UNDER_REVIEW').length;
  const approvedCount = manualPayments.filter((p) => p.status === 'APPROVED').length;
  const correctionCount = manualPayments.filter((p) => p.status === 'CORRECTION_REQUIRED').length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
            Manual Payment Verification
          </p>
          <h1 className="tp-page-title text-[#F8FAFC] mt-1">Payments, Activation &amp; Renewal</h1>
          <p className="text-xs text-[#94A3B8] mt-1 max-w-2xl">
            All payments on TASKPAY.COM are made manually and personally verified by an authorized administrator. Submitting a code or receipt never activates an account automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          className="glass-btn inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {configError && (
        <div className="rounded-2xl p-4 bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{configError}</span>
        </div>
      )}

      {/* Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="glass-panel rounded-2xl p-5 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wider text-[#94A3B8] font-semibold">Application Approval</span>
            <ShieldCheck className="w-4 h-4 text-[#38BDF8]" />
          </div>
          <p className="text-lg font-bold text-[#F8FAFC]">{approvalLabel}</p>
          <p className="text-[11px] text-[#94A3B8]">
            Required independently alongside email verification and manual payment approval.
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-5 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wider text-[#94A3B8] font-semibold">Account Validity</span>
            <Calendar className="w-4 h-4 text-[#00D98B]" />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`px-2.5 py-1 text-xs font-bold rounded-lg border ${MEMBERSHIP_STATUS_STYLE[effective.status] || 'bg-white/10 text-[#CBD5E1] border-white/15'}`}>
              {effective.status.replace(/_/g, ' ')}
            </span>
          </div>
          <p className="text-[11px] text-[#94A3B8]">
            {membership?.periodEndIso
              ? `Valid until ${fmtDate(membership.periodEndIso)}${effective.daysRemaining !== null ? ` (${effective.daysRemaining} day(s) left)` : ''}`
              : `Renewal cycle: ${manualConfig.renewalPeriodDays} days`}
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-5 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wider text-[#94A3B8] font-semibold">My Manual Payments</span>
            <Clock className="w-4 h-4 text-[#38BDF8]" />
          </div>
          <div className="flex items-center gap-3 text-xs pt-1">
            <span className="text-[#38BDF8] font-bold">{pendingCount} pending</span>
            <span className="text-[#00D98B] font-bold">{approvedCount} approved</span>
            {correctionCount > 0 && <span className="text-amber-300 font-bold">{correctionCount} action needed</span>}
          </div>
          <p className="text-[11px] text-[#94A3B8]">
            Currency: {manualConfig.currency}
          </p>
        </div>
      </div>

      {/* Main Split: Instructions + Submission Form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Administrator-Configured Payment Instructions */}
        <div className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-[#F8FAFC]">Payment Instructions</h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Make your payment outside the website using the official details configured by administration, then submit your confirmation code below.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] p-3">
              <p className="text-[#94A3B8]">Activation Fee</p>
              <p className="text-sm font-bold text-[#F8FAFC] tabular-nums mt-0.5">
                {manualConfig.activationFee > 0
                  ? `${manualConfig.currency} ${manualConfig.activationFee.toLocaleString()}`
                  : 'Not set'}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] p-3">
              <p className="text-[#94A3B8]">Renewal Fee</p>
              <p className="text-sm font-bold text-[#F8FAFC] tabular-nums mt-0.5">
                {manualConfig.renewalFee > 0
                  ? `${manualConfig.currency} ${manualConfig.renewalFee.toLocaleString()}`
                  : 'Not set'}
              </p>
            </div>
          </div>

          {!hasAnyMethodConfigured ? (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-4 text-xs text-amber-200 leading-relaxed">
              Official payment recipient details have not been configured by the administrator yet. Please contact TASKPAY.COM support before sending funds.
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              {manualConfig.mpesaEnabled && (manualConfig.mpesaPaybill || manualConfig.mpesaTillNumber || manualConfig.mpesaRecipientName || manualConfig.mpesaInstructions) && (
                <div className="rounded-xl bg-[#080F1B] border border-[#00D98B]/25 p-4 space-y-1.5">
                  <p className="font-bold text-[#00D98B]">M-PESA Instructions</p>
                  {manualConfig.mpesaRecipientName && <p className="text-[#CBD5E1]">Recipient: <strong className="text-[#F8FAFC]">{manualConfig.mpesaRecipientName}</strong></p>}
                  {manualConfig.mpesaPaybill && <p className="text-[#CBD5E1]">Paybill: <strong className="text-[#F8FAFC] font-mono">{manualConfig.mpesaPaybill}</strong></p>}
                  {manualConfig.mpesaTillNumber && <p className="text-[#CBD5E1]">Till Number: <strong className="text-[#F8FAFC] font-mono">{manualConfig.mpesaTillNumber}</strong></p>}
                  {manualConfig.mpesaAccountFormat && <p className="text-[#CBD5E1]">Account Ref: <strong className="text-[#F8FAFC]">{manualConfig.mpesaAccountFormat}</strong></p>}
                  {manualConfig.mpesaInstructions && <p className="text-[#94A3B8] pt-1 leading-relaxed">{manualConfig.mpesaInstructions}</p>}
                </div>
              )}

              {manualConfig.bankEnabled && (manualConfig.bankName || manualConfig.bankAccountNumber || manualConfig.bankInstructions) && (
                <div className="rounded-xl bg-[#080F1B] border border-[#38BDF8]/25 p-4 space-y-1.5">
                  <p className="font-bold text-[#38BDF8]">Bank Transfer Instructions</p>
                  {manualConfig.bankName && <p className="text-[#CBD5E1]">Bank: <strong className="text-[#F8FAFC]">{manualConfig.bankName}</strong></p>}
                  {manualConfig.bankAccountName && <p className="text-[#CBD5E1]">Account Name: <strong className="text-[#F8FAFC]">{manualConfig.bankAccountName}</strong></p>}
                  {manualConfig.bankAccountNumber && <p className="text-[#CBD5E1]">Account No: <strong className="text-[#F8FAFC] font-mono">{manualConfig.bankAccountNumber}</strong></p>}
                  {manualConfig.bankBranch && <p className="text-[#CBD5E1]">Branch: <strong className="text-[#F8FAFC]">{manualConfig.bankBranch}</strong></p>}
                  {manualConfig.bankInstructions && <p className="text-[#94A3B8] pt-1 leading-relaxed">{manualConfig.bankInstructions}</p>}
                </div>
              )}

              {manualConfig.otherEnabled && manualConfig.otherInstructions && (
                <div className="rounded-xl bg-[#080F1B] border border-white/15 p-4 space-y-1.5">
                  <p className="font-bold text-[#F8FAFC]">{manualConfig.otherMethodLabel || 'Other Manual Payment'}</p>
                  <p className="text-[#94A3B8] leading-relaxed">{manualConfig.otherInstructions}</p>
                </div>
              )}
            </div>
          )}

          {manualConfig.submissionInstructions && (
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 text-[11px] text-[#CBD5E1] leading-relaxed">
              {manualConfig.submissionInstructions}
            </div>
          )}
        </div>

        {/* Manual Payment Submission Form */}
        <form onSubmit={handleSubmit} className="lg:col-span-7 glass-panel rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#F8FAFC]">Submit Payment for Verification</h2>
              <p className="text-xs text-[#94A3B8] mt-0.5">
                Every submission starts as <strong className="text-[#38BDF8]">PENDING VERIFICATION</strong> and is reviewed manually by an administrator.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Payment Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ManualPaymentCategory)}
                className="tp-input text-xs"
              >
                <option value="activation_fee">Account Activation Fee</option>
                <option value="renewal_fee">Account Renewal Fee</option>
                <option value="service_fee">Configured Service Fee</option>
                <option value="other">Other Authorized Charge</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Payment Method</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as ManualPaymentMethod)}
                className="tp-input text-xs"
              >
                <option value="mpesa">M-PESA</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="other">{manualConfig.otherMethodLabel || 'Other Manual Method'}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                Transaction Code / M-PESA Confirmation
              </label>
              <input
                required
                value={transactionCode}
                onChange={(e) => setTransactionCode(e.target.value.toUpperCase())}
                placeholder="e.g. UBA12XYZ34"
                className="tp-input text-xs font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                Amount Paid ({manualConfig.currency})
              </label>
              <input
                required
                type="number"
                min="1"
                step="0.01"
                value={submittedAmount}
                onChange={(e) => setSubmittedAmount(e.target.value)}
                placeholder={expectedAmount > 0 ? String(expectedAmount) : 'Enter amount paid'}
                className="tp-input text-xs tabular-nums"
              />
              {expectedAmount > 0 && (
                <p className="text-[10px] text-[#94A3B8] mt-1">
                  Expected: {manualConfig.currency} {expectedAmount.toLocaleString()}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Payment Date</label>
              <input
                required
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="tp-input text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                Payment Evidence {manualConfig.requireEvidence ? '(Required)' : '(Optional)'}
              </label>
              <label className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-[#080F1B] border border-white/[0.12] hover:border-[#00D98B]/50 cursor-pointer text-xs text-[#CBD5E1] truncate">
                <Upload className="w-4 h-4 text-[#00D98B] shrink-0" />
                <span className="truncate">{evidenceFile ? evidenceFile.name : 'Upload PDF, PNG, JPG, or WEBP (max 10 MB)'}</span>
                <input
                  type="file"
                  accept="application/pdf,image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(e) => setEvidenceFile(e.target.files?.[0] || null)}
                />
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Notes for Administrator (Optional)</label>
            <textarea
              rows={2}
              value={clientNote}
              onChange={(e) => setClientNote(e.target.value)}
              placeholder="Sender phone number/name or extra clarification..."
              className="tp-input text-xs resize-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="cta-emerald-glow w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-bold disabled:opacity-60 cursor-pointer"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />}
            {submitting ? 'Submitting for Review...' : 'Submit Payment for Admin Verification'}
          </button>
        </form>
      </div>

      {/* History Tabs */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setHistoryTab('manual')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                historyTab === 'manual' ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30' : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              Manual Submissions ({manualPayments.length})
            </button>
            <button
              type="button"
              onClick={() => setHistoryTab('renewals')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                historyTab === 'renewals' ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30' : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              Renewal Cycles ({renewals.length})
            </button>
            {legacyPayments.length > 0 && (
              <button
                type="button"
                onClick={() => setHistoryTab('legacy')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  historyTab === 'legacy' ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30' : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                Historical Records ({legacyPayments.length})
              </button>
            )}
          </div>
          <span className="text-[11px] text-[#64748B]">All records preserved for audit</span>
        </div>

        {historyTab === 'manual' && (
          <div className="overflow-x-auto">
            {manualPayments.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#94A3B8]">
                No manual payment submissions recorded yet.
              </div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="px-5 py-3">Reference</th>
                    <th className="px-5 py-3">Category</th>
                    <th className="px-5 py-3">Method / Code</th>
                    <th className="px-5 py-3">Amount</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Submitted</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {manualPayments.map((p) => (
                    <tr key={p.id} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3.5 font-mono text-[#F8FAFC]">{p.paymentReference}</td>
                      <td className="px-5 py-3.5 text-[#CBD5E1]">{p.categoryLabel || MANUAL_PAYMENT_CATEGORY_LABELS[p.category]}</td>
                      <td className="px-5 py-3.5">
                        <span className="text-[#CBD5E1]">{MANUAL_PAYMENT_METHOD_LABELS[p.paymentMethod] || p.paymentMethod}</span>
                        <span className="block font-mono text-[11px] text-[#94A3B8]">{p.transactionCode}</span>
                      </td>
                      <td className="px-5 py-3.5 font-semibold text-[#F8FAFC] tabular-nums">
                        {p.currency} {Number(p.verifiedAmount ?? p.submittedAmount).toLocaleString()}
                      </td>
                      <td className="px-5 py-3.5">
                        <span className={`px-2 py-0.5 text-[10px] font-bold rounded border ${MANUAL_STATUS_STYLE[p.status] || 'bg-white/10 text-[#CBD5E1]'}`}>
                          {MANUAL_PAYMENT_STATUS_LABELS[p.status] || p.status}
                        </span>
                        {(p.rejectionReason || p.correctionReason) && (
                          <p className="text-[10px] text-amber-300 mt-1 max-w-[200px]">
                            {p.rejectionReason || p.correctionReason}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-[#94A3B8]">{fmtDate(p.submittedAtIso)}</td>
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        {p.status === 'CORRECTION_REQUIRED' ? (
                          <button
                            type="button"
                            onClick={() => openResubmit(p)}
                            className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200 font-semibold cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Resubmit
                          </button>
                        ) : p.evidenceUrl ? (
                          <a
                            href={p.evidenceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#38BDF8] hover:underline font-medium"
                          >
                            Receipt
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : p.status === 'APPROVED' ? (
                          <CheckCircle2 className="w-4 h-4 text-[#00D98B] inline" />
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
        )}

        {historyTab === 'renewals' && (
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
                      <td className="px-5 py-3.5 text-[#CBD5E1] capitalize">{r.type.replace(/_/g, ' ')}</td>
                      <td className="px-5 py-3.5 text-[#94A3B8]">{fmtDate(r.periodStartIso)}</td>
                      <td className="px-5 py-3.5 text-[#94A3B8]">{fmtDate(r.periodEndIso)}</td>
                      <td className="px-5 py-3.5 font-semibold text-[#00D98B] tabular-nums">{r.currency} {Number(r.amountPaid).toLocaleString()}</td>
                      <td className="px-5 py-3.5 font-mono text-[#94A3B8]">{r.paymentReference}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {historyTab === 'legacy' && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-5 py-3">Reference</th>
                  <th className="px-5 py-3">Period</th>
                  <th className="px-5 py-3">Amount</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {legacyPayments.map((p) => (
                  <tr key={p.id} className="hover:bg-white/[0.02]">
                    <td className="px-5 py-3.5 font-mono text-[#F8FAFC]">{p.reference}</td>
                    <td className="px-5 py-3.5 text-[#CBD5E1]">{p.billingPeriodKey}</td>
                    <td className="px-5 py-3.5 font-semibold text-[#F8FAFC] tabular-nums">{p.currency} {Number(p.amountPaid || p.amountExpected).toLocaleString()}</td>
                    <td className="px-5 py-3.5 text-[#94A3B8] uppercase">{p.status}</td>
                    <td className="px-5 py-3.5 text-[#94A3B8]">{fmtDate(p.paidAtIso || p.createdAtIso)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Resubmit Correction Modal */}
      {resubmitTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm">
          <form onSubmit={handleResubmit} className="glass-panel rounded-2xl p-6 max-w-md w-full space-y-4 border border-amber-500/30">
            <div>
              <h3 className="text-base font-bold text-[#F8FAFC]">Resubmit Payment Correction</h3>
              <p className="text-xs text-amber-200 mt-1">
                Admin requested: {resubmitTarget.correctionReason}
              </p>
              <p className="text-[11px] text-[#94A3B8] mt-0.5">
                Updating existing record <span className="font-mono text-[#F8FAFC]">{resubmitTarget.paymentReference}</span> (no duplicate created).
              </p>
            </div>
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1">Transaction Code</label>
              <input required value={resubCode} onChange={(e) => setResubCode(e.target.value.toUpperCase())} className="tp-input text-xs font-mono" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#CBD5E1] mb-1">Amount Paid</label>
                <input required type="number" step="0.01" min="1" value={resubAmount} onChange={(e) => setResubAmount(e.target.value)} className="tp-input text-xs tabular-nums" />
              </div>
              <div>
                <label className="block text-xs text-[#CBD5E1] mb-1">Payment Date</label>
                <input required type="date" value={resubDate} onChange={(e) => setResubDate(e.target.value)} className="tp-input text-xs" />
              </div>
            </div>
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1">Updated Receipt / Screenshot (optional)</label>
              <input
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp"
                onChange={(e) => setResubFile(e.target.files?.[0] || null)}
                className="text-xs text-[#CBD5E1] w-full"
              />
            </div>
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1">Clarification Note</label>
              <textarea rows={2} value={resubNote} onChange={(e) => setResubNote(e.target.value)} className="tp-input text-xs resize-none" />
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setResubmitTarget(null)}
                className="glass-btn px-4 py-2 text-xs text-[#CBD5E1] rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={resubmitting}
                className="cta-emerald-glow px-4 py-2 text-xs font-bold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer disabled:opacity-60"
              >
                {resubmitting ? 'Resubmitting...' : 'Resubmit for Review'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
