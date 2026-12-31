import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import { attachAuditLog } from './audit';
import { makeId } from './format';
import { computeEffectiveMembershipStatus, loadMembershipSettings } from './membership';
import { qualifyAndRewardReferralAtomic } from './referrals';
import { normalizeUsername } from '../config/locations';
import type { UserPrivateProfile, UserProfile } from '../types';
import type { ClientMembershipRecord, MembershipSettings } from '../types/membershipReferral';
import type {
  AccountLifecycleStatus,
  ActivationRequirementState,
  ComputedRegistrationState,
  CorrectableFieldSpec,
  CorrectionRequestInfo,
  RegistrationHistoryEntry,
  RegistrationStageStatus,
  RegistrationTrackerStep,
  WorkplaceAccessCondition,
} from '../types/registration';

export const WORKPLACE_ACTIVATION_WELCOME_TITLE = 'Welcome to TASKPAY.COM!';
export const WORKPLACE_ACTIVATION_WELCOME_BODY =
  'Your client account has been successfully verified and approved. Your workplace is now active. You can now access your client dashboard and available services.';

export const ACCOUNT_LIFECYCLE_LABELS: Record<AccountLifecycleStatus, string> = {
  PENDING_EMAIL_VERIFICATION: 'Pending Email Verification',
  PENDING_ADMIN_APPROVAL: 'Pending Admin Approval',
  APPROVED: 'Approved (Activation Pending)',
  ACTIVE: 'Active',
  REJECTED: 'Rejected',
  SUSPENDED: 'Suspended',
  CORRECTION_REQUIRED: 'Correction Required',
};

/**
 * Single authoritative account lifecycle state evaluator.
 * An account becomes ACTIVE ONLY when all required conditions are satisfied:
 * account exists, registration complete, email verified, administrator approved,
 * activation satisfied, not suspended/disabled, and not rejected.
 * Never confuses APPROVED (approved while activation is still outstanding) with ACTIVE.
 */
export function computeAccountLifecycleStatus(params: {
  accountExists: boolean;
  emailVerified: boolean;
  registrationComplete: boolean;
  adminApproved: boolean;
  activationSatisfied: boolean;
  notSuspended: boolean;
  notRejected: boolean;
  approvalStatus?: string;
}): AccountLifecycleStatus {
  if (!params.notSuspended) return 'SUSPENDED';
  if (!params.notRejected || params.approvalStatus === 'rejected') return 'REJECTED';
  if (!params.emailVerified) return 'PENDING_EMAIL_VERIFICATION';
  if (params.approvalStatus === 'changes_requested') return 'CORRECTION_REQUIRED';
  if (!params.accountExists || !params.registrationComplete) return 'PENDING_ADMIN_APPROVAL';
  if (!params.adminApproved) return 'PENDING_ADMIN_APPROVAL';
  if (!params.activationSatisfied) return 'APPROVED';
  return 'ACTIVE';
}

export function purgeStaleRegistrationStorage(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`taskpaycom_reg_draft_${uid}`);
    window.localStorage.removeItem('taskpaycom_pending_ref');
  } catch {
    // ignore storage errors
  }
  try {
    window.sessionStorage.removeItem(`tp_reg_success_${uid}`);
  } catch {
    // ignore storage errors
  }
}

export const CORRECTABLE_FIELDS: CorrectableFieldSpec[] = [
  { key: 'displayName', label: 'Full Legal Name', target: 'public', inputType: 'text', section: 'Personal', required: true },
  { key: 'preferredName', label: 'Preferred Name', target: 'public', inputType: 'text', section: 'Personal' },
  { key: 'phone', label: 'Primary Phone Number', target: 'private', inputType: 'tel', section: 'Personal', required: true },
  { key: 'altPhone', label: 'Alternative Phone Number', target: 'private', inputType: 'tel', section: 'Personal' },
  { key: 'country', label: 'Country', target: 'public', inputType: 'text', section: 'Location', required: true },
  { key: 'county', label: 'County / State / Region', target: 'public', inputType: 'text', section: 'Location', required: true },
  { key: 'city', label: 'Town / City', target: 'public', inputType: 'text', section: 'Location', required: true },
  { key: 'postalAddress', label: 'Postal Address', target: 'private', inputType: 'text', section: 'Location' },
  { key: 'handle', label: 'Unique Username', target: 'public', inputType: 'text', section: 'Account', required: true },
  { key: 'occupation', label: 'Occupation / Area of Activity', target: 'public', inputType: 'text', section: 'Profile' },
  { key: 'joinReason', label: 'Reason for Joining', target: 'public', inputType: 'textarea', section: 'Profile' },
  { key: 'preferredContact', label: 'Preferred Contact Method', target: 'public', inputType: 'select', section: 'Profile' },
  { key: 'businessName', label: 'Business / Organization Name', target: 'public', inputType: 'text', section: 'Profile' },
  { key: 'businessCategory', label: 'Business Category', target: 'public', inputType: 'text', section: 'Profile' },
  { key: 'businessPhone', label: 'Business Phone', target: 'private', inputType: 'tel', section: 'Profile' },
  { key: 'businessEmail', label: 'Business Email', target: 'private', inputType: 'email', section: 'Profile' },
  { key: 'businessLocation', label: 'Business Location', target: 'public', inputType: 'text', section: 'Profile' },
  { key: 'businessWebsite', label: 'Business Website', target: 'public', inputType: 'url', section: 'Profile' },
  { key: 'businessRegNumber', label: 'Business Registration Number', target: 'public', inputType: 'text', section: 'Profile' },
];

