import {
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import type { LegalPolicyItem, PolicyAcceptanceRecord } from '../types';

export function buildAcceptanceDocId(
  userId: string,
  policyId: string,
  policyVersion: string
): string {
  const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safePolicy = policyId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeVer = policyVersion.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${safeUid}__${safePolicy}__${safeVer}`;
}

export interface RecordAcceptanceInput {
  userId: string;
  clientName: string;
  policies: Pick<LegalPolicyItem, 'id' | 'title' | 'version'>[];
  event: 'registration' | 'reacceptance' | 'manual';
}

export async function recordPolicyAcceptances(
  input: RecordAcceptanceInput
): Promise<void> {
  if (!input.userId || !input.policies.length) return;
  const batch = writeBatch(db);
  for (const policy of input.policies) {
    const version = (policy.version || '2.0.0').trim();
    const ref = doc(
      db,
      'policyAcceptances',
      buildAcceptanceDocId(input.userId, policy.id, version)
    );
    batch.set(ref, {
      userId: input.userId,
      clientName: (input.clientName || 'Client').trim().slice(0, 160),
      policyId: policy.id.slice(0, 64),
      policyTitle: (policy.title || policy.id).trim().slice(0, 200),
      policyVersion: version.slice(0, 40),
      status: 'accepted',
      event: input.event,
      acceptedAt: serverTimestamp(),
    });
  }
  await batch.commit();
}

export async function loadUserAcceptances(
  userId: string
): Promise<PolicyAcceptanceRecord[]> {
  if (!userId) return [];
  const snap = await getDocs(
    query(collection(db, 'policyAcceptances'), where('userId', '==', userId))
  );
  return snap.docs.map(
    (d) => ({ id: d.id, ...(d.data() as Omit<PolicyAcceptanceRecord, 'id'>) })
  );
}

export function getPendingReacceptancePolicies(
  publishedPolicies: LegalPolicyItem[],
  acceptances: PolicyAcceptanceRecord[]
): LegalPolicyItem[] {
  const acceptedKeys = new Set(
    acceptances
      .filter((a) => a.status === 'accepted')
      .map((a) => `${a.policyId}::${a.policyVersion}`)
  );

  return publishedPolicies.filter((policy) => {
    if (policy.status !== 'published' || !policy.requireReacceptance) {
      return false;
    }
    if (policy.scheduledPublishAt) {
      const ts = Date.parse(policy.scheduledPublishAt);
      if (Number.isFinite(ts) && ts > Date.now()) return false;
    }
    return !acceptedKeys.has(`${policy.id}::${policy.version}`);
  });
}

const PENDING_REG_KEY = 'taskpay_pending_policy_acceptance';

export function stashPendingRegistrationAcceptance(accepted: boolean): void {
  try {
    if (accepted) {
      sessionStorage.setItem(PENDING_REG_KEY, new Date().toISOString());
    } else {
      sessionStorage.removeItem(PENDING_REG_KEY);
    }
  } catch {
    // Ignore storage errors inside restricted contexts
  }
}

export function consumePendingRegistrationAcceptance(): boolean {
  try {
    const val = sessionStorage.getItem(PENDING_REG_KEY);
    if (val) {
      sessionStorage.removeItem(PENDING_REG_KEY);
      return true;
    }
  } catch {
    // Ignore storage errors
  }
  return false;
}
