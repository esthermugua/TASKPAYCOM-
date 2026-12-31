import type { Timestamp } from 'firebase/firestore';

export type AccountProtectionStatus =
  | 'ACTIVE'
  | 'UNDER_REVIEW'
  | 'TEMPORARILY_RESTRICTED'
  | 'ACTION_REQUIRED'
  | 'RESTORED'
  | 'SUSPENDED'
  | 'TERMINATED';

export type CompliancePriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type FraudCaseStatus =
  | 'NEW'
  | 'AUTOMATICALLY_FLAGGED'
  | 'RESTRICTION_APPLIED'
  | 'AWAITING_ADMIN_REVIEW'
  | 'ASSIGNED'
  | 'INVESTIGATION_IN_PROGRESS'
  | 'AWAITING_CLIENT_RESPONSE'
  | 'ESCALATED'
  | 'DECISION_PENDING'
  | 'CLEARED'
  | 'DISMISSED'
  | 'RESOLVED'
  | 'CLOSED';

export type AppealStatus =
  | 'SUBMITTED'
  | 'RECEIVED'
  | 'UNDER_REVIEW'
  | 'ADDITIONAL_INFORMATION_REQUIRED'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'CLOSED';

export type ScreeningOutcome = 'CLEAR' | 'REVIEW_REQUIRED' | 'FLAGGED' | 'HIGH_CONFIDENCE_FRAUD' | 'SCAN_FAILED';

export type PolicyRuleCategory =
  | 'Terms of Service'
  | 'Privacy Policy'
  | 'Academic Integrity Policy'
  | 'Acceptable Use Policy'
  | 'Marketplace Policy'
  | 'Payments and Refund Policy'
  | 'Account Security Policy'
  | 'Partner Platform Guidelines'
  | 'Client Conduct Policy';

export interface CompliancePolicyRule {
  id: string;
  ruleCode: string;
  version: string;
  title: string;
  category: PolicyRuleCategory;
  description: string;
  priority: CompliancePriority;
  enabled: boolean;
  autoRestrict: boolean;
  confidenceThreshold: 'high' | 'medium';
  restrictedFunctions: string[];
  updatedBy: string;
  updatedAt?: Timestamp | null;
  createdAt?: Timestamp | null;
}

export interface PolicyCheckRecord {
  id: string;
  idempotencyKey: string;
  sourceEvent: string;
  targetType: string;
  targetId: string;
  clientUid: string;
  clientName: string;
  clientEmail: string;
  outcome: ScreeningOutcome;
  priority: CompliancePriority;
  matchedRuleIds: string[];
  matchedRuleTitles: string[];
  explanation: string;
  aiScreeningStatus: 'completed' | 'unavailable' | 'failed';
  deterministicPassed: boolean;
  scanError?: string;
  checkedAtIso: string;
  createdAt?: Timestamp | null;
}

