#!/usr/bin/env node
/**
 * Read-only inventory tool for an existing Firestore database.
 * NEVER modifies, writes, or deletes any document in the source project.
 *
 * Usage:
 *   SOURCE_FIREBASE_PROJECT_ID=<old-id> \
 *   SOURCE_FIREBASE_DATABASE_ID=<old-db-or-(default)> \
 *   FIREBASE_CLI_ACCESS_TOKEN="$(gcloud auth print-access-token)" \
 *   node scripts/firebase-inventory.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

const PROJECT_ID = process.env.SOURCE_FIREBASE_PROJECT_ID || '';
const DATABASE_ID = process.env.SOURCE_FIREBASE_DATABASE_ID || '(default)';
const ACCESS_TOKEN = process.env.FIREBASE_CLI_ACCESS_TOKEN || '';

const KNOWN_COLLECTIONS = [
  'users',
  'roleInvites',
  'authLogs',
  'admins',
  'videoTasks',
  'videoCompletions',
  'walletTransactions',
  'withdrawals',
  'payments',
  'deposits',
  'reviews',
  'tickets',
  'auditLogs',
  'platformMeta',
  'notifications',
  'usernames',
  'mailboxes',
  'emailTemplates',
  'emailRoutingRules',
  'emailConversations',
  'emailAuditLogs',
  'clientNotes',
  'legalPolicies',
  'policyAcceptances',
  'sectionAccessConfigs',
  'clientSectionAccess',
  'sectionAccessPayments',
  'academicCategories',
  'academicServices',
  'academicRequests',
  'partnerPlatforms',
  'studentProfiles',
  'videoViewingSessions',
  'videoAttendanceRecords',
  'videoVerificationQuestions',
  'videoVerificationResponses',
  'videoSessionEvents',
  'videoCompletionRecords',
  'videoIntegrityAlerts',
  'policyRules',
  'screeningConfiguration',
  'managedPolicies',
  'policyChecks',
  'complianceAlerts',
  'fraudCases',
  'clientRestrictions',
  'clientNotifications',
  'appeals',
  'appealDecisions',
  'complianceNotes',
  'complianceDecisions',
  'complianceAuditLogs',
  'notificationDeliveryLogs',
  'membershipSettings',
  'clientMemberships',
  'membershipPayments',
  'membershipRenewals',
  'membershipExemptions',
  'membershipAuditLogs',
  'referralProgrammeSettings',
  'referralCodes',
  'clientReferrals',
  'referralQualificationRecords',
  'referralRewards',
  'referralAuditLogs',
  'assignments',
  'assignmentSubmissions',
  'conversations',
  'complaints',
  'emailQueue',
  'referrals',
  'videoAssessments',
  'videoAssessmentReviews',
];

function extractNumeric(field) {
  if (!field) return 0;
  if (field.doubleValue !== undefined) return Number(field.doubleValue) || 0;
  if (field.integerValue !== undefined) return Number(field.integerValue) || 0;
  return 0;
}

async function listCollection(collectionId) {
  const docs = [];
  let pageToken = '';
  const base = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${collectionId}`;
  do {
    const url = new URL(base);
    url.searchParams.set('pageSize', '200');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
    });
    if (resp.status === 404) return [];
    if (!resp.ok) {
      const txt = await resp.text();
      throw new Error(`HTTP ${resp.status} reading ${collectionId}: ${txt.slice(0, 200)}`);
    }
    const json = await resp.json();
    if (Array.isArray(json.documents)) {
      docs.push(...json.documents);
    }
    pageToken = json.nextPageToken || '';
  } while (pageToken);
  return docs;
}

async function main() {
  if (!PROJECT_ID || !ACCESS_TOKEN) {
    console.error('Missing SOURCE_FIREBASE_PROJECT_ID or FIREBASE_CLI_ACCESS_TOKEN.');
    console.error('No network requests were executed (read-only safety guard).');
    process.exit(1);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    sourceProjectId: PROJECT_ID,
    sourceDatabaseId: DATABASE_ID,
    readOnly: true,
    collections: {},
    financialTotals: {
      totalWalletBalanceUsd: 0,
      totalPendingBalanceUsd: 0,
      totalEarnedUsd: 0,
      totalWithdrawnUsd: 0,
      transactionCount: 0,
      depositCount: 0,
      withdrawalCount: 0,
      membershipPaymentCount: 0,
      referralRewardCount: 0,
    },
  };

  for (const col of KNOWN_COLLECTIONS) {
    try {
      const docs = await listCollection(col);
      if (docs.length === 0) continue;
      const sampleKeys = Array.from(
        new Set(docs.slice(0, 10).flatMap((d) => Object.keys(d.fields || {}))),
      ).sort();
      report.collections[col] = { count: docs.length, sampleKeys };

      if (col === 'users') {
        for (const d of docs) {
          const f = d.fields || {};
          report.financialTotals.totalWalletBalanceUsd += extractNumeric(f.walletBalance);
          report.financialTotals.totalPendingBalanceUsd += extractNumeric(f.pendingBalance);
          report.financialTotals.totalEarnedUsd += extractNumeric(f.totalEarned);
          report.financialTotals.totalWithdrawnUsd += extractNumeric(f.totalWithdrawn);
        }
      } else if (col === 'walletTransactions') {
        report.financialTotals.transactionCount = docs.length;
      } else if (col === 'deposits') {
        report.financialTotals.depositCount = docs.length;
      } else if (col === 'withdrawals') {
        report.financialTotals.withdrawalCount = docs.length;
      } else if (col === 'membershipPayments') {
        report.financialTotals.membershipPaymentCount = docs.length;
      } else if (col === 'referralRewards') {
        report.financialTotals.referralRewardCount = docs.length;
      }
    } catch (err) {
      report.collections[col] = { error: err instanceof Error ? err.message : String(err) };
    }
  }

  const outDir = path.resolve(process.cwd(), 'migration-output');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `inventory-${PROJECT_ID}-${Date.now()}.json`);
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`Inventory report written to ${outPath}`);
}

main().catch((err) => {
  console.error('Inventory failed:', err);
  process.exit(1);
});
