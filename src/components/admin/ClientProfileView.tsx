import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
} from 'firebase/firestore';
import { getDownloadURL, getMetadata, listAll, ref } from 'firebase/storage';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bell,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Crown,
  ExternalLink,
  FileText,
  FolderOpen,
  History,
  Mail,
  MessageSquare,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Star,
  StickyNote,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType, storage } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { apiSendEmail, getMailboxSession } from '../../lib/gmailVault';
import {
  formatDateTime,
  formatTimestamp,
  formatUsd,
  getClientCode,
  makeReference,
  toDateSafe,
} from '../../lib/format';
import {
  addClientNote,
  CLIENT_DEPARTMENTS,
  CLIENT_RESTRICTION_OPTIONS,
  getOnboardingStages,
  inferApprovalStatus,
  inferMembershipStatus,
  moderateReviewAsAdmin,
  resetClientOnboardingAtomic,
  sendClientNotification,
  updateClientMembershipAtomic,
  updateClientProfileAtomic,
  updateClientRestrictionsAtomic,
  updateClientStatusAtomic,
  updateTicketAsAdmin,
} from '../../lib/clientOps';
import { adjustClientWalletAtomic } from '../../lib/clientOps';
import { COUNTRIES, BUSINESS_CATEGORIES } from '../../config/locations';
import { CURRENCY_CONFIG, type CurrencyCode, type PlanTier } from '../../config/brand';
import { WorkplaceLinkPanel } from './WorkplaceLinkPanel';
import type {
  AuditLogItem,
  AuthLogItem,
  ClientMembershipStatus,
  ClientNoteCategory,
  ClientNoteItem,
  DepositItem,
  MailboxRecord,
  ReviewItem,
  ReviewStatus,
  SubscriptionPayment,
  TicketItem,
  TicketPriority,
  TicketStatus,
  UserPrivateProfile,
  UserProfile,
  VideoCompletion,
  VideoTask,
  WalletTransaction,
  Withdrawal,
} from '../../types';
import { StatusLabel } from '../StatusLabel';

type ProfileTab =
  | 'overview'
  | 'personal'
  | 'verification'
  | 'onboarding'
  | 'finance'
  | 'membership'
  | 'videos'
  | 'reviews'
  | 'support'
  | 'communication'
  | 'notes';

interface ClientProfileViewProps {
  client: UserProfile;
  staffMembers: UserProfile[];
  onBack: () => void;
  onClientUpdated: (uid: string) => Promise<void>;
  onToast: (type: 'success' | 'error', text: string) => void;
}

interface StorageDocItem {
  name: string;
  fullPath: string;
  contentType: string;
  updated: string;
  url: string;
  stage: string;
}

interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  tone: 'emerald' | 'amber' | 'rose';
  requireReason: boolean;
  onConfirm: (reason: string) => Promise<void>;
}

const TABS: { id: ProfileTab; label: string; icon: typeof UserCheck }[] = [
  { id: 'overview', label: 'Controls', icon: ShieldCheck },
  { id: 'personal', label: 'Personal', icon: UserCheck },
  { id: 'verification', label: 'Verification', icon: ClipboardList },
  { id: 'onboarding', label: 'Onboarding', icon: CheckCircle2 },
  { id: 'finance', label: 'Wallet & Finance', icon: Wallet },
  { id: 'membership', label: 'Membership', icon: Crown },
  { id: 'videos', label: 'Video Activity', icon: Play },
  { id: 'reviews', label: 'Reviews', icon: Star },
  { id: 'support', label: 'Support & Tickets', icon: MessageSquare },
  { id: 'communication', label: 'Comms & Files', icon: Mail },
  { id: 'notes', label: 'Notes & Timeline', icon: StickyNote },
];

