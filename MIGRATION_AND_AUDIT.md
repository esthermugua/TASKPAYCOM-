# TASKPAY.COM — Independent Firebase Migration, Audit & Production Readiness Report

**Status**: Codebase & infrastructure prepared — **awaiting creation of the brand-new independent Firebase project (`TASKPAY-PRODUCTION`) and external production credentials**.
No existing production data has been deleted, overwritten, or migrated. No fake project ID, fake user, or fake financial record has been created.

---

## 1. Completed Technical Audit (From Actual Codebase)

### Stack & Deployment
- **Frontend**: React 19 + TypeScript + Vite 8 + Tailwind CSS v4
- **Backend**: Express 4 (`server.ts`, `server-gmail.ts`, `server-video.ts`, `server-compliance.ts`, `server-membership-referral.ts`, plus newly added `server-firebase-config.ts`)
- **Vercel Adapter**: Added `api/index.ts` and `vercel.json` so Express serves `/api/*` serverless routes while `dist/` serves the SPA with security headers.
- **Database SDK**: Firebase Web SDK v13 (`firebase/auth`, `firebase/firestore`, `firebase/storage`).
  - Note: `firebase-admin` is **not** installed and was intentionally not added prematurely. Token verification uses Google's public RS256 x509 certificates (`verifyFirebaseBearerToken`) with zero IAM needed; Firestore RBAC checks execute with the caller's verified ID token under `firestore.rules`.

### Critical Findings Found & Repaired in This Turn
1. **Hardcoded legacy project IDs & database IDs removed from runtime code**:
   - `src/config/firebaseEnv.ts` (new): Reads `VITE_FIREBASE_*` environment variables when provided, overriding `firebase-applet-config.json` completely so production connects exclusively to `TASKPAY-PRODUCTION`.
   - `src/lib/firebase.ts` & `src/lib/gmailVault.ts`: Switched to `ACTIVE_FIREBASE_CONFIG` / `ACTIVE_FIRESTORE_DATABASE_ID` (defaults to `(default)` when switching to a new standard Firebase project).
   - `server-firebase-config.ts` (new): Centralized server-side `FIREBASE_PROJECT_ID`, `FIREBASE_DATABASE_ID`, `SUPER_ADMIN_EMAILS`, RS256 ID token verifier, and fail-closed admin RBAC lookup.
   - `server-compliance.ts`, `server-video.ts`, `server-membership-referral.ts`, `server-gmail.ts`: Removed hardcoded `'gen-lang-client-0564635569'` and `'tderiv35@gmail.com'` constants.
   - `storage.rules`: Replaced hardcoded `ai-studio-f03a7982-b34e-40c7-a680-a885f8aaf01d` with `(default)` and added private rules for `/profilePhotos`, `/clientDocuments`, and `/taskAttachments`.
   - `src/contexts/AuthContext.tsx` & `src/components/onboarding/OnboardingFlow.tsx`: Removed hardcoded legacy database ID from user-facing error messages.
   - `src/config/brand.ts`: Reads `VITE_SUPER_ADMIN_EMAIL` instead of hardcoding `tderiv35@gmail.com`.
   - `src/lib/compliance.ts`: Removed hardcoded `tderiv35@gmail.com` fallback recipient.
2. **Unauthenticated payment & admin ledger APIs secured**:
   - `server.ts`: Now requires verified Firebase ID token (`Authorization: Bearer <token>`) with `email_verified: true` on `/api/paystack/initialize`, `/api/paystack/verify/:reference`, `/api/section-payments/initialize`, `/api/section-payments/verify`, `/api/academic-payments/initialize`, and `/api/academic-payments/verify`.
   - `server.ts`: Now requires **Admin / Super Admin RBAC** on `/api/paystack/transactions`, `/api/paystack/transfers`, and `/api/paystack/refunds`.
   - `server-membership-referral.ts`: Now requires **Admin / Super Admin RBAC** on `/api/referrals/sign-reward` and validates positive reward bounds (preventing self-referrals or unauthorized reward signing).
   - Added `src/lib/apiAuth.ts` (`authedFetch`) and updated all 6 frontend payment callers (`DepositsView.tsx`, `ClientSectionGate.tsx`, `MyAcademicRequestsView.tsx`, `AcademicMarketplacePage.tsx`, `SectionAccessControl.tsx`, `FinanceControlCentre.tsx`).
   - Added origin-scoped CORS middleware (`APP_URL`, `ALLOWED_ORIGIN`, `VERCEL_URL`, `VERCEL_PROJECT_PRODUCTION_URL`) — no wildcard `*` on authenticated routes.
   - Added read-only `GET /api/health/firebase` readiness endpoint (reports configuration source, project ID, DB ID, Paystack mode, email provider — never exposes secrets).