export const REGISTRATION_STATUS_META: Record<
  RegistrationStageStatus,
  { label: string; badgeTone: string; description: string }
> = {
  incomplete: {
    label: 'Registration Incomplete',
    badgeTone: 'bg-white/10 text-[#CBD5E1] border-white/15',
    description: 'Complete all five registration steps to submit your client account for review.',
  },
  submitted: {
    label: 'Submitted',
    badgeTone: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
    description: 'Your registration has been submitted and is entering the verification queue.',
  },
  pending_email_verification: {
    label: 'Pending Email Verification',
    badgeTone: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    description: 'Please open the verification link sent to your email address to verify your TASKPAY.COM account.',
  },
  email_verified: {
    label: 'Email Verified',
    badgeTone: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
    description: 'Your email address is verified. Your registration is queued for administrator review.',
  },
  pending_admin_review: {
    label: 'Pending Admin Review',
    badgeTone: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
    description: 'Our administration team is reviewing your submitted registration details.',
  },
  corrections_requested: {
    label: 'Corrections Requested',
    badgeTone: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    description: 'An administrator requested updates to specific fields before approval. Update and resubmit below.',
  },
  resubmitted: {
    label: 'Resubmitted for Review',
    badgeTone: 'bg-[#8B5CF6]/15 text-[#C4B5FD] border-[#8B5CF6]/30',
    description: 'Your requested corrections have been resubmitted and are awaiting administrator re-review.',
  },
  approved_awaiting_activation: {
    label: 'Approved – Awaiting Activation Payment',
    badgeTone: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    description: 'Your registration is approved. Complete your monthly activation payment to unlock the Client Workplace.',
  },
  activation_payment_pending: {
    label: 'Activation Payment Pending',
    badgeTone: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
    description: 'Your activation payment reference is awaiting verified server-side Paystack confirmation.',
  },
  rejected: {
    label: 'Rejected',
    badgeTone: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    description: 'Your registration was not approved. Review the administrator note below or contact support.',
  },
  suspended: {
    label: 'Suspended',
    badgeTone: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    description: 'Your account access has been temporarily suspended. Contact support for assistance.',
  },
  activated: {
    label: 'Fully Activated',
    badgeTone: 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30',
    description: 'All verification, approval, and activation requirements are satisfied. Welcome to your workplace.',
  },
};

export function generateRegistrationReference(uid: string): string {
  const year = new Date().getUTCFullYear();
  const token = uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase().padEnd(6, 'X');
  return `TPC-REG-${year}-${token}`;
}

export function getRegistrationReference(profile?: UserProfile | null): string {
  if (!profile) return '—';
  if (profile.registrationReference) return profile.registrationReference;
  return generateRegistrationReference(profile.uid);
}

/**
 * Legacy approved/active client accounts created before the registration workflow
 * fields were added must continue accessing their workspace uninterrupted.
 */
export function isLegacyApprovedClient(profile?: UserProfile | null): boolean {
  if (!profile) return false;
  return (
    profile.role === 'client' &&
    profile.onboardingComplete === true &&
    profile.status === 'active' &&
    !profile.approvalStatus &&
    !profile.registrationSubmittedAt
  );
}

export function appendHistoryEntry(
  existing: RegistrationHistoryEntry[] | undefined,
  entry: Omit<RegistrationHistoryEntry, 'id' | 'timestampIso'> & { timestampIso?: string },
): RegistrationHistoryEntry[] {
  const next: RegistrationHistoryEntry = {
    id: makeId('regh'),
    stage: entry.stage,
    title: entry.title.slice(0, 120),
    detail: entry.detail.slice(0, 320),
    actorEmail: entry.actorEmail.slice(0, 160),
    timestampIso: entry.timestampIso || new Date().toISOString(),
  };
  return [...(Array.isArray(existing) ? existing : []).slice(-29), next];
}

