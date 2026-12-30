import {
  doc,
  runTransaction,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import { attachAuditLog, attachAuditLogTx } from './audit';
import { makeReference } from './format';
import type {
  AssignmentSubmission,
  PlatformSettings,
  PolicyCategory,
  ReferralItem,
  UserProfile,
  VideoAssessmentReview,
  Withdrawal,
  WithdrawalStatus,
} from '../types';
import type { AdminActor } from './clientOps';

export async function creditSubmissionRewardAtomic(params: {
  actor: AdminActor;
  submission: AssignmentSubmission;
  feedback: string;
}): Promise<{ txId: string; alreadyCredited: boolean }> {
  const txId = `asg_credit_${params.submission.id}`.slice(0, 128);
  const subRef = doc(db, 'assignmentSubmissions', params.submission.id);
  const userRef = doc(db, 'users', params.submission.clientUid);
  const txRef = doc(db, 'walletTransactions', txId);

  return runTransaction(db, async (tx) => {
    const [subSnap, userSnap, txSnap] = await Promise.all([
      tx.get(subRef),
      tx.get(userRef),
      tx.get(txRef),
    ]);
    if (!subSnap.exists()) throw new Error('Submission record not found.');
    if (!userSnap.exists()) throw new Error('Client user account not found.');

    const currentSub = subSnap.data() as AssignmentSubmission;
    if (txSnap.exists() || currentSub.creditedTxId) {
      return { txId: currentSub.creditedTxId || txId, alreadyCredited: true };
    }

    const reward = Number(currentSub.rewardUsd || 0);
    if (reward <= 0) throw new Error('Submission reward must be greater than zero.');

    const user = userSnap.data() as UserProfile;
    const prevBal = Number(user.walletBalance || 0);
    const nextBal = Number((prevBal + reward).toFixed(2));
    const nextEarned = Number((Number(user.totalEarned || 0) + reward).toFixed(2));

    tx.update(subRef, {
      status: 'approved',
      reviewerFeedback: params.feedback.trim().slice(0, 600),
      reviewedBy: params.actor.email.slice(0, 160),
      creditedTxId: txId,
      updatedAt: serverTimestamp(),
    });

    tx.update(userRef, {
      walletBalance: nextBal,
      totalEarned: nextEarned,
      updatedAt: serverTimestamp(),
    });

    tx.set(txRef, {
      id: txId,
      userId: params.submission.clientUid,
      type: 'assignment_reward',
      direction: 'credit',
      amountUsd: reward,
      currency: currentSub.currency || 'USD',
      description: `Approved assignment: ${currentSub.assignmentTitle}`.slice(0, 240),
      reference: makeReference('ASG'),
      status: 'completed',
      actorEmail: params.actor.email.slice(0, 160),
      reason: params.feedback.trim().slice(0, 300) || 'Assignment submission approved',
      idempotencyKey: txId,
      createdAt: serverTimestamp(),
    });

    attachAuditLogTx(tx, {
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      action: 'ASSIGNMENT_SUBMISSION_APPROVED',
      targetType: 'assignmentSubmissions',
      targetId: params.submission.id,
      summary: `Approved submission for "${currentSub.assignmentTitle}" and credited $${reward.toFixed(2)} to ${currentSub.clientName}.`,
      previousValue: `status=${currentSub.status}, wallet=${prevBal.toFixed(2)}`,
      newValue: `status=approved, wallet=${nextBal.toFixed(2)}`,
      reason: params.feedback.trim() || 'Passed quality review',
      result: 'success',
      relatedRecordId: txId,
    });

    return { txId, alreadyCredited: false };
  });
}

export async function creditVideoAssessmentRewardAtomic(params: {
  actor: AdminActor;
  review: VideoAssessmentReview;
  reviewerNote: string;
}): Promise<{ txId: string; alreadyCredited: boolean }> {
  const txId = `vid_assess_${params.review.id}`.slice(0, 128);
  const revRef = doc(db, 'videoAssessmentReviews', params.review.id);
  const userRef = doc(db, 'users', params.review.clientUid);
  const txRef = doc(db, 'walletTransactions', txId);

  return runTransaction(db, async (tx) => {
    const [revSnap, userSnap, txSnap] = await Promise.all([
      tx.get(revRef),
      tx.get(userRef),
      tx.get(txRef),
    ]);
    if (!revSnap.exists()) throw new Error('Assessment review record not found.');
    if (!userSnap.exists()) throw new Error('Client user account not found.');

    const current = revSnap.data() as VideoAssessmentReview;
    if (txSnap.exists() || current.payoutTxId) {
      return { txId: current.payoutTxId || txId, alreadyCredited: true };
    }

    const reward = Number(current.rewardUsd || 0);
    if (reward <= 0) throw new Error('Assessment reward must be greater than zero.');

    const user = userSnap.data() as UserProfile;
    const prevBal = Number(user.walletBalance || 0);
    const nextBal = Number((prevBal + reward).toFixed(2));
    const nextEarned = Number((Number(user.totalEarned || 0) + reward).toFixed(2));

    tx.update(revRef, {
      status: 'approved',
      gates: { ...current.gates, adminApproved: true },
      reviewerNote: params.reviewerNote.trim().slice(0, 500),
      reviewedBy: params.actor.email.slice(0, 160),
      payoutTxId: txId,
      updatedAt: serverTimestamp(),
    });

    tx.update(userRef, {
      walletBalance: nextBal,
      totalEarned: nextEarned,
      updatedAt: serverTimestamp(),
    });

    tx.set(txRef, {
      id: txId,
      userId: current.clientUid,
      type: 'video_assessment',
      direction: 'credit',
      amountUsd: reward,
      currency: 'USD',
      description: `Approved video assessment: ${current.assessmentTitle}`.slice(0, 240),
      reference: makeReference('VAS'),
      status: 'completed',
      actorEmail: params.actor.email.slice(0, 160),
      reason: params.reviewerNote.trim().slice(0, 300) || '5-gate video verification passed',
      idempotencyKey: txId,
      createdAt: serverTimestamp(),
    });

    attachAuditLogTx(tx, {
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      action: 'VIDEO_ASSESSMENT_APPROVED',
      targetType: 'videoAssessmentReviews',
      targetId: current.id,
      summary: `5-gate approved "${current.assessmentTitle}" and credited $${reward.toFixed(2)} to ${current.clientName}.`,
      previousValue: `status=${current.status}, wallet=${prevBal.toFixed(2)}`,
      newValue: `status=approved, wallet=${nextBal.toFixed(2)}`,
      reason: params.reviewerNote.trim() || 'Passed 5-gate verification',
      result: 'success',
      relatedRecordId: txId,
    });

    return { txId, alreadyCredited: false };
  });
}

export async function creditReferralCommissionAtomic(params: {
  actor: AdminActor;
  referral: ReferralItem;
  reason: string;
}): Promise<{ txId: string; alreadyPaid: boolean }> {
  const txId = `ref_comm_${params.referral.id}`.slice(0, 128);
  const refDocRef = doc(db, 'referrals', params.referral.id);
  const userRef = doc(db, 'users', params.referral.referrerUid);
  const txRef = doc(db, 'walletTransactions', txId);

  return runTransaction(db, async (tx) => {
    const [rSnap, uSnap, tSnap] = await Promise.all([
      tx.get(refDocRef),
      tx.get(userRef),
      tx.get(txRef),
    ]);
    if (!rSnap.exists()) throw new Error('Referral record not found.');
    if (!uSnap.exists()) throw new Error('Referrer user account not found.');

    const current = rSnap.data() as ReferralItem;
    if (current.fraudFlag) throw new Error('Cannot pay a commission on a fraud-flagged referral.');
    if (current.qualificationStatus !== 'qualified') {
      throw new Error('Referral must be marked qualified before paying commission.');
    }
    if (current.paid || tSnap.exists() || current.payoutTxId) {
      return { txId: current.payoutTxId || txId, alreadyPaid: true };
    }

    const commission = Number(current.commissionUsd || 0);
    if (commission <= 0) throw new Error('Commission amount must be greater than zero.');

    const user = uSnap.data() as UserProfile;
    const prevBal = Number(user.walletBalance || 0);
    const nextBal = Number((prevBal + commission).toFixed(2));
    const nextEarned = Number((Number(user.totalEarned || 0) + commission).toFixed(2));

    tx.update(refDocRef, {
      approvalStatus: 'approved',
      paid: true,
      payoutTxId: txId,
      updatedAt: serverTimestamp(),
    });

    tx.update(userRef, {
      walletBalance: nextBal,
      totalEarned: nextEarned,
      updatedAt: serverTimestamp(),
    });

    tx.set(txRef, {
      id: txId,
      userId: current.referrerUid,
      type: 'referral',
      direction: 'credit',
      amountUsd: commission,
      currency: 'USD',
      description: `Referral commission for ${current.referredName} (${current.referralCode})`.slice(0, 240),
      reference: makeReference('REF'),
      status: 'completed',
      actorEmail: params.actor.email.slice(0, 160),
      reason: params.reason.trim().slice(0, 300) || 'Qualified referral approved',
      idempotencyKey: txId,
      createdAt: serverTimestamp(),
    });

    attachAuditLogTx(tx, {
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      action: 'REFERRAL_COMMISSION_PAID',
      targetType: 'referrals',
      targetId: current.id,
      summary: `Paid $${commission.toFixed(2)} referral commission to ${current.referrerName}.`,
      previousValue: `paid=false, wallet=${prevBal.toFixed(2)}`,
      newValue: `paid=true, wallet=${nextBal.toFixed(2)}`,
      reason: params.reason.trim() || 'Verified referral eligibility',
      result: 'success',
      relatedRecordId: txId,
    });

    return { txId, alreadyPaid: false };
  });
}

export async function transitionWithdrawalAtomic(params: {
  actor: AdminActor;
  withdrawal: Withdrawal;
  nextStatus: WithdrawalStatus;
  payoutReference?: string;
  adminNote: string;
}): Promise<void> {
  // Financial integrity guard: approving NEVER marks a withdrawal as Paid.
  if (params.nextStatus === 'paid') {
    const cleanRef = (params.payoutReference || '').trim();
    if (cleanRef.length < 4) {
      throw new Error(
        'A verified payment reference (at least 4 characters) is mandatory before marking a withdrawal as Paid.',
      );
    }
    if (params.withdrawal.status === 'pending' || params.withdrawal.status === 'under_review') {
      throw new Error(
        'Approve and move this withdrawal to Processing before confirming it as Paid.',
      );
    }
  }

  const wdRef = doc(db, 'withdrawals', params.withdrawal.id);
  const userRef = doc(db, 'users', params.withdrawal.userId);
  const refundTxId = `wd_refund_${params.withdrawal.id}`.slice(0, 128);
  const refundTxRef = doc(db, 'walletTransactions', refundTxId);

  await runTransaction(db, async (tx) => {
    const [wdSnap, userSnap, refundSnap] = await Promise.all([
      tx.get(wdRef),
      tx.get(userRef),
      tx.get(refundTxRef),
    ]);
    if (!wdSnap.exists()) throw new Error('Withdrawal record not found.');
    if (!userSnap.exists()) throw new Error('Client user account not found.');

    const wd = wdSnap.data() as Withdrawal;
    const user = userSnap.data() as UserProfile;
    const prevStatus = wd.status;

    if (prevStatus === 'paid' || prevStatus === 'rejected' || prevStatus === 'cancelled') {
      throw new Error(`Withdrawal is already finalized (${prevStatus}).`);
    }

    const wdUpdates: Record<string, unknown> = {
      status: params.nextStatus,
      adminNote: params.adminNote.trim().slice(0, 300),
      processedBy: params.actor.email.slice(0, 160),
      updatedAt: serverTimestamp(),
    };
    if (params.nextStatus === 'paid') {
      wdUpdates.payoutReference = (params.payoutReference || '').trim().slice(0, 120);
      wdUpdates.paidAt = new Date().toISOString();
    }
    tx.update(wdRef, wdUpdates);

    if (params.nextStatus === 'paid') {
      tx.update(userRef, {
        pendingBalance: Number(Math.max(0, Number(user.pendingBalance || 0) - wd.amountUsd).toFixed(2)),
        totalWithdrawn: Number((Number(user.totalWithdrawn || 0) + wd.amountUsd).toFixed(2)),
        updatedAt: serverTimestamp(),
      });
    } else if (
      (params.nextStatus === 'rejected' || params.nextStatus === 'failed' || params.nextStatus === 'cancelled') &&
      !refundSnap.exists()
    ) {
      tx.update(userRef, {
        walletBalance: Number((Number(user.walletBalance || 0) + wd.amountUsd).toFixed(2)),
        pendingBalance: Number(Math.max(0, Number(user.pendingBalance || 0) - wd.amountUsd).toFixed(2)),
        updatedAt: serverTimestamp(),
      });
      tx.set(refundTxRef, {
        id: refundTxId,
        userId: wd.userId,
        type: 'refund',
        direction: 'credit',
        amountUsd: wd.amountUsd,
        currency: wd.currency,
        description: `Automatic hold release for ${params.nextStatus} withdrawal ${wd.reference}`.slice(0, 240),
        reference: wd.reference,
        status: 'reversed',
        actorEmail: params.actor.email.slice(0, 160),
        reason: params.adminNote.trim().slice(0, 300) || `Withdrawal ${params.nextStatus}`,
        idempotencyKey: refundTxId,
        createdAt: serverTimestamp(),
      });
    }

    attachAuditLogTx(tx, {
      actorUid: params.actor.uid,
      actorEmail: params.actor.email,
      action: `WITHDRAWAL_${params.nextStatus.toUpperCase()}`,
      targetType: 'withdrawals',
      targetId: wd.id,
      summary: `Withdrawal ${wd.reference} ($${wd.amountUsd.toFixed(2)}) moved ${prevStatus} → ${params.nextStatus}.`,
      previousValue: prevStatus,
      newValue: params.nextStatus,
      reason: params.adminNote.trim() || `Transitioned to ${params.nextStatus}`,
      result: 'success',
      relatedRecordId: params.payoutReference?.trim() || wd.reference,
    });
  });
}

export async function saveEnterpriseSettingsWithAudit(params: {
  actor: AdminActor;
  settings: PlatformSettings;
  actionCode: string;
  reason: string;
  summary: string;
}): Promise<void> {
  const cleanReason = params.reason.trim();
  if (cleanReason.length < 4) {
    throw new Error('Provide an audit reason (at least 4 characters) before saving configuration changes.');
  }

  const s = params.settings;
  const payload: Record<string, unknown> = {
    registrationOpen: Boolean(s.registrationOpen),
    freeRegistration: Boolean(s.freeRegistration),
    registrationFeeUsd: Math.max(0, Math.min(500, Number(s.registrationFeeUsd) || 0)),
    activationFeeUsd: Math.max(0, Math.min(500, Number(s.activationFeeUsd) || 0)),
    activationFeeEnabled: Boolean(s.activationFeeEnabled),
    requireAdminApproval: Boolean(s.requireAdminApproval),
    requireOnboardingComplete: s.requireOnboardingComplete !== false,
    premiumEnabled: s.premiumEnabled !== false,
    requirePaymentBeforeTasks: Boolean(s.requirePaymentBeforeTasks),
    registrationMode: s.registrationMode || 'open',
    globalFreeRegistration: Boolean(s.globalFreeRegistration),
    paymentEnforcementMode: s.paymentEnforcementMode || 'before_tasks',
    premiumDurationDays: Math.max(1, Math.min(730, Number(s.premiumDurationDays) || 30)),
    minWithdrawalUsd: Math.max(1, Math.min(1000, Number(s.minWithdrawalUsd) || 5)),
    maxWithdrawalUsd: Math.max(5, Math.min(100000, Number(s.maxWithdrawalUsd) || 5000)),
    dailyWithdrawalLimitUsd: Math.max(5, Math.min(500000, Number(s.dailyWithdrawalLimitUsd) || 10000)),
    withdrawalFeePercent: Math.max(0, Math.min(25, Number(s.withdrawalFeePercent) || 0)),
    withdrawalFeeMandatory: Boolean(s.withdrawalFeeMandatory),
    requireWithdrawalApproval: s.requireWithdrawalApproval !== false,
    withdrawalProcessingTime: (s.withdrawalProcessingTime || '24–48 business hours').slice(0, 80),
    referralCommissionUsd: Math.max(0, Math.min(500, Number(s.referralCommissionUsd) || 0)),
    referralCommissionPercent: Math.max(0, Math.min(50, Number(s.referralCommissionPercent) || 0)),
    maxUploadSizeMb: Math.max(1, Math.min(100, Number(s.maxUploadSizeMb) || 15)),
    marketplaceEnabled: s.marketplaceEnabled !== false,
    videoCampaignsEnabled: s.videoCampaignsEnabled !== false,
    defaultCurrency: s.defaultCurrency || 'USD',
    fxRates: s.fxRates || { USD: 1, KES: 130, NGN: 1550, GHS: 15.2 },
    growthMonthlyUsd: Math.max(0, Math.min(1000, Number(s.growthMonthlyUsd) || 0)),
    growthQuarterlyUsd: Math.max(0, Math.min(3000, Number(s.growthQuarterlyUsd) || 0)),
    proMonthlyUsd: Math.max(0, Math.min(1000, Number(s.proMonthlyUsd) || 0)),
    proQuarterlyUsd: Math.max(0, Math.min(3000, Number(s.proQuarterlyUsd) || 0)),
    maintenanceMode: Boolean(s.maintenanceMode),
    brandTagline: (s.brandTagline || '').trim().slice(0, 160) || 'Client Task Rewards & Digital Wallet Platform',
    supportEmail: (s.supportEmail || '').trim().slice(0, 160) || 'support@taskpaycom.com',
    announcement: (s.announcement || '').trim().slice(0, 240),
    websiteName: (s.websiteName || 'TASKPAYCOM').trim().slice(0, 80),
    primaryColor: (s.primaryColor || '#00D98B').trim().slice(0, 30),
    secondaryColor: (s.secondaryColor || '#38BDF8').trim().slice(0, 30),
    whatsappNumber: (s.whatsappNumber || '').trim().slice(0, 40),
    maintenanceNotice: (s.maintenanceNotice || '').trim().slice(0, 400),
    footerNotice: (s.footerNotice || '').trim().slice(0, 300),
    logoUrl: (s.logoUrl || '').trim().slice(0, 600),
    faviconUrl: (s.faviconUrl || '').trim().slice(0, 600),
    heroBackgroundUrl: (s.heroBackgroundUrl || '').trim().slice(0, 600),
    dashboardWallpaperUrl: (s.dashboardWallpaperUrl || '').trim().slice(0, 600),
    updatedBy: (params.actor.email || params.actor.uid).slice(0, 160),
    updatedAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'platformMeta', 'settings'), payload);
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: params.actionCode,
    targetType: 'platformMeta',
    targetId: 'settings',
    summary: params.summary.slice(0, 400),
    reason: cleanReason.slice(0, 400),
    result: 'success',
  });
  await batch.commit();
}

