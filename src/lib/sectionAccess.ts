import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import { attachAuditLog } from './audit';
import type {
  ClientSectionAccess,
  SectionAccessConfig,
  SectionAccessMode,
  SectionAccessPayment,
  SectionAccessPaymentStatus,
  UserProfile,
} from '../types';

export const SECTION_ACCESS_MODES: { value: SectionAccessMode; label: string; description: string }[] = [
  { value: 'free', label: 'Free Access', description: 'Every eligible client can access without payment.' },
  { value: 'paid', label: 'Paid Access', description: 'Clients must complete the configured payment before access unlocks.' },
  { value: 'restricted', label: 'Restricted Access', description: 'Temporarily unavailable to clients.' },
  { value: 'account_based', label: 'Account-Based Access', description: 'Granted to individually approved clients or account groups.' },
];

export const ACCOUNT_GROUP_OPTIONS = [
  { id: 'individual', label: 'Individual Clients' },
  { id: 'business', label: 'Business Clients' },
  { id: 'verified', label: 'Email-Verified Clients' },
  { id: 'growth', label: 'Legacy Growth Group' },
  { id: 'pro', label: 'Legacy Pro Group' },
] as const;

export const DEFAULT_PLATFORM_SECTIONS: Omit<SectionAccessConfig, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'digital_services',
    name: 'Digital Services',
    description: 'Browse and access managed digital services available to verified clients.',
    clientTabKey: 'dashboard',
    accessMode: 'free',
    amount: 0,
    promotionalAmount: null,
    promotionalLabel: '',
    currency: 'KES',
    paymentType: 'one_time',
    billingPeriod: 'none',
    paymentReferencePrefix: 'TP-DIG',
    paymentGateway: 'paystack',
    accessDurationDays: 0,
    renewalRequired: false,
    gracePeriodDays: 0,
    autoExpire: false,
    manualApprovalRequired: false,
    allowedClientUids: [],
    allowedAccountGroups: [],
    restrictedMessage: '',
    updatedBy: 'system_baseline',
  },
  {
    id: 'service_requests',
    name: 'Service Requests',
    description: 'Submit task requests, review deliverables, and track order progress.',
    clientTabKey: 'history',
    accessMode: 'free',
    amount: 0,
    promotionalAmount: null,
    promotionalLabel: '',
    currency: 'KES',
    paymentType: 'one_time',
    billingPeriod: 'none',
    paymentReferencePrefix: 'TP-REQ',
    paymentGateway: 'paystack',
    accessDurationDays: 0,
    renewalRequired: false,
    gracePeriodDays: 0,
    autoExpire: false,
    manualApprovalRequired: false,
    allowedClientUids: [],
    allowedAccountGroups: [],
    restrictedMessage: '',
    updatedBy: 'system_baseline',
  },
  {
    id: 'video_campaigns',
    name: 'Video Campaigns',
    description: 'Access authorized educational, informational, and approved video campaigns.',
    clientTabKey: 'videos',
    accessMode: 'free',
    amount: 0,
    promotionalAmount: null,
    promotionalLabel: '',
    currency: 'KES',
    paymentType: 'one_time',
    billingPeriod: 'none',
    paymentReferencePrefix: 'TP-VID',
    paymentGateway: 'paystack',
    accessDurationDays: 30,
    renewalRequired: false,
    gracePeriodDays: 3,
    autoExpire: true,
    manualApprovalRequired: false,
    allowedClientUids: [],
    allowedAccountGroups: [],
    restrictedMessage: '',
    updatedBy: 'system_baseline',
  },
  {
    id: 'premium_features',
    name: 'Premium Features',
    description: 'Optional enhanced workspace capabilities configured by platform administration.',
    clientTabKey: 'subscriptions',
    accessMode: 'free',
    amount: 0,
    promotionalAmount: null,
    promotionalLabel: '',
    currency: 'KES',
    paymentType: 'recurring',
    billingPeriod: 'monthly',
    paymentReferencePrefix: 'TP-PRM',
    paymentGateway: 'paystack',
    accessDurationDays: 30,
    renewalRequired: true,
    gracePeriodDays: 3,
    autoExpire: true,
    manualApprovalRequired: false,
    allowedClientUids: [],
    allowedAccountGroups: [],
    restrictedMessage: '',
    updatedBy: 'system_baseline',
  },
  {
    id: 'advanced_account_features',
    name: 'Advanced Account Features',
    description: 'Extended wallet tools, priority request handling, and expanded account controls.',
    clientTabKey: 'wallet',
    accessMode: 'free',
    amount: 0,
    promotionalAmount: null,
    promotionalLabel: '',
    currency: 'KES',
    paymentType: 'one_time',
    billingPeriod: 'none',
    paymentReferencePrefix: 'TP-ADV',
    paymentGateway: 'paystack',
    accessDurationDays: 0,
    renewalRequired: false,
    gracePeriodDays: 0,
    autoExpire: false,
    manualApprovalRequired: false,
    allowedClientUids: [],
    allowedAccountGroups: [],
    restrictedMessage: '',
    updatedBy: 'system_baseline',
  },
  {
    id: 'additional_services',
    name: 'Additional Services',
    description: 'Specialized add-on client services enabled selectively by platform administration.',
    clientTabKey: 'deposits',
    accessMode: 'free',
    amount: 0,
    promotionalAmount: null,
    promotionalLabel: '',
    currency: 'KES',
    paymentType: 'one_time',
    billingPeriod: 'none',
    paymentReferencePrefix: 'TP-ADD',
    paymentGateway: 'paystack',
    accessDurationDays: 0,
    renewalRequired: false,
    gracePeriodDays: 0,
    autoExpire: false,
    manualApprovalRequired: false,
    allowedClientUids: [],
    allowedAccountGroups: [],
    restrictedMessage: '',
    updatedBy: 'system_baseline',
  },
];

