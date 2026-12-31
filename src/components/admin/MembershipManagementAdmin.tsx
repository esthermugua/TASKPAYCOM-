import { useCallback, useEffect, useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  adminManualActivateOrExempt,
  computeEffectiveMembershipStatus,
  loadAllMembershipAdminData,
  saveMembershipSettingsWithAudit,
} from '../../lib/membership';
import type {
  ClientMembershipRecord,
  MembershipAuditLog,
  MembershipCoveragePolicy,
  MembershipCurrency,
  MembershipDeactivationPolicy,
  MembershipExemptionRecord,
  MembershipPaymentRecord,
  MembershipRenewalRecord,
  MembershipSettings,
} from '../../types/membershipReferral';

interface MembershipManagementAdminProps {
  initialSection?: 'overview' | 'reports';
  onToast: (type: 'success' | 'error', text: string) => void;
}

type AdminSubTab = 'overview' | 'memberships' | 'payments' | 'renewals' | 'settings' | 'audit';

function csvEscape(v: unknown): string {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadCsv(filename: string, headers: string[], rows: unknown[][]) {
  const csv = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function fmtDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function MembershipManagementAdmin({
  initialSection = 'overview',
  onToast,
}: MembershipManagementAdminProps) {
  const { firebaseUser } = useAuth();
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<AdminSubTab>(
    initialSection === 'reports' ? 'payments' : 'overview',
  );
  const [settings, setSettings] = useState<MembershipSettings | null>(null);
  const [memberships, setMemberships] = useState<ClientMembershipRecord[]>([]);
  const [payments, setPayments] = useState<MembershipPaymentRecord[]>([]);
  const [renewals, setRenewals] = useState<MembershipRenewalRecord[]>([]);
  const [exemptions, setExemptions] = useState<MembershipExemptionRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<MembershipAuditLog[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Toggle confirmation modal
  const [toggleTarget, setToggleTarget] = useState<boolean | null>(null);
  const [toggleReason, setToggleReason] = useState('');
  const [savingToggle, setSavingToggle] = useState(false);

  // Settings form state
  const [formFee, setFormFee] = useState('96');
  const [formCurrency, setFormCurrency] = useState<MembershipCurrency>('KES');
  const [formGraceDays, setFormGraceDays] = useState('3');
  const [formReminders, setFormReminders] = useState('7,3,1');
  const [formGateway, setFormGateway] = useState<'paystack' | 'manual_reference'>('paystack');
  const [formAutoCheckout, setFormAutoCheckout] = useState(false);
  const [formCoveragePolicy, setFormCoveragePolicy] = useState<MembershipCoveragePolicy>('all_approved');
  const [formDeactivationPolicy, setFormDeactivationPolicy] =
    useState<MembershipDeactivationPolicy>('waive_preserve_history');
  const [formReason, setFormReason] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Manual action modal
  const [actionModal, setActionModal] = useState<{
    record: ClientMembershipRecord;
    mode: 'manual_activate' | 'admin_exempt';
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [savingAction, setSavingAction] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await loadAllMembershipAdminData();
      setSettings(data.settings);
      setMemberships(data.memberships);
      setPayments(data.payments);
      setRenewals(data.renewals);
      setExemptions(data.exemptions);
      setAuditLogs(data.auditLogs);
      setFormFee(String(data.settings.monthlyFee));
      setFormCurrency(data.settings.currency);
      setFormGraceDays(String(data.settings.gracePeriodDays));
      setFormReminders((data.settings.reminderDaysBeforeExpiry || [7, 3, 1]).join(','));
      setFormGateway(data.settings.paymentGateway);
      setFormAutoCheckout(Boolean(data.settings.autoCheckoutEnabled));
      setFormCoveragePolicy(data.settings.coveragePolicy || 'all_approved');
      setFormDeactivationPolicy(data.settings.deactivationPolicy || 'waive_preserve_history');
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Failed to load membership management records.');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const kpis = useMemo(() => {
    if (!settings) {
      return {
        total: 0,
        active: 0,
        expiringSoon: 0,
        expired: 0,
        awaiting: 0,
        exempt: 0,
        verifiedRevenue: 0,
        verifiedCount: 0,
      };
    }
    let active = 0;
    let expiringSoon = 0;
    let expired = 0;
    let awaiting = 0;
    let exempt = 0;
    for (const m of memberships) {
      const eff = computeEffectiveMembershipStatus(m, settings).status;
      if (eff === 'ACTIVE') active += 1;
      else if (eff === 'EXPIRING_SOON') expiringSoon += 1;
      else if (eff === 'EXPIRED') expired += 1;
      else if (eff === 'ADMIN_EXEMPT' || eff === 'EXEMPT_OFF') exempt += 1;
      else awaiting += 1;
    }
    const verified = payments.filter((p) => p.status === 'verified');
    const verifiedRevenue = verified.reduce((acc, p) => acc + Number(p.amountPaid || 0), 0);
    return {
      total: memberships.length,
      active,
      expiringSoon,
      expired,
      awaiting,
      exempt,
      verifiedRevenue,
      verifiedCount: verified.length,
    };
  }, [memberships, payments, settings]);

  const filteredMemberships = useMemo(() => {
    const q = search.trim().toLowerCase();
    return memberships.filter((m) => {
      if (
        q &&
        !m.clientName.toLowerCase().includes(q) &&
        !m.clientEmail.toLowerCase().includes(q) &&
        !m.userId.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (statusFilter !== 'all' && settings) {
        const eff = computeEffectiveMembershipStatus(m, settings).status;
        if (eff !== statusFilter) return false;
      }
      return true;
    });
  }, [memberships, search, statusFilter, settings]);

  const handleConfirmToggle = async () => {
    if (!firebaseUser || !settings || toggleTarget === null) return;
    setSavingToggle(true);
    try {
      await saveMembershipSettingsWithAudit({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'admin' },
        previous: settings,
        next: { activationRequired: toggleTarget },
        action: 'ACTIVATION_REQUIREMENT_TOGGLED',
        reason: toggleReason,
      });
      onToast(
        'success',
        toggleTarget
          ? 'Monthly Account Activation reinstated prospectively.'
          : 'Monthly Account Activation switched OFF. No existing histories deleted or auto-refunded.',
      );
      setToggleTarget(null);
      setToggleReason('');
      await refresh();
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Failed to toggle activation requirement.');
    } finally {
      setSavingToggle(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !settings) return;
    const feeNum = Number(formFee);
    if (!Number.isFinite(feeNum) || feeNum < 0) {
      onToast('error', 'Enter a valid monthly activation fee.');
      return;
    }
    const reminders = formReminders
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n >= 0 && n <= 30);

    setSavingSettings(true);
    try {
      await saveMembershipSettingsWithAudit({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'admin' },
        previous: settings,
        next: {
          monthlyFee: feeNum,
          currency: formCurrency,
          gracePeriodDays: Math.max(0, Number(formGraceDays) || 0),
          reminderDaysBeforeExpiry: reminders.length ? reminders : [7, 3, 1],
          paymentGateway: formGateway,
          autoCheckoutEnabled: settings.activationRequired ? formAutoCheckout : false,
          coveragePolicy: formCoveragePolicy,
          deactivationPolicy: formDeactivationPolicy,
        },
        action: feeNum !== settings.monthlyFee ? 'MONTHLY_FEE_UPDATED' : 'MEMBERSHIP_SETTINGS_UPDATED',
        reason: formReason,
      });
      onToast('success', 'Membership configuration updated prospectively and audited.');
      setFormReason('');
      await refresh();
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Failed to save membership settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleManualAction = async () => {
    if (!firebaseUser || !actionModal) return;
    setSavingAction(true);
    try {
      await adminManualActivateOrExempt({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'admin' },
        userId: actionModal.record.userId,
        clientName: actionModal.record.clientName,
        clientEmail: actionModal.record.clientEmail,
        mode: actionModal.mode,
        reason: actionReason,
        feeAmount: settings?.monthlyFee || 0,
        currency: settings?.currency || 'KES',
      });
      onToast(
        'success',
        actionModal.mode === 'admin_exempt'
          ? 'Client granted audited exemption.'
          : 'Client membership manually activated for current calendar month.',
      );
      setActionModal(null);
      setActionReason('');
      await refresh();
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Failed to execute manual action.');
    } finally {
      setSavingAction(false);
    }
  };

  const exportPaymentsCsv = () => {
    downloadCsv(
      `taskpay-membership-payments-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Reference', 'Client', 'Email', 'Period', 'Currency', 'Expected', 'Paid', 'Status', 'Date'],
      payments.map((p) => [
        p.reference,
        p.clientName,
        p.clientEmail,
        p.billingPeriodKey,
        p.currency,
        p.amountExpected,
        p.amountPaid,
        p.status,
        p.paidAtIso || p.createdAtIso,
      ]),
    );
    onToast('success', 'Membership payments CSV exported.');
  };

  const exportSummaryPdf = () => {
    const docPdf = new jsPDF();
    docPdf.setFontSize(16);
    docPdf.text('TASKPAY.COM - Membership & Activation Report', 14, 18);
    docPdf.setFontSize(10);
    docPdf.text(`Generated: ${new Date().toISOString()}`, 14, 25);
    docPdf.text(
      `Activation Required: ${settings?.activationRequired ? 'ON' : 'OFF'} | Fee: ${settings?.currency} ${settings?.monthlyFee} / calendar month`,
      14,
      32,
    );
    docPdf.text(
      `Memberships: ${kpis.total} | Active: ${kpis.active} | Expiring Soon: ${kpis.expiringSoon} | Expired: ${kpis.expired} | Exempt: ${kpis.exempt}`,
      14,
      39,
    );
    docPdf.text(
      `Verified Payments: ${kpis.verifiedCount} | Total Collected: ${settings?.currency || 'KES'} ${kpis.verifiedRevenue.toLocaleString()}`,
      14,
      46,
    );
    let y = 58;
    docPdf.setFontSize(9);
    payments.slice(0, 25).forEach((p) => {
      if (y > 275) {
        docPdf.addPage();
        y = 18;
      }
      docPdf.text(
        `${p.reference} | ${p.clientName.slice(0, 22)} | ${p.billingPeriodKey} | ${p.currency} ${p.amountPaid} | ${p.status}`,
        14,
        y,
      );
      y += 6;
    });
    docPdf.save(`taskpay-membership-report-${new Date().toISOString().slice(0, 10)}.pdf`);
    onToast('success', 'Membership PDF report generated.');
  };

  if (loading) {
    return (
      <div className="glass-panel rounded-2xl p-10 flex items-center justify-center gap-3 text-sm text-[#94A3B8]">
        <Loader2 className="w-5 h-5 animate-spin text-[#00D98B]" />
        Loading Membership &amp; Activation Management...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
            Super Admin Control Centre
          </p>
          <h1 className="tp-page-title text-[#F8FAFC] mt-1">
            Membership &amp; Activation Management
          </h1>
          <p className="text-xs text-[#94A3B8] mt-1">
            Exact UTC calendar-month billing, Paystack verification oversight, prospective fee controls, and ON/OFF activation switch.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={exportPaymentsCsv}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={exportSummaryPdf}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Prominent Master ON/OFF Toggle */}
      {settings && (
        <div
          className={`glass-panel rounded-2xl p-5 border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
            settings.activationRequired ? 'border-[#00D98B]/30' : 'border-amber-500/35'
          }`}
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck
                className={`w-4 h-4 ${
                  settings.activationRequired ? 'text-[#00D98B]' : 'text-amber-300'
                }`}
              />
              <p className="text-sm font-bold text-[#F8FAFC]">
                Monthly Client Account Activation Requirement:{' '}
                <span className={settings.activationRequired ? 'text-[#00D98B]' : 'text-amber-300'}>
                  {settings.activationRequired ? 'ON (Enforced)' : 'OFF (Waived)'}
                </span>
              </p>
            </div>
            <p className="text-xs text-[#94A3B8] max-w-2xl">
              {settings.activationRequired
                ? `Active fee: ${settings.currency} ${settings.monthlyFee} per exact calendar month. Auto-checkout: ${settings.autoCheckoutEnabled ? 'ON' : 'OFF'}. Switching OFF waives new activation requirements without blocking clients, deleting payment records, or issuing auto-refunds.`
                : `Currently OFF (Disabled). Default configured fee is ${settings.currency} ${settings.monthlyFee}/month (inactive), payment requirement is disabled, and automatic checkout is disabled. Approved clients proceed directly to the Client Workplace. Enabling applies immediately without redeployment.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setToggleTarget(!settings.activationRequired);
              setToggleReason('');
            }}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold shrink-0 cursor-pointer transition-colors ${
              settings.activationRequired
                ? 'bg-amber-500/15 border border-amber-500/35 text-amber-200 hover:bg-amber-500/25'
                : 'bg-[#00D98B]/15 border border-[#00D98B]/35 text-[#00D98B] hover:bg-[#00D98B]/25'
            }`}
          >
            {settings.activationRequired ? (
              <ToggleRight className="w-5 h-5" />
            ) : (
              <ToggleLeft className="w-5 h-5" />
            )}
            {settings.activationRequired ? 'Switch Activation OFF' : 'Switch Activation ON'}
          </button>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['overview', 'Overview'],
            ['memberships', `Memberships (${memberships.length})`],
            ['payments', `Payments (${payments.length})`],
            ['renewals', `Renewals (${renewals.length})`],
            ['settings', 'Fee & Rule Settings'],
            ['audit', `Audit Logs (${auditLogs.length})`],
          ] as [AdminSubTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
              subTab === id
                ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30'
                : 'glass-btn text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* OVERVIEW */}
      {subTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="glass-panel rounded-xl p-4">
              <p className="text-[11px] text-[#94A3B8]">Tracked Memberships</p>
              <p className="text-2xl font-bold text-[#F8FAFC] tabular-nums mt-1">{kpis.total}</p>
            </div>
            <div className="glass-panel rounded-xl p-4">
              <p className="text-[11px] text-[#94A3B8]">Active</p>
              <p className="text-2xl font-bold text-[#00D98B] tabular-nums mt-1">{kpis.active}</p>
            </div>
            <div className="glass-panel rounded-xl p-4">
              <p className="text-[11px] text-[#94A3B8]">Expiring / Expired</p>
              <p className="text-2xl font-bold text-amber-300 tabular-nums mt-1">
                {kpis.expiringSoon} / {kpis.expired}
              </p>
            </div>
            <div className="glass-panel rounded-xl p-4">
              <p className="text-[11px] text-[#94A3B8]">Verified Revenue</p>
              <p className="text-2xl font-bold text-[#00D98B] tabular-nums mt-1">
                {settings?.currency || 'KES'} {kpis.verifiedRevenue.toLocaleString()}
              </p>
              <p className="text-[10px] text-[#64748B] mt-0.5">{kpis.verifiedCount} verified payments</p>
            </div>
          </div>

          <div className="glass-panel rounded-2xl p-5 text-xs text-[#CBD5E1] space-y-2">
            <p className="font-bold text-[#F8FAFC]">Active Policy Summary</p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-1">
              <div>
                <p className="text-[#64748B]">Billing Rule</p>
                <p className="font-semibold">Exact UTC Calendar Month</p>
              </div>
              <div>
                <p className="text-[#64748B]">Auto-Checkout</p>
                <p className="font-semibold">
                  {settings?.autoCheckoutEnabled ? 'Enabled' : 'Disabled (OFF)'}
                </p>
              </div>
              <div>
                <p className="text-[#64748B]">Coverage Policy</p>
                <p className="font-semibold">
                  {settings?.coveragePolicy === 'new_after_enable'
                    ? 'New clients after enable'
                    : 'All approved clients'}
                </p>
              </div>
              <div>
                <p className="text-[#64748B]">Deactivation Policy</p>
                <p className="font-semibold">
                  {settings?.deactivationPolicy === 'finish_paid_cycle_waive_new'
                    ? 'Finish paid cycle; waive new'
                    : 'Waive & preserve history'}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-white/[0.06]">
              <div>
                <p className="text-[#64748B]">Default Fee</p>
                <p className="font-semibold">{settings?.currency ?? 'KES'} {settings?.monthlyFee ?? 96}</p>
              </div>
              <div>
                <p className="text-[#64748B]">Grace Period</p>
                <p className="font-semibold">{settings?.gracePeriodDays ?? 3} days</p>
              </div>
              <div>
                <p className="text-[#64748B]">Exemptions Granted</p>
                <p className="font-semibold">{exemptions.length}</p>
              </div>
              <div>
                <p className="text-[#64748B]">Last Updated By</p>
                <p className="font-semibold truncate">{settings?.updatedBy || 'system'}</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MEMBERSHIPS */}
      {subTab === 'memberships' && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-white/[0.08] flex flex-wrap gap-3 items-center justify-between">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search client name, email, or UID..."
                className="tp-input pl-9 py-2 text-xs"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="tp-input w-44 py-2 text-xs"
            >
              <option value="all" className="bg-[#080F1B]">All statuses</option>
              <option value="ACTIVE" className="bg-[#080F1B]">Active</option>
              <option value="EXPIRING_SOON" className="bg-[#080F1B]">Expiring Soon</option>
              <option value="EXPIRED" className="bg-[#080F1B]">Expired</option>
              <option value="AWAITING_PAYMENT" className="bg-[#080F1B]">Awaiting Payment</option>
              <option value="ADMIN_EXEMPT" className="bg-[#080F1B]">Admin Exempt</option>
              <option value="EXEMPT_OFF" className="bg-[#080F1B]">Waived (OFF)</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            {filteredMemberships.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#94A3B8]">
                No client membership records match your filter.
              </div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="px-4 py-3">Client</th>
                    <th className="px-4 py-3">Effective Status</th>
                    <th className="px-4 py-3">Period</th>
                    <th className="px-4 py-3">Expiry</th>
                    <th className="px-4 py-3">Last Ref</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredMemberships.map((m) => {
                    const eff = settings
                      ? computeEffectiveMembershipStatus(m, settings).status
                      : m.membershipStatus;
                    return (
                      <tr key={m.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3">
                          <p className="font-semibold text-[#F8FAFC]">{m.clientName}</p>
                          <p className="text-[10px] text-[#64748B]">{m.clientEmail}</p>
                        </td>
                        <td className="px-4 py-3 font-semibold text-[#CBD5E1]">
                          {eff.replace(/_/g, ' ')}
                        </td>
                        <td className="px-4 py-3 text-[#94A3B8]">{m.billingPeriodKey || '—'}</td>
                        <td className="px-4 py-3 text-[#94A3B8]">{fmtDate(m.periodEndIso)}</td>
                        <td className="px-4 py-3 font-mono text-[#64748B]">
                          {m.lastPaymentRef || '—'}
                        </td>
                        <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setActionModal({ record: m, mode: 'manual_activate' });
                              setActionReason('');
                            }}
                            className="text-[#00D98B] hover:underline font-semibold cursor-pointer"
                          >
                            Activate
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActionModal({ record: m, mode: 'admin_exempt' });
                              setActionReason('');
                            }}
                            className="text-[#38BDF8] hover:underline font-semibold cursor-pointer"
                          >
                            Exempt
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* PAYMENTS */}
      {subTab === 'payments' && (
        <div className="glass-panel rounded-2xl overflow-hidden overflow-x-auto">
          {payments.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#94A3B8]">
              No membership activation payments recorded yet.
            </div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-4 py-3">Reference</th>
                  <th className="px-4 py-3">Client</th>
                  <th className="px-4 py-3">Period</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Verified By</th>
                  <th className="px-4 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {payments.map((p) => (
                  <tr key={p.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-mono text-[#F8FAFC]">{p.reference}</td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[#F8FAFC]">{p.clientName}</p>
                      <p className="text-[10px] text-[#64748B]">{p.clientEmail}</p>
                    </td>
                    <td className="px-4 py-3 text-[#94A3B8]">{p.billingPeriodKey}</td>
                    <td className="px-4 py-3 font-semibold text-[#00D98B] tabular-nums">
                      {p.currency} {Number(p.amountPaid || p.amountExpected).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 uppercase text-[10px] font-bold text-[#CBD5E1]">
                      {p.status}
                    </td>
                    <td className="px-4 py-3 text-[#64748B]">{p.verifiedBy || '—'}</td>
                    <td className="px-4 py-3 text-[#94A3B8]">{fmtDate(p.paidAtIso || p.createdAtIso)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* RENEWALS */}
      {subTab === 'renewals' && (
        <div className="glass-panel rounded-2xl overflow-hidden overflow-x-auto">
          {renewals.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#94A3B8]">
              No renewal records logged yet.
            </div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-4 py-3">Client</th>
                  <th className="px-4 py-3">Period</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Start</th>
                  <th className="px-4 py-3">End</th>
                  <th className="px-4 py-3">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {renewals.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-semibold text-[#F8FAFC]">{r.clientName}</td>
                    <td className="px-4 py-3 text-[#CBD5E1]">{r.billingPeriodKey}</td>
                    <td className="px-4 py-3 text-[#94A3B8] capitalize">
                      {r.type.replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-3 text-[#94A3B8]">{fmtDate(r.periodStartIso)}</td>
                    <td className="px-4 py-3 text-[#94A3B8]">{fmtDate(r.periodEndIso)}</td>
                    <td className="px-4 py-3 font-semibold text-[#00D98B] tabular-nums">
                      {r.currency} {Number(r.amountPaid).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* SETTINGS */}
      {subTab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="glass-panel rounded-2xl p-6 space-y-4 max-w-2xl">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#F8FAFC]">Fee &amp; Billing Configuration</h2>
            <p className="text-xs text-[#94A3B8]">
              Changes apply prospectively to new and future renewal cycles only. Existing paid periods are never retroactively altered.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Monthly Fee</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={formFee}
                onChange={(e) => setFormFee(e.target.value)}
                className="tp-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Currency</label>
              <select
                value={formCurrency}
                onChange={(e) => setFormCurrency(e.target.value as MembershipCurrency)}
                className="tp-input"
              >
                {(['KES', 'USD', 'NGN', 'GHS', 'ZAR'] as MembershipCurrency[]).map((c) => (
                  <option key={c} value={c} className="bg-[#080F1B]">{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Grace Period (days)</label>
              <input
                type="number"
                min="0"
                max="60"
                value={formGraceDays}
                onChange={(e) => setFormGraceDays(e.target.value)}
                className="tp-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">
                Reminder Days Before Expiry
              </label>
              <input
                type="text"
                value={formReminders}
                onChange={(e) => setFormReminders(e.target.value)}
                placeholder="7,3,1"
                className="tp-input"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Payment Gateway</label>
              <select
                value={formGateway}
                onChange={(e) => setFormGateway(e.target.value as 'paystack' | 'manual_reference')}
                className="tp-input"
              >
                <option value="paystack" className="bg-[#080F1B]">Paystack (Server-Verified)</option>
                <option value="manual_reference" className="bg-[#080F1B]">Manual Reference Review</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">
                Account Coverage When Enabled
              </label>
              <select
                value={formCoveragePolicy}
                onChange={(e) => setFormCoveragePolicy(e.target.value as MembershipCoveragePolicy)}
                className="tp-input"
              >
                <option value="all_approved" className="bg-[#080F1B]">All approved clients</option>
                <option value="new_after_enable" className="bg-[#080F1B]">New registrations after enable date</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">
                Deactivation Policy (When Switched OFF)
              </label>
              <select
                value={formDeactivationPolicy}
                onChange={(e) => setFormDeactivationPolicy(e.target.value as MembershipDeactivationPolicy)}
                className="tp-input"
              >
                <option value="waive_preserve_history" className="bg-[#080F1B]">Waive immediately &amp; preserve records</option>
                <option value="finish_paid_cycle_waive_new" className="bg-[#080F1B]">Finish paid cycle &amp; waive new fees</option>
              </select>
            </div>
            <label className="sm:col-span-2 flex items-start gap-2.5 text-xs text-[#CBD5E1] cursor-pointer p-3 rounded-xl bg-[#080F1B]/70 border border-white/[0.08]">
              <input
                type="checkbox"
                checked={formAutoCheckout}
                disabled={!settings?.activationRequired}
                onChange={(e) => setFormAutoCheckout(e.target.checked)}
                className="mt-0.5 accent-[#00D98B]"
              />
              <span>
                <strong className="text-[#F8FAFC] block">Automatic Activation Payment Checkout</strong>
                <span className="text-[#94A3B8]">
                  {settings?.activationRequired
                    ? 'When enabled, approved clients requiring activation are routed directly to Paystack checkout.'
                    : 'Disabled while monthly activation is OFF. Switch activation ON first to enable checkout routing.'}
                </span>
              </span>
            </label>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">
                Mandatory Audit Reason *
              </label>
              <textarea
                rows={2}
                required
                value={formReason}
                onChange={(e) => setFormReason(e.target.value)}
                placeholder="Explain why this fee or rule change is being applied..."
                className="tp-input"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={savingSettings}
            className="cta-emerald-glow inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            Save Configuration
          </button>
        </form>
      )}

      {/* AUDIT LOGS */}
      {subTab === 'audit' && (
        <div className="glass-panel rounded-2xl overflow-hidden overflow-x-auto">
          {auditLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#94A3B8]">
              No membership audit logs recorded yet.
            </div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-3 text-[#94A3B8] whitespace-nowrap">{fmtDate(a.createdAtIso)}</td>
                    <td className="px-4 py-3 font-mono text-[#00D98B]">{a.action}</td>
                    <td className="px-4 py-3 text-[#CBD5E1]">{a.actorEmail}</td>
                    <td className="px-4 py-3 text-[#F8FAFC]">{a.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* ON/OFF Confirmation Modal */}
      {toggleTarget !== null && (
        <div className="fixed inset-0 z-50 bg-[#050A12]/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-panel rounded-2xl p-6 max-w-md w-full space-y-4">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-bold text-[#F8FAFC]">
                {toggleTarget ? 'Reinstate Monthly Activation?' : 'Disable Monthly Activation?'}
              </h3>
              <button
                type="button"
                onClick={() => setToggleTarget(null)}
                className="text-[#94A3B8] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#CBD5E1] leading-relaxed">
              {toggleTarget
                ? 'Enabling this applies prospectively. Clients with waived status will not be charged retroactively for prior months.'
                : 'Disabling waives monthly activation checks without blocking clients, deleting payment history, or auto-refunding paid cycles.'}
            </p>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">
                Mandatory Audit Reason *
              </label>
              <textarea
                rows={2}
                value={toggleReason}
                onChange={(e) => setToggleReason(e.target.value)}
                placeholder="State the administrative decision reason..."
                className="tp-input"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setToggleTarget(null)}
                className="glass-btn px-4 py-2 rounded-xl text-xs font-semibold text-[#CBD5E1] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingToggle}
                onClick={() => void handleConfirmToggle()}
                className="cta-emerald-glow px-4 py-2 rounded-xl text-xs font-bold bg-[#00D98B] text-[#050A12] cursor-pointer disabled:opacity-60"
              >
                {savingToggle ? 'Saving...' : 'Confirm Change'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Activate / Exempt Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-50 bg-[#050A12]/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-panel rounded-2xl p-6 max-w-md w-full space-y-4">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-bold text-[#F8FAFC]">
                {actionModal.mode === 'admin_exempt' ? 'Grant Membership Exemption' : 'Manually Activate Client'}
              </h3>
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="text-[#94A3B8] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#94A3B8]">
              Client: <strong className="text-[#F8FAFC]">{actionModal.record.clientName}</strong> ({actionModal.record.clientEmail})
            </p>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">
                Mandatory Audit Reason *
              </label>
              <textarea
                rows={2}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder="Provide reason for this override..."
                className="tp-input"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="glass-btn px-4 py-2 rounded-xl text-xs font-semibold text-[#CBD5E1] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingAction}
                onClick={() => void handleManualAction()}
                className="cta-emerald-glow px-4 py-2 rounded-xl text-xs font-bold bg-[#00D98B] text-[#050A12] cursor-pointer disabled:opacity-60"
              >
                {savingAction ? 'Applying...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
