import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, getDoc, getDocs, limit, query } from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowLeft,
  Bold,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Eye,
  FileCode2,
  FileText,
  Filter,
  Forward,
  History,
  Inbox,
  Italic,
  Link2,
  List,
  Loader2,
  LogOut,
  Mail,
  MailOpen,
  Megaphone,
  Paperclip,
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
  Underline,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';
import {
  bulkModifyGmailMessages,
  bulkTrashGmailMessages,
  createGmailDraft,
  createGmailLabel,
  deleteGmailDraft,
  deleteGmailLabel,
  extractEmailAddress,
  fetchGmailAttachment,
  fetchGmailProfile,
  getGmailThread,
  GmailApiError,
  listGmailLabels,
  listGmailMessages,
  loadEmailAuditLogs,
  modifyGmailMessage,
  permanentlyDeleteGmailMessage,
  recordEmailAudit,
  revokeGoogleToken,
  sanitizeEmailHtml,
  sendGmailDraft,
  sendGmailMessage,
  trashGmailMessage,
  untrashGmailMessage,
  updateGmailDraft,
  updateGmailLabel,
  type EmailAuditEntry,
  type ExtendedFolderId,
  type GmailLabel,
  type GmailMessageView,
  type GmailOutgoingAttachment,
  type GmailProfileInfo,
} from '../../lib/gmailClient';
import {
  DEFAULT_SENDER_SETTINGS,
  GMAIL_LABEL_COLORS,
  PRIMARY_GMAIL_ACCOUNT,
  type EmailSenderSettings,
  type EmailTemplateRecord,
} from '../../types/emailCentre';
import {
  AutomationsTab,
  CampaignsTab,
  ContactsTab,
  DeliveryReportsTab,
  EmailSettingsTab,
  TemplatesTab,
} from './EmailManagementTabs';

export type EmailCentreSection =
  | 'mailbox'
  | 'automations'
  | 'templates'
  | 'contacts'
  | 'campaigns'
  | 'delivery'
  | 'settings';

interface UnifiedEmailCentreProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  initialSection?: EmailCentreSection;
  title?: string;
  subtitle?: string;
}

interface EngineHealth {
  ok: boolean;
  configured: boolean;
  provider: string;
  fromAddressConfigured: boolean;
  primaryGmailAccount: string;
  manualPaymentGuardEnabled: boolean;
  maxBulkRecipientsPerCampaign: number;
  note?: string;
}

interface ComposeState {
  open: boolean;
  mode: 'new' | 'reply' | 'reply_all' | 'forward' | 'draft';
  draftId?: string;
  threadId?: string;
  inReplyTo?: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  htmlMode: boolean;
  attachments: GmailOutgoingAttachment[];
}

type ConfirmAction =
  | { kind: 'send' }
  | { kind: 'send_draft'; draftId: string; to: string; subject: string }
  | { kind: 'delete_draft'; draftId: string; subject: string }
  | { kind: 'trash'; msg: GmailMessageView }
  | { kind: 'permanent_delete'; msg: GmailMessageView }
  | { kind: 'bulk_trash'; ids: string[] }
  | { kind: 'bulk_modify'; ids: string[]; label: string; add: string[]; remove: string[] }
  | { kind: 'delete_label'; label: GmailLabel }
  | { kind: 'disconnect' };

const MAILBOX_FOLDERS: { id: ExtendedFolderId; label: string; icon: typeof Inbox }[] = [
  { id: 'inbox', label: 'Inbox', icon: Inbox },
  { id: 'starred', label: 'Starred', icon: Star },
  { id: 'snoozed', label: 'Snoozed', icon: Clock },
  { id: 'sent', label: 'Sent', icon: Send },
  { id: 'drafts', label: 'Drafts', icon: FileText },
  { id: 'important', label: 'Important', icon: ShieldAlert },
  { id: 'spam', label: 'Spam', icon: AlertTriangle },
  { id: 'trash', label: 'Trash', icon: Trash2 },
  { id: 'all_mail', label: 'All Mail', icon: Mail },
];

const MGMT_ITEMS: { id: EmailCentreSection; label: string; icon: typeof Zap }[] = [
  { id: 'automations', label: 'Automations', icon: Zap },
  { id: 'templates', label: 'Templates', icon: FileCode2 },
  { id: 'contacts', label: 'Contacts', icon: Users },
  { id: 'campaigns', label: 'Campaigns', icon: Megaphone },
  { id: 'delivery', label: 'Delivery Reports', icon: History },
  { id: 'settings', label: 'Email Settings', icon: Settings },
];

const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function escapePlainToHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br/>');
}

