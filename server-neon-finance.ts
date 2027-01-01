import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  getDb,
  getPgPool,
  isDatabaseConfigured,
  runWithDbErrorBoundary,
  SafeDatabaseError,
} from './src/db/index.ts';
import {
  REQUIRED_FINANCIAL_TABLES,
  accountActivationFeePayments,
  clientPaymentRecords,
  financialAuditLogs,
  financialTransactionLedger,
  idempotencyRecords,
  invoicesAndReceipts,
  paymentProviderEvents,
  paymentReconciliation,
} from './src/db/schema.ts';
import {
  verifyCallerIsAdmin,
  verifyFirebaseBearerToken,
  type VerifiedFirebaseCaller,
} from './server-firebase-config';

const ALLOWED_CURRENCIES = new Set(['KES', 'USD', 'NGN', 'GHS', 'ZAR']);
const ALLOWED_PURPOSES = new Set([
  'monthly_activation',
  'section_access',
  'academic_service',
  'subscription',
  'deposit',
]);

type PaymentPurpose =
  | 'monthly_activation'
  | 'section_access'
  | 'academic_service'
  | 'subscription'
  | 'deposit';

const PURPOSE_TO_LEDGER_TYPE: Record<PaymentPurpose, string> = {
  monthly_activation: 'activation_fee',
  section_access: 'section_access_payment',
  academic_service: 'academic_service_payment',
  subscription: 'subscription_payment',
  deposit: 'deposit_payment',
};

const REFERENCE_PATTERN = /^[a-zA-Z0-9_-]{4,120}$/;

function getPaystackSecretKey(): string {
  return (process.env.PAYSTACK_SECRET_KEY || '').trim();
}

function getUtcBillingPeriod(date: Date): { key: string; start: Date; end: Date } {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth(); // 0-indexed
  const key = `${year}-${String(month + 1).padStart(2, '0')}`;
  const start = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, month + 1, 0, 23, 59, 59, 999));
  return { key, start, end };
}

function parseDateOrNull(value: unknown): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function sanitizeJsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function parseLimitParam(raw: unknown, fallback = 50, max = 200): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(max, Math.max(1, Math.floor(num)));
}

function normalizePurpose(raw: unknown): PaymentPurpose | null {
  const value = String(raw || '').trim().toLowerCase();
  if (value === 'academic_service_request') return 'academic_service';
  if (value === 'account_activation' || value === 'activation_fee') return 'monthly_activation';
  if (ALLOWED_PURPOSES.has(value)) return value as PaymentPurpose;
  return null;
}

function isDatabaseTableMissingError(err: unknown): boolean {
  const maybeCause = err instanceof SafeDatabaseError ? err.cause : err;
  const pgCode =
    maybeCause && typeof maybeCause === 'object' && 'code' in maybeCause
      ? String((maybeCause as { code?: unknown }).code || '')
      : '';
  return pgCode === '42P01';
}

function sendSafeDbError(res: Response, err: unknown, fallbackMessage: string) {
  if (!isDatabaseConfigured()) {
    res.status(503).json({
      error: 'Neon PostgreSQL is not configured on the server yet. Set DATABASE_URL to enable financial ledger persistence.',
      databaseConfigured: false,
    });
    return;
  }
  if (isDatabaseTableMissingError(err)) {
    res.status(503).json({
      error: 'PostgreSQL financial tables have not been created yet. Run database migrations (npm run db:migrate).',
      schemaReady: false,
    });
    return;
  }
  res.status(500).json({ error: fallbackMessage });
}

interface PaystackVerifiedTx {
  id?: number | string;
  reference: string;
  status: string;
  amount: number;
  currency: string;
  channel?: string;
  paid_at?: string;
  customer?: { email?: string };
  metadata?: Record<string, unknown>;
}

