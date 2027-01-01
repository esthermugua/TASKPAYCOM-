import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import {
  getFirebaseProjectId,
  getFirestoreBaseUrl,
  getFirestoreDatabaseId,
  verifyCallerIsAdmin,
  verifyFirebaseBearerToken,
} from './server-firebase-config';
import { dispatchTaskpayEmail, type TaskpayEmailEvent } from './server-email-templates';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{3,128}$/;
const ALLOWED_CURRENCIES = new Set(['KES', 'USD', 'NGN', 'GHS', 'ZAR']);
const ALLOWED_CATEGORIES = new Set(['activation_fee', 'renewal_fee', 'service_fee', 'other']);
const ALLOWED_METHODS = new Set(['mpesa', 'bank_transfer', 'other']);

const CATEGORY_LABELS: Record<string, string> = {
  activation_fee: 'Account Activation Fee',
  renewal_fee: 'Account Renewal Fee',
  service_fee: 'Configured Service Fee',
  other: 'Other Authorized Charge',
};

interface FsValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  nullValue?: null;
  timestampValue?: string;
  arrayValue?: { values?: FsValue[] };
  mapValue?: { fields?: Record<string, FsValue> };
}

interface FsDoc {
  name?: string;
  updateTime?: string;
  fields?: Record<string, FsValue>;
}

const s = (v: string, max = 500): FsValue => ({ stringValue: String(v || '').slice(0, max) });
const b = (v: boolean): FsValue => ({ booleanValue: Boolean(v) });
const n = (v: number): FsValue => ({ doubleValue: Number.isFinite(v) ? Number(v) : 0 });

const getStr = (f: Record<string, FsValue> | undefined, k: string): string =>
  f?.[k]?.stringValue || '';
const getBool = (f: Record<string, FsValue> | undefined, k: string): boolean =>
  f?.[k]?.booleanValue === true;
const getNum = (f: Record<string, FsValue> | undefined, k: string): number => {
  const v = f?.[k];
  if (typeof v?.doubleValue === 'number') return v.doubleValue;
  if (typeof v?.integerValue === 'string') return Number(v.integerValue);
  return 0;
};

function docName(pathSegment: string): string {
  return `projects/${getFirebaseProjectId()}/databases/${getFirestoreDatabaseId()}/documents/${pathSegment}`;
}

function normalizeTxCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 64);
}

function isSafeEvidenceUrl(raw: string): boolean {
  if (!raw) return true;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname === 'firebasestorage.googleapis.com' ||
      parsed.hostname.endsWith('.firebasestorage.app') ||
      parsed.hostname === 'storage.googleapis.com'
    );
  } catch {
    return false;
  }
}

function parseFsValue(v: FsValue | undefined): unknown {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue ?? '';
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return v.timestampValue || '';
  if ('nullValue' in v) return null;
  if (v.arrayValue) return (v.arrayValue.values || []).map(parseFsValue);
  if (v.mapValue?.fields) {
    const out: Record<string, unknown> = {};
    for (const [k, fv] of Object.entries(v.mapValue.fields)) {
      out[k] = parseFsValue(fv);
    }
    return out;
  }
  return null;
}

function decodeDoc(doc: FsDoc | null | undefined): Record<string, unknown> | null {
  if (!doc?.fields) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields)) {
    out[k] = parseFsValue(v);
  }
  if (!out.id && doc.name) {
    out.id = doc.name.split('/').pop() || '';
  }
  return out;
}

async function fetchDoc(pathSegment: string, idToken: string): Promise<{
  ok: boolean;
  status: number;
  doc: FsDoc | null;
}> {
  const resp = await fetch(`${getFirestoreBaseUrl()}/${pathSegment}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return { ok: true, status: 404, doc: null };
  if (!resp.ok) return { ok: false, status: resp.status, doc: null };
  return { ok: true, status: resp.status, doc: (await resp.json()) as FsDoc };
}

async function runSimpleQuery(
  collectionId: string,
  idToken: string,
  filter?: { field: string; op: 'EQUAL'; value: string },
  limitCount = 200,
): Promise<{ ok: boolean; status: number; docs: FsDoc[] }> {
  const body: Record<string, unknown> = {
    structuredQuery: {
      from: [{ collectionId }],
      limit: limitCount,
      ...(filter
        ? {
            where: {
              fieldFilter: {
                field: { fieldPath: filter.field },
                op: filter.op,
                value: { stringValue: filter.value },
              },
            },
          }
        : {}),
    },
  };
  const resp = await fetch(`${getFirestoreBaseUrl()}:runQuery`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!resp.ok) return { ok: false, status: resp.status, docs: [] };
  const rows = (await resp.json()) as Array<{ document?: FsDoc }>;
  return {
    ok: true,
    status: resp.status,
    docs: rows.map((r) => r.document).filter((d): d is FsDoc => Boolean(d?.fields)),
  };
}

async function commitWrites(
  writes: Array<Record<string, unknown>>,
  idToken: string,
): Promise<{ ok: boolean; status: number; error?: string }> {
  const resp = await fetch(`${getFirestoreBaseUrl()}:commit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
  });
  if (!resp.ok) {
    const raw = await resp.text().catch(() => '');
    return {
      ok: false,
      status: resp.status,
      error: raw.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]').slice(0, 280),
    };
  }
  return { ok: true, status: resp.status };
}

