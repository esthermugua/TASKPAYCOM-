import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  FileText,
  Lock,
  Scale,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  ACCOUNT_STATUS_STYLE,
  loadClientComplianceData,
  submitClientAppeal,
} from '../../lib/compliance';
import type {
  AppealDecision,
  ClientComplianceNotification,
  ClientRestrictionRecord,
  ComplianceAppeal,
} from '../../types/compliance';

interface ClientComplianceViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  onContactSupport?: () => void;
}

export function ClientComplianceView({ onToast, onContactSupport }: ClientComplianceViewProps) {
  const { firebaseUser, profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [activeRestriction, setActiveRestriction] = useState<ClientRestrictionRecord | null>(null);
  const [notifications, setNotifications] = useState<ClientComplianceNotification[]>([]);
  const [appeals, setAppeals] = useState<ComplianceAppeal[]>([]);
  const [decisions, setDecisions] = useState<AppealDecision[]>([]);

  const [appealExplanation, setAppealExplanation] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    try {
      const data = await loadClientComplianceData(firebaseUser.uid);
      setActiveRestriction(data.activeRestriction);
      setNotifications(data.notifications);
      setAppeals(data.appeals);
      setDecisions(data.decisions);
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const markRead = async (id: string) => {
    try {
      await updateDoc(doc(db, 'clientNotifications', id), { read: true });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    } catch {
      // ignore transient error
    }
  };

  const handleSubmitAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !activeRestriction || appealExplanation.trim().length < 20) {
      onToast('error', 'Please provide a clear explanation (at least 20 characters).');
      return;
    }
    setSubmitting(true);
    try {
      const ref = await submitClientAppeal({
        userId: firebaseUser.uid,
        clientName: profile?.displayName || firebaseUser.email || 'Client',
        clientEmail: firebaseUser.email || '',
        caseId: activeRestriction.caseId,
        caseReference: activeRestriction.caseReference,
        policyRuleRef: activeRestriction.ruleId,
        explanation: appealExplanation,
      });
      setAppealExplanation('');
      onToast('success', `Appeal submitted under reference ${ref}.`);
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to submit appeal.');
    } finally {
      setSubmitting(false);
    }
  };

  const statusLabel = activeRestriction?.status || 'ACTIVE';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#F8FAFC]">Account Status, Notices & Appeals</h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          View your account standing, compliance notices, and submit or track review appeals. Your historical records and profile remain preserved.
        </p>
      </div>

      {/* Account Status Card */}
      <div className="glass-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center border ${
              activeRestriction ? 'bg-rose-500/15 border-rose-500/30 text-rose-300' : 'bg-[#00D98B]/15 border-[#00D98B]/30 text-[#00D98B]'
            }`}>
              {activeRestriction ? <Lock className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
            </div>
            <div>
              <p className="text-xs text-[#94A3B8]">Current Account Standing</p>
              <span className={`inline-flex mt-1 px-2.5 py-0.5 rounded-full text-xs font-bold border ${ACCOUNT_STATUS_STYLE[statusLabel]}`}>
                {statusLabel.replace(/_/g, ' ')}
              </span>
            </div>
          </div>
          {onContactSupport && (
            <button
              type="button"
              onClick={onContactSupport}
              className="glass-btn px-4 py-2 text-xs font-semibold text-[#F8FAFC] rounded-xl cursor-pointer"
            >
              Contact Support
            </button>
          )}
        </div>

        {loading ? (
          <p className="text-xs text-[#94A3B8]">Checking account standing...</p>
        ) : activeRestriction ? (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-4 space-y-2 text-xs">
            <div className="flex items-center gap-2 text-rose-200 font-semibold">
              <AlertTriangle className="w-4 h-4" />
              Case Reference: <span className="font-mono">{activeRestriction.caseReference}</span>
            </div>
            <p className="text-[#CBD5E1]">{activeRestriction.clientVisibleReason}</p>
            <p className="text-[#94A3B8]">
              Temporarily limited features: {activeRestriction.restrictedFunctions.map((f) => f.replace(/_/g, ' ')).join(', ')}.
              You may continue viewing your account status, history, support messages, and submitting an appeal below.
            </p>
          </div>
        ) : (
          <div className="rounded-xl bg-[#00D98B]/10 border border-[#00D98B]/25 p-4 flex items-center gap-2.5 text-xs text-[#00D98B]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Your account is in good standing with no active compliance restrictions.</span>
          </div>
        )}
      </div>

      {/* Appeal Submission (only when restriction is active) */}
      {activeRestriction && (
        <form onSubmit={handleSubmitAppeal} className="glass-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-[#38BDF8]" />
            <h2 className="text-base font-bold text-[#F8FAFC]">Submit an Appeal</h2>
          </div>
          <p className="text-xs text-[#94A3B8]">
            Explain why you believe the review for reference <span className="font-mono text-[#F8FAFC]">{activeRestriction.caseReference}</span> should be reconsidered. Our team reviews every appeal carefully.
          </p>
          <textarea
            value={appealExplanation}
            onChange={(e) => setAppealExplanation(e.target.value)}
            rows={4}
            placeholder="Provide factual context, clarification, or relevant reference numbers..."
            className="w-full rounded-xl px-3.5 py-2.5 text-sm bg-[#050A12] border border-white/[0.1] text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00D98B]"
          />
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2.5 text-xs font-bold rounded-xl bg-[#00D98B] text-[#050A12] hover:bg-[#0BE897] disabled:opacity-50 cursor-pointer inline-flex items-center gap-1.5"
          >
            <Send className="w-3.5 h-3.5" />
            {submitting ? 'Submitting...' : 'Submit Appeal'}
          </button>
        </form>
      )}

      {/* Appeals History */}
      <div className="glass-card rounded-2xl p-6 space-y-3">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4 text-[#00D98B]" />
          <h2 className="text-sm font-bold text-[#F8FAFC]">Appeal History ({appeals.length})</h2>
        </div>
        {appeals.length === 0 ? (
          <p className="text-xs text-[#94A3B8]">You have not submitted any appeals.</p>
        ) : (
          <div className="space-y-3">
            {appeals.map((a) => {
              const dec = decisions.find((d) => d.appealId === a.id);
              return (
                <div key={a.id} className="rounded-xl bg-[#050A12]/60 border border-white/[0.06] p-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs text-[#38BDF8]">{a.appealRef}</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/[0.06] text-[#F8FAFC] border border-white/[0.1]">
                      {a.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-[#CBD5E1]">{a.explanation}</p>
                  {dec && (
                    <div className="mt-2 rounded-lg bg-[#00D98B]/10 border border-[#00D98B]/25 p-2.5 text-xs text-[#CBD5E1]">
                      <span className="font-bold text-[#00D98B]">Decision ({dec.decision}): </span>
                      {dec.rationale}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Compliance Notifications */}
      <div className="glass-card rounded-2xl p-6 space-y-3">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-[#38BDF8]" />
          <h2 className="text-sm font-bold text-[#F8FAFC]">Policy & Account Notices ({notifications.length})</h2>
        </div>
        {notifications.length === 0 ? (
          <p className="text-xs text-[#94A3B8]">No policy or account notices at this time.</p>
        ) : (
          <div className="space-y-2">
            {notifications.map((n) => (
              <div
                key={n.id}
                className={`rounded-xl border p-4 flex items-start justify-between gap-3 ${
                  n.read ? 'bg-[#050A12]/40 border-white/[0.05]' : 'bg-[#38BDF8]/8 border-[#38BDF8]/25'
                }`}
              >
                <div className="space-y-1">
                  <p className="text-xs font-bold text-[#F8FAFC]">{n.title}</p>
                  <p className="text-xs text-[#CBD5E1]">{n.message}</p>
                  <p className="text-[10px] text-[#64748B]">
                    {n.createdAtIso?.slice(0, 19).replace('T', ' ')}
                    {n.caseReference ? ` · Ref: ${n.caseReference}` : ''}
                  </p>
                </div>
                {!n.read && (
                  <button
                    type="button"
                    onClick={() => void markRead(n.id)}
                    className="text-[11px] font-semibold text-[#38BDF8] hover:underline shrink-0 cursor-pointer"
                  >
                    Mark read
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
