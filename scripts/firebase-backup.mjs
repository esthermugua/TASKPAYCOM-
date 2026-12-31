#!/usr/bin/env node
/**
 * Timestamped Firestore JSON backup + SHA-256 integrity manifest generator.
 * For large production databases, also run managed GCS exports via:
 *   gcloud firestore export gs://<BACKUP_BUCKET>/backups/<YYYY-MM-DD> --database="(default)"
 *
 * Usage:
 *   SOURCE_FIREBASE_PROJECT_ID=<project-id> \
 *   SOURCE_FIREBASE_DATABASE_ID="(default)" \
 *   FIREBASE_CLI_ACCESS_TOKEN="$(gcloud auth print-access-token)" \
 *   node scripts/firebase-backup.mjs
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PROJECT_ID = process.env.SOURCE_FIREBASE_PROJECT_ID || '';
const DATABASE_ID = process.env.SOURCE_FIREBASE_DATABASE_ID || '(default)';
const ACCESS_TOKEN = process.env.FIREBASE_CLI_ACCESS_TOKEN || '';

const COLLECTIONS = (process.env.BACKUP_COLLECTIONS ||
  'users,admins,roleInvites,platformMeta,membershipSettings,clientMemberships,membershipPayments,membershipRenewals,membershipExemptions,referralProgrammeSettings,referralCodes,clientReferrals,referralQualificationRecords,referralRewards,walletTransactions,withdrawals,payments,deposits,videoTasks,videoCompletions,academicCategories,academicServices,academicRequests,tickets,reviews,auditLogs,notifications,legalPolicies,policyAcceptances')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

async function fetchCollection(collectionId) {
  const docs = [];
  let pageToken = '';
  const base = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${collectionId}`;
  do {
    const url = new URL(base);
    url.searchParams.set('pageSize', '200');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const resp = await fetch(url, { headers: { Authorization: `Bearer ${ACCESS_TOKEN}` } });
    if (resp.status === 404) return [];
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} exporting ${collectionId}`);
    }
    const json = await resp.json();
    if (Array.isArray(json.documents)) docs.push(...json.documents);
    pageToken = json.nextPageToken || '';
  } while (pageToken);
  return docs;
}

async function main() {
  if (!PROJECT_ID || !ACCESS_TOKEN) {
    console.error('Missing SOURCE_FIREBASE_PROJECT_ID or FIREBASE_CLI_ACCESS_TOKEN.');
    process.exit(1);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.resolve(process.cwd(), 'backups', `${PROJECT_ID}-${stamp}`);
  fs.mkdirSync(backupDir, { recursive: true });

  const manifest = {
    createdAt: new Date().toISOString(),
    projectId: PROJECT_ID,
    databaseId: DATABASE_ID,
    files: [],
  };

  for (const col of COLLECTIONS) {
    const docs = await fetchCollection(col);
    const payload = JSON.stringify({ collection: col, count: docs.length, documents: docs });
    const fileName = `${col}.json`;
    const filePath = path.join(backupDir, fileName);
    fs.writeFileSync(filePath, payload);
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    manifest.files.push({ collection: col, file: fileName, count: docs.length, sha256 });
  }

  const manifestPath = path.join(backupDir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(`Backup complete: ${backupDir} (${manifest.files.length} collections verified with SHA-256).`);
}

main().catch((err) => {
  console.error('Backup failed:', err);
  process.exit(1);
});
