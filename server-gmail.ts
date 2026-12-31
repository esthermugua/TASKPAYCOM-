import type { Express, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseWebConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

import {
  getFirestoreBaseUrl,
  getSuperAdminEmails,
} from './server-firebase-config';

const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
const fallbackCfg = fs.existsSync(configPath)
  ? (JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseWebConfig)
  : ({} as FirebaseWebConfig);
const FIREBASE_WEB_API_KEY =
  (process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || fallbackCfg.apiKey || '').trim();
const FIRESTORE_BASE = getFirestoreBaseUrl();
const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
  role: 'client' | 'staff' | 'admin' | 'super_admin';
  status: string;
  isSuperAdmin: boolean;
}

interface MailboxMeta {
  id: string;
  email: string;
  displayName: string;
  department: string;
  accountType: 'central' | 'departmental';
  disabled: boolean;
  assignedAdmins: string[];
  assignedStaff: string[];
  permissionsByUid: Record<string, string[]>;
  lastHistoryId: string;
}

interface FirestoreValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  arrayValue?: { values?: FirestoreValue[] };
  mapValue?: { fields?: Record<string, FirestoreValue> };
}

function fromFsValue(val?: FirestoreValue): unknown {
  if (!val) return undefined;
  if (val.stringValue !== undefined) return val.stringValue;
  if (val.booleanValue !== undefined) return val.booleanValue;
  if (val.integerValue !== undefined) return Number(val.integerValue);
  if (val.doubleValue !== undefined) return Number(val.doubleValue);
  if (val.arrayValue) return (val.arrayValue.values || []).map((v) => fromFsValue(v));
  if (val.mapValue) {
    const out: Record<string, unknown> = {};
    const fields = val.mapValue.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFsValue(v);
    }
    return out;
  }
  return undefined;
}

function sanitizeHeader(raw: string): string {
  return String(raw || '').replace(/[\r\n]+/g, ' ').trim();
}

function sanitizeFilename(raw: string): string {
  return String(raw || 'attachment')
    .replace(/["\\\r\n;]/g, '_')
    .slice(0, 120);
}

function isValidMailboxId(id: string): boolean {
  return /^[a-zA-Z0-9_\-]{1,128}$/.test(id);
}

function isValidGmailId(id: string): boolean {
  return /^[a-zA-Z0-9_\-]{1,180}$/.test(id);
}

function encodeBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(encoded: string): string {
  try {
    const norm = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const pad = norm + '='.repeat((4 - (norm.length % 4)) % 4);
    return Buffer.from(pad, 'base64').toString('utf-8');
  } catch {
    return '';
  }
}

interface GmailHeader {
  name: string;
  value: string;
}

interface GmailPart {
  partId?: string;
  filename?: string;
  mimeType?: string;
  body?: { attachmentId?: string; data?: string; size?: number };
  parts?: GmailPart[];
}

interface GmailApiMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: {
    mimeType?: string;
    headers?: GmailHeader[];
    body?: { attachmentId?: string; data?: string; size?: number };
    parts?: GmailPart[];
  };
}

function getHeader(headers: GmailHeader[] | undefined, name: string): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  return headers.find((h) => h.name.toLowerCase() === target)?.value || '';
}

function extractBodyAndAttachments(
  payload?: GmailApiMessage['payload'],
  attachments: { attachmentId: string; filename: string; mimeType: string; size: number }[] = [],
): { plainText: string; htmlFallback: string } {
  let plainText = '';
  let htmlFallback = '';
  if (!payload) return { plainText, htmlFallback };

  const walk = (part: GmailPart) => {
    if (part.filename && part.body?.attachmentId) {
      attachments.push({
        attachmentId: part.body.attachmentId,
        filename: part.filename,
        mimeType: part.mimeType || 'application/octet-stream',
        size: Number(part.body.size || 0),
      });
    }
    if (part.mimeType === 'text/plain' && part.body?.data && !plainText) {
      plainText = decodeBase64Url(part.body.data);
    } else if (part.mimeType === 'text/html' && part.body?.data && !htmlFallback) {
      htmlFallback = decodeBase64Url(part.body.data);
    }
    if (part.parts && part.parts.length > 0) {
      for (const child of part.parts) walk(child);
    }
  };

  walk(payload);

  if (!plainText && payload.body?.data && (!payload.parts || payload.parts.length === 0)) {
    plainText = decodeBase64Url(payload.body.data);
  }
  return { plainText, htmlFallback };
}

