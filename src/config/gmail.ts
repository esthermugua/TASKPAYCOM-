export const MAILBOX_DEPARTMENTS = [
  'Administration',
  'Customer Support',
  'Finance',
  'Client Relations',
  'Technical Support',
  'Human Resources',
  'Marketing',
  'Other',
] as const;

export type MailboxDepartment = (typeof MAILBOX_DEPARTMENTS)[number];

export interface MailboxPermissionDef {
  id:
    | 'view_inbox'
    | 'read_messages'
    | 'compose'
    | 'send'
    | 'reply'
    | 'forward'
    | 'manage_drafts'
    | 'manage_labels'
    | 'archive'
    | 'trash'
    | 'view_sent'
    | 'manage_assigned';
  label: string;
  description: string;
}

export const MAILBOX_PERMISSIONS: MailboxPermissionDef[] = [
  { id: 'view_inbox', label: 'View Inbox', description: 'See inbox lists and unread counts' },
  { id: 'read_messages', label: 'Read Messages', description: 'Open full message contents and attachments' },
  { id: 'compose', label: 'Compose', description: 'Draft new outbound messages' },
  { id: 'send', label: 'Send Emails', description: 'Send emails directly from this mailbox' },
  { id: 'reply', label: 'Reply / Reply All', description: 'Reply inside existing threads' },
  { id: 'forward', label: 'Forward', description: 'Forward messages to another recipient' },
  { id: 'manage_drafts', label: 'Manage Drafts', description: 'Save, edit, and delete drafts' },
  { id: 'manage_labels', label: 'Manage Labels', description: 'Add, remove, or create Gmail labels' },
  { id: 'archive', label: 'Archive / Restore', description: 'Archive threads or restore to inbox' },
  { id: 'trash', label: 'Move to Trash', description: 'Move messages to Trash and restore from Trash' },
  { id: 'view_sent', label: 'View Sent', description: 'Browse sent mail folder' },
  { id: 'manage_assigned', label: 'Assigned Threads', description: 'Update status on assigned conversations' },
];

export type MailboxPermission = MailboxPermissionDef['id'];

export const ALL_MAILBOX_PERMISSIONS: MailboxPermission[] = MAILBOX_PERMISSIONS.map((p) => p.id);

export const DEFAULT_ADMIN_MAILBOX_PERMISSIONS: MailboxPermission[] = [
  'view_inbox',
  'read_messages',
  'compose',
  'send',
  'reply',
  'forward',
  'manage_drafts',
  'manage_labels',
  'archive',
  'trash',
  'view_sent',
  'manage_assigned',
];

export const DEFAULT_STAFF_MAILBOX_PERMISSIONS: MailboxPermission[] = [
  'view_inbox',
  'read_messages',
  'compose',
  'reply',
  'manage_drafts',
  'view_sent',
  'manage_assigned',
];

export type EmailFolderId =
  | 'all_inboxes'
  | 'inbox'
  | 'sent'
  | 'drafts'
  | 'starred'
  | 'important'
  | 'archived'
  | 'trash'
  | 'spam'
  | 'all_mail';

export const EMAIL_FOLDERS: { id: EmailFolderId; label: string; query: string }[] = [
  { id: 'all_inboxes', label: 'All Inboxes', query: 'in:inbox' },
  { id: 'inbox', label: 'Inbox', query: 'in:inbox' },
  { id: 'sent', label: 'Sent', query: 'in:sent' },
  { id: 'drafts', label: 'Drafts', query: 'in:drafts' },
  { id: 'starred', label: 'Starred', query: 'is:starred' },
  { id: 'important', label: 'Important', query: 'is:important' },
  { id: 'archived', label: 'Archived', query: '-in:inbox -in:sent -in:drafts -in:spam -in:trash' },
  { id: 'trash', label: 'Trash', query: 'in:trash' },
  { id: 'spam', label: 'Spam', query: 'in:spam' },
  { id: 'all_mail', label: 'All Mail', query: 'in:anywhere -in:spam -in:trash' },
];

export const ROUTING_CATEGORIES = [
  'General Inquiry',
  'Customer Support',
  'Finance & Payouts',
  'Administration',
  'Client Relations',
  'Technical Support',
  'Human Resources',
  'Marketing',
] as const;

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB per attachment for safe API payload sizing

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
