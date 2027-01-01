import crypto from 'crypto';
import type { Express, Request, Response } from 'express';

import {
  verifyCallerIsAdmin,
  verifyFirebaseBearerToken,
} from './server-firebase-config';

const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY || '';
const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const RECEIPT_SECRET = process.env.MEMBERSHIP_RECEIPT_SECRET || PAYSTACK_SECRET_KEY || crypto.randomBytes(32).toString('hex');

const processedPaymentRefs = new Map<string, { status: string; amountMinor: number; currency: string; atIso: string }>();

const verifyBearerToken = verifyFirebaseBearerToken;

/**
 * Exact UTC calendar-month addition (never assumes every month has 30 days).
 * Example: 2026-01-31 + 1 month -> 2026-02-28; 2028-01-31 + 1 month -> 2028-02-29.
 */
export function addCalendarMonthUtc(fromDate: Date): Date {
  const year = fromDate.getUTCFullYear();
  const month = fromDate.getUTCMonth();
  const day = fromDate.getUTCDate();
  const hours = fromDate.getUTCHours();
  const minutes = fromDate.getUTCMinutes();
  const seconds = fromDate.getUTCSeconds();

  const targetMonthIndex = month + 1;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const targetMonth = targetMonthIndex % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);

  return new Date(Date.UTC(targetYear, targetMonth, clampedDay, hours, minutes, seconds));
}

export function billingPeriodKeyFromDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function recordWebhookPaymentIfMonthlyActivation(eventBody: {
  event?: string;
  data?: {
    reference?: string;
    amount?: number;
    currency?: string;
    status?: string;
    metadata?: { purpose?: string };
  };
}): { duplicate: boolean; recorded: boolean } {
  if (eventBody?.event !== 'charge.success') return { duplicate: false, recorded: false };
  const ref = String(eventBody?.data?.reference || '').trim();
  if (!ref || eventBody?.data?.metadata?.purpose !== 'monthly_activation') {
    return { duplicate: false, recorded: false };
  }
  if (processedPaymentRefs.has(ref)) {
    return { duplicate: true, recorded: false };
  }
  processedPaymentRefs.set(ref, {
    status: String(eventBody.data.status || 'success'),
    amountMinor: Number(eventBody.data.amount || 0),
    currency: String(eventBody.data.currency || 'KES').toUpperCase(),
    atIso: new Date().toISOString(),
  });
  return { duplicate: false, recorded: true };
}

