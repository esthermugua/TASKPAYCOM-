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
import { ArrowDownLeft, CheckCircle2, CreditCard, RefreshCw } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { authedFetch } from '../../lib/apiAuth';
import { useAuth } from '../../contexts/AuthContext';
import { CURRENCY_CONFIG } from '../../config/brand';
import { formatDateTime, formatMoney, makeId, makeReference } from '../../lib/format';
import type { DepositItem } from '../../types';
import { StatusLabel } from '../StatusLabel';

interface DepositsViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
}

export function DepositsView({ onToast }: DepositsViewProps) {
  const { authReady, firebaseUser, profile } = useAuth();
  const [deposits, setDeposits] = useState<DepositItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [amountUsd, setAmountUsd] = useState('10');
  const [referenceInput, setReferenceInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [verifyingRef, setVerifyingRef] = useState<string | null>(null);
  const [paystackMode, setPaystackMode] = useState<string>('checking');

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
    fetch('/api/paystack/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { configured?: boolean; mode?: string } | null) => {
        setPaystackMode(d?.configured ? d.mode || 'configured' : 'unconfigured');
      })
      .catch(() => setPaystackMode('unconfigured'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, uid]);

  const startPaystackCheckout = async () => {
    if (!firebaseUser || !profile) return;
    const numeric = Number(amountUsd);
    if (Number.isNaN(numeric) || numeric < 1) {
      onToast('error', 'Enter a deposit amount of at least $1 USD equivalent.');
      return;
    }
    setInitializing(true);
    const refCode = makeReference('DEP');
    const converted = numeric * CURRENCY_CONFIG[currency].rateFromUsd;
    const amountMinor = Math.round(converted * 100);

    try {
      const res = await authedFetch('/api/paystack/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: firebaseUser.email,
          amountMinor,
          currency: currency === 'USD' ? 'NGN' : currency,
          reference: refCode,
          metadata: { uid: firebaseUser.uid, purpose: 'wallet_deposit', amountUsd: numeric },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onToast('error', data?.error || 'Paystack checkout unavailable right now.');
        return;
      }
      const depId = makeId('dep');
      await setDoc(doc(db, 'deposits', depId), {
        id: depId,
        userId: firebaseUser.uid,
        userName: profile.displayName.slice(0, 100),
        amountUsd: Number(numeric.toFixed(2)),
        currency,
        paystackReference: data.reference || refCode,
        status: 'pending',
        verifiedBy: '',
        adminNote: 'Initialized via Paystack server proxy.',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onToast('success', `Paystack reference ${data.reference || refCode} initialized. Complete payment and verify below.`);
      setReferenceInput(data.reference || refCode);
      await loadDeposits();
      if (data.authorizationUrl) {
        const a = document.createElement('a');
        a.href = data.authorizationUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.click();
      }
    } catch {
      onToast('error', 'Unable to reach Paystack backend endpoint.');
    } finally {
      setInitializing(false);
    }
  };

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
      onToast('error', 'Enter a valid Paystack reference (minimum 4 characters).');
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
        adminNote: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setReferenceInput('');
      onToast('success', 'Deposit submitted. Wallet credits only after server/Finance verification.');
      await loadDeposits();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `deposits/${depId}`);
    } finally {
      setSubmitting(false);
    }
  };

  const verifyWithBackend = async (refCode: string) => {
    setVerifyingRef(refCode);
    try {
      const res = await authedFetch(`/api/paystack/verify/${encodeURIComponent(refCode)}`);
      const data = await res.json();
      if (!res.ok) {
        onToast('error', data?.error || 'Verification failed.');
        return;
      }
      if (data.verified) {
        onToast('success', `Paystack confirmed ${refCode} (${data.status}). Finance will credit your wallet atomically.`);
      } else {
        onToast('error', `Paystack reports status: ${data.status}.`);
      }
    } catch {
      onToast('error', 'Unable to verify reference with backend right now.');
    } finally {
      setVerifyingRef(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="tp-page-title text-[#F8FAFC]">Deposit Funds</h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Initialize a secure Paystack deposit or submit a completed transaction reference. Wallets are never credited until verified by the server and Finance.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[#00D98B] text-sm font-semibold">
              <CreditCard className="w-4 h-4" />
              Paystack Checkout
            </div>
            <span className="text-[11px] font-medium text-[#94A3B8]">
              {paystackMode === 'unconfigured' ? 'Secret key pending' : `Mode: ${paystackMode}`}
            </span>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Amount (USD equivalent)</label>
            <input
              type="number"
              min="1"
              step="0.5"
              value={amountUsd}
              onChange={(e) => setAmountUsd(e.target.value)}
              className="tp-input tabular-nums"
            />
            <p className="text-[11px] text-[#94A3B8] mt-1.5 tabular-nums">
              Estimated display value: {formatMoney(Number(amountUsd) || 0, currency)}
            </p>
          </div>

          <button
            type="button"
            onClick={startPaystackCheckout}
            disabled={initializing}
            className="cta-emerald-glow w-full py-2.5 px-4 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold disabled:opacity-60 cursor-pointer"
          >
            {initializing ? 'Initializing Paystack...' : 'Initialize Paystack Payment'}
          </button>

          <form onSubmit={submitManualReference} className="pt-5 border-t border-white/[0.08] space-y-3">
            <p className="text-xs font-medium text-[#CBD5E1]">Already paid via Paystack? Log your reference:</p>
            <input
              required
              value={referenceInput}
              onChange={(e) => setReferenceInput(e.target.value)}
              placeholder="e.g. T1234567890"
              className="tp-input text-xs"
            />
            <button
              type="submit"
              disabled={submitting}
              className="glass-btn w-full py-2 px-4 rounded-xl text-xs font-medium text-[#F8FAFC] disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Submit Reference for Verification'}
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 glass-panel rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
            <h2 className="tp-card-title text-[#F8FAFC]">Deposit History ({deposits.length})</h2>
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
                Deposit references and verification status will appear here.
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
                      <button
                        type="button"
                        onClick={() => verifyWithBackend(dep.paystackReference)}
                        disabled={verifyingRef === dep.paystackReference}
                        className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#38BDF8] rounded-lg cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${verifyingRef === dep.paystackReference ? 'animate-spin' : ''}`} />
                        Check Status
                      </button>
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
