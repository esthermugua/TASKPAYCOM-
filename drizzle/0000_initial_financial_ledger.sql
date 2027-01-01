-- TASKPAY.COM — Initial Neon PostgreSQL Authoritative Financial Schema
-- Version: 0000_initial_financial_ledger
-- Linked to existing Firebase Authentication UIDs (`firebase_uid`).
-- Scope: Financial records only (NO worker wallets, withdrawals, or new account types).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Client payment records
CREATE TABLE IF NOT EXISTS client_payment_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid text NOT NULL,
  client_email text NOT NULL,
  purpose text NOT NULL,
  purpose_ref_id text,
  provider text NOT NULL DEFAULT 'paystack',
  provider_reference text NOT NULL,
  provider_transaction_id text,
  provider_channel text,
  amount_expected_minor integer NOT NULL,
  amount_paid_minor integer NOT NULL,
  currency text NOT NULL,
  status text NOT NULL DEFAULT 'initiated',
  provider_status text,
  verified_by_server boolean NOT NULL DEFAULT false,
  verified_at timestamptz,
  paid_at timestamptz,
  failure_reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_system text NOT NULL DEFAULT 'neon_live',
  source_firestore_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT client_payment_records_amounts_chk CHECK (amount_expected_minor > 0 AND amount_paid_minor >= 0),
  CONSTRAINT client_payment_records_currency_chk CHECK (currency IN ('KES', 'USD', 'NGN', 'GHS', 'ZAR')),
  CONSTRAINT client_payment_records_status_chk CHECK (status IN ('initiated', 'pending_verification', 'verified', 'failed', 'refunded', 'reversed'))
);

CREATE UNIQUE INDEX IF NOT EXISTS client_payment_records_provider_ref_uidx
  ON client_payment_records (provider, provider_reference);
CREATE INDEX IF NOT EXISTS client_payment_records_firebase_uid_idx
  ON client_payment_records (firebase_uid);
CREATE INDEX IF NOT EXISTS client_payment_records_status_created_idx
  ON client_payment_records (status, created_at);

-- 2. Account activation fee payments (monthly activation cycle, e.g. KES 96)
CREATE TABLE IF NOT EXISTS account_activation_fee_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid text NOT NULL,
  payment_record_id uuid NOT NULL REFERENCES client_payment_records(id) ON DELETE RESTRICT,
  provider_reference text NOT NULL,
  billing_period_key text NOT NULL,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  amount_expected_minor integer NOT NULL,
  amount_paid_minor integer NOT NULL,
  currency text NOT NULL,
  status text NOT NULL DEFAULT 'verified',
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT activation_fee_amounts_chk CHECK (amount_expected_minor > 0 AND amount_paid_minor >= 0),
  CONSTRAINT activation_fee_currency_chk CHECK (currency IN ('KES', 'USD', 'NGN', 'GHS', 'ZAR')),
  CONSTRAINT activation_fee_status_chk CHECK (status IN ('verified', 'failed', 'refunded', 'reversed'))
);

CREATE UNIQUE INDEX IF NOT EXISTS activation_fee_provider_ref_uidx
  ON account_activation_fee_payments (provider_reference);
CREATE UNIQUE INDEX IF NOT EXISTS activation_fee_uid_period_verified_uidx
  ON account_activation_fee_payments (firebase_uid, billing_period_key)
  WHERE status = 'verified';
CREATE INDEX IF NOT EXISTS activation_fee_firebase_uid_idx
  ON account_activation_fee_payments (firebase_uid);

-- 3. Payment provider events (Paystack webhooks & verification snapshots)
CREATE TABLE IF NOT EXISTS payment_provider_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL DEFAULT 'paystack',
  event_key text NOT NULL,
  event_type text NOT NULL,
  provider_reference text,
  signature_verified boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'webhook',
  processing_status text NOT NULL DEFAULT 'received',
  error_message text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  CONSTRAINT provider_events_status_chk CHECK (processing_status IN ('received', 'processed', 'ignored', 'failed'))
);

CREATE UNIQUE INDEX IF NOT EXISTS provider_events_event_key_uidx
  ON payment_provider_events (provider, event_key);
CREATE INDEX IF NOT EXISTS provider_events_reference_idx
  ON payment_provider_events (provider_reference);

