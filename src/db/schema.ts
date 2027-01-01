import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * TASKPAY.COM — Neon PostgreSQL Authoritative Financial Schema
 *
 * Scope discipline:
 * - Linked directly to existing Firebase Authentication UIDs (`firebase_uid`).
 * - Stores financial records ONLY — NO worker wallets, withdrawals, or new account types.
 * - All monetary amounts are stored as integer minor units (e.g., kobo/cents: 9600 = KES 96.00)
 *   to prevent floating-point rounding discrepancies.
 * - Immutable ledger (`financial_transaction_ledger`) and audit trail (`financial_audit_logs`)
 *   rows are append-only; reversals are recorded as compensating entries referencing the original.
 */

export const clientPaymentRecords = pgTable(
  'client_payment_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    firebaseUid: text('firebase_uid').notNull(),
    clientEmail: text('client_email').notNull(),
    purpose: text('purpose').notNull(), // 'monthly_activation' | 'section_access' | 'academic_service' | 'subscription' | 'deposit'
    purposeRefId: text('purpose_ref_id'),
    provider: text('provider').notNull().default('paystack'), // 'paystack' | 'manual_reference'
    providerReference: text('provider_reference').notNull(),
    providerTransactionId: text('provider_transaction_id'),
    providerChannel: text('provider_channel'),
    amountExpectedMinor: integer('amount_expected_minor').notNull(),
    amountPaidMinor: integer('amount_paid_minor').notNull(),
    currency: text('currency').notNull(), // 'KES' | 'USD' | 'NGN' | 'GHS' | 'ZAR'
    status: text('status').notNull().default('initiated'), // 'initiated' | 'pending_verification' | 'verified' | 'failed' | 'refunded' | 'reversed'
    providerStatus: text('provider_status'),
    verifiedByServer: boolean('verified_by_server').notNull().default(false),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    failureReason: text('failure_reason'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    sourceSystem: text('source_system').notNull().default('neon_live'), // 'neon_live' | 'firestore_backfill'
    sourceFirestoreId: text('source_firestore_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('client_payment_records_provider_ref_uidx').on(table.provider, table.providerReference),
    index('client_payment_records_firebase_uid_idx').on(table.firebaseUid),
    index('client_payment_records_status_created_idx').on(table.status, table.createdAt),
    check(
      'client_payment_records_amounts_chk',
      sql`${table.amountExpectedMinor} > 0 AND ${table.amountPaidMinor} >= 0`,
    ),
    check(
      'client_payment_records_currency_chk',
      sql`${table.currency} IN ('KES', 'USD', 'NGN', 'GHS', 'ZAR')`,
    ),
    check(
      'client_payment_records_status_chk',
      sql`${table.status} IN ('initiated', 'pending_verification', 'verified', 'failed', 'refunded', 'reversed')`,
    ),
  ],
);

export const accountActivationFeePayments = pgTable(
  'account_activation_fee_payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    firebaseUid: text('firebase_uid').notNull(),
    paymentRecordId: uuid('payment_record_id')
      .notNull()
      .references(() => clientPaymentRecords.id, { onDelete: 'restrict' }),
    providerReference: text('provider_reference').notNull(),
    billingPeriodKey: text('billing_period_key').notNull(), // YYYY-MM (UTC)
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    amountExpectedMinor: integer('amount_expected_minor').notNull(),
    amountPaidMinor: integer('amount_paid_minor').notNull(),
    currency: text('currency').notNull(),
    status: text('status').notNull().default('verified'), // 'verified' | 'failed' | 'refunded' | 'reversed'
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('activation_fee_provider_ref_uidx').on(table.providerReference),
    uniqueIndex('activation_fee_uid_period_verified_uidx')
      .on(table.firebaseUid, table.billingPeriodKey)
      .where(sql`${table.status} = 'verified'`),
    index('activation_fee_firebase_uid_idx').on(table.firebaseUid),
    check(
      'activation_fee_amounts_chk',
      sql`${table.amountExpectedMinor} > 0 AND ${table.amountPaidMinor} >= 0`,
    ),
    check(
      'activation_fee_currency_chk',
      sql`${table.currency} IN ('KES', 'USD', 'NGN', 'GHS', 'ZAR')`,
    ),
    check(
      'activation_fee_status_chk',
      sql`${table.status} IN ('verified', 'failed', 'refunded', 'reversed')`,
    ),
  ],
);

export const paymentProviderEvents = pgTable(
  'payment_provider_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    provider: text('provider').notNull().default('paystack'),
    eventKey: text('event_key').notNull(), // deterministic deduplication key (eventId or eventType:reference:status)
    eventType: text('event_type').notNull(),
    providerReference: text('provider_reference'),
    signatureVerified: boolean('signature_verified').notNull().default(false),
    source: text('source').notNull().default('webhook'), // 'webhook' | 'server_verify' | 'reconciliation'
    processingStatus: text('processing_status').notNull().default('received'), // 'received' | 'processed' | 'ignored' | 'failed'
    errorMessage: text('error_message'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('provider_events_event_key_uidx').on(table.provider, table.eventKey),
    index('provider_events_reference_idx').on(table.providerReference),
    check(
      'provider_events_status_chk',
      sql`${table.processingStatus} IN ('received', 'processed', 'ignored', 'failed')`,
    ),
  ],
);