### Known Architectural Limits Remaining (Honest Status)
- **Webhook Idempotency on Serverless**: `server-membership-referral.ts` tracks processed webhook references in an in-memory `Map`. On Vercel serverless instances, configure persistent idempotency in Firestore (`payment_webhook_events`) via Cloud Functions or Admin SDK once `TASKPAY-PRODUCTION` is created and billing/IAM is enabled.
- **Hardcoded Admin Email in `firestore.rules`**: Lines 46 and 636 of `firestore.rules` still contain `'tderiv35@gmail.com'` as the legacy owner check. **Before deploying `firestore.rules` to `TASKPAY-PRODUCTION`, replace or remove that email with your exact verified production Super Admin email** (and provision the matching `/admins/{uid}` document).
- **M-PESA Collections & Transfers**: Not yet live-verified. Paystack Kenya live account activation, M-PESA paybill/channel approval, and Transfer API permissions must be verified in the Paystack Dashboard before enabling live M-PESA payouts.

---

## 2. Collection Reconciliation (Existing Codebase vs. Proposed Architecture)

To avoid duplicate collections, reuse existing compatible collections in the codebase:

| Domain | Existing Active Collection(s) | Notes |
|---|---|---|
| Identity & Accounts | `users`, `users/{uid}/private`, `admins`, `roleInvites`, `authLogs`, `usernames`, `clientNotes` | Preserved — UID-keyed, PII isolated in `/private`. |
| Monthly Activation (KES 96) | `membershipSettings`, `clientMemberships`, `membershipPayments`, `membershipRenewals`, `membershipExemptions`, `membershipAuditLogs` | Preserved — calendar-month UTC billing rule (`addCalendarMonthUtc`). |
| Referral Programme ($1) | `referralProgrammeSettings`, `referralCodes`, `clientReferrals`, `referralQualificationRecords`, `referralRewards`, `referralAuditLogs` | Preserved — self-referral & duplicate-reward guards enforced. |
| Finance & Ledger | `walletTransactions`, `withdrawals`, `payments`, `deposits`, `sectionAccessPayments` | Preserved — immutable ledger entries. Add `payment_webhook_events` when moving idempotency to Firestore/Cloud Functions. |
| Workplace & Marketplace | `videoTasks`, `videoCompletions`, `videoViewingSessions`, `videoAttendanceRecords`, `videoVerificationQuestions`, `videoVerificationResponses`, `videoSessionEvents`, `videoCompletionRecords`, `videoIntegrityAlerts`, `academicCategories`, `academicServices`, `academicRequests`, `partnerPlatforms`, `studentProfiles`, `assignments`, `assignmentSubmissions` | Preserved — linked to authenticated client UID. |
| Communication & Support | `notifications`, `clientNotifications`, `tickets`, `reviews`, `complaints`, `conversations`, `mailboxes`, `emailTemplates`, `emailRoutingRules`, `emailConversations`, `emailAuditLogs`, `emailQueue` | Preserved — multi-mailbox proxy keeps OAuth tokens strictly in memory. |
| Governance & Compliance | `platformMeta`, `sectionAccessConfigs`, `clientSectionAccess`, `legalPolicies`, `policyAcceptances`, `policyRules`, `screeningConfiguration`, `managedPolicies`, `policyChecks`, `complianceAlerts`, `fraudCases`, `clientRestrictions`, `appeals`, `appealDecisions`, `complianceNotes`, `complianceDecisions`, `complianceAuditLogs`, `notificationDeliveryLogs`, `auditLogs` | Preserved — immutable audit trails. |

---

## 3. Infrastructure & Automation Files Added
- `firebase.json` — Firestore rules, indexes, Storage rules, and local Emulator Suite (`auth:9099`, `firestore:8080`, `storage:9199`, `ui:4000`).
- `firestore.indexes.json` — 12 composite indexes derived from actual `where()` + `orderBy()` queries in `src/`.
- `storage.rules` — Hardened rules for `(default)` database, private `/profilePhotos`, `/clientDocuments`, `/taskAttachments`, `/academicRequests`, and public-read/admin-write `/partnerLogos`.
- `api/index.ts` & `vercel.json` — Vercel serverless Express routing and security headers.
- `.env.example` — Complete placeholder-only env template for Local, Staging, and Production.
- `scripts/firebase-inventory.mjs` — Read-only source database inventory & financial totals report.
- `scripts/firebase-backup.mjs` — Timestamped JSON backup export with SHA-256 integrity manifest.
- `scripts/firebase-migrate.mjs` — Dry-run-by-default, idempotent, UID-preserving migration with mapping manifest.

