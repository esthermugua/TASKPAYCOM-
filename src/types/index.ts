import type { Timestamp } from 'firebase/firestore';
import type {
  AccountStatus,
  CurrencyCode,
  PlanTier,
  UserRole,
  VideoCategory,
} from '../config/brand';

export type { UserRole, AccountStatus };
export type PayoutMethod = 'bank' | 'mobile_money';
export type WithdrawalStatus =
  | 'pending'
  | 'under_review'
  | 'approved'
  | 'processing'
  | 'paid'
  | 'failed'
  | 'rejected'
  | 'cancelled';
export type PaymentStatus = 'pending' | 'verified' | 'rejected';
export type BillingCycle = 'monthly' | 'quarterly';
export type ReviewStatus = 'pending' | 'published' | 'hidden' | 'rejected';
export type TicketStatus = 'open' | 'in_review' | 'resolved' | 'closed';
export type TicketCategory =
  | 'payout'
  | 'video_task'
  | 'subscription'
  | 'account'
  | 'email_change'
  | 'phone_correction'
  | 'technical'
  | 'other';
export type TicketPriority = 'low' | 'medium' | 'high';
export type ClientApprovalStatus = 'pending' | 'approved' | 'rejected' | 'changes_requested';
export type ClientMembershipStatus = 'active' | 'pending' | 'suspended' | 'cancelled' | 'expired';
export type ClientNoteCategory = 'review' | 'support' | 'verification' | 'finance' | 'general' | 'follow_up';
export type ClientRestrictionKey = 'withdrawals' | 'videos' | 'deposits' | 'reviews' | 'support';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  preferredName?: string;
  handle: string;
  photoURL: string;
  gender?: string;
  role: UserRole;
  department: string;
  position: string;
  permissions: string[];
  status: AccountStatus;
  emailVerified: boolean;
  onboardingComplete: boolean;
  onboardingStep?: number;
  tier: PlanTier;
  currency: CurrencyCode;
  country: string;
  county?: string;
  city?: string;
  locationType?: string;
  accountType?: 'individual' | 'business';
  occupation?: string;
  joinReason?: string;
  preferredContact?: string;
  businessName?: string;
  businessCategory?: string;
  businessLocation?: string;
  businessWebsite?: string;
  businessRegNumber?: string;
  staffIdNumber?: string;
  adminIdNumber?: string;
  termsAccepted?: boolean;
  privacyAccepted?: boolean;
  termsAcceptedAt?: string;
  privacyAcceptedAt?: string;
  termsVersion?: string;
  privacyVersion?: string;
  accuracyConfirmed?: boolean;
  accuracyConfirmedAt?: string;
  walletBalance: number;
  pendingBalance: number;
  totalEarned: number;
  totalWithdrawn: number;
  videosWatchedToday: number;
  lastWatchDate: string;
  lastInviteId?: string;
  clientId?: string;
  approvalStatus?: ClientApprovalStatus;
  statusReason?: string;
  restrictions?: string[];
  membershipStatus?: ClientMembershipStatus;
  membershipStartedAt?: string;
  membershipExpiresAt?: string;
  registrationMethod?: 'google' | 'password' | 'unknown';
  phoneVerified?: boolean;
  outstandingFeeUsd?: number;
  activationPaid?: boolean;
  reviewNotes?: string;
  registrationReference?: string;
  registrationSubmittedAt?: string;
  emailVerifiedAt?: string;
  resubmittedAt?: string;
  approvedAt?: string;
  approvedBy?: string;
  rejectedAt?: string;
  rejectedBy?: string;
  rejectionReason?: string;
  suspendedAt?: string;
  suspendedBy?: string;
  suspensionReason?: string;
  correctionRequest?: import('./registration').CorrectionRequestInfo | null;
  registrationHistory?: import('./registration').RegistrationHistoryEntry[];
  referralCodeUsed?: string;
  workplaceWelcomeSeen?: boolean;
  workplaceWelcomeSeenAt?: string;
  workplaceAccessGrantedAt?: string;
  activatedAt?: string;
  accountLifecycleStatus?: import('./registration').AccountLifecycleStatus;
  postActivationReviewStatus?: import('./registration').PostActivationReviewStatus;
  postActivationReviewNote?: string;
  postActivationReviewedAt?: string;
  postActivationReviewedBy?: string;
  phoneVerificationStatus?: import('./registration').PhoneVerificationStatus;
  supportingDocsStatus?: import('./registration').SupportingDocsStatus;
  missingInfoRequest?: import('./registration').MissingInfoRequest | null;
  policyAcceptancesVerifiedAt?: string;
  recoveryMigratedAt?: string;
  // Centralized manual activation & staff assignment fields
  contactPhone?: string;
  assignedReviewerUid?: string;
  assignedReviewerName?: string;
  assignedReviewerEmail?: string;
  assignedAt?: string;
  assignedBy?: string;
  activatedByUid?: string;
  activatedByEmail?: string;
  internalReviewNotes?: string;
  // Approval-triggered welcome popup & interactive workplace onboarding progress
  onboardingTriggerId?: string;
  onboardingTriggeredAt?: string;
  welcomePopupSeen?: boolean;
  welcomePopupSeenAt?: string;
  tutorialStarted?: boolean;
  tutorialCompleted?: boolean;
  tutorialCompletedAt?: string;
  currentTutorialStep?: number;
  lastTutorialUpdate?: string;
  lastActivityAt?: Timestamp | null;
  lastLoginAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface UserPrivateProfile {
  uid: string;
  email: string;
  phone: string;
  altPhone?: string;
  postalAddress?: string;
  businessPhone?: string;
  businessEmail?: string;
  payoutMethod: PayoutMethod;
  bankName: string;
  accountName: string;
  accountNumber: string;
  updatedAt?: Timestamp | null;
}

