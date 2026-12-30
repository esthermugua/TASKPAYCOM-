import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Inbox,
  Mail,
  MailOpen,
  PenSquare,
  RefreshCw,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

interface GmailSupportViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  title?: string;
  subtitle?: string;
}

interface GmailHeader {
  name: string;
  value: string;
}

interface GmailPart {
  mimeType?: string;
  body?: { data?: string; size?: number };
  parts?: GmailPart[];
}

interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet: string;
  internalDate?: string;
  payload?: {
    mimeType?: string;
    headers?: GmailHeader[];
    body?: { data?: string };
    parts?: GmailPart[];
  };
}

interface ParsedMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  unread: boolean;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  bodyText: string;
  messageIdHeader: string;
}

type ConfirmAction =
  | {
      kind: 'send';
      to: string;
      subject: string;
      body: string;
      threadId?: string;
      inReplyTo?: string;
    }
  | { kind: 'trash'; message: ParsedMessage }
  | { kind: 'toggle_read'; message: ParsedMessage; markRead: boolean };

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

function encodeBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function extractPlainText(payload?: GmailMessage['payload']): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  if (payload.parts && payload.parts.length > 0) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body?.data) {
        return decodeBase64Url(part.body.data);
      }
      if (part.parts) {
        const nested = extractPlainText(part);
        if (nested) return nested;
      }
    }
    for (const part of payload.parts) {
      if (part.mimeType === 'text/html' && part.body?.data) {
        const raw = decodeBase64Url(part.body.data);
        return raw
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/p>/gi, '\n\n')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/[ \t]+/g, ' ')
          .trim();
      }
    }
  }
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  return '';
}

function getHeader(headers: GmailHeader[] | undefined, name: string): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  return headers.find((h) => h.name.toLowerCase() === target)?.value || '';
}

