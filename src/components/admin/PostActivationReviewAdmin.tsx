import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  evaluateActivationChecklist,
  loadClientActivationBundle,
  performAdminPostActivationTransition,
  type ActivationEvaluationResult,
} from '../../lib/activationChecklist';
import {
  ACCOUNT_LIFECYCLE_LABELS,
  getRegistrationReference,
} from '../../lib/registration';
import type { UserPrivateProfile, UserProfile } from '../../types';
import type { CanonicalAccountLifecycleStatus } from '../../types/registration';

interface PostActivationReviewAdminProps {
  onToast: (type: 'success' | 'error', text: string) => void;
}

type StatusFilter = 'all' | CanonicalAccountLifecycleStatus;

const MISSING_INFO_OPTIONS = [
  'Phone number',
  'Country / city / location details',
  'Occupation / business details',
  'Supporting verification documents',
  'Payout bank or mobile money details',
];

function badgeTone(status: string): string {
  switch (status) {
    case 'ACTIVE_VERIFIED':
      return 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30';
    case 'ACTIVE_REVIEW_PENDING':
      return 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30';
    case 'ACTIVATION_READY':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'PENDING_EMAIL':
    case 'CORRECTION_REQUIRED':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'SUSPENDED':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    default:
      return 'bg-white/10 text-[#CBD5E1] border-white/15';
  }
}