export function computeRegistrationState(params: {
  firebaseEmailVerified: boolean;
  profile: UserProfile | null;
  membership: ClientMembershipRecord | null;
  membershipSettings: MembershipSettings | null;
}): ComputedRegistrationState {
  const { firebaseEmailVerified, profile, membership, membershipSettings } = params;
  const settings = membershipSettings;
  const activationRequired = settings ? settings.activationRequired : false;
  const feeLabel = settings
    ? `${settings.currency} ${Number(settings.monthlyFee).toLocaleString()}/month`
    : 'KES 96/month';

  let activationState: ActivationRequirementState = 'not_required';
  let activationSatisfied = true;

  if (activationRequired) {
    if (settings) {
      const eff = computeEffectiveMembershipStatus(
        membership,
        settings,
        profile?.registrationSubmittedAt || undefined,
      );
      if (eff.status === 'ACTIVE' || eff.status === 'EXPIRING_SOON') {
        activationState = 'active';
        activationSatisfied = true;
      } else if (eff.status === 'ADMIN_EXEMPT') {
        activationState = 'exempt';
        activationSatisfied = true;
      } else if (eff.status === 'EXEMPT_OFF') {
        activationState = 'not_required';
        activationSatisfied = true;
      } else if (eff.status === 'PAYMENT_PENDING') {
        activationState = 'pending_verification';
        activationSatisfied = false;
      } else if (eff.status === 'EXPIRED') {
        activationState = 'expired';
        activationSatisfied = false;
      } else {
        activationState = 'awaiting_payment';
        activationSatisfied = false;
      }
    } else if (profile?.activationPaid === true) {
      activationState = 'active';
      activationSatisfied = true;
    } else {
      activationState = 'awaiting_payment';
      activationSatisfied = false;
    }
  } else {
    activationState = 'not_required';
    activationSatisfied = true;
  }

  const isLegacy = isLegacyApprovedClient(profile);
  // Strictly honor live Firebase Auth verification state when known; fall back to profile flag
  // only when the profile record itself is verified and not contradicted by a false Auth state.
  const emailVerified = Boolean(firebaseEmailVerified || (profile?.role !== 'client' && profile?.emailVerified === true));
  const accountExists = Boolean(profile?.uid);
  const registrationComplete = Boolean(profile?.onboardingComplete);
  const notSuspended = Boolean(profile && profile.status !== 'suspended' && profile.status !== 'disabled');
  const notRejected = Boolean(profile && profile.approvalStatus !== 'rejected');
  const adminApproved = Boolean(
    profile &&
      (profile.role !== 'client' ||
        isLegacy ||
        profile.approvalStatus === 'approved'),
  );

  // Legacy active clients keep uninterrupted access even if new monthly activation records aren't present
  const effectiveActivationOk = isLegacy ? true : activationSatisfied;

  const conditions: WorkplaceAccessCondition[] = [
    {
      key: 'account_exists',
      label: 'Registered account exists',
      passed: accountExists,
      detail: accountExists ? 'Verified Firebase Auth UID linked to client record.' : 'Account record not found.',
    },
    {
      key: 'email_verified',
      label: 'Email address verified',
      passed: emailVerified,
      detail: emailVerified
        ? 'Email confirmed via Firebase Authentication.'
        : 'Open the verification link sent to your email address.',
    },
    {
      key: 'registration_complete',
      label: 'Registration form completed',
      passed: registrationComplete,
      detail: registrationComplete
        ? 'All 5 registration steps submitted.'
        : 'Complete all 5 onboarding steps.',
    },
    {
      key: 'admin_approved',
      label: 'Administrator approval granted',
      passed: adminApproved,
      detail: adminApproved
        ? isLegacy
          ? 'Existing approved legacy client account.'
          : 'Approved by TASKPAY.COM Administration.'
        : profile?.approvalStatus === 'changes_requested'
          ? 'Corrections requested before approval.'
          : profile?.approvalStatus === 'rejected'
            ? 'Registration was rejected by administration.'
            : 'Awaiting administrator review and approval.',
    },
    {
      key: 'activation_satisfied',
      label: 'Monthly account activation',
      passed: effectiveActivationOk,
      detail: !activationRequired
        ? 'Not Required (disabled by Super Admin settings).'
        : isLegacy && !activationSatisfied
          ? 'Legacy account access preserved; manage billing in Membership.'
          : activationState === 'active'
            ? `Active (${feeLabel}).`
            : activationState === 'exempt'
              ? 'Administrative exemption active.'
              : activationState === 'pending_verification'
                ? 'Payment submitted; awaiting verified server-side confirmation.'
                : activationState === 'expired'
                  ? `Renewal required (${feeLabel}).`
                  : `Required before workplace access (${feeLabel}).`,
    },
    {
      key: 'not_suspended',
      label: 'Account not suspended or disabled',
      passed: notSuspended,
      detail: notSuspended ? 'Account standing is clear.' : 'Account is currently suspended or disabled.',
    },
    {
      key: 'not_rejected',
      label: 'Registration not rejected',
      passed: notRejected,
      detail: notRejected ? 'No rejection on file.' : 'Registration was rejected.',
    },
  ];

  const workplaceGranted = conditions.every((c) => c.passed);

  let status: RegistrationStageStatus;
  if (!profile || !profile.onboardingComplete) {
    status = !emailVerified ? 'pending_email_verification' : 'incomplete';
  } else if (profile.status === 'suspended' || profile.status === 'disabled') {
    status = 'suspended';
  } else if (profile.approvalStatus === 'rejected') {
    status = 'rejected';
  } else if (!emailVerified) {
    status = 'pending_email_verification';
  } else if (profile.approvalStatus === 'changes_requested') {
    status = 'corrections_requested';
  } else if (!adminApproved) {
    if (profile.resubmittedAt && (!profile.correctionRequest || profile.correctionRequest.resubmittedAt)) {
      status = 'resubmitted';
    } else if (profile.emailVerifiedAt) {
      status = 'pending_admin_review';
    } else {
      status = 'email_verified';
    }
  } else if (!effectiveActivationOk) {
    status =
      activationState === 'pending_verification'
        ? 'activation_payment_pending'
        : 'approved_awaiting_activation';
  } else {
    status = 'activated';
  }

  const meta = REGISTRATION_STATUS_META[status];

  const steps: RegistrationTrackerStep[] = [
    {
      num: 1,
      key: 'account_created',
      title: 'Account Created',
      state: registrationComplete ? 'done' : 'active',
      detail: registrationComplete
        ? `Submitted (${getRegistrationReference(profile)})`
        : 'Complete all 5 registration steps',
      timestampIso: profile?.registrationSubmittedAt || undefined,
    },
    {
      num: 2,
      key: 'email_verification',
      title: 'Email Verification',
      state: emailVerified ? 'done' : registrationComplete ? 'active' : 'pending',
      detail: emailVerified
        ? 'Email confirmed via Firebase Auth'
        : 'Verify Your TASKPAY.COM Account via email link',
      timestampIso: profile?.emailVerifiedAt || undefined,
    },
    {
      num: 3,
      key: 'admin_review',
      title: 'Administrator Review',
      state:
        status === 'rejected' || status === 'suspended'
          ? 'error'
          : adminApproved
            ? 'done'
            : status === 'corrections_requested'
              ? 'active'
              : emailVerified && registrationComplete
                ? 'active'
                : 'pending',
      detail:
        status === 'rejected'
          ? profile?.rejectionReason || 'Not approved by administration'
          : status === 'suspended'
            ? profile?.suspensionReason || profile?.statusReason || 'Account suspended'
            : status === 'corrections_requested'
              ? 'Requested corrections awaiting resubmission'
              : status === 'resubmitted'
                ? 'Corrections resubmitted for review'
                : adminApproved
                  ? isLegacy
                    ? 'Approved (legacy client)'
                    : 'Approved by administration'
                  : 'Queued for review by TASKPAY.COM team',
      timestampIso: profile?.approvedAt || profile?.rejectedAt || profile?.resubmittedAt || undefined,
    },
    {
      num: 4,
      key: 'account_activation',
      title: 'Account Activation',
      state: !activationRequired
        ? 'not_required'
        : effectiveActivationOk
          ? 'done'
          : adminApproved
            ? 'active'
            : 'pending',
      detail: !activationRequired
        ? 'Not Required (waived in platform settings)'
        : effectiveActivationOk
          ? activationState === 'exempt'
            ? 'Administrative exemption granted'
            : `Active (${feeLabel})`
          : activationState === 'pending_verification'
            ? 'Awaiting verified Paystack confirmation'
            : activationState === 'expired'
              ? `Renewal required (${feeLabel})`
              : `Fee applies after approval (${feeLabel})`,
      timestampIso: membership?.paidAtIso || undefined,
    },
    {
      num: 5,
      key: 'workplace_access',
      title: 'Workplace Access',
      state: workplaceGranted ? 'done' : 'pending',
      detail: workplaceGranted
        ? 'Full Client Workplace access granted'
        : 'Unlocked after all requirements above pass',
      timestampIso: workplaceGranted ? profile?.workplaceAccessGrantedAt || profile?.approvedAt || undefined : undefined,
    },
  ];

  const registrationStatus: ComputedRegistrationState['statuses']['registrationStatus'] =
    status === 'suspended'
      ? 'suspended'
      : status === 'rejected'
        ? 'rejected'
        : status === 'corrections_requested'
          ? 'corrections_requested'
          : status === 'resubmitted'
            ? 'resubmitted'
            : registrationComplete
              ? 'submitted'
              : 'incomplete';

  const adminApprovalStatus: ComputedRegistrationState['statuses']['adminApprovalStatus'] =
    isLegacy
      ? 'legacy_approved'
      : profile?.approvalStatus === 'approved' || (profile && profile.role !== 'client')
        ? 'approved'
        : profile?.approvalStatus === 'changes_requested'
          ? 'changes_requested'
          : profile?.approvalStatus === 'rejected'
            ? 'rejected'
            : 'pending';

  const activationStatus: ComputedRegistrationState['statuses']['activationStatus'] =
    !activationRequired
      ? activationState === 'active'
        ? 'active'
        : 'off_waived'
      : activationState;

  const workplaceAccess: ComputedRegistrationState['statuses']['workplaceAccess'] =
    workplaceGranted
      ? 'granted'
      : !notSuspended
        ? 'blocked_suspended'
        : !notRejected
          ? 'blocked_rejected'
          : !registrationComplete
            ? 'blocked_incomplete'
            : !emailVerified
              ? 'blocked_verification'
              : profile?.approvalStatus === 'changes_requested'
                ? 'blocked_corrections'
                : !adminApproved
                  ? 'blocked_review'
                  : 'blocked_activation';

  const lifecycleStatus = computeAccountLifecycleStatus({
    accountExists,
    emailVerified,
    registrationComplete,
    adminApproved,
    activationSatisfied: effectiveActivationOk,
    notSuspended,
    notRejected,
    approvalStatus: profile?.approvalStatus,
  });

  return {
    status,
    lifecycleStatus,
    label: meta.label,
    description: meta.description,
    badgeTone: meta.badgeTone,
    isLegacy,
    activationState,
    activationFeeLabel: activationRequired ? feeLabel : 'Not Required (OFF)',
    workplaceGranted: workplaceGranted && lifecycleStatus === 'ACTIVE',
    statuses: {
      accountCreated: accountExists,
      emailVerified,
      registrationStatus,
      adminApprovalStatus,
      activationStatus,
      workplaceAccess,
    },
    conditions,
    steps,
  };
}

