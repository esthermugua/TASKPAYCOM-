import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import { makeId, makeReference } from './format';
import { loadMembershipSettings } from './membership';
import type { UserProfile } from '../types';
import type {
  ClientReferralRecord,
  ReferralAuditLog,
  ReferralCodeRecord,
  ReferralProgrammeSettings,
  ReferralRewardRecord,
} from '../types/membershipReferral';

export const DEFAULT_REFERRAL_SETTINGS: Omit<ReferralProgrammeSettings, 'updatedAt'> = {
  id: 'default',
  enabled: true,
  rewardAmount: 1,
  rewardCurrency: 'USD',
  usdToKesRate: 130,
  usdToKesRateUpdatedAtIso: new Date().toISOString(),
  creditMethod: 'auto_on_approval',
  requireMonthlyActivation: true,
  requireEmailVerification: true,
  requireProfileCompletion: true,
  requireAdminApproval: true,
  maxReferralsPerClient: 0,
  fraudReviewEnabled: true,
  notificationsEnabled: true,
  updatedBy: 'system_baseline',
  updatedAtIso: new Date().toISOString(),
};

export function normalizeReferralCode(raw?: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 24);
}

export function buildReferralLink(code: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://taskpay.com';
  return `${origin}/register?ref=${encodeURIComponent(code)}`;
}