function fmtDate(raw?: unknown): string {
  if (!raw) return '—';
  let d: Date | null = null;
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) d = new Date(parsed);
  } else if (typeof raw === 'object' && raw !== null && 'toDate' in raw) {
    const fn = (raw as { toDate?: () => Date }).toDate;
    if (typeof fn === 'function') d = fn.call(raw);
  }
  if (!d) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function PostActivationReviewAdmin({ onToast }: PostActivationReviewAdminProps) {
  const { firebaseUser } = useAuth();
  const [clients, setClients] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('ACTIVE_REVIEW_PENDING');

  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailProfile, setDetailProfile] = useState<UserProfile | null>(null);
  const [detailPrivate, setDetailPrivate] = useState<UserPrivateProfile | null>(null);
  const [detailEval, setDetailEval] = useState<ActivationEvaluationResult | null>(null);
  const [detailPolicyDocs, setDetailPolicyDocs] = useState<{
    termsExists: boolean;
    privacyExists: boolean;
    termsVersion?: string;
    privacyVersion?: string;
    termsAt?: string;
    privacyAt?: string;
  }>({ termsExists: false, privacyExists: false });

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [selectedInfoItems, setSelectedInfoItems] = useState<string[]>([]);
  const [docsStatus, setDocsStatus] = useState<'not_required' | 'pending' | 'submitted' | 'verified' | 'rejected'>('not_required');

  const loadClients = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'users'), where('role', '==', 'client'), limit(200)),
      );
      setClients(snap.docs.map((d) => d.data() as UserProfile));
    } catch {
      onToast('error', 'Unable to load client accounts for post-activation review.');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadClients();
  }, [loadClients]);

  const inspectClient = useCallback(async (uid: string) => {
    setSelectedUid(uid);
    setDetailLoading(true);
    setNote('');
    setSelectedInfoItems([]);
    try {
      const bundle = await loadClientActivationBundle(uid);
      setDetailProfile(bundle.profile);
      setDetailPrivate(bundle.privateProfile);
      setDetailPolicyDocs(bundle.policyDocs);
      setDocsStatus(bundle.profile?.supportingDocsStatus || 'not_required');
      const evaluated = evaluateActivationChecklist({
        docId: uid,
        profile: bundle.profile,
        privateProfile: bundle.privateProfile,
        policyDocs: bundle.policyDocs,
        membership: bundle.membership,
        membershipSettings: bundle.membershipSettings,
        hasActiveFullRestriction: bundle.hasActiveFullRestriction,
        restrictionReason: bundle.restrictionReason,
      });
      setDetailEval(evaluated);
    } catch {
      onToast('error', 'Unable to inspect client details.');
    } finally {
      setDetailLoading(false);
    }
  }, [onToast]);

  const rows = useMemo(() => {
    return clients.map((client) => {
      const evaluated = evaluateActivationChecklist({
        docId: client.uid,
        profile: client,
        privateProfile: null,
        policyDocs: {
          termsExists: Boolean(client.termsAccepted),
          privacyExists: Boolean(client.privacyAccepted),
          termsVersion: client.termsVersion,
          privacyVersion: client.privacyVersion,
          termsAt: client.termsAcceptedAt,
          privacyAt: client.privacyAcceptedAt,
        },
        membership: null,
        membershipSettings: null,
        hasActiveFullRestriction: false,
      });

      const outstandingItems: string[] = [];
      if (!(client.country && client.city && client.handle)) outstandingItems.push('Profile details');
      if (!(client.phoneVerified || client.phoneVerificationStatus === 'verified')) outstandingItems.push('Phone verification');
      if (client.supportingDocsStatus && !['not_required', 'verified'].includes(client.supportingDocsStatus)) {
        outstandingItems.push('Supporting docs');
      }
      if (evaluated.lifecycleStatus === 'ACTIVE_REVIEW_PENDING') outstandingItems.push('Admin review');
      if (client.missingInfoRequest?.requestedItems?.length) outstandingItems.push('Info requested');

      return {
        client,
        evaluated,
        ref: getRegistrationReference(client),
        outstandingItems,
        activatedAt: client.activatedAt || client.workplaceAccessGrantedAt || '',
      };
    });
  }, [clients]);

  const counts = useMemo(() => {
    const c = (st: CanonicalAccountLifecycleStatus) =>
      rows.filter((r) => r.evaluated.lifecycleStatus === st).length;
    return {
      all: rows.length,
      ACTIVE_REVIEW_PENDING: c('ACTIVE_REVIEW_PENDING'),
      ACTIVE_VERIFIED: c('ACTIVE_VERIFIED'),
      ACTIVATION_READY: c('ACTIVATION_READY'),
      PENDING_EMAIL: c('PENDING_EMAIL'),
      CORRECTION_REQUIRED: c('CORRECTION_REQUIRED'),
      SUSPENDED: c('SUSPENDED'),
    };
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter((r) => filter === 'all' || r.evaluated.lifecycleStatus === filter)
      .filter((r) => {
        if (!q) return true;
        return (
          (r.client.displayName || '').toLowerCase().includes(q) ||
          (r.client.email || '').toLowerCase().includes(q) ||
          r.client.uid.toLowerCase().includes(q) ||
          r.ref.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.activatedAt || b.client.registrationSubmittedAt || '').localeCompare(a.activatedAt || a.client.registrationSubmittedAt || ''));
  }, [rows, filter, search]);

  const runAction = async (
    action:
      | 'verify_review'
      | 'request_info'
      | 'verify_phone'
      | 'reject_phone'
      | 'update_docs'
      | 'request_corrections'
      | 'suspend'
      | 'reinstate'
      | 'recover_legacy',
  ) => {
    if (!firebaseUser || !detailProfile) return;
    setBusyAction(action);
    try {
      const res = await performAdminPostActivationTransition({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'admin' },
        client: detailProfile,
        action,
        note,
        requestedItems: action === 'request_info' ? selectedInfoItems : undefined,
        docsStatus: action === 'update_docs' ? docsStatus : undefined,
      });
      onToast('success', res.message);
      await loadClients();
      await inspectClient(detailProfile.uid);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to complete action.');
    } finally {
      setBusyAction(null);
    }
  };

  const kpiCards: Array<{ key: StatusFilter; label: string; value: number; tone: string }> = [
    { key: 'ACTIVE_REVIEW_PENDING', label: 'Review Pending', value: counts.ACTIVE_REVIEW_PENDING, tone: 'text-[#38BDF8]' },
    { key: 'ACTIVE_VERIFIED', label: 'Verified Active', value: counts.ACTIVE_VERIFIED, tone: 'text-[#00D98B]' },
    { key: 'ACTIVATION_READY', label: 'Activation Ready', value: counts.ACTIVATION_READY, tone: 'text-emerald-300' },
    { key: 'PENDING_EMAIL', label: 'Pending Email', value: counts.PENDING_EMAIL, tone: 'text-amber-300' },
    { key: 'CORRECTION_REQUIRED', label: 'Corrections Req.', value: counts.CORRECTION_REQUIRED, tone: 'text-amber-300' },
    { key: 'SUSPENDED', label: 'Suspended', value: counts.SUSPENDED, tone: 'text-rose-300' },
    { key: 'all', label: 'All Clients', value: counts.all, tone: 'text-[#F8FAFC]' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Post-Activation Client Review</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Review newly activated accounts after they enter the workplace. Administrator review never blocks normal activation.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadClients()}
          disabled={loading}
          className="glass-btn inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold text-[#F8FAFC] cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Queue
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {kpiCards.map((k) => (
          <button
            key={k.key}
            type="button"
            onClick={() => setFilter(k.key)}
            className={`glass-card rounded-2xl p-3.5 text-left transition cursor-pointer border ${
              filter === k.key ? 'border-[#00D98B]/50 bg-[#00D98B]/[0.06]' : 'border-white/[0.06] hover:border-white/15'
            }`}
          >
            <p className="text-[11px] font-medium text-[#94A3B8] truncate">{k.label}</p>
            <p className={`text-2xl font-bold tabular-nums mt-1 ${k.tone}`}>{k.value}</p>
          </button>
        ))}
      </div>

      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, reference, or UID..."
              className="tp-input pl-9"
            />
          </div>
          <span className="text-xs text-[#94A3B8] tabular-nums">
            Showing {filtered.length} of {rows.length} clients
          </span>
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-sm text-[#94A3B8]">
            <Loader2 className="w-4 h-4 animate-spin text-[#00D98B]" />
            Loading client review queue...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-[#CBD5E1]">No clients match this status filter.</p>
            {filter !== 'all' && (
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="text-xs text-[#00D98B] hover:underline cursor-pointer"
              >
                View all client accounts
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                  <th className="py-3 px-5">Client</th>
                  <th className="py-3 px-4">Account Status</th>
                  <th className="py-3 px-4">Essential Checks</th>
                  <th className="py-3 px-4">Outstanding Review Items</th>
                  <th className="py-3 px-4">Activated</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filtered.map((row) => (
                  <tr key={row.client.uid} className="hover:bg-white/[0.025]">
                    <td className="py-3.5 px-5">
                      <p className="font-semibold text-[#F8FAFC]">{row.client.displayName || 'Unnamed Client'}</p>
                      <p className="text-xs text-[#94A3B8]">{row.client.email || '—'}</p>
                      <p className="text-[10px] font-mono text-[#64748B] mt-0.5">{row.ref}</p>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className={`inline-flex px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${badgeTone(row.evaluated.lifecycleStatus)}`}>
                        {ACCOUNT_LIFECYCLE_LABELS[row.evaluated.lifecycleStatus] || row.evaluated.lifecycleStatus}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className={`text-xs font-semibold tabular-nums ${row.evaluated.passedCount === 5 ? 'text-[#00D98B]' : 'text-amber-300'}`}>
                        {row.evaluated.passedCount} / 5 passed
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      {row.outstandingItems.length === 0 ? (
                        <span className="text-xs text-[#00D98B]">None outstanding</span>
                      ) : (
                        <span className="text-xs text-[#CBD5E1]">{row.outstandingItems.join(', ')}</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#94A3B8] tabular-nums whitespace-nowrap">
                      {fmtDate(row.activatedAt)}
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => void inspectClient(row.client.uid)}
                        className="glass-btn px-3 py-1.5 rounded-lg text-xs font-semibold text-[#00D98B] cursor-pointer"
                      >
                        Inspect &amp; Review
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Review Drawer */}
      {selectedUid && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="fixed inset-0 bg-[#050A12]/80 backdrop-blur-sm" onClick={() => setSelectedUid(null)} />
          <aside className="relative z-10 w-full max-w-2xl bg-[#070E1A] border-l border-white/10 h-full overflow-y-auto p-6 space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
              <div>
                <h2 className="text-lg font-bold text-[#F8FAFC]">
                  {detailProfile?.displayName || 'Client Review'}
                </h2>
                <p className="text-xs text-[#94A3B8] mt-0.5">
                  {detailProfile?.email || '—'} · UID <span className="font-mono text-[#CBD5E1]">{selectedUid}</span>
                </p>
                {detailEval && (
                  <span className={`inline-flex mt-2 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${badgeTone(detailEval.lifecycleStatus)}`}>
                    {ACCOUNT_LIFECYCLE_LABELS[detailEval.lifecycleStatus] || detailEval.lifecycleStatus}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedUid(null)}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-[#94A3B8] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {detailLoading || !detailEval || !detailProfile ? (
              <div className="py-12 flex items-center justify-center gap-2 text-sm text-[#94A3B8]">
                <Loader2 className="w-4 h-4 animate-spin text-[#00D98B]" />
                Loading live client profile, private details, and policy records...
              </div>
            ) : (
              <>
                {/* 1. Five Essential Activation Checks */}
                <div className="glass-card rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-[#F8FAFC] flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#00D98B]" />
                      5 Essential Activation Checks
                    </h3>
                    <span className="text-xs font-semibold tabular-nums text-[#00D98B]">
                      {detailEval.passedCount} / 5 passed
                    </span>
                  </div>
                  <div className="space-y-2">
                    {detailEval.essentialChecks.map((chk) => (
                      <div key={chk.key} className="p-3 rounded-xl bg-[#050A12]/60 border border-white/[0.06] flex items-start gap-2.5 text-xs">
                        {chk.passed ? (
                          <CheckCircle2 className="w-4 h-4 text-[#00D98B] shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <p className="font-semibold text-[#F8FAFC]">{chk.label}</p>
                          <p className="text-[#94A3B8] mt-0.5">{chk.detail}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 2. Client Profile & Immutable Policy Records */}
                <div className="glass-card rounded-2xl p-5 space-y-3">
                  <h3 className="text-sm font-bold text-[#F8FAFC] flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-[#38BDF8]" />
                    Client Identity &amp; Records
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-[#050A12]/60 border border-white/[0.06]">
                      <p className="text-[#64748B]">Full Name / Handle</p>
                      <p className="text-[#F8FAFC] font-medium mt-0.5">
                        {detailProfile.displayName || '—'} {detailProfile.handle ? `(@${detailProfile.handle})` : ''}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-[#050A12]/60 border border-white/[0.06]">
                      <p className="text-[#64748B]">Location</p>
                      <p className="text-[#F8FAFC] font-medium mt-0.5">
                        {[detailProfile.city, detailProfile.county, detailProfile.country].filter(Boolean).join(', ') || 'Not provided yet'}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-[#050A12]/60 border border-white/[0.06]">
                      <p className="text-[#64748B]">Private Phone</p>
                      <p className="text-[#F8FAFC] font-medium mt-0.5">
                        {detailPrivate?.phone || 'Not provided yet (optional for basic access)'}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-[#050A12]/60 border border-white/[0.06]">
                      <p className="text-[#64748B]">Activated At</p>
                      <p className="text-[#F8FAFC] font-medium mt-0.5">
                        {fmtDate(detailProfile.activatedAt || detailProfile.workplaceAccessGrantedAt)}
                      </p>
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#050A12]/60 border border-white/[0.06] text-xs flex flex-wrap gap-x-6 gap-y-1">
                    <span className="text-[#94A3B8]">
                      Terms Doc:{' '}
                      <strong className={detailPolicyDocs.termsExists || detailProfile.termsAccepted ? 'text-[#00D98B]' : 'text-amber-300'}>
                        {detailPolicyDocs.termsExists ? `Verified (${detailPolicyDocs.termsVersion || detailProfile.termsVersion || 'v2.1'})` : detailProfile.termsAccepted ? 'Recorded on profile' : 'Missing'}
                      </strong>
                    </span>
                    <span className="text-[#94A3B8]">
                      Privacy Doc:{' '}
                      <strong className={detailPolicyDocs.privacyExists || detailProfile.privacyAccepted ? 'text-[#00D98B]' : 'text-amber-300'}>
                        {detailPolicyDocs.privacyExists ? `Verified (${detailPolicyDocs.privacyVersion || detailProfile.privacyVersion || 'v2.1'})` : detailProfile.privacyAccepted ? 'Recorded on profile' : 'Missing'}
                      </strong>
                    </span>
                  </div>
                </div>

                {/* 3. Post-Activation Review Items */}
                <div className="glass-card rounded-2xl p-5 space-y-3">
                  <h3 className="text-sm font-bold text-[#F8FAFC] flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[#C4B5FD]" />
                    Post-Activation Review Items (Non-Blocking)
                  </h3>
                  <div className="space-y-2">
                    {detailEval.postActivationChecks.map((chk) => (
                      <div key={chk.key} className="p-3 rounded-xl bg-[#050A12]/60 border border-white/[0.06] flex items-start gap-2.5 text-xs">
                        {chk.passed ? (
                          <CheckCircle2 className="w-4 h-4 text-[#00D98B] shrink-0 mt-0.5" />
                        ) : (
                          <Clock className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
                        )}
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-[#F8FAFC]">{chk.label}</p>
                          <p className="text-[#94A3B8] mt-0.5">{chk.detail}</p>
                        </div>
                        {chk.status && (
                          <span className="text-[10px] uppercase tracking-wider text-[#94A3B8] shrink-0">
                            {chk.status.replace(/_/g, ' ')}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* 4. Administrator Review Actions */}
                <div className="glass-card rounded-2xl p-5 space-y-4">
                  <h3 className="text-sm font-bold text-[#F8FAFC]">Administrator Review Actions</h3>
                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                      Review Note / Instructions (recorded in history &amp; audit trail)
                    </label>
                    <textarea
                      rows={3}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Add optional verification note, missing info details, correction instructions, or suspension reason..."
                      className="tp-input"
                    />
                  </div>

                  {/* Primary completion / phone / recovery actions */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runAction('verify_review')}
                      className="cta-emerald-glow inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      {busyAction === 'verify_review' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BadgeCheck className="w-3.5 h-3.5" />}
                      Mark Review Completed (ACTIVE_VERIFIED)
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runAction('recover_legacy')}
                      className="glass-btn inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-[#38BDF8] cursor-pointer disabled:opacity-50"
                    >
                      {busyAction === 'recover_legacy' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wrench className="w-3.5 h-3.5" />}
                      Safe Recovery Check (Non-Destructive)
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runAction('verify_phone')}
                      className="glass-btn inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold text-[#00D98B] cursor-pointer disabled:opacity-50"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      Verify Phone Number
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runAction('reject_phone')}
                      className="glass-btn inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold text-amber-300 cursor-pointer disabled:opacity-50"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      Reject Phone Number
                    </button>
                  </div>

                  {/* Supporting documents status */}
                  <div className="pt-3 border-t border-white/[0.06] flex flex-col sm:flex-row gap-2">
                    <select
                      value={docsStatus}
                      onChange={(e) => setDocsStatus(e.target.value as typeof docsStatus)}
                      className="tp-input flex-1"
                    >
                      <option value="not_required" className="bg-[#080F1B]">Docs: Not Required</option>
                      <option value="pending" className="bg-[#080F1B]">Docs: Pending</option>
                      <option value="submitted" className="bg-[#080F1B]">Docs: Submitted</option>
                      <option value="verified" className="bg-[#080F1B]">Docs: Verified</option>
                      <option value="rejected" className="bg-[#080F1B]">Docs: Rejected</option>
                    </select>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runAction('update_docs')}
                      className="glass-btn px-4 py-2 rounded-xl text-xs font-semibold text-[#F8FAFC] shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      Update Docs Status
                    </button>
                  </div>

                  {/* Request missing info */}
                  <div className="pt-3 border-t border-white/[0.06] space-y-2">
                    <p className="text-xs font-semibold text-[#CBD5E1]">Request Missing Information (keeps basic access open)</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {MISSING_INFO_OPTIONS.map((item) => (
                        <label key={item} className="flex items-center gap-2 text-xs text-[#94A3B8] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedInfoItems.includes(item)}
                            onChange={(e) =>
                              setSelectedInfoItems((prev) =>
                                e.target.checked ? [...prev, item] : prev.filter((x) => x !== item),
                              )
                            }
                            className="accent-[#00D98B]"
                          />
                          <span>{item}</span>
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runAction('request_info')}
                      className="glass-btn px-4 py-2 rounded-xl text-xs font-semibold text-[#38BDF8] cursor-pointer disabled:opacity-50"
                    >
                      Send Missing Information Request
                    </button>
                  </div>

                  {/* Corrections / Restrict / Reinstate */}
                  <div className="pt-3 border-t border-white/[0.06] flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runAction('request_corrections')}
                      className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-amber-300 cursor-pointer disabled:opacity-50"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Request Corrections
                    </button>
                    {detailEval.lifecycleStatus === 'SUSPENDED' ? (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void runAction('reinstate')}
                        className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-[#00D98B] cursor-pointer disabled:opacity-50"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Reinstate Account
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void runAction('suspend')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs font-semibold text-rose-300 hover:bg-rose-500/25 cursor-pointer disabled:opacity-50"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        Restrict / Suspend Account
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
