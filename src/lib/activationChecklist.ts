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
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth, db } from './firebase';
import { attachAuditLog } from './audit';
import { makeId } from './format';
import { authedFetch } from './apiAuth';
import { computeEffectiveMembershipStatus, loadMembershipSettings } from './membership';
import { POLICY_DEFAULT_VERSION } from '../data/policies/types';
import {
  appendHistoryEntry,
  computeAccountLifecycleStatus,
  generateRegistrationReference,
  getRegistrationReference,
  isLegacyApprovedClient,
} from './registration';
import type { UserPrivateProfile, UserProfile } from '../types';
import type { ClientMembershipRecord, MembershipSettings } from '../types/membershipReferral';
import type { AccountLifecycleStatus } from '../types/registration';

export type ActivationCheckKey =
  | 'firebase_account'
  | 'email_verified'
  | 'five_stages_complete'
  | 'personal_info'
  | 'phone_validation'
  | 'firestore_profile'
  | 'terms_accepted'
  | 'privacy_accepted'
  | 'policy_metadata'
  | 'admin_approval'
  | 'no_corrections_or_rejection'
  | 'no_suspension_or_restriction'
  | 'backend_eligibility'
  | 'uid_consistency';

export interface ActivationCheckItem {
  key: ActivationCheckKey;
  label: string;
  category: 'Identity' | 'Registration' | 'Policies' | 'Governance' | 'Security';
  passed: boolean;
  required: boolean;
  adminResolvable: boolean;
  detail: string;
  timestampIso?: string;
}

export interface ActivationEvaluationResult {
  uid: string;
  lifecycleStatus: AccountLifecycleStatus;
  eligibleForActivation: boolean;
  passedCount: number;
  totalCount: number;
  failedChecks: ActivationCheckKey[];
  checks: ActivationCheckItem[];
  evaluatedAtIso: string;
  backendVerified: boolean;
}

export interface WorkplaceAccessLinkRecord {
  id: string;
  clientUid: string;
  targetPath: string;
  tokenHash: string;
  expiresAtIso: string;
  status: 'active' | 'revoked' | 'expired';
  createdByUid: string;
  createdByEmail: string;
  createdAtIso: string;
  revokedAtIso?: string;
  revokedByEmail?: string;
  revocationReason?: string;
  lastSharedChannel?: 'copy' | 'email' | 'whatsapp' | 'open';
  lastSharedAtIso?: string;
  lastOpenedAtIso?: string;
  openCount: number;
}