async function fetchPaystackVerification(reference: string): Promise<{
  ok: boolean;
  httpStatus: number;
  tx?: PaystackVerifiedTx;
  errorMessage?: string;
}> {
  const secretKey = getPaystackSecretKey();
  if (!secretKey || !secretKey.startsWith('sk_')) {
    return {
      ok: false,
      httpStatus: 503,
      errorMessage: 'PAYSTACK_SECRET_KEY is not configured on the server.',
    };
  }

  try {
    const response = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${secretKey}`,
        },
      },
    );
    const data = (await response.json()) as {
      status?: boolean;
      message?: string;
      data?: PaystackVerifiedTx;
    };
    if (!response.ok || !data?.status || !data?.data) {
      return {
        ok: false,
        httpStatus: response.status >= 400 ? response.status : 502,
        errorMessage: data?.message || 'Paystack verification failed.',
      };
    }
    return { ok: true, httpStatus: 200, tx: data.data };
  } catch {
    return {
      ok: false,
      httpStatus: 502,
      errorMessage: 'Network error communicating with Paystack verification API.',
    };
  }
}

export interface ProcessVerifiedPaystackParams {
  firebaseUid: string;
  clientEmail: string;
  purpose: PaymentPurpose;
  purposeRefId?: string | null;
  providerReference: string;
  providerTransactionId?: string | null;
  providerChannel?: string | null;
  providerStatus: string;
  amountExpectedMinor: number;
  amountPaidMinor: number;
  currency: string;
  paidAt?: Date | null;
  eventType: string;
  eventSource: 'webhook' | 'server_verify' | 'reconciliation';
  signatureVerified: boolean;
  rawEventPayload: Record<string, unknown>;
  actorUid: string;
  actorEmail: string;
  actorRole: 'client' | 'staff' | 'admin' | 'super_admin' | 'webhook' | 'system';
  enforceOwnerUid?: boolean;
  metadata?: Record<string, unknown>;
}

export interface ProcessVerifiedPaystackResult {
  duplicate: boolean;
  inProgress?: boolean;
  ownershipMismatch?: boolean;
  activationPeriodConflict?: boolean;
  paymentRecordId?: string;
  ledgerEntryId?: string;
  receiptId?: string;
  documentNumber?: string;
  activationRecordId?: string | null;
}

/**
 * Atomically records a backend-verified Paystack payment inside a single
 * PostgreSQL transaction with idempotency protection, unique reference
 * enforcement, ledger entry creation, receipt issuance, and audit logging.
 */
export async function processVerifiedPaystackTransactionInPg(
  params: ProcessVerifiedPaystackParams,
): Promise<ProcessVerifiedPaystackResult> {
  const normalizedCurrency = params.currency.trim().toUpperCase();
  if (!ALLOWED_CURRENCIES.has(normalizedCurrency)) {
    throw new Error('Unsupported payment currency.');
  }
  if (!REFERENCE_PATTERN.test(params.providerReference)) {
    throw new Error('Invalid provider reference format.');
  }
  if (!Number.isInteger(params.amountPaidMinor) || params.amountPaidMinor <= 0) {
    throw new Error('Verified payment amount must be a positive integer in minor units.');
  }
  if (!Number.isInteger(params.amountExpectedMinor) || params.amountExpectedMinor <= 0) {
    throw new Error('Expected payment amount must be a positive integer in minor units.');
  }

  const idempotencyKey = `paystack_tx:${params.providerReference}`;
  const eventKey = `${params.eventType}:${params.providerReference}:${params.providerStatus}`;
  const ledgerIdempotencyKey = `paystack_credit:${params.providerReference}`;
  const documentNumber = `RCP-${params.providerReference.toUpperCase()}`.slice(0, 120);
  const requestHash = sha256Hex(
    `${params.firebaseUid}|${params.purpose}|${params.providerReference}|${params.amountPaidMinor}|${normalizedCurrency}`,
  );
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
  const staleLockBefore = new Date(now.getTime() - 2 * 60 * 1000);

  return runWithDbErrorBoundary('process_verified_paystack_tx', async (db) => {
    return db.transaction(async (tx) => {
      // 1. Acquire idempotency lock row
      const insertedLock = await tx
        .insert(idempotencyRecords)
        .values({
          idempotencyKey,
          scope: params.eventSource === 'webhook' ? 'paystack_webhook' : 'payment_verify',
          firebaseUid: params.firebaseUid,
          requestHash,
          status: 'processing',
          lockedAt: now,
          expiresAt,
        })
        .onConflictDoNothing({ target: idempotencyRecords.idempotencyKey })
        .returning({ idempotencyKey: idempotencyRecords.idempotencyKey });

      if (insertedLock.length === 0) {
        const [existingLock] = await tx
          .select()
          .from(idempotencyRecords)
          .where(eq(idempotencyRecords.idempotencyKey, idempotencyKey))
          .limit(1);

        if (existingLock?.status === 'completed') {
          const cached = sanitizeJsonObject(existingLock.responseBody);
          return {
            duplicate: true,
            paymentRecordId: typeof cached.paymentRecordId === 'string' ? cached.paymentRecordId : undefined,
            ledgerEntryId: typeof cached.ledgerEntryId === 'string' ? cached.ledgerEntryId : undefined,
            receiptId: typeof cached.receiptId === 'string' ? cached.receiptId : undefined,
            documentNumber: typeof cached.documentNumber === 'string' ? cached.documentNumber : undefined,
            activationRecordId:
              typeof cached.activationRecordId === 'string' ? cached.activationRecordId : null,
          };
        }

        if (existingLock?.status === 'processing' && existingLock.lockedAt > staleLockBefore) {
          return { duplicate: true, inProgress: true };
        }

        // Reclaim stale/failed lock for safe retry
        await tx
          .update(idempotencyRecords)
          .set({
            status: 'processing',
            lockedAt: now,
            requestHash,
            expiresAt,
          })
          .where(eq(idempotencyRecords.idempotencyKey, idempotencyKey));
      }

      // 2. Deduplicate and store provider event
      await tx
        .insert(paymentProviderEvents)
        .values({
          provider: 'paystack',
          eventKey,
          eventType: params.eventType,
          providerReference: params.providerReference,
          signatureVerified: params.signatureVerified,
          source: params.eventSource,
          processingStatus: 'received',
          payload: sanitizeJsonObject(params.rawEventPayload),
          receivedAt: now,
        })
        .onConflictDoNothing({
          target: [paymentProviderEvents.provider, paymentProviderEvents.eventKey],
        });

      // 3. Upsert verified client payment record (unique on provider + providerReference)
      const insertedPayments = await tx
        .insert(clientPaymentRecords)
        .values({
          firebaseUid: params.firebaseUid,
          clientEmail: params.clientEmail.trim().toLowerCase(),
          purpose: params.purpose,
          purposeRefId: params.purposeRefId || null,
          provider: 'paystack',
          providerReference: params.providerReference,
          providerTransactionId: params.providerTransactionId || null,
          providerChannel: params.providerChannel || null,
          amountExpectedMinor: params.amountExpectedMinor,
          amountPaidMinor: params.amountPaidMinor,
          currency: normalizedCurrency,
          status: 'verified',
          providerStatus: params.providerStatus,
          verifiedByServer: true,
          verifiedAt: now,
          paidAt: params.paidAt || now,
          metadata: sanitizeJsonObject(params.metadata),
          sourceSystem: 'neon_live',
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({
          target: [clientPaymentRecords.provider, clientPaymentRecords.providerReference],
        })
        .returning();

      let paymentRecord = insertedPayments[0];
      if (!paymentRecord) {
        const [existingPayment] = await tx
          .select()
          .from(clientPaymentRecords)
          .where(
            and(
              eq(clientPaymentRecords.provider, 'paystack'),
              eq(clientPaymentRecords.providerReference, params.providerReference),
            ),
          )
          .limit(1);

        if (!existingPayment) {
          throw new Error('Unable to locate existing payment record after unique conflict.');
        }

        if (params.enforceOwnerUid && existingPayment.firebaseUid !== params.firebaseUid) {
          await tx
            .update(idempotencyRecords)
            .set({
              status: 'failed',
              responseCode: 403,
              completedAt: now,
              responseBody: { error: 'ownership_mismatch' },
            })
            .where(eq(idempotencyRecords.idempotencyKey, idempotencyKey));
          return { duplicate: true, ownershipMismatch: true };
        }

        if (existingPayment.status === 'verified') {
          paymentRecord = existingPayment;
        } else {
          const [updated] = await tx
            .update(clientPaymentRecords)
            .set({
              status: 'verified',
              providerStatus: params.providerStatus,
              providerTransactionId: params.providerTransactionId || existingPayment.providerTransactionId,
              providerChannel: params.providerChannel || existingPayment.providerChannel,
              amountPaidMinor: params.amountPaidMinor,
              verifiedByServer: true,
              verifiedAt: now,
              paidAt: params.paidAt || existingPayment.paidAt || now,
              updatedAt: now,
            })
            .where(eq(clientPaymentRecords.id, existingPayment.id))
            .returning();
          paymentRecord = updated;
        }
      }

      // 4. Record monthly account activation fee (unique per UID + UTC month when verified)
      let activationRecordId: string | null = null;
      let activationPeriodConflict = false;
      if (params.purpose === 'monthly_activation') {
        const period = getUtcBillingPeriod(params.paidAt || now);
        const insertedActivation = await tx
          .insert(accountActivationFeePayments)
          .values({
            firebaseUid: paymentRecord.firebaseUid,
            paymentRecordId: paymentRecord.id,
            providerReference: params.providerReference,
            billingPeriodKey: period.key,
            periodStart: period.start,
            periodEnd: period.end,
            amountExpectedMinor: params.amountExpectedMinor,
            amountPaidMinor: params.amountPaidMinor,
            currency: normalizedCurrency,
            status: 'verified',
            verifiedAt: now,
            createdAt: now,
          })
          .onConflictDoNothing()
          .returning({ id: accountActivationFeePayments.id });

        if (insertedActivation[0]) {
          activationRecordId = insertedActivation[0].id;
        } else {
          const [existingByRef] = await tx
            .select({ id: accountActivationFeePayments.id })
            .from(accountActivationFeePayments)
            .where(eq(accountActivationFeePayments.providerReference, params.providerReference))
            .limit(1);
          if (existingByRef) {
            activationRecordId = existingByRef.id;
          } else {
            // Same UID already has a verified activation fee for this billing period
            activationPeriodConflict = true;
          }
        }
      }

      // 5. Append immutable credit entry to financial_transaction_ledger
      const ledgerEntryType = PURPOSE_TO_LEDGER_TYPE[params.purpose] || 'deposit_payment';
      const insertedLedger = await tx
        .insert(financialTransactionLedger)
        .values({
          idempotencyKey: ledgerIdempotencyKey,
          firebaseUid: paymentRecord.firebaseUid,
          paymentRecordId: paymentRecord.id,
          entryType: ledgerEntryType,
          direction: 'credit',
          amountMinor: params.amountPaidMinor,
          currency: normalizedCurrency,
          providerReference: params.providerReference,
          description: `Verified Paystack ${params.purpose.replace(/_/g, ' ')} (${params.providerReference})`,
          metadata: {
            source: params.eventSource,
            purpose: params.purpose,
            purposeRefId: params.purposeRefId || null,
            activationPeriodConflict,
          },
          createdByUid: params.actorUid,
          createdAt: now,
        })
        .onConflictDoNothing({ target: financialTransactionLedger.idempotencyKey })
        .returning({ id: financialTransactionLedger.id });

      let ledgerEntryId = insertedLedger[0]?.id;
      let wasNewLedgerEntry = Boolean(ledgerEntryId);
      if (!ledgerEntryId) {
        const [existingLedger] = await tx
          .select({ id: financialTransactionLedger.id })
          .from(financialTransactionLedger)
          .where(eq(financialTransactionLedger.idempotencyKey, ledgerIdempotencyKey))
          .limit(1);
        ledgerEntryId = existingLedger?.id;
        wasNewLedgerEntry = false;
      }

      // 6. Generate immutable receipt document (unique per payment_record_id + document_type)
      const integrityHash = sha256Hex(
        `${documentNumber}|${paymentRecord.firebaseUid}|${params.providerReference}|${params.amountPaidMinor}|${normalizedCurrency}|${ledgerEntryId || ''}`,
      );
      const insertedReceipt = await tx
        .insert(invoicesAndReceipts)
        .values({
          documentType: 'receipt',
          documentNumber,
          firebaseUid: paymentRecord.firebaseUid,
          recipientEmail: paymentRecord.clientEmail,
          paymentRecordId: paymentRecord.id,
          ledgerEntryId: ledgerEntryId || null,
          amountMinor: params.amountPaidMinor,
          currency: normalizedCurrency,
          status: 'paid',
          lineItems: [
            {
              description: `TASKPAY ${params.purpose.replace(/_/g, ' ')} (${params.providerReference})`,
              quantity: 1,
              unitAmountMinor: params.amountPaidMinor,
              totalMinor: params.amountPaidMinor,
            },
          ],
          integrityHash,
          issuedAt: now,
          createdAt: now,
        })
        .onConflictDoNothing()
        .returning({
          id: invoicesAndReceipts.id,
          documentNumber: invoicesAndReceipts.documentNumber,
        });

      let receiptRow = insertedReceipt[0];
      if (!receiptRow) {
        const [existingReceipt] = await tx
          .select({
            id: invoicesAndReceipts.id,
            documentNumber: invoicesAndReceipts.documentNumber,
          })
          .from(invoicesAndReceipts)
          .where(
            and(
              eq(invoicesAndReceipts.paymentRecordId, paymentRecord.id),
              eq(invoicesAndReceipts.documentType, 'receipt'),
            ),
          )
          .limit(1);
        receiptRow = existingReceipt;
      }

      // 7. Update event processing status
      await tx
        .update(paymentProviderEvents)
        .set({
          processingStatus: 'processed',
          processedAt: now,
        })
        .where(
          and(
            eq(paymentProviderEvents.provider, 'paystack'),
            eq(paymentProviderEvents.eventKey, eventKey),
          ),
        );

      // 8. Append immutable financial audit log (only for newly recorded ledger credits)
      if (wasNewLedgerEntry) {
        await tx.insert(financialAuditLogs).values({
          actorUid: params.actorUid,
          actorEmail: params.actorEmail,
          actorRole: params.actorRole,
          action: 'payment_verified_and_posted',
          entityType: 'client_payment_records',
          entityId: paymentRecord.id,
          firebaseUid: paymentRecord.firebaseUid,
          providerReference: params.providerReference,
          summary: `Verified ${normalizedCurrency} ${(params.amountPaidMinor / 100).toFixed(2)} for ${params.purpose.replace(/_/g, ' ')} via ${params.eventSource}.`,
          metadata: {
            ledgerEntryId: ledgerEntryId || null,
            receiptDocumentNumber: receiptRow?.documentNumber || documentNumber,
            activationRecordId,
            activationPeriodConflict,
          },
          createdAt: now,
        });
      }

      const responseSummary = {
        paymentRecordId: paymentRecord.id,
        ledgerEntryId: ledgerEntryId || null,
        receiptId: receiptRow?.id || null,
        documentNumber: receiptRow?.documentNumber || documentNumber,
        activationRecordId,
        activationPeriodConflict,
      };

      // 9. Mark idempotency record complete
      await tx
        .update(idempotencyRecords)
        .set({
          status: 'completed',
          responseCode: 200,
          responseBody: responseSummary,
          completedAt: now,
        })
        .where(eq(idempotencyRecords.idempotencyKey, idempotencyKey));

      return {
        duplicate: !wasNewLedgerEntry,
        activationPeriodConflict,
        paymentRecordId: paymentRecord.id,
        ledgerEntryId,
        receiptId: receiptRow?.id,
        documentNumber: receiptRow?.documentNumber || documentNumber,
        activationRecordId,
      };
    });
  });
}

/**
 * Records non-charge Paystack webhook events (e.g., failed charges, refunds)
 * idempotently into payment_provider_events and financial_audit_logs.
 */
export async function recordProviderEventOnlyInPg(params: {
  eventType: string;
  providerReference: string | null;
  providerStatus: string;
  signatureVerified: boolean;
  payload: Record<string, unknown>;
}): Promise<{ duplicate: boolean }> {
  const ref = params.providerReference || 'no_ref';
  const eventKey = `${params.eventType}:${ref}:${params.providerStatus}`;
  const now = new Date();

  return runWithDbErrorBoundary('record_provider_event_only', async (db) => {
    return db.transaction(async (tx) => {
      const inserted = await tx
        .insert(paymentProviderEvents)
        .values({
          provider: 'paystack',
          eventKey,
          eventType: params.eventType,
          providerReference: params.providerReference,
          signatureVerified: params.signatureVerified,
          source: 'webhook',
          processingStatus: 'ignored',
          payload: sanitizeJsonObject(params.payload),
          receivedAt: now,
          processedAt: now,
        })
        .onConflictDoNothing({
          target: [paymentProviderEvents.provider, paymentProviderEvents.eventKey],
        })
        .returning({ id: paymentProviderEvents.id });

      if (inserted[0]) {
        await tx.insert(financialAuditLogs).values({
          actorUid: 'paystack_webhook',
          actorEmail: 'webhook@paystack.local',
          actorRole: 'webhook',
          action: 'provider_event_logged',
          entityType: 'payment_provider_events',
          entityId: inserted[0].id,
          providerReference: params.providerReference,
          summary: `Logged Paystack webhook event ${params.eventType} (${params.providerStatus}).`,
          metadata: { signatureVerified: params.signatureVerified },
          createdAt: now,
        });
        return { duplicate: false };
      }

      return { duplicate: true };
    });
  });
}

async function requireVerifiedUser(req: Request, res: Response): Promise<VerifiedFirebaseCaller | null> {
  const caller = await verifyFirebaseBearerToken(req);
  if (!caller || !caller.emailVerified) {
    res.status(401).json({ error: 'Sign in with a verified Firebase account to access financial records.' });
    return null;
  }
  return caller;
}

async function requireAdminUser(
  req: Request,
  res: Response,
): Promise<{
  caller: VerifiedFirebaseCaller;
  role: 'admin' | 'super_admin';
} | null> {
  const caller = await requireVerifiedUser(req, res);
  if (!caller) return null;
  const rbac = await verifyCallerIsAdmin(caller);
  if (!rbac.isAdmin) {
    res.status(403).json({ error: 'Administrator privileges are required.' });
    return null;
  }
  return {
    caller,
    role: rbac.isSuperAdmin ? 'super_admin' : 'admin',
  };
}

export function registerNeonFinanceRoutes(app: Express): void {
  // Credential-free Neon PostgreSQL health & schema readiness check
  app.get('/api/health/database', async (_req, res) => {
    const timestamp = new Date().toISOString();
    if (!isDatabaseConfigured()) {
      res.json({
        provider: 'neon_postgresql',
        configured: false,
        connected: false,
        schemaReady: false,
        tablesRequired: REQUIRED_FINANCIAL_TABLES,
        tablesPresent: [],
        missingTables: [...REQUIRED_FINANCIAL_TABLES],
        appliedMigrations: 0,
        latencyMs: null,
        message: 'DATABASE_URL is not configured on the server yet. Provision Neon PostgreSQL and set DATABASE_URL to connect.',
        timestamp,
      });
      return;
    }

    const startedAt = Date.now();
    try {
      const pool = getPgPool();
      await pool.query('SELECT 1');
      const latencyMs = Date.now() - startedAt;

      const tablesResult = await pool.query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public'
           AND table_type = 'BASE TABLE'`,
      );
      const presentSet = new Set(tablesResult.rows.map((r) => r.table_name));
      const tablesPresent = REQUIRED_FINANCIAL_TABLES.filter((name) => presentSet.has(name));
      const missingTables = REQUIRED_FINANCIAL_TABLES.filter((name) => !presentSet.has(name));

      let appliedMigrations = 0;
      if (presentSet.has('schema_migrations')) {
        const migResult = await pool.query<{ count: string }>(
          'SELECT COUNT(*)::text AS count FROM schema_migrations',
        );
        appliedMigrations = Number(migResult.rows[0]?.count || 0);
      }

      const schemaReady = missingTables.length === 0;
      res.json({
        provider: 'neon_postgresql',
        configured: true,
        connected: true,
        schemaReady,
        tablesRequired: REQUIRED_FINANCIAL_TABLES,
        tablesPresent,
        missingTables,
        appliedMigrations,
        latencyMs,
        message: schemaReady
          ? 'Connected to Neon PostgreSQL with all required financial tables present.'
          : `Connected to Neon PostgreSQL, but ${missingTables.length} required table(s) are missing. Run npm run db:migrate.`,
        timestamp,
      });
    } catch {
      res.status(503).json({
        provider: 'neon_postgresql',
        configured: true,
        connected: false,
        schemaReady: false,
        tablesRequired: REQUIRED_FINANCIAL_TABLES,
        tablesPresent: [],
        missingTables: [...REQUIRED_FINANCIAL_TABLES],
        appliedMigrations: 0,
        latencyMs: null,
        message: 'Unable to establish a connection to PostgreSQL. Verify DATABASE_URL, SSL settings, and database availability.',
        timestamp,
      });
    }
  });

  // Backend-verified Paystack payment recording into Neon PostgreSQL
  app.post('/api/finance/payments/record-verified', async (req, res) => {
    const caller = await requireVerifiedUser(req, res);
    if (!caller) return;

    if (!isDatabaseConfigured()) {
      res.status(503).json({
        error: 'Neon PostgreSQL is not configured yet (DATABASE_URL missing).',
        databaseConfigured: false,
      });
      return;
    }

    const body = req.body as {
      reference?: unknown;
      purpose?: unknown;
      purposeRefId?: unknown;
      expectedAmountMinor?: unknown;
      expectedCurrency?: unknown;
    };

    const reference = String(body.reference || '').trim();
    if (!REFERENCE_PATTERN.test(reference)) {
      res.status(400).json({ error: 'Invalid Paystack transaction reference format.' });
      return;
    }

    const purpose = normalizePurpose(body.purpose);
    if (!purpose) {
      res.status(400).json({ error: 'Invalid or unsupported payment purpose.' });
      return;
    }

    const expectedCurrency = String(body.expectedCurrency || '').trim().toUpperCase();
    if (!ALLOWED_CURRENCIES.has(expectedCurrency)) {
      res.status(400).json({ error: 'Unsupported payment currency.' });
      return;
    }

    const expectedAmountMinor = Number(body.expectedAmountMinor);
    if (!Number.isInteger(expectedAmountMinor) || expectedAmountMinor < 100 || expectedAmountMinor > 1_000_000_000) {
      res.status(400).json({ error: 'expectedAmountMinor must be a valid positive integer (at least 100).' });
      return;
    }

    const verification = await fetchPaystackVerification(reference);
    if (!verification.ok || !verification.tx) {
      res.status(verification.httpStatus).json({ error: verification.errorMessage || 'Paystack verification failed.' });
      return;
    }

    const tx = verification.tx;
    const txMetadata = sanitizeJsonObject(tx.metadata);
    const metadataUserId = typeof txMetadata.userId === 'string' ? txMetadata.userId.trim() : '';
    if (metadataUserId && metadataUserId !== caller.uid) {
      res.status(403).json({ error: 'This payment reference belongs to a different account.' });
      return;
    }

    const actualCurrency = String(tx.currency || '').trim().toUpperCase();
    const actualAmountMinor = Math.round(Number(tx.amount || 0));
    const gatewayStatus = String(tx.status || 'unknown').toLowerCase();

    if (gatewayStatus !== 'success') {
      res.status(409).json({
        error: `Payment is not confirmed by Paystack (status: ${gatewayStatus}).`,
        verified: false,
        gatewayStatus,
      });
      return;
    }
    if (actualCurrency !== expectedCurrency) {
      res.status(409).json({
        error: `Payment currency mismatch (expected ${expectedCurrency}, got ${actualCurrency}).`,
        verified: false,
      });
      return;
    }
    if (actualAmountMinor < expectedAmountMinor) {
      res.status(409).json({
        error: 'Verified Paystack amount is less than the expected payment amount.',
        verified: false,
      });
      return;
    }

    try {
      const purposeRefId =
        typeof body.purposeRefId === 'string' && body.purposeRefId.trim()
          ? body.purposeRefId.trim().slice(0, 128)
          : null;

      const result = await processVerifiedPaystackTransactionInPg({
        firebaseUid: caller.uid,
        clientEmail: caller.email || String(tx.customer?.email || '').trim().toLowerCase(),
        purpose,
        purposeRefId,
        providerReference: String(tx.reference || reference),
        providerTransactionId: tx.id !== undefined ? String(tx.id) : null,
        providerChannel: typeof tx.channel === 'string' ? tx.channel : null,
        providerStatus: gatewayStatus,
        amountExpectedMinor: expectedAmountMinor,
        amountPaidMinor: actualAmountMinor,
        currency: actualCurrency,
        paidAt: parseDateOrNull(tx.paid_at) || new Date(),
        eventType: 'charge.success',
        eventSource: 'server_verify',
        signatureVerified: true,
        rawEventPayload: {
          reference: String(tx.reference || reference),
          status: gatewayStatus,
          amount: actualAmountMinor,
          currency: actualCurrency,
          channel: tx.channel || null,
          paid_at: tx.paid_at || null,
        },
        actorUid: caller.uid,
        actorEmail: caller.email,
        actorRole: 'client',
        enforceOwnerUid: true,
        metadata: {
          paystackCustomerEmail: tx.customer?.email || '',
          purposeRefId,
        },
      });

      if (result.ownershipMismatch) {
        res.status(403).json({ error: 'This payment reference is already linked to another user account.' });
        return;
      }

      if (result.inProgress) {
        res.status(409).json({ error: 'Payment verification is already being processed. Retry shortly.', duplicate: true });
        return;
      }

      res.json({
        recorded: true,
        verified: true,
        duplicate: result.duplicate,
        activationPeriodConflict: Boolean(result.activationPeriodConflict),
        reference: String(tx.reference || reference),
        amountPaidMinor: actualAmountMinor,
        currency: actualCurrency,
        paymentRecordId: result.paymentRecordId || null,
        ledgerEntryId: result.ledgerEntryId || null,
        receiptId: result.receiptId || null,
        documentNumber: result.documentNumber || null,
        activationRecordId: result.activationRecordId || null,
      });
    } catch (err) {
      sendSafeDbError(res, err, 'Unable to record verified payment in PostgreSQL.');
    }
  });

  // Client self-service read of their own PostgreSQL financial records
  app.get('/api/finance/payments/me', async (req, res) => {
    const caller = await requireVerifiedUser(req, res);
    if (!caller) return;

    try {
      const data = await runWithDbErrorBoundary('list_client_finance_me', async (db) => {
        const [payments, activations, documents] = await Promise.all([
          db
            .select({
              id: clientPaymentRecords.id,
              purpose: clientPaymentRecords.purpose,
              purposeRefId: clientPaymentRecords.purposeRefId,
              provider: clientPaymentRecords.provider,
              providerReference: clientPaymentRecords.providerReference,
              amountExpectedMinor: clientPaymentRecords.amountExpectedMinor,
              amountPaidMinor: clientPaymentRecords.amountPaidMinor,
              currency: clientPaymentRecords.currency,
              status: clientPaymentRecords.status,
              verifiedByServer: clientPaymentRecords.verifiedByServer,
              paidAt: clientPaymentRecords.paidAt,
              createdAt: clientPaymentRecords.createdAt,
            })
            .from(clientPaymentRecords)
            .where(eq(clientPaymentRecords.firebaseUid, caller.uid))
            .orderBy(desc(clientPaymentRecords.createdAt))
            .limit(100),
          db
            .select({
              id: accountActivationFeePayments.id,
              providerReference: accountActivationFeePayments.providerReference,
              billingPeriodKey: accountActivationFeePayments.billingPeriodKey,
              periodStart: accountActivationFeePayments.periodStart,
              periodEnd: accountActivationFeePayments.periodEnd,
              amountPaidMinor: accountActivationFeePayments.amountPaidMinor,
              currency: accountActivationFeePayments.currency,
              status: accountActivationFeePayments.status,
              verifiedAt: accountActivationFeePayments.verifiedAt,
            })
            .from(accountActivationFeePayments)
            .where(eq(accountActivationFeePayments.firebaseUid, caller.uid))
            .orderBy(desc(accountActivationFeePayments.createdAt))
            .limit(50),
          db
            .select({
              id: invoicesAndReceipts.id,
              documentType: invoicesAndReceipts.documentType,
              documentNumber: invoicesAndReceipts.documentNumber,
              amountMinor: invoicesAndReceipts.amountMinor,
              currency: invoicesAndReceipts.currency,
              status: invoicesAndReceipts.status,
              issuedAt: invoicesAndReceipts.issuedAt,
            })
            .from(invoicesAndReceipts)
            .where(eq(invoicesAndReceipts.firebaseUid, caller.uid))
            .orderBy(desc(invoicesAndReceipts.issuedAt))
            .limit(100),
        ]);
        return { payments, activations, documents };
      });

      res.json(data);
    } catch (err) {
      sendSafeDbError(res, err, 'Unable to load your financial records.');
    }
  });

  // Admin overview (counts + verified volume grouped by currency)
  app.get('/api/finance/admin/overview', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;

    try {
      const overview = await runWithDbErrorBoundary('admin_finance_overview', async (db) => {
        const [
          paymentCount,
          activationCount,
          eventCount,
          ledgerCount,
          invoiceCount,
          reconciliationCount,
          auditCount,
          volumeRows,
        ] = await Promise.all([
          db.select({ count: sql<number>`count(*)::int` }).from(clientPaymentRecords),
          db.select({ count: sql<number>`count(*)::int` }).from(accountActivationFeePayments),
          db.select({ count: sql<number>`count(*)::int` }).from(paymentProviderEvents),
          db.select({ count: sql<number>`count(*)::int` }).from(financialTransactionLedger),
          db.select({ count: sql<number>`count(*)::int` }).from(invoicesAndReceipts),
          db.select({ count: sql<number>`count(*)::int` }).from(paymentReconciliation),
          db.select({ count: sql<number>`count(*)::int` }).from(financialAuditLogs),
          db
            .select({
              currency: clientPaymentRecords.currency,
              verifiedCount: sql<number>`count(*)::int`,
              totalMinor: sql<string>`coalesce(sum(${clientPaymentRecords.amountPaidMinor}), 0)::text`,
            })
            .from(clientPaymentRecords)
            .where(eq(clientPaymentRecords.status, 'verified'))
            .groupBy(clientPaymentRecords.currency),
        ]);

        return {
          counts: {
            clientPaymentRecords: paymentCount[0]?.count || 0,
            accountActivationFeePayments: activationCount[0]?.count || 0,
            paymentProviderEvents: eventCount[0]?.count || 0,
            financialTransactionLedger: ledgerCount[0]?.count || 0,
            invoicesAndReceipts: invoiceCount[0]?.count || 0,
            paymentReconciliation: reconciliationCount[0]?.count || 0,
            financialAuditLogs: auditCount[0]?.count || 0,
          },
          verifiedVolumeByCurrency: volumeRows.map((row) => ({
            currency: row.currency,
            verifiedCount: row.verifiedCount,
            totalMinor: Number(row.totalMinor || 0),
          })),
        };
      });

      res.json(overview);
    } catch (err) {
      sendSafeDbError(res, err, 'Unable to load PostgreSQL financial overview.');
    }
  });

  app.get('/api/finance/admin/ledger', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;
    const limit = parseLimitParam(req.query.limit, 50, 200);

    try {
      const entries = await runWithDbErrorBoundary('admin_finance_ledger', async (db) =>
        db
          .select()
          .from(financialTransactionLedger)
          .orderBy(desc(financialTransactionLedger.createdAt))
          .limit(limit),
      );
      res.json({ entries });
    } catch (err) {
      sendSafeDbError(res, err, 'Unable to load financial ledger entries.');
    }
  });

  app.get('/api/finance/admin/invoices', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;
    const limit = parseLimitParam(req.query.limit, 50, 200);

    try {
      const documents = await runWithDbErrorBoundary('admin_finance_invoices', async (db) =>
        db
          .select()
          .from(invoicesAndReceipts)
          .orderBy(desc(invoicesAndReceipts.issuedAt))
          .limit(limit),
      );
      res.json({ documents });
    } catch (err) {
      sendSafeDbError(res, err, 'Unable to load invoices and receipts.');
    }
  });

  app.get('/api/finance/admin/audit-logs', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;
    const limit = parseLimitParam(req.query.limit, 50, 200);

    try {
      const logs = await runWithDbErrorBoundary('admin_finance_audit_logs', async (db) =>
        db
          .select()
          .from(financialAuditLogs)
          .orderBy(desc(financialAuditLogs.createdAt))
          .limit(limit),
      );
      res.json({ logs });
    } catch (err) {
      sendSafeDbError(res, err, 'Unable to load financial audit logs.');
    }
  });

  app.get('/api/finance/admin/events', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;
    const limit = parseLimitParam(req.query.limit, 50, 200);

    try {
      const events = await runWithDbErrorBoundary('admin_finance_events', async (db) =>
        db
          .select()
          .from(paymentProviderEvents)
          .orderBy(desc(paymentProviderEvents.receivedAt))
          .limit(limit),
      );
      res.json({ events });
    } catch (err) {
      sendSafeDbError(res, err, 'Unable to load payment provider events.');
    }
  });

  // Admin reconciliation against live Paystack API
  app.post('/api/finance/admin/reconcile', async (req, res) => {
    const admin = await requireAdminUser(req, res);
    if (!admin) return;

    if (!isDatabaseConfigured()) {
      res.status(503).json({
        error: 'Neon PostgreSQL is not configured yet (DATABASE_URL missing).',
        databaseConfigured: false,
      });
      return;
    }

    const body = req.body as {
      providerReference?: unknown;
      expectedAmountMinor?: unknown;
      expectedCurrency?: unknown;
    };

    const providerReference = String(body.providerReference || '').trim();
    if (!REFERENCE_PATTERN.test(providerReference)) {
      res.status(400).json({ error: 'Valid providerReference is required.' });
      return;
    }

    const requestedCurrency = body.expectedCurrency
      ? String(body.expectedCurrency).trim().toUpperCase()
      : '';
    if (requestedCurrency && !ALLOWED_CURRENCIES.has(requestedCurrency)) {
      res.status(400).json({ error: 'Unsupported expectedCurrency.' });
      return;
    }

    const verification = await fetchPaystackVerification(providerReference);

    try {
      const result = await runWithDbErrorBoundary('admin_reconcile_payment', async (db) => {
        return db.transaction(async (tx) => {
          const [existingPayment] = await tx
            .select()
            .from(clientPaymentRecords)
            .where(
              and(
                eq(clientPaymentRecords.provider, 'paystack'),
                eq(clientPaymentRecords.providerReference, providerReference),
              ),
            )
            .limit(1);

          const expectedAmountMinor =
            existingPayment?.amountPaidMinor ??
            (Number.isInteger(Number(body.expectedAmountMinor)) && Number(body.expectedAmountMinor) > 0
              ? Number(body.expectedAmountMinor)
              : 0);
          const expectedCurrency = existingPayment?.currency || requestedCurrency || 'KES';

          let matchStatus:
            | 'matched'
            | 'amount_mismatch'
            | 'currency_mismatch'
            | 'missing_in_provider'
            | 'missing_in_ledger'
            | 'error' = 'matched';
          let providerAmountMinor: number | null = null;
          let providerCurrency: string | null = null;
          let discrepancyNotes: string | null = null;

          if (!verification.ok || !verification.tx) {
            matchStatus = verification.httpStatus === 404 ? 'missing_in_provider' : 'error';
            discrepancyNotes = verification.errorMessage || 'Unable to retrieve transaction from Paystack.';
          } else {
            providerAmountMinor = Math.round(Number(verification.tx.amount || 0));
            providerCurrency = String(verification.tx.currency || '').toUpperCase();

            if (!existingPayment) {
              matchStatus = 'missing_in_ledger';
              discrepancyNotes = `Transaction exists in Paystack (status: ${verification.tx.status}) but not in client_payment_records.`;
            } else if (providerCurrency !== expectedCurrency) {
              matchStatus = 'currency_mismatch';
              discrepancyNotes = `Ledger currency ${expectedCurrency} does not match Paystack currency ${providerCurrency}.`;
            } else if (providerAmountMinor !== expectedAmountMinor) {
              matchStatus = 'amount_mismatch';
              discrepancyNotes = `Ledger amount ${expectedAmountMinor} minor units does not match Paystack ${providerAmountMinor} minor units.`;
            } else if (String(verification.tx.status || '').toLowerCase() !== 'success') {
              matchStatus = 'error';
              discrepancyNotes = `Paystack status is ${verification.tx.status}, expected success.`;
            }
          }

          const reconciliationRef = `REC-${providerReference}-${Date.now()}`.slice(0, 120);
          const [recRow] = await tx
            .insert(paymentReconciliation)
            .values({
              reconciliationRef,
              provider: 'paystack',
              paymentRecordId: existingPayment?.id || null,
              providerReference,
              expectedAmountMinor,
              providerAmountMinor,
              expectedCurrency,
              providerCurrency,
              matchStatus,
              discrepancyNotes,
              reconciledByUid: admin.caller.uid,
              reconciledAt: new Date(),
            })
            .returning();

          await tx.insert(financialAuditLogs).values({
            actorUid: admin.caller.uid,
            actorEmail: admin.caller.email,
            actorRole: admin.role,
            action: 'payment_reconciled',
            entityType: 'payment_reconciliation',
            entityId: recRow.id,
            firebaseUid: existingPayment?.firebaseUid || null,
            providerReference,
            summary: `Reconciled ${providerReference}: ${matchStatus}.`,
            metadata: {
              expectedAmountMinor,
              providerAmountMinor,
              expectedCurrency,
              providerCurrency,
            },
            createdAt: new Date(),
          });

          return recRow;
        });
      });

      res.json({ reconciliation: result });
    } catch (err) {
      sendSafeDbError(res, err, 'Unable to record reconciliation result.');
    }
  });
}

// Re-export for optional reuse in tests/scripts without duplicating pool lookup logic
export { getDb, isDatabaseConfigured };
