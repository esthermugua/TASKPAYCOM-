import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import { attachAuditLog, attachAuditLogTx } from './audit';
import { getClientCode, makeId, makeReference } from './format';
import { computeEffectiveMembershipStatus, loadMembershipSettings } from './membership';
import { qualifyAndRewardReferralAtomic } from './referrals';
import { appendHistoryEntry, computeAccountLifecycleStatus } from './registration';
import type { ClientMembershipRecord } from '../types/membershipReferral';
import type {
  AccountStatus,
  ClientApprovalStatus,
  ClientMembershipStatus,
  ClientNoteCategory,
  ClientRestrictionKey,
  ReviewStatus,
  TicketPriority,
  TicketStatus,
  UserProfile,
} from '../types';
import type { CurrencyCode, PlanTier } from '../config/brand';

export interface AdminActor {
  uid: string;
  email: string;
}

export const CLIENT_RESTRICTION_OPTIONS: {
  id: ClientRestrictionKey;
  label: string;
  description: string;
}[] = [
  { id: 'withdrawals', label: 'Block Withdrawals', description: 'Pause new payout requests while preserving balance.' },
  { id: 'videos', label: 'Pause Video Campaigns', description: 'Temporarily restrict campaign viewing and claims.' },
  { id: 'deposits', label: 'Block Deposits', description: 'Pause new wallet deposit requests.' },
  { id: 'reviews', label: 'Restrict Reviews', description: 'Prevent submitting new public reviews.' },
  { id: 'support', label: 'Limit Support Tickets', description: 'Restrict new ticket creation during abuse review.' },
];

export const CLIENT_DEPARTMENTS = [
  'Administration',
  'Customer Support',
  'Finance & Payouts',
  'Client Relations',
  'Technical Support',
  'Compliance & Verification',
] as const;

export function inferApprovalStatus(u: UserProfile): ClientApprovalStatus {
  if (u.approvalStatus) return u.approvalStatus;
  if (u.status === 'pending') return 'pending';
  if (u.status === 'active' && u.onboardingComplete) return 'approved';
  return 'pending';
}

export function inferMembershipStatus(u: UserProfile): ClientMembershipStatus {
  if (u.membershipStatus) return u.membershipStatus;
  if (u.tier === 'growth' || u.tier === 'pro') return 'active';
  return 'active';
}

export function getOnboardingStages(u: UserProfile, hasPrivatePhone: boolean) {
  const s1 = Boolean(u.displayName?.trim() && (u.email?.trim() || u.handle?.trim()));
  const s2 = Boolean(u.country?.trim() && (u.county?.trim() || u.city?.trim()));
  const s3 = Boolean(u.handle?.trim() && u.currency && (hasPrivatePhone || u.preferredContact));
  const s4 =
    u.accountType === 'business'
      ? Boolean(u.businessName?.trim() && u.businessCategory?.trim())
      : Boolean(u.accountType === 'individual' && (u.occupation?.trim() || u.joinReason?.trim() || u.onboardingComplete));
  const s5 = Boolean(u.accuracyConfirmed || u.onboardingComplete);
  const s6 = Boolean(u.termsAccepted && u.privacyAccepted);
  const s7 = inferApprovalStatus(u) === 'approved' && u.status === 'active';

  return [
    { step: 1, title: 'Personal Information', complete: s1, missing: s1 ? '' : 'Legal name or email missing' },
    { step: 2, title: 'Location Information', complete: s2, missing: s2 ? '' : 'Country, county/region, or city missing' },
    { step: 3, title: 'Account Information', complete: s3, missing: s3 ? '' : 'Username, currency, or contact missing' },
    {
      step: 4,
      title: u.accountType === 'business' ? 'Business Profile' : 'Individual Profile',
      complete: s4,
      missing: s4 ? '' : u.accountType === 'business' ? 'Business name or category missing' : 'Profile details incomplete',
    },
    { step: 5, title: 'Review & Verification', complete: s5, missing: s5 ? '' : 'Accuracy confirmation pending' },
    { step: 6, title: 'Terms & Privacy Acceptance', complete: s6, missing: s6 ? '' : 'Policy acceptance timestamp missing' },
    { step: 7, title: 'Final Account Approval', complete: s7, missing: s7 ? '' : `Approval status: ${inferApprovalStatus(u)}` },
  ];
}

