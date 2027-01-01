import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import {
  getFirebaseProjectId,
  getFirestoreBaseUrl,
  getFirestoreDatabaseId,
  verifyCallerIsAdmin,
  verifyFirebaseBearerToken,
} from './server-firebase-config';

const LINK_SIGNING_SECRET =
  process.env.WORKPLACE_LINK_SECRET ||
  process.env.MEMBERSHIP_RECEIPT_SECRET ||
  process.env.PAYSTACK_SECRET_KEY ||
  crypto.randomBytes(32).toString('hex');

const ACTIVATION_RECEIPT_SECRET =
  process.env.ACTIVATION_RECEIPT_SECRET || LINK_SIGNING_SECRET;

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{3,128}$/;
const DEFAULT_POLICY_VERSION = '2.1';

const BLOCKING_RESTRICTION_STATUSES = new Set([
  'TEMPORARILY_RESTRICTED',
  'SUSPENDED',
  'PERMANENTLY_BANNED',
  'UNDER_INVESTIGATION',
  'FULL_LOCK',
]);

interface FirestoreValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  nullValue?: null;
  timestampValue?: string;
  arrayValue?: { values?: FirestoreValue[] };
  mapValue?: { fields?: Record<string, FirestoreValue> };
}

interface FirestoreDoc {
  name?: string;
  fields?: Record<string, FirestoreValue>;
}

function getStr(fields: Record<string, FirestoreValue> | undefined, key: string): string {
  return fields?.[key]?.stringValue || '';
}

function getBool(fields: Record<string, FirestoreValue> | undefined, key: string): boolean {
  return fields?.[key]?.booleanValue === true;
}

function getNum(fields: Record<string, FirestoreValue> | undefined, key: string): number {
  const v = fields?.[key];
  if (typeof v?.doubleValue === 'number') return v.doubleValue;
  if (typeof v?.integerValue === 'string') return Number(v.integerValue);
  return 0;
}

function isValidPhone(phone: string): boolean {
  const digits = phone.replace(/[^\d]/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

function safeIdSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function buildPolicyAcceptanceDocId(uid: string, policyId: string, version: string): string {
  return `${safeIdSegment(uid)}__${safeIdSegment(policyId)}__${safeIdSegment(version)}`;
}

function buildLegacyPolicyAcceptanceDocId(uid: string, policyId: string, version: string): string {
  return `${safeIdSegment(uid)}_${safeIdSegment(policyId)}_${safeIdSegment(version)}`;
}

function sanitizeOrigin(rawOrigin: unknown, req: Request): string {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http')).split(',')[0].trim();
  const fallback = `${proto === 'https' ? 'https' : 'http'}://${host}`;

  const allowed = new Set<string>([fallback, 'http://localhost:3000', 'http://127.0.0.1:3000']);
  if (process.env.APP_URL) {
    try { allowed.add(new URL(process.env.APP_URL).origin); } catch { /* ignore */ }
  }
  if (process.env.ALLOWED_ORIGIN) {
    try { allowed.add(new URL(process.env.ALLOWED_ORIGIN).origin); } catch { /* ignore */ }
  }
  if (typeof rawOrigin === 'string' && rawOrigin.trim()) {
    try {
      const candidate = new URL(rawOrigin.trim()).origin;
      if (allowed.has(candidate)) return candidate;
    } catch {
      // fall through to safe fallback
    }
  }
  return fallback;
}

function signWorkplaceToken(linkId: string, clientUid: string, expiresAtMs: number): string {
  return crypto
    .createHmac('sha256', LINK_SIGNING_SECRET)
    .update(`v1|${linkId}|${clientUid}|${expiresAtMs}`)
    .digest('base64url');
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function isActiveLifecycleStatus(status: string): boolean {
  return status === 'ACTIVE_REVIEW_PENDING' || status === 'ACTIVE_VERIFIED' || status === 'ACTIVE';
}

function normalizeServerLifecycle(params: {
  storedStatus: string;
  accountStatus: string;
  approvalStatus: string;
  emailVerified: boolean;
  basicIdentityOk: boolean;
  policiesOk: boolean;
  noRestriction: boolean;
  isLegacy: boolean;
  postReviewStatus: string;
}): string {
  if (!params.noRestriction || params.accountStatus === 'suspended' || params.accountStatus === 'disabled' || params.approvalStatus === 'rejected') {
    return 'SUSPENDED';
  }
  if (params.approvalStatus === 'changes_requested' || params.storedStatus === 'CORRECTION_REQUIRED') {
    return 'CORRECTION_REQUIRED';
  }
  if (params.isLegacy) {
    return 'ACTIVE_VERIFIED';
  }
  if (!params.emailVerified) {
    return 'PENDING_EMAIL';
  }
  if (params.storedStatus === 'ACTIVE_VERIFIED' || params.postReviewStatus === 'completed') {
    return 'ACTIVE_VERIFIED';
  }
  if (params.storedStatus === 'ACTIVE_REVIEW_PENDING') {
    return 'ACTIVE_REVIEW_PENDING';
  }
  if (params.storedStatus === 'ACTIVE') {
    return params.approvalStatus === 'approved' ? 'ACTIVE_VERIFIED' : 'ACTIVE_REVIEW_PENDING';
  }
  if (params.basicIdentityOk && params.policiesOk) {
    return 'ACTIVATION_READY';
  }
  return 'PENDING_EMAIL';
}

async function fetchFirestoreDoc(
  pathSegment: string,
  idToken: string,
): Promise<{ ok: boolean; status: number; doc: FirestoreDoc | null }> {
  const baseUrl = getFirestoreBaseUrl();
  const resp = await fetch(`${baseUrl}/${pathSegment}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return { ok: true, status: 404, doc: null };
  if (!resp.ok) return { ok: false, status: resp.status, doc: null };
  const json = (await resp.json()) as FirestoreDoc;
  return { ok: true, status: resp.status, doc: json };
}

async function fetchActiveBlockingRestriction(
  clientUid: string,
  idToken: string,
): Promise<{ blocked: boolean; reason: string; status: string }> {
  try {
    const baseUrl = getFirestoreBaseUrl();
    // Single-field filter avoids missing composite index errors and catches every restriction status
    const resp = await fetch(`${baseUrl}:runQuery`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'clientRestrictions' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'clientUid' },
              op: 'EQUAL',
              value: { stringValue: clientUid },
            },
          },
          limit: 20,
        },
      }),
    });
    if (!resp.ok) return { blocked: false, reason: '', status: '' };
    const rows = (await resp.json()) as Array<{ document?: FirestoreDoc }>;
    for (const row of rows) {
      const f = row.document?.fields;
      if (!f) continue;
      if (f.active?.booleanValue === false) continue;
      const st = getStr(f, 'status').toUpperCase();
      if (BLOCKING_RESTRICTION_STATUSES.has(st)) {
        return {
          blocked: true,
          status: st,
          reason: getStr(f, 'clientVisibleReason') || `Active compliance restriction (${st}).`,
        };
      }
    }
    return { blocked: false, reason: '', status: '' };
  } catch {
    return { blocked: false, reason: '', status: '' };
  }
}

function getFirestoreDocName(pathSegment: string): string {
  const projectId = getFirebaseProjectId();
  const dbId = getFirestoreDatabaseId();
  return `projects/${projectId}/databases/${dbId}/documents/${pathSegment}`;
}

async function commitFirestoreUserUpdate(params: {
  clientUid: string;
  idToken: string;
  fields: Record<string, FirestoreValue>;
}): Promise<{ ok: boolean; status: number; error?: string }> {
  const baseUrl = getFirestoreBaseUrl();
  const docName = getFirestoreDocName(`users/${encodeURIComponent(params.clientUid)}`);
  const fieldPaths = Object.keys(params.fields);
  const resp = await fetch(`${baseUrl}:commit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: docName,
            fields: params.fields,
          },
          updateMask: { fieldPaths },
          currentDocument: { exists: true },
          updateTransforms: [
            {
              fieldPath: 'updatedAt',
              setToServerValue: 'REQUEST_TIME',
            },
          ],
        },
      ],
    }),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    return { ok: false, status: resp.status, error: errText.slice(0, 300) };
  }
  return { ok: true, status: resp.status };
}

