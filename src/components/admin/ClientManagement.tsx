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
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowUpDown,
  Bell,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  Download,
  Filter,
  MailCheck,
  Printer,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldBan,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  downloadCsv,
  formatTimestamp,
  formatUsd,
  getClientCode,
  toDateSafe,
} from '../../lib/format';
import { DEFAULT_PLATFORM_SETTINGS, loadPlatformSettings } from '../../lib/settings';
import {
  bulkUpdateClients,
  inferApprovalStatus,
  inferMembershipStatus,
} from '../../lib/clientOps';
import type {
  AccountStatus,
  ClientApprovalStatus,
  PlatformSettings,
  UserPrivateProfile,
  UserProfile,
} from '../../types';
import { StatusLabel } from '../StatusLabel';
import { ClientProfileView } from './ClientProfileView';

interface ClientManagementProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  onOpenSettings?: () => void;
}

type DateRangeKey = 'all' | 'today' | 'week' | 'month' | 'year' | 'custom';
type SortKey = 'newest' | 'oldest' | 'name' | 'recent_activity' | 'balance_desc';
type VerificationFilter = 'all' | 'verified' | 'unverified';
type OnboardingFilter = 'all' | 'complete' | 'incomplete';
type PremiumFilter = 'all' | 'premium_active' | 'free' | 'inactive';
type KpiPreset =
  | 'total'
  | 'active'
  | 'pending'
  | 'awaiting_verification'
  | 'awaiting_onboarding'
  | 'awaiting_approval'
  | 'suspended'
  | 'disabled'
  | 'recent_7d'
  | 'premium'
  | 'outstanding_fees';

type BulkModalState =
  | null
  | { type: 'approve' }
  | { type: 'suspend' }
  | { type: 'notify' };

const PAGE_SIZES = [10, 25, 50, 100];

function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function endOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}

function isWithinRange(
  date: Date | null,
  range: DateRangeKey,
  customStart: string,
  customEnd: string,
): boolean {
  if (range === 'all') return true;
  if (!date) return false;
  const now = new Date();
  if (range === 'today') {
    return date >= startOfDay(now) && date <= endOfDay(now);
  }
  if (range === 'week') {
    const start = startOfDay(new Date(now.getTime() - 6 * 86400000));
    return date >= start && date <= endOfDay(now);
  }
  if (range === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return date >= start && date <= endOfDay(now);
  }
  if (range === 'year') {
    const start = new Date(now.getFullYear(), 0, 1);
    return date >= start && date <= endOfDay(now);
  }
  if (range === 'custom') {
    if (customStart) {
      const s = startOfDay(new Date(customStart));
      if (!Number.isNaN(s.getTime()) && date < s) return false;
    }
    if (customEnd) {
      const e = endOfDay(new Date(customEnd));
      if (!Number.isNaN(e.getTime()) && date > e) return false;
    }
    return true;
  }
  return true;
}

