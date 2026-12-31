import { useCallback, useEffect, useMemo, useState } from 'react';
import { authedFetch } from '../../lib/apiAuth';
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  CheckCircle2,
  Clock,
  CreditCard,
  History,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Unlock,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  ACCOUNT_GROUP_OPTIONS,
  DEFAULT_PLATFORM_SECTIONS,
  extendClientAccessWithAudit,
  formatAccessDuration,
  formatSectionAmount,
  getEffectiveSectionAmount,
  grantClientAccessWithAudit,
  restorePreviousSectionConfigWithAudit,
  revokeClientAccessWithAudit,
  saveSectionConfigWithAudit,
  SECTION_ACCESS_MODES,
  syncDefaultSectionsWithAudit,
  updateSectionPaymentStatusWithAudit,
} from '../../lib/sectionAccess';
import type {
  AuditLogItem,
  ClientSectionAccess,
  SectionAccessConfig,
  SectionAccessMode,
  SectionAccessPayment,
  SectionAccessPaymentStatus,
  SectionBillingPeriod,
  SectionCurrency,
  SectionGateway,
  SectionPaymentType,
  UserProfile,
} from '../../types';
import { StatusLabel } from '../StatusLabel';

interface SectionAccessControlProps {
  onToast: (type: 'success' | 'error', text: string) => void;
}

type ControlTab = 'sections' | 'payments' | 'access_records' | 'audit';

interface EditableSectionDraft {
  isNew: boolean;
  id: string;
  name: string;
  description: string;
  clientTabKey: string;
  accessMode: SectionAccessMode;
  amount: string;
  promotionalAmount: string;
  promotionalLabel: string;
  currency: SectionCurrency;
  paymentType: SectionPaymentType;
  billingPeriod: SectionBillingPeriod;
  paymentReferencePrefix: string;
  paymentGateway: SectionGateway;
  accessDurationDays: string;
  renewalRequired: boolean;
  gracePeriodDays: string;
  autoExpire: boolean;
  manualApprovalRequired: boolean;
  allowedClientUidsText: string;
  allowedAccountGroups: string[];
  restrictedMessage: string;
  previousConfigSnapshot: string;
  reason: string;
}

function sectionToDraft(s: SectionAccessConfig): EditableSectionDraft {
  return {
    isNew: false,
    id: s.id,
    name: s.name,
    description: s.description || '',
    clientTabKey: s.clientTabKey || 'custom',
    accessMode: s.accessMode,
    amount: String(s.amount ?? 0),
    promotionalAmount:
      s.promotionalAmount !== null && s.promotionalAmount !== undefined
        ? String(s.promotionalAmount)
        : '',
    promotionalLabel: s.promotionalLabel || '',
    currency: s.currency || 'KES',
    paymentType: s.paymentType || 'one_time',
    billingPeriod: s.billingPeriod || 'none',
    paymentReferencePrefix: s.paymentReferencePrefix || 'TP-ACC',
    paymentGateway: s.paymentGateway || 'paystack',
    accessDurationDays: String(s.accessDurationDays ?? 0),
    renewalRequired: Boolean(s.renewalRequired),
    gracePeriodDays: String(s.gracePeriodDays ?? 0),
    autoExpire: Boolean(s.autoExpire),
    manualApprovalRequired: Boolean(s.manualApprovalRequired),
    allowedClientUidsText: (s.allowedClientUids || []).join(', '),
    allowedAccountGroups: s.allowedAccountGroups || [],
    restrictedMessage: s.restrictedMessage || '',
    previousConfigSnapshot: s.previousConfigSnapshot || '',
    reason: '',
  };
}

function emptySectionDraft(): EditableSectionDraft {
  return {
    isNew: true,
    id: '',
    name: '',
    description: '',
    clientTabKey: 'custom',
    accessMode: 'free',
    amount: '0',
    promotionalAmount: '',
    promotionalLabel: '',
    currency: 'KES',
    paymentType: 'one_time',
    billingPeriod: 'none',
    paymentReferencePrefix: 'TP-SEC',
    paymentGateway: 'paystack',
    accessDurationDays: '30',
    renewalRequired: false,
    gracePeriodDays: '0',
    autoExpire: false,
    manualApprovalRequired: false,
    allowedClientUidsText: '',
    allowedAccountGroups: [],
    restrictedMessage: '',
    previousConfigSnapshot: '',
    reason: 'Created new configurable platform section',
  };
}