export function buildClientAccessDocId(userId: string, sectionId: string): string {
  return `${userId.replace(/[^a-zA-Z0-9_-]/g, '_')}__${sectionId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

export function getEffectiveSectionAmount(config: SectionAccessConfig): number {
  if (
    typeof config.promotionalAmount === 'number' &&
    config.promotionalAmount >= 0 &&
    config.promotionalAmount < config.amount
  ) {
    return config.promotionalAmount;
  }
  return Math.max(0, Number(config.amount) || 0);
}

export function formatSectionAmount(amount: number, currency: string): string {
  const safe = Number(amount) || 0;
  return `${currency.toUpperCase()} ${safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatAccessDuration(config: SectionAccessConfig): string {
  if (config.paymentType === 'recurring' && config.billingPeriod !== 'none') {
    if (config.billingPeriod === 'monthly') return 'Monthly recurring access';
    if (config.billingPeriod === 'quarterly') return 'Quarterly recurring access';
    if (config.billingPeriod === 'annual') return 'Annual recurring access';
  }
  if (!config.autoExpire || config.accessDurationDays <= 0) {
    return 'Ongoing access until revoked';
  }
  return `${config.accessDurationDays} day${config.accessDurationDays === 1 ? '' : 's'}`;
}

export interface AccessEvaluationResult {
  allowed: boolean;
  reason: 'free' | 'granted' | 'account_group' | 'payment_required' | 'restricted' | 'account_restricted' | 'pending_approval' | 'expired' | 'revoked';
  inGracePeriod: boolean;
  expiresAt: string;
}

export function evaluateClientSectionAccess(params: {
  config: SectionAccessConfig | null | undefined;
  accessRecord: ClientSectionAccess | null | undefined;
  profile: UserProfile | null | undefined;
}): AccessEvaluationResult {
  const { config, accessRecord, profile } = params;

  // If administrator hasn't configured restrictions for a section, default to Free Access
  if (!config || config.accessMode === 'free') {
    return { allowed: true, reason: 'free', inGracePeriod: false, expiresAt: '' };
  }

  if (config.accessMode === 'restricted') {
    return { allowed: false, reason: 'restricted', inGracePeriod: false, expiresAt: '' };
  }

  // Check explicit individual grant/access record first
  if (accessRecord) {
    if (accessRecord.status === 'revoked') {
      return { allowed: false, reason: 'revoked', inGracePeriod: false, expiresAt: accessRecord.expiresAt || '' };
    }
    if (accessRecord.status === 'pending_approval' || accessRecord.approvalStatus === 'pending') {
      return { allowed: false, reason: 'pending_approval', inGracePeriod: false, expiresAt: '' };
    }
    if (accessRecord.status === 'active' && accessRecord.approvalStatus === 'approved') {
      if (accessRecord.expiresAt && config.autoExpire) {
        const expMs = Date.parse(accessRecord.expiresAt);
        const now = Date.now();
        if (Number.isFinite(expMs) && expMs < now) {
          const graceMs = Math.max(0, Number(config.gracePeriodDays) || 0) * 86400000;
          if (graceMs > 0 && now <= expMs + graceMs) {
            return { allowed: true, reason: 'granted', inGracePeriod: true, expiresAt: accessRecord.expiresAt };
          }
          return { allowed: false, reason: 'expired', inGracePeriod: false, expiresAt: accessRecord.expiresAt };
        }
      }
      return { allowed: true, reason: 'granted', inGracePeriod: false, expiresAt: accessRecord.expiresAt || '' };
    }
    if (accessRecord.status === 'expired') {
      return { allowed: false, reason: 'expired', inGracePeriod: false, expiresAt: accessRecord.expiresAt || '' };
    }
  }

  if (config.accessMode === 'account_based') {
    const uid = profile?.uid || '';
    if (uid && config.allowedClientUids?.includes(uid)) {
      return { allowed: true, reason: 'account_group', inGracePeriod: false, expiresAt: '' };
    }
    const groups = config.allowedAccountGroups || [];
    if (profile) {
      if (groups.includes('verified') && profile.emailVerified) {
        return { allowed: true, reason: 'account_group', inGracePeriod: false, expiresAt: '' };
      }
      if (profile.accountType && groups.includes(profile.accountType)) {
        return { allowed: true, reason: 'account_group', inGracePeriod: false, expiresAt: '' };
      }
      if (profile.tier && groups.includes(profile.tier)) {
        return { allowed: true, reason: 'account_group', inGracePeriod: false, expiresAt: '' };
      }
    }
    return { allowed: false, reason: 'account_restricted', inGracePeriod: false, expiresAt: '' };
  }

  // Paid Access mode with no active approved access record
  const effectiveAmount = getEffectiveSectionAmount(config);
  if (effectiveAmount <= 0) {
    // Admin disabled payment requirement temporarily by setting amount to 0
    return { allowed: true, reason: 'free', inGracePeriod: false, expiresAt: '' };
  }
  return { allowed: false, reason: 'payment_required', inGracePeriod: false, expiresAt: '' };
}

export async function loadSectionConfigs(): Promise<SectionAccessConfig[]> {
  try {
    const snap = await getDocs(query(collection(db, 'sectionAccessConfigs'), limit(100)));
    return snap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Omit<SectionAccessConfig, 'id'>) })
    );
  } catch {
    return [];
  }
}

