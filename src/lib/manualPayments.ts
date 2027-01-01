import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { authedFetch } from './apiAuth';
import { storage } from './firebase';
import {
  DEFAULT_MANUAL_PAYMENT_CONFIG,
  type ManualPaymentCategory,
  type ManualPaymentConfig,
  type ManualPaymentMethod,
  type ManualPaymentRecord,
} from '../types/manualPayment';

const ALLOWED_EVIDENCE_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);
const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024; // 10 MB

function sanitizeFilename(name: string): string {
  const cleaned = String(name || 'evidence')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80);
  return cleaned || 'evidence';
}

export async function uploadPaymentEvidence(
  userId: string,
  file: File,
  folderId?: string,
): Promise<{
  evidenceUrl: string;
  evidencePath: string;
  evidenceName: string;
  evidenceContentType: string;
  evidenceSizeBytes: number;
}> {
  if (!ALLOWED_EVIDENCE_TYPES.has(file.type)) {
    throw new Error('Only PDF, PNG, JPG, or WEBP payment evidence files are permitted.');
  }
  if (file.size <= 0 || file.size > MAX_EVIDENCE_BYTES) {
    throw new Error('Evidence file must be between 1 byte and 10 MB.');
  }
  const safeFolder = (folderId || `sub_${Date.now().toString(36)}`).replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeName = `${Date.now()}_${sanitizeFilename(file.name)}`;
  const evidencePath = `paymentEvidence/${userId}/${safeFolder}/${safeName}`;
  const storageRef = ref(storage, evidencePath);
  await uploadBytes(storageRef, file, {
    contentType: file.type,
    customMetadata: {
      ownerUid: userId,
      purpose: 'manual_payment_evidence',
    },
  });
  const evidenceUrl = await getDownloadURL(storageRef);
  return {
    evidenceUrl,
    evidencePath,
    evidenceName: file.name.slice(0, 140),
    evidenceContentType: file.type,
    evidenceSizeBytes: file.size,
  };
}

export async function fetchManualPaymentConfig(): Promise<ManualPaymentConfig> {
  const res = await authedFetch('/api/manual-payments/config');
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Unable to load manual payment configuration.');
  }
  const data = (await res.json()) as { config?: ManualPaymentConfig };
  return { ...DEFAULT_MANUAL_PAYMENT_CONFIG, ...(data.config || {}) };
}

export async function saveManualPaymentConfig(
  payload: Partial<ManualPaymentConfig> & { reason: string },
): Promise<ManualPaymentConfig> {
  const res = await authedFetch('/api/manual-payments/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    config?: ManualPaymentConfig;
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'Failed to save manual payment configuration.');
  return { ...DEFAULT_MANUAL_PAYMENT_CONFIG, ...(data.config || {}) };
}

export async function listManualPayments(): Promise<{
  payments: ManualPaymentRecord[];
  duplicates: Array<{ code: string; paymentIds: string[] }>;
}> {
  const res = await authedFetch('/api/manual-payments/list');
  const data = (await res.json().catch(() => ({}))) as {
    payments?: ManualPaymentRecord[];
    duplicates?: Array<{ code: string; paymentIds: string[] }>;
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'Unable to load manual payment records.');
  return {
    payments: Array.isArray(data.payments) ? data.payments : [],
    duplicates: Array.isArray(data.duplicates) ? data.duplicates : [],
  };
}

export async function submitManualPayment(payload: {
  category: ManualPaymentCategory;
  paymentMethod: ManualPaymentMethod;
  transactionCode: string;
  expectedAmount?: number;
  submittedAmount: number;
  paymentDate: string;
  clientNote?: string;
  evidenceUrl?: string;
  evidencePath?: string;
  evidenceName?: string;
  evidenceContentType?: string;
  evidenceSizeBytes?: number;
}): Promise<{ ok: boolean; paymentId: string; paymentReference: string; status: string }> {
  const res = await authedFetch('/api/manual-payments/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    paymentId?: string;
    paymentReference?: string;
    status?: string;
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'Unable to submit manual payment.');
  return {
    ok: true,
    paymentId: data.paymentId || '',
    paymentReference: data.paymentReference || '',
    status: data.status || 'PENDING_VERIFICATION',
  };
}

export async function resubmitManualPayment(
  paymentId: string,
  payload: {
    transactionCode: string;
    submittedAmount: number;
    paymentDate: string;
    clientNote?: string;
    evidenceUrl?: string;
    evidencePath?: string;
    evidenceName?: string;
  },
): Promise<void> {
  const res = await authedFetch(`/api/manual-payments/${encodeURIComponent(paymentId)}/resubmit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error || 'Unable to resubmit payment correction.');
}

export async function reviewManualPayment(
  paymentId: string,
  payload: {
    action: 'mark_under_review' | 'approve' | 'reject' | 'request_correction';
    verifiedAmount?: number;
    reason?: string;
    adminNote?: string;
  },
): Promise<{
  ok: boolean;
  status: string;
  activationTriggered?: boolean;
  activationBlockedReason?: string;
  renewalPeriodEndIso?: string;
  emailStatus?: string;
}> {
  const res = await authedFetch(`/api/manual-payments/${encodeURIComponent(paymentId)}/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    status?: string;
    activationTriggered?: boolean;
    activationBlockedReason?: string;
    renewalPeriodEndIso?: string;
    emailStatus?: string;
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'Unable to process manual payment decision.');
  return {
    ok: true,
    status: data.status || '',
    activationTriggered: data.activationTriggered,
    activationBlockedReason: data.activationBlockedReason,
    renewalPeriodEndIso: data.renewalPeriodEndIso,
    emailStatus: data.emailStatus,
  };
}
