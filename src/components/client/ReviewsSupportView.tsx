import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { Star } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { formatDateTime, makeId } from '../../lib/format';
import type { ReviewItem, TicketCategory, TicketItem, TicketPriority } from '../../types';
import { StatusLabel } from '../StatusLabel';

interface ReviewsSupportViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
}

export function ReviewsSupportView({ onToast }: ReviewsSupportViewProps) {
  const { authReady, firebaseUser, profile } = useAuth();
  const [tab, setTab] = useState<'reviews' | 'tickets'>('reviews');
  const [myReviews, setMyReviews] = useState<ReviewItem[]>([]);
  const [myTickets, setMyTickets] = useState<TicketItem[]>([]);

  const [rating, setRating] = useState(5);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewBody, setReviewBody] = useState('');
  const [savingReview, setSavingReview] = useState(false);

  const [category, setCategory] = useState<TicketCategory>('payout');
  const [priority, setPriority] = useState<TicketPriority>('medium');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [savingTicket, setSavingTicket] = useState(false);

  const uid = firebaseUser?.uid;

  const loadData = async () => {
    if (!uid) return;
    try {
      const [revSnap, tktSnap] = await Promise.all([
        getDocs(query(collection(db, 'reviews'), where('userId', '==', uid), limit(20))),
        getDocs(query(collection(db, 'tickets'), where('userId', '==', uid), limit(30))),
      ]);
      setMyReviews(
        revSnap.docs
          .map((d) => d.data() as ReviewItem)
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)),
      );
      setMyTickets(
        tktSnap.docs
          .map((d) => d.data() as TicketItem)
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'tickets');
    }
  };

  useEffect(() => {
    if (!authReady || !uid) return;
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, uid]);

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || !profile) return;
    if (reviewTitle.trim().length < 3 || reviewBody.trim().length < 10) {
      onToast('error', 'Enter a short headline (3+ chars) and review body (10+ chars).');
      return;
    }
    setSavingReview(true);
    const id = makeId('rev');
    try {
      await setDoc(doc(db, 'reviews', id), {
        id,
        userId: uid,
        authorName: profile.displayName.slice(0, 100),
        authorRole: `${profile.tier.charAt(0).toUpperCase() + profile.tier.slice(1)} Client`,
        rating,
        title: reviewTitle.trim().slice(0, 120),
        body: reviewBody.trim().slice(0, 600),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setReviewTitle('');
      setReviewBody('');
      onToast('success', 'Review submitted for Super Admin moderation.');
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'reviews');
    } finally {
      setSavingReview(false);
    }
  };

  const submitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || !profile) return;
    if (subject.trim().length < 4 || description.trim().length < 10) {
      onToast('error', 'Provide a subject (4+ chars) and detailed complaint description (10+ chars).');
      return;
    }
    setSavingTicket(true);
    const id = makeId('tkt');
    try {
      await setDoc(doc(db, 'tickets', id), {
        id,
        userId: uid,
        userName: profile.displayName.slice(0, 100),
        category,
        priority,
        subject: subject.trim().slice(0, 140),
        description: description.trim().slice(0, 1000),
        status: 'open',
        adminReply: '',
        resolvedBy: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSubject('');
      setDescription('');
      onToast('success', 'Complaint ticket opened. Support will respond shortly.');
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'tickets');
    } finally {
      setSavingTicket(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Reviews &amp; Support</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Share verified feedback or submit complaints directly to Super Admin Support.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 glass-surface rounded-xl self-start">
          <button
            type="button"
            onClick={() => setTab('reviews')}
            className={`px-4 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
              tab === 'reviews' ? 'bg-[#00D98B] text-[#050A12] font-semibold' : 'text-[#CBD5E1]'
            }`}
          >
            Platform Reviews
          </button>
          <button
            type="button"
            onClick={() => setTab('tickets')}
            className={`px-4 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
              tab === 'tickets' ? 'bg-[#00D98B] text-[#050A12] font-semibold' : 'text-[#CBD5E1]'
            }`}
          >
            Complaints &amp; Tickets
          </button>
        </div>
      </div>

      {tab === 'reviews' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={submitReview} className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-4">
            <h2 className="tp-card-title text-[#F8FAFC]">Write a Review</h2>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-2">Rating</label>
              <div className="flex items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" onClick={() => setRating(n)} aria-label={`${n} stars`} className="p-1 cursor-pointer">
                    <Star className={`w-6 h-6 ${n <= rating ? 'text-amber-400 fill-current' : 'text-white/20'}`} />
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Headline</label>
              <input type="text" value={reviewTitle} onChange={(e) => setReviewTitle(e.target.value)} maxLength={120} placeholder="Clear payouts and smooth video tracking" className="tp-input" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Your Experience</label>
              <textarea rows={4} value={reviewBody} onChange={(e) => setReviewBody(e.target.value)} maxLength={600} placeholder="Share specifics about your campaign workflow or Paystack payout timing..." className="tp-input" />
            </div>
            <button type="submit" disabled={savingReview} className="cta-emerald-glow w-full py-2.5 text-sm font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] disabled:opacity-60 rounded-xl cursor-pointer">
              {savingReview ? 'Submitting...' : 'Submit Review'}
            </button>
          </form>

          <div className="lg:col-span-7 glass-panel rounded-2xl p-6 space-y-4">
            <h2 className="tp-card-title text-[#F8FAFC]">Your Submitted Reviews</h2>
            {myReviews.length === 0 ? (
              <p className="text-sm text-[#94A3B8] py-8 text-center">You haven&apos;t submitted a review yet.</p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {myReviews.map((rev) => (
                  <div key={rev.id} className="py-4 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-4 mb-1">
                      <h3 className="text-sm font-semibold text-[#F8FAFC]">{rev.title}</h3>
                      <StatusLabel status={rev.status} />
                    </div>
                    <p className="text-xs text-[#CBD5E1]/80 mb-2">{rev.body}</p>
                    <p className="text-xs text-[#64748B]">{rev.rating}/5 stars · {formatDateTime(rev.createdAt)}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={submitTicket} className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-4">
            <h2 className="tp-card-title text-[#F8FAFC]">Open a Complaint / Ticket</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Category</label>
                <select value={category} onChange={(e) => setCategory(e.target.value as TicketCategory)} className="tp-input">
                  <option value="payout" className="bg-[#080F1B]">Payout / Wallet</option>
                  <option value="video_task" className="bg-[#080F1B]">Video Task</option>
                  <option value="subscription" className="bg-[#080F1B]">Subscription</option>
                  <option value="account" className="bg-[#080F1B]">Account</option>
                  <option value="other" className="bg-[#080F1B]">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Priority</label>
                <select value={priority} onChange={(e) => setPriority(e.target.value as TicketPriority)} className="tp-input">
                  <option value="low" className="bg-[#080F1B]">Low</option>
                  <option value="medium" className="bg-[#080F1B]">Medium</option>
                  <option value="high" className="bg-[#080F1B]">High</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Subject</label>
              <input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={140} placeholder="Summarize the issue" className="tp-input" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1">Details</label>
              <textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} placeholder="Include reference codes or campaign titles to speed up resolution..." className="tp-input" />
            </div>
            <button type="submit" disabled={savingTicket} className="cta-emerald-glow w-full py-2.5 text-sm font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] disabled:opacity-60 rounded-xl cursor-pointer">
              {savingTicket ? 'Submitting Ticket...' : 'Submit Ticket'}
            </button>
          </form>

          <div className="lg:col-span-7 glass-panel rounded-2xl p-6 space-y-4">
            <h2 className="tp-card-title text-[#F8FAFC]">Your Support Tickets</h2>
            {myTickets.length === 0 ? (
              <p className="text-sm text-[#94A3B8] py-8 text-center">No open complaints or tickets.</p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {myTickets.map((t) => (
                  <div key={t.id} className="py-4 first:pt-0 last:pb-0 space-y-2">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h3 className="text-sm font-semibold text-[#F8FAFC]">{t.subject}</h3>
                        <p className="text-xs text-[#94A3B8] capitalize">
                          {t.category.replace('_', ' ')} · {t.priority} priority · {formatDateTime(t.createdAt)}
                        </p>
                      </div>
                      <StatusLabel status={t.status} />
                    </div>
                    <p className="text-xs text-[#CBD5E1]/80">{t.description}</p>
                    {t.adminReply && (
                      <div className="p-3 rounded-xl bg-[#080F1B] border border-[#00D98B]/20 text-xs text-[#E2E8F0]">
                        <span className="font-semibold text-[#00D98B]">Support Reply:</span> {t.adminReply}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
