import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { Check, CreditCard, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { PLANS, type PlanTier } from '../../config/brand';
import { formatDateTime, formatMoney, makeId, makeReference } from '../../lib/format';
import type { BillingCycle, SubscriptionPayment } from '../../types';
import { StatusLabel } from '../StatusLabel';

interface SubscriptionsViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
}

export function SubscriptionsView({ onToast }: SubscriptionsViewProps) {
  const { authReady, firebaseUser, profile } = useAuth();
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [selectedPlan, setSelectedPlan] = useState<'growth' | 'pro' | null>(null);
  const [paystackRef, setPaystackRef] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const uid = firebaseUser?.uid;
  const currency = profile?.currency || 'USD';
  const currentTier = profile?.tier || 'starter';

  const loadPayments = async () => {
    if (!uid) return;
    try {
      const q = query(
        collection(db, 'payments'),
        where('userId', '==', uid),
        limit(30),
      );
      const snap = await getDocs(q);
      setPayments(
        snap.docs
          .map((d) => d.data() as SubscriptionPayment)
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'payments');
    }
  };

  useEffect(() => {
    if (!authReady || !uid) return;
    void loadPayments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, uid]);

  const openCheckout = (tier: 'growth' | 'pro') => {
    setSelectedPlan(tier);
    setPaystackRef(makeReference('PSK'));
  };

  const submitPaymentRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || !profile || !selectedPlan) return;
    if (paystackRef.trim().length < 4) {
      onToast('error', 'Enter a valid Paystack transaction reference.');
      return;
    }

    const spec = PLANS[selectedPlan];
    const amountUsd = billingCycle === 'monthly' ? spec.monthlyUsd : spec.quarterlyUsd;
    const paymentId = makeId('pay');
    setSubmitting(true);

    try {
      await setDoc(doc(db, 'payments', paymentId), {
        id: paymentId,
        userId: uid,
        userName: profile.displayName.slice(0, 100),
        planTier: selectedPlan,
        billingCycle,
        amountUsd,
        currency,
        paystackReference: paystackRef.trim().slice(0, 100),
        status: 'pending',
        adminNote: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onToast('success', `Paystack reference ${paystackRef.trim()} logged for Super Admin verification.`);
      setSelectedPlan(null);
      await loadPayments();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'payments');
    } finally {
      setSubmitting(false);
    }
  };

  const order: PlanTier[] = ['starter', 'growth', 'pro'];

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Premium Subscriptions</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Current tier: <span className="font-semibold text-[#00D98B]">{PLANS[currentTier].name}</span> · Upgrade via Paystack to unlock higher daily video caps and multipliers.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 glass-surface rounded-xl self-start">
          <button
            type="button"
            onClick={() => setBillingCycle('monthly')}
            className={`px-4 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
              billingCycle === 'monthly' ? 'bg-[#00D98B] text-[#050A12] font-semibold' : 'text-[#CBD5E1]'
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setBillingCycle('quarterly')}
            className={`px-4 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
              billingCycle === 'quarterly' ? 'bg-[#00D98B] text-[#050A12] font-semibold' : 'text-[#CBD5E1]'
            }`}
          >
            Quarterly
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {order.map((tierId) => {
          const plan = PLANS[tierId];
          const priceUsd = billingCycle === 'monthly' ? plan.monthlyUsd : plan.quarterlyUsd;
          const isCurrent = currentTier === tierId;
          const isFeatured = tierId === 'growth';

          return (
            <div
              key={tierId}
              className={`rounded-2xl p-7 flex flex-col justify-between ${
                isFeatured
                  ? 'glass-panel border-[#00D98B]/40 shadow-[0_0_40px_-16px_rgba(0,217,139,0.35)]'
                  : 'glass-card'
              }`}
            >
              <div>
                <h2 className="tp-card-title text-[#F8FAFC]">{plan.name}</h2>
                <p className="text-xs mt-1 mb-5 text-[#94A3B8]">{plan.audience}</p>
                <div className="mb-6">
                  <span className="text-3xl font-bold text-[#F8FAFC] tabular-nums">
                    {formatMoney(priceUsd, currency)}
                  </span>
                  <span className="text-xs ml-1.5 text-[#94A3B8]">
                    {priceUsd === 0 ? 'free' : billingCycle === 'monthly' ? '/ month' : '/ quarter'}
                  </span>
                </div>
                <ul className="space-y-2.5 text-xs border-t border-white/[0.08] pt-5 mb-7 text-[#CBD5E1]/90">
                  {plan.limits.map((l) => (
                    <li key={l} className="flex items-start gap-2">
                      <Check className={`w-4 h-4 shrink-0 ${isFeatured ? 'text-[#00D98B]' : 'text-[#38BDF8]'}`} />
                      <span>{l}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {isCurrent ? (
                <div className="w-full py-2.5 px-4 text-xs font-semibold rounded-xl text-center bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B]">
                  Active Plan
                </div>
              ) : tierId === 'starter' ? (
                <div className="w-full py-2.5 px-4 text-xs font-medium text-[#64748B] text-center">
                  Included baseline
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => openCheckout(tierId)}
                  className={`w-full py-2.5 px-4 text-xs font-semibold rounded-xl transition-colors cursor-pointer ${
                    isFeatured
                      ? 'cta-emerald-glow bg-[#00D98B] text-[#050A12] hover:bg-[#0BE897]'
                      : 'glass-btn text-[#F8FAFC]'
                  }`}
                >
                  Upgrade to {plan.name}
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08]">
          <h2 className="tp-card-title text-[#F8FAFC]">Subscription Payment History</h2>
        </div>
        {payments.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#94A3B8]">
            No subscription upgrades recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[#080F1B]/70 border-b border-white/[0.08] text-left text-xs font-semibold text-[#94A3B8]">
                  <th className="py-3 px-6">Paystack Reference</th>
                  <th className="py-3 px-4">Plan</th>
                  <th className="py-3 px-4">Cycle</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Submitted</th>
                  <th className="py-3 px-6 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-3 px-6 tabular-nums text-xs text-[#F8FAFC]">{p.paystackReference}</td>
                    <td className="py-3 px-4 capitalize font-medium text-[#F8FAFC]">{p.planTier}</td>
                    <td className="py-3 px-4 capitalize text-xs text-[#94A3B8]">{p.billingCycle}</td>
                    <td className="py-3 px-4"><StatusLabel status={p.status} /></td>
                    <td className="py-3 px-4 text-xs text-[#94A3B8] tabular-nums">{formatDateTime(p.createdAt)}</td>
                    <td className="py-3 px-6 text-right font-semibold text-[#F8FAFC] tabular-nums">
                      {formatMoney(p.amountUsd, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedPlan && (
        <div className="fixed inset-0 z-50 bg-[#050A12]/80 backdrop-blur-md flex items-center justify-center p-4">
          <form onSubmit={submitPaymentRecord} className="w-full max-w-md glass-panel rounded-2xl p-6 space-y-5 relative">
            <button
              type="button"
              onClick={() => setSelectedPlan(null)}
              aria-label="Close checkout"
              className="absolute top-4 right-4 p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] flex items-center justify-center">
                <CreditCard className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-heading text-lg font-bold text-[#F8FAFC]">Upgrade to {PLANS[selectedPlan].name}</h3>
                <p className="text-xs text-[#94A3B8] capitalize">
                  {billingCycle} billing · {formatMoney(
                    billingCycle === 'monthly'
                      ? PLANS[selectedPlan].monthlyUsd
                      : PLANS[selectedPlan].quarterlyUsd,
                    currency,
                  )}
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#080F1B] border border-white/10 text-xs text-[#CBD5E1]/85 leading-relaxed">
              Submit your Paystack payment reference below. Super Admin Finance verifies every payment before elevating your account tier in Firestore.
            </div>

            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Paystack Reference</label>
              <input
                type="text"
                value={paystackRef}
                onChange={(e) => setPaystackRef(e.target.value)}
                maxLength={100}
                className="tp-input tabular-nums"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="cta-emerald-glow w-full py-2.5 px-4 text-sm font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] disabled:opacity-60 rounded-xl cursor-pointer"
            >
              {submitting ? 'Submitting Reference...' : 'Submit Payment Reference'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
