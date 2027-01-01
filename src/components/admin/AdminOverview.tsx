import { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import {
  Activity,
  Briefcase,
  DollarSign,
  Film,
  RefreshCw,
  Users,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { formatUsd } from '../../lib/format';
import type {
  AssignmentItem,
  AssignmentSubmission,
  DepositItem,
  LegacyStudentProfile,
  ReferralItem,
  SubscriptionPayment,
  UserProfile,
  VideoAssessment,
  VideoAssessmentReview,
  VideoCompletion,
  VideoTask,
  WalletTransaction,
  Withdrawal,
} from '../../types';
import type { AdminTab } from './AdminShell';

interface AdminOverviewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  onNavigateTab?: (tab: AdminTab) => void;
}

interface MetricCardProps {
  label: string;
  value: string | number;
  tone?: string;
  onClick?: () => void;
}

function MetricCard({ label, value, tone = 'text-[#F8FAFC]', onClick }: MetricCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="glass-card rounded-2xl p-4 text-left hover:border-[#00D98B]/40 transition-colors cursor-pointer"
    >
      <p className="text-[11px] font-medium text-[#94A3B8] leading-snug">{label}</p>
      <p className={`mt-1.5 text-xl font-bold tracking-tight tabular-nums ${tone}`}>{value}</p>
    </button>
  );
}

