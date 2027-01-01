export type ManualPaymentCategory =
  | 'activation_fee'
  | 'renewal_fee'
  | 'service_fee'
  | 'other';

export type ManualPaymentStatus =
  | 'PENDING_VERIFICATION'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'CORRECTION_REQUIRED';

export type ManualPaymentMethod = 'mpesa' | 'bank_transfer' | 'other';

export type ManualPaymentCurrency = 'KES' | 'USD' | 'NGN' | 'GHS' | 'ZAR';

export interface ManualPaymentConfig {
  id: 'manualPaymentConfig';
  currency: ManualPaymentCurrency;
  activationPaymentRequired: boolean;
  activationFee: number;
  renewalFee: number;
  serviceFeeDefault: number;
  renewalPeriodDays: number;
  gracePeriodDays: number;
  reminderDaysBeforeExpiry: number[];
  requireEvidence: boolean;
  submissionInstructions: string;
  // M-PESA instructions (never pre-populated with invented details)
  mpesaEnabled: boolean;
  mpesaRecipientName: string;
  mpesaPaybill: string;
  mpesaTillNumber: string;
  mpesaAccountFormat: string;
  mpesaInstructions: string;
  // Bank transfer instructions (never pre-populated with invented details)
  bankEnabled: boolean;
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  bankBranch: string;
  bankInstructions: string;
  // Other manual method instructions
  otherEnabled: boolean;
  otherMethodLabel: string;
  otherInstructions: string;
  updatedByUid: string;
  updatedByEmail: string;
  updatedAtIso: string;
}

export interface ManualPaymentStatusEvent {
  status: ManualPaymentStatus;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  note: string;
  timestampIso: string;
}

export interface ManualPaymentRecord {
  id: string;
  paymentReference: string;
  userId: string;
  clientName: string;
  clientEmail: string;
  category: ManualPaymentCategory;
  categoryLabel: string;
  paymentMethod: ManualPaymentMethod;
  transactionCode: string;
  normalizedTxCode: string;
  currency: ManualPaymentCurrency;
  expectedAmount: number;
  submittedAmount: number;
  verifiedAmount: number | null;
  paymentDate: string; // YYYY-MM-DD
  clientNote: string;
  evidenceUrl: string;
  evidencePath: string;
  evidenceName: string;
  evidenceContentType: string;
  evidenceSizeBytes: number;
  status: ManualPaymentStatus;
  duplicateFlag: boolean;
  duplicateOfPaymentIds: string[];
  adminNote: string;
  rejectionReason: string;
  correctionReason: string;
  reviewedByUid: string;
  reviewedByEmail: string;
  approvedAtIso: string;
  rejectedAtIso: string;
  submittedAtIso: string;
  updatedAtIso: string;
  resubmissionCount: number;
  activationApplied: boolean;
  renewalApplied: boolean;
  periodStartIso: string;
  periodEndIso: string;
  statusHistory: ManualPaymentStatusEvent[];
}

export const MANUAL_PAYMENT_CATEGORY_LABELS: Record<ManualPaymentCategory, string> = {
  activation_fee: 'Account Activation Fee',
  renewal_fee: 'Account Renewal Fee',
  service_fee: 'Configured Service Fee',
  other: 'Other Authorized Charge',
};

export const MANUAL_PAYMENT_STATUS_LABELS: Record<ManualPaymentStatus, string> = {
  PENDING_VERIFICATION: 'Pending Verification',
  UNDER_REVIEW: 'Under Review',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CORRECTION_REQUIRED: 'Correction Required',
};

export const MANUAL_PAYMENT_METHOD_LABELS: Record<ManualPaymentMethod, string> = {
  mpesa: 'M-PESA',
  bank_transfer: 'Bank Transfer',
  other: 'Other Manual Method',
};

export const DEFAULT_MANUAL_PAYMENT_CONFIG: ManualPaymentConfig = {
  id: 'manualPaymentConfig',
  currency: 'KES',
  activationPaymentRequired: false,
  activationFee: 0,
  renewalFee: 0,
  serviceFeeDefault: 0,
  renewalPeriodDays: 30,
  gracePeriodDays: 3,
  reminderDaysBeforeExpiry: [7, 3, 1],
  requireEvidence: true,
  submissionInstructions: '',
  mpesaEnabled: true,
  mpesaRecipientName: '',
  mpesaPaybill: '',
  mpesaTillNumber: '',
  mpesaAccountFormat: '',
  mpesaInstructions: '',
  bankEnabled: false,
  bankName: '',
  bankAccountName: '',
  bankAccountNumber: '',
  bankBranch: '',
  bankInstructions: '',
  otherEnabled: false,
  otherMethodLabel: '',
  otherInstructions: '',
  updatedByUid: '',
  updatedByEmail: '',
  updatedAtIso: '',
};
