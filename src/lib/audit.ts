import { doc, serverTimestamp, type WriteBatch, setDoc, type Transaction } from 'firebase/firestore';
import { db } from './firebase';
import { makeId } from './format';

export interface AuditEntry {
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  previousValue?: string;
  newValue?: string;
  reason?: string;
  result?: 'success' | 'failed';
  relatedRecordId?: string;
}

function buildAuditPayload(id: string, entry: AuditEntry) {
  const payload: Record<string, unknown> = {
    id,
    actorUid: entry.actorUid.slice(0, 128),
    actorEmail: entry.actorEmail.slice(0, 160),
    action: entry.action.slice(0, 80),
    targetType: entry.targetType.slice(0, 60),
    targetId: entry.targetId.slice(0, 128),
    summary: entry.summary.slice(0, 400),
    createdAt: serverTimestamp(),
  };
  if (entry.previousValue !== undefined) payload.previousValue = entry.previousValue.slice(0, 400);
  if (entry.newValue !== undefined) payload.newValue = entry.newValue.slice(0, 400);
  if (entry.reason !== undefined) payload.reason = entry.reason.slice(0, 400);
  if (entry.result !== undefined) payload.result = entry.result;
  if (entry.relatedRecordId !== undefined) payload.relatedRecordId = entry.relatedRecordId.slice(0, 128);
  return payload;
}

export function attachAuditLog(batch: WriteBatch, entry: AuditEntry): void {
  const id = makeId('log');
  batch.set(doc(db, 'auditLogs', id), buildAuditPayload(id, entry));
}

export function attachAuditLogTx(tx: Transaction, entry: AuditEntry): void {
  const id = makeId('log');
  tx.set(doc(db, 'auditLogs', id), buildAuditPayload(id, entry));
}

export async function writeAuditLog(entry: AuditEntry): Promise<void> {
  const id = makeId('log');
  await setDoc(doc(db, 'auditLogs', id), buildAuditPayload(id, entry));
}