export async function loadClientAccessRecords(userId: string): Promise<ClientSectionAccess[]> {
  if (!userId) return [];
  try {
    const snap = await getDocs(
      query(collection(db, 'clientSectionAccess'), where('userId', '==', userId), limit(100))
    );
    return snap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Omit<ClientSectionAccess, 'id'>) })
    );
  } catch {
    return [];
  }
}

export async function loadClientSectionPayments(userId: string): Promise<SectionAccessPayment[]> {
  if (!userId) return [];
  try {
    const snap = await getDocs(
      query(collection(db, 'sectionAccessPayments'), where('userId', '==', userId), limit(100))
    );
    return snap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Omit<SectionAccessPayment, 'id'>) })
    );
  } catch {
    return [];
  }
}

export async function syncDefaultSectionsWithAudit(params: {
  actor: { uid: string; email: string };
  existingIds: Set<string>;
}): Promise<number> {
  const toCreate = DEFAULT_PLATFORM_SECTIONS.filter((s) => !params.existingIds.has(s.id));
  if (toCreate.length === 0) return 0;
  const batch = writeBatch(db);
  for (const s of toCreate) {
    batch.set(doc(db, 'sectionAccessConfigs', s.id), {
      ...s,
      updatedBy: params.actor.email.slice(0, 160),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'SECTION_ACCESS_SYNCED',
    targetType: 'sectionAccessConfigs',
    targetId: 'defaults',
    summary: `Initialized ${toCreate.length} default client-facing sections as Free Access.`,
  });
  await batch.commit();
  return toCreate.length;
}

export async function saveSectionConfigWithAudit(params: {
  actor: { uid: string; email: string };
  config: Omit<SectionAccessConfig, 'createdAt' | 'updatedAt'>;
  isNew: boolean;
  reason: string;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 3) {
    throw new Error('Provide a brief audit reason before saving access settings.');
  }

  let previousConfigSnapshot = params.config.previousConfigSnapshot || '';
  if (!params.isNew) {
    const prevSnap = await getDoc(doc(db, 'sectionAccessConfigs', params.config.id));
    if (prevSnap.exists()) {
      const prevData = prevSnap.data();
      previousConfigSnapshot = JSON.stringify({
        name: prevData.name,
        description: prevData.description,
        accessMode: prevData.accessMode,
        amount: prevData.amount,
        promotionalAmount: prevData.promotionalAmount ?? null,
        promotionalLabel: prevData.promotionalLabel || '',
        currency: prevData.currency,
        paymentType: prevData.paymentType,
        billingPeriod: prevData.billingPeriod,
        paymentReferencePrefix: prevData.paymentReferencePrefix,
        paymentGateway: prevData.paymentGateway,
        accessDurationDays: prevData.accessDurationDays,
        renewalRequired: prevData.renewalRequired,
        gracePeriodDays: prevData.gracePeriodDays,
        autoExpire: prevData.autoExpire,
        manualApprovalRequired: prevData.manualApprovalRequired,
        allowedClientUids: prevData.allowedClientUids || [],
        allowedAccountGroups: prevData.allowedAccountGroups || [],
        restrictedMessage: prevData.restrictedMessage || '',
      }).slice(0, 2000);
    }
  }

  const batch = writeBatch(db);
  const ref = doc(db, 'sectionAccessConfigs', params.config.id);
  const payload = {
    ...params.config,
    amount: Math.max(0, Number(params.config.amount) || 0),
    promotionalAmount:
      params.config.promotionalAmount !== null &&
      params.config.promotionalAmount !== undefined &&
      String(params.config.promotionalAmount) !== ''
        ? Math.max(0, Number(params.config.promotionalAmount))
        : null,
    accessDurationDays: Math.max(0, Math.round(Number(params.config.accessDurationDays) || 0)),
    gracePeriodDays: Math.max(0, Math.round(Number(params.config.gracePeriodDays) || 0)),
    previousConfigSnapshot,
    updatedBy: params.actor.email.slice(0, 160),
    updatedAt: serverTimestamp(),
    ...(params.isNew ? { createdAt: serverTimestamp() } : {}),
  };
  batch.set(ref, payload, { merge: true });
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: params.isNew ? 'SECTION_CONFIG_CREATED' : 'SECTION_CONFIG_UPDATED',
    targetType: 'sectionAccessConfigs',
    targetId: params.config.id,
    summary: `${params.isNew ? 'Created' : 'Updated'} section "${params.config.name}" mode=${params.config.accessMode} amount=${params.config.currency} ${payload.amount}.`,
    reason: cleanReason.slice(0, 400),
  });
  await batch.commit();
}

