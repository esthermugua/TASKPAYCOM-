import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  CheckCircle2,
  ChevronDown,
  Download,
  Edit3,
  FileText,
  Forward,
  History,
  Inbox,
  Loader2,
  LogOut,
  Mail,
  MailOpen,
  Paperclip,
  PenSquare,
  Plus,
  RefreshCw,
  Reply,
  ReplyAll,
  RotateCcw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { formatBytes, MAX_ATTACHMENT_BYTES } from '../../config/gmail';
import {
  createGmailDraft,
  createGmailLabel,
  deleteGmailDraft,
  deleteGmailLabel,
  extractEmailAddress,
  fetchGmailAttachment,
  fetchGmailProfile,
  getGmailThread,
  GMAIL_PERMISSION_DISCLOSURES,
  GmailApiError,
  listGmailLabels,
  listGmailMessages,
  loadEmailAuditLogs,
  modifyGmailMessage,
  permanentlyDeleteGmailMessage,
  recordEmailAudit,
  revokeGoogleToken,
  sanitizeHeaderValue,
  sendGmailDraft,
  sendGmailMessage,
  trashGmailMessage,
  untrashGmailMessage,
  updateGmailDraft,
  updateGmailLabel,
  type EmailAuditEntry,
  type ExtendedFolderId,
  type GmailAttachmentInfo,
  type GmailLabel,
  type GmailMessageView,
  type GmailOutgoingAttachment,
  type GmailProfileInfo,
} from '../../lib/gmailClient';
import { GmailSettingsPanel } from '../email/GmailSettingsPanel';

interface GmailSupportViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  title?: string;
  subtitle?: string;
}

type EmailViewMode = 'mail' | 'settings' | 'audit';

const FOLDER_ITEMS: { id: ExtendedFolderId; label: string }[] = [
  { id: 'inbox', label: 'Inbox' },
  { id: 'unread', label: 'Unread' },
  { id: 'starred', label: 'Starred' },
  { id: 'sent', label: 'Sent' },
  { id: 'drafts', label: 'Drafts' },
  { id: 'archived', label: 'Archived' },
  { id: 'trash', label: 'Trash' },
  { id: 'spam', label: 'Spam' },
  { id: 'all_mail', label: 'All Mail' },
];

type ConfirmAction =
  | {
      kind: 'send';
      to: string;
      cc: string;
      bcc: string;
      subject: string;
      body: string;
      threadId?: string;
      inReplyTo?: string;
      draftId?: string;
      attachments: GmailOutgoingAttachment[];
    }
  | { kind: 'trash'; message: GmailMessageView }
  | { kind: 'restore'; message: GmailMessageView }
  | { kind: 'permanent_delete'; message: GmailMessageView }
  | { kind: 'archive'; message: GmailMessageView; unarchive: boolean }
  | { kind: 'delete_draft'; message: GmailMessageView }
  | { kind: 'delete_label'; label: GmailLabel }
  | { kind: 'rename_label'; label: GmailLabel; newName: string }
  | { kind: 'disconnect' };

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to read attachment file.'));
    reader.readAsDataURL(file);
  });
}

function formatAuditTime(ts: EmailAuditEntry['createdAt']): string {
  try {
    if (ts?.toDate) return ts.toDate().toLocaleString();
    if (ts?.toMillis) return new Date(ts.toMillis()).toLocaleString();
  } catch {
    // ignore formatting issue
  }
  return '—';
}

