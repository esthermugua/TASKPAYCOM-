import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  ChevronDown,
  Download,
  FileText,
  Forward,
  Inbox,
  KeyRound,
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
  ShieldAlert,
  Star,
  Tag,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  EMAIL_FOLDERS,
  formatBytes,
  MAX_ATTACHMENT_BYTES,
  type EmailFolderId,
  type MailboxPermission,
} from '../../config/gmail';
import {
  apiCreateLabel,
  apiDeleteDraft,
  apiFetchAttachment,
  apiGetThread,
  apiListLabels,
  apiListMessages,
  apiModifyMessage,
  apiSaveDraft,
  apiSendEmail,
  apiSyncMailbox,
  apiTrashMessage,
  apiUntrashMessage,
  authorizeGmailAccountPopup,
  getMailboxSession,
  setMailboxSession,
  subscribeMailboxVault,
} from '../../lib/gmailVault';
import type {
  EmailConversationMeta,
  EmailRoutingRule,
  EmailTemplate,
  GmailAttachmentMeta,
  GmailComposeAttachment,
  GmailLabelItem,
  GmailParsedMessage,
  MailboxRecord,
  UserProfile,
} from '../../types';

interface EmailCentreProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  title?: string;
  subtitle?: string;
  onOpenControlCentre?: () => void;
}

type ConfirmAction =
  | {
      kind: 'send';
      mailbox: MailboxRecord;
      to: string;
      cc: string;
      bcc: string;
      subject: string;
      body: string;
      threadId?: string;
      inReplyTo?: string;
      mode: 'compose' | 'reply' | 'reply_all' | 'forward';
      attachments: GmailComposeAttachment[];
    }
  | { kind: 'trash'; msg: GmailParsedMessage }
  | { kind: 'restore'; msg: GmailParsedMessage }
  | { kind: 'archive'; msg: GmailParsedMessage; unarchive: boolean }
  | { kind: 'delete_draft'; msg: GmailParsedMessage };