export async function restorePreviousSectionConfigWithAudit(params: {
  actor: { uid: string; email: string };
  config: SectionAccessConfig;
  reason: string;
}): Promise<void> {
  if (!params.config.previousConfigSnapshot) {
    throw new Error('No previous configuration snapshot available for this section.');
  }
  const parsed = JSON.parse(params.config.previousConfigSnapshot) as Partial<SectionAccessConfig>;
  await saveSectionConfigWithAudit({
    actor: params.actor,
    isNew: false,
    reason: params.reason || 'Restored previous section configuration',
    config: {
      ...params.config,
      ...parsed,
      id: params.config.id,
      previousConfigSnapshot: '',
    },
  });
}

export async function grantClientAccessWithAudit(params: {
  actor: { uid: string; email: string };
  userId: string;
  clientName: string;
  clientEmail: string;
  section: SectionAccessConfig;
  durationDays: number;
  source: ClientSectionAccess['source'];
  paymentReference?: string;
  amountPaid?: number;
  currency?: string;
  reason: string;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 3) {
    throw new Error('Provide a recorded reason for granting access.');
  }
  const nowIso = new Date().toISOString();
  const expiresAt =
    params.durationDays > 0
      ? new Date(Date.now() + params.durationDays * 86400000).toISOString()
      : '';
  const docId = buildClientAccessDocId(params.userId, params.section.id);
  const existingSnap = await getDoc(doc(db, 'clientSectionAccess', docId));
  const prevHistory = existingSnap.exists()
    ? ((existingSnap.data().transactionHistory as ClientSectionAccess['transactionHistory']) || [])
    : [];

  const historyEntry = {
    reference: params.paymentReference || `MANUAL-${Date.now()}`,
    amount: Number(params.amountPaid ?? 0),
    currency: params.currency || params.section.currency,
    status: 'active',
    date: nowIso,
    note: cleanReason.slice(0, 200),
  };

  const batch = writeBatch(db);
  batch.set(
    doc(db, 'clientSectionAccess', docId),
    {
      id: docId,
      userId: params.userId,
      clientName: params.clientName.slice(0, 160),
      clientEmail: params.clientEmail.slice(0, 160),
      sectionId: params.section.id,
      sectionName: params.section.name.slice(0, 160),
      status: 'active',
      source: params.source,
      paymentReference: (params.paymentReference || '').slice(0, 120),
      amountPaid: Math.max(0, Number(params.amountPaid ?? 0)),
      currency: (params.currency || params.section.currency).slice(0, 10),
      activatedAt: nowIso,
      expiresAt,
      approvalStatus: 'approved',
      reason: cleanReason.slice(0, 400),
      grantedBy: params.actor.email.slice(0, 160),
      transactionHistory: [...prevHistory, historyEntry].slice(-25),
      updatedAt: serverTimestamp(),
      ...(existingSnap.exists() ? {} : { createdAt: serverTimestamp() }),
    },
    { merge: true }
  );

  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'SECTION_ACCESS_GRANTED',
    targetType: 'clientSectionAccess',
    targetId: docId,
    summary: `Granted access to "${params.section.name}" for ${params.clientName} (${params.source}).`,
    reason: cleanReason.slice(0, 400),
  });
  await batch.commit();
}