export function GmailSupportView({
  onToast,
  title = 'TASKPAY Email Centre',
  subtitle = 'Connect your authorized Google Gmail account to send, receive, organize, and audit organizational emails.',
}: GmailSupportViewProps) {
  const {
    firebaseUser,
    isAdmin,
    gmailAccessToken,
    gmailConnecting,
    gmailError,
    connectGmail,
    disconnectGmail,
    clearGmailToken,
  } = useAuth();

  const [viewMode, setViewMode] = useState<EmailViewMode>('mail');
  const [profile, setProfile] = useState<GmailProfileInfo | null>(null);
  const [labels, setLabels] = useState<GmailLabel[]>([]);
  const [messages, setMessages] = useState<GmailMessageView[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [selected, setSelected] = useState<GmailMessageView | null>(null);
  const [threadMessages, setThreadMessages] = useState<GmailMessageView[]>([]);

  const [folder, setFolder] = useState<ExtendedFolderId>('inbox');
  const [selectedLabelId, setSelectedLabelId] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [filterSubject, setFilterSubject] = useState('');
  const [filterAfter, setFilterAfter] = useState('');
  const [filterHasAtt, setFilterHasAtt] = useState(false);
  const [activeQuery, setActiveQuery] = useState('');

  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [apiError, setApiError] = useState<{ kind: string; message: string } | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [showPermissions, setShowPermissions] = useState(true);

  // Label management
  const [newLabelName, setNewLabelName] = useState('');
  const [creatingLabel, setCreatingLabel] = useState(false);
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
  const [editingLabelName, setEditingLabelName] = useState('');
  const [showLabelMenu, setShowLabelMenu] = useState(false);

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<EmailAuditEntry[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  // Composer state
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeMode, setComposeMode] = useState<'compose' | 'reply' | 'reply_all' | 'forward' | 'draft'>('compose');
  const [composeDraftId, setComposeDraftId] = useState<string | undefined>(undefined);
  const [composeTo, setComposeTo] = useState('');
  const [composeCc, setComposeCc] = useState('');
  const [composeBcc, setComposeBcc] = useState('');
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeThreadId, setComposeThreadId] = useState<string | undefined>(undefined);
  const [composeInReplyTo, setComposeInReplyTo] = useState<string | undefined>(undefined);
  const [composeAttachments, setComposeAttachments] = useState<GmailOutgoingAttachment[]>([]);
  const [savingDraft, setSavingDraft] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Confirmation modal
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [executing, setExecuting] = useState(false);

  const audit = useCallback(
    (
      action: string,
      opts: { recipient?: string; subject?: string; gmailMessageId?: string; result: 'success' | 'failed' | 'denied'; errorMessage?: string },
    ) => {
      if (!firebaseUser?.uid || !firebaseUser.email) return;
      void recordEmailAudit({
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email,
        mailboxEmail: profile?.emailAddress || firebaseUser.email,
        action,
        recipient: opts.recipient,
        subject: opts.subject,
        gmailMessageId: opts.gmailMessageId,
        result: opts.result,
        errorMessage: opts.errorMessage,
      });
    },
    [firebaseUser, profile?.emailAddress],
  );

  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof GmailApiError) {
        if (err.kind === 'expired') {
          clearGmailToken();
          setSessionExpired(true);
          setApiError({ kind: 'expired', message: err.message });
          return;
        }
        setApiError({ kind: err.kind, message: err.message });
        return;
      }
      setApiError({ kind: 'api_error', message: err instanceof Error ? err.message : fallback });
    },
    [clearGmailToken],
  );

  const refreshProfileAndLabels = useCallback(async () => {
    if (!gmailAccessToken) return;
    try {
      const [p, l] = await Promise.all([
        fetchGmailProfile(gmailAccessToken),
        listGmailLabels(gmailAccessToken),
      ]);
      setProfile(p);
      setLabels(l);
    } catch (err) {
      handleApiError(err, 'Unable to load Gmail profile or labels.');
    }
  }, [gmailAccessToken, handleApiError]);

  const fetchMessages = useCallback(
    async (append = false, pageTok?: string) => {
      if (!gmailAccessToken) return;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setApiError(null);
      setSessionExpired(false);

      try {
        const res = await listGmailMessages(gmailAccessToken, {
          folder: selectedLabelId ? undefined : folder,
          labelId: selectedLabelId || undefined,
          query: activeQuery,
          pageToken: append ? pageTok : undefined,
          maxResults: 18,
        });
        setMessages((prev) => (append ? [...prev, ...res.messages] : res.messages));
        setNextPageToken(res.nextPageToken);
        if (!append) {
          setSelected((curr) =>
            curr ? res.messages.find((m) => m.id === curr.id) || res.messages[0] || null : res.messages[0] || null,
          );
        }
      } catch (err) {
        handleApiError(err, 'Unable to reach Gmail right now.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [gmailAccessToken, folder, selectedLabelId, activeQuery, handleApiError],
  );

  const fetchAudit = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingAudit(true);
    setAuditError(null);
    try {
      const logs = await loadEmailAuditLogs(40);
      setAuditLogs(logs);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Unable to load audit log.');
    } finally {
      setLoadingAudit(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (gmailAccessToken) {
      void refreshProfileAndLabels();
    }
  }, [gmailAccessToken, refreshProfileAndLabels]);

  useEffect(() => {
    if (gmailAccessToken && viewMode === 'mail') {
      void fetchMessages(false);
    }
  }, [gmailAccessToken, viewMode, fetchMessages]);

  useEffect(() => {
    if (viewMode === 'audit' && isAdmin) {
      void fetchAudit();
    }
  }, [viewMode, isAdmin, fetchAudit]);

  const openMessage = async (msg: GmailMessageView) => {
    setSelected(msg);
    setShowLabelMenu(false);
    setThreadMessages([msg]);
    if (!gmailAccessToken || msg.draftId) return;
    setLoadingThread(true);
    try {
      const fullThread = await getGmailThread(gmailAccessToken, msg.threadId);
      setThreadMessages(fullThread.length > 0 ? fullThread : [msg]);
    } catch (err) {
      handleApiError(err, 'Unable to load full conversation thread.');
    } finally {
      setLoadingThread(false);
    }
  };

  const handleConnect = async () => {
    setSessionExpired(false);
    setApiError(null);
    const ok = await connectGmail();
    if (ok) {
      onToast('success', 'Gmail connected securely for this session.');
      audit('GMAIL_CONNECTED', { subject: 'OAuth session established (in-memory only)', result: 'success' });
    } else {
      audit('GMAIL_CONNECT_FAILED', { subject: 'OAuth connection did not complete', result: 'failed' });
    }
  };

  const applySearch = (e: React.FormEvent) => {
    e.preventDefault();
    const parts: string[] = [];
    if (searchInput.trim()) parts.push(searchInput.trim());
    if (filterFrom.trim()) parts.push(`from:${filterFrom.trim()}`);
    if (filterTo.trim()) parts.push(`to:${filterTo.trim()}`);
    if (filterSubject.trim()) parts.push(`subject:(${filterSubject.trim()})`);
    if (filterAfter.trim()) parts.push(`after:${filterAfter.trim().replace(/-/g, '/')}`);
    if (filterHasAtt) parts.push('has:attachment');
    setActiveQuery(parts.join(' '));
  };

  const clearSearch = () => {
    setSearchInput('');
    setFilterFrom('');
    setFilterTo('');
    setFilterSubject('');
    setFilterAfter('');
    setFilterHasAtt(false);
    setActiveQuery('');
  };

  const openCompose = () => {
    setComposeMode('compose');
    setComposeDraftId(undefined);
    setComposeTo('');
    setComposeCc('');
    setComposeBcc('');
    setShowCcBcc(false);
    setComposeSubject('');
    setComposeBody('');
    setComposeThreadId(undefined);
    setComposeInReplyTo(undefined);
    setComposeAttachments([]);
    setComposeOpen(true);
  };

  const openReply = (msg: GmailMessageView, mode: 'reply' | 'reply_all' | 'forward') => {
    setComposeMode(mode);
    setComposeDraftId(undefined);
    setComposeAttachments([]);
    if (mode === 'forward') {
      setComposeTo('');
      setComposeCc('');
      setComposeBcc('');
      setShowCcBcc(false);
      setComposeSubject(msg.subject.toLowerCase().startsWith('fwd:') ? msg.subject : `Fwd: ${msg.subject}`);
      setComposeBody(
        `\n\n---------- Forwarded message ---------\nFrom: ${msg.from}\nDate: ${msg.date}\nSubject: ${msg.subject}\n\n${msg.bodyText}`,
      );
      setComposeThreadId(undefined);
      setComposeInReplyTo(undefined);
    } else {
      setComposeTo(extractEmailAddress(msg.from));
      setComposeCc(mode === 'reply_all' ? msg.cc : '');
      setComposeBcc('');
      setShowCcBcc(mode === 'reply_all' && Boolean(msg.cc));
      setComposeSubject(msg.subject.toLowerCase().startsWith('re:') ? msg.subject : `Re: ${msg.subject}`);
      setComposeBody('');
      setComposeThreadId(msg.threadId);
      setComposeInReplyTo(msg.messageIdHeader || undefined);
    }
    setComposeOpen(true);
  };

  const openDraftEditor = (msg: GmailMessageView) => {
    setComposeMode('draft');
    setComposeDraftId(msg.draftId);
    setComposeTo(msg.to);
    setComposeCc(msg.cc);
    setComposeBcc(msg.bcc);
    setShowCcBcc(Boolean(msg.cc || msg.bcc));
    setComposeSubject(msg.subject === '(No subject)' ? '' : msg.subject);
    setComposeBody(msg.bodyText === '(No plain-text preview available for this message.)' ? '' : msg.bodyText);
    setComposeThreadId(msg.threadId);
    setComposeInReplyTo(msg.messageIdHeader || undefined);
    setComposeAttachments([]);
    setComposeOpen(true);
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const added: GmailOutgoingAttachment[] = [];
    for (const file of files) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        onToast('error', `"${file.name}" exceeds the 5 MB attachment limit.`);
        continue;
      }
      if (composeAttachments.length + added.length >= 5) {
        onToast('error', 'Maximum 5 attachments per email.');
        break;
      }
      const contentBase64 = await fileToBase64(file);
      added.push({
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        contentBase64,
        size: file.size,
      });
    }
    setComposeAttachments((prev) => [...prev, ...added]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSaveDraft = async () => {
    if (!gmailAccessToken) return;
    setSavingDraft(true);
    try {
      const payload = {
        from: profile?.emailAddress,
        to: sanitizeHeaderValue(composeTo),
        cc: sanitizeHeaderValue(composeCc),
        bcc: sanitizeHeaderValue(composeBcc),
        subject: sanitizeHeaderValue(composeSubject) || '(Draft)',
        body: composeBody,
        threadId: composeThreadId,
        inReplyTo: composeInReplyTo,
        attachments: composeAttachments,
      };
      if (composeDraftId) {
        const res = await updateGmailDraft(gmailAccessToken, composeDraftId, payload);
        audit('DRAFT_UPDATED', { recipient: payload.to, subject: payload.subject, gmailMessageId: res.message?.id || composeDraftId, result: 'success' });
        onToast('success', 'Draft updated in Gmail.');
      } else {
        const res = await createGmailDraft(gmailAccessToken, payload);
        setComposeDraftId(res.id);
        audit('DRAFT_SAVED', { recipient: payload.to, subject: payload.subject, gmailMessageId: res.message?.id || res.id, result: 'success' });
        onToast('success', 'Draft saved in Gmail.');
      }
      setComposeOpen(false);
      if (folder === 'drafts') void fetchMessages(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save draft.';
      audit('DRAFT_SAVE_FAILED', { subject: composeSubject, result: 'failed', errorMessage: msg });
      handleApiError(err, msg);
      onToast('error', msg);
    } finally {
      setSavingDraft(false);
    }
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
    if (composeBody.trim().length < 1) {
      onToast('error', 'Write a message body before sending.');
      return;
    }
    setConfirmAction({
      kind: 'send',
      to,
      cc: sanitizeHeaderValue(composeCc),
      bcc: sanitizeHeaderValue(composeBcc),
      subject,
      body: composeBody.trim(),
      threadId: composeThreadId,
      inReplyTo: composeInReplyTo,
      draftId: composeDraftId,
      attachments: composeAttachments,
    });
  };

  const handleDownloadAttachment = async (msg: GmailMessageView, att: GmailAttachmentInfo) => {
    if (!gmailAccessToken) return;
    try {
      const res = await fetchGmailAttachment(gmailAccessToken, msg.id, att.attachmentId);
      const bin = atob(res.dataBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: att.mimeType || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = att.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      const msgText = err instanceof Error ? err.message : 'Unable to download attachment.';
      handleApiError(err, msgText);
      onToast('error', msgText);
    }
  };

  const handleToggleStar = async (msg: GmailMessageView) => {
    if (!gmailAccessToken) return;
    try {
      await modifyGmailMessage(
        gmailAccessToken,
        msg.id,
        msg.starred ? [] : ['STARRED'],
        msg.starred ? ['STARRED'] : [],
      );
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, starred: !msg.starred } : m)));
      if (selected?.id === msg.id) setSelected({ ...selected, starred: !msg.starred });
    } catch (err) {
      handleApiError(err, 'Unable to update star status.');
      onToast('error', err instanceof Error ? err.message : 'Unable to update star status.');
    }
  };

  const handleToggleRead = async (msg: GmailMessageView) => {
    if (!gmailAccessToken) return;
    try {
      await modifyGmailMessage(
        gmailAccessToken,
        msg.id,
        msg.unread ? [] : ['UNREAD'],
        msg.unread ? ['UNREAD'] : [],
      );
      const nextUnread = !msg.unread;
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, unread: nextUnread } : m)));
      if (selected?.id === msg.id) setSelected({ ...selected, unread: nextUnread });
      audit(nextUnread ? 'MARKED_UNREAD' : 'MARKED_READ', { subject: msg.subject, gmailMessageId: msg.id, result: 'success' });
      onToast('success', nextUnread ? 'Marked as unread.' : 'Marked as read.');
    } catch (err) {
      handleApiError(err, 'Unable to update read status.');
      onToast('error', err instanceof Error ? err.message : 'Unable to update read status.');
    }
  };

  const handleToggleMessageLabel = async (msg: GmailMessageView, label: GmailLabel) => {
    if (!gmailAccessToken) return;
    const has = msg.labelIds.includes(label.id);
    try {
      const updated = await modifyGmailMessage(
        gmailAccessToken,
        msg.id,
        has ? [] : [label.id],
        has ? [label.id] : [],
      );
      const nextIds = updated.labelIds || (has ? msg.labelIds.filter((id) => id !== label.id) : [...msg.labelIds, label.id]);
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, labelIds: nextIds } : m)));
      if (selected?.id === msg.id) setSelected({ ...selected, labelIds: nextIds });
      audit(has ? 'LABEL_REMOVED' : 'LABEL_APPLIED', { subject: label.name, gmailMessageId: msg.id, result: 'success' });
      onToast('success', has ? `Removed "${label.name}".` : `Applied "${label.name}".`);
    } catch (err) {
      handleApiError(err, 'Unable to update message label.');
      onToast('error', err instanceof Error ? err.message : 'Unable to update message label.');
    }
  };

  const handleCreateLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gmailAccessToken || newLabelName.trim().length < 2) return;
    setCreatingLabel(true);
    try {
      const created = await createGmailLabel(gmailAccessToken, newLabelName.trim());
      setNewLabelName('');
      audit('LABEL_CREATED', { subject: created.name, result: 'success' });
      onToast('success', `Label "${created.name}" created.`);
      await refreshProfileAndLabels();
    } catch (err) {
      handleApiError(err, 'Unable to create label.');
      onToast('error', err instanceof Error ? err.message : 'Unable to create label.');
    } finally {
      setCreatingLabel(false);
    }
  };

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;
    setExecuting(true);
    try {
      if (confirmAction.kind === 'disconnect') {
        const tokenToRevoke = gmailAccessToken;
        if (tokenToRevoke) {
          await revokeGoogleToken(tokenToRevoke);
        }
        audit('GMAIL_DISCONNECTED_REVOKED', { subject: 'Token revoked and session cleared', result: 'success' });
        disconnectGmail();
        setMessages([]);
        setSelected(null);
        setThreadMessages([]);
        setLabels([]);
        setProfile(null);
        setViewMode('mail');
        onToast('success', 'Gmail disconnected and session token revoked.');
        setConfirmAction(null);
        return;
      }

      if (!gmailAccessToken) {
        setConfirmAction(null);
        return;
      }

      if (confirmAction.kind === 'send') {
        let sentId = '';
        if (confirmAction.draftId && confirmAction.attachments.length === 0) {
          // Update draft first so latest edits are preserved, then send draft.
          await updateGmailDraft(gmailAccessToken, confirmAction.draftId, {
            from: profile?.emailAddress,
            to: confirmAction.to,
            cc: confirmAction.cc,
            bcc: confirmAction.bcc,
            subject: confirmAction.subject,
            body: confirmAction.body,
            threadId: confirmAction.threadId,
            inReplyTo: confirmAction.inReplyTo,
          });
          const res = await sendGmailDraft(gmailAccessToken, confirmAction.draftId);
          sentId = res.id;
        } else {
          const res = await sendGmailMessage(gmailAccessToken, {
            from: profile?.emailAddress,
            to: confirmAction.to,
            cc: confirmAction.cc,
            bcc: confirmAction.bcc,
            subject: confirmAction.subject,
            body: confirmAction.body,
            threadId: confirmAction.threadId,
            inReplyTo: confirmAction.inReplyTo,
            attachments: confirmAction.attachments,
          });
          sentId = res.id;
          if (confirmAction.draftId) {
            await deleteGmailDraft(gmailAccessToken, confirmAction.draftId).catch(() => {});
          }
        }
        audit('EMAIL_SENT', {
          recipient: confirmAction.to,
          subject: confirmAction.subject,
          gmailMessageId: sentId,
          result: 'success',
        });
        onToast('success', 'Email sent via Gmail.');
        setComposeOpen(false);
        setComposeDraftId(undefined);
        await fetchMessages(false);
      } else if (confirmAction.kind === 'trash') {
        await trashGmailMessage(gmailAccessToken, confirmAction.message.id);
        audit('MESSAGE_TRASHED', { subject: confirmAction.message.subject, gmailMessageId: confirmAction.message.id, result: 'success' });
        onToast('success', 'Message moved to Trash.');
        setMessages((prev) => prev.filter((m) => m.id !== confirmAction.message.id));
        if (selected?.id === confirmAction.message.id) {
          setSelected(null);
          setThreadMessages([]);
        }
      } else if (confirmAction.kind === 'restore') {
        await untrashGmailMessage(gmailAccessToken, confirmAction.message.id);
        audit('MESSAGE_RESTORED', { subject: confirmAction.message.subject, gmailMessageId: confirmAction.message.id, result: 'success' });
        onToast('success', 'Message restored from Trash.');
        setMessages((prev) => prev.filter((m) => m.id !== confirmAction.message.id));
        if (selected?.id === confirmAction.message.id) {
          setSelected(null);
          setThreadMessages([]);
        }
      } else if (confirmAction.kind === 'permanent_delete') {
        await permanentlyDeleteGmailMessage(gmailAccessToken, confirmAction.message.id);
        audit('MESSAGE_PERMANENTLY_DELETED', { subject: confirmAction.message.subject, gmailMessageId: confirmAction.message.id, result: 'success' });
        onToast('success', 'Message permanently deleted.');
        setMessages((prev) => prev.filter((m) => m.id !== confirmAction.message.id));
        if (selected?.id === confirmAction.message.id) {
          setSelected(null);
          setThreadMessages([]);
        }
      } else if (confirmAction.kind === 'archive') {
        await modifyGmailMessage(
          gmailAccessToken,
          confirmAction.message.id,
          confirmAction.unarchive ? ['INBOX'] : [],
          confirmAction.unarchive ? [] : ['INBOX'],
        );
        audit(confirmAction.unarchive ? 'MESSAGE_UNARCHIVED' : 'MESSAGE_ARCHIVED', {
          subject: confirmAction.message.subject,
          gmailMessageId: confirmAction.message.id,
          result: 'success',
        });
        onToast('success', confirmAction.unarchive ? 'Moved back to Inbox.' : 'Conversation archived.');
        await fetchMessages(false);
      } else if (confirmAction.kind === 'delete_draft' && confirmAction.message.draftId) {
        await deleteGmailDraft(gmailAccessToken, confirmAction.message.draftId);
        audit('DRAFT_DELETED', { subject: confirmAction.message.subject, gmailMessageId: confirmAction.message.draftId, result: 'success' });
        onToast('success', 'Draft deleted.');
        setMessages((prev) => prev.filter((m) => m.id !== confirmAction.message.id));
        setSelected(null);
        setThreadMessages([]);
      } else if (confirmAction.kind === 'delete_label') {
        await deleteGmailLabel(gmailAccessToken, confirmAction.label.id);
        audit('LABEL_DELETED', { subject: confirmAction.label.name, result: 'success' });
        if (selectedLabelId === confirmAction.label.id) setSelectedLabelId('');
        onToast('success', `Label "${confirmAction.label.name}" deleted.`);
        await refreshProfileAndLabels();
      } else if (confirmAction.kind === 'rename_label') {
        await updateGmailLabel(gmailAccessToken, confirmAction.label.id, confirmAction.newName);
        audit('LABEL_RENAMED', { subject: `${confirmAction.label.name} -> ${confirmAction.newName}`, result: 'success' });
        setEditingLabelId(null);
        onToast('success', 'Label renamed.');
        await refreshProfileAndLabels();
      }
      setConfirmAction(null);
    } catch (err) {
      const msgText = err instanceof Error ? err.message : 'Gmail action failed.';
      audit('ACTION_FAILED', { subject: confirmAction.kind, result: 'failed', errorMessage: msgText });
      handleApiError(err, msgText);
      onToast('error', msgText);
      setConfirmAction(null);
    } finally {
      setExecuting(false);
    }
  };

  const userLabelMap = useMemo(() => {
    const map = new Map<string, GmailLabel>();
    for (const l of labels) map.set(l.id, l);
    return map;
  }, [labels]);

  // SIGNED-OUT / PRE-AUTHORIZATION SCREEN
  if (!gmailAccessToken) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">{title}</h1>
          <p className="text-sm text-[#94A3B8] mt-1">{subtitle}</p>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-7 glass-panel rounded-2xl p-7 space-y-5">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-[#38BDF8]/15 border border-[#38BDF8]/25 flex items-center justify-center text-[#38BDF8] shrink-0">
                <Mail className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-semibold text-[#F8FAFC]">
                  {sessionExpired ? 'Reconnect your Gmail session' : 'Authorize TASKPAY.COM Gmail Email Centre'}
                </h2>
                <p className="text-sm text-[#94A3B8] leading-relaxed">
                  Connect your authorized Google account ({firebaseUser?.email || 'verified Google email'}) via Google&apos;s official OAuth 2.0 consent dialog to operate real Inbox, Sent, Drafts, Archived, Trash, Labels, Attachments, and Settings workflows.
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-[#080F1B]/80 border border-white/[0.08] p-4 space-y-2 text-xs text-[#CBD5E1]">
              <div className="flex items-center gap-2 font-semibold text-[#00D98B]">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                Session Security &amp; Token Handling
              </div>
              <ul className="space-y-1.5 list-disc list-inside text-[#94A3B8]">
                <li>Access tokens remain strictly in browser memory for this tab session only.</li>
                <li>No OAuth tokens, client secrets, or raw email bodies are stored in Firestore or browser storage.</li>
                <li>Clicking Disconnect immediately revokes your active token with Google and clears local state.</li>
                <li>Every send, archive, trash, permanent delete, label change, and setting update requires your explicit confirmation.</li>
              </ul>
            </div>

            {(gmailError || apiError?.message) && (
              <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{gmailError || apiError?.message}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={gmailConnecting}
                onClick={() => void handleConnect()}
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
                      : 'Sign in with Google'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setShowPermissions((v) => !v)}
                className="glass-btn px-3.5 py-2.5 text-xs text-[#CBD5E1] rounded-xl cursor-pointer"
              >
                {showPermissions ? 'Hide Permissions Guide' : 'Review Permissions'}
              </button>
            </div>
          </div>

          {/* Permissions Breakdown Card */}
          {showPermissions && (
            <div className="xl:col-span-5 glass-panel rounded-2xl p-6 space-y-3.5">
              <div>
                <h3 className="text-sm font-semibold text-[#F8FAFC]">Permissions Requested Before Authorization</h3>
                <p className="text-xs text-[#94A3B8] mt-0.5">
                  Each permission maps directly to a TASKPAY Email Centre capability.
                </p>
              </div>
              <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                {GMAIL_PERMISSION_DISCLOSURES.map((perm) => (
                  <div key={perm.id} className="rounded-xl bg-[#080F1B]/70 border border-white/[0.06] p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#F8FAFC] inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#00D98B] shrink-0" />
                        {perm.title}
                      </span>
                      <span className="text-[10px] text-[#38BDF8] font-medium">{perm.category}</span>
                    </div>
                    <p className="text-[11px] text-[#94A3B8] leading-relaxed">{perm.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // AUTHENTICATED EMAIL CENTRE
  return (
    <div className="space-y-5">
      {/* Header & Connection Status Bar */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="tp-page-title text-[#F8FAFC]">{title}</h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#94A3B8]">
            <span className="inline-flex items-center gap-1.5 text-[#00D98B] font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {profile?.emailAddress || firebaseUser?.email}
            </span>
            {profile && (
              <span className="tabular-nums">
                {profile.messagesTotal.toLocaleString()} messages · {profile.threadsTotal.toLocaleString()} threads
              </span>
            )}
            <span>In-memory session only</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
            onClick={() => {
              void refreshProfileAndLabels();
              if (viewMode === 'mail') void fetchMessages(false);
              if (viewMode === 'audit') void fetchAudit();
            }}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setConfirmAction({ kind: 'disconnect' })}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:text-rose-300 rounded-xl cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Disconnect &amp; Revoke
          </button>
        </div>
      </div>

      {/* Mode Switcher Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.08] pb-3">
        <button
          type="button"
          onClick={() => setViewMode('mail')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
            viewMode === 'mail'
              ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30'
              : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
          }`}
        >
          <Inbox className="w-3.5 h-3.5" />
          Mailbox
        </button>
        <button
          type="button"
          onClick={() => setViewMode('settings')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
            viewMode === 'settings'
              ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30'
              : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
          }`}
        >
          <Settings className="w-3.5 h-3.5" />
          Settings &amp; Filters
        </button>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setViewMode('audit')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              viewMode === 'audit'
                ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30'
                : 'text-[#94A3B8] hover:text-[#F8FAFC] border border-transparent'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Audit Log
          </button>
        )}
      </div>

      {apiError && (
        <div className="flex items-start justify-between gap-3 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <span>{apiError.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setApiError(null)}
            className="text-rose-300 hover:text-white cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* SETTINGS & FILTERS TAB */}
      {viewMode === 'settings' && (
        <GmailSettingsPanel
          token={gmailAccessToken}
          labels={labels}
          onUnauthorized={() => {
            clearGmailToken();
            setSessionExpired(true);
          }}
          onAudit={(action, subject, result, errorMessage) =>
            audit(action, { subject, result, errorMessage })
          }
          onToast={onToast}
        />
      )}

      {/* AUDIT LOG TAB */}
      {viewMode === 'audit' && isAdmin && (
        <div className="glass-panel rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="tp-card-title text-[#F8FAFC]">Email Activity Audit Log</h2>
              <p className="text-xs text-[#94A3B8] mt-0.5">
                Records actions, actors, timestamps, and metadata only — email bodies and attachments are never stored.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void fetchAudit()}
              className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#F8FAFC] rounded-lg cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingAudit ? 'animate-spin' : ''}`} />
              Reload
            </button>
          </div>

          {auditError && (
            <p className="text-xs text-rose-300">{auditError}</p>
          )}

          {loadingAudit ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#94A3B8]">
              <Loader2 className="w-4 h-4 animate-spin text-[#00D98B]" />
              Loading audit history...
            </div>
          ) : auditLogs.length === 0 ? (
            <p className="text-xs text-[#94A3B8] py-8 text-center">No email audit records logged yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[#94A3B8]">
                    <th className="py-2 pr-3">Time</th>
                    <th className="py-2 px-2">Action</th>
                    <th className="py-2 px-2">Actor</th>
                    <th className="py-2 px-2">Recipient / Target</th>
                    <th className="py-2 px-2">Subject / Detail</th>
                    <th className="py-2 pl-2">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="text-[#CBD5E1]">
                      <td className="py-2 pr-3 whitespace-nowrap text-[11px] text-[#94A3B8] tabular-nums">
                        {formatAuditTime(log.createdAt)}
                      </td>
                      <td className="py-2 px-2 font-medium text-[#F8FAFC]">{log.action}</td>
                      <td className="py-2 px-2">{log.actorEmail}</td>
                      <td className="py-2 px-2">{log.recipient || log.mailboxEmail || '—'}</td>
                      <td className="py-2 px-2 max-w-[220px] truncate">{log.subject || log.errorMessage || '—'}</td>
                      <td className={`py-2 pl-2 font-medium ${log.result === 'success' ? 'text-[#00D98B]' : 'text-rose-400'}`}>
                        {log.result}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* MAILBOX TAB */}
      {viewMode === 'mail' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Left Rail: Folders + Labels CRUD */}
          <div className="xl:col-span-3 space-y-4">
            <div className="glass-panel rounded-2xl p-3 space-y-1">
              <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                Folders
              </p>
              {FOLDER_ITEMS.map((item) => {
                const active = !selectedLabelId && folder === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedLabelId('');
                      setFolder(item.id);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#00D98B]/15 text-[#00D98B]'
                        : 'text-[#CBD5E1]/85 hover:bg-white/[0.04] hover:text-[#F8FAFC]'
                    }`}
                  >
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="glass-panel rounded-2xl p-3 space-y-2">
              <p className="px-2 text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                Labels ({labels.length})
              </p>
              {labels.length === 0 ? (
                <p className="px-2 text-[11px] text-[#64748B]">No custom labels yet.</p>
              ) : (
                <div className="space-y-1 max-h-[240px] overflow-y-auto pr-0.5">
                  {labels.map((lbl) => (
                    <div key={lbl.id} className="group flex items-center gap-1">
                      {editingLabelId === lbl.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const trimmed = editingLabelName.trim();
                            if (trimmed.length >= 1 && trimmed !== lbl.name) {
                              setConfirmAction({ kind: 'rename_label', label: lbl, newName: trimmed });
                            } else {
                              setEditingLabelId(null);
                            }
                          }}
                          className="flex items-center gap-1 flex-1"
                        >
                          <input
                            autoFocus
                            value={editingLabelName}
                            onChange={(e) => setEditingLabelName(e.target.value)}
                            className="tp-input py-1 px-2 text-xs flex-1 min-w-0"
                          />
                          <button type="submit" className="text-[#00D98B] text-[10px] px-1 cursor-pointer">Save</button>
                          <button type="button" onClick={() => setEditingLabelId(null)} className="text-[#94A3B8] text-[10px] px-1 cursor-pointer">×</button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setSelectedLabelId(lbl.id)}
                            className={`flex-1 min-w-0 flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                              selectedLabelId === lbl.id
                                ? 'bg-[#38BDF8]/15 text-[#38BDF8]'
                                : 'text-[#CBD5E1]/85 hover:bg-white/[0.04]'
                            }`}
                          >
                            <Tag className="w-3 h-3 shrink-0" />
                            <span className="truncate">{lbl.name}</span>
                          </button>
                          <button
                            type="button"
                            aria-label={`Rename label ${lbl.name}`}
                            onClick={() => {
                              setEditingLabelId(lbl.id);
                              setEditingLabelName(lbl.name);
                            }}
                            className="p-1 text-[#64748B] hover:text-[#F8FAFC] opacity-70 hover:opacity-100 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete label ${lbl.name}`}
                            onClick={() => setConfirmAction({ kind: 'delete_label', label: lbl })}
                            className="p-1 text-[#64748B] hover:text-rose-400 opacity-70 hover:opacity-100 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={(e) => void handleCreateLabel(e)} className="flex gap-1.5 pt-2 border-t border-white/[0.08]">
                <input
                  value={newLabelName}
                  onChange={(e) => setNewLabelName(e.target.value)}
                  placeholder="New label..."
                  className="tp-input py-1 px-2 text-xs flex-1 min-w-0"
                />
                <button
                  type="submit"
                  disabled={creatingLabel || newLabelName.trim().length < 2}
                  aria-label="Create label"
                  className="glass-btn p-1.5 rounded-lg text-[#00D98B] disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          </div>

          {/* Right Main Area: Search + Message List + Thread Reader */}
          <div className="xl:col-span-9 space-y-4">
            <form onSubmit={applySearch} className="glass-panel rounded-2xl p-3.5 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Search sender, subject, or message text..."
                    className="tp-input pl-9 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowFilters((v) => !v)}
                  className="glass-btn inline-flex items-center gap-1 px-3 py-1.5 text-xs text-[#CBD5E1] rounded-lg cursor-pointer"
                >
                  Filters
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="submit"
                  className="cta-emerald-glow px-3.5 py-1.5 text-xs font-semibold text-[#050A12] bg-[#00D98B] rounded-lg cursor-pointer"
                >
                  Search
                </button>
                {activeQuery && (
                  <button
                    type="button"
                    onClick={clearSearch}
                    className="text-xs text-[#94A3B8] hover:text-[#F8FAFC] px-2 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              {showFilters && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2 border-t border-white/[0.06] items-center">
                  <input value={filterFrom} onChange={(e) => setFilterFrom(e.target.value)} placeholder="From..." className="tp-input py-1.5 text-xs" />
                  <input value={filterTo} onChange={(e) => setFilterTo(e.target.value)} placeholder="To..." className="tp-input py-1.5 text-xs" />
                  <input value={filterSubject} onChange={(e) => setFilterSubject(e.target.value)} placeholder="Subject..." className="tp-input py-1.5 text-xs" />
                  <input type="date" value={filterAfter} onChange={(e) => setFilterAfter(e.target.value)} className="tp-input py-1.5 text-xs" />
                  <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                    <input type="checkbox" checked={filterHasAtt} onChange={(e) => setFilterHasAtt(e.target.checked)} className="accent-[#00D98B]" />
                    Has attachment
                  </label>
                </div>
              )}
            </form>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[460px]">
              {/* Message List */}
              <div className="lg:col-span-5 glass-panel rounded-2xl overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between text-xs text-[#94A3B8]">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#F8FAFC]">
                    <Inbox className="w-3.5 h-3.5 text-[#38BDF8]" />
                    {selectedLabelId
                      ? userLabelMap.get(selectedLabelId)?.name || 'Label'
                      : FOLDER_ITEMS.find((f) => f.id === folder)?.label || 'Messages'}
                    <span className="text-[#94A3B8] font-normal">({messages.length})</span>
                  </span>
                </div>

                {loading ? (
                  <div className="p-4 space-y-2.5">
                    {[1, 2, 3, 4].map((i) => (
                      <div key={i} className="h-16 bg-white/[0.04] rounded-xl animate-pulse" />
                    ))}
                  </div>
                ) : messages.length === 0 ? (
                  <div className="p-10 text-center space-y-2 my-auto">
                    <Inbox className="w-8 h-8 text-[#64748B] mx-auto" />
                    <p className="text-sm font-medium text-[#CBD5E1]">No messages found</p>
                    <p className="text-xs text-[#94A3B8]">
                      {activeQuery ? 'Try clearing your search filters.' : 'This folder has no messages.'}
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06] overflow-y-auto max-h-[600px] flex-1">
                    {messages.map((msg) => {
                      const isSelected = selected?.id === msg.id;
                      return (
                        <div
                          key={msg.id}
                          className={`px-4 py-3 transition-colors border-l-2 ${
                            isSelected ? 'bg-[#00D98B]/10 border-[#00D98B]' : 'hover:bg-white/[0.03] border-transparent'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => void openMessage(msg)}
                              className="flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5 mb-0.5">
                                {msg.unread && <span className="w-2 h-2 rounded-full bg-[#00D98B] shrink-0" />}
                                <span className={`text-xs truncate ${msg.unread ? 'font-bold text-[#F8FAFC]' : 'text-[#CBD5E1]'}`}>
                                  {msg.draftId ? `Draft${msg.to ? ` → ${msg.to}` : ''}` : msg.from}
                                </span>
                              </div>
                              <p className={`text-xs truncate ${msg.unread ? 'font-semibold text-[#00D98B]' : 'text-[#CBD5E1]/90'}`}>
                                {msg.subject}
                              </p>
                              <p className="text-[11px] text-[#94A3B8] truncate mt-0.5">{msg.snippet}</p>
                              <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] text-[#64748B]">
                                <span className="tabular-nums">{msg.date}</span>
                                {msg.attachments.length > 0 && (
                                  <span className="inline-flex items-center gap-0.5 text-[#CBD5E1]">
                                    <Paperclip className="w-2.5 h-2.5" />
                                    {msg.attachments.length}
                                  </span>
                                )}
                              </div>
                            </button>
                            {!msg.draftId && (
                              <button
                                type="button"
                                aria-label="Toggle star"
                                onClick={() => void handleToggleStar(msg)}
                                className="p-1 text-[#64748B] hover:text-amber-300 cursor-pointer shrink-0"
                              >
                                <Star className={`w-3.5 h-3.5 ${msg.starred ? 'fill-amber-300 text-amber-300' : ''}`} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {nextPageToken && (
                      <div className="p-3 text-center">
                        <button
                          type="button"
                          disabled={loadingMore}
                          onClick={() => void fetchMessages(true, nextPageToken)}
                          className="glass-btn px-4 py-1.5 text-xs text-[#F8FAFC] rounded-lg cursor-pointer"
                        >
                          {loadingMore ? 'Loading...' : 'Load more'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Conversation Thread Reader */}
              <div className="lg:col-span-7 glass-panel rounded-2xl p-5 flex flex-col">
                {!selected ? (
                  <div className="my-auto text-center py-12 space-y-2">
                    <MailOpen className="w-8 h-8 text-[#64748B] mx-auto" />
                    <p className="text-sm font-medium text-[#CBD5E1]">Select a conversation to read</p>
                    <p className="text-xs text-[#94A3B8]">Messages are rendered safely as plain text with downloadable attachments.</p>
                  </div>
                ) : (
                  <div className="space-y-4 flex-1 flex flex-col">
                    <div className="pb-3 border-b border-white/[0.08] space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h2 className="text-base font-semibold text-[#F8FAFC] leading-snug">{selected.subject}</h2>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {selected.draftId ? (
                            <>
                              <button
                                type="button"
                                onClick={() => openDraftEditor(selected)}
                                className="cta-emerald-glow inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#050A12] bg-[#00D98B] rounded-lg cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Edit &amp; Send Draft
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmAction({ kind: 'delete_draft', message: selected })}
                                className="glass-btn px-2.5 py-1.5 text-xs text-rose-300 rounded-lg cursor-pointer"
                              >
                                Delete Draft
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => openReply(selected, 'reply')}
                                className="glass-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#00D98B] rounded-lg cursor-pointer"
                              >
                                <Reply className="w-3.5 h-3.5" />
                                Reply
                              </button>
                              <button
                                type="button"
                                onClick={() => openReply(selected, 'reply_all')}
                                className="glass-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#CBD5E1] rounded-lg cursor-pointer"
                              >
                                <ReplyAll className="w-3.5 h-3.5" />
                                All
                              </button>
                              <button
                                type="button"
                                onClick={() => openReply(selected, 'forward')}
                                className="glass-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#CBD5E1] rounded-lg cursor-pointer"
                              >
                                <Forward className="w-3.5 h-3.5" />
                                Fwd
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleToggleRead(selected)}
                                className="glass-btn px-2.5 py-1.5 text-xs text-[#CBD5E1] rounded-lg cursor-pointer"
                              >
                                {selected.unread ? 'Mark Read' : 'Unread'}
                              </button>
                              <div className="relative">
                                <button
                                  type="button"
                                  aria-label="Apply labels"
                                  onClick={() => setShowLabelMenu((v) => !v)}
                                  className="glass-btn p-1.5 text-[#CBD5E1] rounded-lg cursor-pointer"
                                  title="Apply or remove labels"
                                >
                                  <Tag className="w-3.5 h-3.5" />
                                </button>
                                {showLabelMenu && (
                                  <div className="absolute right-0 mt-1 w-52 rounded-xl bg-[#0D1726] border border-white/15 shadow-2xl p-2 z-20 space-y-1">
                                    <p className="px-2 py-1 text-[10px] font-semibold uppercase text-[#94A3B8]">Toggle Labels</p>
                                    {labels.length === 0 ? (
                                      <p className="px-2 py-1 text-[11px] text-[#64748B]">Create a label first.</p>
                                    ) : (
                                      labels.map((lbl) => {
                                        const applied = selected.labelIds.includes(lbl.id);
                                        return (
                                          <button
                                            key={lbl.id}
                                            type="button"
                                            onClick={() => void handleToggleMessageLabel(selected, lbl)}
                                            className="w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-xs text-[#CBD5E1] hover:bg-white/[0.06] cursor-pointer"
                                          >
                                            <span className="truncate">{lbl.name}</span>
                                            {applied && <CheckCircle2 className="w-3.5 h-3.5 text-[#00D98B] shrink-0" />}
                                          </button>
                                        );
                                      })
                                    )}
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmAction({
                                    kind: 'archive',
                                    message: selected,
                                    unarchive: !selected.labelIds.includes('INBOX'),
                                  })
                                }
                                className="glass-btn p-1.5 text-[#CBD5E1] rounded-lg cursor-pointer"
                                title={selected.labelIds.includes('INBOX') ? 'Archive' : 'Move to Inbox'}
                              >
                                {selected.labelIds.includes('INBOX') ? (
                                  <Archive className="w-3.5 h-3.5" />
                                ) : (
                                  <ArchiveRestore className="w-3.5 h-3.5" />
                                )}
                              </button>
                              {folder === 'trash' ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmAction({ kind: 'restore', message: selected })}
                                    className="glass-btn p-1.5 text-[#00D98B] rounded-lg cursor-pointer"
                                    title="Restore from Trash"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmAction({ kind: 'permanent_delete', message: selected })}
                                    className="glass-btn px-2 py-1 text-[11px] text-rose-400 hover:text-rose-300 rounded-lg cursor-pointer"
                                  >
                                    Delete Forever
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  aria-label="Move message to Trash"
                                  onClick={() => setConfirmAction({ kind: 'trash', message: selected })}
                                  className="glass-btn p-1.5 text-[#94A3B8] hover:text-rose-400 rounded-lg cursor-pointer"
                                  title="Move to Trash"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      {selected.labelIds.some((id) => userLabelMap.has(id)) && (
                        <div className="flex flex-wrap gap-1.5">
                          {selected.labelIds
                            .filter((id) => userLabelMap.has(id))
                            .map((id) => (
                              <span key={id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#38BDF8]/15 border border-[#38BDF8]/25 text-[11px] text-[#38BDF8]">
                                <Tag className="w-2.5 h-2.5" />
                                {userLabelMap.get(id)?.name}
                              </span>
                            ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-3 overflow-y-auto max-h-[540px] flex-1 pr-1">
                      {loadingThread ? (
                        <div className="h-32 bg-white/[0.04] rounded-xl animate-pulse" />
                      ) : (
                        threadMessages.map((tm) => (
                          <div key={tm.id} className="rounded-xl bg-[#080F1B]/70 border border-white/[0.07] p-4 space-y-3">
                            <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
                              <div className="space-y-0.5 min-w-0">
                                <p className="font-semibold text-[#F8FAFC] break-words">{tm.from}</p>
                                {tm.to && <p className="text-[#94A3B8] break-words">To: {tm.to}</p>}
                                {tm.cc && <p className="text-[#94A3B8] break-words">Cc: {tm.cc}</p>}
                              </div>
                              <span className="text-[11px] text-[#64748B] tabular-nums shrink-0">{tm.date}</span>
                            </div>
                            <div className="whitespace-pre-wrap break-words text-sm text-[#CBD5E1] leading-relaxed">
                              {tm.bodyText}
                            </div>
                            {tm.attachments.length > 0 && (
                              <div className="pt-2 border-t border-white/[0.06] flex flex-wrap gap-2">
                                {tm.attachments.map((att) => (
                                  <button
                                    key={att.attachmentId}
                                    type="button"
                                    onClick={() => void handleDownloadAttachment(tm, att)}
                                    className="glass-btn inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs text-[#F8FAFC] cursor-pointer"
                                  >
                                    <FileText className="w-3.5 h-3.5 text-[#38BDF8]" />
                                    <span className="truncate max-w-[160px]">{att.filename}</span>
                                    <span className="text-[10px] text-[#94A3B8]">{formatBytes(att.size)}</span>
                                    <Download className="w-3 h-3 text-[#00D98B]" />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Compose / Reply / Edit Draft Modal */}
      {composeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-[#050A12]/80 backdrop-blur-sm" onClick={() => setComposeOpen(false)} />
          <form
            onSubmit={requestSendConfirm}
            className="relative z-10 w-full max-w-2xl glass-panel rounded-2xl p-6 space-y-4 border border-white/15 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="tp-card-title text-[#F8FAFC]">
                {composeMode === 'draft'
                  ? 'Edit Draft'
                  : composeMode === 'reply'
                    ? 'Reply via Gmail'
                    : composeMode === 'reply_all'
                      ? 'Reply All via Gmail'
                      : composeMode === 'forward'
                        ? 'Forward via Gmail'
                        : 'New Gmail Message'}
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
              <div className="flex items-center gap-2">
                <input
                  required
                  type="text"
                  value={composeTo}
                  onChange={(e) => setComposeTo(e.target.value)}
                  placeholder="To: recipient@example.com"
                  className="tp-input text-sm flex-1"
                />
                <button
                  type="button"
                  onClick={() => setShowCcBcc((v) => !v)}
                  className="text-xs text-[#38BDF8] hover:underline shrink-0 cursor-pointer"
                >
                  CC / BCC
                </button>
              </div>
              {showCcBcc && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input value={composeCc} onChange={(e) => setComposeCc(e.target.value)} placeholder="CC (comma separated)" className="tp-input text-xs" />
                  <input value={composeBcc} onChange={(e) => setComposeBcc(e.target.value)} placeholder="BCC (comma separated)" className="tp-input text-xs" />
                </div>
              )}
              <input
                required
                type="text"
                value={composeSubject}
                onChange={(e) => setComposeSubject(e.target.value)}
                placeholder="Subject"
                className="tp-input text-sm"
              />
              <textarea
                required
                rows={8}
                value={composeBody}
                onChange={(e) => setComposeBody(e.target.value)}
                placeholder="Write your message..."
                className="tp-input text-sm"
              />
              <div className="flex flex-wrap items-center gap-2">
                <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => void handleFileSelect(e)} />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#CBD5E1] rounded-lg cursor-pointer"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  Attach File (max 5 MB)
                </button>
              </div>
              {composeAttachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {composeAttachments.map((att, idx) => (
                    <span
                      key={`${att.filename}_${idx}`}
                      className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#080F1B] border border-white/10 text-xs text-[#F8FAFC]"
                    >
                      <FileText className="w-3 h-3 text-[#38BDF8]" />
                      <span className="truncate max-w-[150px]">{att.filename}</span>
                      <span className="text-[10px] text-[#94A3B8]">{formatBytes(att.size)}</span>
                      <button
                        type="button"
                        onClick={() => setComposeAttachments((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-[#94A3B8] hover:text-rose-400 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="flex flex-wrap justify-between items-center gap-2.5 pt-2 border-t border-white/[0.08]">
              <button
                type="button"
                disabled={savingDraft}
                onClick={() => void handleSaveDraft()}
                className="glass-btn px-4 py-2 text-xs font-medium text-[#CBD5E1] rounded-xl cursor-pointer"
              >
                {savingDraft ? 'Saving...' : composeDraftId ? 'Update Draft' : 'Save Draft'}
              </button>
              <div className="flex items-center gap-2.5">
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
              <div className="space-y-1.5 min-w-0 text-xs text-[#CBD5E1]">
                <h3 className="text-base font-semibold text-[#F8FAFC]">
                  {confirmAction.kind === 'send' && 'Confirm sending email'}
                  {confirmAction.kind === 'trash' && 'Move message to Trash?'}
                  {confirmAction.kind === 'restore' && 'Restore message from Trash?'}
                  {confirmAction.kind === 'permanent_delete' && 'Permanently delete message?'}
                  {confirmAction.kind === 'archive' && (confirmAction.unarchive ? 'Restore to Inbox?' : 'Archive conversation?')}
                  {confirmAction.kind === 'delete_draft' && 'Delete draft permanently?'}
                  {confirmAction.kind === 'delete_label' && 'Delete custom label?'}
                  {confirmAction.kind === 'rename_label' && 'Rename custom label?'}
                  {confirmAction.kind === 'disconnect' && 'Disconnect and revoke Gmail access?'}
                </h3>
                {confirmAction.kind === 'send' && (
                  <div className="space-y-1 break-words">
                    <p><span className="text-[#94A3B8]">From:</span> {profile?.emailAddress || firebaseUser?.email}</p>
                    <p><span className="text-[#94A3B8]">To:</span> {confirmAction.to}</p>
                    {confirmAction.cc && <p><span className="text-[#94A3B8]">Cc:</span> {confirmAction.cc}</p>}
                    {confirmAction.bcc && <p><span className="text-[#94A3B8]">Bcc:</span> {confirmAction.bcc}</p>}
                    <p><span className="text-[#94A3B8]">Subject:</span> {confirmAction.subject}</p>
                    {confirmAction.attachments.length > 0 && (
                      <p><span className="text-[#94A3B8]">Attachments:</span> {confirmAction.attachments.length}</p>
                    )}
                  </div>
                )}
                {confirmAction.kind === 'trash' && <p>Move &ldquo;{confirmAction.message.subject}&rdquo; to Gmail Trash?</p>}
                {confirmAction.kind === 'restore' && <p>Restore &ldquo;{confirmAction.message.subject}&rdquo; from Trash to your mailbox?</p>}
                {confirmAction.kind === 'permanent_delete' && (
                  <p className="text-rose-200">
                    This permanently deletes &ldquo;{confirmAction.message.subject}&rdquo; from Gmail. This action cannot be undone.
                  </p>
                )}
                {confirmAction.kind === 'archive' && (
                  <p>{confirmAction.unarchive ? 'Move back to Inbox:' : 'Archive:'} &ldquo;{confirmAction.message.subject}&rdquo;?</p>
                )}
                {confirmAction.kind === 'delete_draft' && <p>Permanently delete draft &ldquo;{confirmAction.message.subject}&rdquo;?</p>}
                {confirmAction.kind === 'delete_label' && (
                  <p>Delete label &ldquo;{confirmAction.label.name}&rdquo; from Gmail? Messages themselves are not deleted.</p>
                )}
                {confirmAction.kind === 'rename_label' && (
                  <p>Rename &ldquo;{confirmAction.label.name}&rdquo; to &ldquo;{confirmAction.newName}&rdquo;?</p>
                )}
                {confirmAction.kind === 'disconnect' && (
                  <p>This revokes your active Google OAuth token for this session and clears Gmail data from memory.</p>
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
                  confirmAction.kind === 'trash' ||
                  confirmAction.kind === 'permanent_delete' ||
                  confirmAction.kind === 'delete_draft' ||
                  confirmAction.kind === 'delete_label' ||
                  confirmAction.kind === 'disconnect'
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
