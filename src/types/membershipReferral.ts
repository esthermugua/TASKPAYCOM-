import type { Timestamp } from 'firebase/firestore';

export type ExtendedAccountStatus =
  | 'REGISTERED'
  | 'EMAIL_VERIFICATION_PENDING'
  | 'AWAITING_PROFILE_COMPLETION'
  | 'AWAITING_ADMIN_REVIEW'
  | 'AWAITING_PAYMENT'
  | 'PAYMENT_PENDING'
  | 'ACTIVE'
  | 'EXPIRING_SOON'
  | 'EXPIRED'
  | 'UNDER_REVIEW'
  | 'TEMPORARILY_RESTRICTED'
  | 'SUSPENDED'
  | 'TERMINATED';

export type MembershipPaymentStatus =
  | 'initiated'
  | 'pending_verification'
  | 'verified'
  | 'failed'
  | 'refunded'
  | 'reversed';

export type MembershipRecordStatus =
  | 'AWAITING_PAYMENT'
  | 'PAYMENT_PENDING'
  | 'ACTIVE'
  | 'EXPIRING_SOON'
  | 'EXPIRED'
  | 'EXEMPT_OFF'
  | 'ADMIN_EXEMPT';

export type MembershipCurrency = 'KES' | 'USD' | 'NGN' | 'GHS' | 'ZAR';

export type MembershipCoveragePolicy = 'all_approved' | 'new_after_enable';
export type MembershipDeactivationPolicy = 'waive_preserve_history' | 'finish_paid_cycle_waive_new';

export interface MembershipSettings {
  id: string;
  activationRequired: boolean;
  autoCheckoutEnabled?: boolean;
  coveragePolicy?: MembershipCoveragePolicy;
  deactivationPolicy?: MembershipDeactivationPolicy;
  monthlyFee: number;
  currency: MembershipCurrency;
  billingInterval: 'calendar_month';
  gracePeriodDays: number;
  reminderDaysBeforeExpiry: number[];
  paymentGateway: 'paystack' | 'manual_reference';
  autoExpireEnabled: boolean;
  allowManualExemptions: boolean;
  reinstatedAtIso?: string;
  disabledAtIso?: string;
  updatedBy: string;
  updatedAtIso: string;
  updatedAt?: Timestamp | null;
}

