# TASKPAY.COM — Neon PostgreSQL Migration Assessment

> **Status: Assessment Only — No historical Firestore data has been migrated.**
> All existing Firebase Authentication users and Firestore collections remain intact and untouched. Migration of historical records requires explicit written approval before any backfill script is executed.

---

## 1. Firebase Project Confirmation (Action Required)

Currently configured in `/firebase-applet-config.json` and reported by `GET /api/health/firebase`:

| Setting | Current Active Value | Source |
| :--- | :--- | :--- |
| Firebase Project ID | `gen-lang-client-0564635569` | `/firebase-applet-config.json` |
| Firestore Database ID | `ai-studio-f03a7982-b34e-40c7-a680-a885f8aaf01d` | `/firebase-applet-config.json` |
| Config Source | `applet-config` (overridable via `FIREBASE_PROJECT_ID` / `FIREBASE_DATABASE_ID`) | `server-firebase-config.ts` |

> **Important Note:** `/MIGRATION_AND_AUDIT.md` references a planned separate production Firebase project (`TASKPAY-PRODUCTION`). **No Firebase project switch has been performed.** Please explicitly confirm whether `gen-lang-client-0564635569` is your intended production Firebase project before migrating any historical records or deploying production billing rules.

---

## 2. Database Provider & Connection Architecture

- **Provider:** Neon PostgreSQL (`DATABASE_URL` server-side only)
- **Driver / ORM:** `pg` (`pg.Pool`) + `drizzle-orm/node-postgres` + `drizzle-kit`
- **Current Provisioning Status:** **Not provisioned / Not connected** (`DATABASE_URL` is not yet set in this environment)
- **Connection Behavior:** Lazy initialization in `/src/db/index.ts` (never connects at import or server boot; TLS enforced with `rejectUnauthorized: true` for non-local hosts; pool capped at `max: 3` on Vercel serverless and `max: 10` locally)
- **Health Check Endpoint:** `GET /api/health/database` (returns connection status, latency, and required table presence without ever exposing credentials or hostnames)

---

## 3. Target PostgreSQL Schema (`drizzle/0000_initial_financial_ledger.sql`)

The schema defines **8 financial tables** (no worker wallets, withdrawals, or new account types):

1. `client_payment_records` — Authoritative record of server-verified client payments (`provider`, `provider_reference` unique index; integer minor units).
2. `account_activation_fee_payments` — Monthly account activation fee records (`provider_reference` unique; partial unique index on `(firebase_uid, billing_period_key)` where `status = 'verified'`).
3. `payment_provider_events` — Deduplicated Paystack webhook & verification event log (`(provider, event_key)` unique).
4. `financial_transaction_ledger` — Append-only double-entry-ready credit/debit ledger (`idempotency_key` unique, `amount_minor > 0`, references `client_payment_records` with `ON DELETE RESTRICT`).
5. `invoices_and_receipts` — Immutable invoice and receipt documents (`document_number` unique, partial unique index on `(payment_record_id, document_type)`, SHA-256 `integrity_hash`).
6. `payment_reconciliation` — Admin reconciliation comparisons between ledger records and Paystack API verification responses.
7. `idempotency_records` — Transactional lock table preventing duplicate payment processing, webhook replays, and double credits.
8. `financial_audit_logs` — Append-only audit log capturing actor UID/role, action, entity ID, provider reference, and summary.

---

## 4. Historical Firestore Financial Collections & Proposed Mapping

> **Live Record Counts:** Live Firestore collection counts are **not** included here because no Firebase Admin service account key is configured in the preview runtime. Before approving a backfill, run `scripts/firebase-inventory.mjs` with authorized credentials to record exact document counts per collection.

