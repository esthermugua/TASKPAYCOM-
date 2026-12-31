import { useCallback, useEffect, useMemo, useState } from 'react';
import { authedFetch } from '../../lib/apiAuth';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Database,
  DollarSign,
  Download,
  RefreshCw,
  Send,
  Share2,
  Wallet,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { attachAuditLog } from '../../lib/audit';
import { adjustClientWalletAtomic } from '../../lib/clientOps';
import {
  creditReferralCommissionAtomic,
  transitionWithdrawalAtomic,
} from '../../lib/enterpriseOps';
import {
  downloadCsv,
  formatDateTime,
  formatUsd,
  getClientCode,
  makeReference,
} from '../../lib/format';
import { loadPlatformSettings } from '../../lib/settings';
import type {
  AuditLogItem,
  DepositItem,
  LegacyStudentProfile,
  PlatformSettings,
  ReferralItem,
  SubscriptionPayment,
  UserProfile,
  WalletTransaction,
  Withdrawal,
  WithdrawalStatus,
} from '../../types';
import { StatusLabel } from '../StatusLabel';

export type FinanceSection =
  | 'overview'
  | 'paystack'
  | 'wallets'
  | 'withdrawals'
  | 'payouts'
  | 'referrals'
  | 'reports'
  | 'legacy';

interface FinanceControlCentreProps {
  initialSection: FinanceSection;
  onToast: (type: 'success' | 'error', text: string) => void;
}

interface PaystackStatusData {
  configured: boolean;
  mode: string;
  publicKeySet: boolean;
}