export interface RoleInvite {
  id: string;
  email: string;
  role: 'staff' | 'admin' | 'super_admin';
  department: string;
  position: string;
  permissions: string[];
  status: 'pending' | 'claimed' | 'revoked';
  invitedBy: string;
  claimedByUid?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface AuthLogItem {
  id: string;
  uid: string;
  email: string;
  role: UserRole;
  event: 'login' | 'invite_claimed' | 'account_created' | 'access_blocked';
  detail: string;
  createdAt?: Timestamp | null;
}

export interface VideoTask {
  id: string;
  title: string;
  brand: string;
  category: VideoCategory;
  durationSeconds: number;
  rewardUsd: number;
  thumbnailUrl: string;
  description: string;
  active: boolean;
  minTier: PlanTier;
  createdBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
  // Extended Active Viewing & Verification fields
  videoUrl?: string;
  sourceType?: 'direct' | 'youtube' | 'guided';
  transcript?: string;
  instructions?: string;
  participationRequirements?: string;
  completionConditions?: string;
  allowedPlaybackSpeed?: number;
  minWatchPercent?: number;
  questionsRequired?: number;
  gracePeriodSeconds?: number;
  verificationIntervalSeconds?: number;
  requireManualReview?: boolean;
}

export interface VideoCompletion {
  id: string;
  userId: string;
  taskId: string;
  taskTitle: string;
  rewardUsd: number;
  watchDate: string;
  watchedSeconds: number;
  createdAt?: Timestamp | null;
}

export interface WalletTransaction {
  id: string;
  userId: string;
  type:
    | 'reward'
    | 'withdrawal'
    | 'refund'
    | 'subscription'
    | 'adjustment'
    | 'deposit'
    | 'activation'
    | 'referral'
    | 'assignment_reward'
    | 'video_assessment';
  direction: 'credit' | 'debit';
  amountUsd: number;
  currency: CurrencyCode;
  description: string;
  reference: string;
  status: 'completed' | 'pending' | 'failed' | 'reversed';
  actorEmail?: string;
  reason?: string;
  idempotencyKey?: string;
  createdAt?: Timestamp | null;
}

export interface Withdrawal {
  id: string;
  userId: string;
  userName: string;
  amountUsd: number;
  currency: CurrencyCode;
  method: PayoutMethod;
  bankName: string;
  accountName: string;
  accountNumber: string;
  status: WithdrawalStatus;
  reference: string;
  payoutReference?: string;
  feeUsd?: number;
  netPayableUsd?: number;
  fxRate?: number;
  provider?: string;
  adminNote: string;
  processedBy: string;
  paidAt?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface SubscriptionPayment {
  id: string;
  userId: string;
  userName: string;
  planTier: 'growth' | 'pro';
  billingCycle: BillingCycle;
  amountUsd: number;
  currency: CurrencyCode;
  paystackReference: string;
  status: PaymentStatus;
  adminNote: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ReviewItem {
  id: string;
  userId: string;
  authorName: string;
  authorRole: string;
  rating: number;
  title: string;
  body: string;
  status: ReviewStatus;
  adminResponse?: string;
  moderationReason?: string;
  moderatedBy?: string;
  featuredOnHomepage?: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface TicketItem {
  id: string;
  userId: string;
  userName: string;
  category: TicketCategory;
  priority: TicketPriority;
  subject: string;
  description: string;
  status: TicketStatus;
  adminReply: string;
  resolvedBy: string;
  assignedToUid?: string;
  assignedToName?: string;
  assignedDepartment?: string;
  escalated?: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface AuditLogItem {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  previousValue?: string;
  newValue?: string;
  reason?: string;
  result?: 'success' | 'failed';
  relatedRecordId?: string;
  createdAt?: Timestamp | null;
}

export interface ClientNoteItem {
  id: string;
  clientUid: string;
  category: ClientNoteCategory;
  content: string;
  relatedRecordId?: string;
  authorUid: string;
  authorEmail: string;
  createdAt?: Timestamp | null;
}

export interface PlatformSettings {
  registrationOpen: boolean;
  freeRegistration: boolean;
  registrationFeeUsd: number;
  requirePaymentBeforeTasks: boolean;
  minWithdrawalUsd: number;
  withdrawalFeePercent: number;
  requireWithdrawalApproval: boolean;
  growthMonthlyUsd: number;
  growthQuarterlyUsd: number;
  proMonthlyUsd: number;
  proQuarterlyUsd: number;
  maintenanceMode: boolean;
  brandTagline: string;
  supportEmail: string;
  announcement?: string;
  activationFeeUsd?: number;
  activationFeeEnabled?: boolean;
  requireAdminApproval?: boolean;
  premiumEnabled?: boolean;
  requireOnboardingComplete?: boolean;
  registrationMode?: 'open' | 'invite_only' | 'suspended' | 'closed';
  globalFreeRegistration?: boolean;
  paymentEnforcementMode?: 'none' | 'before_tasks' | 'before_withdrawals' | 'always';
  premiumDurationDays?: number;
  withdrawalFeeMandatory?: boolean;
  maxWithdrawalUsd?: number;
  dailyWithdrawalLimitUsd?: number;
  referralCommissionUsd?: number;
  referralCommissionPercent?: number;
  maxUploadSizeMb?: number;
  withdrawalProcessingTime?: string;
  marketplaceEnabled?: boolean;
  videoCampaignsEnabled?: boolean;
  defaultCurrency?: CurrencyCode;
  fxRates?: Record<string, number>;
  websiteName?: string;
  primaryColor?: string;
  secondaryColor?: string;
  whatsappNumber?: string;
  maintenanceNotice?: string;
  footerNotice?: string;
  logoUrl?: string;
  faviconUrl?: string;
  heroBackgroundUrl?: string;
  dashboardWallpaperUrl?: string;
  updatedBy: string;
  updatedAt?: Timestamp | null;
}

export type DepositStatus = 'pending' | 'verified' | 'rejected';

export interface DepositItem {
  id: string;
  userId: string;
  userName: string;
  amountUsd: number;
  currency: CurrencyCode;
  paystackReference: string;
  status: DepositStatus;
  verifiedBy: string;
  adminNote: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type NotificationTarget = 'user' | 'all' | 'client' | 'staff' | 'admin';

export interface NotificationItem {
  id: string;
  userId: string;
  targetRole: NotificationTarget;
  title: string;
  message: string;
  category: 'system' | 'finance' | 'task' | 'support' | 'security';
  read: boolean;
  createdBy: string;
  createdAt?: Timestamp | null;
}

// ==========================================
// Hybrid Multi-Mailbox Gmail Integration
// ==========================================

export type MailboxAccountType = 'central' | 'departmental';
export type MailboxConnectionStatus = 'connected' | 'disconnected' | 'error' | 'disabled';
export type MailboxOAuthStatus = 'authorized' | 'needs_reauth' | 'revoked' | 'pending';

export interface MailboxRecord {
  id: string;
  email: string;
  displayName: string;
  department: string;
  description: string;
  accountType: MailboxAccountType;
  connectionStatus: MailboxConnectionStatus;
  oauthStatus: MailboxOAuthStatus;
  isPrimary: boolean;
  isDefaultSender: boolean;
  disabled: boolean;
  allowAutomatedUse: boolean;
  assignedAdmins: string[];
  assignedStaff: string[];
  permissionsByUid: Record<string, string[]>;
  signature: string;
  lastSyncAt?: string;
  lastHistoryId?: string;
  lastConnectedAt?: string;
  errorStatus: string;
  unreadCount: number;
  createdBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface EmailTemplate {
  id: string;
  name: string;
  department: string;
  category: string;
  subject: string;
  body: string;
  approved: boolean;
  createdBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface EmailRoutingRule {
  id: string;
  name: string;
  category: string;
  keywords: string;
  targetMailboxId: string;
  targetMailboxEmail: string;
  active: boolean;
  createdBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface EmailConversationMeta {
  id: string;
  mailboxId: string;
  threadId: string;
  subject: string;
  assignedToUid: string;
  assignedToEmail: string;
  status: 'open' | 'in_progress' | 'resolved';
  updatedBy: string;
  updatedAt?: Timestamp | null;
}

export interface EmailAuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  mailboxId: string;
  mailboxEmail: string;
  action: string;
  recipient: string;
  subject: string;
  gmailMessageId: string;
  result: 'success' | 'failed' | 'denied';
  errorMessage: string;
  createdAt?: Timestamp | null;
}

export interface GmailAttachmentMeta {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface GmailParsedMessage {
  id: string;
  threadId: string;
  mailboxId: string;
  mailboxEmail: string;
  mailboxName: string;
  labelIds: string[];
  unread: boolean;
  starred: boolean;
  important: boolean;
  from: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  date: string;
  internalDateMs: number;
  snippet: string;
  bodyText: string;
  messageIdHeader: string;
  attachments: GmailAttachmentMeta[];
  draftId?: string;
}

export interface GmailLabelItem {
  id: string;
  name: string;
  type: 'system' | 'user';
  messagesUnread?: number;
  messagesTotal?: number;
}

export interface GmailComposeAttachment {
  filename: string;
  mimeType: string;
  contentBase64: string;
  size: number;
}

// ==========================================
// Enterprise Super Admin Domain Types
// ==========================================

export type AssignmentStatus =
  | 'draft'
  | 'open'
  | 'proposal_pending'
  | 'assigned'
  | 'in_progress'
  | 'submitted'
  | 'under_review'
  | 'correction_requested'
  | 'resubmitted'
  | 'approved'
  | 'completed'
  | 'rejected'
  | 'disputed'
  | 'cancelled'
  | 'paused'
  | 'archived';

export interface AssignmentItem {
  id: string;
  title: string;
  description: string;
  instructions: string;
  category: string;
  rewardUsd: number;
  currency: CurrencyCode;
  deadline: string;
  maxParticipants: number;
  eligibility: string;
  requiredAttachments: string;
  briefingUrl: string;
  status: AssignmentStatus;
  assignedToUid: string;
  assignedToName: string;
  version: number;
  createdBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type SubmissionStatus =
  | 'proposal_pending'
  | 'in_progress'
  | 'submitted'
  | 'under_review'
  | 'correction_requested'
  | 'resubmitted'
  | 'approved'
  | 'rejected'
  | 'disputed'
  | 'completed';

export interface AssignmentSubmission {
  id: string;
  assignmentId: string;
  assignmentTitle: string;
  clientUid: string;
  clientName: string;
  status: SubmissionStatus;
  version: number;
  workSummary: string;
  attachmentUrls: string[];
  rewardUsd: number;
  currency: CurrencyCode;
  reviewerFeedback: string;
  reviewedBy: string;
  reviewDueAt?: string;
  creditedTxId?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface VideoCheckpointQuestion {
  id: string;
  minuteMark: number;
  question: string;
  options: string[];
  correctIndex: number;
}

export interface VideoAssessment {
  id: string;
  title: string;
  instructions: string;
  sourceType: 'youtube' | 'direct';
  sourceUrl: string;
  durationMinutes: number;
  viewingIntervalMinutes: number;
  initialThresholdPercent: number;
  reviewThresholdPercent: number;
  rewardUsd: number;
  currency: CurrencyCode;
  maxAttempts: number;
  availableFrom: string;
  availableUntil: string;
  eligibility: string;
  status: 'draft' | 'active' | 'paused' | 'closed';
  requireSignature: boolean;
  checkpoints: VideoCheckpointQuestion[];
  fiveGateRequired: boolean;
  createdBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface VideoAssessmentReview {
  id: string;
  assessmentId: string;
  assessmentTitle: string;
  clientUid: string;
  clientName: string;
  watchedMinutes: number;
  suspiciousSeekingCount: number;
  tabSwitchCount: number;
  checkpointsPassed: number;
  checkpointsTotal: number;
  signatureText: string;
  gates: {
    durationMet: boolean;
    checkpointsPassed: boolean;
    noTampering: boolean;
    signatureVerified: boolean;
    adminApproved: boolean;
  };
  rewardUsd: number;
  status: 'pending' | 'approved' | 'rejected';
  reviewerNote: string;
  reviewedBy: string;
  payoutTxId?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ReferralItem {
  id: string;
  referrerUid: string;
  referrerName: string;
  referredUid: string;
  referredName: string;
  referralCode: string;
  qualificationStatus: 'pending' | 'qualified' | 'disqualified';
  commissionUsd: number;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  paid: boolean;
  fraudFlag: boolean;
  fraudReason: string;
  payoutTxId?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type ComplaintStatus =
  | 'new'
  | 'under_review'
  | 'awaiting_client'
  | 'escalated'
  | 'resolved'
  | 'closed';

export type ComplaintCategory =
  | 'payment'
  | 'withdrawal'
  | 'premium_activation'
  | 'account_access'
  | 'task'
  | 'technical'
  | 'other';

export interface ComplaintItem {
  id: string;
  clientUid: string;
  clientName: string;
  category: ComplaintCategory;
  subject: string;
  description: string;
  status: ComplaintStatus;
  priority: TicketPriority;
  assignedToUid: string;
  assignedToName: string;
  clientResponse: string;
  evidenceUrls: string[];
  resolutionSummary: string;
  escalated: boolean;
  updatedBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ConnectConversation {
  id: string;
  type: 'client' | 'support' | 'staff' | 'admin';
  subject: string;
  participants: string[];
  participantNames: Record<string, string>;
  assignedToUid: string;
  assignedToName: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  lastMessage: string;
  lastSenderEmail: string;
  createdBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ConnectMessage {
  id: string;
  conversationId: string;
  senderUid: string;
  senderEmail: string;
  senderName: string;
  body: string;
  isInternal: boolean;
  attachmentUrl: string;
  createdAt?: Timestamp | null;
}

export type EmailQueueStatus =
  | 'queued'
  | 'processing'
  | 'sent_to_provider'
  | 'delivered'
  | 'retry_scheduled'
  | 'bounced'
  | 'failed';

export interface EmailQueueItem {
  id: string;
  to: string;
  subject: string;
  templateKey: string;
  status: EmailQueueStatus;
  provider: string;
  attempts: number;
  idempotencyKey: string;
  errorMessage: string;
  createdBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type PolicyCategory =
  | 'General'
  | 'Assignments & Tasks'
  | 'Video Watching'
  | 'Financial & Wallet'
  | 'Referrals'
  | 'Security & Data'
  | 'Support & Admin';

export type LegalReviewStatus =
  | 'draft'
  | 'internal_review'
  | 'legal_review_recommended'
  | 'approved_operational';

export interface PolicyHistoryEntry {
  version: string;
  updatedAt: string;
  updatedBy: string;
  note: string;
  status?: 'draft' | 'published' | 'archived';
}

export interface LegalPolicyItem {
  id: string;
  slug?: string;
  title: string;
  category: PolicyCategory;
  status: 'draft' | 'published' | 'archived';
  version: string;
  effectiveDate?: string;
  lastUpdatedDate?: string;
  scheduledPublishAt?: string;
  summary: string;
  keywords?: string[];
  purpose?: string;
  scope?: string;
  definitions?: string[];
  provisions?: string[];
  clientResponsibilities?: string[];
  platformResponsibilities?: string[];
  proceduresAndExceptions?: string[];
  enforcement?: string;
  complaintRoute?: string;
  relatedPolicyIds?: string[];
  legalReviewStatus?: LegalReviewStatus;
  pdfUrl?: string;
  content: string;
  requireReacceptance: boolean;
  history: PolicyHistoryEntry[];
  updatedBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PolicyAcceptanceRecord {
  id: string;
  userId: string;
  clientName: string;
  policyId: string;
  policyTitle: string;
  policyVersion: string;
  status: 'accepted';
  event: 'registration' | 'reacceptance' | 'manual';
  acceptedAt?: Timestamp | null;
}

export interface LegacyStudentProfile {
  id: string;
  uid?: string;
  email?: string;
  fullName?: string;
  displayName?: string;
  phone?: string;
  walletBalance?: number;
  totalEarned?: number;
  status?: string;
  migratedToClientUid?: string;
  migrationStatus?: 'pending_review' | 'mapped' | 'conflict' | 'archived';
  migrationNote?: string;
  createdAt?: Timestamp | null;
}

// ==========================================
// Administrator-Controlled Section Access & Payments
// ==========================================

export type SectionAccessMode = 'free' | 'paid' | 'restricted' | 'account_based';
export type SectionPaymentType = 'one_time' | 'recurring';
export type SectionBillingPeriod = 'none' | 'monthly' | 'quarterly' | 'annual';
export type SectionCurrency = 'KES' | 'USD' | 'NGN' | 'GHS' | 'ZAR';
export type SectionGateway = 'paystack' | 'manual_reference';

export interface SectionAccessConfig {
  id: string;
  name: string;
  description: string;
  clientTabKey?: string;
  accessMode: SectionAccessMode;
  amount: number;
  promotionalAmount: number | null;
  promotionalLabel: string;
  currency: SectionCurrency;
  paymentType: SectionPaymentType;
  billingPeriod: SectionBillingPeriod;
  paymentReferencePrefix: string;
  paymentGateway: SectionGateway;
  accessDurationDays: number;
  renewalRequired: boolean;
  gracePeriodDays: number;
  autoExpire: boolean;
  manualApprovalRequired: boolean;
  allowedClientUids: string[];
  allowedAccountGroups: string[];
  restrictedMessage: string;
  previousConfigSnapshot?: string;
  updatedBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface SectionAccessHistoryEntry {
  reference: string;
  amount: number;
  currency: string;
  status: string;
  date: string;
  note: string;
}

export interface ClientSectionAccess {
  id: string;
  userId: string;
  clientName: string;
  clientEmail: string;
  sectionId: string;
  sectionName: string;
  status: 'active' | 'pending_approval' | 'expired' | 'revoked';
  source: 'payment' | 'manual_grant' | 'account_group' | 'restored';
  paymentReference: string;
  amountPaid: number;
  currency: string;
  activatedAt: string;
  expiresAt: string;
  approvalStatus: 'approved' | 'pending' | 'rejected';
  reason: string;
  grantedBy: string;
  transactionHistory: SectionAccessHistoryEntry[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type SectionAccessPaymentStatus =
  | 'initiated'
  | 'pending_verification'
  | 'verified'
  | 'failed'
  | 'refund_requested'
  | 'refunded'
  | 'reversed';

export interface SectionAccessPayment {
  id: string;
  reference: string;
  userId: string;
  clientName: string;
  clientEmail: string;
  sectionId: string;
  sectionName: string;
  expectedAmount: number;
  amountPaid: number;
  currency: SectionCurrency;
  paymentType: SectionPaymentType;
  billingPeriod: SectionBillingPeriod;
  gateway: SectionGateway;
  status: SectionAccessPaymentStatus;
  gatewayStatus: string;
  accessActivated: boolean;
  paidAt: string;
  failureReason: string;
  refundReason: string;
  verifiedBy: string;
  verificationReceipt: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

// ==========================================
// Academic Marketplace & Partner Platforms
// ==========================================

export type AcademicServiceStatus = 'draft' | 'published' | 'unpublished' | 'archived';

export type AcademicRequestStatus =
  | 'submitted'
  | 'under_review'
  | 'awaiting_payment'
  | 'payment_verified'
  | 'accepted'
  | 'in_progress'
  | 'awaiting_client_info'
  | 'completed'
  | 'rejected'
  | 'cancelled';

export type AcademicPaymentStatus =
  | 'not_required'
  | 'awaiting_payment'
  | 'pending_verification'
  | 'verified'
  | 'failed'
  | 'refunded';

export interface AcademicCategory {
  id: string;
  name: string;
  description: string;
  highlights: string[];
  iconKey: string;
  iconUrl?: string;
  active: boolean;
  displayOrder: number;
  updatedBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface AcademicServiceOption {
  id: string;
  label: string;
  description: string;
  additionalPrice: number;
}

export interface AcademicService {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  shortDescription: string;
  description: string;
  options: AcademicServiceOption[];
  isPaid: boolean;
  price: number;
  currency: SectionCurrency;
  requirements: string;
  deliveryTimeframe: string;
  terms: string;
  status: AcademicServiceStatus;
  updatedBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface AcademicAttachment {
  name: string;
  url: string;
  storagePath: string;
  sizeBytes: number;
  contentType: string;
  uploadedAt: string;
}

export interface AcademicRequestUpdateEntry {
  status: AcademicRequestStatus;
  message: string;
  authorName: string;
  authorRole: string;
  createdAt: string;
}

export interface AcademicServiceRequest {
  id: string;
  reference: string;
  userId: string;
  clientName: string;
  clientEmail: string;
  serviceId: string;
  serviceName: string;
  categoryId: string;
  categoryName: string;
  selectedOptionLabel: string;
  instructions: string;
  subjectDiscipline: string;
  requiredDeliveryDate: string;
  additionalInfo: string;
  attachments: AcademicAttachment[];
  isPaid: boolean;
  amount: number;
  currency: SectionCurrency;
  paymentReference: string;
  paymentStatus: AcademicPaymentStatus;
  paymentVerified: boolean;
  paymentReceipt: string;
  status: AcademicRequestStatus;
  assignedToUid: string;
  assignedToName: string;
  assignedTeam: string;
  latestUpdate: string;
  adminNote: string;
  updates: AcademicRequestUpdateEntry[];
  completedAt: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PartnerPlatform {
  id: string;
  name: string;
  description: string;
  url: string;
  logoUrl: string;
  logoStoragePath?: string;
  logoRemoved?: boolean;
  buttonLabel: string;
  categoryLabel: string;
  published: boolean;
  active: boolean;
  comingSoon: boolean;
  displayOrder: number;
  updatedBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

// ---------------------------------------------------------------------------
// Video Task Attendance, Active Viewing & Participation Verification System
// ---------------------------------------------------------------------------

export type VideoAttendanceStatus =
  | 'NOT_STARTED'
  | 'SESSION_ACTIVE'
  | 'VIEWING_VERIFIED'
  | 'VERIFICATION_REQUIRED'
  | 'INTERRUPTED'
  | 'REVIEW_REQUIRED'
  | 'COMPLETED'
  | 'FAILED';

export type VideoEventType =
  | 'session_started'
  | 'instructions_acknowledged'
  | 'tab_hidden'
  | 'tab_visible'
  | 'window_blur'
  | 'window_focus'
  | 'playback_started'
  | 'playback_paused'
  | 'playback_resumed'
  | 'playback_ended'
  | 'seek_forward_blocked'
  | 'seek_backward'
  | 'speed_change'
  | 'connection_lost'
  | 'connection_restored'
  | 'unexpected_termination'
  | 'question_presented'
  | 'question_answered'
  | 'question_missed'
  | 'bypass_attempt'
  | 'completion_requested'
  | 'completion_rejected';

export type VideoAlertSeverity = 'low' | 'medium' | 'high';

export interface VideoVerificationQuestion {
  id: string;
  taskId: string;
  videoId: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation?: string;
  triggerWindowStartPct?: number;
  triggerWindowEndPct?: number;
  responseWindowSeconds: number;
  maxRetries: number;
  source: 'manual' | 'ai_transcript';
  active: boolean;
  createdBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface SanitizedVideoQuestion {
  id: string;
  taskId: string;
  prompt: string;
  options: string[];
  responseWindowSeconds: number;
  maxRetries: number;
  presentedAtIso: string;
  attemptNumber: number;
}

export interface VideoVerificationResponse {
  id: string;
  sessionId: string;
  sessionReference: string;
  userId: string;
  taskId: string;
  questionId: string;
  prompt: string;
  selectedIndex: number;
  isCorrect: boolean;
  responseTimeSeconds: number;
  attemptNumber: number;
  timedOut: boolean;
  feedback?: string;
  answeredAt: string;
  createdAt?: Timestamp | null;
}

export interface VideoSessionEvent {
  id: string;
  sessionId: string;
  sessionReference: string;
  userId: string;
  taskId: string;
  eventType: VideoEventType;
  detail: string;
  playbackTimeSeconds: number;
  playbackRate: number;
  visibilityState: 'visible' | 'hidden';
  clientTimestampIso: string;
  serverTimestampIso: string;
  createdAt?: Timestamp | null;
}

export interface VideoViewingSession {
  id: string;
  sessionReference: string;
  userId: string;
  clientName: string;
  clientEmail: string;
  taskId: string;
  taskTitle: string;
  videoId: string;
  status: VideoAttendanceStatus;
  instructionsAcknowledged: boolean;
  monitoringDisclosed: boolean;
  startedAtIso: string;
  lastHeartbeatAtIso: string;
  totalElapsedSeconds: number;
  verifiedForegroundSeconds: number;
  requiredDurationSeconds: number;
  playbackProgressSeconds: number;
  completionPercent: number;
  videoEnded: boolean;
  currentPlaybackRate: number;
  allowedPlaybackSpeed: number;
  tabVisibilityEventsCount: number;
  playbackInterruptionsCount: number;
  seekForwardCount: number;
  seekBackwardCount: number;
  speedChangeCount: number;
  questionsRequired: number;
  questionsPresentedCount: number;
  questionsAnsweredCount: number;
  questionsCorrectCount: number;
  questionsMissedCount: number;
  suspiciousScore: number;
  suspiciousFlags: string[];
  interruptionHistory: {
    type: string;
    detail: string;
    atIso: string;
    playbackTimeSeconds: number;
  }[];
  serverReceiptIssued: boolean;
  serverValidationPassed: boolean;
  serverSignature?: string;
  completionRef?: string;
  completedAtIso?: string;
  reviewStatus?: 'pending_review' | 'approved' | 'rejected' | 'investigating';
  reviewerNote?: string;
  reviewedBy?: string;
  reviewedAtIso?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface VideoAttendanceRecord {
  id: string;
  sessionId: string;
  sessionReference: string;
  completionRef: string;
  userId: string;
  clientName: string;
  clientEmail: string;
  taskId: string;
  taskTitle: string;
  videoId: string;
  status: VideoAttendanceStatus;
  requiredDurationSeconds: number;
  totalElapsedSeconds: number;
  verifiedForegroundSeconds: number;
  playbackProgressPercent: number;
  videoEnded: boolean;
  questionsRequired: number;
  questionsAnswered: number;
  questionsCorrect: number;
  questionsMissed: number;
  tabSwitches: number;
  playbackInterruptions: number;
  seekForwardAttempts: number;
  seekBackwardAttempts: number;
  speedChanges: number;
  suspiciousScore: number;
  suspiciousFlags: string[];
  serverValidationPassed: boolean;
  serverValidationSummary: string;
  serverSignature: string;
  reviewStatus: 'pending_review' | 'approved' | 'rejected' | 'investigating';
  reviewerNote?: string;
  reviewedBy?: string;
  reviewedAtIso?: string;
  linkedReviewId?: string;
  completedAtIso: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface VideoCompletionRecord {
  id: string;
  completionRef: string;
  sessionId: string;
  sessionReference: string;
  userId: string;
  clientName: string;
  taskId: string;
  taskTitle: string;
  videoId: string;
  watchDate: string;
  rewardUsd: number;
  status: VideoAttendanceStatus;
  reviewStatus: 'pending_review' | 'approved' | 'rejected' | 'investigating';
  linkedReviewId: string;
  payoutTxId?: string;
  serverSignature: string;
  completedAtIso: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface VideoIntegrityAlert {
  id: string;
  sessionId: string;
  sessionReference: string;
  userId: string;
  clientName: string;
  clientEmail: string;
  taskId: string;
  taskTitle: string;
  alertType:
    | 'repeated_seeking'
    | 'failed_verification'
    | 'rapid_completion'
    | 'repeated_tab_switch'
    | 'playback_manipulation'
    | 'invalid_heartbeat'
    | 'fabricated_submission'
    | 'verification_bypass';
  severity: VideoAlertSeverity;
  detail: string;
  evidenceSummary: string;
  status: 'open' | 'investigating' | 'resolved' | 'dismissed';
  investigatedBy?: string;
  resolutionNote?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}



