#!/usr/bin/env node
/**
 * Safe, idempotent, UID-preserving Firestore migration script.
 *
 * SAFETY GUARANTEES:
 *  - DRY RUN BY DEFAULT. Will NOT write to the target project unless --execute is passed.
 *  - Refuses to run if SOURCE_FIREBASE_PROJECT_ID === TARGET_FIREBASE_PROJECT_ID.
 *  - Never deletes or modifies anything in the source database.
 *  - Preserves exact document IDs / Firebase UIDs and writes an old-to-new mapping manifest.
 *  - Skips records already present in the target (idempotent retry).
 *
 * Usage (dry run):
 *   SOURCE_FIREBASE_PROJECT_ID=<old-id> SOURCE_FIREBASE_DATABASE_ID=<old-db> \
 *   TARGET_FIREBASE_PROJECT_ID=<new-id> TARGET_FIREBASE_DATABASE_ID="(default)" \
 *   FIREBASE_CLI_ACCESS_TOKEN="$(gcloud auth print-access-token)" \
 *   node scripts/firebase-migrate.mjs
 *
 * Usage (execute after verifying dry-run & backup):
 *   ... node scripts/firebase-migrate.mjs --execute
 */

import fs from 'node:fs';
import path from 'node:path';

const EXECUTE = process.argv.includes('--execute');
const SRC_PROJECT = process.env.SOURCE_FIREBASE_PROJECT_ID || '';
const SRC_DB = process.env.SOURCE_FIREBASE_DATABASE_ID || '(default)';
const DST_PROJECT = process.env.TARGET_FIREBASE_PROJECT_ID || '';
const DST_DB = process.env.TARGET_FIREBASE_DATABASE_ID || '(default)';
const ACCESS_TOKEN = process.env.FIREBASE_CLI_ACCESS_TOKEN || '';

const MIGRATION_COLLECTIONS = (process.env.MIGRATE_COLLECTIONS ||
  'users,admins,roleInvites,platformMeta,membershipSettings,clientMemberships,membershipPayments,membershipRenewals,membershipExemptions,referralProgrammeSettings,referralCodes,clientReferrals,referralQualificationRecords,referralRewards,walletTransactions,withdrawals,payments,deposits,videoTasks,videoCompletions,academicCategories,academicServices,academicRequests,tickets,reviews,auditLogs,notifications,legalPolicies,policyAcceptances')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function docIdFromName(name) {
  const parts = String(name || '').split('/');
  return parts[parts.length - 1] || '';
}

async function listDocs(project, db, col) {
  const docs = [];
  let pageToken = '';
  const base = `https://firestore.googleapis.com/v1/projects/${project}/databases/${db}/documents/${col}`;
  do {
    const url = new URL(base);
    url.searchParams.set('pageSize', '200');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const resp = await fetch(url, { headers: { Authorization: `Bearer ${ACCESS_TOKEN}` } });
    if (resp.status === 404) return [];
    if (!resp.ok) throw new Error(`HTTP ${resp.status} listing ${project}/${col}`);
    const json = await resp.json();
    if (Array.isArray(json.documents)) docs.push(...json.documents);
    pageToken = json.nextPageToken || '';
  } while (pageToken);
  return docs;
}

async function docExists(project, db, col, id) {
  const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/${db}/documents/${col}/${encodeURIComponent(id)}`;
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${ACCESS_TOKEN}` } });
  return resp.ok;
}

async function createDocPreserveId(project, db, col, id, fields) {
  const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/${db}/documents/${col}?documentId=${encodeURIComponent(id)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields: fields || {} }),
  });
  if (resp.status === 409) return 'skipped_exists';
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`HTTP ${resp.status} writing ${col}/${id}: ${txt.slice(0, 200)}`);
  }
  return 'migrated';
}

async function main() {
  if (!SRC_PROJECT || !DST_PROJECT || !ACCESS_TOKEN) {
    console.error('Missing SOURCE_FIREBASE_PROJECT_ID, TARGET_FIREBASE_PROJECT_ID, or FIREBASE_CLI_ACCESS_TOKEN.');
    process.exit(1);
  }
  if (SRC_PROJECT === DST_PROJECT && SRC_DB === DST_DB) {
    console.error('ABORTED: Source and target project/database are identical.');
    process.exit(1);
  }

  const summary = {
    mode: EXECUTE ? 'EXECUTE' : 'DRY_RUN',
    startedAt: new Date().toISOString(),
    source: `${SRC_PROJECT}/${SRC_DB}`,
    target: `${DST_PROJECT}/${DST_DB}`,
    collections: {},
  };

  const mappings = [];

  for (const col of MIGRATION_COLLECTIONS) {
    const docs = await listDocs(SRC_PROJECT, SRC_DB, col);
    let migrated = 0;
    let skipped = 0;

    for (const d of docs) {
      const id = docIdFromName(d.name);
      if (!id) continue;
      if (!EXECUTE) {
        const exists = await docExists(DST_PROJECT, DST_DB, col, id);
        if (exists) skipped += 1;
        else migrated += 1;
        mappings.push({ collection: col, sourceId: id, targetId: id, action: exists ? 'would_skip' : 'would_migrate' });
      } else {
        const res = await createDocPreserveId(DST_PROJECT, DST_DB, col, id, d.fields);
        if (res === 'skipped_exists') skipped += 1;
        else migrated += 1;
        mappings.push({ collection: col, sourceId: id, targetId: id, action: res });
      }
    }

    summary.collections[col] = { sourceCount: docs.length, migratedOrPlanned: migrated, skippedExisting: skipped };
  }

  const outDir = path.resolve(process.cwd(), 'migration-output');
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = Date.now();
  fs.writeFileSync(path.join(outDir, `migration-summary-${stamp}.json`), JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(outDir, `migration-mapping-${stamp}.json`), JSON.stringify(mappings, null, 2));
  console.log(`${summary.mode} complete. Report saved to migration-output/migration-summary-${stamp}.json`);
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