-- 4. Financial transaction ledger (append-only, immutable entries)
CREATE TABLE IF NOT EXISTS financial_transaction_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL,
  firebase_uid text NOT NULL,
  payment_record_id uuid REFERENCES client_payment_records(id) ON DELETE RESTRICT,
  entry_type text NOT NULL,
  direction text NOT NULL,
  amount_minor integer NOT NULL,
  currency text NOT NULL,
  provider_reference text,
  reverses_entry_id uuid,
  description text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by_uid text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ledger_amount_positive_chk CHECK (amount_minor > 0),
  CONSTRAINT ledger_direction_chk CHECK (direction IN ('credit', 'debit')),
  CONSTRAINT ledger_currency_chk CHECK (currency IN ('KES', 'USD', 'NGN', 'GHS', 'ZAR'))
);

CREATE UNIQUE INDEX IF NOT EXISTS ledger_idempotency_key_uidx
  ON financial_transaction_ledger (idempotency_key);
CREATE INDEX IF NOT EXISTS ledger_firebase_uid_created_idx
  ON financial_transaction_ledger (firebase_uid, created_at);
CREATE INDEX IF NOT EXISTS ledger_payment_record_idx
  ON financial_transaction_ledger (payment_record_id);

-- 5. Invoices and receipts
CREATE TABLE IF NOT EXISTS invoices_and_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_type text NOT NULL,
  document_number text NOT NULL,
  firebase_uid text NOT NULL,
  recipient_email text NOT NULL,
  payment_record_id uuid REFERENCES client_payment_records(id) ON DELETE RESTRICT,
  ledger_entry_id uuid REFERENCES financial_transaction_ledger(id) ON DELETE RESTRICT,
  amount_minor integer NOT NULL,
  currency text NOT NULL,
  status text NOT NULL DEFAULT 'issued',
  line_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  integrity_hash text NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoices_receipts_amount_chk CHECK (amount_minor > 0),
  CONSTRAINT invoices_receipts_type_chk CHECK (document_type IN ('invoice', 'receipt')),
  CONSTRAINT invoices_receipts_status_chk CHECK (status IN ('draft', 'issued', 'paid', 'void', 'refunded'))
);

CREATE UNIQUE INDEX IF NOT EXISTS invoices_receipts_doc_number_uidx
  ON invoices_and_receipts (document_number);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_receipts_payment_type_uidx
  ON invoices_and_receipts (payment_record_id, document_type)
  WHERE payment_record_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS invoices_receipts_firebase_uid_idx
  ON invoices_and_receipts (firebase_uid);

-- 6. Payment reconciliation records
CREATE TABLE IF NOT EXISTS payment_reconciliation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reconciliation_ref text NOT NULL,
  provider text NOT NULL DEFAULT 'paystack',
  payment_record_id uuid REFERENCES client_payment_records(id) ON DELETE RESTRICT,
  provider_reference text NOT NULL,
  expected_amount_minor integer NOT NULL,
  provider_amount_minor integer,
  expected_currency text NOT NULL,
  provider_currency text,
  match_status text NOT NULL,
  discrepancy_notes text,
  reconciled_by_uid text NOT NULL,
  reconciled_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_reconciliation_status_chk CHECK (
    match_status IN ('matched', 'amount_mismatch', 'currency_mismatch', 'missing_in_provider', 'missing_in_ledger', 'error')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS payment_reconciliation_ref_uidx
  ON payment_reconciliation (reconciliation_ref);
CREATE INDEX IF NOT EXISTS payment_reconciliation_provider_ref_idx
  ON payment_reconciliation (provider_reference);

-- 7. Idempotency records
CREATE TABLE IF NOT EXISTS idempotency_records (
  idempotency_key text PRIMARY KEY,
  scope text NOT NULL,
  firebase_uid text,
  request_hash text NOT NULL,
  status text NOT NULL DEFAULT 'processing',
  response_code integer,
  response_body jsonb,
  locked_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  expires_at timestamptz NOT NULL,
  CONSTRAINT idempotency_records_status_chk CHECK (status IN ('processing', 'completed', 'failed'))
);

CREATE INDEX IF NOT EXISTS idempotency_records_scope_expires_idx
  ON idempotency_records (scope, expires_at);

-- 8. Financial audit logs (append-only, never stores secrets or card data)
CREATE TABLE IF NOT EXISTS financial_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_uid text NOT NULL,
  actor_email text NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  firebase_uid text,
  provider_reference text,
  summary text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS financial_audit_logs_created_idx
  ON financial_audit_logs (created_at);
CREATE INDEX IF NOT EXISTS financial_audit_logs_entity_idx
  ON financial_audit_logs (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS financial_audit_logs_firebase_uid_idx
  ON financial_audit_logs (firebase_uid);