function extractEmail(headerVal: string): string {
  const m = headerVal.match(/<([^>]+)>/);
  return (m ? m[1] : headerVal).trim();
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

export function EmailCentre({
  onToast,
  title = 'Email Centre',
  subtitle = 'Unified multi-mailbox workspace with independent per-account authorization and strict role isolation.',
  onOpenControlCentre,
}: EmailCentreProps) {
  const { firebaseUser, isSuperAdmin, isAdmin } = useAuth();

  const [mailboxes, setMailboxes] = useState<MailboxRecord[]>([]);
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [routingRules, setRoutingRules] = useState<EmailRoutingRule[]>([]);
  const [staffDirectory, setStaffDirectory] = useState<UserProfile[]>([]);
  const [conversations, setConversations] = useState<Record<string, EmailConversationMeta>>({});
  const [vaultTick, setVaultTick] = useState(0);

  const [selectedMailboxId, setSelectedMailboxId] = useState<string>('all');
  const [selectedFolder, setSelectedFolder] = useState<EmailFolderId>('inbox');
  const [selectedLabelId, setSelectedLabelId] = useState<string>('');
  const [customLabels, setCustomLabels] = useState<GmailLabelItem[]>([]);
  const [newLabelName, setNewLabelName] = useState('');
  const [addingLabel, setAddingLabel] = useState(false);

  const [messages, setMessages] = useState<GmailParsedMessage[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [selectedMsg, setSelectedMsg] = useState<GmailParsedMessage | null>(null);
  const [threadMessages, setThreadMessages] = useState<GmailParsedMessage[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [loadingMailboxes, setLoadingMailboxes] = useState(true);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Search filters
  const [searchText, setSearchText] = useState('');
  const [showAdvSearch, setShowAdvSearch] = useState(false);
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [filterSubject, setFilterSubject] = useState('');
  const [filterAfter, setFilterAfter] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');

  // Composer state
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeMode, setComposeMode] = useState<'compose' | 'reply' | 'reply_all' | 'forward'>('compose');
  const [composeMailboxId, setComposeMailboxId] = useState('');
  const [composeTo, setComposeTo] = useState('');
  const [composeCc, setComposeCc] = useState('');
  const [composeBcc, setComposeBcc] = useState('');
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeThreadId, setComposeThreadId] = useState<string | undefined>(undefined);
  const [composeInReplyTo, setComposeInReplyTo] = useState<string | undefined>(undefined);
  const [composeAttachments, setComposeAttachments] = useState<GmailComposeAttachment[]>([]);
  const [includeSignature, setIncludeSignature] = useState(true);
  const [savingDraft, setSavingDraft] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Explicit confirmation modal
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [executing, setExecuting] = useState(false);

  // Subscribe to in-memory token vault updates
  useEffect(() => subscribeMailboxVault(() => setVaultTick((v) => v + 1)), []);

  const canDo = useCallback(
    (mailbox: MailboxRecord | undefined, perm: MailboxPermission): boolean => {
      if (!mailbox || !firebaseUser) return false;
      if (isSuperAdmin) return true;
      if (mailbox.disabled) return false;
      const perms = mailbox.permissionsByUid?.[firebaseUser.uid] || [];
      return perms.includes(perm);
    },
    [firebaseUser, isSuperAdmin],
  );

  const loadMetadata = useCallback(async () => {
    if (!firebaseUser) return;
    setLoadingMailboxes(true);
    try {
      let mbList: MailboxRecord[] = [];
      if (isSuperAdmin) {
        const snap = await getDocs(query(collection(db, 'mailboxes'), limit(50)));
        mbList = snap.docs.map((d) => d.data() as MailboxRecord);
      } else {
        const [aSnap, sSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'mailboxes'),
              where('assignedAdmins', 'array-contains', firebaseUser.uid),
              limit(30),
            ),
          ),
          getDocs(
            query(
              collection(db, 'mailboxes'),
              where('assignedStaff', 'array-contains', firebaseUser.uid),
              limit(30),
            ),
          ),
        ]);
        const map = new Map<string, MailboxRecord>();
        [...aSnap.docs, ...sSnap.docs].forEach((d) => {
          const rec = d.data() as MailboxRecord;
          map.set(rec.id, rec);
        });
        mbList = Array.from(map.values()).filter((m) => !m.disabled);
      }
      mbList.sort((a, b) => {
        if (a.accountType !== b.accountType) return a.accountType === 'central' ? -1 : 1;
        return a.displayName.localeCompare(b.displayName);
      });
      setMailboxes(mbList);

      const [tplSnap, ruleSnap] = await Promise.all([
        getDocs(query(collection(db, 'emailTemplates'), limit(50))).catch(() => null),
        getDocs(query(collection(db, 'emailRoutingRules'), limit(50))).catch(() => null),
      ]);
      if (tplSnap) {
        setTemplates(
          tplSnap.docs.map((d) => d.data() as EmailTemplate).filter((t) => t.approved || isSuperAdmin || isAdmin),
        );
      }
      if (ruleSnap) {
        setRoutingRules(ruleSnap.docs.map((d) => d.data() as EmailRoutingRule).filter((r) => r.active));
      }

      if (isAdmin) {
        try {
          const uSnap = await getDocs(query(collection(db, 'users'), limit(120)));
          setStaffDirectory(
            uSnap.docs
              .map((d) => d.data() as UserProfile)
              .filter((u) => u.role === 'staff' || u.role === 'admin'),
          );
        } catch {
          setStaffDirectory([]);
        }
      }

      try {
        const cSnap = isAdmin
          ? await getDocs(query(collection(db, 'emailConversations'), limit(120)))
          : await getDocs(
              query(
                collection(db, 'emailConversations'),
                where('assignedToUid', '==', firebaseUser.uid),
                limit(60),
              ),
            );
        const cmap: Record<string, EmailConversationMeta> = {};
        cSnap.docs.forEach((d) => {
          const rec = d.data() as EmailConversationMeta;
          cmap[rec.id] = rec;
        });
        setConversations(cmap);
      } catch {
        setConversations({});
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load authorized mailboxes.');
    } finally {
      setLoadingMailboxes(false);
    }
  }, [firebaseUser, isSuperAdmin, isAdmin]);

  useEffect(() => {
    void loadMetadata();
  }, [loadMetadata]);

  const connectedMailboxes = useMemo(
    () => mailboxes.filter((m) => !!getMailboxSession(m.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mailboxes, vaultTick],
  );

  const selectedMailbox = useMemo(
    () => (selectedMailboxId === 'all' ? undefined : mailboxes.find((m) => m.id === selectedMailboxId)),
    [mailboxes, selectedMailboxId],
  );

  const authorizedSendMailboxes = useMemo(
    () => mailboxes.filter((m) => !m.disabled && (canDo(m, 'send') || canDo(m, 'reply') || canDo(m, 'forward'))),
    [mailboxes, canDo],
  );

  const totalUnread = useMemo(
    () => mailboxes.reduce((sum, m) => sum + Number(m.unreadCount || 0), 0),
    [mailboxes],
  );

  const handleConnectMailbox = async (mb: MailboxRecord) => {
    setConnectingId(mb.id);
    setErrorBanner(null);
    try {
      const authRes = await authorizeGmailAccountPopup({
        expectedEmail: mb.email,
        loginHint: mb.email,
      });
      setMailboxSession(mb.id, authRes);
      onToast('success', `Authorized ${mb.displayName} (${mb.email}) for this session.`);
      // Sync checkpoint immediately
      try {
        const syncRes = await apiSyncMailbox(mb.id, mb.lastHistoryId);
        await updateDoc(doc(db, 'mailboxes', mb.id), {
          connectionStatus: 'connected',
          lastConnectedAt: new Date().toISOString(),
          lastSyncAt: syncRes.syncedAt,
          lastHistoryId: syncRes.historyId,
          unreadCount: syncRes.unreadCount,
          errorStatus: '',
          updatedAt: serverTimestamp(),
        });
        await loadMetadata();
      } catch {
        // Session still works in memory even if metadata checkpoint fails
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to authorize mailbox.';
      if (msg !== 'POPUP_CLOSED') {
        setErrorBanner(msg);
        onToast('error', msg);
      }
    } finally {
      setConnectingId(null);
    }
  };

  const handleSyncMailbox = async (mb: MailboxRecord) => {
    if (!getMailboxSession(mb.id)) {
      await handleConnectMailbox(mb);
      return;
    }
    setSyncingId(mb.id);
    try {
      const res = await apiSyncMailbox(mb.id, mb.lastHistoryId);
      await updateDoc(doc(db, 'mailboxes', mb.id), {
        connectionStatus: 'connected',
        lastSyncAt: res.syncedAt,
        lastHistoryId: res.historyId,
        unreadCount: res.unreadCount,
        errorStatus: '',
        updatedAt: serverTimestamp(),
      });
      onToast(
        'success',
        `${mb.displayName}: ${res.syncType} sync complete (${res.unreadCount} unread, ${res.changedMessageCount} updates).`,
      );
      await loadMetadata();
      await fetchFolderMessages(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed.';
      onToast('error', msg === 'MAILBOX_NEEDS_AUTH' ? 'Session expired. Reconnect this mailbox.' : msg);
    } finally {
      setSyncingId(null);
    }
  };

  const fetchLabelsForSelected = useCallback(async () => {
    if (!selectedMailbox || !getMailboxSession(selectedMailbox.id)) {
      setCustomLabels([]);
      return;
    }
    try {
      const res = await apiListLabels(selectedMailbox.id);
      setCustomLabels(res.labels || []);
    } catch {
      setCustomLabels([]);
    }
  }, [selectedMailbox]);

  const fetchFolderMessages = useCallback(
    async (append = false, pageTok?: string) => {
      setErrorBanner(null);
      if (selectedMailboxId === 'all' || selectedFolder === 'all_inboxes') {
        const targets = connectedMailboxes.filter((m) => canDo(m, 'view_inbox'));
        if (targets.length === 0) {
          setMessages([]);
          setNextPageToken(null);
          return;
        }
        setLoadingList(true);
        try {
          const results = await Promise.allSettled(
            targets.map((m) =>
              apiListMessages({
                mailboxId: m.id,
                folder: selectedFolder === 'all_inboxes' ? 'inbox' : selectedFolder,
                query: appliedQuery,
                maxResults: 12,
              }),
            ),
          );
          const merged: GmailParsedMessage[] = [];
          const errors: string[] = [];
          results.forEach((r, idx) => {
            if (r.status === 'fulfilled') {
              merged.push(...r.value.messages);
            } else {
              const eMsg = r.reason instanceof Error ? r.reason.message : 'Fetch error';
              errors.push(`${targets[idx].displayName}: ${eMsg}`);
            }
          });
          merged.sort((a, b) => b.internalDateMs - a.internalDateMs);
          setMessages(merged);
          setNextPageToken(null);
          if (errors.length > 0) setErrorBanner(errors.join(' · '));
        } finally {
          setLoadingList(false);
        }
        return;
      }

      if (!selectedMailbox || !getMailboxSession(selectedMailbox.id)) {
        setMessages([]);
        setNextPageToken(null);
        return;
      }

      setLoadingList(true);
      try {
        const res = await apiListMessages({
          mailboxId: selectedMailbox.id,
          folder: selectedLabelId ? undefined : selectedFolder,
          labelId: selectedLabelId || undefined,
          query: appliedQuery,
          pageToken: append ? pageTok : undefined,
          maxResults: 18,
        });
        setMessages((prev) => (append ? [...prev, ...res.messages] : res.messages));
        setNextPageToken(res.nextPageToken);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load messages.';
        if (msg === 'MAILBOX_NEEDS_AUTH') {
          setErrorBanner(`Session for ${selectedMailbox.displayName} expired. Click Reconnect to continue.`);
        } else {
          setErrorBanner(msg);
        }
      } finally {
        setLoadingList(false);
      }
    },
    [selectedMailboxId, selectedMailbox, selectedFolder, selectedLabelId, appliedQuery, connectedMailboxes, canDo],
  );

  useEffect(() => {
    void fetchFolderMessages(false);
  }, [fetchFolderMessages, vaultTick]);

  useEffect(() => {
    void fetchLabelsForSelected();
  }, [fetchLabelsForSelected, vaultTick]);

  const openMessage = async (msg: GmailParsedMessage) => {
    setSelectedMsg(msg);
    setThreadMessages([msg]);
    if (msg.draftId) return;
    const mb = mailboxes.find((m) => m.id === msg.mailboxId);
    if (!mb || !canDo(mb, 'read_messages') || !getMailboxSession(mb.id)) return;
    setLoadingThread(true);
    try {
      const th = await apiGetThread(mb.id, msg.threadId);
      setThreadMessages(th.messages);
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Unable to load thread.';
      if (m !== 'MAILBOX_NEEDS_AUTH') onToast('error', m);
    } finally {
      setLoadingThread(false);
    }
  };

  const applySearch = (e: React.FormEvent) => {
    e.preventDefault();
    const parts: string[] = [];
    if (searchText.trim()) parts.push(searchText.trim());
    if (filterFrom.trim()) parts.push(`from:${filterFrom.trim()}`);
    if (filterTo.trim()) parts.push(`to:${filterTo.trim()}`);
    if (filterSubject.trim()) parts.push(`subject:(${filterSubject.trim()})`);
    if (filterAfter.trim()) parts.push(`after:${filterAfter.trim().replace(/-/g, '/')}`);
    setAppliedQuery(parts.join(' '));
  };

  const clearSearch = () => {
    setSearchText('');
    setFilterFrom('');
    setFilterTo('');
    setFilterSubject('');
    setFilterAfter('');
    setAppliedQuery('');
  };

  const openComposer = (
    mode: 'compose' | 'reply' | 'reply_all' | 'forward',
    refMsg?: GmailParsedMessage,
  ) => {
    const defaultMb =
      (refMsg && authorizedSendMailboxes.find((m) => m.id === refMsg.mailboxId)) ||
      (selectedMailbox && authorizedSendMailboxes.find((m) => m.id === selectedMailbox.id)) ||
      authorizedSendMailboxes.find((m) => m.isDefaultSender) ||
      authorizedSendMailboxes[0];

    setComposeMode(mode);
    setComposeMailboxId(defaultMb?.id || '');
    setComposeAttachments([]);
    setIncludeSignature(true);
    setShowCcBcc(mode === 'reply_all');

    if (mode === 'compose' || !refMsg) {
      setComposeTo('');
      setComposeCc('');
      setComposeBcc('');
      setComposeSubject('');
      setComposeBody('');
      setComposeThreadId(undefined);
      setComposeInReplyTo(undefined);
    } else if (mode === 'reply') {
      setComposeTo(extractEmail(refMsg.from));
      setComposeCc('');
      setComposeBcc('');
      setComposeSubject(refMsg.subject.toLowerCase().startsWith('re:') ? refMsg.subject : `Re: ${refMsg.subject}`);
      setComposeBody('');
      setComposeThreadId(refMsg.threadId);
      setComposeInReplyTo(refMsg.messageIdHeader || undefined);
    } else if (mode === 'reply_all') {
      setComposeTo(extractEmail(refMsg.from));
      setComposeCc(refMsg.cc || '');
      setComposeBcc('');
      setComposeSubject(refMsg.subject.toLowerCase().startsWith('re:') ? refMsg.subject : `Re: ${refMsg.subject}`);
      setComposeBody('');
      setComposeThreadId(refMsg.threadId);
      setComposeInReplyTo(refMsg.messageIdHeader || undefined);
    } else if (mode === 'forward') {
      setComposeTo('');
      setComposeCc('');
      setComposeBcc('');
      setComposeSubject(refMsg.subject.toLowerCase().startsWith('fwd:') ? refMsg.subject : `Fwd: ${refMsg.subject}`);
      setComposeBody(`\n\n---------- Forwarded message ---------\nFrom: ${refMsg.from}\nDate: ${refMsg.date}\nSubject: ${refMsg.subject}\n\n${refMsg.bodyText}`);
      setComposeThreadId(undefined);
      setComposeInReplyTo(undefined);
    }
    setComposeOpen(true);
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const next: GmailComposeAttachment[] = [];
    for (const file of files) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        onToast('error', `"${file.name}" exceeds the 5 MB attachment limit.`);
        continue;
      }
      if (composeAttachments.length + next.length >= 5) {
        onToast('error', 'Maximum 5 attachments per email.');
        break;
      }
      const contentBase64 = await fileToBase64(file);
      next.push({
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        contentBase64,
        size: file.size,
      });
    }
    setComposeAttachments((prev) => [...prev, ...next]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSaveDraft = async () => {
    const mb = mailboxes.find((m) => m.id === composeMailboxId);
    if (!mb) {
      onToast('error', 'Select an authorized mailbox first.');
      return;
    }
    if (!getMailboxSession(mb.id)) {
      await handleConnectMailbox(mb);
      if (!getMailboxSession(mb.id)) return;
    }
    setSavingDraft(true);
    try {
      await apiSaveDraft({
        mailboxId: mb.id,
        to: composeTo.trim(),
        cc: composeCc.trim(),
        bcc: composeBcc.trim(),
        subject: composeSubject.trim() || '(Draft)',
        body: composeBody,
        threadId: composeThreadId,
        inReplyTo: composeInReplyTo,
        attachments: composeAttachments,
      });
      onToast('success', `Draft saved in ${mb.displayName}.`);
      setComposeOpen(false);
      if (selectedFolder === 'drafts') void fetchFolderMessages(false);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save draft.');
    } finally {
      setSavingDraft(false);
    }
  };

  const requestSendConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    const mb = mailboxes.find((m) => m.id === composeMailboxId);
    if (!mb) {
      onToast('error', 'Select an authorized sending mailbox.');
      return;
    }
    if (!composeTo.trim().includes('@')) {
      onToast('error', 'Enter a valid recipient email address.');
      return;
    }
    if (!composeSubject.trim()) {
      onToast('error', 'Enter a message subject.');
      return;
    }
    const finalBody =
      includeSignature && mb.signature?.trim()
        ? `${composeBody.trim()}\n\n--\n${mb.signature.trim()}`
        : composeBody.trim();
    if (!finalBody) {
      onToast('error', 'Write a message body before sending.');
      return;
    }
    setConfirmAction({
      kind: 'send',
      mailbox: mb,
      to: composeTo.trim(),
      cc: composeCc.trim(),
      bcc: composeBcc.trim(),
      subject: composeSubject.trim(),
      body: finalBody,
      threadId: composeThreadId,
      inReplyTo: composeInReplyTo,
      mode: composeMode,
      attachments: composeAttachments,
    });
  };

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;
    setExecuting(true);
    try {
      if (confirmAction.kind === 'send') {
        if (!getMailboxSession(confirmAction.mailbox.id)) {
          await handleConnectMailbox(confirmAction.mailbox);
          if (!getMailboxSession(confirmAction.mailbox.id)) {
            setExecuting(false);
            return;
          }
        }
        await apiSendEmail({
          mailboxId: confirmAction.mailbox.id,
          to: confirmAction.to,
          cc: confirmAction.cc,
          bcc: confirmAction.bcc,
          subject: confirmAction.subject,
          body: confirmAction.body,
          threadId: confirmAction.threadId,
          inReplyTo: confirmAction.inReplyTo,
          mode: confirmAction.mode,
          attachments: confirmAction.attachments,
        });
        onToast('success', `Email sent from ${confirmAction.mailbox.email}.`);
        setComposeOpen(false);
        await fetchFolderMessages(false);
      } else if (confirmAction.kind === 'trash') {
        await apiTrashMessage(confirmAction.msg.mailboxId, confirmAction.msg.id);
        onToast('success', 'Message moved to Trash.');
        setMessages((prev) => prev.filter((m) => m.id !== confirmAction.msg.id));
        if (selectedMsg?.id === confirmAction.msg.id) {
          setSelectedMsg(null);
          setThreadMessages([]);
        }
      } else if (confirmAction.kind === 'restore') {
        await apiUntrashMessage(confirmAction.msg.mailboxId, confirmAction.msg.id);
        onToast('success', 'Message restored from Trash.');
        await fetchFolderMessages(false);
      } else if (confirmAction.kind === 'archive') {
        await apiModifyMessage({
          mailboxId: confirmAction.msg.mailboxId,
          messageId: confirmAction.msg.id,
          addLabelIds: confirmAction.unarchive ? ['INBOX'] : [],
          removeLabelIds: confirmAction.unarchive ? [] : ['INBOX'],
          actionName: confirmAction.unarchive ? 'MESSAGE_RESTORED_INBOX' : 'MESSAGE_ARCHIVED',
        });
        onToast('success', confirmAction.unarchive ? 'Restored to Inbox.' : 'Conversation archived.');
        await fetchFolderMessages(false);
      } else if (confirmAction.kind === 'delete_draft' && confirmAction.msg.draftId) {
        await apiDeleteDraft(confirmAction.msg.mailboxId, confirmAction.msg.draftId);
        onToast('success', 'Draft deleted.');
        setMessages((prev) => prev.filter((m) => m.id !== confirmAction.msg.id));
        setSelectedMsg(null);
        setThreadMessages([]);
      }
      setConfirmAction(null);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Email operation failed.');
      setConfirmAction(null);
    } finally {
      setExecuting(false);
    }
  };

  const toggleStar = async (msg: GmailParsedMessage) => {
    try {
      await apiModifyMessage({
        mailboxId: msg.mailboxId,
        messageId: msg.id,
        addLabelIds: msg.starred ? [] : ['STARRED'],
        removeLabelIds: msg.starred ? ['STARRED'] : [],
        actionName: msg.starred ? 'MESSAGE_UNSTARRED' : 'MESSAGE_STARRED',
      });
      setMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, starred: !msg.starred } : m)),
      );
      if (selectedMsg?.id === msg.id) {
        setSelectedMsg({ ...selectedMsg, starred: !msg.starred });
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to toggle star.');
    }
  };

  const toggleRead = async (msg: GmailParsedMessage) => {
    try {
      await apiModifyMessage({
        mailboxId: msg.mailboxId,
        messageId: msg.id,
        addLabelIds: msg.unread ? [] : ['UNREAD'],
        removeLabelIds: msg.unread ? ['UNREAD'] : [],
        actionName: msg.unread ? 'MARK_READ' : 'MARK_UNREAD',
      });
      setMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, unread: !msg.unread } : m)),
      );
      if (selectedMsg?.id === msg.id) {
        setSelectedMsg({ ...selectedMsg, unread: !msg.unread });
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update read status.');
    }
  };

  const handleDownloadAttachment = async (msg: GmailParsedMessage, att: GmailAttachmentMeta) => {
    try {
      const res = await apiFetchAttachment(msg.mailboxId, msg.id, att.attachmentId);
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
      onToast('error', err instanceof Error ? err.message : 'Unable to download attachment.');
    }
  };

  const handleCreateLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMailbox || newLabelName.trim().length < 2) return;
    setAddingLabel(true);
    try {
      await apiCreateLabel(selectedMailbox.id, newLabelName.trim());
      setNewLabelName('');
      onToast('success', 'Custom label created.');
      await fetchLabelsForSelected();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to create label.');
    } finally {
      setAddingLabel(false);
    }
  };

  const handleAssignConversation = async (msg: GmailParsedMessage, assigneeUid: string) => {
    if (!firebaseUser) return;
    const targetUser = staffDirectory.find((u) => u.uid === assigneeUid);
    const convId = `${msg.mailboxId}_${msg.threadId}`;
    try {
      const rec: EmailConversationMeta = {
        id: convId,
        mailboxId: msg.mailboxId,
        threadId: msg.threadId,
        subject: msg.subject.slice(0, 200),
        assignedToUid: targetUser?.uid || '',
        assignedToEmail: targetUser?.email || '',
        status: 'open',
        updatedBy: firebaseUser.email || firebaseUser.uid,
      };
      await setDoc(doc(db, 'emailConversations', convId), {
        ...rec,
        updatedAt: serverTimestamp(),
      });
      setConversations((prev) => ({ ...prev, [convId]: rec }));
      onToast('success', targetUser ? `Assigned thread to ${targetUser.displayName}.` : 'Cleared assignment.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to assign conversation.');
    }
  };

  const activeConvMeta = selectedMsg
    ? conversations[`${selectedMsg.mailboxId}_${selectedMsg.threadId}`]
    : undefined;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">{title}</h1>
          <p className="text-sm text-[#94A3B8] mt-1">{subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {isSuperAdmin && onOpenControlCentre && (
            <button
              type="button"
              onClick={onOpenControlCentre}
              className="glass-btn px-3.5 py-2 text-xs font-medium text-[#C4B5FD] rounded-xl cursor-pointer"
            >
              Manage Mailboxes
            </button>
          )}
          <button
            type="button"
            disabled={authorizedSendMailboxes.length === 0}
            onClick={() => openComposer('compose')}
            className="cta-emerald-glow inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] rounded-xl disabled:opacity-50 cursor-pointer"
          >
            <PenSquare className="w-3.5 h-3.5" />
            Compose Email
          </button>
          <button
            type="button"
            onClick={() => {
              if (selectedMailbox) void handleSyncMailbox(selectedMailbox);
              else void fetchFolderMessages(false);
            }}
            className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingList || syncingId ? 'animate-spin' : ''}`} />
            Sync
          </button>
        </div>
      </div>

      {/* Multi-Mailbox Overview KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-[#94A3B8]">Authorized Mailboxes</p>
          <p className="text-xl font-bold text-[#F8FAFC] tabular-nums mt-1">{mailboxes.length}</p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-[#94A3B8]">Active Sessions</p>
          <p className="text-xl font-bold text-[#00D98B] tabular-nums mt-1">{connectedMailboxes.length}</p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-[#94A3B8]">Unread Across Access</p>
          <p className="text-xl font-bold text-[#38BDF8] tabular-nums mt-1">{totalUnread}</p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-[#94A3B8]">Assigned Threads</p>
          <p className="text-xl font-bold text-[#C4B5FD] tabular-nums mt-1">
            {Object.keys(conversations).length}
          </p>
        </div>
      </div>

      {errorBanner && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
          <span>{errorBanner}</span>
        </div>
      )}

      {loadingMailboxes ? (
        <div className="glass-panel rounded-2xl p-10 space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-12 bg-white/[0.04] rounded-xl animate-pulse" />
          ))}
        </div>
      ) : mailboxes.length === 0 ? (
        <div className="glass-panel rounded-2xl p-10 max-w-2xl space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#38BDF8]/15 border border-[#38BDF8]/25 flex items-center justify-center text-[#38BDF8]">
            <Mail className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold text-[#F8FAFC]">
              {isSuperAdmin ? 'No organizational mailboxes connected yet' : 'No mailboxes assigned to your account'}
            </h2>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              {isSuperAdmin
                ? 'Open the Gmail Control Centre to connect your central TASKPAYCOM Gmail account and any departmental mailboxes (Support, Finance, Admin, HR, Marketing).'
                : 'A Super Admin must assign you access to a departmental or central mailbox before you can view or send organizational emails.'}
            </p>
          </div>
          {isSuperAdmin && onOpenControlCentre && (
            <button
              type="button"
              onClick={onOpenControlCentre}
              className="cta-emerald-glow px-5 py-2.5 text-xs font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] rounded-xl cursor-pointer"
            >
              Open Gmail Control Centre
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Left Rail: Mailbox Selector + Folders + Custom Labels */}
          <div className="xl:col-span-3 space-y-4">
            <div className="glass-panel rounded-2xl p-3.5 space-y-2">
              <p className="px-2 text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                Mailboxes
              </p>
              <button
                type="button"
                onClick={() => {
                  setSelectedMailboxId('all');
                  setSelectedLabelId('');
                  setSelectedFolder('all_inboxes');
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
                  selectedMailboxId === 'all'
                    ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/25'
                    : 'text-[#CBD5E1] hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <span className="truncate">All Authorized Inboxes</span>
                <span className="tabular-nums text-[11px]">{connectedMailboxes.length}/{mailboxes.length}</span>
              </button>

              <div className="space-y-1.5 pt-1">
                {mailboxes.map((mb) => {
                  const isConnected = !!getMailboxSession(mb.id);
                  const active = selectedMailboxId === mb.id;
                  return (
                    <div
                      key={mb.id}
                      className={`rounded-xl p-2.5 border transition-colors ${
                        active
                          ? 'bg-[#38BDF8]/12 border-[#38BDF8]/30'
                          : 'bg-[#080F1B]/50 border-white/[0.06] hover:bg-white/[0.03]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedMailboxId(mb.id);
                          setSelectedLabelId('');
                          if (selectedFolder === 'all_inboxes') setSelectedFolder('inbox');
                        }}
                        className="w-full text-left cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#F8FAFC] truncate">
                            {mb.displayName}
                          </span>
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isConnected ? 'bg-[#00D98B]' : 'bg-amber-400'
                            }`}
                            title={isConnected ? 'Authorized in session' : 'Needs session authorization'}
                          />
                        </div>
                        <p className="text-[11px] text-[#94A3B8] truncate">{mb.email}</p>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <span className="text-[10px] font-medium text-[#38BDF8] uppercase">
                            {mb.accountType === 'central' ? 'Central' : mb.department}
                          </span>
                          {mb.unreadCount > 0 && (
                            <span className="text-[10px] font-bold text-[#00D98B] tabular-nums">
                              {mb.unreadCount} unread
                            </span>
                          )}
                        </div>
                      </button>
                      {!isConnected && (
                        <button
                          type="button"
                          disabled={connectingId === mb.id}
                          onClick={() => void handleConnectMailbox(mb)}
                          className="mt-2 w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] hover:bg-white text-[#050A12] text-[11px] font-semibold cursor-pointer"
                        >
                          <KeyRound className="w-3 h-3" />
                          {connectingId === mb.id ? 'Authorizing...' : 'Authorize Mailbox'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Folders */}
            <div className="glass-panel rounded-2xl p-3 space-y-1">
              <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                Folders
              </p>
              {EMAIL_FOLDERS.map((folder) => {
                const active = !selectedLabelId && selectedFolder === folder.id;
                return (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => {
                      setSelectedLabelId('');
                      setSelectedFolder(folder.id);
                      if (folder.id === 'all_inboxes') setSelectedMailboxId('all');
                    }}
                    className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                      active
                        ? 'bg-[#00D98B]/15 text-[#00D98B]'
                        : 'text-[#CBD5E1]/85 hover:bg-white/[0.04] hover:text-[#F8FAFC]'
                    }`}
                  >
                    <span>{folder.label}</span>
                  </button>
                );
              })}

              {/* Custom Labels (shown when a single mailbox is active & connected) */}
              {selectedMailbox && customLabels.length > 0 && (
                <div className="pt-2 mt-2 border-t border-white/[0.08] space-y-1">
                  <p className="px-2 text-[10px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                    Custom Labels
                  </p>
                  {customLabels.map((lbl) => (
                    <button
                      key={lbl.id}
                      type="button"
                      onClick={() => setSelectedLabelId(lbl.id)}
                      className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs cursor-pointer ${
                        selectedLabelId === lbl.id
                          ? 'bg-[#38BDF8]/15 text-[#38BDF8]'
                          : 'text-[#CBD5E1]/80 hover:bg-white/[0.04]'
                      }`}
                    >
                      <Tag className="w-3 h-3 shrink-0" />
                      <span className="truncate">{lbl.name}</span>
                    </button>
                  ))}
                </div>
              )}

              {selectedMailbox && canDo(selectedMailbox, 'manage_labels') && getMailboxSession(selectedMailbox.id) && (
                <form onSubmit={handleCreateLabel} className="pt-2 mt-2 border-t border-white/[0.08] flex gap-1.5">
                  <input
                    value={newLabelName}
                    onChange={(e) => setNewLabelName(e.target.value)}
                    placeholder="New label..."
                    className="tp-input py-1 px-2 text-xs flex-1 min-w-0"
                  />
                  <button
                    type="submit"
                    disabled={addingLabel}
                    aria-label="Create label"
                    className="glass-btn p-1.5 rounded-lg text-[#00D98B] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </form>
              )}
            </div>
          </div>

          {/* Right Main Area: Search + List + Reader */}
          <div className="xl:col-span-9 space-y-4">
            {/* Search Bar */}
            <form onSubmit={applySearch} className="glass-panel rounded-2xl p-3.5 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="Search conversations..."
                    className="tp-input pl-9 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowAdvSearch((v) => !v)}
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
                {appliedQuery && (
                  <button
                    type="button"
                    onClick={clearSearch}
                    className="text-xs text-[#94A3B8] hover:text-[#F8FAFC] px-2 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              {showAdvSearch && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-white/[0.06]">
                  <input value={filterFrom} onChange={(e) => setFilterFrom(e.target.value)} placeholder="From sender..." className="tp-input py-1.5 text-xs" />
                  <input value={filterTo} onChange={(e) => setFilterTo(e.target.value)} placeholder="To recipient..." className="tp-input py-1.5 text-xs" />
                  <input value={filterSubject} onChange={(e) => setFilterSubject(e.target.value)} placeholder="Subject..." className="tp-input py-1.5 text-xs" />
                  <input type="date" value={filterAfter} onChange={(e) => setFilterAfter(e.target.value)} className="tp-input py-1.5 text-xs" />
                </div>
              )}
            </form>

            {/* Split Message List + Thread Reader */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 glass-panel rounded-2xl overflow-hidden flex flex-col min-h-[460px]">
                <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between text-xs text-[#94A3B8]">
                  <span className="font-semibold text-[#F8FAFC] inline-flex items-center gap-1.5">
                    <Inbox className="w-3.5 h-3.5 text-[#38BDF8]" />
                    {selectedLabelId
                      ? customLabels.find((l) => l.id === selectedLabelId)?.name || 'Label'
                      : EMAIL_FOLDERS.find((f) => f.id === selectedFolder)?.label || 'Messages'}
                    <span className="text-[#94A3B8] font-normal">({messages.length})</span>
                  </span>
                </div>

                {connectedMailboxes.length === 0 ? (
                  <div className="p-8 my-auto text-center space-y-2">
                    <KeyRound className="w-7 h-7 text-amber-400 mx-auto" />
                    <p className="text-sm font-medium text-[#F8FAFC]">Authorize a mailbox to load emails</p>
                    <p className="text-xs text-[#94A3B8]">
                      Each Gmail account requires its own Google authorization for this session. Tokens remain strictly in memory.
                    </p>
                  </div>
                ) : loadingList ? (
                  <div className="p-4 space-y-2.5">
                    {[1, 2, 3, 4].map((i) => (
                      <div key={i} className="h-16 bg-white/[0.04] rounded-xl animate-pulse" />
                    ))}
                  </div>
                ) : messages.length === 0 ? (
                  <div className="p-10 my-auto text-center space-y-2">
                    <Inbox className="w-7 h-7 text-[#64748B] mx-auto" />
                    <p className="text-sm font-medium text-[#CBD5E1]">No messages found</p>
                    <p className="text-xs text-[#94A3B8]">Try another folder, mailbox, or clear search filters.</p>
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06] overflow-y-auto max-h-[600px] flex-1">
                    {messages.map((m) => {
                      const active = selectedMsg?.id === m.id;
                      const assigned = conversations[`${m.mailboxId}_${m.threadId}`];
                      return (
                        <div
                          key={`${m.mailboxId}_${m.id}`}
                          className={`px-4 py-3 transition-colors border-l-2 ${
                            active
                              ? 'bg-[#00D98B]/10 border-[#00D98B]'
                              : 'hover:bg-white/[0.03] border-transparent'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => void openMessage(m)}
                              className="flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5 mb-0.5">
                                {m.unread && <span className="w-2 h-2 rounded-full bg-[#00D98B] shrink-0" />}
                                <span className={`text-xs truncate ${m.unread ? 'font-bold text-[#F8FAFC]' : 'text-[#CBD5E1]'}`}>
                                  {m.from}
                                </span>
                              </div>
                              <p className={`text-xs truncate ${m.unread ? 'font-semibold text-[#00D98B]' : 'text-[#CBD5E1]/90'}`}>
                                {m.subject}
                              </p>
                              <p className="text-[11px] text-[#94A3B8] truncate mt-0.5">{m.snippet}</p>
                              <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[10px] text-[#64748B]">
                                {selectedMailboxId === 'all' && (
                                  <span className="text-[#38BDF8] font-medium">{m.mailboxName}</span>
                                )}
                                <span className="tabular-nums">{m.date}</span>
                                {m.attachments.length > 0 && (
                                  <span className="inline-flex items-center gap-0.5 text-[#CBD5E1]">
                                    <Paperclip className="w-2.5 h-2.5" />
                                    {m.attachments.length}
                                  </span>
                                )}
                                {assigned?.assignedToEmail && (
                                  <span className="text-[#C4B5FD] truncate max-w-[110px]">
                                    → {assigned.assignedToEmail.split('@')[0]}
                                  </span>
                                )}
                              </div>
                            </button>
                            {!m.draftId && (
                              <button
                                type="button"
                                aria-label="Toggle star"
                                onClick={() => void toggleStar(m)}
                                className="p-1 text-[#64748B] hover:text-amber-300 cursor-pointer shrink-0"
                              >
                                <Star className={`w-3.5 h-3.5 ${m.starred ? 'fill-amber-300 text-amber-300' : ''}`} />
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
                          onClick={() => void fetchFolderMessages(true, nextPageToken)}
                          className="glass-btn px-4 py-1.5 text-xs text-[#F8FAFC] rounded-lg cursor-pointer"
                        >
                          Load more messages
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Conversation Thread Reader */}
              <div className="lg:col-span-7 glass-panel rounded-2xl p-5 flex flex-col min-h-[460px]">
                {!selectedMsg ? (
                  <div className="my-auto text-center space-y-2 py-12">
                    <MailOpen className="w-8 h-8 text-[#64748B] mx-auto" />
                    <p className="text-sm font-medium text-[#CBD5E1]">Select a conversation to read</p>
                    <p className="text-xs text-[#94A3B8]">
                      Messages are rendered safely as plain text with downloadable attachments.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4 flex-1 flex flex-col">
                    {/* Reader Toolbar */}
                    <div className="pb-3 border-b border-white/[0.08] space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h2 className="text-base font-semibold text-[#F8FAFC] leading-snug">
                            {selectedMsg.subject}
                          </h2>
                          <p className="text-[11px] text-[#38BDF8] mt-0.5">
                            Mailbox: {selectedMsg.mailboxName} ({selectedMsg.mailboxEmail})
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {selectedMsg.draftId ? (
                            <button
                              type="button"
                              onClick={() => setConfirmAction({ kind: 'delete_draft', msg: selectedMsg })}
                              className="glass-btn px-2.5 py-1.5 text-xs text-rose-300 rounded-lg cursor-pointer"
                            >
                              Delete Draft
                            </button>
                          ) : (
                            <>
                              {canDo(mailboxes.find((x) => x.id === selectedMsg.mailboxId), 'reply') && (
                                <>
                                  <button type="button" onClick={() => openComposer('reply', selectedMsg)} className="glass-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#00D98B] rounded-lg cursor-pointer">
                                    <Reply className="w-3.5 h-3.5" />
                                    Reply
                                  </button>
                                  <button type="button" onClick={() => openComposer('reply_all', selectedMsg)} className="glass-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#CBD5E1] rounded-lg cursor-pointer">
                                    <ReplyAll className="w-3.5 h-3.5" />
                                    All
                                  </button>
                                </>
                              )}
                              {canDo(mailboxes.find((x) => x.id === selectedMsg.mailboxId), 'forward') && (
                                <button type="button" onClick={() => openComposer('forward', selectedMsg)} className="glass-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#CBD5E1] rounded-lg cursor-pointer">
                                  <Forward className="w-3.5 h-3.5" />
                                  Fwd
                                </button>
                              )}
                              <button type="button" onClick={() => void toggleRead(selectedMsg)} className="glass-btn px-2.5 py-1.5 text-xs text-[#CBD5E1] rounded-lg cursor-pointer">
                                {selectedMsg.unread ? 'Mark Read' : 'Unread'}
                              </button>
                              {canDo(mailboxes.find((x) => x.id === selectedMsg.mailboxId), 'archive') && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmAction({
                                      kind: 'archive',
                                      msg: selectedMsg,
                                      unarchive: !selectedMsg.labelIds.includes('INBOX'),
                                    })
                                  }
                                  className="glass-btn p-1.5 text-[#CBD5E1] rounded-lg cursor-pointer"
                                  title={selectedMsg.labelIds.includes('INBOX') ? 'Archive' : 'Restore to Inbox'}
                                >
                                  {selectedMsg.labelIds.includes('INBOX') ? (
                                    <Archive className="w-3.5 h-3.5" />
                                  ) : (
                                    <ArchiveRestore className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}
                              {canDo(mailboxes.find((x) => x.id === selectedMsg.mailboxId), 'trash') && (
                                selectedFolder === 'trash' ? (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmAction({ kind: 'restore', msg: selectedMsg })}
                                    className="glass-btn p-1.5 text-[#00D98B] rounded-lg cursor-pointer"
                                    title="Restore from Trash"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmAction({ kind: 'trash', msg: selectedMsg })}
                                    className="glass-btn p-1.5 text-[#94A3B8] hover:text-rose-400 rounded-lg cursor-pointer"
                                    title="Move to Trash"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      {/* Admin Staff Assignment Bar */}
                      {isAdmin && !selectedMsg.draftId && staffDirectory.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <UserPlus className="w-3.5 h-3.5 text-[#C4B5FD]" />
                          <span className="text-[11px] text-[#94A3B8]">Assign conversation:</span>
                          <select
                            value={activeConvMeta?.assignedToUid || ''}
                            onChange={(e) => void handleAssignConversation(selectedMsg, e.target.value)}
                            className="bg-[#080F1B] text-[#F8FAFC] border border-white/15 rounded-lg px-2 py-1 text-[11px]"
                          >
                            <option value="">Unassigned</option>
                            {staffDirectory.map((s) => (
                              <option key={s.uid} value={s.uid}>
                                {s.displayName} ({s.role})
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>

                    {/* Thread Messages */}
                    <div className="space-y-4 overflow-y-auto max-h-[520px] flex-1 pr-1">
                      {loadingThread ? (
                        <div className="h-32 bg-white/[0.04] rounded-xl animate-pulse" />
                      ) : (
                        threadMessages.map((tm) => (
                          <div key={tm.id} className="rounded-xl bg-[#080F1B]/65 border border-white/[0.07] p-4 space-y-3">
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

      {/* Compose / Reply / Forward Modal */}
      {composeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-[#050A12]/80 backdrop-blur-sm" onClick={() => setComposeOpen(false)} />
          <form
            onSubmit={requestSendConfirm}
            className="relative z-10 w-full max-w-2xl glass-panel rounded-2xl p-6 space-y-4 border border-white/15 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="tp-card-title text-[#F8FAFC] capitalize">
                {composeMode.replace('_', ' ')} Email
              </h2>
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="p-1 text-[#94A3B8] hover:text-[#F8FAFC] rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1">From Mailbox *</label>
                <select
                  required
                  value={composeMailboxId}
                  onChange={(e) => setComposeMailboxId(e.target.value)}
                  className="tp-input text-xs"
                >
                  <option value="">Select authorized mailbox</option>
                  {authorizedSendMailboxes.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName} ({m.email})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Apply Routing Rule / Template</label>
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val.startsWith('tpl:')) {
                      const tpl = templates.find((t) => t.id === val.slice(4));
                      if (tpl) {
                        setComposeSubject(tpl.subject);
                        setComposeBody(tpl.body);
                      }
                    } else if (val.startsWith('rule:')) {
                      const rule = routingRules.find((r) => r.id === val.slice(5));
                      if (rule && authorizedSendMailboxes.some((m) => m.id === rule.targetMailboxId)) {
                        setComposeMailboxId(rule.targetMailboxId);
                      } else if (rule) {
                        onToast('error', `You are not authorized to send from ${rule.targetMailboxEmail}.`);
                      }
                    }
                    e.target.value = '';
                  }}
                  className="tp-input text-xs"
                >
                  <option value="">Optional: choose template or route...</option>
                  {templates.map((t) => (
                    <option key={t.id} value={`tpl:${t.id}`}>
                      Template: {t.name}
                    </option>
                  ))}
                  {routingRules.map((r) => (
                    <option key={r.id} value={`rule:${r.id}`}>
                      Route: {r.name} → {r.targetMailboxEmail}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <input
                  required
                  type="text"
                  value={composeTo}
                  onChange={(e) => setComposeTo(e.target.value)}
                  placeholder="To: recipient@example.com"
                  className="tp-input text-xs flex-1"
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
                  <input value={composeCc} onChange={(e) => setComposeCc(e.target.value)} placeholder="CC emails (comma separated)" className="tp-input text-xs" />
                  <input value={composeBcc} onChange={(e) => setComposeBcc(e.target.value)} placeholder="BCC emails (comma separated)" className="tp-input text-xs" />
                </div>
              )}
              <input
                required
                type="text"
                value={composeSubject}
                onChange={(e) => setComposeSubject(e.target.value)}
                placeholder="Subject"
                className="tp-input text-xs"
              />
              <textarea
                required
                rows={7}
                value={composeBody}
                onChange={(e) => setComposeBody(e.target.value)}
                placeholder="Write your message..."
                className="tp-input text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleFileSelect(e)}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#CBD5E1] rounded-lg cursor-pointer"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  Attach File
                </button>
                <label className="inline-flex items-center gap-1.5 text-xs text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSignature}
                    onChange={(e) => setIncludeSignature(e.target.checked)}
                    className="accent-[#00D98B]"
                  />
                  Include mailbox signature
                </label>
              </div>
            </div>

            {composeAttachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {composeAttachments.map((att, idx) => (
                  <span
                    key={`${att.filename}_${idx}`}
                    className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#080F1B] border border-white/10 text-xs text-[#F8FAFC]"
                  >
                    <FileText className="w-3 h-3 text-[#38BDF8]" />
                    <span className="truncate max-w-[140px]">{att.filename}</span>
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

            <div className="flex flex-wrap justify-between items-center gap-2 pt-2 border-t border-white/[0.08]">
              <button
                type="button"
                disabled={savingDraft}
                onClick={() => void handleSaveDraft()}
                className="glass-btn px-4 py-2 text-xs font-medium text-[#CBD5E1] rounded-xl cursor-pointer"
              >
                {savingDraft ? 'Saving...' : 'Save Draft'}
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
              <div className="space-y-1.5 text-xs text-[#CBD5E1] min-w-0">
                <h3 className="text-base font-semibold text-[#F8FAFC]">
                  {confirmAction.kind === 'send' && 'Confirm sending email'}
                  {confirmAction.kind === 'trash' && 'Confirm moving to Trash'}
                  {confirmAction.kind === 'restore' && 'Confirm restoring message'}
                  {confirmAction.kind === 'archive' && (confirmAction.unarchive ? 'Restore to Inbox?' : 'Archive conversation?')}
                  {confirmAction.kind === 'delete_draft' && 'Delete draft permanently?'}
                </h3>
                {confirmAction.kind === 'send' && (
                  <div className="space-y-1 break-words">
                    <p><span className="text-[#94A3B8]">From:</span> {confirmAction.mailbox.displayName} ({confirmAction.mailbox.email})</p>
                    <p><span className="text-[#94A3B8]">To:</span> {confirmAction.to}</p>
                    {confirmAction.cc && <p><span className="text-[#94A3B8]">Cc:</span> {confirmAction.cc}</p>}
                    <p><span className="text-[#94A3B8]">Subject:</span> {confirmAction.subject}</p>
                    {confirmAction.attachments.length > 0 && (
                      <p><span className="text-[#94A3B8]">Attachments:</span> {confirmAction.attachments.length}</p>
                    )}
                  </div>
                )}
                {confirmAction.kind === 'trash' && (
                  <p>Move &ldquo;{confirmAction.msg.subject}&rdquo; to Gmail Trash?</p>
                )}
                {confirmAction.kind === 'restore' && (
                  <p>Restore &ldquo;{confirmAction.msg.subject}&rdquo; from Trash?</p>
                )}
                {confirmAction.kind === 'archive' && (
                  <p>{confirmAction.unarchive ? 'Move back to Inbox:' : 'Archive:'} &ldquo;{confirmAction.msg.subject}&rdquo;?</p>
                )}
                {confirmAction.kind === 'delete_draft' && (
                  <p>Permanently remove draft &ldquo;{confirmAction.msg.subject}&rdquo;?</p>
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
                  confirmAction.kind === 'trash' || confirmAction.kind === 'delete_draft'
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
