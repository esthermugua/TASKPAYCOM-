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
import { ArrowDownLeft, ArrowRight, CheckCircle2, ShieldCheck } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { formatDateTime, formatMoney, makeId } from '../../lib/format';
import type { DepositItem } from '../../types';
import { StatusLabel } from '../StatusLabel';

interface DepositsViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  onOpenManualPayments?: () => void;
}

export function DepositsView({ onToast, onOpenManualPayments }: DepositsViewProps) {
  const { authReady, firebaseUser, profile } = useAuth();
  const [deposits, setDeposits] = useState<DepositItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [amountUsd, setAmountUsd] = useState('10');
  const [referenceInput, setReferenceInput] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const uid = firebaseUser?.uid;
  const currency = profile?.currency || 'USD';

  const loadDeposits = async () => {
    if (!uid) return;
    setLoading(true);
    try {
      const snap = await getDocs(
        query(
          collection(db, 'deposits'),
          where('userId', '==', uid),
          limit(50),
        ),
      );
      const rows = snap.docs
        .map((d) => d.data() as DepositItem)
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setDeposits(rows);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'deposits');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!authReady || !uid) return;
    void loadDeposits();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, uid]);

  const submitManualReference = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !profile) return;
    const numeric = Number(amountUsd);
    if (Number.isNaN(numeric) || numeric < 1) {
      onToast('error', 'Enter a valid deposit amount (minimum $1).');
      return;
    }
    const cleanRef = referenceInput.trim();
    if (cleanRef.length < 4) {
      onToast('error', 'Enter a valid transaction reference (minimum 4 characters).');
      return;
    }
    setSubmitting(true);
    const depId = makeId('dep');
    try {
      await setDoc(doc(db, 'deposits', depId), {
        id: depId,
        userId: firebaseUser.uid,
        userName: profile.displayName.slice(0, 100),
        amountUsd: Number(numeric.toFixed(2)),
        currency,
        paystackReference: cleanRef.slice(0, 100),
        status: 'pending',
        verifiedBy: '',
        adminNote: 'Submitted manually for administrator verification.',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setReferenceInput('');
      onToast('success', 'Reference submitted. All payments require manual administrator verification before any credit is applied.');
      await loadDeposits();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `deposits/${depId}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="tp-page-title text-[#F8FAFC]">Deposits &amp; Payment Records</h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          TASKPAY.COM uses manual payment verification only. Automatic online checkout is disabled — every payment must be personally verified and approved by an authorized administrator.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-5">
          <div className="flex items-start gap-3 rounded-xl border border-[#38BDF8]/30 bg-[#38BDF8]/10 p-4">
            <ShieldCheck className="w-5 h-5 text-[#38BDF8] shrink-0 mt-0.5" />
            <div className="space-y-2 text-xs text-[#E2E8F0]">
              <p className="font-semibold text-[#F8FAFC]">Manual Payment Verification Only</p>
              <p className="text-[#CBD5E1]">
                For activation fees, renewals, and authorized service payments with proof upload, use the Manual Payments &amp; Activation centre.
              </p>
              {onOpenManualPayments && (
                <button
                  type="button"
                  onClick={onOpenManualPayments}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] font-semibold cursor-pointer mt-1"
                >
                  Open Manual Payments
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <form onSubmit={submitManualReference} className="pt-3 border-t border-white/[0.08] space-y-3">
            <p className="text-xs font-semibold text-[#F8FAFC]">Log a Deposit Reference for Manual Review</p>
            <div>
              <label className="block text-[11px] text-[#CBD5E1] mb-1">Amount (USD equivalent)</label>
              <input
                type="number"
                min="1"
                step="0.5"
                value={amountUsd}
                onChange={(e) => setAmountUsd(e.target.value)}
                className="tp-input tabular-nums text-xs"
              />
              <p className="text-[11px] text-[#94A3B8] mt-1 tabular-nums">
                Estimated display value: {formatMoney(Number(amountUsd) || 0, currency)}
              </p>
            </div>
            <div>
              <label className="block text-[11px] text-[#CBD5E1] mb-1">Transaction Reference / Code</label>
              <input
                required
                value={referenceInput}
                onChange={(e) => setReferenceInput(e.target.value)}
                placeholder="e.g. M-PESA code or bank reference"
                className="tp-input text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="glass-btn w-full py-2.5 px-4 rounded-xl text-xs font-medium text-[#F8FAFC] disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Submit for Manual Admin Verification'}
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 glass-panel rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
            <h2 className="tp-card-title text-[#F8FAFC]">Historical &amp; Pending Deposit Records ({deposits.length})</h2>
          </div>

          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2].map((i) => (
                <div key={i} className="h-12 bg-white/[0.05] rounded-xl animate-pulse" />
              ))}
            </div>
          ) : deposits.length === 0 ? (
            <div className="p-12 text-center">
              <div className="w-11 h-11 rounded-2xl bg-white/[0.05] border border-white/[0.08] text-[#94A3B8] mx-auto mb-3 flex items-center justify-center">
                <ArrowDownLeft className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-[#F8FAFC]">No deposits submitted yet</p>
              <p className="text-xs text-[#94A3B8] mt-1">
                Submitted references and administrator verification status will appear here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {deposits.map((dep) => (
                <div key={dep.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-white/[0.02]">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span className="text-sm font-semibold text-[#F8FAFC] tabular-nums">
                        {formatMoney(dep.amountUsd, currency)}
                      </span>
                      <StatusLabel status={dep.status} />
                    </div>
                    <p className="text-xs text-[#94A3B8] mt-1 tabular-nums">
                      Ref: {dep.paystackReference} · {formatDateTime(dep.createdAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {dep.status === 'pending' && (
                      <span className="text-[11px] font-medium text-amber-300">
                        Awaiting manual admin review
                      </span>
                    )}
                    {dep.status === 'verified' && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#00D98B]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Verified
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