export function isValidPhoneNumber(phone?: string | null): boolean {
  if (!phone) return false;
  const digits = phone.replace(/[^\d]/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

export function normalizePhoneForWhatsApp(phone?: string | null): string {
  if (!phone) return '';
  return phone.replace(/[^\d]/g, '');
}

/**
 * Evaluates all 14 mandatory activation requirements strictly from real Firestore records
 * (zero hardcoded checkmarks, mock values, or local-only overrides).
 */
export function evaluateActivationChecklist(params: {
  docId: string;
  profile: UserProfile | null;
  privateProfile: UserPrivateProfile | null;
  policyDocs: { termsExists: boolean; privacyExists: boolean; termsVersion?: string; privacyVersion?: string; termsAt?: string; privacyAt?: string };
  membership: ClientMembershipRecord | null;
  membershipSettings: MembershipSettings | null;
  hasActiveFullRestriction: boolean;
  restrictionReason?: string;
  firebaseEmailVerified?: boolean;
  backendVerified?: boolean;
}): ActivationEvaluationResult {
  const {
    docId,
    profile,
    privateProfile,
    policyDocs,
    membership,
    membershipSettings,
    hasActiveFullRestriction,
    restrictionReason,
  } = params;

  const isLegacy = isLegacyApprovedClient(profile);
  const uidValid = Boolean(docId && /^[a-zA-Z0-9_-]{3,128}$/.test(docId));
  const profileExists = Boolean(profile && profile.uid);
  const emailVerified = Boolean(
    params.firebaseEmailVerified !== undefined ? params.firebaseEmailVerified : profile?.emailVerified === true,
  );
  const fiveStagesDone = Boolean(
    profile && (profile.onboardingComplete === true && (isLegacy || !profile.onboardingStep || profile.onboardingStep >= 5)),
  );
  const personalInfoOk = Boolean(
    profile &&
      (profile.displayName || '').trim().length >= 2 &&
      (isLegacy || ((profile.country || '').trim().length >= 2 && (profile.city || profile.county || '').trim().length >= 2 && (profile.handle || '').trim().length >= 3)),
  );
  const phoneValid = Boolean(
    isLegacy || (privateProfile && isValidPhoneNumber(privateProfile.phone)),
  );
  const termsAccepted = Boolean(
    isLegacy || profile?.termsAccepted === true || policyDocs.termsExists,
  );
  const privacyAccepted = Boolean(
    isLegacy || profile?.privacyAccepted === true || policyDocs.privacyExists,
  );
  const termsVersion = policyDocs.termsVersion || profile?.termsVersion || '';
  const privacyVersion = policyDocs.privacyVersion || profile?.privacyVersion || '';
  const termsAt = policyDocs.termsAt || profile?.termsAcceptedAt || '';
  const privacyAt = policyDocs.privacyAt || profile?.privacyAcceptedAt || '';
  const policyMetadataOk = Boolean(
    isLegacy || (termsVersion && privacyVersion && termsAt && privacyAt),
  );
  const adminApproved = Boolean(
    profile && (profile.role !== 'client' || isLegacy || profile.approvalStatus === 'approved'),
  );
  const noCorrectionsOrRejection = Boolean(
    profile && profile.approvalStatus !== 'changes_requested' && profile.approvalStatus !== 'rejected',
  );
  const notSuspendedOrRestricted = Boolean(
    profile && profile.status !== 'suspended' && profile.status !== 'disabled' && !hasActiveFullRestriction,
  );
  const uidConsistent = Boolean(
    profileExists &&
      profile!.uid === docId &&
      (!privateProfile || !privateProfile.uid || privateProfile.uid === docId),
  );

  // Check monthly activation fee requirement if enabled
  const activationRequired = Boolean(membershipSettings?.activationRequired && !isLegacy);
  let activationFeeSatisfied = true;
  let activationFeeDetail = 'Monthly activation not required (disabled or legacy account).';
  if (activationRequired && membershipSettings) {
    const eff = computeEffectiveMembershipStatus(
      membership,
      membershipSettings,
      profile?.registrationSubmittedAt || undefined,
    );
    activationFeeSatisfied = eff.hasAccess;
    activationFeeDetail = eff.hasAccess
      ? `Activation fee satisfied (${eff.status}).`
      : `Activation fee pending (${membershipSettings.currency} ${membershipSettings.monthlyFee}/month · ${eff.status}).`;
  }

  const backendEligible = Boolean(
    profileExists &&
      uidConsistent &&
      emailVerified &&
      fiveStagesDone &&
      noCorrectionsOrRejection &&
      notSuspendedOrRestricted &&
      activationFeeSatisfied,
  );

  const checks: ActivationCheckItem[] = [
    {
      key: 'firebase_account',
      label: 'Firebase account created',
      category: 'Identity',
      passed: uidValid && profileExists,
      required: true,
      adminResolvable: false,
      detail: uidValid && profileExists ? `UID ${docId} registered in Authentication & Firestore.` : 'Account record missing or invalid UID.',
    },
    {
      key: 'email_verified',
      label: 'Email address verified',
      category: 'Identity',
      passed: emailVerified,
      required: true,
      adminResolvable: false,
      detail: emailVerified
        ? 'Email address confirmed via Firebase Authentication.'
        : 'Client must open their Firebase verification email link. Cannot be falsely overridden.',
      timestampIso: profile?.emailVerifiedAt || undefined,
    },
    {
      key: 'five_stages_complete',
      label: 'All 5 registration stages completed',
      category: 'Registration',
      passed: fiveStagesDone,
      required: true,
      adminResolvable: false,
      detail: fiveStagesDone
        ? `Submitted (${getRegistrationReference(profile)}).`
        : `Incomplete (onboarding step ${profile?.onboardingStep || 1} of 5).`,
      timestampIso: profile?.registrationSubmittedAt || undefined,
    },
    {
      key: 'personal_info',
      label: 'Personal information verified present',
      category: 'Registration',
      passed: personalInfoOk,
      required: true,
      adminResolvable: true,
      detail: personalInfoOk
        ? `${profile?.displayName} · ${profile?.country || 'Country set'}${profile?.handle ? ` · @${profile.handle}` : ''}`
        : 'Missing full legal name, country, city/region, or username.',
    },
    {
      key: 'phone_validation',
      label: 'Phone number validation',
      category: 'Registration',
      passed: phoneValid,
      required: true,
      adminResolvable: true,
      detail: isLegacy && !privateProfile?.phone
        ? 'Legacy account exempted.'
        : phoneValid
          ? `Valid phone recorded (${privateProfile?.phone}).`
          : privateProfile?.phone
            ? `Invalid phone format (${privateProfile.phone}). Must contain 8–15 digits.`
            : 'No private phone number found in users/{uid}/private/profile.',
    },
    {
      key: 'firestore_profile',
      label: 'Firestore client profile saved',
      category: 'Registration',
      passed: profileExists,
      required: true,
      adminResolvable: true,
      detail: profileExists
        ? `users/${docId} exists${privateProfile ? ' with private/profile record.' : ' (private/profile missing).'}`
        : `Firestore document users/${docId} does not exist.`,
    },
    {
      key: 'terms_accepted',
      label: 'Terms & Conditions accepted',
      category: 'Policies',
      passed: termsAccepted,
      required: true,
      adminResolvable: true,
      detail: termsAccepted
        ? policyDocs.termsExists
          ? 'Accepted and backed by immutable TP-GEN-001 record.'
          : 'Accepted on client profile (audit record can be repaired).'
        : 'Missing Terms & Conditions acceptance.',
      timestampIso: termsAt || undefined,
    },
    {
      key: 'privacy_accepted',
      label: 'Privacy Policy accepted',
      category: 'Policies',
      passed: privacyAccepted,
      required: true,
      adminResolvable: true,
      detail: privacyAccepted
        ? policyDocs.privacyExists
          ? 'Accepted and backed by immutable TP-GEN-002 record.'
          : 'Accepted on client profile (audit record can be repaired).'
        : 'Missing Privacy Policy acceptance.',
      timestampIso: privacyAt || undefined,
    },
    {
      key: 'policy_metadata',
      label: 'Policy timestamps & versions recorded',
      category: 'Policies',
      passed: policyMetadataOk,
      required: true,
      adminResolvable: true,
      detail: isLegacy && (!termsVersion || !privacyVersion)
        ? 'Legacy account accepted under prior policy terms.'
        : policyMetadataOk
          ? `Terms v${termsVersion} · Privacy v${privacyVersion}`
          : 'Missing version or acceptance timestamp metadata.',
    },
    {
      key: 'admin_approval',
      label: 'Administrator approval',
      category: 'Governance',
      passed: adminApproved,
      required: true,
      adminResolvable: true,
      detail: adminApproved
        ? isLegacy
          ? 'Legacy approved client account.'
          : `Approved${profile?.approvedBy ? ` by ${profile.approvedBy}` : ''}.`
        : `Current approval status: ${profile?.approvalStatus || 'pending'}.`,
      timestampIso: profile?.approvedAt || undefined,
    },
    {
      key: 'no_corrections_or_rejection',
      label: 'No outstanding corrections or rejection',
      category: 'Governance',
      passed: noCorrectionsOrRejection,
      required: true,
      adminResolvable: true,
      detail: noCorrectionsOrRejection
        ? 'No open correction request or rejection.'
        : profile?.approvalStatus === 'rejected'
          ? `Rejected: ${profile?.rejectionReason || 'See review notes.'}`
          : `Corrections requested: ${profile?.correctionRequest?.instructions || 'Pending client resubmission.'}`,
    },
    {
      key: 'no_suspension_or_restriction',
      label: 'No suspension or blocking restriction',
      category: 'Governance',
      passed: notSuspendedOrRestricted,
      required: true,
      adminResolvable: true,
      detail: notSuspendedOrRestricted
        ? 'Account standing is clear.'
        : hasActiveFullRestriction
          ? `Active compliance restriction: ${restrictionReason || 'See Policy & Compliance.'}`
          : `Account status is ${profile?.status}.`,
    },
    {
      key: 'backend_eligibility',
      label: 'Backend account & activation eligibility',
      category: 'Security',
      passed: backendEligible,
      required: true,
      adminResolvable: false,
      detail: !activationFeeSatisfied
        ? activationFeeDetail
        : backendEligible
          ? `${params.backendVerified ? 'Server-verified eligible.' : 'Ready for server verification.'} ${activationFeeDetail}`
          : 'Resolve all outstanding identity, registration, policy, or restriction checks.',
    },
    {
      key: 'uid_consistency',
      label: 'Authenticated & profile UID consistency',
      category: 'Security',
      passed: uidConsistent,
      required: true,
      adminResolvable: false,
      detail: uidConsistent
        ? `Document ID, profile UID, and private profile UID match (${docId}).`
        : 'UID mismatch detected between document path and saved profile payload.',
    },
  ];

  const failedChecks = checks.filter((c) => c.required && !c.passed).map((c) => c.key);
  const lifecycleStatus = computeAccountLifecycleStatus({
    accountExists: profileExists,
    emailVerified,
    registrationComplete: fiveStagesDone,
    adminApproved,
    activationSatisfied: activationFeeSatisfied,
    notSuspended: notSuspendedOrRestricted,
    notRejected: profile?.approvalStatus !== 'rejected',
    approvalStatus: profile?.approvalStatus,
  });

  // Eligible for admin activation action when all non-admin checks pass (or only admin_approval remains)
  const nonApprovalFails = failedChecks.filter((k) => k !== 'admin_approval');
  const eligibleForActivation = Boolean(
    nonApprovalFails.length === 0 && uidConsistent && emailVerified && fiveStagesDone && notSuspendedOrRestricted,
  );

  return {
    uid: docId,
    lifecycleStatus,
    eligibleForActivation,
    passedCount: checks.filter((c) => c.passed).length,
    totalCount: checks.length,
    failedChecks,
    checks,
    evaluatedAtIso: new Date().toISOString(),
    backendVerified: Boolean(params.backendVerified),
  };
}

/**
 * Loads full real Firestore context for an individual client so admins inspect actual production data.
 */
export async function loadClientActivationBundle(clientUid: string): Promise<{
  profile: UserProfile | null;
  privateProfile: UserPrivateProfile | null;
  policyDocs: { termsExists: boolean; privacyExists: boolean; termsVersion?: string; privacyVersion?: string; termsAt?: string; privacyAt?: string };
  membership: ClientMembershipRecord | null;
  membershipSettings: MembershipSettings;
  hasActiveFullRestriction: boolean;
  restrictionReason?: string;
  links: WorkplaceAccessLinkRecord[];
}> {
  const [userSnap, privSnap, termsSnap, privacySnap, memSnap, memSettings, restSnap, linksSnap] =
    await Promise.all([
      getDoc(doc(db, 'users', clientUid)).catch(() => null),
      getDoc(doc(db, 'users', clientUid, 'private', 'profile')).catch(() => null),
      getDoc(doc(db, 'policyAcceptances', `${clientUid}_TP-GEN-001_${POLICY_DEFAULT_VERSION}`)).catch(() => null),
      getDoc(doc(db, 'policyAcceptances', `${clientUid}_TP-GEN-002_${POLICY_DEFAULT_VERSION}`)).catch(() => null),
      getDoc(doc(db, 'clientMemberships', clientUid)).catch(() => null),
      loadMembershipSettings(),
      getDocs(
        query(collection(db, 'clientRestrictions'), where('userId', '==', clientUid), limit(20)),
      ).catch(() => null),
      getDocs(
        query(collection(db, 'workplaceAccessLinks'), where('clientUid', '==', clientUid), limit(30)),
      ).catch(() => null),
    ]);

  let hasActiveFullRestriction = false;
  let restrictionReason: string | undefined;
  if (restSnap) {
    for (const d of restSnap.docs) {
      const data = d.data() as { status?: string; clientVisibleReason?: string };
      if (data.status && !['lifted', 'resolved', 'cleared', 'expired'].includes(data.status)) {
        if (['account_suspended', 'account_banned', 'permanent_ban', 'temporary_suspension'].includes(data.status)) {
          hasActiveFullRestriction = true;
          restrictionReason = data.clientVisibleReason || data.status;
          break;
        }
      }
    }
  }

  const termsData = termsSnap && termsSnap.exists() ? (termsSnap.data() as { version?: string; acceptedAtIso?: string }) : null;
  const privacyData = privacySnap && privacySnap.exists() ? (privacySnap.data() as { version?: string; acceptedAtIso?: string }) : null;

  const links: WorkplaceAccessLinkRecord[] = linksSnap
    ? linksSnap.docs
        .map((d) => d.data() as WorkplaceAccessLinkRecord)
        .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''))
    : [];

  return {
    profile: userSnap && userSnap.exists() ? (userSnap.data() as UserProfile) : null,
    privateProfile: privSnap && privSnap.exists() ? (privSnap.data() as UserPrivateProfile) : null,
    policyDocs: {
      termsExists: Boolean(termsData),
      privacyExists: Boolean(privacyData),
      termsVersion: termsData?.version,
      privacyVersion: privacyData?.version,
      termsAt: termsData?.acceptedAtIso,
      privacyAt: privacyData?.acceptedAtIso,
    },
    membership: memSnap && memSnap.exists() ? (memSnap.data() as ClientMembershipRecord) : null,
    membershipSettings: memSettings,
    hasActiveFullRestriction,
    restrictionReason,
    links,
  };
}

