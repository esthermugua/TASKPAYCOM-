import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_MANUAL_PAYMENT_CONFIG,
  MANUAL_PAYMENT_CATEGORY_LABELS,
  MANUAL_PAYMENT_METHOD_LABELS,
  MANUAL_PAYMENT_STATUS_LABELS,
  type ManualPaymentConfig,
  type ManualPaymentCurrency,
  type ManualPaymentRecord,
  type ManualPaymentStatus,
} from '../../types/manualPayment';
import {
  fetchManualPaymentConfig,
  listManualPayments,
  reviewManualPayment,
  saveManualPaymentConfig,
} from '../../lib/manualPayments';

interface ManualPaymentsAdminProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  initialSubTab?: SubTab;
}

type SubTab = 'pending' | 'all' | 'duplicates' | 'settings';

function formatAmount(amount: number, currency: string): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `${currency} ${safe.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatIso(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function csvCell(value: unknown): string {
  const raw = String(value ?? '');
  // Neutralize CSV formula injection in spreadsheet tools
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function statusBadgeClass(status: ManualPaymentStatus): string {
  switch (status) {
    case 'APPROVED':
      return 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30';
    case 'UNDER_REVIEW':
      return 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30';
    case 'CORRECTION_REQUIRED':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'REJECTED':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    default:
      return 'bg-slate-500/15 text-slate-200 border-white/15';
  }
}

export function ManualPaymentsAdmin({
  onToast,
  initialSubTab = 'pending',
}: ManualPaymentsAdminProps) {
  const [subTab, setSubTab] = useState<SubTab>(initialSubTab);
  const [loading, setLoading] = useState(true);
  const [payments, setPayments] = useState<ManualPaymentRecord[]>([]);
  const [duplicates, setDuplicates] = useState<Array<{ code: string; paymentIds: string[] }>>([]);
  const [loadError, setLoadError] = useState('');

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  // Review drawer state
  const [selected, setSelected] = useState<ManualPaymentRecord | null>(null);
  const [verifiedAmountInput, setVerifiedAmountInput] = useState('');
  const [adminNoteInput, setAdminNoteInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [processingAction, setProcessingAction] = useState<string | null>(null);
  const [lastDecisionBanner, setLastDecisionBanner] = useState<{
    tone: 'success' | 'warning';
    text: string;
  } | null>(null);

  // Payment settings state
  const [config, setConfig] = useState<ManualPaymentConfig>(DEFAULT_MANUAL_PAYMENT_CONFIG);
  const [reminderDaysText, setReminderDaysText] = useState('7, 3, 1');
  const [configReason, setConfigReason] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [listRes, cfgRes] = await Promise.all([
        listManualPayments(),
        fetchManualPaymentConfig(),
      ]);
      setPayments(listRes.payments);
      setDuplicates(listRes.duplicates);
      setConfig(cfgRes);
      setReminderDaysText((cfgRes.reminderDaysBeforeExpiry || [7, 3, 1]).join(', '));
      setSelected((prev) =>
        prev ? listRes.payments.find((p) => p.id === prev.id) || null : null,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load manual payments data.';
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openReview = (record: ManualPaymentRecord) => {
    setSelected(record);
    setVerifiedAmountInput(String(record.verifiedAmount ?? record.submittedAmount ?? ''));
    setAdminNoteInput(record.adminNote || '');
    setReasonInput('');
    setLastDecisionBanner(null);
  };

  const counts = useMemo(() => {
    const pending = payments.filter((p) => p.status === 'PENDING_VERIFICATION').length;
    const underReview = payments.filter((p) => p.status === 'UNDER_REVIEW').length;
    const correction = payments.filter((p) => p.status === 'CORRECTION_REQUIRED').length;
    const approved = payments.filter((p) => p.status === 'APPROVED').length;
    const rejected = payments.filter((p) => p.status === 'REJECTED').length;
    const approvedTotal = payments
      .filter((p) => p.status === 'APPROVED')
      .reduce((sum, p) => sum + Number(p.verifiedAmount ?? p.submittedAmount ?? 0), 0);
    return { pending, underReview, correction, approved, rejected, approvedTotal };
  }, [payments]);

  const pendingQueue = useMemo(
    () =>
      payments.filter(
        (p) =>
          p.status === 'PENDING_VERIFICATION' ||
          p.status === 'UNDER_REVIEW' ||
          p.status === 'CORRECTION_REQUIRED',
      ),
    [payments],
  );

  const filteredPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.paymentReference.toLowerCase().includes(q) ||
        p.clientName.toLowerCase().includes(q) ||
        p.clientEmail.toLowerCase().includes(q) ||
        p.transactionCode.toLowerCase().includes(q) ||
        p.userId.toLowerCase().includes(q)
      );
    });
  }, [payments, search, statusFilter, categoryFilter]);

  const runDecision = async (
    action: 'mark_under_review' | 'approve' | 'reject' | 'request_correction',
  ) => {
    if (!selected) return;
    if ((action === 'reject' || action === 'request_correction') && reasonInput.trim().length < 4) {
      onToast(
        'error',
        action === 'reject'
          ? 'Enter a rejection reason (minimum 4 characters).'
          : 'Enter a correction reason explaining what the client must fix (minimum 4 characters).',
      );
      return;
    }

    const parsedVerified = Number(verifiedAmountInput);
    if (action === 'approve' && (!Number.isFinite(parsedVerified) || parsedVerified <= 0)) {
      onToast('error', 'Enter a valid verified amount greater than 0 before approving.');
      return;
    }

    setProcessingAction(action);
    setLastDecisionBanner(null);
    try {
      const res = await reviewManualPayment(selected.id, {
        action,
        verifiedAmount: action === 'approve' ? Number(parsedVerified.toFixed(2)) : undefined,
        reason: reasonInput.trim() || undefined,
        adminNote: adminNoteInput.trim() || undefined,
      });

      let message = `Payment ${selected.paymentReference} updated to ${res.status}.`;
      let tone: 'success' | 'warning' = 'success';

      if (action === 'approve') {
        if (res.activationTriggered) {
          message = `Approved. Account met all requirements and was activated automatically.`;
        } else if (res.activationBlockedReason) {
          tone = 'warning';
          message = `Payment approved. Account was not activated yet: ${res.activationBlockedReason}`;
        } else {
          message = `Payment approved and recorded in immutable audit logs.`;
        }
      }

      if (res.emailStatus === 'provider_not_configured') {
        message += ' (Email logged: no transactional email provider configured yet.)';
      }

      setLastDecisionBanner({ tone, text: message });
      onToast(tone === 'warning' ? 'success' : 'success', message);
      setReasonInput('');
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save payment decision.');
    } finally {
      setProcessingAction(null);
    }
  };

  const exportCsv = () => {
    const header = [
      'Payment Reference',
      'Status',
      'Client Name',
      'Client Email',
      'Client UID',
      'Category',
      'Method',
      'Transaction Code',
      'Duplicate Flag',
      'Currency',
      'Expected Amount',
      'Submitted Amount',
      'Verified Amount',
      'Payment Date',
      'Submitted At',
      'Approved At',
      'Reviewed By',
      'Rejection/Correction Reason',
    ];
    const rows = filteredPayments.map((p) => [
      p.paymentReference,
      p.status,
      p.clientName,
      p.clientEmail,
      p.userId,
      p.categoryLabel || p.category,
      p.paymentMethod,
      p.transactionCode,
      p.duplicateFlag ? 'YES' : 'NO',
      p.currency,
      p.expectedAmount,
      p.submittedAmount,
      p.verifiedAmount ?? '',
      p.paymentDate,
      p.submittedAtIso,
      p.approvedAtIso,
      p.reviewedByEmail,
      p.rejectionReason || p.correctionReason || '',
    ]);
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `taskpay_manual_payments_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (configReason.trim().length < 4) {
      onToast('error', 'Enter a short reason for this configuration update (minimum 4 characters).');
      return;
    }
    const parsedDays = reminderDaysText
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0 && n <= 90)
      .sort((a, b) => b - a);

    setSavingConfig(true);
    try {
      const updated = await saveManualPaymentConfig({
        ...config,
        reminderDaysBeforeExpiry: parsedDays.length > 0 ? parsedDays : [7, 3, 1],
        reason: configReason.trim(),
      });
      setConfig(updated);
      setReminderDaysText((updated.reminderDaysBeforeExpiry || [7, 3, 1]).join(', '));
      setConfigReason('');
      onToast('success', 'Manual payment settings saved and recorded in audit logs.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save payment settings.');
    } finally {
      setSavingConfig(false);
    }
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => onToast('success', `${label} copied.`),
      () => onToast('error', `Could not copy ${label}.`),
    );
  };

  const hasRecipientDetails = Boolean(
    config.mpesaPaybill.trim() ||
      config.mpesaTillNumber.trim() ||
      config.mpesaRecipientName.trim() ||
      config.bankAccountNumber.trim() ||
      config.otherInstructions.trim(),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Manual Payments &amp; Verification</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            All TASKPAY.COM payments require manual administrator verification and approval before activation or renewal.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="glass-btn inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium text-[#F8FAFC] cursor-pointer self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="rounded-2xl border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-4 py-3 flex items-start gap-3">
        <ShieldCheck className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
        <p className="text-xs text-[#E2E8F0]">
          <strong>Manual-Only Policy Enforced:</strong> Automatic payment gateway verification and automatic approval are disabled. Approving a payment only triggers activation if the client also has a verified email, an approved application, a complete profile, and no active suspension or restriction.
        </p>
      </div>

      {!hasRecipientDetails && !loading && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <p className="text-xs text-amber-100">
              Official receiving payment details (M-PESA Paybill/Till, bank account, or other method) have not been configured yet. Clients will see a neutral notice until an administrator saves them in <strong>Payment Settings</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('settings')}
            className="text-xs font-semibold text-amber-200 underline whitespace-nowrap cursor-pointer"
          >
            Configure now
          </button>
        </div>
      )}

      {/* Summary metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="glass-panel rounded-2xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">Pending</p>
          <p className="text-2xl font-bold text-[#F8FAFC] mt-1 tabular-nums">{counts.pending}</p>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">Under Review</p>
          <p className="text-2xl font-bold text-[#38BDF8] mt-1 tabular-nums">{counts.underReview}</p>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">Correction Req.</p>
          <p className="text-2xl font-bold text-amber-300 mt-1 tabular-nums">{counts.correction}</p>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">Approved</p>
          <p className="text-2xl font-bold text-[#00D98B] mt-1 tabular-nums">{counts.approved}</p>
          <p className="text-[11px] text-[#94A3B8] mt-0.5 tabular-nums">
            {formatAmount(counts.approvedTotal, config.currency)}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">Duplicate Alerts</p>
          <p className="text-2xl font-bold text-rose-300 mt-1 tabular-nums">{duplicates.length}</p>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 border-b border-white/[0.08] pb-3">
        {(
          [
            { id: 'pending', label: `Pending Verification (${pendingQueue.length})`, icon: Clock },
            { id: 'all', label: `All Payments & Reports (${payments.length})`, icon: FileText },
            { id: 'duplicates', label: `Duplicate Detection (${duplicates.length})`, icon: ShieldAlert },
            { id: 'settings', label: 'Payment Settings', icon: Settings },
          ] as Array<{ id: SubTab; label: string; icon: typeof Clock }>
        ).map((item) => {
          const Icon = item.icon;
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium border cursor-pointer transition-colors ${
                active
                  ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30'
                  : 'bg-white/[0.03] text-[#CBD5E1] border-white/[0.08] hover:bg-white/[0.06]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {loadError && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200 flex items-start gap-2.5">
          <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Unable to load manual payments</p>
            <p className="mt-0.5 opacity-90">{loadError}</p>
          </div>
        </div>
      )}

      {/* Pending Verification Tab */}
      {subTab === 'pending' && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
            <h2 className="tp-card-title text-[#F8FAFC]">Verification Queue</h2>
            <span className="text-xs text-[#94A3B8]">
              {pendingQueue.length} item{pendingQueue.length === 1 ? '' : 's'} awaiting action
            </span>
          </div>
          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-14 rounded-xl bg-white/[0.05] animate-pulse" />
              ))}
            </div>
          ) : pendingQueue.length === 0 ? (
            <div className="p-10 text-center">
              <CheckCircle2 className="w-8 h-8 text-[#00D98B] mx-auto mb-2 opacity-80" />
              <p className="text-sm font-semibold text-[#F8FAFC]">Queue is clear</p>
              <p className="text-xs text-[#94A3B8] mt-1">
                New client manual payment submissions will appear here for administrator review.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/[0.03] text-[#94A3B8] uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-4 py-3">Reference</th>
                    <th className="px-4 py-3">Client</th>
                    <th className="px-4 py-3">Category / Method</th>
                    <th className="px-4 py-3">Transaction Code</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {pendingQueue.map((p) => (
                    <tr key={p.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3 font-mono text-[#F8FAFC]">
                        <div>{p.paymentReference}</div>
                        <div className="text-[10px] text-[#94A3B8] font-sans">{formatIso(p.submittedAtIso)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#F8FAFC]">{p.clientName}</div>
                        <div className="text-[11px] text-[#94A3B8]">{p.clientEmail}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-[#E2E8F0]">{MANUAL_PAYMENT_CATEGORY_LABELS[p.category] || p.category}</div>
                        <div className="text-[11px] text-[#94A3B8]">{MANUAL_PAYMENT_METHOD_LABELS[p.paymentMethod] || p.paymentMethod}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#E2E8F0]">
                        <div className="flex items-center gap-1.5">
                          <span>{p.transactionCode}</span>
                          {p.duplicateFlag && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-sans font-semibold">
                              DUP
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-[#F8FAFC] font-medium">
                        {formatAmount(p.submittedAmount, p.currency)}
                        {p.expectedAmount > 0 && p.expectedAmount !== p.submittedAmount && (
                          <div className="text-[10px] text-amber-300">
                            Exp: {formatAmount(p.expectedAmount, p.currency)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex px-2 py-0.5 rounded-lg border text-[11px] font-medium ${statusBadgeClass(p.status)}`}>
                          {MANUAL_PAYMENT_STATUS_LABELS[p.status] || p.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openReview(p)}
                          className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium text-[#38BDF8] cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* All Payments & Reports Tab */}
      {subTab === 'all' && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-white/[0.08] flex flex-col md:flex-row gap-3 justify-between">
            <div className="flex flex-wrap gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search ref, client, email, code..."
                  className="tp-input pl-9 text-xs py-2"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="tp-input text-xs py-2 w-auto min-w-[160px]"
              >
                <option value="ALL">All Statuses</option>
                {Object.entries(MANUAL_PAYMENT_STATUS_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>{label}</option>
                ))}
              </select>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="tp-input text-xs py-2 w-auto min-w-[160px]"
              >
                <option value="ALL">All Categories</option>
                {Object.entries(MANUAL_PAYMENT_CATEGORY_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>{label}</option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={exportCsv}
              disabled={filteredPayments.length === 0}
              className="glass-btn inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium text-[#F8FAFC] disabled:opacity-40 cursor-pointer self-start"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>

          {filteredPayments.length === 0 ? (
            <div className="p-10 text-center text-xs text-[#94A3B8]">
              No payment records match the current filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/[0.03] text-[#94A3B8] uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-4 py-3">Reference</th>
                    <th className="px-4 py-3">Client</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Tx Code</th>
                    <th className="px-4 py-3 text-right">Submitted</th>
                    <th className="px-4 py-3 text-right">Verified</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredPayments.map((p) => (
                    <tr key={p.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3 font-mono text-[#F8FAFC]">{p.paymentReference}</td>
                      <td className="px-4 py-3">
                        <div className="text-[#F8FAFC]">{p.clientName}</div>
                        <div className="text-[11px] text-[#94A3B8]">{p.clientEmail}</div>
                      </td>
                      <td className="px-4 py-3 text-[#CBD5E1]">{MANUAL_PAYMENT_CATEGORY_LABELS[p.category] || p.category}</td>
                      <td className="px-4 py-3 font-mono text-[#CBD5E1]">{p.transactionCode}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-[#E2E8F0]">
                        {formatAmount(p.submittedAmount, p.currency)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-[#00D98B]">
                        {p.verifiedAmount !== null ? formatAmount(p.verifiedAmount, p.currency) : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex px-2 py-0.5 rounded-lg border text-[11px] font-medium ${statusBadgeClass(p.status)}`}>
                          {MANUAL_PAYMENT_STATUS_LABELS[p.status] || p.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openReview(p)}
                          className="glass-btn px-2.5 py-1 rounded-lg text-[11px] font-medium text-[#38BDF8] cursor-pointer"
                        >
                          Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Duplicate Detection Tab */}
      {subTab === 'duplicates' && (
        <div className="glass-panel rounded-2xl p-5 space-y-4">
          <div>
            <h2 className="tp-card-title text-[#F8FAFC]">Duplicate Transaction Code Detection</h2>
            <p className="text-xs text-[#94A3B8] mt-1">
              Transaction codes submitted more than once are flagged server-side so administrators can verify before approving.
            </p>
          </div>
          {duplicates.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#94A3B8] border border-dashed border-white/[0.1] rounded-xl">
              No duplicate transaction codes detected.
            </div>
          ) : (
            <div className="space-y-3">
              {duplicates.map((dup) => {
                const matching = payments.filter((p) => dup.paymentIds.includes(p.id));
                return (
                  <div key={dup.code} className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-rose-300 font-semibold text-xs">
                        <ShieldAlert className="w-4 h-4" />
                        Code: <span className="font-mono text-[#F8FAFC]">{dup.code}</span>
                      </div>
                      <span className="text-[11px] text-rose-200">{dup.paymentIds.length} records</span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {matching.map((m) => (
                        <div key={m.id} className="rounded-lg bg-[#050A12]/60 border border-white/[0.08] p-3 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-mono text-[#F8FAFC] truncate">{m.paymentReference}</p>
                            <p className="text-[11px] text-[#94A3B8] truncate">
                              {m.clientName} · {formatAmount(m.submittedAmount, m.currency)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => openReview(m)}
                            className="glass-btn px-2.5 py-1 rounded-lg text-[11px] text-[#38BDF8] shrink-0 cursor-pointer"
                          >
                            Inspect
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Payment Settings Tab */}
      {subTab === 'settings' && (
        <form onSubmit={handleSaveConfig} className="glass-panel rounded-2xl p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.08] pb-4">
            <div>
              <h2 className="tp-card-title text-[#F8FAFC]">Manual Payment Configuration</h2>
              <p className="text-xs text-[#94A3B8] mt-1">
                Configure official payment channels, fees, renewal windows, and submission instructions. Never invent recipient numbers.
              </p>
            </div>
            {config.updatedAtIso && (
              <p className="text-[11px] text-[#94A3B8]">
                Last updated {formatIso(config.updatedAtIso)} by {config.updatedByEmail || 'admin'}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1">Currency</label>
              <select
                value={config.currency}
                onChange={(e) => setConfig((prev) => ({ ...prev, currency: e.target.value as ManualPaymentCurrency }))}
                className="tp-input text-xs"
              >
                <option value="KES">KES (Kenyan Shilling)</option>
                <option value="USD">USD (US Dollar)</option>
                <option value="NGN">NGN (Nigerian Naira)</option>
                <option value="GHS">GHS (Ghanaian Cedi)</option>
                <option value="ZAR">ZAR (South African Rand)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1">Activation Fee ({config.currency})</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={config.activationFee}
                onChange={(e) => setConfig((prev) => ({ ...prev, activationFee: Number(e.target.value) || 0 }))}
                className="tp-input text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1">Renewal Fee ({config.currency})</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={config.renewalFee}
                onChange={(e) => setConfig((prev) => ({ ...prev, renewalFee: Number(e.target.value) || 0 }))}
                className="tp-input text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1">Default Service Fee ({config.currency})</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={config.serviceFeeDefault}
                onChange={(e) => setConfig((prev) => ({ ...prev, serviceFeeDefault: Number(e.target.value) || 0 }))}
                className="tp-input text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1">Renewal Period (Days)</label>
              <input
                type="number"
                min="1"
                max="3650"
                value={config.renewalPeriodDays}
                onChange={(e) => setConfig((prev) => ({ ...prev, renewalPeriodDays: Math.max(1, Number(e.target.value) || 30) }))}
                className="tp-input text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1">Grace Period (Days)</label>
              <input
                type="number"
                min="0"
                max="90"
                value={config.gracePeriodDays}
                onChange={(e) => setConfig((prev) => ({ ...prev, gracePeriodDays: Math.max(0, Number(e.target.value) || 0) }))}
                className="tp-input text-xs tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1">Expiry Reminder Days (comma-separated)</label>
              <input
                value={reminderDaysText}
                onChange={(e) => setReminderDaysText(e.target.value)}
                placeholder="7, 3, 1"
                className="tp-input text-xs"
              />
            </div>
            <div className="flex flex-col justify-center gap-2 pt-4">
              <label className="inline-flex items-center gap-2 text-xs text-[#E2E8F0] cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.activationPaymentRequired}
                  onChange={(e) => setConfig((prev) => ({ ...prev, activationPaymentRequired: e.target.checked }))}
                  className="accent-[#00D98B]"
                />
                Require approved manual activation payment before activating accounts
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-[#E2E8F0] cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.requireEvidence}
                  onChange={(e) => setConfig((prev) => ({ ...prev, requireEvidence: e.target.checked }))}
                  className="accent-[#00D98B]"
                />
                Require payment proof attachment (PDF/PNG/JPG/WEBP) on submissions
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#CBD5E1] mb-1">General Submission Instructions</label>
            <textarea
              rows={2}
              value={config.submissionInstructions}
              onChange={(e) => setConfig((prev) => ({ ...prev, submissionInstructions: e.target.value }))}
              placeholder="Explain how clients should submit proof of payment and expected review times..."
              className="tp-input text-xs"
            />
          </div>

          {/* M-PESA Details */}
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#00D98B] cursor-pointer">
              <input
                type="checkbox"
                checked={config.mpesaEnabled}
                onChange={(e) => setConfig((prev) => ({ ...prev, mpesaEnabled: e.target.checked }))}
                className="accent-[#00D98B]"
              />
              Enable M-PESA Manual Payment Instructions
            </label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input
                value={config.mpesaRecipientName}
                onChange={(e) => setConfig((prev) => ({ ...prev, mpesaRecipientName: e.target.value }))}
                placeholder="Official Recipient / Business Name"
                className="tp-input text-xs"
              />
              <input
                value={config.mpesaPaybill}
                onChange={(e) => setConfig((prev) => ({ ...prev, mpesaPaybill: e.target.value }))}
                placeholder="Paybill Number (leave blank if unused)"
                className="tp-input text-xs"
              />
              <input
                value={config.mpesaTillNumber}
                onChange={(e) => setConfig((prev) => ({ ...prev, mpesaTillNumber: e.target.value }))}
                placeholder="Buy Goods Till Number (leave blank if unused)"
                className="tp-input text-xs"
              />
              <input
                value={config.mpesaAccountFormat}
                onChange={(e) => setConfig((prev) => ({ ...prev, mpesaAccountFormat: e.target.value }))}
                placeholder="Account Number Format (e.g. client email or ID)"
                className="tp-input text-xs"
              />
            </div>
            <textarea
              rows={2}
              value={config.mpesaInstructions}
              onChange={(e) => setConfig((prev) => ({ ...prev, mpesaInstructions: e.target.value }))}
              placeholder="Step-by-step M-PESA instructions shown to clients..."
              className="tp-input text-xs"
            />
          </div>

          {/* Bank Details */}
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#38BDF8] cursor-pointer">
              <input
                type="checkbox"
                checked={config.bankEnabled}
                onChange={(e) => setConfig((prev) => ({ ...prev, bankEnabled: e.target.checked }))}
                className="accent-[#38BDF8]"
              />
              Enable Bank Transfer Instructions
            </label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input
                value={config.bankName}
                onChange={(e) => setConfig((prev) => ({ ...prev, bankName: e.target.value }))}
                placeholder="Bank Name"
                className="tp-input text-xs"
              />
              <input
                value={config.bankAccountName}
                onChange={(e) => setConfig((prev) => ({ ...prev, bankAccountName: e.target.value }))}
                placeholder="Account Name"
                className="tp-input text-xs"
              />
              <input
                value={config.bankAccountNumber}
                onChange={(e) => setConfig((prev) => ({ ...prev, bankAccountNumber: e.target.value }))}
                placeholder="Account Number"
                className="tp-input text-xs"
              />
              <input
                value={config.bankBranch}
                onChange={(e) => setConfig((prev) => ({ ...prev, bankBranch: e.target.value }))}
                placeholder="Branch / Swift Code (optional)"
                className="tp-input text-xs"
              />
            </div>
            <textarea
              rows={2}
              value={config.bankInstructions}
              onChange={(e) => setConfig((prev) => ({ ...prev, bankInstructions: e.target.value }))}
              placeholder="Step-by-step bank transfer instructions..."
              className="tp-input text-xs"
            />
          </div>

          {/* Other Method */}
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#E2E8F0] cursor-pointer">
              <input
                type="checkbox"
                checked={config.otherEnabled}
                onChange={(e) => setConfig((prev) => ({ ...prev, otherEnabled: e.target.checked }))}
                className="accent-[#00D98B]"
              />
              Enable Other Manual Payment Method
            </label>
            <input
              value={config.otherMethodLabel}
              onChange={(e) => setConfig((prev) => ({ ...prev, otherMethodLabel: e.target.value }))}
              placeholder="Method Label (e.g. Airtel Money, Cash Deposit Slip)"
              className="tp-input text-xs"
            />
            <textarea
              rows={2}
              value={config.otherInstructions}
              onChange={(e) => setConfig((prev) => ({ ...prev, otherInstructions: e.target.value }))}
              placeholder="Instructions for this manual payment method..."
              className="tp-input text-xs"
            />
          </div>

          <div className="border-t border-white/[0.08] pt-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
            <div className="flex-1">
              <label className="block text-xs text-[#CBD5E1] mb-1">Audit Reason for Update (required)</label>
              <input
                required
                value={configReason}
                onChange={(e) => setConfigReason(e.target.value)}
                placeholder="e.g. Updated official M-PESA paybill and renewal fee"
                className="tp-input text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={savingConfig}
              className="cta-emerald-glow inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-semibold disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {savingConfig ? 'Saving...' : 'Save Payment Settings'}
            </button>
          </div>
        </form>
      )}

      {/* Review Drawer / Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#050A12]/80 backdrop-blur-sm">
          <div className="w-full max-w-2xl bg-[#080F1B] border-l border-white/[0.1] h-full overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-lg font-bold text-[#F8FAFC] font-mono">{selected.paymentReference}</h2>
                  <span className={`inline-flex px-2 py-0.5 rounded-lg border text-[11px] font-medium ${statusBadgeClass(selected.status)}`}>
                    {MANUAL_PAYMENT_STATUS_LABELS[selected.status] || selected.status}
                  </span>
                </div>
                <p className="text-xs text-[#94A3B8] mt-1">
                  Submitted {formatIso(selected.submittedAtIso)}
                  {selected.resubmissionCount > 0 ? ` · Resubmitted ${selected.resubmissionCount}×` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close review panel"
                className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {lastDecisionBanner && (
              <div
                className={`rounded-xl border px-4 py-3 text-xs ${
                  lastDecisionBanner.tone === 'warning'
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-100'
                    : 'border-[#00D98B]/30 bg-[#00D98B]/10 text-[#E2E8F0]'
                }`}
              >
                {lastDecisionBanner.text}
              </div>
            )}

            {selected.duplicateFlag && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex items-start gap-2.5 text-xs text-rose-200">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Potential Duplicate Transaction Code</p>
                  <p className="mt-0.5">
                    This transaction code also appears on other payment records ({selected.duplicateOfPaymentIds.join(', ') || 'check Duplicate Detection tab'}). Confirm authenticity before approving.
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3">
                <p className="text-[#94A3B8] text-[10px] uppercase">Client</p>
                <p className="text-[#F8FAFC] font-semibold mt-1">{selected.clientName}</p>
                <p className="text-[#94A3B8] break-all">{selected.clientEmail}</p>
                <p className="text-[10px] text-[#64748B] font-mono mt-1 break-all">UID: {selected.userId}</p>
              </div>
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3">
                <p className="text-[#94A3B8] text-[10px] uppercase">Category &amp; Method</p>
                <p className="text-[#F8FAFC] font-semibold mt-1">
                  {MANUAL_PAYMENT_CATEGORY_LABELS[selected.category] || selected.category}
                </p>
                <p className="text-[#CBD5E1]">{MANUAL_PAYMENT_METHOD_LABELS[selected.paymentMethod] || selected.paymentMethod}</p>
                <p className="text-[11px] text-[#94A3B8] mt-1">Payment Date: {selected.paymentDate || '—'}</p>
              </div>
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3">
                <p className="text-[#94A3B8] text-[10px] uppercase">Transaction Code</p>
                <div className="flex items-center justify-between gap-2 mt-1">
                  <span className="text-sm font-mono font-bold text-[#F8FAFC] break-all">
                    {selected.transactionCode}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText(selected.transactionCode, 'Transaction code')}
                    className="p-1.5 rounded-lg bg-white/[0.05] text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3">
                <p className="text-[#94A3B8] text-[10px] uppercase">Expected vs Submitted</p>
                <p className="text-sm font-bold text-[#F8FAFC] mt-1 tabular-nums">
                  {formatAmount(selected.submittedAmount, selected.currency)}
                </p>
                <p className="text-[11px] text-[#94A3B8] tabular-nums">
                  Expected: {selected.expectedAmount > 0 ? formatAmount(selected.expectedAmount, selected.currency) : 'Not fixed'}
                </p>
              </div>
            </div>

            {selected.clientNote && (
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3 text-xs">
                <p className="text-[#94A3B8] text-[10px] uppercase mb-1">Client Note</p>
                <p className="text-[#E2E8F0] whitespace-pre-wrap">{selected.clientNote}</p>
              </div>
            )}

            {/* Evidence viewer */}
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#F8FAFC]">Payment Evidence</p>
                {selected.evidenceUrl && (
                  <a
                    href={selected.evidenceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-[#38BDF8] hover:underline"
                  >
                    Open Attachment
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
              {!selected.evidenceUrl ? (
                <p className="text-xs text-[#94A3B8]">No payment evidence file attached.</p>
              ) : selected.evidenceContentType?.startsWith('image/') ? (
                <img
                  src={selected.evidenceUrl}
                  alt={selected.evidenceName || 'Payment evidence'}
                  className="max-h-72 rounded-lg border border-white/[0.1] object-contain bg-[#050A12]"
                />
              ) : (
                <p className="text-xs text-[#CBD5E1]">
                  File: {selected.evidenceName || 'Attached document'} ({selected.evidenceContentType || 'document'})
                </p>
              )}
            </div>

            {/* Admin Decision Form */}
            <div className="rounded-xl border border-white/[0.1] bg-[#0C1628]/70 p-4 space-y-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#38BDF8]">
                Administrator Verification Decision
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#CBD5E1] mb-1">
                    Verified Amount ({selected.currency})
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    disabled={selected.status === 'APPROVED'}
                    value={verifiedAmountInput}
                    onChange={(e) => setVerifiedAmountInput(e.target.value)}
                    className="tp-input text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#CBD5E1] mb-1">Internal Admin Note</label>
                  <input
                    value={adminNoteInput}
                    onChange={(e) => setAdminNoteInput(e.target.value)}
                    placeholder="Optional internal verification note..."
                    className="tp-input text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#CBD5E1] mb-1">
                  Reason (required for Reject or Request Correction)
                </label>
                <textarea
                  rows={2}
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                  placeholder="Explain clearly why the payment is rejected or what the client needs to correct..."
                  className="tp-input text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={Boolean(processingAction) || selected.status === 'APPROVED'}
                  onClick={() => void runDecision('mark_under_review')}
                  className="glass-btn py-2.5 px-3 rounded-xl text-xs font-medium text-[#38BDF8] disabled:opacity-40 cursor-pointer"
                >
                  {processingAction === 'mark_under_review' ? 'Updating...' : 'Mark Under Review'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(processingAction) || selected.status === 'APPROVED'}
                  onClick={() => void runDecision('approve')}
                  className="py-2.5 px-3 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-semibold disabled:opacity-40 cursor-pointer"
                >
                  {processingAction === 'approve' ? 'Approving...' : selected.status === 'APPROVED' ? 'Already Approved' : 'Approve Payment'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(processingAction) || selected.status === 'APPROVED'}
                  onClick={() => void runDecision('request_correction')}
                  className="py-2.5 px-3 rounded-xl border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-xs font-semibold disabled:opacity-40 cursor-pointer"
                >
                  {processingAction === 'request_correction' ? 'Sending...' : 'Request Correction'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(processingAction) || selected.status === 'APPROVED'}
                  onClick={() => void runDecision('reject')}
                  className="py-2.5 px-3 rounded-xl border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-xs font-semibold disabled:opacity-40 cursor-pointer"
                >
                  {processingAction === 'reject' ? 'Rejecting...' : 'Reject Payment'}
                </button>
              </div>
            </div>

            {/* Status history */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
                Verification Timeline
              </h3>
              {(selected.statusHistory || []).length === 0 ? (
                <p className="text-xs text-[#64748B]">No timeline events recorded.</p>
              ) : (
                <div className="space-y-2">
                  {[...selected.statusHistory].reverse().map((ev, idx) => (
                    <div key={`${ev.timestampIso}-${idx}`} className="rounded-lg bg-white/[0.03] border border-white/[0.06] p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#F8FAFC]">
                          {MANUAL_PAYMENT_STATUS_LABELS[ev.status] || ev.status}
                        </span>
                        <span className="text-[10px] text-[#94A3B8]">{formatIso(ev.timestampIso)}</span>
                      </div>
                      <p className="text-[11px] text-[#94A3B8] mt-0.5">
                        {ev.actorEmail} ({ev.actorRole})
                      </p>
                      {ev.note && <p className="text-[#E2E8F0] mt-1">{ev.note}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