// ---------------------------------------------------------------------------
// Rate limiting for verification email resend (60s cooldown, max 5 per hour)
// ---------------------------------------------------------------------------

const RESEND_COOLDOWN_MS = 60_000;
const RESEND_WINDOW_MS = 60 * 60_000;
const MAX_RESENDS_PER_HOUR = 5;

function resendKey(uid: string): string {
  return `tp_email_resend_${uid}`;
}

export function getResendCooldownState(uid: string): {
  allowed: boolean;
  waitSeconds: number;
  remainingInHour: number;
} {
  if (!uid || typeof window === 'undefined') {
    return { allowed: true, waitSeconds: 0, remainingInHour: MAX_RESENDS_PER_HOUR };
  }
  try {
    const raw = window.localStorage.getItem(resendKey(uid));
    const list: number[] = raw ? (JSON.parse(raw) as number[]) : [];
    const now = Date.now();
    const recent = list.filter((ts) => now - ts < RESEND_WINDOW_MS);
    const last = recent.length > 0 ? Math.max(...recent) : 0;
    const cooldownLeft = last ? Math.max(0, Math.ceil((RESEND_COOLDOWN_MS - (now - last)) / 1000)) : 0;
    const remaining = Math.max(0, MAX_RESENDS_PER_HOUR - recent.length);
    if (remaining <= 0) {
      const oldest = Math.min(...recent);
      return {
        allowed: false,
        waitSeconds: Math.max(1, Math.ceil((RESEND_WINDOW_MS - (now - oldest)) / 1000)),
        remainingInHour: 0,
      };
    }
    return {
      allowed: cooldownLeft === 0,
      waitSeconds: cooldownLeft,
      remainingInHour: remaining,
    };
  } catch {
    return { allowed: true, waitSeconds: 0, remainingInHour: MAX_RESENDS_PER_HOUR };
  }
}