export interface ClientMembershipRecord {
  id: string; // equals userId
  userId: string;
  clientName: string;
  clientEmail: string;
  membershipStatus: MembershipRecordStatus;
  billingPeriodKey: string; // YYYY-MM
  periodStartIso: string;
  periodEndIso: string;
  graceEndsAtIso: string;
  feeAmount: number;
  currency: MembershipCurrency;
  lastPaymentRef: string;
  lastPaymentId: string;
  paidAtIso: string;
  waivedBecauseOff: boolean;
  exemptReason: string;
  exemptBy: string;
  renewalCount: number;
  reminderSentDays: number[];
  updatedAtIso: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface MembershipPaymentRecord {
  id: string;
  reference: string;
  userId: string;
  clientName: string;
  clientEmail: string;
  billingPeriodKey: string;
  amountExpected: number;
  amountPaid: number;
  currency: MembershipCurrency;
  gateway: 'paystack' | 'manual_reference';
  status: MembershipPaymentStatus;
  gatewayStatus: string;
  receiptHash: string;
  periodStartIso: string;
  periodEndIso: string;
  paidAtIso: string;
  failureReason: string;
  verifiedBy: string;
  createdAtIso: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface MembershipRenewalRecord {
  id: string;
  userId: string;
  clientName: string;
  billingPeriodKey: string;
  periodStartIso: string;
  periodEndIso: string;
  amountPaid: number;
  currency: MembershipCurrency;
  paymentReference: string;
  type: 'initial_activation' | 'renewal' | 'manual_activation' | 'exemption_off';
  createdAtIso: string;
  createdAt?: Timestamp | null;
}

export interface MembershipExemptionRecord {
  id: string;
  userId: string;
  clientName: string;
  clientEmail: string;
  type: 'system_off_waiver' | 'admin_manual_exemption';
  reason: string;
  validFromIso: string;
  validUntilIso: string;
  grantedBy: string;
  active: boolean;
  createdAtIso: string;
  createdAt?: Timestamp | null;
}

export interface MembershipAuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  action:
    | 'ACTIVATION_REQUIREMENT_TOGGLED'
    | 'MONTHLY_FEE_UPDATED'
    | 'MEMBERSHIP_SETTINGS_UPDATED'
    | 'CLIENT_MANUAL_ACTIVATION'
    | 'CLIENT_EXEMPTION_GRANTED'
    | 'PAYMENT_VERIFIED'
    | 'PAYMENT_FAILED'
    | 'PAYMENT_DISCREPANCY_FLAGGED';
  targetId: string;
  previousFee?: number;
  newFee?: number;
  previousCurrency?: string;
  newCurrency?: string;
  previousActivationRequired?: boolean;
  newActivationRequired?: boolean;
  reason: string;
  createdAtIso: string;
  createdAt?: Timestamp | null;
}

// ---------------------------------------------------------------------------
// Client Referral Programme Types
// ---------------------------------------------------------------------------

export type ReferralCreditMethod = 'auto_on_approval' | 'manual_admin_approval';

export type ReferralStageStatus =
  | 'INVITED'
  | 'REGISTERED'
  | 'EMAIL_VERIFIED'
  | 'PROFILE_COMPLETED'
  | 'ACTIVATION_PENDING'
  | 'ACTIVATION_SATISFIED'
  | 'AWAITING_ADMIN_REVIEW'
  | 'ADMIN_APPROVED'
  | 'QUALIFIED'
  | 'REWARD_PENDING'
  | 'REWARD_CREDITED'
  | 'REJECTED'
  | 'FLAGGED';

export type ReferralRewardStatus =
  | 'pending_approval'
  | 'approved'
  | 'credited'
  | 'rejected'
  | 'reversed';

export interface ReferralProgrammeSettings {
  id: string;
  enabled: boolean;
  rewardAmount: number;
  rewardCurrency: 'USD' | 'KES';
  usdToKesRate: number;
  usdToKesRateUpdatedAtIso: string;
  creditMethod: ReferralCreditMethod;
  requireMonthlyActivation: boolean;
  requireEmailVerification: boolean;
  requireProfileCompletion: boolean;
  requireAdminApproval: boolean;
  maxReferralsPerClient: number; // 0 = unlimited
  fraudReviewEnabled: boolean;
  notificationsEnabled: boolean;
  updatedBy: string;
  updatedAtIso: string;
  updatedAt?: Timestamp | null;
}

export interface ReferralCodeRecord {
  id: string; // equals uppercase code
  code: string;
  ownerUid: string;
  ownerName: string;
  active: boolean;
  totalClicks?: number;
  createdAtIso: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ClientReferralRecord {
  id: string; // equals referredUid — enforces ONE referral owner per referred client!
  referralRef: string;
  referralCode: string;
  referrerUid: string;
  referrerName: string;
  referredUid: string;
  referredName: string;
  referredEmail: string;
  stage: ReferralStageStatus;
  emailVerified: boolean;
  profileCompleted: boolean;
  activationStatus: 'required_pending' | 'paid' | 'waived_off' | 'exempt';
  activationVerifiedAtIso?: string;
  adminVerificationStatus: 'pending' | 'approved' | 'rejected';
  adminVerifiedBy?: string;
  adminVerifiedAtIso?: string;
  qualificationStatus: 'pending' | 'qualified' | 'disqualified';
  qualifiedAtIso?: string;
  rewardAmount: number;
  rewardCurrency: 'USD' | 'KES';
  rewardStatus: 'not_eligible' | ReferralRewardStatus;
  rewardId?: string;
  rewardTxId?: string;
  fraudFlag: boolean;
  fraudReason: string;
  rejectionReason: string;
  registeredAtIso: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ReferralQualificationRecord {
  id: string;
  referralId: string;
  referralRef: string;
  stage: ReferralStageStatus;
  detail: string;
  actorEmail: string;
  createdAtIso: string;
  createdAt?: Timestamp | null;
}

export interface ReferralRewardRecord {
  id: string; // deterministic: ref_rwd_${referredUid}
  reference: string;
  referralId: string;
  referralRef: string;
  referralCode: string;
  referrerUid: string;
  referrerName: string;
  referredUid: string;
  referredName: string;
  rewardAmount: number;
  rewardCurrency: 'USD' | 'KES';
  walletCreditAmountUsd: number;
  usdToKesRateUsed?: number;
  conversionDateIso?: string;
  status: ReferralRewardStatus;
  creditMethod: ReferralCreditMethod;
  walletTxId?: string;
  qualifiedAtIso: string;
  approvedAtIso?: string;
  creditedAtIso?: string;
  reversalReason?: string;
  processedBy: string;
  createdAtIso: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ReferralAuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetId: string;
  referralRef?: string;
  previousValue?: string;
  newValue?: string;
  reason: string;
  createdAtIso: string;
  createdAt?: Timestamp | null;
}