export function FinanceControlCentre({ initialSection, onToast }: FinanceControlCentreProps) {
  const { firebaseUser } = useAuth();
  const [section, setSection] = useState<FinanceSection>(initialSection);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [deposits, setDeposits] = useState<DepositItem[]>([]);
  const [referrals, setReferrals] = useState<ReferralItem[]>([]);
  const [legacyProfiles, setLegacyProfiles] = useState<LegacyStudentProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [loading, setLoading] = useState(true);

  // Paystack live backend state
  const [paystackStatus, setPaystackStatus] = useState<PaystackStatusData | null>(null);
  const [paystackError, setPaystackError] = useState('');
  const [paystackTxCount, setPaystackTxCount] = useState<number | null>(null);
  const [paystackTransferCount, setPaystackTransferCount] = useState<number | null>(null);
  const [paystackRefundCount, setPaystackRefundCount] = useState<number | null>(null);

  // Client wallet adjustment form
  const [adjUid, setAdjUid] = useState('');
  const [adjDir, setAdjDir] = useState<'credit' | 'debit'>('credit');
  const [adjAmount, setAdjAmount] = useState('5');
  const [adjReason, setAdjReason] = useState('');
  const [dualConfirm, setDualConfirm] = useState(false);
  const [adjusting, setAdjusting] = useState(false);

  // Withdrawal payout modal state
  const [wdModal, setWdModal] = useState<{ wd: Withdrawal; target: WithdrawalStatus } | null>(null);
  const [wdPayoutRef, setWdPayoutRef] = useState('');
  const [wdNote, setWdNote] = useState('');
  const [wdBusy, setWdBusy] = useState(false);

  // Legacy migration note drafts
  const [migTarget, setMigTarget] = useState<Record<string, string>>({});
  const [migNote, setMigNote] = useState<Record<string, string>>({});

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const loadFinanceData = useCallback(async () => {
    setLoading(true);
    try {
      const [uSnap, tSnap, wSnap, pSnap, dSnap, rSnap, lSnap, aSnap, cfg] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(500))),
        getDocs(query(collection(db, 'walletTransactions'), limit(500))),
        getDocs(query(collection(db, 'withdrawals'), limit(300))),
        getDocs(query(collection(db, 'payments'), limit(300))),
        getDocs(query(collection(db, 'deposits'), limit(300))),
        getDocs(query(collection(db, 'referrals'), limit(200))).catch(() => null),
        getDocs(query(collection(db, 'studentProfiles'), limit(200))).catch(() => null),
        getDocs(query(collection(db, 'auditLogs'), limit(150))).catch(() => null),
        loadPlatformSettings(),
      ]);
      const uList = uSnap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
      setUsers(uList);
      setTransactions(tSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as WalletTransaction));
      setWithdrawals(wSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as Withdrawal));
      setPayments(pSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as SubscriptionPayment));
      setDeposits(dSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as DepositItem));
      setReferrals(rSnap ? rSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as ReferralItem) : []);
      setLegacyProfiles(
        lSnap ? lSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as LegacyStudentProfile) : [],
      );
      setAuditLogs(
        aSnap ? aSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as AuditLogItem) : [],
      );
      setSettings(cfg);
      if (!adjUid) {
        const firstClient = uList.find((u) => u.role === 'client');
        if (firstClient) setAdjUid(firstClient.uid);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'walletTransactions');
    } finally {
      setLoading(false);
    }
  }, [adjUid]);

  const checkPaystackBackend = useCallback(async () => {
    setPaystackError('');
    try {
      const statusRes = await fetch('/api/paystack/status');
      const statusJson = (await statusRes.json()) as PaystackStatusData;
      setPaystackStatus(statusJson);
      if (!statusJson.configured) return;

      const [txRes, trRes, rfRes] = await Promise.all([
        authedFetch('/api/paystack/transactions?perPage=50'),
        authedFetch('/api/paystack/transfers'),
        authedFetch('/api/paystack/refunds'),
      ]);
      if (txRes.ok) {
        const j = (await txRes.json()) as { transactions?: unknown[] };
        setPaystackTxCount(j.transactions?.length || 0);
      }
      if (trRes.ok) {
        const j = (await trRes.json()) as { transfers?: unknown[] };
        setPaystackTransferCount(j.transfers?.length || 0);
      }
      if (rfRes.ok) {
        const j = (await rfRes.json()) as { refunds?: unknown[] };
        setPaystackRefundCount(j.refunds?.length || 0);
      }
    } catch {
      setPaystackError('Unable to reach server-side Paystack proxy routes.');
    }
  }, []);

  useEffect(() => {
    void loadFinanceData();
    void checkPaystackBackend();
  }, [loadFinanceData, checkPaystackBackend]);

  const clients = useMemo(() => users.filter((u) => u.role === 'client'), [users]);

  const financeMetrics = useMemo(() => {
    const confirmedCollections =
      payments.filter((p) => p.status === 'verified').reduce((s, p) => s + Number(p.amountUsd || 0), 0) +
      deposits.filter((d) => d.status === 'verified').reduce((s, d) => s + Number(d.amountUsd || 0), 0);
    const walletLiabilities = clients.reduce(
      (s, c) => s + Number(c.walletBalance || 0) + Number(c.pendingBalance || 0),
      0,
    );
    const confirmedPayouts = withdrawals
      .filter((w) => w.status === 'paid')
      .reduce((s, w) => s + Number(w.amountUsd || 0), 0);
    const failedPayments =
      payments.filter((p) => p.status === 'rejected').length +
      deposits.filter((d) => d.status === 'rejected').length +
      withdrawals.filter((w) => w.status === 'failed' || w.status === 'rejected').length;
    const videoRewards = transactions
      .filter((t) => (t.type === 'reward' || t.type === 'video_assessment') && t.direction === 'credit')
      .reduce((s, t) => s + Number(t.amountUsd || 0), 0);
    const assignmentRewards = transactions
      .filter((t) => t.type === 'assignment_reward' && t.direction === 'credit')
      .reduce((s, t) => s + Number(t.amountUsd || 0), 0);
    const referralRewards = transactions
      .filter((t) => t.type === 'referral' && t.direction === 'credit')
      .reduce((s, t) => s + Number(t.amountUsd || 0), 0);
    return {
      confirmedCollections,
      walletLiabilities,
      confirmedPayouts,
      failedPayments,
      videoRewards,
      assignmentRewards,
      referralRewards,
    };
  }, [clients, payments, deposits, withdrawals, transactions]);

  const handleWalletAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    const client = clients.find((c) => c.uid === adjUid);
    if (!client) {
      onToast('error', 'Select a valid client account.');
      return;
    }
    const amt = Number(adjAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onToast('error', 'Enter a positive adjustment amount.');
      return;
    }
    if (amt >= 100 && !dualConfirm) {
      onToast('error', 'High-risk adjustments ($100+) require dual-approval confirmation checkbox.');
      return;
    }
    setAdjusting(true);
    try {
      await adjustClientWalletAtomic({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
        clientUid: client.uid,
        direction: adjDir,
        amountUsd: amt,
        currency: client.currency || 'USD',
        reason: adjReason.trim(),
        idempotencyKey: `${client.uid}_${Date.now()}`,
      });
      setAdjReason('');
      setDualConfirm(false);
      onToast('success', `Atomic wallet ${adjDir} of ${formatUsd(amt)} recorded.`);
      await loadFinanceData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Adjustment failed.');
    } finally {
      setAdjusting(false);
    }
  };

  const confirmWithdrawalTransition = async () => {
    if (!firebaseUser || !wdModal) return;
    setWdBusy(true);
    try {
      await transitionWithdrawalAtomic({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
        withdrawal: wdModal.wd,
        nextStatus: wdModal.target,
        payoutReference: wdPayoutRef,
        adminNote: wdNote || `Transitioned to ${wdModal.target}`,
      });
      setWdModal(null);
      setWdPayoutRef('');
      setWdNote('');
      onToast('success', `Withdrawal updated to ${wdModal.target.replace(/_/g, ' ')}.`);
      await loadFinanceData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Transition blocked.');
    } finally {
      setWdBusy(false);
    }
  };

  const handlePayReferral = async (r: ReferralItem) => {
    if (!firebaseUser) return;
    try {
      const res = await creditReferralCommissionAtomic({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
        referral: r,
        reason: 'Super Admin approved qualified referral commission',
      });
      onToast(
        'success',
        res.alreadyPaid
          ? 'Commission already paid previously (duplicate blocked).'
          : `Paid ${formatUsd(r.commissionUsd)} commission to ${r.referrerName}.`,
      );
      await loadFinanceData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to pay referral.');
    }
  };

  const toggleReferralFraud = async (r: ReferralItem) => {
    if (!firebaseUser) return;
    const batch = writeBatch(db);
    batch.update(doc(db, 'referrals', r.id), {
      fraudFlag: !r.fraudFlag,
      fraudReason: !r.fraudFlag ? 'Flagged for manual compliance review' : '',
      updatedAt: serverTimestamp(),
    });
    attachAuditLog(batch, {
      actorUid: firebaseUser.uid,
      actorEmail: firebaseUser.email || 'super_admin',
      action: !r.fraudFlag ? 'REFERRAL_FRAUD_FLAGGED' : 'REFERRAL_FRAUD_CLEARED',
      targetType: 'referrals',
      targetId: r.id,
      summary: `${!r.fraudFlag ? 'Flagged' : 'Cleared'} fraud flag on referral ${r.referralCode}.`,
    });
    await batch.commit();
    await loadFinanceData();
  };

  const tagLegacyMigration = async (leg: LegacyStudentProfile, status: 'mapped' | 'conflict' | 'archived') => {
    if (!firebaseUser) return;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'studentProfiles', leg.id), {
        migrationStatus: status,
        migratedToClientUid: (migTarget[leg.id] ?? leg.migratedToClientUid ?? '').trim(),
        migrationNote: (migNote[leg.id] ?? leg.migrationNote ?? '').trim(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'LEGACY_PROFILE_RECONCILED',
        targetType: 'studentProfiles',
        targetId: leg.id,
        summary: `Tagged legacy profile ${leg.id} as ${status}.`,
        reason: migNote[leg.id] || `Marked ${status} without altering balances`,
      });
      await batch.commit();
      onToast('success', `Legacy record ${leg.id} tagged as ${status}.`);
      await loadFinanceData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `studentProfiles/${leg.id}`);
    }
  };

  const exportLedgerCsv = () => {
    downloadCsv(
      `taskpaycom-wallet-ledger-${new Date().toISOString().slice(0, 10)}.csv`,
      ['ID', 'User ID', 'Type', 'Direction', 'Amount USD', 'Currency', 'Reference', 'Status', 'Description'],
      transactions.map((t) => [t.id, t.userId, t.type, t.direction, t.amountUsd, t.currency, t.reference, t.status, t.description]),
    );
    onToast('success', 'Wallet ledger exported.');
  };

  const tabs: { id: FinanceSection; label: string; icon: typeof DollarSign }[] = [
    { id: 'overview', label: 'Finance Overview', icon: DollarSign },
    { id: 'paystack', label: 'Paystack', icon: CreditCard },
    { id: 'wallets', label: 'Client Wallets', icon: Wallet },
    { id: 'withdrawals', label: 'Withdrawals', icon: Send },
    { id: 'payouts', label: 'Payouts', icon: CheckCircle2 },
    { id: 'referrals', label: 'Referrals', icon: Share2 },
    { id: 'reports', label: 'Reports & Audit', icon: Download },
    { id: 'legacy', label: 'Legacy Migration', icon: Database },
  ];

  const financialAudits = useMemo(
    () =>
      auditLogs.filter((l) =>
        /WALLET|WITHDRAWAL|PAYMENT|DEPOSIT|REFERRAL|LEGACY|ADJUST/i.test(`${l.action} ${l.targetType}`),
      ),
    [auditLogs],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Finance Control Centre</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Primary accounting currency: <strong className="text-[#F8FAFC]">USD</strong> (with FX support for KES, NGN, GHS). All adjustments use atomic ledger entries.
          </p>
        </div>
        <button type="button" onClick={() => void loadFinanceData()} className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs text-[#F8FAFC] rounded-xl cursor-pointer">
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                section === t.id
                  ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30'
                  : 'glass-btn text-[#CBD5E1] border-white/[0.08]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {section === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            <div className="glass-card rounded-2xl p-4"><p className="text-[11px] text-[#94A3B8]">Confirmed Collections</p><p className="text-xl font-bold text-[#38BDF8] mt-1 tabular-nums">{formatUsd(financeMetrics.confirmedCollections)}</p></div>
            <div className="glass-card rounded-2xl p-4"><p className="text-[11px] text-[#94A3B8]">Wallet Liabilities</p><p className="text-xl font-bold text-amber-300 mt-1 tabular-nums">{formatUsd(financeMetrics.walletLiabilities)}</p></div>
            <div className="glass-card rounded-2xl p-4"><p className="text-[11px] text-[#94A3B8]">Confirmed Payouts</p><p className="text-xl font-bold text-[#00D98B] mt-1 tabular-nums">{formatUsd(financeMetrics.confirmedPayouts)}</p></div>
            <div className="glass-card rounded-2xl p-4"><p className="text-[11px] text-[#94A3B8]">Failed / Rejected Events</p><p className="text-xl font-bold text-rose-400 mt-1 tabular-nums">{financeMetrics.failedPayments}</p></div>
            <div className="glass-card rounded-2xl p-4"><p className="text-[11px] text-[#94A3B8]">Assignment Rewards</p><p className="text-xl font-bold text-[#F8FAFC] mt-1 tabular-nums">{formatUsd(financeMetrics.assignmentRewards)}</p></div>
            <div className="glass-card rounded-2xl p-4"><p className="text-[11px] text-[#94A3B8]">Video Rewards</p><p className="text-xl font-bold text-[#00D98B] mt-1 tabular-nums">{formatUsd(financeMetrics.videoRewards)}</p></div>
            <div className="glass-card rounded-2xl p-4"><p className="text-[11px] text-[#94A3B8]">Referral Commissions</p><p className="text-xl font-bold text-[#C4B5FD] mt-1 tabular-nums">{formatUsd(financeMetrics.referralRewards)}</p></div>
            <div className="glass-card rounded-2xl p-4"><p className="text-[11px] text-[#94A3B8]">FX Rates (per $1)</p><p className="text-xs text-[#CBD5E1] mt-1.5">KES {settings?.fxRates?.KES ?? 130} · NGN {settings?.fxRates?.NGN ?? 1550} · GHS {settings?.fxRates?.GHS ?? 15.2}</p></div>
          </div>

          <div className="glass-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="tp-card-title text-[#F8FAFC]">Recent Transaction Ledger ({transactions.length})</h2>
              <button type="button" onClick={exportLedgerCsv} className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#00D98B] rounded-lg cursor-pointer">
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
            </div>
            {loading ? (
              <p className="text-xs text-[#94A3B8]">Loading ledger...</p>
            ) : transactions.length === 0 ? (
              <p className="text-xs text-[#94A3B8]">No wallet ledger entries recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[#94A3B8]">
                      <th className="py-2 pr-3">Reference</th>
                      <th className="py-2 px-2">Type</th>
                      <th className="py-2 px-2">Amount</th>
                      <th className="py-2 px-2">Status</th>
                      <th className="py-2 pl-2">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {transactions.slice(0, 25).map((t) => (
                      <tr key={t.id}>
                        <td className="py-2 pr-3 font-mono">{t.reference}</td>
                        <td className="py-2 px-2 capitalize">{t.type.replace(/_/g, ' ')}</td>
                        <td className={`py-2 px-2 font-semibold ${t.direction === 'credit' ? 'text-[#00D98B]' : 'text-rose-300'}`}>
                          {t.direction === 'credit' ? '+' : '-'}{formatUsd(t.amountUsd)}
                        </td>
                        <td className="py-2 px-2"><StatusLabel status={t.status} /></td>
                        <td className="py-2 pl-2 text-[#94A3B8]">{formatDateTime(t.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'paystack' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="glass-card rounded-2xl p-4">
              <p className="text-xs text-[#94A3B8]">Gateway Readiness</p>
              <p className={`text-sm font-bold mt-1 ${paystackStatus?.configured ? 'text-[#00D98B]' : 'text-amber-300'}`}>
                {paystackStatus?.configured ? `Configured (${paystackStatus.mode})` : 'Awaiting PAYSTACK_SECRET_KEY'}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-4">
              <p className="text-xs text-[#94A3B8]">Live Transactions (API)</p>
              <p className="text-xl font-bold text-[#F8FAFC] mt-1">{paystackTxCount ?? '—'}</p>
            </div>
            <div className="glass-card rounded-2xl p-4">
              <p className="text-xs text-[#94A3B8]">Transfers (API)</p>
              <p className="text-xl font-bold text-[#F8FAFC] mt-1">{paystackTransferCount ?? '—'}</p>
            </div>
            <div className="glass-card rounded-2xl p-4">
              <p className="text-xs text-[#94A3B8]">Refunds (API)</p>
              <p className="text-xl font-bold text-[#F8FAFC] mt-1">{paystackRefundCount ?? '—'}</p>
            </div>
          </div>

          {!paystackStatus?.configured && (
            <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 p-4 text-xs text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
              <span>
                No secret key is currently configured on the server. Add <code className="text-white">PAYSTACK_SECRET_KEY</code> to your server environment to enable live Paystack verification, transactions, transfers, refunds, and HMAC webhook verification (`/api/paystack/webhook`). Secret keys are never exposed to the browser.
              </span>
            </div>
          )}
          {paystackError && <p className="text-xs text-rose-400">{paystackError}</p>}

          <div className="glass-panel rounded-2xl p-5 space-y-3">
            <h2 className="tp-card-title text-[#F8FAFC]">Subscription &amp; Activation Records ({payments.length})</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[#94A3B8]">
                    <th className="py-2 pr-3">Reference</th><th className="py-2 px-2">Client</th><th className="py-2 px-2">Plan</th><th className="py-2 px-2">Amount</th><th className="py-2 px-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-3 font-mono">{p.paystackReference}</td>
                      <td className="py-2 px-2">{p.userName}</td>
                      <td className="py-2 px-2 capitalize">{p.planTier} ({p.billingCycle})</td>
                      <td className="py-2 px-2">{formatUsd(p.amountUsd)}</td>
                      <td className="py-2 px-2"><StatusLabel status={p.status} /></td>
                    </tr>
                  ))}
                  {payments.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-[#94A3B8]">No payment records yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {section === 'wallets' && (
        <div className="space-y-6">
          <form onSubmit={handleWalletAdjustment} className="glass-panel rounded-2xl p-5 space-y-4">
            <h2 className="tp-card-title text-[#F8FAFC]">Authorized Client Wallet Adjustment (Immutable Ledger)</h2>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <select value={adjUid} onChange={(e) => setAdjUid(e.target.value)} className="tp-input text-xs sm:col-span-2">
                {clients.map((c) => (
                  <option key={c.uid} value={c.uid}>
                    {c.displayName || c.email} ({formatUsd(c.walletBalance || 0)})
                  </option>
                ))}
              </select>
              <select value={adjDir} onChange={(e) => setAdjDir(e.target.value as 'credit' | 'debit')} className="tp-input text-xs">
                <option value="credit">Credit (+)</option>
                <option value="debit">Debit (-)</option>
              </select>
              <input type="number" step="0.01" min="0.01" value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} placeholder="Amount USD" className="tp-input text-xs" required />
              <input value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="Mandatory audit reason *" className="tp-input text-xs sm:col-span-3" required />
              <button type="submit" disabled={adjusting} className="cta-emerald-glow px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer disabled:opacity-60">
                {adjusting ? 'Posting...' : 'Post Ledger Entry'}
              </button>
            </div>
            {Number(adjAmount) >= 100 && (
              <label className="inline-flex items-center gap-2 text-xs text-amber-300 cursor-pointer">
                <input type="checkbox" checked={dualConfirm} onChange={(e) => setDualConfirm(e.target.checked)} className="accent-amber-400" />
                High-risk adjustment ($100+): I confirm dual administrative review &amp; supporting documentation.
              </label>
            )}
          </form>

          <div className="glass-panel rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[#94A3B8] uppercase text-[11px]">
                    <th className="py-3 px-4">Client</th>
                    <th className="py-3 px-3">Available</th>
                    <th className="py-3 px-3">Total Earned</th>
                    <th className="py-3 px-3">Total Withdrawn</th>
                    <th className="py-3 px-3">Pending</th>
                    <th className="py-3 px-3">Currency</th>
                    <th className="py-3 px-4">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {clients.map((c) => (
                    <tr key={c.uid}>
                      <td className="py-3 px-4"><p className="font-semibold text-[#F8FAFC]">{c.displayName}</p><p className="text-[11px] font-mono text-[#64748B]">{getClientCode(c.uid, c.clientId)}</p></td>
                      <td className="py-3 px-3 font-semibold text-[#00D98B] tabular-nums">{formatUsd(c.walletBalance || 0)}</td>
                      <td className="py-3 px-3 tabular-nums">{formatUsd(c.totalEarned || 0)}</td>
                      <td className="py-3 px-3 tabular-nums">{formatUsd(c.totalWithdrawn || 0)}</td>
                      <td className="py-3 px-3 text-amber-300 tabular-nums">{formatUsd(c.pendingBalance || 0)}</td>
                      <td className="py-3 px-3">{c.currency || 'USD'}</td>
                      <td className="py-3 px-4 text-[#94A3B8]">{formatDateTime(c.updatedAt)}</td>
                    </tr>
                  ))}
                  {clients.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-[#94A3B8]">No client wallets found.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {(section === 'withdrawals' || section === 'payouts') && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-[#38BDF8]/10 border border-[#38BDF8]/25 p-3.5 text-xs text-[#CBD5E1]">
            <strong className="text-[#38BDF8]">Financial Safety Rule:</strong> Approving a withdrawal never marks it as Paid automatically. You must move it to Processing and record a verified external payment reference before confirming Paid.
          </div>
          <div className="glass-panel rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[#94A3B8] uppercase text-[11px]">
                    <th className="py-3 px-4">Reference / Client</th>
                    <th className="py-3 px-3">Amount / Net</th>
                    <th className="py-3 px-3">Destination</th>
                    <th className="py-3 px-3">Payout Ref</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-4 text-right">Workflow</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {withdrawals
                    .filter((w) => (section === 'payouts' ? ['approved', 'processing', 'paid', 'failed'].includes(w.status) : true))
                    .map((w) => (
                      <tr key={w.id}>
                        <td className="py-3 px-4">
                          <p className="font-mono font-semibold text-[#F8FAFC]">{w.reference}</p>
                          <p className="text-[11px] text-[#94A3B8]">{w.userName}</p>
                        </td>
                        <td className="py-3 px-3 tabular-nums">
                          <p className="font-semibold text-[#F8FAFC]">{formatUsd(w.amountUsd)}</p>
                          <p className="text-[11px] text-[#94A3B8]">{w.currency} · Fee {formatUsd(w.feeUsd || 0)}</p>
                        </td>
                        <td className="py-3 px-3 text-[#CBD5E1]">{w.bankName} · {w.accountNumber}</td>
                        <td className="py-3 px-3 font-mono text-[#00D98B]">{w.payoutReference || '—'}</td>
                        <td className="py-3 px-3"><StatusLabel status={w.status} /></td>
                        <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                          {(w.status === 'pending' || w.status === 'under_review') && (
                            <button type="button" onClick={() => setWdModal({ wd: w, target: 'approved' })} className="text-[#38BDF8] hover:underline cursor-pointer">Approve</button>
                          )}
                          {w.status === 'approved' && (
                            <button type="button" onClick={() => setWdModal({ wd: w, target: 'processing' })} className="text-[#C4B5FD] hover:underline cursor-pointer">Process</button>
                          )}
                          {w.status === 'processing' && (
                            <button type="button" onClick={() => setWdModal({ wd: w, target: 'paid' })} className="text-[#00D98B] font-semibold hover:underline cursor-pointer">Confirm Paid</button>
                          )}
                          {['pending', 'under_review', 'approved', 'processing'].includes(w.status) && (
                            <button type="button" onClick={() => setWdModal({ wd: w, target: 'failed' })} className="text-rose-400 hover:underline cursor-pointer">Mark Failed</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  {withdrawals.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-[#94A3B8]">No withdrawal records found.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {section === 'referrals' && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          {referrals.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#94A3B8]">No referral records recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[#94A3B8] uppercase text-[11px]">
                    <th className="py-3 px-4">Code / Referrer</th>
                    <th className="py-3 px-3">Referred Client</th>
                    <th className="py-3 px-3">Commission</th>
                    <th className="py-3 px-3">Qualification</th>
                    <th className="py-3 px-3">Fraud</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {referrals.map((r) => (
                    <tr key={r.id}>
                      <td className="py-3 px-4"><p className="font-mono text-[#F8FAFC]">{r.referralCode}</p><p className="text-[11px] text-[#94A3B8]">{r.referrerName}</p></td>
                      <td className="py-3 px-3">{r.referredName}</td>
                      <td className="py-3 px-3 font-semibold text-[#00D98B]">{formatUsd(r.commissionUsd)}</td>
                      <td className="py-3 px-3"><StatusLabel status={r.qualificationStatus} /></td>
                      <td className="py-3 px-3">{r.fraudFlag ? <span className="text-rose-400 font-semibold">Flagged</span> : 'Clear'}</td>
                      <td className="py-3 px-4 text-right space-x-2">
                        <button type="button" onClick={() => void toggleReferralFraud(r)} className="text-amber-300 hover:underline cursor-pointer">{r.fraudFlag ? 'Clear Flag' : 'Flag'}</button>
                        {!r.paid && !r.fraudFlag && r.qualificationStatus === 'qualified' && (
                          <button type="button" onClick={() => void handlePayReferral(r)} className="text-[#00D98B] font-semibold hover:underline cursor-pointer">Pay Commission</button>
                        )}
                        {r.paid && <span className="text-[#00D98B]">Paid</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {section === 'reports' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={exportLedgerCsv} className="glass-btn inline-flex items-center gap-1.5 px-4 py-2 text-xs text-[#00D98B] rounded-xl cursor-pointer"><Download className="w-3.5 h-3.5" /> Wallet Ledger CSV</button>
            <button type="button" onClick={() => downloadCsv('taskpaycom-withdrawals.csv', ['Ref', 'Client', 'Amount USD', 'Status', 'Payout Ref'], withdrawals.map((w) => [w.reference, w.userName, w.amountUsd, w.status, w.payoutReference || '']))} className="glass-btn inline-flex items-center gap-1.5 px-4 py-2 text-xs text-[#38BDF8] rounded-xl cursor-pointer"><Download className="w-3.5 h-3.5" /> Withdrawals CSV</button>
            <button type="button" onClick={() => downloadCsv('taskpaycom-referrals.csv', ['Code', 'Referrer', 'Referred', 'Commission USD', 'Paid'], referrals.map((r) => [r.referralCode, r.referrerName, r.referredName, r.commissionUsd, r.paid]))} className="glass-btn inline-flex items-center gap-1.5 px-4 py-2 text-xs text-[#C4B5FD] rounded-xl cursor-pointer"><Download className="w-3.5 h-3.5" /> Referrals CSV</button>
          </div>
          <div className="glass-panel rounded-2xl p-5 space-y-2">
            <h2 className="tp-card-title text-[#F8FAFC]">Financial Audit Trail ({financialAudits.length})</h2>
            {financialAudits.length === 0 ? (
              <p className="text-xs text-[#94A3B8]">No financial audit entries recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {financialAudits.slice(0, 30).map((l) => (
                  <div key={l.id} className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06] text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[#F8FAFC]">{l.action} <span className="font-normal text-[#94A3B8]">by {l.actorEmail}</span></p>
                      <p className="text-[#CBD5E1]">{l.summary}</p>
                    </div>
                    <span className="text-[11px] text-[#64748B] whitespace-nowrap">{formatDateTime(l.createdAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'legacy' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-[#C4B5FD]/10 border border-[#C4B5FD]/25 p-4 text-xs text-[#CBD5E1]">
            Legacy <code className="text-white">studentProfiles</code> are preserved strictly read-only. Tagging a reconciliation status never deletes historical records or silently changes ownership or wallet balances.
          </div>
          {legacyProfiles.length === 0 ? (
            <div className="glass-panel rounded-2xl p-10 text-center text-sm text-[#94A3B8]">
              No legacy <code className="text-[#CBD5E1]">studentProfiles</code> records exist in this Firestore database.
            </div>
          ) : (
            <div className="space-y-3">
              {legacyProfiles.map((leg) => (
                <div key={leg.id} className="glass-panel rounded-2xl p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[#F8FAFC]">{leg.fullName || leg.displayName || leg.id}</p>
                      <p className="text-[#94A3B8]">{leg.email || 'No email'} · Balance: {formatUsd(leg.walletBalance || 0)}</p>
                    </div>
                    <StatusLabel status={leg.migrationStatus || 'pending'} />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input value={migTarget[leg.id] ?? leg.migratedToClientUid ?? ''} onChange={(e) => setMigTarget((m) => ({ ...m, [leg.id]: e.target.value }))} placeholder="Mapped client UID" className="tp-input text-xs" />
                    <input value={migNote[leg.id] ?? leg.migrationNote ?? ''} onChange={(e) => setMigNote((m) => ({ ...m, [leg.id]: e.target.value }))} placeholder="Reconciliation note" className="tp-input text-xs" />
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void tagLegacyMigration(leg, 'mapped')} className="glass-btn px-3 py-1 text-[#00D98B] rounded-lg cursor-pointer">Mark Mapped</button>
                    <button type="button" onClick={() => void tagLegacyMigration(leg, 'conflict')} className="glass-btn px-3 py-1 text-rose-400 rounded-lg cursor-pointer">Flag Conflict</button>
                    <button type="button" onClick={() => void tagLegacyMigration(leg, 'archived')} className="glass-btn px-3 py-1 text-[#94A3B8] rounded-lg cursor-pointer">Archive Tag</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Withdrawal Status Modal */}
      {wdModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm">
          <div className="glass-panel rounded-2xl w-full max-w-md p-6 space-y-4">
            <h2 className="text-base font-bold text-[#F8FAFC]">
              Move {wdModal.wd.reference} → {wdModal.target.replace(/_/g, ' ').toUpperCase()}
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Client: <strong className="text-[#F8FAFC]">{wdModal.wd.userName}</strong> · Amount: <strong className="text-[#00D98B]">{formatUsd(wdModal.wd.amountUsd)}</strong>
            </p>
            {wdModal.target === 'paid' && (
              <div>
                <label className="block text-xs text-[#CBD5E1] mb-1">Verified Payment Reference (required) *</label>
                <input value={wdPayoutRef} onChange={(e) => setWdPayoutRef(e.target.value)} placeholder="e.g. PSK_TRF_93827462" className="tp-input text-xs" required />
              </div>
            )}
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1">Administrative Note</label>
              <textarea rows={2} value={wdNote} onChange={(e) => setWdNote(e.target.value)} placeholder="Reason or verification detail..." className="tp-input text-xs" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setWdModal(null)} className="glass-btn px-4 py-2 text-xs text-[#CBD5E1] rounded-xl cursor-pointer">Cancel</button>
              <button type="button" disabled={wdBusy} onClick={() => void confirmWithdrawalTransition()} className="cta-emerald-glow px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer disabled:opacity-60">
                {wdBusy ? 'Saving...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