export function registerMembershipAndReferralRoutes(app: Express) {
  app.get('/api/membership/status', (_req: Request, res: Response) => {
    res.json({
      manualVerificationOnly: true,
      autoApprovalEnabled: false,
      paystackConfigured: Boolean(PAYSTACK_SECRET_KEY && PAYSTACK_SECRET_KEY.startsWith('sk_')),
      mode: PAYSTACK_SECRET_KEY.startsWith('sk_live_')
        ? 'live'
        : PAYSTACK_SECRET_KEY.startsWith('sk_test_')
          ? 'test'
          : 'unconfigured',
      defaultActivationStatus: 'off',
      paymentRequirementEnabled: false,
      autoCheckoutEnabled: false,
      defaultMonthlyFee: 96,
      defaultCurrency: 'KES',
      billingRule: 'calendar_month',
      mpesaCollectionsStatus: 'manual_admin_verification_only',
      mpesaTransfersStatus: 'requires_manual_admin_payout',
      persistentWebhookIdempotency: false,
      note: 'All TASKPAY.COM payments require manual administrator verification and approval. Automatic payment gateway checkout and approval are disabled.',
    });
  });

  // Automatic payment checkout is intentionally disabled.
  // TASKPAY.COM enforces manual administrator verification for every payment.
  app.post('/api/membership/initialize-payment', async (req: Request, res: Response) => {
    const caller = await verifyBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Sign in with a verified account to continue.' });
      return;
    }
    res.status(403).json({
      error: 'Automatic payment gateway checkout is disabled on TASKPAY.COM. All payments must be submitted via /api/manual-payments/submit and verified manually by an authorized administrator.',
      manualVerificationOnly: true,
    });
  });

  // Automatic payment-triggered activation is intentionally disabled.
  // TASKPAY.COM enforces manual administrator verification for every payment.
  app.post('/api/membership/verify-payment', async (req: Request, res: Response) => {
    const caller = await verifyBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    res.status(403).json({
      error: 'Automatic payment approval is disabled on TASKPAY.COM. Submit your manual payment reference and evidence via /api/manual-payments/submit for administrator verification.',
      manualVerificationOnly: true,
    });
  });

  // Server helper to compute calendar-month period for renewals/admin checks
  app.post('/api/membership/calculate-period', (req: Request, res: Response) => {
    const startRaw = String((req.body as { startIso?: string })?.startIso || '');
    const parsed = startRaw ? new Date(startRaw) : new Date();
    const start = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
    const end = addCalendarMonthUtc(start);
    res.json({
      periodStartIso: start.toISOString(),
      periodEndIso: end.toISOString(),
      billingPeriodKey: billingPeriodKeyFromDate(start),
    });
  });

  // Signed receipt generator for idempotent referral reward crediting (Admin / Super Admin only)
  app.post('/api/referrals/sign-reward', async (req: Request, res: Response) => {
    const caller = await verifyBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const roleCheck = await verifyCallerIsAdmin(caller);
    if (!roleCheck.isAdmin) {
      res.status(403).json({ error: 'Only authorized administrators can sign referral reward approvals.' });
      return;
    }
    const { referrerUid, referredUid, amount, currency } = req.body as {
      referrerUid?: string;
      referredUid?: string;
      amount?: number;
      currency?: string;
    };
    const numericAmount = Number(amount);
    if (
      !referrerUid ||
      !referredUid ||
      referrerUid === referredUid ||
      !Number.isFinite(numericAmount) ||
      numericAmount <= 0 ||
      numericAmount > 500
    ) {
      res.status(400).json({ error: 'Invalid referral pair or reward amount (self-referrals are blocked).' });
      return;
    }
    const payload = `${referrerUid}|${referredUid}|${numericAmount.toFixed(2)}|${String(currency || 'USD').toUpperCase()}`;
    const signature = crypto.createHmac('sha256', RECEIPT_SECRET).update(payload).digest('hex');
    res.json({ signature, approvedBy: caller.email, issuedAtIso: new Date().toISOString() });
  });

  // Honest transactional email provider readiness for registration lifecycle messages
  app.get('/api/registration/email-status', (_req: Request, res: Response) => {
    const hasResend = Boolean(process.env.RESEND_API_KEY);
    const hasSmtp = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);
    res.json({
      transactionalConfigured: hasResend || hasSmtp,
      provider: hasResend ? 'resend' : hasSmtp ? 'smtp' : 'firebase_auth_only',
      emailVerificationSubject: 'Verify Your TASKPAY.COM Account',
      defaultActivationFeeKes: 96,
      defaultActivationStatus: 'off',
    });
  });

  // Server-side Bearer token & workplace eligibility verification helper
  app.post('/api/registration/access-check', async (req: Request, res: Response) => {
    const caller = await verifyBearerToken(req);
    if (!caller) {
      res.status(401).json({ allowed: false, error: 'Valid Firebase authentication token required.' });
      return;
    }
    const body = (req.body || {}) as {
      displayName?: string;
      termsAccepted?: boolean;
      privacyAccepted?: boolean;
      onboardingComplete?: boolean;
      approvalStatus?: string;
      accountStatus?: string;
      accountLifecycleStatus?: string;
      postActivationReviewStatus?: string;
    };
    const rawStatus = String(body.accountStatus || '').toLowerCase();
    const rawLifecycle = String(body.accountLifecycleStatus || '');
    const rawApproval = String(body.approvalStatus || '').toLowerCase();
    const isLegacy = Boolean(body.onboardingComplete && !body.approvalStatus && rawStatus === 'active');
    const isSuspended =
      rawStatus === 'suspended' ||
      rawStatus === 'disabled' ||
      rawLifecycle === 'suspended' ||
      rawLifecycle === 'SUSPENDED';
    const isRejected =
      rawApproval === 'rejected' ||
      rawLifecycle === 'rejected' ||
      rawLifecycle === 'REJECTED';
    const isActive =
      isLegacy ||
      rawLifecycle === 'active' ||
      rawLifecycle === 'ACTIVE' ||
      rawLifecycle === 'ACTIVE_VERIFIED' ||
      rawLifecycle === 'ACTIVE_REVIEW_PENDING' ||
      rawApproval === 'approved';
    const isInfoRequired =
      rawLifecycle === 'information_required' ||
      rawLifecycle === 'CORRECTION_REQUIRED' ||
      rawApproval === 'changes_requested';
    const isUnderReview = rawLifecycle === 'under_review';
    const lifecycleStatus = isSuspended
      ? 'suspended'
      : isRejected
        ? 'rejected'
        : isActive
          ? 'active'
          : isInfoRequired
            ? 'information_required'
            : isUnderReview
              ? 'under_review'
              : 'pending_activation';
    const allowed = lifecycleStatus === 'active';

    const statuses = {
      accountCreated: true,
      emailVerified: caller.emailVerified,
      registrationStatus: isSuspended
        ? 'suspended'
        : isRejected
          ? 'rejected'
          : isInfoRequired
            ? 'corrections_requested'
            : body.onboardingComplete
              ? 'submitted'
              : 'incomplete',
      adminApprovalStatus: isLegacy
        ? 'legacy_approved'
        : isActive
          ? 'approved'
          : isRejected
            ? 'rejected'
            : isInfoRequired
              ? 'changes_requested'
              : isUnderReview
                ? 'in_review'
                : 'pending',
      activationStatus: allowed ? 'active' : 'not_required',
      workplaceAccess: allowed
        ? 'granted'
        : isSuspended
          ? 'blocked_suspended'
          : isRejected
            ? 'blocked_rejected'
            : isInfoRequired
              ? 'blocked_corrections'
              : 'blocked_review',
    };
    res.json({
      allowed,
      lifecycleStatus,
      uid: caller.uid,
      email: caller.email,
      checks: {
        emailVerified: caller.emailVerified,
        accountActive: allowed,
        suspended: isSuspended,
        rejected: isRejected,
      },
      statuses,
      activationFeeDefaultKes: 96,
      checkedAtIso: new Date().toISOString(),
    });
  });
}