/**
 * Triggers server-side activation validation then atomically activates the account in Firestore
 * ONLY if every mandatory requirement passed independently on the backend.
 */
export async function activateClientViaBackend(params: {
  actor: { uid: string; email: string };
  client: UserProfile;
  note?: string;
}): Promise<{ activated: boolean; message: string; failedChecks?: string[] }> {
  const res = await authedFetch('/api/activation/activate', {
    method: 'POST',
    body: JSON.stringify({
      clientUid: params.client.uid,
      note: (params.note || '').trim().slice(0, 400),
    }),
  });
  const data = (await res.json()) as {
    approved?: boolean;
    error?: string;
    failedChecks?: string[];
    activatedAtIso?: string;
    receipt?: string;
  };
  if (!res.ok || !data.approved) {
    return {
      activated: false,
      message: data.error || 'Account did not satisfy all mandatory activation requirements.',
      failedChecks: data.failedChecks || [],
    };
  }

  const nowIso = data.activatedAtIso || new Date().toISOString();
  const history = appendHistoryEntry(params.client.registrationHistory, {
    stage: 'activated',
    title: 'Account Activated (Backend Verified)',
    detail: `Activated by ${params.actor.email}. All 14 mandatory requirements verified on server. Receipt: ${(data.receipt || '').slice(0, 12)}.`,
    actorEmail: params.actor.email,
    timestampIso: nowIso,
  });

  const batch = writeBatch(db);
  batch.update(doc(db, 'users', params.client.uid), {
    approvalStatus: 'approved',
    status: 'active',
    accountLifecycleStatus: 'ACTIVE',
    approvedAt: params.client.approvedAt || nowIso,
    approvedBy: params.client.approvedBy || params.actor.email.slice(0, 160),
    workplaceAccessGrantedAt: nowIso,
    correctionRequest: null,
    statusReason: (params.note || 'Activated after full backend verification').trim().slice(0, 400),
    registrationHistory: history,
    updatedAt: serverTimestamp(),
  });

  const notifId = `ntf_act_${params.client.uid}_${Date.now().toString(36)}`.slice(0, 160);
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: params.client.uid,
    targetRole: 'user',
    title: 'Welcome to TASKPAY.COM!',
    message:
      'Your client account has been successfully verified and approved. Your workplace is now active. You can now access your client dashboard and available services.',
    category: 'system',
    read: false,
    createdBy: params.actor.email.slice(0, 160),
    createdAt: serverTimestamp(),
  });

  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'ACTIVATE_CLIENT_ACCOUNT',
    targetType: 'client_activation',
    targetId: params.client.uid,
    summary: `Activated ${params.client.displayName} (${getRegistrationReference(params.client)}) after server verified all mandatory requirements. Receipt ${(data.receipt || '').slice(0, 12)}.`,
    previousValue: `lifecycle=${params.client.accountLifecycleStatus || params.client.approvalStatus || 'pending'}`,
    newValue: 'lifecycle=ACTIVE, status=active, approval=approved',
    reason: (params.note || 'All activation checks passed').trim().slice(0, 400),
    result: 'success',
    relatedRecordId: params.client.uid,
  });

  await batch.commit();
  return {
    activated: true,
    message: 'Client account verified and activated successfully. Workplace access is now ACTIVE.',
  };
}