function htmlToSafeText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function parseMessage(
  msg: GmailApiMessage,
  mailbox: Pick<MailboxMeta, 'id' | 'email' | 'displayName'>,
  draftId?: string,
) {
  const headers = msg.payload?.headers;
  const labelIds = msg.labelIds || [];
  const attachments: { attachmentId: string; filename: string; mimeType: string; size: number }[] = [];
  const { plainText, htmlFallback } = extractBodyAndAttachments(msg.payload, attachments);
  const internalDateMs = Number(msg.internalDate || 0);
  const dateStr =
    internalDateMs > 0
      ? new Date(internalDateMs).toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : getHeader(headers, 'Date');

  const bodyText =
    plainText.trim() ||
    (htmlFallback ? htmlToSafeText(htmlFallback) : '') ||
    msg.snippet ||
    '(No plain-text content available.)';

  return {
    id: msg.id,
    threadId: msg.threadId,
    mailboxId: mailbox.id,
    mailboxEmail: mailbox.email,
    mailboxName: mailbox.displayName,
    labelIds,
    unread: labelIds.includes('UNREAD'),
    starred: labelIds.includes('STARRED'),
    important: labelIds.includes('IMPORTANT'),
    from: getHeader(headers, 'From') || 'Unknown sender',
    to: getHeader(headers, 'To') || '',
    cc: getHeader(headers, 'Cc') || '',
    bcc: getHeader(headers, 'Bcc') || '',
    subject: getHeader(headers, 'Subject') || '(No subject)',
    date: dateStr,
    internalDateMs,
    snippet: msg.snippet || '',
    bodyText,
    messageIdHeader: getHeader(headers, 'Message-ID'),
    attachments,
    ...(draftId ? { draftId } : {}),
  };
}

function buildMimeMessage(params: {
  from: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  attachments?: { filename: string; mimeType: string; contentBase64: string }[];
}): string {
  const headers: string[] = [
    `From: ${sanitizeHeader(params.from)}`,
    `To: ${sanitizeHeader(params.to)}`,
  ];
  if (params.cc?.trim()) headers.push(`Cc: ${sanitizeHeader(params.cc)}`);
  if (params.bcc?.trim()) headers.push(`Bcc: ${sanitizeHeader(params.bcc)}`);
  headers.push(`Subject: =?UTF-8?B?${Buffer.from(sanitizeHeader(params.subject), 'utf-8').toString('base64')}?=`);
  headers.push('MIME-Version: 1.0');
  if (params.inReplyTo?.trim()) {
    const cleanRef = sanitizeHeader(params.inReplyTo);
    headers.push(`In-Reply-To: ${cleanRef}`);
    headers.push(`References: ${cleanRef}`);
  }

  const atts = (params.attachments || []).filter((a) => a.contentBase64 && a.filename);
  if (atts.length === 0) {
    headers.push('Content-Type: text/plain; charset="UTF-8"');
    headers.push('Content-Transfer-Encoding: base64');
    return `${headers.join('\r\n')}\r\n\r\n${Buffer.from(params.body, 'utf-8').toString('base64')}`;
  }

  const boundary = `taskpaycom_${crypto.randomBytes(12).toString('hex')}`;
  headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
  const parts: string[] = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(params.body, 'utf-8').toString('base64'),
  ];

  for (const att of atts) {
    const safeMime = /^[a-zA-Z0-9.+\-]+\/[a-zA-Z0-9.+\-]+$/.test(att.mimeType)
      ? att.mimeType
      : 'application/octet-stream';
    const safeName = sanitizeFilename(att.filename);
    parts.push(`--${boundary}`);
    parts.push(`Content-Type: ${safeMime}; name="${safeName}"`);
    parts.push('Content-Transfer-Encoding: base64');
    parts.push(`Content-Disposition: attachment; filename="${safeName}"`);
    parts.push('');
    parts.push(att.contentBase64.replace(/\s+/g, ''));
  }
  parts.push(`--${boundary}--`);
  return `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`;
}

