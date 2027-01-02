import { collection, doc, getDocs, limit, orderBy, query, serverTimestamp, setDoc } from 'firebase/firestore';
import DOMPurify from 'dompurify';
import { db } from './firebase';
import type { EmailFolderId } from '../config/gmail';

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

export type GmailErrorKind =
  | 'expired'
  | 'revoked'
  | 'quota'
  | 'permission_denied'
  | 'delivery_failed'
  | 'network'
  | 'api_error';

export class GmailApiError extends Error {
  readonly kind: GmailErrorKind;
  readonly status: number;

  constructor(message: string, kind: GmailErrorKind, status = 0) {
    super(message);
    this.name = 'GmailApiError';
    this.kind = kind;
    this.status = status;
  }
}

export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailPart {
  partId?: string;
  filename?: string;
  mimeType?: string;
  body?: { attachmentId?: string; data?: string; size?: number };
  parts?: GmailPart[];
}

export interface GmailRawMessage {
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

export interface GmailAttachmentInfo {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface GmailOutgoingAttachment {
  filename: string;
  mimeType: string;
  contentBase64: string;
  size: number;
}

export interface GmailMessageView {
  id: string;
  threadId: string;
  draftId?: string;
  labelIds: string[];
  unread: boolean;
  starred: boolean;
  important: boolean;
  from: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  date: string;
  internalDateMs: number;
  snippet: string;
  bodyText: string;
  htmlBody: string;
  messageIdHeader: string;
  attachments: GmailAttachmentInfo[];
}

export interface GmailProfileInfo {
  emailAddress: string;
  messagesTotal: number;
  threadsTotal: number;
  historyId: string;
}

export interface GmailLabelColor {
  textColor: string;
  backgroundColor: string;
}

export interface GmailLabel {
  id: string;
  name: string;
  type: 'system' | 'user';
  color?: GmailLabelColor;
  messagesTotal?: number;
  messagesUnread?: number;
}

export interface GmailVacationSettings {
  enableAutoReply: boolean;
  responseSubject: string;
  responseBodyPlainText: string;
  restrictToContacts: boolean;
  restrictToDomain: boolean;
  startTime?: string;
  endTime?: string;
}

export interface GmailSendAsAlias {
  sendAsEmail: string;
  displayName?: string;
  replyToAddress?: string;
  signature?: string;
  isPrimary?: boolean;
  isDefault?: boolean;
  verificationStatus?: string;
}

export interface GmailFilterItem {
  id: string;
  criteria?: {
    from?: string;
    to?: string;
    subject?: string;
    query?: string;
    hasAttachment?: boolean;
  };
  action?: {
    addLabelIds?: string[];
    removeLabelIds?: string[];
    forward?: string;
  };
}

export interface EmailAuditEntry {
  id: string;
  actorUid: string;
  actorEmail: string;
  mailboxId: string;
  mailboxEmail: string;
  action: string;
  recipient: string;
  subject: string;
  gmailMessageId: string;
  result: 'success' | 'failed' | 'denied';
  errorMessage: string;
  createdAt?: { toMillis?: () => number; toDate?: () => Date } | null;
}

export const GMAIL_PERMISSION_DISCLOSURES: {
  id: string;
  title: string;
  detail: string;
  category: 'Core Mail' | 'Organization' | 'Settings' | 'Full Access';
}[] = [
  {
    id: 'send',
    title: 'Send email',
    detail: 'Send new emails, replies, reply-all messages, and forwards after your explicit confirmation.',
    category: 'Core Mail',
  },
  {
    id: 'readonly',
    title: 'Read emails & attachments',
    detail: 'Display incoming messages, full conversation threads, headers, and downloadable attachments.',
    category: 'Core Mail',
  },
  {
    id: 'compose',
    title: 'Manage drafts',
    detail: 'Create, save, edit, send, and delete drafts directly in your connected Gmail account.',
    category: 'Core Mail',
  },
  {
    id: 'modify',
    title: 'Modify inbox status',
    detail: 'Mark messages read/unread, star/unstar, archive/restore, move to Trash, or restore from Trash.',
    category: 'Organization',
  },
  {
    id: 'labels',
    title: 'Manage labels',
    detail: 'View, create, rename, delete, and apply custom Gmail labels to organize threads.',
    category: 'Organization',
  },
  {
    id: 'insert',
    title: 'Insert emails & metadata',
    detail: 'Access message headers/labels and support mailbox organization workflows when needed.',
    category: 'Organization',
  },
  {
    id: 'settings',
    title: 'Basic settings & filters',
    detail: 'View Send-As aliases, update vacation responder/signature, and manage Gmail filters.',
    category: 'Settings',
  },
  {
    id: 'full',
    title: 'Broad Gmail access (restricted scope)',
    detail: 'Full mailbox access allows permanent deletion from Trash and complete mailbox management. Google classifies broad Gmail scopes as restricted and may require OAuth verification for external public apps.',
    category: 'Full Access',
  },
];

export type ExtendedFolderId = EmailFolderId | 'unread' | 'snoozed';

/**
 * Strictly sanitize untrusted HTML email content with DOMPurify before rendering inside
 * a sandboxed iframe. Strips scripts, forms, iframes, objects, and inline event handlers.
 */
export function sanitizeEmailHtml(html: string): string {
  if (!html) return '';
  const clean = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'meta', 'base', 'link'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'onsubmit', 'formaction'],
    ADD_ATTR: ['target', 'rel'],
    ALLOW_DATA_ATTR: false,
  });
  // Enforce safe link targets and wrap in a clean email document
  const withSafeLinks = clean.replace(/<a\b([^>]*?)>/gi, (_match, attrs: string) => {
    const cleaned = attrs
      .replace(/\s+target\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+rel\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return `<a${cleaned} target="_blank" rel="noopener noreferrer">`;
  });
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:0;padding:16px;font-family:Inter,Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#1e293b;background:#ffffff;word-break:break-word;}img{max-width:100%;height:auto;}a{color:#2563eb;}table{max-width:100%;border-collapse:collapse;}pre{white-space:pre-wrap;font-family:monospace;}</style></head><body>${withSafeLinks}</body></html>`;
}