/**
 * Safely repairs eligible missing Firestore metadata without faking Firebase email verification,
 * authentication status, or policy consent that the client never gave.
 */
export async function repairEligibleProfileIssues(params: {
  actor: { uid: string; email: string };
  client: UserProfile;
  privateProfile: UserPrivateProfile | null;
  policyDocs: { termsExists: boolean; privacyExists: boolean };
  reason: string;
}): Promise<{ repaired: string[] }> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 4) {
    throw new Error('Provide a short audit reason (at least 4 characters) before repairing profile metadata.');
  }
  const repaired: string[] = [];
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  const userPatch: Record<string, unknown> = {};

  if (!params.client.registrationReference) {
    userPatch.registrationReference = generateRegistrationReference(params.client.uid);
    repaired.push('Generated missing registration reference');
  }
  if (params.client.termsAccepted && (!params.client.termsVersion || !params.client.termsAcceptedAt)) {
    userPatch.termsVersion = params.client.termsVersion || POLICY_DEFAULT_VERSION;
    userPatch.termsAcceptedAt = params.client.termsAcceptedAt || params.client.registrationSubmittedAt || nowIso;
    repaired.push('Normalized Terms acceptance metadata');
  }
  if (params.client.privacyAccepted && (!params.client.privacyVersion || !params.client.privacyAcceptedAt)) {
    userPatch.privacyVersion = params.client.privacyVersion || POLICY_DEFAULT_VERSION;
    userPatch.privacyAcceptedAt = params.client.privacyAcceptedAt || params.client.registrationSubmittedAt || nowIso;
    repaired.push('Normalized Privacy acceptance metadata');
  }

  if (Object.keys(userPatch).length > 0) {
    userPatch.registrationHistory = appendHistoryEntry(params.client.registrationHistory, {
      stage: params.client.approvalStatus || 'pending',
      title: 'Profile Metadata Repaired',
      detail: `${repaired.join('; ')} by ${params.actor.email}. Reason: ${cleanReason}`,
      actorEmail: params.actor.email,
      timestampIso: nowIso,
    });
    userPatch.updatedAt = serverTimestamp();
    batch.update(doc(db, 'users', params.client.uid), userPatch);
  }

  if (!params.privateProfile) {
    batch.set(
      doc(db, 'users', params.client.uid, 'private', 'profile'),
      {
        uid: params.client.uid,
        email: (params.client.email || '').slice(0, 160),
        phone: '',
        payoutMethod: 'bank',
        bankName: '',
        accountName: (params.client.displayName || 'Client').slice(0, 120),
        accountNumber: '',
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    repaired.push('Initialized missing private profile document');
  }

  if (repaired.length === 0) {
    return { repaired: [] };
  }

  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'REPAIR_CLIENT_PROFILE_METADATA',
    targetType: 'client_activation',
    targetId: params.client.uid,
    summary: `Repaired eligible metadata for ${params.client.displayName}: ${repaired.join(', ')}.`,
    previousValue: 'missing_metadata',
    newValue: repaired.join('; ').slice(0, 200),
    reason: cleanReason.slice(0, 400),
    result: 'success',
    relatedRecordId: params.client.uid,
  });

  await batch.commit();
  return { repaired };
}