export async function updateClientStatusAtomic(params: {
  actor: AdminActor;
  client: UserProfile;
  nextStatus: AccountStatus;
  approvalStatus?: ClientApprovalStatus;
  reason: string;
  reviewNotes?: string;
  actionCode: string;
  notifyTitle?: string;
  notifyMessage?: string;
}): Promise<void> {
  const cleanReason = params.reason.trim().slice(0, 400);
  if ((params.nextStatus === 'suspended' || params.nextStatus === 'disabled' || params.approvalStatus === 'rejected') && cleanReason.length < 4) {
    throw new Error('A clear administrative reason (at least 4 characters) is required for this action.');
  }

  const nowIso = new Date().toISOString();
  const nextApproval = params.approvalStatus ?? inferApprovalStatus(params.client);
  const notSuspended = params.nextStatus !== 'suspended' && params.nextStatus !== 'disabled';
  const notRejected = nextApproval !== 'rejected';
  let needsActivation = false;

  if (params.approvalStatus === 'approved' && notSuspended) {
    const [memSettings, memSnap] = await Promise.all([
      loadMembershipSettings(),
      getDoc(doc(db, 'clientMemberships', params.client.uid)).catch(() => null),
    ]);
    const membership = memSnap && memSnap.exists() ? (memSnap.data() as ClientMembershipRecord) : null;
    const eff = computeEffectiveMembershipStatus(
      membership,
      memSettings,
      params.client.registrationSubmittedAt || undefined,
    );
    needsActivation = memSettings.activationRequired && !eff.hasAccess;
  }

  const lifecycleStatus = computeAccountLifecycleStatus({
    accountExists: true,
    emailVerified: Boolean(params.client.emailVerified),
    registrationComplete: Boolean(params.client.onboardingComplete),
    adminApproved: nextApproval === 'approved',
    activationSatisfied: !needsActivation,
    notSuspended,
    notRejected,
    approvalStatus: nextApproval,
  });

  const history = appendHistoryEntry(params.client.registrationHistory, {
    stage:
      lifecycleStatus === 'ACTIVE_VERIFIED'
        ? 'active_verified'
        : lifecycleStatus === 'ACTIVE_REVIEW_PENDING'
          ? 'active_review_pending'
          : lifecycleStatus === 'SUSPENDED'
            ? 'suspended'
            : lifecycleStatus === 'CORRECTION_REQUIRED'
              ? 'corrections_requested'
              : lifecycleStatus === 'ACTIVATION_READY'
                ? 'activation_ready'
                : 'pending_email_verification',
    title: params.actionCode.replace(/_/g, ' '),
    detail: cleanReason || `Account updated to lifecycle=${lifecycleStatus}.`,
    actorEmail: params.actor.email,
    timestampIso: nowIso,
  });

  const batch = writeBatch(db);
  const updates: Record<string, unknown> = {
    status: params.nextStatus,
    accountLifecycleStatus: lifecycleStatus,
    statusReason: cleanReason,
    registrationHistory: history,
    updatedAt: serverTimestamp(),
  };
  if (params.approvalStatus) updates.approvalStatus = params.approvalStatus;
  if (params.reviewNotes !== undefined) updates.reviewNotes = params.reviewNotes.trim().slice(0, 500);
  if (params.approvalStatus === 'approved' && notSuspended) {
    updates.approvedAt = nowIso;
    updates.approvedBy = params.actor.email.slice(0, 160);
    updates.correctionRequest = null;
    if (lifecycleStatus === 'ACTIVE_VERIFIED' || lifecycleStatus === 'ACTIVE_REVIEW_PENDING') {
      updates.workplaceAccessGrantedAt = nowIso;
    }
  } else if (params.approvalStatus === 'rejected') {
    updates.rejectedAt = nowIso;
    updates.rejectedBy = params.actor.email.slice(0, 160);
    updates.rejectionReason = cleanReason;
  } else if (params.nextStatus === 'suspended' || params.nextStatus === 'disabled') {
    updates.suspendedAt = nowIso;
    updates.suspendedBy = params.actor.email.slice(0, 160);
    updates.suspensionReason = cleanReason;
  }

  batch.update(doc(db, 'users', params.client.uid), updates);

  if (params.notifyTitle && params.notifyMessage) {
    const notifId = makeId('ntf');
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: params.client.uid,
      targetRole: 'user',
      title: params.notifyTitle.slice(0, 120),
      message: params.notifyMessage.slice(0, 500),
      category: params.nextStatus === 'active' ? 'system' : 'security',
      read: false,
      createdBy: params.actor.email.slice(0, 160),
      createdAt: serverTimestamp(),
    });
  }

  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: params.actionCode,
    targetType: 'client',
    targetId: params.client.uid,
    summary: `${params.actionCode}: ${params.client.displayName} (${getClientCode(params.client.uid, params.client.clientId)}) -> status=${params.nextStatus}${params.approvalStatus ? `, approval=${params.approvalStatus}` : ''}, lifecycle=${lifecycleStatus}.`,
    previousValue: `status=${params.client.status}, approval=${inferApprovalStatus(params.client)}`,
    newValue: `status=${params.nextStatus}${params.approvalStatus ? `, approval=${params.approvalStatus}` : ''}, lifecycle=${lifecycleStatus}`,
    reason: cleanReason || 'Administrative update',
    result: 'success',
    relatedRecordId: params.client.uid,
  });

  await batch.commit();
  if (params.approvalStatus === 'approved') {
    void qualifyAndRewardReferralAtomic({
      actor: params.actor,
      referredUid: params.client.uid,
    }).catch(() => undefined);
  }
}

