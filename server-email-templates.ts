export type TaskpayEmailEvent =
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

export interface EmailTemplatePayload {
  event: TaskpayEmailEvent;
  recipientName: string;
  recipientEmail: string;
  actionUrl?: string;
  reference?: string;
  amountLabel?: string;
  reason?: string;
  expiryDate?: string;
  note?: string;
  customSubject?: string;
  customHtmlBody?: string;
  customTextBody?: string;
  replyTo?: string;
  fromOverride?: string;
  signatureHtml?: string;
  includeUnsubscribeNote?: boolean;
}

export function escapeEmailHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHref(raw?: string): string {
  if (!raw) return '';
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch {
    return '';
  }
}

const DEFAULT_SIG_HTML =
  '<p style="margin:0;font-size:12px;line-height:1.5;color:#CBD5E1;"><strong style="color:#FFFFFF;">TASKPAY.COM Administration</strong><br/>Manual Payment Verification &amp; Client Management Platform</p>';

const EVENT_COPY: Record<
  TaskpayEmailEvent,
  {
    subject: (p: EmailTemplatePayload) => string;
    heading: string;
    badge: string;
    ctaLabel: string;
    body: (p: EmailTemplatePayload) => string;
  }
> = {
  registration_verification: {
    subject: () => 'Verify Your TASKPAY.COM Account',
    heading: 'Verify your email address',
    badge: 'Account Verification',
    ctaLabel: 'Verify Email Address',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, thank you for registering with TASKPAY.COM. Please confirm your email address to proceed with your client application.`,
  },
  password_reset: {
    subject: () => 'Reset Your TASKPAY.COM Password',
    heading: 'Password reset request',
    badge: 'Account Security',
    ctaLabel: 'Reset Password',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, we received a request to reset your TASKPAY.COM password. If you did not request this, you can safely ignore this email.`,
  },
  security_notification: {
    subject: () => 'TASKPAY.COM Account Security Notification',
    heading: 'Security update on your account',
    badge: 'Security Notice',
    ctaLabel: 'Review Account Security',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, an important security event occurred on your TASKPAY.COM account.${p.note ? ` ${escapeEmailHtml(p.note)}` : ''} If this was not authorized by you, contact administration immediately.`,
  },
  registration_received: {
    subject: (p) => `Registration Received${p.reference ? ` (${p.reference})` : ''} — TASKPAY.COM`,
    heading: 'We received your registration',
    badge: 'Registration',
    ctaLabel: 'Check Registration Status',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, your TASKPAY.COM registration has been recorded${p.reference ? ` (Ref: <strong>${escapeEmailHtml(p.reference)}</strong>)` : ''}. Complete email verification and profile details to submit for administrator review.`,
  },
  application_submitted: {
    subject: (p) => `Application Received${p.reference ? ` (${p.reference})` : ''} — TASKPAY.COM`,
    heading: 'Your client application has been received',
    badge: 'Pending Review',
    ctaLabel: 'View Application Status',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, we received your client registration${p.reference ? ` (Ref: <strong>${escapeEmailHtml(p.reference)}</strong>)` : ''}. An authorized administrator will review your application and update you shortly.`,
  },
  application_approved: {
    subject: () => 'Your TASKPAY.COM Application Has Been Approved',
    heading: 'Application approved',
    badge: 'Approved',
    ctaLabel: 'Go to Your Account',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, your TASKPAY.COM client application has been reviewed and approved by our administration team.${p.note ? ` ${escapeEmailHtml(p.note)}` : ''}`,
  },
  application_rejected: {
    subject: () => 'Update on Your TASKPAY.COM Application',
    heading: 'Application could not be approved',
    badge: 'Action Update',
    ctaLabel: 'Review Application Status',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, your client application was not approved at this time.${p.reason ? ` Reason: <strong>${escapeEmailHtml(p.reason)}</strong>.` : ''} You may contact support for further clarification.`,
  },
  application_correction_requested: {
    subject: () => 'Correction Required on Your TASKPAY.COM Application',
    heading: 'Please update your application details',
    badge: 'Correction Required',
    ctaLabel: 'Update Application',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, our administrator requested updates to your application before approval.${p.reason ? ` Details: <strong>${escapeEmailHtml(p.reason)}</strong>.` : ''}`,
  },
  payment_submitted: {
    subject: (p) => `Manual Payment Submitted${p.reference ? ` (${p.reference})` : ''} — TASKPAY.COM`,
    heading: 'Payment submission received for manual review',
    badge: 'Pending Verification',
    ctaLabel: 'Track Payment Status',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, we received your manual payment submission${p.reference ? ` (Ref: <strong>${escapeEmailHtml(p.reference)}</strong>)` : ''}${p.amountLabel ? ` for <strong>${escapeEmailHtml(p.amountLabel)}</strong>` : ''}. Every payment on TASKPAY.COM is personally verified by an authorized administrator before approval.`,
  },
  payment_under_review: {
    subject: (p) => `Manual Payment Under Review${p.reference ? ` (${p.reference})` : ''} — TASKPAY.COM`,
    heading: 'Your payment is being reviewed',
    badge: 'Under Review',
    ctaLabel: 'View Payment Status',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, an authorized administrator is currently verifying your manual payment${p.reference ? ` (Ref: <strong>${escapeEmailHtml(p.reference)}</strong>)` : ''}. No automatic approval occurs.`,
  },
  payment_approved: {
    subject: (p) => `Manual Payment Approved${p.reference ? ` (${p.reference})` : ''} — TASKPAY.COM`,
    heading: 'Your manual payment has been verified and approved',
    badge: 'Payment Approved',
    ctaLabel: 'Open Payment History',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, an authorized administrator has verified and approved your payment${p.reference ? ` (Ref: <strong>${escapeEmailHtml(p.reference)}</strong>)` : ''}${p.amountLabel ? ` of <strong>${escapeEmailHtml(p.amountLabel)}</strong>` : ''}.${p.note ? ` ${escapeEmailHtml(p.note)}` : ''}`,
  },
  payment_rejected: {
    subject: (p) => `Manual Payment Not Approved${p.reference ? ` (${p.reference})` : ''} — TASKPAY.COM`,
    heading: 'Your payment submission was rejected',
    badge: 'Payment Rejected',
    ctaLabel: 'View Payment Details',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, your manual payment submission${p.reference ? ` (Ref: <strong>${escapeEmailHtml(p.reference)}</strong>)` : ''} could not be verified and has been rejected.${p.reason ? ` Reason: <strong>${escapeEmailHtml(p.reason)}</strong>.` : ''} Please review your receipt and contact support if needed.`,
  },
  correction_requested: {
    subject: (p) => `Correction Required${p.reference ? ` (${p.reference})` : ''} — TASKPAY.COM`,
    heading: 'Additional details or correction required',
    badge: 'Correction Required',
    ctaLabel: 'Update Submission',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, our administrator requested a correction${p.reference ? ` on reference <strong>${escapeEmailHtml(p.reference)}</strong>` : ''}.${p.reason ? ` Details: <strong>${escapeEmailHtml(p.reason)}</strong>.` : ''} Please resubmit using your existing record so we can complete review promptly.`,
  },
  account_activated: {
    subject: () => 'Your TASKPAY.COM Client Workplace Is Now Active',
    heading: 'Your account is now active',
    badge: 'Account Active',
    ctaLabel: 'Enter Client Workplace',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, all required verification, approval, and activation conditions are complete. Your TASKPAY.COM client workplace is now unlocked.${p.expiryDate ? ` Current validity ends on <strong>${escapeEmailHtml(p.expiryDate)}</strong>.` : ''}`,
  },
  welcome: {
    subject: () => 'Welcome to TASKPAY.COM',
    heading: 'Welcome to TASKPAY.COM',
    badge: 'Client Workplace',
    ctaLabel: 'Open Client Workplace',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, we are pleased to welcome you to TASKPAY.COM. You can track your application, manual payment verifications, and notifications inside your account portal.`,
  },
  renewal_reminder: {
    subject: (p) => `Account Renewal Reminder${p.expiryDate ? ` — Due ${p.expiryDate}` : ''} — TASKPAY.COM`,
    heading: 'Your account renewal is approaching',
    badge: 'Renewal Reminder',
    ctaLabel: 'Submit Renewal Payment',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, your TASKPAY.COM account access is scheduled to expire${p.expiryDate ? ` on <strong>${escapeEmailHtml(p.expiryDate)}</strong>` : ' soon'}.${p.amountLabel ? ` Renewal fee: <strong>${escapeEmailHtml(p.amountLabel)}</strong>.` : ''} Submit your manual renewal payment and transaction evidence for administrator verification before expiry.`,
  },
  account_expired: {
    subject: () => 'Your TASKPAY.COM Account Validity Has Expired',
    heading: 'Account validity expired',
    badge: 'Expired',
    ctaLabel: 'Submit Renewal Payment',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, your current account validity period has expired${p.expiryDate ? ` (${escapeEmailHtml(p.expiryDate)})` : ''}. Please submit a manual renewal payment with your confirmation code for administrator verification.`,
  },
  account_suspended: {
    subject: () => 'TASKPAY.COM Account Access Suspended',
    heading: 'Your account has been suspended',
    badge: 'Suspended',
    ctaLabel: 'View Account Status',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, your TASKPAY.COM account access has been temporarily suspended by an administrator.${p.reason ? ` Reason: <strong>${escapeEmailHtml(p.reason)}</strong>.` : ''} Contact support for next steps.`,
  },
  account_restored: {
    subject: () => 'TASKPAY.COM Account Access Restored',
    heading: 'Your account access has been restored',
    badge: 'Restored',
    ctaLabel: 'Sign In to TASKPAY.COM',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, your TASKPAY.COM account access has been restored by an administrator.${p.note ? ` ${escapeEmailHtml(p.note)}` : ''}`,
  },
  admin_announcement: {
    subject: (p) => p.customSubject || 'Announcement from TASKPAY.COM',
    heading: 'Important announcement',
    badge: 'Announcement',
    ctaLabel: 'Open TASKPAY.COM',
    body: (p) => p.customHtmlBody || escapeEmailHtml(p.note || 'Please log in to view this announcement.'),
  },
  support_reply: {
    subject: (p) => `Support Reply${p.reference ? ` (${p.reference})` : ''} — TASKPAY.COM`,
    heading: 'New reply from support',
    badge: 'Support',
    ctaLabel: 'View Support Ticket',
    body: (p) =>
      `Hello ${escapeEmailHtml(p.recipientName || 'Client')}, our support team replied to your request${p.reference ? ` (${escapeEmailHtml(p.reference)})` : ''}.${p.note ? `<br/><br/>${escapeEmailHtml(p.note)}` : ''}`,
  },
  service_update: {
    subject: (p) => p.customSubject || 'Important Service Update — TASKPAY.COM',
    heading: 'Service update',
    badge: 'Service Update',
    ctaLabel: 'Open Portal',
    body: (p) => p.customHtmlBody || escapeEmailHtml(p.note || 'Please review the latest service update inside your portal.'),
  },
  policy_update: {
    subject: (p) => p.customSubject || 'TASKPAY.COM Policy Update',
    heading: 'Updated platform policies',
    badge: 'Policy Update',
    ctaLabel: 'Review Policies',
    body: (p) => p.customHtmlBody || escapeEmailHtml(p.note || 'We have updated our platform policies. Please review them inside your account.'),
  },
};

export function renderTaskpayEmail(payload: EmailTemplatePayload): {
  subject: string;
  html: string;
  text: string;
} {
  const spec = EVENT_COPY[payload.event] || EVENT_COPY.admin_announcement;
  const subject = (payload.customSubject || spec.subject(payload)).slice(0, 200);
  const bodyHtml = payload.customHtmlBody ? payload.customHtmlBody : spec.body(payload);
  const url = safeHref(payload.actionUrl);
  const sigHtml = payload.signatureHtml || DEFAULT_SIG_HTML;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeEmailHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#0f172a;font-family:Inter,Arial,Helvetica,sans-serif;color:#F8FAFC;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#0f172a;padding:30px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#1e3a5f;border:1px solid rgba(96,165,250,0.3);border-radius:16px;overflow:hidden;">
          <tr>
            <td style="padding:22px 26px;background-color:#132640;border-bottom:1px solid rgba(96,165,250,0.2);">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="font-size:18px;font-weight:800;letter-spacing:0.06em;color:#FFFFFF;">
                    TASKPAY<span style="color:#00D98B;">.COM</span>
                  </td>
                  <td align="right" style="font-size:11px;font-weight:700;color:#60A5FA;text-transform:uppercase;letter-spacing:0.08em;">
                    ${escapeEmailHtml(spec.badge)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 26px;">
              <h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;color:#FFFFFF;">${escapeEmailHtml(spec.heading)}</h1>
              <div style="margin:0 0 20px;font-size:14px;line-height:1.65;color:#E2E8F0;">${bodyHtml}</div>
              ${
                payload.reference || payload.amountLabel
                  ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 22px;background-color:#132640;border:1px solid rgba(96,165,250,0.22);border-radius:12px;">
                      <tr>
                        <td style="padding:14px 16px;font-size:12px;color:#CBD5E1;">
                          ${payload.reference ? `<div style="margin-bottom:4px;">Reference: <strong style="color:#FFFFFF;">${escapeEmailHtml(payload.reference)}</strong></div>` : ''}
                          ${payload.amountLabel ? `<div>Amount: <strong style="color:#00D98B;">${escapeEmailHtml(payload.amountLabel)}</strong></div>` : ''}
                        </td>
                      </tr>
                    </table>`
                  : ''
              }
              ${
                url
                  ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 22px;">
                      <tr>
                        <td style="border-radius:10px;background-color:#00D98B;">
                          <a href="${escapeEmailHtml(url)}" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:700;color:#050A12;text-decoration:none;">
                            ${escapeEmailHtml(spec.ctaLabel)}
                          </a>
                        </td>
                      </tr>
                    </table>`
                  : ''
              }
              <div style="padding-top:16px;border-top:1px solid rgba(96,165,250,0.2);">
                ${sigHtml}
              </div>
              <p style="margin:14px 0 0;font-size:11px;line-height:1.5;color:#94A3B8;">
                Do not share your password or verification codes with anyone.${
                  payload.includeUnsubscribeNote
                    ? ' To opt out of non-essential announcements, contact support or update notification preferences in your portal.'
                    : ''
                }
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 26px;background-color:#132640;border-top:1px solid rgba(255,255,255,0.08);font-size:11px;color:#94A3B8;">
              &copy; ${new Date().getUTCFullYear()} TASKPAY.COM &middot; Manual Payment Verification &amp; Client Management Platform
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text =
    payload.customTextBody ||
    `${spec.heading}\n\n${bodyHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}${
      url ? `\n\n${spec.ctaLabel}: ${url}` : ''
    }\n\n— TASKPAY.COM Administration`;
  return { subject, html, text };
}

export async function dispatchTaskpayEmail(
  payload: EmailTemplatePayload,
): Promise<{
  attempted: boolean;
  sent: boolean;
  provider: 'resend' | 'none';
  status: 'sent' | 'failed' | 'provider_not_configured';
  providerMessageId?: string;
  deliveryNote: string;
  error?: string;
  subject: string;
}> {
  const rendered = renderTaskpayEmail(payload);
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const envFrom = (process.env.EMAIL_FROM || '').trim();
  const fromAddress = (payload.fromOverride || envFrom).trim();

  if (!resendKey) {
    return {
      attempted: false,
      sent: false,
      provider: 'none',
      status: 'provider_not_configured',
      deliveryNote: 'Not sent: no server transactional email API key (RESEND_API_KEY) is configured.',
      error: 'RESEND_API_KEY is not configured on the server.',
      subject: rendered.subject,
    };
  }

  if (!fromAddress) {
    return {
      attempted: false,
      sent: false,
      provider: 'resend',
      status: 'provider_not_configured',
      deliveryNote: 'Not sent: EMAIL_FROM verified sender address is not configured on the server.',
      error: 'EMAIL_FROM is not configured. Configure a verified sender address (do not fabricate an unverified domain mailbox).',
      subject: rendered.subject,
    };
  }

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [payload.recipientEmail],
        ...(payload.replyTo ? { reply_to: payload.replyTo } : {}),
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      }),
    });
    const text = await resp.text().catch(() => '');
    if (!resp.ok) {
      return {
        attempted: true,
        sent: false,
        provider: 'resend',
        status: 'failed',
        deliveryNote: 'Provider rejected the message.',
        error: text.slice(0, 260) || `HTTP ${resp.status}`,
        subject: rendered.subject,
      };
    }
    let providerMessageId = '';
    try {
      const json = JSON.parse(text) as { id?: string };
      providerMessageId = String(json.id || '');
    } catch {
      // ignore non-json success body
    }
    return {
      attempted: true,
      sent: true,
      provider: 'resend',
      status: 'sent',
      providerMessageId,
      deliveryNote:
        'Accepted by transactional email provider API. API acceptance does not independently confirm inbox placement.',
      subject: rendered.subject,
    };
  } catch (err) {
    return {
      attempted: true,
      sent: false,
      provider: 'resend',
      status: 'failed',
      deliveryNote: 'Network error communicating with transactional email provider.',
      error: (err instanceof Error ? err.message : 'Network error sending email').slice(0, 260),
      subject: rendered.subject,
    };
  }
}