export interface ComplianceAlert {
  id: string;
  idempotencyKey: string;
  caseReference?: string;
  caseId?: string;
  clientUid: string;
  clientName: string;
  clientEmail: string;
  priority: CompliancePriority;
  category: PolicyRuleCategory | 'Video Integrity' | 'Security' | 'Payments';
  title: string;
  reason: string;
  ruleId: string;
  ruleVersion: string;
  evidenceRef: string;
  sourceModule: string;
  status: 'open' | 'acknowledged' | 'investigating' | 'resolved' | 'dismissed';
  assignedToUid?: string;
  assignedToEmail?: string;
  acknowledgedBy?: string;
  acknowledgedAtIso?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface FraudCase {
  id: string;
  caseReference: string;
  idempotencyKey: string;
  caseType: 'fraud' | 'violation' | 'academic_integrity' | 'security' | 'payment' | 'video_integrity';
  clientUid: string;
  clientName: string;
  clientEmail: string;
  priority: CompliancePriority;
  status: FraudCaseStatus;
  triggeringEvent: string;
  ruleId: string;
  ruleVersion: string;
  ruleTitle: string;
  screeningExplanation: string;
  evidenceRefs: string[];
  autoRestrictionApplied: boolean;
  restrictedFunctions: string[];
  previousAccountStatus: AccountProtectionStatus;
  currentAccountStatus: AccountProtectionStatus;
  assignedToUid?: string;
  assignedToEmail?: string;
  clientVisibleSummary: string;
  resolutionSummary?: string;
  resolvedBy?: string;
  resolvedAtIso?: string;
  detectedAtIso: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ClientRestrictionRecord {
  id: string;
  clientUid: string;
  clientName: string;
  clientEmail: string;
  status: AccountProtectionStatus;
  caseId: string;
  caseReference: string;
  ruleId: string;
  restrictedFunctions: string[];
  clientVisibleReason: string;
  requiresClientAction: boolean;
  actionRequestMessage?: string;
  appliedBy: string;
  appliedByType: 'automated_rule' | 'admin';
  active: boolean;
  liftedBy?: string;
  liftedReason?: string;
  liftedAtIso?: string;
  appliedAtIso: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ClientComplianceNotification {
  id: string;
  userId: string;
  type:
    | 'content_flagged'
    | 'account_restricted'
    | 'info_requested'
    | 'warning_issued'
    | 'request_rejected'
    | 'restriction_lifted'
    | 'appeal_decision';
  title: string;
  message: string;
  caseReference?: string;
  policyRuleRef?: string;
  read: boolean;
  createdAtIso: string;
  createdAt?: Timestamp | null;
}

export interface ComplianceAppeal {
  id: string;
  appealRef: string;
  caseId: string;
  caseReference: string;
  userId: string;
  clientName: string;
  clientEmail: string;
  policyRuleRef: string;
  explanation: string;
  supportingAttachments: { name: string; url: string; sizeBytes: number }[];
  status: AppealStatus;
  decisionSummary?: string;
  decidedBy?: string;
  decidedAtIso?: string;
  submittedAtIso: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface AppealDecision {
  id: string;
  appealId: string;
  appealRef: string;
  caseId: string;
  caseReference: string;
  userId: string;
  decision: 'ACCEPTED' | 'REJECTED' | 'ADDITIONAL_INFORMATION_REQUIRED' | 'CLOSED';
  rationale: string;
  decidedBy: string;
  decidedAtIso: string;
  createdAt?: Timestamp | null;
}

export interface ComplianceNote {
  id: string;
  caseId: string;
  authorUid: string;
  authorEmail: string;
  visibility: 'internal_confidential' | 'client_visible';
  body: string;
  createdAtIso: string;
  createdAt?: Timestamp | null;
}

export interface ComplianceDecision {
  id: string;
  caseId: string;
  caseReference: string;
  clientUid: string;
  action:
    | 'CLEAR_ALERT'
    | 'ISSUE_WARNING'
    | 'REQUEST_CORRECTION'
    | 'REJECT_SUBMISSION'
    | 'MAINTAIN_RESTRICTION'
    | 'RESTORE_ACCOUNT'
    | 'SUSPEND_ACCOUNT'
    | 'TERMINATE_ACCOUNT'
    | 'ESCALATE_CASE'
    | 'CLOSE_CASE';
  previousStatus: string;
  newStatus: string;
  reason: string;
  actorUid: string;
  actorEmail: string;
  createdAtIso: string;
  createdAt?: Timestamp | null;
}

export interface ComplianceAuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorType: 'automated_rule' | 'admin' | 'super_admin' | 'system';
  action: string;
  targetType: string;
  targetId: string;
  caseReference?: string;
  previousValue?: string;
  newValue?: string;
  reason: string;
  createdAtIso: string;
  createdAt?: Timestamp | null;
}

export interface NotificationDeliveryLog {
  id: string;
  channel: 'email' | 'in_app';
  eventType: string;
  recipient: string;
  caseReference?: string;
  subject: string;
  status: 'delivered' | 'failed' | 'unconfigured';
  detail: string;
  createdAtIso: string;
  createdAt?: Timestamp | null;
}

export interface ScreeningConfiguration {
  id: string;
  academicScreeningEnabled: boolean;
  fraudScreeningEnabled: boolean;
  paymentMonitoringEnabled: boolean;
  documentValidationEnabled: boolean;
  messageMonitoringDisclosed: boolean;
  autoRestrictEnabled: boolean;
  aiScreeningEnabled: boolean;
  updatedBy: string;
  updatedAt?: Timestamp | null;
}

export interface ManagedPolicyRecord {
  id: string;
  policyId: string;
  title: string;
  category: PolicyRuleCategory;
  description: string;
  content: string;
  version: string;
  effectiveDate: string;
  status: 'draft' | 'published' | 'archived';
  updatedBy: string;
  createdAtIso: string;
  updatedAtIso: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}
