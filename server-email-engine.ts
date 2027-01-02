import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import {
  getFirestoreBaseUrl,
  verifyCallerIsAdmin,
  verifyFirebaseBearerToken,
} from './server-firebase-config';
import {
  dispatchTaskpayEmail,
  escapeEmailHtml,
  renderTaskpayEmail,
  type TaskpayEmailEvent,
} from './server-email-templates';

const FIRESTORE_BASE = getFirestoreBaseUrl();
const ALLOWED_TEMPLATE_VARS = new Set([
  'client_name',
  'client_email',
  'account_id',
  'payment_reference',
  'payment_amount',
  'payment_status',
  'activation_date',
  'expiry_date',
  'support_contact',
  'reason',
  'action_url',
]);
const MAX_CAMPAIGN_RECIPIENTS = 200;

interface FsValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
}

function s(value: string, maxLen = 400): FsValue {
  return { stringValue: String(value || '').slice(0, maxLen) };
}

function n(value: number): FsValue {
  return { integerValue: String(Math.max(0, Math.round(value))) };
}

function fromFsStr(field?: FsValue): string {
  return field?.stringValue || '';
}

function fromFsNum(field?: FsValue): number {
  if (field?.integerValue !== undefined) return Number(field.integerValue);
  if (field?.doubleValue !== undefined) return Number(field.doubleValue);
  return 0;
}

function extractVars(text: string): string[] {
  const hits = String(text || '').match(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g) || [];
  return Array.from(new Set(hits.map((h) => h.replace(/\{\{|\}\}/g, '').trim())));
}

function interpolateSafe(
  template: string,
  values: Record<string, string | undefined>,
  escape: boolean,
): string {
  return String(template || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => {
    const val = values[key] ?? '';
    return escape ? escapeEmailHtml(val) : String(val);
  });
}

function isValidEmail(email: string): boolean {
  const clean = String(email || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean) && clean.length <= 160;
}

// In-memory recent idempotency set (prevents accidental double-clicks inside a server lifetime)
const recentIdempotencyKeys = new Map<string, number>();

function checkAndRememberIdempotency(key: string): boolean {
  if (!key) return false;
  const now = Date.now();
  // Prune entries older than 10 minutes
  for (const [k, ts] of recentIdempotencyKeys.entries()) {
    if (now - ts > 10 * 60 * 1000) recentIdempotencyKeys.delete(k);
  }
  if (recentIdempotencyKeys.has(key)) return true;
  recentIdempotencyKeys.set(key, now);
  return false;
}

async function writeDeliveryLog(
  idToken: string,
  entry: {
    id?: string;
    event: string;
    source: 'automated' | 'campaign' | 'mailbox' | 'manual_retry';
    recipientEmail: string;
    recipientName?: string;
    subject: string;
    status: 'accepted_by_provider' | 'failed' | 'pending' | 'provider_not_configured' | 'blocked_guard';
    provider: 'resend' | 'gmail_api' | 'none';
    providerMessageId?: string;
    deliveryNote?: string;
    error?: string;
    reference?: string;
    idempotencyKey?: string;
    retryCount?: number;
    actorEmail?: string;
  },
): Promise<string> {
  const logId = entry.id || `emlog_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const nowIso = new Date().toISOString();
  await fetch(`${FIRESTORE_BASE}/emailDeliveryLogs/${encodeURIComponent(logId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: {
        id: s(logId, 128),
        event: s(entry.event, 60),
        source: s(entry.source, 30),
        recipientEmail: s(entry.recipientEmail, 160),
        recipientName: s(entry.recipientName || '', 120),
        subject: s(entry.subject, 200),
        status: s(entry.status, 40),
        provider: s(entry.provider, 30),
        providerMessageId: s(entry.providerMessageId || '', 160),
        deliveryNote: s(entry.deliveryNote || '', 300),
        error: s(entry.error || '', 300),
        reference: s(entry.reference || '', 120),
        idempotencyKey: s(entry.idempotencyKey || '', 160),
        retryCount: n(entry.retryCount || 0),
        actorEmail: s(entry.actorEmail || '', 160),
        createdAtIso: s(nowIso, 40),
        createdAt: { timestampValue: nowIso },
      },
    }),
  }).catch(() => undefined);
  return logId;
}