export async function updateClientProfileAtomic(params: {
  actor: AdminActor;
  client: UserProfile;
  updates: {
    displayName: string;
    preferredName: string;
    handle: string;
    gender: string;
    country: string;
    county: string;
    city: string;
    locationType: string;
    accountType: 'individual' | 'business';
    occupation: string;
    joinReason: string;
    preferredContact: string;
    businessName: string;
    businessCategory: string;
    businessLocation: string;
    businessWebsite: string;
    businessRegNumber: string;
    currency: CurrencyCode;
    clientId: string;
  };
  privateUpdates?: {
    phone: string;
    altPhone: string;
    postalAddress: string;
    businessPhone: string;
    businessEmail: string;
    payoutMethod: 'bank' | 'mobile_money';
    bankName: string;
    accountName: string;
    accountNumber: string;
  };
  reason: string;
}): Promise<void> {
  if (params.updates.displayName.trim().length < 2) {
    throw new Error('Full legal name must be at least 2 characters.');
  }
  const batch = writeBatch(db);
  batch.update(doc(db, 'users', params.client.uid), {
    displayName: params.updates.displayName.trim().slice(0, 100),
    preferredName: params.updates.preferredName.trim().slice(0, 60),
    handle: params.updates.handle.trim().replace(/^@/, '').slice(0, 40),
    gender: params.updates.gender.trim().slice(0, 30),
    country: params.updates.country.trim().slice(0, 80),
    county: params.updates.county.trim().slice(0, 80),
    city: params.updates.city.trim().slice(0, 80),
    locationType: params.updates.locationType.trim().slice(0, 20),
    accountType: params.updates.accountType,
    occupation: params.updates.occupation.trim().slice(0, 100),
    joinReason: params.updates.joinReason.trim().slice(0, 240),
    preferredContact: params.updates.preferredContact.trim().slice(0, 30),
    businessName: params.updates.businessName.trim().slice(0, 120),
    businessCategory: params.updates.businessCategory.trim().slice(0, 100),
    businessLocation: params.updates.businessLocation.trim().slice(0, 160),
    businessWebsite: params.updates.businessWebsite.trim().slice(0, 240),
    businessRegNumber: params.updates.businessRegNumber.trim().slice(0, 80),
    currency: params.updates.currency,
    clientId: params.updates.clientId.trim().slice(0, 40),
    updatedAt: serverTimestamp(),
  });

  if (params.privateUpdates) {
    batch.set(
      doc(db, 'users', params.client.uid, 'private', 'profile'),
      {
        uid: params.client.uid,
        email: (params.client.email || '').slice(0, 160),
        phone: params.privateUpdates.phone.trim().slice(0, 30),
        altPhone: params.privateUpdates.altPhone.trim().slice(0, 30),
        postalAddress: params.privateUpdates.postalAddress.trim().slice(0, 160),
        businessPhone: params.privateUpdates.businessPhone.trim().slice(0, 30),
        businessEmail: params.privateUpdates.businessEmail.trim().slice(0, 160),
        payoutMethod: params.privateUpdates.payoutMethod,
        bankName: params.privateUpdates.bankName.trim().slice(0, 100),
        accountName: params.privateUpdates.accountName.trim().slice(0, 120),
        accountNumber: params.privateUpdates.accountNumber.trim().slice(0, 40),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  }

  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'EDIT_CLIENT_PROFILE',
    targetType: 'client',
    targetId: params.client.uid,
    summary: `Updated profile details for ${params.updates.displayName.trim()} (${getClientCode(params.client.uid, params.updates.clientId)}).`,
    previousValue: `${params.client.displayName} | ${params.client.country} | ${params.client.currency}`,
    newValue: `${params.updates.displayName.trim()} | ${params.updates.country.trim()} | ${params.updates.currency}`,
    reason: params.reason.trim() || 'Super Admin profile correction',
    result: 'success',
    relatedRecordId: params.client.uid,
  });

  await batch.commit();
}

