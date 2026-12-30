import { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { attachAuditLog, writeAuditLog } from '../../lib/audit';
import { formatDateTime } from '../../lib/format';
import type { ReviewItem, TicketItem, TicketStatus } from '../../types';
import { StatusLabel } from '../StatusLabel';

interface AdminSupportProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  canDeleteReviews?: boolean;
}

export function AdminSupport({ onToast, canDeleteReviews = true }: AdminSupportProps) {
  const { firebaseUser } = useAuth();
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  const loadAll = async () => {
    try {
      const [rSnap, tSnap] = await Promise.all([
        getDocs(query(collection(db, 'reviews'), orderBy('createdAt', 'desc'), limit(100))),
        getDocs(query(collection(db, 'tickets'), orderBy('createdAt', 'desc'), limit(100))),
      ]);
      setReviews(rSnap.docs.map((d) => d.data() as ReviewItem));
      setTickets(tSnap.docs.map((d) => d.data() as TicketItem));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'reviews');
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const moderateReview = async (rev: ReviewItem, status: 'published' | 'hidden') => {
    if (!firebaseUser) return;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'reviews', rev.id), {
        status,
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: `REVIEW_${status.toUpperCase()}`,
        targetType: 'review',
        targetId: rev.id,
        summary: `Set review "${rev.title}" by ${rev.authorName} to ${status}.`,
      });
      await batch.commit();
      onToast('success', `Review marked ${status}.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `reviews/${rev.id}`);
    }
  };

  const removeReview = async (rev: ReviewItem) => {
    if (!firebaseUser) return;
    try {
      await deleteDoc(doc(db, 'reviews', rev.id));
      await writeAuditLog({
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: 'REVIEW_DELETED',
        targetType: 'review',
        targetId: rev.id,
        summary: `Deleted review "${rev.title}" by ${rev.authorName}.`,
      });
      onToast('success', 'Review deleted.');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `reviews/${rev.id}`);
    }
  };

  const resolveTicket = async (t: TicketItem, nextStatus: TicketStatus) => {
    if (!firebaseUser) return;
    const reply = (replyDrafts[t.id] ?? t.adminReply ?? '').trim();
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'tickets', t.id), {
        status: nextStatus,
        adminReply: reply.slice(0, 1000),
        resolvedBy: (firebaseUser.email || firebaseUser.uid).slice(0, 160),
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'admin',
        action: `TICKET_${nextStatus.toUpperCase()}`,
        targetType: 'ticket',
        targetId: t.id,
        summary: `Updated ticket "${t.subject}" for ${t.userName} to ${nextStatus}.`,
      });
      await batch.commit();
      onToast('success', `Ticket updated to ${nextStatus}.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tickets/${t.id}`);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="tp-page-title text-[#F8FAFC]">Support &amp; Review Moderation</h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Respond to client complaints and control which verified reviews appear on the public homepage.
        </p>
      </div>

      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08]">
          <h2 className="tp-card-title text-[#F8FAFC]">Complaints &amp; Tickets ({tickets.length})</h2>
        </div>
        {tickets.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#94A3B8]">No support tickets submitted yet.</div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {tickets.map((t) => (
              <div key={t.id} className="p-6 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F8FAFC]">{t.subject}</h3>
                    <p className="text-xs text-[#94A3B8] capitalize">
                      {t.userName} · {t.category.replace('_', ' ')} · {t.priority} priority · {formatDateTime(t.createdAt)}
                    </p>
                  </div>
                  <StatusLabel status={t.status} />
                </div>
                <p className="text-sm text-[#CBD5E1]/85">{t.description}</p>
                <div className="flex flex-col sm:flex-row gap-3 pt-1">
                  <input
                    type="text"
                    placeholder="Write official support reply..."
                    value={replyDrafts[t.id] ?? t.adminReply ?? ''}
                    onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))}
                    className="tp-input flex-1 text-xs py-2"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <button type="button" onClick={() => resolveTicket(t, 'in_review')} className="glass-btn px-3 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer">
                      In Review
                    </button>
                    <button type="button" onClick={() => resolveTicket(t, 'resolved')} className="cta-emerald-glow px-3.5 py-2 text-xs font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] rounded-xl cursor-pointer">
                      Resolve
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08]">
          <h2 className="tp-card-title text-[#F8FAFC]">Client Reviews Moderation ({reviews.length})</h2>
        </div>
        {reviews.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#94A3B8]">No client reviews submitted yet.</div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {reviews.map((rev) => (
              <div key={rev.id} className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="max-w-2xl">
                  <div className="flex items-center gap-3 mb-1">
                    <h3 className="text-sm font-semibold text-[#F8FAFC]">{rev.title}</h3>
                    <StatusLabel status={rev.status} />
                  </div>
                  <p className="text-xs text-[#CBD5E1]/80 mb-1.5">{rev.body}</p>
                  <p className="text-xs text-[#64748B]">{rev.authorName} · {rev.rating}/5 stars · {formatDateTime(rev.createdAt)}</p>
                </div>
                <div className="flex items-center gap-3 text-xs font-medium shrink-0">
                  {rev.status !== 'published' && (
                    <button type="button" onClick={() => moderateReview(rev, 'published')} className="text-[#00D98B] hover:underline cursor-pointer">
                      Publish
                    </button>
                  )}
                  {rev.status !== 'hidden' && (
                    <button type="button" onClick={() => moderateReview(rev, 'hidden')} className="text-[#CBD5E1] hover:underline cursor-pointer">
                      Hide
                    </button>
                  )}
                  {canDeleteReviews && (
                    <button type="button" onClick={() => removeReview(rev)} className="text-rose-400 hover:underline cursor-pointer">
                      Delete
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
