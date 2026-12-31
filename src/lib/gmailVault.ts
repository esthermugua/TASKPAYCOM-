import { GoogleAuthProvider, reauthenticateWithPopup } from 'firebase/auth';
import { ACTIVE_FIREBASE_CONFIG } from '../config/firebaseEnv';
import { auth, GMAIL_SCOPES, gmailProvider } from './firebase';
import type { EmailFolderId } from '../config/gmail';
import type {
  GmailComposeAttachment,
  GmailLabelItem,
  GmailParsedMessage,
} from '../types';

export interface MailboxSessionToken {
  accessToken: string;
  email: string;
  historyId: string;
  expiresAt: number;
}

// Strictly in-memory token vault keyed by mailboxId.
// NEVER persisted to localStorage, sessionStorage, cookies, or Firestore.
const tokenVault = new Map<string, MailboxSessionToken>();
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const fn of listeners) fn();
}

export function subscribeMailboxVault(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getMailboxSession(mailboxId: string): MailboxSessionToken | null {
  const entry = tokenVault.get(mailboxId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt - 15_000) {
    tokenVault.delete(mailboxId);
    notifyListeners();
    return null;
  }
  return entry;
}

export function getConnectedMailboxIds(): string[] {
  const active: string[] = [];
  for (const [id, entry] of tokenVault.entries()) {
    if (Date.now() <= entry.expiresAt - 15_000) {
      active.push(id);
    } else {
      tokenVault.delete(id);
    }
  }
  return active;
}

export function setMailboxSession(mailboxId: string, entry: MailboxSessionToken): void {
  tokenVault.set(mailboxId, entry);
  notifyListeners();
}

export function clearMailboxSession(mailboxId: string): void {
  if (tokenVault.delete(mailboxId)) {
    notifyListeners();
  }
}

export function clearAllMailboxSessions(): void {
  if (tokenVault.size > 0) {
    tokenVault.clear();
    notifyListeners();
  }
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            hint?: string;
            prompt?: string;
            callback: (resp: GisTokenResponse) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => GisTokenClient;
        };
      };
    };
  }
}

async function fetchGmailProfile(accessToken: string): Promise<{ email: string; historyId: string }> {
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Unable to verify Gmail account profile (${res.status}).`);
  }
  const data = (await res.json()) as { emailAddress?: string; historyId?: string };
  if (!data.emailAddress) {
    throw new Error('Google did not return a Gmail email address.');
  }
  return { email: data.emailAddress.toLowerCase(), historyId: data.historyId || '' };
}

/**
 * Independently authorize ANY Gmail account via Google Identity Services OAuth popup
 * without switching or interrupting the logged-in TASKPAYCOM Firebase Auth session.
 */
export async function authorizeGmailAccountPopup(options?: {
  expectedEmail?: string;
  loginHint?: string;
}): Promise<{ accessToken: string; email: string; historyId: string; expiresAt: number }> {
  const clientId = ACTIVE_FIREBASE_CONFIG.oAuthClientId;
  const scopeStr = GMAIL_SCOPES.join(' ');
  const hint = (options?.loginHint || options?.expectedEmail || '').trim() || undefined;

  let accessToken = '';
  let expiresInSec = 3500;

  if (window.google?.accounts?.oauth2?.initTokenClient && clientId) {
    const tokenResp = await new Promise<GisTokenResponse>((resolve, reject) => {
      try {
        const client = window.google!.accounts!.oauth2!.initTokenClient({
          client_id: clientId,
          scope: scopeStr,
          hint,
          prompt: 'select_account consent',
          callback: (resp) => {
            if (resp.error) {
              reject(new Error(resp.error_description || resp.error));
            } else {
              resolve(resp);
            }
          },
          error_callback: (err) => {
            if (err.type === 'popup_closed') {
              reject(new Error('POPUP_CLOSED'));
            } else {
              reject(new Error(err.message || 'Popup authorization was blocked or cancelled.'));
            }
          },
        });
        client.requestAccessToken({ prompt: 'select_account consent', hint });
      } catch (e) {
        reject(e);
      }
    });
    if (!tokenResp.access_token) {
      throw new Error('Google did not return an OAuth access token.');
    }
    accessToken = tokenResp.access_token;
    expiresInSec = Number(tokenResp.expires_in || 3500);
  } else if (
    auth.currentUser &&
    auth.currentUser.providerData.some((p) => p.providerId === 'google.com') &&
    (!options?.expectedEmail ||
      (auth.currentUser.email || '').toLowerCase() === options.expectedEmail.toLowerCase())
  ) {
    const result = await reauthenticateWithPopup(auth.currentUser, gmailProvider);
    const cred = GoogleAuthProvider.credentialFromResult(result);
    if (!cred?.accessToken) {
      throw new Error('Google did not return an active Gmail access token.');
    }
    accessToken = cred.accessToken;
  } else {
    throw new Error(
      'Google Identity Services is still loading. Wait a moment and click Connect again (or allow popups/scripts from accounts.google.com).',
    );
  }

  const profile = await fetchGmailProfile(accessToken);
  if (
    options?.expectedEmail &&
    profile.email.toLowerCase() !== options.expectedEmail.trim().toLowerCase()
  ) {
    throw new Error(
      `Account mismatch: you authorized ${profile.email}, but this mailbox requires ${options.expectedEmail}.`,
    );
  }

  return {
    accessToken,
    email: profile.email,
    historyId: profile.historyId,
    expiresAt: Date.now() + expiresInSec * 1000,
  };
}

async function gmailProxyRequest<T>(
  mailboxId: string,
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in to TASKPAYCOM.');
  const session = getMailboxSession(mailboxId);
  if (!session) {
    throw new Error('MAILBOX_NEEDS_AUTH');
  }
  const idToken = await user.getIdToken();
  const res = await fetch(`/api/gmail${path}`, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
      'X-Firebase-Id-Token': idToken,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401) {
    clearMailboxSession(mailboxId);
    throw new Error('MAILBOX_NEEDS_AUTH');
  }

  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(json.error || `Request failed (${res.status}).`);
  }
  return json;
}

export async function apiListMessages(params: {
  mailboxId: string;
  folder?: EmailFolderId;
  labelId?: string;
  query?: string;
  pageToken?: string;
  maxResults?: number;
}): Promise<{ messages: GmailParsedMessage[]; nextPageToken: string | null; historyId: string }> {
  return gmailProxyRequest(params.mailboxId, `/mailboxes/${encodeURIComponent(params.mailboxId)}/messages`, {
    method: 'POST',
    body: {
      folder: params.folder,
      labelId: params.labelId,
      query: params.query,
      pageToken: params.pageToken,
      maxResults: params.maxResults || 18,
    },
  });
}

export async function apiGetThread(
  mailboxId: string,
  threadId: string,
): Promise<{ id: string; messages: GmailParsedMessage[] }> {
  return gmailProxyRequest(
    mailboxId,
    `/mailboxes/${encodeURIComponent(mailboxId)}/threads/${encodeURIComponent(threadId)}`,
  );
}

export async function apiFetchAttachment(
  mailboxId: string,
  messageId: string,
  attachmentId: string,
): Promise<{ dataBase64: string; size: number }> {
  return gmailProxyRequest(
    mailboxId,
    `/mailboxes/${encodeURIComponent(mailboxId)}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
  );
}