export async function updateClientRestrictionsAtomic(params: {
  actor: AdminActor;
  client: UserProfile;
  restrictions: string[];
  reason: string;
}): Promise<void> {
  const cleanList = Array.from(new Set(params.restrictions)).slice(0, 15);
  const batch = writeBatch(db);
  batch.update(doc(db, 'users', params.client.uid), {
    restrictions: cleanList,
    updatedAt: serverTimestamp(),
  });
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'UPDATE_RESTRICTIONS',
    targetType: 'client',
    targetId: params.client.uid,
    summary: `Updated capability restrictions for ${params.client.displayName}: ${cleanList.length ? cleanList.join(', ') : 'none'}.`,
    previousValue: (params.client.restrictions || []).join(', ') || 'none',
    newValue: cleanList.join(', ') || 'none',
    reason: params.reason.trim() || 'Administrative capability control',
    result: 'success',
    relatedRecordId: params.client.uid,
  });
  await batch.commit();
}

export async function resetClientOnboardingAtomic(params: {
  actor: AdminActor;
  client: UserProfile;
  reason: string;
}): Promise<void> {
  if (params.reason.trim().length < 4) {
    throw new Error('Provide a justification reason before resetting onboarding.');
  }
  const batch = writeBatch(db);
  batch.update(doc(db, 'users', params.client.uid), {
    onboardingComplete: false,
    onboardingStep: 1,
    approvalStatus: 'changes_requested',
    reviewNotes: params.reason.trim().slice(0, 500),
    updatedAt: serverTimestamp(),
  });
  const notifId = makeId('ntf');
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: params.client.uid,
    targetRole: 'user',
    title: 'Onboarding Update Required',
    message: `Please review and complete your onboarding details. Note: ${params.reason.trim().slice(0, 360)}`,
    category: 'security',
    read: false,
    createdBy: params.actor.email.slice(0, 160),
    createdAt: serverTimestamp(),
  });
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'RESET_ONBOARDING',
    targetType: 'client',
    targetId: params.client.uid,
    summary: `Reset onboarding for ${params.client.displayName} to Step 1.`,
    previousValue: `onboardingComplete=${params.client.onboardingComplete}`,
    newValue: 'onboardingComplete=false, approvalStatus=changes_requested',
    reason: params.reason.trim(),
    result: 'success',
    relatedRecordId: params.client.uid,
  });
  await batch.commit();
}