export function recordResendAttempt(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(resendKey(uid));
    const list: number[] = raw ? (JSON.parse(raw) as number[]) : [];
    const now = Date.now();
    const recent = list.filter((ts) => now - ts < RESEND_WINDOW_MS);
    recent.push(now);
    window.localStorage.setItem(resendKey(uid), JSON.stringify(recent));
  } catch {
    // ignore storage errors
  }
}

// ---------------------------------------------------------------------------
// Idempotent registration notifications (reuses `notifications` collection)
// ---------------------------------------------------------------------------

export async function emitAdminRegistrationAlert(params: {
  uid: string;
  event: 'submitted' | 'verified' | 'resubmitted';
  clientName: string;
  clientEmail: string;
  reference: string;
}): Promise<void> {
  const notifId = `ntf_reg_${params.uid}_${params.event}`.slice(0, 160);
  const titleMap = {
    submitted: 'New Client Registration Submitted',
    verified: 'Client Email Verified – Ready for Review',
    resubmitted: 'Client Corrections Resubmitted',
  };
  const msgMap = {
    submitted: `${params.clientName} (${params.clientEmail}) submitted registration ${params.reference}.`,
    verified: `${params.clientName} (${params.clientEmail}) verified their email for ${params.reference} and is ready for review.`,
    resubmitted: `${params.clientName} (${params.clientEmail}) resubmitted requested corrections for ${params.reference}.`,
  };
  try {
    await setDoc(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: params.uid,
      targetRole: 'admin',
      title: titleMap[params.event],
      message: msgMap[params.event].slice(0, 500),
      category: 'system',
      read: false,
      createdBy: 'registration_workflow',
      createdAt: serverTimestamp(),
    });
  } catch {
    // Best-effort; older deployed rules may block client-originated admin notifications
  }
}

export async function recordEmailVerifiedTimestamp(uid: string): Promise<void> {
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'users', uid), {
      emailVerified: true,
      emailVerifiedAt: nowIso,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if older rules don't list emailVerifiedAt yet
  }
}

export async function markWorkplaceWelcomeSeen(uid: string): Promise<void> {
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'users', uid), {
      workplaceWelcomeSeen: true,
      workplaceWelcomeSeenAt: nowIso,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Persist fallback locally so user isn't shown welcome repeatedly if rules are stale
  }
  try {
    window.localStorage.setItem(`tp_welcome_seen_${uid}`, '1');
  } catch {
    // ignore
  }
}

