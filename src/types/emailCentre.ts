export const PRIMARY_GMAIL_ACCOUNT = 'sswastasksorg@gmail.com';

export type EmailCentrePermission =
  | 'view_mailbox'
  | 'read_messages'
  | 'compose_messages'
  | 'send_messages'
  | 'manage_drafts'
  | 'manage_templates'
  | 'manage_automation'
  | 'manage_contacts'
  | 'view_delivery_reports'
  | 'manage_gmail_connection';

export const EMAIL_CENTRE_PERMISSIONS: { id: EmailCentrePermission; label: string; description: string }[] = [
  { id: 'view_mailbox', label: 'View Mailbox', description: 'Browse mailbox folders and message metadata.' },
  { id: 'read_messages', label: 'Read Messages', description: 'Open message bodies, threads, and attachments.' },
  { id: 'compose_messages', label: 'Compose Messages', description: 'Open the composer and prepare drafts.' },
  { id: 'send_messages', label: 'Send Messages', description: 'Send emails, replies, and forwards from the connected account.' },
  { id: 'manage_drafts', label: 'Manage Drafts', description: 'Create, edit, save, and delete drafts.' },
  { id: 'manage_templates', label: 'Manage Templates', description: 'Create, edit, duplicate, and activate email templates.' },
  { id: 'manage_automation', label: 'Manage Automation', description: 'Configure automated event trigger rules and quotas.' },
  { id: 'manage_contacts', label: 'Manage Contacts', description: 'View contacts and manage custom contact groups.' },
  { id: 'view_delivery_reports', label: 'View Delivery Reports', description: 'Inspect delivery logs, failures, and retry status.' },
  { id: 'manage_gmail_connection', label: 'Manage Gmail Connection', description: 'Connect, reconnect, or disconnect the Gmail account.' },
];

export const EMAIL_TEMPLATE_VARIABLES = [
  'client_name',
  'client_email',
  'account_id',
  'payment_reference',
  'payment_amount',
  'payment_status',
  'activation_date',
  'expiry_date',
  'support_contact',
  'reason',
  'action_url',
] as const;

export type EmailTemplateVariable = (typeof EMAIL_TEMPLATE_VARIABLES)[number];

export type AutomationEventCategory =
  | 'authentication'
  | 'registration'
  | 'payments'
  | 'account'
  | 'communications';

export type AutomationEventId =
  | 'registration_verification'
  | 'password_reset'
  | 'security_notification'
  | 'registration_received'
  | 'application_submitted'
  | 'application_approved'
  | 'application_rejected'
  | 'application_correction_requested'
  | 'payment_submitted'
  | 'payment_under_review'
  | 'payment_approved'
  | 'payment_rejected'
  | 'correction_requested'
  | 'account_activated'
  | 'welcome'
  | 'renewal_reminder'
  | 'account_expired'
  | 'account_suspended'
  | 'account_restored'
  | 'admin_announcement'
  | 'support_reply'
  | 'service_update'
  | 'policy_update';

export interface EmailTemplateRecord {
  id: string;
  name: string;
  eventId: AutomationEventId | 'custom';
  category: AutomationEventCategory;
  subject: string;
  htmlBody: string;
  textBody: string;
  active: boolean;
  isDefault: boolean;
  variablesUsed: string[];
  updatedByEmail: string;
  updatedAtIso: string;
  createdAtIso: string;
}

export interface EmailAutomationRule {
  id: AutomationEventId;
  name: string;
  category: AutomationEventCategory;
  description: string;
  enabled: boolean;
  templateId: string;
  recipientRule: 'client_owner' | 'admins_only' | 'client_and_admin';
  scheduleMode: 'immediate' | 'scheduled_before_expiry' | 'manual_only';
  retryMaxAttempts: number;
  dailySendLimit: number;
  notifyAdminsOnFailure: boolean;
  requiresManualApprovalGuard: boolean;
  lastTriggeredIso: string;
  updatedByEmail: string;
  updatedAtIso: string;
}

export interface EmailDeliveryLogRecord {
  id: string;
  event: string;
  source: 'automated' | 'campaign' | 'mailbox' | 'manual_retry';
  recipientEmail: string;
  recipientName?: string;
  subject: string;
  status: 'accepted_by_provider' | 'sent' | 'failed' | 'pending' | 'provider_not_configured' | 'blocked_guard';
  provider: 'resend' | 'gmail_api' | 'none';
  providerMessageId?: string;
  deliveryNote?: string;
  error?: string;
  reference: string;
  idempotencyKey?: string;
  retryCount: number;
  maxRetries?: number;
  templateId?: string;
  actorEmail?: string;
  createdAtIso: string;
  lastRetriedAtIso?: string;
}