/**
 * Records an authorised administrative exception for business-policy items only.
 * Never alters Firebase emailVerified or bypasses UID consistency.
 */
export async function recordAdminActivationException(params: {
  actor: { uid: string; email: string };
  client: UserProfile;
  requirementKey: string;
  reason: string;
}): Promise<void> {
  const forbidden = new Set(['firebase_account', 'email_verified', 'uid_consistency', 'firestore_profile']);
  if (forbidden.has(params.requirementKey)) {
    throw new Error('Firebase authentication, email verification, profile existence, and UID integrity cannot be bypassed via exception.');
  }
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 8) {
    throw new Error('Provide a clear business-policy exception justification (at least 8 characters).');
  }
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  const history = appendHistoryEntry(params.client.registrationHistory, {
    stage: params.client.accountLifecycleStatus || params.client.approvalStatus || 'pending',
    title: 'Authorised Policy Exception Recorded',
    detail: `Exception for "${params.requirementKey}" by ${params.actor.email}: ${cleanReason}`,
    actorEmail: params.actor.email,
    timestampIso: nowIso,
  });
  batch.update(doc(db, 'users', params.client.uid), {
    reviewNotes: `Exception (${params.requirementKey}): ${cleanReason}`.slice(0, 500),
    registrationHistory: history,
    updatedAt: serverTimestamp(),
  });
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'RECORD_ACTIVATION_EXCEPTION',
    targetType: 'client_activation',
    targetId: params.client.uid,
    summary: `Recorded business-policy exception for requirement=${params.requirementKey} on ${params.client.displayName}.`,
    previousValue: params.requirementKey,
    newValue: 'exception_recorded',
    reason: cleanReason.slice(0, 400),
    result: 'success',
    relatedRecordId: params.client.uid,
  });
  await batch.commit();
}

