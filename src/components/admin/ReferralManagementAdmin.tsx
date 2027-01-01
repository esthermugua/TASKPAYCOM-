import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { jsPDF } from 'jspdf';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  Flag,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  loadAllReferralAdminData,
  qualifyAndRewardReferralAtomic,
  reconcileMissingReferralsAsAdmin,
  rejectOrFlagReferralAtomic,
  saveReferralSettingsWithAudit,
} from '../../lib/referrals';
import type {
  ClientReferralRecord,
  ReferralAuditLog,
  ReferralCreditMethod,
  ReferralProgrammeSettings,
  ReferralRewardRecord,
} from '../../types/membershipReferral';

interface ReferralManagementAdminProps {
  initialSection?: 'overview' | 'reports';
  onToast: (type: 'success' | 'error', text: string) => void;
}

type AdminSubTab = 'overview' | 'records' | 'rewards' | 'settings' | 'audit';

function csvEscape(v: unknown): string {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadCsv(filename: string, headers: string[], rows: unknown[][]) {
  const csv = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function fmtDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function ReferralManagementAdmin({
  initialSection = 'overview',
  onToast,
}: ReferralManagementAdminProps) {
  const { firebaseUser } = useAuth();
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<AdminSubTab>(
    initialSection === 'reports' ? 'records' : 'overview',
  );
  const [settings, setSettings] = useState<ReferralProgrammeSettings | null>(null);
  const [referrals, setReferrals] = useState<ClientReferralRecord[]>([]);
  const [rewards, setRewards] = useState<ReferralRewardRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<ReferralAuditLog[]>([]);
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('all');

  // Action modal (approve/reject/flag)
  const [actionModal, setActionModal] = useState<{
    record: ClientReferralRecord;
    mode: 'reject' | 'flag_fraud';
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [processingId, setProcessingId] = useState<string | null>(null);

  // Settings form
  const [formEnabled, setFormEnabled] = useState(true);
  const [formAmount, setFormAmount] = useState('1');
  const [formCurrency, setFormCurrency] = useState<'USD' | 'KES'>('USD');
  const [formRate, setFormRate] = useState('130');
  const [formCreditMethod, setFormCreditMethod] = useState<ReferralCreditMethod>('auto_on_approval');
  const [formReqActivation, setFormReqActivation] = useState(true);
  const [formReqEmail, setFormReqEmail] = useState(true);
  const [formReqProfile, setFormReqProfile] = useState(true);
  const [formFraudReview, setFormFraudReview] = useState(true);
  const [formReason, setFormReason] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await loadAllReferralAdminData();
      setSettings(data.settings);
      setReferrals(data.referrals);
      setRewards(data.rewards);
      setAuditLogs(data.auditLogs);
      setFormEnabled(data.settings.enabled);
      setFormAmount(String(data.settings.rewardAmount));
      setFormCurrency(data.settings.rewardCurrency);
      setFormRate(String(data.settings.usdToKesRate));
      setFormCreditMethod(data.settings.creditMethod);
      setFormReqActivation(data.settings.requireMonthlyActivation);
      setFormReqEmail(data.settings.requireEmailVerification);
      setFormReqProfile(data.settings.requireProfileCompletion);
      setFormFraudReview(data.settings.fraudReviewEnabled);
    } catch (err) {
      const msg = (err as Error)?.message || 'Failed to load referral management data.';
      setLoadError(msg);
      onToast('error', msg);
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const sortDesc = <T extends { createdAtIso?: string; registeredAtIso?: string }>(arr: T[]) =>
      arr.sort((a, b) =>
        (b.createdAtIso || b.registeredAtIso || '').localeCompare(a.createdAtIso || a.registeredAtIso || ''),
      );
    const unsubRef = onSnapshot(
      query(collection(db, 'clientReferrals'), limit(500)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClientReferralRecord, 'id'>) }));
        setReferrals(sortDesc(list));
        setLoadError(null);
      },
      (err) => setLoadError(err.message || 'Unable to stream referral records.'),
    );
    const unsubRewards = onSnapshot(
      query(collection(db, 'referralRewards'), limit(500)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReferralRewardRecord, 'id'>) }));
        setRewards(sortDesc(list));
      },
      (err) => console.warn('referralRewards listener error:', err.message),
    );
    return () => {
      unsubRef();
      unsubRewards();
    };
  }, []);

  const handleReconcile = async () => {
    if (!firebaseUser) return;
    setReconciling(true);
    try {
      const res = await reconcileMissingReferralsAsAdmin({
        uid: firebaseUser.uid,
        email: firebaseUser.email || 'admin',
      });
      if (res.errors.length > 0) {
        onToast(
          'error',
          `Reconciled ${res.created} referral(s) (${res.errors.length} error(s)). Scanned ${res.scanned} attributed client(s).`,
        );
      } else {
        onToast(
          'success',
          `Reconciliation complete: ${res.created} created, ${res.skippedAlreadyAttributed} already tracked, ${res.skippedInvalidOrSelf} invalid/self skipped.`,
        );
      }
      await refresh();
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Failed to reconcile referral records.');
    } finally {
      setReconciling(false);
    }
  };

  const kpis = useMemo(() => {
    const total = referrals.length;
    const pending = referrals.filter(
      (r) => r.adminVerificationStatus === 'pending' && !r.fraudFlag && r.stage !== 'REJECTED',
    ).length;
    const qualified = referrals.filter((r) => r.qualificationStatus === 'qualified').length;
    const flagged = referrals.filter((r) => r.fraudFlag).length;
    const creditedUsd = rewards
      .filter((rw) => rw.status === 'credited')
      .reduce((acc, rw) => acc + Number(rw.walletCreditAmountUsd || 0), 0);
    const pendingUsd = rewards
      .filter((rw) => rw.status === 'pending_approval' || rw.status === 'approved')
      .reduce((acc, rw) => acc + Number(rw.walletCreditAmountUsd || 0), 0);
    return { total, pending, qualified, flagged, creditedUsd, pendingUsd };
  }, [referrals, rewards]);

  const filteredReferrals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return referrals.filter((r) => {
      if (
        q &&
        !r.referralRef.toLowerCase().includes(q) &&
        !r.referralCode.toLowerCase().includes(q) &&
        !r.referrerName.toLowerCase().includes(q) &&
        !r.referredName.toLowerCase().includes(q) &&
        !r.referredEmail.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (stageFilter !== 'all' && r.stage !== stageFilter) return false;
      return true;
    });
  }, [referrals, search, stageFilter]);

  const handleApproveAndCredit = async (record: ClientReferralRecord, forceCredit = true) => {
    if (!firebaseUser) return;
    setProcessingId(record.id);
    try {
      const res = await qualifyAndRewardReferralAtomic({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'admin' },
        referredUid: record.referredUid,
        forceCredit,
      });
      if (res.alreadyCredited) {
        onToast('success', 'Already credited earlier (duplicate payout blocked).');
      } else if (res.credited) {
        onToast('success', `Referral ${record.referralRef} approved and credited atomically.`);
      } else if (res.qualified) {
        onToast('success', `Referral ${record.referralRef} qualified (pending manual payout).`);
      } else {
        onToast('error', res.reason || 'Referral is not yet eligible for qualification.');
      }
      await refresh();
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Failed to approve referral.');
    } finally {
      setProcessingId(null);
    }
  };

  const handleConfirmRejectOrFlag = async () => {
    if (!firebaseUser || !actionModal) return;
    setProcessingId(actionModal.record.id);
    try {
      await rejectOrFlagReferralAtomic({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'admin' },
        referredUid: actionModal.record.referredUid,
        mode: actionModal.mode,
        reason: actionReason,
      });
      onToast(
        'success',
        actionModal.mode === 'flag_fraud'
          ? 'Referral flagged for fraud review.'
          : 'Referral rejected with audited reason.',
      );
      setActionModal(null);
      setActionReason('');
      await refresh();
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Action failed.');
    } finally {
      setProcessingId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !settings) return;
    setSavingSettings(true);
    try {
      await saveReferralSettingsWithAudit({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'admin' },
        previous: settings,
        next: {
          enabled: formEnabled,
          rewardAmount: Number(formAmount) || 0,
          rewardCurrency: formCurrency,
          usdToKesRate: Number(formRate) || 130,
          usdToKesRateUpdatedAtIso: new Date().toISOString(),
          creditMethod: formCreditMethod,
          requireMonthlyActivation: formReqActivation,
          requireEmailVerification: formReqEmail,
          requireProfileCompletion: formReqProfile,
          fraudReviewEnabled: formFraudReview,
        },
        reason: formReason,
      });
      onToast('success', 'Referral programme settings updated and audited.');
      setFormReason('');
      await refresh();
    } catch (err) {
      onToast('error', (err as Error)?.message || 'Failed to update settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const exportReferralsCsv = () => {
    downloadCsv(
      `taskpay-referrals-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Ref',
        'Code',
        'Referrer',
        'Referred',
        'Email',
        'Stage',
        'Activation',
        'Reward Currency',
        'Reward Amount',
        'Reward Status',
        'Fraud Flag',
        'Registered',
      ],
      referrals.map((r) => [
        r.referralRef,
        r.referralCode,
        r.referrerName,
        r.referredName,
        r.referredEmail,
        r.stage,
        r.activationStatus,
        r.rewardCurrency,
        r.rewardAmount,
        r.rewardStatus,
        r.fraudFlag ? 'YES' : 'NO',
        r.registeredAtIso,
      ]),
    );
    onToast('success', 'Referrals CSV exported.');
  };

  const exportReferralsPdf = () => {
    const docPdf = new jsPDF();
    docPdf.setFontSize(16);
    docPdf.text('TASKPAY.COM - Referral Programme Report', 14, 18);
    docPdf.setFontSize(10);
    docPdf.text(`Generated: ${new Date().toISOString()}`, 14, 25);
    docPdf.text(
      `Programme: ${settings?.enabled ? 'ENABLED' : 'PAUSED'} | Reward: ${settings?.rewardCurrency} ${settings?.rewardAmount} | Total: ${kpis.total}`,
      14,
      32,
    );
    docPdf.text(
      `Qualified: ${kpis.qualified} | Pending Review: ${kpis.pending} | Flagged: ${kpis.flagged} | Credited: $${kpis.creditedUsd.toFixed(2)} USD`,
      14,
      39,
    );
    let y = 52;
    docPdf.setFontSize(9);
    referrals.slice(0, 25).forEach((r) => {
      if (y > 275) {
        docPdf.addPage();
        y = 18;
      }
      docPdf.text(
        `${r.referralRef} | ${r.referrerName.slice(0, 16)} -> ${r.referredName.slice(0, 16)} | ${r.stage} | ${r.rewardStatus}`,
        14,
        y,
      );
      y += 6;
    });
    docPdf.save(`taskpay-referral-report-${new Date().toISOString().slice(0, 10)}.pdf`);
    onToast('success', 'Referral PDF report generated.');
  };

  if (loading) {
    return (
      <div className="glass-panel rounded-2xl p-10 flex items-center justify-center gap-3 text-sm text-[#94A3B8]">
        <Loader2 className="w-5 h-5 animate-spin text-[#00D98B]" />
        Loading Referral Management...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
            Super Admin Control Centre
          </p>
          <h1 className="tp-page-title text-[#F8FAFC] mt-1">Referral Management</h1>
          <p className="text-xs text-[#94A3B8] mt-1">
            Review qualification stages, enforce one-referral-one-reward integrity, flag suspected abuse, and export reports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={reconciling}
            onClick={() => void handleReconcile()}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#00D98B] cursor-pointer disabled:opacity-60"
          >
            {reconciling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
            Reconcile Verified Referral Links
          </button>
          <button
            type="button"
            onClick={exportReferralsCsv}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#CBD5E1] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={exportReferralsPdf}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#CBD5E1] cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#CBD5E1] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {loadError && (
        <div className="rounded-2xl bg-rose-500/12 border border-rose-500/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-rose-100">Unable to sync referral records</p>
              <p className="text-rose-200/90 mt-0.5">{loadError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            className="glass-btn px-3 py-1.5 text-xs font-semibold text-rose-100 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['overview', 'Overview'],
            ['records', `Referrals (${referrals.length})`],
            ['rewards', `Rewards (${rewards.length})`],
            ['settings', 'Programme Settings'],
            ['audit', `Audit Logs (${auditLogs.length})`],
          ] as [AdminSubTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
              subTab === id
                ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30'
                : 'glass-btn text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* OVERVIEW */}
      {subTab === 'overview' && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
          <div className="glass-panel rounded-xl p-4">
            <p className="text-[11px] text-[#94A3B8]">Total Referrals</p>
            <p className="text-2xl font-bold text-[#F8FAFC] tabular-nums mt-1">{kpis.total}</p>
          </div>
          <div className="glass-panel rounded-xl p-4">
            <p className="text-[11px] text-[#94A3B8]">Pending Review</p>
            <p className="text-2xl font-bold text-amber-300 tabular-nums mt-1">{kpis.pending}</p>
          </div>
          <div className="glass-panel rounded-xl p-4">
            <p className="text-[11px] text-[#94A3B8]">Qualified</p>
            <p className="text-2xl font-bold text-[#00D98B] tabular-nums mt-1">{kpis.qualified}</p>
          </div>
          <div className="glass-panel rounded-xl p-4">
            <p className="text-[11px] text-[#94A3B8]">Flagged Fraud</p>
            <p className="text-2xl font-bold text-rose-300 tabular-nums mt-1">{kpis.flagged}</p>
          </div>
          <div className="glass-panel rounded-xl p-4">
            <p className="text-[11px] text-[#94A3B8]">Pending Payout</p>
            <p className="text-2xl font-bold text-[#38BDF8] tabular-nums mt-1">
              ${kpis.pendingUsd.toFixed(2)}
            </p>
          </div>
          <div className="glass-panel rounded-xl p-4">
            <p className="text-[11px] text-[#94A3B8]">Credited Total</p>
            <p className="text-2xl font-bold text-[#00D98B] tabular-nums mt-1">
              ${kpis.creditedUsd.toFixed(2)}
            </p>
          </div>
        </div>
      )}

      {/* RECORDS */}
      {subTab === 'records' && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-white/[0.08] flex flex-wrap gap-3 items-center justify-between">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ref, code, referrer, or referred client..."
                className="tp-input pl-9 py-2 text-xs"
              />
            </div>
            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="tp-input w-48 py-2 text-xs"
            >
              <option value="all" className="bg-[#080F1B]">All stages</option>
              <option value="EMAIL_VERIFIED" className="bg-[#080F1B]">Email Verified</option>
              <option value="ACTIVATION_PENDING" className="bg-[#080F1B]">Activation Pending</option>
              <option value="AWAITING_ADMIN_REVIEW" className="bg-[#080F1B]">Awaiting Admin Review</option>
              <option value="REWARD_PENDING" className="bg-[#080F1B]">Reward Pending</option>
              <option value="REWARD_CREDITED" className="bg-[#080F1B]">Reward Credited</option>
              <option value="REJECTED" className="bg-[#080F1B]">Rejected</option>
              <option value="FLAGGED" className="bg-[#080F1B]">Flagged Fraud</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            {filteredReferrals.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#94A3B8]">
                No referral records match your filter.
              </div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="px-4 py-3">Ref</th>
                    <th className="px-4 py-3">Referrer</th>
                    <th className="px-4 py-3">Referred Client</th>
                    <th className="px-4 py-3">Stage</th>
                    <th className="px-4 py-3">Checks</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredReferrals.map((r) => (
                    <tr key={r.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3 font-mono text-[#CBD5E1]">
                        <p>{r.referralRef}</p>
                        <p className="text-[10px] text-[#00D98B]">{r.referralCode}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#F8FAFC]">{r.referrerName}</p>
                        <p className="text-[10px] font-mono text-[#64748B]" title={r.referrerUid}>
                          {r.referrerUid.slice(0, 12)}…
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#F8FAFC]">{r.referredName}</p>
                        <p className="text-[10px] text-[#64748B]">{r.referredEmail}</p>
                        <p className="text-[10px] font-mono text-[#64748B]" title={r.referredUid}>
                          {r.referredUid.slice(0, 12)}…
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-semibold text-[#CBD5E1]">
                          {r.stage.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[10px] text-[#94A3B8] space-y-0.5">
                        <p>Email: {r.emailVerified ? 'Yes' : 'No'} · Profile: {r.profileCompleted ? 'Yes' : 'No'}</p>
                        <p>Activation: {r.activationStatus.replace(/_/g, ' ')}</p>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                        {r.rewardStatus !== 'credited' && !r.fraudFlag && r.stage !== 'REJECTED' && (
                          <button
                            type="button"
                            disabled={processingId === r.id}
                            onClick={() => void handleApproveAndCredit(r, true)}
                            className="inline-flex items-center gap-1 text-[#00D98B] hover:underline font-semibold cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approve &amp; Credit
                          </button>
                        )}
                        {!r.fraudFlag && r.stage !== 'REJECTED' && r.rewardStatus !== 'credited' && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setActionModal({ record: r, mode: 'reject' });
                                setActionReason('');
                              }}
                              className="inline-flex items-center gap-1 text-amber-300 hover:underline font-semibold cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActionModal({ record: r, mode: 'flag_fraud' });
                                setActionReason('');
                              }}
                              className="inline-flex items-center gap-1 text-rose-300 hover:underline font-semibold cursor-pointer"
                            >
                              <Flag className="w-3.5 h-3.5" />
                              Flag
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* REWARDS */}
      {subTab === 'rewards' && (
        <div className="glass-panel rounded-2xl overflow-hidden overflow-x-auto">
          {rewards.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#94A3B8]">
              No referral rewards generated yet.
            </div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-4 py-3">Reward Ref</th>
                  <th className="px-4 py-3">Referrer</th>
                  <th className="px-4 py-3">Referred</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">USD Credit</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Wallet Tx</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {rewards.map((rw) => (
                  <tr key={rw.id}>
                    <td className="px-4 py-3 font-mono text-[#CBD5E1]">{rw.reference}</td>
                    <td className="px-4 py-3 font-semibold text-[#F8FAFC]">{rw.referrerName}</td>
                    <td className="px-4 py-3 text-[#CBD5E1]">{rw.referredName}</td>
                    <td className="px-4 py-3 text-[#F8FAFC] tabular-nums">
                      {rw.rewardCurrency} {Number(rw.rewardAmount).toFixed(2)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#00D98B] tabular-nums">
                      ${Number(rw.walletCreditAmountUsd).toFixed(2)}
                    </td>
                    <td className="px-4 py-3 uppercase text-[10px] font-bold text-[#CBD5E1]">
                      {rw.status.replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-3 font-mono text-[#64748B]">{rw.walletTxId || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* SETTINGS */}
      {subTab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="glass-panel rounded-2xl p-6 space-y-4 max-w-2xl">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#F8FAFC]">Referral Programme Settings</h2>
            <p className="text-xs text-[#94A3B8]">
              Configure reward value, currency conversion, crediting method, and mandatory eligibility stages.
            </p>
          </div>
          <label className="flex items-center gap-2.5 text-xs text-[#F8FAFC] cursor-pointer">
            <input
              type="checkbox"
              checked={formEnabled}
              onChange={(e) => setFormEnabled(e.target.checked)}
              className="accent-[#00D98B]"
            />
            <span>Referral Programme Enabled</span>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Reward Amount</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={formAmount}
                onChange={(e) => setFormAmount(e.target.value)}
                className="tp-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Reward Currency</label>
              <select
                value={formCurrency}
                onChange={(e) => setFormCurrency(e.target.value as 'USD' | 'KES')}
                className="tp-input"
              >
                <option value="USD" className="bg-[#080F1B]">USD</option>
                <option value="KES" className="bg-[#080F1B]">KES</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">USD → KES Rate</label>
              <input
                type="number"
                min="1"
                step="0.1"
                value={formRate}
                onChange={(e) => setFormRate(e.target.value)}
                className="tp-input"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Credit Method</label>
            <select
              value={formCreditMethod}
              onChange={(e) => setFormCreditMethod(e.target.value as ReferralCreditMethod)}
              className="tp-input"
            >
              <option value="auto_on_approval" className="bg-[#080F1B]">
                Auto-credit on Admin Approval
              </option>
              <option value="manual_admin_approval" className="bg-[#080F1B]">
                Manual Admin Payout Approval
              </option>
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-[#CBD5E1]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={formReqEmail}
                onChange={(e) => setFormReqEmail(e.target.checked)}
                className="accent-[#00D98B]"
              />
              Require Email Verification
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={formReqProfile}
                onChange={(e) => setFormReqProfile(e.target.checked)}
                className="accent-[#00D98B]"
              />
              Require Profile Completion
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={formReqActivation}
                onChange={(e) => setFormReqActivation(e.target.checked)}
                className="accent-[#00D98B]"
              />
              Require Monthly Activation (when ON)
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={formFraudReview}
                onChange={(e) => setFormFraudReview(e.target.checked)}
                className="accent-[#00D98B]"
              />
              Enable Fraud Review Flagging
            </label>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1">
              Mandatory Audit Reason *
            </label>
            <textarea
              rows={2}
              required
              value={formReason}
              onChange={(e) => setFormReason(e.target.value)}
              placeholder="Explain why these referral settings are being updated..."
              className="tp-input"
            />
          </div>
          <button
            type="submit"
            disabled={savingSettings}
            className="cta-emerald-glow inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            {savingSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            Save Settings
          </button>
        </form>
      )}

      {/* AUDIT */}
      {subTab === 'audit' && (
        <div className="glass-panel rounded-2xl overflow-hidden overflow-x-auto">
          {auditLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#94A3B8]">
              No referral audit logs recorded yet.
            </div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-3 text-[#94A3B8] whitespace-nowrap">{fmtDate(a.createdAtIso)}</td>
                    <td className="px-4 py-3 font-mono text-[#00D98B]">{a.action}</td>
                    <td className="px-4 py-3 text-[#CBD5E1]">{a.actorEmail}</td>
                    <td className="px-4 py-3 text-[#F8FAFC]">{a.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Reject / Flag Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-50 bg-[#050A12]/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-panel rounded-2xl p-6 max-w-md w-full space-y-4">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-bold text-[#F8FAFC]">
                {actionModal.mode === 'flag_fraud' ? 'Flag Referral for Fraud' : 'Reject Referral'}
              </h3>
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="text-[#94A3B8] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#94A3B8]">
              Referral: <strong className="text-[#F8FAFC]">{actionModal.record.referralRef}</strong> ({actionModal.record.referredName})
            </p>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">
                Mandatory Audit Reason *
              </label>
              <textarea
                rows={2}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder="Explain the reason for rejecting or flagging..."
                className="tp-input"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="glass-btn px-4 py-2 rounded-xl text-xs font-semibold text-[#CBD5E1] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={processingId === actionModal.record.id}
                onClick={() => void handleConfirmRejectOrFlag()}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-500/85 text-white hover:bg-rose-500 cursor-pointer disabled:opacity-60"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
