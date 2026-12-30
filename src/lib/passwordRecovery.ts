import type { ActionCodeSettings } from 'firebase/auth';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RATE_LIMIT_STORAGE_KEY = 'taskpaycom_pw_reset_timestamps';
const COOLDOWN_MS = 60_000;
const WINDOW_MS = 15 * 60_000;
const MAX_ATTEMPTS_PER_WINDOW = 5;

export type ResetCodeFailureReason = 'expired' | 'invalid' | 'disabled' | 'weak' | 'network';

export function normalizeRecoveryEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidRecoveryEmail(raw: string): boolean {
  const email = normalizeRecoveryEmail(raw);
  return email.length > 0 && email.length <= 254 && EMAIL_PATTERN.test(email);
}

/**
 * Builds Firebase ActionCodeSettings targeting TASKPAYCOM's /reset-password page
 * on the active origin (works on dev, shared preview, and production domains).
 * The domain must be listed in Firebase Console -> Authentication -> Authorized domains.
 */
export function getPasswordResetActionSettings(): ActionCodeSettings {
  const origin =
    typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin)
      ? window.location.origin
      : 'https://taskpaycom.vercel.app';

  return {
    url: `${origin}/reset-password`,
    handleCodeInApp: true,
  };
}

function readAttemptTimestamps(): number[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(RATE_LIMIT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - WINDOW_MS;
    return parsed.filter((t): t is number => typeof t === 'number' && Number.isFinite(t) && t > cutoff);
  } catch {
    return [];
  }
}

function writeAttemptTimestamps(timestamps: number[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(RATE_LIMIT_STORAGE_KEY, JSON.stringify(timestamps));
  } catch {
    // Ignore storage quota issues; Firebase enforces server-side rate limiting too
  }
}

/**
 * Checks browser-side cooldown & window limits without storing email addresses,
 * passwords, or reset codes.
 */
export function checkResetRateLimit(): { allowed: boolean; waitSeconds: number; message?: string } {
  const attempts = readAttemptTimestamps();
  const now = Date.now();
  if (attempts.length === 0) return { allowed: true, waitSeconds: 0 };

  const last = attempts[attempts.length - 1];
  const sinceLast = now - last;
  if (sinceLast < COOLDOWN_MS) {
    const waitSeconds = Math.ceil((COOLDOWN_MS - sinceLast) / 1000);
    return {
      allowed: false,
      waitSeconds,
      message: `Please wait ${waitSeconds}s before requesting another password reset email.`,
    };
  }

  if (attempts.length >= MAX_ATTEMPTS_PER_WINDOW) {
    const oldest = attempts[0];
    const waitSeconds = Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));
    const waitMinutes = Math.ceil(waitSeconds / 60);
    return {
      allowed: false,
      waitSeconds,
      message: `Too many reset requests from this session. Please wait about ${waitMinutes} minute${waitMinutes === 1 ? '' : 's'} and try again.`,
    };
  }

  return { allowed: true, waitSeconds: 0 };
}

export function recordResetAttempt(): number {
  const now = Date.now();
  const attempts = readAttemptTimestamps();
  attempts.push(now);
  writeAttemptTimestamps(attempts.slice(-MAX_ATTEMPTS_PER_WINDOW));
  return Math.ceil(COOLDOWN_MS / 1000);
}

export function getRemainingCooldownSeconds(): number {
  const attempts = readAttemptTimestamps();
  if (attempts.length === 0) return 0;
  const elapsed = Date.now() - attempts[attempts.length - 1];
  return elapsed < COOLDOWN_MS ? Math.ceil((COOLDOWN_MS - elapsed) / 1000) : 0;
}

export function mapPasswordResetRequestError(code?: string): string {
  switch (code) {
    case 'auth/invalid-email':
      return 'Enter a valid email address associated with your TASKPAYCOM account.';
    case 'auth/too-many-requests':
      return 'Too many password reset requests were made. Please wait a few minutes and try again.';
    case 'auth/network-request-failed':
      return 'Unable to reach the authentication service. Check your internet connection and try again.';
    case 'auth/unauthorized-continue-uri':
    case 'auth/invalid-continue-uri':
    case 'auth/missing-continue-uri':
      return 'This domain is not yet authorized for password reset links. Please contact an administrator to add this domain in Firebase Authentication settings.';
    case 'auth/operation-not-allowed':
      return 'Email/password recovery is currently disabled in Firebase Authentication. If you signed up with Google, use "Continue with Google".';
    default:
      return 'We could not process your request right now. Please try again in a moment.';
  }
}

export function mapActionCodeError(code?: string): {
  reason: ResetCodeFailureReason;
  message: string;
} {
  switch (code) {
    case 'auth/expired-action-code':
      return {
        reason: 'expired',
        message: 'This password reset link has expired. Reset links remain valid for a limited time for your security. Please request a new link.',
      };
    case 'auth/invalid-action-code':
      return {
        reason: 'invalid',
        message: 'This password reset link is invalid or has already been used. Each link can only be used once.',
      };
    case 'auth/user-disabled':
      return {
        reason: 'disabled',
        message: 'This TASKPAYCOM account has been disabled. Contact support if you believe this is an error.',
      };
    case 'auth/weak-password':
      return {
        reason: 'weak',
        message: 'Choose a stronger password with at least 8 characters, including uppercase, lowercase, a number, and a symbol.',
      };
    case 'auth/network-request-failed':
      return {
        reason: 'network',
        message: 'Network error while verifying your reset link. Check your connection and try again.',
      };
    case 'auth/user-not-found':
      return {
        reason: 'invalid',
        message: 'This password reset link is no longer valid. Please request a new reset link.',
      };
    default:
      return {
        reason: 'invalid',
        message: 'This password reset link could not be verified. Please request a new reset link.',
      };
  }
}
