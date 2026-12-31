export type AccountLifecycleStatus =
  | 'PENDING_EMAIL_VERIFICATION'
  | 'PENDING_ADMIN_APPROVAL'
  | 'APPROVED'
  | 'ACTIVE'
  | 'REJECTED'
  | 'SUSPENDED'
  | 'CORRECTION_REQUIRED';

export type RegistrationStageStatus =
  | 'incomplete'
  | 'submitted'
  | 'pending_email_verification'
  | 'email_verified'
  | 'pending_admin_review'
  | 'corrections_requested'
  | 'resubmitted'
  | 'approved_awaiting_activation'
  | 'activation_payment_pending'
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
    | 'account_exists'
    | 'email_verified'
    | 'registration_complete'
    | 'admin_approved'
    | 'activation_satisfied'
    | 'not_suspended'
    | 'not_rejected';
  label: string;
  passed: boolean;
  detail: string;
}

export interface RegistrationTrackerStep {
  num: 1 | 2 | 3 | 4 | 5;
  key: 'account_created' | 'email_verification' | 'admin_review' | 'account_activation' | 'workplace_access';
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
  adminApprovalStatus: 'pending' | 'approved' | 'changes_requested' | 'rejected' | 'legacy_approved';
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
    | 'blocked_review'
    | 'blocked_corrections'
    | 'blocked_activation'
    | 'blocked_rejected'
    | 'blocked_suspended';
}

export interface ComputedRegistrationState {
  status: RegistrationStageStatus;
  lifecycleStatus: AccountLifecycleStatus;
  label: string;
  description: string;
  badgeTone: string;
  isLegacy: boolean;
  activationState: ActivationRequirementState;
  activationFeeLabel: string;
  workplaceGranted: boolean;
  statuses: RegistrationStatusBreakdown;
  conditions: WorkplaceAccessCondition[];
  steps: RegistrationTrackerStep[];
}