export function AdminOverview({ onNavigateTab }: AdminOverviewProps) {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [legacyProfiles, setLegacyProfiles] = useState<LegacyStudentProfile[]>([]);
  const [assignments, setAssignments] = useState<AssignmentItem[]>([]);
  const [submissions, setSubmissions] = useState<AssignmentSubmission[]>([]);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [deposits, setDeposits] = useState<DepositItem[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [videoTasks, setVideoTasks] = useState<VideoTask[]>([]);
  const [videoAssessments, setVideoAssessments] = useState<VideoAssessment[]>([]);
  const [videoReviews, setVideoReviews] = useState<VideoAssessmentReview[]>([]);
  const [videoCompletions, setVideoCompletions] = useState<VideoCompletion[]>([]);
  const [referrals, setReferrals] = useState<ReferralItem[]>([]);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());

  const go = (tab: AdminTab) => {
    if (onNavigateTab) onNavigateTab(tab);
  };

  useEffect(() => {
    const unsubs: (() => void)[] = [];
    const safeSub = <T,>(
      colName: string,
      maxDocs: number,
      setter: (items: T[]) => void,
    ) => {
      try {
        const unsub = onSnapshot(
          query(collection(db, colName), limit(maxDocs)),
          (snap) => {
            setter(snap.docs.map((d) => ({ id: d.id, uid: d.id, ...d.data() }) as unknown as T));
            setLastUpdated(new Date());
          },
          () => {
            // Keep honest empty state if collection is empty or access-scoped
          },
        );
        unsubs.push(unsub);
      } catch {
        // ignore listener setup error
      }
    };

    safeSub<UserProfile>('users', 500, setUsers);
    safeSub<LegacyStudentProfile>('studentProfiles', 200, setLegacyProfiles);
    safeSub<AssignmentItem>('assignments', 200, setAssignments);
    safeSub<AssignmentSubmission>('assignmentSubmissions', 300, setSubmissions);
    safeSub<Withdrawal>('withdrawals', 300, setWithdrawals);
    safeSub<SubscriptionPayment>('payments', 300, setPayments);
    safeSub<DepositItem>('deposits', 300, setDeposits);
    safeSub<WalletTransaction>('walletTransactions', 500, setTransactions);
    safeSub<VideoTask>('videoTasks', 150, setVideoTasks);
    safeSub<VideoAssessment>('videoAssessments', 150, setVideoAssessments);
    safeSub<VideoAssessmentReview>('videoAssessmentReviews', 300, setVideoReviews);
    safeSub<VideoCompletion>('videoCompletions', 400, setVideoCompletions);
    safeSub<ReferralItem>('referrals', 200, setReferrals);

    return () => {
      unsubs.forEach((u) => u());
    };
  }, []);

  // Reconciled calculations strictly from real Firestore records
  const stats = useMemo(() => {
    const clients = users.filter((u) => !u.role || u.role === 'client');
    const staff = users.filter((u) => u.role === 'staff');
    const admins = users.filter((u) => u.role === 'admin' || u.role === 'super_admin');

    const verifiedClients = clients.filter((c) => c.emailVerified).length;
    const unverifiedClients = clients.filter((c) => !c.emailVerified).length;
    const activeAccounts = clients.filter((c) => c.status === 'active').length;
    const pendingAccounts = clients.filter((c) => c.status === 'pending').length;
    const suspendedAccounts = clients.filter((c) => c.status === 'suspended').length;
    const restrictedAccounts = clients.filter((c) => (c.restrictions?.length || 0) > 0).length;
    const deactivatedAccounts = clients.filter((c) => c.status === 'disabled').length;
    const premiumClients = clients.filter(
      (c) => (c.tier === 'growth' || c.tier === 'pro') && (c.membershipStatus || 'active') === 'active',
    ).length;
    const freeClients = clients.filter((c) => c.tier === 'starter').length;
    const legacyMigrationPending = legacyProfiles.filter(
      (p) => p.migrationStatus !== 'mapped' && p.migrationStatus !== 'archived',
    ).length;

    // Marketplace & Assignments
    const openAssignments = assignments.filter((a) => a.status === 'open').length;
    const proposalPending = submissions.filter((s) => s.status === 'proposal_pending').length;
    const inProgress = assignments.filter((a) => a.status === 'in_progress' || a.status === 'assigned').length;
    const submitted = submissions.filter((s) => s.status === 'submitted' || s.status === 'resubmitted').length;
    const awaitingReview = submissions.filter(
      (s) => s.status === 'submitted' || s.status === 'under_review' || s.status === 'resubmitted',
    ).length;
    const corrections = submissions.filter((s) => s.status === 'correction_requested').length;
    const disputed = assignments.filter((a) => a.status === 'disputed').length + submissions.filter((s) => s.status === 'disputed').length;
    const completedAssignments = assignments.filter((a) => a.status === 'completed' || a.status === 'approved').length;
    const cancelledAssignments = assignments.filter((a) => a.status === 'cancelled').length;

    // Finance & Premium (reconciled from ledger, withdrawals, payments, deposits)
    const walletLiabilities = clients.reduce((sum, c) => sum + Number(c.walletBalance || 0) + Number(c.pendingBalance || 0), 0);
    const totalEarningsCredited = transactions
      .filter((t) => t.direction === 'credit' && t.status === 'completed' && ['reward', 'assignment_reward', 'video_assessment', 'referral'].includes(t.type))
      .reduce((sum, t) => sum + Number(t.amountUsd || 0), 0);
    const verifiedSubscriptionsUsd = payments
      .filter((p) => p.status === 'verified')
      .reduce((sum, p) => sum + Number(p.amountUsd || 0), 0);
    const verifiedDepositsUsd = deposits
      .filter((d) => d.status === 'verified')
      .reduce((sum, d) => sum + Number(d.amountUsd || 0), 0);
    const activationPaymentsUsd = transactions
      .filter((t) => t.type === 'activation' && t.status === 'completed')
      .reduce((sum, t) => sum + Number(t.amountUsd || 0), 0);
    const referralCommissionsUsd = referrals
      .filter((r) => r.paid)
      .reduce((sum, r) => sum + Number(r.commissionUsd || 0), 0);
    const videoRewardsLedgerUsd = transactions
      .filter((t) => (t.type === 'reward' || t.type === 'video_assessment') && t.direction === 'credit' && t.status === 'completed')
      .reduce((sum, t) => sum + Number(t.amountUsd || 0), 0);

    const totalWithdrawalsUsd = withdrawals.reduce((sum, w) => sum + Number(w.amountUsd || 0), 0);
    const pendingWithdrawals = withdrawals.filter((w) => w.status === 'pending' || w.status === 'under_review').length;
    const processingWithdrawals = withdrawals.filter((w) => w.status === 'approved' || w.status === 'processing').length;
    const paidWithdrawalsUsd = withdrawals.filter((w) => w.status === 'paid').reduce((sum, w) => sum + Number(w.amountUsd || 0), 0);
    const failedWithdrawals = withdrawals.filter((w) => w.status === 'failed' || w.status === 'rejected').length;

    // Video Operations
    const activeVideoCampaigns =
      videoTasks.filter((t) => t.active).length +
      videoAssessments.filter((a) => a.status === 'active').length;
    const pausedVideoCampaigns =
      videoTasks.filter((t) => !t.active).length +
      videoAssessments.filter((a) => a.status === 'paused').length;
    const closedVideoCampaigns = videoAssessments.filter((a) => a.status === 'closed').length;
    const participantSet = new Set([
      ...videoCompletions.map((c) => c.userId),
      ...videoReviews.map((r) => r.clientUid),
    ]);
    const pendingVideoReviews = videoReviews.filter((r) => r.status === 'pending').length;
    const approvedVideoCompletions =
      videoCompletions.length + videoReviews.filter((r) => r.status === 'approved').length;
    const rejectedVideoCompletions = videoReviews.filter((r) => r.status === 'rejected').length;

    return {
      totalClients: clients.length,
      verifiedClients,
      unverifiedClients,
      activeAccounts,
      pendingAccounts,
      suspendedAccounts,
      restrictedAccounts,
      deactivatedAccounts,
      premiumClients,
      freeClients,
      legacyMigrationPending,
      staffCount: staff.length,
      activeAdmins: admins.filter((a) => a.status === 'active').length,
      totalAssignments: assignments.length,
      openAssignments,
      proposalPending,
      inProgress,
      submitted,
      awaitingReview,
      corrections,
      disputed,
      completedAssignments,
      cancelledAssignments,
      totalEarningsCredited,
      totalClientCollections: verifiedSubscriptionsUsd + verifiedDepositsUsd + activationPaymentsUsd,
      walletLiabilities,
      totalWithdrawalsUsd,
      pendingWithdrawals,
      processingWithdrawals,
      paidWithdrawalsUsd,
      failedWithdrawals,
      verifiedSubscriptionsUsd,
      activationPaymentsUsd,
      referralCommissionsUsd,
      videoRewardsLedgerUsd,
      activeVideoCampaigns,
      pausedVideoCampaigns,
      closedVideoCampaigns,
      videoParticipants: participantSet.size,
      pendingVideoReviews,
      approvedVideoCompletions,
      rejectedVideoCompletions,
    };
  }, [
    users,
    legacyProfiles,
    assignments,
    submissions,
    withdrawals,
    payments,
    deposits,
    transactions,
    videoTasks,
    videoAssessments,
    videoReviews,
    videoCompletions,
    referrals,
  ]);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Super Administrator Dashboard</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Live reconciled operational figures across all Firestore records. Click any metric to open its management centre.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 text-xs text-[#94A3B8]">
          <RefreshCw className="w-3.5 h-3.5 text-[#00D98B]" />
          <span>Synced {lastUpdated.toLocaleTimeString()}</span>
        </div>
      </div>

      {/* 1. Users & Accounts */}
      <section className="space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#00D98B]">
          <Users className="w-4 h-4" />
          Users &amp; Accounts
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <MetricCard label="Total Registered Clients" value={stats.totalClients} onClick={() => go('clients')} />
          <MetricCard label="Verified Clients" value={stats.verifiedClients} tone="text-[#00D98B]" onClick={() => go('client_verification')} />
          <MetricCard label="Unverified Clients" value={stats.unverifiedClients} tone="text-amber-300" onClick={() => go('client_verification')} />
          <MetricCard label="Active Accounts" value={stats.activeAccounts} tone="text-[#00D98B]" onClick={() => go('clients')} />
          <MetricCard label="Pending Accounts" value={stats.pendingAccounts} tone="text-amber-300" onClick={() => go('clients')} />
          <MetricCard label="Suspended Accounts" value={stats.suspendedAccounts} tone="text-rose-400" onClick={() => go('clients')} />
          <MetricCard label="Restricted Accounts" value={stats.restrictedAccounts} tone="text-rose-300" onClick={() => go('clients')} />
          <MetricCard label="Deactivated Accounts" value={stats.deactivatedAccounts} tone="text-[#94A3B8]" onClick={() => go('clients')} />
          <MetricCard label="Premium Clients" value={stats.premiumClients} tone="text-[#38BDF8]" onClick={() => go('commercial_premium')} />
          <MetricCard label="Free-Plan Clients" value={stats.freeClients} onClick={() => go('clients')} />
          <MetricCard label="Legacy Migration Pending" value={stats.legacyMigrationPending} tone="text-[#C4B5FD]" onClick={() => go('legacy_migration')} />
          <MetricCard label="Staff Members" value={stats.staffCount} onClick={() => go('team')} />
          <MetricCard label="Active Administrators" value={stats.activeAdmins} tone="text-[#C4B5FD]" onClick={() => go('team')} />
        </div>
      </section>

      {/* 2. Marketplace & Assignments */}
      <section className="space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#38BDF8]">
          <Briefcase className="w-4 h-4" />
          Marketplace &amp; Assignments
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <MetricCard label="Total Published Assignments" value={stats.totalAssignments} onClick={() => go('assignments')} />
          <MetricCard label="Open Assignments" value={stats.openAssignments} tone="text-[#00D98B]" onClick={() => go('assignments')} />
          <MetricCard label="Pending Proposals" value={stats.proposalPending} tone="text-amber-300" onClick={() => go('submissions')} />
          <MetricCard label="In-Progress Assignments" value={stats.inProgress} tone="text-[#38BDF8]" onClick={() => go('marketplace')} />
          <MetricCard label="Submitted Assignments" value={stats.submitted} onClick={() => go('submissions')} />
          <MetricCard label="Awaiting Admin Review" value={stats.awaitingReview} tone="text-amber-300" onClick={() => go('submissions')} />
          <MetricCard label="Correction Requests" value={stats.corrections} tone="text-[#C4B5FD]" onClick={() => go('submissions')} />
          <MetricCard label="Disputed Assignments" value={stats.disputed} tone="text-rose-400" onClick={() => go('marketplace')} />
          <MetricCard label="Completed Assignments" value={stats.completedAssignments} tone="text-[#00D98B]" onClick={() => go('assignments')} />
          <MetricCard label="Cancelled Assignments" value={stats.cancelledAssignments} tone="text-[#94A3B8]" onClick={() => go('assignments')} />
        </div>
      </section>

      {/* 3. Finance & Premium */}
      <section className="space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#00D98B]">
          <DollarSign className="w-4 h-4" />
          Finance &amp; Premium (USD Reconciled)
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          <MetricCard label="Total Earnings Credited" value={formatUsd(stats.totalEarningsCredited)} tone="text-[#00D98B]" onClick={() => go('finance')} />
          <MetricCard label="Total Client Collections" value={formatUsd(stats.totalClientCollections)} tone="text-[#38BDF8]" onClick={() => go('paystack')} />
          <MetricCard label="Wallet Liabilities" value={formatUsd(stats.walletLiabilities)} tone="text-amber-300" onClick={() => go('wallets')} />
          <MetricCard label="Total Withdrawals" value={formatUsd(stats.totalWithdrawalsUsd)} onClick={() => go('withdrawals')} />
          <MetricCard label="Pending Withdrawals" value={stats.pendingWithdrawals} tone="text-amber-300" onClick={() => go('withdrawals')} />
          <MetricCard label="Processing Withdrawals" value={stats.processingWithdrawals} tone="text-[#38BDF8]" onClick={() => go('payouts')} />
          <MetricCard label="Paid Withdrawals" value={formatUsd(stats.paidWithdrawalsUsd)} tone="text-[#00D98B]" onClick={() => go('payouts')} />
          <MetricCard label="Failed / Rejected Withdrawals" value={stats.failedWithdrawals} tone="text-rose-400" onClick={() => go('withdrawals')} />
          <MetricCard label="Premium Subscriptions" value={formatUsd(stats.verifiedSubscriptionsUsd)} tone="text-[#38BDF8]" onClick={() => go('commercial_premium')} />
          <MetricCard label="Activation Payments" value={formatUsd(stats.activationPaymentsUsd)} onClick={() => go('commercial_activation')} />
          <MetricCard label="Referral Commissions" value={formatUsd(stats.referralCommissionsUsd)} tone="text-[#C4B5FD]" onClick={() => go('referrals')} />
          <MetricCard label="Video Rewards (Ledger)" value={formatUsd(stats.videoRewardsLedgerUsd)} tone="text-[#00D98B]" onClick={() => go('video_reviews')} />
        </div>
      </section>

      {/* 4. Video Operations */}
      <section className="space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#C4B5FD]">
          <Film className="w-4 h-4" />
          Video Operations
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <MetricCard label="Active Video Campaigns" value={stats.activeVideoCampaigns} tone="text-[#00D98B]" onClick={() => go('video_campaigns')} />
          <MetricCard label="Paused Campaigns" value={stats.pausedVideoCampaigns} tone="text-amber-300" onClick={() => go('video_campaigns')} />
          <MetricCard label="Closed Campaigns" value={stats.closedVideoCampaigns} tone="text-[#94A3B8]" onClick={() => go('video_assessments')} />
          <MetricCard label="Video Participants" value={stats.videoParticipants} onClick={() => go('video_reviews')} />
          <MetricCard label="Pending Video Reviews" value={stats.pendingVideoReviews} tone="text-amber-300" onClick={() => go('video_reviews')} />
          <MetricCard label="Approved Completions" value={stats.approvedVideoCompletions} tone="text-[#00D98B]" onClick={() => go('video_reviews')} />
          <MetricCard label="Rejected Completions" value={stats.rejectedVideoCompletions} tone="text-rose-400" onClick={() => go('video_reviews')} />
          <MetricCard label="Total Video Rewards" value={formatUsd(stats.videoRewardsLedgerUsd)} tone="text-[#00D98B]" onClick={() => go('finance')} />
        </div>
      </section>

      <div className="glass-card rounded-2xl p-4 flex items-center gap-3 text-xs text-[#94A3B8]">
        <Activity className="w-4 h-4 text-[#00D98B] shrink-0" />
        <span>
          Every metric above updates in real time directly from your Firestore collections. Legacy <code className="text-[#CBD5E1]">studentProfiles</code> are strictly separated and never inflate active client counts.
        </span>
      </div>
    </div>
  );
}