export const POLICY_CATEGORIES: PolicyCategory[] = [
  'General',
  'Assignments & Tasks',
  'Video Watching',
  'Financial & Wallet',
  'Referrals',
  'Security & Data',
  'Support & Admin',
];

const BASELINE_POLICY_TITLES: Record<PolicyCategory, string[]> = {
  General: [
    'Terms of Service',
    'Platform Acceptable Use Policy',
    'Client Eligibility & Age Policy',
    'Single Account Per Person Policy',
    'Client Terminology & Account Scope',
    'Service Availability & Maintenance',
    'Intellectual Property Rights',
    'Limitation of Liability',
    'Governing Law & Jurisdiction',
    'Policy Amendment & Reacceptance',
    'Force Majeure Notice',
    'Third-Party Services Disclosure',
  ],
  'Assignments & Tasks': [
    'Marketplace Participation Rules',
    'Assignment Allocation Fairness',
    'Submission Quality Standards',
    '90-Minute Administrative Review SLA',
    'Correction & Resubmission Policy',
    'Plagiarism & Original Work Policy',
    'Assignment Deadline Enforcement',
    'Dispute Resolution Procedure',
    'Attachment & Briefing Usage Rules',
    'Cancelled Assignment Compensation',
    'Version History Retention Policy',
    'Client Confidentiality Agreement',
  ],
  'Video Watching': [
    'Video Campaign Viewing Integrity',
    'Anti-Seeking & Tab-Switch Rules',
    '20+ Minute Checkpoint Question Policy',
    'Completion Evidence & Verification',
    'Five-Gate Payout Verification Policy',
    'Daily Campaign Limit Rules',
    'Client Signature Attestation Policy',
    'Automated Bot & Script Prohibition',
    'Disqualified Watch Session Appeals',
    'Sponsor Content Compliance Rules',
    'Video Assessment Retake Limits',
  ],
  'Financial & Wallet': [
    'Client Wallet Terms & Accounting',
    'Primary Currency & FX Conversion',
    'Activation Fee Disclosure Policy',
    'Premium Subscription Billing Terms',
    'Premium Renewal, Pause & Cancellation',
    'Minimum & Maximum Withdrawal Rules',
    'Daily Withdrawal Limit Policy',
    'Withdrawal Fee & Exemption Policy',
    'Mandatory Payout Reference Verification',
    'Failed Transfer & Refund Handling',
    'Immutable Ledger Adjustment Policy',
    'Dual Approval High-Risk Threshold',
    'Paystack Processing & Settlement',
    'Tax Responsibility Notice',
  ],
  Referrals: [
    'Referral Program Eligibility',
    'Referral Code Usage Guidelines',
    'Commission Qualification Requirements',
    'Anti-Self-Referral & Fraud Rules',
    'Duplicate Commission Prevention',
    'Referral Payout Timing & Disputes',
    'Promotional Spam Prohibition',
    'Referral Tier & Bonus Adjustments',
    'Program Suspension Conditions',
    'Legacy Referral Preservation Policy',
  ],
  'Security & Data': [
    'Privacy Policy',
    'Data Retention & Archival Policy',
    'Email Verification Requirement',
    'Password Recovery & Session Security',
    'Multi-Mailbox Gmail Access Control',
    'Participant-Scoped Messaging Privacy',
    'Document Upload & Storage Security',
    'Security Incident Notification',
    'Suspicious Activity Investigation',
    'Cookie & Local Storage Notice',
    'Legacy Student Profile Migration Privacy',
  ],
  'Support & Admin': [
    'Client Support Service Levels',
    'Complaints Escalation Procedure',
    'Public Review Moderation Standards',
    'Homepage Testimonial Selection',
    'Email Change Verification Protocol',
    'Phone Correction Verification Protocol',
    'Account Suspension & Appeal Rights',
    'Staff Code of Conduct & RBAC',
    'Immutable Audit Log Governance',
    'Super Admin Restricted Permissions',
  ],
};

export function getBaseline80Policies() {
  const result: {
    id: string;
    title: string;
    category: PolicyCategory;
    summary: string;
    content: string;
  }[] = [];
  let idx = 1;
  for (const category of POLICY_CATEGORIES) {
    for (const title of BASELINE_POLICY_TITLES[category]) {
      const code = String(idx).padStart(2, '0');
      result.push({
        id: `pol_${code}_${category.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        title,
        category,
        summary: `Official TASKPAYCOM baseline policy governing ${title.toLowerCase()}.`,
        content: `TASKPAYCOM Policy #${code} — ${title}\n\nCategory: ${category}\nStatus: Baseline Record\n\nThis policy establishes operational standards, compliance expectations, and client/administrator responsibilities for ${title.toLowerCase()} across the TASKPAYCOM platform. All updates require version tracking and administrative audit logging.`,
      });
      idx += 1;
    }
  }
  return result;
}