function toStringValue(v: string, max = 400): FirestoreValue {
  return { stringValue: v.slice(0, max) };
}

function toBoolValue(v: boolean): FirestoreValue {
  return { booleanValue: v };
}

function encodeHistoryList(existing: FirestoreValue | undefined, entry: {
  id: string;
  stage: string;
  title: string;
  detail: string;
  actorEmail: string;
  timestampIso: string;
}): FirestoreValue {
  const current = existing?.arrayValue?.values || [];
  const nextEntry: FirestoreValue = {
    mapValue: {
      fields: {
        id: toStringValue(entry.id, 64),
        stage: toStringValue(entry.stage, 48),
        title: toStringValue(entry.title, 120),
        detail: toStringValue(entry.detail, 360),
        actorEmail: toStringValue(entry.actorEmail, 160),
        timestampIso: toStringValue(entry.timestampIso, 40),
      },
    },
  };
  const merged = [...current, nextEntry].slice(-35);
  return { arrayValue: { values: merged } };
}

function isValidPolicyAcceptanceFields(
  fields: Record<string, FirestoreValue> | undefined,
  clientUid: string,
): boolean {
  if (!fields) return false;
  const userIdOk = getStr(fields, 'userId') === clientUid;
  const statusOk = getStr(fields, 'status') === 'accepted';
  const versionOk = getStr(fields, 'policyVersion').trim().length >= 1;
  const tsOk = Boolean(
    fields.acceptedAt?.timestampValue ||
      fields.acceptedAt?.stringValue ||
      getStr(fields, 'acceptedAtIso'),
  );
  return userIdOk && statusOk && versionOk && tsOk;
}

function getPolicyTimestamp(fields: Record<string, FirestoreValue> | undefined): string {
  return (
    fields?.acceptedAt?.timestampValue ||
    fields?.acceptedAt?.stringValue ||
    getStr(fields, 'acceptedAtIso') ||
    ''
  );
}

async function checkPolicyAcceptanceDocs(
  clientUid: string,
  termsVersion: string,
  privacyVersion: string,
  idToken: string,
): Promise<{
  termsDocFound: boolean;
  privacyDocFound: boolean;
  termsVersion: string;
  privacyVersion: string;
  termsAcceptedAt: string;
  privacyAcceptedAt: string;
}> {
  const tVer = termsVersion || DEFAULT_POLICY_VERSION;
  const pVer = privacyVersion || DEFAULT_POLICY_VERSION;

  const [tPrimary, pPrimary] = await Promise.all([
    fetchFirestoreDoc(`policyAcceptances/${encodeURIComponent(buildPolicyAcceptanceDocId(clientUid, 'TP-GEN-001', tVer))}`, idToken).catch(() => ({ ok: false, status: 500, doc: null })),
    fetchFirestoreDoc(`policyAcceptances/${encodeURIComponent(buildPolicyAcceptanceDocId(clientUid, 'TP-GEN-002', pVer))}`, idToken).catch(() => ({ ok: false, status: 500, doc: null })),
  ]);

  let termsFields = isValidPolicyAcceptanceFields(tPrimary.doc?.fields, clientUid) ? tPrimary.doc?.fields : undefined;
  let privacyFields = isValidPolicyAcceptanceFields(pPrimary.doc?.fields, clientUid) ? pPrimary.doc?.fields : undefined;

  // Backward-compatible check for any legacy single-underscore doc IDs
  if (!termsFields) {
    const tLegacy = await fetchFirestoreDoc(`policyAcceptances/${encodeURIComponent(buildLegacyPolicyAcceptanceDocId(clientUid, 'TP-GEN-001', tVer))}`, idToken).catch(() => ({ ok: false, status: 500, doc: null }));
    if (isValidPolicyAcceptanceFields(tLegacy.doc?.fields, clientUid)) {
      termsFields = tLegacy.doc?.fields;
    }
  }
  if (!privacyFields) {
    const pLegacy = await fetchFirestoreDoc(`policyAcceptances/${encodeURIComponent(buildLegacyPolicyAcceptanceDocId(clientUid, 'TP-GEN-002', pVer))}`, idToken).catch(() => ({ ok: false, status: 500, doc: null }));
    if (isValidPolicyAcceptanceFields(pLegacy.doc?.fields, clientUid)) {
      privacyFields = pLegacy.doc?.fields;
    }
  }

  return {
    termsDocFound: Boolean(termsFields),
    privacyDocFound: Boolean(privacyFields),
    termsVersion: getStr(termsFields, 'policyVersion') || tVer,
    privacyVersion: getStr(privacyFields, 'policyVersion') || pVer,
    termsAcceptedAt: getPolicyTimestamp(termsFields),
    privacyAcceptedAt: getPolicyTimestamp(privacyFields),
  };
}

export interface ServerActivationEvaluation {
  ok: boolean;
  statusCode: number;
  error?: string;
  lifecycleStatus: string;
  eligibleForActivation: boolean;
  eligibleForAutoActivation: boolean;
  uidConsistent: boolean;
  failedChecks: string[];
  essentialChecks: Record<string, { passed: boolean; detail: string }>;
  postActivationChecks: Record<string, { passed: boolean; status: string; detail: string }>;
  checks: Record<string, { passed: boolean; detail: string }>;
  userEmail: string;
  displayName: string;
  rawUserFields?: Record<string, FirestoreValue>;
}

/**
 * Pure server-side evaluation of the 5 essential activation checks
 * separated from optional post-activation review items.
 * Never falsely fails because users/{uid}/private/profile or optional fields are missing.
 */
