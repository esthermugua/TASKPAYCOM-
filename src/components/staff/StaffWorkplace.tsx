import { useCallback, useEffect, useState } from 'react';
import {
  collection,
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
  Activity,
  AlertTriangle,
  Bell,
  Briefcase,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Headphones,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
  Menu,
  PlaySquare,
  Settings,
  ShieldCheck,
  Star,
  UserCheck,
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
import { attachAuditLog } from '../../lib/audit';
import { formatDateTime, formatDuration, formatUsd, makeId } from '../../lib/format';
import type {
  NotificationItem,
  ReviewItem,
  TicketItem,
  TicketStatus,
  VideoTask,
} from '../../types';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';
import { StatusLabel } from '../StatusLabel';
import { NotificationsView } from '../shared/NotificationsView';
import { ProfileSecurityView } from '../shared/ProfileSecurityView';
import { GmailSupportView } from '../shared/GmailSupportView';
import { ClientActivationManagement } from '../admin/ClientActivationManagement';

type StaffTab =
  | 'dashboard'
  | 'profile'
  | 'department'
  | 'client_activations'
  | 'tasks'
  | 'support'
  | 'complaints'
  | 'reviews'
  | 'gmail'
  | 'notifications'
  | 'activity'
  | 'settings'
  | 'security';

interface StaffWorkplaceProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  onOpenClientView: () => void;
}