export async function apiListLabels(
  mailboxId: string,
): Promise<{ labels: GmailLabelItem[]; inboxUnread: number }> {
  return gmailProxyRequest(mailboxId, `/mailboxes/${encodeURIComponent(mailboxId)}/labels`);
}

export async function apiCreateLabel(mailboxId: string, name: string): Promise<{ label: GmailLabelItem }> {
  return gmailProxyRequest(mailboxId, `/mailboxes/${encodeURIComponent(mailboxId)}/labels`, {
    method: 'POST',
    body: { name },
  });
}

export async function apiSendEmail(params: {
  mailboxId: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  body: string;
  threadId?: string;
  inReplyTo?: string;
  mode: 'compose' | 'reply' | 'reply_all' | 'forward';
  attachments?: GmailComposeAttachment[];
}): Promise<{ sent: boolean; id: string; threadId: string; from: string }> {
  return gmailProxyRequest(params.mailboxId, `/mailboxes/${encodeURIComponent(params.mailboxId)}/send`, {
    method: 'POST',
    body: params,
  });
}

export async function apiSaveDraft(params: {
  mailboxId: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  body: string;
  threadId?: string;
  inReplyTo?: string;
  attachments?: GmailComposeAttachment[];
}): Promise<{ draft: { id: string } }> {
  return gmailProxyRequest(params.mailboxId, `/mailboxes/${encodeURIComponent(params.mailboxId)}/drafts`, {
    method: 'POST',
    body: params,
  });
}

export async function apiDeleteDraft(mailboxId: string, draftId: string): Promise<{ deleted: boolean }> {
  return gmailProxyRequest(
    mailboxId,
    `/mailboxes/${encodeURIComponent(mailboxId)}/drafts/${encodeURIComponent(draftId)}`,
    { method: 'DELETE' },
  );
}

export async function apiModifyMessage(params: {
  mailboxId: string;
  messageId: string;
  addLabelIds?: string[];
  removeLabelIds?: string[];
  actionName?: string;
}): Promise<{ message: unknown }> {
  return gmailProxyRequest(
    params.mailboxId,
    `/mailboxes/${encodeURIComponent(params.mailboxId)}/messages/${encodeURIComponent(params.messageId)}/modify`,
    {
      method: 'POST',
      body: {
        addLabelIds: params.addLabelIds || [],
        removeLabelIds: params.removeLabelIds || [],
        actionName: params.actionName,
      },
    },
  );
}

export async function apiTrashMessage(mailboxId: string, messageId: string): Promise<{ trashed: boolean }> {
  return gmailProxyRequest(
    mailboxId,
    `/mailboxes/${encodeURIComponent(mailboxId)}/messages/${encodeURIComponent(messageId)}/trash`,
    { method: 'POST' },
  );
}

export async function apiUntrashMessage(mailboxId: string, messageId: string): Promise<{ restored: boolean }> {
  return gmailProxyRequest(
    mailboxId,
    `/mailboxes/${encodeURIComponent(mailboxId)}/messages/${encodeURIComponent(messageId)}/untrash`,
    { method: 'POST' },
  );
}

export async function apiSyncMailbox(
  mailboxId: string,
  startHistoryId?: string,
): Promise<{
  syncType: 'incremental' | 'initial';
  historyId: string;
  unreadCount: number;
  changedMessageCount: number;
  syncedAt: string;
}> {
  return gmailProxyRequest(mailboxId, `/mailboxes/${encodeURIComponent(mailboxId)}/sync`, {
    method: 'POST',
    body: { startHistoryId },
  });
}