function defaultManualPaymentConfig() {
  return {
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
}

async function readManualPaymentConfig(idToken: string) {
  const res = await fetchDoc('platformMeta/manualPaymentConfig', idToken).catch(() => ({
    ok: false,
    status: 500,
    doc: null,
  }));
  const decoded = decodeDoc(res.doc);
  if (!decoded) return defaultManualPaymentConfig();
  return { ...defaultManualPaymentConfig(), ...decoded };
}

function addDaysUtc(from: Date, days: number): Date {
  const safeDays = Math.max(1, Math.min(366, Math.round(days || 30)));
  return new Date(from.getTime() + safeDays * 86_400_000);
}

function encodeHistoryList(
  existing: FsValue | undefined,
  event: {
    status: string;
    actorUid: string;
    actorEmail: string;
    actorRole: string;
    note: string;
    timestampIso: string;
  },
): FsValue {
  const current = existing?.arrayValue?.values || [];
  const next: FsValue = {
    mapValue: {
      fields: {
        status: s(event.status, 40),
        actorUid: s(event.actorUid, 128),
        actorEmail: s(event.actorEmail, 160),
        actorRole: s(event.actorRole, 40),
        note: s(event.note, 360),
        timestampIso: s(event.timestampIso, 40),
      },
    },
  };
  return { arrayValue: { values: [...current, next].slice(-30) } };
}

async function recordEmailLog(params: {
  idToken: string;
  event: TaskpayEmailEvent;
  recipientEmail: string;
  subject: string;
  status: 'sent' | 'failed' | 'provider_not_configured';
  provider: 'resend' | 'none';
  error?: string;
  reference: string;
}) {
  const logId = `emlog_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  await commitWrites(
    [
      {
        update: {
          name: docName(`emailDeliveryLogs/${logId}`),
          fields: {
            id: s(logId, 128),
            event: s(params.event, 60),
            recipientEmail: s(params.recipientEmail, 160),
            subject: s(params.subject, 200),
            status: s(params.status, 40),
            provider: s(params.provider, 40),
            error: s(params.error || '', 300),
            reference: s(params.reference, 100),
            createdAtIso: s(new Date().toISOString(), 40),
          },
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    params.idToken,
  ).catch(() => undefined);
}

export function registerManualPaymentRoutes(app: Express): void {
  // Honest readiness endpoint
  app.get('/api/manual-payments/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      mode: 'manual_admin_verification_only',
      autoApprovalEnabled: false,
      autoGatewayActivationEnabled: false,
      projectId: getFirebaseProjectId() || null,
      databaseId: getFirestoreDatabaseId() || '(default)',
      emailProvider: process.env.RESEND_API_KEY ? 'resend' : 'none',
      timestamp: new Date().toISOString(),
    });
  });

  // Read manual payment instructions/config (requires signed-in Firebase user)
  app.get('/api/manual-payments/config', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required to view payment instructions.' });
      return;
    }
    const cfg = await readManualPaymentConfig(caller.idToken);
    res.json({ config: cfg });
  });

  // Save manual payment configuration (Admin / Super Admin ONLY)
  app.post('/api/manual-payments/config', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Verified administrator session required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Only authorized administrators can configure payment settings.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const currency = String(body.currency || 'KES').toUpperCase();
    if (!ALLOWED_CURRENCIES.has(currency)) {
      res.status(400).json({ error: 'Unsupported currency selected.' });
      return;
    }
    const activationFee = Math.max(0, Number(body.activationFee) || 0);
    const renewalFee = Math.max(0, Number(body.renewalFee) || 0);
    const serviceFeeDefault = Math.max(0, Number(body.serviceFeeDefault) || 0);
    const renewalPeriodDays = Math.max(1, Math.min(366, Math.round(Number(body.renewalPeriodDays) || 30)));
    const gracePeriodDays = Math.max(0, Math.min(60, Math.round(Number(body.gracePeriodDays) || 3)));
    const rawReminders = Array.isArray(body.reminderDaysBeforeExpiry)
      ? body.reminderDaysBeforeExpiry
      : [7, 3, 1];
    const reminderDays = rawReminders
      .map((x) => Math.round(Number(x)))
      .filter((x) => Number.isFinite(x) && x >= 0 && x <= 60)
      .slice(0, 6);
    const reason = String(body.reason || '').trim();
    if (reason.length < 4) {
      res.status(400).json({ error: 'Provide an audit reason (minimum 4 characters) when saving payment settings.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const fields: Record<string, FsValue> = {
      id: s('manualPaymentConfig', 40),
      currency: s(currency, 8),
      activationPaymentRequired: b(Boolean(body.activationPaymentRequired)),
      activationFee: n(activationFee),
      renewalFee: n(renewalFee),
      serviceFeeDefault: n(serviceFeeDefault),
      renewalPeriodDays: n(renewalPeriodDays),
      gracePeriodDays: n(gracePeriodDays),
      reminderDaysBeforeExpiry: {
        arrayValue: { values: (reminderDays.length ? reminderDays : [7, 3, 1]).map((d) => n(d)) },
      },
      requireEvidence: b(body.requireEvidence !== false),
      submissionInstructions: s(String(body.submissionInstructions || ''), 1200),
      mpesaEnabled: b(Boolean(body.mpesaEnabled)),
      mpesaRecipientName: s(String(body.mpesaRecipientName || ''), 140),
      mpesaPaybill: s(String(body.mpesaPaybill || ''), 40),
      mpesaTillNumber: s(String(body.mpesaTillNumber || ''), 40),
      mpesaAccountFormat: s(String(body.mpesaAccountFormat || ''), 140),
      mpesaInstructions: s(String(body.mpesaInstructions || ''), 1000),
      bankEnabled: b(Boolean(body.bankEnabled)),
      bankName: s(String(body.bankName || ''), 140),
      bankAccountName: s(String(body.bankAccountName || ''), 140),
      bankAccountNumber: s(String(body.bankAccountNumber || ''), 80),
      bankBranch: s(String(body.bankBranch || ''), 120),
      bankInstructions: s(String(body.bankInstructions || ''), 1000),
      otherEnabled: b(Boolean(body.otherEnabled)),
      otherMethodLabel: s(String(body.otherMethodLabel || ''), 80),
      otherInstructions: s(String(body.otherInstructions || ''), 1000),
      updatedByUid: s(caller.uid, 128),
      updatedByEmail: s(caller.email || caller.uid, 160),
      updatedAtIso: s(nowIso, 40),
    };

    const auditId = `aud_mpcfg_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const commitRes = await commitWrites(
      [
        {
          update: {
            name: docName('platformMeta/manualPaymentConfig'),
            fields,
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        },
        {
          update: {
            name: docName(`auditLogs/${auditId}`),
            fields: {
              id: s(auditId, 128),
              actorUid: s(caller.uid, 128),
              actorEmail: s(caller.email || caller.uid, 160),
              actorRole: s(rbac.role, 40),
              action: s('MANUAL_PAYMENT_CONFIG_UPDATED', 80),
              targetType: s('manual_payment_config', 60),
              targetId: s('platformMeta/manualPaymentConfig', 128),
              summary: s(`Updated manual payment settings (${currency}, activation ${activationFee}, renewal ${renewalFee}).`, 380),
              previousValue: s('', 200),
              newValue: s(`${currency} activation=${activationFee} renewal=${renewalFee} required=${Boolean(body.activationPaymentRequired)}`, 200),
              reason: s(reason, 400),
              result: s('success', 40),
            },
          },
          currentDocument: { exists: false },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ],
      caller.idToken,
    );

    if (!commitRes.ok) {
      res.status(commitRes.status === 403 ? 403 : 502).json({
        error: commitRes.status === 403
          ? 'Firestore permission denied updating manualPaymentConfig. Ensure updated Firestore rules are deployed.'
          : commitRes.error || 'Failed to save manual payment settings.',
      });
      return;
    }

    const updated = await readManualPaymentConfig(caller.idToken);
    res.json({ ok: true, config: updated });
  });

  // List manual payments (Admins see all + duplicate detection; Clients see own only)
  app.get('/api/manual-payments/list', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    const isAdminOrStaff = rbac.isAdmin || rbac.role === 'staff';
    const qRes = isAdminOrStaff
      ? await runSimpleQuery('manualPayments', caller.idToken, undefined, 250)
      : await runSimpleQuery('manualPayments', caller.idToken, { field: 'userId', op: 'EQUAL', value: caller.uid }, 100);

    if (!qRes.ok) {
      res.status(qRes.status === 403 ? 403 : 502).json({
        error: qRes.status === 403
          ? 'Firestore permission denied reading manualPayments. Ensure Firestore rules permit authorized access.'
          : 'Unable to load manual payment records.',
      });
      return;
    }

    const items = qRes.docs
      .map((d) => decodeDoc(d))
      .filter((x): x is Record<string, unknown> => Boolean(x))
      .sort((a, b) => String(b.submittedAtIso || '').localeCompare(String(a.submittedAtIso || '')));

    const txCounts = new Map<string, string[]>();
    for (const it of items) {
      const code = normalizeTxCode(String(it.normalizedTxCode || it.transactionCode || ''));
      if (!code) continue;
      const list = txCounts.get(code) || [];
      list.push(String(it.id || ''));
      txCounts.set(code, list);
    }
    const duplicates = Array.from(txCounts.entries())
      .filter(([, ids]) => ids.length > 1)
      .map(([code, paymentIds]) => ({ code, paymentIds }));

    res.json({
      payments: items,
      duplicates: isAdminOrStaff ? duplicates : [],
      role: rbac.role,
    });
  });

  // Client submits a manual payment (ALWAYS forced to PENDING_VERIFICATION)
  app.post('/api/manual-payments/submit', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Verify your email address and sign in before submitting a payment.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const category = String(body.category || '').trim();
    const paymentMethod = String(body.paymentMethod || '').trim();
    const rawTxCode = String(body.transactionCode || '').trim();
    const normalizedTxCode = normalizeTxCode(rawTxCode);
    const paymentDate = String(body.paymentDate || '').trim();
    const submittedAmount = Number(body.submittedAmount);
    const clientNote = String(body.clientNote || '').trim().slice(0, 600);
    const evidenceUrl = String(body.evidenceUrl || '').trim();
    const evidencePath = String(body.evidencePath || '').trim().slice(0, 260);
    const evidenceName = String(body.evidenceName || '').trim().slice(0, 140);
    const evidenceContentType = String(body.evidenceContentType || '').trim().slice(0, 80);
    const evidenceSizeBytes = Math.max(0, Math.round(Number(body.evidenceSizeBytes) || 0));

    if (!ALLOWED_CATEGORIES.has(category)) {
      res.status(400).json({ error: 'Select a valid payment category.' });
      return;
    }
    if (!ALLOWED_METHODS.has(paymentMethod)) {
      res.status(400).json({ error: 'Select a valid payment method.' });
      return;
    }
    if (normalizedTxCode.length < 4) {
      res.status(400).json({ error: 'Enter a valid transaction reference or M-PESA confirmation code (minimum 4 characters).' });
      return;
    }
    if (!Number.isFinite(submittedAmount) || submittedAmount <= 0 || submittedAmount > 10_000_000) {
      res.status(400).json({ error: 'Enter a valid positive amount paid.' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) {
      res.status(400).json({ error: 'Select a valid payment date (YYYY-MM-DD).' });
      return;
    }
    if (!isSafeEvidenceUrl(evidenceUrl)) {
      res.status(400).json({ error: 'Payment evidence must be uploaded through secure TASKPAY.COM storage.' });
      return;
    }
    if (evidencePath && !evidencePath.startsWith(`paymentEvidence/${caller.uid}/`)) {
      res.status(403).json({ error: 'Evidence storage path does not belong to your account.' });
      return;
    }

    const cfg = await readManualPaymentConfig(caller.idToken);
    if (cfg.requireEvidence && !evidenceUrl) {
      res.status(400).json({ error: 'Payment evidence (screenshot or PDF receipt) is required by administration.' });
      return;
    }

    // Derive expected amount from server-side config for activation/renewal fees
    const expectedAmount =
      category === 'activation_fee'
        ? Number(cfg.activationFee || submittedAmount)
        : category === 'renewal_fee'
          ? Number(cfg.renewalFee || submittedAmount)
          : category === 'service_fee'
            ? Number(body.expectedAmount || cfg.serviceFeeDefault || submittedAmount)
            : Number(body.expectedAmount || submittedAmount);

    // Check duplicate transaction code lock
    const codeLockRes = await fetchDoc(`manualTxCodes/${encodeURIComponent(normalizedTxCode)}`, caller.idToken).catch(() => ({
      ok: true,
      status: 404,
      doc: null,
    }));
    if (codeLockRes.doc?.fields) {
      res.status(409).json({
        error: `Transaction code ${normalizedTxCode} has already been submitted. Duplicate transaction codes cannot be reused.`,
        duplicate: true,
      });
      return;
    }

    const userRes = await fetchDoc(`users/${encodeURIComponent(caller.uid)}`, caller.idToken);
    const clientName =
      getStr(userRes.doc?.fields, 'displayName') || caller.email.split('@')[0] || 'Client';
    const clientEmail = getStr(userRes.doc?.fields, 'email') || caller.email;

    const paymentId = `mp_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const paymentReference = `TP-MAN-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const nowIso = new Date().toISOString();

    const paymentFields: Record<string, FsValue> = {
      id: s(paymentId, 128),
      paymentReference: s(paymentReference, 64),
      userId: s(caller.uid, 128),
      clientName: s(clientName, 140),
      clientEmail: s(clientEmail, 160),
      category: s(category, 40),
      categoryLabel: s(CATEGORY_LABELS[category] || category, 80),
      paymentMethod: s(paymentMethod, 40),
      transactionCode: s(rawTxCode, 80),
      normalizedTxCode: s(normalizedTxCode, 64),
      currency: s(String(cfg.currency || 'KES'), 8),
      expectedAmount: n(expectedAmount),
      submittedAmount: n(submittedAmount),
      verifiedAmount: { nullValue: null },
      paymentDate: s(paymentDate, 16),
      clientNote: s(clientNote, 600),
      evidenceUrl: s(evidenceUrl, 1000),
      evidencePath: s(evidencePath, 260),
      evidenceName: s(evidenceName, 140),
      evidenceContentType: s(evidenceContentType, 80),
      evidenceSizeBytes: n(evidenceSizeBytes),
      status: s('PENDING_VERIFICATION', 40), // ALWAYS forced on server
      duplicateFlag: b(false),
      duplicateOfPaymentIds: { arrayValue: { values: [] } },
      adminNote: s('', 600),
      rejectionReason: s('', 500),
      correctionReason: s('', 500),
      reviewedByUid: s('', 128),
      reviewedByEmail: s('', 160),
      approvedAtIso: s('', 40),
      rejectedAtIso: s('', 40),
      submittedAtIso: s(nowIso, 40),
      updatedAtIso: s(nowIso, 40),
      resubmissionCount: n(0),
      activationApplied: b(false),
      renewalApplied: b(false),
      periodStartIso: s('', 40),
      periodEndIso: s('', 40),
      statusHistory: encodeHistoryList(undefined, {
        status: 'PENDING_VERIFICATION',
        actorUid: caller.uid,
        actorEmail: clientEmail,
        actorRole: 'client',
        note: `Manual payment submitted (${paymentMethod.toUpperCase()} code ${normalizedTxCode}). Awaiting administrator verification.`,
        timestampIso: nowIso,
      }),
    };

    const notifId = `ntf_mp_sub_${paymentId}`.slice(0, 128);
    const auditId = `aud_mp_sub_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

    const commitRes = await commitWrites(
      [
        {
          update: { name: docName(`manualPayments/${paymentId}`), fields: paymentFields },
          currentDocument: { exists: false },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
        {
          update: {
            name: docName(`manualTxCodes/${encodeURIComponent(normalizedTxCode)}`),
            fields: {
              code: s(normalizedTxCode, 64),
              paymentId: s(paymentId, 128),
              userId: s(caller.uid, 128),
              createdAtIso: s(nowIso, 40),
            },
          },
          currentDocument: { exists: false },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
        {
          update: {
            name: docName(`notifications/${notifId}`),
            fields: {
              id: s(notifId, 128),
              userId: s(caller.uid, 128),
              targetRole: s('admin', 20),
              title: s('New Manual Payment Pending Verification', 120),
              message: s(`${clientName} submitted ${cfg.currency} ${submittedAmount} (${CATEGORY_LABELS[category] || category}) ref ${normalizedTxCode}.`, 480),
              category: s('system', 40),
              read: b(false),
              createdBy: s(clientEmail, 160),
            },
          },
          currentDocument: { exists: false },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
        {
          update: {
            name: docName(`auditLogs/${auditId}`),
            fields: {
              id: s(auditId, 128),
              actorUid: s(caller.uid, 128),
              actorEmail: s(clientEmail, 160),
              actorRole: s('client', 40),
              action: s('MANUAL_PAYMENT_SUBMITTED', 80),
              targetType: s('manual_payment', 60),
              targetId: s(paymentId, 128),
              summary: s(`Client submitted manual payment ${paymentReference} (${cfg.currency} ${submittedAmount}, code ${normalizedTxCode}).`, 380),
              previousValue: s('none', 80),
              newValue: s('PENDING_VERIFICATION', 80),
              reason: s('Client manual payment submission', 200),
              result: s('success', 40),
            },
          },
          currentDocument: { exists: false },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ],
      caller.idToken,
    );

    if (!commitRes.ok) {
      res.status(commitRes.status === 409 ? 409 : commitRes.status === 403 ? 403 : 502).json({
        error:
          commitRes.status === 409
            ? `Transaction code ${normalizedTxCode} is already registered.`
            : commitRes.status === 403
              ? 'Firestore permission denied saving manual payment. Ensure updated Firestore rules are deployed.'
              : commitRes.error || 'Failed to submit manual payment.',
      });
      return;
    }

    const emailRes = await dispatchTaskpayEmail({
      event: 'payment_submitted',
      recipientName: clientName,
      recipientEmail: clientEmail,
      reference: paymentReference,
      amountLabel: `${cfg.currency} ${submittedAmount.toLocaleString()}`,
      actionUrl: `${process.env.APP_URL || ''}/client`,
    });
    void recordEmailLog({
      idToken: caller.idToken,
      event: 'payment_submitted',
      recipientEmail: clientEmail,
      subject: emailRes.subject,
      status: emailRes.status,
      provider: emailRes.provider,
      error: emailRes.error,
      reference: paymentReference,
    });

    res.status(201).json({
      ok: true,
      paymentId,
      paymentReference,
      status: 'PENDING_VERIFICATION',
      emailStatus: emailRes.status,
    });
  });

  // Client resubmits corrections on the SAME payment record (when status === CORRECTION_REQUIRED)
  app.post('/api/manual-payments/:paymentId/resubmit', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Verified client session required.' });
      return;
    }
    const paymentId = String(req.params.paymentId || '').trim();
    if (!SAFE_ID_RE.test(paymentId)) {
      res.status(400).json({ error: 'Invalid payment ID.' });
      return;
    }

    const existingRes = await fetchDoc(`manualPayments/${encodeURIComponent(paymentId)}`, caller.idToken);
    if (!existingRes.ok || !existingRes.doc?.fields) {
      res.status(existingRes.status === 403 ? 403 : 404).json({ error: 'Payment record not found.' });
      return;
    }
    const ef = existingRes.doc.fields;
    if (getStr(ef, 'userId') !== caller.uid) {
      res.status(403).json({ error: 'You can only resubmit your own payment records.' });
      return;
    }
    if (getStr(ef, 'status') !== 'CORRECTION_REQUIRED') {
      res.status(409).json({ error: 'Only payments marked CORRECTION_REQUIRED can be resubmitted.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const rawTxCode = String(body.transactionCode || getStr(ef, 'transactionCode')).trim();
    const newNormCode = normalizeTxCode(rawTxCode);
    const oldNormCode = getStr(ef, 'normalizedTxCode');
    const submittedAmount = Number(body.submittedAmount || getNum(ef, 'submittedAmount'));
    const paymentDate = String(body.paymentDate || getStr(ef, 'paymentDate')).trim();
    const clientNote = String(body.clientNote ?? getStr(ef, 'clientNote')).trim().slice(0, 600);
    const evidenceUrl = String(body.evidenceUrl || getStr(ef, 'evidenceUrl')).trim();
    const evidencePath = String(body.evidencePath || getStr(ef, 'evidencePath')).trim().slice(0, 260);
    const evidenceName = String(body.evidenceName || getStr(ef, 'evidenceName')).trim().slice(0, 140);

    if (newNormCode.length < 4 || !Number.isFinite(submittedAmount) || submittedAmount <= 0) {
      res.status(400).json({ error: 'Provide a valid transaction code and positive amount paid.' });
      return;
    }
    if (!isSafeEvidenceUrl(evidenceUrl)) {
      res.status(400).json({ error: 'Invalid payment evidence URL.' });
      return;
    }

    if (newNormCode !== oldNormCode) {
      const lockCheck = await fetchDoc(`manualTxCodes/${encodeURIComponent(newNormCode)}`, caller.idToken).catch(() => ({
        ok: true,
        status: 404,
        doc: null,
      }));
      if (lockCheck.doc?.fields && getStr(lockCheck.doc.fields, 'paymentId') !== paymentId) {
        res.status(409).json({ error: `Transaction code ${newNormCode} is already used by another payment.` });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const nextResubCount = getNum(ef, 'resubmissionCount') + 1;
    const updateFields: Record<string, FsValue> = {
      transactionCode: s(rawTxCode, 80),
      normalizedTxCode: s(newNormCode, 64),
      submittedAmount: n(submittedAmount),
      paymentDate: s(paymentDate, 16),
      clientNote: s(clientNote, 600),
      evidenceUrl: s(evidenceUrl, 1000),
      evidencePath: s(evidencePath, 260),
      evidenceName: s(evidenceName, 140),
      status: s('PENDING_VERIFICATION', 40),
      resubmissionCount: n(nextResubCount),
      updatedAtIso: s(nowIso, 40),
      statusHistory: encodeHistoryList(ef.statusHistory, {
        status: 'PENDING_VERIFICATION',
        actorUid: caller.uid,
        actorEmail: caller.email,
        actorRole: 'client',
        note: `Client resubmitted corrections (#${nextResubCount}). Code: ${newNormCode}.`,
        timestampIso: nowIso,
      }),
    };

    const writes: Array<Record<string, unknown>> = [
      {
        update: { name: docName(`manualPayments/${paymentId}`), fields: updateFields },
        updateMask: { fieldPaths: Object.keys(updateFields) },
        currentDocument: existingRes.doc.updateTime ? { updateTime: existingRes.doc.updateTime } : { exists: true },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ];
    if (newNormCode !== oldNormCode) {
      writes.push({
        update: {
          name: docName(`manualTxCodes/${encodeURIComponent(newNormCode)}`),
          fields: {
            code: s(newNormCode, 64),
            paymentId: s(paymentId, 128),
            userId: s(caller.uid, 128),
            createdAtIso: s(nowIso, 40),
          },
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      });
    }

    const commitRes = await commitWrites(writes, caller.idToken);
    if (!commitRes.ok) {
      res.status(commitRes.status === 409 ? 409 : 502).json({
        error: commitRes.error || 'Unable to resubmit payment corrections.',
      });
      return;
    }

    res.json({ ok: true, paymentId, status: 'PENDING_VERIFICATION', resubmissionCount: nextResubCount });
  });

  // Administrator verification action (mark_under_review, approve, reject, request_correction)
  app.post('/api/manual-payments/:paymentId/review', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Verified administrator session required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Only authorized administrators can review or approve payments.' });
      return;
    }

    const paymentId = String(req.params.paymentId || '').trim();
    if (!SAFE_ID_RE.test(paymentId)) {
      res.status(400).json({ error: 'Invalid payment ID.' });
      return;
    }

    const body = (req.body || {}) as {
      action?: 'mark_under_review' | 'approve' | 'reject' | 'request_correction';
      verifiedAmount?: number;
      reason?: string;
      adminNote?: string;
    };
    const action = body.action;
    if (!action || !['mark_under_review', 'approve', 'reject', 'request_correction'].includes(action)) {
      res.status(400).json({ error: 'Valid review action is required.' });
      return;
    }
    const reason = String(body.reason || '').trim().slice(0, 500);
    const adminNote = String(body.adminNote || '').trim().slice(0, 600);
    if ((action === 'reject' || action === 'request_correction') && reason.length < 4) {
      res.status(400).json({ error: 'A clear reason (minimum 4 characters) is required when rejecting or requesting corrections.' });
      return;
    }

    const payRes = await fetchDoc(`manualPayments/${encodeURIComponent(paymentId)}`, caller.idToken);
    if (!payRes.ok || !payRes.doc?.fields) {
      res.status(payRes.status === 403 ? 403 : 404).json({ error: 'Manual payment record not found.' });
      return;
    }
    const pf = payRes.doc.fields;
    const prevStatus = getStr(pf, 'status');
    const clientUid = getStr(pf, 'userId');
    const clientName = getStr(pf, 'clientName') || 'Client';
    const clientEmail = getStr(pf, 'clientEmail');
    const category = getStr(pf, 'category');
    const currency = getStr(pf, 'currency') || 'KES';
    const paymentReference = getStr(pf, 'paymentReference') || paymentId;
    const submittedAmount = getNum(pf, 'submittedAmount');

    // Enforce exactly-once approval
    if (prevStatus === 'APPROVED') {
      res.status(409).json({ error: 'This payment has already been APPROVED and cannot be modified or credited twice.' });
      return;
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const cfg = await readManualPaymentConfig(caller.idToken);

    let nextStatus = prevStatus;
    let verifiedAmount: number | null = null;
    let activationTriggered = false;
    let activationBlockedReason = '';
    let renewalPeriodEndIso = '';
    let emailEvent: TaskpayEmailEvent | null = null;
    let notifTitle = '';
    let notifMsg = '';

    const updateFields: Record<string, FsValue> = {
      reviewedByUid: s(caller.uid, 128),
      reviewedByEmail: s(caller.email || caller.uid, 160),
      adminNote: s(adminNote || reason || getStr(pf, 'adminNote'), 600),
      updatedAtIso: s(nowIso, 40),
    };

    const writes: Array<Record<string, unknown>> = [];

    if (action === 'mark_under_review') {
      nextStatus = 'UNDER_REVIEW';
      updateFields.status = s(nextStatus, 40);
      notifTitle = 'Payment Under Administrator Review';
      notifMsg = `Your manual payment ${paymentReference} is currently being verified by administration.`;
    } else if (action === 'reject') {
      nextStatus = 'REJECTED';
      updateFields.status = s(nextStatus, 40);
      updateFields.rejectionReason = s(reason, 500);
      updateFields.rejectedAtIso = s(nowIso, 40);
      emailEvent = 'payment_rejected';
      notifTitle = 'Manual Payment Rejected';
      notifMsg = `Your payment ${paymentReference} was rejected. Reason: ${reason}`;
    } else if (action === 'request_correction') {
      nextStatus = 'CORRECTION_REQUIRED';
      updateFields.status = s(nextStatus, 40);
      updateFields.correctionReason = s(reason, 500);
      emailEvent = 'correction_requested';
      notifTitle = 'Payment Correction Required';
      notifMsg = `Please update payment ${paymentReference}: ${reason}`;
    } else if (action === 'approve') {
      const candidateAmount =
        body.verifiedAmount !== undefined && Number(body.verifiedAmount) > 0
          ? Number(body.verifiedAmount)
          : submittedAmount;
      if (!Number.isFinite(candidateAmount) || candidateAmount <= 0) {
        res.status(400).json({ error: 'Verified amount must be a positive number.' });
        return;
      }
      verifiedAmount = Number(candidateAmount.toFixed(2));
      nextStatus = 'APPROVED';
      updateFields.status = s(nextStatus, 40);
      updateFields.verifiedAmount = n(verifiedAmount);
      updateFields.approvedAtIso = s(nowIso, 40);
      emailEvent = 'payment_approved';
      notifTitle = 'Manual Payment Approved';
      notifMsg = `Your payment ${paymentReference} (${currency} ${verifiedAmount.toLocaleString()}) has been verified and approved.`;

      // Renewal & Activation Workflow (strictly AFTER manual admin approval, NEVER bypassing admin application approval)
      if ((category === 'activation_fee' || category === 'renewal_fee') && clientUid) {
        const [userRes, memRes] = await Promise.all([
          fetchDoc(`users/${encodeURIComponent(clientUid)}`, caller.idToken),
          fetchDoc(`clientMemberships/${encodeURIComponent(clientUid)}`, caller.idToken).catch(() => ({
            ok: true,
            status: 404,
            doc: null,
          })),
        ]);
        const memFields = memRes.doc?.fields;
        const alreadyApplied = getStr(memFields, 'lastPaymentId') === paymentId || getBool(pf, 'renewalApplied');
        if (!alreadyApplied) {
          const existingEndRaw = getStr(memFields, 'periodEndIso');
          const existingEndDate = existingEndRaw ? new Date(existingEndRaw) : null;
          const baseStart =
            existingEndDate && !Number.isNaN(existingEndDate.getTime()) && existingEndDate.getTime() > now.getTime()
              ? existingEndDate
              : now;
          const periodEnd = addDaysUtc(baseStart, Number(cfg.renewalPeriodDays || 30));
          const graceEnd = addDaysUtc(periodEnd, Number(cfg.gracePeriodDays || 3));
          const periodStartIso = baseStart.toISOString();
          renewalPeriodEndIso = periodEnd.toISOString();
          const periodKey = `${baseStart.getUTCFullYear()}-${String(baseStart.getUTCMonth() + 1).padStart(2, '0')}`;
          const renewalCount = getNum(memFields, 'renewalCount') + 1;

          updateFields.renewalApplied = b(true);
          updateFields.periodStartIso = s(periodStartIso, 40);
          updateFields.periodEndIso = s(renewalPeriodEndIso, 40);

          writes.push({
            update: {
              name: docName(`clientMemberships/${encodeURIComponent(clientUid)}`),
              fields: {
                id: s(clientUid, 128),
                userId: s(clientUid, 128),
                clientName: s(clientName, 140),
                clientEmail: s(clientEmail, 160),
                membershipStatus: s('ACTIVE', 40),
                billingPeriodKey: s(periodKey, 16),
                periodStartIso: s(periodStartIso, 40),
                periodEndIso: s(renewalPeriodEndIso, 40),
                graceEndsAtIso: s(graceEnd.toISOString(), 40),
                feeAmount: n(verifiedAmount),
                currency: s(currency, 8),
                lastPaymentRef: s(paymentReference, 80),
                lastPaymentId: s(paymentId, 128),
                paidAtIso: s(nowIso, 40),
                waivedBecauseOff: b(false),
                exemptReason: s('', 300),
                exemptBy: s('', 160),
                renewalCount: n(renewalCount),
                reminderSentDays: { arrayValue: { values: [] } },
                updatedAtIso: s(nowIso, 40),
              },
            },
            updateTransforms: [
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
              ...(!memFields ? [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] : []),
            ],
          });

          const renId = `ren_${paymentId}`.slice(0, 128);
          writes.push({
            update: {
              name: docName(`membershipRenewals/${renId}`),
              fields: {
                id: s(renId, 128),
                userId: s(clientUid, 128),
                clientName: s(clientName, 140),
                billingPeriodKey: s(periodKey, 16),
                periodStartIso: s(periodStartIso, 40),
                periodEndIso: s(renewalPeriodEndIso, 40),
                amountPaid: n(verifiedAmount),
                currency: s(currency, 8),
                paymentReference: s(paymentReference, 80),
                type: s(category === 'activation_fee' ? 'initial_activation' : 'renewal', 40),
                createdAtIso: s(nowIso, 40),
              },
            },
            currentDocument: { exists: false },
            updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          });

          // Evaluate ALL activation conditions — NEVER bypass admin application approval!
          const uf = userRes.doc?.fields;
          if (uf) {
            const emailVerified = getBool(uf, 'emailVerified');
            const approvalStatus = getStr(uf, 'approvalStatus');
            const userStatus = getStr(uf, 'status');
            const onboardingComplete = getBool(uf, 'onboardingComplete');
            const isSuspended = userStatus === 'suspended' || userStatus === 'disabled';

            if (!isSuspended && emailVerified && approvalStatus === 'approved' && onboardingComplete) {
              const userPatch: Record<string, FsValue> = {
                activationPaid: b(true),
                membershipStatus: s('ACTIVE', 40),
                membershipStartedAt: s(periodStartIso, 40),
                membershipExpiresAt: s(renewalPeriodEndIso, 40),
                status: s('active', 40),
                accountLifecycleStatus: s('active', 40),
                activatedAt: s(getStr(uf, 'activatedAt') || nowIso, 40),
                activatedByUid: s(caller.uid, 128),
                activatedByEmail: s(caller.email || caller.uid, 160),
                workplaceAccessGrantedAt: s(getStr(uf, 'workplaceAccessGrantedAt') || nowIso, 40),
                onboardingTriggerId: s(getStr(uf, 'onboardingTriggerId') || `act_${paymentId}`, 80),
              };
              writes.push({
                update: { name: docName(`users/${encodeURIComponent(clientUid)}`), fields: userPatch },
                updateMask: { fieldPaths: Object.keys(userPatch) },
                currentDocument: { exists: true },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
              });
              updateFields.activationApplied = b(true);
              activationTriggered = true;
              emailEvent = 'account_activated';
              notifTitle = 'Payment Approved & Account Activated';
              notifMsg = `Payment ${paymentReference} was approved and all activation requirements are complete. Your TASKPAY.COM workplace is now active until ${renewalPeriodEndIso.slice(0, 10)}.`;
            } else {
              // Still record payment approval without bypassing admin application approval!
              const userPatch: Record<string, FsValue> = {
                activationPaid: b(true),
                membershipStatus: s('ACTIVE', 40),
                membershipExpiresAt: s(renewalPeriodEndIso, 40),
              };
              writes.push({
                update: { name: docName(`users/${encodeURIComponent(clientUid)}`), fields: userPatch },
                updateMask: { fieldPaths: Object.keys(userPatch) },
                currentDocument: { exists: true },
                updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
              });
              const reasons: string[] = [];
              if (!emailVerified) reasons.push('email not verified');
              if (approvalStatus !== 'approved') reasons.push(`application approval status is '${approvalStatus || 'pending'}'`);
              if (!onboardingComplete) reasons.push('registration profile incomplete');
              if (isSuspended) reasons.push('account is suspended/disabled');
              activationBlockedReason = `Payment approved, but account remains pending because: ${reasons.join(', ')}.`;
            }
          }
        }
      }
    }

    updateFields.statusHistory = encodeHistoryList(pf.statusHistory, {
      status: nextStatus,
      actorUid: caller.uid,
      actorEmail: caller.email || caller.uid,
      actorRole: rbac.role,
      note:
        action === 'approve'
          ? `Approved ${currency} ${verifiedAmount?.toLocaleString()}.${activationBlockedReason ? ' ' + activationBlockedReason : activationTriggered ? ' Account activated.' : ''}`
          : reason || adminNote || `Status changed to ${nextStatus}.`,
      timestampIso: nowIso,
    });

    const notifId = `ntf_mp_${action}_${Date.now().toString(36)}`.slice(0, 128);
    const auditId = `aud_mp_${action}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

    writes.unshift({
      update: { name: docName(`manualPayments/${paymentId}`), fields: updateFields },
      updateMask: { fieldPaths: Object.keys(updateFields) },
      currentDocument: payRes.doc.updateTime ? { updateTime: payRes.doc.updateTime } : { exists: true },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    });
    writes.push({
      update: {
        name: docName(`notifications/${notifId}`),
        fields: {
          id: s(notifId, 128),
          userId: s(clientUid, 128),
          targetRole: s('client', 20),
          title: s(notifTitle, 120),
          message: s(notifMsg, 480),
          category: s('system', 40),
          read: b(false),
          createdBy: s(caller.email || caller.uid, 160),
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
    });
    writes.push({
      update: {
        name: docName(`auditLogs/${auditId}`),
        fields: {
          id: s(auditId, 128),
          actorUid: s(caller.uid, 128),
          actorEmail: s(caller.email || caller.uid, 160),
          actorRole: s(rbac.role, 40),
          action: s(`MANUAL_PAYMENT_${action.toUpperCase()}`, 80),
          targetType: s('manual_payment', 60),
          targetId: s(paymentId, 128),
          summary: s(`Admin ${action} on ${paymentReference} (${clientName}). ${activationBlockedReason}`.trim(), 380),
          previousValue: s(prevStatus, 80),
          newValue: s(nextStatus, 80),
          reason: s(reason || adminNote || `Admin review: ${action}`, 400),
          result: s('success', 40),
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
    });

    const commitRes = await commitWrites(writes, caller.idToken);
    if (!commitRes.ok) {
      res.status(commitRes.status === 409 || commitRes.status === 412 ? 409 : commitRes.status === 403 ? 403 : 502).json({
        error:
          commitRes.status === 409 || commitRes.status === 412
            ? 'Payment record was modified concurrently. Refresh and try again (duplicate approval blocked).'
            : commitRes.error || 'Failed to persist payment verification decision.',
      });
      return;
    }

    let emailStatus: string = 'skipped';
    if (emailEvent && clientEmail) {
      const em = await dispatchTaskpayEmail({
        event: emailEvent,
        recipientName: clientName,
        recipientEmail: clientEmail,
        reference: paymentReference,
        amountLabel: `${currency} ${(verifiedAmount ?? submittedAmount).toLocaleString()}`,
        reason: action === 'reject' || action === 'request_correction' ? reason : undefined,
        expiryDate: renewalPeriodEndIso ? renewalPeriodEndIso.slice(0, 10) : undefined,
        note: activationBlockedReason || undefined,
        actionUrl: `${process.env.APP_URL || ''}/client`,
      });
      emailStatus = em.status;
      void recordEmailLog({
        idToken: caller.idToken,
        event: emailEvent,
        recipientEmail: clientEmail,
        subject: em.subject,
        status: em.status,
        provider: em.provider,
        error: em.error,
        reference: paymentReference,
      });
    }

    res.json({
      ok: true,
      paymentId,
      previousStatus: prevStatus,
      status: nextStatus,
      verifiedAmount,
      activationTriggered,
      activationBlockedReason,
      renewalPeriodEndIso,
      emailStatus,
    });
  });

  // Trigger manual transactional notification email check (Admin only; never simulates delivery)
  app.post('/api/email/send-event', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Verified administrator session required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Only authorized administrators can dispatch transactional emails.' });
      return;
    }
    const body = (req.body || {}) as {
      event?: TaskpayEmailEvent;
      recipientName?: string;
      recipientEmail?: string;
      reference?: string;
      amountLabel?: string;
      reason?: string;
      expiryDate?: string;
      note?: string;
    };
    if (!body.event || !body.recipientEmail || !body.recipientEmail.includes('@')) {
      res.status(400).json({ error: 'Valid event and recipient email are required.' });
      return;
    }
    const result = await dispatchTaskpayEmail({
      event: body.event,
      recipientName: String(body.recipientName || 'Client'),
      recipientEmail: String(body.recipientEmail).trim(),
      reference: body.reference,
      amountLabel: body.amountLabel,
      reason: body.reason,
      expiryDate: body.expiryDate,
      note: body.note,
      actionUrl: `${process.env.APP_URL || ''}/client`,
    });
    await recordEmailLog({
      idToken: caller.idToken,
      event: body.event,
      recipientEmail: String(body.recipientEmail).trim(),
      subject: result.subject,
      status: result.status,
      provider: result.provider,
      error: result.error,
      reference: String(body.reference || ''),
    });
    res.json(result);
  });
}