export function SectionAccessControl({ onToast }: SectionAccessControlProps) {
  const { firebaseUser } = useAuth();
  const [subTab, setSubTab] = useState<ControlTab>('sections');
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const [sections, setSections] = useState<SectionAccessConfig[]>([]);
  const [payments, setPayments] = useState<SectionAccessPayment[]>([]);
  const [accessRecords, setAccessRecords] = useState<ClientSectionAccess[]>([]);
  const [clients, setClients] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  const [draft, setDraft] = useState<EditableSectionDraft | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);

  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<'all' | SectionAccessPaymentStatus>('all');
  const [accessSearch, setAccessSearch] = useState('');
  const [verifyingRef, setVerifyingRef] = useState<string | null>(null);

  // Manual Grant Modal
  const [grantModalOpen, setGrantModalOpen] = useState(false);
  const [grantClientUid, setGrantClientUid] = useState('');
  const [grantSectionId, setGrantSectionId] = useState('');
  const [grantDays, setGrantDays] = useState('30');
  const [grantReason, setGrantReason] = useState('');
  const [granting, setGranting] = useState(false);

  // Action Prompt Modal (revoke / extend / refund / fail / verify)
  const [actionPrompt, setActionPrompt] = useState<{
    title: string;
    subtitle: string;
    showDays?: boolean;
    defaultDays?: string;
    confirmLabel: string;
    tone: 'emerald' | 'amber' | 'rose';
    onConfirm: (reason: string, days: number) => Promise<void>;
  } | null>(null);
  const [promptReason, setPromptReason] = useState('');
  const [promptDays, setPromptDays] = useState('30');
  const [promptBusy, setPromptBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [secSnap, paySnap, accSnap, usrSnap, audSnap] = await Promise.all([
        getDocs(query(collection(db, 'sectionAccessConfigs'), limit(100))).catch(() => null),
        getDocs(query(collection(db, 'sectionAccessPayments'), limit(200))).catch(() => null),
        getDocs(query(collection(db, 'clientSectionAccess'), limit(250))).catch(() => null),
        getDocs(query(collection(db, 'users'), where('role', '==', 'client'), limit(200))).catch(() => null),
        getDocs(
          query(
            collection(db, 'auditLogs'),
            orderBy('createdAt', 'desc'),
            limit(120)
          )
        ).catch(() => null),
      ]);

      setSections(
        secSnap
          ? secSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SectionAccessConfig, 'id'>) }))
          : []
      );
      setPayments(
        paySnap
          ? paySnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SectionAccessPayment, 'id'>) }))
          : []
      );
      setAccessRecords(
        accSnap
          ? accSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClientSectionAccess, 'id'>) }))
          : []
      );
      setClients(
        usrSnap ? usrSnap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile) : []
      );
      setAuditLogs(
        audSnap
          ? audSnap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogItem, 'id'>) }))
              .filter((l) =>
                ['sectionAccessConfigs', 'clientSectionAccess', 'sectionAccessPayments'].includes(
                  l.targetType
                )
              )
          : []
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const metrics = useMemo(() => {
    const now = Date.now();
    const restrictedSections = sections.filter((s) => s.accessMode !== 'free').length;
    const freeSections = sections.filter((s) => s.accessMode === 'free').length;
    const paidSections = sections.filter((s) => s.accessMode === 'paid').length;
    const unavailableSections = sections.filter((s) => s.accessMode === 'restricted').length;
    const pendingPayments = payments.filter(
      (p) => p.status === 'initiated' || p.status === 'pending_verification'
    ).length;
    const activePaidAccess = accessRecords.filter(
      (r) =>
        r.status === 'active' &&
        r.source === 'payment' &&
        (!r.expiresAt || Date.parse(r.expiresAt) >= now)
    ).length;
    const expiredAccess = accessRecords.filter(
      (r) =>
        r.status === 'expired' ||
        (r.status === 'active' && r.expiresAt && Date.parse(r.expiresAt) < now)
    ).length;
    const failedTx = payments.filter((p) => p.status === 'failed').length;
    const refundReq = payments.filter((p) => p.status === 'refund_requested').length;

    return {
      restrictedSections,
      freeSections,
      paidSections,
      unavailableSections,
      totalPayments: payments.length,
      pendingPayments,
      activePaidAccess,
      expiredAccess,
      failedTx,
      refundReq,
    };
  }, [sections, payments, accessRecords]);

  const handleSyncDefaults = async () => {
    if (!firebaseUser) return;
    setSyncing(true);
    try {
      const created = await syncDefaultSectionsWithAudit({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
        existingIds: new Set(sections.map((s) => s.id)),
      });
      if (created === 0) {
        onToast('success', 'All default platform sections are already configured.');
      } else {
        onToast('success', `Initialized ${created} default sections as Free Access.`);
      }
      await loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to sync default sections.');
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !draft) return;
    const safeId = (draft.isNew ? draft.id || draft.name : draft.id)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_');
    if (!safeId || !draft.name.trim()) {
      onToast('error', 'Section ID and section name are required.');
      return;
    }
    setSavingDraft(true);
    try {
      await saveSectionConfigWithAudit({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
        isNew: draft.isNew,
        reason: draft.reason,
        config: {
          id: safeId,
          name: draft.name.trim().slice(0, 120),
          description: draft.description.trim().slice(0, 400),
          clientTabKey: draft.clientTabKey || 'custom',
          accessMode: draft.accessMode,
          amount: Math.max(0, Number(draft.amount) || 0),
          promotionalAmount:
            draft.promotionalAmount.trim() !== ''
              ? Math.max(0, Number(draft.promotionalAmount))
              : null,
          promotionalLabel: draft.promotionalLabel.trim().slice(0, 100),
          currency: draft.currency,
          paymentType: draft.paymentType,
          billingPeriod: draft.paymentType === 'recurring' ? draft.billingPeriod : 'none',
          paymentReferencePrefix: draft.paymentReferencePrefix.trim().slice(0, 16) || 'TP-ACC',
          paymentGateway: draft.paymentGateway,
          accessDurationDays: Math.max(0, Math.round(Number(draft.accessDurationDays) || 0)),
          renewalRequired: draft.renewalRequired,
          gracePeriodDays: Math.max(0, Math.round(Number(draft.gracePeriodDays) || 0)),
          autoExpire: draft.autoExpire,
          manualApprovalRequired: draft.manualApprovalRequired,
          allowedClientUids: draft.allowedClientUidsText
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean),
          allowedAccountGroups: draft.allowedAccountGroups,
          restrictedMessage: draft.restrictedMessage.trim().slice(0, 300),
          previousConfigSnapshot: draft.previousConfigSnapshot,
          updatedBy: firebaseUser.email || 'super_admin',
        },
      });
      setDraft(null);
      onToast('success', `Saved "${draft.name.trim()}" access configuration.`);
      await loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save configuration.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleManualGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    const client = clients.find((c) => c.uid === grantClientUid);
    const sec = sections.find((s) => s.id === grantSectionId);
    if (!client || !sec) {
      onToast('error', 'Select both a client and a section.');
      return;
    }
    setGranting(true);
    try {
      await grantClientAccessWithAudit({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
        userId: client.uid,
        clientName: client.displayName || client.email || 'Client',
        clientEmail: client.email || '',
        section: sec,
        durationDays: Math.max(0, Number(grantDays) || 0),
        source: 'manual_grant',
        reason: grantReason,
      });
      setGrantModalOpen(false);
      setGrantReason('');
      onToast('success', `Granted ${client.displayName} access to ${sec.name}.`);
      await loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Grant failed.');
    } finally {
      setGranting(false);
    }
  };

  const handleServerVerifyPayment = async (payment: SectionAccessPayment) => {
    if (!firebaseUser) return;
    setVerifyingRef(payment.reference);
    try {
      const resp = await authedFetch('/api/section-payments/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reference: payment.reference,
          expectedAmount: payment.expectedAmount,
          expectedCurrency: payment.currency,
          sectionId: payment.sectionId,
          userId: payment.userId,
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        verified?: boolean;
        gatewayStatus?: string;
        amountPaid?: number;
        currency?: string;
        receipt?: string;
      };
      if (!resp.ok) {
        onToast('error', data.error || 'Paystack verification check failed.');
        return;
      }
      if (data.verified) {
        const targetSec = sections.find((s) => s.id === payment.sectionId);
        await updateSectionPaymentStatusWithAudit({
          actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
          payment,
          nextStatus: 'verified',
          activateSection: targetSec,
          reason: `Server-verified via Paystack (${data.gatewayStatus}, ${data.currency} ${data.amountPaid}).`,
        });
        onToast('success', `Payment ${payment.reference} verified with Paystack & access activated.`);
        await loadAll();
      } else {
        onToast('error', `Paystack reported status "${data.gatewayStatus || 'unverified'}". Access remains locked.`);
      }
    } catch {
      onToast('error', 'Network error reaching server verification route.');
    } finally {
      setVerifyingRef(null);
    }
  };

  const filteredPayments = useMemo(() => {
    const q = paymentSearch.trim().toLowerCase();
    return payments.filter((p) => {
      if (paymentStatusFilter !== 'all' && p.status !== paymentStatusFilter) return false;
      if (q && !`${p.reference} ${p.clientName} ${p.clientEmail} ${p.sectionName}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [payments, paymentSearch, paymentStatusFilter]);

  const filteredAccessRecords = useMemo(() => {
    const q = accessSearch.trim().toLowerCase();
    if (!q) return accessRecords;
    return accessRecords.filter((r) =>
      `${r.clientName} ${r.clientEmail} ${r.sectionName} ${r.paymentReference} ${r.status}`.toLowerCase().includes(q)
    );
  }, [accessRecords, accessSearch]);

  const openPrompt = (cfg: NonNullable<typeof actionPrompt>) => {
    setPromptReason('');
    setPromptDays(cfg.defaultDays || '30');
    setActionPrompt(cfg);
  };

  const runPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionPrompt) return;
    setPromptBusy(true);
    try {
      await actionPrompt.onConfirm(promptReason, Math.max(1, Number(promptDays) || 1));
      setActionPrompt(null);
      await loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setPromptBusy(false);
    }
  };

  const formatTs = (ts: unknown) => {
    if (!ts) return '—';
    if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
      return (ts as { toDate: () => Date }).toDate().toISOString().replace('T', ' ').slice(0, 16);
    }
    return String(ts).slice(0, 16);
  };

  const modeBadge = (mode: SectionAccessMode) => {
    switch (mode) {
      case 'free':
        return 'text-[#00D98B] bg-[#00D98B]/12 border-[#00D98B]/25';
      case 'paid':
        return 'text-amber-300 bg-amber-500/12 border-amber-400/25';
      case 'restricted':
        return 'text-rose-300 bg-rose-500/12 border-rose-400/25';
      case 'account_based':
        return 'text-[#38BDF8] bg-[#38BDF8]/12 border-[#38BDF8]/25';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#00D98B] uppercase tracking-wide">
            Super Administrator Access Control Centre
          </p>
          <h1 className="tp-page-title text-[#F8FAFC] mt-0.5">
            Platform Access &amp; Payment Control
          </h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Configure free, paid, restricted, or account-based access independently for every client-facing section with full audit logging.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSyncDefaults()}
            className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#38BDF8] rounded-xl cursor-pointer disabled:opacity-60"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {syncing ? 'Syncing...' : `Sync Default Sections (${DEFAULT_PLATFORM_SECTIONS.length})`}
          </button>
          <button
            type="button"
            onClick={() => setDraft(emptySectionDraft())}
            className="cta-emerald-glow inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Section
          </button>
        </div>
      </div>

      {/* 10 Live Dashboard Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {[
          { label: 'Restricted Sections', value: metrics.restrictedSections, tone: 'text-amber-300' },
          { label: 'Free Sections', value: metrics.freeSections, tone: 'text-[#00D98B]' },
          { label: 'Paid Sections', value: metrics.paidSections, tone: 'text-[#38BDF8]' },
          { label: 'Unavailable Sections', value: metrics.unavailableSections, tone: 'text-rose-300' },
          { label: 'Total Access Payments', value: metrics.totalPayments, tone: 'text-[#F8FAFC]' },
          { label: 'Pending Verification', value: metrics.pendingPayments, tone: 'text-amber-300' },
          { label: 'Active Paid Access', value: metrics.activePaidAccess, tone: 'text-[#00D98B]' },
          { label: 'Expired Access', value: metrics.expiredAccess, tone: 'text-[#CBD5E1]' },
          { label: 'Failed Transactions', value: metrics.failedTx, tone: 'text-rose-300' },
          { label: 'Refund Requests', value: metrics.refundReq, tone: 'text-amber-200' },
        ].map((card) => (
          <div key={card.label} className="glass-card rounded-xl p-3.5">
            <p className="text-[11px] text-[#94A3B8] leading-snug">{card.label}</p>
            <p className={`text-xl font-bold tabular-nums mt-1 ${card.tone}`}>
              {loading ? '—' : card.value}
            </p>
          </div>
        ))}
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'sections', label: `Section Rules (${sections.length})`, icon: Lock },
            { id: 'payments', label: `Access Payments (${payments.length})`, icon: CreditCard },
            { id: 'access_records', label: `Client Access Records (${accessRecords.length})`, icon: CheckCircle2 },
            { id: 'audit', label: `Audit Log (${auditLogs.length})`, icon: History },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                subTab === t.id
                  ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30'
                  : 'glass-btn text-[#CBD5E1] border-white/[0.08]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Section Rules */}
      {subTab === 'sections' && (
        <div className="space-y-4">
          {sections.length === 0 ? (
            <div className="glass-panel rounded-2xl p-10 text-center space-y-3">
              <Lock className="w-8 h-8 text-[#64748B] mx-auto" />
              <p className="text-sm font-semibold text-[#F8FAFC]">No section access rules stored yet</p>
              <p className="text-xs text-[#94A3B8] max-w-md mx-auto">
                Click <strong>Sync Default Sections</strong> to initialize Digital Services, Service Requests, Video Campaigns, Premium Features, Advanced Account Features, and Additional Services as Free Access.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {sections.map((sec) => {
                const eff = getEffectiveSectionAmount(sec);
                const hasPromo =
                  typeof sec.promotionalAmount === 'number' &&
                  sec.promotionalAmount >= 0 &&
                  sec.promotionalAmount < sec.amount;
                return (
                  <div key={sec.id} className="glass-panel rounded-2xl p-5 flex flex-col justify-between gap-4">
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h2 className="text-sm font-bold text-[#F8FAFC]">{sec.name}</h2>
                          <p className="text-[11px] font-mono text-[#64748B]">
                            {sec.id} {sec.clientTabKey && sec.clientTabKey !== 'custom' ? `· Client tab: ${sec.clientTabKey}` : ''}
                          </p>
                        </div>
                        <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border whitespace-nowrap ${modeBadge(sec.accessMode)}`}>
                          {SECTION_ACCESS_MODES.find((m) => m.value === sec.accessMode)?.label || sec.accessMode}
                        </span>
                      </div>
                      <p className="text-xs text-[#CBD5E1]/85 leading-relaxed">{sec.description}</p>

                      <div className="grid grid-cols-2 gap-2 pt-2 text-[11px]">
                        <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] p-2.5">
                          <p className="text-[#64748B]">Configured Price</p>
                          <p className="font-semibold text-[#F8FAFC] mt-0.5 tabular-nums">
                            {sec.accessMode === 'paid'
                              ? formatSectionAmount(eff, sec.currency)
                              : 'No payment required'}
                          </p>
                          {hasPromo && sec.accessMode === 'paid' && (
                            <p className="text-[10px] text-[#00D98B] mt-0.5">
                              Promo active (reg. {formatSectionAmount(sec.amount, sec.currency)})
                            </p>
                          )}
                        </div>
                        <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] p-2.5">
                          <p className="text-[#64748B]">Duration / Billing</p>
                          <p className="font-semibold text-[#F8FAFC] mt-0.5">
                            {sec.accessMode === 'paid' ? formatAccessDuration(sec) : 'Controlled by mode'}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => setDraft(sectionToDraft(sec))}
                        className="glass-btn px-3 py-1.5 rounded-lg text-xs font-semibold text-[#38BDF8] cursor-pointer"
                      >
                        Configure Access &amp; Price
                      </button>

                      {sec.accessMode === 'paid' && (
                        <button
                          type="button"
                          onClick={() =>
                            openPrompt({
                              title: `Temporarily Disable Payment — ${sec.name}`,
                              subtitle: 'Switches this section to Free Access while preserving the previous snapshot so you can restore it anytime.',
                              confirmLabel: 'Disable Payment',
                              tone: 'amber',
                              onConfirm: async (reason) => {
                                if (!firebaseUser) return;
                                await saveSectionConfigWithAudit({
                                  actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
                                  isNew: false,
                                  reason,
                                  config: { ...sec, accessMode: 'free' },
                                });
                                onToast('success', `${sec.name} switched to Free Access (previous config saved).`);
                              },
                            })
                          }
                          className="glass-btn inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs text-amber-300 cursor-pointer"
                        >
                          <Unlock className="w-3 h-3" /> Make Free
                        </button>
                      )}

                      {sec.previousConfigSnapshot && (
                        <button
                          type="button"
                          onClick={() =>
                            openPrompt({
                              title: `Restore Previous Settings — ${sec.name}`,
                              subtitle: 'Reverts access mode, price, currency, and duration back to the saved previous configuration snapshot.',
                              confirmLabel: 'Restore Snapshot',
                              tone: 'emerald',
                              onConfirm: async (reason) => {
                                if (!firebaseUser) return;
                                await restorePreviousSectionConfigWithAudit({
                                  actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
                                  config: sec,
                                  reason,
                                });
                                onToast('success', `Previous settings restored for ${sec.name}.`);
                              },
                            })
                          }
                          className="glass-btn inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs text-[#00D98B] cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" /> Restore Previous
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Access Payments */}
      {subTab === 'payments' && (
        <div className="space-y-4">
          <div className="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={paymentSearch}
                onChange={(e) => setPaymentSearch(e.target.value)}
                placeholder="Search reference, client, email, or section..."
                className="tp-input !pl-9 text-xs"
              />
            </div>
            <select
              value={paymentStatusFilter}
              onChange={(e) => setPaymentStatusFilter(e.target.value as typeof paymentStatusFilter)}
              className="tp-input !w-auto text-xs"
            >
              <option value="all">All Statuses</option>
              <option value="initiated">Initiated</option>
              <option value="pending_verification">Pending Verification</option>
              <option value="verified">Verified</option>
              <option value="failed">Failed</option>
              <option value="refund_requested">Refund Requested</option>
              <option value="refunded">Refunded</option>
              <option value="reversed">Reversed</option>
            </select>
          </div>

          <div className="glass-panel rounded-2xl overflow-hidden">
            {filteredPayments.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#94A3B8]">
                No section access payments recorded yet. Real payment entries appear when clients initiate paid section checkout.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[#94A3B8] uppercase text-[11px]">
                      <th className="py-3 px-4">Reference / Client</th>
                      <th className="py-3 px-3">Section</th>
                      <th className="py-3 px-3">Amount</th>
                      <th className="py-3 px-3">Gateway</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-4 text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredPayments.map((p) => (
                      <tr key={p.id}>
                        <td className="py-3 px-4">
                          <p className="font-mono text-[11px] font-semibold text-[#00D98B]">{p.reference}</p>
                          <p className="text-[#F8FAFC] font-medium">{p.clientName}</p>
                          <p className="text-[10px] text-[#64748B]">{p.clientEmail}</p>
                        </td>
                        <td className="py-3 px-3 text-[#CBD5E1]">{p.sectionName}</td>
                        <td className="py-3 px-3 tabular-nums text-[#F8FAFC] font-semibold">
                          {formatSectionAmount(p.amountPaid || p.expectedAmount, p.currency)}
                        </td>
                        <td className="py-3 px-3 capitalize text-[#94A3B8]">
                          {p.gateway.replace('_', ' ')}
                          {p.verificationReceipt && (
                            <p className="text-[10px] text-[#00D98B]">Paystack verified receipt</p>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <StatusLabel status={p.status} />
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {p.gateway === 'paystack' &&
                              (p.status === 'initiated' || p.status === 'pending_verification') && (
                                <button
                                  type="button"
                                  disabled={verifyingRef === p.reference}
                                  onClick={() => void handleServerVerifyPayment(p)}
                                  className="glass-btn px-2.5 py-1 rounded-lg text-[11px] text-[#38BDF8] cursor-pointer"
                                >
                                  {verifyingRef === p.reference ? 'Checking...' : 'Verify Paystack'}
                                </button>
                              )}
                            {(p.status === 'initiated' || p.status === 'pending_verification') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openPrompt({
                                      title: `Approve & Activate Access — ${p.reference}`,
                                      subtitle: `Confirms payment received for ${p.clientName} and unlocks "${p.sectionName}".`,
                                      confirmLabel: 'Confirm & Activate',
                                      tone: 'emerald',
                                      onConfirm: async (reason) => {
                                        if (!firebaseUser) return;
                                        await updateSectionPaymentStatusWithAudit({
                                          actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
                                          payment: p,
                                          nextStatus: 'verified',
                                          activateSection: sections.find((s) => s.id === p.sectionId),
                                          reason,
                                        });
                                        onToast('success', `Verified ${p.reference} and activated access.`);
                                      },
                                    })
                                  }
                                  className="px-2.5 py-1 rounded-lg text-[11px] bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30 cursor-pointer"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openPrompt({
                                      title: `Mark Failed — ${p.reference}`,
                                      subtitle: 'Records payment failure without activating access.',
                                      confirmLabel: 'Mark Failed',
                                      tone: 'rose',
                                      onConfirm: async (reason) => {
                                        if (!firebaseUser) return;
                                        await updateSectionPaymentStatusWithAudit({
                                          actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
                                          payment: p,
                                          nextStatus: 'failed',
                                          reason,
                                        });
                                        onToast('success', `Marked ${p.reference} as failed.`);
                                      },
                                    })
                                  }
                                  className="px-2.5 py-1 rounded-lg text-[11px] bg-rose-500/15 text-rose-300 border border-rose-400/30 cursor-pointer"
                                >
                                  Fail
                                </button>
                              </>
                            )}
                            {(p.status === 'verified' || p.status === 'refund_requested') && (
                              <button
                                type="button"
                                onClick={() =>
                                  openPrompt({
                                    title: `Record Refund & Revoke Access — ${p.reference}`,
                                    subtitle: 'Marks transaction refunded and automatically revokes the linked client section access record.',
                                    confirmLabel: 'Refund & Revoke',
                                    tone: 'rose',
                                    onConfirm: async (reason) => {
                                      if (!firebaseUser) return;
                                      await updateSectionPaymentStatusWithAudit({
                                        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
                                        payment: p,
                                        nextStatus: 'refunded',
                                        reason,
                                      });
                                      onToast('success', `Recorded refund & revoked access for ${p.reference}.`);
                                    },
                                  })
                                }
                                className="px-2.5 py-1 rounded-lg text-[11px] bg-amber-500/15 text-amber-300 border border-amber-400/30 cursor-pointer"
                              >
                                Refund
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Client Access Records */}
      {subTab === 'access_records' && (
        <div className="space-y-4">
          <div className="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={accessSearch}
                onChange={(e) => setAccessSearch(e.target.value)}
                placeholder="Search client name, email, section, or payment reference..."
                className="tp-input !pl-9 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setGrantClientUid(clients[0]?.uid || '');
                setGrantSectionId(sections[0]?.id || '');
                setGrantModalOpen(true);
              }}
              className="cta-emerald-glow inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Grant Access Manually
            </button>
          </div>

          <div className="glass-panel rounded-2xl overflow-hidden">
            {filteredAccessRecords.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#94A3B8]">
                No individual client section access records yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[#94A3B8] uppercase text-[11px]">
                      <th className="py-3 px-4">Client</th>
                      <th className="py-3 px-3">Section</th>
                      <th className="py-3 px-3">Source / Ref</th>
                      <th className="py-3 px-3">Expires</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-4 text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredAccessRecords.map((r) => (
                      <tr key={r.id}>
                        <td className="py-3 px-4">
                          <p className="font-semibold text-[#F8FAFC]">{r.clientName}</p>
                          <p className="text-[10px] text-[#64748B]">{r.clientEmail}</p>
                        </td>
                        <td className="py-3 px-3 text-[#CBD5E1]">{r.sectionName}</td>
                        <td className="py-3 px-3">
                          <p className="capitalize text-[#38BDF8]">{r.source.replace('_', ' ')}</p>
                          <p className="text-[10px] font-mono text-[#64748B]">
                            {r.paymentReference || 'Manual'}
                          </p>
                        </td>
                        <td className="py-3 px-3 text-[#94A3B8] whitespace-nowrap">
                          {r.expiresAt ? r.expiresAt.slice(0, 10) : 'Ongoing'}
                        </td>
                        <td className="py-3 px-3">
                          <StatusLabel status={r.status} />
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                openPrompt({
                                  title: `Extend Access — ${r.sectionName}`,
                                  subtitle: `Extends access for ${r.clientName} with a recorded audit reason.`,
                                  showDays: true,
                                  defaultDays: '30',
                                  confirmLabel: 'Extend Access',
                                  tone: 'emerald',
                                  onConfirm: async (reason, days) => {
                                    if (!firebaseUser) return;
                                    await extendClientAccessWithAudit({
                                      actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
                                      record: r,
                                      extraDays: days,
                                      reason,
                                    });
                                    onToast('success', `Extended access by ${days} days.`);
                                  },
                                })
                              }
                              className="glass-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] text-[#00D98B] cursor-pointer"
                            >
                              <Clock className="w-3 h-3" /> Extend
                            </button>
                            {r.status !== 'revoked' && (
                              <button
                                type="button"
                                onClick={() =>
                                  openPrompt({
                                    title: `Revoke Access — ${r.sectionName}`,
                                    subtitle: `Immediately revokes ${r.clientName}'s access record.`,
                                    confirmLabel: 'Revoke Access',
                                    tone: 'rose',
                                    onConfirm: async (reason) => {
                                      if (!firebaseUser) return;
                                      await revokeClientAccessWithAudit({
                                        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
                                        record: r,
                                        reason,
                                      });
                                      onToast('success', `Revoked access for ${r.clientName}.`);
                                    },
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] bg-rose-500/15 text-rose-300 border border-rose-400/30 cursor-pointer"
                              >
                                <XCircle className="w-3 h-3" /> Revoke
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 4: Audit Log */}
      {subTab === 'audit' && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          {auditLogs.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#94A3B8]">
              No section access audit log entries recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[#94A3B8] uppercase text-[11px]">
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-3">Target</th>
                    <th className="py-3 px-3">Summary &amp; Reason</th>
                    <th className="py-3 px-3">Actor</th>
                    <th className="py-3 px-4">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {auditLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="py-3 px-4 font-mono text-[11px] text-[#00D98B]">{l.action}</td>
                      <td className="py-3 px-3 font-mono text-[#CBD5E1]">{l.targetId}</td>
                      <td className="py-3 px-3 text-[#CBD5E1] max-w-md">
                        <p>{l.summary}</p>
                        {l.reason && <p className="text-[11px] text-[#94A3B8]">Reason: {l.reason}</p>}
                      </td>
                      <td className="py-3 px-3 text-[#94A3B8]">{l.actorEmail}</td>
                      <td className="py-3 px-4 text-[#94A3B8] whitespace-nowrap">{formatTs(l.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Section Editor Modal */}
      {draft && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 bg-[#050A12]/85 backdrop-blur-sm overflow-y-auto">
          <form onSubmit={handleSaveDraft} className="glass-panel rounded-2xl w-full max-w-3xl p-6 space-y-5 my-8 text-xs">
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
              <h2 className="text-base font-bold text-[#F8FAFC]">
                {draft.isNew ? 'Create Section Access Rule' : `Configure Section — ${draft.name}`}
              </h2>
              <button type="button" onClick={() => setDraft(null)} className="p-1.5 rounded-lg hover:bg-white/[0.08] text-[#94A3B8] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[#94A3B8] mb-1">Section ID *</label>
                <input
                  value={draft.id}
                  disabled={!draft.isNew}
                  onChange={(e) => setDraft({ ...draft, id: e.target.value })}
                  placeholder="e.g. custom_analytics"
                  className="tp-input text-xs font-mono disabled:opacity-60"
                  required
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Section Name *</label>
                <input
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  className="tp-input text-xs"
                  required
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[#94A3B8] mb-1">Description (shown to clients)</label>
                <textarea
                  rows={2}
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  className="tp-input text-xs"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Access Mode</label>
                <select
                  value={draft.accessMode}
                  onChange={(e) => setDraft({ ...draft, accessMode: e.target.value as SectionAccessMode })}
                  className="tp-input text-xs"
                >
                  {SECTION_ACCESS_MODES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Linked Client Portal Tab</label>
                <select
                  value={draft.clientTabKey}
                  onChange={(e) => setDraft({ ...draft, clientTabKey: e.target.value })}
                  className="tp-input text-xs"
                >
                  <option value="videos">Video Campaigns (videos)</option>
                  <option value="history">Service Requests / History (history)</option>
                  <option value="deposits">Additional Services / Deposits (deposits)</option>
                  <option value="wallet">Advanced Account / Wallet (wallet)</option>
                  <option value="subscriptions">Premium Features (subscriptions)</option>
                  <option value="dashboard">Digital Services / Dashboard (dashboard)</option>
                  <option value="custom">Custom / Standalone</option>
                </select>
              </div>
            </div>

            {draft.accessMode === 'paid' && (
              <div className="p-4 rounded-xl bg-white/[0.03] border border-white/[0.08] space-y-3">
                <p className="text-xs font-semibold text-[#00D98B]">Payment Configuration</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[#94A3B8] mb-1">Required Amount *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={draft.amount}
                      onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
                      className="tp-input text-xs"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] mb-1">Currency</label>
                    <select
                      value={draft.currency}
                      onChange={(e) => setDraft({ ...draft, currency: e.target.value as SectionCurrency })}
                      className="tp-input text-xs"
                    >
                      <option value="KES">KES</option>
                      <option value="USD">USD</option>
                      <option value="NGN">NGN</option>
                      <option value="GHS">GHS</option>
                      <option value="ZAR">ZAR</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] mb-1">Payment Gateway</label>
                    <select
                      value={draft.paymentGateway}
                      onChange={(e) => setDraft({ ...draft, paymentGateway: e.target.value as SectionGateway })}
                      className="tp-input text-xs"
                    >
                      <option value="paystack">Paystack Checkout</option>
                      <option value="manual_reference">Manual Reference Verification</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] mb-1">Payment Type</label>
                    <select
                      value={draft.paymentType}
                      onChange={(e) => setDraft({ ...draft, paymentType: e.target.value as SectionPaymentType })}
                      className="tp-input text-xs"
                    >
                      <option value="one_time">One-Time Payment</option>
                      <option value="recurring">Recurring Payment</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] mb-1">Billing Period</label>
                    <select
                      disabled={draft.paymentType !== 'recurring'}
                      value={draft.billingPeriod}
                      onChange={(e) => setDraft({ ...draft, billingPeriod: e.target.value as SectionBillingPeriod })}
                      className="tp-input text-xs disabled:opacity-50"
                    >
                      <option value="none">None</option>
                      <option value="monthly">Monthly</option>
                      <option value="quarterly">Quarterly</option>
                      <option value="annual">Annual</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] mb-1">Reference Prefix</label>
                    <input
                      value={draft.paymentReferencePrefix}
                      onChange={(e) => setDraft({ ...draft, paymentReferencePrefix: e.target.value })}
                      className="tp-input text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] mb-1">Promotional Price (Optional)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={draft.promotionalAmount}
                      onChange={(e) => setDraft({ ...draft, promotionalAmount: e.target.value })}
                      placeholder="Leave blank if none"
                      className="tp-input text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[#94A3B8] mb-1">Promotional Label (Optional)</label>
                    <input
                      value={draft.promotionalLabel}
                      onChange={(e) => setDraft({ ...draft, promotionalLabel: e.target.value })}
                      placeholder="e.g. Limited introductory offer"
                      className="tp-input text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] mb-1">Access Duration (days, 0=ongoing)</label>
                    <input
                      type="number"
                      min="0"
                      value={draft.accessDurationDays}
                      onChange={(e) => setDraft({ ...draft, accessDurationDays: e.target.value })}
                      className="tp-input text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] mb-1">Grace Period (days)</label>
                    <input
                      type="number"
                      min="0"
                      value={draft.gracePeriodDays}
                      onChange={(e) => setDraft({ ...draft, gracePeriodDays: e.target.value })}
                      className="tp-input text-xs"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-5 pt-2 text-[#CBD5E1]">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={draft.autoExpire} onChange={(e) => setDraft({ ...draft, autoExpire: e.target.checked })} className="accent-[#00D98B]" />
                    Expire automatically
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={draft.renewalRequired} onChange={(e) => setDraft({ ...draft, renewalRequired: e.target.checked })} className="accent-[#00D98B]" />
                    Renewal required
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={draft.manualApprovalRequired} onChange={(e) => setDraft({ ...draft, manualApprovalRequired: e.target.checked })} className="accent-[#00D98B]" />
                    Manual approval required after payment
                  </label>
                </div>
              </div>
            )}

            {draft.accessMode === 'account_based' && (
              <div className="p-4 rounded-xl bg-white/[0.03] border border-white/[0.08] space-y-3">
                <p className="text-xs font-semibold text-[#38BDF8]">Account-Based Access Rules</p>
                <div className="flex flex-wrap gap-3">
                  {ACCOUNT_GROUP_OPTIONS.map((grp) => {
                    const checked = draft.allowedAccountGroups.includes(grp.id);
                    return (
                      <label key={grp.id} className="flex items-center gap-2 text-[#CBD5E1] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              allowedAccountGroups: e.target.checked
                                ? [...draft.allowedAccountGroups, grp.id]
                                : draft.allowedAccountGroups.filter((id) => id !== grp.id),
                            })
                          }
                          className="accent-[#38BDF8]"
                        />
                        {grp.label}
                      </label>
                    );
                  })}
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Approved Client UIDs (comma separated)</label>
                  <input
                    value={draft.allowedClientUidsText}
                    onChange={(e) => setDraft({ ...draft, allowedClientUidsText: e.target.value })}
                    className="tp-input text-xs font-mono"
                    placeholder="uid_abc, uid_xyz"
                  />
                </div>
              </div>
            )}

            {draft.accessMode === 'restricted' && (
              <div>
                <label className="block text-[#94A3B8] mb-1">Notice shown while temporarily unavailable</label>
                <textarea
                  rows={2}
                  value={draft.restrictedMessage}
                  onChange={(e) => setDraft({ ...draft, restrictedMessage: e.target.value })}
                  placeholder="This section is temporarily unavailable while updates are in progress."
                  className="tp-input text-xs"
                />
              </div>
            )}

            <div>
              <label className="block text-[#94A3B8] mb-1">Mandatory Audit Reason *</label>
              <input
                value={draft.reason}
                onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
                placeholder="Reason for this access/pricing change"
                className="tp-input text-xs"
                required
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-white/[0.08]">
              <button type="button" onClick={() => setDraft(null)} className="glass-btn px-4 py-2 rounded-xl text-[#CBD5E1] cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={savingDraft} className="cta-emerald-glow px-5 py-2 rounded-xl bg-[#00D98B] text-[#050A12] font-semibold cursor-pointer disabled:opacity-60">
                {savingDraft ? 'Saving...' : 'Save Configuration'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manual Grant Modal */}
      {grantModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/85 backdrop-blur-sm">
          <form onSubmit={handleManualGrant} className="glass-panel rounded-2xl w-full max-w-md p-6 space-y-4 text-xs">
            <h2 className="text-base font-bold text-[#F8FAFC]">Grant Client Access Manually</h2>
            <div>
              <label className="block text-[#94A3B8] mb-1">Client *</label>
              <select value={grantClientUid} onChange={(e) => setGrantClientUid(e.target.value)} className="tp-input text-xs" required>
                <option value="">Select client...</option>
                {clients.map((c) => (
                  <option key={c.uid} value={c.uid}>
                    {c.displayName} ({c.email})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">Section *</label>
              <select value={grantSectionId} onChange={(e) => setGrantSectionId(e.target.value)} className="tp-input text-xs" required>
                <option value="">Select section...</option>
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.accessMode})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">Duration (days, 0 = ongoing)</label>
              <input type="number" min="0" value={grantDays} onChange={(e) => setGrantDays(e.target.value)} className="tp-input text-xs" />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">Recorded Reason *</label>
              <input value={grantReason} onChange={(e) => setGrantReason(e.target.value)} placeholder="e.g., Approved enterprise exception" className="tp-input text-xs" required />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setGrantModalOpen(false)} className="glass-btn px-4 py-2 rounded-xl text-[#CBD5E1] cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={granting} className="cta-emerald-glow px-4 py-2 rounded-xl bg-[#00D98B] text-[#050A12] font-semibold cursor-pointer disabled:opacity-60">
                {granting ? 'Granting...' : 'Grant Access'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Action Reason Modal */}
      {actionPrompt && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[#050A12]/85 backdrop-blur-sm">
          <form onSubmit={runPrompt} className="glass-panel rounded-2xl w-full max-w-md p-6 space-y-4 text-xs">
            <div>
              <h2 className="text-base font-bold text-[#F8FAFC]">{actionPrompt.title}</h2>
              <p className="text-[#94A3B8] mt-1">{actionPrompt.subtitle}</p>
            </div>
            {actionPrompt.showDays && (
              <div>
                <label className="block text-[#94A3B8] mb-1">Extension Days *</label>
                <input type="number" min="1" value={promptDays} onChange={(e) => setPromptDays(e.target.value)} className="tp-input text-xs" required />
              </div>
            )}
            <div>
              <label className="block text-[#94A3B8] mb-1">Recorded Audit Reason *</label>
              <input value={promptReason} onChange={(e) => setPromptReason(e.target.value)} placeholder="Required reason saved to audit log" className="tp-input text-xs" required />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setActionPrompt(null)} className="glass-btn px-4 py-2 rounded-xl text-[#CBD5E1] cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={promptBusy}
                className={`px-4 py-2 rounded-xl font-semibold cursor-pointer disabled:opacity-60 ${
                  actionPrompt.tone === 'rose'
                    ? 'bg-rose-500 text-white'
                    : actionPrompt.tone === 'amber'
                      ? 'bg-amber-400 text-[#050A12]'
                      : 'bg-[#00D98B] text-[#050A12]'
                }`}
              >
                {promptBusy ? 'Processing...' : actionPrompt.confirmLabel}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