export async function revokeClientAccessWithAudit(params: {
  actor: { uid: string; email: string };
  record: ClientSectionAccess;
  reason: string;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 3) {
    throw new Error('Provide a recorded reason for revoking access.');
  }
  const batch = writeBatch(db);
  batch.update(doc(db, 'clientSectionAccess', params.record.id), {
    status: 'revoked',
    approvalStatus: 'rejected',
    reason: cleanReason.slice(0, 400),
    grantedBy: params.actor.email.slice(0, 160),
    updatedAt: serverTimestamp(),
  });
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'SECTION_ACCESS_REVOKED',
    targetType: 'clientSectionAccess',
    targetId: params.record.id,
    summary: `Revoked access to "${params.record.sectionName}" for ${params.record.clientName}.`,
    reason: cleanReason.slice(0, 400),
  });
  await batch.commit();
}

export async function extendClientAccessWithAudit(params: {
  actor: { uid: string; email: string };
  record: ClientSectionAccess;
  extraDays: number;
  reason: string;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (params.extraDays <= 0 || cleanReason.length < 3) {
    throw new Error('Provide positive extension days and an audit reason.');
  }
  const baseMs =
    params.record.expiresAt && Date.parse(params.record.expiresAt) > Date.now()
      ? Date.parse(params.record.expiresAt)
      : Date.now();
  const nextExpires = new Date(baseMs + Math.round(params.extraDays) * 86400000).toISOString();
  const batch = writeBatch(db);
  batch.update(doc(db, 'clientSectionAccess', params.record.id), {
    status: 'active',
    approvalStatus: 'approved',
    expiresAt: nextExpires,
    reason: cleanReason.slice(0, 400),
    grantedBy: params.actor.email.slice(0, 160),
    updatedAt: serverTimestamp(),
  });
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'SECTION_ACCESS_EXTENDED',
    targetType: 'clientSectionAccess',
    targetId: params.record.id,
    summary: `Extended "${params.record.sectionName}" access for ${params.record.clientName} by ${params.extraDays} days.`,
    reason: cleanReason.slice(0, 400),
  });
  await batch.commit();
}

