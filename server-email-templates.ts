export type TaskpayEmailEvent =
  | 'registration_verification'
  | 'welcome'
  | 'application_submitted'
  | 'application_approved'
  | 'application_rejected'
  | 'payment_submitted'
  | 'payment_approved'
  | 'payment_rejected'
  | 'correction_requested'
  | 'account_activated'
  | 'renewal_reminder'
  | 'account_expired'
  | 'password_reset';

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
}

function escapeHtml(value: string): string {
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
      `Hello ${escapeHtml(p.recipientName || 'Client')}, thank you for registering with TASKPAY.COM. Please confirm your email address to proceed with your client application.`,
  },
  welcome: {
    subject: () => 'Welcome to TASKPAY.COM',
    heading: 'Welcome to TASKPAY.COM',
    badge: 'Client Workplace',
    ctaLabel: 'Open Client Workplace',
    body: (p) =>
      `Hello ${escapeHtml(p.recipientName || 'Client')}, we are pleased to welcome you to TASKPAY.COM. You can track your application, manual payment verifications, and notifications inside your account portal.`,
  },
  application_submitted: {
    subject: (p) => `Application Received${p.reference ? ` (${p.reference})` : ''} — TASKPAY.COM`,
    heading: 'Your client application has been received',
    badge: 'Pending Review',
    ctaLabel: 'View Application Status',
    body: (p) =>
      `Hello ${escapeHtml(p.recipientName || 'Client')}, we received your client registration${p.reference ? ` (Ref: <strong>${escapeHtml(p.reference)}</strong>)` : ''}. An authorized administrator will review your application and update you shortly.`,
  },
  application_approved: {
    subject: () => 'Your TASKPAY.COM Application Has Been Approved',
    heading: 'Application approved',
    badge: 'Approved',
    ctaLabel: 'Go to Your Account',
    body: (p) =>
      `Hello ${escapeHtml(p.recipientName || 'Client')}, your TASKPAY.COM client application has been reviewed and approved by our administration team.${p.note ? ` ${escapeHtml(p.note)}` : ''}`,
  },
  application_rejected: {
    subject: () => 'Update on Your TASKPAY.COM Application',
    heading: 'Application could not be approved',
    badge: 'Action Update',
    ctaLabel: 'Review Application Status',
    body: (p) =>
      `Hello ${escapeHtml(p.recipientName || 'Client')}, your client application was not approved at this time.${p.reason ? ` Reason: <strong>${escapeHtml(p.reason)}</strong>.` : ''} You may contact support for further clarification.`,
  },
  payment_submitted: {
    subject: (p) => `Manual Payment Submitted${p.reference ? ` (${p.reference})` : ''} — TASKPAY.COM`,
    heading: 'Payment submission received for manual review',
    badge: 'Pending Verification',
    ctaLabel: 'Track Payment Status',
    body: (p) =>
      `Hello ${escapeHtml(p.recipientName || 'Client')}, we received your manual payment submission${p.reference ? ` (Ref: <strong>${escapeHtml(p.reference)}</strong>)` : ''}${p.amountLabel ? ` for <strong>${escapeHtml(p.amountLabel)}</strong>` : ''}. Every payment on TASKPAY.COM is personally verified by an authorized administrator before approval.`,
  },
  payment_approved: {
    subject: (p) => `Manual Payment Approved${p.reference ? ` (${p.reference})` : ''} — TASKPAY.COM`,
    heading: 'Your manual payment has been verified and approved',
    badge: 'Payment Approved',
    ctaLabel: 'Open Payment History',
    body: (p) =>
      `Hello ${escapeHtml(p.recipientName || 'Client')}, an authorized administrator has verified and approved your payment${p.reference ? ` (Ref: <strong>${escapeHtml(p.reference)}</strong>)` : ''}${p.amountLabel ? ` of <strong>${escapeHtml(p.amountLabel)}</strong>` : ''}.${p.note ? ` ${escapeHtml(p.note)}` : ''}`,
  },
  payment_rejected: {
    subject: (p) => `Manual Payment Not Approved${p.reference ? ` (${p.reference})` : ''} — TASKPAY.COM`,
    heading: 'Your payment submission was rejected',
    badge: 'Payment Rejected',
    ctaLabel: 'View Payment Details',
    body: (p) =>
      `Hello ${escapeHtml(p.recipientName || 'Client')}, your manual payment submission${p.reference ? ` (Ref: <strong>${escapeHtml(p.reference)}</strong>)` : ''} could not be verified and has been rejected.${p.reason ? ` Reason: <strong>${escapeHtml(p.reason)}</strong>.` : ''} Please review your receipt and contact support if needed.`,
  },
  correction_requested: {
    subject: (p) => `Correction Required${p.reference ? ` (${p.reference})` : ''} — TASKPAY.COM`,
    heading: 'Additional details or correction required',
    badge: 'Correction Required',
    ctaLabel: 'Update Submission',
    body: (p) =>
      `Hello ${escapeHtml(p.recipientName || 'Client')}, our administrator requested a correction${p.reference ? ` on reference <strong>${escapeHtml(p.reference)}</strong>` : ''}.${p.reason ? ` Details: <strong>${escapeHtml(p.reason)}</strong>.` : ''} Please resubmit using your existing record so we can complete review promptly.`,
  },
  account_activated: {
    subject: () => 'Your TASKPAY.COM Client Workplace Is Now Active',
    heading: 'Your account is now active',
    badge: 'Account Active',
    ctaLabel: 'Enter Client Workplace',
    body: (p) =>
      `Hello ${escapeHtml(p.recipientName || 'Client')}, all required verification, approval, and activation conditions are complete. Your TASKPAY.COM client workplace is now unlocked.${p.expiryDate ? ` Current validity ends on <strong>${escapeHtml(p.expiryDate)}</strong>.` : ''}`,
  },
  renewal_reminder: {
    subject: (p) => `Account Renewal Reminder${p.expiryDate ? ` — Due ${p.expiryDate}` : ''} — TASKPAY.COM`,
    heading: 'Your account renewal is approaching',
    badge: 'Renewal Reminder',
    ctaLabel: 'Submit Renewal Payment',
    body: (p) =>
      `Hello ${escapeHtml(p.recipientName || 'Client')}, your TASKPAY.COM account access is scheduled to expire${p.expiryDate ? ` on <strong>${escapeHtml(p.expiryDate)}</strong>` : ' soon'}.${p.amountLabel ? ` Renewal fee: <strong>${escapeHtml(p.amountLabel)}</strong>.` : ''} Submit your manual renewal payment and transaction evidence for administrator verification before expiry.`,
  },
  account_expired: {
    subject: () => 'Your TASKPAY.COM Account Validity Has Expired',
    heading: 'Account validity expired',
    badge: 'Expired',
    ctaLabel: 'Submit Renewal Payment',
    body: (p) =>
      `Hello ${escapeHtml(p.recipientName || 'Client')}, your current account validity period has expired${p.expiryDate ? ` (${escapeHtml(p.expiryDate)})` : ''}. Please submit a manual renewal payment with your confirmation code for administrator verification.`,
  },
  password_reset: {
    subject: () => 'Reset Your TASKPAY.COM Password',
    heading: 'Password reset request',
    badge: 'Account Security',
    ctaLabel: 'Reset Password',
    body: (p) =>
      `Hello ${escapeHtml(p.recipientName || 'Client')}, we received a request to reset your TASKPAY.COM password. If you did not request this, you can safely ignore this email.`,
  },
};