export interface EmailContactGroup {
  id: string;
  name: string;
  description: string;
  memberEmails: string[];
  createdByEmail: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface EmailCampaignRecord {
  id: string;
  title: string;
  subject: string;
  bodyHtml: string;
  targetGroup: 'all_active_clients' | 'pending_clients' | 'admins' | 'custom_group';
  customGroupId?: string;
  recipientCount: number;
  acceptedCount: number;
  failedCount: number;
  skippedCount: number;
  includeUnsubscribeNotice: boolean;
  status: 'draft' | 'sending' | 'completed' | 'partial' | 'failed' | 'blocked_no_provider';
  createdByEmail: string;
  createdAtIso: string;
  completedAtIso?: string;
}

export interface EmailSenderSettings {
  id: 'senderSettings';
  displayName: string;
  defaultSenderEmail: string;
  replyToAddress: string;
  signatureHtml: string;
  signatureText: string;
  supportContact: string;
  primaryGmailAccount: string;
  dailyQuotaCap: number;
  updatedByEmail: string;
  updatedAtIso: string;
}

export const DEFAULT_SENDER_SETTINGS: EmailSenderSettings = {
  id: 'senderSettings',
  displayName: 'TASKPAY.COM Support',
  defaultSenderEmail: '',
  replyToAddress: PRIMARY_GMAIL_ACCOUNT,
  signatureHtml:
    '<p style="margin:0;font-size:13px;color:#94A3B8;"><strong style="color:#F8FAFC;">TASKPAY.COM Administration</strong><br/>Manual Payment Verification &amp; Client Management</p>',
  signatureText: '— TASKPAY.COM Administration\nManual Payment Verification & Client Management',
  supportContact: PRIMARY_GMAIL_ACCOUNT,
  primaryGmailAccount: PRIMARY_GMAIL_ACCOUNT,
  dailyQuotaCap: 250,
  updatedByEmail: '',
  updatedAtIso: '',
};

/**
 * Gmail API allowed label color palette (subset of Google's official palette).
 */
export const GMAIL_LABEL_COLORS: { name: string; backgroundColor: string; textColor: string }[] = [
  { name: 'Slate', backgroundColor: '#434343', textColor: '#ffffff' },
  { name: 'Blue', backgroundColor: '#4a86e8', textColor: '#ffffff' },
  { name: 'Cyan', backgroundColor: '#6d9eeb', textColor: '#0f172a' },
  { name: 'Emerald', backgroundColor: '#16a766', textColor: '#ffffff' },
  { name: 'Teal', backgroundColor: '#43d692', textColor: '#0f172a' },
  { name: 'Amber', backgroundColor: '#f6c5be', textColor: '#7c2d12' },
  { name: 'Gold', backgroundColor: '#ffad47', textColor: '#1e293b' },
  { name: 'Red', backgroundColor: '#fb4c2f', textColor: '#ffffff' },
  { name: 'Purple', backgroundColor: '#a479e2', textColor: '#ffffff' },
  { name: 'Pink', backgroundColor: '#f691b3', textColor: '#1e293b' },
];

export const DEFAULT_AUTOMATION_RULES: EmailAutomationRule[] = [
  {
    id: 'registration_verification',
    name: 'Account Email Verification',
    category: 'authentication',
    description: 'Sends account verification instructions when a new client registers (Firebase Auth handles verification links).',
    enabled: true,
    templateId: 'default_registration_verification',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 200,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: false,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'password_reset',
    name: 'Password Reset Notice',
    category: 'authentication',
    description: 'Confirms password reset requests initiated via Firebase Authentication.',
    enabled: true,
    templateId: 'default_password_reset',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 150,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: false,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'security_notification',
    name: 'Security Notification',
    category: 'authentication',
    description: 'Alerts users about important account security or permission updates.',
    enabled: true,
    templateId: 'default_security_notification',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 150,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: false,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'registration_received',
    name: 'Registration Received',
    category: 'registration',
    description: 'Acknowledges receipt of a client registration record.',
    enabled: true,
    templateId: 'default_registration_received',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 200,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: false,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'application_submitted',
    name: 'Application Submitted',
    category: 'registration',
    description: 'Confirms client application submission awaiting admin review.',
    enabled: true,
    templateId: 'default_application_submitted',
    recipientRule: 'client_and_admin',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 200,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: false,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'application_approved',
    name: 'Application Approved',
    category: 'registration',
    description: 'Triggered strictly after an authorized admin approves the application.',
    enabled: true,
    templateId: 'default_application_approved',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 200,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: true,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'application_rejected',
    name: 'Application Rejected',
    category: 'registration',
    description: 'Triggered after an admin rejects an application with a recorded reason.',
    enabled: true,
    templateId: 'default_application_rejected',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 200,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: true,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'application_correction_requested',
    name: 'Application Correction Requested',
    category: 'registration',
    description: 'Notifies a client when registration details need correction before approval.',
    enabled: true,
    templateId: 'default_application_correction_requested',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 200,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: true,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'payment_submitted',
    name: 'Manual Payment Submitted',
    category: 'payments',
    description: 'Confirms receipt of manual payment code/proof for admin verification.',
    enabled: true,
    templateId: 'default_payment_submitted',
    recipientRule: 'client_and_admin',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 300,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: false,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'payment_under_review',
    name: 'Payment Under Review',
    category: 'payments',
    description: 'Informs the client that an administrator is reviewing their payment submission.',
    enabled: true,
    templateId: 'default_payment_under_review',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 300,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: true,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'payment_approved',
    name: 'Manual Payment Approved',
    category: 'payments',
    description: 'ONLY triggered after manual administrator payment approval. Never auto-approved.',
    enabled: true,
    templateId: 'default_payment_approved',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 300,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: true,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'payment_rejected',
    name: 'Manual Payment Rejected',
    category: 'payments',
    description: 'Triggered after an admin rejects a payment with a recorded reason.',
    enabled: true,
    templateId: 'default_payment_rejected',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 300,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: true,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'correction_requested',
    name: 'Payment Correction Requested',
    category: 'payments',
    description: 'Requests corrected proof or code on an existing payment submission.',
    enabled: true,
    templateId: 'default_correction_requested',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 300,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: true,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'account_activated',
    name: 'Account Activated',
    category: 'account',
    description: 'Sent only once all required verification, approval, and payment conditions pass.',
    enabled: true,
    templateId: 'default_account_activated',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 200,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: true,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'welcome',
    name: 'Welcome Message',
    category: 'account',
    description: 'Welcomes verified clients into the TASKPAY.COM client workplace.',
    enabled: true,
    templateId: 'default_welcome',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 2,
    dailySendLimit: 200,
    notifyAdminsOnFailure: false,
    requiresManualApprovalGuard: false,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'renewal_reminder',
    name: 'Account Renewal Reminder',
    category: 'account',
    description: 'Reminds clients before validity expires so they can submit a manual renewal.',
    enabled: true,
    templateId: 'default_renewal_reminder',
    recipientRule: 'client_owner',
    scheduleMode: 'scheduled_before_expiry',
    retryMaxAttempts: 2,
    dailySendLimit: 250,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: false,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'account_expired',
    name: 'Account Expiry Warning',
    category: 'account',
    description: 'Alerts clients whose validity window has expired.',
    enabled: true,
    templateId: 'default_account_expired',
    recipientRule: 'client_owner',
    scheduleMode: 'scheduled_before_expiry',
    retryMaxAttempts: 2,
    dailySendLimit: 250,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: false,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'account_suspended',
    name: 'Account Suspended',
    category: 'account',
    description: 'Notifies a client when an administrator suspends account access.',
    enabled: true,
    templateId: 'default_account_suspended',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 100,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: true,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'account_restored',
    name: 'Account Restored',
    category: 'account',
    description: 'Notifies a client when an administrator restores account access.',
    enabled: true,
    templateId: 'default_account_restored',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 3,
    dailySendLimit: 100,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: true,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'admin_announcement',
    name: 'Administrator Announcement',
    category: 'communications',
    description: 'Manual admin-triggered announcement sent via individual delivery.',
    enabled: true,
    templateId: 'default_admin_announcement',
    recipientRule: 'client_owner',
    scheduleMode: 'manual_only',
    retryMaxAttempts: 2,
    dailySendLimit: 200,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: false,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'support_reply',
    name: 'Client Support Reply',
    category: 'communications',
    description: 'Notifies a client when support posts an official reply.',
    enabled: true,
    templateId: 'default_support_reply',
    recipientRule: 'client_owner',
    scheduleMode: 'immediate',
    retryMaxAttempts: 2,
    dailySendLimit: 250,
    notifyAdminsOnFailure: false,
    requiresManualApprovalGuard: false,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'service_update',
    name: 'Important Service Update',
    category: 'communications',
    description: 'Broadcasts critical platform or maintenance notices.',
    enabled: true,
    templateId: 'default_service_update',
    recipientRule: 'client_owner',
    scheduleMode: 'manual_only',
    retryMaxAttempts: 2,
    dailySendLimit: 200,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: false,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
  {
    id: 'policy_update',
    name: 'Policy Update Notice',
    category: 'communications',
    description: 'Informs clients about Terms, Privacy, or compliance updates.',
    enabled: true,
    templateId: 'default_policy_update',
    recipientRule: 'client_owner',
    scheduleMode: 'manual_only',
    retryMaxAttempts: 2,
    dailySendLimit: 200,
    notifyAdminsOnFailure: true,
    requiresManualApprovalGuard: false,
    lastTriggeredIso: '',
    updatedByEmail: '',
    updatedAtIso: '',
  },
];

export const DEFAULT_BRANDED_EMAIL_WRAPPER = (params: {
  badge: string;
  heading: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  signatureHtml?: string;
}): string => {
  const safeUrl = (() => {
    if (!params.ctaUrl) return '';
    try {
      const u = new URL(params.ctaUrl);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
    } catch {
      return '';
    }
  })();

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background-color:#0f172a;font-family:Inter,Arial,Helvetica,sans-serif;color:#F8FAFC;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#0f172a;padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#1e3a5f;border:1px solid rgba(96,165,250,0.3);border-radius:16px;overflow:hidden;">
          <tr>
            <td style="padding:20px 26px;background-color:#132640;border-bottom:1px solid rgba(96,165,250,0.2);">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="font-size:18px;font-weight:800;letter-spacing:0.06em;color:#FFFFFF;">
                    TASKPAY<span style="color:#00D98B;">.COM</span>
                  </td>
                  <td align="right" style="font-size:11px;font-weight:700;color:#60A5FA;text-transform:uppercase;letter-spacing:0.08em;">
                    ${params.badge}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 26px;">
              <h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;color:#FFFFFF;">${params.heading}</h1>
              <div style="margin:0 0 20px;font-size:14px;line-height:1.65;color:#E2E8F0;">${params.bodyHtml}</div>
              ${
                safeUrl && params.ctaLabel
                  ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 22px;">
                      <tr>
                        <td style="border-radius:10px;background-color:#00D98B;">
                          <a href="${safeUrl}" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:700;color:#050A12;text-decoration:none;">
                            ${params.ctaLabel}
                          </a>
                        </td>
                      </tr>
                    </table>`
                  : ''
              }
              <div style="padding-top:16px;border-top:1px solid rgba(96,165,250,0.2);">
                ${params.signatureHtml || DEFAULT_SENDER_SETTINGS.signatureHtml}
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 26px;background-color:#132640;border-top:1px solid rgba(255,255,255,0.08);font-size:11px;color:#94A3B8;">
              &copy; ${new Date().getUTCFullYear()} TASKPAY.COM &middot; Official Client Notification
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
};

export function extractTemplateVariables(input: string): string[] {
  const matches = input.match(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g) || [];
  const names = matches.map((m) => m.replace(/\{\{|\}\}/g, '').trim());
  return Array.from(new Set(names));
}

export function validateTemplateVariables(subject: string, body: string): {
  valid: boolean;
  used: string[];
  unknown: string[];
} {
  const used = Array.from(new Set([...extractTemplateVariables(subject), ...extractTemplateVariables(body)]));
  const allowed = new Set<string>(EMAIL_TEMPLATE_VARIABLES);
  const unknown = used.filter((v) => !allowed.has(v));
  return { valid: unknown.length === 0, used, unknown };
}

export function interpolateTemplate(
  template: string,
  values: Record<string, string | undefined>,
  escapeValues = false,
): string {
  const esc = (s: string) =>
    escapeValues
      ? s
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;')
      : s;
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const val = values[key];
    return val !== undefined ? esc(String(val)) : '';
  });
}