export function hasSeenWorkplaceWelcome(profile?: UserProfile | null): boolean {
  if (!profile) return true;
  if (profile.workplaceWelcomeSeen) return true;
  if (isLegacyApprovedClient(profile)) return true;
  try {
    return window.localStorage.getItem(`tp_welcome_seen_${profile.uid}`) === '1';
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Super Admin / Authorized Admin Workflow Actions (Atomic + Immutable Audit)
// ---------------------------------------------------------------------------

export interface RegAdminActor {
  uid: string;
  email: string;
}

export async function approveClientRegistration(params: {
  actor: RegAdminActor;
  client: UserProfile;
  note?: string;
}): Promise<{ activationRequired: boolean; referralResult?: string }> {
  const nowIso = new Date().toISOString();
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
  const needsActivation = memSettings.activationRequired && !eff.hasAccess;
  const emailVerified = Boolean(params.client.emailVerified);
  const registrationComplete = Boolean(params.client.onboardingComplete);
  const lifecycleStatus: AccountLifecycleStatus = computeAccountLifecycleStatus({
    accountExists: true,
    emailVerified,
    registrationComplete,
    adminApproved: true,
    activationSatisfied: !needsActivation,
    notSuspended: true,
    notRejected: true,
    approvalStatus: 'approved',
  });
  const canGrantWorkplace = lifecycleStatus === 'ACTIVE';

  const history = appendHistoryEntry(params.client.registrationHistory, {
    stage: canGrantWorkplace
      ? 'activated'
      : needsActivation
        ? 'approved_awaiting_activation'
        : !emailVerified
          ? 'pending_email_verification'
          : 'submitted',
    title: 'Registration Approved',
    detail: canGrantWorkplace
      ? `Approved by ${params.actor.email}. All activation requirements met; Client Workplace access granted.`
      : !emailVerified
        ? `Approved by ${params.actor.email}. Awaiting client email verification before activating Workplace access.`
        : !registrationComplete
          ? `Approved by ${params.actor.email}. Awaiting completed registration submission before activating Workplace access.`
          : `Approved by ${params.actor.email}. Awaiting ${memSettings.currency} ${memSettings.monthlyFee} monthly activation payment.`,
    actorEmail: params.actor.email,
    timestampIso: nowIso,
  });

  const batch = writeBatch(db);
  batch.update(doc(db, 'users', params.client.uid), {
    approvalStatus: 'approved',
    status: 'active',
    accountLifecycleStatus: lifecycleStatus,
    approvedAt: nowIso,
    approvedBy: params.actor.email.slice(0, 160),
    reviewNotes: (params.note || '').trim().slice(0, 500),
    statusReason: (params.note || 'Approved by administrator').trim().slice(0, 400),
    correctionRequest: null,
    registrationHistory: history,
    ...(canGrantWorkplace ? { workplaceAccessGrantedAt: nowIso } : {}),
    updatedAt: serverTimestamp(),
  });

  const notifId = `ntf_reg_app_${params.client.uid}_${Date.now().toString(36)}`.slice(0, 160);
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: params.client.uid,
    targetRole: 'user',
    title: canGrantWorkplace
      ? 'Welcome to TASKPAY.COM – Workplace Active'
      : !emailVerified
        ? 'Registration Approved – Verify Your Email'
        : 'Registration Approved – Activate Your Account',
    message: canGrantWorkplace
      ? `Welcome to TASKPAY.COM! Your client account (${getRegistrationReference(params.client)}) has been successfully verified and approved. Your workplace is now active.`
      : !emailVerified
        ? `Your TASKPAY.COM registration (${getRegistrationReference(params.client)}) is approved. Please verify your email address to activate your Client Workplace.`
        : `Your TASKPAY.COM registration (${getRegistrationReference(params.client)}) is approved. Complete your monthly activation payment (${memSettings.currency} ${memSettings.monthlyFee}) to unlock your Client Workplace.`,
    category: 'system',
    read: false,
    createdBy: params.actor.email.slice(0, 160),
    createdAt: serverTimestamp(),
  });

  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'APPROVE_CLIENT_REGISTRATION',
    targetType: 'client_registration',
    targetId: params.client.uid,
    summary: `Approved registration ${getRegistrationReference(params.client)} for ${params.client.displayName}. Lifecycle=${lifecycleStatus}. Activation required: ${needsActivation ? 'yes' : 'no'}.`,
    previousValue: `approval=${params.client.approvalStatus || 'pending'}, status=${params.client.status}`,
    newValue: `approval=approved, status=active, lifecycle=${lifecycleStatus}`,
    reason: (params.note || 'Verified and approved').trim().slice(0, 400),
    result: 'success',
    relatedRecordId: params.client.uid,
  });

  await batch.commit();

  let referralResult: string | undefined;
  try {
    const res = await qualifyAndRewardReferralAtomic({
      actor: params.actor,
      referredUid: params.client.uid,
    });
    if (res.credited && !res.alreadyCredited) referralResult = 'Referral reward credited.';
    else if (res.qualified) referralResult = 'Referral qualified.';
    else if (res.reason) referralResult = res.reason;
  } catch {
    // Non-blocking
  }

  return { activationRequired: needsActivation, referralResult };
}