export function StaffWorkplace({ onToast, onOpenClientView }: StaffWorkplaceProps) {
  const {
    firebaseUser,
    profile,
    hasPermission,
    gmailAccessToken,
    disconnectGmail,
    signOut,
  } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  const canSupport = hasPermission('manage_support');
  const canReviews = hasPermission('moderate_reviews') || hasPermission('manage_support');
  const canTasks = hasPermission('manage_tasks');
  const canActivateClients =
    hasPermission('review_assigned_clients') || hasPermission('activate_any_client');

  const [tab, setTab] = useState<StaffTab>('dashboard');
  const [loadingData, setLoadingData] = useState(true);

  const [tasks, setTasks] = useState<VideoTask[]>([]);
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  // Video task creation state
  const [title, setTitle] = useState('');
  const [brand, setBrand] = useState('');
  const [category, setCategory] = useState<VideoCategory>('Fintech');
  const [durationSeconds, setDurationSeconds] = useState('18');
  const [rewardUsd, setRewardUsd] = useState('1.50');
  const [minTier, setMinTier] = useState<PlanTier>('starter');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);

  // Staff settings state
  const [prefCurrency, setPrefCurrency] = useState<CurrencyCode>(profile?.currency || 'USD');
  const [prefContact, setPrefContact] = useState(profile?.preferredContact || 'Email');
  const [savingPrefs, setSavingPrefs] = useState(false);

  useEffect(() => {
    if (profile) {
      setPrefCurrency(profile.currency || 'USD');
      setPrefContact(profile.preferredContact || 'Email');
    }
  }, [profile]);

  const loadWorkspaceData = useCallback(async () => {
    if (!firebaseUser) return;
    setLoadingData(true);
    try {
      const promises: Promise<void>[] = [];

      if (canTasks) {
        promises.push(
          getDocs(query(collection(db, 'videoTasks'), limit(50))).then((snap) => {
            setTasks(snap.docs.map((d) => d.data() as VideoTask));
          }),
        );
      }

      if (canSupport) {
        promises.push(
          getDocs(query(collection(db, 'tickets'), limit(100))).then((snap) => {
            const list = snap.docs.map((d) => d.data() as TicketItem);
            list.sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setTickets(list);
          }),
        );
      }

      if (canReviews) {
        promises.push(
          getDocs(query(collection(db, 'reviews'), limit(100))).then((snap) => {
            const list = snap.docs.map((d) => d.data() as ReviewItem);
            list.sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setReviews(list);
          }),
        );
      }

      promises.push(
        Promise.all([
          getDocs(query(collection(db, 'notifications'), where('userId', '==', firebaseUser.uid), limit(25))),
          getDocs(query(collection(db, 'notifications'), where('targetRole', '==', 'staff'), limit(25))),
          getDocs(query(collection(db, 'notifications'), where('targetRole', '==', 'all'), limit(25))),
        ]).then(([uSnap, rSnap, aSnap]) => {
          const map = new Map<string, NotificationItem>();
          [...uSnap.docs, ...rSnap.docs, ...aSnap.docs].forEach((d) => {
            const item = d.data() as NotificationItem;
            map.set(item.id, item);
          });
          const merged = Array.from(map.values());
          merged.sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
          setNotifications(merged);
        }).catch(() => {
          setNotifications([]);
        }),
      );

      await Promise.all(promises);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'staff_workspace');
    } finally {
      setLoadingData(false);
    }
  }, [firebaseUser, canTasks, canSupport, canReviews]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  const createTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setCreating(true);
    const id = makeId('task');
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'videoTasks', id), {
        id,
        title: title.trim().slice(0, 120),
        brand: brand.trim().slice(0, 80),
        category,
        durationSeconds: Math.max(5, Math.min(600, Number(durationSeconds) || 18)),
        rewardUsd: Math.max(0.1, Math.min(50, Number(rewardUsd) || 1)),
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
        actorEmail: firebaseUser.email || 'staff',
        action: 'TASK_CREATED_BY_STAFF',
        targetType: 'videoTask',
        targetId: id,
        summary: `Staff created video campaign "${title.trim()}".`,
      });
      await batch.commit();
      setTitle('');
      setBrand('');
      setDescription('');
      onToast('success', 'Video campaign published.');
      await loadWorkspaceData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `videoTasks/${id}`);
    } finally {
      setCreating(false);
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
        actorEmail: firebaseUser.email || 'staff',
        action: 'TOGGLE_TASK_BY_STAFF',
        targetType: 'videoTask',
        targetId: task.id,
        summary: `${!task.active ? 'Activated' : 'Paused'} campaign "${task.title}".`,
      });
      await batch.commit();
      onToast('success', `Campaign ${!task.active ? 'activated' : 'paused'}.`);
      await loadWorkspaceData();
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
        actorEmail: firebaseUser.email || 'staff',
        action: `TICKET_${nextStatus.toUpperCase()}`,
        targetType: 'ticket',
        targetId: t.id,
        summary: `Staff updated ticket "${t.subject}" to ${nextStatus}.`,
      });
      await batch.commit();
      onToast('success', `Ticket marked ${nextStatus.replace('_', ' ')}.`);
      await loadWorkspaceData();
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
        actorEmail: firebaseUser.email || 'staff',
        action: `REVIEW_${status.toUpperCase()}`,
        targetType: 'review',
        targetId: rev.id,
        summary: `Staff set review "${rev.title}" to ${status}.`,
      });
      await batch.commit();
      onToast('success', `Review marked ${status}.`);
      await loadWorkspaceData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `reviews/${rev.id}`);
    }
  };

  const savePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSavingPrefs(true);
    try {
      await updateDoc(doc(db, 'users', firebaseUser.uid), {
        currency: prefCurrency,
        preferredContact: prefContact,
        updatedAt: serverTimestamp(),
      });
      onToast('success', 'Workspace preferences saved.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${firebaseUser.uid}`);
    } finally {
      setSavingPrefs(false);
    }
  };

  const navItems: { id: StaffTab; label: string; icon: typeof Briefcase; allowed: boolean }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, allowed: true },
    { id: 'profile', label: 'My Profile', icon: UserCheck, allowed: true },
    { id: 'department', label: 'My Department', icon: Building2, allowed: true },
    { id: 'client_activations', label: 'Assigned Activations', icon: ShieldCheck, allowed: canActivateClients },
    { id: 'tasks', label: 'Assigned Tasks', icon: PlaySquare, allowed: true },
    { id: 'support', label: 'Customer Support', icon: Headphones, allowed: canSupport },
    { id: 'complaints', label: 'Complaints Assigned', icon: AlertTriangle, allowed: canSupport },
    { id: 'reviews', label: 'Reviews Management', icon: Star, allowed: canReviews },
    { id: 'gmail', label: 'Gmail Support', icon: Mail, allowed: true },
    { id: 'notifications', label: 'Notifications', icon: Bell, allowed: true },
    { id: 'activity', label: 'Activity History', icon: Activity, allowed: true },
    { id: 'settings', label: 'Settings', icon: Settings, allowed: true },
    { id: 'security', label: 'Security', icon: Lock, allowed: true },
  ];

  const assignedPermLabels = STAFF_PERMISSIONS.filter((p) => hasPermission(p.id));
  const pendingTickets = tickets.filter((t) => t.status === 'open' || t.status === 'in_review');
  const completedTickets = tickets.filter((t) => t.status === 'resolved' || t.status === 'closed');
  const complaintsList = tickets.filter(
    (t) => t.priority === 'high' || t.category === 'payout' || t.category === 'account',
  );
  const supportQueue = tickets.filter(
    (t) => !(t.priority === 'high' || t.category === 'payout' || t.category === 'account'),
  );
  const unreadNotifications = notifications.filter((n) => !n.read);
  const myResolvedTickets = tickets.filter(
    (t) =>
      t.resolvedBy &&
      firebaseUser?.email &&
      t.resolvedBy.toLowerCase() === firebaseUser.email.toLowerCase(),
  );

  const initials = (profile?.displayName || firebaseUser?.email || 'S')
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const renderTicketList = (list: TicketItem[], emptyMessage: string) => {
    if (list.length === 0) {
      return (
        <div className="glass-panel rounded-2xl p-10 text-center space-y-2">
          <Headphones className="w-8 h-8 text-[#64748B] mx-auto" />
          <p className="text-sm font-medium text-[#CBD5E1]">{emptyMessage}</p>
        </div>
      );
    }
    return (
      <div className="glass-panel rounded-2xl divide-y divide-white/[0.06] overflow-hidden">
        {list.map((t) => (
          <div key={t.id} className="p-6 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[#F8FAFC]">{t.subject}</h3>
                <p className="text-xs text-[#94A3B8] capitalize">
                  {t.userName} · {t.category.replace('_', ' ')} · {t.priority} priority · {formatDateTime(t.createdAt)}
                </p>
              </div>
              <StatusLabel status={t.status} />
            </div>
            <p className="text-sm text-[#CBD5E1]/90 leading-relaxed">{t.description}</p>
            <div className="flex flex-col sm:flex-row gap-3 pt-1">
              <input
                type="text"
                placeholder="Write official staff reply..."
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
              aria-label="Close staff sidebar"
              className="p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {!isNarrow && (
          <div className="px-5 pt-4 pb-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold tracking-wide text-[#38BDF8]">STAFF WORKPLACE</p>
              <p className="text-[11px] text-[#94A3B8] truncate">
                {profile?.department || 'Operations'}
              </p>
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
                      ? 'bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/25'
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
                {profile?.displayName || 'Staff Member'}
              </p>
              <p className="text-[11px] text-[#94A3B8] truncate">
                {profile?.staffIdNumber || firebaseUser?.email}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={onOpenClientView}
            title="Client Workspace"
            className="glass-btn w-full px-2.5 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            {isNarrow ? 'C' : 'Client Workspace'}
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
              aria-label="Open staff menu"
              className="lg:hidden p-2 -ml-2 text-[#CBD5E1] hover:bg-white/5 rounded-lg cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-[#94A3B8] truncate">
              <span>Staff Workplace</span>
              <span className="mx-2 text-white/20">/</span>
              <span className="font-semibold text-[#F8FAFC]">
                {navItems.find((i) => i.id === tab)?.label || 'Dashboard'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-[#38BDF8]">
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
              {/* Welcome Identity Card */}
              <div className="glass-panel rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center gap-5">
                <div className="w-16 h-16 rounded-2xl overflow-hidden bg-[#38BDF8]/15 border border-[#38BDF8]/30 flex items-center justify-center shrink-0">
                  {profile?.photoURL ? (
                    <img
                      src={profile.photoURL}
                      alt={profile.displayName || 'Staff'}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-xl font-bold text-[#38BDF8]">{initials}</span>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-[#38BDF8] tracking-wide uppercase">
                    Staff Operations Desk
                  </p>
                  <h1 className="tp-page-title text-[#F8FAFC] mt-0.5 truncate">
                    Welcome, {profile?.preferredName || profile?.displayName || 'Staff Member'}
                  </h1>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#94A3B8] mt-1.5">
                    <span>ID: <span className="text-[#F8FAFC] font-medium">{profile?.staffIdNumber || 'Pending assignment'}</span></span>
                    <span>Department: <span className="text-[#F8FAFC] font-medium">{profile?.department || 'General Operations'}</span></span>
                    <span>Position: <span className="text-[#F8FAFC] font-medium">{profile?.position || 'Operations Staff'}</span></span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('profile')}
                  className="glass-btn px-4 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl shrink-0 cursor-pointer"
                >
                  Edit Profile
                </button>
              </div>

              {/* KPI Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="glass-card rounded-2xl p-5">
                  <div className="flex items-center justify-between text-xs text-[#94A3B8]">
                    <span>Pending Duties</span>
                    <Clock className="w-4 h-4 text-amber-300" />
                  </div>
                  <p className="text-2xl font-bold text-[#F8FAFC] tabular-nums mt-2">
                    {loadingData ? '—' : pendingTickets.length}
                  </p>
                  <p className="text-[11px] text-[#94A3B8] mt-1">Open &amp; in-review tickets</p>
                </div>
                <div className="glass-card rounded-2xl p-5">
                  <div className="flex items-center justify-between text-xs text-[#94A3B8]">
                    <span>Completed</span>
                    <CheckCircle2 className="w-4 h-4 text-[#00D98B]" />
                  </div>
                  <p className="text-2xl font-bold text-[#00D98B] tabular-nums mt-2">
                    {loadingData ? '—' : completedTickets.length}
                  </p>
                  <p className="text-[11px] text-[#94A3B8] mt-1">Resolved &amp; closed requests</p>
                </div>
                <div className="glass-card rounded-2xl p-5">
                  <div className="flex items-center justify-between text-xs text-[#94A3B8]">
                    <span>Assigned Complaints</span>
                    <AlertTriangle className="w-4 h-4 text-rose-400" />
                  </div>
                  <p className="text-2xl font-bold text-[#F8FAFC] tabular-nums mt-2">
                    {loadingData ? '—' : complaintsList.length}
                  </p>
                  <p className="text-[11px] text-[#94A3B8] mt-1">High-priority / payout / account</p>
                </div>
                <div className="glass-card rounded-2xl p-5">
                  <div className="flex items-center justify-between text-xs text-[#94A3B8]">
                    <span>New Notifications</span>
                    <Bell className="w-4 h-4 text-[#38BDF8]" />
                  </div>
                  <p className="text-2xl font-bold text-[#38BDF8] tabular-nums mt-2">
                    {loadingData ? '—' : unreadNotifications.length}
                  </p>
                  <p className="text-[11px] text-[#94A3B8] mt-1">Unread staff alerts</p>
                </div>
              </div>

              {/* Assigned Responsibilities & Support Preview */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-4">
                  <h2 className="tp-card-title text-[#F8FAFC]">Assigned Responsibilities</h2>
                  {assignedPermLabels.length === 0 ? (
                    <p className="text-xs text-[#94A3B8] leading-relaxed">
                      No operational modules are currently assigned to your staff account. Contact Super Admin to receive department permissions.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {assignedPermLabels.map((perm) => (
                        <div key={perm.id} className="glass-card rounded-xl p-3.5">
                          <p className="text-xs font-semibold text-[#00D98B]">{perm.label}</p>
                          <p className="text-[11px] text-[#94A3B8] mt-1">{perm.description}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="lg:col-span-7 glass-panel rounded-2xl overflow-hidden flex flex-col">
                  <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
                    <h2 className="tp-card-title text-[#F8FAFC]">Active Support Queue</h2>
                    {canSupport && (
                      <button
                        type="button"
                        onClick={() => setTab('support')}
                        className="text-xs font-medium text-[#38BDF8] hover:underline cursor-pointer"
                      >
                        Open Queue
                      </button>
                    )}
                  </div>
                  {!canSupport ? (
                    <div className="p-8 text-center text-xs text-[#94A3B8]">
                      Support queue access is not assigned to your role permissions.
                    </div>
                  ) : pendingTickets.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#94A3B8]">
                      No pending support tickets right now.
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.06]">
                      {pendingTickets.slice(0, 5).map((t) => (
                        <div key={t.id} className="px-6 py-3.5 flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#F8FAFC] truncate">{t.subject}</p>
                            <p className="text-xs text-[#94A3B8] capitalize truncate">
                              {t.userName} · {t.category.replace('_', ' ')} · {t.priority}
                            </p>
                          </div>
                          <StatusLabel status={t.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Recent Activity */}
              <div className="glass-panel rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
                  <h2 className="tp-card-title text-[#F8FAFC]">Recent Staff Activity</h2>
                  <button
                    type="button"
                    onClick={() => setTab('activity')}
                    className="text-xs font-medium text-[#38BDF8] hover:underline cursor-pointer"
                  >
                    View All
                  </button>
                </div>
                {notifications.length === 0 && myResolvedTickets.length === 0 ? (
                  <p className="p-8 text-center text-xs text-[#94A3B8]">
                    No recent staff activity recorded yet.
                  </p>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {notifications.slice(0, 4).map((n) => (
                      <div key={n.id} className="px-6 py-3.5 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#F8FAFC] truncate">{n.title}</p>
                          <p className="text-xs text-[#94A3B8] truncate">{n.message}</p>
                        </div>
                        <span className="text-[11px] text-[#64748B] shrink-0 tabular-nums">
                          {formatDateTime(n.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'profile' && <ProfileSecurityView onToast={onToast} />}

          {tab === 'department' && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">My Department</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Your assigned operational unit, job role, and verified access scope.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="glass-card rounded-2xl p-5">
                  <p className="text-xs text-[#94A3B8]">Department</p>
                  <p className="text-lg font-semibold text-[#F8FAFC] mt-1">
                    {profile?.department || 'General Operations'}
                  </p>
                </div>
                <div className="glass-card rounded-2xl p-5">
                  <p className="text-xs text-[#94A3B8]">Position</p>
                  <p className="text-lg font-semibold text-[#F8FAFC] mt-1">
                    {profile?.position || 'Operations Staff'}
                  </p>
                </div>
                <div className="glass-card rounded-2xl p-5">
                  <p className="text-xs text-[#94A3B8]">Staff ID</p>
                  <p className="text-lg font-semibold text-[#38BDF8] mt-1">
                    {profile?.staffIdNumber || 'Not yet assigned'}
                  </p>
                </div>
              </div>
              <div className="glass-panel rounded-2xl p-6 space-y-4">
                <h2 className="tp-card-title text-[#F8FAFC]">Authorized Module Scope</h2>
                {assignedPermLabels.length === 0 ? (
                  <p className="text-sm text-[#94A3B8]">
                    Your department currently grants read-only access to your profile, Gmail Support, and notifications.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {assignedPermLabels.map((perm) => (
                      <div key={perm.id} className="glass-card rounded-xl p-4">
                        <p className="text-sm font-semibold text-[#00D98B]">{perm.label}</p>
                        <p className="text-xs text-[#94A3B8] mt-1">{perm.description}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'tasks' && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Assigned Tasks</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Manage authorized video campaign tasks and review your active staff checklist.
                </p>
              </div>
              {!canTasks ? (
                <div className="glass-panel rounded-2xl p-10 text-center space-y-2">
                  <PlaySquare className="w-8 h-8 text-[#64748B] mx-auto" />
                  <p className="text-sm font-medium text-[#CBD5E1]">No campaign publishing permission</p>
                  <p className="text-xs text-[#94A3B8]">
                    Your account can still handle authorized support, review, and Gmail tasks assigned to your department.
                  </p>
                </div>
              ) : (
                <>
                  <form onSubmit={createTask} className="glass-panel rounded-2xl p-6 space-y-4">
                    <h2 className="tp-card-title text-[#F8FAFC]">Publish Sponsored Video Task</h2>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <input
                        required
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="Campaign title"
                        className="tp-input"
                      />
                      <input
                        required
                        value={brand}
                        onChange={(e) => setBrand(e.target.value)}
                        placeholder="Brand name"
                        className="tp-input"
                      />
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value as VideoCategory)}
                        className="tp-input"
                      >
                        {CATEGORIES.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min="5"
                        max="600"
                        value={durationSeconds}
                        onChange={(e) => setDurationSeconds(e.target.value)}
                        placeholder="Duration (sec)"
                        className="tp-input"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0.1"
                        max="50"
                        value={rewardUsd}
                        onChange={(e) => setRewardUsd(e.target.value)}
                        placeholder="Reward USD"
                        className="tp-input"
                      />
                      <select
                        value={minTier}
                        onChange={(e) => setMinTier(e.target.value as PlanTier)}
                        className="tp-input"
                      >
                        <option value="starter">Starter+</option>
                        <option value="growth">Growth+</option>
                        <option value="pro">Pro only</option>
                      </select>
                    </div>
                    <textarea
                      required
                      rows={2}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Short campaign description..."
                      className="tp-input"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={creating}
                        className="cta-emerald-glow px-5 py-2.5 rounded-xl bg-[#00D98B] text-[#050A12] text-sm font-semibold cursor-pointer"
                      >
                        {creating ? 'Publishing...' : 'Publish Task'}
                      </button>
                    </div>
                  </form>

                  <div className="glass-panel rounded-2xl overflow-hidden">
                    <div className="px-6 py-4 border-b border-white/[0.08]">
                      <h2 className="tp-card-title text-[#F8FAFC]">Active Campaigns ({tasks.length})</h2>
                    </div>
                    {tasks.length === 0 ? (
                      <p className="p-8 text-center text-xs text-[#94A3B8]">
                        No video campaigns published yet.
                      </p>
                    ) : (
                      <div className="divide-y divide-white/[0.06]">
                        {tasks.map((t) => (
                          <div key={t.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-sm">
                            <div>
                              <p className="font-semibold text-[#F8FAFC]">{t.title}</p>
                              <p className="text-xs text-[#94A3B8]">
                                {t.brand} · {t.category} · {formatDuration(t.durationSeconds)} · {t.minTier}
                              </p>
                            </div>
                            <div className="flex items-center gap-4">
                              <span className="text-xs font-semibold text-[#00D98B] tabular-nums">
                                {formatUsd(t.rewardUsd)}
                              </span>
                              <StatusLabel status={t.active ? 'active' : 'hidden'} />
                              <button
                                type="button"
                                onClick={() => void toggleTaskActive(t)}
                                className="text-xs font-medium text-[#CBD5E1] hover:text-[#38BDF8] underline underline-offset-2 cursor-pointer"
                              >
                                {t.active ? 'Pause' : 'Activate'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'support' && canSupport && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Customer Support</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Respond to general client inquiries and technical assistance requests.
                </p>
              </div>
              {renderTicketList(supportQueue, 'No general customer support tickets open right now.')}
            </div>
          )}

          {tab === 'complaints' && canSupport && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Complaints Assigned</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Escalated payout, account, and high-priority complaints requiring staff follow-up.
                </p>
              </div>
              {renderTicketList(complaintsList, 'No escalated complaints assigned right now.')}
            </div>
          )}

          {tab === 'reviews' && canReviews && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Reviews Management</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Publish or hide submitted client reviews. Permanent deletion requires Admin or Super Admin authority.
                </p>
              </div>
              <div className="glass-panel rounded-2xl overflow-hidden">
                {reviews.length === 0 ? (
                  <p className="p-10 text-center text-sm text-[#94A3B8]">
                    No client reviews submitted yet.
                  </p>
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
                          <p className="text-xs text-[#64748B]">
                            {rev.authorName} · {rev.rating}/5 stars · {formatDateTime(rev.createdAt)}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 text-xs font-medium shrink-0">
                          {rev.status !== 'published' && (
                            <button
                              type="button"
                              onClick={() => void moderateReview(rev, 'published')}
                              className="text-[#00D98B] hover:underline cursor-pointer"
                            >
                              Publish
                            </button>
                          )}
                          {rev.status !== 'hidden' && (
                            <button
                              type="button"
                              onClick={() => void moderateReview(rev, 'hidden')}
                              className="text-[#CBD5E1] hover:underline cursor-pointer"
                            >
                              Hide
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'client_activations' && canActivateClients && (
            <ClientActivationManagement onToast={onToast} />
          )}

          {tab === 'gmail' && (
            <GmailSupportView
              onToast={onToast}
              title="Staff Gmail Support"
              subtitle="Connect your authorized Google account to respond to real client support emails."
            />
          )}

          {tab === 'notifications' && <NotificationsView onToast={onToast} canBroadcast={false} />}

          {tab === 'activity' && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Activity History</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Your recent ticket actions and staff notifications.
                </p>
              </div>
              <div className="glass-panel rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-white/[0.08]">
                  <h2 className="tp-card-title text-[#F8FAFC]">Tickets Handled by You ({myResolvedTickets.length})</h2>
                </div>
                {myResolvedTickets.length === 0 ? (
                  <p className="p-8 text-center text-xs text-[#94A3B8]">
                    You have not resolved or replied to any tickets yet.
                  </p>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {myResolvedTickets.map((t) => (
                      <div key={t.id} className="px-6 py-4 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#F8FAFC] truncate">{t.subject}</p>
                          <p className="text-xs text-[#94A3B8] truncate">
                            {t.userName} · {t.adminReply || 'Status updated'}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <StatusLabel status={t.status} />
                          <span className="text-[11px] text-[#64748B] tabular-nums">
                            {formatDateTime(t.updatedAt)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'settings' && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Staff Settings</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Personal display preferences for your TASKPAYCOM staff workspace.
                </p>
              </div>
              <form onSubmit={savePreferences} className="glass-panel rounded-2xl p-6 max-w-xl space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Currency Display</label>
                  <select
                    value={prefCurrency}
                    onChange={(e) => setPrefCurrency(e.target.value as CurrencyCode)}
                    className="tp-input"
                  >
                    {Object.entries(CURRENCY_CONFIG).map(([code, meta]) => (
                      <option key={code} value={code}>{code} — {meta.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Preferred Contact Channel</label>
                  <select
                    value={prefContact}
                    onChange={(e) => setPrefContact(e.target.value)}
                    className="tp-input"
                  >
                    <option value="Email">Email</option>
                    <option value="Phone">Phone</option>
                    <option value="WhatsApp">WhatsApp</option>
                    <option value="SMS">SMS</option>
                  </select>
                </div>
                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={savingPrefs}
                    className="cta-emerald-glow px-5 py-2.5 rounded-xl bg-[#00D98B] text-[#050A12] text-sm font-semibold cursor-pointer"
                  >
                    {savingPrefs ? 'Saving...' : 'Save Preferences'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-6">
              <div>
                <h1 className="tp-page-title text-[#F8FAFC]">Security</h1>
                <p className="text-sm text-[#94A3B8] mt-1">
                  Review your active sign-in verification and connected Gmail session.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="glass-card rounded-2xl p-5 space-y-2">
                  <p className="text-xs font-semibold text-[#00D98B]">Firebase Authentication</p>
                  <p className="text-sm font-semibold text-[#F8FAFC]">
                    {firebaseUser?.emailVerified ? 'Verified Account' : 'Unverified'}
                  </p>
                  <p className="text-xs text-[#94A3B8] truncate">{firebaseUser?.email}</p>
                  <p className="text-xs text-[#64748B] tabular-nums">
                    Last sign-in: {formatDateTime(profile?.lastLoginAt)}
                  </p>
                </div>
                <div className="glass-card rounded-2xl p-5 space-y-3">
                  <div>
                    <p className="text-xs font-semibold text-[#38BDF8]">Gmail Session Token</p>
                    <p className="text-sm font-semibold text-[#F8FAFC] mt-1">
                      {gmailAccessToken ? 'Connected (in memory only)' : 'Not connected'}
                    </p>
                    <p className="text-xs text-[#94A3B8] mt-1">
                      Cleared automatically when you refresh, disconnect, or sign out.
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
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
