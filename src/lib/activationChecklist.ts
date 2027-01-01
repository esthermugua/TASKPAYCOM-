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
import { loadMembershipSettings } from './membership';
import { buildAcceptanceDocId } from './policyAcceptance';
import { POLICY_DEFAULT_VERSION } from '../data/policies/types';
import {
  appendHistoryEntry,
  computeAccountLifecycleStatus,
  generateRegistrationReference,
  getRegistrationReference,
  isLegacyApprovedClient,
  purgeStaleRegistrationStorage,
} from './registration';
import type { UserPrivateProfile, UserProfile } from '../types';
import type { ClientMembershipRecord, MembershipSettings } from '../types/membershipReferral';
import type {
  CanonicalAccountLifecycleStatus,
  EssentialActivationCheckKey,
  PostActivationCheckKey,
} from '../types/registration';

export type ActivationCheckKey = EssentialActivationCheckKey | PostActivationCheckKey;

export interface ActivationCheckItem {
  key: ActivationCheckKey;
  label: string;
  category: 'Identity' | 'Policies' | 'Security' | 'Post-Activation Review';
  passed: boolean;
  required: boolean;
  adminResolvable: boolean;
  detail: string;
  status?: string;
  timestampIso?: string;
}

export interface ActivationEvaluationResult {
  uid: string;
  lifecycleStatus: CanonicalAccountLifecycleStatus;
  eligibleForActivation: boolean;
  eligibleForAutoActivation: boolean;
  uidConsistent: boolean;
  passedCount: number;
  totalCount: number;
  failedChecks: EssentialActivationCheckKey[];
  essentialChecks: ActivationCheckItem[];
  postActivationChecks: ActivationCheckItem[];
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

const BLOCKING_RESTRICTION_STATUSES = new Set([
  'TEMPORARILY_RESTRICTED',
  'SUSPENDED',
  'PERMANENTLY_BANNED',
  'UNDER_INVESTIGATION',
  'FULL_LOCK',
  'account_suspended',
  'account_banned',
  'permanent_ban',
  'temporary_suspension',
]);

function extractPolicyTimestamp(data: { acceptedAt?: unknown; acceptedAtIso?: string } | null): string | undefined {
  if (!data) return undefined;
  if (typeof data.acceptedAtIso === 'string' && data.acceptedAtIso) return data.acceptedAtIso;
  const ts = data.acceptedAt as { toDate?: () => Date } | undefined;
  if (ts && typeof ts.toDate === 'function') {
    try {
      return ts.toDate().toISOString();
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Evaluates ONLY the 5 essential activation requirements strictly from real Firestore records,
 * and separately evaluates post-activation review items (which NEVER block basic workplace access).
 * Missing users/{uid}/private/profile or optional fields never fail basic activation.
 */
export function evaluateActivationChecklist(params: {
  docId: string;
  profile: UserProfile | null;
  privateProfile: UserPrivateProfile | null;
  policyDocs: {
    termsExists: boolean;
    privacyExists: boolean;
    termsVersion?: string;
    privacyVersion?: string;
    termsAt?: string;
    privacyAt?: string;
  };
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
    hasActiveFullRestriction,
    restrictionReason,
  } = params;

  const isLegacy = isLegacyApprovedClient(profile);
  const uidValid = Boolean(docId && /^[a-zA-Z0-9_-]{3,128}$/.test(docId));
  const docUidMatches = Boolean(profile && profile.uid === docId);
  const privateUidMatches = Boolean(!privateProfile?.uid || privateProfile.uid === docId);
  const uidConsistent = uidValid && docUidMatches && privateUidMatches;

  const emailVerified = Boolean(
    params.firebaseEmailVerified !== undefined
      ? params.firebaseEmailVerified
      : profile?.emailVerified === true,
  );

  const displayNameOk = Boolean(profile && (profile.displayName || '').trim().length >= 2);
  const emailOk = Boolean(profile && (isLegacy || (profile.email || '').includes('@')));
  const basicIdentityOk = uidConsistent && displayNameOk && emailOk;

  const termsAccepted = Boolean(isLegacy || profile?.termsAccepted === true);
  const privacyAccepted = Boolean(isLegacy || profile?.privacyAccepted === true);
  const policiesAccepted = Boolean(
    isLegacy || (termsAccepted && privacyAccepted && policyDocs.termsExists && policyDocs.privacyExists),
  );

  const notSuspended = Boolean(
    profile && profile.status !== 'suspended' && profile.status !== 'disabled',
  );
  const notRejected = Boolean(profile && profile.approvalStatus !== 'rejected');
  const noSecurityRestriction = notSuspended && notRejected && !hasActiveFullRestriction;

  const essentialChecks: ActivationCheckItem[] = [
    {
      key: 'firebase_account',
      label: '1. Firebase Authentication Account',
      category: 'Identity',
      passed: uidConsistent,
      required: true,
      adminResolvable: false,
      detail: uidConsistent
        ? `UID ${docId} verified and consistent across records.`
        : !uidValid
          ? 'Invalid authenticated UID format.'
          : !docUidMatches
            ? `UID mismatch between auth (${docId}) and profile (${profile?.uid || 'missing'}).`
            : `Private profile UID mismatch (${privateProfile?.uid || 'unknown'}).`,
      timestampIso: profile?.registrationSubmittedAt || undefined,
    },
    {
      key: 'email_verified',
      label: '2. Email Address Verified',
      category: 'Identity',
      passed: emailVerified,
      required: true,
      adminResolvable: false,
      detail: emailVerified
        ? 'Verified via Firebase Authentication.'
        : 'Client must open the verification link sent to their email address.',
      timestampIso: profile?.emailVerifiedAt || undefined,
    },
    {
      key: 'basic_identity',
      label: '3. Basic Client Identity Saved',
      category: 'Identity',
      passed: basicIdentityOk,
      required: true,
      adminResolvable: true,
      detail: basicIdentityOk
        ? `Main profile users/${docId} contains required name and email.`
        : !profile
          ? `Main profile document users/${docId} not found.`
          : 'Full name or email address missing in main user document.',
      timestampIso: profile?.registrationSubmittedAt || undefined,
    },
    {
      key: 'policies_accepted',
      label: '4. Terms & Privacy Accepted',
      category: 'Policies',
      passed: policiesAccepted,
      required: true,
      adminResolvable: false,
      detail: policiesAccepted
        ? policyDocs.termsExists && policyDocs.privacyExists
          ? 'Immutable policy acceptance records verified with versions and timestamps.'
          : 'Terms and Privacy Policy accepted with recorded versions and timestamps.'
        : 'Terms and Privacy Policy acceptance with version and timestamp is missing.',
      timestampIso:
        profile?.termsAcceptedAt ||
        policyDocs.termsAt ||
        profile?.privacyAcceptedAt ||
        policyDocs.privacyAt ||
        undefined,
    },
    {
      key: 'no_security_restriction',
      label: '5. No Security Restriction or Suspension',
      category: 'Security',
      passed: noSecurityRestriction,
      required: true,
      adminResolvable: true,
      detail: !notSuspended
        ? `Account is currently ${profile?.status || 'suspended'}.`
        : !notRejected
          ? 'Account registration was rejected.'
          : hasActiveFullRestriction
            ? `Active security restriction: ${restrictionReason || 'compliance hold'}.`
            : 'No active suspension or security restriction.',
    },
  ];

  // Separate Post-Activation Review items (NEVER block basic workplace access)
  const detailedComplete = Boolean(
    profile &&
      (profile.country || '').trim().length >= 2 &&
      (profile.city || '').trim().length >= 1 &&
      (profile.handle || '').trim().length >= 2,
  );
  const phoneProvided = isValidPhoneNumber(privateProfile?.phone);
  const phoneVerStatus =
    profile?.phoneVerified || profile?.phoneVerificationStatus === 'verified'
      ? 'verified'
      : profile?.phoneVerificationStatus || 'unverified';
  const docsStatus = profile?.supportingDocsStatus || 'not_required';
  const adminReviewStatus =
    profile?.postActivationReviewStatus ||
    (isLegacy || profile?.approvalStatus === 'approved' ? 'completed' : 'pending');

  const postActivationChecks: ActivationCheckItem[] = [
    {
      key: 'detailed_profile',
      label: 'Detailed Profile Completeness',
      category: 'Post-Activation Review',
      passed: detailedComplete,
      required: false,
      adminResolvable: false,
      status: detailedComplete ? 'complete' : 'incomplete',
      detail: detailedComplete
        ? 'Country, city, and username completed.'
        : 'Optional details can be completed inside the client workplace.',
    },
    {
      key: 'phone_provided',
      label: 'Private Phone Record',
      category: 'Post-Activation Review',
      passed: phoneProvided,
      required: false,
      adminResolvable: false,
      status: phoneProvided ? 'provided' : 'missing',
      detail: phoneProvided
        ? 'Phone number saved in private profile.'
        : privateProfile
          ? 'Phone number not yet provided (optional for basic access).'
          : 'Private profile not created yet (optional until payout/sensitive services).',
    },
    {
      key: 'phone_verification',
      label: 'Phone Verification (Sensitive Services)',
      category: 'Post-Activation Review',
      passed: phoneVerStatus === 'verified',
      required: false,
      adminResolvable: true,
      status: phoneVerStatus,
      detail:
        phoneVerStatus === 'verified'
          ? 'Phone number verified by administration.'
          : 'Required before sensitive actions such as withdrawals/payouts.',
    },
    {
      key: 'supporting_documents',
      label: 'Supporting Documents',
      category: 'Post-Activation Review',
      passed: docsStatus === 'not_required' || docsStatus === 'verified',
      required: false,
      adminResolvable: true,
      status: docsStatus,
      detail:
        docsStatus === 'not_required'
          ? 'No supporting documents currently required.'
          : docsStatus === 'verified'
            ? 'Supporting documents verified.'
            : `Document status: ${docsStatus}.`,
    },
    {
      key: 'admin_review',
      label: 'Administrator Post-Activation Review',
      category: 'Post-Activation Review',
      passed: adminReviewStatus === 'completed' || isLegacy || profile?.approvalStatus === 'approved',
      required: false,
      adminResolvable: true,
      status: adminReviewStatus,
      detail:
        adminReviewStatus === 'completed' || isLegacy || profile?.approvalStatus === 'approved'
          ? 'Post-activation administrator review completed.'
          : 'Routine review occurs after activation without blocking workplace entry.',
      timestampIso: profile?.postActivationReviewedAt || profile?.approvedAt || undefined,
    },
  ];

  const failedChecks = essentialChecks
    .filter((c) => !c.passed)
    .map((c) => c.key as EssentialActivationCheckKey);

  const lifecycleStatus = computeAccountLifecycleStatus({
    accountExists: Boolean(profile?.uid),
    emailVerified,
    basicIdentitySaved: basicIdentityOk,
    policiesAccepted,
    registrationComplete: Boolean(profile?.onboardingComplete),
    adminApproved:
      Boolean(profile && (profile.role !== 'client' || isLegacy || profile.approvalStatus === 'approved')),
    notSuspended: notSuspended && !hasActiveFullRestriction,
    notRejected,
    approvalStatus: profile?.approvalStatus,
    storedLifecycleStatus: profile?.accountLifecycleStatus,
    postActivationReviewStatus: profile?.postActivationReviewStatus,
    isLegacy,
  });

  const eligibleForAutoActivation =
    failedChecks.length === 0 &&
    noSecurityRestriction &&
    lifecycleStatus !== 'CORRECTION_REQUIRED';

  return {
    uid: docId,
    lifecycleStatus,
    eligibleForActivation: eligibleForAutoActivation,
    eligibleForAutoActivation,
    uidConsistent,
    passedCount: essentialChecks.filter((c) => c.passed).length,
    totalCount: essentialChecks.length,
    failedChecks,
    essentialChecks,
    postActivationChecks,
    checks: [...essentialChecks, ...postActivationChecks],
    evaluatedAtIso: new Date().toISOString(),
    backendVerified: Boolean(params.backendVerified),
  };
}

/**
 * Loads live Firestore documents needed to inspect a client's 5 essential checks
 * and post-activation review state.
 * Fixes:
 * 1) Uses double-underscore `__` policyAcceptances doc ID (with safe single-underscore fallback).
 * 2) Queries clientRestrictions using `clientUid` (matching actual schema).
 * 3) Treats users/{uid}/private/profile as optional rather than fatal.
 */
export async function loadClientActivationBundle(clientUid: string): Promise<{
  profile: UserProfile | null;
  privateProfile: UserPrivateProfile | null;
  policyDocs: {
    termsExists: boolean;
    privacyExists: boolean;
    termsVersion?: string;
    privacyVersion?: string;
    termsAt?: string;
    privacyAt?: string;
  };
  membership: ClientMembershipRecord | null;
  membershipSettings: MembershipSettings;
  hasActiveFullRestriction: boolean;
  restrictionReason?: string;
  links: WorkplaceAccessLinkRecord[];
}> {
  const [userSnap, privSnap, memSnap, memSettings, restSnap, linksSnap] =
    await Promise.all([
      getDoc(doc(db, 'users', clientUid)).catch(() => null),
      getDoc(doc(db, 'users', clientUid, 'private', 'profile')).catch(() => null),
      getDoc(doc(db, 'clientMemberships', clientUid)).catch(() => null),
      loadMembershipSettings(),
      getDocs(
        query(collection(db, 'clientRestrictions'), where('clientUid', '==', clientUid), limit(20)),
      ).catch(() => null),
      getDocs(
        query(collection(db, 'workplaceAccessLinks'), where('clientUid', '==', clientUid), limit(30)),
      ).catch(() => null),
    ]);

  const profile = userSnap && userSnap.exists() ? (userSnap.data() as UserProfile) : null;
  const termsVersion = profile?.termsVersion || POLICY_DEFAULT_VERSION;
  const privacyVersion = profile?.privacyVersion || POLICY_DEFAULT_VERSION;

  // Read policy acceptances using canonical double-underscore doc ID (with legacy fallback)
  const [termsPrimary, privacyPrimary] = await Promise.all([
    getDoc(doc(db, 'policyAcceptances', buildAcceptanceDocId(clientUid, 'TP-GEN-001', termsVersion))).catch(() => null),
    getDoc(doc(db, 'policyAcceptances', buildAcceptanceDocId(clientUid, 'TP-GEN-002', privacyVersion))).catch(() => null),
  ]);

  let termsSnap = termsPrimary && termsPrimary.exists() ? termsPrimary : null;
  let privacySnap = privacyPrimary && privacyPrimary.exists() ? privacyPrimary : null;

  if (!termsSnap) {
    const legacyTerms = await getDoc(
      doc(db, 'policyAcceptances', `${clientUid}_TP-GEN-001_${termsVersion}`),
    ).catch(() => null);
    if (legacyTerms && legacyTerms.exists()) termsSnap = legacyTerms;
  }
  if (!privacySnap) {
    const legacyPrivacy = await getDoc(
      doc(db, 'policyAcceptances', `${clientUid}_TP-GEN-002_${privacyVersion}`),
    ).catch(() => null);
    if (legacyPrivacy && legacyPrivacy.exists()) privacySnap = legacyPrivacy;
  }

  let hasActiveFullRestriction = false;
  let restrictionReason: string | undefined;
  if (restSnap) {
    for (const d of restSnap.docs) {
      const data = d.data() as { active?: boolean; status?: string; clientVisibleReason?: string };
      if (data.active !== false && data.status && BLOCKING_RESTRICTION_STATUSES.has(data.status)) {
        hasActiveFullRestriction = true;
        restrictionReason = data.clientVisibleReason || data.status;
        break;
      }
    }
  }

  const termsData = termsSnap
    ? (termsSnap.data() as { userId?: string; policyVersion?: string; version?: string; status?: string; acceptedAt?: unknown; acceptedAtIso?: string })
    : null;
  const privacyData = privacySnap
    ? (privacySnap.data() as { userId?: string; policyVersion?: string; version?: string; status?: string; acceptedAt?: unknown; acceptedAtIso?: string })
    : null;

  const links: WorkplaceAccessLinkRecord[] = linksSnap
    ? linksSnap.docs
        .map((d) => d.data() as WorkplaceAccessLinkRecord)
        .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''))
    : [];

  return {
    profile,
    privateProfile: privSnap && privSnap.exists() ? (privSnap.data() as UserPrivateProfile) : null,
    policyDocs: {
      termsExists: Boolean(
        termsData &&
          termsData.status === 'accepted' &&
          (!termsData.userId || termsData.userId === clientUid) &&
          (termsData.policyVersion || termsData.version) &&
          extractPolicyTimestamp(termsData),
      ),
      privacyExists: Boolean(
        privacyData &&
          privacyData.status === 'accepted' &&
          (!privacyData.userId || privacyData.userId === clientUid) &&
          (privacyData.policyVersion || privacyData.version) &&
          extractPolicyTimestamp(privacyData),
      ),
      termsVersion: termsData?.policyVersion || termsData?.version,
      privacyVersion: privacyData?.policyVersion || privacyData?.version,
      termsAt: extractPolicyTimestamp(termsData),
      privacyAt: extractPolicyTimestamp(privacyData),
    },
    membership: memSnap && memSnap.exists() ? (memSnap.data() as ClientMembershipRecord) : null,
    membershipSettings: memSettings,
    hasActiveFullRestriction,
    restrictionReason,
    links,
  };
}

/**
 * Records persistent immutable Terms (TP-GEN-001) and Privacy (TP-GEN-002) acceptance
 * records via the verified backend endpoint POST /api/activation/record-policies.
 * Used both during registration and to safely complete missing acceptances on existing accounts.
 */
export async function recordClientPoliciesViaBackend(params: {
  termsVersion?: string;
  privacyVersion?: string;
  event?: 'registration' | 'reacceptance' | 'manual';
}): Promise<{
  recorded: boolean;
  termsVersion?: string;
  privacyVersion?: string;
  acceptedAtIso?: string;
  error?: string;
}> {
  try {
    const res = await authedFetch('/api/activation/record-policies', {
      method: 'POST',
      body: JSON.stringify({
        termsAccepted: true,
        privacyAccepted: true,
        termsVersion: params.termsVersion || POLICY_DEFAULT_VERSION,
        privacyVersion: params.privacyVersion || POLICY_DEFAULT_VERSION,
        event: params.event || 'reacceptance',
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      recorded?: boolean;
      termsVersion?: string;
      privacyVersion?: string;
      acceptedAtIso?: string;
      error?: string;
    };
    if (!res.ok || !data.recorded) {
      return {
        recorded: false,
        error: data.error || 'Unable to record verified policy acceptance right now.',
      };
    }
    return {
      recorded: true,
      termsVersion: data.termsVersion,
      privacyVersion: data.privacyVersion,
      acceptedAtIso: data.acceptedAtIso,
    };
  } catch (err) {
    return {
      recorded: false,
      error: err instanceof Error ? err.message : 'Network error recording policy acceptance.',
    };
  }
}

export type ManualReviewAction =
  | 'mark_under_review'
  | 'add_note'
  | 'request_info'
  | 'activate'
  | 'reject'
  | 'suspend'
  | 'reactivate'
  | 'override_decision';

export async function assignClientReviewer(params: {
  clientUid: string;
  reviewerUid: string | null;
  markUnderReview?: boolean;
}): Promise<{
  ok: boolean;
  assignedReviewerUid?: string;
  assignedReviewerName?: string;
  assignedReviewerEmail?: string;
  accountLifecycleStatus?: string;
  error?: string;
}> {
  try {
    const res = await authedFetch('/api/activation/assign-reviewer', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      assignedReviewerUid?: string;
      assignedReviewerName?: string;
      assignedReviewerEmail?: string;
      accountLifecycleStatus?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `Failed to assign reviewer (HTTP ${res.status}).` };
    }
    return {
      ok: true,
      assignedReviewerUid: data.assignedReviewerUid,
      assignedReviewerName: data.assignedReviewerName,
      assignedReviewerEmail: data.assignedReviewerEmail,
      accountLifecycleStatus: data.accountLifecycleStatus,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error assigning reviewer.' };
  }
}

export async function performManualActivationAction(params: {
  clientUid: string;
  action: ManualReviewAction;
  note?: string;
  internalNotes?: string;
  reason?: string;
  requestedItems?: string[];
  overrideTargetStatus?: 'pending_activation' | 'under_review' | 'information_required' | 'active' | 'rejected';
}): Promise<{
  ok: boolean;
  idempotent?: boolean;
  alreadyActive?: boolean;
  previousStatus?: string;
  accountLifecycleStatus?: string;
  onboardingTriggerId?: string;
  error?: string;
}> {
  try {
    const res = await authedFetch('/api/activation/review-action', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      idempotent?: boolean;
      alreadyActive?: boolean;
      previousStatus?: string;
      accountLifecycleStatus?: string;
      onboardingTriggerId?: string;
      error?: string;
      detail?: string;
    };
    if (!res.ok || !data.ok) {
      const msg = [data.error || `Action failed (HTTP ${res.status}).`, data.detail].filter(Boolean).join(' — ');
      return { ok: false, error: msg };
    }
    return {
      ok: true,
      idempotent: data.idempotent,
      alreadyActive: data.alreadyActive,
      previousStatus: data.previousStatus,
      accountLifecycleStatus: data.accountLifecycleStatus,
      onboardingTriggerId: data.onboardingTriggerId,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error submitting activation action.' };
  }
}

export async function migrateLegacyClientStatuses(): Promise<{
  ok: boolean;
  scanned?: number;
  alreadyCanonical?: number;
  preservedActive?: number;
  movedToPending?: number;
  failed?: number;
  error?: string;
}> {
  try {
    const res = await authedFetch('/api/activation/migrate-statuses', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      scanned?: number;
      alreadyCanonical?: number;
      preservedActive?: number;
      movedToPending?: number;
      failed?: number;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `Migration failed (HTTP ${res.status}).` };
    }
    return { ...data, ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error running status migration.' };
  }
}

/**
 * Authorised backend transition for Post-Activation Client Review actions.
 */
export async function performAdminPostActivationTransition(params: {
  actor: { uid: string; email: string };
  client: UserProfile;
  action:
    | 'verify_review'
    | 'request_info'
    | 'verify_phone'
    | 'reject_phone'
    | 'update_docs'
    | 'request_corrections'
    | 'suspend'
    | 'reinstate'
    | 'recover_legacy';
  note?: string;
  requestedItems?: string[];
  docsStatus?: 'not_required' | 'pending' | 'submitted' | 'verified' | 'rejected';
}): Promise<{ ok: boolean; lifecycleStatus: string; message: string }> {
  const res = await authedFetch('/api/activation/admin-transition', {
    method: 'POST',
    body: JSON.stringify({
      clientUid: params.client.uid,
      action: params.action,
      note: (params.note || '').trim().slice(0, 500),
      requestedItems: params.requestedItems,
      docsStatus: params.docsStatus,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    lifecycleStatus?: string;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Failed to apply authorised status transition.');
  }

  // Record immutable audit log + client notification (non-blocking if notification already handled)
  try {
    const batch = writeBatch(db);
    attachAuditLog(batch, {
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      action: `POST_ACTIVATION_${params.action.toUpperCase()}`,
      targetType: 'client_activation',
      targetId: params.client.uid,
      summary: `Admin action "${params.action}" on ${params.client.displayName} (${getRegistrationReference(params.client)}) -> lifecycle=${data.lifecycleStatus || 'unchanged'}.`,
      previousValue: `lifecycle=${params.client.accountLifecycleStatus || params.client.approvalStatus || 'pending'}`,
      newValue: `lifecycle=${data.lifecycleStatus || 'updated'}`,
      reason: (params.note || params.action).trim().slice(0, 400),
      result: 'success',
      relatedRecordId: params.client.uid,
    });

    if (
      params.action === 'verify_review' ||
      params.action === 'request_info' ||
      params.action === 'request_corrections' ||
      params.action === 'verify_phone' ||
      params.action === 'suspend' ||
      params.action === 'reinstate'
    ) {
      const notifId = `ntf_par_${params.client.uid}_${Date.now().toString(36)}`.slice(0, 128);
      const titles: Record<string, string> = {
        verify_review: 'Account Post-Activation Review Completed',
        request_info: 'Additional Profile Information Requested',
        request_corrections: 'Account Correction Requested',
        verify_phone: 'Phone Number Verified',
        suspend: 'Account Access Restricted',
        reinstate: 'Account Reinstated',
      };
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: params.client.uid,
        targetRole: 'user',
        title: titles[params.action] || 'Account Review Update',
        message: (params.note || `Your account review status has been updated (${params.action.replace(/_/g, ' ')}).`).slice(0, 400),
        category: params.action === 'suspend' ? 'security' : 'system',
        read: false,
        createdBy: params.actor.email.slice(0, 160),
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch {
    // Non-blocking audit/notification write after committed server transition
  }

  return {
    ok: true,
    lifecycleStatus: data.lifecycleStatus || 'ACTIVE_REVIEW_PENDING',
    message: `Account updated successfully (${data.lifecycleStatus || params.action}).`,
  };
}

/**
 * Triggers server-side activation validation then completes review to ACTIVE_VERIFIED
 * once all 5 essential requirements pass independently on the backend.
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
      message: data.error || 'Account did not satisfy all five essential activation requirements.',
      failedChecks: data.failedChecks || [],
    };
  }

  const nowIso = data.activatedAtIso || new Date().toISOString();
  const history = appendHistoryEntry(params.client.registrationHistory, {
    stage: 'active_verified',
    title: 'Account Verified (Backend Confirmed)',
    detail: `Verified by ${params.actor.email}. All five essential requirements confirmed on server. Receipt: ${(data.receipt || '').slice(0, 12)}.`,
    actorEmail: params.actor.email,
    timestampIso: nowIso,
  });

  const batch = writeBatch(db);
  batch.update(doc(db, 'users', params.client.uid), {
    approvalStatus: 'approved',
    status: 'active',
    accountLifecycleStatus: 'ACTIVE_VERIFIED',
    postActivationReviewStatus: 'completed',
    postActivationReviewedAt: nowIso,
    postActivationReviewedBy: params.actor.email.slice(0, 160),
    approvedAt: params.client.approvedAt || nowIso,
    approvedBy: params.client.approvedBy || params.actor.email.slice(0, 160),
    activatedAt: params.client.activatedAt || nowIso,
    workplaceAccessGrantedAt: params.client.workplaceAccessGrantedAt || nowIso,
    correctionRequest: null,
    missingInfoRequest: null,
    statusReason: (params.note || 'Verified after backend check of five essential requirements').trim().slice(0, 400),
    registrationHistory: history,
    updatedAt: serverTimestamp(),
  });

  const notifId = `ntf_act_${params.client.uid}_${Date.now().toString(36)}`.slice(0, 128);
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: params.client.uid,
    targetRole: 'user',
    title: 'Account Verification Complete',
    message:
      'Your post-activation review is complete and your TASKPAY.COM account is now fully verified.',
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
    summary: `Verified ${params.client.displayName} (${getRegistrationReference(params.client)}) after server verified the 5 essential requirements. Receipt ${(data.receipt || '').slice(0, 12)}.`,
    previousValue: `lifecycle=${params.client.accountLifecycleStatus || params.client.approvalStatus || 'pending'}`,
    newValue: 'lifecycle=ACTIVE_VERIFIED, status=active, approval=approved',
    reason: (params.note || 'All essential checks passed').trim().slice(0, 400),
    result: 'success',
    relatedRecordId: params.client.uid,
  });

  await batch.commit();
  return {
    activated: true,
    message: 'Client account verified successfully. Status is now ACTIVE_VERIFIED.',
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
  if (params.client.emailVerified && params.client.termsAccepted && params.client.privacyAccepted && !params.client.recoveryMigratedAt) {
    userPatch.recoveryMigratedAt = nowIso;
    repaired.push('Marked legacy record checked for recovery');
  }

  if (Object.keys(userPatch).length > 0) {
    userPatch.registrationHistory = appendHistoryEntry(params.client.registrationHistory, {
      stage: params.client.accountLifecycleStatus || params.client.approvalStatus || 'pending',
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
    repaired.push('Initialized optional private profile record');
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
  const forbidden = new Set(['firebase_account', 'email_verified', 'uid_consistency', 'basic_identity', 'policies_accepted']);
  if (forbidden.has(params.requirementKey)) {
    throw new Error('Firebase authentication, email verification, basic identity, policy consent, and UID integrity cannot be bypassed via exception.');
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
  const notifId = `ntf_ver_${params.client.uid}_${Date.now().toString(36)}`.slice(0, 128);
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
