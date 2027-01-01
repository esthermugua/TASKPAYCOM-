import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Request } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface AppletConfigFile {
  projectId?: string;
  firestoreDatabaseId?: string;
  apiKey?: string;
}

function readFallbackAppletConfig(): AppletConfigFile {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as AppletConfigFile;
    }
  } catch {
    // Ignore missing/unreadable fallback config on serverless runtimes
  }
  return {};
}

const fallbackCfg = readFallbackAppletConfig();

export function getFirebaseProjectId(): string {
  const fromEnv =
    (process.env.FIREBASE_PROJECT_ID || '').trim() ||
    (process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
  if (fromEnv) return fromEnv;
  return (fallbackCfg.projectId || '').trim();
}

export function getFirestoreDatabaseId(): string {
  const fromEnv =
    (process.env.FIREBASE_DATABASE_ID || '').trim() ||
    (process.env.VITE_FIREBASE_DATABASE_ID || '').trim();
  if (fromEnv) return fromEnv;
  // When overriding FIREBASE_PROJECT_ID via env for a new project without specifying
  // a named DB, default to "(default)" instead of inheriting the old DB ID.
  const envProjectId =
    (process.env.FIREBASE_PROJECT_ID || '').trim() ||
    (process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
  if (envProjectId && envProjectId !== (fallbackCfg.projectId || '').trim()) {
    return '(default)';
  }
  return (fallbackCfg.firestoreDatabaseId || '(default)').trim();
}

export function getFirebaseConfigSource(): 'env' | 'applet-config' | 'unconfigured' {
  const envProjectId =
    (process.env.FIREBASE_PROJECT_ID || '').trim() ||
    (process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
  if (envProjectId) return 'env';
  if ((fallbackCfg.projectId || '').trim()) return 'applet-config';
  return 'unconfigured';
}

export function getSuperAdminEmails(): Set<string> {
  const raw = (process.env.SUPER_ADMIN_EMAILS || '').trim();
  if (!raw) return new Set<string>();
  return new Set(
    raw
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter((item) => item.includes('@')),
  );
}

export function getFirestoreBaseUrl(): string {
  const projectId = getFirebaseProjectId();
  const dbId = getFirestoreDatabaseId();
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbId}/documents`;
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let certCache: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGoogleCerts(): Promise<Record<string, string>> {
  if (certCache && Date.now() < certCache.expiresAt) {
    return certCache.certs;
  }
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    throw new Error('Unable to fetch Firebase public signing certificates.');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/);
  const ttlMs = maxAgeMatch ? Math.max(300, Number(maxAgeMatch[1])) * 1000 : 3600_000;
  certCache = { certs, expiresAt: Date.now() + ttlMs };
  return certs;
}

function decodeBase64Url(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

export interface VerifiedFirebaseCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
  isEnvSuperAdmin: boolean;
  customRole?: string;
}

/**
 * Verifies a Firebase Auth ID Token (RS256) against Google's public x509 certs
 * for the active FIREBASE_PROJECT_ID. Requires no IAM privileges.
 */
export async function verifyFirebaseBearerToken(req: Request): Promise<VerifiedFirebaseCaller | null> {
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;

  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(decodeBase64Url(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(decodeBase64Url(parts[1]).toString('utf8')) as {
      iss?: string;
      aud?: string;
      sub?: string;
      user_id?: string;
      email?: string;
      email_verified?: boolean;
      exp?: number;
      iat?: number;
      role?: string;
    };

    if (header.alg !== 'RS256' || !header.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp <= nowSec) return null;
    if (payload.iat && payload.iat > nowSec + 300) return null;
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;

    const uid = payload.sub || payload.user_id || '';
    if (!uid) return null;

    const certs = await getGoogleCerts();
    const pem = certs[header.kid];
    if (!pem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const valid = verifier.verify(pem, decodeBase64Url(parts[2]));
    if (!valid) return null;

    const email = String(payload.email || '').trim().toLowerCase();
    const emailVerified = Boolean(payload.email_verified);
    const superAdminEmails = getSuperAdminEmails();

    return {
      uid,
      email,
      emailVerified,
      idToken: token,
      isEnvSuperAdmin: emailVerified && superAdminEmails.has(email),
      customRole: typeof payload.role === 'string' ? payload.role : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Checks whether the verified caller holds an active admin/super_admin role
 * via verified env SUPER_ADMIN_EMAILS, trusted custom claim, or the user's
 * own Firestore record read using the caller's ID token (so Firestore rules
 * remain enforced without needing a service account key).
 */
export async function verifyCallerIsAdmin(caller: VerifiedFirebaseCaller): Promise<{
  isAdmin: boolean;
  isSuperAdmin: boolean;
  role: 'client' | 'staff' | 'admin' | 'super_admin';
  permissions: string[];
  status: string;
  displayName: string;
}> {
  if (!caller.emailVerified) {
    return { isAdmin: false, isSuperAdmin: false, role: 'client', permissions: [], status: 'unverified', displayName: '' };
  }
  if (caller.isEnvSuperAdmin || caller.customRole === 'super_admin') {
    return {
      isAdmin: true,
      isSuperAdmin: true,
      role: 'super_admin',
      permissions: ['manage_support', 'moderate_reviews', 'manage_tasks', 'manage_finance', 'view_reports', 'manage_clients', 'review_assigned_clients', 'activate_any_client'],
      status: 'active',
      displayName: caller.email.split('@')[0] || 'Super Admin',
    };
  }
  if (caller.customRole === 'admin') {
    return {
      isAdmin: true,
      isSuperAdmin: false,
      role: 'admin',
      permissions: ['manage_support', 'moderate_reviews', 'manage_tasks', 'manage_finance', 'view_reports', 'manage_clients', 'review_assigned_clients', 'activate_any_client'],
      status: 'active',
      displayName: caller.email.split('@')[0] || 'Admin',
    };
  }

  try {
    const baseUrl = getFirestoreBaseUrl();
    const headers = { Authorization: `Bearer ${caller.idToken}` };
    const [userRes, adminRes] = await Promise.all([
      fetch(`${baseUrl}/users/${encodeURIComponent(caller.uid)}`, { headers }),
      fetch(`${baseUrl}/admins/${encodeURIComponent(caller.uid)}`, { headers }),
    ]);

    let displayName = caller.email.split('@')[0] || 'User';
    let permissions: string[] = [];
    let status = 'pending';
    let userRole = 'client';

    if (userRes.ok) {
      const userDoc = (await userRes.json()) as {
        fields?: {
          role?: { stringValue?: string };
          status?: { stringValue?: string };
          displayName?: { stringValue?: string };
          permissions?: { arrayValue?: { values?: Array<{ stringValue?: string }> } };
        };
      };
      userRole = userDoc.fields?.role?.stringValue || 'client';
      status = userDoc.fields?.status?.stringValue || 'pending';
      displayName = userDoc.fields?.displayName?.stringValue || displayName;
      permissions = (userDoc.fields?.permissions?.arrayValue?.values || [])
        .map((v) => v.stringValue || '')
        .filter(Boolean);
    }

    if (adminRes.ok) {
      const adminDoc = (await adminRes.json()) as {
        fields?: { role?: { stringValue?: string } };
      };
      const adminRole = adminDoc.fields?.role?.stringValue || 'admin';
      if (adminRole === 'super_admin') {
        return { isAdmin: true, isSuperAdmin: true, role: 'super_admin', permissions, status: 'active', displayName };
      }
      if (adminRole === 'admin') {
        return { isAdmin: true, isSuperAdmin: false, role: 'admin', permissions, status: 'active', displayName };
      }
    }

    if (status === 'active') {
      if (userRole === 'super_admin') {
        return { isAdmin: true, isSuperAdmin: true, role: 'super_admin', permissions, status, displayName };
      }
      if (userRole === 'admin') {
        return { isAdmin: true, isSuperAdmin: false, role: 'admin', permissions, status, displayName };
      }
      if (userRole === 'staff') {
        return { isAdmin: false, isSuperAdmin: false, role: 'staff', permissions, status, displayName };
      }
    }
    return { isAdmin: false, isSuperAdmin: false, role: 'client', permissions: [], status, displayName };
  } catch {
    // Fail closed on lookup error
  }

  return { isAdmin: false, isSuperAdmin: false, role: 'client', permissions: [], status: 'unknown', displayName: '' };
}
