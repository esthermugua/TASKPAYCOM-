import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Edit3,
  Eye,
  Loader2,
  RefreshCw,
  Search,
  ShieldBan,
  X,
  XCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { toDateSafe } from '../../lib/format';
import { DEFAULT_MEMBERSHIP_SETTINGS } from '../../lib/membership';
import {
  CORRECTABLE_FIELDS,
  approveClientRegistration,
  computeRegistrationState,
  getRegistrationReference,
  rejectClientRegistration,
  requestClientCorrections,
  suspendClientRegistration,
} from '../../lib/registration';
import type { AuditLogItem, UserPrivateProfile, UserProfile } from '../../types';
import type {
  ClientMembershipRecord,
  ClientReferralRecord,
  MembershipSettings,
} from '../../types/membershipReferral';
import type { ComputedRegistrationState } from '../../types/registration';
import { WorkplaceLinkPanel } from './WorkplaceLinkPanel';

interface ClientRegistrationManagementProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  onOpenActivationSettings?: () => void;
  onOpenActivationForClient?: (clientUid: string) => void;
}

type KpiFilter =
  | 'all'
  | 'pending_email'
  | 'email_verified'
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'corrections'
  | 'suspended'
  | 'activated'
  | 'awaiting_activation';

type SortKey = 'newest' | 'oldest' | 'name' | 'status';

type ActionModalState =
  | null
  | { type: 'approve'; client: UserProfile }
  | { type: 'reject'; client: UserProfile }
  | { type: 'corrections'; client: UserProfile }
  | { type: 'suspend'; client: UserProfile };

const PAGE_SIZE = 15;