async function verifyFirebaseCaller(req: Request): Promise<VerifiedCaller | null> {
  const idToken = String(req.headers['x-firebase-id-token'] || '').trim();
  if (!idToken) return null;

  const lookupRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    },
  );
  if (!lookupRes.ok) return null;
  const lookupData = (await lookupRes.json()) as {
    users?: { localId: string; email?: string; emailVerified?: boolean }[];
  };
  const authUser = lookupData.users?.[0];
  if (!authUser || !authUser.localId) return null;

  const uid = authUser.localId;
  const email = (authUser.email || '').trim().toLowerCase();
  const emailVerified = authUser.emailVerified === true;
  if (!emailVerified) return null;

  const userRes = await fetch(`${FIRESTORE_BASE}/users/${encodeURIComponent(uid)}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const superAdmins = getSuperAdminEmails();
  const isEnvSuperAdmin = superAdmins.has(email);
  let role: VerifiedCaller['role'] = isEnvSuperAdmin ? 'super_admin' : 'client';
  let status = 'active';
  if (userRes.ok) {
    const docData = (await userRes.json()) as { fields?: Record<string, FirestoreValue> };
    const fields = docData.fields || {};
    const fsRole = fromFsValue(fields.role) as VerifiedCaller['role'] | undefined;
    const fsStatus = fromFsValue(fields.status) as string | undefined;
    if (fsRole) role = isEnvSuperAdmin ? 'super_admin' : fsRole;
    if (fsStatus) status = fsStatus;
  }

  return {
    uid,
    email,
    emailVerified,
    idToken,
    role,
    status,
    isSuperAdmin: role === 'super_admin' || isEnvSuperAdmin,
  };
}

async function fetchAuthorizedMailbox(
  caller: VerifiedCaller,
  mailboxId: string,
  requiredPermission: string,
): Promise<{ mailbox?: MailboxMeta; status?: number; error?: string }> {
  if (!isValidMailboxId(mailboxId)) {
    return { status: 400, error: 'Invalid mailbox identifier.' };
  }
  if (caller.status !== 'active') {
    return { status: 403, error: 'Account is not active.' };
  }
  if (caller.role === 'client') {
    return { status: 403, error: 'Clients cannot access organizational mailboxes.' };
  }

  const res = await fetch(`${FIRESTORE_BASE}/mailboxes/${encodeURIComponent(mailboxId)}`, {
    headers: { Authorization: `Bearer ${caller.idToken}` },
  });
  if (res.status === 403) {
    return { status: 403, error: 'Access denied: you are not assigned to this mailbox.' };
  }
  if (res.status === 404) {
    return { status: 404, error: 'Mailbox record not found.' };
  }
  if (!res.ok) {
    return { status: 502, error: 'Unable to verify mailbox authorization.' };
  }

  const data = (await res.json()) as { fields?: Record<string, FirestoreValue> };
  const f = data.fields || {};
  const mailbox: MailboxMeta = {
    id: String(fromFsValue(f.id) || mailboxId),
    email: String(fromFsValue(f.email) || '').toLowerCase(),
    displayName: String(fromFsValue(f.displayName) || mailboxId),
    department: String(fromFsValue(f.department) || ''),
    accountType: fromFsValue(f.accountType) === 'central' ? 'central' : 'departmental',
    disabled: Boolean(fromFsValue(f.disabled)),
    assignedAdmins: Array.isArray(fromFsValue(f.assignedAdmins))
      ? (fromFsValue(f.assignedAdmins) as string[])
      : [],
    assignedStaff: Array.isArray(fromFsValue(f.assignedStaff))
      ? (fromFsValue(f.assignedStaff) as string[])
      : [],
    permissionsByUid: (fromFsValue(f.permissionsByUid) as Record<string, string[]>) || {},
    lastHistoryId: String(fromFsValue(f.lastHistoryId) || ''),
  };

  if (caller.isSuperAdmin) {
    return { mailbox };
  }

  if (mailbox.disabled) {
    return { status: 403, error: 'This mailbox is temporarily disabled by Super Admin.' };
  }

  const isAssigned =
    mailbox.assignedAdmins.includes(caller.uid) || mailbox.assignedStaff.includes(caller.uid);
  if (!isAssigned) {
    return { status: 403, error: 'Cross-mailbox access denied: not assigned to this mailbox.' };
  }

  const userPerms = Array.isArray(mailbox.permissionsByUid[caller.uid])
    ? mailbox.permissionsByUid[caller.uid]
    : [];
  if (requiredPermission && !userPerms.includes(requiredPermission)) {
    return {
      status: 403,
      error: `Permission denied: "${requiredPermission}" is not granted on this mailbox.`,
    };
  }
  return { mailbox };
}

function getGmailBearer(req: Request): string | null {
  const auth = String(req.headers.authorization || '').trim();
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  const token = auth.slice(7).trim();
  return token.length > 20 ? token : null;
}

async function verifyGmailTokenIdentity(
  accessToken: string,
  expectedEmail: string,
): Promise<{ ok: boolean; email?: string; historyId?: string; status?: number; error?: string }> {
  const res = await fetch(`${GMAIL_API}/profile`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) {
    return { ok: false, status: 401, error: 'Gmail access token expired. Reauthorize this mailbox.' };
  }
  if (!res.ok) {
    return { ok: false, status: res.status, error: 'Unable to verify Gmail account identity.' };
  }
  const data = (await res.json()) as { emailAddress?: string; historyId?: string };
  const actualEmail = (data.emailAddress || '').trim().toLowerCase();
  if (expectedEmail && actualEmail !== expectedEmail.toLowerCase()) {
    return {
      ok: false,
      status: 403,
      error: `Mailbox identity mismatch: token belongs to ${actualEmail}, expected ${expectedEmail}.`,
    };
  }
  return { ok: true, email: actualEmail, historyId: data.historyId || '' };
}

async function appendEmailAudit(
  caller: VerifiedCaller,
  entry: {
    mailboxId: string;
    mailboxEmail: string;
    action: string;
    recipient?: string;
    subject?: string;
    gmailMessageId?: string;
    result: 'success' | 'failed' | 'denied';
    errorMessage?: string;
  },
) {
  try {
    const id = `eaud_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const nowIso = new Date().toISOString();
    await fetch(`${FIRESTORE_BASE}/emailAuditLogs?documentId=${encodeURIComponent(id)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${caller.idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          id: { stringValue: id },
          actorUid: { stringValue: caller.uid },
          actorEmail: { stringValue: caller.email.slice(0, 160) },
          mailboxId: { stringValue: (entry.mailboxId || '').slice(0, 128) },
          mailboxEmail: { stringValue: (entry.mailboxEmail || '').slice(0, 160) },
          action: { stringValue: entry.action.slice(0, 80) },
          recipient: { stringValue: (entry.recipient || '').slice(0, 200) },
          subject: { stringValue: (entry.subject || '').slice(0, 200) },
          gmailMessageId: { stringValue: (entry.gmailMessageId || '').slice(0, 128) },
          result: { stringValue: entry.result },
          errorMessage: { stringValue: (entry.errorMessage || '').slice(0, 400) },
          createdAt: { timestampValue: nowIso },
        },
      }),
    });
  } catch {
    // Do not break user requests if audit append fails transiently
  }
}

async function guardMailboxRequest(
  req: Request,
  res: Response,
  requiredPermission: string,
  requireGmailToken = true,
): Promise<{
  caller: VerifiedCaller;
  mailbox: MailboxMeta;
  gmailToken: string;
  actualHistoryId: string;
} | null> {
  const caller = await verifyFirebaseCaller(req);
  if (!caller) {
    res.status(401).json({ error: 'Authentication required. Sign in with a verified TASKPAYCOM account.' });
    return null;
  }

  const mailboxId = String(req.params.mailboxId || '').trim();
  const mbResult = await fetchAuthorizedMailbox(caller, mailboxId, requiredPermission);
  if (!mbResult.mailbox) {
    void appendEmailAudit(caller, {
      mailboxId,
      mailboxEmail: '',
      action: `ACCESS_${requiredPermission.toUpperCase()}`,
      result: 'denied',
      errorMessage: mbResult.error || 'Forbidden',
    });
    res.status(mbResult.status || 403).json({ error: mbResult.error || 'Mailbox access denied.' });
    return null;
  }

  let gmailToken = '';
  let actualHistoryId = '';
  if (requireGmailToken) {
    const token = getGmailBearer(req);
    if (!token) {
      res.status(401).json({ error: 'Missing Gmail OAuth access token for this mailbox.' });
      return null;
    }
    const idCheck = await verifyGmailTokenIdentity(token, mbResult.mailbox.email);
    if (!idCheck.ok) {
      void appendEmailAudit(caller, {
        mailboxId: mbResult.mailbox.id,
        mailboxEmail: mbResult.mailbox.email,
        action: 'TOKEN_VERIFY',
        result: idCheck.status === 403 ? 'denied' : 'failed',
        errorMessage: idCheck.error || 'Token verification failed',
      });
      res.status(idCheck.status || 401).json({ error: idCheck.error });
      return null;
    }
    gmailToken = token;
    actualHistoryId = idCheck.historyId || '';
  }

  return { caller, mailbox: mbResult.mailbox, gmailToken, actualHistoryId };
}

export function registerGmailRoutes(app: Express) {
  app.get('/api/gmail/health', (_req, res) => {
    res.json({
      ok: true,
      mode: 'hybrid_client_authorized_proxy',
      pubsubConfigured: Boolean(process.env.GMAIL_PUBSUB_TOPIC),
      kmsManagedRefreshTokens: false,
      note: 'Tokens are authorized independently per mailbox via Google Identity Services, held in memory only, and verified server-side on every request.',
    });
  });

  // List & search messages in a mailbox folder
  app.post('/api/gmail/mailboxes/:mailboxId/messages', async (req, res) => {
    const { folder, labelId, query: searchQ, pageToken, maxResults } = req.body as {
      folder?: string;
      labelId?: string;
      query?: string;
      pageToken?: string;
      maxResults?: number;
    };
    const requiredPerm = folder === 'sent' ? 'view_sent' : folder === 'drafts' ? 'manage_drafts' : 'view_inbox';
    const ctx = await guardMailboxRequest(req, res, requiredPerm, true);
    if (!ctx) return;

    try {
      const limit = Math.max(1, Math.min(25, Number(maxResults) || 18));
      if (folder === 'drafts') {
        const dListUrl = new URL(`${GMAIL_API}/drafts`);
        dListUrl.searchParams.set('maxResults', String(limit));
        if (pageToken) dListUrl.searchParams.set('pageToken', pageToken);
        const listRes = await fetch(dListUrl.toString(), {
          headers: { Authorization: `Bearer ${ctx.gmailToken}` },
        });
        if (!listRes.ok) {
          res.status(listRes.status).json({ error: `Gmail drafts error (${listRes.status}).` });
          return;
        }
        const listData = (await listRes.json()) as {
          drafts?: { id: string; message?: { id: string } }[];
          nextPageToken?: string;
        };
        const drafts = listData.drafts || [];
        const details = await Promise.all(
          drafts.map(async (d) => {
            const r = await fetch(`${GMAIL_API}/drafts/${encodeURIComponent(d.id)}?format=full`, {
              headers: { Authorization: `Bearer ${ctx.gmailToken}` },
            });
            if (!r.ok) return null;
            const dj = (await r.json()) as { id: string; message?: GmailApiMessage };
            if (!dj.message) return null;
            return parseMessage(dj.message, ctx.mailbox, dj.id);
          }),
        );
        res.json({
          messages: details.filter(Boolean),
          nextPageToken: listData.nextPageToken || null,
          historyId: ctx.actualHistoryId,
        });
        return;
      }

      const folderQueryMap: Record<string, string> = {
        all_inboxes: 'in:inbox',
        inbox: 'in:inbox',
        sent: 'in:sent',
        starred: 'is:starred',
        important: 'is:important',
        archived: '-in:inbox -in:sent -in:drafts -in:spam -in:trash',
        trash: 'in:trash',
        spam: 'in:spam',
        all_mail: 'in:anywhere -in:spam -in:trash',
      };
      const parts: string[] = [];
      if (labelId && isValidGmailId(labelId)) {
        // use labelIds parameter directly
      } else if (folder && folderQueryMap[folder]) {
        parts.push(folderQueryMap[folder]);
      }
      if (searchQ && typeof searchQ === 'string' && searchQ.trim()) {
        parts.push(searchQ.trim().slice(0, 200));
      }

      const url = new URL(`${GMAIL_API}/messages`);
      url.searchParams.set('maxResults', String(limit));
      if (labelId && isValidGmailId(labelId)) url.searchParams.set('labelIds', labelId);
      if (parts.length > 0) url.searchParams.set('q', parts.join(' '));
      if (pageToken && typeof pageToken === 'string') url.searchParams.set('pageToken', pageToken);

      const listRes = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${ctx.gmailToken}` },
      });
      if (!listRes.ok) {
        const text = await listRes.text();
        res.status(listRes.status).json({ error: `Gmail list error (${listRes.status}): ${text.slice(0, 160)}` });
        return;
      }
      const listData = (await listRes.json()) as {
        messages?: { id: string; threadId: string }[];
        nextPageToken?: string;
      };
      const ids = listData.messages || [];
      if (ids.length === 0) {
        res.json({ messages: [], nextPageToken: null, historyId: ctx.actualHistoryId });
        return;
      }

      const detailList = await Promise.all(
        ids.map(async (item) => {
          const r = await fetch(`${GMAIL_API}/messages/${encodeURIComponent(item.id)}?format=full`, {
            headers: { Authorization: `Bearer ${ctx.gmailToken}` },
          });
          if (!r.ok) return null;
          const m = (await r.json()) as GmailApiMessage;
          return parseMessage(m, ctx.mailbox);
        }),
      );

      res.json({
        messages: detailList.filter(Boolean),
        nextPageToken: listData.nextPageToken || null,
        historyId: ctx.actualHistoryId,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to fetch mailbox messages.' });
    }
  });

  // Get full threaded conversation
  app.get('/api/gmail/mailboxes/:mailboxId/threads/:threadId', async (req, res) => {
    const ctx = await guardMailboxRequest(req, res, 'read_messages', true);
    if (!ctx) return;

    const threadId = String(req.params.threadId || '');
    if (!isValidGmailId(threadId)) {
      res.status(400).json({ error: 'Invalid thread identifier.' });
      return;
    }

    try {
      const tRes = await fetch(`${GMAIL_API}/threads/${encodeURIComponent(threadId)}?format=full`, {
        headers: { Authorization: `Bearer ${ctx.gmailToken}` },
      });
      if (!tRes.ok) {
        res.status(tRes.status).json({ error: `Unable to load conversation thread (${tRes.status}).` });
        return;
      }
      const threadData = (await tRes.json()) as { id: string; messages?: GmailApiMessage[] };
      const parsed = (threadData.messages || []).map((m) => parseMessage(m, ctx.mailbox));
      res.json({ id: threadData.id, messages: parsed });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Thread load error.' });
    }
  });

  // Fetch attachment safely as base64
  app.get('/api/gmail/mailboxes/:mailboxId/messages/:messageId/attachments/:attachmentId', async (req, res) => {
    const ctx = await guardMailboxRequest(req, res, 'read_messages', true);
    if (!ctx) return;
    const messageId = String(req.params.messageId || '');
    const attachmentId = String(req.params.attachmentId || '');
    if (!isValidGmailId(messageId) || !attachmentId || attachmentId.length > 400) {
      res.status(400).json({ error: 'Invalid message or attachment identifier.' });
      return;
    }
    try {
      const aRes = await fetch(
        `${GMAIL_API}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
        { headers: { Authorization: `Bearer ${ctx.gmailToken}` } },
      );
      if (!aRes.ok) {
        res.status(aRes.status).json({ error: `Attachment fetch failed (${aRes.status}).` });
        return;
      }
      const data = (await aRes.json()) as { data?: string; size?: number };
      const stdBase64 = (data.data || '').replace(/-/g, '+').replace(/_/g, '/');
      res.json({ dataBase64: stdBase64, size: data.size || 0 });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Attachment error.' });
    }
  });

  // List labels
  app.get('/api/gmail/mailboxes/:mailboxId/labels', async (req, res) => {
    const ctx = await guardMailboxRequest(req, res, 'view_inbox', true);
    if (!ctx) return;
    try {
      const lRes = await fetch(`${GMAIL_API}/labels`, {
        headers: { Authorization: `Bearer ${ctx.gmailToken}` },
      });
      if (!lRes.ok) {
        res.status(lRes.status).json({ error: `Unable to load labels (${lRes.status}).` });
        return;
      }
      const data = (await lRes.json()) as {
        labels?: { id: string; name: string; type: 'system' | 'user' }[];
      };
      const allLabels = data.labels || [];
      const userLabels = allLabels.filter((l) => l.type === 'user');
      // Fetch unread counts for INBOX label
      let inboxUnread = 0;
      const inboxRes = await fetch(`${GMAIL_API}/labels/INBOX`, {
        headers: { Authorization: `Bearer ${ctx.gmailToken}` },
      });
      if (inboxRes.ok) {
        const inboxMeta = (await inboxRes.json()) as { messagesUnread?: number };
        inboxUnread = Number(inboxMeta.messagesUnread || 0);
      }
      res.json({ labels: userLabels, inboxUnread });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Labels load failed.' });
    }
  });

  // Create custom label
  app.post('/api/gmail/mailboxes/:mailboxId/labels', async (req, res) => {
    const ctx = await guardMailboxRequest(req, res, 'manage_labels', true);
    if (!ctx) return;
    const name = sanitizeHeader(String((req.body as { name?: string }).name || '')).slice(0, 60);
    if (name.length < 2) {
      res.status(400).json({ error: 'Label name must be at least 2 characters.' });
      return;
    }
    try {
      const cRes = await fetch(`${GMAIL_API}/labels`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ctx.gmailToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name,
          labelListVisibility: 'labelShow',
          messageListVisibility: 'show',
        }),
      });
      if (!cRes.ok) {
        res.status(cRes.status).json({ error: `Unable to create label (${cRes.status}).` });
        return;
      }
      const created = await cRes.json();
      void appendEmailAudit(ctx.caller, {
        mailboxId: ctx.mailbox.id,
        mailboxEmail: ctx.mailbox.email,
        action: 'LABEL_CREATED',
        subject: name,
        result: 'success',
      });
      res.json({ label: created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Label creation failed.' });
    }
  });

  // Send email / reply / reply-all / forward
  app.post('/api/gmail/mailboxes/:mailboxId/send', async (req, res) => {
    const {
      to,
      cc,
      bcc,
      subject,
      body,
      threadId,
      inReplyTo,
      mode,
      attachments,
    } = req.body as {
      to?: string;
      cc?: string;
      bcc?: string;
      subject?: string;
      body?: string;
      threadId?: string;
      inReplyTo?: string;
      mode?: 'compose' | 'reply' | 'reply_all' | 'forward';
      attachments?: { filename: string; mimeType: string; contentBase64: string; size?: number }[];
    };

    const requiredPerm = mode === 'reply' || mode === 'reply_all'
      ? 'reply'
      : mode === 'forward'
        ? 'forward'
        : 'send';
    const ctx = await guardMailboxRequest(req, res, requiredPerm, true);
    if (!ctx) return;

    const cleanTo = sanitizeHeader(to || '');
    const cleanSubject = sanitizeHeader(subject || '');
    if (!cleanTo || !cleanTo.includes('@')) {
      res.status(400).json({ error: 'Enter a valid recipient email address.' });
      return;
    }
    if (!cleanSubject) {
      res.status(400).json({ error: 'Enter a message subject.' });
      return;
    }
    if (!body || typeof body !== 'string' || body.trim().length < 1) {
      res.status(400).json({ error: 'Message body cannot be empty.' });
      return;
    }
    const safeAtts = (attachments || []).slice(0, 5);
    for (const att of safeAtts) {
      const approxBytes = Math.floor(((att.contentBase64 || '').length * 3) / 4);
      if (approxBytes > MAX_ATTACHMENT_BYTES) {
        res.status(400).json({ error: `Attachment "${att.filename}" exceeds the 5 MB limit.` });
        return;
      }
    }

    try {
      const fromHeader = ctx.mailbox.displayName
        ? `"${sanitizeHeader(ctx.mailbox.displayName).replace(/"/g, '')}" <${ctx.mailbox.email}>`
        : ctx.mailbox.email;
      const mime = buildMimeMessage({
        from: fromHeader,
        to: cleanTo,
        cc,
        bcc,
        subject: cleanSubject,
        body: body.trim(),
        inReplyTo,
        attachments: safeAtts,
      });
      const raw = encodeBase64Url(Buffer.from(mime, 'utf-8'));
      const payload = threadId && isValidGmailId(threadId) ? { raw, threadId } : { raw };

      const sendRes = await fetch(`${GMAIL_API}/messages/send`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ctx.gmailToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (!sendRes.ok) {
        const text = await sendRes.text();
        void appendEmailAudit(ctx.caller, {
          mailboxId: ctx.mailbox.id,
          mailboxEmail: ctx.mailbox.email,
          action: `EMAIL_${(mode || 'SEND').toUpperCase()}`,
          recipient: cleanTo,
          subject: cleanSubject,
          result: 'failed',
          errorMessage: text.slice(0, 200),
        });
        res.status(sendRes.status).json({ error: `Gmail send failed (${sendRes.status}): ${text.slice(0, 160)}` });
        return;
      }
      const sentData = (await sendRes.json()) as { id: string; threadId: string };
      void appendEmailAudit(ctx.caller, {
        mailboxId: ctx.mailbox.id,
        mailboxEmail: ctx.mailbox.email,
        action: `EMAIL_${(mode || 'SEND').toUpperCase()}`,
        recipient: cleanTo,
        subject: cleanSubject,
        gmailMessageId: sentData.id,
        result: 'success',
      });
      res.json({ sent: true, id: sentData.id, threadId: sentData.threadId, from: ctx.mailbox.email });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to send email.' });
    }
  });

  // Save draft
  app.post('/api/gmail/mailboxes/:mailboxId/drafts', async (req, res) => {
    const ctx = await guardMailboxRequest(req, res, 'manage_drafts', true);
    if (!ctx) return;
    const { to, cc, bcc, subject, body, threadId, inReplyTo, attachments } = req.body as {
      to?: string;
      cc?: string;
      bcc?: string;
      subject?: string;
      body?: string;
      threadId?: string;
      inReplyTo?: string;
      attachments?: { filename: string; mimeType: string; contentBase64: string }[];
    };
    try {
      const mime = buildMimeMessage({
        from: ctx.mailbox.email,
        to: to || '',
        cc,
        bcc,
        subject: subject || '(Draft)',
        body: body || '',
        inReplyTo,
        attachments: (attachments || []).slice(0, 5),
      });
      const raw = encodeBase64Url(Buffer.from(mime, 'utf-8'));
      const dRes = await fetch(`${GMAIL_API}/drafts`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ctx.gmailToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: threadId && isValidGmailId(threadId) ? { raw, threadId } : { raw },
        }),
      });
      if (!dRes.ok) {
        const text = await dRes.text();
        res.status(dRes.status).json({ error: `Draft save failed (${dRes.status}): ${text.slice(0, 140)}` });
        return;
      }
      const draftData = (await dRes.json()) as { id: string; message?: { id?: string } };
      void appendEmailAudit(ctx.caller, {
        mailboxId: ctx.mailbox.id,
        mailboxEmail: ctx.mailbox.email,
        action: 'DRAFT_SAVED',
        recipient: sanitizeHeader(to || ''),
        subject: sanitizeHeader(subject || '(Draft)'),
        gmailMessageId: draftData.message?.id || draftData.id,
        result: 'success',
      });
      res.json({ draft: draftData });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to save draft.' });
    }
  });

  // Delete draft
  app.delete('/api/gmail/mailboxes/:mailboxId/drafts/:draftId', async (req, res) => {
    const ctx = await guardMailboxRequest(req, res, 'manage_drafts', true);
    if (!ctx) return;
    const draftId = String(req.params.draftId || '');
    if (!isValidGmailId(draftId)) {
      res.status(400).json({ error: 'Invalid draft ID.' });
      return;
    }
    try {
      const dRes = await fetch(`${GMAIL_API}/drafts/${encodeURIComponent(draftId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ctx.gmailToken}` },
      });
      if (!dRes.ok && dRes.status !== 204) {
        res.status(dRes.status).json({ error: `Unable to delete draft (${dRes.status}).` });
        return;
      }
      void appendEmailAudit(ctx.caller, {
        mailboxId: ctx.mailbox.id,
        mailboxEmail: ctx.mailbox.email,
        action: 'DRAFT_DELETED',
        gmailMessageId: draftId,
        result: 'success',
      });
      res.json({ deleted: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Draft delete failed.' });
    }
  });

  // Modify labels (read/unread, star/unstar, archive/restore, custom labels)
  app.post('/api/gmail/mailboxes/:mailboxId/messages/:messageId/modify', async (req, res) => {
    const { addLabelIds = [], removeLabelIds = [], actionName = 'MESSAGE_MODIFIED' } = req.body as {
      addLabelIds?: string[];
      removeLabelIds?: string[];
      actionName?: string;
    };
    const isArchive =
      removeLabelIds.includes('INBOX') || addLabelIds.includes('INBOX');
    const isCustomLabel =
      addLabelIds.some((l) => !['UNREAD', 'STARRED', 'IMPORTANT', 'INBOX'].includes(l)) ||
      removeLabelIds.some((l) => !['UNREAD', 'STARRED', 'IMPORTANT', 'INBOX'].includes(l));
    const requiredPerm = isCustomLabel
      ? 'manage_labels'
      : isArchive
        ? 'archive'
        : 'read_messages';
    const ctx = await guardMailboxRequest(req, res, requiredPerm, true);
    if (!ctx) return;

    const messageId = String(req.params.messageId || '');
    if (!isValidGmailId(messageId)) {
      res.status(400).json({ error: 'Invalid message identifier.' });
      return;
    }

    try {
      const mRes = await fetch(`${GMAIL_API}/messages/${encodeURIComponent(messageId)}/modify`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ctx.gmailToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          addLabelIds: addLabelIds.filter((l) => typeof l === 'string' && l.length <= 120),
          removeLabelIds: removeLabelIds.filter((l) => typeof l === 'string' && l.length <= 120),
        }),
      });
      if (!mRes.ok) {
        res.status(mRes.status).json({ error: `Modify failed (${mRes.status}).` });
        return;
      }
      const updated = await mRes.json();
      void appendEmailAudit(ctx.caller, {
        mailboxId: ctx.mailbox.id,
        mailboxEmail: ctx.mailbox.email,
        action: sanitizeHeader(actionName).slice(0, 60) || 'MESSAGE_MODIFIED',
        gmailMessageId: messageId,
        result: 'success',
      });
      res.json({ message: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to modify message.' });
    }
  });

  // Move to Trash
  app.post('/api/gmail/mailboxes/:mailboxId/messages/:messageId/trash', async (req, res) => {
    const ctx = await guardMailboxRequest(req, res, 'trash', true);
    if (!ctx) return;
    const messageId = String(req.params.messageId || '');
    if (!isValidGmailId(messageId)) {
      res.status(400).json({ error: 'Invalid message identifier.' });
      return;
    }
    try {
      const tRes = await fetch(`${GMAIL_API}/messages/${encodeURIComponent(messageId)}/trash`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ctx.gmailToken}` },
      });
      if (!tRes.ok) {
        res.status(tRes.status).json({ error: `Trash failed (${tRes.status}).` });
        return;
      }
      void appendEmailAudit(ctx.caller, {
        mailboxId: ctx.mailbox.id,
        mailboxEmail: ctx.mailbox.email,
        action: 'MESSAGE_TRASHED',
        gmailMessageId: messageId,
        result: 'success',
      });
      res.json({ trashed: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to trash message.' });
    }
  });

  // Restore from Trash
  app.post('/api/gmail/mailboxes/:mailboxId/messages/:messageId/untrash', async (req, res) => {
    const ctx = await guardMailboxRequest(req, res, 'trash', true);
    if (!ctx) return;
    const messageId = String(req.params.messageId || '');
    if (!isValidGmailId(messageId)) {
      res.status(400).json({ error: 'Invalid message identifier.' });
      return;
    }
    try {
      const tRes = await fetch(`${GMAIL_API}/messages/${encodeURIComponent(messageId)}/untrash`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ctx.gmailToken}` },
      });
      if (!tRes.ok) {
        res.status(tRes.status).json({ error: `Restore failed (${tRes.status}).` });
        return;
      }
      void appendEmailAudit(ctx.caller, {
        mailboxId: ctx.mailbox.id,
        mailboxEmail: ctx.mailbox.email,
        action: 'MESSAGE_RESTORED',
        gmailMessageId: messageId,
        result: 'success',
      });
      res.json({ restored: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to restore message.' });
    }
  });

  // Incremental Gmail History API sync checkpoint
  app.post('/api/gmail/mailboxes/:mailboxId/sync', async (req, res) => {
    const ctx = await guardMailboxRequest(req, res, 'view_inbox', true);
    if (!ctx) return;
    try {
      const startHistoryId = String(
        (req.body as { startHistoryId?: string }).startHistoryId || ctx.mailbox.lastHistoryId || '',
      ).trim();

      let changedMessageIds: string[] = [];
      let syncType: 'incremental' | 'initial' = 'initial';

      if (startHistoryId && /^\d+$/.test(startHistoryId)) {
        const hUrl = new URL(`${GMAIL_API}/history`);
        hUrl.searchParams.set('startHistoryId', startHistoryId);
        hUrl.searchParams.set('maxResults', '50');
        const hRes = await fetch(hUrl.toString(), {
          headers: { Authorization: `Bearer ${ctx.gmailToken}` },
        });
        if (hRes.ok) {
          syncType = 'incremental';
          const hData = (await hRes.json()) as {
            history?: {
              messagesAdded?: { message: { id: string } }[];
              labelsAdded?: { message: { id: string } }[];
              labelsRemoved?: { message: { id: string } }[];
            }[];
          };
          const seen = new Set<string>();
          for (const h of hData.history || []) {
            for (const x of h.messagesAdded || []) seen.add(x.message.id);
            for (const x of h.labelsAdded || []) seen.add(x.message.id);
            for (const x of h.labelsRemoved || []) seen.add(x.message.id);
          }
          changedMessageIds = Array.from(seen);
        }
      }

      const inboxRes = await fetch(`${GMAIL_API}/labels/INBOX`, {
        headers: { Authorization: `Bearer ${ctx.gmailToken}` },
      });
      let unreadCount = 0;
      if (inboxRes.ok) {
        const meta = (await inboxRes.json()) as { messagesUnread?: number };
        unreadCount = Number(meta.messagesUnread || 0);
      }

      void appendEmailAudit(ctx.caller, {
        mailboxId: ctx.mailbox.id,
        mailboxEmail: ctx.mailbox.email,
        action: syncType === 'incremental' ? 'SYNC_INCREMENTAL' : 'SYNC_INITIAL',
        subject: `${changedMessageIds.length} updates, ${unreadCount} unread`,
        result: 'success',
      });

      res.json({
        syncType,
        historyId: ctx.actualHistoryId,
        unreadCount,
        changedMessageCount: changedMessageIds.length,
        syncedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Mailbox sync failed.' });
    }
  });
}