function parseGmailMessage(msg: GmailMessage): ParsedMessage {
  const headers = msg.payload?.headers;
  const labelIds = msg.labelIds || [];
  const rawDate = getHeader(headers, 'Date');
  let displayDate = rawDate;
  if (msg.internalDate) {
    const ms = Number(msg.internalDate);
    if (!Number.isNaN(ms)) {
      displayDate = new Date(ms).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  }
  const body = extractPlainText(msg.payload).trim();
  return {
    id: msg.id,
    threadId: msg.threadId,
    labelIds,
    unread: labelIds.includes('UNREAD'),
    from: getHeader(headers, 'From') || 'Unknown sender',
    to: getHeader(headers, 'To') || '',
    subject: getHeader(headers, 'Subject') || '(No subject)',
    date: displayDate,
    snippet: msg.snippet || '',
    bodyText: body || msg.snippet || '(No plain-text preview available for this message.)',
    messageIdHeader: getHeader(headers, 'Message-ID'),
  };
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function extractEmailAddress(fromHeader: string): string {
  const match = fromHeader.match(/<([^>]+)>/);
  return (match ? match[1] : fromHeader).trim();
}

export function GmailSupportView({
  onToast,
  title = 'Gmail Support Inbox',
  subtitle = 'Connect your authorized Google account to read, search, and reply to real support messages.',
}: GmailSupportViewProps) {
  const {
    firebaseUser,
    gmailAccessToken,
    gmailConnecting,
    gmailError,
    connectGmail,
    disconnectGmail,
    clearGmailToken,
  } = useAuth();

  const [messages, setMessages] = useState<ParsedMessage[]>([]);
  const [selected, setSelected] = useState<ParsedMessage | null>(null);
  const [filter, setFilter] = useState<'inbox' | 'unread' | 'sent' | 'all'>('inbox');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [profileEmail, setProfileEmail] = useState<string>('');

  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeThreadId, setComposeThreadId] = useState<string | undefined>(undefined);
  const [composeInReplyTo, setComposeInReplyTo] = useState<string | undefined>(undefined);

  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [executing, setExecuting] = useState(false);

  const handleUnauthorized = useCallback(() => {
    clearGmailToken();
    setSessionExpired(true);
    setApiError('Your Gmail access token expired. Click Reconnect Gmail to continue.');
  }, [clearGmailToken]);

  const fetchMessages = useCallback(async () => {
    if (!gmailAccessToken) return;
    setLoading(true);
    setApiError(null);
    setSessionExpired(false);

    try {
      const queryParts: string[] = [];
      if (filter === 'inbox') queryParts.push('in:inbox');
      if (filter === 'unread') queryParts.push('is:unread');
      if (filter === 'sent') queryParts.push('in:sent');
      if (activeQuery.trim()) queryParts.push(activeQuery.trim());
      const q = queryParts.join(' ');

      const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
      listUrl.searchParams.set('maxResults', '20');
      if (q) listUrl.searchParams.set('q', q);

      const [profileRes, listRes] = await Promise.all([
        fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
          headers: { Authorization: `Bearer ${gmailAccessToken}` },
        }),
        fetch(listUrl.toString(), {
          headers: { Authorization: `Bearer ${gmailAccessToken}` },
        }),
      ]);

      if (listRes.status === 401 || profileRes.status === 401) {
        handleUnauthorized();
        return;
      }

      if (profileRes.ok) {
        const pData = (await profileRes.json()) as { emailAddress?: string };
        if (pData.emailAddress) setProfileEmail(pData.emailAddress);
      }

      if (!listRes.ok) {
        const text = await listRes.text();
        setApiError(`Gmail API returned an error (${listRes.status}): ${text.slice(0, 180)}`);
        return;
      }

      const listData = (await listRes.json()) as { messages?: { id: string }[] };
      const ids = (listData.messages || []).slice(0, 18);
      if (ids.length === 0) {
        setMessages([]);
        setSelected(null);
        return;
      }

      const detailResponses = await Promise.all(
        ids.map((m) =>
          fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=full`, {
            headers: { Authorization: `Bearer ${gmailAccessToken}` },
          }),
        ),
      );

      if (detailResponses.some((r) => r.status === 401)) {
        handleUnauthorized();
        return;
      }

      const parsed: ParsedMessage[] = [];
      for (const r of detailResponses) {
        if (r.ok) {
          const msg = (await r.json()) as GmailMessage;
          parsed.push(parseGmailMessage(msg));
        }
      }
      setMessages(parsed);
      setSelected((curr) => (curr ? parsed.find((m) => m.id === curr.id) || parsed[0] || null : parsed[0] || null));
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Unable to reach Gmail right now.');
    } finally {
      setLoading(false);
    }
  }, [gmailAccessToken, filter, activeQuery, handleUnauthorized]);

  useEffect(() => {
    if (gmailAccessToken) {
      void fetchMessages();
    }
  }, [gmailAccessToken, fetchMessages]);

  const handleConnect = async () => {
    setSessionExpired(false);
    setApiError(null);
    const ok = await connectGmail();
    if (ok) {
      onToast('success', 'Gmail connected securely for this session.');
    }
  };

  const openCompose = () => {
    setComposeTo('');
    setComposeSubject('');
    setComposeBody('');
    setComposeThreadId(undefined);
    setComposeInReplyTo(undefined);
    setComposeOpen(true);
  };

  const openReply = (msg: ParsedMessage) => {
    setComposeTo(extractEmailAddress(msg.from));
    setComposeSubject(msg.subject.toLowerCase().startsWith('re:') ? msg.subject : `Re: ${msg.subject}`);
    setComposeBody('');
    setComposeThreadId(msg.threadId);
    setComposeInReplyTo(msg.messageIdHeader || undefined);
    setComposeOpen(true);
  };

  const requestSendConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    const to = sanitizeHeaderValue(composeTo);
    const subject = sanitizeHeaderValue(composeSubject);
    if (!to || !to.includes('@')) {
      onToast('error', 'Enter a valid recipient email address.');
      return;
    }
    if (!subject) {
      onToast('error', 'Enter a message subject.');
      return;
    }
    if (composeBody.trim().length < 2) {
      onToast('error', 'Write a short message body before sending.');
      return;
    }
    setConfirmAction({
      kind: 'send',
      to,
      subject,
      body: composeBody.trim(),
      threadId: composeThreadId,
      inReplyTo: composeInReplyTo,
    });
  };

  const executeConfirmedAction = async () => {
    if (!confirmAction || !gmailAccessToken) return;
    setExecuting(true);
    try {
      if (confirmAction.kind === 'send') {
        const headerLines = [
          `To: ${confirmAction.to}`,
          `Subject: ${confirmAction.subject}`,
          'MIME-Version: 1.0',
          'Content-Type: text/plain; charset="UTF-8"',
        ];
        if (confirmAction.inReplyTo) {
          headerLines.push(`In-Reply-To: ${sanitizeHeaderValue(confirmAction.inReplyTo)}`);
          headerLines.push(`References: ${sanitizeHeaderValue(confirmAction.inReplyTo)}`);
        }
        const mime = `${headerLines.join('\r\n')}\r\n\r\n${confirmAction.body}`;
        const raw = encodeBase64Url(mime);
        const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${gmailAccessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(
            confirmAction.threadId ? { raw, threadId: confirmAction.threadId } : { raw },
          ),
        });
        if (res.status === 401) {
          handleUnauthorized();
          setConfirmAction(null);
          return;
        }
        if (!res.ok) {
          const text = await res.text();
          onToast('error', `Failed to send email (${res.status}). ${text.slice(0, 120)}`);
          setConfirmAction(null);
          return;
        }
        onToast('success', 'Email sent via Gmail.');
        setComposeOpen(false);
        setComposeTo('');
        setComposeSubject('');
        setComposeBody('');
        await fetchMessages();
      } else if (confirmAction.kind === 'trash') {
        const res = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(confirmAction.message.id)}/trash`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${gmailAccessToken}` },
          },
        );
        if (res.status === 401) {
          handleUnauthorized();
          setConfirmAction(null);
          return;
        }
        if (!res.ok) {
          onToast('error', `Unable to move message to Trash (${res.status}).`);
          setConfirmAction(null);
          return;
        }
        onToast('success', 'Message moved to Trash.');
        setMessages((prev) => prev.filter((m) => m.id !== confirmAction.message.id));
        if (selected?.id === confirmAction.message.id) setSelected(null);
      } else if (confirmAction.kind === 'toggle_read') {
        const body = confirmAction.markRead
          ? { removeLabelIds: ['UNREAD'] }
          : { addLabelIds: ['UNREAD'] };
        const res = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(confirmAction.message.id)}/modify`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${gmailAccessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
          },
        );
        if (res.status === 401) {
          handleUnauthorized();
          setConfirmAction(null);
          return;
        }
        if (!res.ok) {
          onToast('error', `Unable to update message label (${res.status}).`);
          setConfirmAction(null);
          return;
        }
        onToast('success', confirmAction.markRead ? 'Marked as read.' : 'Marked as unread.');
        setMessages((prev) =>
          prev.map((m) =>
            m.id === confirmAction.message.id ? { ...m, unread: !confirmAction.markRead } : m,
          ),
        );
        if (selected?.id === confirmAction.message.id) {
          setSelected({ ...selected, unread: !confirmAction.markRead });
        }
      }
      setConfirmAction(null);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Gmail action failed.');
      setConfirmAction(null);
    } finally {
      setExecuting(false);
    }
  };

  if (!gmailAccessToken) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">{title}</h1>
          <p className="text-sm text-[#94A3B8] mt-1">{subtitle}</p>
        </div>

        <div className="glass-panel rounded-2xl p-8 max-w-2xl space-y-5">
          <div className="w-12 h-12 rounded-2xl bg-[#38BDF8]/15 border border-[#38BDF8]/25 flex items-center justify-center text-[#38BDF8]">
            <Mail className="w-6 h-6" />
          </div>

          <div className="space-y-2">
            <h2 className="text-lg font-semibold text-[#F8FAFC]">
              {sessionExpired ? 'Reconnect your Gmail session' : 'Connect Gmail for live support messaging'}
            </h2>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              Your Gmail access token stays strictly in memory for the current tab session and is never saved to browser storage or Firestore. Connect your Google account ({firebaseUser?.email || 'verified Google email'}) to read incoming inquiries, search threads, and send verified replies.
            </p>
          </div>

          <ul className="space-y-2 text-xs text-[#CBD5E1]">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#00D98B] shrink-0" />
              Read and search real Gmail inbox, unread, and sent messages
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#00D98B] shrink-0" />
              Compose and reply with an explicit confirmation check before every send
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#00D98B] shrink-0" />
              No simulated or cached emails — disconnect clears access immediately
            </li>
          </ul>

          {(gmailError || apiError) && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{gmailError || apiError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={gmailConnecting}
              onClick={handleConnect}
              className="inline-flex items-center gap-3 px-5 py-2.5 rounded-xl bg-[#F8FAFC] hover:bg-white text-[#050A12] text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
              </svg>
              <span>
                {gmailConnecting
                  ? 'Connecting...'
                  : sessionExpired
                    ? 'Reconnect with Google'
                    : 'Connect Gmail with Google'}
              </span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">{title}</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Connected: <span className="text-[#00D98B] font-medium">{profileEmail || firebaseUser?.email}</span> (in-memory session only)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={openCompose}
            className="cta-emerald-glow inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] rounded-xl cursor-pointer"
          >
            <PenSquare className="w-3.5 h-3.5" />
            Compose
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchMessages()}
            className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              disconnectGmail();
              setMessages([]);
              setSelected(null);
            }}
            className="glass-btn px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:text-rose-300 rounded-xl cursor-pointer"
          >
            Disconnect
          </button>
        </div>
      </div>

      {apiError && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
          <span>{apiError}</span>
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="glass-panel rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            ['inbox', 'Inbox'],
            ['unread', 'Unread'],
            ['sent', 'Sent'],
            ['all', 'All Mail'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                filter === key
                  ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.05] border border-transparent'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setActiveQuery(searchInput);
          }}
          className="flex items-center gap-2 w-full md:w-80"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search sender or subject..."
              className="tp-input pl-9 py-1.5 text-xs"
            />
          </div>
          <button type="submit" className="glass-btn px-3 py-1.5 text-xs font-medium text-[#F8FAFC] rounded-lg cursor-pointer">
            Search
          </button>
        </form>
      </div>

      {/* Split Inbox & Reader */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[420px]">
        <div className="lg:col-span-5 glass-panel rounded-2xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between text-xs text-[#94A3B8]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#F8FAFC]">
              <Inbox className="w-3.5 h-3.5 text-[#38BDF8]" />
              Messages ({messages.length})
            </span>
          </div>

          {loading ? (
            <div className="p-4 space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-16 bg-white/[0.04] rounded-xl animate-pulse" />
              ))}
            </div>
          ) : messages.length === 0 ? (
            <div className="p-10 text-center space-y-2 my-auto">
              <Inbox className="w-8 h-8 text-[#64748B] mx-auto" />
              <p className="text-sm font-medium text-[#CBD5E1]">No messages found</p>
              <p className="text-xs text-[#94A3B8]">
                {activeQuery ? 'Try clearing your search filter.' : 'Your selected Gmail folder has no messages.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06] overflow-y-auto max-h-[540px]">
              {messages.map((msg) => {
                const isSelected = selected?.id === msg.id;
                return (
                  <button
                    key={msg.id}
                    type="button"
                    onClick={() => setSelected(msg)}
                    className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                      isSelected ? 'bg-[#00D98B]/10 border-l-2 border-[#00D98B]' : 'hover:bg-white/[0.03] border-l-2 border-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <span className={`text-xs truncate ${msg.unread ? 'font-bold text-[#F8FAFC]' : 'font-medium text-[#CBD5E1]'}`}>
                        {msg.from}
                      </span>
                      <span className="text-[11px] text-[#64748B] shrink-0 tabular-nums">{msg.date}</span>
                    </div>
                    <p className={`text-xs truncate ${msg.unread ? 'font-semibold text-[#00D98B]' : 'text-[#CBD5E1]/90'}`}>
                      {msg.subject}
                    </p>
                    <p className="text-[11px] text-[#94A3B8] truncate mt-0.5">{msg.snippet}</p>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 glass-panel rounded-2xl p-6 flex flex-col">
          {!selected ? (
            <div className="my-auto text-center py-12 space-y-2">
              <MailOpen className="w-8 h-8 text-[#64748B] mx-auto" />
              <p className="text-sm font-medium text-[#CBD5E1]">Select a message to read</p>
              <p className="text-xs text-[#94A3B8]">Message contents are rendered as safe plain text.</p>
            </div>
          ) : (
            <div className="space-y-4 flex-1 flex flex-col">
              <div className="pb-4 border-b border-white/[0.08] space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <h2 className="text-base font-semibold text-[#F8FAFC] leading-snug">
                    {selected.subject}
                  </h2>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openReply(selected)}
                      className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#00D98B] rounded-lg cursor-pointer"
                    >
                      <Reply className="w-3.5 h-3.5" />
                      Reply
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmAction({
                          kind: 'toggle_read',
                          message: selected,
                          markRead: selected.unread,
                        })
                      }
                      className="glass-btn px-3 py-1.5 text-xs font-medium text-[#CBD5E1] rounded-lg cursor-pointer"
                    >
                      {selected.unread ? 'Mark Read' : 'Mark Unread'}
                    </button>
                    <button
                      type="button"
                      aria-label="Move message to Trash"
                      onClick={() => setConfirmAction({ kind: 'trash', message: selected })}
                      className="glass-btn p-1.5 text-[#94A3B8] hover:text-rose-400 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="text-xs text-[#94A3B8] space-y-0.5">
                  <p>From: <span className="text-[#CBD5E1]">{selected.from}</span></p>
                  {selected.to && <p>To: <span className="text-[#CBD5E1]">{selected.to}</span></p>}
                  <p>Date: <span className="text-[#CBD5E1] tabular-nums">{selected.date}</span></p>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto max-h-[420px] whitespace-pre-wrap break-words text-sm text-[#CBD5E1] leading-relaxed">
                {selected.bodyText}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Compose / Reply Modal */}
      {composeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-[#050A12]/80 backdrop-blur-sm" onClick={() => setComposeOpen(false)} />
          <form
            onSubmit={requestSendConfirm}
            className="relative z-10 w-full max-w-xl glass-panel rounded-2xl p-6 space-y-4 border border-white/15"
          >
            <div className="flex items-center justify-between">
              <h2 className="tp-card-title text-[#F8FAFC]">
                {composeThreadId ? 'Reply via Gmail' : 'New Gmail Message'}
              </h2>
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                aria-label="Close compose dialog"
                className="p-1 text-[#94A3B8] hover:text-[#F8FAFC] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1">To</label>
                <input
                  required
                  type="email"
                  value={composeTo}
                  onChange={(e) => setComposeTo(e.target.value)}
                  placeholder="recipient@example.com"
                  className="tp-input text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Subject</label>
                <input
                  required
                  type="text"
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder="TASKPAYCOM Support Update"
                  className="tp-input text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Message</label>
                <textarea
                  required
                  rows={7}
                  value={composeBody}
                  onChange={(e) => setComposeBody(e.target.value)}
                  placeholder="Write your official reply..."
                  className="tp-input text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="glass-btn px-4 py-2 text-xs font-medium text-[#CBD5E1] rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="cta-emerald-glow inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] rounded-xl cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Review &amp; Send
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mandatory Explicit Confirmation Modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-[#050A12]/85 backdrop-blur-sm" onClick={() => !executing && setConfirmAction(null)} />
          <div className="relative z-10 w-full max-w-md glass-panel rounded-2xl p-6 space-y-4 border border-amber-400/25">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
              <div className="space-y-1.5 min-w-0">
                <h3 className="text-base font-semibold text-[#F8FAFC]">
                  {confirmAction.kind === 'send'
                    ? 'Confirm sending email'
                    : confirmAction.kind === 'trash'
                      ? 'Confirm moving to Trash'
                      : confirmAction.markRead
                        ? 'Confirm marking as read'
                        : 'Confirm marking as unread'}
                </h3>
                {confirmAction.kind === 'send' && (
                  <div className="text-xs text-[#CBD5E1] space-y-1 break-words">
                    <p><span className="text-[#94A3B8]">To:</span> {confirmAction.to}</p>
                    <p><span className="text-[#94A3B8]">Subject:</span> {confirmAction.subject}</p>
                    <p className="text-[#94A3B8] pt-1">
                      This will send a real email from <span className="text-[#F8FAFC]">{profileEmail || firebaseUser?.email}</span>.
                    </p>
                  </div>
                )}
                {confirmAction.kind === 'trash' && (
                  <p className="text-xs text-[#CBD5E1]">
                    Move &ldquo;{confirmAction.message.subject}&rdquo; from {confirmAction.message.from} to Gmail Trash?
                  </p>
                )}
                {confirmAction.kind === 'toggle_read' && (
                  <p className="text-xs text-[#CBD5E1]">
                    Update the read status of &ldquo;{confirmAction.message.subject}&rdquo; in Gmail?
                  </p>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={executing}
                onClick={() => setConfirmAction(null)}
                className="glass-btn px-4 py-2 text-xs font-medium text-[#CBD5E1] rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={executing}
                onClick={() => void executeConfirmedAction()}
                className={`px-4 py-2 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-60 ${
                  confirmAction.kind === 'trash'
                    ? 'bg-rose-500 hover:bg-rose-400 text-white'
                    : 'bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12]'
                }`}
              >
                {executing ? 'Processing...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