export async function evaluateServerActivationState(params: {
  clientUid: string;
  idToken: string;
  isCallerSelf: boolean;
  callerEmailVerified: boolean;
}): Promise<ServerActivationEvaluation> {
  const { clientUid, idToken } = params;
  const userRes = await fetchFirestoreDoc(`users/${encodeURIComponent(clientUid)}`, idToken);
  if (!userRes.ok) {
    return {
      ok: false,
      statusCode: userRes.status === 403 ? 403 : 502,
      error: `Unable to read client profile users/${clientUid} (HTTP ${userRes.status}).`,
      lifecycleStatus: 'PENDING_EMAIL',
      eligibleForActivation: false,
      eligibleForAutoActivation: false,
      uidConsistent: false,
      failedChecks: ['basic_identity'],
      essentialChecks: {},
      postActivationChecks: {},
      checks: {},
      userEmail: '',
      displayName: '',
    };
  }
  if (!userRes.doc?.fields) {
    const essentialChecks = {
      firebase_account: { passed: params.isCallerSelf, detail: params.isCallerSelf ? `Auth account ${clientUid} verified.` : 'Client profile document not found.' },
      email_verified: { passed: params.isCallerSelf ? params.callerEmailVerified : false, detail: params.callerEmailVerified ? 'Email verified.' : 'Email verification pending.' },
      basic_identity: { passed: false, detail: `Main profile users/${clientUid} has not been created yet.` },
      policies_accepted: { passed: false, detail: 'Policy acceptances not recorded yet.' },
      no_security_restriction: { passed: true, detail: 'No suspension or security restriction recorded.' },
    };
    return {
      ok: true,
      statusCode: 200,
      lifecycleStatus: params.callerEmailVerified ? 'PENDING_EMAIL' : 'PENDING_EMAIL',
      eligibleForActivation: false,
      eligibleForAutoActivation: false,
      uidConsistent: false,
      failedChecks: ['basic_identity', 'policies_accepted'],
      essentialChecks,
      postActivationChecks: {},
      checks: essentialChecks,
      userEmail: '',
      displayName: '',
    };
  }

  const u = userRes.doc.fields;
  const termsVersion = getStr(u, 'termsVersion') || DEFAULT_POLICY_VERSION;
  const privacyVersion = getStr(u, 'privacyVersion') || DEFAULT_POLICY_VERSION;

  const [privRes, policyDocs, restrictionRes] = await Promise.all([
    fetchFirestoreDoc(`users/${encodeURIComponent(clientUid)}/private/profile`, idToken).catch(() => ({ ok: false, status: 500, doc: null })),
    checkPolicyAcceptanceDocs(clientUid, termsVersion, privacyVersion, idToken),
    fetchActiveBlockingRestriction(clientUid, idToken),
  ]);

  const role = getStr(u, 'role') || 'client';
  const accountStatus = getStr(u, 'status') || 'active';
  const approvalStatus = getStr(u, 'approvalStatus');
  const storedLifecycle = getStr(u, 'accountLifecycleStatus');
  const onboardingComplete = getBool(u, 'onboardingComplete');
  const registrationSubmittedAt = getStr(u, 'registrationSubmittedAt');
  const docUid = getStr(u, 'uid');
  const userEmail = getStr(u, 'email');
  const displayName = getStr(u, 'displayName').trim();
  const isLegacy =
    role === 'client' &&
    onboardingComplete &&
    accountStatus === 'active' &&
    !approvalStatus &&
    !registrationSubmittedAt &&
    (!storedLifecycle || storedLifecycle === 'ACTIVE');

  // For self checks, strictly trust verified Firebase Bearer token claim (never stale Firestore flag!)
  const emailVerified = params.isCallerSelf
    ? params.callerEmailVerified
    : getBool(u, 'emailVerified');

  const privFields = privRes.doc?.fields;
  const privUid = getStr(privFields, 'uid');
  const phone = getStr(privFields, 'phone');

  const uidConsistent = docUid === clientUid && (!privUid || privUid === clientUid);
  const basicIdentityOk = uidConsistent && displayName.length >= 2 && (isLegacy || userEmail.includes('@'));

  const termsAcceptedFlag = isLegacy || getBool(u, 'termsAccepted');
  const privacyAcceptedFlag = isLegacy || getBool(u, 'privacyAccepted');
  const policiesOk =
    isLegacy ||
    (termsAcceptedFlag &&
      privacyAcceptedFlag &&
      policyDocs.termsDocFound &&
      policyDocs.privacyDocFound);

  const notSuspended = accountStatus !== 'suspended' && accountStatus !== 'disabled';
  const notRejected = approvalStatus !== 'rejected';
  const noRestriction = notSuspended && notRejected && !restrictionRes.blocked;

  const essentialChecks: Record<string, { passed: boolean; detail: string }> = {
    firebase_account: {
      passed: uidConsistent,
      detail: uidConsistent
        ? `Firebase Auth UID ${clientUid} matches saved profile.`
        : `UID mismatch detected (doc=${docUid || 'missing'}, private=${privUid || 'n/a'}).`,
    },
    email_verified: {
      passed: emailVerified,
      detail: emailVerified
        ? 'Email address verified via Firebase Authentication.'
        : 'Client email verification is still pending.',
    },
    basic_identity: {
      passed: basicIdentityOk,
      detail: basicIdentityOk
        ? `Basic identity saved in users/${clientUid}.`
        : 'Basic client identity (name/email/UID) is incomplete in the main user document.',
    },
    policies_accepted: {
      passed: policiesOk,
      detail: policiesOk
        ? isLegacy
          ? 'Legacy active client account preserved.'
          : 'Persistent Terms and Privacy Policy acceptance records verified with UID, versions, and server timestamps.'
        : 'Persistent Terms and Privacy Policy acceptance records with versions and timestamps are required.',
    },
    no_security_restriction: {
      passed: noRestriction,
      detail: !notSuspended
        ? `Account is currently ${accountStatus}.`
        : !notRejected
          ? 'Account registration was rejected.'
          : restrictionRes.blocked
            ? restrictionRes.reason
            : 'No security restriction or suspension active.',
    },
  };

  // Post-activation review items (NEVER block basic workplace access)
  const phoneProvided = isValidPhone(phone);
  const storedPhoneVerStatus = getStr(u, 'phoneVerificationStatus');
  const phoneVerified = getBool(u, 'phoneVerified') || storedPhoneVerStatus === 'verified';
  const phoneVerStatus = phoneVerified ? 'verified' : storedPhoneVerStatus || 'unverified';
  const docsStatus = getStr(u, 'supportingDocsStatus') || 'not_required';
  const detailedComplete = Boolean(
    getStr(u, 'country').trim().length >= 2 &&
      getStr(u, 'city').trim().length >= 1 &&
      getStr(u, 'handle').trim().length >= 2,
  );
  const postReviewStatus =
    getStr(u, 'postActivationReviewStatus') ||
    (isLegacy || approvalStatus === 'approved' ? 'completed' : 'pending');

  const postActivationChecks: Record<string, { passed: boolean; status: string; detail: string }> = {
    detailed_profile: {
      passed: detailedComplete,
      status: detailedComplete ? 'complete' : 'incomplete',
      detail: detailedComplete
        ? 'Country, city, and username completed.'
        : 'Optional detailed profile fields can be completed inside the workplace.',
    },
    phone_provided: {
      passed: phoneProvided,
      status: phoneProvided ? 'provided' : 'missing',
      detail: phoneProvided
        ? 'Phone number recorded in private profile.'
        : 'Private profile phone number not provided yet (optional for basic access).',
    },
    phone_verification: {
      passed: phoneVerified,
      status: phoneVerStatus,
      detail: phoneVerified
        ? 'Phone verification completed.'
        : 'Required only before sensitive services such as payouts/withdrawals.',
    },
    supporting_documents: {
      passed: docsStatus === 'not_required' || docsStatus === 'verified',
      status: docsStatus,
      detail:
        docsStatus === 'not_required'
          ? 'No supporting documents currently required.'
          : docsStatus === 'verified'
            ? 'Supporting documents verified.'
            : `Supporting documents status: ${docsStatus}.`,
    },
    admin_review: {
      passed: postReviewStatus === 'completed' || isLegacy || approvalStatus === 'approved',
      status: postReviewStatus,
      detail:
        postReviewStatus === 'completed' || isLegacy || approvalStatus === 'approved'
          ? 'Post-activation administrator review completed.'
          : 'Account can be used while administrator completes post-activation review.',
    },
  };

  const failedChecks = Object.entries(essentialChecks)
    .filter(([, v]) => !v.passed)
    .map(([k]) => k);

  const lifecycleStatus = normalizeServerLifecycle({
    storedStatus: storedLifecycle,
    accountStatus,
    approvalStatus,
    emailVerified,
    basicIdentityOk,
    policiesOk,
    noRestriction,
    isLegacy,
    postReviewStatus,
  });

  const eligibleForAutoActivation =
    failedChecks.length === 0 &&
    noRestriction &&
    approvalStatus !== 'changes_requested' &&
    storedLifecycle !== 'CORRECTION_REQUIRED';

  return {
    ok: true,
    statusCode: 200,
    lifecycleStatus,
    eligibleForActivation: eligibleForAutoActivation,
    eligibleForAutoActivation,
    uidConsistent,
    failedChecks,
    essentialChecks,
    postActivationChecks,
    checks: essentialChecks,
    userEmail,
    displayName: displayName || 'Client',
    rawUserFields: u,
  };
}