export function ClientProfileView({
  client,
  staffMembers,
  onBack,
  onClientUpdated,
  onToast,
}: ClientProfileViewProps) {
  const { firebaseUser, isSuperAdmin } = useAuth();
  const [tab, setTab] = useState<ProfileTab>('overview');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [privateProfile, setPrivateProfile] = useState<UserPrivateProfile | null>(null);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [deposits, setDeposits] = useState<DepositItem[]>([]);
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [videoTasks, setVideoTasks] = useState<VideoTask[]>([]);
  const [completions, setCompletions] = useState<VideoCompletion[]>([]);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [notes, setNotes] = useState<ClientNoteItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [authLogs, setAuthLogs] = useState<AuthLogItem[]>([]);
  const [mailboxes, setMailboxes] = useState<MailboxRecord[]>([]);
  const [storageFiles, setStorageFiles] = useState<StorageDocItem[]>([]);
  const [filesNotice, setFilesNotice] = useState<string>('');

  const [confirmModal, setConfirmModal] = useState<ConfirmState | null>(null);
  const [confirmReason, setConfirmReason] = useState('');

  // Profile edit state
  const [editingProfile, setEditingProfile] = useState(false);
  const [editReason, setEditReason] = useState('');
  const [form, setForm] = useState({
    displayName: client.displayName || '',
    preferredName: client.preferredName || '',
    handle: client.handle || '',
    gender: client.gender || '',
    country: client.country || '',
    county: client.county || '',
    city: client.city || '',
    locationType: client.locationType || '',
    accountType: (client.accountType || 'individual') as 'individual' | 'business',
    occupation: client.occupation || '',
    joinReason: client.joinReason || '',
    preferredContact: client.preferredContact || 'Email',
    businessName: client.businessName || '',
    businessCategory: client.businessCategory || '',
    businessLocation: client.businessLocation || '',
    businessWebsite: client.businessWebsite || '',
    businessRegNumber: client.businessRegNumber || '',
    currency: (client.currency || 'USD') as CurrencyCode,
    clientId: getClientCode(client.uid, client.clientId),
    phone: '',
    altPhone: '',
    postalAddress: '',
    businessPhone: '',
    businessEmail: '',
    payoutMethod: 'bank' as 'bank' | 'mobile_money',
    bankName: '',
    accountName: '',
    accountNumber: '',
  });

  // Restrictions state
  const [selectedRestrictions, setSelectedRestrictions] = useState<string[]>(client.restrictions || []);
  const [restrictionReason, setRestrictionReason] = useState('');

  // Wallet adjustment state
  const [adjDirection, setAdjDirection] = useState<'credit' | 'debit'>('credit');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjKey, setAdjKey] = useState(() => makeReference('IDEMP'));

  // Membership state
  const [memTier, setMemTier] = useState<PlanTier>(client.tier);
  const [memStatus, setMemStatus] = useState<ClientMembershipStatus>(inferMembershipStatus(client));
  const [memExpiry, setMemExpiry] = useState(client.membershipExpiresAt || '');
  const [memFee, setMemFee] = useState(String(client.outstandingFeeUsd || 0));
  const [memReason, setMemReason] = useState('');

  // Notes state
  const [noteCategory, setNoteCategory] = useState<ClientNoteCategory>('general');
  const [noteContent, setNoteContent] = useState('');
  const [noteRelatedId, setNoteRelatedId] = useState('');

  // Notification & Gmail state
  const [notifCategory, setNotifCategory] = useState<'system' | 'finance' | 'task' | 'support' | 'security'>('system');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMessage, setNotifMessage] = useState('');
  const [selectedMailboxId, setSelectedMailboxId] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');

  // Ticket & Review editor drafts
  const [ticketDrafts, setTicketDrafts] = useState<Record<string, {
    status: TicketStatus;
    priority: TicketPriority;
    adminReply: string;
    assignedToUid: string;
    assignedDepartment: string;
    escalated: boolean;
  }>>({});
  const [reviewDrafts, setReviewDrafts] = useState<Record<string, {
    status: ReviewStatus;
    adminResponse: string;
    moderationReason: string;
  }>>({});

  // Verification note
  const [verificationNote, setVerificationNote] = useState(client.reviewNotes || '');

  const actor = useMemo(
    () => ({ uid: firebaseUser?.uid || '', email: firebaseUser?.email || 'super_admin' }),
    [firebaseUser],
  );

  useEffect(() => {
    setSelectedRestrictions(client.restrictions || []);
    setMemTier(client.tier);
    setMemStatus(inferMembershipStatus(client));
    setMemExpiry(client.membershipExpiresAt || '');
    setMemFee(String(client.outstandingFeeUsd || 0));
    setVerificationNote(client.reviewNotes || '');
    setForm((prev) => ({
      ...prev,
      displayName: client.displayName || '',
      preferredName: client.preferredName || '',
      handle: client.handle || '',
      gender: client.gender || '',
      country: client.country || '',
      county: client.county || '',
      city: client.city || '',
      locationType: client.locationType || '',
      accountType: client.accountType || 'individual',
      occupation: client.occupation || '',
      joinReason: client.joinReason || '',
      preferredContact: client.preferredContact || 'Email',
      businessName: client.businessName || '',
      businessCategory: client.businessCategory || '',
      businessLocation: client.businessLocation || '',
      businessWebsite: client.businessWebsite || '',
      businessRegNumber: client.businessRegNumber || '',
      currency: client.currency || 'USD',
      clientId: getClientCode(client.uid, client.clientId),
    }));
  }, [client]);

  const loadClientDetails = useCallback(async () => {
    setLoading(true);
    try {
      const uid = client.uid;
      const [
        privSnap,
        txSnap,
        wdSnap,
        depSnap,
        paySnap,
        taskSnap,
        compSnap,
        revSnap,
        tkSnap,
        noteSnap,
        audSnap,
        authSnap,
        mbSnap,
      ] = await Promise.all([
        isSuperAdmin ? getDoc(doc(db, 'users', uid, 'private', 'profile')).catch(() => null) : Promise.resolve(null),
        getDocs(query(collection(db, 'walletTransactions'), where('userId', '==', uid), limit(150))).catch(() => null),
        getDocs(query(collection(db, 'withdrawals'), where('userId', '==', uid), limit(80))).catch(() => null),
        getDocs(query(collection(db, 'deposits'), where('userId', '==', uid), limit(80))).catch(() => null),
        getDocs(query(collection(db, 'payments'), where('userId', '==', uid), limit(80))).catch(() => null),
        getDocs(query(collection(db, 'videoTasks'), limit(60))).catch(() => null),
        getDocs(query(collection(db, 'videoCompletions'), where('userId', '==', uid), limit(150))).catch(() => null),
        getDocs(query(collection(db, 'reviews'), where('userId', '==', uid), limit(50))).catch(() => null),
        getDocs(query(collection(db, 'tickets'), where('userId', '==', uid), limit(80))).catch(() => null),
        getDocs(query(collection(db, 'clientNotes'), where('clientUid', '==', uid), limit(100))).catch(() => null),
        getDocs(query(collection(db, 'auditLogs'), where('targetId', '==', uid), limit(100))).catch(() => null),
        isSuperAdmin ? getDocs(query(collection(db, 'authLogs'), where('uid', '==', uid), limit(80))).catch(() => null) : Promise.resolve(null),
        getDocs(query(collection(db, 'mailboxes'), limit(25))).catch(() => null),
      ]);

      const privData = privSnap && privSnap.exists() ? (privSnap.data() as UserPrivateProfile) : null;
      setPrivateProfile(privData);
      if (privData) {
        setForm((prev) => ({
          ...prev,
          phone: privData.phone || '',
          altPhone: privData.altPhone || '',
          postalAddress: privData.postalAddress || '',
          businessPhone: privData.businessPhone || '',
          businessEmail: privData.businessEmail || '',
          payoutMethod: privData.payoutMethod || 'bank',
          bankName: privData.bankName || '',
          accountName: privData.accountName || '',
          accountNumber: privData.accountNumber || '',
        }));
      }

      const byCreatedDesc = <T extends { createdAt?: { toMillis?: () => number } | null }>(arr: T[]) =>
        [...arr].sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));

      setTransactions(txSnap ? byCreatedDesc(txSnap.docs.map((d) => d.data() as WalletTransaction)) : []);
      setWithdrawals(wdSnap ? byCreatedDesc(wdSnap.docs.map((d) => d.data() as Withdrawal)) : []);
      setDeposits(depSnap ? byCreatedDesc(depSnap.docs.map((d) => d.data() as DepositItem)) : []);
      setPayments(paySnap ? byCreatedDesc(paySnap.docs.map((d) => d.data() as SubscriptionPayment)) : []);
      setVideoTasks(taskSnap ? taskSnap.docs.map((d) => d.data() as VideoTask) : []);
      setCompletions(compSnap ? byCreatedDesc(compSnap.docs.map((d) => d.data() as VideoCompletion)) : []);

      const loadedReviews = revSnap ? byCreatedDesc(revSnap.docs.map((d) => d.data() as ReviewItem)) : [];
      setReviews(loadedReviews);
      const rDrafts: typeof reviewDrafts = {};
      for (const r of loadedReviews) {
        rDrafts[r.id] = {
          status: r.status,
          adminResponse: r.adminResponse || '',
          moderationReason: r.moderationReason || '',
        };
      }
      setReviewDrafts(rDrafts);

      const loadedTickets = tkSnap ? byCreatedDesc(tkSnap.docs.map((d) => d.data() as TicketItem)) : [];
      setTickets(loadedTickets);
      const tDrafts: typeof ticketDrafts = {};
      for (const t of loadedTickets) {
        tDrafts[t.id] = {
          status: t.status,
          priority: t.priority,
          adminReply: t.adminReply || '',
          assignedToUid: t.assignedToUid || '',
          assignedDepartment: t.assignedDepartment || 'Customer Support',
          escalated: Boolean(t.escalated),
        };
      }
      setTicketDrafts(tDrafts);

      setNotes(noteSnap ? byCreatedDesc(noteSnap.docs.map((d) => d.data() as ClientNoteItem)) : []);
      setAuditLogs(audSnap ? byCreatedDesc(audSnap.docs.map((d) => d.data() as AuditLogItem)) : []);
      setAuthLogs(authSnap ? byCreatedDesc(authSnap.docs.map((d) => d.data() as AuthLogItem)) : []);
      const mbList = mbSnap ? mbSnap.docs.map((d) => d.data() as MailboxRecord).filter((m) => !m.disabled) : [];
      setMailboxes(mbList);
      if (mbList.length > 0) {
        setSelectedMailboxId((prev) => prev || mbList[0].id);
      }

      // Firebase Storage permitted files lookup (fails gracefully if Storage rules restrict listAll)
      const collected: StorageDocItem[] = [];
      let hadStorageNote = '';
      for (const folder of [
        { path: `profilePhotos/${uid}`, stage: 'Profile Photo' },
        { path: `clientDocuments/${uid}`, stage: 'Onboarding Document' },
      ]) {
        try {
          const listing = await listAll(ref(storage, folder.path));
          const allItems = [...listing.items];
          for (const prefixRef of listing.prefixes) {
            try {
              const sub = await listAll(prefixRef);
              allItems.push(...sub.items);
            } catch {
              // Skip unreadable subfolder without aborting other files
            }
          }
          for (const item of allItems) {
            const [meta, url] = await Promise.all([getMetadata(item), getDownloadURL(item)]);
            collected.push({
              name: item.name,
              fullPath: item.fullPath,
              contentType: meta.contentType || 'file',
              updated: meta.updated || '',
              url,
              stage: folder.stage,
            });
          }
        } catch {
          hadStorageNote = 'Some Storage paths are empty or restricted by Firebase Storage security rules.';
        }
      }
      setStorageFiles(collected);
      setFilesNotice(hadStorageNote);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${client.uid}`);
    } finally {
      setLoading(false);
    }
  }, [client.uid, isSuperAdmin]);

  useEffect(() => {
    void loadClientDetails();
  }, [loadClientDetails]);

  const openConfirm = (cfg: ConfirmState) => {
    setConfirmReason('');
    setConfirmModal(cfg);
  };

  const executeConfirm = async () => {
    if (!confirmModal) return;
    if (confirmModal.requireReason && confirmReason.trim().length < 4) {
      onToast('error', 'Please enter a clear administrative reason (at least 4 characters).');
      return;
    }
    setBusy(true);
    try {
      await confirmModal.onConfirm(confirmReason.trim());
      setConfirmModal(null);
      await onClientUpdated(client.uid);
      await loadClientDetails();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to complete action.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await updateClientProfileAtomic({
        actor,
        client,
        updates: {
          displayName: form.displayName,
          preferredName: form.preferredName,
          handle: form.handle,
          gender: form.gender,
          country: form.country,
          county: form.county,
          city: form.city,
          locationType: form.locationType,
          accountType: form.accountType,
          occupation: form.occupation,
          joinReason: form.joinReason,
          preferredContact: form.preferredContact,
          businessName: form.businessName,
          businessCategory: form.businessCategory,
          businessLocation: form.businessLocation,
          businessWebsite: form.businessWebsite,
          businessRegNumber: form.businessRegNumber,
          currency: form.currency,
          clientId: form.clientId,
        },
        privateUpdates: isSuperAdmin
          ? {
              phone: form.phone,
              altPhone: form.altPhone,
              postalAddress: form.postalAddress,
              businessPhone: form.businessPhone,
              businessEmail: form.businessEmail,
              payoutMethod: form.payoutMethod,
              bankName: form.bankName,
              accountName: form.accountName,
              accountNumber: form.accountNumber,
            }
          : undefined,
        reason: editReason || 'Super Admin profile update',
      });
      setEditingProfile(false);
      setEditReason('');
      onToast('success', 'Client profile saved and recorded in audit trail.');
      await onClientUpdated(client.uid);
      await loadClientDetails();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRestrictions = async () => {
    setBusy(true);
    try {
      await updateClientRestrictionsAtomic({
        actor,
        client,
        restrictions: selectedRestrictions,
        reason: restrictionReason || 'Updated account capabilities',
      });
      setRestrictionReason('');
      onToast('success', 'Account restrictions updated and audited.');
      await onClientUpdated(client.uid);
      await loadClientDetails();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update restrictions.');
    } finally {
      setBusy(false);
    }
  };

  const handleWalletAdjustSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(adjAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onToast('error', 'Enter a valid adjustment amount greater than $0.00.');
      return;
    }
    if (adjReason.trim().length < 5) {
      onToast('error', 'Provide a reason of at least 5 characters.');
      return;
    }
    openConfirm({
      title: `Confirm Ledger ${adjDirection === 'credit' ? 'Credit' : 'Debit'}`,
      description: `This creates an immutable ledger entry (${adjKey}) for ${formatUsd(amt)} ${adjDirection === 'credit' ? 'added to' : 'deducted from'} ${client.displayName}'s wallet.`,
      confirmLabel: adjDirection === 'credit' ? `Credit ${formatUsd(amt)}` : `Debit ${formatUsd(amt)}`,
      tone: adjDirection === 'credit' ? 'emerald' : 'rose',
      requireReason: false,
      onConfirm: async () => {
        const res = await adjustClientWalletAtomic({
          actor,
          clientUid: client.uid,
          direction: adjDirection,
          amountUsd: amt,
          currency: client.currency || 'USD',
          reason: adjReason,
          idempotencyKey: adjKey,
        });
        setAdjAmount('');
        setAdjReason('');
        setAdjKey(makeReference('IDEMP'));
        onToast('success', `Ledger adjusted (${res.reference}). New balance: ${formatUsd(res.newBalance)}.`);
      },
    });
  };

  const handleSaveMembership = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await updateClientMembershipAtomic({
        actor,
        client,
        tier: memTier,
        membershipStatus: memStatus,
        expiresAt: memExpiry,
        outstandingFeeUsd: Number(memFee) || 0,
        reason: memReason,
      });
      setMemReason('');
      onToast('success', 'Premium membership updated and logged.');
      await onClientUpdated(client.uid);
      await loadClientDetails();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update membership.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await addClientNote({
        actor,
        clientUid: client.uid,
        category: noteCategory,
        content: noteContent,
        relatedRecordId: noteRelatedId,
      });
      setNoteContent('');
      setNoteRelatedId('');
      onToast('success', 'Private internal note saved.');
      await loadClientDetails();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save note.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendInApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (notifTitle.trim().length < 2 || notifMessage.trim().length < 2) {
      onToast('error', 'Enter a notification title and message.');
      return;
    }
    setBusy(true);
    try {
      await sendClientNotification({
        actor,
        clientUid: client.uid,
        clientName: client.displayName,
        title: notifTitle,
        message: notifMessage,
        category: notifCategory,
      });
      setNotifTitle('');
      setNotifMessage('');
      onToast('success', 'In-app notification delivered and logged.');
      await loadClientDetails();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to send notification.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendGmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const mb = mailboxes.find((m) => m.id === selectedMailboxId);
    if (!mb) {
      onToast('error', 'No authorized mailbox selected.');
      return;
    }
    const session = getMailboxSession(mb.id);
    if (!session) {
      onToast('error', `Connect & authorize ${mb.email} inside Email Centre first to send real emails.`);
      return;
    }
    if (!client.email) {
      onToast('error', 'This client has no registered email address.');
      return;
    }
    setBusy(true);
    try {
      await apiSendEmail({
        mailboxId: mb.id,
        to: client.email,
        subject: emailSubject.trim(),
        body: emailBody.trim(),
        mode: 'compose',
      });
      setEmailSubject('');
      setEmailBody('');
      onToast('success', `Real email sent from ${mb.email} to ${client.email}.`);
      await loadClientDetails();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gmail send failed.');
    } finally {
      setBusy(false);
    }
  };

  const approvalStatus = inferApprovalStatus(client);
  const onboardingStages = getOnboardingStages(client, Boolean(privateProfile?.phone));
  const completedStagesCount = onboardingStages.filter((s) => s.complete).length;

  const totalDepositsUsd = deposits.filter((d) => d.status === 'verified').reduce((s, d) => s + Number(d.amountUsd || 0), 0);
  const totalPaidWithdrawalsUsd = withdrawals.filter((w) => w.status === 'paid').reduce((s, w) => s + Number(w.amountUsd || 0), 0);
  const pendingWithdrawalsUsd = withdrawals.filter((w) => ['pending', 'approved', 'processing'].includes(w.status)).reduce((s, w) => s + Number(w.amountUsd || 0), 0);
  const verifiedPremiumUsd = payments.filter((p) => p.status === 'verified').reduce((s, p) => s + Number(p.amountUsd || 0), 0);
  const netAdjustmentsUsd = transactions
    .filter((t) => t.type === 'adjustment')
    .reduce((s, t) => s + (t.direction === 'credit' ? Number(t.amountUsd || 0) : -Number(t.amountUsd || 0)), 0);

  const timeline = useMemo(() => {
    const items: {
      id: string;
      at: number;
      label: string;
      actorType: 'client' | 'admin' | 'system';
      detail: string;
      ref?: string;
    }[] = [];

    const createdMs = toDateSafe(client.createdAt)?.getTime() || 0;
    if (createdMs) {
      items.push({
        id: `reg_${client.uid}`,
        at: createdMs,
        label: 'Account Registered',
        actorType: 'client',
        detail: `Created via ${client.registrationMethod || 'unified portal'} (${client.email}).`,
        ref: client.uid,
      });
    }
    if (client.termsAcceptedAt) {
      const ms = toDateSafe(client.termsAcceptedAt)?.getTime() || 0;
      if (ms) {
        items.push({
          id: 'terms',
          at: ms,
          label: 'Policy Acceptance',
          actorType: 'client',
          detail: `Accepted Terms ${client.termsVersion || ''} & Privacy ${client.privacyVersion || ''}.`,
        });
      }
    }
    for (const a of authLogs) {
      items.push({
        id: `auth_${a.id}`,
        at: a.createdAt?.toMillis?.() || 0,
        label: `Auth: ${a.event}`,
        actorType: 'client',
        detail: a.detail,
        ref: a.id,
      });
    }
    for (const l of auditLogs) {
      items.push({
        id: `aud_${l.id}`,
        at: l.createdAt?.toMillis?.() || 0,
        label: `Admin: ${l.action}`,
        actorType: 'admin',
        detail: `${l.actorEmail} — ${l.summary}${l.reason ? ` (Reason: ${l.reason})` : ''}`,
        ref: l.relatedRecordId || l.id,
      });
    }
    for (const t of transactions) {
      items.push({
        id: `tx_${t.id}`,
        at: t.createdAt?.toMillis?.() || 0,
        label: `Ledger: ${t.type} (${t.direction})`,
        actorType: t.type === 'adjustment' ? 'admin' : 'client',
        detail: `${formatUsd(t.amountUsd)} — ${t.description} [${t.status}]`,
        ref: t.reference,
      });
    }
    for (const c of completions) {
      items.push({
        id: `vid_${c.id}`,
        at: c.createdAt?.toMillis?.() || 0,
        label: 'Video Completed',
        actorType: 'client',
        detail: `${c.taskTitle} (${c.watchedSeconds}s) — reward ${formatUsd(c.rewardUsd)}`,
        ref: c.id,
      });
    }
    for (const r of reviews) {
      items.push({
        id: `rev_${r.id}`,
        at: r.createdAt?.toMillis?.() || 0,
        label: 'Review Submitted',
        actorType: 'client',
        detail: `${r.rating}/5 stars — "${r.title}" [${r.status}]`,
        ref: r.id,
      });
    }
    for (const tk of tickets) {
      items.push({
        id: `tk_${tk.id}`,
        at: tk.createdAt?.toMillis?.() || 0,
        label: 'Support Ticket',
        actorType: 'client',
        detail: `${tk.subject} [${tk.priority} / ${tk.status}]`,
        ref: tk.id,
      });
    }

    return items.sort((a, b) => b.at - a.at).slice(0, 120);
  }, [client, authLogs, auditLogs, transactions, completions, reviews, tickets]);

  const applyNotifPreset = (preset: 'verify' | 'onboarding' | 'approval' | 'restriction' | 'payment' | 'premium' | 'support') => {
    const map = {
      verify: { cat: 'security' as const, t: 'Email Verification Reminder', m: 'Please verify your email address using the link sent by Firebase to keep your TASKPAYCOM account active.' },
      onboarding: { cat: 'system' as const, t: 'Complete Your Onboarding Profile', m: 'Some required onboarding details are still pending on your account. Please sign in and complete them.' },
      approval: { cat: 'system' as const, t: 'Account Approved', m: 'Your TASKPAYCOM client registration has been reviewed and approved. You can now use your workspace.' },
      restriction: { cat: 'security' as const, t: 'Account Status Notice', m: 'An administrative restriction has been updated on your account. Contact support if you need assistance.' },
      payment: { cat: 'finance' as const, t: 'Payment / Wallet Update', m: 'Please review your wallet ledger for a recent update regarding your payment or payout request.' },
      premium: { cat: 'finance' as const, t: 'Premium Membership Update', m: 'Your TASKPAYCOM membership status has been updated. Open Subscriptions to view plan details.' },
      support: { cat: 'support' as const, t: 'Support Ticket Update', m: 'Our support team has reviewed your request. Please check Support inside your client portal.' },
    };
    const chosen = map[preset];
    setNotifCategory(chosen.cat);
    setNotifTitle(chosen.t);
    setNotifMessage(chosen.m);
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="glass-panel rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-4 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="glass-btn p-2.5 rounded-xl text-[#CBD5E1] hover:text-[#F8FAFC] shrink-0 cursor-pointer"
              aria-label="Back to Client Directory"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            {client.photoURL ? (
              <img
                src={client.photoURL}
                alt={client.displayName}
                className="w-12 h-12 rounded-2xl object-cover border border-white/15 shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-2xl bg-[#00D98B]/15 border border-[#00D98B]/30 text-[#00D98B] flex items-center justify-center font-bold text-lg shrink-0">
                {(client.displayName || 'C').slice(0, 1).toUpperCase()}
              </div>
            )}

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold text-[#F8FAFC] truncate">
                  {client.displayName}
                </h1>
                <StatusLabel status={client.status} />
                <span className="text-[11px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-md bg-white/[0.06] text-[#CBD5E1] border border-white/10">
                  {client.tier}
                </span>
              </div>
              <p className="text-xs text-[#94A3B8] mt-1 break-all">
                {getClientCode(client.uid, client.clientId)} · UID: {client.uid} · {client.email}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadClientDetails()}
              disabled={loading}
              className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#CBD5E1] rounded-xl cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setTab('communication')}
              className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#38BDF8] rounded-xl cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" />
              Message Client
            </button>
          </div>
        </div>

        {/* Scrollable Enterprise Tab Bar */}
        <div className="mt-5 pt-4 border-t border-white/[0.08] flex gap-1.5 overflow-x-auto pb-1">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#00D98B] text-[#050A12] font-semibold'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.05]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-28 glass-panel rounded-2xl animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {/* TAB 1: Overview & Account Controls */}
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Wallet Balance</p>
                  <p className="text-xl font-bold text-[#00D98B] tabular-nums mt-1">{formatUsd(client.walletBalance)}</p>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Onboarding Stages</p>
                  <p className="text-xl font-bold text-[#F8FAFC] tabular-nums mt-1">{completedStagesCount} / 7</p>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Approval Status</p>
                  <p className="text-sm font-semibold text-[#38BDF8] capitalize mt-2">{approvalStatus.replace('_', ' ')}</p>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Email Verification</p>
                  <p className={`text-sm font-semibold mt-2 ${client.emailVerified ? 'text-[#00D98B]' : 'text-amber-300'}`}>
                    {client.emailVerified ? 'Verified (Firebase Auth)' : 'Awaiting Verification'}
                  </p>
                </div>
              </div>

              {client.statusReason && (
                <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-100 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Recorded Account Status Note</p>
                    <p className="mt-0.5 text-amber-100/90">{client.statusReason}</p>
                  </div>
                </div>
              )}

              <WorkplaceLinkPanel
                client={client}
                clientPhone={privateProfile?.phone || ''}
                onToast={onToast}
              />

              <div className="glass-panel rounded-2xl p-6 space-y-5">
                <div>
                  <h2 className="tp-card-title text-[#F8FAFC]">Administrative Lifecycle Controls</h2>
                  <p className="text-xs text-[#94A3B8] mt-1">
                    High-impact actions require a recorded reason and explicit confirmation. Account history and financial records are always preserved.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      openConfirm({
                        title: 'Approve Client Account',
                        description: `Approves ${client.displayName}'s registration and sets status to Active.`,
                        confirmLabel: 'Approve Account',
                        tone: 'emerald',
                        requireReason: false,
                        onConfirm: (reason) =>
                          updateClientStatusAtomic({
                            actor,
                            client,
                            nextStatus: 'active',
                            approvalStatus: 'approved',
                            reason: reason || 'Registration approved by Super Admin',
                            actionCode: 'APPROVE_CLIENT',
                            notifyTitle: 'Account Approved',
                            notifyMessage: 'Your TASKPAYCOM client account has been approved.',
                          }),
                      })
                    }
                    className="p-4 rounded-xl bg-[#00D98B]/10 border border-[#00D98B]/30 hover:bg-[#00D98B]/15 text-left cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-[#00D98B]">Approve Account</p>
                    <p className="text-[11px] text-[#94A3B8] mt-1">Activate access &amp; notify client.</p>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      openConfirm({
                        title: 'Reject Registration',
                        description: `Marks ${client.displayName}'s registration as rejected and keeps the account pending/blocked.`,
                        confirmLabel: 'Reject Registration',
                        tone: 'rose',
                        requireReason: true,
                        onConfirm: (reason) =>
                          updateClientStatusAtomic({
                            actor,
                            client,
                            nextStatus: 'pending',
                            approvalStatus: 'rejected',
                            reason,
                            reviewNotes: reason,
                            actionCode: 'REJECT_CLIENT',
                            notifyTitle: 'Registration Review Update',
                            notifyMessage: `Your registration could not be approved. Reason: ${reason}`,
                          }),
                      })
                    }
                    className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/15 text-left cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-rose-300">Reject Registration</p>
                    <p className="text-[11px] text-[#94A3B8] mt-1">Requires recorded reason.</p>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      openConfirm({
                        title: client.status === 'suspended' ? 'Reactivate Account' : 'Suspend Account',
                        description:
                          client.status === 'suspended'
                            ? `Restores workplace sign-in access for ${client.displayName}.`
                            : `Immediately blocks ${client.displayName} from accessing client workplaces across refreshes and logins while preserving all history.`,
                        confirmLabel: client.status === 'suspended' ? 'Reactivate' : 'Suspend Account',
                        tone: client.status === 'suspended' ? 'emerald' : 'amber',
                        requireReason: client.status !== 'suspended',
                        onConfirm: (reason) =>
                          updateClientStatusAtomic({
                            actor,
                            client,
                            nextStatus: client.status === 'suspended' ? 'active' : 'suspended',
                            reason: reason || 'Account reactivated by Super Admin',
                            actionCode: client.status === 'suspended' ? 'REACTIVATE_CLIENT' : 'SUSPEND_CLIENT',
                            notifyTitle: client.status === 'suspended' ? 'Account Reactivated' : 'Account Suspended',
                            notifyMessage:
                              client.status === 'suspended'
                                ? 'Your TASKPAYCOM account has been reactivated.'
                                : `Your account has been suspended. Reason: ${reason}`,
                          }),
                      })
                    }
                    className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/15 text-left cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-amber-300">
                      {client.status === 'suspended' ? 'Reactivate Account' : 'Suspend Account'}
                    </p>
                    <p className="text-[11px] text-[#94A3B8] mt-1">Enforced immediately by AccountStatusGate &amp; rules.</p>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      openConfirm({
                        title: client.status === 'disabled' ? 'Restore Disabled Account' : 'Disable Account',
                        description:
                          client.status === 'disabled'
                            ? `Restores ${client.displayName}'s disabled account to Active status.`
                            : `Disables ${client.displayName}'s account without deleting historical profiles, wallets, or ledger records.`,
                        confirmLabel: client.status === 'disabled' ? 'Restore Account' : 'Disable Account',
                        tone: client.status === 'disabled' ? 'emerald' : 'rose',
                        requireReason: true,
                        onConfirm: (reason) =>
                          updateClientStatusAtomic({
                            actor,
                            client,
                            nextStatus: client.status === 'disabled' ? 'active' : 'disabled',
                            reason,
                            actionCode: client.status === 'disabled' ? 'RESTORE_CLIENT' : 'DISABLE_CLIENT',
                            notifyTitle: client.status === 'disabled' ? 'Account Restored' : 'Account Disabled',
                            notifyMessage:
                              client.status === 'disabled'
                                ? 'Your account has been restored by administration.'
                                : `Your account has been disabled. Reason: ${reason}`,
                          }),
                      })
                    }
                    className="p-4 rounded-xl bg-[#080F1B]/80 border border-white/[0.12] hover:border-rose-500/40 text-left cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-[#F8FAFC]">
                      {client.status === 'disabled' ? 'Restore Account' : 'Disable Account'}
                    </p>
                    <p className="text-[11px] text-[#94A3B8] mt-1">Non-destructive lock; preserves history.</p>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      openConfirm({
                        title: 'Reset Onboarding Requirements',
                        description: `Returns ${client.displayName} to onboarding Step 1 and flags corrections required.`,
                        confirmLabel: 'Reset Onboarding',
                        tone: 'amber',
                        requireReason: true,
                        onConfirm: (reason) => resetClientOnboardingAtomic({ actor, client, reason }),
                      })
                    }
                    className="p-4 rounded-xl bg-[#080F1B]/80 border border-white/[0.12] hover:border-amber-500/40 text-left cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-[#F8FAFC]">Reset Onboarding</p>
                    <p className="text-[11px] text-[#94A3B8] mt-1">Request client to re-confirm details.</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTab('notes')}
                    className="p-4 rounded-xl bg-[#080F1B]/80 border border-white/[0.12] hover:border-[#38BDF8]/40 text-left cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-[#38BDF8]">Internal Notes ({notes.length})</p>
                    <p className="text-[11px] text-[#94A3B8] mt-1">Private to authorized personnel only.</p>
                  </button>
                </div>

                {/* Capability Restrictions */}
                <div className="pt-5 border-t border-white/[0.08] space-y-3">
                  <h3 className="text-sm font-semibold text-[#F8FAFC]">Selected Capability Restrictions</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {CLIENT_RESTRICTION_OPTIONS.map((opt) => {
                      const active = selectedRestrictions.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            setSelectedRestrictions((prev) =>
                              prev.includes(opt.id) ? prev.filter((x) => x !== opt.id) : [...prev, opt.id],
                            )
                          }
                          className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-rose-500/12 border-rose-500/40 text-rose-100'
                              : 'bg-[#080F1B]/70 border-white/[0.08] text-[#CBD5E1]'
                          }`}
                        >
                          <p className="text-xs font-semibold">{active ? `Blocked: ${opt.label}` : opt.label}</p>
                          <p className="text-[11px] text-[#94A3B8] mt-1">{opt.description}</p>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-col sm:flex-row gap-3 pt-1">
                    <input
                      value={restrictionReason}
                      onChange={(e) => setRestrictionReason(e.target.value)}
                      placeholder="Reason for updating capability restrictions..."
                      className="tp-input flex-1 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSaveRestrictions()}
                      className="glass-btn px-4 py-2.5 text-xs font-semibold text-[#00D98B] border-[#00D98B]/30 rounded-xl cursor-pointer whitespace-nowrap"
                    >
                      Save Restrictions
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: Personal Information */}
          {tab === 'personal' && (
            <form onSubmit={handleSaveProfile} className="glass-panel rounded-2xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="tp-card-title text-[#F8FAFC]">Personal &amp; Contact Information</h2>
                  <p className="text-xs text-[#94A3B8] mt-0.5">
                    Every edit records the acting Super Admin, previous value, new value, and timestamp in immutable audit logs.
                  </p>
                </div>
                {isSuperAdmin && (
                  <button
                    type="button"
                    onClick={() => setEditingProfile((v) => !v)}
                    className="glass-btn px-4 py-2 text-xs font-semibold text-[#00D98B] rounded-xl cursor-pointer"
                  >
                    {editingProfile ? 'Cancel Editing' : 'Edit Profile'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                <div>
                  <label className="block text-[#94A3B8] mb-1">Full Legal Name</label>
                  <input disabled={!editingProfile} value={form.displayName} onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))} className="tp-input disabled:opacity-75" />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Preferred Name</label>
                  <input disabled={!editingProfile} value={form.preferredName} onChange={(e) => setForm((f) => ({ ...f, preferredName: e.target.value }))} className="tp-input disabled:opacity-75" />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Client ID</label>
                  <input disabled={!editingProfile} value={form.clientId} onChange={(e) => setForm((f) => ({ ...f, clientId: e.target.value }))} className="tp-input disabled:opacity-75" />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Username</label>
                  <input disabled={!editingProfile} value={form.handle} onChange={(e) => setForm((f) => ({ ...f, handle: e.target.value }))} className="tp-input disabled:opacity-75" />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Email Address (Auth-managed)</label>
                  <input disabled value={client.email} className="tp-input opacity-70" />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Firebase UID</label>
                  <input disabled value={client.uid} className="tp-input opacity-70 font-mono text-[11px]" />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Primary Phone (Private)</label>
                  <input disabled={!editingProfile || !isSuperAdmin} value={isSuperAdmin ? form.phone : 'Restricted'} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} className="tp-input disabled:opacity-75" />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Alternate Phone (Private)</label>
                  <input disabled={!editingProfile || !isSuperAdmin} value={isSuperAdmin ? form.altPhone : 'Restricted'} onChange={(e) => setForm((f) => ({ ...f, altPhone: e.target.value }))} className="tp-input disabled:opacity-75" />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Preferred Contact</label>
                  <input disabled={!editingProfile} value={form.preferredContact} onChange={(e) => setForm((f) => ({ ...f, preferredContact: e.target.value }))} className="tp-input disabled:opacity-75" />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Country</label>
                  <input list="cm-countries" disabled={!editingProfile} value={form.country} onChange={(e) => setForm((f) => ({ ...f, country: e.target.value }))} className="tp-input disabled:opacity-75" />
                  <datalist id="cm-countries">
                    {COUNTRIES.map((c) => <option key={c.code} value={c.name} />)}
                  </datalist>
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">County / Region</label>
                  <input disabled={!editingProfile} value={form.county} onChange={(e) => setForm((f) => ({ ...f, county: e.target.value }))} className="tp-input disabled:opacity-75" />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Town / City</label>
                  <input disabled={!editingProfile} value={form.city} onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))} className="tp-input disabled:opacity-75" />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Account Type</label>
                  <select disabled={!editingProfile} value={form.accountType} onChange={(e) => setForm((f) => ({ ...f, accountType: e.target.value as 'individual' | 'business' }))} className="tp-input disabled:opacity-75">
                    <option value="individual">Individual</option>
                    <option value="business">Business</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Wallet Currency</label>
                  <select disabled={!editingProfile} value={form.currency} onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value as CurrencyCode }))} className="tp-input disabled:opacity-75">
                    {Object.keys(CURRENCY_CONFIG).map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Occupation / Role</label>
                  <input disabled={!editingProfile} value={form.occupation} onChange={(e) => setForm((f) => ({ ...f, occupation: e.target.value }))} className="tp-input disabled:opacity-75" />
                </div>
                {form.accountType === 'business' && (
                  <>
                    <div>
                      <label className="block text-[#94A3B8] mb-1">Business Name</label>
                      <input disabled={!editingProfile} value={form.businessName} onChange={(e) => setForm((f) => ({ ...f, businessName: e.target.value }))} className="tp-input disabled:opacity-75" />
                    </div>
                    <div>
                      <label className="block text-[#94A3B8] mb-1">Business Category</label>
                      <select disabled={!editingProfile} value={form.businessCategory} onChange={(e) => setForm((f) => ({ ...f, businessCategory: e.target.value }))} className="tp-input disabled:opacity-75">
                        <option value="">Select category</option>
                        {BUSINESS_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[#94A3B8] mb-1">Business Reg. Number</label>
                      <input disabled={!editingProfile} value={form.businessRegNumber} onChange={(e) => setForm((f) => ({ ...f, businessRegNumber: e.target.value }))} className="tp-input disabled:opacity-75" />
                    </div>
                  </>
                )}
                <div className="md:col-span-2">
                  <label className="block text-[#94A3B8] mb-1">Postal / Residential Address (Private)</label>
                  <input disabled={!editingProfile || !isSuperAdmin} value={isSuperAdmin ? form.postalAddress : 'Restricted'} onChange={(e) => setForm((f) => ({ ...f, postalAddress: e.target.value }))} className="tp-input disabled:opacity-75" />
                </div>
                <div>
                  <label className="block text-[#94A3B8] mb-1">Registered Date</label>
                  <input disabled value={formatTimestamp(client.createdAt)} className="tp-input opacity-70" />
                </div>
              </div>

              {editingProfile && (
                <div className="pt-4 border-t border-white/[0.08] flex flex-col sm:flex-row gap-3">
                  <input
                    required
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="Audit reason for profile change (required)..."
                    className="tp-input flex-1 text-xs"
                  />
                  <button type="submit" disabled={busy} className="cta-emerald-glow px-5 py-2.5 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold cursor-pointer">
                    {busy ? 'Saving...' : 'Save Changes & Audit'}
                  </button>
                </div>
              )}
            </form>
          )}

          {/* TAB 3: Account & Verification */}
          {tab === 'verification' && (
            <div className="space-y-6">
              <div className="glass-panel rounded-2xl p-6 space-y-4">
                <h2 className="tp-card-title text-[#F8FAFC]">Verification &amp; Policy Compliance</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                  <div className="p-4 rounded-xl bg-[#080F1B]/70 border border-white/[0.08]">
                    <p className="text-[#94A3B8]">Registration Method</p>
                    <p className="font-semibold text-[#F8FAFC] mt-1 capitalize">{client.registrationMethod || 'Legacy / Unknown'}</p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#080F1B]/70 border border-white/[0.08]">
                    <p className="text-[#94A3B8]">Email Verification</p>
                    <p className={`font-semibold mt-1 ${client.emailVerified ? 'text-[#00D98B]' : 'text-amber-300'}`}>
                      {client.emailVerified ? 'Verified via Firebase Auth' : 'Unverified'}
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#080F1B]/70 border border-white/[0.08]">
                    <p className="text-[#94A3B8]">Terms &amp; Privacy</p>
                    <p className={`font-semibold mt-1 ${client.termsAccepted && client.privacyAccepted ? 'text-[#00D98B]' : 'text-amber-300'}`}>
                      {client.termsAccepted && client.privacyAccepted ? `${client.termsVersion || 'v1.0'} Accepted` : 'Incomplete'}
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#080F1B]/70 border border-white/[0.08]">
                    <p className="text-[#94A3B8]">Last Login</p>
                    <p className="font-semibold text-[#F8FAFC] mt-1 tabular-nums">{formatDateTime(client.lastLoginAt)}</p>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#38BDF8]/10 border border-[#38BDF8]/25 text-xs text-[#E2E8F0] flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
                  <span>
                    Email verification is strictly controlled by Firebase Authentication (`email_verified` token claim). Administrators cannot manually mark an email as verified without confirmation from Firebase Auth. Clients can trigger a fresh verification link from their gate screen.
                  </span>
                </div>

                <div className="space-y-3 pt-2">
                  <label className="block text-xs font-medium text-[#CBD5E1]">Verification Review Notes / Missing Info Request</label>
                  <textarea
                    rows={3}
                    value={verificationNote}
                    onChange={(e) => setVerificationNote(e.target.value)}
                    placeholder="Record findings, corrections needed, or missing documentation..."
                    className="tp-input text-xs"
                  />
                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        openConfirm({
                          title: 'Approve Client Verification',
                          description: `Marks ${client.displayName} as approved and active.`,
                          confirmLabel: 'Approve',
                          tone: 'emerald',
                          requireReason: false,
                          onConfirm: (r) =>
                            updateClientStatusAtomic({
                              actor,
                              client,
                              nextStatus: 'active',
                              approvalStatus: 'approved',
                              reviewNotes: verificationNote || r,
                              reason: verificationNote || r || 'Verification approved',
                              actionCode: 'VERIFICATION_APPROVED',
                              notifyTitle: 'Verification Approved',
                              notifyMessage: 'Your TASKPAYCOM registration review is complete and approved.',
                            }),
                        })
                      }
                      className="cta-emerald-glow px-4 py-2 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold cursor-pointer"
                    >
                      Approve Registration
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        if (verificationNote.trim().length < 4) {
                          onToast('error', 'Describe the missing information in the review notes field first.');
                          return;
                        }
                        setBusy(true);
                        try {
                          await updateClientStatusAtomic({
                            actor,
                            client,
                            nextStatus: 'pending',
                            approvalStatus: 'changes_requested',
                            reviewNotes: verificationNote,
                            reason: verificationNote,
                            actionCode: 'REQUEST_CORRECTIONS',
                            notifyTitle: 'Action Required: Account Verification',
                            notifyMessage: `Please update your registration details: ${verificationNote.trim().slice(0, 360)}`,
                          });
                          onToast('success', 'Correction request sent to client.');
                          await onClientUpdated(client.uid);
                          await loadClientDetails();
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="glass-btn px-4 py-2 rounded-xl text-xs font-semibold text-amber-300 border-amber-500/30 cursor-pointer"
                    >
                      Request Corrections
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        openConfirm({
                          title: 'Reject Registration',
                          description: `Records a rejected registration decision for ${client.displayName}.`,
                          confirmLabel: 'Reject',
                          tone: 'rose',
                          requireReason: true,
                          onConfirm: (r) =>
                            updateClientStatusAtomic({
                              actor,
                              client,
                              nextStatus: 'pending',
                              approvalStatus: 'rejected',
                              reviewNotes: r,
                              reason: r,
                              actionCode: 'VERIFICATION_REJECTED',
                              notifyTitle: 'Verification Update',
                              notifyMessage: `Registration could not be approved. Reason: ${r}`,
                            }),
                        })
                      }
                      className="glass-btn px-4 py-2 rounded-xl text-xs font-semibold text-rose-300 border-rose-500/30 cursor-pointer"
                    >
                      Reject with Reason
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: Onboarding */}
          {tab === 'onboarding' && (
            <div className="glass-panel rounded-2xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="tp-card-title text-[#F8FAFC]">7-Stage Onboarding Progress ({completedStagesCount}/7)</h2>
                  <p className="text-xs text-[#94A3B8] mt-1">
                    Policy versions: Terms {client.termsVersion || '—'} · Privacy {client.privacyVersion || '—'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await sendClientNotification({
                        actor,
                        clientUid: client.uid,
                        clientName: client.displayName,
                        title: 'Onboarding Reminder',
                        message: 'Please complete any remaining onboarding stages on your TASKPAYCOM account.',
                        category: 'system',
                      });
                      onToast('success', 'Onboarding reminder sent.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="glass-btn px-4 py-2 rounded-xl text-xs font-semibold text-[#00D98B] cursor-pointer"
                >
                  Send Onboarding Reminder
                </button>
              </div>

              <div className="space-y-2.5">
                {onboardingStages.map((s) => (
                  <div
                    key={s.step}
                    className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      s.complete
                        ? 'bg-[#00D98B]/8 border-[#00D98B]/25'
                        : 'bg-[#080F1B]/70 border-white/[0.08]'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                          s.complete ? 'bg-[#00D98B] text-[#050A12]' : 'bg-white/10 text-[#94A3B8]'
                        }`}
                      >
                        {s.step}
                      </span>
                      <div>
                        <p className="text-sm font-semibold text-[#F8FAFC]">{s.title}</p>
                        {!s.complete && s.missing && <p className="text-xs text-amber-300 mt-0.5">{s.missing}</p>}
                      </div>
                    </div>
                    <span className={`text-xs font-semibold ${s.complete ? 'text-[#00D98B]' : 'text-amber-300'}`}>
                      {s.complete ? 'Completed' : 'Pending / Incomplete'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 5: Wallet & Financial History */}
          {tab === 'finance' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Available Balance</p>
                  <p className="text-xl font-bold text-[#00D98B] tabular-nums mt-1">{formatUsd(client.walletBalance)}</p>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Pending Balance</p>
                  <p className="text-xl font-bold text-amber-300 tabular-nums mt-1">{formatUsd(client.pendingBalance)}</p>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Verified Deposits</p>
                  <p className="text-xl font-bold text-[#38BDF8] tabular-nums mt-1">{formatUsd(totalDepositsUsd)}</p>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Completed Withdrawals</p>
                  <p className="text-xl font-bold text-[#F8FAFC] tabular-nums mt-1">{formatUsd(totalPaidWithdrawalsUsd)}</p>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Pending Withdrawals</p>
                  <p className="text-lg font-bold text-amber-300 tabular-nums mt-1">{formatUsd(pendingWithdrawalsUsd)}</p>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Verified Premium Paid</p>
                  <p className="text-lg font-bold text-[#C4B5FD] tabular-nums mt-1">{formatUsd(verifiedPremiumUsd)}</p>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Net Adjustments</p>
                  <p className="text-lg font-bold text-[#F8FAFC] tabular-nums mt-1">{formatUsd(netAdjustmentsUsd)}</p>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Total Earned</p>
                  <p className="text-lg font-bold text-[#00D98B] tabular-nums mt-1">{formatUsd(client.totalEarned)}</p>
                </div>
              </div>

              {/* Atomic Idempotent Ledger Adjustment */}
              {isSuperAdmin && (
                <form onSubmit={handleWalletAdjustSubmit} className="glass-panel rounded-2xl p-6 space-y-4">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-[#00D98B]" />
                    <h2 className="tp-card-title text-[#F8FAFC]">Atomic Wallet Ledger Adjustment</h2>
                  </div>
                  <p className="text-xs text-[#94A3B8]">
                    Executes inside an atomic Firestore transaction with idempotency protection, writing an immutable `walletTransactions` entry and audit record together. Never allows negative balances or duplicate processing.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <select value={adjDirection} onChange={(e) => setAdjDirection(e.target.value as 'credit' | 'debit')} className="tp-input text-xs">
                      <option value="credit">Credit (+ USD)</option>
                      <option value="debit">Debit (- USD)</option>
                    </select>
                    <input type="number" step="0.01" min="0.01" placeholder="Amount USD" value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} className="tp-input text-xs tabular-nums" />
                    <input value={adjKey} onChange={(e) => setAdjKey(e.target.value)} placeholder="Idempotency Key" className="tp-input text-xs font-mono" />
                    <button type="submit" disabled={busy} className="cta-emerald-glow px-4 py-2 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold cursor-pointer">
                      Review Adjustment
                    </button>
                  </div>
                  <input value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="Required reason / reference for immutable ledger audit..." className="tp-input text-xs" />
                </form>
              )}

              {/* Transactions Table */}
              <div className="glass-panel rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-white/[0.08]">
                  <h2 className="tp-card-title text-[#F8FAFC]">Immutable Transaction Ledger ({transactions.length})</h2>
                </div>
                {transactions.length === 0 ? (
                  <div className="p-8 text-center text-sm text-[#94A3B8]">No wallet transactions recorded for this client.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-[#94A3B8]">
                          <th className="py-3 px-5">Reference</th>
                          <th className="py-3 px-4">Type</th>
                          <th className="py-3 px-4">Amount</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4">Description</th>
                          <th className="py-3 px-5 text-right">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {transactions.map((tx) => (
                          <tr key={tx.id} className="hover:bg-white/[0.025]">
                            <td className="py-3 px-5 font-mono text-[#CBD5E1]">{tx.reference}</td>
                            <td className="py-3 px-4 capitalize text-[#F8FAFC]">{tx.type}</td>
                            <td className={`py-3 px-4 tabular-nums font-semibold ${tx.direction === 'credit' ? 'text-[#00D98B]' : 'text-rose-300'}`}>
                              {tx.direction === 'credit' ? '+' : '-'}{formatUsd(tx.amountUsd)}
                            </td>
                            <td className="py-3 px-4"><StatusLabel status={tx.status} /></td>
                            <td className="py-3 px-4 text-[#CBD5E1] max-w-xs truncate">{tx.description}</td>
                            <td className="py-3 px-5 text-right text-[#94A3B8] tabular-nums whitespace-nowrap">{formatDateTime(tx.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 6: Premium Membership */}
          {tab === 'membership' && (
            <div className="space-y-6">
              <form onSubmit={handleSaveMembership} className="glass-panel rounded-2xl p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <Crown className="w-4 h-4 text-[#C4B5FD]" />
                  <h2 className="tp-card-title text-[#F8FAFC]">Premium Membership Governance</h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div>
                    <label className="block text-[#94A3B8] mb-1">Plan Tier</label>
                    <select value={memTier} onChange={(e) => setMemTier(e.target.value as PlanTier)} className="tp-input">
                      <option value="starter">Starter</option>
                      <option value="growth">Growth</option>
                      <option value="pro">Pro</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] mb-1">Membership Status</label>
                    <select value={memStatus} onChange={(e) => setMemStatus(e.target.value as ClientMembershipStatus)} className="tp-input">
                      <option value="active">Active</option>
                      <option value="pending">Pending</option>
                      <option value="suspended">Suspended</option>
                      <option value="cancelled">Cancelled</option>
                      <option value="expired">Expired</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] mb-1">Expiry Date (optional)</label>
                    <input type="date" value={memExpiry} onChange={(e) => setMemExpiry(e.target.value)} className="tp-input" />
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] mb-1">Outstanding Fee (USD)</label>
                    <input type="number" step="0.01" min="0" value={memFee} onChange={(e) => setMemFee(e.target.value)} className="tp-input tabular-nums" />
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-3">
                  <input required value={memReason} onChange={(e) => setMemReason(e.target.value)} placeholder="Mandatory administrative reason for membership change..." className="tp-input flex-1 text-xs" />
                  <button type="submit" disabled={busy} className="cta-emerald-glow px-5 py-2.5 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold cursor-pointer whitespace-nowrap">
                    Save Membership
                  </button>
                </div>
              </form>

              <div className="glass-panel rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-white/[0.08]">
                  <h3 className="tp-card-title text-[#F8FAFC]">Subscription Payment History ({payments.length})</h3>
                </div>
                {payments.length === 0 ? (
                  <div className="p-8 text-center text-sm text-[#94A3B8]">No subscription payments recorded.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-[#94A3B8]">
                          <th className="py-3 px-5">Paystack Ref</th>
                          <th className="py-3 px-4">Plan</th>
                          <th className="py-3 px-4">Amount</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-5 text-right">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {payments.map((p) => (
                          <tr key={p.id}>
                            <td className="py-3 px-5 font-mono text-[#CBD5E1]">{p.paystackReference}</td>
                            <td className="py-3 px-4 capitalize text-[#F8FAFC]">{p.planTier} ({p.billingCycle})</td>
                            <td className="py-3 px-4 tabular-nums font-semibold text-[#00D98B]">{formatUsd(p.amountUsd)}</td>
                            <td className="py-3 px-4"><StatusLabel status={p.status} /></td>
                            <td className="py-3 px-5 text-right text-[#94A3B8] tabular-nums">{formatDateTime(p.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 7: Video Activity */}
          {tab === 'videos' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Available Campaigns</p>
                  <p className="text-xl font-bold text-[#F8FAFC] tabular-nums mt-1">{videoTasks.filter((t) => t.active).length}</p>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Verified Completions</p>
                  <p className="text-xl font-bold text-[#00D98B] tabular-nums mt-1">{completions.length}</p>
                </div>
                <div className="glass-card rounded-2xl p-4">
                  <p className="text-xs text-[#94A3B8]">Watched Today</p>
                  <p className="text-xl font-bold text-[#38BDF8] tabular-nums mt-1">{client.videosWatchedToday || 0}</p>
                </div>
              </div>

              <div className="glass-panel rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-white/[0.08]">
                  <h2 className="tp-card-title text-[#F8FAFC]">Verified Completion History</h2>
                </div>
                {completions.length === 0 ? (
                  <div className="p-8 text-center text-sm text-[#94A3B8]">No video completions recorded for this client yet.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-[#94A3B8]">
                          <th className="py-3 px-5">Campaign</th>
                          <th className="py-3 px-4">Watched</th>
                          <th className="py-3 px-4">Reward</th>
                          <th className="py-3 px-4">Date Key</th>
                          <th className="py-3 px-5 text-right">Timestamp</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {completions.map((c) => (
                          <tr key={c.id}>
                            <td className="py-3 px-5 font-medium text-[#F8FAFC]">{c.taskTitle}</td>
                            <td className="py-3 px-4 tabular-nums text-[#CBD5E1]">{c.watchedSeconds}s</td>
                            <td className="py-3 px-4 tabular-nums font-semibold text-[#00D98B]">{formatUsd(c.rewardUsd)}</td>
                            <td className="py-3 px-4 text-[#94A3B8]">{c.watchDate}</td>
                            <td className="py-3 px-5 text-right text-[#94A3B8] tabular-nums">{formatDateTime(c.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 8: Reviews & Ratings */}
          {tab === 'reviews' && (
            <div className="space-y-4">
              {reviews.length === 0 ? (
                <div className="glass-panel rounded-2xl p-8 text-center text-sm text-[#94A3B8]">
                  No reviews submitted by this client.
                </div>
              ) : (
                reviews.map((r) => {
                  const d = reviewDrafts[r.id] || { status: r.status, adminResponse: r.adminResponse || '', moderationReason: r.moderationReason || '' };
                  return (
                    <div key={r.id} className="glass-panel rounded-2xl p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-amber-400 font-semibold text-xs">{'★'.repeat(r.rating)}{'☆'.repeat(Math.max(0, 5 - r.rating))}</span>
                          <span className="text-sm font-semibold text-[#F8FAFC]">{r.title}</span>
                          <StatusLabel status={r.status} />
                        </div>
                        <span className="text-xs text-[#94A3B8] tabular-nums">{formatDateTime(r.createdAt)}</span>
                      </div>
                      <p className="text-xs text-[#CBD5E1] leading-relaxed">{r.body}</p>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-white/[0.08]">
                        <select value={d.status} onChange={(e) => setReviewDrafts((prev) => ({ ...prev, [r.id]: { ...d, status: e.target.value as ReviewStatus } }))} className="tp-input text-xs">
                          <option value="pending">Pending</option>
                          <option value="published">Published</option>
                          <option value="hidden">Hidden</option>
                        </select>
                        <input value={d.moderationReason} onChange={(e) => setReviewDrafts((prev) => ({ ...prev, [r.id]: { ...d, moderationReason: e.target.value } }))} placeholder="Moderation reason..." className="tp-input text-xs" />
                        <input value={d.adminResponse} onChange={(e) => setReviewDrafts((prev) => ({ ...prev, [r.id]: { ...d, adminResponse: e.target.value } }))} placeholder="Public admin response..." className="tp-input text-xs" />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await moderateReviewAsAdmin({
                                actor,
                                reviewId: r.id,
                                clientUid: client.uid,
                                status: d.status,
                                adminResponse: d.adminResponse,
                                moderationReason: d.moderationReason,
                              });
                              onToast('success', 'Review moderation saved (original client text preserved).');
                              await loadClientDetails();
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="glass-btn px-4 py-1.5 text-xs font-semibold text-[#00D98B] rounded-xl cursor-pointer"
                        >
                          Save Moderation
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 9: Complaints & Support */}
          {tab === 'support' && (
            <div className="space-y-4">
              {tickets.length === 0 ? (
                <div className="glass-panel rounded-2xl p-8 text-center text-sm text-[#94A3B8]">
                  No complaints or support tickets submitted by this client.
                </div>
              ) : (
                tickets.map((tk) => {
                  const d = ticketDrafts[tk.id] || {
                    status: tk.status,
                    priority: tk.priority,
                    adminReply: tk.adminReply || '',
                    assignedToUid: tk.assignedToUid || '',
                    assignedDepartment: tk.assignedDepartment || 'Customer Support',
                    escalated: Boolean(tk.escalated),
                  };
                  return (
                    <div key={tk.id} className="glass-panel rounded-2xl p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#F8FAFC]">{tk.subject}</span>
                          <StatusLabel status={tk.status} />
                          {tk.escalated && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30">
                              Escalated
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-[#94A3B8] tabular-nums">{tk.id} · {formatDateTime(tk.createdAt)}</span>
                      </div>
                      <p className="text-xs text-[#CBD5E1] leading-relaxed">{tk.description}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-white/[0.08]">
                        <select value={d.status} onChange={(e) => setTicketDrafts((p) => ({ ...p, [tk.id]: { ...d, status: e.target.value as TicketStatus } }))} className="tp-input text-xs">
                          <option value="open">Open</option>
                          <option value="in_review">In Review</option>
                          <option value="resolved">Resolved</option>
                          <option value="closed">Closed</option>
                        </select>
                        <select value={d.priority} onChange={(e) => setTicketDrafts((p) => ({ ...p, [tk.id]: { ...d, priority: e.target.value as TicketPriority } }))} className="tp-input text-xs">
                          <option value="low">Low Priority</option>
                          <option value="medium">Medium Priority</option>
                          <option value="high">High Priority</option>
                        </select>
                        <select value={d.assignedDepartment} onChange={(e) => setTicketDrafts((p) => ({ ...p, [tk.id]: { ...d, assignedDepartment: e.target.value } }))} className="tp-input text-xs">
                          {CLIENT_DEPARTMENTS.map((dep) => <option key={dep} value={dep}>{dep}</option>)}
                        </select>
                        <select value={d.assignedToUid} onChange={(e) => setTicketDrafts((p) => ({ ...p, [tk.id]: { ...d, assignedToUid: e.target.value } }))} className="tp-input text-xs">
                          <option value="">Unassigned Staff</option>
                          {staffMembers.map((st) => <option key={st.uid} value={st.uid}>{st.displayName} ({st.role})</option>)}
                        </select>
                      </div>
                      <textarea rows={2} value={d.adminReply} onChange={(e) => setTicketDrafts((p) => ({ ...p, [tk.id]: { ...d, adminReply: e.target.value } }))} placeholder="Reply visible to the client (put private notes in Notes & Timeline tab)..." className="tp-input text-xs" />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                          <input type="checkbox" checked={d.escalated} onChange={(e) => setTicketDrafts((p) => ({ ...p, [tk.id]: { ...d, escalated: e.target.checked } }))} />
                          Escalate ticket
                        </label>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            const assignee = staffMembers.find((s) => s.uid === d.assignedToUid);
                            setBusy(true);
                            try {
                              await updateTicketAsAdmin({
                                actor,
                                ticketId: tk.id,
                                clientUid: client.uid,
                                updates: {
                                  ...d,
                                  assignedToName: assignee?.displayName || '',
                                },
                              });
                              onToast('success', 'Support ticket updated and audited.');
                              await loadClientDetails();
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="cta-emerald-glow px-4 py-1.5 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold cursor-pointer"
                        >
                          Update Ticket
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 10: Communication & Files */}
          {tab === 'communication' && (
            <div className="space-y-6">
              <form onSubmit={handleSendInApp} className="glass-panel rounded-2xl p-6 space-y-4">
                <h2 className="tp-card-title text-[#F8FAFC]">Send In-App Notification</h2>
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: 'verify' as const, label: 'Verification' },
                    { id: 'onboarding' as const, label: 'Onboarding' },
                    { id: 'approval' as const, label: 'Approval' },
                    { id: 'restriction' as const, label: 'Restriction' },
                    { id: 'payment' as const, label: 'Payment' },
                    { id: 'premium' as const, label: 'Premium' },
                    { id: 'support' as const, label: 'Support' },
                  ].map((p) => (
                    <button key={p.id} type="button" onClick={() => applyNotifPreset(p.id)} className="glass-btn px-3 py-1.5 rounded-lg text-[11px] font-medium text-[#CBD5E1] hover:text-[#00D98B] cursor-pointer">
                      {p.label} preset
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <select value={notifCategory} onChange={(e) => setNotifCategory(e.target.value as typeof notifCategory)} className="tp-input text-xs">
                    <option value="system">System</option>
                    <option value="security">Security</option>
                    <option value="finance">Finance</option>
                    <option value="task">Tasks</option>
                    <option value="support">Support</option>
                  </select>
                  <input value={notifTitle} onChange={(e) => setNotifTitle(e.target.value)} placeholder="Notification title..." className="tp-input text-xs md:col-span-2" />
                </div>
                <textarea rows={3} value={notifMessage} onChange={(e) => setNotifMessage(e.target.value)} placeholder="Message visible inside the client's notification center..." className="tp-input text-xs" />
                <button type="submit" disabled={busy} className="cta-emerald-glow px-5 py-2.5 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold cursor-pointer">
                  Send Notification
                </button>
              </form>

              <form onSubmit={handleSendGmail} className="glass-panel rounded-2xl p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-[#38BDF8]" />
                  <h2 className="tp-card-title text-[#F8FAFC]">Send Official Email via Connected Gmail Mailbox</h2>
                </div>
                {mailboxes.length === 0 ? (
                  <p className="text-xs text-[#94A3B8]">
                    No connected organizational Gmail mailboxes are registered yet. Connect one inside the Gmail Control Centre to send real emails directly to {client.email}.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <select value={selectedMailboxId} onChange={(e) => setSelectedMailboxId(e.target.value)} className="tp-input text-xs">
                        {mailboxes.map((mb) => (
                          <option key={mb.id} value={mb.id}>
                            {mb.displayName} ({mb.email}) {getMailboxSession(mb.id) ? '— Session Ready' : '— Needs Auth'}
                          </option>
                        ))}
                      </select>
                      <input disabled value={`To: ${client.email}`} className="tp-input text-xs opacity-75" />
                    </div>
                    <input required value={emailSubject} onChange={(e) => setEmailSubject(e.target.value)} placeholder="Email subject..." className="tp-input text-xs" />
                    <textarea required rows={4} value={emailBody} onChange={(e) => setEmailBody(e.target.value)} placeholder="Official email body..." className="tp-input text-xs" />
                    <button type="submit" disabled={busy} className="glass-btn px-5 py-2.5 rounded-xl text-xs font-semibold text-[#38BDF8] border-[#38BDF8]/30 cursor-pointer">
                      Send Real Email via Gmail API
                    </button>
                  </>
                )}
              </form>

              <div className="glass-panel rounded-2xl p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <FolderOpen className="w-4 h-4 text-[#00D98B]" />
                  <h2 className="tp-card-title text-[#F8FAFC]">Client Documents &amp; Storage Files</h2>
                </div>
                {storageFiles.length === 0 ? (
                  <p className="text-xs text-[#94A3B8]">
                    No uploaded files found for this client in Firebase Storage. {filesNotice}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {storageFiles.map((file) => (
                      <div key={file.fullPath} className="p-4 rounded-xl bg-[#080F1B]/70 border border-white/[0.08] flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#F8FAFC] truncate">{file.name}</p>
                          <p className="text-[11px] text-[#94A3B8]">{file.stage} · {file.contentType}</p>
                        </div>
                        <a href={file.url} target="_blank" rel="noopener noreferrer" className="glass-btn inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-medium text-[#00D98B] shrink-0">
                          <ExternalLink className="w-3 h-3" />
                          View
                        </a>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 11: Notes & Timeline */}
          {tab === 'notes' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 space-y-4">
                <form onSubmit={handleAddNote} className="glass-panel rounded-2xl p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <StickyNote className="w-4 h-4 text-amber-300" />
                    <h2 className="text-sm font-semibold text-[#F8FAFC]">Add Private Internal Note</h2>
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Stored in private `clientNotes`. Strictly hidden from clients and append-only.
                  </p>
                  <select value={noteCategory} onChange={(e) => setNoteCategory(e.target.value as ClientNoteCategory)} className="tp-input text-xs">
                    <option value="general">General Observation</option>
                    <option value="review">Account Review</option>
                    <option value="verification">Verification</option>
                    <option value="support">Support Follow-Up</option>
                    <option value="finance">Finance Note</option>
                    <option value="follow_up">Follow-Up Action</option>
                  </select>
                  <input value={noteRelatedId} onChange={(e) => setNoteRelatedId(e.target.value)} placeholder="Related record ID (optional)" className="tp-input text-xs" />
                  <textarea rows={3} required value={noteContent} onChange={(e) => setNoteContent(e.target.value)} placeholder="Write internal note..." className="tp-input text-xs" />
                  <button type="submit" disabled={busy} className="cta-emerald-glow w-full py-2.5 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold cursor-pointer">
                    Save Private Note
                  </button>
                </form>

                <div className="glass-panel rounded-2xl p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-[#F8FAFC]">Internal Notes History ({notes.length})</h3>
                  {notes.length === 0 ? (
                    <p className="text-xs text-[#94A3B8]">No internal notes recorded yet.</p>
                  ) : (
                    <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                      {notes.map((n) => (
                        <div key={n.id} className="p-3 rounded-xl bg-[#080F1B]/70 border border-white/[0.08] space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-amber-300 capitalize">{n.category.replace('_', ' ')}</span>
                            <span className="text-[#64748B] tabular-nums">{formatDateTime(n.createdAt)}</span>
                          </div>
                          <p className="text-xs text-[#E2E8F0] whitespace-pre-wrap">{n.content}</p>
                          <p className="text-[10px] text-[#64748B]">By {n.authorEmail}{n.relatedRecordId ? ` · Ref: ${n.relatedRecordId}` : ''}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="lg:col-span-7 glass-panel rounded-2xl p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-[#38BDF8]" />
                  <h2 className="text-sm font-semibold text-[#F8FAFC]">Chronological Activity &amp; Audit Timeline ({timeline.length})</h2>
                </div>
                {timeline.length === 0 ? (
                  <p className="text-xs text-[#94A3B8]">No activity recorded yet.</p>
                ) : (
                  <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-1">
                    {timeline.map((item) => (
                      <div key={item.id} className="p-3.5 rounded-xl bg-[#080F1B]/70 border border-white/[0.08] flex items-start gap-3">
                        <span
                          className={`mt-0.5 p-1.5 rounded-lg shrink-0 ${
                            item.actorType === 'admin'
                              ? 'bg-[#C4B5FD]/15 text-[#C4B5FD]'
                              : 'bg-[#00D98B]/15 text-[#00D98B]'
                          }`}
                        >
                          {item.actorType === 'admin' ? <FileText className="w-3.5 h-3.5" /> : <Activity className="w-3.5 h-3.5" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-[#F8FAFC]">
                              {item.label}{' '}
                              <span className="text-[10px] font-medium uppercase text-[#94A3B8]">
                                · {item.actorType}
                              </span>
                            </p>
                            <span className="text-[11px] text-[#64748B] tabular-nums">
                              {item.at ? new Date(item.at).toLocaleString() : '—'}
                            </span>
                          </div>
                          <p className="text-xs text-[#CBD5E1] mt-1">{item.detail}</p>
                          {item.ref && <p className="text-[10px] font-mono text-[#64748B] mt-0.5">Ref: {item.ref}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Confirmation Modal */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-[#050A12]/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-md glass-panel rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-bold text-[#F8FAFC]">{confirmModal.title}</h3>
            <p className="text-xs text-[#CBD5E1] leading-relaxed">{confirmModal.description}</p>
            {confirmModal.requireReason && (
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Administrative Reason *</label>
                <textarea
                  rows={3}
                  value={confirmReason}
                  onChange={(e) => setConfirmReason(e.target.value)}
                  placeholder="Recorded permanently in immutable audit logs..."
                  className="tp-input text-xs"
                />
              </div>
            )}
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmModal(null)}
                className="glass-btn px-4 py-2 text-xs font-medium text-[#CBD5E1] rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void executeConfirm()}
                className={`px-4 py-2 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-60 ${
                  confirmModal.tone === 'rose'
                    ? 'bg-rose-500 hover:bg-rose-400 text-white'
                    : confirmModal.tone === 'amber'
                      ? 'bg-amber-400 hover:bg-amber-300 text-[#050A12]'
                      : 'bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12]'
                }`}
              >
                {busy ? 'Processing...' : confirmModal.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