| Existing Firestore Collection | In Neon SQL Scope? | Proposed Target SQL Table(s) | Key Field Mapping & Transformations | Caveats / Manual Review Items |
| :--- | :--- | :--- | :--- | :--- |
| `membershipPayments` | **Yes** | `client_payment_records` (`purpose = 'monthly_activation'`), `account_activation_fee_payments`, `financial_transaction_ledger`, `invoices_and_receipts` | `userId` → `firebase_uid`; `email` → `client_email`; `reference` → `provider_reference`; `amount` × 100 → `amount_paid_minor` (integer); `currency` → uppercase allowlist (`KES`/`USD`/`NGN`/`GHS`/`ZAR`); `paidAt` → `paid_at` (timestamptz); `billingPeriod` / UTC month → `billing_period_key` (`YYYY-MM`); doc ID → `source_firestore_id`; `source_system = 'firestore_backfill'` | Verify any legacy rows missing `reference` or marked paid manually without Paystack verification (`verified_by_server = false`). Check duplicate `(firebase_uid, billing_period_key)` records before loading into `account_activation_fee_payments`. |
| `sectionAccessPayments` | **Yes** | `client_payment_records` (`purpose = 'section_access'`), `financial_transaction_ledger`, `invoices_and_receipts` | `userId` → `firebase_uid`; `sectionId` → `purpose_ref_id`; `reference` → `provider_reference`; `amount` × 100 → `amount_paid_minor`; `currency` → `currency`; `status` → mapped to SQL status enum; doc ID → `source_firestore_id` | Manual-reference submissions should keep `provider = 'manual_reference'` and `verified_by_server = false` until reconciled. |
| `payments` | **Yes** | `client_payment_records`, `financial_transaction_ledger` | `userId` → `firebase_uid`; `reference` → `provider_reference`; `amount` × 100 → `amount_paid_minor`; `currency` → `currency`; `type` → `purpose`; doc ID → `source_firestore_id` | Audit legacy `status` values (only verified/completed records should generate `credit` ledger entries). |
| `deposits` | **Yes** | `client_payment_records` (`purpose = 'deposit'`), `financial_transaction_ledger` | `userId` → `firebase_uid`; `reference` → `provider_reference`; `amount` × 100 → `amount_paid_minor`; `currency` → `currency`; doc ID → `source_firestore_id` | Deduplicate against `payments` by `provider_reference` before backfill to avoid double-counting. |
| `academicRequests` (payment fields only) | **Yes (payment fields only)** | `client_payment_records` (`purpose = 'academic_service'`), `financial_transaction_ledger`, `invoices_and_receipts` | `clientId` / `userId` → `firebase_uid`; request ID → `purpose_ref_id`; `paymentReference` → `provider_reference`; `feeAmount` / `amountPaid` × 100 → minor units | Only paid/verified requests belong in SQL ledger; workflow/brief fields stay in Firestore. |
| `referralRewards` | **Excluded for now** | *Stays in Firestore pending approval* | Not a client payment into Paystack; kept in Firestore to avoid mixing promotional rewards with authoritative client cash receipts. | Confirm separately if you later want referral payouts/credits tracked in SQL. |
| `walletTransactions` | **Excluded (out of scope)** | *None — stays in Firestore* | Explicitly excluded per scope rule: **no worker wallets, withdrawals, or new account types** are introduced into PostgreSQL. | Leave intact in Firestore. |
| `withdrawals` | **Excluded (out of scope)** | *None — stays in Firestore* | Explicitly excluded per scope rule: **no worker wallets, withdrawals, or new account types** are introduced into PostgreSQL. | Leave intact in Firestore. |

---

## 5. How to Provision Neon, Run Migrations, and Verify

1. **Create a Neon PostgreSQL Project**
   - In Neon Console, create a project and database (choose a region close to your Vercel deployment region).
   - Copy the PostgreSQL connection string (`postgresql://...` with `sslmode=require`). Use the **pooled** connection string for Vercel serverless runtime and either the direct or pooled string for running migrations.
2. **Configure Environment Variables (Server-Side Only)**
   - **Local development:** Add `DATABASE_URL=<your-neon-connection-string>` to your local `.env` file (never commit `.env`).
   - **Vercel production:** Add `DATABASE_URL` in **Project Settings → Environment Variables** (Server/Production & Preview scopes). **Never** prefix it with `VITE_`.
   - Ensure `PAYSTACK_SECRET_KEY` is also configured in Vercel so backend payment verification and webhook HMAC validation run.
3. **Run the Database Migration**
   ```bash
   npm run db:migrate
   ```
   - Creates `schema_migrations` tracking table.
   - Applies `drizzle/0000_initial_financial_ledger.sql` inside a PostgreSQL transaction (`BEGIN` / `COMMIT`) and records its SHA-256 checksum.
   - Safe to re-run (idempotent; rejects modified already-applied migration files).
4. **Verify Connection and Tables**
   ```bash
   npm run db:verify
   ```
   - Runs `SELECT 1`, verifies all 8 required tables exist, prints row counts and applied migrations without exposing `DATABASE_URL`.
5. **Verify Live Endpoint**
   - Call `GET /api/health/database` on local dev or Vercel deployment and confirm:
     - `configured: true`
     - `connected: true`
     - `schemaReady: true`
     - `missingTables: []`
6. **Configure Paystack Webhook**
   - Point Paystack webhook URL to `https://<your-vercel-domain>/api/paystack/webhook`.
   - Incoming webhooks verify HMAC-SHA512 (`x-paystack-signature`) on the raw request body before recording events and verified payments atomically in Neon PostgreSQL.

---

## 6. Historical Data Migration Approval Checklist

Before running any backfill from Firestore to Neon PostgreSQL, please confirm:

- [ ] Confirm active Firebase project (`gen-lang-client-0564635569` / `ai-studio-f03a7982-b34e-40c7-a680-a885f8aaf01d`) vs. `TASKPAY-PRODUCTION`.
- [ ] Provision Neon database and set `DATABASE_URL` (local + Vercel).
- [ ] Run `npm run db:migrate` and `npm run db:verify` and confirm all 8 tables pass.
- [ ] Review live Firestore record counts from `scripts/firebase-inventory.mjs`.
- [ ] Confirm cutover date after which Neon PostgreSQL becomes the authoritative ledger for new transactions.
- [ ] Approve which historical collections (`membershipPayments`, `sectionAccessPayments`, `payments`, `deposits`, `academicRequests` payments) should be backfilled with `source_system = 'firestore_backfill'`.
