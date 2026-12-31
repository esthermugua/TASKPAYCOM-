import crypto from 'crypto';
import type { Express, Request, Response } from 'express';

const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY || '';
const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const RECEIPT_SECRET = process.env.MEMBERSHIP_RECEIPT_SECRET || PAYSTACK_SECRET_KEY || crypto.randomBytes(32).toString('hex');
const FIREBASE_PROJECT_ID = process.env.VITE_FIREBASE_PROJECT_ID || 'gen-lang-client-0564635569';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let certCache: { certs: Record<string, string>; expiresAt: number } | null = null;
const processedPaymentRefs = new Map<string, { status: string; amountMinor: number; currency: string; atIso: string }>();

async function getGoogleCerts(): Promise<Record<string, string>> {
  if (certCache && Date.now() < certCache.expiresAt) return certCache.certs;
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) throw new Error('Unable to fetch Firebase public signing certificates.');
  const certs = (await resp.json()) as Record<string, string>;
  certCache = { certs, expiresAt: Date.now() + 60 * 60 * 1000 };
  return certs;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

async function verifyBearerToken(req: Request): Promise<VerifiedFirebaseUser | null> {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      iss?: string;
      aud?: string;
      sub?: string;
      exp?: number;
      email?: string;
      email_verified?: boolean;
    };

    if (header.alg !== 'RS256' || !header.kid) return null;
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (!payload.sub || !payload.exp || payload.exp * 1000 < Date.now()) return null;

    const certs = await getGoogleCerts();
    const pem = certs[header.kid];
    if (!pem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const valid = verifier.verify(pem, Buffer.from(parts[2], 'base64url'));
    if (!valid) return null;

    return {
      uid: payload.sub,
      email: String(payload.email || '').toLowerCase(),
      emailVerified: Boolean(payload.email_verified),
    };
  } catch {
    return null;
  }
}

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
    });
  });

  // Initialize Monthly Activation payment on trusted backend (NEVER trusts client-submitted paid flag)
  app.post('/api/membership/initialize-payment', async (req: Request, res: Response) => {
    const caller = await verifyBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Sign in with a verified account to initialize activation payment.' });
      return;
    }
    if (!PAYSTACK_SECRET_KEY || !PAYSTACK_SECRET_KEY.startsWith('sk_')) {
      res.status(503).json({
        error: 'Paystack is not configured on the server yet. Configure PAYSTACK_SECRET_KEY to enable live checkout.',
      });
      return;
    }

    const { amount, currency, billingPeriodKey, reference } = req.body as {
      amount?: number;
      currency?: string;
      billingPeriodKey?: string;
      reference?: string;
    };

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount < 1 || numericAmount > 1000000) {
      res.status(400).json({ error: 'A valid activation fee amount is required.' });
      return;
    }
    const allowedCurrencies = new Set(['KES', 'USD', 'NGN', 'GHS', 'ZAR']);
    const normalizedCurrency = String(currency || 'KES').toUpperCase();
    if (!allowedCurrencies.has(normalizedCurrency)) {
      res.status(400).json({ error: 'Unsupported payment currency.' });
      return;
    }
    const cleanPeriod = String(billingPeriodKey || billingPeriodKeyFromDate(new Date())).trim();
    if (!/^\d{4}-\d{2}$/.test(cleanPeriod)) {
      res.status(400).json({ error: 'Invalid billing period format (expected YYYY-MM).' });
      return;
    }
    const cleanRef = String(reference || `TPACT-${cleanPeriod.replace('-', '')}-${caller.uid.slice(0, 8)}-${Date.now().toString(36).toUpperCase()}`)
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '');

    try {
      const callbackUrl = `${APP_URL.replace(/\/$/, '')}/client?activationPayRef=${encodeURIComponent(cleanRef)}`;
      const response = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: caller.email,
          amount: Math.round(numericAmount * 100),
          currency: normalizedCurrency,
          reference: cleanRef,
          callback_url: callbackUrl,
          metadata: {
            purpose: 'monthly_activation',
            userId: caller.uid,
            billingPeriodKey: cleanPeriod,
            expectedAmount: numericAmount,
            expectedCurrency: normalizedCurrency,
          },
        }),
      });
      const data = await response.json();
      if (!response.ok || !data?.status) {
        res.status(response.status >= 400 ? response.status : 502).json({
          error: data?.message || 'Unable to initialize Paystack activation checkout.',
        });
        return;
      }
      res.json({
        authorizationUrl: data.data.authorization_url,
        accessCode: data.data.access_code,
        reference: data.data.reference,
        billingPeriodKey: cleanPeriod,
      });
    } catch {
      res.status(500).json({ error: 'Network error reaching Paystack.' });
    }
  });

  // Verify Monthly Activation payment directly with Paystack & issue exact calendar-month receipt
  app.post('/api/membership/verify-payment', async (req: Request, res: Response) => {
    const caller = await verifyBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required to verify payment.' });
      return;
    }
    if (!PAYSTACK_SECRET_KEY || !PAYSTACK_SECRET_KEY.startsWith('sk_')) {
      res.status(503).json({
        error: 'Paystack secret key is not configured on the server.',
      });
      return;
    }

    const { reference, expectedAmount, expectedCurrency, billingPeriodKey } = req.body as {
      reference?: string;
      expectedAmount?: number;
      expectedCurrency?: string;
      billingPeriodKey?: string;
    };

    const cleanRef = String(reference || '').trim();
    if (!cleanRef || !/^[a-zA-Z0-9_-]{6,100}$/.test(cleanRef)) {
      res.status(400).json({ error: 'Invalid payment reference format.' });
      return;
    }

    try {
      const response = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(cleanRef)}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` },
        },
      );
      const data = await response.json();
      if (!response.ok || !data?.status) {
        res.status(response.status >= 400 ? response.status : 502).json({
          error: data?.message || 'Paystack verification failed.',
        });
        return;
      }

      const tx = data.data || {};
      const actualCurrency = String(tx.currency || '').toUpperCase();
      const actualAmountMinor = Number(tx.amount || 0);
      const expCurrency = String(expectedCurrency || 'KES').toUpperCase();
      const expMinor = Math.round(Number(expectedAmount || 0) * 100);
      const metaUserId = String(tx.metadata?.userId || '');

      const currencyMatch = actualCurrency === expCurrency;
      const amountMatch = expMinor > 0 ? actualAmountMinor >= expMinor : actualAmountMinor > 0;
      const ownerMatch = !metaUserId || metaUserId === caller.uid;
      const isSuccess = tx.status === 'success' && currencyMatch && amountMatch && ownerMatch;

      const paidAt = tx.paid_at ? new Date(tx.paid_at) : new Date();
      const periodEnd = addCalendarMonthUtc(paidAt);
      const periodKey = String(billingPeriodKey || tx.metadata?.billingPeriodKey || billingPeriodKeyFromDate(paidAt));

      const receiptPayload = `${cleanRef}|${caller.uid}|${periodKey}|${actualAmountMinor}|${actualCurrency}|${tx.status}`;
      const receiptHash = isSuccess
        ? crypto.createHmac('sha256', RECEIPT_SECRET).update(receiptPayload).digest('hex')
        : '';

      if (isSuccess) {
        processedPaymentRefs.set(cleanRef, {
          status: 'success',
          amountMinor: actualAmountMinor,
          currency: actualCurrency,
          atIso: paidAt.toISOString(),
        });
      }

      res.json({
        verified: isSuccess,
        status: isSuccess
          ? 'verified'
          : tx.status === 'failed' || tx.status === 'abandoned'
            ? 'failed'
            : 'pending_verification',
        gatewayStatus: String(tx.status || 'unknown'),
        reference: String(tx.reference || cleanRef),
        amountPaid: Number((actualAmountMinor / 100).toFixed(2)),
        currency: actualCurrency,
        paidAtIso: paidAt.toISOString(),
        periodStartIso: paidAt.toISOString(),
        periodEndIso: periodEnd.toISOString(),
        billingPeriodKey: periodKey,
        currencyMatch,
        amountMatch,
        ownerMatch,
        receiptHash,
      });
    } catch {
      res.status(500).json({ error: 'Network error verifying activation payment.' });
    }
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

  // Signed receipt generator for idempotent referral reward crediting
  app.post('/api/referrals/sign-reward', async (req: Request, res: Response) => {
    const caller = await verifyBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const { referrerUid, referredUid, amount, currency } = req.body as {
      referrerUid?: string;
      referredUid?: string;
      amount?: number;
      currency?: string;
    };
    if (!referrerUid || !referredUid || referrerUid === referredUid) {
      res.status(400).json({ error: 'Invalid referral pair (self-referrals are blocked).' });
      return;
    }
    const payload = `${referrerUid}|${referredUid}|${Number(amount || 0).toFixed(2)}|${String(currency || 'USD').toUpperCase()}`;
    const signature = crypto.createHmac('sha256', RECEIPT_SECRET).update(payload).digest('hex');
    res.json({ signature, issuedAtIso: new Date().toISOString() });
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
      onboardingComplete?: boolean;
      approvalStatus?: string;
      accountStatus?: string;
      activationRequired?: boolean;
      activationSatisfied?: boolean;
    };
    const isLegacy = Boolean(body.onboardingComplete && !body.approvalStatus && body.accountStatus === 'active');
    const activationRequired = body.activationRequired === true;
    const checks = {
      accountExists: true,
      emailVerified: caller.emailVerified,
      registrationComplete: Boolean(body.onboardingComplete),
      adminApproved: isLegacy || body.approvalStatus === 'approved',
      activationSatisfied: isLegacy || !activationRequired || Boolean(body.activationSatisfied),
      notSuspended: body.accountStatus !== 'suspended' && body.accountStatus !== 'disabled',
      notRejected: body.approvalStatus !== 'rejected',
    };
    const allowed = Object.values(checks).every(Boolean);
    const statuses = {
      accountCreated: checks.accountExists,
      emailVerified: checks.emailVerified,
      registrationStatus: !checks.notSuspended
        ? 'suspended'
        : !checks.notRejected
          ? 'rejected'
          : body.approvalStatus === 'changes_requested'
            ? 'corrections_requested'
            : checks.registrationComplete
              ? 'submitted'
              : 'incomplete',
      adminApprovalStatus: isLegacy
        ? 'legacy_approved'
        : body.approvalStatus === 'approved'
          ? 'approved'
          : body.approvalStatus === 'changes_requested'
            ? 'changes_requested'
            : body.approvalStatus === 'rejected'
              ? 'rejected'
              : 'pending',
      activationStatus: !activationRequired
        ? 'off_waived'
        : body.activationSatisfied
          ? 'active'
          : 'awaiting_payment',
      workplaceAccess: allowed
        ? 'granted'
        : !checks.notSuspended
          ? 'blocked_suspended'
          : !checks.notRejected
            ? 'blocked_rejected'
            : !checks.registrationComplete
              ? 'blocked_incomplete'
              : !checks.emailVerified
                ? 'blocked_verification'
                : body.approvalStatus === 'changes_requested'
                  ? 'blocked_corrections'
                  : !checks.adminApproved
                    ? 'blocked_review'
                    : 'blocked_activation',
    };
    res.json({
      allowed,
      uid: caller.uid,
      email: caller.email,
      checks,
      statuses,
      activationFeeDefaultKes: 96,
      checkedAtIso: new Date().toISOString(),
    });
  });
}