export function buildWhatsAppShareUrl(code: string): string {
  const link = buildReferralLink(code);
  const msg = `Join me on TASKPAY.COM. Create your account using my referral link: ${link}`;
  return `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

export async function loadReferralSettings(): Promise<ReferralProgrammeSettings> {
  try {
    const snap = await getDoc(doc(db, 'referralProgrammeSettings', 'default'));
    if (snap.exists()) {
      return {
        ...DEFAULT_REFERRAL_SETTINGS,
        ...(snap.data() as Partial<ReferralProgrammeSettings>),
      };
    }
  } catch {
    // Baseline defaults when not yet configured
  }
  return { ...DEFAULT_REFERRAL_SETTINGS };
}

export async function saveReferralSettingsWithAudit(params: {
  actor: { uid: string; email: string };
  previous: ReferralProgrammeSettings;
  next: Partial<ReferralProgrammeSettings>;
  reason: string;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 4) {
    throw new Error('Provide an audit reason (at least 4 characters) before saving.');
  }
  const nowIso = new Date().toISOString();
  const merged = {
    ...params.previous,
    ...params.next,
    id: 'default',
    rewardAmount: Math.max(0, Number(params.next.rewardAmount ?? params.previous.rewardAmount)),
    usdToKesRate: Math.max(1, Number(params.next.usdToKesRate ?? params.previous.usdToKesRate)),
    updatedBy: params.actor.email,
    updatedAtIso: nowIso,
    updatedAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'referralProgrammeSettings', 'default'), merged);
  const audId = makeId('raud');
  batch.set(doc(db, 'referralAuditLogs', audId), {
    id: audId,
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'REFERRAL_SETTINGS_UPDATED',
    targetId: 'referralProgrammeSettings/default',
    previousValue: `enabled=${params.previous.enabled}, reward=${params.previous.rewardCurrency} ${params.previous.rewardAmount}, method=${params.previous.creditMethod}`,
    newValue: `enabled=${merged.enabled}, reward=${merged.rewardCurrency} ${merged.rewardAmount}, method=${merged.creditMethod}`,
    reason: cleanReason.slice(0, 400),
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function validateReferralCode(
  rawCode: string,
  excludeUid?: string,
): Promise<{ valid: boolean; record?: ReferralCodeRecord; error?: string }> {
  const code = normalizeReferralCode(rawCode);
  if (!code) return { valid: false, error: 'Enter a referral code.' };
  if (code.length < 4) return { valid: false, error: 'Referral code format is invalid.' };
  try {
    const snap = await getDoc(doc(db, 'referralCodes', code));
    if (!snap.exists()) {
      return { valid: false, error: `Referral code "${code}" was not found.` };
    }
    const data = snap.data() as ReferralCodeRecord;
    if (!data.active) {
      return { valid: false, error: 'This referral code is no longer active.' };
    }
    if (excludeUid && data.ownerUid === excludeUid) {
      return { valid: false, error: 'Self-referrals are not permitted.' };
    }
    return { valid: true, record: data };
  } catch {
    return { valid: false, error: 'Unable to validate referral code right now.' };
  }
}

/** Ensures every eligible client automatically gets ONE unique referral code. */
export async function ensureClientReferralCode(
  userId: string,
  displayName: string,
): Promise<ReferralCodeRecord> {
  const existingSnap = await getDocs(
    query(collection(db, 'referralCodes'), where('ownerUid', '==', userId), limit(1)),
  ).catch(() => null);
  if (existingSnap && !existingSnap.empty) {
    return existingSnap.docs[0].data() as ReferralCodeRecord;
  }

  // Generate deterministic-prefix secure random code (e.g. TP-AB3K9Q)
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < bytes.length; i += 1) {
    suffix += chars[bytes[i] % chars.length];
  }
  const code = `TP-${suffix}`;
  const nowIso = new Date().toISOString();
  const record: Omit<ReferralCodeRecord, 'createdAt' | 'updatedAt'> = {
    id: code,
    code,
    ownerUid: userId,
    ownerName: (displayName || 'TASKPAY Client').slice(0, 100),
    active: true,
    totalClicks: 0,
    createdAtIso: nowIso,
  };
  await setDoc(doc(db, 'referralCodes', code), {
    ...record,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return record;
}

/**
 * Records referral attribution ONCE during registration/first verified login.
 * Document ID == referredUid -> strictly ONE referral owner per referred client.
 */
export async function recordReferralAttributionOnce(params: {
  referredUid: string;
  referredName: string;
  referredEmail: string;
  rawCode: string;
}): Promise<{ recorded: boolean; error?: string }> {
  const code = normalizeReferralCode(params.rawCode);
  if (!code) return { recorded: false };

  const validation = await validateReferralCode(code, params.referredUid);
  if (!validation.valid || !validation.record) {
    return { recorded: false, error: validation.error };
  }

  const refDocRef = doc(db, 'clientReferrals', params.referredUid);
  const alreadySnap = await getDoc(refDocRef).catch(() => null);
  if (alreadySnap && alreadySnap.exists()) {
    // Strictly immutable attribution — never overwrite referral owner
    return { recorded: false };
  }

  const [progSettings, memSettings] = await Promise.all([
    loadReferralSettings(),
    loadMembershipSettings(),
  ]);
  const nowIso = new Date().toISOString();
  const referralRef = `TP-REF-${new Date().getUTCFullYear()}-${params.referredUid.slice(0, 6).toUpperCase()}`;

  await setDoc(refDocRef, {
    id: params.referredUid,
    referralRef,
    referralCode: code,
    referrerUid: validation.record.ownerUid,
    referrerName: validation.record.ownerName,
    referredUid: params.referredUid,
    referredName: params.referredName.slice(0, 120),
    referredEmail: params.referredEmail.slice(0, 160),
    stage: 'EMAIL_VERIFIED',
    emailVerified: true,
    profileCompleted: false,
    activationStatus: memSettings.activationRequired ? 'required_pending' : 'waived_off',
    adminVerificationStatus: 'pending',
    qualificationStatus: 'pending',
    rewardAmount: progSettings.rewardAmount,
    rewardCurrency: progSettings.rewardCurrency,
    rewardStatus: 'not_eligible',
    fraudFlag: false,
    fraudReason: '',
    rejectionReason: '',
    registeredAtIso: nowIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(db, 'referralQualificationRecords', makeId('rqr')), {
    id: makeId('rqr'),
    referralId: params.referredUid,
    referralRef,
    stage: 'EMAIL_VERIFIED',
    detail: `Referral attributed from ${code} (${validation.record.ownerName}).`,
    actorEmail: params.referredEmail,
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  }).catch(() => undefined);

  // Notify referrer (privacy-safe: first name / masked reference only)
  const firstName = (params.referredName || 'A new client').split(' ')[0];
  await setDoc(doc(db, 'notifications', makeId('ntf')), {
    id: makeId('ntf'),
    userId: validation.record.ownerUid,
    targetRole: 'user',
    title: 'New Referral Registered',
    message: `${firstName} registered using your referral code (${code}). You will earn ${progSettings.rewardCurrency} ${progSettings.rewardAmount.toFixed(2)} once all verification and approval stages complete.`,
    category: 'system',
    read: false,
    createdBy: 'referral_system',
    createdAt: serverTimestamp(),
  }).catch(() => undefined);

  return { recorded: true };
}

export async function advanceReferralProfileCompleted(referredUid: string): Promise<void> {
  const refDocRef = doc(db, 'clientReferrals', referredUid);
  const snap = await getDoc(refDocRef).catch(() => null);
  if (!snap || !snap.exists()) return;
  const memSettings = await loadMembershipSettings();
  const activationOk = !memSettings.activationRequired;
  await updateDoc(refDocRef, {
    profileCompleted: true,
    activationStatus: activationOk ? 'waived_off' : snap.data().activationStatus || 'required_pending',
    stage: activationOk ? 'AWAITING_ADMIN_REVIEW' : 'ACTIVATION_PENDING',
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);
}

export async function advanceReferralActivationSatisfied(referredUid: string): Promise<void> {
  const refDocRef = doc(db, 'clientReferrals', referredUid);
  const snap = await getDoc(refDocRef).catch(() => null);
  if (!snap || !snap.exists()) return;
  const data = snap.data() as ClientReferralRecord;
  await updateDoc(refDocRef, {
    activationStatus: 'paid',
    activationVerifiedAtIso: new Date().toISOString(),
    stage: data.profileCompleted ? 'AWAITING_ADMIN_REVIEW' : 'ACTIVATION_SATISFIED',
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);
}

/**
 * Atomic, strictly idempotent Referral Qualification + Reward Generation (and optional Auto-Credit).
 * Guarantees ONE referral = ONE reward via deterministic doc IDs `ref_rwd_${referredUid}` & `ref_comm_${referredUid}`.
 */
export async function qualifyAndRewardReferralAtomic(params: {
  actor: { uid: string; email: string };
  referredUid: string;
  forceCredit?: boolean;
}): Promise<{ qualified: boolean; credited: boolean; alreadyCredited?: boolean; reason?: string }> {
  const [progSettings, memSettings] = await Promise.all([
    loadReferralSettings(),
    loadMembershipSettings(),
  ]);

  const refDocRef = doc(db, 'clientReferrals', params.referredUid);
  const rewardId = `ref_rwd_${params.referredUid}`.slice(0, 128);
  const rewardRef = doc(db, 'referralRewards', rewardId);
  const txId = `ref_comm_${params.referredUid}`.slice(0, 128);
  const txRef = doc(db, 'walletTransactions', txId);

  return runTransaction(db, async (tx) => {
    const rSnap = await tx.get(refDocRef);
    if (!rSnap.exists()) {
      return { qualified: false, credited: false, reason: 'No referral record for this client.' };
    }
    const refData = rSnap.data() as ClientReferralRecord;
    if (refData.fraudFlag) {
      return { qualified: false, credited: false, reason: 'Referral is flagged for fraud review.' };
    }
    if (refData.referrerUid === refData.referredUid) {
      return { qualified: false, credited: false, reason: 'Self-referrals are prohibited.' };
    }

    const [existingReward, existingTx, referrerSnap] = await Promise.all([
      tx.get(rewardRef),
      tx.get(txRef),
      tx.get(doc(db, 'users', refData.referrerUid)),
    ]);

    if (existingTx.exists() || refData.rewardStatus === 'credited') {
      return { qualified: true, credited: true, alreadyCredited: true };
    }
    if (!referrerSnap.exists()) {
      return { qualified: false, credited: false, reason: 'Referring client account not found.' };
    }

    // Enforce all mandatory eligibility conditions
    const emailOk = !progSettings.requireEmailVerification || refData.emailVerified;
    const profileOk = !progSettings.requireProfileCompletion || refData.profileCompleted;
    const activationOk =
      !progSettings.requireMonthlyActivation ||
      !memSettings.activationRequired ||
      ['paid', 'waived_off', 'exempt'].includes(refData.activationStatus);

    if (!emailOk || !profileOk || !activationOk) {
      return {
        qualified: false,
        credited: false,
        reason: `Pending conditions: ${!emailOk ? 'email ' : ''}${!profileOk ? 'profile ' : ''}${!activationOk ? 'monthly activation' : ''}`.trim(),
      };
    }

    const nowIso = new Date().toISOString();
    const rewardAmount = Number(refData.rewardAmount || progSettings.rewardAmount || 1);
    const rewardCurrency = refData.rewardCurrency || progSettings.rewardCurrency || 'USD';
    const walletCreditAmountUsd =
      rewardCurrency === 'USD'
        ? rewardAmount
        : Number((rewardAmount / Math.max(1, progSettings.usdToKesRate)).toFixed(2));

    const shouldAutoCredit =
      Boolean(params.forceCredit) || progSettings.creditMethod === 'auto_on_approval';

    if (!existingReward.exists()) {
      tx.set(rewardRef, {
        id: rewardId,
        reference: makeReference('RWD'),
        referralId: refData.id,
        referralRef: refData.referralRef,
        referralCode: refData.referralCode,
        referrerUid: refData.referrerUid,
        referrerName: refData.referrerName,
        referredUid: refData.referredUid,
        referredName: refData.referredName,
        rewardAmount,
        rewardCurrency,
        walletCreditAmountUsd,
        ...(rewardCurrency === 'KES' ? { usdToKesRateUsed: progSettings.usdToKesRate, conversionDateIso: nowIso } : {}),
        status: shouldAutoCredit ? 'credited' : 'pending_approval',
        creditMethod: progSettings.creditMethod,
        ...(shouldAutoCredit ? { walletTxId: txId, approvedAtIso: nowIso, creditedAtIso: nowIso } : {}),
        qualifiedAtIso: nowIso,
        processedBy: params.actor.email,
        createdAtIso: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (shouldAutoCredit) {
      tx.update(rewardRef, {
        status: 'credited',
        walletTxId: txId,
        approvedAtIso: nowIso,
        creditedAtIso: nowIso,
        processedBy: params.actor.email,
        updatedAt: serverTimestamp(),
      });
    }

    if (shouldAutoCredit) {
      const referrerUser = referrerSnap.data() as UserProfile;
      const prevBal = Number(referrerUser.walletBalance || 0);
      const nextBal = Number((prevBal + walletCreditAmountUsd).toFixed(2));
      const nextEarned = Number((Number(referrerUser.totalEarned || 0) + walletCreditAmountUsd).toFixed(2));

      tx.update(doc(db, 'users', refData.referrerUid), {
        walletBalance: nextBal,
        totalEarned: nextEarned,
        updatedAt: serverTimestamp(),
      });

      tx.set(txRef, {
        id: txId,
        userId: refData.referrerUid,
        type: 'referral',
        direction: 'credit',
        amountUsd: walletCreditAmountUsd,
        currency: 'USD',
        description: `Referral reward (${rewardCurrency} ${rewardAmount.toFixed(2)}) for ${refData.referralRef} (${refData.referralCode})`.slice(0, 240),
        reference: makeReference('REF'),
        status: 'completed',
        actorEmail: params.actor.email,
        reason: 'Qualified referral approved',
        idempotencyKey: txId,
        createdAt: serverTimestamp(),
      });

      // Notify referrer of credited reward
      const nId = makeId('ntf');
      tx.set(doc(db, 'notifications', nId), {
        id: nId,
        userId: refData.referrerUid,
        targetRole: 'user',
        title: `Referral Reward Credited (${rewardCurrency} ${rewardAmount.toFixed(2)})`,
        message: `Your referral ${refData.referralRef} passed all checks and ${rewardCurrency} ${rewardAmount.toFixed(2)} has been credited to your wallet.`,
        category: 'finance',
        read: false,
        createdBy: params.actor.email,
        createdAt: serverTimestamp(),
      });
    }

    tx.update(refDocRef, {
      adminVerificationStatus: 'approved',
      adminVerifiedBy: params.actor.email,
      adminVerifiedAtIso: nowIso,
      qualificationStatus: 'qualified',
      qualifiedAtIso: nowIso,
      stage: shouldAutoCredit ? 'REWARD_CREDITED' : 'REWARD_PENDING',
      rewardStatus: shouldAutoCredit ? 'credited' : 'pending_approval',
      rewardId,
      ...(shouldAutoCredit ? { rewardTxId: txId } : {}),
      updatedAt: serverTimestamp(),
    });

    const audId = makeId('raud');
    tx.set(doc(db, 'referralAuditLogs', audId), {
      id: audId,
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      action: shouldAutoCredit ? 'REFERRAL_QUALIFIED_AND_CREDITED' : 'REFERRAL_QUALIFIED_PENDING_PAYOUT',
      targetId: refData.id,
      referralRef: refData.referralRef,
      newValue: shouldAutoCredit ? 'REWARD_CREDITED' : 'REWARD_PENDING',
      reason: `Reward ${rewardCurrency} ${rewardAmount.toFixed(2)} processed atomically.`,
      createdAtIso: nowIso,
      createdAt: serverTimestamp(),
    });

    return { qualified: true, credited: shouldAutoCredit };
  });
}

export async function rejectOrFlagReferralAtomic(params: {
  actor: { uid: string; email: string };
  referredUid: string;
  mode: 'reject' | 'flag_fraud';
  reason: string;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 4) throw new Error('Provide a clear reason (at least 4 characters).');
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.update(doc(db, 'clientReferrals', params.referredUid), {
    ...(params.mode === 'flag_fraud'
      ? { fraudFlag: true, fraudReason: cleanReason.slice(0, 400), stage: 'FLAGGED' }
      : {
          adminVerificationStatus: 'rejected',
          qualificationStatus: 'disqualified',
          rejectionReason: cleanReason.slice(0, 400),
          stage: 'REJECTED',
        }),
    updatedAt: serverTimestamp(),
  });
  const audId = makeId('raud');
  batch.set(doc(db, 'referralAuditLogs', audId), {
    id: audId,
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: params.mode === 'flag_fraud' ? 'REFERRAL_FRAUD_FLAGGED' : 'REFERRAL_REJECTED',
    targetId: params.referredUid,
    reason: cleanReason.slice(0, 400),
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function loadClientReferAndEarnBundle(userId: string, displayName: string): Promise<{
  settings: ReferralProgrammeSettings;
  myCode: ReferralCodeRecord;
  referrals: ClientReferralRecord[];
  rewards: ReferralRewardRecord[];
}> {
  const [settings, myCode, rSnap, rwSnap] = await Promise.all([
    loadReferralSettings(),
    ensureClientReferralCode(userId, displayName),
    getDocs(query(collection(db, 'clientReferrals'), where('referrerUid', '==', userId), limit(100))).catch(() => null),
    getDocs(query(collection(db, 'referralRewards'), where('referrerUid', '==', userId), limit(100))).catch(() => null),
  ]);
  return {
    settings,
    myCode,
    referrals: rSnap
      ? rSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ClientReferralRecord, 'id'>) }))
          .sort((a, b) => (b.registeredAtIso || '').localeCompare(a.registeredAtIso || ''))
      : [],
    rewards: rwSnap
      ? rwSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ReferralRewardRecord, 'id'>) }))
          .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''))
      : [],
  };
}

export async function loadAllReferralAdminData(): Promise<{
  settings: ReferralProgrammeSettings;
  codes: ReferralCodeRecord[];
  referrals: ClientReferralRecord[];
  rewards: ReferralRewardRecord[];
  auditLogs: ReferralAuditLog[];
}> {
  const [settings, cSnap, rSnap, rwSnap, aSnap] = await Promise.all([
    loadReferralSettings(),
    getDocs(query(collection(db, 'referralCodes'), limit(300))).catch(() => null),
    getDocs(query(collection(db, 'clientReferrals'), limit(300))).catch(() => null),
    getDocs(query(collection(db, 'referralRewards'), limit(300))).catch(() => null),
    getDocs(query(collection(db, 'referralAuditLogs'), limit(200))).catch(() => null),
  ]);
  const sortDesc = <T extends { createdAtIso?: string; registeredAtIso?: string }>(arr: T[]) =>
    arr.sort((a, b) => (b.createdAtIso || b.registeredAtIso || '').localeCompare(a.createdAtIso || a.registeredAtIso || ''));
  return {
    settings,
    codes: cSnap ? cSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReferralCodeRecord, 'id'>) })) : [],
    referrals: sortDesc(rSnap ? rSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClientReferralRecord, 'id'>) })) : []),
    rewards: sortDesc(rwSnap ? rwSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReferralRewardRecord, 'id'>) })) : []),
    auditLogs: sortDesc(aSnap ? aSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReferralAuditLog, 'id'>) })) : []),
  };
}