---

## 4. Exact Administrator Actions Required to Provision `TASKPAY-PRODUCTION`

1. **Create the new independent Firebase project**:
   - In [Firebase Console](https://console.firebase.google.com/), create a new project named **`TASKPAY-PRODUCTION`**.
   - Record the **actual generated Firebase Project ID** (do not invent or reuse `gen-lang-client-0564635569`).
   - Register a Web App named **`TASKPAY-WEB`** and copy the real config values (`apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`, `measurementId`).
2. **Enable required Firebase services**:
   - **Authentication**: Enable Email/Password and Google Sign-In; add your Vercel staging & production domains (`taskpay.com`, `www.taskpay.com`) to Authorized Domains.
   - **Cloud Firestore**: Create database `(default)` in your chosen region (e.g., `europe-west3` or `africa-south1`).
   - **Firebase Storage**: Enable default bucket (dedicated exclusively to `TASKPAY-PRODUCTION`).
   - **App Check**: Register web app with reCAPTCHA Enterprise / v3 and paste site key into `VITE_FIREBASE_RECAPTCHA_SITE_KEY`.
   - **Cloud Functions & Scheduled Backups** (requires Blaze plan): Enable for persistent Paystack webhook processing and scheduled Firestore exports.
3. **Update Super Admin email before deploying rules**:
   - Update lines 46 and 636 in `firestore.rules` to your exact verified production Super Admin email (or remove the hardcoded email entirely and seed `/admins/{yourUid}` via Firebase Console after first sign-in).
   - Set `SUPER_ADMIN_EMAILS` and `VITE_SUPER_ADMIN_EMAIL` in Vercel to match.
4. **Deploy rules & indexes to `TASKPAY-PRODUCTION`**:
   ```bash
   firebase login
   firebase use <NEW_TASKPAY_PRODUCTION_PROJECT_ID>
   firebase deploy --only firestore:rules,firestore:indexes,storage:rules
   ```
5. **Run read-only inventory, backup, and dry-run migration before cutover**:
   ```bash
   # 1. Inventory old DB (read-only)
   SOURCE_FIREBASE_PROJECT_ID=<OLD_ID> SOURCE_FIREBASE_DATABASE_ID=<OLD_DB> \
     FIREBASE_CLI_ACCESS_TOKEN="$(gcloud auth print-access-token)" \
     node scripts/firebase-inventory.mjs

   # 2. Backup old DB with SHA-256 manifest
   SOURCE_FIREBASE_PROJECT_ID=<OLD_ID> SOURCE_FIREBASE_DATABASE_ID=<OLD_DB> \
     FIREBASE_CLI_ACCESS_TOKEN="$(gcloud auth print-access-token)" \
     node scripts/firebase-backup.mjs

   # 3. Export Firebase Auth users securely via Firebase CLI (preserves UIDs)
   firebase auth:export auth-users-backup.json --project <OLD_ID> --format=json
   # Review & import into new project ONLY after approval:
   # firebase auth:import auth-users-backup.json --project <NEW_ID>

   # 4. Dry-run Firestore migration (writes NOTHING)
   SOURCE_FIREBASE_PROJECT_ID=<OLD_ID> SOURCE_FIREBASE_DATABASE_ID=<OLD_DB> \
     TARGET_FIREBASE_PROJECT_ID=<NEW_ID> TARGET_FIREBASE_DATABASE_ID="(default)" \
     FIREBASE_CLI_ACCESS_TOKEN="$(gcloud auth print-access-token)" \
     node scripts/firebase-migrate.mjs

   # 5. Execute migration after verifying counts & backup (idempotent)
   ... node scripts/firebase-migrate.mjs --execute
   ```
6. **Configure Vercel Environment Variables** (Preview/Staging first, then Production):
   - Add all variables listed in `.env.example` using the actual `TASKPAY-PRODUCTION` values, `PAYSTACK_SECRET_KEY`, `VITE_PAYSTACK_PUBLIC_KEY`, `MEMBERSHIP_RECEIPT_SECRET`, `VIDEO_SESSION_SECRET`, and email provider credentials.
   - Verify `GET /api/health/firebase` returns `"configSource": "env"` and your new `projectId`.
   - Point Paystack Webhook URL to `https://taskpay.com/api/paystack/webhook`.
7. **Cutover & Rollback Safety**:
   - Keep the old Firebase project intact and read-only until all client logins, KES 96 activation payments, referral rewards, financial totals, and storage downloads are reconciled on `TASKPAY-PRODUCTION`.