/**
 * Atomic, idempotent ledger adjustment executed inside a Firestore transaction.
 * Duplicate references/idempotency keys are strictly rejected.
 * Never allows wallet balance to become negative.
 */
export async function adjustClientWalletAtomic(params: {
  actor: AdminActor;
  clientUid: string;
  direction: 'credit' | 'debit';
  amountUsd: number;
  currency: CurrencyCode;
  reason: string;
  idempotencyKey: string;
}): Promise<{ reference: string; newBalance: number }> {
  const amt = Number(Number(params.amountUsd).toFixed(2));
  if (!Number.isFinite(amt) || amt <= 0 || amt > 100000) {
    throw new Error('Adjustment amount must be between $0.01 and $100,000.');
  }
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 5) {
    throw new Error('Provide a clear reason (at least 5 characters) for this ledger adjustment.');
  }
  const cleanKey = params.idempotencyKey.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  if (cleanKey.length < 6) {
    throw new Error('Provide a valid unique reference / idempotency key (min 6 characters).');
  }

  const txId = `adj_${cleanKey}`;
  const txRef = doc(db, 'walletTransactions', txId);
  const userRef = doc(db, 'users', params.clientUid);
  const reference = makeReference('ADJ');

  const newBalance = await runTransaction(db, async (tx) => {
    const existingTx = await tx.get(txRef);
    if (existingTx.exists()) {
      throw new Error('Duplicate operation blocked: this idempotency key has already been processed.');
    }
    const userSnap = await tx.get(userRef);
    if (!userSnap.exists()) {
      throw new Error('Client account record not found.');
    }
    const userData = userSnap.data() as UserProfile;
    const prevBal = Number(userData.walletBalance || 0);
    const nextBal =
      params.direction === 'credit'
        ? Number((prevBal + amt).toFixed(2))
        : Number((prevBal - amt).toFixed(2));

    if (nextBal < 0) {
      throw new Error(`Insufficient wallet balance ($${prevBal.toFixed(2)}) for a debit of $${amt.toFixed(2)}.`);
    }

    const userUpdate: Record<string, unknown> = {
      walletBalance: nextBal,
      updatedAt: serverTimestamp(),
    };
    if (params.direction === 'credit') {
      userUpdate.totalEarned = Number((Number(userData.totalEarned || 0) + amt).toFixed(2));
    }

    tx.update(userRef, userUpdate);
    tx.set(txRef, {
      id: txId,
      userId: params.clientUid,
      type: 'adjustment',
      direction: params.direction,
      amountUsd: amt,
      currency: params.currency,
      description: `${params.direction === 'credit' ? 'Admin Credit' : 'Admin Debit'}: ${cleanReason}`.slice(0, 240),
      reference,
      status: 'completed',
      actorEmail: params.actor.email.slice(0, 160),
      reason: cleanReason.slice(0, 300),
      idempotencyKey: cleanKey,
      createdAt: serverTimestamp(),
    });

    attachAuditLogTx(tx, {
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      action: params.direction === 'credit' ? 'WALLET_ADJUST_CREDIT' : 'WALLET_ADJUST_DEBIT',
      targetType: 'walletLedger',
      targetId: params.clientUid,
      summary: `${params.direction.toUpperCase()} $${amt.toFixed(2)} for ${userData.displayName} (ref ${reference}).`,
      previousValue: `$${prevBal.toFixed(2)}`,
      newValue: `$${nextBal.toFixed(2)}`,
      reason: cleanReason,
      result: 'success',
      relatedRecordId: txId,
    });

    return nextBal;
  });

  return { reference, newBalance };
}