export const financialTransactionLedger = pgTable(
  'financial_transaction_ledger',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    idempotencyKey: text('idempotency_key').notNull(),
    firebaseUid: text('firebase_uid').notNull(),
    paymentRecordId: uuid('payment_record_id').references(() => clientPaymentRecords.id, {
      onDelete: 'restrict',
    }),
    entryType: text('entry_type').notNull(), // 'activation_fee' | 'section_access_payment' | 'academic_service_payment' | 'subscription_payment' | 'deposit_payment' | 'refund' | 'reversal' | 'adjustment'
    direction: text('direction').notNull(), // 'credit' | 'debit'
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    providerReference: text('provider_reference'),
    reversesEntryId: uuid('reverses_entry_id'),
    description: text('description').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdByUid: text('created_by_uid').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('ledger_idempotency_key_uidx').on(table.idempotencyKey),
    index('ledger_firebase_uid_created_idx').on(table.firebaseUid, table.createdAt),
    index('ledger_payment_record_idx').on(table.paymentRecordId),
    check('ledger_amount_positive_chk', sql`${table.amountMinor} > 0`),
    check('ledger_direction_chk', sql`${table.direction} IN ('credit', 'debit')`),
    check(
      'ledger_currency_chk',
      sql`${table.currency} IN ('KES', 'USD', 'NGN', 'GHS', 'ZAR')`,
    ),
  ],
);

export const invoicesAndReceipts = pgTable(
  'invoices_and_receipts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentType: text('document_type').notNull(), // 'invoice' | 'receipt'
    documentNumber: text('document_number').notNull(),
    firebaseUid: text('firebase_uid').notNull(),
    recipientEmail: text('recipient_email').notNull(),
    paymentRecordId: uuid('payment_record_id').references(() => clientPaymentRecords.id, {
      onDelete: 'restrict',
    }),
    ledgerEntryId: uuid('ledger_entry_id').references(() => financialTransactionLedger.id, {
      onDelete: 'restrict',
    }),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    status: text('status').notNull().default('issued'), // 'draft' | 'issued' | 'paid' | 'void' | 'refunded'
    lineItems: jsonb('line_items')
      .$type<Array<{ description: string; quantity: number; unitAmountMinor: number; totalMinor: number }>>()
      .notNull()
      .default([]),
    integrityHash: text('integrity_hash').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('invoices_receipts_doc_number_uidx').on(table.documentNumber),
    uniqueIndex('invoices_receipts_payment_type_uidx')
      .on(table.paymentRecordId, table.documentType)
      .where(sql`${table.paymentRecordId} IS NOT NULL`),
    index('invoices_receipts_firebase_uid_idx').on(table.firebaseUid),
    check('invoices_receipts_amount_chk', sql`${table.amountMinor} > 0`),
    check('invoices_receipts_type_chk', sql`${table.documentType} IN ('invoice', 'receipt')`),
    check(
      'invoices_receipts_status_chk',
      sql`${table.status} IN ('draft', 'issued', 'paid', 'void', 'refunded')`,
    ),
  ],
);

export const paymentReconciliation = pgTable(
  'payment_reconciliation',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    reconciliationRef: text('reconciliation_ref').notNull(),
    provider: text('provider').notNull().default('paystack'),
    paymentRecordId: uuid('payment_record_id').references(() => clientPaymentRecords.id, {
      onDelete: 'restrict',
    }),
    providerReference: text('provider_reference').notNull(),
    expectedAmountMinor: integer('expected_amount_minor').notNull(),
    providerAmountMinor: integer('provider_amount_minor'),
    expectedCurrency: text('expected_currency').notNull(),
    providerCurrency: text('provider_currency'),
    matchStatus: text('match_status').notNull(), // 'matched' | 'amount_mismatch' | 'currency_mismatch' | 'missing_in_provider' | 'missing_in_ledger' | 'error'
    discrepancyNotes: text('discrepancy_notes'),
    reconciledByUid: text('reconciled_by_uid').notNull(),
    reconciledAt: timestamp('reconciled_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('payment_reconciliation_ref_uidx').on(table.reconciliationRef),
    index('payment_reconciliation_provider_ref_idx').on(table.providerReference),
    check(
      'payment_reconciliation_status_chk',
      sql`${table.matchStatus} IN ('matched', 'amount_mismatch', 'currency_mismatch', 'missing_in_provider', 'missing_in_ledger', 'error')`,
    ),
  ],
);

export const idempotencyRecords = pgTable(
  'idempotency_records',
  {
    idempotencyKey: text('idempotency_key').primaryKey(),
    scope: text('scope').notNull(), // 'payment_verify' | 'paystack_webhook' | 'activation_record' | 'reconciliation'
    firebaseUid: text('firebase_uid'),
    requestHash: text('request_hash').notNull(),
    status: text('status').notNull().default('processing'), // 'processing' | 'completed' | 'failed'
    responseCode: integer('response_code'),
    responseBody: jsonb('response_body').$type<Record<string, unknown>>(),
    lockedAt: timestamp('locked_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('idempotency_records_scope_expires_idx').on(table.scope, table.expiresAt),
    check(
      'idempotency_records_status_chk',
      sql`${table.status} IN ('processing', 'completed', 'failed')`,
    ),
  ],
);

export const financialAuditLogs = pgTable(
  'financial_audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorUid: text('actor_uid').notNull(),
    actorEmail: text('actor_email').notNull(),
    actorRole: text('actor_role').notNull(), // 'client' | 'staff' | 'admin' | 'super_admin' | 'webhook' | 'system'
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    firebaseUid: text('firebase_uid'),
    providerReference: text('provider_reference'),
    summary: text('summary').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('financial_audit_logs_created_idx').on(table.createdAt),
    index('financial_audit_logs_entity_idx').on(table.entityType, table.entityId),
    index('financial_audit_logs_firebase_uid_idx').on(table.firebaseUid),
  ],
);

export const REQUIRED_FINANCIAL_TABLES = [
  'client_payment_records',
  'account_activation_fee_payments',
  'payment_provider_events',
  'financial_transaction_ledger',
  'invoices_and_receipts',
  'payment_reconciliation',
  'idempotency_records',
  'financial_audit_logs',
] as const;