export function sanitizeHeaderValue(value: string): string {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function sanitizeFilename(raw: string): string {
  return String(raw || 'attachment')
    .replace(/["\\\r\n;]/g, '_')
    .slice(0, 120);
}

export function extractEmailAddress(headerValue: string): string {
  const match = String(headerValue || '').match(/<([^>]+)>/);
  return (match ? match[1] : String(headerValue || '')).trim();
}

function decodeBase64Url(encoded: string): string {
  try {
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

function encodeBase64UrlBytes(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function htmlToSafePlainText(html: string): string {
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

function getHeader(headers: GmailHeader[] | undefined, name: string): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  return headers.find((h) => h.name.toLowerCase() === target)?.value || '';
}

function extractBodyAndAttachments(
  payload?: GmailRawMessage['payload'],
  attachments: GmailAttachmentInfo[] = [],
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

export function parseGmailMessage(msg: GmailRawMessage, draftId?: string): GmailMessageView {
  const headers = msg.payload?.headers;
  const labelIds = msg.labelIds || [];
  const attachments: GmailAttachmentInfo[] = [];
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
    (htmlFallback ? htmlToSafePlainText(htmlFallback) : '') ||
    msg.snippet ||
    '(No plain-text preview available for this message.)';

  const htmlBody = htmlFallback ? sanitizeEmailHtml(htmlFallback) : '';

  return {
    id: msg.id,
    threadId: msg.threadId,
    ...(draftId ? { draftId } : {}),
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
    htmlBody,
    messageIdHeader: getHeader(headers, 'Message-ID'),
    attachments,
  };
}

function buildMimeRaw(params: {
  from?: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  body: string;
  htmlBody?: string;
  inReplyTo?: string;
  attachments?: GmailOutgoingAttachment[];
}): string {
  const headers: string[] = [];
  if (params.from?.trim()) headers.push(`From: ${sanitizeHeaderValue(params.from)}`);
  if (params.to?.trim()) headers.push(`To: ${sanitizeHeaderValue(params.to)}`);
  if (params.cc?.trim()) headers.push(`Cc: ${sanitizeHeaderValue(params.cc)}`);
  if (params.bcc?.trim()) headers.push(`Bcc: ${sanitizeHeaderValue(params.bcc)}`);
  const encodedSubject = encodeBase64Utf8(sanitizeHeaderValue(params.subject || '(No subject)'));
  headers.push(`Subject: =?UTF-8?B?${encodedSubject}?=`);
  headers.push('MIME-Version: 1.0');
  if (params.inReplyTo?.trim()) {
    const cleanRef = sanitizeHeaderValue(params.inReplyTo);
    headers.push(`In-Reply-To: ${cleanRef}`);
    headers.push(`References: ${cleanRef}`);
  }

  const atts = (params.attachments || []).filter((a) => a.contentBase64 && a.filename);
  const hasHtml = Boolean(params.htmlBody && params.htmlBody.trim());
  const altBoundary = `taskpay_alt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;

  const buildAlternativeBody = (includeHeaders: boolean): string[] => {
    if (!hasHtml) {
      return includeHeaders
        ? [
            'Content-Type: text/plain; charset="UTF-8"',
            'Content-Transfer-Encoding: base64',
            '',
            encodeBase64Utf8(params.body),
          ]
        : [encodeBase64Utf8(params.body)];
    }
    const cleanHtml = DOMPurify.sanitize(params.htmlBody || '', {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
      ALLOW_DATA_ATTR: false,
    });
    const out: string[] = [
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      '',
      `--${altBoundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      encodeBase64Utf8(params.body),
      `--${altBoundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      encodeBase64Utf8(cleanHtml),
      `--${altBoundary}--`,
    ];
    return out;
  };

  let mime = '';
  if (atts.length === 0) {
    if (!hasHtml) {
      headers.push('Content-Type: text/plain; charset="UTF-8"');
      headers.push('Content-Transfer-Encoding: base64');
      mime = `${headers.join('\r\n')}\r\n\r\n${encodeBase64Utf8(params.body)}`;
    } else {
      mime = `${headers.join('\r\n')}\r\n${buildAlternativeBody(true).join('\r\n')}`;
    }
  } else {
    const boundary = `taskpay_mix_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
    const parts: string[] = [
      `--${boundary}`,
      ...buildAlternativeBody(true),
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
    mime = `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`;
  }

  return encodeBase64UrlBytes(new TextEncoder().encode(mime));
}

async function gmailFetch<T>(
  token: string,
  path: string,
  options: { method?: string; body?: unknown; isSend?: boolean } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${GMAIL_API}${path}`, {
      method: options.method || 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new GmailApiError('Network error reaching Gmail. Check your connection and try again.', 'network', 0);
  }

  if (res.status === 204) {
    return {} as T;
  }

  const rawText = await res.text();
  let parsed: { error?: { message?: string; status?: string; errors?: { reason?: string; message?: string }[] } } = {};
  try {
    parsed = rawText ? (JSON.parse(rawText) as typeof parsed) : {};
  } catch {
    parsed = {};
  }

  if (!res.ok) {
    const errMessage = parsed.error?.message || rawText.slice(0, 180) || `HTTP ${res.status}`;
    const reason = parsed.error?.errors?.[0]?.reason || '';

    if (res.status === 401) {
      throw new GmailApiError(
        'Your Gmail session token has expired or been revoked. Reconnect with Google to continue.',
        'expired',
        401,
      );
    }
    if (res.status === 429 || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded' || reason === 'quotaExceeded') {
      throw new GmailApiError(
        'Gmail API quota or rate limit reached. Wait a minute and try again.',
        'quota',
        res.status,
      );
    }
    if (res.status === 403) {
      if (reason === 'insufficientPermissions' || errMessage.toLowerCase().includes('insufficient')) {
        throw new GmailApiError(
          'Missing required Gmail permission. Disconnect and reconnect to grant the requested permissions.',
          'revoked',
          403,
        );
      }
      throw new GmailApiError(`Access denied by Gmail (${errMessage}).`, 'permission_denied', 403);
    }
    if (options.isSend) {
      throw new GmailApiError(`Email delivery failed: ${errMessage}`, 'delivery_failed', res.status);
    }
    throw new GmailApiError(`Gmail API error (${res.status}): ${errMessage}`, 'api_error', res.status);
  }

  return (parsed as unknown) as T;
}

export async function fetchGmailProfile(token: string): Promise<GmailProfileInfo> {
  return gmailFetch<GmailProfileInfo>(token, '/profile');
}

export async function listGmailMessages(
  token: string,
  params: {
    folder?: ExtendedFolderId;
    labelId?: string;
    query?: string;
    pageToken?: string;
    maxResults?: number;
  },
): Promise<{ messages: GmailMessageView[]; nextPageToken: string | null }> {
  const maxResults = Math.max(1, Math.min(25, params.maxResults || 18));

  if (params.folder === 'drafts' && !params.labelId) {
    const dUrl = new URLSearchParams();
    dUrl.set('maxResults', String(maxResults));
    if (params.pageToken) dUrl.set('pageToken', params.pageToken);
    if (params.query?.trim()) dUrl.set('q', params.query.trim().slice(0, 200));
    const listData = await gmailFetch<{
      drafts?: { id: string; message?: { id: string } }[];
      nextPageToken?: string;
    }>(token, `/drafts?${dUrl.toString()}`);

    const drafts = listData.drafts || [];
    if (drafts.length === 0) return { messages: [], nextPageToken: null };
    const details = await Promise.all(
      drafts.map(async (d) => {
        try {
          const dj = await gmailFetch<{ id: string; message?: GmailRawMessage }>(
            token,
            `/drafts/${encodeURIComponent(d.id)}?format=full`,
          );
          if (!dj.message) return null;
          return parseGmailMessage(dj.message, dj.id);
        } catch (err) {
          if (err instanceof GmailApiError && (err.kind === 'expired' || err.kind === 'quota')) throw err;
          return null;
        }
      }),
    );
    return {
      messages: details.filter((m): m is GmailMessageView => m !== null),
      nextPageToken: listData.nextPageToken || null,
    };
  }

  const folderQueryMap: Record<string, string> = {
    all_inboxes: 'in:inbox',
    inbox: 'in:inbox',
    unread: 'is:unread',
    snoozed: 'in:snoozed',
    sent: 'in:sent',
    starred: 'is:starred',
    important: 'is:important',
    archived: '-in:inbox -in:sent -in:drafts -in:spam -in:trash',
    trash: 'in:trash',
    spam: 'in:spam',
    all_mail: 'in:anywhere -in:spam -in:trash',
  };

  const qp = new URLSearchParams();
  qp.set('maxResults', String(maxResults));
  if (params.labelId) {
    qp.set('labelIds', params.labelId);
  }
  const qParts: string[] = [];
  if (!params.labelId && params.folder && folderQueryMap[params.folder]) {
    qParts.push(folderQueryMap[params.folder]);
  }
  if (params.query?.trim()) {
    qParts.push(params.query.trim().slice(0, 200));
  }
  if (qParts.length > 0) qp.set('q', qParts.join(' '));
  if (params.pageToken) qp.set('pageToken', params.pageToken);

  const listData = await gmailFetch<{
    messages?: { id: string; threadId: string }[];
    nextPageToken?: string;
  }>(token, `/messages?${qp.toString()}`);

  const ids = listData.messages || [];
  if (ids.length === 0) return { messages: [], nextPageToken: null };

  const details = await Promise.all(
    ids.map(async (m) => {
      try {
        const raw = await gmailFetch<GmailRawMessage>(token, `/messages/${encodeURIComponent(m.id)}?format=full`);
        return parseGmailMessage(raw);
      } catch (err) {
        if (err instanceof GmailApiError && (err.kind === 'expired' || err.kind === 'quota')) throw err;
        return null;
      }
    }),
  );

  return {
    messages: details.filter((m): m is GmailMessageView => m !== null),
    nextPageToken: listData.nextPageToken || null,
  };
}

export async function getGmailThread(token: string, threadId: string): Promise<GmailMessageView[]> {
  const data = await gmailFetch<{ id: string; messages?: GmailRawMessage[] }>(
    token,
    `/threads/${encodeURIComponent(threadId)}?format=full`,
  );
  return (data.messages || []).map((m) => parseGmailMessage(m));
}

export async function fetchGmailAttachment(
  token: string,
  messageId: string,
  attachmentId: string,
): Promise<{ dataBase64: string; size: number }> {
  const data = await gmailFetch<{ data?: string; size?: number }>(
    token,
    `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
  );
  const stdBase64 = (data.data || '').replace(/-/g, '+').replace(/_/g, '/');
  return { dataBase64: stdBase64, size: Number(data.size || 0) };
}

export async function sendGmailMessage(
  token: string,
  params: {
    from?: string;
    to: string;
    cc?: string;
    bcc?: string;
    subject: string;
    body: string;
    htmlBody?: string;
    threadId?: string;
    inReplyTo?: string;
    attachments?: GmailOutgoingAttachment[];
  },
): Promise<{ id: string; threadId: string }> {
  const raw = buildMimeRaw(params);
  return gmailFetch<{ id: string; threadId: string }>(token, '/messages/send', {
    method: 'POST',
    body: params.threadId ? { raw, threadId: params.threadId } : { raw },
    isSend: true,
  });
}

export async function createGmailDraft(
  token: string,
  params: {
    from?: string;
    to: string;
    cc?: string;
    bcc?: string;
    subject: string;
    body: string;
    htmlBody?: string;
    threadId?: string;
    inReplyTo?: string;
    attachments?: GmailOutgoingAttachment[];
  },
): Promise<{ id: string; message?: { id?: string; threadId?: string } }> {
  const raw = buildMimeRaw(params);
  return gmailFetch(token, '/drafts', {
    method: 'POST',
    body: { message: params.threadId ? { raw, threadId: params.threadId } : { raw } },
  });
}

export async function updateGmailDraft(
  token: string,
  draftId: string,
  params: {
    from?: string;
    to: string;
    cc?: string;
    bcc?: string;
    subject: string;
    body: string;
    htmlBody?: string;
    threadId?: string;
    inReplyTo?: string;
    attachments?: GmailOutgoingAttachment[];
  },
): Promise<{ id: string; message?: { id?: string; threadId?: string } }> {
  const raw = buildMimeRaw(params);
  return gmailFetch(token, `/drafts/${encodeURIComponent(draftId)}`, {
    method: 'PUT',
    body: { id: draftId, message: params.threadId ? { raw, threadId: params.threadId } : { raw } },
  });
}

export async function sendGmailDraft(
  token: string,
  draftId: string,
): Promise<{ id: string; threadId: string }> {
  return gmailFetch(token, '/drafts/send', {
    method: 'POST',
    body: { id: draftId },
    isSend: true,
  });
}

export async function deleteGmailDraft(token: string, draftId: string): Promise<void> {
  await gmailFetch(token, `/drafts/${encodeURIComponent(draftId)}`, { method: 'DELETE' });
}

export async function modifyGmailMessage(
  token: string,
  messageId: string,
  addLabelIds: string[],
  removeLabelIds: string[],
): Promise<{ labelIds?: string[] }> {
  return gmailFetch(token, `/messages/${encodeURIComponent(messageId)}/modify`, {
    method: 'POST',
    body: { addLabelIds, removeLabelIds },
  });
}

export async function trashGmailMessage(token: string, messageId: string): Promise<void> {
  await gmailFetch(token, `/messages/${encodeURIComponent(messageId)}/trash`, { method: 'POST' });
}

export async function untrashGmailMessage(token: string, messageId: string): Promise<void> {
  await gmailFetch(token, `/messages/${encodeURIComponent(messageId)}/untrash`, { method: 'POST' });
}

export async function permanentlyDeleteGmailMessage(token: string, messageId: string): Promise<void> {
  await gmailFetch(token, `/messages/${encodeURIComponent(messageId)}`, { method: 'DELETE' });
}

export async function bulkModifyGmailMessages(
  token: string,
  messageIds: string[],
  addLabelIds: string[],
  removeLabelIds: string[],
): Promise<{ succeeded: number; failed: number; errors: string[] }> {
  let succeeded = 0;
  let failed = 0;
  const errors: string[] = [];
  for (const id of messageIds) {
    try {
      await modifyGmailMessage(token, id, addLabelIds, removeLabelIds);
      succeeded += 1;
    } catch (err) {
      failed += 1;
      errors.push(err instanceof Error ? err.message : `Failed on ${id}`);
      if (err instanceof GmailApiError && err.kind === 'expired') throw err;
    }
  }
  return { succeeded, failed, errors };
}

export async function bulkTrashGmailMessages(
  token: string,
  messageIds: string[],
): Promise<{ succeeded: number; failed: number; errors: string[] }> {
  let succeeded = 0;
  let failed = 0;
  const errors: string[] = [];
  for (const id of messageIds) {
    try {
      await trashGmailMessage(token, id);
      succeeded += 1;
    } catch (err) {
      failed += 1;
      errors.push(err instanceof Error ? err.message : `Failed on ${id}`);
      if (err instanceof GmailApiError && err.kind === 'expired') throw err;
    }
  }
  return { succeeded, failed, errors };
}

export async function listGmailLabels(token: string): Promise<GmailLabel[]> {
  const data = await gmailFetch<{ labels?: GmailLabel[] }>(token, '/labels');
  const userLabels = (data.labels || []).filter((l) => l.type === 'user');
  userLabels.sort((a, b) => a.name.localeCompare(b.name));
  return userLabels;
}

export async function createGmailLabel(
  token: string,
  name: string,
  color?: GmailLabelColor,
): Promise<GmailLabel> {
  return gmailFetch<GmailLabel>(token, '/labels', {
    method: 'POST',
    body: {
      name: sanitizeHeaderValue(name).slice(0, 60),
      labelListVisibility: 'labelShow',
      messageListVisibility: 'show',
      ...(color ? { color } : {}),
    },
  });
}

export async function updateGmailLabel(
  token: string,
  labelId: string,
  name: string,
  color?: GmailLabelColor,
): Promise<GmailLabel> {
  return gmailFetch<GmailLabel>(token, `/labels/${encodeURIComponent(labelId)}`, {
    method: 'PATCH',
    body: {
      name: sanitizeHeaderValue(name).slice(0, 60),
      ...(color ? { color } : {}),
    },
  });
}

export async function deleteGmailLabel(token: string, labelId: string): Promise<void> {
  await gmailFetch(token, `/labels/${encodeURIComponent(labelId)}`, { method: 'DELETE' });
}

export async function getGmailVacationSettings(token: string): Promise<GmailVacationSettings> {
  const data = await gmailFetch<Partial<GmailVacationSettings>>(token, '/settings/vacation');
  return {
    enableAutoReply: Boolean(data.enableAutoReply),
    responseSubject: String(data.responseSubject || ''),
    responseBodyPlainText: String(data.responseBodyPlainText || ''),
    restrictToContacts: Boolean(data.restrictToContacts),
    restrictToDomain: Boolean(data.restrictToDomain),
    startTime: data.startTime,
    endTime: data.endTime,
  };
}

export async function updateGmailVacationSettings(
  token: string,
  settings: GmailVacationSettings,
): Promise<GmailVacationSettings> {
  return gmailFetch<GmailVacationSettings>(token, '/settings/vacation', {
    method: 'PUT',
    body: {
      enableAutoReply: settings.enableAutoReply,
      responseSubject: sanitizeHeaderValue(settings.responseSubject).slice(0, 200),
      responseBodyPlainText: settings.responseBodyPlainText.slice(0, 4000),
      restrictToContacts: settings.restrictToContacts,
      restrictToDomain: settings.restrictToDomain,
    },
  });
}

export async function listGmailSendAs(token: string): Promise<GmailSendAsAlias[]> {
  const data = await gmailFetch<{ sendAs?: GmailSendAsAlias[] }>(token, '/settings/sendAs');
  return data.sendAs || [];
}

export async function updateGmailSignature(
  token: string,
  sendAsEmail: string,
  signature: string,
): Promise<GmailSendAsAlias> {
  return gmailFetch<GmailSendAsAlias>(token, `/settings/sendAs/${encodeURIComponent(sendAsEmail)}`, {
    method: 'PATCH',
    body: { signature: signature.slice(0, 4000) },
  });
}

export async function listGmailFilters(token: string): Promise<GmailFilterItem[]> {
  const data = await gmailFetch<{ filter?: GmailFilterItem[] }>(token, '/settings/filters');
  return data.filter || [];
}

export async function createGmailFilter(
  token: string,
  payload: {
    criteria: { from?: string; to?: string; subject?: string; query?: string; hasAttachment?: boolean };
    action: { addLabelIds?: string[]; removeLabelIds?: string[]; forward?: string };
  },
): Promise<GmailFilterItem> {
  return gmailFetch<GmailFilterItem>(token, '/settings/filters', {
    method: 'POST',
    body: payload,
  });
}

export async function deleteGmailFilter(token: string, filterId: string): Promise<void> {
  await gmailFetch(token, `/settings/filters/${encodeURIComponent(filterId)}`, { method: 'DELETE' });
}

/**
 * Revoke the active Google OAuth access token via Google's official revocation endpoint.
 */
export async function revokeGoogleToken(token: string): Promise<boolean> {
  if (!token) return false;
  try {
    const res = await fetch(GOOGLE_REVOKE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `token=${encodeURIComponent(token)}`,
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Write metadata-only activity record to Firestore `emailAuditLogs`.
 * Never stores email bodies, HTML, or attachment payloads.
 */
export async function recordEmailAudit(params: {
  actorUid: string;
  actorEmail: string;
  mailboxEmail: string;
  action: string;
  recipient?: string;
  subject?: string;
  gmailMessageId?: string;
  result: 'success' | 'failed' | 'denied';
  errorMessage?: string;
}): Promise<void> {
  if (!params.actorUid || !params.actorEmail) return;
  try {
    const id = `eaud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    await setDoc(doc(db, 'emailAuditLogs', id), {
      id,
      actorUid: params.actorUid.slice(0, 128),
      actorEmail: params.actorEmail.slice(0, 160),
      mailboxId: 'direct_oauth',
      mailboxEmail: (params.mailboxEmail || '').slice(0, 160),
      action: params.action.slice(0, 80),
      recipient: (params.recipient || '').slice(0, 200),
      subject: (params.subject || '').slice(0, 160),
      gmailMessageId: (params.gmailMessageId || '').slice(0, 128),
      result: params.result,
      errorMessage: (params.errorMessage || '').slice(0, 400),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking: audit logging failures should never crash active mail actions.
  }
}

export async function loadEmailAuditLogs(maxCount = 40): Promise<EmailAuditEntry[]> {
  const snap = await getDocs(
    query(collection(db, 'emailAuditLogs'), orderBy('createdAt', 'desc'), limit(maxCount)),
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as EmailAuditEntry);
}