export async function updateClientMembershipAtomic(params: {
  actor: AdminActor;
  client: UserProfile;
  tier: PlanTier;
  membershipStatus: ClientMembershipStatus;
  expiresAt?: string;
  outstandingFeeUsd?: number;
  reason: string;
}): Promise<void> {
  if (params.reason.trim().length < 4) {
    throw new Error('Provide an administrative reason for changing membership.');
  }
  const batch = writeBatch(db);
  const updates: Record<string, unknown> = {
    tier: params.tier,
    membershipStatus: params.membershipStatus,
    updatedAt: serverTimestamp(),
  };
  if (params.membershipStatus === 'active' && !params.client.membershipStartedAt) {
    updates.membershipStartedAt = new Date().toISOString().slice(0, 10);
  }
  if (params.expiresAt !== undefined) {
    updates.membershipExpiresAt = params.expiresAt.slice(0, 40);
  }
  if (params.outstandingFeeUsd !== undefined && Number.isFinite(params.outstandingFeeUsd)) {
    updates.outstandingFeeUsd = Math.max(0, Number(params.outstandingFeeUsd.toFixed(2)));
  }

  batch.update(doc(db, 'users', params.client.uid), updates);
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'MEMBERSHIP_UPDATED',
    targetType: 'membership',
    targetId: params.client.uid,
    summary: `Updated ${params.client.displayName} membership to ${params.tier} (${params.membershipStatus}).`,
    previousValue: `${params.client.tier} (${inferMembershipStatus(params.client)})`,
    newValue: `${params.tier} (${params.membershipStatus})${params.expiresAt ? ` exp ${params.expiresAt}` : ''}`,
    reason: params.reason.trim(),
    result: 'success',
    relatedRecordId: params.client.uid,
  });
  await batch.commit();
}

export async function addClientNote(params: {
  actor: AdminActor;
  clientUid: string;
  category: ClientNoteCategory;
  content: string;
  relatedRecordId?: string;
}): Promise<void> {
  const clean = params.content.trim();
  if (clean.length < 2) throw new Error('Enter a note before saving.');
  const id = makeId('note');
  const payload: Record<string, unknown> = {
    id,
    clientUid: params.clientUid.slice(0, 128),
    category: params.category,
    content: clean.slice(0, 1000),
    authorUid: params.actor.uid.slice(0, 128),
    authorEmail: params.actor.email.slice(0, 160),
    createdAt: serverTimestamp(),
  };
  if (params.relatedRecordId?.trim()) {
    payload.relatedRecordId = params.relatedRecordId.trim().slice(0, 128);
  }
  await setDoc(doc(db, 'clientNotes', id), payload);
}

export async function sendClientNotification(params: {
  actor: AdminActor;
  clientUid: string;
  clientName: string;
  title: string;
  message: string;
  category: 'system' | 'finance' | 'task' | 'support' | 'security';
}): Promise<void> {
  const id = makeId('ntf');
  const batch = writeBatch(db);
  batch.set(doc(db, 'notifications', id), {
    id,
    userId: params.clientUid,
    targetRole: 'user',
    title: params.title.trim().slice(0, 120),
    message: params.message.trim().slice(0, 500),
    category: params.category,
    read: false,
    createdBy: params.actor.email.slice(0, 160),
    createdAt: serverTimestamp(),
  });
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'CLIENT_NOTIFICATION_SENT',
    targetType: 'notification',
    targetId: params.clientUid,
    summary: `Sent "${params.title.trim()}" (${params.category}) to ${params.clientName}.`,
    result: 'success',
    relatedRecordId: id,
  });
  await batch.commit();
}