export function registerEmailEngineRoutes(app: Express): void {
  // Honest system health & capability summary
  app.get('/api/email-engine/health', (_req: Request, res: Response) => {
    const hasResend = Boolean((process.env.RESEND_API_KEY || '').trim());
    const hasFrom = Boolean((process.env.EMAIL_FROM || '').trim());
    res.json({
      ok: true,
      primaryGmailAccount: 'sswastasksorg@gmail.com',
      mailboxOAuthMode: 'client_in_memory_google_oauth',
      refreshTokensStoredInFrontend: false,
      transactionalProvider: hasResend ? 'resend' : 'none',
      transactionalConfigured: hasResend && hasFrom,
      emailFromConfigured: hasFrom,
      manualPaymentGuardEnabled: true,
      distinguishesApiAcceptanceFromInboxDelivery: true,
      maxBulkRecipientsPerCampaign: MAX_CAMPAIGN_RECIPIENTS,
      timestamp: new Date().toISOString(),
    });
  });

  // Validate dynamic template variables & render live preview (Admin only)
  app.post('/api/email-engine/validate-template', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Administrator permission required.' });
      return;
    }

    const { subject = '', htmlBody = '', sampleValues = {} } = req.body as {
      subject?: string;
      htmlBody?: string;
      sampleValues?: Record<string, string>;
    };
    const used = Array.from(new Set([...extractVars(subject), ...extractVars(htmlBody)]));
    const unknown = used.filter((v) => !ALLOWED_TEMPLATE_VARS.has(v));
    const renderedSubject = interpolateSafe(subject, sampleValues, false);
    const renderedBody = interpolateSafe(htmlBody, sampleValues, true);

    const preview = renderTaskpayEmail({
      event: 'admin_announcement',
      recipientName: sampleValues.client_name || 'Client',
      recipientEmail: sampleValues.client_email || 'client@example.com',
      customSubject: renderedSubject || 'Template Preview',
      customHtmlBody: renderedBody,
    });

    res.json({
      valid: unknown.length === 0,
      variablesUsed: used,
      unknownVariables: unknown,
      previewSubject: preview.subject,
      previewHtml: preview.html,
      previewText: preview.text,
    });
  });

  // Send single automated email event with strict manual-payment guard (Admin only)
  app.post('/api/email-engine/send-automated', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Administrator permission required to trigger automated emails.' });
      return;
    }

    const body = req.body as {
      event?: TaskpayEmailEvent;
      recipientEmail?: string;
      recipientName?: string;
      reference?: string;
      amountLabel?: string;
      reason?: string;
      expiryDate?: string;
      note?: string;
      actionUrl?: string;
      customSubject?: string;
      customHtmlBody?: string;
      replyTo?: string;
      idempotencyKey?: string;
      manualApprovalConfirmed?: boolean;
    };

    const recipientEmail = String(body.recipientEmail || '').trim().toLowerCase();
    if (!isValidEmail(recipientEmail)) {
      res.status(400).json({ error: 'A valid recipient email address is required.' });
      return;
    }
    const event = String(body.event || '').trim() as TaskpayEmailEvent;
    if (!event) {
      res.status(400).json({ error: 'Automation event identifier is required.' });
      return;
    }

    // Strict guard: never allow sending payment_approved or account_activated without explicit manual approval confirmation
    if (
      (event === 'payment_approved' || event === 'account_activated') &&
      body.manualApprovalConfirmed !== true
    ) {
      const logId = await writeDeliveryLog(caller.idToken, {
        event,
        source: 'automated',
        recipientEmail,
        recipientName: body.recipientName,
        subject: body.customSubject || event,
        status: 'blocked_guard',
        provider: 'none',
        error: 'Blocked: manual administrator approval confirmation is required before sending payment approval or activation notices.',
        reference: body.reference || '',
        actorEmail: caller.email,
      });
      res.status(403).json({
        error: 'Blocked by manual-only verification safeguard: explicit manual approval confirmation is required.',
        logId,
      });
      return;
    }

    // Duplicate-send prevention
    const idemKey = String(body.idempotencyKey || '').trim();
    if (idemKey && checkAndRememberIdempotency(`${event}:${recipientEmail}:${idemKey}`)) {
      res.status(409).json({
        error: 'Duplicate send prevented: this exact event and recipient were already triggered recently.',
      });
      return;
    }

    const result = await dispatchTaskpayEmail({
      event,
      recipientName: String(body.recipientName || 'Client').slice(0, 120),
      recipientEmail,
      reference: body.reference ? String(body.reference).slice(0, 120) : undefined,
      amountLabel: body.amountLabel ? String(body.amountLabel).slice(0, 60) : undefined,
      reason: body.reason ? String(body.reason).slice(0, 300) : undefined,
      expiryDate: body.expiryDate ? String(body.expiryDate).slice(0, 40) : undefined,
      note: body.note ? String(body.note).slice(0, 500) : undefined,
      actionUrl: body.actionUrl ? String(body.actionUrl).slice(0, 300) : undefined,
      customSubject: body.customSubject ? String(body.customSubject).slice(0, 200) : undefined,
      customHtmlBody: body.customHtmlBody ? String(body.customHtmlBody).slice(0, 10000) : undefined,
      replyTo: body.replyTo && isValidEmail(body.replyTo) ? body.replyTo : undefined,
    });

    const mappedStatus =
      result.status === 'sent'
        ? 'accepted_by_provider'
        : result.status === 'provider_not_configured'
          ? 'provider_not_configured'
          : 'failed';

    const logId = await writeDeliveryLog(caller.idToken, {
      event,
      source: 'automated',
      recipientEmail,
      recipientName: body.recipientName,
      subject: result.subject,
      status: mappedStatus,
      provider: result.provider,
      providerMessageId: result.providerMessageId,
      deliveryNote: result.deliveryNote,
      error: result.error,
      reference: body.reference || '',
      idempotencyKey: idemKey,
      actorEmail: caller.email,
    });

    res.json({
      ok: result.sent,
      status: mappedStatus,
      provider: result.provider,
      providerMessageId: result.providerMessageId || '',
      deliveryNote: result.deliveryNote,
      error: result.error || '',
      logId,
      subject: result.subject,
    });
  });

  // Controlled bulk email campaign sender (Admin only; sends individually so recipients never see each other)
  app.post('/api/email-engine/send-campaign', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Administrator permission required for bulk email campaigns.' });
      return;
    }

    const {
      title,
      subject,
      bodyText,
      recipients,
      includeUnsubscribeNotice,
      confirmed,
      replyTo,
    } = req.body as {
      title?: string;
      subject?: string;
      bodyText?: string;
      recipients?: Array<{ email: string; name?: string }>;
      includeUnsubscribeNotice?: boolean;
      confirmed?: boolean;
      replyTo?: string;
    };

    if (confirmed !== true) {
      res.status(400).json({ error: 'Explicit administrator confirmation is required before sending a campaign.' });
      return;
    }
    if (!includeUnsubscribeNotice) {
      res.status(400).json({ error: 'Bulk announcements must include an unsubscribe / opt-out notice.' });
      return;
    }
    const cleanSubject = String(subject || '').trim().slice(0, 180);
    const cleanBody = String(bodyText || '').trim().slice(0, 8000);
    if (!cleanSubject || cleanBody.length < 10) {
      res.status(400).json({ error: 'Campaign subject and message body (at least 10 characters) are required.' });
      return;
    }

    const unique = new Map<string, string>();
    for (const r of recipients || []) {
      const em = String(r?.email || '').trim().toLowerCase();
      if (isValidEmail(em) && !unique.has(em)) {
        unique.set(em, String(r?.name || 'Client').slice(0, 100));
      }
    }
    if (unique.size === 0) {
      res.status(400).json({ error: 'At least one valid recipient email address is required.' });
      return;
    }
    if (unique.size > MAX_CAMPAIGN_RECIPIENTS) {
      res.status(400).json({
        error: `Recipient count (${unique.size}) exceeds the safety cap of ${MAX_CAMPAIGN_RECIPIENTS} per batch.`,
      });
      return;
    }

    const hasResend = Boolean((process.env.RESEND_API_KEY || '').trim());
    const hasFrom = Boolean((process.env.EMAIL_FROM || '').trim());
    if (!hasResend || !hasFrom) {
      res.status(503).json({
        error:
          'Bulk campaign blocked: no server transactional email provider (RESEND_API_KEY + EMAIL_FROM) is configured. No fake delivery was recorded.',
        providerConfigured: false,
      });
      return;
    }

    const campaignRef = `camp_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    let acceptedCount = 0;
    let failedCount = 0;
    const failures: Array<{ email: string; error: string }> = [];

    // Individual send per recipient so no recipient ever sees another recipient's email address
    for (const [email, name] of unique.entries()) {
      const personalizedHtml = interpolateSafe(
        cleanBody,
        { client_name: name, client_email: email },
        true,
      ).replace(/\n/g, '<br/>');

      const out = await dispatchTaskpayEmail({
        event: 'admin_announcement',
        recipientName: name,
        recipientEmail: email,
        customSubject: cleanSubject,
        customHtmlBody: personalizedHtml,
        replyTo: replyTo && isValidEmail(replyTo) ? replyTo : undefined,
        includeUnsubscribeNote: true,
      });

      if (out.sent) {
        acceptedCount += 1;
      } else {
        failedCount += 1;
        failures.push({ email, error: out.error || 'Provider rejected send.' });
      }

      await writeDeliveryLog(caller.idToken, {
        event: 'admin_announcement',
        source: 'campaign',
        recipientEmail: email,
        recipientName: name,
        subject: cleanSubject,
        status: out.sent ? 'accepted_by_provider' : 'failed',
        provider: out.provider,
        providerMessageId: out.providerMessageId,
        deliveryNote: out.deliveryNote,
        error: out.error,
        reference: `${campaignRef} (${String(title || 'Announcement').slice(0, 40)})`,
        actorEmail: caller.email,
      });
    }

    res.json({
      ok: true,
      campaignRef,
      total: unique.size,
      acceptedCount,
      failedCount,
      failures: failures.slice(0, 30),
      note: 'Each recipient was emailed individually to protect email privacy. Accepted count reflects provider API acceptance, not confirmed inbox placement.',
    });
  });

  // Manual retry of a failed or unconfigured delivery log record (Admin only)
  app.post('/api/email-engine/retry/:logId', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Administrator permission required.' });
      return;
    }

    const logId = String(req.params.logId || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(logId)) {
      res.status(400).json({ error: 'Invalid delivery log identifier.' });
      return;
    }

    const fetchRes = await fetch(`${FIRESTORE_BASE}/emailDeliveryLogs/${encodeURIComponent(logId)}`, {
      headers: { Authorization: `Bearer ${caller.idToken}` },
    });
    if (!fetchRes.ok) {
      res.status(fetchRes.status === 404 ? 404 : 403).json({ error: 'Unable to load delivery log record.' });
      return;
    }
    const data = (await fetchRes.json()) as { fields?: Record<string, FsValue> };
    const f = data.fields || {};
    const recipientEmail = fromFsStr(f.recipientEmail);
    const event = (fromFsStr(f.event) || 'admin_announcement') as TaskpayEmailEvent;
    const subject = fromFsStr(f.subject);
    const recipientName = fromFsStr(f.recipientName) || 'Client';
    const reference = fromFsStr(f.reference);
    const retryCount = fromFsNum(f.retryCount);

    if (!isValidEmail(recipientEmail)) {
      res.status(400).json({ error: 'Recorded recipient email is invalid.' });
      return;
    }

    const out = await dispatchTaskpayEmail({
      event,
      recipientName,
      recipientEmail,
      reference: reference || undefined,
      customSubject: subject || undefined,
    });

    const newStatus =
      out.status === 'sent'
        ? 'accepted_by_provider'
        : out.status === 'provider_not_configured'
          ? 'provider_not_configured'
          : 'failed';

    const newLogId = await writeDeliveryLog(caller.idToken, {
      event,
      source: 'manual_retry',
      recipientEmail,
      recipientName,
      subject: out.subject,
      status: newStatus,
      provider: out.provider,
      providerMessageId: out.providerMessageId,
      deliveryNote: `Retry #${retryCount + 1}. ${out.deliveryNote}`,
      error: out.error,
      reference: reference || `retry_of_${logId}`,
      retryCount: retryCount + 1,
      actorEmail: caller.email,
    });

    res.json({
      ok: out.sent,
      status: newStatus,
      retryCount: retryCount + 1,
      newLogId,
      deliveryNote: out.deliveryNote,
      error: out.error || '',
    });
  });
}
