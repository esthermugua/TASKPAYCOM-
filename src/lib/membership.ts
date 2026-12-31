import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { makeId } from './format';
import type {
  ClientMembershipRecord,
  MembershipAuditLog,
  MembershipCurrency,
  MembershipExemptionRecord,
  MembershipPaymentRecord,
  MembershipRecordStatus,
  MembershipRenewalRecord,
  MembershipSettings,
} from '../types/membershipReferral';

export const DEFAULT_MEMBERSHIP_SETTINGS: Omit<MembershipSettings, 'updatedAt'> = {
  id: 'default',
  activationRequired: false,
  autoCheckoutEnabled: false,
  coveragePolicy: 'all_approved',
  deactivationPolicy: 'waive_preserve_history',
  monthlyFee: 96,
  currency: 'KES',
  billingInterval: 'calendar_month',
  gracePeriodDays: 3,
  reminderDaysBeforeExpiry: [7, 3, 1],
  paymentGateway: 'paystack',
  autoExpireEnabled: true,
  allowManualExemptions: true,
  updatedBy: 'system_baseline',
  updatedAtIso: new Date().toISOString(),
};

/** Exact UTC calendar-month addition matching backend (never blindly adds 30 days). */
export function addCalendarMonthUtc(fromDate: Date): Date {
  const year = fromDate.getUTCFullYear();
  const month = fromDate.getUTCMonth();
  const day = fromDate.getUTCDate();
  const targetMonthIndex = month + 1;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const targetMonth = targetMonthIndex % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      Math.min(day, lastDay),
      fromDate.getUTCHours(),
      fromDate.getUTCMinutes(),
      fromDate.getUTCSeconds(),
    ),
  );
}