export async function rejectClientRegistration(params: {
  actor: RegAdminActor;
  client: UserProfile;
  reason: string;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 4) {
    throw new Error('Provide a clear rejection reason (at least 4 characters).');
  }
  const nowIso = new Date().toISOString();
  const history = appendHistoryEntry(params.client.registrationHistory, {
    stage: 'rejected',
    title: 'Registration Rejected',
    detail: `Reason: ${cleanReason}`,
    actorEmail: params.actor.email,
    timestampIso: nowIso,
  });

  const batch = writeBatch(db);
  batch.update(doc(db, 'users', params.client.uid), {
    approvalStatus: 'rejected',
    accountLifecycleStatus: 'REJECTED',
    rejectedAt: nowIso,
    rejectedBy: params.actor.email.slice(0, 160),
    rejectionReason: cleanReason.slice(0, 400),
    statusReason: cleanReason.slice(0, 400),
    reviewNotes: cleanReason.slice(0, 500),
    registrationHistory: history,
    updatedAt: serverTimestamp(),
  });

  const notifId = `ntf_reg_rej_${params.client.uid}_${Date.now().toString(36)}`.slice(0, 160);
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: params.client.uid,
    targetRole: 'user',
    title: 'Registration Not Approved',
    message: `Your registration (${getRegistrationReference(params.client)}) could not be approved. Reason: ${cleanReason.slice(0, 320)}. Contact support if you need assistance.`,
    category: 'security',
    read: false,
    createdBy: params.actor.email.slice(0, 160),
    createdAt: serverTimestamp(),
  });

  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'REJECT_CLIENT_REGISTRATION',
    targetType: 'client_registration',
    targetId: params.client.uid,
    summary: `Rejected registration ${getRegistrationReference(params.client)} for ${params.client.displayName}.`,
    previousValue: `approval=${params.client.approvalStatus || 'pending'}`,
    newValue: 'approval=rejected',
    reason: cleanReason.slice(0, 400),
    result: 'success',
    relatedRecordId: params.client.uid,
  });

  await batch.commit();
}

export async function requestClientCorrections(params: {
  actor: RegAdminActor;
  client: UserProfile;
  affectedFields: string[];
  instructions: string;
}): Promise<void> {
  const cleanInstructions = params.instructions.trim();
  const cleanFields = Array.from(new Set(params.affectedFields)).slice(0, 20);
  if (cleanFields.length === 0) {
    throw new Error('Select at least one field that requires correction.');
  }
  if (cleanInstructions.length < 6) {
    throw new Error('Provide clear correction instructions (at least 6 characters).');
  }

  const nowIso = new Date().toISOString();
  const prevRound = params.client.correctionRequest?.round || 0;
  const request: CorrectionRequestInfo = {
    affectedFields: cleanFields,
    instructions: cleanInstructions.slice(0, 500),
    requestedBy: params.actor.email.slice(0, 160),
    requestedAt: nowIso,
    round: prevRound + 1,
  };
  const labels = cleanFields
    .map((k) => CORRECTABLE_FIELDS.find((f) => f.key === k)?.label || k)
    .join(', ');

  const history = appendHistoryEntry(params.client.registrationHistory, {
    stage: 'corrections_requested',
    title: `Corrections Requested (Round ${request.round})`,
    detail: `Fields: ${labels}. ${cleanInstructions}`,
    actorEmail: params.actor.email,
    timestampIso: nowIso,
  });

  const batch = writeBatch(db);
  batch.update(doc(db, 'users', params.client.uid), {
    approvalStatus: 'changes_requested',
    accountLifecycleStatus: 'CORRECTION_REQUIRED',
    correctionRequest: request,
    reviewNotes: cleanInstructions.slice(0, 500),
    statusReason: `Corrections requested for: ${labels}`.slice(0, 400),
    registrationHistory: history,
    updatedAt: serverTimestamp(),
  });

  const notifId = `ntf_reg_cor_${params.client.uid}_${Date.now().toString(36)}`.slice(0, 160);
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: params.client.uid,
    targetRole: 'user',
    title: 'Action Required: Registration Corrections Requested',
    message: `Please update (${labels}) in your Registration Status Centre and resubmit. Note: ${cleanInstructions.slice(0, 280)}`,
    category: 'system',
    read: false,
    createdBy: params.actor.email.slice(0, 160),
    createdAt: serverTimestamp(),
  });

  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'REQUEST_REGISTRATION_CORRECTIONS',
    targetType: 'client_registration',
    targetId: params.client.uid,
    summary: `Requested corrections on ${getRegistrationReference(params.client)} (${labels}).`,
    previousValue: `approval=${params.client.approvalStatus || 'pending'}`,
    newValue: 'approval=changes_requested',
    reason: cleanInstructions.slice(0, 400),
    result: 'success',
    relatedRecordId: params.client.uid,
  });

  await batch.commit();
}