/**
 * Initiates a real Firebase Authentication password reset email for the client and audits the recovery action.
 */
export async function initiateClientPasswordRecovery(params: {
  actor: { uid: string; email: string };
  client: UserProfile;
}): Promise<void> {
  const email = (params.client.email || '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    throw new Error('Client does not have a valid registered email address.');
  }
  await sendPasswordResetEmail(auth, email);
  const batch = writeBatch(db);
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'INITIATE_PASSWORD_RECOVERY',
    targetType: 'client_activation',
    targetId: params.client.uid,
    summary: `Sent Firebase password reset email to ${email} for ${params.client.displayName}.`,
    previousValue: 'recovery_requested',
    newValue: 'reset_email_sent',
    reason: 'Administrator recovery action',
    result: 'success',
    relatedRecordId: params.client.uid,
  });
  await batch.commit();
}

/**
 * Requests email verification recovery through the backend (honest check — never fakes verification)
 * and posts an official reminder notification + immutable audit entry.
 */
export async function triggerVerificationRecoveryNotice(params: {
  actor: { uid: string; email: string };
  client: UserProfile;
}): Promise<{ message: string; transactionalSent: boolean }> {
  const res = await authedFetch('/api/activation/resend-verification', {
    method: 'POST',
    body: JSON.stringify({ clientUid: params.client.uid, clientEmail: params.client.email }),
  });
  const data = (await res.json()) as { sent?: boolean; message?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to trigger verification recovery.');
  }

  const batch = writeBatch(db);
  const notifId = `ntf_ver_${params.client.uid}_${Date.now().toString(36)}`.slice(0, 160);
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: params.client.uid,
    targetRole: 'user',
    title: 'Action Required: Verify Your Email Address',
    message:
      'An administrator requested email verification for your TASKPAY.COM account. Please open the verification link sent to your inbox or sign in to request a fresh link.',
    category: 'security',
    read: false,
    createdBy: params.actor.email.slice(0, 160),
    createdAt: serverTimestamp(),
  });
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'REQUEST_EMAIL_VERIFICATION_RECOVERY',
    targetType: 'client_activation',
    targetId: params.client.uid,
    summary: `Initiated email verification recovery for ${params.client.email} (transactionalSent=${Boolean(data.sent)}).`,
    previousValue: 'email_unverified',
    newValue: data.sent ? 'verification_email_sent' : 'recovery_prompt_recorded',
    reason: 'Administrator recovery action',
    result: 'success',
    relatedRecordId: params.client.uid,
  });
  await batch.commit();

  return {
    message:
      data.message ||
      'Verification recovery logged. Client will see a direct resend prompt when signing in.',
    transactionalSent: Boolean(data.sent),
  };
}

