import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { registerGmailRoutes } from './server-gmail';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY || '';
const APP_URL = process.env.APP_URL || `http://localhost:${PORT}`;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  // Secure Hybrid Multi-Mailbox Gmail API Proxy
  registerGmailRoutes(app);

  // Lightweight health & integration readiness endpoints (never exposes secret keys)
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'TASKPAYCOM',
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

  // Server-side Paystack transaction initialization
  app.post('/api/paystack/initialize', async (req, res) => {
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

  // Server-side Paystack transaction verification
  app.get('/api/paystack/verify/:reference', async (req, res) => {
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

  // Server-side Paystack read endpoints (never expose secret keys)
  app.get('/api/paystack/transactions', async (req, res) => {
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

  app.get('/api/paystack/transfers', async (_req, res) => {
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

  app.get('/api/paystack/refunds', async (_req, res) => {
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

  // Paystack webhook signature verification endpoint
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
    const crypto = await import('crypto');
    const computed = crypto
      .createHmac('sha512', PAYSTACK_SECRET_KEY)
      .update(JSON.stringify(req.body))
      .digest('hex');
    const sigBuf = Buffer.from(sig, 'utf8');
    const compBuf = Buffer.from(computed, 'utf8');
    if (sigBuf.length !== compBuf.length || !crypto.timingSafeEqual(sigBuf, compBuf)) {
      res.status(401).json({ error: 'Invalid Paystack webhook signature.' });
      return;
    }
    res.json({ received: true, event: String((req.body as { event?: string })?.event || 'unknown') });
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

void startServer();