export async function suspendClientRegistration(params: {
  actor: RegAdminActor;
  client: UserProfile;
  reason: string;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 4) {
    throw new Error('Provide a clear suspension reason (at least 4 characters).');
  }
  const nowIso = new Date().toISOString();
  const history = appendHistoryEntry(params.client.registrationHistory, {
    stage: 'suspended',
    title: 'Account Suspended',
    detail: `Reason: ${cleanReason}`,
    actorEmail: params.actor.email,
    timestampIso: nowIso,
  });

  const batch = writeBatch(db);
  batch.update(doc(db, 'users', params.client.uid), {
    status: 'suspended',
    accountLifecycleStatus: 'SUSPENDED',
    suspendedAt: nowIso,
    suspendedBy: params.actor.email.slice(0, 160),
    suspensionReason: cleanReason.slice(0, 400),
    statusReason: cleanReason.slice(0, 400),
    registrationHistory: history,
    updatedAt: serverTimestamp(),
  });

  const notifId = `ntf_reg_sus_${params.client.uid}_${Date.now().toString(36)}`.slice(0, 160);
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: params.client.uid,
    targetRole: 'user',
    title: 'Account Suspended',
    message: `Your TASKPAY.COM account (${getRegistrationReference(params.client)}) has been suspended. Reason: ${cleanReason.slice(0, 320)}.`,
    category: 'security',
    read: false,
    createdBy: params.actor.email.slice(0, 160),
    createdAt: serverTimestamp(),
  });

  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'SUSPEND_CLIENT_REGISTRATION',
    targetType: 'client_registration',
    targetId: params.client.uid,
    summary: `Suspended registration/account ${getRegistrationReference(params.client)} for ${params.client.displayName}.`,
    previousValue: `status=${params.client.status}`,
    newValue: 'status=suspended',
    reason: cleanReason.slice(0, 400),
    result: 'success',
    relatedRecordId: params.client.uid,
  });

  await batch.commit();
}

// ---------------------------------------------------------------------------
// Client Correction Resubmission (Strictly scoped to flagged fields)
// ---------------------------------------------------------------------------

export async function resubmitClientCorrections(params: {
  client: UserProfile;
  privateProfile: UserPrivateProfile | null;
  fieldValues: Record<string, string>;
}): Promise<void> {
  if (params.client.approvalStatus !== 'changes_requested' || !params.client.correctionRequest) {
    throw new Error('No active correction request found for this account.');
  }

  const allowed = new Set(params.client.correctionRequest.affectedFields);
  const publicPatch: Record<string, unknown> = {};
  const privatePatch: Record<string, unknown> = {};

  for (const field of CORRECTABLE_FIELDS) {
    if (!allowed.has(field.key)) continue;
    const raw = (params.fieldValues[field.key] ?? '').trim();
    if (field.required && raw.length < 2) {
      throw new Error(`Please provide a valid value for ${field.label}.`);
    }
    if (field.key === 'handle') {
      const cleanHandle = normalizeUsername(raw);
      if (cleanHandle.length < 3) {
        throw new Error('Username must be at least 3 characters.');
      }
      const existingSnap = await getDoc(doc(db, 'usernames', cleanHandle));
      if (existingSnap.exists() && existingSnap.data()?.uid !== params.client.uid) {
        throw new Error(`Username "@${cleanHandle}" is already taken.`);
      }
      publicPatch.handle = cleanHandle;
    } else if (field.target === 'private') {
      privatePatch[field.key] = raw.slice(0, 160);
    } else {
      publicPatch[field.key] = raw.slice(0, field.inputType === 'textarea' ? 240 : 160);
    }
  }

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);

  if (typeof publicPatch.handle === 'string') {
    const oldHandle = normalizeUsername(params.client.handle || '');
    if (oldHandle && oldHandle !== publicPatch.handle) {
      const oldSnap = await getDoc(doc(db, 'usernames', oldHandle)).catch(() => null);
      if (oldSnap && oldSnap.exists() && oldSnap.data()?.uid === params.client.uid) {
        batch.delete(doc(db, 'usernames', oldHandle));
      }
    }
    if (publicPatch.handle !== oldHandle) {
      batch.set(doc(db, 'usernames', publicPatch.handle), {
        username: publicPatch.handle,
        uid: params.client.uid,
        createdAt: serverTimestamp(),
      });
    }
  }

  const history = appendHistoryEntry(params.client.registrationHistory, {
    stage: 'resubmitted',
    title: `Corrections Resubmitted (Round ${params.client.correctionRequest.round})`,
    detail: `Client updated requested fields and resubmitted for administrator review.`,
    actorEmail: params.client.email,
    timestampIso: nowIso,
  });

  batch.update(doc(db, 'users', params.client.uid), {
    ...publicPatch,
    approvalStatus: 'pending',
    accountLifecycleStatus: 'PENDING_ADMIN_APPROVAL',
    resubmittedAt: nowIso,
    correctionRequest: {
      ...params.client.correctionRequest,
      resubmittedAt: nowIso,
    },
    registrationHistory: history,
    updatedAt: serverTimestamp(),
  });

  if (Object.keys(privatePatch).length > 0) {
    batch.set(
      doc(db, 'users', params.client.uid, 'private', 'profile'),
      {
        uid: params.client.uid,
        email: (params.client.email || '').slice(0, 160),
        payoutMethod: params.privateProfile?.payoutMethod || 'bank',
        bankName: params.privateProfile?.bankName || '',
        accountName: params.privateProfile?.accountName || params.client.displayName,
        accountNumber: params.privateProfile?.accountNumber || '',
        ...privatePatch,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  }

  await batch.commit();

  void emitAdminRegistrationAlert({
    uid: params.client.uid,
    event: 'resubmitted',
    clientName: (publicPatch.displayName as string) || params.client.displayName,
    clientEmail: params.client.email,
    reference: getRegistrationReference(params.client),
  });
}