export function renderTaskpayEmail(payload: EmailTemplatePayload): {
  subject: string;
  html: string;
  text: string;
} {
  const spec = EVENT_COPY[payload.event];
  const subject = spec.subject(payload);
  const bodyHtml = spec.body(payload);
  const url = safeHref(payload.actionUrl);

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#050A12;font-family:Inter,Arial,Helvetica,sans-serif;color:#F8FAFC;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#050A12;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#0C1628;border:1px solid rgba(56,189,248,0.22);border-radius:18px;overflow:hidden;">
          <tr>
            <td style="padding:24px 28px;background-color:#080F1B;border-bottom:1px solid rgba(255,255,255,0.08);">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="font-size:18px;font-weight:800;letter-spacing:0.06em;color:#F8FAFC;">
                    TASKPAY<span style="color:#00D98B;">.COM</span>
                  </td>
                  <td align="right" style="font-size:11px;font-weight:700;color:#38BDF8;text-transform:uppercase;letter-spacing:0.08em;">
                    ${escapeHtml(spec.badge)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 14px;font-size:22px;line-height:1.3;color:#F8FAFC;">${escapeHtml(spec.heading)}</h1>
              <p style="margin:0 0 20px;font-size:14px;line-height:1.65;color:#CBD5E1;">${bodyHtml}</p>
              ${
                payload.reference || payload.amountLabel
                  ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 22px;background-color:#080F1B;border:1px solid rgba(255,255,255,0.08);border-radius:12px;">
                      <tr>
                        <td style="padding:14px 16px;font-size:12px;color:#94A3B8;">
                          ${payload.reference ? `<div style="margin-bottom:4px;">Reference: <strong style="color:#F8FAFC;">${escapeHtml(payload.reference)}</strong></div>` : ''}
                          ${payload.amountLabel ? `<div>Amount: <strong style="color:#00D98B;">${escapeHtml(payload.amountLabel)}</strong></div>` : ''}
                        </td>
                      </tr>
                    </table>`
                  : ''
              }
              ${
                url
                  ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 20px;">
                      <tr>
                        <td style="border-radius:10px;background-color:#00D98B;">
                          <a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:700;color:#050A12;text-decoration:none;">
                            ${escapeHtml(spec.ctaLabel)}
                          </a>
                        </td>
                      </tr>
                    </table>`
                  : ''
              }
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748B;">
                This is an automated service notification from TASKPAY.COM. Do not share your password or verification codes with anyone.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px;background-color:#080F1B;border-top:1px solid rgba(255,255,255,0.06);font-size:11px;color:#64748B;">
              &copy; ${new Date().getUTCFullYear()} TASKPAY.COM &middot; Manual Payment Verification &amp; Client Management Platform
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = `${spec.heading}\n\n${bodyHtml.replace(/<[^>]+>/g, '')}${url ? `\n\n${spec.ctaLabel}: ${url}` : ''}\n\n— TASKPAY.COM`;
  return { subject, html, text };
}

export async function dispatchTaskpayEmail(
  payload: EmailTemplatePayload,
): Promise<{
  attempted: boolean;
  sent: boolean;
  provider: 'resend' | 'none';
  status: 'sent' | 'failed' | 'provider_not_configured';
  error?: string;
  subject: string;
}> {
  const rendered = renderTaskpayEmail(payload);
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const fromAddress = (process.env.EMAIL_FROM || 'TASKPAY.COM <no-reply@taskpay.com>').trim();

  if (!resendKey) {
    return {
      attempted: false,
      sent: false,
      provider: 'none',
      status: 'provider_not_configured',
      error: 'No transactional email API key (RESEND_API_KEY) configured on the server.',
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
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return {
        attempted: true,
        sent: false,
        provider: 'resend',
        status: 'failed',
        error: errText.slice(0, 260) || `HTTP ${resp.status}`,
        subject: rendered.subject,
      };
    }
    return {
      attempted: true,
      sent: true,
      provider: 'resend',
      status: 'sent',
      subject: rendered.subject,
    };
  } catch (err) {
    return {
      attempted: true,
      sent: false,
      provider: 'resend',
      status: 'failed',
      error: (err instanceof Error ? err.message : 'Network error sending email').slice(0, 260),
      subject: rendered.subject,
    };
  }
}