export async function updateSectionPaymentStatusWithAudit(params: {
  actor: { uid: string; email: string };
  payment: SectionAccessPayment;
  nextStatus: SectionAccessPaymentStatus;
  activateSection?: SectionAccessConfig;
  reason: string;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 3) {
    throw new Error('Provide an audit reason for this payment decision.');
  }
  const batch = writeBatch(db);
  const activateNow = Boolean(params.nextStatus === 'verified' && params.activateSection);
  batch.update(doc(db, 'sectionAccessPayments', params.payment.id), {
    status: params.nextStatus,
    accessActivated: activateNow ? true : params.payment.accessActivated,
    verifiedBy: params.actor.email.slice(0, 160),
    ...(params.nextStatus === 'refunded' || params.nextStatus === 'reversed'
      ? { refundReason: cleanReason.slice(0, 400) }
      : {}),
    ...(params.nextStatus === 'failed' ? { failureReason: cleanReason.slice(0, 400) } : {}),
    updatedAt: serverTimestamp(),
  });

  if (activateNow && params.activateSection) {
    const nowIso = new Date().toISOString();
    const durationDays = params.activateSection.autoExpire
      ? params.activateSection.accessDurationDays
      : 0;
    const expiresAt =
      durationDays > 0 ? new Date(Date.now() + durationDays * 86400000).toISOString() : '';
    const docId = buildClientAccessDocId(params.payment.userId, params.payment.sectionId);
    batch.set(
      doc(db, 'clientSectionAccess', docId),
      {
        id: docId,
        userId: params.payment.userId,
        clientName: params.payment.clientName,
        clientEmail: params.payment.clientEmail,
        sectionId: params.payment.sectionId,
        sectionName: params.payment.sectionName,
        status: 'active',
        source: 'payment',
        paymentReference: params.payment.reference,
        amountPaid: params.payment.amountPaid || params.payment.expectedAmount,
        currency: params.payment.currency,
        activatedAt: nowIso,
        expiresAt,
        approvalStatus: 'approved',
        reason: cleanReason.slice(0, 400),
        grantedBy: params.actor.email.slice(0, 160),
        transactionHistory: [
          {
            reference: params.payment.reference,
            amount: params.payment.amountPaid || params.payment.expectedAmount,
            currency: params.payment.currency,
            status: 'verified',
            date: nowIso,
            note: cleanReason.slice(0, 200),
          },
        ],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }

  // If payment reversed/refunded, revoke linked access automatically
  if (params.nextStatus === 'refunded' || params.nextStatus === 'reversed') {
    const docId = buildClientAccessDocId(params.payment.userId, params.payment.sectionId);
    const accSnap = await getDoc(doc(db, 'clientSectionAccess', docId));
    if (accSnap.exists()) {
      batch.update(doc(db, 'clientSectionAccess', docId), {
        status: 'revoked',
        approvalStatus: 'rejected',
        reason: `Linked payment ${params.nextStatus}: ${cleanReason}`.slice(0, 400),
        grantedBy: params.actor.email.slice(0, 160),
        updatedAt: serverTimestamp(),
      });
    }
  }

  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: `SECTION_PAYMENT_${params.nextStatus.toUpperCase()}`,
    targetType: 'sectionAccessPayments',
    targetId: params.payment.id,
    summary: `Payment ${params.payment.reference} (${params.payment.sectionName}) marked ${params.nextStatus}${activateNow ? ' & access activated' : ''}.`,
    reason: cleanReason.slice(0, 400),
  });
  await batch.commit();
}

export function generateSectionPaymentReference(prefix: string, sectionId: string): string {
  const safePrefix = (prefix || 'TP-ACC').replace(/[^a-zA-Z0-9-]/g, '').toUpperCase().slice(0, 12);
  const safeSec = sectionId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8);
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${safePrefix}-${safeSec}-${Date.now().toString(36).toUpperCase()}-${rand}`;
}
