import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { Download } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { BRAND } from '../../config/brand';
import {
  downloadCsv,
  formatDateTime,
  formatMoney,
  formatUsd,
  makeId,
  makeReference,
} from '../../lib/format';
import type { PayoutMethod, WalletTransaction, Withdrawal } from '../../types';
import { StatusLabel } from '../StatusLabel';

interface WalletViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
}

export function WalletView({ onToast }: WalletViewProps) {
  const { authReady, firebaseUser, profile, privateProfile } = useAuth();
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [loading, setLoading] = useState(true);
  const [txFilter, setTxFilter] = useState<'all' | 'reward' | 'withdrawal' | 'refund' | 'adjustment'>('all');

  const [amountUsd, setAmountUsd] = useState('5');
  const [method, setMethod] = useState<PayoutMethod>(privateProfile?.payoutMethod || 'bank');
  const [bankName, setBankName] = useState(privateProfile?.bankName || '');
  const [accountName, setAccountName] = useState(privateProfile?.accountName || profile?.displayName || '');
  const [accountNumber, setAccountNumber] = useState(privateProfile?.accountNumber || '');
  const [submitting, setSubmitting] = useState(false);

  const uid = firebaseUser?.uid;
  const currency = profile?.currency || 'USD';

  useEffect(() => {
    if (privateProfile) {
      setMethod(privateProfile.payoutMethod || 'bank');
      if (privateProfile.bankName) setBankName(privateProfile.bankName);
      if (privateProfile.accountName) setAccountName(privateProfile.accountName);
      if (privateProfile.accountNumber) setAccountNumber(privateProfile.accountNumber);
    }
  }, [privateProfile]);

  const loadWalletData = async () => {
    if (!uid) return;
    setLoading(true);
    try {
      const txQ = query(
        collection(db, 'walletTransactions'),
        where('userId', '==', uid),
        limit(100),
      );
      const wdQ = query(
        collection(db, 'withdrawals'),
        where('userId', '==', uid),
        limit(50),
      );
      const [txSnap, wdSnap] = await Promise.all([getDocs(txQ), getDocs(wdQ)]);
      setTransactions(
        txSnap.docs
          .map((d) => d.data() as WalletTransaction)
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)),
      );
      setWithdrawals(
        wdSnap.docs
          .map((d) => d.data() as Withdrawal)
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'withdrawals');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!authReady || !uid) return;
    void loadWalletData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, uid]);

  const handleWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || !profile) return;
    const numeric = Number(amountUsd);
    if (Number.isNaN(numeric) || numeric < BRAND.minWithdrawalUsd) {
      onToast('error', `Minimum withdrawal is ${formatUsd(BRAND.minWithdrawalUsd)}.`);
      return;
    }
    if (numeric > profile.walletBalance) {
      onToast('error', 'Amount exceeds your available wallet balance.');
      return;
    }
    if (bankName.trim().length < 2 || accountName.trim().length < 2 || accountNumber.trim().length < 4) {
      onToast('error', 'Provide valid payout bank or mobile money details.');
      return;
    }
    if (profile.status === 'suspended') {
      onToast('error', 'Suspended accounts cannot submit withdrawals.');
      return;
    }
    const isPhoneVerified =
      Boolean(profile.phoneVerified) || profile.phoneVerificationStatus === 'verified';
    if (!isPhoneVerified) {
      onToast(
        'error',
        'Phone verification is required before submitting withdrawals. Add your phone number in Profile & Security for post-activation review.',
      );
      return;
    }

    setSubmitting(true);
    const wdId = makeId('wd');
    const txId = makeId('tx');
    const refCode = makeReference('PAY');

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'withdrawals', wdId), {
        id: wdId,
        userId: uid,
        userName: profile.displayName.slice(0, 100),
        amountUsd: Number(numeric.toFixed(2)),
        currency,
        method,
        bankName: bankName.trim().slice(0, 100),
        accountName: accountName.trim().slice(0, 120),
        accountNumber: accountNumber.trim().slice(0, 40),
        status: 'pending',
        reference: refCode,
        adminNote: '',
        processedBy: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'walletTransactions', txId), {
        id: txId,
        userId: uid,
        type: 'withdrawal',
        direction: 'debit',
        amountUsd: Number(numeric.toFixed(2)),
        currency,
        description: `Paystack withdrawal hold (${bankName.trim()})`.slice(0, 240),
        reference: refCode,
        status: 'pending',
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'users', uid), {
        walletBalance: Number((profile.walletBalance - numeric).toFixed(2)),
        pendingBalance: Number((profile.pendingBalance + numeric).toFixed(2)),
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      onToast('success', `Withdrawal request ${refCode} submitted for Super Admin review.`);
      await loadWalletData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'withdrawals');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredTx = transactions.filter((t) => txFilter === 'all' || t.type === txFilter);

  const exportLedger = () => {
    downloadCsv(
      'taskpaycom-wallet-ledger.csv',
      ['Reference', 'Type', 'Direction', 'Amount USD', 'Currency', 'Status', 'Description'],
      filteredTx.map((t) => [t.reference, t.type, t.direction, t.amountUsd, t.currency, t.status, t.description]),
    );
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="tp-page-title text-[#F8FAFC]">Wallet &amp; Withdrawals</h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Transparent ledger and Paystack payout requests in {currency}.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-card rounded-2xl p-5">
          <p className="text-xs font-medium text-[#94A3B8]">Available to Withdraw</p>
          <p className="text-2xl font-bold text-[#F8FAFC] tabular-nums mt-2">
            {formatMoney(profile?.walletBalance || 0, currency)}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <p className="text-xs font-medium text-[#94A3B8]">Held in Pending Payouts</p>
          <p className="text-2xl font-bold text-amber-300 tabular-nums mt-2">
            {formatMoney(profile?.pendingBalance || 0, currency)}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <p className="text-xs font-medium text-[#94A3B8]">Total Earned</p>
          <p className="text-2xl font-bold text-[#00D98B] tabular-nums mt-2">
            {formatMoney(profile?.totalEarned || 0, currency)}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <p className="text-xs font-medium text-[#94A3B8]">Total Withdrawn</p>
          <p className="text-2xl font-bold text-[#38BDF8] tabular-nums mt-2">
            {formatMoney(profile?.totalWithdrawn || 0, currency)}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form onSubmit={handleWithdrawal} className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="tp-card-title text-[#F8FAFC]">Request Paystack Payout</h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Minimum {formatUsd(BRAND.minWithdrawalUsd)} USD equivalent. Funds move to Pending immediately.
            </p>
          </div>

          {!(profile?.phoneVerified || profile?.phoneVerificationStatus === 'verified') && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200 leading-relaxed">
              Phone verification is required before submitting withdrawals. Your workplace stays open — add your phone number in Profile &amp; Security to complete verification.
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Amount (USD Base)</label>
            <input
              type="number"
              min={BRAND.minWithdrawalUsd}
              step="0.01"
              value={amountUsd}
              onChange={(e) => setAmountUsd(e.target.value)}
              className="tp-input tabular-nums"
            />
            <p className="text-xs text-[#94A3B8] mt-1 tabular-nums">
              Estimated payout: {formatMoney(Number(amountUsd) || 0, currency)}
            </p>
          </div>

          <div className="flex gap-1 p-1 bg-[#080F1B] border border-white/10 rounded-xl">
            <button
              type="button"
              onClick={() => setMethod('bank')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                method === 'bank' ? 'bg-[#00D98B] text-[#050A12] font-semibold' : 'text-[#94A3B8]'
              }`}
            >
              Bank Transfer
            </button>
            <button
              type="button"
              onClick={() => setMethod('mobile_money')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                method === 'mobile_money' ? 'bg-[#00D98B] text-[#050A12] font-semibold' : 'text-[#94A3B8]'
              }`}
            >
              Mobile Money
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1">
              {method === 'bank' ? 'Bank Name' : 'Provider'}
            </label>
            <input type="text" value={bankName} onChange={(e) => setBankName(e.target.value)} maxLength={100} className="tp-input" />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Account Name</label>
            <input type="text" value={accountName} onChange={(e) => setAccountName(e.target.value)} maxLength={120} className="tp-input" />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Account Number</label>
            <input type="text" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} maxLength={40} className="tp-input tabular-nums" />
          </div>

          <button
            type="submit"
            disabled={submitting || (profile?.walletBalance || 0) < BRAND.minWithdrawalUsd}
            className="cta-emerald-glow w-full py-2.5 px-4 text-sm font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] disabled:bg-white/10 disabled:text-[#64748B] disabled:shadow-none rounded-xl transition-colors cursor-pointer"
          >
            {submitting ? 'Submitting Request...' : 'Submit Withdrawal Request'}
          </button>
        </form>

        <div className="lg:col-span-7 glass-panel rounded-2xl overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-white/[0.08]">
            <h2 className="tp-card-title text-[#F8FAFC]">Withdrawal Requests</h2>
          </div>

          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((i) => <div key={i} className="h-10 bg-white/[0.05] rounded-xl animate-pulse" />)}
            </div>
          ) : withdrawals.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#94A3B8]">
              No withdrawal requests submitted yet.
            </div>
          ) : (
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                    <th className="py-3 px-6">Reference</th>
                    <th className="py-3 px-4">Destination</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-6 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {withdrawals.map((w) => (
                    <tr key={w.id} className="hover:bg-white/[0.025]">
                      <td className="py-3 px-6">
                        <div className="tabular-nums text-xs text-[#F8FAFC]">{w.reference}</div>
                        <div className="text-xs text-[#94A3B8]">{formatDateTime(w.createdAt)}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-xs font-medium text-[#F8FAFC]">{w.bankName}</div>
                        <div className="text-xs text-[#94A3B8] tabular-nums">••••{w.accountNumber.slice(-4)}</div>
                        {w.adminNote && <div className="text-xs text-amber-300 mt-0.5">{w.adminNote}</div>}
                      </td>
                      <td className="py-3 px-4"><StatusLabel status={w.status} /></td>
                      <td className="py-3 px-6 text-right font-semibold text-[#F8FAFC] tabular-nums whitespace-nowrap">
                        {formatMoney(w.amountUsd, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Full Transaction Ledger */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <h2 className="tp-card-title text-[#F8FAFC]">Complete Wallet Ledger</h2>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 glass-surface rounded-xl">
              {(['all', 'reward', 'withdrawal', 'refund', 'adjustment'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTxFilter(t)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-lg capitalize cursor-pointer ${
                    txFilter === t ? 'bg-[#00D98B] text-[#050A12] font-semibold' : 'text-[#CBD5E1]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={exportLedger}
              className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          </div>
        </div>

        {filteredTx.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#94A3B8]">No ledger entries match this filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                  <th className="py-3 px-6">Description</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Reference</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredTx.map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.025]">
                    <td className="py-3 px-6 text-[#F8FAFC]">{t.description}</td>
                    <td className="py-3 px-4 text-xs capitalize text-[#94A3B8]">{t.type}</td>
                    <td className="py-3 px-4 tabular-nums text-xs text-[#94A3B8]">{t.reference}</td>
                    <td className="py-3 px-4"><StatusLabel status={t.status} /></td>
                    <td className={`py-3 px-6 text-right font-semibold tabular-nums whitespace-nowrap ${
                      t.direction === 'credit' ? 'text-[#00D98B]' : 'text-[#F8FAFC]'
                    }`}>
                      {t.direction === 'credit' ? '+' : '-'}{formatMoney(t.amountUsd, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