export function currentBillingPeriodKey(date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function isClientCoveredByActivationPolicy(
  settings: MembershipSettings,
  clientRegisteredAtIso?: string,
): boolean {
  if (!settings.activationRequired) return false;
  if (settings.coveragePolicy === 'new_after_enable' && settings.reinstatedAtIso && clientRegisteredAtIso) {
    const regMs = new Date(clientRegisteredAtIso).getTime();
    const enableMs = new Date(settings.reinstatedAtIso).getTime();
    if (!Number.isNaN(regMs) && !Number.isNaN(enableMs) && regMs < enableMs) {
      return false;
    }
  }
  return true;
}

export function computeEffectiveMembershipStatus(
  record: ClientMembershipRecord | null,
  settings: MembershipSettings,
  clientRegisteredAtIso?: string,
): {
  status: MembershipRecordStatus;
  hasAccess: boolean;
  daysRemaining: number | null;
  inGracePeriod: boolean;
} {
  // When Super Admin switches monthly activation OFF, do NOT block expired or unpaid clients
  if (!settings.activationRequired) {
    const stillInPaidCycle =
      record?.membershipStatus === 'ACTIVE' &&
      record?.periodEndIso &&
      new Date(record.periodEndIso).getTime() > Date.now();
    return {
      status: stillInPaidCycle ? 'ACTIVE' : 'EXEMPT_OFF',
      hasAccess: true,
      daysRemaining: stillInPaidCycle && record?.periodEndIso
        ? Math.max(0, Math.ceil((new Date(record.periodEndIso).getTime() - Date.now()) / 86_400_000))
        : null,
      inGracePeriod: false,
    };
  }

  // If coverage policy is "new registrations after enable date", exempt earlier clients
  if (!isClientCoveredByActivationPolicy(settings, clientRegisteredAtIso)) {
    return {
      status: record?.membershipStatus === 'ACTIVE' ? 'ACTIVE' : 'ADMIN_EXEMPT',
      hasAccess: true,
      daysRemaining: record?.periodEndIso
        ? Math.max(0, Math.ceil((new Date(record.periodEndIso).getTime() - Date.now()) / 86_400_000))
        : null,
      inGracePeriod: false,
    };
  }

  if (!record) {
    return { status: 'AWAITING_PAYMENT', hasAccess: false, daysRemaining: null, inGracePeriod: false };
  }

  if (record.membershipStatus === 'ADMIN_EXEMPT') {
    return { status: 'ADMIN_EXEMPT', hasAccess: true, daysRemaining: null, inGracePeriod: false };
  }
  if (record.membershipStatus === 'PAYMENT_PENDING') {
    return { status: 'PAYMENT_PENDING', hasAccess: false, daysRemaining: null, inGracePeriod: false };
  }
  if (!record.periodEndIso) {
    return { status: 'AWAITING_PAYMENT', hasAccess: false, daysRemaining: null, inGracePeriod: false };
  }

  const nowMs = Date.now();
  const endMs = new Date(record.periodEndIso).getTime();
  const graceMs = endMs + Math.max(0, settings.gracePeriodDays || 0) * 86_400_000;
  const daysRemaining = Math.ceil((endMs - nowMs) / 86_400_000);

  if (nowMs <= endMs) {
    const expiringSoon = daysRemaining <= Math.max(...(settings.reminderDaysBeforeExpiry || [7]));
    return {
      status: expiringSoon ? 'EXPIRING_SOON' : 'ACTIVE',
      hasAccess: true,
      daysRemaining: Math.max(0, daysRemaining),
      inGracePeriod: false,
    };
  }
  if (nowMs <= graceMs) {
    return {
      status: 'EXPIRING_SOON',
      hasAccess: true,
      daysRemaining: 0,
      inGracePeriod: true,
    };
  }
  return { status: 'EXPIRED', hasAccess: false, daysRemaining: 0, inGracePeriod: false };
}

export async function loadMembershipSettings(): Promise<MembershipSettings> {
  try {
    const snap = await getDoc(doc(db, 'membershipSettings', 'default'));
    if (snap.exists()) {
      return {
        ...DEFAULT_MEMBERSHIP_SETTINGS,
        ...(snap.data() as Partial<MembershipSettings>),
      };
    }
  } catch {
    // Fallback to baseline defaults if not yet initialized in Firestore
  }
  return { ...DEFAULT_MEMBERSHIP_SETTINGS };
}

export async function saveMembershipSettingsWithAudit(params: {
  actor: { uid: string; email: string };
  previous: MembershipSettings;
  next: Partial<MembershipSettings>;
  action: MembershipAuditLog['action'];
  reason: string;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 4) {
    throw new Error('Provide a clear audit reason (at least 4 characters) before saving.');
  }
  const nowIso = new Date().toISOString();
  const merged: Omit<MembershipSettings, 'updatedAt'> = {
    ...params.previous,
    ...params.next,
    id: 'default',
    billingInterval: 'calendar_month',
    autoCheckoutEnabled: Boolean(
      params.next.autoCheckoutEnabled ?? params.previous.autoCheckoutEnabled ?? false,
    ),
    coveragePolicy:
      params.next.coveragePolicy ?? params.previous.coveragePolicy ?? 'all_approved',
    deactivationPolicy:
      params.next.deactivationPolicy ?? params.previous.deactivationPolicy ?? 'waive_preserve_history',
    monthlyFee: Math.max(0, Number(params.next.monthlyFee ?? params.previous.monthlyFee)),
    gracePeriodDays: Math.max(0, Math.min(60, Number(params.next.gracePeriodDays ?? params.previous.gracePeriodDays))),
    updatedBy: params.actor.email,
    updatedAtIso: nowIso,
  };
  if (merged.activationRequired && !params.previous.activationRequired) {
    merged.reinstatedAtIso = nowIso;
  } else if (!merged.activationRequired && params.previous.activationRequired) {
    merged.disabledAtIso = nowIso;
    merged.autoCheckoutEnabled = false;
  }

  const batch = writeBatch(db);
  batch.set(doc(db, 'membershipSettings', 'default'), {
    ...merged,
    updatedAt: serverTimestamp(),
  });

  const auditId = makeId('maud');
  batch.set(doc(db, 'membershipAuditLogs', auditId), {
    id: auditId,
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: params.action,
    targetId: 'membershipSettings/default',
    previousFee: params.previous.monthlyFee,
    newFee: merged.monthlyFee,
    previousCurrency: params.previous.currency,
    newCurrency: merged.currency,
    previousActivationRequired: params.previous.activationRequired,
    newActivationRequired: merged.activationRequired,
    reason: cleanReason.slice(0, 400),
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  });

  await batch.commit();
}

export async function loadClientMembershipBundle(userId: string): Promise<{
  settings: MembershipSettings;
  membership: ClientMembershipRecord | null;
  payments: MembershipPaymentRecord[];
  renewals: MembershipRenewalRecord[];
}> {
  const [settings, memSnap, paySnap, renSnap] = await Promise.all([
    loadMembershipSettings(),
    getDoc(doc(db, 'clientMemberships', userId)).catch(() => null),
    getDocs(query(collection(db, 'membershipPayments'), where('userId', '==', userId), limit(50))).catch(() => null),
    getDocs(query(collection(db, 'membershipRenewals'), where('userId', '==', userId), limit(50))).catch(() => null),
  ]);
  return {
    settings,
    membership: memSnap && memSnap.exists() ? (memSnap.data() as ClientMembershipRecord) : null,
    payments: paySnap
      ? paySnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<MembershipPaymentRecord, 'id'>) }))
          .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''))
      : [],
    renewals: renSnap
      ? renSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<MembershipRenewalRecord, 'id'>) }))
          .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''))
      : [],
  };
}

