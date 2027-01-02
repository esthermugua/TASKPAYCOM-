import { useCallback, useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  Bell,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CreditCard,
  DollarSign,
  FileBarChart2,
  Headphones,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
  Menu,
  PlaySquare,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Star,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  CATEGORIES,
  CURRENCY_CONFIG,
  MEDIA,
  STAFF_PERMISSIONS,
  type CurrencyCode,
  type PlanTier,
  type VideoCategory,
} from '../../config/brand';
import { attachAuditLog, writeAuditLog } from '../../lib/audit';
import { formatDateTime, formatUsd, makeId } from '../../lib/format';
import type {
  AuditLogItem,
  DepositItem,
  NotificationItem,
  ReviewItem,
  TicketItem,
  TicketStatus,
  UserProfile,
  VideoTask,
  Withdrawal,
} from '../../types';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';
import { StatusLabel } from '../StatusLabel';
import { AdminFinance } from './AdminFinance';
import { AdminReports } from './AdminReports';
import { NotificationsView } from '../shared/NotificationsView';
import { UnifiedEmailCentre } from '../email/UnifiedEmailCentre';
import { ClientActivationManagement } from './ClientActivationManagement';
import { ManualPaymentsAdmin } from './ManualPaymentsAdmin';

type AdminDeskTab =
  | 'dashboard'
  | 'clients'
  | 'post_activation_review'
  | 'registrations'
  | 'verification'
  | 'staff'
  | 'videos'
  | 'manual_payments'
  | 'finance'
  | 'reviews'
  | 'complaints'
  | 'support'
  | 'gmail'
  | 'reports'
  | 'notifications'
  | 'settings'
  | 'security';

interface AdminWorkplaceProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  onOpenClientView: () => void;
  onOpenSuperAdmin?: () => void;
}