export async function updateTicketAsAdmin(params: {
  actor: AdminActor;
  ticketId: string;
  clientUid: string;
  updates: {
    status: TicketStatus;
    priority: TicketPriority;
    adminReply: string;
    assignedToUid?: string;
    assignedToName?: string;
    assignedDepartment?: string;
    escalated?: boolean;
  };
}): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'tickets', params.ticketId), {
    status: params.updates.status,
    priority: params.updates.priority,
    adminReply: params.updates.adminReply.trim().slice(0, 1000),
    resolvedBy: params.actor.email.slice(0, 160),
    assignedToUid: (params.updates.assignedToUid || '').slice(0, 128),
    assignedToName: (params.updates.assignedToName || '').slice(0, 120),
    assignedDepartment: (params.updates.assignedDepartment || '').slice(0, 80),
    escalated: Boolean(params.updates.escalated),
    updatedAt: serverTimestamp(),
  });
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'TICKET_UPDATED',
    targetType: 'ticket',
    targetId: params.clientUid,
    summary: `Updated ticket ${params.ticketId} -> status=${params.updates.status}, priority=${params.updates.priority}${params.updates.escalated ? ' (ESCALATED)' : ''}.`,
    result: 'success',
    relatedRecordId: params.ticketId,
  });
  await batch.commit();
}

export async function moderateReviewAsAdmin(params: {
  actor: AdminActor;
  reviewId: string;
  clientUid: string;
  status: ReviewStatus;
  adminResponse: string;
  moderationReason: string;
}): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'reviews', params.reviewId), {
    status: params.status,
    adminResponse: params.adminResponse.trim().slice(0, 600),
    moderationReason: params.moderationReason.trim().slice(0, 300),
    moderatedBy: params.actor.email.slice(0, 160),
    updatedAt: serverTimestamp(),
  });
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'REVIEW_MODERATED',
    targetType: 'review',
    targetId: params.clientUid,
    summary: `Moderated review ${params.reviewId} -> ${params.status}.`,
    reason: params.moderationReason.trim() || 'Policy moderation review',
    result: 'success',
    relatedRecordId: params.reviewId,
  });
  await batch.commit();
}

export async function bulkUpdateClients(params: {
  actor: AdminActor;
  clients: UserProfile[];
  mode: 'approve' | 'suspend' | 'notify';
  reason: string;
  notifyTitle?: string;
  notifyMessage?: string;
}): Promise<number> {
  if (params.clients.length === 0) return 0;
  let count = 0;
  for (const client of params.clients) {
    if (params.mode === 'approve') {
      await updateClientStatusAtomic({
        actor: params.actor,
        client,
        nextStatus: 'active',
        approvalStatus: 'approved',
        reason: params.reason || 'Bulk approval of eligible registration',
        actionCode: 'BULK_APPROVE_CLIENT',
        notifyTitle: 'Account Approved',
        notifyMessage: 'Your TASKPAYCOM client account has been approved and is ready to use.',
      });
    } else if (params.mode === 'suspend') {
      await updateClientStatusAtomic({
        actor: params.actor,
        client,
        nextStatus: 'suspended',
        reason: params.reason,
        actionCode: 'BULK_SUSPEND_CLIENT',
        notifyTitle: 'Account Suspended',
        notifyMessage: `Your account has been suspended. Reason: ${params.reason.trim().slice(0, 300)}`,
      });
    } else if (params.mode === 'notify' && params.notifyTitle && params.notifyMessage) {
      await sendClientNotification({
        actor: params.actor,
        clientUid: client.uid,
        clientName: client.displayName,
        title: params.notifyTitle,
        message: params.notifyMessage,
        category: 'system',
      });
    }
    count += 1;
  }
  return count;
}
