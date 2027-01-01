export type ManualAccountStatus =
  | 'pending_activation'
  | 'under_review'
  | 'information_required'
  | 'active'
  | 'rejected'
  | 'suspended';

export type CanonicalAccountLifecycleStatus =
  | ManualAccountStatus
  | 'PENDING_EMAIL'
  | 'ACTIVATION_READY'
  | 'ACTIVE_REVIEW_PENDING'
  | 'ACTIVE_VERIFIED'
  | 'CORRECTION_REQUIRED'
  | 'SUSPENDED';

export type LegacyAccountLifecycleStatus =
  | 'PENDING_EMAIL_VERIFICATION'
  | 'PENDING_ADMIN_APPROVAL'
  | 'APPROVED'
  | 'ACTIVE'
  | 'REJECTED';

export type AccountLifecycleStatus =
  | CanonicalAccountLifecycleStatus
  | LegacyAccountLifecycleStatus;

export type PostActivationReviewStatus =
  | 'not_started'
  | 'pending'
  | 'in_review'
  | 'info_requested'
  | 'correction_required'
  | 'completed'
  | 'restricted';

export type PhoneVerificationStatus =
  | 'unverified'
  | 'pending'
  | 'verified'
  | 'rejected';

export type SupportingDocsStatus =
  | 'not_required'
  | 'pending'
  | 'submitted'
  | 'verified'
  | 'rejected';

export type EssentialActivationCheckKey =
  | 'firebase_account'
  | 'email_verified'
  | 'basic_identity'
  | 'policies_accepted'
  | 'no_security_restriction';

export type PostActivationCheckKey =
  | 'detailed_profile'
  | 'phone_provided'
  | 'phone_verification'
  | 'supporting_documents'
  | 'admin_review';

export type RegistrationStageStatus =
  | 'incomplete'
  | 'submitted'
  | 'pending_email_verification'
  | 'email_verified'
  | 'activation_ready'
  | 'pending_admin_review'
  | 'corrections_requested'
  | 'resubmitted'
  | 'approved_awaiting_activation'
  | 'activation_payment_pending'
  | 'active_review_pending'
  | 'active_verified'
  | 'rejected'
  | 'suspended'
  | 'activated';

export interface CorrectionRequestInfo {
  affectedFields: string[];
  instructions: string;
  requestedBy: string;
  requestedAt: string;
  resubmittedAt?: string;
  round: number;
}

export interface MissingInfoRequest {
  requestedItems: string[];
  message: string;
  requestedBy: string;
  requestedAt: string;
  resolvedAt?: string;
}

export interface RegistrationHistoryEntry {
  id: string;
  stage: RegistrationStageStatus | string;
  title: string;
  detail: string;
  actorEmail: string;
  timestampIso: string;
}

export interface CorrectableFieldSpec {
  key: string;
  label: string;
  target: 'public' | 'private';
  inputType: 'text' | 'textarea' | 'tel' | 'email' | 'url' | 'select';
  section: 'Personal' | 'Location' | 'Account' | 'Profile';
  required?: boolean;
}

export type ActivationRequirementState =
  | 'not_required'
  | 'awaiting_payment'
  | 'pending_verification'
  | 'active'
  | 'expired'
  | 'exempt';

export interface WorkplaceAccessCondition {
  key:
    | EssentialActivationCheckKey
    | 'account_exists'
    | 'registration_complete'
    | 'admin_approved'
    | 'activation_satisfied'
    | 'not_suspended'
    | 'not_rejected';
  label: string;
  passed: boolean;
  detail: string;
  mandatory?: boolean;
}

export interface RegistrationTrackerStep {
  num: 1 | 2 | 3 | 4 | 5;
  key:
    | 'account_created'
    | 'email_verification'
    | 'basic_identity'
    | 'policies_accepted'
    | 'admin_review'
    | 'account_activation'
    | 'workplace_access';
  title: string;
  state: 'done' | 'active' | 'pending' | 'error' | 'not_required';
  detail: string;
  timestampIso?: string;
}

export interface RegistrationStatusBreakdown {
  accountCreated: boolean;
  emailVerified: boolean;
  registrationStatus:
    | 'incomplete'
    | 'submitted'
    | 'resubmitted'
    | 'corrections_requested'
    | 'rejected'
    | 'suspended';
  adminApprovalStatus:
    | 'pending'
    | 'in_review'
    | 'approved'
    | 'changes_requested'
    | 'rejected'
    | 'legacy_approved';
  activationStatus:
    | 'off_waived'
    | 'not_required'
    | 'awaiting_payment'
    | 'pending_verification'
    | 'active'
    | 'expired'
    | 'exempt';
  workplaceAccess:
    | 'granted'
    | 'blocked_incomplete'
    | 'blocked_verification'
    | 'blocked_policies'
    | 'blocked_review'
    | 'blocked_corrections'
    | 'blocked_activation'
    | 'blocked_rejected'
    | 'blocked_suspended';
}

export interface ComputedRegistrationState {
  status: RegistrationStageStatus;
  lifecycleStatus: CanonicalAccountLifecycleStatus;
  label: string;
  description: string;
  badgeTone: string;
  isLegacy: boolean;
  activationState: ActivationRequirementState;
  activationFeeLabel: string;
  workplaceGranted: boolean;
  eligibleForAutoActivation: boolean;
  reviewPending: boolean;
  statuses: RegistrationStatusBreakdown;
  conditions: WorkplaceAccessCondition[];
  steps: RegistrationTrackerStep[];
}
