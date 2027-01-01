import { useCallback, useEffect, useMemo, useState } from 'react';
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
  Clock,
  Database,
  Loader2,
  MessageSquare,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserCog,
  X,
  XCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  MANUAL_STATUS_BADGES,
  MANUAL_STATUS_LABELS,
  getRegistrationReference,
  normalizeManualAccountStatus,
} from '../../lib/registration';
import {
  assignClientReviewer,
  migrateLegacyClientStatuses,
  performManualActivationAction,
  type ManualReviewAction,
} from '../../lib/activationChecklist';
import { formatDateTime } from '../../lib/format';
import type { UserPrivateProfile, UserProfile } from '../../types';
import type { ManualAccountStatus } from '../../types/registration';

interface ClientActivationManagementProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  initialClientUid?: string | null;
}

type FilterKey = 'all' | 'unassigned' | ManualAccountStatus;

function fmtIsoOrTimestamp(val?: string | { toMillis?: () => number } | null): string {
  if (!val) return '—';
  if (typeof val === 'string') {
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return val;
    return d.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return formatDateTime(val as never);
}

export function ClientActivationManagement({
  onToast,
  initialClientUid,
}: ClientActivationManagementProps) {
  const { firebaseUser, isSuperAdmin, isAdmin, hasPermission } = useAuth();
  const canActivateAny = isSuperAdmin || isAdmin || hasPermission('activate_any_client');

  const [clients, setClients] = useState<UserProfile[]>([]);
  const [staffList, setStaffList] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');

  const [selectedUid, setSelectedUid] = useState<string | null>(initialClientUid || null);
  const [selectedPrivate, setSelectedPrivate] = useState<UserPrivateProfile | null>(null);
  const [assignTargetUid, setAssignTargetUid] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [reasonText, setReasonText] = useState('');
  const [infoItemsText, setInfoItemsText] = useState('Phone confirmation, Identification details');
  const [overrideTarget, setOverrideTarget] = useState<'pending_activation' | 'under_review' | 'information_required' | 'active' | 'rejected'>('active');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [migrating, setMigrating] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const sortClientsNewestFirst = (rows: UserProfile[]) => {
    rows.sort((a, b) => {
      const msA = a.createdAt?.toMillis?.() || new Date(a.registrationSubmittedAt || 0).getTime() || 0;
      const msB = b.createdAt?.toMillis?.() || new Date(b.registrationSubmittedAt || 0).getTime() || 0;
      return msB - msA;
    });
    return rows;
  };

  const loadData = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setLoadError(null);
    try {
      let clientRows: UserProfile[] = [];
      let reviewerRows: UserProfile[] = [];

      if (isAdmin) {
        let usersSnap;
        try {
          usersSnap = await getDocs(query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(500)));
        } catch {
          usersSnap = await getDocs(query(collection(db, 'users'), limit(500)));
        }
        const allUsers = usersSnap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
        clientRows = allUsers.filter((u) => !u.role || u.role === 'client');
        reviewerRows = allUsers
          .filter((u) => ['staff', 'admin', 'super_admin'].includes(u.role) && u.status === 'active')
          .sort((a, b) => (a.displayName || '').localeCompare(b.displayName || ''));
      } else {
        const staffQuery = hasPermission('activate_any_client')
          ? query(collection(db, 'users'), where('role', '==', 'client'), limit(200))
          : query(
              collection(db, 'users'),
              where('role', '==', 'client'),
              where('assignedReviewerUid', '==', firebaseUser.uid),
              limit(200),
            );
        const snap = await getDocs(staffQuery);
        clientRows = snap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
      }

      setClients(sortClientsNewestFirst(clientRows));
      setStaffList(reviewerRows);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load client activations.';
      setLoadError(msg);
      onToast('error', msg);
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, hasPermission, isAdmin, onToast]);

  useEffect(() => {
    if (!firebaseUser) return;
    let active = true;
    let fallbackUnsub: (() => void) | null = null;
    setLoading(true);
    setLoadError(null);

    const handleUsersSnap = (docs: { id: string; data: () => Record<string, unknown> }[]) => {
      if (!active) return;
      const allUsers = docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
      if (isAdmin) {
        const clientRows = allUsers.filter((u) => !u.role || u.role === 'client');
        const reviewerRows = allUsers
          .filter((u) => ['staff', 'admin', 'super_admin'].includes(u.role) && u.status === 'active')
          .sort((a, b) => (a.displayName || '').localeCompare(b.displayName || ''));
        setClients(sortClientsNewestFirst(clientRows));
        setStaffList(reviewerRows);
      } else {
        setClients(sortClientsNewestFirst(allUsers));
      }
      setLoadError(null);
      setLoading(false);
    };

    const primaryQuery = isAdmin
      ? query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(500))
      : hasPermission('activate_any_client')
        ? query(collection(db, 'users'), where('role', '==', 'client'), limit(200))
        : query(
            collection(db, 'users'),
            where('role', '==', 'client'),
            where('assignedReviewerUid', '==', firebaseUser.uid),
            limit(200),
          );

    const unsub = onSnapshot(
      primaryQuery,
      (snap) => handleUsersSnap(snap.docs as { id: string; data: () => Record<string, unknown> }[]),
      (err) => {
        if (!active) return;
        if (isAdmin) {
          // Fall back if createdAt ordering is unavailable on legacy docs/indexes
          fallbackUnsub = onSnapshot(
            query(collection(db, 'users'), limit(500)),
            (snap) => handleUsersSnap(snap.docs as { id: string; data: () => Record<string, unknown> }[]),
            (fbErr) => {
              if (!active) return;
              const msg = fbErr.message || 'Unable to load client activations.';
              setLoadError(msg);
              onToast('error', msg);
              setLoading(false);
            },
          );
          return;
        }
        const msg = err.message || 'Unable to load client activations.';
        setLoadError(msg);
        onToast('error', msg);
        setLoading(false);
      },
    );

    return () => {
      active = false;
      unsub();
      if (fallbackUnsub) fallbackUnsub();
    };
  }, [firebaseUser, hasPermission, isAdmin, onToast, retryNonce]);

  useEffect(() => {
    if (initialClientUid) setSelectedUid(initialClientUid);
  }, [initialClientUid]);

  const selectedClient = useMemo(
    () => clients.find((c) => c.uid === selectedUid) || null,
    [clients, selectedUid],
  );

  useEffect(() => {
    if (!selectedClient) {
      setSelectedPrivate(null);
      return;
    }
    setAssignTargetUid(selectedClient.assignedReviewerUid || '');
    setReviewNote(selectedClient.reviewNotes || '');
    setInternalNote(selectedClient.internalReviewNotes || '');
    setReasonText('');
    let cancelled = false;
    void getDoc(doc(db, 'users', selectedClient.uid, 'private', 'profile'))
      .then((snap) => {
        if (!cancelled) {
          setSelectedPrivate(snap.exists() ? (snap.data() as UserPrivateProfile) : null);
        }
      })
      .catch(() => {
        if (!cancelled) setSelectedPrivate(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedClient]);

  const counts = useMemo(() => {
    const out = {
      all: clients.length,
      unassigned: 0,
      pending_activation: 0,
      under_review: 0,
      information_required: 0,
      active: 0,
      rejected: 0,
      suspended: 0,
    };
    for (const c of clients) {
      const st = normalizeManualAccountStatus(c);
      out[st] += 1;
      if ((st === 'pending_activation' || st === 'under_review' || st === 'information_required') && !c.assignedReviewerUid) {
        out.unassigned += 1;
      }
    }
    return out;
  }, [clients]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clients.filter((c) => {
      const st = normalizeManualAccountStatus(c);
      if (filter === 'unassigned') {
        if (!((st === 'pending_activation' || st === 'under_review' || st === 'information_required') && !c.assignedReviewerUid)) {
          return false;
        }
      } else if (filter !== 'all' && st !== filter) {
        return false;
      }
      if (!q) return true;
      return `${c.displayName || ''} ${c.email || ''} ${c.contactPhone || ''} ${c.registrationReference || ''} ${c.assignedReviewerName || ''} ${c.assignedReviewerEmail || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [clients, filter, search]);

  const handleAssignReviewer = async (markUnderReview: boolean) => {
    if (!selectedClient) return;
    setBusyAction('assign');
    try {
      const res = await assignClientReviewer({
        clientUid: selectedClient.uid,
        reviewerUid: assignTargetUid || null,
        markUnderReview,
      });
      if (!res.ok) {
        onToast('error', res.error || 'Unable to update reviewer assignment.');
        return;
      }
      onToast(
        'success',
        assignTargetUid
          ? `Assigned ${res.assignedReviewerName || 'reviewer'} to ${selectedClient.displayName}.`
          : `Removed assigned reviewer from ${selectedClient.displayName}.`,
      );
      await loadData();
    } finally {
      setBusyAction(null);
    }
  };

  const handleAction = async (action: ManualReviewAction) => {
    if (!selectedClient) return;
    if ((action === 'reject' || action === 'suspend' || action === 'override_decision') && reasonText.trim().length < 4) {
      onToast('error', `Provide a clear ${action === 'override_decision' ? 'override' : action} reason (at least 4 characters).`);
      return;
    }
    if (action === 'request_info' && reviewNote.trim().length < 4) {
      onToast('error', 'Enter clear instructions describing the missing information.');
      return;
    }
    setBusyAction(action);
    try {
      const res = await performManualActivationAction({
        clientUid: selectedClient.uid,
        action,
        note: reviewNote.trim(),
        internalNotes: internalNote.trim(),
        reason: reasonText.trim() || reviewNote.trim(),
        requestedItems:
          action === 'request_info'
            ? infoItemsText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : undefined,
        overrideTargetStatus: action === 'override_decision' ? overrideTarget : undefined,
      });
      if (!res.ok) {
        onToast('error', res.error || `Failed to run ${action}.`);
        return;
      }
      const labelMap: Record<ManualReviewAction, string> = {
        mark_under_review: 'Marked client under review.',
        add_note: 'Review notes saved.',
        request_info: 'Additional information requested from client (status set to Information Required).',
        activate: `${selectedClient.displayName} approved and activated! Their welcome popup and workplace guide are ready on next login.`,
        reject: `${selectedClient.displayName}'s registration has been rejected.`,
        suspend: `${selectedClient.displayName}'s account has been suspended.`,
        reactivate: `${selectedClient.displayName}'s account has been reactivated.`,
        override_decision: `Account decision overridden to ${overrideTarget.replace(/_/g, ' ')}.`,
      };
      onToast(
        'success',
        action === 'activate' && res.alreadyActive
          ? `${selectedClient.displayName} is already approved and active. No duplicate records were created.`
          : labelMap[action],
      );
      setReasonText('');
      await loadData();
    } finally {
      setBusyAction(null);
    }
  };

  const handleMigrate = async () => {
    if (!isSuperAdmin) return;
    setMigrating(true);
    try {
      const res = await migrateLegacyClientStatuses();
      if (!res.ok) {
        onToast('error', res.error || 'Migration failed.');
        return;
      }
      onToast(
        'success',
        `Migration complete: ${res.preservedActive || 0} active preserved, ${res.movedToPending || 0} legacy pending queued, ${res.alreadyCanonical || 0} already updated.`,
      );
      await loadData();
    } finally {
      setMigrating(false);
    }
  };

  const selectedStatus = selectedClient ? normalizeManualAccountStatus(selectedClient) : null;
  const canReviewSelected = Boolean(
    selectedClient &&
      (isSuperAdmin ||
        isAdmin ||
        selectedClient.assignedReviewerUid === firebaseUser?.uid ||
        canActivateAny),
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
            Manual Activation Governance
          </p>
          <h1 className="tp-page-title text-[#F8FAFC] mt-0.5">Client Activation Management</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Review client registrations, assign authorized staff reviewers, and manually activate or reject accounts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isSuperAdmin && (
            <button
              type="button"
              disabled={migrating}
              onClick={() => void handleMigrate()}
              className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#C4B5FD] hover:text-[#F8FAFC] rounded-xl cursor-pointer disabled:opacity-60"
            >
              {migrating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
              Sync Legacy Statuses
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadData()}
            className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {loadError && (
        <div className="rounded-2xl bg-rose-500/12 border border-rose-500/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-rose-100">Unable to sync client activation queue</p>
              <p className="text-rose-200/90 mt-0.5">{loadError}</p>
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

      {/* KPI Filter Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {(
          [
            { key: 'all', label: 'All Clients', tone: 'text-[#F8FAFC]' },
            { key: 'pending_activation', label: 'Pending Activation', tone: 'text-amber-300' },
            { key: 'under_review', label: 'Under Review', tone: 'text-[#38BDF8]' },
            { key: 'information_required', label: 'Info Required', tone: 'text-orange-300' },
            { key: 'unassigned', label: 'Unassigned', tone: 'text-[#C4B5FD]' },
            { key: 'active', label: 'Active', tone: 'text-[#00D98B]' },
            { key: 'rejected', label: 'Rejected', tone: 'text-rose-300' },
            { key: 'suspended', label: 'Suspended', tone: 'text-rose-200' },
          ] as Array<{ key: FilterKey; label: string; tone: string }>
        ).map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={() => setFilter(card.key)}
            className={`glass-card rounded-2xl p-4 text-left transition-colors cursor-pointer border ${
              filter === card.key
                ? 'border-[#00D98B]/50 bg-[#00D98B]/10'
                : 'border-white/[0.06] hover:border-white/20'
            }`}
          >
            <p className="text-[11px] font-medium text-[#94A3B8] truncate">{card.label}</p>
            <p className={`text-2xl font-bold tabular-nums mt-1 ${card.tone}`}>
              {loading ? '—' : counts[card.key]}
            </p>
          </button>
        ))}
      </div>

      {/* Table Card */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="tp-card-title text-[#F8FAFC]">
            {filter === 'all' ? 'All Client Registrations' : filter.replace(/_/g, ' ')} ({filtered.length})
          </h2>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, phone, reviewer..."
              className="tp-input pl-9 py-1.5 text-xs"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-12 text-center text-sm text-[#94A3B8] flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#00D98B]" />
            Loading client registrations...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <UserCheck className="w-8 h-8 text-[#64748B] mx-auto" />
            <p className="text-sm font-medium text-[#CBD5E1]">No matching client accounts found.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left font-semibold text-[#94A3B8]">
                  <th className="py-3 px-5">Client</th>
                  <th className="py-3 px-4">Phone</th>
                  <th className="py-3 px-4">Registered</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Assigned Staff</th>
                  <th className="py-3 px-4">Review Notes</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filtered.map((c) => {
                  const st = normalizeManualAccountStatus(c);
                  return (
                    <tr key={c.uid} className="hover:bg-white/[0.025]">
                      <td className="py-3.5 px-5">
                        <div className="font-semibold text-[#F8FAFC] text-sm">{c.displayName || 'Unnamed Client'}</div>
                        <div className="text-[#94A3B8] truncate max-w-[220px]">{c.email}</div>
                        <div className="text-[10px] font-mono text-[#64748B] mt-0.5">{getRegistrationReference(c)}</div>
                      </td>
                      <td className="py-3.5 px-4 text-[#CBD5E1] whitespace-nowrap">
                        {c.contactPhone || '—'}
                      </td>
                      <td className="py-3.5 px-4 text-[#94A3B8] whitespace-nowrap tabular-nums">
                        {fmtIsoOrTimestamp(c.registrationSubmittedAt || c.createdAt)}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border ${MANUAL_STATUS_BADGES[st]}`}>
                          {MANUAL_STATUS_LABELS[st]}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-[#CBD5E1] whitespace-nowrap">
                        {c.assignedReviewerName ? (
                          <div>
                            <div className="font-medium text-[#F8FAFC]">{c.assignedReviewerName}</div>
                            <div className="text-[10px] text-[#64748B]">{c.assignedReviewerEmail}</div>
                          </div>
                        ) : (
                          <span className="text-[#64748B]">Unassigned</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-[#94A3B8] max-w-[200px] truncate">
                        {c.reviewNotes || c.internalReviewNotes || '—'}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedUid(c.uid)}
                          className="glass-btn px-3 py-1.5 text-xs font-semibold text-[#00D98B] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
                        >
                          Review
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

      {/* Slide-over Detail Drawer */}
      {selectedClient && selectedStatus && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-[#050A12]/75 backdrop-blur-sm"
            onClick={() => setSelectedUid(null)}
          />
          <aside className="relative z-10 w-full max-w-xl bg-[#080F1B] border-l border-white/[0.1] h-full overflow-y-auto p-6 space-y-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
              <div className="min-w-0">
                <p className="text-xs font-mono text-[#64748B]">{getRegistrationReference(selectedClient)}</p>
                <h2 className="text-lg font-bold text-[#F8FAFC] truncate mt-0.5">
                  {selectedClient.displayName}
                </h2>
                <p className="text-xs text-[#94A3B8] truncate">{selectedClient.email}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border ${MANUAL_STATUS_BADGES[selectedStatus]}`}>
                  {MANUAL_STATUS_LABELS[selectedStatus]}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedUid(null)}
                  className="p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Client Profile Summary */}
            <div className="glass-card rounded-xl p-4 space-y-2 text-xs">
              <h3 className="font-bold text-[#F8FAFC] mb-2">Client Profile</h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="text-[#64748B]">Phone Number</span>
                  <p className="text-[#F8FAFC] font-medium flex items-center gap-1 mt-0.5">
                    <Phone className="w-3 h-3 text-[#00D98B]" />
                    {selectedClient.contactPhone || selectedPrivate?.phone || '—'}
                  </p>
                </div>
                <div>
                  <span className="text-[#64748B]">Registration Date</span>
                  <p className="text-[#F8FAFC] font-medium mt-0.5">
                    {fmtIsoOrTimestamp(selectedClient.registrationSubmittedAt || selectedClient.createdAt)}
                  </p>
                </div>
                <div>
                  <span className="text-[#64748B]">Location</span>
                  <p className="text-[#F8FAFC] font-medium mt-0.5">
                    {[selectedClient.city, selectedClient.country].filter(Boolean).join(', ') || '—'}
                  </p>
                </div>
                <div>
                  <span className="text-[#64748B]">Email Verified</span>
                  <p className={`font-medium mt-0.5 ${selectedClient.emailVerified ? 'text-[#00D98B]' : 'text-amber-300'}`}>
                    {selectedClient.emailVerified ? 'Verified' : 'Unverified'}
                  </p>
                </div>
                {selectedClient.activatedAt && (
                  <div className="col-span-2">
                    <span className="text-[#64748B]">Activated</span>
                    <p className="text-[#00D98B] font-medium mt-0.5">
                      {fmtIsoOrTimestamp(selectedClient.activatedAt)} by {selectedClient.activatedByEmail || selectedClient.approvedBy || 'Admin'}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Staff Reviewer Assignment (Super Admin ONLY) */}
            <div className="glass-card rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-[#F8FAFC] flex items-center gap-1.5">
                  <UserCog className="w-4 h-4 text-[#C4B5FD]" />
                  Assigned Staff Reviewer
                </h3>
                {!isSuperAdmin && (
                  <span className="text-[10px] text-[#94A3B8]">Super Admin only</span>
                )}
              </div>
              {isSuperAdmin ? (
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={assignTargetUid}
                    onChange={(e) => setAssignTargetUid(e.target.value)}
                    className="tp-input flex-1 text-xs py-2"
                  >
                    <option value="" className="bg-[#080F1B]">Unassigned</option>
                    {staffList.map((s) => (
                      <option key={s.uid} value={s.uid} className="bg-[#080F1B]">
                        {s.displayName} ({s.role.replace('_', ' ')}) — {s.email}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleAssignReviewer(true)}
                    className="glass-btn px-3.5 py-2 text-xs font-semibold text-[#C4B5FD] hover:text-[#F8FAFC] rounded-xl cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {busyAction === 'assign' ? 'Saving...' : 'Assign'}
                  </button>
                </div>
              ) : (
                <p className="text-xs text-[#CBD5E1]">
                  {selectedClient.assignedReviewerName
                    ? `${selectedClient.assignedReviewerName} (${selectedClient.assignedReviewerEmail})`
                    : 'Not yet assigned to a staff reviewer.'}
                </p>
              )}
            </div>

            {/* Review Notes & Actions */}
            {canReviewSelected && (
              <div className="glass-card rounded-xl p-4 space-y-4">
                <h3 className="text-xs font-bold text-[#F8FAFC] flex items-center gap-1.5">
                  <MessageSquare className="w-4 h-4 text-[#38BDF8]" />
                  Review Notes &amp; Activation Actions
                </h3>

                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] text-[#94A3B8] mb-1">
                      Review Note (visible on activation / info request)
                    </label>
                    <textarea
                      rows={2}
                      value={reviewNote}
                      onChange={(e) => setReviewNote(e.target.value)}
                      placeholder="Add notes or instructions for the client..."
                      className="tp-input text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#94A3B8] mb-1">
                      Internal Reviewer Note (staff &amp; admins only)
                    </label>
                    <textarea
                      rows={2}
                      value={internalNote}
                      onChange={(e) => setInternalNote(e.target.value)}
                      placeholder="Internal verification checks or comments..."
                      className="tp-input text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#94A3B8] mb-1">
                      Missing Info Items (comma separated, for Request Info)
                    </label>
                    <input
                      type="text"
                      value={infoItemsText}
                      onChange={(e) => setInfoItemsText(e.target.value)}
                      className="tp-input text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#94A3B8] mb-1">
                      Reason (required for Reject, Suspend, or Override)
                    </label>
                    <input
                      type="text"
                      value={reasonText}
                      onChange={(e) => setReasonText(e.target.value)}
                      placeholder="Enter clear reason..."
                      className="tp-input text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  {selectedStatus !== 'suspended' && (
                    <>
                      {(isSuperAdmin || (selectedStatus !== 'active' && selectedStatus !== 'rejected')) && (
                        <>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleAction('activate')}
                            className="cta-emerald-glow col-span-2 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold tracking-wide disabled:opacity-50 cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            {busyAction === 'activate' ? 'Approving & Activating...' : 'APPROVE & ACTIVATE CLIENT'}
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleAction('mark_under_review')}
                            className="glass-btn inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#38BDF8] rounded-xl disabled:opacity-50 cursor-pointer"
                          >
                            <Clock className="w-3.5 h-3.5" />
                            Mark Under Review
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleAction('add_note')}
                        className="glass-btn inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#CBD5E1] rounded-xl disabled:opacity-50 cursor-pointer"
                      >
                        Save Notes
                      </button>
                      {(isSuperAdmin || (selectedStatus !== 'active' && selectedStatus !== 'rejected')) && (
                        <>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleAction('request_info')}
                            className="glass-btn inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-300 rounded-xl disabled:opacity-50 cursor-pointer"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Request Info
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleAction('reject')}
                            className="glass-btn inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-rose-300 rounded-xl disabled:opacity-50 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>

                {/* Super Admin Governance Controls */}
                {isSuperAdmin && (
                  <div className="pt-4 mt-4 border-t border-white/[0.08] space-y-3">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#C4B5FD] flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Super Admin Exclusive Controls
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {selectedStatus === 'suspended' ? (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleAction('reactivate')}
                          className="cta-emerald-glow flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold disabled:opacity-50 cursor-pointer"
                        >
                          <ShieldCheck className="w-4 h-4" />
                          Reactivate Suspended Account
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleAction('suspend')}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-200 hover:bg-rose-500/30 text-xs font-bold disabled:opacity-50 cursor-pointer"
                        >
                          <ShieldAlert className="w-4 h-4" />
                          Suspend Account
                        </button>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <select
                        value={overrideTarget}
                        onChange={(e) => setOverrideTarget(e.target.value as typeof overrideTarget)}
                        className="tp-input flex-1 text-xs py-1.5"
                      >
                        <option value="pending_activation" className="bg-[#080F1B]">Pending Activation</option>
                        <option value="under_review" className="bg-[#080F1B]">Under Review</option>
                        <option value="information_required" className="bg-[#080F1B]">Information Required</option>
                        <option value="active" className="bg-[#080F1B]">Active</option>
                        <option value="rejected" className="bg-[#080F1B]">Rejected</option>
                      </select>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleAction('override_decision')}
                        className="glass-btn px-3 py-1.5 text-xs font-semibold text-[#C4B5FD] rounded-xl disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        Override
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Activation History */}
            <div className="glass-card rounded-xl p-4 space-y-3">
              <h3 className="text-xs font-bold text-[#F8FAFC]">Activation &amp; Review History</h3>
              {(!selectedClient.registrationHistory || selectedClient.registrationHistory.length === 0) ? (
                <p className="text-xs text-[#64748B]">No activation history recorded yet.</p>
              ) : (
                <div className="divide-y divide-white/[0.06] max-h-64 overflow-y-auto">
                  {[...selectedClient.registrationHistory].reverse().map((h) => (
                    <div key={h.id} className="py-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#F8FAFC]">{h.title}</span>
                        <span className="text-[10px] text-[#64748B] shrink-0">{fmtIsoOrTimestamp(h.timestampIso)}</span>
                      </div>
                      <p className="text-[#94A3B8] mt-0.5">{h.detail}</p>
                      <p className="text-[10px] text-[#64748B] mt-0.5">By {h.actorEmail}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
