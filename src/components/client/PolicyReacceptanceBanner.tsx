import { useCallback, useEffect, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { CheckCircle2, ExternalLink, FileWarning, Loader2, ShieldAlert } from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  getPendingReacceptancePolicies,
  loadUserAcceptances,
  recordPolicyAcceptances,
} from '../../lib/policyAcceptance';
import { mergePoliciesWithFirestore } from '../../data/policies';
import type { LegalPolicyItem } from '../../types';

interface PolicyReacceptanceBannerProps {
  onNavigate?: (path: string) => void;
}

export function PolicyReacceptanceBanner({ onNavigate }: PolicyReacceptanceBannerProps) {
  const { firebaseUser, profile, isStaff } = useAuth();
  const [pendingPolicies, setPendingPolicies] = useState<LegalPolicyItem[]>([]);
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const checkPending = useCallback(async () => {
    if (!firebaseUser || !firebaseUser.emailVerified || isStaff) {
      setPendingPolicies([]);
      return;
    }
    try {
      const [polSnap, acceptances] = await Promise.all([
        getDocs(
          query(
            collection(db, 'legalPolicies'),
            where('status', '==', 'published'),
            limit(200)
          )
        ),
        loadUserAcceptances(firebaseUser.uid),
      ]);
      const remote = polSnap.docs.map(
        (d) => ({ id: d.id, ...d.data() }) as LegalPolicyItem
      );
      const published = mergePoliciesWithFirestore(remote, { includeNonPublished: false });
      setPendingPolicies(getPendingReacceptancePolicies(published, acceptances));
    } catch {
      // Silently skip banner if rules/network prevent read
    }
  }, [firebaseUser, isStaff]);

  useEffect(() => {
    void checkPending();
  }, [checkPending]);

  const handleAccept = async (policy: LegalPolicyItem) => {
    if (!firebaseUser || !checkedIds[policy.id]) return;
    setSubmittingId(policy.id);
    setErrorMsg(null);
    try {
      await recordPolicyAcceptances({
        userId: firebaseUser.uid,
        clientName: profile?.displayName || firebaseUser.displayName || firebaseUser.email || 'Client',
        policies: [{ id: policy.id, title: policy.title, version: policy.version }],
        event: 'reacceptance',
      });
      setPendingPolicies((prev) => prev.filter((p) => p.id !== policy.id));
      setCheckedIds((prev) => {
        const next = { ...prev };
        delete next[policy.id];
        return next;
      });
    } catch {
      setErrorMsg('Unable to record your policy acceptance right now. Please try again.');
    } finally {
      setSubmittingId(null);
    }
  };

  const openPolicy = (id: string) => {
    if (onNavigate) {
      onNavigate(`/policies/${id}`);
    } else {
      window.history.pushState({}, '', `/policies/${id}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  };

  if (pendingPolicies.length === 0) return null;

  return (
    <section
      role="region"
      aria-label="Updated policies requiring your acceptance"
      className="mb-6 space-y-3"
    >
      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {pendingPolicies.map((pol) => {
        const checked = Boolean(checkedIds[pol.id]);
        const busy = submittingId === pol.id;
        return (
          <div
            key={pol.id}
            className="glass-panel rounded-2xl border border-amber-400/30 bg-amber-500/[0.06] p-4 sm:p-5 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <FileWarning className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-semibold text-amber-200 uppercase tracking-wide">
                    Action Required · Updated Policy
                  </p>
                  <h2 className="text-sm font-bold text-[#F8FAFC] mt-0.5">
                    {pol.title}{' '}
                    <span className="font-mono text-xs text-[#00D98B] font-medium">
                      ({pol.id} · v{pol.version})
                    </span>
                  </h2>
                  <p className="text-xs text-[#CBD5E1]/85 mt-1 leading-relaxed">
                    {pol.summary} Please review the updated policy and explicitly confirm acceptance to keep your records current.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openPolicy(pol.id)}
                className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Review Policy <ExternalLink className="w-3 h-3" />
              </button>
            </div>

            <div className="pt-2 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) =>
                    setCheckedIds((prev) => ({ ...prev, [pol.id]: e.target.checked }))
                  }
                  className="accent-[#00D98B]"
                />
                <span>
                  I have read and accept version <strong className="font-mono">v{pol.version}</strong> of {pol.title}.
                </span>
              </label>

              <button
                type="button"
                disabled={!checked || busy}
                onClick={() => void handleAccept(pol)}
                className="cta-emerald-glow inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold hover:bg-[#0BE897] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
              >
                {busy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>{busy ? 'Recording...' : 'I Accept Updated Policy'}</span>
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}