function fmtDate(input?: string | Date | null): string {
  if (!input) return '—';
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function fmtDateTime(input?: string | Date | null): string {
  if (!input) return '—';
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ClientRegistrationManagement({
  onToast,
  onOpenActivationSettings,
  onOpenActivationForClient,
}: ClientRegistrationManagementProps) {
  const { firebaseUser, isAdmin } = useAuth();
  const [clients, setClients] = useState<UserProfile[]>([]);
  const [memberships, setMemberships] = useState<Record<string, ClientMembershipRecord>>({});
  const [referrals, setReferrals] = useState<Record<string, ClientReferralRecord>>({});
  const [memSettings, setMemSettings] = useState<MembershipSettings>({ ...DEFAULT_MEMBERSHIP_SETTINGS });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [referralLoadError, setReferralLoadError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  // Filters & table controls
  const [kpiFilter, setKpiFilter] = useState<KpiFilter>('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('newest');
  const [page, setPage] = useState(1);

  // Drawer state
  const [selectedClient, setSelectedClient] = useState<UserProfile | null>(null);
  const [selectedPrivate, setSelectedPrivate] = useState<UserPrivateProfile | null>(null);
  const [selectedAudits, setSelectedAudits] = useState<AuditLogItem[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Action modal state
  const [actionModal, setActionModal] = useState<ActionModalState>(null);
  const [actionReason, setActionReason] = useState('');
  const [selectedFields, setSelectedFields] = useState<string[]>([]);
  const [submittingAction, setSubmittingAction] = useState(false);

  useEffect(() => {
    let active = true;
    let unsubUsersFallback: (() => void) | null = null;
    let unsubRefFallback: (() => void) | null = null;
    setLoading(true);
    setLoadError(null);
    setReferralLoadError(null);

    const handleUsersSnap = (docs: { id: string; data: () => Record<string, unknown> }[]) => {
      if (!active) return;
      const list = docs
        .map((d) => ({ uid: d.id, ...d.data() }) as UserProfile)
        .filter((u) => !u.role || u.role === 'client');
      setClients(list);
      setLoadError(null);
      setLoading(false);
    };

    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(500)),
      (snap) => handleUsersSnap(snap.docs as { id: string; data: () => Record<string, unknown> }[]),
      () => {
        if (!active) return;
        // Fallback when ordering field/index is unavailable
        unsubUsersFallback = onSnapshot(
          query(collection(db, 'users'), limit(500)),
          (snap) => handleUsersSnap(snap.docs as { id: string; data: () => Record<string, unknown> }[]),
          (fbErr) => {
            if (!active) return;
            const msg = fbErr.message || 'Unable to load client registrations.';
            setLoadError(msg);
            onToast('error', `Unable to load client registrations: ${msg}`);
            setLoading(false);
          },
        );
      },
    );

    const unsubMem = onSnapshot(
      query(collection(db, 'clientMemberships'), limit(300)),
      (snap) => {
        if (!active) return;
        const map: Record<string, ClientMembershipRecord> = {};
        snap.docs.forEach((d) => {
          map[d.id] = d.data() as ClientMembershipRecord;
        });
        setMemberships(map);
      },
      (err) => {
        if (!active) return;
        console.warn('clientMemberships listener error:', err.message);
      },
    );

    const handleRefSnap = (docs: { id: string; data: () => Record<string, unknown> }[]) => {
      if (!active) return;
      const map: Record<string, ClientReferralRecord> = {};
      docs.forEach((d) => {
        map[d.id] = { id: d.id, ...(d.data() as unknown as Omit<ClientReferralRecord, 'id'>) };
      });
      setReferrals(map);
      setReferralLoadError(null);
    };

    const unsubRef = onSnapshot(
      query(collection(db, 'clientReferrals'), orderBy('createdAt', 'desc'), limit(500)),
      (snap) => handleRefSnap(snap.docs as { id: string; data: () => Record<string, unknown> }[]),
      () => {
        if (!active) return;
        unsubRefFallback = onSnapshot(
          query(collection(db, 'clientReferrals'), limit(500)),
          (snap) => handleRefSnap(snap.docs as { id: string; data: () => Record<string, unknown> }[]),
          (fbErr) => {
            if (!active) return;
            setReferralLoadError(fbErr.message || 'Unable to load referral attribution records.');
          },
        );
      },
    );

    const unsubSettings = onSnapshot(
      doc(db, 'membershipSettings', 'default'),
      (snap) => {
        if (!active) return;
        if (snap.exists()) {
          setMemSettings({
            ...DEFAULT_MEMBERSHIP_SETTINGS,
            ...(snap.data() as Partial<MembershipSettings>),
          });
        }
      },
      () => undefined,
    );

    return () => {
      active = false;
      unsubUsers();
      if (unsubUsersFallback) unsubUsersFallback();
      unsubMem();
      unsubRef();
      if (unsubRefFallback) unsubRefFallback();
      unsubSettings();
    };
  }, [onToast, retryNonce]);

  // Keep selected client in sync with live updates
  useEffect(() => {
    if (!selectedClient) return;
    const updated = clients.find((c) => c.uid === selectedClient.uid);
    if (updated) setSelectedClient(updated);
  }, [clients, selectedClient]);

  // Load private profile & immutable audit logs when inspecting a registration
  const openDetail = async (client: UserProfile) => {
    setSelectedClient(client);
    setSelectedPrivate(null);
    setSelectedAudits([]);
    setLoadingDetail(true);
    try {
      const [privSnap, audSnap] = await Promise.all([
        isAdmin
          ? getDoc(doc(db, 'users', client.uid, 'private', 'profile')).catch(() => null)
          : Promise.resolve(null),
        getDocs(query(collection(db, 'auditLogs'), where('targetId', '==', client.uid), limit(60))).catch(
          () => null,
        ),
      ]);
      setSelectedPrivate(privSnap && privSnap.exists() ? (privSnap.data() as UserPrivateProfile) : null);
      if (audSnap) {
        const list = audSnap.docs
          .map((d) => d.data() as AuditLogItem)
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        setSelectedAudits(list);
      }
    } finally {
      setLoadingDetail(false);
    }
  };

  const rows = useMemo(() => {
    return clients.map((client) => {
      const membership = memberships[client.uid] || null;
      const referral = referrals[client.uid] || null;
      const computed: ComputedRegistrationState = computeRegistrationState({
        firebaseEmailVerified: client.emailVerified === true,
        profile: client,
        membership,
        membershipSettings: memSettings,
      });
      const regDate = client.registrationSubmittedAt
        ? new Date(client.registrationSubmittedAt)
        : toDateSafe(client.createdAt);
      return {
        client,
        membership,
        referral,
        computed,
        refNumber: getRegistrationReference(client),
        regDate,
      };
    });
  }, [clients, memberships, referrals, memSettings]);

  const kpis = useMemo(() => {
    const count = (fn: (r: (typeof rows)[number]) => boolean) => rows.filter(fn).length;
    return [
      { id: 'all' as KpiFilter, label: 'Total Registrations', value: rows.length, tone: 'text-[#F8FAFC]' },
      {
        id: 'pending_email' as KpiFilter,
        label: 'Pending Email Verification',
        value: count((r) => !r.client.emailVerified),
        tone: 'text-amber-300',
      },
      {
        id: 'email_verified' as KpiFilter,
        label: 'Email Verified',
        value: count((r) => r.client.emailVerified === true),
        tone: 'text-[#38BDF8]',
      },
      {
        id: 'pending_review' as KpiFilter,
        label: 'Pending Admin Review',
        value: count((r) =>
          ['submitted', 'pending_admin_review', 'email_verified', 'resubmitted'].includes(r.computed.status),
        ),
        tone: 'text-[#38BDF8]',
      },
      {
        id: 'approved' as KpiFilter,
        label: 'Approved',
        value: count((r) => r.client.approvalStatus === 'approved' || r.computed.isLegacy),
        tone: 'text-[#00D98B]',
      },
      {
        id: 'rejected' as KpiFilter,
        label: 'Rejected',
        value: count((r) => r.computed.status === 'rejected'),
        tone: 'text-rose-300',
      },
      {
        id: 'corrections' as KpiFilter,
        label: 'Awaiting Corrections',
        value: count((r) => r.computed.status === 'corrections_requested'),
        tone: 'text-amber-300',
      },
      {
        id: 'suspended' as KpiFilter,
        label: 'Suspended',
        value: count((r) => r.computed.status === 'suspended'),
        tone: 'text-rose-300',
      },
      {
        id: 'activated' as KpiFilter,
        label: 'Fully Activated',
        value: count((r) => r.computed.status === 'activated'),
        tone: 'text-[#00D98B]',
      },
      {
        id: 'awaiting_activation' as KpiFilter,
        label: 'Awaiting Activation Payment',
        value: count(
          (r) =>
            memSettings.activationRequired &&
            ['awaiting_payment', 'pending_verification', 'expired'].includes(r.computed.activationState) &&
            (r.client.approvalStatus === 'approved' || r.computed.isLegacy),
        ),
        tone: 'text-amber-300',
      },
    ];
  }, [rows, memSettings.activationRequired]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (kpiFilter === 'pending_email' && r.client.emailVerified) return false;
      if (kpiFilter === 'email_verified' && !r.client.emailVerified) return false;
      if (
        kpiFilter === 'pending_review' &&
        !['submitted', 'pending_admin_review', 'email_verified', 'resubmitted'].includes(r.computed.status)
      ) {
        return false;
      }
      if (kpiFilter === 'approved' && r.client.approvalStatus !== 'approved' && !r.computed.isLegacy) return false;
      if (kpiFilter === 'rejected' && r.computed.status !== 'rejected') return false;
      if (kpiFilter === 'corrections' && r.computed.status !== 'corrections_requested') return false;
      if (kpiFilter === 'suspended' && r.computed.status !== 'suspended') return false;
      if (kpiFilter === 'activated' && r.computed.status !== 'activated') return false;
      if (
        kpiFilter === 'awaiting_activation' &&
        !(
          memSettings.activationRequired &&
          ['awaiting_payment', 'pending_verification', 'expired'].includes(r.computed.activationState) &&
          (r.client.approvalStatus === 'approved' || r.computed.isLegacy)
        )
      ) {
        return false;
      }

      if (!q) return true;
      return (
        r.client.displayName?.toLowerCase().includes(q) ||
        r.client.email?.toLowerCase().includes(q) ||
        r.client.uid?.toLowerCase().includes(q) ||
        r.client.contactPhone?.toLowerCase().includes(q) ||
        r.client.handle?.toLowerCase().includes(q) ||
        r.client.country?.toLowerCase().includes(q) ||
        r.refNumber.toLowerCase().includes(q) ||
        (r.referral?.referralCode || r.client.referralCodeUsed || '').toLowerCase().includes(q) ||
        (r.referral?.referrerName || '').toLowerCase().includes(q) ||
        (r.referral?.referrerUid || '').toLowerCase().includes(q)
      );
    });

    return list.sort((a, b) => {
      if (sortBy === 'name') return (a.client.displayName || '').localeCompare(b.client.displayName || '');
      if (sortBy === 'status') return a.computed.label.localeCompare(b.computed.label);
      const tA = a.regDate?.getTime() || 0;
      const tB = b.regDate?.getTime() || 0;
      return sortBy === 'oldest' ? tA - tB : tB - tA;
    });
  }, [rows, kpiFilter, search, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const pagedRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const openActionModal = (type: NonNullable<ActionModalState>['type'], client: UserProfile) => {
    setActionModal({ type, client });
    setActionReason('');
    setSelectedFields([]);
  };

  const handleConfirmAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal || !firebaseUser) return;
    setSubmittingAction(true);
    const actor = { uid: firebaseUser.uid, email: firebaseUser.email || 'admin@taskpay.com' };
    try {
      if (actionModal.type === 'approve') {
        const res = await approveClientRegistration({
          actor,
          client: actionModal.client,
          note: actionReason,
        });
        onToast(
          'success',
          `Registration approved.${res.activationRequired ? ' Client must complete activation payment.' : ' Workplace unlocked.'}${res.referralResult ? ` (${res.referralResult})` : ''}`,
        );
      } else if (actionModal.type === 'reject') {
        await rejectClientRegistration({ actor, client: actionModal.client, reason: actionReason });
        onToast('success', 'Registration rejected and client notified.');
      } else if (actionModal.type === 'corrections') {
        await requestClientCorrections({
          actor,
          client: actionModal.client,
          affectedFields: selectedFields,
          instructions: actionReason,
        });
        onToast('success', 'Correction request sent to client.');
      } else if (actionModal.type === 'suspend') {
        await suspendClientRegistration({ actor, client: actionModal.client, reason: actionReason });
        onToast('success', 'Client registration/account suspended.');
      }
      setActionModal(null);
      if (selectedClient?.uid === actionModal.client.uid) {
        void openDetail(actionModal.client);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setSubmittingAction(false);
    }
  };

  const selectedRow = selectedClient ? rows.find((r) => r.client.uid === selectedClient.uid) : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
            Client Operations · Onboarding Governance
          </p>
          <h1 className="tp-page-title text-[#F8FAFC] mt-1">Client Registration Management</h1>
          <p className="text-xs text-[#94A3B8] mt-1">
            Review submitted client registrations, enforce verification &amp; approval decisions, request corrections, and monitor activation status.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {onOpenActivationSettings && (
            <button
              type="button"
              onClick={onOpenActivationSettings}
              className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-[#00D98B] cursor-pointer"
            >
              <CreditCard className="w-3.5 h-3.5" />
              Activation Settings ({memSettings.activationRequired ? `${memSettings.currency} ${memSettings.monthlyFee}` : 'OFF'})
            </button>
          )}
        </div>
      </div>

      {(loadError || referralLoadError) && (
        <div className="rounded-2xl bg-rose-500/12 border border-rose-500/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-rose-100">Live synchronization warning</p>
              {loadError && <p className="text-rose-200/90 mt-0.5">Registrations: {loadError}</p>}
              {referralLoadError && <p className="text-rose-200/90 mt-0.5">Referrals: {referralLoadError}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setRetryNonce((n) => n + 1)}
            className="glass-btn px-3 py-1.5 text-xs font-semibold text-rose-100 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* 10 KPI Overview Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {kpis.map((k) => {
          const active = kpiFilter === k.id;
          return (
            <button
              key={k.id}
              type="button"
              onClick={() => {
                setKpiFilter(k.id);
                setPage(1);
              }}
              className={`text-left p-4 rounded-2xl border transition-colors cursor-pointer ${
                active
                  ? 'bg-[#00D98B]/12 border-[#00D98B]/40'
                  : 'glass-panel hover:border-white/20'
              }`}
            >
              <p className="text-[11px] font-medium text-[#94A3B8] leading-snug">{k.label}</p>
              <p className={`text-2xl font-bold tabular-nums mt-1.5 ${k.tone}`}>{k.value}</p>
            </button>
          );
        })}
      </div>

      {/* Controls */}
      <div className="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search name, email, UID, phone, username, ref, country..."
            className="tp-input pl-9 py-2 text-xs"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="tp-input py-2 text-xs w-auto"
          >
            <option value="newest" className="bg-[#080F1B]">Sort: Newest First</option>
            <option value="oldest" className="bg-[#080F1B]">Sort: Oldest First</option>
            <option value="name" className="bg-[#080F1B]">Sort: Name (A–Z)</option>
            <option value="status" className="bg-[#080F1B]">Sort: Status</option>
          </select>
          {kpiFilter !== 'all' && (
            <button
              type="button"
              onClick={() => {
                setKpiFilter('all');
                setPage(1);
              }}
              className="glass-btn px-3 py-2 text-xs text-[#CBD5E1] rounded-xl cursor-pointer inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" /> Clear Filter
            </button>
          )}
        </div>
      </div>

      {/* 13-Column Registrations Table */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-xs text-[#94A3B8]">
            <Loader2 className="w-4 h-4 animate-spin text-[#00D98B]" /> Loading client registrations...
          </div>
        ) : pagedRows.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#94A3B8]">
            No registrations match the current search or filter criteria.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left whitespace-nowrap">
              <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-4 py-3">Client Name</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Username</th>
                  <th className="px-4 py-3">Phone</th>
                  <th className="px-4 py-3">Country</th>
                  <th className="px-4 py-3">Reg. Date</th>
                  <th className="px-4 py-3">Reg. Ref</th>
                  <th className="px-4 py-3">Email Status</th>
                  <th className="px-4 py-3">Review Status</th>
                  <th className="px-4 py-3">Activation</th>
                  <th className="px-4 py-3">Referral</th>
                  <th className="px-4 py-3">Overall Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {pagedRows.map((row) => (
                  <tr key={row.client.uid} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[#F8FAFC]">{row.client.displayName || 'Unnamed Client'}</p>
                      <p className="text-[10px] font-mono text-[#64748B] truncate max-w-[160px]" title={`Firebase UID: ${row.client.uid}`}>
                        {row.client.uid}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-[#CBD5E1]">{row.client.email}</td>
                    <td className="px-4 py-3 text-[#00D98B]">{row.client.handle ? `@${row.client.handle}` : '—'}</td>
                    <td className="px-4 py-3 text-[#94A3B8]">{row.client.contactPhone || 'Protected'}</td>
                    <td className="px-4 py-3 text-[#CBD5E1]">{row.client.country || '—'}</td>
                    <td className="px-4 py-3 text-[#94A3B8]">{fmtDate(row.regDate)}</td>
                    <td className="px-4 py-3 font-mono text-[#CBD5E1]">{row.refNumber}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                          row.client.emailVerified
                            ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30'
                            : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                        }`}
                      >
                        {row.client.emailVerified ? 'VERIFIED' : 'PENDING'}
                      </span>
                    </td>
                    <td className="px-4 py-3 capitalize text-[#CBD5E1]">
                      {(row.client.approvalStatus || (row.computed.isLegacy ? 'approved' : 'pending')).replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-3 capitalize text-[#CBD5E1]">
                      {row.computed.activationState.replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-3 font-mono text-[#94A3B8]">
                      {row.referral ? (
                        <div>
                          <p className="text-[#00D98B]">{row.referral.referralCode}</p>
                          <p className="text-[10px] font-sans text-[#CBD5E1]">{row.referral.referrerName}</p>
                          <p className="text-[10px] text-[#64748B] truncate max-w-[130px]" title={`Referrer UID: ${row.referral.referrerUid}`}>
                            {row.referral.referrerUid.slice(0, 10)}…
                          </p>
                        </div>
                      ) : row.client.referralCodeUsed ? (
                        <div>
                          <p className="text-amber-300">{row.client.referralCodeUsed}</p>
                          <p className="text-[10px] font-sans text-[#64748B]">Awaiting attribution</p>
                        </div>
                      ) : (
                        '—'
                      )}
                      {row.client.registrationMethod && (
                        <p className="text-[10px] font-sans text-[#64748B] mt-0.5 capitalize">
                          via {row.client.registrationMethod === 'google' ? 'Google' : row.client.registrationMethod === 'password' ? 'Email & Password' : row.client.registrationMethod}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${row.computed.badgeTone}`}>
                        {row.computed.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openDetail(row.client)}
                          title="Inspect 10-section details"
                          className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#CBD5E1] cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openActionModal('approve', row.client)}
                          title="Approve Registration"
                          className="p-1.5 rounded-lg bg-[#00D98B]/15 hover:bg-[#00D98B]/25 text-[#00D98B] cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openActionModal('corrections', row.client)}
                          title="Request Corrections"
                          className="p-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openActionModal('reject', row.client)}
                          title="Reject Registration"
                          className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="px-5 py-3.5 border-t border-white/[0.08] flex items-center justify-between text-xs text-[#94A3B8]">
          <span>
            Showing {pagedRows.length} of {filteredRows.length} registration(s)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="glass-btn p-1.5 rounded-lg disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span>
              Page {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="glass-btn p-1.5 rounded-lg disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* 10-Section Registration Details Drawer */}
      {selectedClient && selectedRow && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-[#050A12]/75 backdrop-blur-sm"
            onClick={() => setSelectedClient(null)}
          />
          <aside className="relative w-full max-w-2xl h-full bg-[#080F1B] border-l border-white/[0.1] overflow-y-auto p-6 space-y-6">
            <div className="flex items-start justify-between gap-4 sticky top-0 bg-[#080F1B]/95 backdrop-blur-md pb-4 border-b border-white/[0.08] z-10">
              <div>
                <p className="text-[11px] font-mono text-[#00D98B]">{selectedRow.refNumber}</p>
                <h2 className="text-lg font-bold text-[#F8FAFC]">{selectedClient.displayName}</h2>
                <span className={`inline-block mt-1 px-2.5 py-0.5 text-[10px] font-bold rounded border ${selectedRow.computed.badgeTone}`}>
                  {selectedRow.computed.label}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedClient(null)}
                className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Action Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => openActionModal('approve', selectedClient)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#00D98B]/15 hover:bg-[#00D98B]/25 border border-[#00D98B]/30 text-[#00D98B] text-xs font-bold cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Approve
              </button>
              <button
                type="button"
                onClick={() => openActionModal('corrections', selectedClient)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-bold cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" /> Corrections
              </button>
              <button
                type="button"
                onClick={() => openActionModal('reject', selectedClient)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-bold cursor-pointer"
              >
                <XCircle className="w-3.5 h-3.5" /> Reject
              </button>
              <button
                type="button"
                onClick={() => openActionModal('suspend', selectedClient)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-200 text-xs font-bold cursor-pointer"
              >
                <ShieldBan className="w-3.5 h-3.5" /> Suspend
              </button>
            </div>

            {loadingDetail && (
              <div className="flex items-center gap-2 text-xs text-[#94A3B8]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#00D98B]" /> Loading private details &amp; audit trail...
              </div>
            )}

            {/* 1. Personal Information */}
            <DetailSection title="1. Personal Information">
              <DetailGrid
                items={[
                  ['Full Legal Name', selectedClient.displayName],
                  ['Preferred Name', selectedClient.preferredName || '—'],
                  ['Email Address', selectedClient.email],
                  ['Primary Phone (Private)', selectedPrivate?.phone || selectedClient.contactPhone || (isAdmin ? '—' : 'Admin only')],
                  ['Alt. Phone', selectedPrivate?.altPhone || '—'],
                  ['Gender', selectedClient.gender || '—'],
                ]}
              />
            </DetailSection>

            {/* Direct Workplace Link & Sharing */}
            <WorkplaceLinkPanel
              client={selectedClient}
              clientPhone={selectedPrivate?.phone || ''}
              onToast={onToast}
              onOpenFullActivation={
                onOpenActivationForClient
                  ? () => onOpenActivationForClient(selectedClient.uid)
                  : undefined
              }
            />

            {/* 2. Location Information */}
            <DetailSection title="2. Location Information">
              <DetailGrid
                items={[
                  ['Country', selectedClient.country || '—'],
                  ['County / State / Region', selectedClient.county || '—'],
                  ['Town / City', selectedClient.city || '—'],
                  ['Location Type', selectedClient.locationType || '—'],
                  ['Postal Address (Private)', selectedPrivate?.postalAddress || '—'],
                ]}
              />
            </DetailSection>

            {/* 3. Account Details */}
            <DetailSection title="3. Account Details">
              <DetailGrid
                items={[
                  ['Username', selectedClient.handle ? `@${selectedClient.handle}` : '—'],
                  ['Wallet Currency', selectedClient.currency],
                  ['Registration Method', selectedClient.registrationMethod || 'unknown'],
                  ['Registration Reference', selectedRow.refNumber],
                  ['Submitted Date', fmtDateTime(selectedClient.registrationSubmittedAt)],
                  ['UID', selectedClient.uid],
                ]}
              />
            </DetailSection>

            {/* 4. Client Profile */}
            <DetailSection title="4. Client Profile">
              <DetailGrid
                items={
                  selectedClient.accountType === 'business'
                    ? [
                        ['Account Type', 'Business / Organization'],
                        ['Business Name', selectedClient.businessName || '—'],
                        ['Category', selectedClient.businessCategory || '—'],
                        ['Business Phone', selectedPrivate?.businessPhone || '—'],
                        ['Business Email', selectedPrivate?.businessEmail || '—'],
                        ['Location', selectedClient.businessLocation || '—'],
                        ['Website', selectedClient.businessWebsite || '—'],
                        ['Reg. Number', selectedClient.businessRegNumber || '—'],
                      ]
                    : [
                        ['Account Type', 'Individual Client'],
                        ['Occupation', selectedClient.occupation || '—'],
                        ['Preferred Contact', selectedClient.preferredContact || '—'],
                        ['Reason for Joining', selectedClient.joinReason || '—'],
                      ]
                }
              />
            </DetailSection>

            {/* 5. Referral Attribution */}
            <DetailSection title="5. Referral Attribution">
              <DetailGrid
                items={[
                  ['Referral Code Used', selectedRow.referral?.referralCode || selectedClient.referralCodeUsed || 'None'],
                  ['Referred By', selectedRow.referral?.referrerName || '—'],
                  ['Qualification Status', selectedRow.referral?.qualificationStatus || '—'],
                  ['Reward Status', selectedRow.referral?.rewardStatus || '—'],
                  [
                    'Reward Amount',
                    selectedRow.referral
                      ? `${selectedRow.referral.rewardCurrency} ${selectedRow.referral.rewardAmount.toFixed(2)}`
                      : '—',
                  ],
                ]}
              />
            </DetailSection>

            {/* 6. Policy Acceptance */}
            <DetailSection title="6. Policy Acceptance & Confirmations">
              <DetailGrid
                items={[
                  ['Terms Accepted', selectedClient.termsAccepted ? `Yes (${selectedClient.termsVersion || ''})` : 'No'],
                  ['Terms Timestamp', fmtDateTime(selectedClient.termsAcceptedAt)],
                  ['Privacy Accepted', selectedClient.privacyAccepted ? `Yes (${selectedClient.privacyVersion || ''})` : 'No'],
                  ['Privacy Timestamp', fmtDateTime(selectedClient.privacyAcceptedAt)],
                  ['Accuracy Confirmed', selectedClient.accuracyConfirmed ? 'Yes' : 'No'],
                  ['Accuracy Timestamp', fmtDateTime(selectedClient.accuracyConfirmedAt)],
                ]}
              />
            </DetailSection>

            {/* 7. Email Verification */}
            <DetailSection title="7. Email Verification Status">
              <DetailGrid
                items={[
                  ['Verified in Firebase Auth', selectedClient.emailVerified ? 'Yes' : 'No'],
                  ['Verified Timestamp', fmtDateTime(selectedClient.emailVerifiedAt)],
                ]}
              />
            </DetailSection>

            {/* 8. Activation Payment Status */}
            <DetailSection title="8. Monthly Activation Payment Status">
              <DetailGrid
                items={[
                  ['Activation Policy', selectedRow.computed.activationFeeLabel],
                  ['Membership Status', selectedRow.computed.activationState.replace(/_/g, ' ').toUpperCase()],
                  ['Last Payment Ref', selectedRow.membership?.lastPaymentRef || '—'],
                  ['Paid At', fmtDateTime(selectedRow.membership?.paidAtIso)],
                  ['Period Expiry', fmtDate(selectedRow.membership?.periodEndIso)],
                ]}
              />
            </DetailSection>

            {/* 9. Registration History */}
            <DetailSection title="9. Registration Lifecycle History">
              {(selectedClient.registrationHistory || []).length === 0 ? (
                <p className="text-xs text-[#94A3B8]">No registration history entries recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {[...(selectedClient.registrationHistory || [])].reverse().map((h) => (
                    <div key={h.id} className="p-2.5 rounded-lg bg-[#050A12]/60 border border-white/[0.06] text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="font-semibold text-[#F8FAFC]">{h.title}</span>
                        <span className="text-[10px] text-[#64748B]">{fmtDateTime(h.timestampIso)}</span>
                      </div>
                      <p className="text-[#94A3B8] mt-0.5">{h.detail}</p>
                    </div>
                  ))}
                </div>
              )}
            </DetailSection>

            {/* 10. Immutable Administrative Audit Trail */}
            <DetailSection title="10. Immutable Administrative Audit Trail">
              {selectedAudits.length === 0 ? (
                <p className="text-xs text-[#94A3B8]">No administrative audit entries found for this client.</p>
              ) : (
                <div className="space-y-2">
                  {selectedAudits.map((a) => (
                    <div key={a.id} className="p-2.5 rounded-lg bg-[#050A12]/60 border border-white/[0.06] text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="font-semibold text-[#38BDF8]">{a.action}</span>
                        <span className="text-[10px] text-[#64748B]">
                          {fmtDateTime(toDateSafe(a.createdAt))}
                        </span>
                      </div>
                      <p className="text-[#CBD5E1] mt-0.5">{a.summary}</p>
                      <p className="text-[10px] text-[#94A3B8] mt-0.5">
                        Actor: {a.actorEmail}{a.reason ? ` · Reason: ${a.reason}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </DetailSection>
          </aside>
        </div>
      )}

      {/* Action Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-[#050A12]/80 backdrop-blur-sm"
            onClick={() => !submittingAction && setActionModal(null)}
          />
          <form
            onSubmit={(e) => void handleConfirmAction(e)}
            className="relative w-full max-w-lg glass-panel rounded-2xl p-6 space-y-4 border border-white/15"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#F8FAFC]">
                  {actionModal.type === 'approve' && 'Approve Registration'}
                  {actionModal.type === 'reject' && 'Reject Registration'}
                  {actionModal.type === 'corrections' && 'Request Corrections'}
                  {actionModal.type === 'suspend' && 'Suspend Registration / Account'}
                </h3>
                <p className="text-xs text-[#94A3B8] mt-0.5">
                  {actionModal.client.displayName} ({getRegistrationReference(actionModal.client)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {actionModal.type === 'approve' && !actionModal.client.emailVerified && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
                Note: This client has not verified their email address yet. Approving will record approval, but the account lifecycle will remain PENDING_EMAIL and Workplace access will remain locked until email verification is complete.
              </div>
            )}

            {actionModal.type === 'corrections' && (
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#CBD5E1]">
                  Select Affected Fields *
                </label>
                <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-2.5 rounded-xl bg-[#050A12]/70 border border-white/[0.08]">
                  {CORRECTABLE_FIELDS.map((field) => {
                    const checked = selectedFields.includes(field.key);
                    return (
                      <label
                        key={field.key}
                        className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer py-1 px-1.5 rounded hover:bg-white/[0.04]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setSelectedFields((prev) =>
                              e.target.checked
                                ? [...prev, field.key]
                                : prev.filter((k) => k !== field.key),
                            );
                          }}
                          className="accent-[#00D98B]"
                        />
                        <span className="truncate">{field.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#CBD5E1] mb-1.5">
                {actionModal.type === 'approve'
                  ? 'Approval Note (optional)'
                  : actionModal.type === 'corrections'
                    ? 'Correction Instructions *'
                    : actionModal.type === 'reject'
                      ? 'Rejection Reason *'
                      : 'Suspension Reason *'}
              </label>
              <textarea
                rows={3}
                required={actionModal.type !== 'approve'}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder={
                  actionModal.type === 'approve'
                    ? 'Optional internal note...'
                    : actionModal.type === 'corrections'
                      ? 'Clearly explain what the client needs to update before resubmitting...'
                      : 'Provide a clear, traceable reason for the immutable audit log...'
                }
                className="tp-input"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submittingAction}
                onClick={() => setActionModal(null)}
                className="glass-btn px-4 py-2 text-xs font-medium text-[#CBD5E1] rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingAction}
                className={`px-4 py-2 text-xs font-bold rounded-xl cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60 ${
                  actionModal.type === 'approve'
                    ? 'bg-[#00D98B] text-[#050A12]'
                    : actionModal.type === 'corrections'
                      ? 'bg-amber-400 text-[#050A12]'
                      : 'bg-rose-500 text-white'
                }`}
              >
                {submittingAction && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {actionModal.type === 'approve' && 'Confirm Approval'}
                {actionModal.type === 'reject' && 'Confirm Rejection'}
                {actionModal.type === 'corrections' && 'Send Correction Request'}
                {actionModal.type === 'suspend' && 'Confirm Suspension'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function DetailSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.06] space-y-3">
      <h3 className="text-xs font-bold text-[#00D98B] uppercase tracking-wider">{title}</h3>
      {children}
    </div>
  );
}

function DetailGrid({ items }: { items: Array<[string, string]> }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
      {items.map(([label, value]) => (
        <div key={label}>
          <p className="text-[#94A3B8] text-[11px]">{label}</p>
          <p className="text-[#F8FAFC] font-medium mt-0.5 break-words">{value}</p>
        </div>
      ))}
    </div>
  );
}
