import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  Mail,
  MessageCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { authedFetch } from '../../lib/apiAuth';
import { toDateSafe } from '../../lib/format';
import { DEFAULT_MEMBERSHIP_SETTINGS } from '../../lib/membership';
import {
  ACCOUNT_LIFECYCLE_LABELS,
  getRegistrationReference,
  isActiveLifecycleStatus,
  rejectClientRegistration,
  requestClientCorrections,
  suspendClientRegistration,
  CORRECTABLE_FIELDS,
} from '../../lib/registration';
import {
  activateClientViaBackend,
  evaluateActivationChecklist,
  generateClientWorkplaceLink,
  initiateClientPasswordRecovery,
  loadClientActivationBundle,
  logWorkplaceLinkShare,
  normalizePhoneForWhatsApp,
  recordAdminActivationException,
  repairEligibleProfileIssues,
  revokeClientWorkplaceLink,
  triggerVerificationRecoveryNotice,
  type ActivationEvaluationResult,
  type WorkplaceAccessLinkRecord,
} from '../../lib/activationChecklist';
import type { AuditLogItem, UserPrivateProfile, UserProfile } from '../../types';
import type { ClientMembershipRecord, MembershipSettings } from '../../types/membershipReferral';

interface ClientActivationManagementProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  initialClientUid?: string | null;
}

type FilterMode =
  | 'all'
  | 'ready'
  | 'active'
  | 'pending_email'
  | 'pending_review'
  | 'issues'
  | 'blocked';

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

function lifecycleBadge(status: string): string {
  switch (status) {
    case 'ACTIVE_VERIFIED':
    case 'ACTIVE':
      return 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30';
    case 'ACTIVE_REVIEW_PENDING':
    case 'ACTIVATION_READY':
    case 'APPROVED':
      return 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30';
    case 'PENDING_EMAIL':
    case 'PENDING_EMAIL_VERIFICATION':
    case 'CORRECTION_REQUIRED':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'REJECTED':
    case 'SUSPENDED':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    default:
      return 'bg-white/10 text-[#CBD5E1] border-white/15';
  }
}