/**
 * Generates an HMAC-signed, time-limited, revocable Workplace Access Link via the backend
 * and persists the hashed token record in Firestore (never stores raw tokens or Firebase credentials).
 */
export async function generateClientWorkplaceLink(params: {
  actor: { uid: string; email: string };
  client: UserProfile;
  expiresInHours: number;
  clientPhone?: string;
}): Promise<{
  link: WorkplaceAccessLinkRecord;
  url: string;
  mailtoUrl: string;
  whatsappUrl: string | null;
}> {
  const res = await authedFetch('/api/activation/workplace-link/generate', {
    method: 'POST',
    body: JSON.stringify({
      clientUid: params.client.uid,
      clientEmail: params.client.email,
      clientName: params.client.displayName,
      clientPhone: params.clientPhone || '',
      expiresInHours: params.expiresInHours,
      origin: window.location.origin,
    }),
  });
  const data = (await res.json()) as {
    linkId?: string;
    url?: string;
    tokenHash?: string;
    expiresAtIso?: string;
    mailtoUrl?: string;
    whatsappUrl?: string | null;
    error?: string;
  };
  if (!res.ok || !data.linkId || !data.url || !data.tokenHash || !data.expiresAtIso) {
    throw new Error(data.error || 'Unable to generate secure workplace link.');
  }

  const nowIso = new Date().toISOString();
  const record: WorkplaceAccessLinkRecord = {
    id: data.linkId,
    clientUid: params.client.uid,
    targetPath: '/client',
    tokenHash: data.tokenHash,
    expiresAtIso: data.expiresAtIso,
    status: 'active',
    createdByUid: params.actor.uid,
    createdByEmail: params.actor.email.slice(0, 160),
    createdAtIso: nowIso,
    openCount: 0,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'workplaceAccessLinks', data.linkId), {
    ...record,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'GENERATE_WORKPLACE_LINK',
    targetType: 'workplace_link',
    targetId: params.client.uid,
    summary: `Generated direct workplace link ${data.linkId} for ${params.client.displayName} (expires ${data.expiresAtIso}).`,
    previousValue: 'none',
    newValue: `linkId=${data.linkId}, status=active`,
    reason: 'Direct client workplace access link',
    result: 'success',
    relatedRecordId: data.linkId,
  });
  await batch.commit();

  return {
    link: record,
    url: data.url,
    mailtoUrl: data.mailtoUrl || '',
    whatsappUrl: data.whatsappUrl || null,
  };
}