async function getBearer(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required.');
  const token = await user.getIdToken();
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
}

export async function initializeActivationPayment(params: {
  userId: string;
  clientName: string;
  clientEmail: string;
  amount: number;
  currency: MembershipCurrency;
  billingPeriodKey?: string;
}): Promise<{ authorizationUrl: string; reference: string; billingPeriodKey: string }> {
  const periodKey = params.billingPeriodKey || currentBillingPeriodKey();
  const ref = `TPACT-${periodKey.replace('-', '')}-${params.userId.slice(0, 6)}-${Date.now().toString(36).toUpperCase()}`;
  const headers = await getBearer();

  const resp = await fetch('/api/membership/initialize-payment', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      amount: params.amount,
      currency: params.currency,
      billingPeriodKey: periodKey,
      reference: ref,
    }),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error || 'Unable to initialize activation payment.');
  }

  const nowIso = new Date().toISOString();
  const payId = `mpay_${data.reference}`.slice(0, 128);
  await setDoc(doc(db, 'membershipPayments', payId), {
    id: payId,
    reference: data.reference,
    userId: params.userId,
    clientName: params.clientName.slice(0, 120),
    clientEmail: params.clientEmail.slice(0, 160),
    billingPeriodKey: data.billingPeriodKey,
    amountExpected: params.amount,
    amountPaid: 0,
    currency: params.currency,
    gateway: 'paystack',
    status: 'pending_verification',
    gatewayStatus: 'initialized',
    receiptHash: '',
    periodStartIso: '',
    periodEndIso: '',
    paidAtIso: '',
    failureReason: '',
    verifiedBy: '',
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(
    doc(db, 'clientMemberships', params.userId),
    {
      id: params.userId,
      userId: params.userId,
      clientName: params.clientName.slice(0, 120),
      clientEmail: params.clientEmail.slice(0, 160),
      membershipStatus: 'PAYMENT_PENDING',
      billingPeriodKey: data.billingPeriodKey,
      feeAmount: params.amount,
      currency: params.currency,
      lastPaymentRef: data.reference,
      lastPaymentId: payId,
      waivedBecauseOff: false,
      exemptReason: '',
      exemptBy: '',
      renewalCount: 0,
      reminderSentDays: [],
      periodStartIso: '',
      periodEndIso: '',
      graceEndsAtIso: '',
      paidAtIso: '',
      updatedAtIso: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  return {
    authorizationUrl: data.authorizationUrl,
    reference: data.reference,
    billingPeriodKey: data.billingPeriodKey,
  };
}

export async function verifyAndActivateMembershipPayment(params: {
  userId: string;
  clientName: string;
  clientEmail: string;
  reference: string;
  expectedAmount: number;
  expectedCurrency: MembershipCurrency;
  billingPeriodKey?: string;
  existingRenewalCount?: number;
}): Promise<{ verified: boolean; status: string; periodEndIso: string; message: string }> {
  const headers = await getBearer();
  const resp = await fetch('/api/membership/verify-payment', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      reference: params.reference,
      expectedAmount: params.expectedAmount,
      expectedCurrency: params.expectedCurrency,
      billingPeriodKey: params.billingPeriodKey,
    }),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error || 'Payment verification request failed.');
  }

  const payId = `mpay_${data.reference}`.slice(0, 128);
  const nowIso = new Date().toISOString();

  if (!data.verified) {
    await updateDoc(doc(db, 'membershipPayments', payId), {
      status: data.status || 'failed',
      gatewayStatus: data.gatewayStatus || 'failed',
      failureReason: !data.currencyMatch
        ? 'Currency mismatch'
        : !data.amountMatch
          ? 'Amount paid is less than required fee'
          : !data.ownerMatch
            ? 'Payment ownership mismatch'
            : `Gateway status: ${data.gatewayStatus}`,
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);
    return {
      verified: false,
      status: data.status,
      periodEndIso: '',
      message: 'Payment could not be verified as complete yet. Your membership has NOT been activated.',
    };
  }

  const graceEnds = new Date(new Date(data.periodEndIso).getTime() + 3 * 86_400_000).toISOString();
  const batch = writeBatch(db);
  batch.set(
    doc(db, 'membershipPayments', payId),
    {
      id: payId,
      reference: data.reference,
      userId: params.userId,
      clientName: params.clientName.slice(0, 120),
      clientEmail: params.clientEmail.slice(0, 160),
      billingPeriodKey: data.billingPeriodKey,
      amountExpected: params.expectedAmount,
      amountPaid: data.amountPaid,
      currency: data.currency,
      gateway: 'paystack',
      status: 'verified',
      gatewayStatus: 'success',
      receiptHash: data.receiptHash,
      periodStartIso: data.periodStartIso,
      periodEndIso: data.periodEndIso,
      paidAtIso: data.paidAtIso,
      failureReason: '',
      verifiedBy: 'paystack_backend_verify',
      createdAtIso: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  const renewalCount = Number(params.existingRenewalCount || 0) + 1;
  batch.set(
    doc(db, 'clientMemberships', params.userId),
    {
      id: params.userId,
      userId: params.userId,
      clientName: params.clientName.slice(0, 120),
      clientEmail: params.clientEmail.slice(0, 160),
      membershipStatus: 'ACTIVE',
      billingPeriodKey: data.billingPeriodKey,
      periodStartIso: data.periodStartIso,
      periodEndIso: data.periodEndIso,
      graceEndsAtIso: graceEnds,
      feeAmount: data.amountPaid,
      currency: data.currency,
      lastPaymentRef: data.reference,
      lastPaymentId: payId,
      paidAtIso: data.paidAtIso,
      waivedBecauseOff: false,
      exemptReason: '',
      exemptBy: '',
      renewalCount,
      reminderSentDays: [],
      updatedAtIso: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  const renId = `mren_${data.reference}`.slice(0, 128);
  batch.set(doc(db, 'membershipRenewals', renId), {
    id: renId,
    userId: params.userId,
    clientName: params.clientName.slice(0, 120),
    billingPeriodKey: data.billingPeriodKey,
    periodStartIso: data.periodStartIso,
    periodEndIso: data.periodEndIso,
    amountPaid: data.amountPaid,
    currency: data.currency,
    paymentReference: data.reference,
    type: renewalCount > 1 ? 'renewal' : 'initial_activation',
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  });

  // Record verified activation payment in the existing financial ledger (walletTransactions)
  const ledgerTxId = `wtx_act_${data.reference}`.slice(0, 128);
  const ledgerCurrency = (['USD', 'NGN', 'KES', 'GHS'].includes(data.currency)
    ? data.currency
    : 'USD') as 'USD' | 'NGN' | 'KES' | 'GHS';
  const amountUsdApprox =
    data.currency === 'USD'
      ? Math.max(0.01, Number(data.amountPaid))
      : data.currency === 'KES'
        ? Math.max(0.01, Number((Number(data.amountPaid) / 130).toFixed(2)))
        : Math.max(0.01, Number(data.amountPaid));
  batch.set(doc(db, 'walletTransactions', ledgerTxId), {
    id: ledgerTxId,
    userId: params.userId,
    type: 'activation',
    direction: 'debit',
    amountUsd: amountUsdApprox,
    currency: ledgerCurrency,
    description: `Monthly account activation (${data.currency} ${data.amountPaid}, period ${data.billingPeriodKey})`.slice(0, 240),
    reference: String(data.reference).slice(0, 100),
    status: 'completed',
    actorEmail: params.clientEmail.slice(0, 160),
    reason: renewalCount > 1 ? 'Monthly activation renewal (Paystack verified)' : 'Initial monthly activation (Paystack verified)',
    idempotencyKey: ledgerTxId.slice(0, 120),
    createdAt: serverTimestamp(),
  });

  // Notify client
  const notifId = makeId('ntf');
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: params.userId,
    targetRole: 'user',
    title: 'Monthly Account Activation Confirmed',
    message: `Your payment of ${data.currency} ${data.amountPaid} (ref ${data.reference}) is verified. Your membership is active until ${data.periodEndIso.slice(0, 10)}.`,
    category: 'finance',
    read: false,
    createdBy: 'membership_system',
    createdAt: serverTimestamp(),
  });

  await batch.commit();
  return {
    verified: true,
    status: 'verified',
    periodEndIso: data.periodEndIso,
    message: `Activation confirmed until ${data.periodEndIso.slice(0, 10)}.`,
  };
}

export async function adminManualActivateOrExempt(params: {
  actor: { uid: string; email: string };
  userId: string;
  clientName: string;
  clientEmail: string;
  mode: 'manual_activate' | 'admin_exempt';
  reason: string;
  feeAmount?: number;
  currency?: MembershipCurrency;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 4) {
    throw new Error('Provide an audit reason (at least 4 characters).');
  }
  const now = new Date();
  const nowIso = now.toISOString();
  const periodEnd = addCalendarMonthUtc(now).toISOString();
  const periodKey = currentBillingPeriodKey(now);

  const batch = writeBatch(db);
  batch.set(
    doc(db, 'clientMemberships', params.userId),
    {
      id: params.userId,
      userId: params.userId,
      clientName: params.clientName.slice(0, 120),
      clientEmail: params.clientEmail.slice(0, 160),
      membershipStatus: params.mode === 'admin_exempt' ? 'ADMIN_EXEMPT' : 'ACTIVE',
      billingPeriodKey: periodKey,
      periodStartIso: nowIso,
      periodEndIso: periodEnd,
      graceEndsAtIso: periodEnd,
      feeAmount: params.feeAmount ?? 0,
      currency: params.currency ?? 'KES',
      lastPaymentRef: `ADMIN-${Date.now().toString(36).toUpperCase()}`,
      lastPaymentId: '',
      paidAtIso: nowIso,
      waivedBecauseOff: false,
      exemptReason: cleanReason.slice(0, 300),
      exemptBy: params.actor.email,
      renewalCount: 1,
      reminderSentDays: [],
      updatedAtIso: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  if (params.mode === 'admin_exempt') {
    const exId = makeId('mex');
    batch.set(doc(db, 'membershipExemptions', exId), {
      id: exId,
      userId: params.userId,
      clientName: params.clientName.slice(0, 120),
      clientEmail: params.clientEmail.slice(0, 160),
      type: 'admin_manual_exemption',
      reason: cleanReason.slice(0, 300),
      validFromIso: nowIso,
      validUntilIso: periodEnd,
      grantedBy: params.actor.email,
      active: true,
      createdAtIso: nowIso,
      createdAt: serverTimestamp(),
    });
  } else {
    const renId = makeId('mren');
    batch.set(doc(db, 'membershipRenewals', renId), {
      id: renId,
      userId: params.userId,
      clientName: params.clientName.slice(0, 120),
      billingPeriodKey: periodKey,
      periodStartIso: nowIso,
      periodEndIso: periodEnd,
      amountPaid: 0,
      currency: params.currency ?? 'KES',
      paymentReference: `MANUAL-${Date.now().toString(36).toUpperCase()}`,
      type: 'manual_activation',
      createdAtIso: nowIso,
      createdAt: serverTimestamp(),
    });
  }

  const audId = makeId('maud');
  batch.set(doc(db, 'membershipAuditLogs', audId), {
    id: audId,
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: params.mode === 'admin_exempt' ? 'CLIENT_EXEMPTION_GRANTED' : 'CLIENT_MANUAL_ACTIVATION',
    targetId: params.userId,
    reason: cleanReason.slice(0, 400),
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  });

  await batch.commit();
}

export async function loadAllMembershipAdminData(): Promise<{
  settings: MembershipSettings;
  memberships: ClientMembershipRecord[];
  payments: MembershipPaymentRecord[];
  renewals: MembershipRenewalRecord[];
  exemptions: MembershipExemptionRecord[];
  auditLogs: MembershipAuditLog[];
}> {
  const [settings, mSnap, pSnap, rSnap, eSnap, aSnap] = await Promise.all([
    loadMembershipSettings(),
    getDocs(query(collection(db, 'clientMemberships'), limit(300))).catch(() => null),
    getDocs(query(collection(db, 'membershipPayments'), limit(300))).catch(() => null),
    getDocs(query(collection(db, 'membershipRenewals'), limit(200))).catch(() => null),
    getDocs(query(collection(db, 'membershipExemptions'), limit(200))).catch(() => null),
    getDocs(query(collection(db, 'membershipAuditLogs'), limit(200))).catch(() => null),
  ]);
  const sortDesc = <T extends { createdAtIso?: string; updatedAtIso?: string }>(arr: T[]) =>
    arr.sort((a, b) => ((b.createdAtIso || b.updatedAtIso || '')).localeCompare(a.createdAtIso || a.updatedAtIso || ''));
  return {
    settings,
    memberships: sortDesc(mSnap ? mSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClientMembershipRecord, 'id'>) })) : []),
    payments: sortDesc(pSnap ? pSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MembershipPaymentRecord, 'id'>) })) : []),
    renewals: sortDesc(rSnap ? rSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MembershipRenewalRecord, 'id'>) })) : []),
    exemptions: sortDesc(eSnap ? eSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MembershipExemptionRecord, 'id'>) })) : []),
    auditLogs: sortDesc(aSnap ? aSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MembershipAuditLog, 'id'>) })) : []),
  };
}