export function UnifiedEmailCentre({
  onToast,
  initialSection = 'mailbox',
  title = 'TASKPAY.COM Email Centre',
  subtitle = 'Connected Gmail mailbox and automated client email management.',
}: UnifiedEmailCentreProps) {
  const { firebaseUser, gmailAccessToken, connectGmail, disconnectGmail } = useAuth();

  const [section, setSection] = useState<EmailCentreSection>(initialSection);
  const [engineHealth, setEngineHealth] = useState<EngineHealth | null>(null);

  // Mailbox connection state
  const [connecting, setConnecting] = useState(false);
  const [profile, setProfile] = useState<GmailProfileInfo | null>(null);
  const [tokenExpired, setTokenExpired] = useState(false);

  // Folders, labels & listing
  const [folder, setFolder] = useState<ExtendedFolderId>('inbox');
  const [activeLabelId, setActiveLabelId] = useState<string | null>(null);
  const [labels, setLabels] = useState<GmailLabel[]>([]);
  const [messages, setMessages] = useState<GmailMessageView[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  // Search & advanced filters
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [fFrom, setFFrom] = useState('');
  const [fTo, setFTo] = useState('');
  const [fSubject, setFSubject] = useState('');
  const [fAfter, setFAfter] = useState('');
  const [fBefore, setFBefore] = useState('');
  const [fHasAttachment, setFHasAttachment] = useState(false);
  const [fUnreadOnly, setFUnreadOnly] = useState(false);

  // Multi-select bulk
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkLabelChoice, setBulkLabelChoice] = useState('');

  // Selected message & thread
  const [selectedMsg, setSelectedMsg] = useState<GmailMessageView | null>(null);
  const [threadMessages, setThreadMessages] = useState<GmailMessageView[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [readerViewMode, setReaderViewMode] = useState<'html' | 'text'>('html');

  // Label CRUD modal
  const [labelModal, setLabelModal] = useState<{ open: boolean; editing: GmailLabel | null; name: string; colorIdx: number }>({
    open: false,
    editing: null,
    name: '',
    colorIdx: 1,
  });

  // Audit log drawer
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditLogs, setAuditLogs] = useState<EmailAuditEntry[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Sender settings + templates for composer insertion
  const [senderSettings, setSenderSettings] = useState<EmailSenderSettings>(DEFAULT_SENDER_SETTINGS);
  const [composerTemplates, setComposerTemplates] = useState<{ id: string; name: string; subject: string; body: string }[]>([]);

  // Composer
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [compose, setCompose] = useState<ComposeState>({
    open: false,
    mode: 'new',
    to: '',
    cc: '',
    bcc: '',
    subject: '',
    body: '',
    htmlMode: false,
    attachments: [],
  });
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const loadEngineHealth = useCallback(async () => {
    try {
      const res = await fetch('/api/email-engine/health');
      if (res.ok) {
        setEngineHealth((await res.json()) as EngineHealth);
      }
    } catch {
      setEngineHealth(null);
    }
  }, []);

  useEffect(() => {
    void loadEngineHealth();
  }, [loadEngineHealth]);

  // Load sender settings & templates for composer
  useEffect(() => {
    void (async () => {
      try {
        const [setSnap, autoTplSnap, legacyTplSnap] = await Promise.all([
          getDoc(doc(db, 'emailSenderSettings', 'senderSettings')),
          getDocs(query(collection(db, 'emailAutomationTemplates'), limit(50))),
          getDocs(query(collection(db, 'emailTemplates'), limit(50))),
        ]);
        if (setSnap.exists()) {
          setSenderSettings({ ...DEFAULT_SENDER_SETTINGS, ...(setSnap.data() as Partial<EmailSenderSettings>) });
        }
        const combined: { id: string; name: string; subject: string; body: string }[] = [];
        autoTplSnap.docs.forEach((d) => {
          const data = d.data() as EmailTemplateRecord;
          combined.push({ id: d.id, name: data.name, subject: data.subject, body: data.textBody || data.htmlBody || '' });
        });
        legacyTplSnap.docs.forEach((d) => {
          const data = d.data() as { name?: string; subject?: string; body?: string };
          if (data.name && data.body) {
            combined.push({ id: `leg_${d.id}`, name: data.name, subject: data.subject || '', body: data.body });
          }
        });
        setComposerTemplates(combined);
      } catch {
        // Non-blocking
      }
    })();
  }, []);

  const handleAudit = useCallback(
    (action: string, subject: string, result: 'success' | 'failed', errorMessage = '', recipient = '') => {
      if (!firebaseUser?.uid || !firebaseUser?.email) return;
      void recordEmailAudit({
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email,
        mailboxEmail: profile?.emailAddress || PRIMARY_GMAIL_ACCOUNT,
        action,
        recipient,
        subject,
        result,
        errorMessage,
      });
    },
    [firebaseUser, profile],
  );

  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof GmailApiError) {
        if (err.kind === 'expired') {
          setTokenExpired(true);
          setProfile(null);
        }
        setListError(err.message);
        onToast('error', err.message);
      } else {
        const msg = err instanceof Error ? err.message : fallback;
        setListError(msg);
        onToast('error', msg);
      }
    },
    [onToast],
  );

  const loadProfileAndLabels = useCallback(async () => {
    if (!gmailAccessToken) {
      setProfile(null);
      setLabels([]);
      return;
    }
    try {
      const [prof, lbls] = await Promise.all([
        fetchGmailProfile(gmailAccessToken),
        listGmailLabels(gmailAccessToken),
      ]);
      setProfile(prof);
      setLabels(lbls);
      setTokenExpired(false);
    } catch (err) {
      handleApiError(err, 'Unable to load Gmail profile.');
    }
  }, [gmailAccessToken, handleApiError]);

  useEffect(() => {
    void loadProfileAndLabels();
  }, [loadProfileAndLabels]);

  const loadMessages = useCallback(
    async (pageToken?: string) => {
      if (!gmailAccessToken) {
        setMessages([]);
        return;
      }
      setLoadingList(true);
      setListError(null);
      try {
        const res = await listGmailMessages(gmailAccessToken, {
          folder: activeLabelId ? undefined : folder,
          labelId: activeLabelId || undefined,
          query: activeQuery,
          pageToken,
          maxResults: 20,
        });
        setMessages((prev) => (pageToken ? [...prev, ...res.messages] : res.messages));
        setNextPageToken(res.nextPageToken);
        if (!pageToken) setSelectedIds(new Set());
      } catch (err) {
        handleApiError(err, 'Unable to load Gmail messages.');
      } finally {
        setLoadingList(false);
      }
    },
    [gmailAccessToken, folder, activeLabelId, activeQuery, handleApiError],
  );

  useEffect(() => {
    if (section === 'mailbox' && gmailAccessToken && !tokenExpired) {
      void loadMessages();
    }
  }, [section, gmailAccessToken, tokenExpired, folder, activeLabelId, activeQuery, loadMessages]);

  const handleConnect = async () => {
    setConnecting(true);
    setListError(null);
    try {
      const connected = await connectGmail();
      if (connected) {
        setTokenExpired(false);
        onToast('success', 'Gmail authorization succeeded. Loading mailbox...');
        handleAudit('gmail_connect', PRIMARY_GMAIL_ACCOUNT, 'success');
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Google OAuth connection cancelled or failed.');
    } finally {
      setConnecting(false);
    }
  };

  const executeDisconnect = async () => {
    if (gmailAccessToken) {
      await revokeGoogleToken(gmailAccessToken);
    }
    disconnectGmail();
    setProfile(null);
    setMessages([]);
    setLabels([]);
    setSelectedMsg(null);
    setThreadMessages([]);
    setTokenExpired(false);
    setConfirm(null);
    handleAudit('gmail_disconnect', PRIMARY_GMAIL_ACCOUNT, 'success');
    onToast('success', 'Gmail session disconnected and access token revoked.');
  };

  const applySearch = () => {
    const parts: string[] = [];
    if (searchInput.trim()) parts.push(searchInput.trim());
    if (fFrom.trim()) parts.push(`from:${fFrom.trim()}`);
    if (fTo.trim()) parts.push(`to:${fTo.trim()}`);
    if (fSubject.trim()) parts.push(`subject:(${fSubject.trim()})`);
    if (fAfter.trim()) parts.push(`after:${fAfter.trim().replace(/-/g, '/')}`);
    if (fBefore.trim()) parts.push(`before:${fBefore.trim().replace(/-/g, '/')}`);
    if (fHasAttachment) parts.push('has:attachment');
    if (fUnreadOnly) parts.push('is:unread');
    setActiveQuery(parts.join(' '));
  };

  const clearSearch = () => {
    setSearchInput('');
    setFFrom('');
    setFTo('');
    setFSubject('');
    setFAfter('');
    setFBefore('');
    setFHasAttachment(false);
    setFUnreadOnly(false);
    setActiveQuery('');
  };

  const openMessage = async (msg: GmailMessageView) => {
    setSelectedMsg(msg);
    setReaderViewMode(msg.htmlBody ? 'html' : 'text');
    if (!gmailAccessToken) return;
    if (msg.unread) {
      void modifyGmailMessage(gmailAccessToken, msg.id, [], ['UNREAD']).catch(() => undefined);
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, unread: false, labelIds: m.labelIds.filter((l) => l !== 'UNREAD') } : m)));
    }
    if (msg.draftId) {
      setCompose({
        open: true,
        mode: 'draft',
        draftId: msg.draftId,
        threadId: msg.threadId,
        to: msg.to,
        cc: msg.cc,
        bcc: msg.bcc,
        subject: msg.subject === '(No subject)' ? '' : msg.subject,
        body: msg.bodyText,
        htmlMode: false,
        attachments: [],
      });
      return;
    }
    setLoadingThread(true);
    try {
      const thread = await getGmailThread(gmailAccessToken, msg.threadId);
      setThreadMessages(thread.length > 0 ? thread : [msg]);
    } catch {
      setThreadMessages([msg]);
    } finally {
      setLoadingThread(false);
    }
  };

  const openReplyComposer = (msg: GmailMessageView, mode: 'reply' | 'reply_all' | 'forward') => {
    const senderAddr = extractEmailAddress(msg.from);
    const subjPrefix = mode === 'forward' ? 'Fwd: ' : 'Re: ';
    const cleanSubj = msg.subject.replace(/^(Re|Fwd):\s*/i, '');
    const quoted = `\n\n--- On ${msg.date}, ${msg.from} wrote ---\n${msg.bodyText}`;
    setCompose({
      open: true,
      mode,
      threadId: mode === 'forward' ? undefined : msg.threadId,
      inReplyTo: mode === 'forward' ? undefined : msg.messageIdHeader,
      to: mode === 'forward' ? '' : senderAddr,
      cc: mode === 'reply_all' ? msg.cc : '',
      bcc: '',
      subject: `${subjPrefix}${cleanSubj}`,
      body: quoted,
      htmlMode: false,
      attachments: [],
    });
    setShowCcBcc(mode === 'reply_all');
  };

  const insertFormatting = (prefix: string, suffix = '') => {
    const el = bodyTextareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = compose.body.slice(start, end) || 'text';
    const next = `${compose.body.slice(0, start)}${prefix}${selected}${suffix}${compose.body.slice(end)}`;
    setCompose((prev) => ({ ...prev, body: next }));
  };

  const handleAttachFiles = async (files: FileList | null) => {
    if (!files) return;
    const added: GmailOutgoingAttachment[] = [];
    for (const file of Array.from(files)) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        onToast('error', `${file.name} exceeds the 5 MB attachment limit.`);
        continue;
      }
      const contentBase64 = await readFileAsBase64(file);
      added.push({ filename: file.name, mimeType: file.type || 'application/octet-stream', contentBase64, size: file.size });
    }
    if (added.length > 0) {
      setCompose((prev) => ({ ...prev, attachments: [...prev.attachments, ...added] }));
    }
  };

  const downloadAttachment = async (msgId: string, att: { attachmentId: string; filename: string; mimeType: string }) => {
    if (!gmailAccessToken) return;
    try {
      const data = await fetchGmailAttachment(gmailAccessToken, msgId, att.attachmentId);
      const bin = atob(data.dataBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: att.mimeType || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = att.filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      handleApiError(err, 'Unable to download attachment.');
    }
  };

  const executeSend = async () => {
    if (!gmailAccessToken) return;
    setSubmitting(true);
    try {
      const htmlBody = compose.htmlMode ? compose.body : escapePlainToHtml(compose.body);
      const res = await sendGmailMessage(gmailAccessToken, {
        from: profile?.emailAddress,
        to: compose.to,
        cc: compose.cc || undefined,
        bcc: compose.bcc || undefined,
        subject: compose.subject || '(No subject)',
        body: compose.body,
        htmlBody,
        threadId: compose.threadId,
        inReplyTo: compose.inReplyTo,
        attachments: compose.attachments,
      });
      if (compose.draftId) {
        await deleteGmailDraft(gmailAccessToken, compose.draftId).catch(() => undefined);
      }
      handleAudit('send_email', compose.subject, 'success', '', compose.to);
      onToast('success', `Accepted by Gmail API (ID: ${res.id.slice(0, 10)}...).`);
      setCompose({ open: false, mode: 'new', to: '', cc: '', bcc: '', subject: '', body: '', htmlMode: false, attachments: [] });
      setConfirm(null);
      await loadMessages();
    } catch (err) {
      handleAudit('send_email', compose.subject, 'failed', err instanceof Error ? err.message : 'failed', compose.to);
      handleApiError(err, 'Failed to send message via Gmail API.');
    } finally {
      setSubmitting(false);
    }
  };

  const saveDraft = async () => {
    if (!gmailAccessToken) return;
    setSubmitting(true);
    try {
      const payload = {
        from: profile?.emailAddress,
        to: compose.to,
        cc: compose.cc || undefined,
        bcc: compose.bcc || undefined,
        subject: compose.subject,
        body: compose.body,
        threadId: compose.threadId,
        inReplyTo: compose.inReplyTo,
        attachments: compose.attachments,
      };
      if (compose.draftId) {
        await updateGmailDraft(gmailAccessToken, compose.draftId, payload);
        onToast('success', 'Draft updated in Gmail.');
      } else {
        const res = await createGmailDraft(gmailAccessToken, payload);
        setCompose((prev) => ({ ...prev, draftId: res.id, mode: 'draft' }));
        onToast('success', 'Draft saved in Gmail.');
      }
      handleAudit('save_draft', compose.subject, 'success', '', compose.to);
    } catch (err) {
      handleApiError(err, 'Failed to save draft.');
    } finally {
      setSubmitting(false);
    }
  };

  const executeConfirmedAction = async () => {
    if (!confirm || !gmailAccessToken) return;
    if (confirm.kind === 'disconnect') {
      await executeDisconnect();
      return;
    }
    if (confirm.kind === 'send') {
      await executeSend();
      return;
    }
    setSubmitting(true);
    try {
      if (confirm.kind === 'send_draft') {
        await sendGmailDraft(gmailAccessToken, confirm.draftId);
        handleAudit('send_draft', confirm.subject, 'success', '', confirm.to);
        onToast('success', 'Draft accepted by Gmail API for sending.');
        setCompose({ open: false, mode: 'new', to: '', cc: '', bcc: '', subject: '', body: '', htmlMode: false, attachments: [] });
      } else if (confirm.kind === 'delete_draft') {
        await deleteGmailDraft(gmailAccessToken, confirm.draftId);
        handleAudit('delete_draft', confirm.subject, 'success');
        onToast('success', 'Draft deleted from Gmail.');
        setCompose({ open: false, mode: 'new', to: '', cc: '', bcc: '', subject: '', body: '', htmlMode: false, attachments: [] });
      } else if (confirm.kind === 'trash') {
        await trashGmailMessage(gmailAccessToken, confirm.msg.id);
        handleAudit('trash_message', confirm.msg.subject, 'success');
        onToast('success', 'Message moved to Trash.');
        setSelectedMsg(null);
      } else if (confirm.kind === 'permanent_delete') {
        await permanentlyDeleteGmailMessage(gmailAccessToken, confirm.msg.id);
        handleAudit('permanent_delete', confirm.msg.subject, 'success');
        onToast('success', 'Message permanently deleted.');
        setSelectedMsg(null);
      } else if (confirm.kind === 'bulk_trash') {
        const res = await bulkTrashGmailMessages(gmailAccessToken, confirm.ids);
        handleAudit('bulk_trash', `${confirm.ids.length} messages`, res.failed > 0 ? 'failed' : 'success');
        onToast(res.failed > 0 ? 'error' : 'success', `Moved ${res.succeeded} to Trash${res.failed ? `, ${res.failed} failed` : ''}.`);
        setSelectedIds(new Set());
      } else if (confirm.kind === 'bulk_modify') {
        const res = await bulkModifyGmailMessages(gmailAccessToken, confirm.ids, confirm.add, confirm.remove);
        handleAudit(`bulk_${confirm.label}`, `${confirm.ids.length} messages`, res.failed > 0 ? 'failed' : 'success');
        onToast(res.failed > 0 ? 'error' : 'success', `${confirm.label}: ${res.succeeded} updated${res.failed ? `, ${res.failed} failed` : ''}.`);
        setSelectedIds(new Set());
      } else if (confirm.kind === 'delete_label') {
        await deleteGmailLabel(gmailAccessToken, confirm.label.id);
        if (activeLabelId === confirm.label.id) setActiveLabelId(null);
        await loadProfileAndLabels();
        onToast('success', `Label "${confirm.label.name}" deleted.`);
      }
      setConfirm(null);
      await loadMessages();
    } catch (err) {
      handleApiError(err, 'Gmail operation failed.');
      setConfirm(null);
    } finally {
      setSubmitting(false);
    }
  };

  const saveLabel = async () => {
    if (!gmailAccessToken || !labelModal.name.trim()) return;
    const color = GMAIL_LABEL_COLORS[labelModal.colorIdx] || GMAIL_LABEL_COLORS[1];
    try {
      if (labelModal.editing) {
        await updateGmailLabel(gmailAccessToken, labelModal.editing.id, labelModal.name.trim(), {
          backgroundColor: color.backgroundColor,
          textColor: color.textColor,
        });
        onToast('success', `Updated label "${labelModal.name.trim()}".`);
      } else {
        await createGmailLabel(gmailAccessToken, labelModal.name.trim(), {
          backgroundColor: color.backgroundColor,
          textColor: color.textColor,
        });
        onToast('success', `Created label "${labelModal.name.trim()}".`);
      }
      setLabelModal({ open: false, editing: null, name: '', colorIdx: 1 });
      await loadProfileAndLabels();
    } catch (err) {
      handleApiError(err, 'Unable to save label.');
    }
  };

  const openAuditDrawer = async () => {
    setAuditOpen(true);
    setLoadingAudit(true);
    try {
      setAuditLogs(await loadEmailAuditLogs(50));
    } catch {
      setAuditLogs([]);
    } finally {
      setLoadingAudit(false);
    }
  };

  const toggleStar = async (msg: GmailMessageView) => {
    if (!gmailAccessToken) return;
    try {
      await modifyGmailMessage(gmailAccessToken, msg.id, msg.starred ? [] : ['STARRED'], msg.starred ? ['STARRED'] : []);
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, starred: !m.starred } : m)));
    } catch (err) {
      handleApiError(err, 'Unable to update star.');
    }
  };

  const isConnected = Boolean(gmailAccessToken && profile && !tokenExpired);
  const isAccountMismatch = Boolean(profile && profile.emailAddress.toLowerCase() !== PRIMARY_GMAIL_ACCOUNT.toLowerCase());

  const allSelected = useMemo(
    () => messages.length > 0 && messages.every((m) => selectedIds.has(m.id)),
    [messages, selectedIds],
  );

  return (
    <div className="space-y-4">
      {/* Header & Honest Connection Bar */}
      <div className="rounded-2xl border border-white/10 bg-[#0C1628]/90 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg font-bold text-[#F8FAFC]">{title}</h1>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                !isConnected
                  ? tokenExpired
                    ? 'bg-amber-500/15 text-amber-200 border-amber-400/40'
                    : 'bg-white/5 text-[#CBD5E1] border-white/15'
                  : isAccountMismatch
                    ? 'bg-amber-500/15 text-amber-200 border-amber-400/40'
                    : 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/40'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${isConnected && !isAccountMismatch ? 'bg-[#00D98B]' : tokenExpired || isAccountMismatch ? 'bg-amber-400' : 'bg-[#64748B]'}`} />
              {!isConnected
                ? tokenExpired
                  ? 'Session Expired'
                  : 'Not Connected'
                : isAccountMismatch
                  ? `Mismatch: ${profile?.emailAddress}`
                  : `Connected: ${profile?.emailAddress}`}
            </span>
          </div>
          <p className="text-xs text-[#94A3B8] mt-1">
            {subtitle} Primary Gmail: <strong className="text-[#E2E8F0]">{PRIMARY_GMAIL_ACCOUNT}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void openAuditDrawer()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-[#CBD5E1] hover:bg-white/10"
          >
            <History className="w-3.5 h-3.5" /> Audit Log
          </button>
          {isConnected ? (
            <>
              <button
                onClick={() => void loadMessages()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-[#E2E8F0] hover:bg-white/10"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} /> Sync
              </button>
              <button
                onClick={() => setCompose({ open: true, mode: 'new', to: '', cc: '', bcc: '', subject: '', body: '', htmlMode: false, attachments: [] })}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#00D98B] px-3.5 py-1.5 text-xs font-semibold text-[#050A12] hover:bg-[#00c47d]"
              >
                <Plus className="w-3.5 h-3.5" /> Compose
              </button>
              <button
                onClick={() => setConfirm({ kind: 'disconnect' })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20"
              >
                <LogOut className="w-3.5 h-3.5" /> Disconnect
              </button>
            </>
          ) : (
            <button
              disabled={connecting}
              onClick={() => void handleConnect()}
              className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-[#1e293b] hover:bg-slate-100 shadow"
            >
              {connecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5 text-[#2563eb]" />}
              {tokenExpired ? 'Reconnect Gmail with Google' : 'Connect Gmail with Google'}
            </button>
          )}
        </div>
      </div>

      {/* Main Two-Section Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-4">
        {/* Two-Section Vertical Sidebar */}
        <aside className="rounded-2xl border border-white/10 bg-[#0C1628]/85 p-3 space-y-5 h-fit">
          {/* Section 1: MAILBOX */}
          <div className="space-y-1">
            <p className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-[#60A5FA] mb-1.5">Mailbox</p>
            {MAILBOX_FOLDERS.map((f) => {
              const Icon = f.icon;
              const active = section === 'mailbox' && !activeLabelId && folder === f.id;
              return (
                <button
                  key={f.id}
                  onClick={() => {
                    setSection('mailbox');
                    setActiveLabelId(null);
                    setFolder(f.id);
                    setSelectedMsg(null);
                  }}
                  className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                    active ? 'bg-[#1e3a5f] text-white border border-[#60A5FA]/40' : 'text-[#CBD5E1] hover:bg-white/5'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{f.label}</span>
                </button>
              );
            })}

            {/* Custom Labels */}
            <div className="pt-2 mt-2 border-t border-white/[0.08]">
              <div className="flex items-center justify-between px-2.5 mb-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">Labels</span>
                {isConnected && (
                  <button
                    onClick={() => setLabelModal({ open: true, editing: null, name: '', colorIdx: 1 })}
                    className="text-[#60A5FA] hover:text-white"
                    title="Create label"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {labels.length === 0 ? (
                <p className="px-2.5 text-[11px] text-[#64748B]">{isConnected ? 'No custom labels' : 'Connect Gmail to load'}</p>
              ) : (
                labels.map((lbl) => (
                  <div key={lbl.id} className="group flex items-center gap-1 rounded-lg hover:bg-white/5 pr-1">
                    <button
                      onClick={() => {
                        setSection('mailbox');
                        setActiveLabelId(lbl.id);
                        setSelectedMsg(null);
                      }}
                      className={`flex-1 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs truncate ${
                        section === 'mailbox' && activeLabelId === lbl.id ? 'bg-[#1e3a5f] text-white' : 'text-[#CBD5E1]'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: lbl.color?.backgroundColor || '#60A5FA' }}
                      />
                      <span className="truncate">{lbl.name}</span>
                    </button>
                    <button
                      onClick={() => setLabelModal({ open: true, editing: lbl, name: lbl.name, colorIdx: 1 })}
                      className="opacity-0 group-hover:opacity-100 text-[#94A3B8] hover:text-white p-0.5"
                      title="Edit label"
                    >
                      <Edit3 className="w-3 h-3" />
                    </button>
                    <button
                      onClick={() => setConfirm({ kind: 'delete_label', label: lbl })}
                      className="opacity-0 group-hover:opacity-100 text-rose-400 hover:text-rose-300 p-0.5"
                      title="Delete label"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Section 2: EMAIL MANAGEMENT */}
          <div className="space-y-1 pt-3 border-t border-white/10">
            <p className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-[#00D98B] mb-1.5">Email Management</p>
            {MGMT_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setSection(item.id)}
                  className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                    active ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/35' : 'text-[#CBD5E1] hover:bg-white/5'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Main Content Pane */}
        <div className="rounded-2xl border border-white/10 bg-[#0C1628]/80 p-4 min-h-[560px]">
          {section === 'automations' && <AutomationsTab onToast={onToast} engineHealth={engineHealth} onRefreshHealth={() => void loadEngineHealth()} />}
          {section === 'templates' && <TemplatesTab onToast={onToast} engineHealth={engineHealth} onRefreshHealth={() => void loadEngineHealth()} />}
          {section === 'contacts' && <ContactsTab onToast={onToast} engineHealth={engineHealth} onRefreshHealth={() => void loadEngineHealth()} />}
          {section === 'campaigns' && <CampaignsTab onToast={onToast} engineHealth={engineHealth} onRefreshHealth={() => void loadEngineHealth()} />}
          {section === 'delivery' && <DeliveryReportsTab onToast={onToast} engineHealth={engineHealth} onRefreshHealth={() => void loadEngineHealth()} />}
          {section === 'settings' && (
            <EmailSettingsTab
              onToast={onToast}
              engineHealth={engineHealth}
              onRefreshHealth={() => void loadEngineHealth()}
              gmailToken={isConnected ? gmailAccessToken : null}
              labels={labels}
              onUnauthorized={() => setTokenExpired(true)}
              onAudit={(action, subj, res, err) => handleAudit(action, subj, res, err)}
            />
          )}

          {/* SYSTEM A: FULL GMAIL MAILBOX */}
          {section === 'mailbox' && (
            <div className="space-y-3">
              {!isConnected ? (
                <div className="flex flex-col items-center justify-center text-center py-20 px-6 space-y-4">
                  <div className="w-14 h-14 rounded-2xl bg-[#1e3a5f] border border-[#60A5FA]/40 flex items-center justify-center">
                    <Mail className="w-7 h-7 text-[#60A5FA]" />
                  </div>
                  <div className="max-w-md space-y-1.5">
                    <h2 className="text-lg font-semibold text-white">
                      {tokenExpired ? 'Gmail session expired' : 'Connect your Gmail mailbox'}
                    </h2>
                    <p className="text-xs text-[#94A3B8] leading-relaxed">
                      Sign in with Google OAuth to access <strong className="text-white">{PRIMARY_GMAIL_ACCOUNT}</strong> directly inside TASKPAY.COM. Tokens stay strictly in memory for this session and are never stored in browser storage or public database records.
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#080F1B] p-3 text-left text-[11px] text-[#CBD5E1] max-w-md space-y-1">
                    <p className="font-semibold text-[#00D98B] flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5" /> Security &amp; OAuth Disclosure
                    </p>
                    <p>You control reading, composing, sending, drafts, labels, and settings. Every send, trash, delete, or disconnect action asks for explicit confirmation.</p>
                  </div>
                  <button
                    disabled={connecting}
                    onClick={() => void handleConnect()}
                    className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-2.5 text-xs font-semibold text-[#1e293b] hover:bg-slate-100"
                  >
                    {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4 text-[#2563eb]" />}
                    Connect {PRIMARY_GMAIL_ACCOUNT}
                  </button>
                </div>
              ) : selectedMsg ? (
                /* Thread Reader */
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
                    <button
                      onClick={() => {
                        setSelectedMsg(null);
                        setThreadMessages([]);
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#93C5FD] hover:text-white"
                    >
                      <ArrowLeft className="w-4 h-4" /> Back to {activeLabelId ? 'Label' : folder}
                    </button>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        onClick={() => setReaderViewMode(readerViewMode === 'html' ? 'text' : 'html')}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-[#E2E8F0]"
                      >
                        <Eye className="w-3 h-3" /> {readerViewMode === 'html' ? 'Plain Text' : 'HTML View'}
                      </button>
                      <button onClick={() => openReplyComposer(selectedMsg, 'reply')} className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-white">
                        <Reply className="w-3 h-3" /> Reply
                      </button>
                      <button onClick={() => openReplyComposer(selectedMsg, 'reply_all')} className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-white">
                        <ReplyAll className="w-3 h-3" /> Reply All
                      </button>
                      <button onClick={() => openReplyComposer(selectedMsg, 'forward')} className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-white">
                        <Forward className="w-3 h-3" /> Forward
                      </button>
                      {folder === 'trash' ? (
                        <>
                          <button
                            onClick={async () => {
                              await untrashGmailMessage(gmailAccessToken!, selectedMsg.id);
                              onToast('success', 'Message restored from Trash.');
                              setSelectedMsg(null);
                              await loadMessages();
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#00D98B]/40 bg-[#00D98B]/15 px-2.5 py-1 text-[11px] text-[#00D98B]"
                          >
                            <RotateCcw className="w-3 h-3" /> Restore
                          </button>
                          <button
                            onClick={() => setConfirm({ kind: 'permanent_delete', msg: selectedMsg })}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] text-rose-200"
                          >
                            <Trash2 className="w-3 h-3" /> Delete Forever
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => setConfirm({ kind: 'trash', msg: selectedMsg })}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-200"
                        >
                          <Trash2 className="w-3 h-3" /> Trash
                        </button>
                      )}
                    </div>
                  </div>

                  <h2 className="text-base font-bold text-white">{selectedMsg.subject}</h2>
                  {loadingThread ? (
                    <div className="py-10 text-center text-xs text-[#94A3B8]">
                      <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Loading conversation thread...
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {(threadMessages.length > 0 ? threadMessages : [selectedMsg]).map((msg) => (
                        <div key={msg.id} className="rounded-xl border border-white/10 bg-[#080F1B] overflow-hidden">
                          <div className="p-3 border-b border-white/[0.06] flex flex-wrap items-start justify-between gap-2 text-xs">
                            <div className="space-y-0.5 min-w-0">
                              <p className="font-semibold text-white">{msg.from}</p>
                              <p className="text-[11px] text-[#94A3B8]">To: {msg.to || '—'} {msg.cc ? `· Cc: ${msg.cc}` : ''}</p>
                            </div>
                            <span className="text-[11px] text-[#64748B] shrink-0">{msg.date}</span>
                          </div>
                          {readerViewMode === 'html' && msg.htmlBody ? (
                            <iframe
                              sandbox=""
                              title={`Message ${msg.id}`}
                              srcDoc={msg.htmlBody}
                              className="w-full min-h-[260px] bg-white"
                            />
                          ) : (
                            <pre className="p-4 text-xs text-[#E2E8F0] whitespace-pre-wrap font-sans leading-relaxed">{msg.bodyText}</pre>
                          )}
                          {msg.attachments.length > 0 && (
                            <div className="p-3 border-t border-white/[0.06] flex flex-wrap gap-2">
                              {msg.attachments.map((att) => (
                                <button
                                  key={att.attachmentId}
                                  onClick={() => void downloadAttachment(msg.id, att)}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-[#93C5FD] hover:bg-white/10"
                                >
                                  <Download className="w-3 h-3" /> {att.filename} ({Math.max(1, Math.round(att.size / 1024))} KB)
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                /* Search + Bulk + List */
                <>
                  <div className="flex flex-wrap gap-2">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        value={searchInput}
                        onChange={(e) => setSearchInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && applySearch()}
                        placeholder="Search emails..."
                        className="w-full rounded-lg border border-white/10 bg-[#080F1B] pl-8 pr-3 py-2 text-xs text-white"
                      />
                    </div>
                    <button onClick={applySearch} className="rounded-lg bg-[#1e3a5f] border border-[#60A5FA]/40 px-3 py-2 text-xs font-medium text-white">Search</button>
                    <button onClick={() => setFiltersOpen(!filtersOpen)} className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-[#CBD5E1]">
                      <Filter className="w-3.5 h-3.5" /> Filters
                    </button>
                    {activeQuery && (
                      <button onClick={clearSearch} className="rounded-lg border border-white/10 px-2.5 py-2 text-xs text-[#94A3B8] hover:text-white">Clear</button>
                    )}
                  </div>

                  {filtersOpen && (
                    <div className="rounded-xl border border-white/10 bg-[#080F1B] p-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                      <input value={fFrom} onChange={(e) => setFFrom(e.target.value)} placeholder="From email" className="rounded-lg border border-white/10 bg-[#0C1628] px-2.5 py-1.5 text-white" />
                      <input value={fTo} onChange={(e) => setFTo(e.target.value)} placeholder="To email" className="rounded-lg border border-white/10 bg-[#0C1628] px-2.5 py-1.5 text-white" />
                      <input value={fSubject} onChange={(e) => setFSubject(e.target.value)} placeholder="Subject" className="rounded-lg border border-white/10 bg-[#0C1628] px-2.5 py-1.5 text-white" />
                      <input type="date" value={fAfter} onChange={(e) => setFAfter(e.target.value)} className="rounded-lg border border-white/10 bg-[#0C1628] px-2.5 py-1.5 text-white" />
                      <input type="date" value={fBefore} onChange={(e) => setFBefore(e.target.value)} className="rounded-lg border border-white/10 bg-[#0C1628] px-2.5 py-1.5 text-white" />
                      <div className="flex items-center gap-3 text-[11px] text-[#CBD5E1]">
                        <label className="flex items-center gap-1"><input type="checkbox" checked={fHasAttachment} onChange={(e) => setFHasAttachment(e.target.checked)} /> Attachment</label>
                        <label className="flex items-center gap-1"><input type="checkbox" checked={fUnreadOnly} onChange={(e) => setFUnreadOnly(e.target.checked)} /> Unread</label>
                      </div>
                    </div>
                  )}

                  {selectedIds.size > 0 && (
                    <div className="rounded-xl border border-[#60A5FA]/35 bg-[#1e3a5f]/35 p-2.5 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="font-semibold text-white">{selectedIds.size} selected</span>
                      <button onClick={() => setConfirm({ kind: 'bulk_modify', ids: Array.from(selectedIds), label: 'Mark Read', add: [], remove: ['UNREAD'] })} className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-white"><MailOpen className="w-3 h-3" /> Read</button>
                      <button onClick={() => setConfirm({ kind: 'bulk_modify', ids: Array.from(selectedIds), label: 'Mark Unread', add: ['UNREAD'], remove: [] })} className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-white"><Mail className="w-3 h-3" /> Unread</button>
                      <button onClick={() => setConfirm({ kind: 'bulk_modify', ids: Array.from(selectedIds), label: 'Star', add: ['STARRED'], remove: [] })} className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-white"><Star className="w-3 h-3" /> Star</button>
                      <button onClick={() => setConfirm({ kind: 'bulk_modify', ids: Array.from(selectedIds), label: 'Archive', add: [], remove: ['INBOX'] })} className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-white"><Archive className="w-3 h-3" /> Archive</button>
                      <button onClick={() => setConfirm({ kind: 'bulk_modify', ids: Array.from(selectedIds), label: 'Mark Spam', add: ['SPAM'], remove: ['INBOX'] })} className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-amber-200"><AlertTriangle className="w-3 h-3" /> Spam</button>
                      {labels.length > 0 && (
                        <div className="inline-flex items-center gap-1">
                          <select value={bulkLabelChoice} onChange={(e) => setBulkLabelChoice(e.target.value)} className="rounded bg-[#080F1B] border border-white/15 px-2 py-1 text-white">
                            <option value="">Label...</option>
                            {labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                          </select>
                          {bulkLabelChoice && (
                            <button
                              onClick={() => setConfirm({ kind: 'bulk_modify', ids: Array.from(selectedIds), label: 'Apply Label', add: [bulkLabelChoice], remove: [] })}
                              className="inline-flex items-center gap-1 rounded bg-[#00D98B] px-2 py-1 text-[#050A12] font-semibold"
                            >
                              <Tag className="w-3 h-3" /> Apply
                            </button>
                          )}
                        </div>
                      )}
                      <button onClick={() => setConfirm({ kind: 'bulk_trash', ids: Array.from(selectedIds) })} className="ml-auto inline-flex items-center gap-1 rounded bg-rose-500/20 border border-rose-500/40 px-2 py-1 text-rose-200"><Trash2 className="w-3 h-3" /> Trash</button>
                    </div>
                  )}

                  {listError && (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" /> {listError}
                    </div>
                  )}

                  <div className="rounded-xl border border-white/10 bg-[#080F1B] divide-y divide-white/[0.06]">
                    <div className="px-3 py-2 flex items-center gap-3 text-[11px] text-[#94A3B8]">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={() => setSelectedIds(allSelected ? new Set() : new Set(messages.map((m) => m.id)))}
                      />
                      <span className="capitalize">{activeLabelId ? labels.find((l) => l.id === activeLabelId)?.name || 'Label' : folder.replace('_', ' ')}</span>
                      <span className="ml-auto">{messages.length} loaded</span>
                    </div>
                    {loadingList && messages.length === 0 ? (
                      <div className="p-10 text-center text-xs text-[#94A3B8]">
                        <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Fetching messages from Gmail...
                      </div>
                    ) : messages.length === 0 ? (
                      <div className="p-10 text-center text-xs text-[#64748B]">No messages found in this view.</div>
                    ) : (
                      messages.map((msg) => (
                        <div
                          key={msg.id}
                          onClick={() => void openMessage(msg)}
                          className={`flex items-start gap-3 px-3 py-2.5 cursor-pointer hover:bg-white/[0.04] transition ${msg.unread ? 'bg-[#1e3a5f]/20' : ''}`}
                        >
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={selectedIds.has(msg.id)}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() =>
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(msg.id)) next.delete(msg.id);
                                else next.add(msg.id);
                                return next;
                              })
                            }
                          />
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              void toggleStar(msg);
                            }}
                            className="mt-0.5 text-[#64748B] hover:text-amber-300"
                          >
                            <Star className={`w-3.5 h-3.5 ${msg.starred ? 'fill-amber-400 text-amber-400' : ''}`} />
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className={`text-xs truncate ${msg.unread ? 'font-bold text-white' : 'text-[#CBD5E1]'}`}>{msg.from}</span>
                              <span className="text-[10px] text-[#64748B] shrink-0">{msg.date}</span>
                            </div>
                            <p className={`text-xs truncate ${msg.unread ? 'font-semibold text-[#F8FAFC]' : 'text-[#E2E8F0]'}`}>{msg.subject}</p>
                            <p className="text-[11px] text-[#64748B] truncate">{msg.snippet}</p>
                          </div>
                          {msg.attachments.length > 0 && <Paperclip className="w-3.5 h-3.5 text-[#60A5FA] shrink-0 mt-1" />}
                        </div>
                      ))
                    )}
                  </div>

                  {nextPageToken && (
                    <button
                      disabled={loadingList}
                      onClick={() => void loadMessages(nextPageToken)}
                      className="w-full rounded-xl border border-white/10 bg-white/5 py-2 text-xs text-[#CBD5E1] hover:bg-white/10"
                    >
                      {loadingList ? 'Loading...' : 'Load More Messages'}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Composer Modal */}
      {compose.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl border border-white/15 bg-[#0C1628] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                {compose.mode === 'draft' ? 'Edit Gmail Draft' : compose.mode === 'reply' ? 'Reply' : compose.mode === 'reply_all' ? 'Reply All' : compose.mode === 'forward' ? 'Forward Email' : 'New Message'}
              </h3>
              <button onClick={() => setCompose((p) => ({ ...p, open: false }))} className="text-[#94A3B8] hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex items-center gap-2">
                <input value={compose.to} onChange={(e) => setCompose({ ...compose, to: e.target.value })} placeholder="To" className="flex-1 rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white" />
                <button onClick={() => setShowCcBcc(!showCcBcc)} className="text-[11px] text-[#60A5FA]">Cc/Bcc</button>
              </div>
              {showCcBcc && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input value={compose.cc} onChange={(e) => setCompose({ ...compose, cc: e.target.value })} placeholder="Cc" className="rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white" />
                  <input value={compose.bcc} onChange={(e) => setCompose({ ...compose, bcc: e.target.value })} placeholder="Bcc" className="rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white" />
                </div>
              )}
              <input value={compose.subject} onChange={(e) => setCompose({ ...compose, subject: e.target.value })} placeholder="Subject" className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white" />

              {/* Formatting & Insertion Toolbar */}
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-white/10 bg-[#080F1B] p-1.5">
                <button type="button" onClick={() => insertFormatting('<b>', '</b>')} className="p-1.5 rounded hover:bg-white/10 text-[#CBD5E1]" title="Bold"><Bold className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => insertFormatting('<i>', '</i>')} className="p-1.5 rounded hover:bg-white/10 text-[#CBD5E1]" title="Italic"><Italic className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => insertFormatting('<u>', '</u>')} className="p-1.5 rounded hover:bg-white/10 text-[#CBD5E1]" title="Underline"><Underline className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => insertFormatting('<ul><li>', '</li></ul>')} className="p-1.5 rounded hover:bg-white/10 text-[#CBD5E1]" title="List"><List className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => insertFormatting('<a href="https://">', '</a>')} className="p-1.5 rounded hover:bg-white/10 text-[#CBD5E1]" title="Link"><Link2 className="w-3.5 h-3.5" /></button>
                <label className="ml-1 inline-flex items-center gap-1 text-[10px] text-[#94A3B8]">
                  <input type="checkbox" checked={compose.htmlMode} onChange={(e) => setCompose({ ...compose, htmlMode: e.target.checked })} /> HTML mode
                </label>
                <button
                  type="button"
                  onClick={() => setCompose((p) => ({ ...p, body: `${p.body}\n\n${senderSettings.signatureText}` }))}
                  className="ml-auto rounded border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-[#93C5FD]"
                >
                  + Signature
                </button>
                {composerTemplates.length > 0 && (
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const found = composerTemplates.find((t) => t.id === e.target.value);
                      if (found) setCompose((p) => ({ ...p, subject: p.subject || found.subject, body: found.body }));
                      e.target.value = '';
                    }}
                    className="rounded border border-white/10 bg-[#0C1628] px-2 py-1 text-[10px] text-[#CBD5E1]"
                  >
                    <option value="">Insert Template...</option>
                    {composerTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                )}
              </div>

              <textarea
                ref={bodyTextareaRef}
                rows={10}
                value={compose.body}
                onChange={(e) => setCompose({ ...compose, body: e.target.value })}
                placeholder="Write your message..."
                className="w-full rounded-lg border border-white/10 bg-[#080F1B] p-3 text-white font-sans"
              />

              {compose.htmlMode && (
                <div className="rounded-lg border border-white/10 overflow-hidden">
                  <div className="bg-white/5 px-2.5 py-1 text-[10px] text-[#60A5FA]">Sanitized HTML Preview</div>
                  <iframe sandbox="" title="Draft HTML Preview" srcDoc={sanitizeEmailHtml(compose.body)} className="w-full h-36 bg-white" />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] text-[#CBD5E1] cursor-pointer hover:bg-white/10">
                  <Paperclip className="w-3.5 h-3.5" /> Attach File (≤5 MB)
                  <input type="file" multiple className="hidden" onChange={(e) => void handleAttachFiles(e.target.files)} />
                </label>
                {compose.attachments.map((att, idx) => (
                  <span key={`${att.filename}_${idx}`} className="inline-flex items-center gap-1 rounded bg-[#1e3a5f] px-2 py-1 text-[10px] text-white">
                    {att.filename}
                    <button onClick={() => setCompose((p) => ({ ...p, attachments: p.attachments.filter((_, i) => i !== idx) }))}><X className="w-3 h-3" /></button>
                  </span>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/10">
              <div className="flex gap-2">
                <button disabled={submitting} onClick={() => void saveDraft()} className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-[#E2E8F0]">Save Draft</button>
                {compose.draftId && (
                  <button
                    disabled={submitting}
                    onClick={() => setConfirm({ kind: 'delete_draft', draftId: compose.draftId!, subject: compose.subject || '(No subject)' })}
                    className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
                  >
                    Delete Draft
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <button onClick={() => setCompose((p) => ({ ...p, open: false }))} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-[#94A3B8]">Discard</button>
                <button
                  disabled={!compose.to.trim() || submitting}
                  onClick={() =>
                    compose.draftId && compose.mode === 'draft'
                      ? setConfirm({ kind: 'send_draft', draftId: compose.draftId, to: compose.to, subject: compose.subject || '(No subject)' })
                      : setConfirm({ kind: 'send' })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#00D98B] px-4 py-2 text-xs font-semibold text-[#050A12] disabled:opacity-40"
                >
                  <Send className="w-3.5 h-3.5" /> Send
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Label Create/Edit Modal */}
      {labelModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-[#0C1628] p-5 space-y-4">
            <h3 className="text-sm font-semibold text-white">{labelModal.editing ? 'Edit Label' : 'Create Gmail Label'}</h3>
            <input
              value={labelModal.name}
              onChange={(e) => setLabelModal({ ...labelModal, name: e.target.value })}
              placeholder="Label name"
              className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-xs text-white"
            />
            <div className="space-y-1.5">
              <span className="text-[11px] text-[#94A3B8]">Label Color</span>
              <div className="flex flex-wrap gap-2">
                {GMAIL_LABEL_COLORS.map((c, idx) => (
                  <button
                    key={c.name}
                    onClick={() => setLabelModal({ ...labelModal, colorIdx: idx })}
                    className={`w-6 h-6 rounded-full border-2 ${labelModal.colorIdx === idx ? 'border-white scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: c.backgroundColor }}
                    title={c.name}
                  />
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setLabelModal({ open: false, editing: null, name: '', colorIdx: 1 })} className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-[#CBD5E1]">Cancel</button>
              <button onClick={() => void saveLabel()} className="rounded-lg bg-[#00D98B] px-4 py-1.5 text-xs font-semibold text-[#050A12]">Save Label</button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog (Required for all Gmail mutations) */}
      {confirm && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-amber-400/40 bg-[#0C1628] p-5 space-y-4">
            <h3 className="text-base font-semibold text-white flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-300" /> Confirm Action
            </h3>
            <p className="text-xs text-[#CBD5E1] leading-relaxed">
              {confirm.kind === 'send' && `Send email "${compose.subject || '(No subject)'}" to ${compose.to} from ${profile?.emailAddress}?`}
              {confirm.kind === 'send_draft' && `Send draft "${confirm.subject}" to ${confirm.to}?`}
              {confirm.kind === 'delete_draft' && `Permanently delete draft "${confirm.subject}"?`}
              {confirm.kind === 'trash' && `Move "${confirm.msg.subject}" to Gmail Trash?`}
              {confirm.kind === 'permanent_delete' && `PERMANENTLY delete "${confirm.msg.subject}"? This cannot be undone.`}
              {confirm.kind === 'bulk_trash' && `Move ${confirm.ids.length} selected message(s) to Trash?`}
              {confirm.kind === 'bulk_modify' && `Apply "${confirm.label}" to ${confirm.ids.length} selected message(s)?`}
              {confirm.kind === 'delete_label' && `Delete Gmail label "${confirm.label.name}"?`}
              {confirm.kind === 'disconnect' && `Disconnect Gmail and revoke the active Google OAuth access token?`}
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirm(null)} className="rounded-lg border border-white/10 px-4 py-2 text-xs text-[#CBD5E1]">Cancel</button>
              <button
                disabled={submitting}
                onClick={() => void executeConfirmedAction()}
                className={`rounded-lg px-4 py-2 text-xs font-semibold ${
                  confirm.kind === 'permanent_delete' || confirm.kind === 'disconnect' || confirm.kind === 'delete_draft'
                    ? 'bg-rose-500 text-white'
                    : 'bg-[#00D98B] text-[#050A12]'
                }`}
              >
                {submitting ? 'Processing...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Audit Log Drawer */}
      {auditOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-md bg-[#0C1628] border-l border-white/15 h-full flex flex-col">
            <div className="p-4 border-b border-white/10 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2"><History className="w-4 h-4 text-[#60A5FA]" /> Email Centre Audit Log</h3>
              <button onClick={() => setAuditOpen(false)} className="text-[#94A3B8] hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {loadingAudit ? (
                <div className="text-xs text-[#94A3B8] text-center py-8">Loading audit history...</div>
              ) : auditLogs.length === 0 ? (
                <div className="text-xs text-[#64748B] text-center py-8">No activity recorded yet.</div>
              ) : (
                auditLogs.map((a) => (
                  <div key={a.id} className="rounded-lg border border-white/10 bg-[#080F1B] p-2.5 text-[11px] space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">{a.action}</span>
                      <span className={a.result === 'success' ? 'text-[#00D98B]' : 'text-rose-300'}>{a.result}</span>
                    </div>
                    <p className="text-[#94A3B8] truncate">{a.actorEmail} · {a.subject || a.recipient || a.mailboxEmail}</p>
                    {a.errorMessage && <p className="text-rose-300">{a.errorMessage}</p>}
                  </div>
                ))
              )}
            </div>
            <div className="p-3 border-t border-white/10 text-[10px] text-[#64748B] flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#00D98B]" /> Metadata only — email bodies and attachments are never logged.
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