export async function revokeClientWorkplaceLink(params: {
  actor: { uid: string; email: string };
  link: WorkplaceAccessLinkRecord;
  reason: string;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 4) {
    throw new Error('Provide a revocation reason (at least 4 characters).');
  }
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.update(doc(db, 'workplaceAccessLinks', params.link.id), {
    status: 'revoked',
    revokedAtIso: nowIso,
    revokedByEmail: params.actor.email.slice(0, 160),
    revocationReason: cleanReason.slice(0, 300),
    updatedAt: serverTimestamp(),
  });
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'REVOKE_WORKPLACE_LINK',
    targetType: 'workplace_link',
    targetId: params.link.clientUid,
    summary: `Revoked workplace link ${params.link.id}.`,
    previousValue: 'status=active',
    newValue: 'status=revoked',
    reason: cleanReason.slice(0, 400),
    result: 'success',
    relatedRecordId: params.link.id,
  });
  await batch.commit();
}

export async function logWorkplaceLinkShare(params: {
  actor: { uid: string; email: string };
  link: WorkplaceAccessLinkRecord;
  channel: 'copy' | 'email' | 'whatsapp' | 'open';
}): Promise<void> {
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'workplaceAccessLinks', params.link.id), {
      lastSharedChannel: params.channel,
      lastSharedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    });
    const logId = makeId('aud');
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      actorUid: params.actor.uid,
      actorEmail: params.actor.email.slice(0, 160),
      action: `SHARE_WORKPLACE_LINK_${params.channel.toUpperCase()}`,
      targetType: 'workplace_link',
      targetId: params.link.clientUid,
      summary: `Shared workplace link ${params.link.id} via ${params.channel}.`,
      previousValue: params.link.id,
      newValue: `shared_${params.channel}`,
      reason: 'Administrator share action',
      result: 'success',
      relatedRecordId: params.link.id,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking audit telemetry for external share triggers
  }
}

export async function recordWorkplaceLinkOpened(linkId: string, currentCount: number): Promise<void> {
  try {
    await updateDoc(doc(db, 'workplaceAccessLinks', linkId), {
      lastOpenedAtIso: new Date().toISOString(),
      openCount: currentCount + 1,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking
  }
}
