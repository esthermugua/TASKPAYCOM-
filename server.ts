import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { registerGmailRoutes } from './server-gmail';
import { registerVideoAttendanceRoutes } from './server-video';
import { registerComplianceRoutes } from './server-compliance';
import {
  recordWebhookPaymentIfMonthlyActivation,
  registerMembershipAndReferralRoutes,
} from './server-membership-referral';
import { registerActivationRoutes } from './server-activation';
import { registerManualPaymentRoutes } from './server-manual-payments';
import { registerEmailEngineRoutes } from './server-email-engine';
import {
  getFirebaseConfigSource,
  getFirebaseProjectId,
  getFirestoreDatabaseId,
  verifyCallerIsAdmin,
  verifyFirebaseBearerToken,
} from './server-firebase-config';
import {
  isDatabaseConfigured,
  processVerifiedPaystackTransactionInPg,
  recordProviderEventOnlyInPg,
  registerNeonFinanceRoutes,
} from './server-neon-finance';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY || '';
const APP_URL = process.env.APP_URL || `http://localhost:${PORT}`;

function getAllowedOrigins(): Set<string> {
  const origins = new Set<string>(['http://localhost:3000', 'http://127.0.0.1:3000']);
  const candidates = [
    process.env.APP_URL,
    process.env.ALLOWED_ORIGIN,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : '',
  ];
  for (const item of candidates) {
    if (!item) continue;
    try {
      origins.add(new URL(item).origin);
    } catch {
      // Ignore malformed origin values
    }
  }
  return origins;
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigins = getAllowedOrigins();
  app.use((req, res, next) => {
    const origin = String(req.headers.origin || '');
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Requested-With');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(
    express.json({
      limit: '15mb',
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    }),
  );

  // Secure Hybrid Multi-Mailbox Gmail API Proxy
  registerGmailRoutes(app);

  // Server-Authoritative Video Task Attendance & Verification Engine
  registerVideoAttendanceRoutes(app);

  // Reusable Policy & Compliance, Fraud Detection & Screening Engine
  registerComplianceRoutes(app);

  // Monthly Client Account Activation & Client Referral Programme Engine
  registerMembershipAndReferralRoutes(app);

  // Client Activation Checklist, Backend Activation Gate & Direct Workplace Links
  registerActivationRoutes(app);

  // Manual Payment Submission, Duplicate Detection & Admin Verification Engine (ALL payments are manual)
  registerManualPaymentRoutes(app);

  // Automated TASKPAY Email Engine (Templates, Manual-Approval Guard, Campaigns, Delivery Logs & Retry)
  registerEmailEngineRoutes(app);

  // Neon PostgreSQL Authoritative Financial Ledger & Health Check Routes
  registerNeonFinanceRoutes(app);

  // Lightweight health & integration readiness endpoints (never exposes secret keys)
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'TASKPAYCOM',
      timestamp: new Date().toISOString(),
    });
  });

  // Records client profile creation failures (requires valid Firebase ID token; never logs secrets/passwords)
  app.post('/api/registration/report-issue', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required to report a registration profile issue.' });
      return;
    }
    const body = (req.body || {}) as { stage?: unknown; code?: unknown; message?: unknown };
    const stage = String(body.stage || 'profile_create').slice(0, 60);
    const code = String(body.code || 'unknown').slice(0, 80);
    const message = String(body.message || '').slice(0, 300);
    console.error(
      '[TASKPAY Registration Profile Failure]',
      JSON.stringify({
        uid: caller.uid,
        emailVerified: caller.emailVerified,
        stage,
        code,
        message,
        timestamp: new Date().toISOString(),
      }),
    );
    res.json({ logged: true, uid: caller.uid });
  });

  app.get('/api/health/firebase', (_req, res) => {
    const projectId = getFirebaseProjectId();
    const databaseId = getFirestoreDatabaseId();
    const configSource = getFirebaseConfigSource();
    res.json({
      configured: Boolean(projectId),
      configSource,
      projectId: projectId || null,
      databaseId: databaseId || '(default)',
      paystackMode: PAYSTACK_SECRET_KEY.startsWith('sk_live_')
        ? 'live'
        : PAYSTACK_SECRET_KEY.startsWith('sk_test_')
          ? 'test'
          : 'unconfigured',
      emailProvider: process.env.RESEND_API_KEY
        ? 'resend'
        : process.env.SMTP_HOST && process.env.SMTP_USER
          ? 'smtp'
          : 'firebase_auth_only',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/paystack/status', (_req, res) => {
    res.json({
      configured: Boolean(PAYSTACK_SECRET_KEY && PAYSTACK_SECRET_KEY.startsWith('sk_')),
      mode: PAYSTACK_SECRET_KEY.startsWith('sk_live_')
        ? 'live'
        : PAYSTACK_SECRET_KEY.startsWith('sk_test_')
          ? 'test'
          : 'unconfigured',
      publicKeySet: Boolean(process.env.VITE_PAYSTACK_PUBLIC_KEY),
    });
  });

  // Automatic payment checkout is disabled. TASKPAY.COM enforces manual admin verification.
  app.post('/api/paystack/initialize', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Sign in with a verified account to continue.' });
      return;
    }
    res.status(403).json({
      error: 'Automatic payment gateway checkout is disabled on TASKPAY.COM. Submit payments manually via /api/manual-payments/submit for administrator verification.',
      manualVerificationOnly: true,
    });
  });

  // Server-side Paystack transaction verification (requires verified Firebase user)
  app.get('/api/paystack/verify/:reference', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required to verify a transaction.' });
      return;
    }
    if (!PAYSTACK_SECRET_KEY || !PAYSTACK_SECRET_KEY.startsWith('sk_')) {
      res.status(503).json({
        error: 'Paystack secret key is not configured on the server.',
      });
      return;
    }

    const reference = String(req.params.reference || '').trim();
    if (!reference || !/^[a-zA-Z0-9_\-]+$/.test(reference)) {
      res.status(400).json({ error: 'Invalid transaction reference format.' });
      return;
    }

    try {
      const response = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
          },
        },
      );
      const data = await response.json();
      if (!response.ok || !data?.status) {
        res.status(response.status >= 400 ? response.status : 502).json({
          error: data?.message || 'Paystack verification failed.',
        });
        return;
      }
      res.json({
        verified: data.data.status === 'success',
        status: data.data.status,
        reference: data.data.reference,
        amountMinor: data.data.amount,
        currency: data.data.currency,
        paidAt: data.data.paid_at,
        customerEmail: data.data.customer?.email || '',
      });
    } catch (error) {
      console.error('Paystack verify error:', error);
      res.status(500).json({ error: 'Network error verifying transaction with Paystack.' });
    }
  });

  // Server-side Paystack read endpoints (Admin / Super Admin only; never expose secret keys)
  app.get('/api/paystack/transactions', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Administrator privileges required to view Paystack transactions.' });
      return;
    }
    if (!PAYSTACK_SECRET_KEY || !PAYSTACK_SECRET_KEY.startsWith('sk_')) {
      res.status(503).json({ error: 'PAYSTACK_SECRET_KEY is not configured on the server.' });
      return;
    }
    const perPage = Math.min(100, Math.max(10, Number(req.query.perPage) || 50));
    try {
      const response = await fetch(`https://api.paystack.co/transaction?perPage=${perPage}`, {
        headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` },
      });
      const data = await response.json();
      if (!response.ok || !data?.status) {
        res.status(response.status >= 400 ? response.status : 502).json({ error: data?.message || 'Unable to load Paystack transactions.' });
        return;
      }
      res.json({ transactions: Array.isArray(data.data) ? data.data : [] });
    } catch {
      res.status(500).json({ error: 'Network error reaching Paystack transactions API.' });
    }
  });

  app.get('/api/paystack/transfers', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Administrator privileges required to view Paystack transfers.' });
      return;
    }
    if (!PAYSTACK_SECRET_KEY || !PAYSTACK_SECRET_KEY.startsWith('sk_')) {
      res.status(503).json({ error: 'PAYSTACK_SECRET_KEY is not configured on the server.' });
      return;
    }
    try {
      const response = await fetch('https://api.paystack.co/transfer?perPage=50', {
        headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` },
      });
      const data = await response.json();
      if (!response.ok || !data?.status) {
        res.status(response.status >= 400 ? response.status : 502).json({ error: data?.message || 'Unable to load Paystack transfers.' });
        return;
      }
      res.json({ transfers: Array.isArray(data.data) ? data.data : [] });
    } catch {
      res.status(500).json({ error: 'Network error reaching Paystack transfers API.' });
    }
  });

  app.get('/api/paystack/refunds', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Administrator privileges required to view Paystack refunds.' });
      return;
    }
    if (!PAYSTACK_SECRET_KEY || !PAYSTACK_SECRET_KEY.startsWith('sk_')) {
      res.status(503).json({ error: 'PAYSTACK_SECRET_KEY is not configured on the server.' });
      return;
    }
    try {
      const response = await fetch('https://api.paystack.co/refund?perPage=50', {
        headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` },
      });
      const data = await response.json();
      if (!response.ok || !data?.status) {
        res.status(response.status >= 400 ? response.status : 502).json({ error: data?.message || 'Unable to load Paystack refunds.' });
        return;
      }
      res.json({ refunds: Array.isArray(data.data) ? data.data : [] });
    } catch {
      res.status(500).json({ error: 'Network error reaching Paystack refunds API.' });
    }
  });

  // Automatic section and academic payment checkout/verification are disabled.
  // TASKPAY.COM enforces manual administrator verification for every payment.
  app.post('/api/section-payments/initialize', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Sign in with a verified account to continue.' });
      return;
    }
    res.status(403).json({
      error: 'Automatic section payment checkout is disabled on TASKPAY.COM. All payments require manual administrator verification.',
      manualVerificationOnly: true,
    });
  });

  app.post('/api/section-payments/verify', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    res.status(403).json({
      error: 'Automatic payment verification is disabled on TASKPAY.COM. All payments must be personally verified and approved by an authorized administrator.',
      manualVerificationOnly: true,
    });
  });

  app.post('/api/academic-payments/initialize', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Sign in with a verified account to continue.' });
      return;
    }
    res.status(403).json({
      error: 'Automatic academic service payment checkout is disabled on TASKPAY.COM. All payments require manual administrator verification.',
      manualVerificationOnly: true,
    });
  });

  app.post('/api/academic-payments/verify', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    res.status(403).json({
      error: 'Automatic payment verification is disabled on TASKPAY.COM. All payments must be personally verified and approved by an authorized administrator.',
      manualVerificationOnly: true,
    });
  });

  // Paystack webhook signature verification endpoint (uses raw request body)
  app.post('/api/paystack/webhook', async (req, res) => {
    if (!PAYSTACK_SECRET_KEY || !PAYSTACK_SECRET_KEY.startsWith('sk_')) {
      res.status(503).json({ error: 'Webhook secret not configured.' });
      return;
    }
    const sig = String(req.headers['x-paystack-signature'] || '');
    if (!sig) {
      res.status(401).json({ error: 'Missing x-paystack-signature header.' });
      return;
    }
    const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody;
    const bodyBuffer = rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const crypto = await import('crypto');
    const computed = crypto
      .createHmac('sha512', PAYSTACK_SECRET_KEY)
      .update(bodyBuffer)
      .digest('hex');
    const sigBuf = Buffer.from(sig, 'utf8');
    const compBuf = Buffer.from(computed, 'utf8');
    if (sigBuf.length !== compBuf.length || !crypto.timingSafeEqual(sigBuf, compBuf)) {
      res.status(401).json({ error: 'Invalid Paystack webhook signature.' });
      return;
    }
    const eventBody = req.body as {
      event?: string;
      data?: {
        id?: number | string;
        reference?: string;
        amount?: number;
        currency?: string;
        status?: string;
        channel?: string;
        paid_at?: string;
        customer?: { email?: string };
        metadata?: {
          purpose?: string;
          userId?: string;
          requestId?: string;
          sectionId?: string;
          expectedAmount?: number;
        };
      };
    };
    const activationHook = recordWebhookPaymentIfMonthlyActivation(eventBody);

    let pgConfigured = false;
    let pgRecorded = false;
    let pgDuplicate = false;
    let pgPaymentRecordId: string | null = null;

    if (isDatabaseConfigured()) {
      pgConfigured = true;
      const eventType = String(eventBody?.event || 'unknown');
      const tx = eventBody?.data || {};
      const reference = String(tx.reference || '').trim();
      const txStatus = String(tx.status || 'unknown').toLowerCase();
      const txCurrency = String(tx.currency || '').trim().toUpperCase();
      const txAmountMinor = Math.round(Number(tx.amount || 0));
      const txMeta = tx.metadata || {};
      const firebaseUid = typeof txMeta.userId === 'string' ? txMeta.userId.trim() : '';

      try {
        if (
          eventType === 'charge.success' &&
          txStatus === 'success' &&
          reference &&
          firebaseUid &&
          txAmountMinor > 0 &&
          new Set(['KES', 'USD', 'NGN', 'GHS', 'ZAR']).has(txCurrency)
        ) {
          const rawPurpose = String(txMeta.purpose || '').trim().toLowerCase();
          const normalizedPurpose =
            rawPurpose === 'monthly_activation' || rawPurpose === 'account_activation' || rawPurpose === 'activation_fee'
              ? 'monthly_activation'
              : rawPurpose === 'section_access'
                ? 'section_access'
                : rawPurpose === 'academic_service_request' || rawPurpose === 'academic_service'
                  ? 'academic_service'
                  : rawPurpose === 'subscription'
                    ? 'subscription'
                    : 'deposit';

          const expectedAmountMinor =
            typeof txMeta.expectedAmount === 'number' && txMeta.expectedAmount > 0
              ? Math.round(txMeta.expectedAmount * 100)
              : txAmountMinor;

          const paidAtDate = tx.paid_at ? new Date(tx.paid_at) : new Date();
          const pgResult = await processVerifiedPaystackTransactionInPg({
            firebaseUid,
            clientEmail: String(tx.customer?.email || '').trim().toLowerCase(),
            purpose: normalizedPurpose,
            purposeRefId: txMeta.requestId || txMeta.sectionId || null,
            providerReference: reference,
            providerTransactionId: tx.id !== undefined ? String(tx.id) : null,
            providerChannel: tx.channel || null,
            providerStatus: txStatus,
            amountExpectedMinor: expectedAmountMinor,
            amountPaidMinor: txAmountMinor,
            currency: txCurrency,
            paidAt: Number.isNaN(paidAtDate.getTime()) ? new Date() : paidAtDate,
            eventType,
            eventSource: 'webhook',
            signatureVerified: true,
            rawEventPayload: {
              event: eventType,
              reference,
              amount: txAmountMinor,
              currency: txCurrency,
              status: txStatus,
              channel: tx.channel || null,
              paid_at: tx.paid_at || null,
            },
            actorUid: 'paystack_webhook',
            actorEmail: 'webhook@paystack.local',
            actorRole: 'webhook',
            enforceOwnerUid: false,
            metadata: {
              purpose: rawPurpose || normalizedPurpose,
            },
          });

          pgRecorded = !pgResult.duplicate && !pgResult.inProgress;
          pgDuplicate = pgResult.duplicate;
          pgPaymentRecordId = pgResult.paymentRecordId || null;
        } else {
          const eventRes = await recordProviderEventOnlyInPg({
            eventType,
            providerReference: reference || null,
            providerStatus: txStatus,
            signatureVerified: true,
            payload: {
              event: eventType,
              reference: reference || null,
              status: txStatus,
              currency: txCurrency || null,
            },
          });
          pgDuplicate = eventRes.duplicate;
        }
      } catch {
        // Return 500 so Paystack retries webhook delivery when DB is temporarily unavailable
        res.status(500).json({ error: 'Unable to persist verified webhook event to PostgreSQL. Retry requested.' });
        return;
      }
    }

    res.json({
      received: true,
      event: String(eventBody?.event || 'unknown'),
      duplicate: activationHook.duplicate || pgDuplicate,
      activationRecorded: activationHook.recorded,
      pgConfigured,
      pgRecorded,
      pgPaymentRecordId,
    });
  });

  // Honest transactional email provider readiness check (never simulates delivery)
  app.get('/api/email/provider-status', (_req, res) => {
    const hasResend = Boolean(process.env.RESEND_API_KEY);
    const hasSmtp = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);
    const hasGmailOAuth = Boolean(process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID);
    res.json({
      transactionalConfigured: hasResend || hasSmtp,
      provider: hasResend ? 'resend' : hasSmtp ? 'smtp' : 'none',
      gmailOAuthAvailable: hasGmailOAuth,
      timestamp: new Date().toISOString(),
    });
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TASKPAYCOM server listening on http://localhost:${PORT}`);
  });
}

// Only start the standalone listener when executed directly (not imported by Vercel serverless)
if (!process.env.VERCEL) {
  void startServer();
}