export function ClientManagement({ onToast, onOpenSettings }: ClientManagementProps) {
  const { firebaseUser } = useAuth();

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [privateProfiles, setPrivateProfiles] = useState<Record<string, UserPrivateProfile>>({});
  const [settings, setSettings] = useState<PlatformSettings>({ ...DEFAULT_PLATFORM_SETTINGS });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Filters
  const [dateRange, setDateRange] = useState<DateRangeKey>('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | AccountStatus>('all');
  const [methodFilter, setMethodFilter] = useState<'all' | 'google' | 'password' | 'unknown'>('all');
  const [countryFilter, setCountryFilter] = useState<string>('all');
  const [verificationFilter, setVerificationFilter] = useState<VerificationFilter>('all');
  const [onboardingFilter, setOnboardingFilter] = useState<OnboardingFilter>('all');
  const [approvalFilter, setApprovalFilter] = useState<'all' | ClientApprovalStatus>('all');
  const [premiumFilter, setPremiumFilter] = useState<PremiumFilter>('all');
  const [outstandingFeeOnly, setOutstandingFeeOnly] = useState(false);
  const [recentOnly7d, setRecentOnly7d] = useState(false);
  const [activeKpi, setActiveKpi] = useState<KpiPreset | null>(null);

  const [sortKey, setSortKey] = useState<SortKey>('newest');
  const [pageSize, setPageSize] = useState<number>(25);
  const [page, setPage] = useState<number>(1);
  const [showFilters, setShowFilters] = useState<boolean>(true);

  // Modals
  const [bulkModal, setBulkModal] = useState<BulkModalState>(null);
  const [bulkReason, setBulkReason] = useState('');
  const [bulkNotifyTitle, setBulkNotifyTitle] = useState('');
  const [bulkNotifyMessage, setBulkNotifyMessage] = useState('');
  const [bulkRunning, setBulkRunning] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setLoadError(null);
    try {
      const [usersSnap, loadedSettings] = await Promise.all([
        getDocs(query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(500))).catch(() =>
          getDocs(query(collection(db, 'users'), limit(500))),
        ),
        loadPlatformSettings(),
      ]);
      const list = usersSnap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
      setUsers(list);
      setSettings(loadedSettings);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load client records.');
      handleFirestoreError(err, OperationType.LIST, 'users');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Real-time listener so newly registered clients from any device or browser appear automatically
  useEffect(() => {
    let active = true;
    let fallbackUnsub: (() => void) | null = null;
    setLoading(true);
    setLoadError(null);
    void loadPlatformSettings()
      .then((loaded) => {
        if (active) setSettings(loaded);
      })
      .catch(() => undefined);

    const unsub = onSnapshot(
      query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(500)),
      (snap) => {
        if (!active) return;
        const list = snap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
        setUsers(list);
        setLoadError(null);
        setLoading(false);
      },
      () => {
        if (!active) return;
        fallbackUnsub = onSnapshot(
          query(collection(db, 'users'), limit(500)),
          (snap) => {
            if (!active) return;
            const list = snap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
            setUsers(list);
            setLoadError(null);
            setLoading(false);
          },
          (err) => {
            if (!active) return;
            setLoadError(err.message || 'Unable to load client records.');
            handleFirestoreError(err, OperationType.LIST, 'users');
            setLoading(false);
          },
        );
      },
    );

    return () => {
      active = false;
      unsub();
      if (fallbackUnsub) fallbackUnsub();
    };
  }, [retryNonce]);

  const refreshSingleClient = useCallback(async (uid: string) => {
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      if (!snap.exists()) return;
      const updated = { uid: snap.id, ...snap.data() } as UserProfile;
      setUsers((prev) => {
        const exists = prev.some((u) => u.uid === uid);
        return exists ? prev.map((u) => (u.uid === uid ? updated : u)) : [updated, ...prev];
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${uid}`);
    }
  }, []);

  // Include legacy or recovered documents missing an explicit role field so no client is silently hidden
  const clients = useMemo(() => users.filter((u) => !u.role || u.role === 'client'), [users]);
  const staffMembers = useMemo(() => users.filter((u) => u.role && u.role !== 'client'), [users]);

  const dateScopedClients = useMemo(
    () =>
      clients.filter((u) =>
        isWithinRange(toDateSafe(u.createdAt), dateRange, customStart, customEnd),
      ),
    [clients, dateRange, customStart, customEnd],
  );

  const countries = useMemo(() => {
    const set = new Set<string>();
    clients.forEach((c) => {
      if (c.country?.trim()) set.add(c.country.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [clients]);

  // Live KPI metrics (calculated from date-scoped real client records)
  const kpis = useMemo(() => {
    const sevenDaysAgo = Date.now() - 7 * 86400000;
    let active = 0;
    let pending = 0;
    let awaitingVerification = 0;
    let awaitingOnboarding = 0;
    let awaitingApproval = 0;
    let suspended = 0;
    let disabled = 0;
    let recent7d = 0;
    let premiumActive = 0;
    let outstandingFees = 0;

    for (const c of dateScopedClients) {
      if (c.status === 'active') active += 1;
      if (c.status === 'pending') pending += 1;
      if (c.status === 'suspended') suspended += 1;
      if (c.status === 'disabled') disabled += 1;
      if (!c.emailVerified) awaitingVerification += 1;
      if (!c.onboardingComplete) awaitingOnboarding += 1;
      if (inferApprovalStatus(c) === 'pending') awaitingApproval += 1;
      const created = toDateSafe(c.createdAt);
      if (created && created.getTime() >= sevenDaysAgo) recent7d += 1;
      const mem = inferMembershipStatus(c);
      if ((c.tier === 'growth' || c.tier === 'pro') && mem === 'active') premiumActive += 1;
      if ((c.outstandingFeeUsd || 0) > 0) outstandingFees += 1;
    }

    return {
      total: dateScopedClients.length,
      active,
      pending,
      awaitingVerification,
      awaitingOnboarding,
      awaitingApproval,
      suspended,
      disabled,
      recent7d,
      premiumActive,
      outstandingFees,
    };
  }, [dateScopedClients]);

  const resetFilters = () => {
    setSearchTerm('');
    setStatusFilter('all');
    setMethodFilter('all');
    setCountryFilter('all');
    setVerificationFilter('all');
    setOnboardingFilter('all');
    setApprovalFilter('all');
    setPremiumFilter('all');
    setOutstandingFeeOnly(false);
    setRecentOnly7d(false);
    setActiveKpi(null);
    setPage(1);
  };

  const applyKpiPreset = (preset: KpiPreset) => {
    if (activeKpi === preset && preset !== 'total') {
      resetFilters();
      return;
    }
    setSearchTerm('');
    setStatusFilter('all');
    setMethodFilter('all');
    setCountryFilter('all');
    setVerificationFilter('all');
    setOnboardingFilter('all');
    setApprovalFilter('all');
    setPremiumFilter('all');
    setOutstandingFeeOnly(false);
    setRecentOnly7d(false);
    setActiveKpi(preset);
    setPage(1);

    switch (preset) {
      case 'total':
        break;
      case 'active':
        setStatusFilter('active');
        break;
      case 'pending':
        setStatusFilter('pending');
        break;
      case 'awaiting_verification':
        setVerificationFilter('unverified');
        break;
      case 'awaiting_onboarding':
        setOnboardingFilter('incomplete');
        break;
      case 'awaiting_approval':
        setApprovalFilter('pending');
        break;
      case 'suspended':
        setStatusFilter('suspended');
        break;
      case 'disabled':
        setStatusFilter('disabled');
        break;
      case 'recent_7d':
        setRecentOnly7d(true);
        break;
      case 'premium':
        setPremiumFilter('premium_active');
        break;
      case 'outstanding_fees':
        setOutstandingFeeOnly(true);
        break;
    }
  };

  const filteredClients = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const sevenDaysAgo = Date.now() - 7 * 86400000;

    const list = dateScopedClients.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (methodFilter !== 'all' && (c.registrationMethod || 'unknown') !== methodFilter) return false;
      if (countryFilter !== 'all' && (c.country || '').trim() !== countryFilter) return false;
      if (verificationFilter === 'verified' && !c.emailVerified) return false;
      if (verificationFilter === 'unverified' && c.emailVerified) return false;
      if (onboardingFilter === 'complete' && !c.onboardingComplete) return false;
      if (onboardingFilter === 'incomplete' && c.onboardingComplete) return false;
      if (approvalFilter !== 'all' && inferApprovalStatus(c) !== approvalFilter) return false;

      if (premiumFilter !== 'all') {
        const mem = inferMembershipStatus(c);
        const isPaidTier = c.tier === 'growth' || c.tier === 'pro';
        if (premiumFilter === 'premium_active' && !(isPaidTier && mem === 'active')) return false;
        if (premiumFilter === 'free' && isPaidTier) return false;
        if (premiumFilter === 'inactive' && mem === 'active') return false;
      }

      if (outstandingFeeOnly && (c.outstandingFeeUsd || 0) <= 0) return false;
      if (recentOnly7d) {
        const created = toDateSafe(c.createdAt);
        if (!created || created.getTime() < sevenDaysAgo) return false;
      }

      if (q) {
        const priv = privateProfiles[c.uid];
        const code = getClientCode(c.uid, c.clientId).toLowerCase();
        const haystack = [
          c.displayName,
          c.email,
          c.handle,
          c.uid,
          c.clientId,
          code,
          c.country,
          c.businessName,
          c.contactPhone,
          priv?.phone,
          priv?.altPhone,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list].sort((a, b) => {
      if (sortKey === 'name') {
        return (a.displayName || '').localeCompare(b.displayName || '');
      }
      if (sortKey === 'balance_desc') {
        return (b.walletBalance || 0) - (a.walletBalance || 0);
      }
      if (sortKey === 'recent_activity') {
        const da = toDateSafe(a.lastActivityAt || a.updatedAt || a.createdAt)?.getTime() || 0;
        const dbTime = toDateSafe(b.lastActivityAt || b.updatedAt || b.createdAt)?.getTime() || 0;
        return dbTime - da;
      }
      const da = toDateSafe(a.createdAt)?.getTime() || 0;
      const dbTime = toDateSafe(b.createdAt)?.getTime() || 0;
      return sortKey === 'oldest' ? da - dbTime : dbTime - da;
    });

    return sorted;
  }, [
    dateScopedClients,
    searchTerm,
    statusFilter,
    methodFilter,
    countryFilter,
    verificationFilter,
    onboardingFilter,
    approvalFilter,
    premiumFilter,
    outstandingFeeOnly,
    recentOnly7d,
    sortKey,
    privateProfiles,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredClients.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredClients.slice(start, start + pageSize);
  }, [filteredClients, safePage, pageSize]);

  // Bounded lazy read of private phone numbers only for currently visible page rows
  useEffect(() => {
    const missing = pageItems
      .map((c) => c.uid)
      .filter((uid) => !(uid in privateProfiles));
    if (missing.length === 0) return;

    let cancelled = false;
    const batchSlice = missing.slice(0, 25);
    void Promise.all(
      batchSlice.map(async (uid) => {
        try {
          const snap = await getDoc(doc(db, 'users', uid, 'private', 'profile'));
          return { uid, data: snap.exists() ? (snap.data() as UserPrivateProfile) : ({} as UserPrivateProfile) };
        } catch {
          return { uid, data: {} as UserPrivateProfile };
        }
      }),
    ).then((results) => {
      if (cancelled) return;
      setPrivateProfiles((prev) => {
        const next = { ...prev };
        for (const r of results) next[r.uid] = r.data;
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [pageItems, privateProfiles]);

  useEffect(() => {
    setPage(1);
  }, [
    dateRange,
    customStart,
    customEnd,
    searchTerm,
    statusFilter,
    methodFilter,
    countryFilter,
    verificationFilter,
    onboardingFilter,
    approvalFilter,
    premiumFilter,
    outstandingFeeOnly,
    recentOnly7d,
    sortKey,
    pageSize,
  ]);

  const selectedClients = useMemo(
    () => clients.filter((c) => selectedIds.includes(c.uid)),
    [clients, selectedIds],
  );

  const allVisibleSelected =
    pageItems.length > 0 && pageItems.every((c) => selectedIds.includes(c.uid));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const visibleSet = new Set(pageItems.map((c) => c.uid));
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        pageItems.forEach((c) => next.add(c.uid));
        return Array.from(next);
      });
    }
  };

  const toggleSelectOne = (uid: string) => {
    setSelectedIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  };

  const exportClientsCsv = (list: UserProfile[], label: string) => {
    if (list.length === 0) {
      onToast('error', 'No client records match the export selection.');
      return;
    }
    const headers = [
      'Client ID',
      'UID',
      'Full Name',
      'Username',
      'Email',
      'Phone',
      'Country',
      'Account Type',
      'Registration Method',
      'Email Verified',
      'Onboarding Complete',
      'Approval Status',
      'Account Status',
      'Plan Tier',
      'Membership Status',
      'Wallet Balance (USD)',
      'Outstanding Fee (USD)',
      'Registered Date',
    ];
    const rows = list.map((c) => [
      getClientCode(c.uid, c.clientId),
      c.uid,
      c.displayName || '',
      c.handle || '',
      c.email || '',
      c.contactPhone || privateProfiles[c.uid]?.phone || '',
      c.country || '',
      c.accountType || '',
      c.registrationMethod || 'unknown',
      c.emailVerified ? 'Yes' : 'No',
      c.onboardingComplete ? 'Yes' : 'No',
      inferApprovalStatus(c),
      c.status,
      c.tier || 'free',
      inferMembershipStatus(c),
      (c.walletBalance || 0).toFixed(2),
      (c.outstandingFeeUsd || 0).toFixed(2),
      toDateSafe(c.createdAt)?.toISOString().slice(0, 10) || '',
    ]);
    downloadCsv(`taskpaycom-${label}-${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
    onToast('success', `Exported ${list.length} client record${list.length === 1 ? '' : 's'} to CSV.`);
  };

  const eligiblePendingSelected = useMemo(
    () =>
      selectedClients.filter(
        (c) => (c.status === 'pending' || inferApprovalStatus(c) === 'pending') && c.status !== 'disabled',
      ),
    [selectedClients],
  );

  const handleBulkSubmit = async () => {
    if (!firebaseUser || !bulkModal) return;
    setBulkRunning(true);
    try {
      const actor = { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' };
      if (bulkModal.type === 'approve') {
        if (eligiblePendingSelected.length === 0) {
          onToast('error', 'No eligible pending clients in the current selection.');
          setBulkRunning(false);
          return;
        }
        const count = await bulkUpdateClients({
          actor,
          clients: eligiblePendingSelected,
          mode: 'approve',
          reason: bulkReason.trim() || 'Bulk approval of eligible registration',
        });
        onToast('success', `Approved ${count} pending client account${count === 1 ? '' : 's'}.`);
      } else if (bulkModal.type === 'suspend') {
        if (bulkReason.trim().length < 4) {
          onToast('error', 'Enter a clear suspension reason (at least 4 characters).');
          setBulkRunning(false);
          return;
        }
        const count = await bulkUpdateClients({
          actor,
          clients: selectedClients,
          mode: 'suspend',
          reason: bulkReason.trim(),
        });
        onToast('success', `Suspended ${count} client account${count === 1 ? '' : 's'}.`);
      } else if (bulkModal.type === 'notify') {
        if (!bulkNotifyTitle.trim() || !bulkNotifyMessage.trim()) {
          onToast('error', 'Enter both a notification title and message.');
          setBulkRunning(false);
          return;
        }
        const count = await bulkUpdateClients({
          actor,
          clients: selectedClients,
          mode: 'notify',
          reason: 'Bulk notification broadcast',
          notifyTitle: bulkNotifyTitle.trim(),
          notifyMessage: bulkNotifyMessage.trim(),
        });
        onToast('success', `Sent in-app notification to ${count} client${count === 1 ? '' : 's'}.`);
      }
      setBulkModal(null);
      setBulkReason('');
      setBulkNotifyTitle('');
      setBulkNotifyMessage('');
      setSelectedIds([]);
      await loadData(true);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Bulk action failed.');
    } finally {
      setBulkRunning(false);
    }
  };

  const activeClient = useMemo(
    () => (selectedUid ? clients.find((c) => c.uid === selectedUid) || null : null),
    [clients, selectedUid],
  );

  if (activeClient) {
    return (
      <ClientProfileView
        client={activeClient}
        staffMembers={staffMembers}
        onBack={() => setSelectedUid(null)}
        onClientUpdated={refreshSingleClient}
        onToast={onToast}
      />
    );
  }

  const kpiCards: {
    id: KpiPreset;
    label: string;
    value: number;
    icon: typeof Users;
    tone: string;
  }[] = [
    { id: 'total', label: 'Total Registered', value: kpis.total, icon: Users, tone: 'text-[#F8FAFC]' },
    { id: 'active', label: 'Active Clients', value: kpis.active, icon: CheckCircle2, tone: 'text-[#00D98B]' },
    { id: 'pending', label: 'Pending Reg.', value: kpis.pending, icon: Clock, tone: 'text-amber-300' },
    { id: 'awaiting_verification', label: 'Awaiting Email Verify', value: kpis.awaitingVerification, icon: MailCheck, tone: 'text-[#38BDF8]' },
    { id: 'awaiting_onboarding', label: 'Awaiting Onboarding', value: kpis.awaitingOnboarding, icon: UserPlus, tone: 'text-[#C4B5FD]' },
    { id: 'awaiting_approval', label: 'Awaiting Approval', value: kpis.awaitingApproval, icon: UserCheck, tone: 'text-amber-300' },
    { id: 'suspended', label: 'Suspended', value: kpis.suspended, icon: ShieldAlert, tone: 'text-rose-400' },
    { id: 'disabled', label: 'Disabled', value: kpis.disabled, icon: ShieldBan, tone: 'text-rose-300' },
    { id: 'recent_7d', label: 'Registered (7d)', value: kpis.recent7d, icon: Calendar, tone: 'text-[#00D98B]' },
    { id: 'premium', label: 'Active Premium', value: kpis.premiumActive, icon: Crown, tone: 'text-[#38BDF8]' },
    { id: 'outstanding_fees', label: 'Outstanding Fees', value: kpis.outstandingFees, icon: Wallet, tone: 'text-amber-300' },
  ];

  const hasActiveFilters =
    Boolean(searchTerm.trim()) ||
    statusFilter !== 'all' ||
    methodFilter !== 'all' ||
    countryFilter !== 'all' ||
    verificationFilter !== 'all' ||
    onboardingFilter !== 'all' ||
    approvalFilter !== 'all' ||
    premiumFilter !== 'all' ||
    outstandingFeeOnly ||
    recentOnly7d;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Client Management</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Inspect, verify, approve, govern, and audit every registered client account in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={refreshing}
            className="glass-btn inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => exportClientsCsv(filteredClients, 'clients-filtered')}
            className="glass-btn inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => setPrintOpen(true)}
            className="glass-btn inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Printable Report
          </button>
        </div>
      </div>

      {loadError && (
        <div className="rounded-2xl bg-rose-500/12 border border-rose-500/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-rose-100">Unable to sync client directory</p>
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

      {/* Incomplete Profile Alert (if any registered profiles are missing details) */}
      {!loading && kpis.awaitingOnboarding > 0 && (
        <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-amber-100">
                {kpis.awaitingOnboarding} client profile{kpis.awaitingOnboarding === 1 ? '' : 's'} still completing registration details
              </p>
              <p className="text-amber-200/85 mt-0.5">
                These accounts are saved in Firestore with their Firebase UID so they appear immediately, even before email verification or onboarding completion.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => applyKpiPreset('awaiting_onboarding')}
            className="glass-btn px-3 py-1.5 text-xs font-medium text-amber-200 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
          >
            View Incomplete
          </button>
        </div>
      )}

      {/* Live Global Registration Controls Summary */}
      <div className="glass-card rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#CBD5E1]">
          <span className="font-semibold text-[#F8FAFC]">Registration Controls:</span>
          <span>
            Open:{' '}
            <strong className={settings.registrationOpen ? 'text-[#00D98B]' : 'text-rose-400'}>
              {settings.registrationOpen ? 'Yes' : 'Paused'}
            </strong>
          </span>
          <span>
            Approval Required:{' '}
            <strong className={settings.requireAdminApproval ? 'text-amber-300' : 'text-[#94A3B8]'}>
              {settings.requireAdminApproval ? 'Yes' : 'Auto'}
            </strong>
          </span>
          <span>
            Onboarding Required:{' '}
            <strong className={settings.requireOnboardingComplete !== false ? 'text-[#00D98B]' : 'text-[#94A3B8]'}>
              {settings.requireOnboardingComplete !== false ? 'Yes' : 'Optional'}
            </strong>
          </span>
          <span>
            Activation Fee:{' '}
            <strong className="text-[#F8FAFC]">{formatUsd(settings.activationFeeUsd || 0)}</strong>
          </span>
          <span>
            Premium:{' '}
            <strong className={settings.premiumEnabled !== false ? 'text-[#38BDF8]' : 'text-[#94A3B8]'}>
              {settings.premiumEnabled !== false ? 'Enabled' : 'Disabled'}
            </strong>
          </span>
        </div>
        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#00D98B] rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
            Configure Policies
          </button>
        )}
      </div>

      {/* Date Range Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All Time' },
              { id: 'today', label: 'Today' },
              { id: 'week', label: 'This Week' },
              { id: 'month', label: 'This Month' },
              { id: 'year', label: 'This Year' },
              { id: 'custom', label: 'Custom Range' },
            ] as { id: DateRangeKey; label: string }[]
          ).map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setDateRange(r.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                dateRange === r.id
                  ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30'
                  : 'bg-[#080F1B]/70 text-[#94A3B8] border border-white/[0.08] hover:text-[#F8FAFC]'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        {dateRange === 'custom' && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              aria-label="Start date"
              className="tp-input !w-auto !py-1.5 text-xs"
            />
            <span className="text-xs text-[#64748B]">to</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              aria-label="End date"
              className="tp-input !w-auto !py-1.5 text-xs"
            />
          </div>
        )}
      </div>

      {/* Clickable Live KPI Grid */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 glass-surface rounded-2xl animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
          {kpiCards.map((card) => {
            const Icon = card.icon;
            const isSelected = activeKpi === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => applyKpiPreset(card.id)}
                className={`text-left rounded-2xl p-4 border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#00D98B]/12 border-[#00D98B]/40'
                    : 'glass-card hover:border-white/20'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#94A3B8] leading-tight">
                    {card.label}
                  </span>
                  <Icon className={`w-4 h-4 shrink-0 ${card.tone}`} />
                </div>
                <p className={`mt-2 text-2xl font-bold tracking-tight ${card.tone}`}>
                  {card.value.toLocaleString()}
                </p>
              </button>
            );
          })}
        </div>
      )}

      {/* Search & Advanced Filters */}
      <div className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search name, email, username, client ID, UID, or phone..."
              className="tp-input !pl-10"
            />
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex items-center">
              <ArrowUpDown className="w-3.5 h-3.5 text-[#64748B] absolute left-3 pointer-events-none" />
              <select
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as SortKey)}
                aria-label="Sort clients"
                className="tp-input !pl-8 !pr-8 text-xs !w-auto"
              >
                <option value="newest">Newest Registered</option>
                <option value="oldest">Oldest Registered</option>
                <option value="name">Name (A–Z)</option>
                <option value="recent_activity">Recent Activity</option>
                <option value="balance_desc">Highest Balance</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className={`glass-btn inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium rounded-xl cursor-pointer ${
                showFilters ? 'text-[#00D98B]' : 'text-[#CBD5E1]'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              Filters
            </button>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-3 py-2.5 text-xs font-medium text-rose-300 hover:bg-rose-500/10 rounded-xl cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Reset
              </button>
            )}
          </div>
        </div>

        {showFilters && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3 pt-3 border-t border-white/[0.06]">
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'all' | AccountStatus);
                setActiveKpi(null);
              }}
              aria-label="Account status"
              className="tp-input text-xs"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="pending">Pending</option>
              <option value="suspended">Suspended</option>
              <option value="disabled">Disabled</option>
            </select>

            <select
              value={methodFilter}
              onChange={(e) =>
                setMethodFilter(e.target.value as 'all' | 'google' | 'password' | 'unknown')
              }
              aria-label="Registration method"
              className="tp-input text-xs"
            >
              <option value="all">All Auth Methods</option>
              <option value="google">Google Sign-In</option>
              <option value="password">Email / Password</option>
              <option value="unknown">Legacy / Unknown</option>
            </select>

            <select
              value={countryFilter}
              onChange={(e) => setCountryFilter(e.target.value)}
              aria-label="Country"
              className="tp-input text-xs"
            >
              <option value="all">All Countries</option>
              {countries.map((country) => (
                <option key={country} value={country}>
                  {country}
                </option>
              ))}
            </select>

            <select
              value={verificationFilter}
              onChange={(e) => {
                setVerificationFilter(e.target.value as VerificationFilter);
                setActiveKpi(null);
              }}
              aria-label="Email verification"
              className="tp-input text-xs"
            >
              <option value="all">All Verification</option>
              <option value="verified">Email Verified</option>
              <option value="unverified">Awaiting Verify</option>
            </select>

            <select
              value={onboardingFilter}
              onChange={(e) => {
                setOnboardingFilter(e.target.value as OnboardingFilter);
                setActiveKpi(null);
              }}
              aria-label="Onboarding status"
              className="tp-input text-xs"
            >
              <option value="all">All Onboarding</option>
              <option value="complete">Completed</option>
              <option value="incomplete">Incomplete</option>
            </select>

            <select
              value={approvalFilter}
              onChange={(e) => {
                setApprovalFilter(e.target.value as 'all' | ClientApprovalStatus);
                setActiveKpi(null);
              }}
              aria-label="Approval status"
              className="tp-input text-xs"
            >
              <option value="all">All Approval</option>
              <option value="approved">Approved</option>
              <option value="pending">Pending Review</option>
              <option value="needs_review">Needs Review</option>
              <option value="rejected">Rejected</option>
            </select>

            <select
              value={premiumFilter}
              onChange={(e) => {
                setPremiumFilter(e.target.value as PremiumFilter);
                setActiveKpi(null);
              }}
              aria-label="Membership status"
              className="tp-input text-xs"
            >
              <option value="all">All Plans</option>
              <option value="premium_active">Active Premium</option>
              <option value="free">Free Tier</option>
              <option value="inactive">Inactive / Paused</option>
            </select>
          </div>
        )}
      </div>

      {/* Bulk Actions Toolbar */}
      {selectedIds.length > 0 && (
        <div className="rounded-2xl bg-[#00D98B]/10 border border-[#00D98B]/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs font-semibold text-[#F8FAFC]">
            {selectedIds.length} client{selectedIds.length === 1 ? '' : 's'} selected
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportClientsCsv(selectedClients, 'clients-selected')}
              className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#F8FAFC] rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Selected
            </button>
            <button
              type="button"
              onClick={() => setBulkModal({ type: 'notify' })}
              className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#38BDF8] rounded-lg cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" />
              Notify
            </button>
            <button
              type="button"
              onClick={() => setBulkModal({ type: 'approve' })}
              className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#00D98B] rounded-lg cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Approve Eligible ({eligiblePendingSelected.length})
            </button>
            <button
              type="button"
              onClick={() => setBulkModal({ type: 'suspend' })}
              className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-400 rounded-lg cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              Suspend
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2.5 py-1.5 text-xs text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Client Directory Table */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-[#94A3B8]">Loading live client directory...</div>
        ) : pageItems.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Users className="w-8 h-8 text-[#64748B] mx-auto" />
            <p className="text-sm font-semibold text-[#F8FAFC]">No matching client records</p>
            <p className="text-xs text-[#94A3B8]">
              {clients.length === 0
                ? 'No client accounts are registered yet in this Firestore database.'
                : 'Adjust your search term, KPI selection, or filter criteria to see more clients.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[11px] font-semibold text-[#94A3B8] uppercase tracking-wider">
                  <th className="py-3 pl-4 pr-2 w-10">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      aria-label="Select all clients on page"
                      className="rounded border-white/20 bg-transparent accent-[#00D98B] cursor-pointer"
                    />
                  </th>
                  <th className="py-3 px-3">Client</th>
                  <th className="py-3 px-3">Contact &amp; Region</th>
                  <th className="py-3 px-3">Method &amp; Checks</th>
                  <th className="py-3 px-3">Status &amp; Approval</th>
                  <th className="py-3 px-3">Plan &amp; Wallet</th>
                  <th className="py-3 px-3">Registered</th>
                  <th className="py-3 pl-3 pr-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs">
                {pageItems.map((c) => {
                  const code = getClientCode(c.uid, c.clientId);
                  const approval = inferApprovalStatus(c);
                  const priv = privateProfiles[c.uid];
                  const isChecked = selectedIds.includes(c.uid);
                  const outstandingFee = c.outstandingFeeUsd || 0;

                  return (
                    <tr
                      key={c.uid}
                      className={`transition-colors hover:bg-white/[0.03] ${
                        isChecked ? 'bg-[#00D98B]/[0.06]' : ''
                      }`}
                    >
                      <td className="py-3.5 pl-4 pr-2 align-top">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectOne(c.uid)}
                          aria-label={`Select ${c.displayName || c.email}`}
                          className="rounded border-white/20 bg-transparent accent-[#00D98B] cursor-pointer mt-1"
                        />
                      </td>
                      <td
                        className="py-3.5 px-3 align-top cursor-pointer"
                        onClick={() => setSelectedUid(c.uid)}
                      >
                        <p className="font-semibold text-[#F8FAFC] hover:text-[#00D98B] transition-colors">
                          {c.displayName || 'Unnamed Client'}
                        </p>
                        <p className="text-[11px] text-[#64748B] font-mono mt-0.5">{code}</p>
                        <p className="text-[10px] text-[#64748B] font-mono truncate max-w-[170px]" title={`Firebase UID: ${c.uid}`}>
                          UID: {c.uid}
                        </p>
                        {c.handle && (
                          <p className="text-[11px] text-[#94A3B8]">@{c.handle}</p>
                        )}
                        {(!c.displayName || (!c.contactPhone && !priv?.phone) || !c.country) && (
                          <p className="text-[10px] text-amber-300 mt-1 inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            Incomplete profile
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-3 align-top">
                        <p className="text-[#CBD5E1]">{c.email || 'No email'}</p>
                        <p className="text-[11px] text-[#94A3B8] mt-0.5">
                          {c.contactPhone || priv?.phone || 'Phone not set'}
                        </p>
                        <p className="text-[11px] text-[#64748B]">{c.country || 'Country unset'}</p>
                      </td>
                      <td className="py-3.5 px-3 align-top space-y-1">
                        <p className="text-[#CBD5E1] capitalize">
                          {c.registrationMethod === 'google'
                            ? 'Google'
                            : c.registrationMethod === 'password'
                              ? 'Email / Password'
                              : 'Legacy'}
                        </p>
                        <p className={`text-[11px] ${c.emailVerified ? 'text-[#00D98B]' : 'text-amber-300'}`}>
                          {c.emailVerified ? 'Email verified' : 'Email unverified'}
                        </p>
                        <p className={`text-[11px] ${c.onboardingComplete ? 'text-[#38BDF8]' : 'text-[#94A3B8]'}`}>
                          {c.onboardingComplete ? 'Onboarding done' : 'Onboarding pending'}
                        </p>
                      </td>
                      <td className="py-3.5 px-3 align-top space-y-1">
                        <div>
                          <StatusLabel status={c.status} />
                        </div>
                        <p className="text-[11px] text-[#94A3B8]">
                          Approval: <StatusLabel status={approval} />
                        </p>
                        <p className={`text-[10px] ${c.status === 'active' ? 'text-[#00D98B]' : 'text-[#94A3B8]'}`}>
                          Workplace: {c.status === 'active' ? 'Activated' : c.status === 'suspended' ? 'Suspended' : 'Pending activation'}
                        </p>
                      </td>
                      <td className="py-3.5 px-3 align-top space-y-0.5">
                        <p className="font-semibold text-[#F8FAFC] tabular-nums">
                          {formatUsd(c.walletBalance || 0)}
                        </p>
                        <p className="text-[11px] text-[#94A3B8] capitalize">
                          {c.tier || 'free'} tier
                        </p>
                        {outstandingFee > 0 && (
                          <p className="text-[11px] text-amber-300">
                            Fee due: {formatUsd(outstandingFee)}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-3 align-top text-[#94A3B8] whitespace-nowrap">
                        {formatTimestamp(c.createdAt)}
                      </td>
                      <td className="py-3.5 pl-3 pr-4 align-top text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedUid(c.uid)}
                          className="glass-btn px-3 py-1.5 text-xs font-medium text-[#00D98B] rounded-lg whitespace-nowrap cursor-pointer"
                        >
                          Manage
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        {!loading && filteredClients.length > 0 && (
          <div className="px-4 py-3 border-t border-white/[0.08] bg-[#080F1B]/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#94A3B8]">
            <div className="flex items-center gap-3">
              <span>
                Showing{' '}
                <strong className="text-[#F8FAFC]">
                  {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredClients.length)}
                </strong>{' '}
                of <strong className="text-[#F8FAFC]">{filteredClients.length}</strong> clients
              </span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                aria-label="Rows per page"
                className="tp-input !w-auto !py-1 text-xs"
              >
                {PAGE_SIZES.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz} / page
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                className="glass-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-[#F8FAFC] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <span className="px-2 text-[#CBD5E1]">
                Page {safePage} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                className="glass-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-[#F8FAFC] disabled:opacity-40 cursor-pointer"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bulk Action Modal */}
      {bulkModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm">
          <div className="glass-panel rounded-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#F8FAFC]">
                  {bulkModal.type === 'approve' && 'Bulk Approve Pending Clients'}
                  {bulkModal.type === 'suspend' && 'Bulk Suspend Selected Clients'}
                  {bulkModal.type === 'notify' && 'Send Bulk In-App Notification'}
                </h2>
                <p className="text-xs text-[#94A3B8] mt-1">
                  {bulkModal.type === 'approve' &&
                    `${eligiblePendingSelected.length} eligible pending account(s) will be activated and individually logged in the audit trail.`}
                  {bulkModal.type === 'suspend' &&
                    `${selectedClients.length} selected account(s) will be suspended. A mandatory reason is recorded per client.`}
                  {bulkModal.type === 'notify' &&
                    `Deliver an in-app notification to ${selectedClients.length} selected client(s).`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkModal(null)}
                className="p-1 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {bulkModal.type === 'suspend' && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 flex items-start gap-2.5 text-xs text-rose-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>Suspended clients are immediately blocked from entering their workspace until restored.</span>
              </div>
            )}

            {(bulkModal.type === 'approve' || bulkModal.type === 'suspend') && (
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                  Administrative Reason {bulkModal.type === 'suspend' ? '(required)' : '(optional)'}
                </label>
                <textarea
                  rows={3}
                  value={bulkReason}
                  onChange={(e) => setBulkReason(e.target.value)}
                  placeholder={
                    bulkModal.type === 'suspend'
                      ? 'Document the compliance or policy reason for suspension...'
                      : 'Verified registration details and cleared review.'
                  }
                  className="tp-input text-xs"
                />
              </div>
            )}

            {bulkModal.type === 'notify' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                    Notification Title
                  </label>
                  <input
                    value={bulkNotifyTitle}
                    onChange={(e) => setBulkNotifyTitle(e.target.value)}
                    maxLength={120}
                    placeholder="Important account update"
                    className="tp-input text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                    Message
                  </label>
                  <textarea
                    rows={4}
                    value={bulkNotifyMessage}
                    onChange={(e) => setBulkNotifyMessage(e.target.value)}
                    maxLength={500}
                    placeholder="Write the message delivered to each selected client's notification inbox."
                    className="tp-input text-xs"
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBulkModal(null)}
                disabled={bulkRunning}
                className="glass-btn px-4 py-2 text-xs font-medium text-[#CBD5E1] rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleBulkSubmit()}
                disabled={bulkRunning}
                className={`px-4 py-2 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-60 ${
                  bulkModal.type === 'suspend'
                    ? 'bg-rose-500 hover:bg-rose-400 text-white'
                    : 'cta-emerald-glow bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12]'
                }`}
              >
                {bulkRunning ? 'Processing...' : 'Confirm Action'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-App Printable Report Modal (uses window.print(), zero window.open) */}
      {printOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/85 backdrop-blur-sm print:static print:bg-white print:p-0">
          <div className="bg-[#0B1322] border border-white/10 rounded-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden print:max-w-none print:max-h-none print:border-0 print:rounded-none print:bg-white print:text-black">
            <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-4 print:border-black/20">
              <div>
                <h2 className="text-base font-bold text-[#F8FAFC] print:text-black">
                  TASKPAYCOM — Client Directory Report
                </h2>
                <p className="text-xs text-[#94A3B8] print:text-gray-600">
                  Generated {new Date().toLocaleString()} · {filteredClients.length} client record(s) · Range: {dateRange}
                </p>
              </div>
              <div className="flex items-center gap-2 print:hidden">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="cta-emerald-glow inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Report
                </button>
                <button
                  type="button"
                  onClick={() => setPrintOpen(false)}
                  className="glass-btn p-2 rounded-xl text-[#CBD5E1] cursor-pointer"
                  aria-label="Close printable report"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-auto p-6">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5 text-xs">
                <div className="p-3 rounded-xl bg-white/[0.04] print:border print:border-gray-300">
                  <p className="text-[#94A3B8] print:text-gray-600">Total Listed</p>
                  <p className="text-lg font-bold text-[#F8FAFC] print:text-black">{filteredClients.length}</p>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.04] print:border print:border-gray-300">
                  <p className="text-[#94A3B8] print:text-gray-600">Active</p>
                  <p className="text-lg font-bold text-[#00D98B] print:text-black">
                    {filteredClients.filter((c) => c.status === 'active').length}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.04] print:border print:border-gray-300">
                  <p className="text-[#94A3B8] print:text-gray-600">Pending Approval</p>
                  <p className="text-lg font-bold text-amber-300 print:text-black">
                    {filteredClients.filter((c) => inferApprovalStatus(c) === 'pending').length}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.04] print:border print:border-gray-300">
                  <p className="text-[#94A3B8] print:text-gray-600">Total Wallet Float</p>
                  <p className="text-lg font-bold text-[#F8FAFC] print:text-black">
                    {formatUsd(filteredClients.reduce((sum, c) => sum + (c.walletBalance || 0), 0))}
                  </p>
                </div>
              </div>

              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/15 text-[#94A3B8] print:border-black/30 print:text-gray-700">
                    <th className="py-2 pr-3">Client ID</th>
                    <th className="py-2 px-2">Name</th>
                    <th className="py-2 px-2">Email</th>
                    <th className="py-2 px-2">Country</th>
                    <th className="py-2 px-2">Status</th>
                    <th className="py-2 px-2">Verified</th>
                    <th className="py-2 px-2">Plan</th>
                    <th className="py-2 pl-2 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] print:divide-gray-200">
                  {filteredClients.map((c) => (
                    <tr key={c.uid}>
                      <td className="py-2 pr-3 font-mono">{getClientCode(c.uid, c.clientId)}</td>
                      <td className="py-2 px-2 font-medium">{c.displayName}</td>
                      <td className="py-2 px-2">{c.email}</td>
                      <td className="py-2 px-2">{c.country || '—'}</td>
                      <td className="py-2 px-2 capitalize">{c.status}</td>
                      <td className="py-2 px-2">{c.emailVerified ? 'Yes' : 'No'}</td>
                      <td className="py-2 px-2 capitalize">{c.tier || 'free'}</td>
                      <td className="py-2 pl-2 text-right tabular-nums">
                        {formatUsd(c.walletBalance || 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
