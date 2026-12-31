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
import {
  getFirebaseConfigSource,
  getFirebaseProjectId,
  getFirestoreDatabaseId,
  verifyCallerIsAdmin,
  verifyFirebaseBearerToken,
} from './server-firebase-config';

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

  // Lightweight health & integration readiness endpoints (never exposes secret keys)
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'TASKPAYCOM',
      timestamp: new Date().toISOString(),
    });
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

  // Server-side Paystack transaction initialization (requires verified Firebase user)
  app.post('/api/paystack/initialize', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Sign in with a verified account to initialize a payment.' });
      return;
    }
    if (!PAYSTACK_SECRET_KEY || !PAYSTACK_SECRET_KEY.startsWith('sk_')) {
      res.status(503).json({
        error: 'Paystack secret key is not configured on the server. Add PAYSTACK_SECRET_KEY to environment secrets.',
      });
      return;
    }

    const { email, amountMinor, currency, reference, metadata } = req.body as {
      email?: string;
      amountMinor?: number;
      currency?: string;
      reference?: string;
      metadata?: Record<string, unknown>;
    };

    if (!email || typeof email !== 'string' || !email.includes('@')) {
      res.status(400).json({ error: 'A valid customer email is required.' });
      return;
    }
    if (!amountMinor || typeof amountMinor !== 'number' || amountMinor < 100) {
      res.status(400).json({ error: 'Amount must be at least 100 minor units.' });
      return;
    }
    const allowedCurrencies = new Set(['NGN', 'GHS', 'KES', 'USD', 'ZAR']);
    const normalizedCurrency = (currency || 'NGN').toUpperCase();
    if (!allowedCurrencies.has(normalizedCurrency)) {
      res.status(400).json({ error: 'Unsupported Paystack currency.' });
      return;
    }

    try {
      const response = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email,
          amount: Math.round(amountMinor),
          currency: normalizedCurrency,
          reference,
          callback_url: `${APP_URL}/client`,
          metadata: metadata || {},
        }),
      });
      const data = await response.json();
      if (!response.ok || !data?.status) {
        res.status(response.status >= 400 ? response.status : 502).json({
          error: data?.message || 'Unable to initialize Paystack transaction.',
        });
        return;
      }
      res.json({
        authorizationUrl: data.data.authorization_url,
        accessCode: data.data.access_code,
        reference: data.data.reference,
      });
    } catch (error) {
      console.error('Paystack initialize error:', error);
      res.status(500).json({ error: 'Network error reaching Paystack.' });
    }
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

  // Section access payment initialization (verified Firebase user; server-side Paystack only)
  app.post('/api/section-payments/initialize', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Sign in with a verified account to initialize section payment.' });
      return;
    }
    if (!PAYSTACK_SECRET_KEY || !PAYSTACK_SECRET_KEY.startsWith('sk_')) {
      res.status(503).json({
        error: 'Paystack is not configured on the server yet. Add PAYSTACK_SECRET_KEY in environment secrets or use manual reference submission.',
      });
      return;
    }

    const { email, amount, currency, reference, sectionId, sectionName, userId, paymentType, billingPeriod } =
      req.body as {
        email?: string;
        amount?: number;
        currency?: string;
        reference?: string;
        sectionId?: string;
        sectionName?: string;
        userId?: string;
        paymentType?: string;
        billingPeriod?: string;
      };

    if (!email || typeof email !== 'string' || !email.includes('@')) {
      res.status(400).json({ error: 'A valid client email is required.' });
      return;
    }
    const cleanRef = String(reference || '').trim();
    if (!cleanRef || !/^[a-zA-Z0-9_-]{6,100}$/.test(cleanRef)) {
      res.status(400).json({ error: 'Invalid transaction reference format.' });
      return;
    }
    const cleanSectionId = String(sectionId || '').trim();
    if (!cleanSectionId || !/^[a-zA-Z0-9_-]{2,80}$/.test(cleanSectionId)) {
      res.status(400).json({ error: 'Valid section ID is required.' });
      return;
    }
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 10000000) {
      res.status(400).json({ error: 'A valid positive payment amount is required.' });
      return;
    }
    const amountMinor = Math.round(numericAmount * 100);
    if (amountMinor < 100) {
      res.status(400).json({ error: 'Payment amount must be at least 1.00 currency unit.' });
      return;
    }
    const allowedCurrencies = new Set(['KES', 'USD', 'NGN', 'GHS', 'ZAR']);
    const normalizedCurrency = String(currency || 'KES').toUpperCase();
    if (!allowedCurrencies.has(normalizedCurrency)) {
      res.status(400).json({ error: 'Unsupported Paystack currency.' });
      return;
    }

    try {
      const callbackUrl = `${APP_URL.replace(/\/$/, '')}/client?sectionPayRef=${encodeURIComponent(cleanRef)}&sectionId=${encodeURIComponent(cleanSectionId)}`;
      const response = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          amount: amountMinor,
          currency: normalizedCurrency,
          reference: cleanRef,
          callback_url: callbackUrl,
          metadata: {
            purpose: 'section_access',
            sectionId: cleanSectionId,
            sectionName: String(sectionName || cleanSectionId).slice(0, 120),
            userId: String(userId || '').slice(0, 128),
            expectedAmount: numericAmount,
            expectedCurrency: normalizedCurrency,
            paymentType: String(paymentType || 'one_time'),
            billingPeriod: String(billingPeriod || 'none'),
          },
        }),
      });
      const data = await response.json();
      if (!response.ok || !data?.status) {
        res.status(response.status >= 400 ? response.status : 502).json({
          error: data?.message || 'Unable to initialize Paystack section access payment.',
        });
        return;
      }
      res.json({
        authorizationUrl: data.data.authorization_url,
        accessCode: data.data.access_code,
        reference: data.data.reference,
      });
    } catch (error) {
      console.error('Section payment initialize error:', error);
      res.status(500).json({ error: 'Network error reaching Paystack.' });
    }
  });

  // Section access server-side verification (verified Firebase user; checks Paystack directly)
  app.post('/api/section-payments/verify', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required to verify section payment.' });
      return;
    }
    if (!PAYSTACK_SECRET_KEY || !PAYSTACK_SECRET_KEY.startsWith('sk_')) {
      res.status(503).json({
        error: 'Paystack secret key is not configured on the server.',
      });
      return;
    }

    const { reference, expectedAmount, expectedCurrency, sectionId, userId } = req.body as {
      reference?: string;
      expectedAmount?: number;
      expectedCurrency?: string;
      sectionId?: string;
      userId?: string;
    };

    const cleanRef = String(reference || '').trim();
    if (!cleanRef || !/^[a-zA-Z0-9_-]{4,100}$/.test(cleanRef)) {
      res.status(400).json({ error: 'Invalid transaction reference format.' });
      return;
    }

    try {
      const response = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(cleanRef)}`,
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

      const tx = data.data || {};
      const actualCurrency = String(tx.currency || '').toUpperCase();
      const actualAmountMinor = Number(tx.amount || 0);
      const expectedMinor = expectedAmount ? Math.round(Number(expectedAmount) * 100) : 0;
      const currencyMatch = !expectedCurrency || actualCurrency === String(expectedCurrency).toUpperCase();
      const amountMatch = expectedMinor <= 0 || actualAmountMinor >= expectedMinor;
      const verified = tx.status === 'success' && currencyMatch && amountMatch;

      const crypto = await import('crypto');
      const receiptPayload = `${cleanRef}|${sectionId || ''}|${userId || ''}|${actualAmountMinor}|${actualCurrency}|${tx.status}`;
      const receipt = verified
        ? crypto.createHmac('sha256', PAYSTACK_SECRET_KEY).update(receiptPayload).digest('hex')
        : '';

      res.json({
        verified,
        status: verified ? 'verified' : tx.status === 'failed' || tx.status === 'abandoned' ? 'failed' : 'pending_verification',
        gatewayStatus: String(tx.status || 'unknown'),
        reference: String(tx.reference || cleanRef),
        amountPaid: Number((actualAmountMinor / 100).toFixed(2)),
        currency: actualCurrency,
        paidAt: String(tx.paid_at || ''),
        currencyMatch,
        amountMatch,
        receipt,
      });
    } catch (error) {
      console.error('Section payment verify error:', error);
      res.status(500).json({ error: 'Network error verifying payment with Paystack.' });
    }
  });

  // Academic Marketplace service payment initialization (verified Firebase user; server-side Paystack only)
  app.post('/api/academic-payments/initialize', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Sign in with a verified account to pay for this service request.' });
      return;
    }
    if (!PAYSTACK_SECRET_KEY || !PAYSTACK_SECRET_KEY.startsWith('sk_')) {
      res.status(503).json({
        error: 'Paystack is not configured on the server yet. Add PAYSTACK_SECRET_KEY to environment secrets.',
      });
      return;
    }

    const { email, amount, currency, reference, requestId, serviceId, serviceName, userId } =
      req.body as {
        email?: string;
        amount?: number;
        currency?: string;
        reference?: string;
        requestId?: string;
        serviceId?: string;
        serviceName?: string;
        userId?: string;
      };

    if (!email || typeof email !== 'string' || !email.includes('@')) {
      res.status(400).json({ error: 'A valid client email is required.' });
      return;
    }
    const cleanRef = String(reference || '').trim();
    if (!cleanRef || !/^[a-zA-Z0-9_-]{6,100}$/.test(cleanRef)) {
      res.status(400).json({ error: 'Invalid transaction reference format.' });
      return;
    }
    const cleanReqId = String(requestId || '').trim();
    if (!cleanReqId || !/^[a-zA-Z0-9_-]{4,100}$/.test(cleanReqId)) {
      res.status(400).json({ error: 'Valid service request ID is required.' });
      return;
    }
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 10000000) {
      res.status(400).json({ error: 'A valid positive payment amount is required.' });
      return;
    }
    const amountMinor = Math.round(numericAmount * 100);
    if (amountMinor < 100) {
      res.status(400).json({ error: 'Payment amount must be at least 1.00 currency unit.' });
      return;
    }
    const allowedCurrencies = new Set(['KES', 'USD', 'NGN', 'GHS', 'ZAR']);
    const normalizedCurrency = String(currency || 'KES').toUpperCase();
    if (!allowedCurrencies.has(normalizedCurrency)) {
      res.status(400).json({ error: 'Unsupported Paystack currency.' });
      return;
    }

    try {
      const callbackUrl = `${APP_URL.replace(/\/$/, '')}/client?academicPayRef=${encodeURIComponent(cleanRef)}&requestId=${encodeURIComponent(cleanReqId)}`;
      const response = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          amount: amountMinor,
          currency: normalizedCurrency,
          reference: cleanRef,
          callback_url: callbackUrl,
          metadata: {
            purpose: 'academic_service_request',
            requestId: cleanReqId,
            serviceId: String(serviceId || '').slice(0, 128),
            serviceName: String(serviceName || 'Academic Service').slice(0, 120),
            userId: String(userId || '').slice(0, 128),
            expectedAmount: numericAmount,
            expectedCurrency: normalizedCurrency,
          },
        }),
      });
      const data = await response.json();
      if (!response.ok || !data?.status) {
        res.status(response.status >= 400 ? response.status : 502).json({
          error: data?.message || 'Unable to initialize Paystack payment for this service request.',
        });
        return;
      }
      res.json({
        authorizationUrl: data.data.authorization_url,
        accessCode: data.data.access_code,
        reference: data.data.reference,
      });
    } catch (error) {
      console.error('Academic payment initialize error:', error);
      res.status(500).json({ error: 'Network error reaching Paystack.' });
    }
  });

  // Academic Marketplace service payment verification (verified Firebase user; server-side Paystack only)
  app.post('/api/academic-payments/verify', async (req, res) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required to verify this service payment.' });
      return;
    }
    if (!PAYSTACK_SECRET_KEY || !PAYSTACK_SECRET_KEY.startsWith('sk_')) {
      res.status(503).json({
        error: 'Paystack secret key is not configured on the server.',
      });
      return;
    }

    const { reference, expectedAmount, expectedCurrency, requestId, userId } = req.body as {
      reference?: string;
      expectedAmount?: number;
      expectedCurrency?: string;
      requestId?: string;
      userId?: string;
    };

    const cleanRef = String(reference || '').trim();
    if (!cleanRef || !/^[a-zA-Z0-9_-]{4,100}$/.test(cleanRef)) {
      res.status(400).json({ error: 'Invalid transaction reference format.' });
      return;
    }

    try {
      const response = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(cleanRef)}`,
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

      const tx = data.data || {};
      const actualCurrency = String(tx.currency || '').toUpperCase();
      const actualAmountMinor = Number(tx.amount || 0);
      const expectedMinor = expectedAmount ? Math.round(Number(expectedAmount) * 100) : 0;
      const currencyMatch = !expectedCurrency || actualCurrency === String(expectedCurrency).toUpperCase();
      const amountMatch = expectedMinor <= 0 || actualAmountMinor >= expectedMinor;
      const verified = tx.status === 'success' && currencyMatch && amountMatch;

      const crypto = await import('crypto');
      const receiptPayload = `${cleanRef}|${requestId || ''}|${userId || ''}|${actualAmountMinor}|${actualCurrency}|${tx.status}`;
      const receipt = verified
        ? crypto.createHmac('sha256', PAYSTACK_SECRET_KEY).update(receiptPayload).digest('hex')
        : '';

      res.json({
        verified,
        status: verified ? 'verified' : tx.status === 'failed' || tx.status === 'abandoned' ? 'failed' : 'pending_verification',
        gatewayStatus: String(tx.status || 'unknown'),
        reference: String(tx.reference || cleanRef),
        amountPaid: Number((actualAmountMinor / 100).toFixed(2)),
        currency: actualCurrency,
        paidAt: String(tx.paid_at || ''),
        currencyMatch,
        amountMatch,
        receipt,
      });
    } catch (error) {
      console.error('Academic payment verify error:', error);
      res.status(500).json({ error: 'Network error verifying transaction with Paystack.' });
    }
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
        reference?: string;
        amount?: number;
        currency?: string;
        status?: string;
        metadata?: { purpose?: string };
      };
    };
    const activationHook = recordWebhookPaymentIfMonthlyActivation(eventBody);
    res.json({
      received: true,
      event: String(eventBody?.event || 'unknown'),
      duplicate: activationHook.duplicate,
      activationRecorded: activationHook.recorded,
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
