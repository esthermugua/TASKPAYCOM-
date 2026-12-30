import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { attachAuditLog } from '../../lib/audit';
import { formatDateTime, formatUsd, makeId, makeReference } from '../../lib/format';
import type { DepositItem, SubscriptionPayment, UserProfile, Withdrawal } from '../../types';
import { StatusLabel } from '../StatusLabel';

interface AdminFinanceProps {
  onToast: (type: 'success' | 'error', text: string) => void;
}

export function AdminFinance({ onToast }: AdminFinanceProps) {
  const { firebaseUser } = useAuth();
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [deposits, setDeposits] = useState<DepositItem[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);

  const [adjUserId, setAdjUserId] = useState('');
  const [adjDirection, setAdjDirection] = useState<'credit' | 'debit'>('credit');
  const [adjAmount, setAdjAmount] = useState('5');
  const [adjReason, setAdjReason] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  const loadFinance = async () => {
    setLoading(true);
    try {
      const [wSnap, pSnap, dSnap, uSnap] = await Promise.all([
        getDocs(query(collection(db, 'withdrawals'), orderBy('createdAt', 'desc'), limit(100))),
        getDocs(query(collection(db, 'payments'), orderBy('createdAt', 'desc'), limit(100))),
        getDocs(query(collection(db, 'deposits'), orderBy('createdAt', 'desc'), limit(100))),
        getDocs(query(collection(db, 'users'), limit(100))),
      ]);
      setWithdrawals(wSnap.docs.map((d) => d.data() as Withdrawal));
      setPayments(pSnap.docs.map((d) => d.data() as SubscriptionPayment));
      setDeposits(dSnap.docs.map((d) => d.data() as DepositItem));
      const userList = uSnap.docs.map((d) => d.data() as UserProfile);
      setUsers(userList);
      if (!adjUserId && userList.length > 0) setAdjUserId(userList[0].uid);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'withdrawals');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadFinance();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const processWithdrawal = async (wd: Withdrawal, nextStatus: 'approved' | 'paid' | 'rejected') => {
    if (!firebaseUser) return;
    try {
      const userSnap = await getDoc(doc(db, 'users', wd.userId));
      if (!userSnap.exists()) {
        onToast('error', 'Client profile not found.');
        return;
      }
      const userData = userSnap.data() as UserProfile;
      const batch = writeBatch(db);

      batch.update(doc(db, 'withdrawals', wd.id), {
        status: nextStatus,
        adminNote:
          nextStatus === 'rejected'
            ? 'Rejected and refunded to available wallet.'
            : nextStatus === 'paid'
              ? 'Disbursed via Paystack.'
              : 'Approved by Finance.',
        processedBy: (firebaseUser.email || firebaseUser.uid).slice(0, 160),
        updatedAt: serverTimestamp(),
      });

      if (nextStatus === 'paid') {
        batch.update(doc(db, 'users', wd.userId), {
          pendingBalance: Number(Math.max(0, userData.pendingBalance - wd.amountUsd).toFixed(2)),
          totalWithdrawn: Number((userData.totalWithdrawn + wd.amountUsd).toFixed(2)),
          updatedAt: serverTimestamp(),
        });
      }

      if (nextStatus === 'rejected') {
        const txId = makeId('tx');
        batch.update(doc(db, 'users', wd.userId), {
          walletBalance: Number((userData.walletBalance + wd.amountUsd).toFixed(2)),
          pendingBalance: Number(Math.max(0, userData.pendingBalance - wd.amountUsd).toFixed(2)),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'walletTransactions', txId), {
          id: txId,
          userId: wd.userId,
          type: 'refund',
          direction: 'credit',
          amountUsd: wd.amountUsd,
          currency: wd.currency,
          description: `Refund for rejected withdrawal ${wd.reference}`,
          reference: wd.reference,
          status: 'reversed',
          createdAt: serverTimestamp(),
        });
      }

      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: `WITHDRAWAL_${nextStatus.toUpperCase()}`,
        targetType: 'withdrawal',
        targetId: wd.id,
        summary: `Marked ${wd.reference} (${formatUsd(wd.amountUsd)}) for ${wd.userName} as ${nextStatus}.`,
      });

      await batch.commit();
      onToast('success', `Withdrawal ${wd.reference} marked as ${nextStatus}.`);
      await loadFinance();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `withdrawals/${wd.id}`);
    }
  };

  const processPayment = async (pay: SubscriptionPayment, decision: 'verified' | 'rejected') => {
    if (!firebaseUser) return;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'payments', pay.id), {
        status: decision,
        adminNote: decision === 'verified' ? `Verified and upgraded to ${pay.planTier}.` : 'Reference could not be verified.',
        updatedAt: serverTimestamp(),
      });

      if (decision === 'verified') {
        batch.update(doc(db, 'users', pay.userId), {
          tier: pay.planTier,
          updatedAt: serverTimestamp(),
        });
        const txId = makeId('tx');
        batch.set(doc(db, 'walletTransactions', txId), {
          id: txId,
          userId: pay.userId,
          type: 'subscription',
          direction: 'debit',
          amountUsd: pay.amountUsd,
          currency: pay.currency,
          description: `${pay.planTier.toUpperCase()} (${pay.billingCycle}) subscription verified`,
          reference: pay.paystackReference,
          status: 'completed',
          createdAt: serverTimestamp(),
        });
      }

      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: `PAYMENT_${decision.toUpperCase()}`,
        targetType: 'payment',
        targetId: pay.id,
        summary: `${decision === 'verified' ? 'Verified' : 'Rejected'} ${pay.paystackReference} (${pay.planTier}) for ${pay.userName}.`,
      });

      await batch.commit();
      onToast('success', `Payment ${pay.paystackReference} ${decision}.`);
      await loadFinance();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `payments/${pay.id}`);
    }
  };

  const processDeposit = async (dep: DepositItem, decision: 'verified' | 'rejected') => {
    if (!firebaseUser) return;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'deposits', dep.id), {
        status: decision,
        verifiedBy: (firebaseUser.email || firebaseUser.uid).slice(0, 160),
        adminNote:
          decision === 'verified'
            ? 'Verified and credited atomically to client wallet.'
            : 'Deposit reference could not be verified.',
        updatedAt: serverTimestamp(),
      });

      if (decision === 'verified') {
        const userSnap = await getDoc(doc(db, 'users', dep.userId));
        if (!userSnap.exists()) {
          onToast('error', 'Client profile not found.');
          return;
        }
        const userData = userSnap.data() as UserProfile;
        batch.update(doc(db, 'users', dep.userId), {
          walletBalance: Number((userData.walletBalance + dep.amountUsd).toFixed(2)),
          updatedAt: serverTimestamp(),
        });
        const txId = makeId('tx');
        batch.set(doc(db, 'walletTransactions', txId), {
          id: txId,
          userId: dep.userId,
          type: 'deposit',
          direction: 'credit',
          amountUsd: dep.amountUsd,
          currency: dep.currency,
          description: `Verified Paystack deposit (${dep.paystackReference})`.slice(0, 240),
          reference: dep.paystackReference,
          status: 'completed',
          createdAt: serverTimestamp(),
        });
      }

      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: `DEPOSIT_${decision.toUpperCase()}`,
        targetType: 'deposit',
        targetId: dep.id,
        summary: `Marked deposit ${dep.paystackReference} (${formatUsd(dep.amountUsd)}) for ${dep.userName} as ${decision}.`,
      });
      await batch.commit();
      onToast('success', `Deposit ${dep.paystackReference} marked ${decision}.`);
      await loadFinance();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `deposits/${dep.id}`);
    }
  };

  const submitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !adjUserId) return;
    const amt = Number(adjAmount);
    if (Number.isNaN(amt) || amt <= 0 || adjReason.trim().length < 4) {
      onToast('error', 'Enter a positive USD amount and clear audit reason.');
      return;
    }
    const target = users.find((u) => u.uid === adjUserId);
    if (!target) return;
    if (adjDirection === 'debit' && amt > target.walletBalance) {
      onToast('error', 'Debit exceeds client available wallet balance.');
      return;
    }

    setAdjusting(true);
    const txId = makeId('tx');
    const refCode = makeReference('ADJ');
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', target.uid), {
        walletBalance: Number((adjDirection === 'credit' ? target.walletBalance + amt : target.walletBalance - amt).toFixed(2)),
        totalEarned: Number((adjDirection === 'credit' ? target.totalEarned + amt : target.totalEarned).toFixed(2)),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'walletTransactions', txId), {
        id: txId,
        userId: target.uid,
        type: 'adjustment',
        direction: adjDirection,
        amountUsd: Number(amt.toFixed(2)),
        currency: target.currency,
        description: `Admin adjustment: ${adjReason.trim()}`.slice(0, 240),
        reference: refCode,
        status: 'completed',
        createdAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: `WALLET_${adjDirection.toUpperCase()}`,
        targetType: 'user',
        targetId: target.uid,
        summary: `${adjDirection === 'credit' ? 'Credited' : 'Debited'} ${formatUsd(amt)} for ${target.displayName}: ${adjReason.trim()}`,
      });
      await batch.commit();
      setAdjReason('');
      onToast('success', `Adjusted ${target.displayName}'s wallet by ${formatUsd(amt)}.`);
      await loadFinance();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${target.uid}`);
    } finally {
      setAdjusting(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="tp-page-title text-[#F8FAFC]">Finance &amp; Payment Control</h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Approve or refund client withdrawals, verify Paystack subscriptions, and log manual adjustments.
        </p>
      </div>

      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08]">
          <h2 className="tp-card-title text-[#F8FAFC]">Withdrawal Review Queue</h2>
        </div>
        {loading ? (
          <div className="p-6 space-y-3">{[1, 2].map((i) => <div key={i} className="h-10 bg-white/[0.05] rounded-xl animate-pulse" />)}</div>
        ) : withdrawals.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#94A3B8]">No withdrawal requests submitted yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                  <th className="py-3 px-6">Client / Ref</th>
                  <th className="py-3 px-4">Destination</th>
                  <th className="py-3 px-4">Amount</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {withdrawals.map((w) => {
                  const isOpen = ['pending', 'approved', 'processing'].includes(w.status);
                  return (
                    <tr key={w.id} className="hover:bg-white/[0.025]">
                      <td className="py-3 px-6">
                        <div className="font-medium text-[#F8FAFC]">{w.userName}</div>
                        <div className="tabular-nums text-xs text-[#94A3B8]">{w.reference} · {formatDateTime(w.createdAt)}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#CBD5E1]/85">{w.bankName} · {w.accountName} ({w.accountNumber})</td>
                      <td className="py-3 px-4 font-semibold text-[#F8FAFC] tabular-nums">{formatUsd(w.amountUsd)}</td>
                      <td className="py-3 px-4"><StatusLabel status={w.status} /></td>
                      <td className="py-3 px-6 text-right whitespace-nowrap">
                        {isOpen ? (
                          <div className="inline-flex items-center gap-3 text-xs font-medium">
                            {w.status === 'pending' && (
                              <button type="button" onClick={() => processWithdrawal(w, 'approved')} className="text-[#38BDF8] hover:underline cursor-pointer">
                                Approve
                              </button>
                            )}
                            <button type="button" onClick={() => processWithdrawal(w, 'paid')} className="text-[#00D98B] hover:underline cursor-pointer">
                              Mark Paid
                            </button>
                            <button type="button" onClick={() => processWithdrawal(w, 'rejected')} className="text-rose-400 hover:underline cursor-pointer">
                              Reject &amp; Refund
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-[#64748B]">Finalized</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08]">
          <h2 className="tp-card-title text-[#F8FAFC]">Paystack Subscription Payments</h2>
        </div>
        {payments.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#94A3B8]">No subscription payment references submitted yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                  <th className="py-3 px-6">Client</th>
                  <th className="py-3 px-4">Reference</th>
                  <th className="py-3 px-4">Plan</th>
                  <th className="py-3 px-4">Amount</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {payments.map((p) => (
                  <tr key={p.id} className="hover:bg-white/[0.025]">
                    <td className="py-3 px-6 font-medium text-[#F8FAFC]">{p.userName}</td>
                    <td className="py-3 px-4 tabular-nums text-xs text-[#CBD5E1]">{p.paystackReference}</td>
                    <td className="py-3 px-4 capitalize text-xs text-[#CBD5E1]">{p.planTier} ({p.billingCycle})</td>
                    <td className="py-3 px-4 font-semibold text-[#F8FAFC] tabular-nums">{formatUsd(p.amountUsd)}</td>
                    <td className="py-3 px-4"><StatusLabel status={p.status} /></td>
                    <td className="py-3 px-6 text-right whitespace-nowrap">
                      {p.status === 'pending' ? (
                        <div className="inline-flex items-center gap-3 text-xs font-medium">
                          <button type="button" onClick={() => processPayment(p, 'verified')} className="text-[#00D98B] hover:underline cursor-pointer">
                            Verify &amp; Upgrade
                          </button>
                          <button type="button" onClick={() => processPayment(p, 'rejected')} className="text-rose-400 hover:underline cursor-pointer">
                            Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-[#64748B]">Finalized</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08]">
          <h2 className="tp-card-title text-[#F8FAFC]">Client Wallet Deposits ({deposits.length})</h2>
        </div>
        {deposits.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#94A3B8]">No deposit references submitted yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                  <th className="py-3 px-6">Client</th>
                  <th className="py-3 px-4">Reference</th>
                  <th className="py-3 px-4">Amount</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {deposits.map((dep) => (
                  <tr key={dep.id} className="hover:bg-white/[0.025]">
                    <td className="py-3 px-6 font-medium text-[#F8FAFC]">{dep.userName}</td>
                    <td className="py-3 px-4 tabular-nums text-xs text-[#CBD5E1]">{dep.paystackReference}</td>
                    <td className="py-3 px-4 font-semibold text-[#F8FAFC] tabular-nums">{formatUsd(dep.amountUsd)}</td>
                    <td className="py-3 px-4"><StatusLabel status={dep.status} /></td>
                    <td className="py-3 px-6 text-right whitespace-nowrap">
                      {dep.status === 'pending' ? (
                        <div className="inline-flex items-center gap-3 text-xs font-medium">
                          <button type="button" onClick={() => processDeposit(dep, 'verified')} className="text-[#00D98B] hover:underline cursor-pointer">
                            Verify &amp; Credit
                          </button>
                          <button type="button" onClick={() => processDeposit(dep, 'rejected')} className="text-rose-400 hover:underline cursor-pointer">
                            Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-[#64748B]">Finalized</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <form onSubmit={submitAdjustment} className="glass-panel rounded-2xl p-6 space-y-4">
        <h2 className="tp-card-title text-[#F8FAFC]">Manual Wallet Adjustment (Audited)</h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <select value={adjUserId} onChange={(e) => setAdjUserId(e.target.value)} className="tp-input">
            {users.map((u) => (
              <option key={u.uid} value={u.uid} className="bg-[#080F1B]">
                {u.displayName} ({formatUsd(u.walletBalance)})
              </option>
            ))}
          </select>
          <select value={adjDirection} onChange={(e) => setAdjDirection(e.target.value as 'credit' | 'debit')} className="tp-input">
            <option value="credit" className="bg-[#080F1B]">Credit (+)</option>
            <option value="debit" className="bg-[#080F1B]">Debit (-)</option>
          </select>
          <input type="number" min="0.1" step="0.01" value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} placeholder="Amount USD" className="tp-input tabular-nums" />
          <input type="text" value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="Mandatory audit reason" maxLength={180} className="tp-input" />
        </div>
        <div className="flex justify-end">
          <button type="submit" disabled={adjusting || !adjUserId} className="cta-emerald-glow px-5 py-2 text-xs font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] rounded-xl cursor-pointer">
            {adjusting ? 'Applying...' : 'Apply Wallet Adjustment'}
          </button>
        </div>
      </form>
    </div>
  );
}