export function AdminWorkplace({
  onToast,
  onOpenClientView,
  onOpenSuperAdmin,
}: AdminWorkplaceProps) {
  const {
    firebaseUser,
    profile,
    isSuperAdmin,
    hasPermission,
    permissions,
    gmailAccessToken,
    disconnectGmail,
    signOut,
  } = useAuth();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [tab, setTab] = useState<AdminDeskTab>('dashboard');
  const [loading, setLoading] = useState(true);

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [tasks, setTasks] = useState<VideoTask[]>([]);
  const [deposits, setDeposits] = useState<DepositItem[]>([]);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [search, setSearch] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  // Video task form
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [title, setTitle] = useState('');
  const [brand, setBrand] = useState('');
  const [category, setCategory] = useState<VideoCategory>('Fintech');
  const [durationSeconds, setDurationSeconds] = useState('18');
  const [rewardUsd, setRewardUsd] = useState('1.50');
  const [minTier, setMinTier] = useState<PlanTier>('starter');
  const [description, setDescription] = useState('');
  const [creatingTask, setCreatingTask] = useState(false);

  // Admin personal settings
  const [prefCurrency, setPrefCurrency] = useState<CurrencyCode>(profile?.currency || 'USD');
  const [prefContact, setPrefContact] = useState(profile?.preferredContact || 'Email');
  const [adminIdNumber, setAdminIdNumber] = useState(profile?.adminIdNumber || '');
  const [savingPrefs, setSavingPrefs] = useState(false);

  const canClients = isSuperAdmin || hasPermission('manage_clients');
  const canTasks = isSuperAdmin || hasPermission('manage_tasks');
  const canFinance = isSuperAdmin || hasPermission('manage_finance');
  const canSupport = isSuperAdmin || hasPermission('manage_support');
  const canReviews = isSuperAdmin || hasPermission('moderate_reviews') || hasPermission('manage_support');
  const canReports = isSuperAdmin || hasPermission('view_reports');

  useEffect(() => {
    if (profile) {
      setPrefCurrency(profile.currency || 'USD');
      setPrefContact(profile.preferredContact || 'Email');
      setAdminIdNumber(profile.adminIdNumber || '');
    }
  }, [profile]);

  const loadAll = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    try {
      const [uSnap, tSnap, dSnap, wSnap, tkSnap, rSnap, aSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(150))),
        getDocs(query(collection(db, 'videoTasks'), limit(60))),
        getDocs(query(collection(db, 'deposits'), limit(100))),
        getDocs(query(collection(db, 'withdrawals'), limit(100))),
        getDocs(query(collection(db, 'tickets'), limit(100))),
        getDocs(query(collection(db, 'reviews'), limit(100))),
        getDocs(query(collection(db, 'auditLogs'), limit(25))),
      ]);

      setUsers(uSnap.docs.map((d) => d.data() as UserProfile));
      setTasks(tSnap.docs.map((d) => d.data() as VideoTask));
      setDeposits(dSnap.docs.map((d) => d.data() as DepositItem));
      setWithdrawals(wSnap.docs.map((d) => d.data() as Withdrawal));

      const tkList = tkSnap.docs.map((d) => d.data() as TicketItem);
      tkList.sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
      setTickets(tkList);

      const rList = rSnap.docs.map((d) => d.data() as ReviewItem);
      rList.sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
      setReviews(rList);

      const aList = aSnap.docs.map((d) => d.data() as AuditLogItem);
      aList.sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
      setAuditLogs(aList);

      try {
        const [uNotifs, roleNotifs, allNotifs] = await Promise.all([
          getDocs(query(collection(db, 'notifications'), where('userId', '==', firebaseUser.uid), limit(20))),
          getDocs(query(collection(db, 'notifications'), where('targetRole', '==', 'admin'), limit(20))),
          getDocs(query(collection(db, 'notifications'), where('targetRole', '==', 'all'), limit(20))),
        ]);
        const map = new Map<string, NotificationItem>();
        [...uNotifs.docs, ...roleNotifs.docs, ...allNotifs.docs].forEach((d) => {
          const item = d.data() as NotificationItem;
          map.set(item.id, item);
        });
        const merged = Array.from(map.values());
        merged.sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
        setNotifications(merged);
      } catch {
        setNotifications([]);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'admin_workplace');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const updateUserStatus = async (user: UserProfile, status: 'active' | 'suspended') => {
    if (!firebaseUser || user.role === 'super_admin') return;
    if (!isSuperAdmin) {
      onToast('error', 'Only a Super Admin can suspend or reactivate user accounts.');
      return;
    }
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', user.uid), {
        status,
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: status === 'suspended' ? 'SUSPEND_USER' : 'ACTIVATE_USER',
        targetType: 'user',
        targetId: user.uid,
        summary: `Admin changed ${user.displayName} status to ${status}.`,
      });
      await batch.commit();
      onToast('success', `${user.displayName} is now ${status}.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const updateUserTier = async (user: UserProfile, tier: PlanTier) => {
    if (!firebaseUser || user.role === 'super_admin') return;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', user.uid), {
        tier,
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: 'CHANGE_TIER',
        targetType: 'user',
        targetId: user.uid,
        summary: `Admin changed ${user.displayName} plan tier to ${tier}.`,
      });
      await batch.commit();
      onToast('success', `Updated ${user.displayName} to ${tier} tier.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    const dur = Number(durationSeconds);
    const rew = Number(rewardUsd);
    if (title.trim().length < 2 || brand.trim().length < 2 || description.trim().length < 4 || Number.isNaN(dur) || dur < 5 || Number.isNaN(rew) || rew <= 0) {
      onToast('error', 'Fill in all campaign fields with valid duration (>=5s) and reward (>$0).');
      return;
    }
    setCreatingTask(true);
    const id = makeId('task');
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'videoTasks', id), {
        id,
        title: title.trim().slice(0, 120),
        brand: brand.trim().slice(0, 80),
        category,
        durationSeconds: Math.round(dur),
        rewardUsd: Number(rew.toFixed(2)),
        thumbnailUrl: MEDIA.thumbFintech,
        description: description.trim().slice(0, 500),
        active: true,
        minTier,
        createdBy: firebaseUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: 'CREATE_TASK',
        targetType: 'videoTask',
        targetId: id,
        summary: `Admin published video task "${title.trim()}".`,
      });
      await batch.commit();
      setTitle('');
      setBrand('');
      setDescription('');
      setShowTaskForm(false);
      onToast('success', 'Video campaign published.');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'videoTasks');
    } finally {
      setCreatingTask(false);
    }
  };

  const toggleTaskActive = async (task: VideoTask) => {
    if (!firebaseUser) return;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'videoTasks', task.id), {
        active: !task.active,
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: 'TOGGLE_TASK',
        targetType: 'videoTask',
        targetId: task.id,
        summary: `Admin ${!task.active ? 'activated' : 'paused'} campaign "${task.title}".`,
      });
      await batch.commit();
      onToast('success', `Campaign ${!task.active ? 'activated' : 'paused'}.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `videoTasks/${task.id}`);
    }
  };

  const updateTicketStatus = async (t: TicketItem, nextStatus: TicketStatus) => {
    if (!firebaseUser) return;
    const reply = (replyDrafts[t.id] ?? t.adminReply ?? '').trim();
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'tickets', t.id), {
        status: nextStatus,
        adminReply: reply.slice(0, 1000),
        resolvedBy: (firebaseUser.email || firebaseUser.uid).slice(0, 160),
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: `TICKET_${nextStatus.toUpperCase()}`,
        targetType: 'ticket',
        targetId: t.id,
        summary: `Admin updated ticket "${t.subject}" to ${nextStatus}.`,
      });
      await batch.commit();
      onToast('success', `Ticket updated to ${nextStatus.replace('_', ' ')}.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tickets/${t.id}`);
    }
  };

  const moderateReview = async (rev: ReviewItem, status: 'published' | 'hidden') => {
    if (!firebaseUser) return;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'reviews', rev.id), {
        status,
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: `REVIEW_${status.toUpperCase()}`,
        targetType: 'review',
        targetId: rev.id,
        summary: `Admin set review "${rev.title}" to ${status}.`,
      });
      await batch.commit();
      onToast('success', `Review marked ${status}.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `reviews/${rev.id}`);
    }
  };

  const removeReview = async (rev: ReviewItem) => {
    if (!firebaseUser) return;
    try {
      await deleteDoc(doc(db, 'reviews', rev.id));
      await writeAuditLog({
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: 'REVIEW_DELETED',
        targetType: 'review',
        targetId: rev.id,
        summary: `Admin deleted review "${rev.title}" by ${rev.authorName}.`,
      });
      onToast('success', 'Review deleted.');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `reviews/${rev.id}`);
    }
  };

  const saveAdminPrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSavingPrefs(true);
    try {
      await updateDoc(doc(db, 'users', firebaseUser.uid), {
        currency: prefCurrency,
        preferredContact: prefContact,
        adminIdNumber: adminIdNumber.trim().slice(0, 60),
        updatedAt: serverTimestamp(),
      });
      onToast('success', 'Admin workspace preferences saved.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${firebaseUser.uid}`);
    } finally {
      setSavingPrefs(false);
    }
  };

  // Derived operational metrics (real Firestore data only)
  const clients = users.filter((u) => u.role === 'client');
  const activeClients = clients.filter((u) => u.status === 'active');
  const pendingClients = clients.filter((u) => u.status === 'pending' || !u.onboardingComplete);
  const suspendedClients = clients.filter((u) => u.status === 'suspended' || u.status === 'disabled');
  const staffMembers = users.filter((u) => u.role === 'staff');
  const premiumMembers = clients.filter((u) => u.tier === 'growth' || u.tier === 'pro');
  const verifiedDepositsVolume = deposits
    .filter((d) => d.status === 'verified')
    .reduce((sum, d) => sum + d.amountUsd, 0);
  const pendingWithdrawals = withdrawals.filter((w) => ['pending', 'approved', 'processing'].includes(w.status));
  const pendingWithdrawalVolume = pendingWithdrawals.reduce((sum, w) => sum + w.amountUsd, 0);
  const paidWithdrawalVolume = withdrawals
    .filter((w) => w.status === 'paid')
    .reduce((sum, w) => sum + w.amountUsd, 0);
  const complaintsList = tickets.filter(
    (t) => t.priority === 'high' || t.category === 'payout' || t.category === 'account',
  );
  const unreadNotifications = notifications.filter((n) => !n.read);

  const filteredClients = clients.filter((u) =>
    `${u.displayName} ${u.email || ''} ${u.handle || ''} ${u.country || ''} ${u.tier}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );

  const navItems: {
    id: AdminDeskTab;
    label: string;
    icon: typeof LayoutDashboard;
    allowed: boolean;
  }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, allowed: true },
    { id: 'clients', label: 'Client Management', icon: Users, allowed: canClients },
    { id: 'post_activation_review', label: 'Client Activation Management', icon: BadgeCheck, allowed: canClients },
    { id: 'registrations', label: 'Client Registrations', icon: ClipboardList, allowed: canClients },
    { id: 'verification', label: 'Account Verification', icon: BadgeCheck, allowed: canClients },
    { id: 'staff', label: 'Staff Management', icon: UserCog, allowed: true },
    { id: 'videos', label: 'Video Management', icon: PlaySquare, allowed: canTasks },
    { id: 'manual_payments', label: 'Manual Payments', icon: CreditCard, allowed: canFinance },
    { id: 'finance', label: 'Finance Management', icon: DollarSign, allowed: canFinance },
    { id: 'reviews', label: 'Client Reviews', icon: Star, allowed: canReviews },
    { id: 'complaints', label: 'Complaints', icon: AlertTriangle, allowed: canSupport },
    { id: 'support', label: 'Support Centre', icon: Headphones, allowed: canSupport },
    { id: 'gmail', label: 'Gmail Support', icon: Mail, allowed: true },
    { id: 'reports', label: 'Reports', icon: FileBarChart2, allowed: canReports },
    { id: 'notifications', label: 'Notifications', icon: Bell, allowed: true },
    { id: 'settings', label: 'Settings', icon: Settings, allowed: true },
    { id: 'security', label: 'Security', icon: Lock, allowed: true },
  ];

  const activePermLabels = STAFF_PERMISSIONS.filter(
    (p) => isSuperAdmin || permissions.includes(p.id),
  );

  const renderTicketList = (list: TicketItem[], emptyText: string) => {
    if (list.length === 0) {
      return (
        <div className="glass-panel rounded-2xl p-10 text-center space-y-2">
          <Headphones className="w-8 h-8 text-[#64748B] mx-auto" />
          <p className="text-sm font-medium text-[#CBD5E1]">{emptyText}</p>
        </div>
      );
    }
    return (
      <div className="glass-panel rounded-2xl divide-y divide-white/[0.06] overflow-hidden">
        {list.map((t) => (
          <div key={t.id} className="p-6 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#F8FAFC]">{t.subject}</h3>
                <p className="text-xs text-[#94A3B8] capitalize">
                  {t.userName} · {t.category.replace('_', ' ')} · {t.priority} priority · {formatDateTime(t.createdAt)}
                </p>
              </div>
              <StatusLabel status={t.status} />
            </div>
            <p className="text-sm text-[#CBD5E1]/90">{t.description}</p>
            <div className="flex flex-col sm:flex-row gap-3 pt-1">
              <input
                type="text"
                placeholder="Write official support reply..."
                value={replyDrafts[t.id] ?? t.adminReply ?? ''}
                onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))}
                className="tp-input flex-1 text-xs py-2"
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void updateTicketStatus(t, 'in_review')}
                  className="glass-btn px-3 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
                >
                  In Review
                </button>
                <button
                  type="button"
                  onClick={() => void updateTicketStatus(t, 'resolved')}
                  className="cta-emerald-glow px-3.5 py-2 text-xs font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] rounded-xl cursor-pointer"
                >
                  Resolve
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  const sidebar = (mobile = false) => {
    const isNarrow = collapsed && !mobile;
    return (
      <div className="flex flex-col h-full bg-[#080F1B]/90 backdrop-blur-xl border-r border-white/[0.08]">
        <div
          className={`h-16 flex items-center border-b border-white/[0.08] shrink-0 ${
            isNarrow ? 'px-3 justify-center' : 'px-5 justify-between'
          }`}
        >
          <BrandMark showWordmark={!isNarrow} size={isNarrow ? 'sm' : 'md'} />
          {mobile && (
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close admin sidebar"
              className="p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {!isNarrow && (
          <div className="px-5 pt-4 pb-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold tracking-wide text-[#00D98B]">ADMIN WORKPLACE</p>
              <p className="text-[11px] text-[#94A3B8] truncate">Operational Management</p>
            </div>
            {!mobile && (
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                aria-label="Collapse sidebar"
                className="p-1 text-[#64748B] hover:text-[#F8FAFC] rounded-lg cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {isNarrow && !mobile && (
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            aria-label="Expand sidebar"
            className="mx-auto mt-3 p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.05] rounded-lg cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        )}

        <nav className="flex-1 px-2.5 py-2 space-y-0.5 overflow-y-auto">
          {navItems
            .filter((n) => n.allowed)
            .map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={isNarrow ? item.label : undefined}
                  onClick={() => {
                    setTab(item.id);
                    setDrawerOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 text-[13px] font-medium rounded-xl transition-colors whitespace-nowrap cursor-pointer ${
                    isNarrow ? 'justify-center' : ''
                  } ${
                    active
                      ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/25'
                      : 'text-[#CBD5E1]/80 hover:bg-white/[0.05] hover:text-[#F8FAFC] border border-transparent'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!isNarrow && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}
        </nav>

        <div className="p-3 border-t border-white/[0.08] space-y-2 shrink-0">
          {!isNarrow && (
            <div className="px-2">
              <p className="text-xs font-medium text-[#F8FAFC] truncate">
                {profile?.displayName || 'Administrator'}
              </p>
              <p className="text-[11px] text-[#94A3B8] truncate">
                {profile?.adminIdNumber || firebaseUser?.email}
              </p>
            </div>
          )}
          {isSuperAdmin && onOpenSuperAdmin && (
            <button
              type="button"
              onClick={onOpenSuperAdmin}
              title="Super Admin Console"
              className="w-full px-2.5 py-2 text-xs font-semibold text-[#C4B5FD] bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 rounded-xl cursor-pointer"
            >
              {isNarrow ? 'SA' : 'Super Admin Console'}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenClientView}
            title="Client Workspace"
            className="glass-btn w-full inline-flex items-center justify-center gap-2 px-2.5 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {!isNarrow && <span>Client Workspace</span>}
          </button>
          <button
            type="button"
            onClick={signOut}
            title="Logout"
            className="w-full inline-flex items-center justify-center gap-2 px-2.5 py-2 text-xs font-medium text-[#94A3B8] hover:text-rose-300 hover:bg-white/[0.04] rounded-xl cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            {!isNarrow && <span>Logout</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex relative overflow-x-clip">
      <AmbientBackdrop />

      <aside
        className={`hidden lg:block sticky top-0 h-screen shrink-0 z-20 transition-all duration-200 ${
          collapsed ? 'w-[76px]' : 'w-64'
        }`}
      >
        {sidebar(false)}
      </aside>

      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#050A12]/75 backdrop-blur-sm"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative w-64 max-w-[85vw] h-full shadow-2xl">{sidebar(true)}</aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col relative z-10">
        <header className="sticky top-0 z-30 h-16 glass-nav px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open admin menu"
              className="lg:hidden p-2 -ml-2 text-[#CBD5E1] hover:bg-white/5 rounded-lg cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-[#94A3B8] truncate">
              <span>Admin Workplace</span>
              <span className="mx-2 text-white/20">/</span>
              <span className="font-semibold text-[#F8FAFC]">
                {navItems.find((i) => i.id === tab)?.label || 'Dashboard'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-[#00D98B]">
              <ShieldCheck className="w-3.5 h-3.5" />
              {profile?.department || 'Operations'}
            </span>
            <button
              type="button"
              onClick={() => setTab('notifications')}
              aria-label="View notifications"
              className="glass-btn relative p-2 rounded-xl text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifications.length > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#00D98B] text-[#050A12] text-[10px] font-bold flex items-center justify-center">
                  {unreadNotifications.length}
                </span>
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 p-5 sm:p-8 max-w-6xl w-full mx-auto space-y-6">
          {tab === 'dashboard' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold text-[#00D98B] tracking-wide uppercase">
                    Operational Management Desk
                  </p>
                  <h1 className="tp-page-title text-[#F8FAFC] mt-0.5">
                    Admin Workplace
                  </h1>
                  <p className="text-sm text-[#94A3B8] mt-1">
                    Daily client operations, verification queues, finance reviews, and support oversight.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadAll()}
                  className="glass-btn px-4 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer shrink-0"
                >
                  Refresh Metrics
                </button>
              </div>

              {/* Client & Staff Metrics */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="glass-card rounded-2xl p-5">
                  <p className="text-xs font-medium text-[#94A3B8]">Total Clients</p>
                  <p className="text-2xl font-bold text-[#F8FAFC] tabular-nums mt-2">
                    {loading ? '—' : clients.length}
                  </p>
                  <p className="text-[11px] text-[#00D98B] mt-1">
                    {activeClients.length} active · {suspendedClients.length} suspended
                  </p>
                </div>
                <div className="glass-card rounded-2xl p-5">
                  <p className="text-xs font-medium text-[#94A3B8]">Pending Onboarding</p>
                  <p className="text-2xl font-bold text-amber-300 tabular-nums mt-2">
                    {loading ? '—' : pendingClients.length}
                  </p>
                  <p className="text-[11px] text-[#94A3B8] mt-1">Awaiting setup or approval</p>
                </div>
                <div className="glass-card rounded-2xl p-5">
                  <p className="text-xs font-medium text-[#94A3B8]">Total Staff</p>
                  <p className="text-2xl font-bold text-[#38BDF8] tabular-nums mt-2">
                    {loading ? '—' : staffMembers.length}
                  </p>
                  <p className="text-[11px] text-[#94A3B8] mt-1">Authorized staff accounts</p>
                </div>
                <div className="glass-card rounded-2xl p-5">
                  <p className="text-xs font-medium text-[#94A3B8]">Premium Members</p>
                  <p className="text-2xl font-bold text-[#C4B5FD] tabular-nums mt-2">
                    {loading ? '—' : premiumMembers.length}
                  </p>
                  <p className="text-[11px] text-[#94A3B8] mt-1">Growth &amp; Pro tiers</p>
                </div>
              </div>

              {/* Finance Overview Strip */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="glass-card rounded-2xl p-5">
                  <p className="text-xs font-medium text-[#94A3B8]">Verified Deposits</p>
                  <p className="text-2xl font-bold text-[#00D98B] tabular-nums mt-2">
                    {loading ? '—' : formatUsd(verifiedDepositsVolume)}
                  </p>
                  <p className="text-[11px] text-[#94A3B8] mt-1">
                    {deposits.filter((d) => d.status === 'pending').length} pending review
                  </p>
                </div>
                <div className="glass-card rounded-2xl p-5">
                  <p className="text-xs font-medium text-[#94A3B8]">Pending Withdrawals</p>
                  <p className="text-2xl font-bold text-amber-300 tabular-nums mt-2">
                    {loading ? '—' : formatUsd(pendingWithdrawalVolume)}
                  </p>
                  <p className="text-[11px] text-[#94A3B8] mt-1">
                    {pendingWithdrawals.length} request{pendingWithdrawals.length === 1 ? '' : 's'} queued
                  </p>
                </div>
                <div className="glass-card rounded-2xl p-5">
                  <p className="text-xs font-medium text-[#94A3B8]">Total Paid Out</p>
                  <p className="text-2xl font-bold text-[#F8FAFC] tabular-nums mt-2">
                    {loading ? '—' : formatUsd(paidWithdrawalVolume)}
                  </p>
                  <p className="text-[11px] text-[#94A3B8] mt-1">Completed client payouts</p>
                </div>
              </div>

              {/* Complaints & Reviews Preview */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="glass-panel rounded-2xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
                    <h2 className="tp-card-title text-[#F8FAFC]">Recent Complaints</h2>
                    {canSupport && (
                      <button type="button" onClick={() => setTab('complaints')} className="text-xs font-medium text-[#38BDF8] hover:underline cursor-pointer">
                        Manage
                      </button>
                    )}
                  </div>
                  {complaintsList.length === 0 ? (
                    <p className="p-8 text-center text-xs text-[#94A3B8]">No complaints recorded yet.</p>
                  ) : (
                    <div className="divide-y divide-white/[0.06]">
                      {complaintsList.slice(0, 4).map((t) => (
                        <div key={t.id} className="px-6 py-3.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#F8FAFC] truncate">{t.subject}</p>
                            <p className="text-xs text-[#94A3B8] truncate">{t.userName} · {t.priority}</p>
                          </div>
                          <StatusLabel status={t.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="glass-panel rounded-2xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
                    <h2 className="tp-card-title text-[#F8FAFC]">Recent Reviews</h2>
                    {canReviews && (
                      <button type="button" onClick={() => setTab('reviews')} className="text-xs font-medium text-[#38BDF8] hover:underline cursor-pointer">
                        Moderate
                      </button>
                    )}
                  </div>
                  {reviews.length === 0 ? (
                    <p className="p-8 text-center text-xs text-[#94A3B8]">No client reviews submitted yet.</p>
                  ) : (
                    <div className="divide-y divide-white/[0.06]">
                      {reviews.slice(0, 4).map((r) => (
                        <div key={r.id} className="px-6 py-3.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#F8FAFC] truncate">{r.title}</p>
                            <p className="text-xs text-[#94A3B8] truncate">{r.authorName} · {r.rating}/5 stars</p>
                          </div>
                          <StatusLabel status={r.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Recent Audit Activity */}
              <div className="glass-panel rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-white/[0.08]">
                  <h2 className="tp-card-title text-[#F8FAFC]">Recent System Activity</h2>
                </div>
                {auditLogs.length === 0 ? (
                  <p className="p-8 text-center text-xs text-[#94A3B8]">No operational audit events yet.</p>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {auditLogs.slice(0, 6).map((log) => (
                      <div key={log.id} className="px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <span className="font-semibold text-[#00D98B] mr-2">{log.action}</span>
                          <span className="text-[#CBD5E1]">{log.summary}</span>
                        </div>
                        <span className="text-[#64748B] tabular-nums shrink-0">
                          {formatDateTime(log.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'clients' && canClients && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Client Management</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Search, review tier levels, and activate or suspend client accounts. Role changes remain restricted to Super Admin.
                </p>
              </div>
              <div className="glass-panel rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h2 className="tp-card-title text-[#F8FAFC]">Client Accounts ({filteredClients.length})</h2>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search clients..."
                      className="tp-input pl-9 py-1.5 text-sm"
                    />
                  </div>
                </div>
                {filteredClients.length === 0 ? (
                  <p className="p-10 text-center text-sm text-[#94A3B8]">No matching client accounts found.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                          <th className="py-3 px-6">Client</th>
                          <th className="py-3 px-4">Type</th>
                          <th className="py-3 px-4">Tier</th>
                          <th className="py-3 px-4">Wallet</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-6 text-right">Controls</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {filteredClients.map((u) => (
                          <tr key={u.uid} className="hover:bg-white/[0.025]">
                            <td className="py-3 px-6">
                              <div className="font-medium text-[#F8FAFC]">{u.displayName}</div>
                              <div className="text-xs text-[#94A3B8]">
                                {u.email || u.handle || 'No email'} · {u.country || 'Unset'}
                              </div>
                            </td>
                            <td className="py-3 px-4 capitalize text-xs text-[#CBD5E1]">
                              {u.accountType || 'individual'}
                            </td>
                            <td className="py-3 px-4">
                              <select
                                value={u.tier}
                                onChange={(e) => void updateUserTier(u, e.target.value as PlanTier)}
                                className="text-xs bg-[#080F1B] text-[#F8FAFC] border border-white/15 rounded-lg px-2 py-1 capitalize"
                              >
                                <option value="starter">Starter</option>
                                <option value="growth">Growth</option>
                                <option value="pro">Pro</option>
                              </select>
                            </td>
                            <td className="py-3 px-4 text-xs text-[#F8FAFC] tabular-nums font-medium">
                              {formatUsd(u.walletBalance)}
                            </td>
                            <td className="py-3 px-4"><StatusLabel status={u.status} /></td>
                            <td className="py-3 px-6 text-right">
                              {isSuperAdmin ? (
                                <button
                                  type="button"
                                  onClick={() => void updateUserStatus(u, u.status === 'active' ? 'suspended' : 'active')}
                                  className="text-xs font-medium text-[#CBD5E1] hover:text-rose-400 underline underline-offset-2 cursor-pointer"
                                >
                                  {u.status === 'active' ? 'Suspend' : 'Reactivate'}
                                </button>
                              ) : (
                                <span className="text-[11px] text-[#64748B]">Super Admin only</span>
                              )}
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

          {tab === 'registrations' && canClients && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Client Registrations</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Clients with incomplete onboarding steps or accounts awaiting review.
                </p>
              </div>
              <div className="glass-panel rounded-2xl overflow-hidden">
                {pendingClients.length === 0 ? (
                  <p className="p-10 text-center text-sm text-[#94A3B8]">
                    All registered clients have completed onboarding.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                          <th className="py-3 px-6">Client</th>
                          <th className="py-3 px-4">Location</th>
                          <th className="py-3 px-4">Step</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-6 text-right">Registered</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {pendingClients.map((u) => (
                          <tr key={u.uid} className="hover:bg-white/[0.025]">
                            <td className="py-3 px-6">
                              <div className="font-medium text-[#F8FAFC]">{u.displayName}</div>
                              <div className="text-xs text-[#94A3B8]">{u.email}</div>
                            </td>
                            <td className="py-3 px-4 text-xs text-[#CBD5E1]">
                              {[u.city, u.county, u.country].filter(Boolean).join(', ') || 'Not entered'}
                            </td>
                            <td className="py-3 px-4 text-xs text-[#38BDF8] tabular-nums">
                              Step {u.onboardingStep || 1} of 5
                            </td>
                            <td className="py-3 px-4"><StatusLabel status={u.status} /></td>
                            <td className="py-3 px-6 text-right text-xs text-[#94A3B8] tabular-nums">
                              {formatDateTime(u.createdAt)}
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

          {tab === 'post_activation_review' && canClients && (
            <ClientActivationManagement onToast={onToast} />
          )}

          {tab === 'verification' && canClients && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Account Verification</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Compliance check across email verification, onboarding status, and policy acceptance.
                </p>
              </div>
              <div className="glass-panel rounded-2xl overflow-hidden">
                {clients.length === 0 ? (
                  <p className="p-10 text-center text-sm text-[#94A3B8]">No client accounts available yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                          <th className="py-3 px-6">Client</th>
                          <th className="py-3 px-4">Email Verified</th>
                          <th className="py-3 px-4">Onboarding</th>
                          <th className="py-3 px-4">Terms / Privacy</th>
                          <th className="py-3 px-6 text-right">Accuracy</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {clients.map((u) => (
                          <tr key={u.uid} className="hover:bg-white/[0.025] text-xs">
                            <td className="py-3 px-6">
                              <div className="font-medium text-sm text-[#F8FAFC]">{u.displayName}</div>
                              <div className="text-[#94A3B8]">{u.email}</div>
                            </td>
                            <td className="py-3 px-4">
                              <span className={u.emailVerified ? 'text-[#00D98B] font-semibold' : 'text-amber-300'}>
                                {u.emailVerified ? 'Verified' : 'Pending'}
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              <span className={u.onboardingComplete ? 'text-[#00D98B] font-semibold' : 'text-amber-300'}>
                                {u.onboardingComplete ? 'Complete' : `Step ${u.onboardingStep || 1}/5`}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-[#CBD5E1]">
                              {u.termsAccepted && u.privacyAccepted
                                ? `Accepted (${u.termsVersion || 'v1.0'})`
                                : 'Pending'}
                            </td>
                            <td className="py-3 px-6 text-right text-[#CBD5E1]">
                              {u.accuracyConfirmed ? 'Confirmed' : 'Pending'}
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

          {tab === 'staff' && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Staff Management</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Operational directory of active staff accounts. Issuing new staff invitations and changing roles requires Super Admin authority.
                </p>
              </div>
              <div className="glass-panel rounded-2xl overflow-hidden">
                {staffMembers.length === 0 ? (
                  <p className="p-10 text-center text-sm text-[#94A3B8]">
                    No staff accounts have claimed invitations yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                          <th className="py-3 px-6">Staff Member</th>
                          <th className="py-3 px-4">Staff ID</th>
                          <th className="py-3 px-4">Department</th>
                          <th className="py-3 px-4">Position</th>
                          <th className="py-3 px-6 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {staffMembers.map((s) => (
                          <tr key={s.uid} className="hover:bg-white/[0.025]">
                            <td className="py-3 px-6">
                              <div className="font-medium text-[#F8FAFC]">{s.displayName}</div>
                              <div className="text-xs text-[#94A3B8]">{s.email}</div>
                            </td>
                            <td className="py-3 px-4 text-xs text-[#38BDF8]">{s.staffIdNumber || 'Unset'}</td>
                            <td className="py-3 px-4 text-xs text-[#CBD5E1]">{s.department || 'Operations'}</td>
                            <td className="py-3 px-4 text-xs text-[#CBD5E1]">{s.position || 'Staff'}</td>
                            <td className="py-3 px-6 text-right"><StatusLabel status={s.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'videos' && canTasks && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="tp-page-title text-[#F8FAFC]">Video Management</h1>
                  <p className="text-sm text-[#94A3B8] mt-1">
                    Publish, pause, or activate sponsored video tasks available to clients.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTaskForm((v) => !v)}
                  className="cta-emerald-glow inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] rounded-xl cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Campaign
                </button>
              </div>
              {showTaskForm && (
                <form onSubmit={handleCreateTask} className="glass-panel rounded-2xl p-6 space-y-4">
                  <h2 className="tp-card-title text-[#F8FAFC]">Publish New Video Task</h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <input required placeholder="Campaign Title" value={title} onChange={(e) => setTitle(e.target.value)} className="tp-input" />
                    <input required placeholder="Sponsor Brand" value={brand} onChange={(e) => setBrand(e.target.value)} className="tp-input" />
                    <select value={category} onChange={(e) => setCategory(e.target.value as VideoCategory)} className="tp-input">
                      {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <select value={minTier} onChange={(e) => setMinTier(e.target.value as PlanTier)} className="tp-input">
                      <option value="starter">Starter &amp; Above</option>
                      <option value="growth">Growth &amp; Pro</option>
                      <option value="pro">Pro Only</option>
                    </select>
                    <input type="number" min="5" max="600" placeholder="Duration (seconds)" value={durationSeconds} onChange={(e) => setDurationSeconds(e.target.value)} className="tp-input tabular-nums" />
                    <input type="number" min="0.1" step="0.05" max="50" placeholder="Reward USD" value={rewardUsd} onChange={(e) => setRewardUsd(e.target.value)} className="tp-input tabular-nums" />
                    <textarea required rows={2} placeholder="Short description..." value={description} onChange={(e) => setDescription(e.target.value)} className="tp-input md:col-span-2" />
                  </div>
                  <div className="flex justify-end gap-3">
                    <button type="button" onClick={() => setShowTaskForm(false)} className="glass-btn px-4 py-2 text-xs font-medium text-[#CBD5E1] rounded-xl cursor-pointer">
                      Cancel
                    </button>
                    <button type="submit" disabled={creatingTask} className="cta-emerald-glow px-5 py-2 text-xs font-semibold text-[#050A12] bg-[#00D98B] rounded-xl cursor-pointer">
                      {creatingTask ? 'Publishing...' : 'Publish Campaign'}
                    </button>
                  </div>
                </form>
              )}
              <div className="glass-panel rounded-2xl overflow-hidden">
                {tasks.length === 0 ? (
                  <p className="p-10 text-center text-sm text-[#94A3B8]">No video campaigns published yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                          <th className="py-3 px-6">Campaign</th>
                          <th className="py-3 px-4">Min Tier</th>
                          <th className="py-3 px-4">Reward</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-6 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {tasks.map((t) => (
                          <tr key={t.id} className="hover:bg-white/[0.025]">
                            <td className="py-3 px-6">
                              <div className="font-medium text-[#F8FAFC]">{t.title}</div>
                              <div className="text-xs text-[#94A3B8]">{t.brand} · {t.durationSeconds}s</div>
                            </td>
                            <td className="py-3 px-4 capitalize text-xs text-[#CBD5E1]">{t.minTier}</td>
                            <td className="py-3 px-4 text-xs text-[#00D98B] tabular-nums font-semibold">{formatUsd(t.rewardUsd)}</td>
                            <td className="py-3 px-4"><StatusLabel status={t.active ? 'active' : 'hidden'} /></td>
                            <td className="py-3 px-6 text-right">
                              <button type="button" onClick={() => void toggleTaskActive(t)} className="text-xs font-medium text-[#CBD5E1] hover:text-[#00D98B] underline underline-offset-2 cursor-pointer">
                                {t.active ? 'Pause' : 'Activate'}
                              </button>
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

          {tab === 'manual_payments' && canFinance && <ManualPaymentsAdmin onToast={onToast} />}

          {tab === 'finance' && canFinance && <AdminFinance onToast={onToast} />}

          {tab === 'reviews' && canReviews && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Client Reviews</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Approve, hide, or delete client testimonials submitted for the public homepage.
                </p>
              </div>
              <div className="glass-panel rounded-2xl overflow-hidden">
                {reviews.length === 0 ? (
                  <p className="p-10 text-center text-sm text-[#94A3B8]">No client reviews submitted yet.</p>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {reviews.map((rev) => (
                      <div key={rev.id} className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
                        <div className="max-w-2xl">
                          <div className="flex items-center gap-3 mb-1">
                            <h3 className="text-sm font-semibold text-[#F8FAFC]">{rev.title}</h3>
                            <StatusLabel status={rev.status} />
                          </div>
                          <p className="text-xs text-[#CBD5E1]/85 mb-1.5">{rev.body}</p>
                          <p className="text-xs text-[#64748B]">{rev.authorName} · {rev.rating}/5 stars · {formatDateTime(rev.createdAt)}</p>
                        </div>
                        <div className="flex items-center gap-3 text-xs font-medium shrink-0">
                          {rev.status !== 'published' && (
                            <button type="button" onClick={() => void moderateReview(rev, 'published')} className="text-[#00D98B] hover:underline cursor-pointer">Publish</button>
                          )}
                          {rev.status !== 'hidden' && (
                            <button type="button" onClick={() => void moderateReview(rev, 'hidden')} className="text-[#CBD5E1] hover:underline cursor-pointer">Hide</button>
                          )}
                          <button type="button" onClick={() => void removeReview(rev)} className="text-rose-400 hover:underline cursor-pointer">Delete</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'complaints' && canSupport && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Complaints</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  High-priority, payout, and account complaints escalated for administrative review.
                </p>
              </div>
              {renderTicketList(complaintsList, 'No escalated complaints submitted yet.')}
            </div>
          )}

          {tab === 'support' && canSupport && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Support Centre</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Complete queue of client support tickets and official resolution replies.
                </p>
              </div>
              {renderTicketList(tickets, 'No support tickets submitted yet.')}
            </div>
          )}

          {tab === 'gmail' && (
            <UnifiedEmailCentre
              onToast={onToast}
              initialSection="mailbox"
              title="Admin Email Centre"
              subtitle="Connect your authorized Google account to manage client inquiries and automated emails."
            />
          )}

          {tab === 'reports' && canReports && <AdminReports />}

          {tab === 'notifications' && <NotificationsView onToast={onToast} canBroadcast={true} />}

          {tab === 'settings' && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Admin Settings</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Personal Admin Workplace preferences. Global fee, branding, and maintenance controls are restricted to Super Admin.
                </p>
              </div>
              <form onSubmit={saveAdminPrefs} className="glass-panel rounded-2xl p-6 max-w-xl space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Administrator ID</label>
                  <input value={adminIdNumber} onChange={(e) => setAdminIdNumber(e.target.value)} maxLength={60} placeholder="e.g. ADM-001" className="tp-input" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Currency Display</label>
                  <select value={prefCurrency} onChange={(e) => setPrefCurrency(e.target.value as CurrencyCode)} className="tp-input">
                    {Object.entries(CURRENCY_CONFIG).map(([code, meta]) => (
                      <option key={code} value={code}>{code} — {meta.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Preferred Contact Channel</label>
                  <select value={prefContact} onChange={(e) => setPrefContact(e.target.value)} className="tp-input">
                    <option value="Email">Email</option>
                    <option value="Phone">Phone</option>
                    <option value="WhatsApp">WhatsApp</option>
                    <option value="SMS">SMS</option>
                  </select>
                </div>
                <div className="flex justify-end pt-2">
                  <button type="submit" disabled={savingPrefs} className="cta-emerald-glow px-5 py-2.5 rounded-xl bg-[#00D98B] text-[#050A12] text-sm font-semibold cursor-pointer">
                    {savingPrefs ? 'Saving...' : 'Save Preferences'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Security &amp; Access</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Inspect your assigned admin permissions, verified session identity, and Gmail token status.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="glass-card rounded-2xl p-5 space-y-2">
                  <p className="text-xs font-semibold text-[#00D98B]">Verified Admin Session</p>
                  <p className="text-sm font-semibold text-[#F8FAFC] truncate">{firebaseUser?.email}</p>
                  <p className="text-xs text-[#94A3B8]">
                    UID: {firebaseUser?.uid.slice(0, 14)}... · Last login: {formatDateTime(profile?.lastLoginAt)}
                  </p>
                </div>
                <div className="glass-card rounded-2xl p-5 space-y-3">
                  <div>
                    <p className="text-xs font-semibold text-[#38BDF8]">Gmail Session Token</p>
                    <p className="text-sm font-semibold text-[#F8FAFC] mt-1">
                      {gmailAccessToken ? 'Connected (in memory only)' : 'Not connected'}
                    </p>
                  </div>
                  {gmailAccessToken && (
                    <button
                      type="button"
                      onClick={() => {
                        disconnectGmail();
                        onToast('success', 'Gmail session disconnected.');
                      }}
                      className="glass-btn px-3.5 py-2 text-xs font-medium text-rose-300 rounded-xl cursor-pointer"
                    >
                      Disconnect Gmail
                    </button>
                  )}
                </div>
              </div>
              <div className="glass-panel rounded-2xl p-6 space-y-3">
                <h2 className="tp-card-title text-[#F8FAFC]">Assigned Operational Permissions</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {activePermLabels.map((p) => (
                    <div key={p.id} className="glass-card rounded-xl p-3.5">
                      <p className="text-xs font-semibold text-[#00D98B]">{p.label}</p>
                      <p className="text-[11px] text-[#94A3B8] mt-1">{p.description}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
