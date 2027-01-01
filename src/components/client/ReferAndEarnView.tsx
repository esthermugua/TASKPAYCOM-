import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  Check,
  Copy,
  Gift,
  Loader2,
  MessageCircle,
  RefreshCw,
  Share2,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  buildReferralLink,
  buildWhatsAppShareUrl,
  loadClientReferAndEarnBundle,
} from '../../lib/referrals';
import type {
  ClientReferralRecord,
  ReferralCodeRecord,
  ReferralProgrammeSettings,
  ReferralRewardRecord,
} from '../../types/membershipReferral';

interface ReferAndEarnViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
}

const STAGE_BADGE: Record<string, string> = {
  REWARD_CREDITED: 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30',
  REWARD_PENDING: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
  QUALIFIED: 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30',
  ADMIN_APPROVED: 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30',
  AWAITING_ADMIN_REVIEW: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  ACTIVATION_PENDING: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  ACTIVATION_SATISFIED: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
  PROFILE_COMPLETED: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
  EMAIL_VERIFIED: 'bg-white/10 text-[#CBD5E1] border-white/15',
  REGISTERED: 'bg-white/10 text-[#CBD5E1] border-white/15',
  REJECTED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  FLAGGED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

function maskEmail(email?: string): string {
  if (!email || !email.includes('@')) return '—';
  const [name, domain] = email.split('@');
  if (name.length <= 2) return `${name[0] || '*'}*@${domain}`;
  return `${name.slice(0, 2)}***@${domain}`;
}

function fmtDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function ReferAndEarnView({ onToast }: ReferAndEarnViewProps) {
  const { firebaseUser, profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<ReferralProgrammeSettings | null>(null);
  const [myCode, setMyCode] = useState<ReferralCodeRecord | null>(null);
  const [referrals, setReferrals] = useState<ClientReferralRecord[]>([]);
  const [rewards, setRewards] = useState<ReferralRewardRecord[]>([]);
  const [copiedField, setCopiedField] = useState<'code' | 'link' | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'referrals' | 'rewards'>('referrals');
  const [loadError, setLoadError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setLoadError(null);
    try {
      const bundle = await loadClientReferAndEarnBundle(
        firebaseUser.uid,
        profile?.displayName || firebaseUser.displayName || 'TASKPAY Client',
      );
      setSettings(bundle.settings);
      setMyCode(bundle.myCode);
      setReferrals(bundle.referrals);
      setRewards(bundle.rewards);
    } catch (err) {
      const msg = (err as Error)?.message || 'Failed to load referral programme data.';
      setLoadError(msg);
      onToast('error', msg);
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, profile?.displayName, onToast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!firebaseUser) return;
    const unsubRef = onSnapshot(
      query(collection(db, 'clientReferrals'), where('referrerUid', '==', firebaseUser.uid), limit(100)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ClientReferralRecord, 'id'>) }))
          .sort((a, b) => (b.registeredAtIso || '').localeCompare(a.registeredAtIso || ''));
        setReferrals(list);
        setLoadError(null);
      },
      (err) => setLoadError(err.message || 'Unable to sync your referral count right now.'),
    );
    const unsubRewards = onSnapshot(
      query(collection(db, 'referralRewards'), where('referrerUid', '==', firebaseUser.uid), limit(100)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ReferralRewardRecord, 'id'>) }))
          .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
        setRewards(list);
      },
      () => undefined,
    );
    return () => {
      unsubRef();
      unsubRewards();
    };
  }, [firebaseUser]);

  const referralLink = myCode ? buildReferralLink(myCode.code) : '';
  const whatsappUrl = myCode ? buildWhatsAppShareUrl(myCode.code) : '#';

  const copyText = async (value: string, field: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      onToast('success', field === 'code' ? 'Referral code copied!' : 'Referral link copied!');
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      onToast('error', 'Unable to access clipboard. Please copy manually.');
    }
  };

  const stats = useMemo(() => {
    const emailVerified = referrals.filter((r) => r.emailVerified).length;
    const profileCompleted = referrals.filter((r) => r.profileCompleted).length;
    const pendingReview = referrals.filter(
      (r) =>
        r.adminVerificationStatus === 'pending' &&
        !r.fraudFlag &&
        r.stage !== 'REJECTED',
    ).length;
    const approved = referrals.filter((r) => r.adminVerificationStatus === 'approved').length;
    const rejected = referrals.filter((r) => r.stage === 'REJECTED' || r.fraudFlag).length;
    const qualified = referrals.filter((r) => r.qualificationStatus === 'qualified').length;
    const pendingRewards = rewards
      .filter((rw) => rw.status === 'pending_approval' || rw.status === 'approved')
      .reduce((acc, rw) => acc + Number(rw.walletCreditAmountUsd || 0), 0);
    const totalCredited = rewards
      .filter((rw) => rw.status === 'credited')
      .reduce((acc, rw) => acc + Number(rw.walletCreditAmountUsd || 0), 0);
    return {
      total: referrals.length,
      emailVerified,
      profileCompleted,
      pendingReview,
      approved,
      rejected,
      qualified,
      pendingRewards,
      totalCredited,
    };
  }, [referrals, rewards]);

  if (loading) {
    return (
      <div className="glass-panel rounded-2xl p-10 flex items-center justify-center gap-3 text-sm text-[#94A3B8]">
        <Loader2 className="w-5 h-5 animate-spin text-[#00D98B]" />
        Loading your Refer &amp; Earn dashboard...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
            Client Referral Programme
          </p>
          <h1 className="tp-page-title text-[#F8FAFC] mt-1">Refer &amp; Earn</h1>
          <p className="text-xs text-[#94A3B8] mt-1 max-w-2xl">
            Invite new clients to TASKPAY.COM using your unique referral code. Earn{' '}
            <strong className="text-[#F8FAFC]">
              {settings?.rewardCurrency || 'USD'} {Number(settings?.rewardAmount ?? 1).toFixed(2)}
            </strong>{' '}
            for each referred client who completes verification and approval.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          className="glass-btn inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {loadError && (
        <div className="rounded-2xl p-4 bg-rose-500/12 border border-rose-500/35 text-xs text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            className="glass-btn px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-100 cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {settings && !settings.enabled && (
        <div className="rounded-2xl p-4 bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-3">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
          <span>
            The referral programme is temporarily paused by administration. Existing qualified referrals and credited rewards remain safely preserved.
          </span>
        </div>
      )}

      {/* Personal Referral Code & Link Card */}
      <div className="glass-panel rounded-2xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#00D98B]">
              <Gift className="w-4 h-4" />
              <span>Your Unique Client Referral Code</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-mono text-2xl sm:text-3xl font-bold tracking-widest text-[#F8FAFC]">
                {myCode?.code || '—'}
              </span>
              <button
                type="button"
                disabled={!myCode}
                onClick={() => myCode && void copyText(myCode.code, 'code')}
                className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-[#00D98B] cursor-pointer"
              >
                {copiedField === 'code' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedField === 'code' ? 'Copied' : 'Copy Code'}
              </button>
            </div>
            {settings?.rewardCurrency === 'KES' && (
              <p className="text-[11px] text-[#94A3B8]">
                Reward: KES {Number(settings.rewardAmount).toFixed(2)} (approx USD{' '}
                {(settings.rewardAmount / Math.max(1, settings.usdToKesRate)).toFixed(2)} at rate{' '}
                {settings.usdToKesRate})
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={!referralLink}
              onClick={() => referralLink && void copyText(referralLink, 'link')}
              className="cta-emerald-glow inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              {copiedField === 'link' ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
              {copiedField === 'link' ? 'Link Copied' : 'Copy Referral Link'}
            </button>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="glass-btn inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-[#4ADE80] hover:text-white whitespace-nowrap"
            >
              <MessageCircle className="w-4 h-4" />
              Share via WhatsApp
            </a>
          </div>
        </div>

        <div className="bg-[#050A12]/70 border border-white/[0.08] rounded-xl px-4 py-2.5 flex items-center justify-between gap-3">
          <span className="font-mono text-xs text-[#CBD5E1] truncate">{referralLink}</span>
          <button
            type="button"
            onClick={() => referralLink && void copyText(referralLink, 'link')}
            className="text-xs font-semibold text-[#38BDF8] hover:underline shrink-0 cursor-pointer"
          >
            Copy
          </button>
        </div>
      </div>

      {/* Stage-by-Stage KPI Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="glass-panel rounded-xl p-4">
          <p className="text-[11px] text-[#94A3B8] flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#38BDF8]" /> Registered
          </p>
          <p className="text-2xl font-bold text-[#F8FAFC] tabular-nums mt-1">{stats.total}</p>
          <p className="text-[10px] text-[#64748B] mt-0.5">
            {stats.emailVerified} verified · {stats.profileCompleted} profile done
          </p>
        </div>

        <div className="glass-panel rounded-xl p-4">
          <p className="text-[11px] text-[#94A3B8]">Pending Review</p>
          <p className="text-2xl font-bold text-amber-300 tabular-nums mt-1">{stats.pendingReview}</p>
          <p className="text-[10px] text-[#64748B] mt-0.5">{stats.rejected} rejected / flagged</p>
        </div>

        <div className="glass-panel rounded-xl p-4">
          <p className="text-[11px] text-[#94A3B8]">Qualified / Approved</p>
          <p className="text-2xl font-bold text-[#00D98B] tabular-nums mt-1">{stats.qualified}</p>
          <p className="text-[10px] text-[#64748B] mt-0.5">One reward per client</p>
        </div>

        <div className="glass-panel rounded-xl p-4">
          <p className="text-[11px] text-[#94A3B8] flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-[#00D98B]" /> Credited Rewards
          </p>
          <p className="text-2xl font-bold text-[#00D98B] tabular-nums mt-1">
            ${stats.totalCredited.toFixed(2)}
          </p>
          <p className="text-[10px] text-[#64748B] mt-0.5">
            ${stats.pendingRewards.toFixed(2)} pending payout
          </p>
        </div>
      </div>

      {/* How It Works */}
      <div className="glass-panel rounded-2xl p-5">
        <h2 className="text-sm font-bold text-[#F8FAFC] mb-3">How Referral Qualification Works</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          {[
            ['1. Share Link', 'Invite a new client via your unique referral code or WhatsApp link.'],
            ['2. Register & Verify', 'Referred client registers and verifies their email address.'],
            ['3. Complete Profile', 'Client finishes onboarding and submits required details.'],
            ['4. Activation Check', 'Monthly activation fee is paid (or waived if toggled OFF).'],
            ['5. Approve & Credit', 'Once admin approves, your wallet receives one reward atomically.'],
          ].map(([title, desc]) => (
            <div
              key={title}
              className="rounded-xl bg-[#050A12]/60 border border-white/[0.06] p-3 space-y-1"
            >
              <p className="font-semibold text-[#00D98B]">{title}</p>
              <p className="text-[11px] text-[#94A3B8] leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Records Tables */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('referrals')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              activeSubTab === 'referrals'
                ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30'
                : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
            }`}
          >
            Referral Progress ({referrals.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('rewards')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              activeSubTab === 'rewards'
                ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30'
                : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
            }`}
          >
            Reward History ({rewards.length})
          </button>
        </div>

        {activeSubTab === 'referrals' ? (
          <div className="overflow-x-auto">
            {referrals.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#94A3B8]">
                No referrals yet. Share your link above to invite your first client.
              </div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="px-5 py-3">Ref ID</th>
                    <th className="px-5 py-3">Client</th>
                    <th className="px-5 py-3">Stage</th>
                    <th className="px-5 py-3">Activation</th>
                    <th className="px-5 py-3">Admin Review</th>
                    <th className="px-5 py-3">Registered</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {referrals.map((r) => (
                    <tr key={r.id} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3.5 font-mono text-[#CBD5E1]">{r.referralRef}</td>
                      <td className="px-5 py-3.5">
                        <p className="font-semibold text-[#F8FAFC]">{r.referredName}</p>
                        <p className="text-[10px] text-[#64748B]">{maskEmail(r.referredEmail)}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold rounded border ${
                            STAGE_BADGE[r.stage] || 'bg-white/10 text-[#CBD5E1] border-white/15'
                          }`}
                        >
                          {r.stage.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-[#CBD5E1] capitalize">
                        {r.activationStatus.replace(/_/g, ' ')}
                      </td>
                      <td className="px-5 py-3.5 text-[#CBD5E1] capitalize">
                        {r.adminVerificationStatus}
                      </td>
                      <td className="px-5 py-3.5 text-[#94A3B8]">{fmtDate(r.registeredAtIso)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            {rewards.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#94A3B8]">
                No referral rewards generated yet. Rewards appear here once a referred client qualifies.
              </div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-white/[0.03] text-[#94A3B8] uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="px-5 py-3">Reward Ref</th>
                    <th className="px-5 py-3">Referral</th>
                    <th className="px-5 py-3">Amount</th>
                    <th className="px-5 py-3">Wallet Credit</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {rewards.map((rw) => (
                    <tr key={rw.id} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3.5 font-mono text-[#CBD5E1]">{rw.reference}</td>
                      <td className="px-5 py-3.5 text-[#F8FAFC]">{rw.referralRef}</td>
                      <td className="px-5 py-3.5 font-semibold text-[#F8FAFC] tabular-nums">
                        {rw.rewardCurrency} {Number(rw.rewardAmount).toFixed(2)}
                      </td>
                      <td className="px-5 py-3.5 font-semibold text-[#00D98B] tabular-nums">
                        ${Number(rw.walletCreditAmountUsd).toFixed(2)} USD
                      </td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold rounded border ${
                            rw.status === 'credited'
                              ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30'
                              : rw.status === 'rejected' || rw.status === 'reversed'
                                ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                          }`}
                        >
                          {rw.status.replace(/_/g, ' ').toUpperCase()}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-[#94A3B8]">
                        {fmtDate(rw.creditedAtIso || rw.qualifiedAtIso)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