export function ClientActivationManagement({
  onToast,
  initialClientUid,
}: ClientActivationManagementProps) {
  const { firebaseUser } = useAuth();
  const [clients, setClients] = useState<UserProfile[]>([]);
  const [memberships, setMemberships] = useState<Record<string, ClientMembershipRecord>>({});
  const [memSettings, setMemSettings] = useState<MembershipSettings>({ ...DEFAULT_MEMBERSHIP_SETTINGS });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');

  // Selected client detail drawer state
  const [selectedUid, setSelectedUid] = useState<string | null>(initialClientUid || null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailPrivate, setDetailPrivate] = useState<UserPrivateProfile | null>(null);
  const [detailPolicyDocs, setDetailPolicyDocs] = useState<{
    termsExists: boolean;
    privacyExists: boolean;
    termsVersion?: string;
    privacyVersion?: string;
    termsAt?: string;
    privacyAt?: string;
  }>({ termsExists: false, privacyExists: false });
  const [detailRestriction, setDetailRestriction] = useState<{ active: boolean; reason?: string }>({
    active: false,
  });
  const [detailEval, setDetailEval] = useState<ActivationEvaluationResult | null>(null);
  const [detailAudits, setDetailAudits] = useState<AuditLogItem[]>([]);
  const [detailLinks, setDetailLinks] = useState<WorkplaceAccessLinkRecord[]>([]);

  // Action states
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [expiryHours, setExpiryHours] = useState<number>(168);
  const [generatedLink, setGeneratedLink] = useState<{
    link: WorkplaceAccessLinkRecord;
    url: string;
    mailtoUrl: string;
    whatsappUrl: string | null;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Reason / exception / modal inputs
  const [adminNote, setAdminNote] = useState('');
  const [repairReason, setRepairReason] = useState('');
  const [exceptionKey, setExceptionKey] = useState('detailed_profile');
  const [exceptionReason, setExceptionReason] = useState('');
  const [revokeTarget, setRevokeTarget] = useState<WorkplaceAccessLinkRecord | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [govModal, setGovModal] = useState<null | 'corrections' | 'reject' | 'suspend'>(null);
  const [govReason, setGovReason] = useState('');
  const [govFields, setGovFields] = useState<string[]>([]);

  const actor = useMemo(
    () => ({ uid: firebaseUser?.uid || '', email: firebaseUser?.email || 'admin' }),
    [firebaseUser?.uid, firebaseUser?.email],
  );

  useEffect(() => {
    setLoading(true);
    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), where('role', '==', 'client'), limit(300)),
      (snap) => {
        setClients(snap.docs.map((d) => d.data() as UserProfile));
        setLoading(false);
      },
      (err) => {
        onToast('error', `Unable to load clients: ${err.message}`);
        setLoading(false);
      },
    );
    const unsubMem = onSnapshot(
      query(collection(db, 'clientMemberships'), limit(300)),
      (snap) => {
        const map: Record<string, ClientMembershipRecord> = {};
        snap.docs.forEach((d) => {
          map[d.id] = d.data() as ClientMembershipRecord;
        });
        setMemberships(map);
      },
      () => undefined,
    );
    const unsubSettings = onSnapshot(
      doc(db, 'membershipSettings', 'default'),
      (snap) => {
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
      unsubUsers();
      unsubMem();
      unsubSettings();
    };
  }, [onToast]);

  const selectedClient = useMemo(
    () => clients.find((c) => c.uid === selectedUid) || null,
    [clients, selectedUid],
  );

  const inspectClient = useCallback(
    async (clientUid: string, runBackendEval = true) => {
      setSelectedUid(clientUid);
      setLoadingDetail(true);
      setActionNotice(null);
      setGeneratedLink(null);
      setCopiedLink(false);
      try {
        const [bundle, audSnap] = await Promise.all([
          loadClientActivationBundle(clientUid),
          getDocs(query(collection(db, 'auditLogs'), where('targetId', '==', clientUid), limit(60))).catch(
            () => null,
          ),
        ]);
        setDetailPrivate(bundle.privateProfile);
        setDetailPolicyDocs(bundle.policyDocs);
        setDetailRestriction({
          active: bundle.hasActiveFullRestriction,
          reason: bundle.restrictionReason,
        });
        setDetailLinks(bundle.links);
        if (audSnap) {
          setDetailAudits(
            audSnap.docs
              .map((d) => d.data() as AuditLogItem)
              .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)),
          );
        } else {
          setDetailAudits([]);
        }

        let backendVerified = false;
        if (runBackendEval) {
          try {
            const resp = await authedFetch('/api/activation/evaluate', {
              method: 'POST',
              body: JSON.stringify({ clientUid }),
            });
            backendVerified = resp.ok;
          } catch {
            backendVerified = false;
          }
        }

        const evalResult = evaluateActivationChecklist({
          docId: clientUid,
          profile: bundle.profile,
          privateProfile: bundle.privateProfile,
          policyDocs: bundle.policyDocs,
          membership: bundle.membership,
          membershipSettings: bundle.membershipSettings,
          hasActiveFullRestriction: bundle.hasActiveFullRestriction,
          restrictionReason: bundle.restrictionReason,
          backendVerified,
        });
        setDetailEval(evalResult);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to inspect client activation record.';
        setActionNotice({ type: 'error', text: msg });
        onToast('error', msg);
      } finally {
        setLoadingDetail(false);
      }
    },
    [onToast],
  );

  useEffect(() => {
    if (initialClientUid) {
      void inspectClient(initialClientUid, true);
    }
  }, [initialClientUid, inspectClient]);

  const rows = useMemo(() => {
    return clients.map((client) => {
      const evalRes = evaluateActivationChecklist({
        docId: client.uid,
        profile: client,
        privateProfile: null, // Full private profile loaded live inside the drawer
        policyDocs: {
          termsExists: Boolean(client.termsAccepted),
          privacyExists: Boolean(client.privacyAccepted),
          termsVersion: client.termsVersion,
          privacyVersion: client.privacyVersion,
          termsAt: client.termsAcceptedAt,
          privacyAt: client.privacyAcceptedAt,
        },
        membership: memberships[client.uid] || null,
        membershipSettings: memSettings,
        hasActiveFullRestriction: false,
      });
      return {
        client,
        evalRes,
        refNumber: getRegistrationReference(client),
        regDate: client.registrationSubmittedAt
          ? new Date(client.registrationSubmittedAt)
          : toDateSafe(client.createdAt),
      };
    });
  }, [clients, memberships, memSettings]);

  const kpis = useMemo(() => {
    const count = (fn: (r: (typeof rows)[number]) => boolean) => rows.filter(fn).length;
    return [
      { id: 'all' as FilterMode, label: 'Total Clients', value: rows.length, tone: 'text-[#F8FAFC]' },
      {
        id: 'ready' as FilterMode,
        label: 'Activation Ready',
        value: count((r) => r.evalRes.lifecycleStatus === 'ACTIVATION_READY' || (r.evalRes.eligibleForActivation && !isActiveLifecycleStatus(r.evalRes.lifecycleStatus))),
        tone: 'text-[#38BDF8]',
      },
      {
        id: 'active' as FilterMode,
        label: 'Active Verified',
        value: count((r) => r.evalRes.lifecycleStatus === 'ACTIVE_VERIFIED'),
        tone: 'text-[#00D98B]',
      },
      {
        id: 'pending_email' as FilterMode,
        label: 'Pending Email',
        value: count((r) => r.evalRes.lifecycleStatus === 'PENDING_EMAIL'),
        tone: 'text-amber-300',
      },
      {
        id: 'pending_review' as FilterMode,
        label: 'Active · Review Pending',
        value: count((r) => r.evalRes.lifecycleStatus === 'ACTIVE_REVIEW_PENDING'),
        tone: 'text-[#38BDF8]',
      },
      {
        id: 'issues' as FilterMode,
        label: 'Corrections / Issues',
        value: count((r) => r.evalRes.lifecycleStatus === 'CORRECTION_REQUIRED' || r.evalRes.failedChecks.includes('policies_accepted')),
        tone: 'text-amber-300',
      },
      {
        id: 'blocked' as FilterMode,
        label: 'Suspended / Blocked',
        value: count((r) => r.evalRes.lifecycleStatus === 'SUSPENDED'),
        tone: 'text-rose-300',
      },
    ];
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter((r) => {
        if (filterMode === 'ready') return r.evalRes.lifecycleStatus === 'ACTIVATION_READY' || (r.evalRes.eligibleForActivation && !isActiveLifecycleStatus(r.evalRes.lifecycleStatus));
        if (filterMode === 'active') return r.evalRes.lifecycleStatus === 'ACTIVE_VERIFIED';
        if (filterMode === 'pending_email') return r.evalRes.lifecycleStatus === 'PENDING_EMAIL';
        if (filterMode === 'pending_review') return r.evalRes.lifecycleStatus === 'ACTIVE_REVIEW_PENDING';
        if (filterMode === 'issues') return r.evalRes.lifecycleStatus === 'CORRECTION_REQUIRED' || r.evalRes.failedChecks.includes('policies_accepted');
        if (filterMode === 'blocked') return r.evalRes.lifecycleStatus === 'SUSPENDED';
        return true;
      })
      .filter((r) => {
        if (!q) return true;
        return (
          (r.client.displayName || '').toLowerCase().includes(q) ||
          (r.client.email || '').toLowerCase().includes(q) ||
          (r.client.handle || '').toLowerCase().includes(q) ||
          r.client.uid.toLowerCase().includes(q) ||
          r.refNumber.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.regDate?.getTime() || 0) - (a.regDate?.getTime() || 0));
  }, [rows, filterMode, search]);

  const handleActivate = async () => {
    if (!selectedClient) return;
    setBusyAction('activate');
    setActionNotice(null);
    try {
      const res = await activateClientViaBackend({
        actor,
        client: selectedClient,
        note: adminNote,
      });
      if (!res.activated) {
        setActionNotice({ type: 'error', text: res.message });
        onToast('error', res.message);
      } else {
        setActionNotice({ type: 'success', text: res.message });
        onToast('success', res.message);
        setAdminNote('');
      }
      await inspectClient(selectedClient.uid, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Activation request failed.';
      setActionNotice({ type: 'error', text: msg });
      onToast('error', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRepair = async () => {
    if (!selectedClient) return;
    setBusyAction('repair');
    setActionNotice(null);
    try {
      const res = await repairEligibleProfileIssues({
        actor,
        client: selectedClient,
        privateProfile: detailPrivate,
        policyDocs: detailPolicyDocs,
        reason: repairReason || 'Administrator metadata consistency repair',
      });
      const msg =
        res.repaired.length > 0
          ? `Repaired: ${res.repaired.join(', ')}.`
          : 'No eligible missing metadata required repair.';
      setActionNotice({ type: 'success', text: msg });
      onToast('success', msg);
      setRepairReason('');
      await inspectClient(selectedClient.uid, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Repair failed.';
      setActionNotice({ type: 'error', text: msg });
      onToast('error', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerificationRecovery = async () => {
    if (!selectedClient) return;
    setBusyAction('verify_recovery');
    setActionNotice(null);
    try {
      const res = await triggerVerificationRecoveryNotice({ actor, client: selectedClient });
      setActionNotice({ type: 'success', text: res.message });
      onToast('success', 'Verification recovery logged.');
      await inspectClient(selectedClient.uid, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to trigger verification recovery.';
      setActionNotice({ type: 'error', text: msg });
      onToast('error', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handlePasswordRecovery = async () => {
    if (!selectedClient) return;
    setBusyAction('password_recovery');
    setActionNotice(null);
    try {
      await initiateClientPasswordRecovery({ actor, client: selectedClient });
      const msg = `Password reset email sent to ${selectedClient.email} via Firebase Authentication.`;
      setActionNotice({ type: 'success', text: msg });
      onToast('success', msg);
      await inspectClient(selectedClient.uid, false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to send password reset email.';
      setActionNotice({ type: 'error', text: msg });
      onToast('error', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRecordException = async () => {
    if (!selectedClient) return;
    setBusyAction('exception');
    setActionNotice(null);
    try {
      await recordAdminActivationException({
        actor,
        client: selectedClient,
        requirementKey: exceptionKey,
        reason: exceptionReason,
      });
      setActionNotice({ type: 'success', text: `Exception recorded and audited for ${exceptionKey}.` });
      onToast('success', 'Authorised exception recorded.');
      setExceptionReason('');
      await inspectClient(selectedClient.uid, false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to record exception.';
      setActionNotice({ type: 'error', text: msg });
      onToast('error', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateLink = async () => {
    if (!selectedClient) return;
    setBusyAction('generate_link');
    setActionNotice(null);
    setCopiedLink(false);
    try {
      const res = await generateClientWorkplaceLink({
        actor,
        client: selectedClient,
        expiresInHours: expiryHours,
        clientPhone: detailPrivate?.phone || '',
      });
      setGeneratedLink(res);
      setActionNotice({
        type: 'success',
        text: `Secure workplace link generated (expires ${fmtDateTime(res.link.expiresAtIso)}).`,
      });
      onToast('success', 'Direct workplace link generated.');
      const bundle = await loadClientActivationBundle(selectedClient.uid);
      setDetailLinks(bundle.links);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate workplace link.';
      setActionNotice({ type: 'error', text: msg });
      onToast('error', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyLink = async () => {
    if (!generatedLink) return;
    try {
      await navigator.clipboard.writeText(generatedLink.url);
      setCopiedLink(true);
      onToast('success', 'Workplace link copied to clipboard.');
      setActionNotice({ type: 'success', text: 'Link copied to clipboard successfully.' });
      void logWorkplaceLinkShare({ actor, link: generatedLink.link, channel: 'copy' });
      window.setTimeout(() => setCopiedLink(false), 3000);
    } catch {
      onToast('error', 'Clipboard access denied. Copy the link text manually.');
    }
  };

  const handleRevokeConfirm = async () => {
    if (!revokeTarget) return;
    setBusyAction('revoke_link');
    try {
      await revokeClientWorkplaceLink({ actor, link: revokeTarget, reason: revokeReason });
      onToast('success', 'Workplace link revoked.');
      setRevokeTarget(null);
      setRevokeReason('');
      if (generatedLink?.link.id === revokeTarget.id) setGeneratedLink(null);
      if (selectedClient) {
        const bundle = await loadClientActivationBundle(selectedClient.uid);
        setDetailLinks(bundle.links);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to revoke link.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleGovSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClient || !govModal) return;
    setBusyAction('gov');
    try {
      if (govModal === 'corrections') {
        await requestClientCorrections({
          actor,
          client: selectedClient,
          affectedFields: govFields,
          instructions: govReason,
        });
        onToast('success', 'Correction request sent to client.');
      } else if (govModal === 'reject') {
        await rejectClientRegistration({ actor, client: selectedClient, reason: govReason });
        onToast('success', 'Application rejected with recorded reason.');
      } else if (govModal === 'suspend') {
        await suspendClientRegistration({ actor, client: selectedClient, reason: govReason });
        onToast('success', 'Account suspended.');
      }
      setGovModal(null);
      setGovReason('');
      setGovFields([]);
      await inspectClient(selectedClient.uid, true);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Governance action failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const waReady = Boolean(generatedLink?.whatsappUrl || normalizePhoneForWhatsApp(detailPrivate?.phone).length >= 8);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
            Client Operations
          </p>
          <h1 className="tp-page-title text-[#F8FAFC] mt-1">
            Client Activation &amp; Workplace Access Management
          </h1>
          <p className="text-xs text-[#94A3B8] mt-1">
            5-point essential activation checklist, backend-verified activation &amp; post-activation verification, recovery tools, and signed revocable workplace links.
          </p>
        </div>
      </div>

      {/* KPI Filter Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        {kpis.map((k) => {
          const active = filterMode === k.id;
          return (
            <button
              key={k.id}
              type="button"
              onClick={() => setFilterMode(k.id)}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                active
                  ? 'bg-[#00D98B]/12 border-[#00D98B]/40'
                  : 'glass-panel border-white/[0.06] hover:border-white/15'
              }`}
            >
              <p className={`text-xl font-bold tabular-nums ${k.tone}`}>{k.value}</p>
              <p className="text-[11px] text-[#94A3B8] mt-0.5 leading-tight">{k.label}</p>
            </button>
          );
        })}
      </div>

      {/* Search */}
      <div className="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, email, @username, UID, or reference..."
            className="tp-input pl-9"
          />
        </div>
        <span className="text-xs text-[#94A3B8] shrink-0">
          {filteredRows.length} client{filteredRows.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Client Table */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-xs text-[#94A3B8]">
            <Loader2 className="w-4 h-4 animate-spin text-[#00D98B]" />
            Loading live client activation records...
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#94A3B8]">
            No client records match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-white/[0.02] border-b border-white/[0.08] text-[#94A3B8]">
                <tr>
                  <th className="py-3 px-4 font-semibold">Client</th>
                  <th className="py-3 px-4 font-semibold">Reference</th>
                  <th className="py-3 px-4 font-semibold">Lifecycle Status</th>
                  <th className="py-3 px-4 font-semibold">Checklist Score</th>
                  <th className="py-3 px-4 font-semibold">Email Verified</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {filteredRows.map(({ client, evalRes, refNumber }) => {
                  const ratioTone =
                    isActiveLifecycleStatus(evalRes.lifecycleStatus)
                      ? 'text-[#00D98B]'
                      : evalRes.eligibleForActivation
                        ? 'text-[#38BDF8]'
                        : 'text-amber-300';
                  return (
                    <tr key={client.uid} className="hover:bg-white/[0.02] transition-colors">
                      <td className="py-3 px-4">
                        <p className="font-semibold text-[#F8FAFC]">{client.displayName || 'Unnamed Client'}</p>
                        <p className="text-[11px] text-[#94A3B8]">{client.email || '—'}</p>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-[#CBD5E1]">{refNumber}</td>
                      <td className="py-3 px-4">
                        <span className={`inline-block px-2 py-0.5 text-[11px] font-bold rounded-lg border ${lifecycleBadge(evalRes.lifecycleStatus)}`}>
                          {ACCOUNT_LIFECYCLE_LABELS[evalRes.lifecycleStatus]}
                        </span>
                      </td>
                      <td className={`py-3 px-4 font-bold tabular-nums ${ratioTone}`}>
                        {evalRes.passedCount}/{evalRes.totalCount}
                      </td>
                      <td className="py-3 px-4">
                        {client.emailVerified ? (
                          <span className="text-[#00D98B] font-semibold">Verified</span>
                        ) : (
                          <span className="text-amber-300 font-semibold">Pending</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void inspectClient(client.uid, true)}
                          className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-[#F8FAFC] rounded-xl cursor-pointer"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 text-[#00D98B]" />
                          Inspect &amp; Manage
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Individual Client Activation Drawer */}
      {selectedClient && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-[#050A12]/80 backdrop-blur-sm"
            onClick={() => setSelectedUid(null)}
          />
          <aside className="relative w-full max-w-3xl h-full bg-[#070D17] border-l border-white/10 overflow-y-auto p-6 space-y-6">
            <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold text-[#F8FAFC]">{selectedClient.displayName}</h2>
                  {detailEval && (
                    <span className={`px-2.5 py-0.5 text-[11px] font-bold rounded-lg border ${lifecycleBadge(detailEval.lifecycleStatus)}`}>
                      {ACCOUNT_LIFECYCLE_LABELS[detailEval.lifecycleStatus]}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#94A3B8] mt-1">
                  {selectedClient.email} · {detailPrivate?.phone || 'Phone not loaded'} · Ref {getRegistrationReference(selectedClient)}
                </p>
                <p className="text-[11px] text-[#64748B] font-mono mt-0.5">UID: {selectedClient.uid}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUid(null)}
                className="p-2 text-[#94A3B8] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {actionNotice && (
              <div
                className={`p-3.5 rounded-xl border text-xs ${
                  actionNotice.type === 'success'
                    ? 'bg-[#00D98B]/10 border-[#00D98B]/30 text-[#00D98B]'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                }`}
              >
                {actionNotice.text}
              </div>
            )}

            {/* 1. Automatic 14-Point Activation Checklist */}
            <div className="glass-panel rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-[#F8FAFC]">
                    1. Essential 5-Point Activation Checklist
                  </h3>
                  <p className="text-[11px] text-[#94A3B8] mt-0.5">
                    {detailEval
                      ? `${detailEval.passedCount} of ${detailEval.totalCount} essential requirements satisfied · Evaluated ${fmtDateTime(detailEval.evaluatedAtIso)}`
                      : 'Evaluating live Firestore records...'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loadingDetail}
                  onClick={() => void inspectClient(selectedClient.uid, true)}
                  className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#CBD5E1] rounded-xl cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingDetail ? 'animate-spin' : ''}`} />
                  Recheck Eligibility
                </button>
              </div>

              {loadingDetail || !detailEval ? (
                <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#94A3B8]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#00D98B]" />
                  Checking live Firestore &amp; backend eligibility...
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {detailEval.essentialChecks.map((c) => (
                      <div
                        key={c.key}
                        className={`p-3 rounded-xl border text-xs ${
                          c.passed
                            ? 'bg-[#00D98B]/[0.05] border-[#00D98B]/20'
                            : 'bg-rose-500/[0.06] border-rose-500/25'
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          {c.passed ? (
                            <CheckCircle2 className="w-4 h-4 text-[#00D98B] shrink-0 mt-0.5" />
                          ) : (
                            <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <p className="font-semibold text-[#F8FAFC] leading-snug">{c.label}</p>
                            <p className="text-[11px] text-[#94A3B8] mt-0.5 leading-relaxed">{c.detail}</p>
                            {c.timestampIso && (
                              <p className="text-[10px] text-[#64748B] mt-0.5">{fmtDateTime(c.timestampIso)}</p>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="pt-3 border-t border-white/[0.06] space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
                      Post-Activation Review Items (Non-Blocking)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {detailEval.postActivationChecks.map((c) => (
                        <div
                          key={c.key}
                          className={`p-2.5 rounded-xl border text-xs ${
                            c.passed
                              ? 'bg-[#00D98B]/[0.04] border-[#00D98B]/15'
                              : 'bg-white/[0.02] border-white/[0.08]'
                          }`}
                        >
                          <div className="flex items-start gap-2">
                            {c.passed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#00D98B] shrink-0 mt-0.5" />
                            ) : (
                              <Clock className="w-3.5 h-3.5 text-amber-300 shrink-0 mt-0.5" />
                            )}
                            <div className="min-w-0">
                              <p className="font-medium text-[#CBD5E1] leading-snug">{c.label}</p>
                              <p className="text-[11px] text-[#94A3B8] mt-0.5 leading-relaxed">{c.detail}</p>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {detailRestriction.active && (
                <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-500/35 text-xs text-rose-200 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>Active Compliance Restriction: {detailRestriction.reason}</span>
                </div>
              )}
            </div>

            {/* 2. Final Backend-Verified Account Activation */}
            <div className="glass-panel rounded-2xl p-5 space-y-3 border border-[#00D98B]/20">
              <h3 className="text-sm font-bold text-[#F8FAFC]">2. Final Account Activation &amp; Governance</h3>
              <p className="text-xs text-[#94A3B8]">
                Activation runs a server-side validation across the 5 essential requirements. Post-activation review items do not block basic workplace access; marking verified here promotes the client to ACTIVE_VERIFIED.
              </p>
              <input
                type="text"
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
                placeholder="Optional approval / activation note for audit trail..."
                className="tp-input"
              />
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={busyAction !== null || detailEval?.lifecycleStatus === 'ACTIVE_VERIFIED'}
                  onClick={() => void handleActivate()}
                  className="cta-emerald-glow inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  {busyAction === 'activate' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                  {detailEval?.lifecycleStatus === 'ACTIVE_VERIFIED' ? 'Account ACTIVE_VERIFIED' : 'Verify & Mark ACTIVE_VERIFIED'}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => {
                    setGovModal('corrections');
                    setGovReason('');
                    setGovFields([]);
                  }}
                  className="glass-btn px-3.5 py-2 rounded-xl text-xs font-semibold text-amber-300 border-amber-500/30 cursor-pointer"
                >
                  Request Corrections
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => {
                    setGovModal('reject');
                    setGovReason('');
                  }}
                  className="glass-btn px-3.5 py-2 rounded-xl text-xs font-semibold text-rose-300 border-rose-500/30 cursor-pointer"
                >
                  Reject
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => {
                    setGovModal('suspend');
                    setGovReason('');
                  }}
                  className="glass-btn px-3.5 py-2 rounded-xl text-xs font-semibold text-rose-300 border-rose-500/30 cursor-pointer"
                >
                  Suspend
                </button>
              </div>
            </div>

            {/* 3. Direct Client Workplace Link & External Share Options */}
            <div className="glass-panel rounded-2xl p-5 space-y-4 border border-[#38BDF8]/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#F8FAFC] flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-[#38BDF8]" />
                    3. Direct Client Workplace Link
                  </h3>
                  <p className="text-[11px] text-[#94A3B8] mt-0.5">
                    Signed, expiring, revocable link to <span className="font-mono text-[#CBD5E1]">/client</span>. Enforces login, email verification, and active status (ACTIVE_REVIEW_PENDING or ACTIVE_VERIFIED).
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={expiryHours}
                  onChange={(e) => setExpiryHours(Number(e.target.value))}
                  className="tp-input w-auto"
                >
                  <option value={24} className="bg-[#080F1B]">Expires in 24 hours</option>
                  <option value={168} className="bg-[#080F1B]">Expires in 7 days</option>
                  <option value={336} className="bg-[#080F1B]">Expires in 14 days</option>
                  <option value={720} className="bg-[#080F1B]">Expires in 30 days</option>
                </select>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleGenerateLink()}
                  className="cta-emerald-glow inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#38BDF8] text-[#050A12] text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  {busyAction === 'generate_link' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                  {generatedLink ? 'Regenerate Workplace Link' : 'Generate Workplace Link'}
                </button>
              </div>

              {generatedLink && (
                <div className="p-4 rounded-xl bg-[#050A12]/80 border border-[#38BDF8]/30 space-y-3">
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold text-[#38BDF8]">
                      Link ID: <span className="font-mono">{generatedLink.link.id}</span> · Expires {fmtDateTime(generatedLink.link.expiresAtIso)}
                    </p>
                    <input
                      type="text"
                      readOnly
                      value={generatedLink.url}
                      className="tp-input font-mono text-[11px]"
                    />
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyLink()}
                      className="glass-btn inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#F8FAFC] cursor-pointer"
                    >
                      {copiedLink ? <Check className="w-3.5 h-3.5 text-[#00D98B]" /> : <ClipboardCopy className="w-3.5 h-3.5 text-[#00D98B]" />}
                      {copiedLink ? 'Copied' : 'Copy Link'}
                    </button>
                    <a
                      href={generatedLink.mailtoUrl}
                      onClick={() => {
                        void logWorkplaceLinkShare({ actor, link: generatedLink.link, channel: 'email' });
                        onToast('success', `Email composer opened for ${selectedClient.email}.`);
                      }}
                      className="glass-btn inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#F8FAFC]"
                    >
                      <Mail className="w-3.5 h-3.5 text-[#38BDF8]" />
                      Send via Email
                    </a>
                    {generatedLink.whatsappUrl ? (
                      <a
                        href={generatedLink.whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          void logWorkplaceLinkShare({ actor, link: generatedLink.link, channel: 'whatsapp' });
                          onToast('success', `WhatsApp share opened for ${detailPrivate?.phone}.`);
                        }}
                        className="glass-btn inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#00D98B]"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        WhatsApp
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled
                        title="No valid phone number on file for WhatsApp"
                        className="glass-btn inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#64748B] opacity-60 cursor-not-allowed"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        No Phone
                      </button>
                    )}
                    <a
                      href={generatedLink.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        void logWorkplaceLinkShare({ actor, link: generatedLink.link, channel: 'open' });
                      }}
                      className="glass-btn inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#CBD5E1]"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open Workplace
                    </a>
                  </div>
                  {!waReady && (
                    <p className="text-[11px] text-amber-300">
                      WhatsApp sharing requires a valid phone number in the client&apos;s private profile.
                    </p>
                  )}
                </div>
              )}

              {/* Existing Links History */}
              <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  Issued Access Links ({detailLinks.length})
                </p>
                {detailLinks.length === 0 ? (
                  <p className="text-xs text-[#64748B]">No direct workplace links issued for this client yet.</p>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {detailLinks.map((lnk) => {
                      const isExpired = lnk.status === 'active' && Date.now() > new Date(lnk.expiresAtIso).getTime();
                      const displayStatus = lnk.status === 'revoked' ? 'revoked' : isExpired ? 'expired' : 'active';
                      return (
                        <div key={lnk.id} className="p-2.5 rounded-xl bg-[#050A12]/60 border border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="min-w-0">
                            <span className="font-mono text-[#F8FAFC] font-semibold">{lnk.id}</span>
                            <span className={`ml-2 px-1.5 py-0.5 rounded font-bold uppercase text-[10px] ${
                              displayStatus === 'active'
                                ? 'bg-[#00D98B]/15 text-[#00D98B]'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}>
                              {displayStatus}
                            </span>
                            <p className="text-[#94A3B8] mt-0.5">
                              Expires {fmtDateTime(lnk.expiresAtIso)} · Opens: {lnk.openCount || 0}
                              {lnk.lastSharedChannel ? ` · Last shared: ${lnk.lastSharedChannel}` : ''}
                            </p>
                          </div>
                          {displayStatus === 'active' && (
                            <button
                              type="button"
                              onClick={() => {
                                setRevokeTarget(lnk);
                                setRevokeReason('');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-200 font-semibold cursor-pointer"
                            >
                              Revoke
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* 4. Recovery & Eligible Metadata Repair */}
            <div className="glass-panel rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-[#F8FAFC] flex items-center gap-2">
                <Wrench className="w-4 h-4 text-amber-300" />
                4. Client Account Recovery &amp; Repair Tools
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleVerificationRecovery()}
                  className="glass-btn inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-[#F8FAFC] cursor-pointer"
                >
                  {busyAction === 'verify_recovery' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5 text-[#38BDF8]" />}
                  Resend Verification Prompt
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handlePasswordRecovery()}
                  className="glass-btn inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-[#F8FAFC] cursor-pointer"
                >
                  {busyAction === 'password_recovery' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5 text-amber-300" />}
                  Send Password Reset Email
                </button>
              </div>

              <div className="pt-3 border-t border-white/[0.06] space-y-2">
                <p className="text-xs font-semibold text-[#CBD5E1]">Repair Eligible Profile Metadata</p>
                <p className="text-[11px] text-[#94A3B8]">
                  Safely initializes missing private profile stubs, registration references, or timestamps for already-accepted policies. Never fakes email verification or deletes accounts.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={repairReason}
                    onChange={(e) => setRepairReason(e.target.value)}
                    placeholder="Reason for metadata repair..."
                    className="tp-input flex-1"
                  />
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleRepair()}
                    className="glass-btn px-4 py-2 rounded-xl text-xs font-semibold text-[#00D98B] shrink-0 cursor-pointer"
                  >
                    Repair Profile
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-white/[0.06] space-y-2">
                <p className="text-xs font-semibold text-[#CBD5E1]">Record Authorised Policy Exception</p>
                <p className="text-[11px] text-[#94A3B8]">
                  Business-policy items only (Firebase auth, email verification, profile existence, and UID integrity cannot be overridden).
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={exceptionKey}
                    onChange={(e) => setExceptionKey(e.target.value)}
                    className="tp-input"
                  >
                    <option value="detailed_profile" className="bg-[#080F1B]">Detailed profile</option>
                    <option value="phone_verification" className="bg-[#080F1B]">Phone verification</option>
                    <option value="supporting_documents" className="bg-[#080F1B]">Supporting documents</option>
                  </select>
                  <input
                    type="text"
                    value={exceptionReason}
                    onChange={(e) => setExceptionReason(e.target.value)}
                    placeholder="Exception justification (8+ chars)..."
                    className="tp-input sm:col-span-2"
                  />
                </div>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleRecordException()}
                  className="glass-btn px-4 py-2 rounded-xl text-xs font-semibold text-amber-300 cursor-pointer"
                >
                  Log Exception to Audit Trail
                </button>
              </div>
            </div>

            {/* 5. Complete Activation & Audit History */}
            <div className="glass-panel rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#F8FAFC] flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#94A3B8]" />
                5. Activation &amp; Audit History
              </h3>
              {(selectedClient.registrationHistory || []).length === 0 && detailAudits.length === 0 ? (
                <p className="text-xs text-[#64748B]">No activation or audit history entries recorded yet.</p>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {detailAudits.map((a) => (
                    <div key={a.id} className="p-2.5 rounded-xl bg-[#050A12]/60 border border-white/[0.06] text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="font-semibold text-[#38BDF8]">{a.action}</span>
                        <span className="text-[10px] text-[#64748B]">{fmtDateTime(toDateSafe(a.createdAt))}</span>
                      </div>
                      <p className="text-[#CBD5E1] mt-0.5">{a.summary}</p>
                      <p className="text-[10px] text-[#94A3B8] mt-0.5">
                        Actor: {a.actorEmail}{a.reason ? ` · Reason: ${a.reason}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Revoke Link Modal */}
      {revokeTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-[#050A12]/80 backdrop-blur-sm" onClick={() => setRevokeTarget(null)} />
          <div className="relative w-full max-w-md glass-panel rounded-2xl p-6 space-y-4 border border-rose-500/30">
            <h3 className="text-base font-bold text-[#F8FAFC]">Revoke Workplace Link</h3>
            <p className="text-xs text-[#94A3B8]">
              Revoking <span className="font-mono text-[#F8FAFC]">{revokeTarget.id}</span> immediately blocks further access through this link.
            </p>
            <textarea
              rows={3}
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="Reason for revoking this link..."
              className="tp-input"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRevokeTarget(null)} className="glass-btn px-4 py-2 text-xs rounded-xl cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === 'revoke_link'}
                onClick={() => void handleRevokeConfirm()}
                className="px-4 py-2 text-xs font-bold rounded-xl bg-rose-500 text-white cursor-pointer"
              >
                Confirm Revoke
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Governance Modal (Corrections / Reject / Suspend) */}
      {govModal && selectedClient && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-[#050A12]/80 backdrop-blur-sm" onClick={() => setGovModal(null)} />
          <form onSubmit={(e) => void handleGovSubmit(e)} className="relative w-full max-w-lg glass-panel rounded-2xl p-6 space-y-4 border border-white/15">
            <div className="flex items-start justify-between">
              <h3 className="text-base font-bold text-[#F8FAFC]">
                {govModal === 'corrections' ? 'Request Corrections' : govModal === 'reject' ? 'Reject Application' : 'Suspend Account'}
              </h3>
              <button type="button" onClick={() => setGovModal(null)} className="p-1 text-[#94A3B8] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {govModal === 'corrections' && (
              <div className="max-h-40 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-2.5 rounded-xl bg-[#050A12]/70 border border-white/[0.08]">
                {CORRECTABLE_FIELDS.map((field) => (
                  <label key={field.key} className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={govFields.includes(field.key)}
                      onChange={(e) =>
                        setGovFields((prev) =>
                          e.target.checked ? [...prev, field.key] : prev.filter((k) => k !== field.key),
                        )
                      }
                      className="accent-[#00D98B]"
                    />
                    <span className="truncate">{field.label}</span>
                  </label>
                ))}
              </div>
            )}
            <textarea
              rows={3}
              required
              value={govReason}
              onChange={(e) => setGovReason(e.target.value)}
              placeholder={govModal === 'corrections' ? 'Explain required corrections...' : 'Provide clear reason for audit trail...'}
              className="tp-input"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setGovModal(null)} className="glass-btn px-4 py-2 text-xs rounded-xl cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={busyAction === 'gov'} className="px-4 py-2 text-xs font-bold rounded-xl bg-[#00D98B] text-[#050A12] cursor-pointer">
                Confirm
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Subtle info footer */}
      <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06] text-[11px] text-[#94A3B8] flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
        <span>
          Firebase Email Verification, Authentication, and UID integrity are verified strictly through real Firebase data and cannot be falsely marked complete. All actions are recorded in the immutable audit log.
        </span>
      </div>
    </div>
  );
}
