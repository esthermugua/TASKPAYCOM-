import { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { ArrowRight, PlaySquare, Wallet } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { PLANS } from '../../config/brand';
import { formatDateTime, formatMoney, todayDateKey } from '../../lib/format';
import type { VideoCompletion, WalletTransaction } from '../../types';
import type { ClientTab } from './ClientShell';
import { StatusLabel } from '../StatusLabel';

interface ClientDashboardProps {
  onNavigate: (tab: ClientTab) => void;
}

export function ClientDashboard({ onNavigate }: ClientDashboardProps) {
  const { authReady, firebaseUser, profile } = useAuth();
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [completions, setCompletions] = useState<VideoCompletion[]>([]);
  const [loading, setLoading] = useState(true);

  const uid = firebaseUser?.uid;
  const currency = profile?.currency || 'USD';
  const plan = PLANS[profile?.tier || 'starter'];

  useEffect(() => {
    if (!authReady || !uid) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const txQuery = query(
          collection(db, 'walletTransactions'),
          where('userId', '==', uid),
          limit(50),
        );
        const compQuery = query(
          collection(db, 'videoCompletions'),
          where('userId', '==', uid),
          limit(60),
        );
        const [txSnap, compSnap] = await Promise.all([getDocs(txQuery), getDocs(compQuery)]);
        if (!active) return;
        const sortedTx = txSnap.docs
          .map((d) => d.data() as WalletTransaction)
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
          .slice(0, 10);
        setTransactions(sortedTx);
        setCompletions(compSnap.docs.map((d) => d.data() as VideoCompletion));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'walletTransactions');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [authReady, uid]);

  const todayKey = todayDateKey();
  const watchedToday =
    profile?.lastWatchDate === todayKey ? profile?.videosWatchedToday || 0 : 0;
  const quotaPct = Math.min(100, Math.round((watchedToday / plan.dailyVideoLimit) * 100));

  const chartData = useMemo(() => {
    const days: { date: string; label: string; earned: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-US', { weekday: 'short' });
      const sum = completions
        .filter((c) => c.watchDate === key)
        .reduce((acc, c) => acc + c.rewardUsd, 0);
      days.push({ date: key, label, earned: Number(sum.toFixed(2)) });
    }
    return days;
  }, [completions]);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">
            Welcome back, {profile?.displayName?.split(' ')[0] || 'Client'}
          </h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            {plan.name} Tier · {plan.rewardMultiplier}x reward multiplier · Payouts reviewed {plan.payoutWindow.toLowerCase()}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('wallet')}
          className="glass-btn inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#F8FAFC] rounded-xl transition-colors cursor-pointer self-start sm:self-auto"
        >
          <Wallet className="w-4 h-4 text-[#00D98B]" />
          Request Withdrawal
        </button>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-card rounded-2xl p-5">
          <p className="text-xs font-medium text-[#94A3B8]">Available Balance</p>
          <p className="text-2xl font-bold text-[#F8FAFC] tabular-nums mt-2">
            {formatMoney(profile?.walletBalance || 0, currency)}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <p className="text-xs font-medium text-[#94A3B8]">Pending Payouts</p>
          <p className="text-2xl font-bold text-amber-300 tabular-nums mt-2">
            {formatMoney(profile?.pendingBalance || 0, currency)}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <p className="text-xs font-medium text-[#94A3B8]">Lifetime Earned</p>
          <p className="text-2xl font-bold text-[#00D98B] tabular-nums mt-2">
            {formatMoney(profile?.totalEarned || 0, currency)}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-5">
          <p className="text-xs font-medium text-[#94A3B8]">Daily Video Quota</p>
          <p className="text-2xl font-bold text-[#38BDF8] tabular-nums mt-2">
            {watchedToday} / {plan.dailyVideoLimit}
          </p>
          <div className="mt-2.5 h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
            <div className="h-full bg-[#00D98B] rounded-full" style={{ width: `${quotaPct}%` }} />
          </div>
        </div>
      </div>

      {/* Chart + Action Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 glass-panel rounded-2xl p-6">
          <div className="mb-6">
            <h2 className="tp-card-title text-[#F8FAFC]">7-Day Video Earnings (USD Equivalent)</h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">Calculated from verified video completion records</p>
          </div>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(248,250,252,0.08)" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: '#94A3B8' }} axisLine={false} tickLine={false} tickFormatter={(v) => `$${v}`} />
                <Tooltip
                  formatter={(value) => [`$${Number(value).toFixed(2)}`, 'Earned']}
                  contentStyle={{
                    backgroundColor: '#0D1726',
                    borderRadius: '12px',
                    border: '1px solid rgba(248,250,252,0.12)',
                    color: '#F8FAFC',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="earned" fill="#00D98B" radius={[6, 6, 0, 0]} maxBarSize={38} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 glass-panel rounded-2xl p-6 flex flex-col justify-between">
          <div>
            <div className="w-10 h-10 rounded-xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] flex items-center justify-center mb-4">
              <PlaySquare className="w-5 h-5" />
            </div>
            <h2 className="tp-card-title text-[#F8FAFC] mb-2">Ready to earn today?</h2>
            <p className="text-sm text-[#CBD5E1]/80 leading-relaxed">
              You have {Math.max(0, plan.dailyVideoLimit - watchedToday)} video task slot{plan.dailyVideoLimit - watchedToday === 1 ? '' : 's'} remaining on your {plan.name} plan today.
            </p>
          </div>
          <div className="mt-6 space-y-2.5">
            <button
              type="button"
              onClick={() => onNavigate('videos')}
              className="cta-emerald-glow w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] rounded-xl transition-colors cursor-pointer"
            >
              Open Video Queue
              <ArrowRight className="w-4 h-4" />
            </button>
            {profile?.tier !== 'pro' && (
              <button
                type="button"
                onClick={() => onNavigate('subscriptions')}
                className="glass-btn w-full py-2.5 px-4 text-sm font-medium text-[#F8FAFC] rounded-xl transition-colors cursor-pointer"
              >
                Upgrade Tier Multiplier
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Recent Ledger */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <h2 className="tp-card-title text-[#F8FAFC]">Recent Wallet Activity</h2>
          <button
            type="button"
            onClick={() => onNavigate('wallet')}
            className="text-xs font-medium text-[#00D98B] hover:text-[#0BE897] cursor-pointer"
          >
            View full ledger
          </button>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 bg-white/[0.05] rounded-xl animate-pulse" />
            ))}
          </div>
        ) : transactions.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-[#F8FAFC] mb-1">No transactions recorded yet</p>
            <p className="text-xs text-[#94A3B8] mb-4">Complete your first video task to credit your wallet.</p>
            <button
              type="button"
              onClick={() => onNavigate('videos')}
              className="cta-emerald-glow px-4 py-2 text-xs font-semibold text-[#050A12] bg-[#00D98B] rounded-xl hover:bg-[#0BE897] cursor-pointer"
            >
              Browse Video Tasks
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                  <th className="py-3 px-6">Description</th>
                  <th className="py-3 px-4">Reference</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-6 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {transactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-white/[0.025]">
                    <td className="py-3 px-6 text-[#F8FAFC] font-medium">{tx.description}</td>
                    <td className="py-3 px-4 tabular-nums text-xs text-[#94A3B8]">{tx.reference}</td>
                    <td className="py-3 px-4"><StatusLabel status={tx.status} /></td>
                    <td className="py-3 px-4 text-xs text-[#94A3B8] tabular-nums whitespace-nowrap">{formatDateTime(tx.createdAt)}</td>
                    <td className={`py-3 px-6 text-right font-semibold tabular-nums whitespace-nowrap ${
                      tx.direction === 'credit' ? 'text-[#00D98B]' : 'text-[#F8FAFC]'
                    }`}>
                      {tx.direction === 'credit' ? '+' : '-'}{formatMoney(tx.amountUsd, currency)}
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