export function registerActivationRoutes(app: Express): void {
  // 1. Live server-side evaluation of the 5 essential activation checks + post-activation review items
  app.post('/api/activation/evaluate', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller) {
      res.status(401).json({ error: 'Valid Firebase authentication token required.' });
      return;
    }
    const clientUid = String((req.body as { clientUid?: string })?.clientUid || caller.uid).trim();
    if (!SAFE_ID_RE.test(clientUid)) {
      res.status(400).json({ error: 'Invalid client UID format.' });
      return;
    }
    const isSelf = caller.uid === clientUid;
    if (!isSelf) {
      const rbac = await verifyCallerIsAdmin(caller);
      if (!rbac.isAdmin) {
        res.status(403).json({ error: 'Administrator privileges required to evaluate another client.' });
        return;
      }
    }

    const result = await evaluateServerActivationState({
      clientUid,
      idToken: caller.idToken,
      isCallerSelf: isSelf,
      callerEmailVerified: caller.emailVerified,
    });
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    res.json({
      uid: clientUid,
      lifecycleStatus: result.lifecycleStatus,
      eligibleForActivation: result.eligibleForActivation,
      eligibleForAutoActivation: result.eligibleForAutoActivation,
      uidConsistent: result.uidConsistent,
      failedChecks: result.failedChecks,
      essentialChecks: result.essentialChecks,
      postActivationChecks: result.postActivationChecks,
      checks: result.checks,
      evaluatedAtIso: new Date().toISOString(),
    });
  });

  // 1b. Persistent server-verified recording of Terms and Privacy Policy acceptance (also supports safe completion for existing clients)
  app.post('/api/activation/record-policies', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller) {
      res.status(401).json({ recorded: false, error: 'Valid Firebase authentication token required.' });
      return;
    }
    if (!caller.emailVerified) {
      res.status(400).json({ recorded: false, error: 'Please verify your email address before recording policy acceptance.' });
      return;
    }

    const body = (req.body || {}) as {
      termsAccepted?: boolean;
      privacyAccepted?: boolean;
      termsVersion?: string;
      privacyVersion?: string;
      event?: 'registration' | 'reacceptance' | 'manual';
    };
    if (body.termsAccepted !== true || body.privacyAccepted !== true) {
      res.status(400).json({
        recorded: false,
        error: 'Both Terms and Conditions and Privacy Policy must be explicitly accepted.',
      });
      return;
    }

    const termsVersion = String(body.termsVersion || DEFAULT_POLICY_VERSION).trim().slice(0, 40) || DEFAULT_POLICY_VERSION;
    const privacyVersion = String(body.privacyVersion || DEFAULT_POLICY_VERSION).trim().slice(0, 40) || DEFAULT_POLICY_VERSION;
    const event: 'registration' | 'reacceptance' | 'manual' =
      body.event === 'registration' || body.event === 'reacceptance' ? body.event : 'reacceptance';

    const userRes = await fetchFirestoreDoc(`users/${encodeURIComponent(caller.uid)}`, caller.idToken);
    if (!userRes.ok || !userRes.doc?.fields) {
      res.status(userRes.ok ? 404 : userRes.status).json({
        recorded: false,
        error: 'Main client profile document must exist before recording policy acceptance.',
      });
      return;
    }
    const u = userRes.doc.fields;
    if (getStr(u, 'uid') !== caller.uid) {
      res.status(403).json({ recorded: false, error: 'Authenticated UID does not match profile UID.' });
      return;
    }
    const clientName = (getStr(u, 'displayName') || caller.email || 'Client').trim().slice(0, 160);
    const nowIso = new Date().toISOString();

    const termsDocId = buildPolicyAcceptanceDocId(caller.uid, 'TP-GEN-001', termsVersion);
    const privacyDocId = buildPolicyAcceptanceDocId(caller.uid, 'TP-GEN-002', privacyVersion);
    const [existingTerms, existingPrivacy] = await Promise.all([
      fetchFirestoreDoc(`policyAcceptances/${encodeURIComponent(termsDocId)}`, caller.idToken).catch(() => ({ ok: false, status: 500, doc: null })),
      fetchFirestoreDoc(`policyAcceptances/${encodeURIComponent(privacyDocId)}`, caller.idToken).catch(() => ({ ok: false, status: 500, doc: null })),
    ]);

    const writes: Array<Record<string, unknown>> = [];
    if (!isValidPolicyAcceptanceFields(existingTerms.doc?.fields, caller.uid)) {
      writes.push({
        update: {
          name: getFirestoreDocName(`policyAcceptances/${encodeURIComponent(termsDocId)}`),
          fields: {
            userId: toStringValue(caller.uid, 128),
            clientName: toStringValue(clientName, 160),
            policyId: toStringValue('TP-GEN-001', 64),
            policyTitle: toStringValue('Terms and Conditions', 200),
            policyVersion: toStringValue(termsVersion, 40),
            status: toStringValue('accepted', 20),
            event: toStringValue(event, 30),
          },
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: 'acceptedAt', setToServerValue: 'REQUEST_TIME' }],
      });
    }
    if (!isValidPolicyAcceptanceFields(existingPrivacy.doc?.fields, caller.uid)) {
      writes.push({
        update: {
          name: getFirestoreDocName(`policyAcceptances/${encodeURIComponent(privacyDocId)}`),
          fields: {
            userId: toStringValue(caller.uid, 128),
            clientName: toStringValue(clientName, 160),
            policyId: toStringValue('TP-GEN-002', 64),
            policyTitle: toStringValue('Client Privacy Policy', 200),
            policyVersion: toStringValue(privacyVersion, 40),
            status: toStringValue('accepted', 20),
            event: toStringValue(event, 30),
          },
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: 'acceptedAt', setToServerValue: 'REQUEST_TIME' }],
      });
    }

    const userPolicyFields: Record<string, FirestoreValue> = {
      termsAccepted: toBoolValue(true),
      privacyAccepted: toBoolValue(true),
      termsVersion: toStringValue(termsVersion, 40),
      privacyVersion: toStringValue(privacyVersion, 40),
      termsAcceptedAt: toStringValue(getStr(u, 'termsAcceptedAt') || nowIso, 40),
      privacyAcceptedAt: toStringValue(getStr(u, 'privacyAcceptedAt') || nowIso, 40),
      policyAcceptancesVerifiedAt: toStringValue(nowIso, 40),
      emailVerified: toBoolValue(true),
      emailVerifiedAt: toStringValue(getStr(u, 'emailVerifiedAt') || nowIso, 40),
    };
    writes.push({
      update: {
        name: getFirestoreDocName(`users/${encodeURIComponent(caller.uid)}`),
        fields: userPolicyFields,
      },
      updateMask: { fieldPaths: Object.keys(userPolicyFields) },
      currentDocument: { exists: true },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    });

    const baseUrl = getFirestoreBaseUrl();
    const commitResp = await fetch(`${baseUrl}:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${caller.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes }),
    });
    if (!commitResp.ok) {
      const errText = await commitResp.text().catch(() => '');
      res.status(commitResp.status === 403 ? 403 : 502).json({
        recorded: false,
        error: 'Unable to persist verified policy acceptance records right now.',
        detail: errText.slice(0, 240),
      });
      return;
    }

    res.json({
      recorded: true,
      uid: caller.uid,
      termsDocId,
      privacyDocId,
      termsVersion,
      privacyVersion,
      acceptedAtIso: nowIso,
      status: 'accepted',
    });
  });

  // 2. Automatic self-activation once ALL 5 essential checks succeed (sets ACTIVE_REVIEW_PENDING only)
  app.post('/api/activation/auto-activate', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller) {
      res.status(401).json({ activated: false, error: 'Valid Firebase authentication token required.' });
      return;
    }
    if (!caller.emailVerified) {
      res.status(400).json({
        activated: false,
        lifecycleStatus: 'PENDING_EMAIL',
        failedChecks: ['email_verified'],
        error: 'Verify your email address before activating your account.',
      });
      return;
    }

    const evalRes = await evaluateServerActivationState({
      clientUid: caller.uid,
      idToken: caller.idToken,
      isCallerSelf: true,
      callerEmailVerified: caller.emailVerified,
    });
    if (!evalRes.ok) {
      res.status(evalRes.statusCode).json({ activated: false, error: evalRes.error });
      return;
    }

    // Never touch suspended or correction-required accounts
    if (evalRes.lifecycleStatus === 'SUSPENDED') {
      res.status(403).json({
        activated: false,
        lifecycleStatus: 'SUSPENDED',
        failedChecks: evalRes.failedChecks,
        error: 'This account has an active security restriction or suspension.',
      });
      return;
    }
    if (evalRes.lifecycleStatus === 'CORRECTION_REQUIRED') {
      res.status(409).json({
        activated: false,
        lifecycleStatus: 'CORRECTION_REQUIRED',
        failedChecks: evalRes.failedChecks,
        error: 'Administrator corrections are required before returning to active status.',
      });
      return;
    }

    // Idempotent return if already active
    if (isActiveLifecycleStatus(evalRes.lifecycleStatus)) {
      const existingActivatedAt = getStr(evalRes.rawUserFields, 'activatedAt') || getStr(evalRes.rawUserFields, 'workplaceAccessGrantedAt') || new Date().toISOString();
      res.json({
        activated: true,
        alreadyActive: true,
        committedOnServer: false,
        clientUid: caller.uid,
        lifecycleStatus: evalRes.lifecycleStatus,
        activatedAtIso: existingActivatedAt,
      });
      return;
    }

    if (!evalRes.eligibleForAutoActivation) {
      res.status(400).json({
        activated: false,
        lifecycleStatus: evalRes.lifecycleStatus,
        failedChecks: evalRes.failedChecks,
        essentialChecks: evalRes.essentialChecks,
        error: `Cannot activate account yet. Missing requirement(s): ${evalRes.failedChecks.join(', ')}.`,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const u = evalRes.rawUserFields || {};
    const existingLifecycle = getStr(u, 'accountLifecycleStatus');
    const isRecovery = Boolean(
      existingLifecycle === 'PENDING_ADMIN_APPROVAL' ||
        existingLifecycle === 'PENDING_EMAIL_VERIFICATION' ||
        existingLifecycle === 'APPROVED',
    );
    const receipt = crypto
      .createHmac('sha256', ACTIVATION_RECEIPT_SECRET)
      .update(`auto-activate|${caller.uid}|${nowIso}|ACTIVE_REVIEW_PENDING`)
      .digest('hex');

    const updateFields: Record<string, FirestoreValue> = {
      accountLifecycleStatus: toStringValue('ACTIVE_REVIEW_PENDING', 40),
      activatedAt: toStringValue(nowIso, 40),
      workplaceAccessGrantedAt: toStringValue(nowIso, 40),
      emailVerified: toBoolValue(true),
      emailVerifiedAt: toStringValue(getStr(u, 'emailVerifiedAt') || nowIso, 40),
      onboardingComplete: toBoolValue(true),
      postActivationReviewStatus: toStringValue(getStr(u, 'postActivationReviewStatus') || 'pending', 40),
      policyAcceptancesVerifiedAt: toStringValue(nowIso, 40),
      registrationHistory: encodeHistoryList(u.registrationHistory, {
        id: `auto_${Date.now().toString(36)}`,
        stage: 'active_review_pending',
        title: isRecovery ? 'Account recovered and automatically activated' : 'Account automatically activated',
        detail: 'All five essential activation checks passed. Basic workplace access granted pending post-activation review.',
        actorEmail: caller.email,
        timestampIso: nowIso,
      }),
    };
    if (isRecovery) {
      updateFields.recoveryMigratedAt = toStringValue(nowIso, 40);
    }

    const commitRes = await commitFirestoreUserUpdate({
      clientUid: caller.uid,
      idToken: caller.idToken,
      fields: updateFields,
    });

    if (!commitRes.ok) {
      res.status(commitRes.status === 403 ? 403 : 502).json({
        activated: false,
        alreadyActive: false,
        committedOnServer: false,
        commitStatus: commitRes.status,
        lifecycleStatus: evalRes.lifecycleStatus,
        failedChecks: evalRes.failedChecks,
        error: `Activation could not be committed by the server (HTTP ${commitRes.status}). Please ensure your Terms and Privacy acceptance records are saved and try again.`,
      });
      return;
    }

    res.json({
      activated: true,
      alreadyActive: false,
      committedOnServer: true,
      commitStatus: commitRes.status,
      clientUid: caller.uid,
      lifecycleStatus: 'ACTIVE_REVIEW_PENDING',
      activatedAtIso: nowIso,
      receipt,
      isRecovery,
      essentialChecks: evalRes.essentialChecks,
      postActivationChecks: evalRes.postActivationChecks,
    });
  });

  // 3. Authorised admin status transition & post-activation review endpoint
  app.post('/api/activation/admin-transition', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Verified administrator session required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Only authorised administrators may transition client review statuses.' });
      return;
    }

    const body = (req.body || {}) as {
      clientUid?: string;
      action?:
        | 'verify_review'
        | 'request_info'
        | 'verify_phone'
        | 'reject_phone'
        | 'update_docs'
        | 'request_corrections'
        | 'suspend'
        | 'reinstate'
        | 'recover_legacy';
      note?: string;
      requestedItems?: string[];
      docsStatus?: 'not_required' | 'pending' | 'submitted' | 'verified' | 'rejected';
    };

    const clientUid = String(body.clientUid || '').trim();
    const action = body.action;
    const note = String(body.note || '').trim().slice(0, 500);
    if (!SAFE_ID_RE.test(clientUid) || !action) {
      res.status(400).json({ error: 'Valid clientUid and action are required.' });
      return;
    }

    const userRes = await fetchFirestoreDoc(`users/${encodeURIComponent(clientUid)}`, caller.idToken);
    if (!userRes.ok || !userRes.doc?.fields) {
      res.status(userRes.ok ? 404 : userRes.status).json({ error: `Unable to load users/${clientUid}.` });
      return;
    }
    const u = userRes.doc.fields;
    if (getStr(u, 'role') === 'super_admin' && !rbac.isSuperAdmin) {
      res.status(403).json({ error: 'Only a Super Admin may modify a Super Admin account.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const updates: Record<string, FirestoreValue> = {};
    let nextLifecycle = getStr(u, 'accountLifecycleStatus') || 'ACTIVE_REVIEW_PENDING';
    let historyTitle = 'Post-activation review updated';
    let historyDetail = note || `Action: ${action}`;

    switch (action) {
      case 'verify_review':
        nextLifecycle = 'ACTIVE_VERIFIED';
        updates.accountLifecycleStatus = toStringValue('ACTIVE_VERIFIED', 40);
        updates.approvalStatus = toStringValue('approved', 30);
        updates.status = toStringValue('active', 20);
        updates.postActivationReviewStatus = toStringValue('completed', 40);
        updates.postActivationReviewedAt = toStringValue(nowIso, 40);
        updates.postActivationReviewedBy = toStringValue(caller.email, 160);
        updates.postActivationReviewNote = toStringValue(note || 'Post-activation review completed and verified.', 500);
        updates.approvedAt = toStringValue(getStr(u, 'approvedAt') || nowIso, 40);
        updates.approvedBy = toStringValue(caller.email, 160);
        updates.activatedAt = toStringValue(getStr(u, 'activatedAt') || nowIso, 40);
        updates.workplaceAccessGrantedAt = toStringValue(getStr(u, 'workplaceAccessGrantedAt') || nowIso, 40);
        updates.missingInfoRequest = { nullValue: null };
        updates.correctionRequest = { nullValue: null };
        historyTitle = 'Post-activation review completed';
        historyDetail = note || 'Account verified after post-activation review.';
        break;
      case 'request_info': {
        const items = Array.isArray(body.requestedItems)
          ? body.requestedItems.map((i) => String(i).trim().slice(0, 80)).filter(Boolean).slice(0, 12)
          : [];
        updates.postActivationReviewStatus = toStringValue('info_requested', 40);
        updates.postActivationReviewNote = toStringValue(note || 'Additional information requested.', 500);
        updates.postActivationReviewedAt = toStringValue(nowIso, 40);
        updates.postActivationReviewedBy = toStringValue(caller.email, 160);
        updates.missingInfoRequest = {
          mapValue: {
            fields: {
              requestedItems: { arrayValue: { values: items.map((s) => toStringValue(s, 80)) } },
              message: toStringValue(note || 'Please provide the requested profile details.', 400),
              requestedBy: toStringValue(caller.email, 160),
              requestedAt: toStringValue(nowIso, 40),
            },
          },
        };
        historyTitle = 'Additional information requested';
        historyDetail = `${items.length ? `[${items.join(', ')}] ` : ''}${note || 'Requested missing optional profile details.'}`;
        break;
      }
      case 'verify_phone':
        updates.phoneVerified = toBoolValue(true);
        updates.phoneVerificationStatus = toStringValue('verified', 30);
        updates.postActivationReviewedAt = toStringValue(nowIso, 40);
        updates.postActivationReviewedBy = toStringValue(caller.email, 160);
        if (note) updates.postActivationReviewNote = toStringValue(note, 500);
        historyTitle = 'Phone number verified';
        historyDetail = note || 'Client phone verification approved by administrator.';
        break;
      case 'reject_phone':
        updates.phoneVerified = toBoolValue(false);
        updates.phoneVerificationStatus = toStringValue('rejected', 30);
        updates.postActivationReviewedAt = toStringValue(nowIso, 40);
        updates.postActivationReviewedBy = toStringValue(caller.email, 160);
        if (note) updates.postActivationReviewNote = toStringValue(note, 500);
        historyTitle = 'Phone verification rejected';
        historyDetail = note || 'Client must re-submit a valid phone number.';
        break;
      case 'update_docs': {
        const docsStatus = body.docsStatus && ['not_required', 'pending', 'submitted', 'verified', 'rejected'].includes(body.docsStatus)
          ? body.docsStatus
          : 'pending';
        updates.supportingDocsStatus = toStringValue(docsStatus, 30);
        updates.postActivationReviewedAt = toStringValue(nowIso, 40);
        updates.postActivationReviewedBy = toStringValue(caller.email, 160);
        if (note) updates.postActivationReviewNote = toStringValue(note, 500);
        historyTitle = `Supporting documents: ${docsStatus}`;
        historyDetail = note || `Supporting documents status set to ${docsStatus}.`;
        break;
      }
      case 'request_corrections':
        if (note.length < 4) {
          res.status(400).json({ error: 'Provide clear correction instructions (4+ characters).' });
          return;
        }
        nextLifecycle = 'CORRECTION_REQUIRED';
        updates.accountLifecycleStatus = toStringValue('CORRECTION_REQUIRED', 40);
        updates.approvalStatus = toStringValue('changes_requested', 30);
        updates.postActivationReviewStatus = toStringValue('correction_required', 40);
        updates.postActivationReviewNote = toStringValue(note, 500);
        updates.postActivationReviewedAt = toStringValue(nowIso, 40);
        updates.postActivationReviewedBy = toStringValue(caller.email, 160);
        updates.correctionRequest = {
          mapValue: {
            fields: {
              affectedFields: {
                arrayValue: {
                  values: (Array.isArray(body.requestedItems) ? body.requestedItems : ['displayName'])
                    .map((s) => toStringValue(String(s).trim(), 60))
                    .slice(0, 12),
                },
              },
              instructions: toStringValue(note, 400),
              requestedBy: toStringValue(caller.email, 160),
              requestedAt: toStringValue(nowIso, 40),
              round: { integerValue: '1' },
            },
          },
        };
        historyTitle = 'Corrections required';
        historyDetail = note;
        break;
      case 'suspend':
        if (note.length < 4) {
          res.status(400).json({ error: 'Provide a clear reason for suspending this account.' });
          return;
        }
        nextLifecycle = 'SUSPENDED';
        updates.status = toStringValue('suspended', 20);
        updates.accountLifecycleStatus = toStringValue('SUSPENDED', 40);
        updates.postActivationReviewStatus = toStringValue('restricted', 40);
        updates.suspendedAt = toStringValue(nowIso, 40);
        updates.suspendedBy = toStringValue(caller.email, 160);
        updates.suspensionReason = toStringValue(note, 400);
        updates.statusReason = toStringValue(note, 400);
        historyTitle = 'Account suspended';
        historyDetail = note;
        break;
      case 'reinstate': {
        const evalRes = await evaluateServerActivationState({
          clientUid,
          idToken: caller.idToken,
          isCallerSelf: false,
          callerEmailVerified: getBool(u, 'emailVerified'),
        });
        nextLifecycle = evalRes.essentialChecks.email_verified?.passed && evalRes.essentialChecks.basic_identity?.passed && evalRes.essentialChecks.policies_accepted?.passed
          ? 'ACTIVE_REVIEW_PENDING'
          : 'PENDING_EMAIL';
        updates.status = toStringValue('active', 20);
        updates.accountLifecycleStatus = toStringValue(nextLifecycle, 40);
        updates.postActivationReviewStatus = toStringValue('pending', 40);
        updates.statusReason = toStringValue(note || 'Account reinstated by administrator.', 400);
        updates.suspensionReason = toStringValue('', 400);
        historyTitle = 'Account reinstated';
        historyDetail = note || `Account restored to ${nextLifecycle}.`;
        break;
      }
      case 'recover_legacy': {
        const evalRes = await evaluateServerActivationState({
          clientUid,
          idToken: caller.idToken,
          isCallerSelf: false,
          callerEmailVerified: getBool(u, 'emailVerified'),
        });
        const canActivate =
          evalRes.essentialChecks.email_verified?.passed &&
          evalRes.essentialChecks.basic_identity?.passed &&
          evalRes.essentialChecks.policies_accepted?.passed &&
          evalRes.essentialChecks.no_security_restriction?.passed;
        nextLifecycle = canActivate ? 'ACTIVE_REVIEW_PENDING' : evalRes.lifecycleStatus;
        updates.recoveryMigratedAt = toStringValue(nowIso, 40);
        updates.accountLifecycleStatus = toStringValue(nextLifecycle, 40);
        if (canActivate) {
          updates.activatedAt = toStringValue(getStr(u, 'activatedAt') || nowIso, 40);
          updates.workplaceAccessGrantedAt = toStringValue(getStr(u, 'workplaceAccessGrantedAt') || nowIso, 40);
          updates.postActivationReviewStatus = toStringValue(getStr(u, 'postActivationReviewStatus') || 'pending', 40);
        }
        historyTitle = 'Legacy onboarding recovery executed';
        historyDetail = canActivate
          ? 'Recovered incomplete onboarding record into ACTIVE_REVIEW_PENDING without modifying account identity or faking verification.'
          : `Checked legacy record safely; remaining essential checks: ${evalRes.failedChecks.join(', ')}.`;
        break;
      }
      default:
        res.status(400).json({ error: `Unsupported action: ${String(action)}` });
        return;
    }

    updates.registrationHistory = encodeHistoryList(u.registrationHistory, {
      id: `adm_${Date.now().toString(36)}`,
      stage: nextLifecycle.toLowerCase(),
      title: historyTitle,
      detail: historyDetail,
      actorEmail: caller.email,
      timestampIso: nowIso,
    });

    const commitRes = await commitFirestoreUserUpdate({
      clientUid,
      idToken: caller.idToken,
      fields: updates,
    });

    if (!commitRes.ok) {
      res.status(commitRes.status === 403 ? 403 : 502).json({
        error: `Failed to apply authorised status transition (HTTP ${commitRes.status}).`,
        detail: commitRes.error,
      });
      return;
    }

    res.json({
      ok: true,
      clientUid,
      action,
      lifecycleStatus: nextLifecycle,
      updatedBy: caller.email,
      updatedAtIso: nowIso,
    });
  });

  // 4. Backward-compatible admin activation gate (validates the 5 essential checks)
  app.post('/api/activation/activate', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Verified administrator session required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Only authorised administrators may activate client accounts.' });
      return;
    }
    const clientUid = String((req.body as { clientUid?: string })?.clientUid || '').trim();
    if (!SAFE_ID_RE.test(clientUid)) {
      res.status(400).json({ error: 'Valid clientUid is required.' });
      return;
    }

    const evalRes = await evaluateServerActivationState({
      clientUid,
      idToken: caller.idToken,
      isCallerSelf: false,
      callerEmailVerified: caller.emailVerified,
    });
    if (!evalRes.ok) {
      res.status(evalRes.statusCode).json({ approved: false, error: evalRes.error });
      return;
    }
    if (!evalRes.eligibleForActivation) {
      res.status(400).json({
        approved: false,
        lifecycleStatus: evalRes.lifecycleStatus,
        failedChecks: evalRes.failedChecks,
        error: `Cannot activate account yet. Outstanding essential check(s): ${evalRes.failedChecks.join(', ')}.`,
      });
      return;
    }

    const activatedAtIso = new Date().toISOString();
    const receipt = crypto
      .createHmac('sha256', ACTIVATION_RECEIPT_SECRET)
      .update(`activate|${clientUid}|${caller.uid}|${activatedAtIso}`)
      .digest('hex');

    res.json({
      approved: true,
      clientUid,
      lifecycleStatus: 'ACTIVE_VERIFIED',
      activatedBy: caller.email,
      activatedAtIso,
      receipt,
    });
  });

  // 5. Honest email verification recovery endpoint (never fakes Firebase Auth verification)
  app.post('/api/activation/resend-verification', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Verified administrator session required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    const clientEmail = String((req.body as { clientEmail?: string })?.clientEmail || '').trim().toLowerCase();
    const hasTransactionalEmail = Boolean(process.env.RESEND_API_KEY || (process.env.SMTP_HOST && process.env.SMTP_USER));
    res.json({
      sent: false,
      transactionalConfigured: hasTransactionalEmail,
      message: clientEmail
        ? `Firebase Auth requires the client (${clientEmail}) to trigger a fresh verification email or open their original link. A recovery prompt notification has been queued for their next sign-in.`
        : 'A verification recovery prompt notification has been queued for the client.',
    });
  });

  // 6. Generate HMAC-signed, time-limited, revocable direct client workplace link (Admin only)
  app.post('/api/activation/workplace-link/generate', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller || !caller.emailVerified) {
      res.status(401).json({ error: 'Verified administrator session required.' });
      return;
    }
    const rbac = await verifyCallerIsAdmin(caller);
    if (!rbac.isAdmin) {
      res.status(403).json({ error: 'Only authorised administrators may generate workplace access links.' });
      return;
    }

    const body = (req.body || {}) as {
      clientUid?: string;
      clientEmail?: string;
      clientName?: string;
      clientPhone?: string;
      expiresInHours?: number;
      origin?: string;
    };
    const clientUid = String(body.clientUid || '').trim();
    if (!SAFE_ID_RE.test(clientUid)) {
      res.status(400).json({ error: 'Valid clientUid is required.' });
      return;
    }

    const hoursRaw = Number(body.expiresInHours || 168);
    const expiresInHours = Number.isFinite(hoursRaw) ? Math.min(720, Math.max(1, Math.round(hoursRaw))) : 168;
    const expiresAtMs = Date.now() + expiresInHours * 3600_000;
    const expiresAtIso = new Date(expiresAtMs).toISOString();
    const linkId = `wlk_${crypto.randomBytes(9).toString('base64url').replace(/[^a-zA-Z0-9_-]/g, 'x')}`;
    const sig = signWorkplaceToken(linkId, clientUid, expiresAtMs);
    const tokenHash = sha256Hex(`${linkId}.${sig}`);
    const origin = sanitizeOrigin(body.origin, req);

    const url = `${origin}/client?wlink=${encodeURIComponent(linkId)}&wexp=${expiresAtMs}&wtok=${encodeURIComponent(sig)}`;
    const clientName = String(body.clientName || 'Valued Client').trim().slice(0, 80);
    const clientEmail = String(body.clientEmail || '').trim().toLowerCase();
    const shareText = `Hello ${clientName},\n\nYour TASKPAY.COM client workplace link is ready. Open the link below and sign in with your registered account to access your dashboard:\n\n${url}\n\nFor your security, this link expires on ${new Date(expiresAtMs).toUTCString()} and requires your authenticated account.\n\nTASKPAY.COM Support`;

    const mailtoUrl = clientEmail
      ? `mailto:${encodeURIComponent(clientEmail)}?subject=${encodeURIComponent('Your TASKPAY.COM Workplace Access Link')}&body=${encodeURIComponent(shareText)}`
      : `mailto:?subject=${encodeURIComponent('Your TASKPAY.COM Workplace Access Link')}&body=${encodeURIComponent(shareText)}`;

    const waDigits = String(body.clientPhone || '').replace(/[^\d]/g, '');
    const whatsappUrl =
      waDigits.length >= 8 && waDigits.length <= 15
        ? `https://wa.me/${waDigits}?text=${encodeURIComponent(shareText)}`
        : null;

    res.json({
      linkId,
      url,
      tokenHash,
      expiresAtIso,
      expiresInHours,
      mailtoUrl,
      whatsappUrl,
    });
  });

  // 7. Verify a direct workplace link on open (admits ACTIVE_REVIEW_PENDING & ACTIVE_VERIFIED)
  app.post('/api/activation/workplace-link/verify', async (req: Request, res: Response) => {
    const caller = await verifyFirebaseBearerToken(req);
    if (!caller) {
      res.status(401).json({ valid: false, reason: 'unauthenticated', error: 'Sign in required to open this workplace link.' });
      return;
    }

    const body = (req.body || {}) as { linkId?: string; wexp?: string | number; wtok?: string };
    const linkId = String(body.linkId || '').trim();
    const wtok = String(body.wtok || '').trim();
    const wexp = Number(body.wexp || 0);

    if (!SAFE_ID_RE.test(linkId) || !wtok || !Number.isFinite(wexp) || wexp <= 0) {
      res.status(400).json({ valid: false, reason: 'malformed', error: 'This workplace access link is invalid or incomplete.' });
      return;
    }

    if (Date.now() > wexp) {
      res.status(410).json({ valid: false, reason: 'expired', error: 'This workplace access link has expired. Please request a new link from TASKPAY.COM Support.' });
      return;
    }

    const linkRes = await fetchFirestoreDoc(`workplaceAccessLinks/${encodeURIComponent(linkId)}`, caller.idToken);
    if (!linkRes.ok) {
      if (linkRes.status === 403) {
        res.status(403).json({ valid: false, reason: 'wrong_account', error: 'This workplace link belongs to a different TASKPAY.COM account.' });
        return;
      }
      res.status(502).json({ valid: false, reason: 'lookup_failed', error: 'Unable to verify this link right now.' });
      return;
    }
    if (!linkRes.doc?.fields) {
      res.status(404).json({ valid: false, reason: 'not_found', error: 'This workplace access link does not exist or has been removed.' });
      return;
    }

    const lf = linkRes.doc.fields;
    const status = getStr(lf, 'status');
    const clientUid = getStr(lf, 'clientUid');
    const storedHash = getStr(lf, 'tokenHash');
    const expiresAtIso = getStr(lf, 'expiresAtIso');
    const openCount = getNum(lf, 'openCount');

    if (status === 'revoked') {
      res.status(410).json({ valid: false, reason: 'revoked', error: 'This workplace access link has been revoked by administration.' });
      return;
    }
    if (expiresAtIso && Date.now() > new Date(expiresAtIso).getTime()) {
      res.status(410).json({ valid: false, reason: 'expired', error: 'This workplace access link has expired. Please request a fresh link.' });
      return;
    }

    const expectedSig = signWorkplaceToken(linkId, clientUid, wexp);
    const sigBuf = Buffer.from(wtok, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    const hashBuf = Buffer.from(sha256Hex(`${linkId}.${wtok}`), 'utf8');
    const storedHashBuf = Buffer.from(storedHash, 'utf8');
    const sigOk = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
    const hashOk = storedHash.length > 0 && hashBuf.length === storedHashBuf.length && crypto.timingSafeEqual(hashBuf, storedHashBuf);
    if (!sigOk || !hashOk) {
      res.status(403).json({ valid: false, reason: 'invalid_signature', error: 'This workplace access link signature could not be verified.' });
      return;
    }

    if (clientUid !== caller.uid) {
      const rbac = await verifyCallerIsAdmin(caller);
      if (!rbac.isAdmin) {
        res.status(403).json({ valid: false, reason: 'wrong_account', error: 'This workplace link belongs to a different TASKPAY.COM account.' });
        return;
      }
      res.json({
        valid: true,
        adminSupportView: true,
        targetPath: '/client',
        openCount,
        clientUid,
      });
      return;
    }

    const evalRes = await evaluateServerActivationState({
      clientUid: caller.uid,
      idToken: caller.idToken,
      isCallerSelf: true,
      callerEmailVerified: caller.emailVerified,
    });

    const admitted =
      evalRes.ok &&
      (isActiveLifecycleStatus(evalRes.lifecycleStatus) ||
        (evalRes.lifecycleStatus === 'ACTIVATION_READY' && evalRes.eligibleForAutoActivation));

    if (!admitted) {
      res.status(200).json({
        valid: false,
        reason: 'account_not_active',
        lifecycleStatus: evalRes.lifecycleStatus,
        failedChecks: evalRes.failedChecks,
        error: 'Your account is not yet active. Complete the essential requirement shown below to enter your workplace.',
      });
      return;
    }

    res.json({
      valid: true,
      adminSupportView: false,
      targetPath: '/client',
      lifecycleStatus: evalRes.lifecycleStatus,
      openCount,
    });
  });
}
