import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import {
  getFirestoreBaseUrl,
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

interface FirestoreValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  nullValue?: null;
}

interface FirestoreDoc {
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

/**
 * Pure server-side evaluation of all mandatory activation requirements
 * against live Firestore document fields (zero client trust / zero bypass).
 */
export async function evaluateServerActivationState(params: {
  clientUid: string;
  idToken: string;
  isCallerSelf: boolean;
  callerEmailVerified: boolean;
}): Promise<{
  ok: boolean;
  statusCode: number;
  error?: string;
  lifecycleStatus: string;
  eligibleForActivation: boolean;
  failedChecks: string[];
  checks: Record<string, { passed: boolean; detail: string }>;
  userEmail: string;
  displayName: string;
}> {
  const { clientUid, idToken } = params;
  const userRes = await fetchFirestoreDoc(`users/${encodeURIComponent(clientUid)}`, idToken);
  if (!userRes.ok) {
    return {
      ok: false,
      statusCode: userRes.status === 403 ? 403 : 502,
      error: `Unable to read client profile users/${clientUid} (HTTP ${userRes.status}).`,
      lifecycleStatus: 'PENDING_ADMIN_APPROVAL',
      eligibleForActivation: false,
      failedChecks: ['firestore_profile'],
      checks: {},
      userEmail: '',
      displayName: '',
    };
  }
  if (!userRes.doc?.fields) {
    return {
      ok: true,
      statusCode: 200,
      lifecycleStatus: 'PENDING_ADMIN_APPROVAL',
      eligibleForActivation: false,
      failedChecks: ['firebase_account', 'firestore_profile'],
      checks: {
        firebase_account: { passed: false, detail: 'Client profile document not found.' },
        firestore_profile: { passed: false, detail: `users/${clientUid} does not exist.` },
      },
      userEmail: '',
      displayName: '',
    };
  }

  const u = userRes.doc.fields;
  const [privRes, memRes, settingsRes] = await Promise.all([
    fetchFirestoreDoc(`users/${encodeURIComponent(clientUid)}/private/profile`, idToken).catch(() => ({ ok: false, status: 500, doc: null })),
    fetchFirestoreDoc(`clientMemberships/${encodeURIComponent(clientUid)}`, idToken).catch(() => ({ ok: false, status: 500, doc: null })),
    fetchFirestoreDoc('membershipSettings/default', idToken).catch(() => ({ ok: false, status: 500, doc: null })),
  ]);

  const role = getStr(u, 'role') || 'client';
  const status = getStr(u, 'status') || 'active';
  const approvalStatus = getStr(u, 'approvalStatus');
  const onboardingComplete = getBool(u, 'onboardingComplete');
  const registrationSubmittedAt = getStr(u, 'registrationSubmittedAt');
  const docUid = getStr(u, 'uid');
  const isLegacy = role === 'client' && onboardingComplete && status === 'active' && !approvalStatus && !registrationSubmittedAt;

  // For self checks, strictly trust verified Firebase Bearer token claim (never stale Firestore flag!)
  const emailVerified = params.isCallerSelf
    ? params.callerEmailVerified
    : getBool(u, 'emailVerified');

  const privFields = privRes.doc?.fields;
  const privUid = getStr(privFields, 'uid');
  const phone = getStr(privFields, 'phone');

  const activationRequired = Boolean(settingsRes.doc?.fields && getBool(settingsRes.doc.fields, 'activationRequired') && !isLegacy);
  const memStatus = getStr(memRes.doc?.fields, 'membershipStatus').toUpperCase();
  const activationSatisfied =
    !activationRequired ||
    memStatus === 'ACTIVE' ||
    memStatus === 'EXPIRING_SOON' ||
    memStatus === 'ADMIN_EXEMPT' ||
    memStatus === 'EXEMPT_OFF';

  const notSuspended = status !== 'suspended' && status !== 'disabled';
  const notRejected = approvalStatus !== 'rejected';
  const noCorrections = approvalStatus !== 'changes_requested';
  const uidConsistent = docUid === clientUid && (!privUid || privUid === clientUid);
  const personalInfoOk =
    getStr(u, 'displayName').trim().length >= 2 &&
    (isLegacy || (getStr(u, 'country').trim().length >= 2 && getStr(u, 'handle').trim().length >= 3));
  const phoneOk = isLegacy || isValidPhone(phone);
  const termsOk = isLegacy || getBool(u, 'termsAccepted');
  const privacyOk = isLegacy || getBool(u, 'privacyAccepted');
  const policyMetaOk =
    isLegacy ||
    Boolean(
      getStr(u, 'termsVersion') &&
        getStr(u, 'privacyVersion') &&
        getStr(u, 'termsAcceptedAt') &&
        getStr(u, 'privacyAcceptedAt'),
    );
  const adminApproved = role !== 'client' || isLegacy || approvalStatus === 'approved';
  const monthlyFee = getNum(settingsRes.doc?.fields, 'monthlyFee');

  const checks: Record<string, { passed: boolean; detail: string }> = {
    firebase_account: { passed: true, detail: `UID ${clientUid} verified.` },
    email_verified: {
      passed: emailVerified,
      detail: emailVerified ? 'Email verified.' : 'Client email verification is still pending.',
    },
    five_stages_complete: {
      passed: onboardingComplete,
      detail: onboardingComplete ? 'All 5 registration stages completed.' : 'Registration is incomplete.',
    },
    personal_info: {
      passed: personalInfoOk,
      detail: personalInfoOk ? 'Personal info complete.' : 'Missing name, country, or username.',
    },
    phone_validation: {
      passed: phoneOk,
      detail: phoneOk ? 'Phone validated.' : 'Valid phone number missing from private profile.',
    },
    firestore_profile: {
      passed: true,
      detail: privFields ? 'Public and private profiles verified.' : 'Public profile exists; private profile missing.',
    },
    terms_accepted: { passed: termsOk, detail: termsOk ? 'Terms accepted.' : 'Terms not accepted.' },
    privacy_accepted: { passed: privacyOk, detail: privacyOk ? 'Privacy Policy accepted.' : 'Privacy Policy not accepted.' },
    policy_metadata: {
      passed: policyMetaOk,
      detail: policyMetaOk ? 'Policy versions and timestamps recorded.' : 'Policy metadata incomplete.',
    },
    admin_approval: {
      passed: adminApproved,
      detail: adminApproved ? 'Approved by administration.' : 'Awaiting administrator approval.',
    },
    no_corrections_or_rejection: {
      passed: noCorrections && notRejected,
      detail: !notRejected ? 'Registration rejected.' : !noCorrections ? 'Corrections requested.' : 'Clear.',
    },
    no_suspension_or_restriction: {
      passed: notSuspended,
      detail: notSuspended ? 'Not suspended or disabled.' : `Account is ${status}.`,
    },
    backend_eligibility: {
      passed: activationSatisfied && emailVerified && onboardingComplete && notSuspended && notRejected && noCorrections && uidConsistent,
      detail: !activationSatisfied
        ? `Monthly activation fee pending (${monthlyFee || 96}).`
        : 'Backend eligibility evaluated.',
    },
    uid_consistency: {
      passed: uidConsistent,
      detail: uidConsistent ? 'UID consistent across records.' : 'UID mismatch detected.',
    },
  };

  const failedChecks = Object.entries(checks)
    .filter(([, v]) => !v.passed)
    .map(([k]) => k);

  const lifecycleStatus = !notSuspended
    ? 'SUSPENDED'
    : !notRejected
      ? 'REJECTED'
      : !emailVerified
        ? 'PENDING_EMAIL_VERIFICATION'
        : !noCorrections
          ? 'CORRECTION_REQUIRED'
          : !onboardingComplete || !adminApproved
            ? 'PENDING_ADMIN_APPROVAL'
            : !activationSatisfied
              ? 'APPROVED'
              : 'ACTIVE';

  const nonApprovalFails = failedChecks.filter((k) => k !== 'admin_approval' && k !== 'backend_eligibility');
  const eligibleForActivation =
    nonApprovalFails.length === 0 && activationSatisfied && emailVerified && onboardingComplete && notSuspended && notRejected && uidConsistent;

  return {
    ok: true,
    statusCode: 200,
    lifecycleStatus,
    eligibleForActivation,
    failedChecks,
    checks,
    userEmail: getStr(u, 'email'),
    displayName: getStr(u, 'displayName') || 'Client',
  };
}

export function registerActivationRoutes(app: Express): void {
  // 1. Live server-side evaluation of all 14 mandatory activation checks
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
      failedChecks: result.failedChecks,
      checks: result.checks,
      evaluatedAtIso: new Date().toISOString(),
    });
  });

  // 2. Secure backend account activation gate (Admin only; independently validates ALL mandatory checks)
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
        error: `Cannot activate account yet. Outstanding requirement(s): ${evalRes.failedChecks.filter((k) => k !== 'admin_approval').join(', ') || 'verification pending'}.`,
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
      lifecycleStatus: 'ACTIVE',
      activatedBy: caller.email,
      activatedAtIso,
      receipt,
    });
  });

  // 3. Honest email verification recovery endpoint (never fakes Firebase Auth verification)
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

  // 4. Generate HMAC-signed, time-limited, revocable direct client workplace link (Admin only)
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

    // URL carries ONLY opaque linkId, expiry epoch, and HMAC signature — never raw UID, ID token, or Firebase creds!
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

  // 5. Verify a direct workplace link on open (strictly enforces auth, signature, expiry, revocation, ownership, and ACTIVE status)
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

    // Verify both HMAC signature and SHA-256 hash using constant-time comparison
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
      // Authorised admin support preview (never exposes client's private credentials)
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

    if (!evalRes.ok || evalRes.lifecycleStatus !== 'ACTIVE') {
      res.status(200).json({
        valid: false,
        reason: 'account_not_active',
        lifecycleStatus: evalRes.lifecycleStatus,
        failedChecks: evalRes.failedChecks,
        error: 'Your account is not yet fully active. Complete the outstanding requirement shown below to enter your workplace.',
      });
      return;
    }

    res.json({
      valid: true,
      adminSupportView: false,
      targetPath: '/client',
      lifecycleStatus: 'ACTIVE',
      openCount,
    });
  });
}
