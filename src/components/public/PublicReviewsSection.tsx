import { useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Star } from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { makeId } from '../../lib/format';
import type { ReviewItem } from '../../types';

interface PublicReviewsSectionProps {
  reviews: ReviewItem[];
  loading: boolean;
  error: string | null;
  onOpenAuth: () => void;
  onToast?: (type: 'success' | 'error', text: string) => void;
}

export function PublicReviewsSection({
  reviews,
  loading,
  error,
  onOpenAuth,
  onToast,
}: PublicReviewsSectionProps) {
  const { firebaseUser, profile } = useAuth();
  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState('');
  const [feedback, setFeedback] = useState('');
  const [suggestions, setSuggestions] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const stats = useMemo(() => {
    const total = reviews.length;
    const breakdown: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    if (total === 0) {
      return { total: 0, average: 0, breakdown };
    }
    let sum = 0;
    for (const r of reviews) {
      const clamped = Math.min(5, Math.max(1, Math.round(Number(r.rating) || 0)));
      sum += clamped;
      breakdown[clamped] = (breakdown[clamped] || 0) + 1;
    }
    return {
      total,
      average: sum / total,
      breakdown,
    };
  }, [reviews]);

  const canSubmit = Boolean(firebaseUser && firebaseUser.emailVerified && profile);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !profile) return;
    setSubmitMessage(null);

    const cleanTitle = title.trim();
    const cleanFeedback = feedback.trim();
    const cleanSuggestions = suggestions.trim();

    if (cleanTitle.length < 3) {
      setSubmitMessage({ type: 'error', text: 'Please enter a short headline (at least 3 characters).' });
      return;
    }
    if (cleanFeedback.length < 10) {
      setSubmitMessage({ type: 'error', text: 'Please share at least 10 characters of written feedback.' });
      return;
    }

    const combinedBody = cleanSuggestions
      ? `${cleanFeedback}\n\nSuggestion: ${cleanSuggestions}`.slice(0, 600)
      : cleanFeedback.slice(0, 600);

    setSubmitting(true);
    const id = makeId('rev');
    try {
      await setDoc(doc(db, 'reviews', id), {
        id,
        userId: firebaseUser.uid,
        authorName: (profile.displayName || 'Verified Client').slice(0, 100),
        authorRole: `${profile.tier.charAt(0).toUpperCase() + profile.tier.slice(1)} Client`,
        rating,
        title: cleanTitle.slice(0, 120),
        body: combinedBody,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTitle('');
      setFeedback('');
      setSuggestions('');
      setRating(5);
      const okMsg = 'Thank you. Your review has been submitted and will appear publicly once approved by moderation.';
      setSubmitMessage({ type: 'success', text: okMsg });
      onToast?.('success', okMsg);
    } catch {
      const errMsg = 'Unable to submit your review right now. Please confirm your email is verified and try again.';
      setSubmitMessage({ type: 'error', text: errMsg });
      onToast?.('error', errMsg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section id="reviews" className="glass-band py-20 sm:py-24 scroll-mt-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-sm font-semibold text-[#00D98B] mb-2">Client Reviews</p>
            <h2 className="tp-section-title text-[#F8FAFC]">What Our Clients Say</h2>
            <p className="text-sm text-[#94A3B8] mt-2 leading-relaxed">
              Only genuine, moderator-approved reviews submitted by verified client accounts are published here. No fabricated ratings or testimonials.
            </p>
          </div>
          {!canSubmit && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="glass-btn px-4 py-2.5 rounded-xl text-xs font-semibold text-[#F8FAFC] hover:text-[#00D98B] whitespace-nowrap shrink-0 cursor-pointer self-start md:self-auto"
            >
              Sign in to leave a review
            </button>
          )}
        </div>

        {/* Summary & Breakdown */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-4 glass-panel rounded-2xl p-7 flex flex-col justify-center">
            <p className="text-xs font-medium text-[#94A3B8] mb-2">Average Approved Rating</p>
            <div className="flex items-baseline gap-3">
              <span className="text-5xl font-bold text-[#F8FAFC] tabular-nums">
                {stats.total > 0 ? stats.average.toFixed(1) : '—'}
              </span>
              <span className="text-sm text-[#94A3B8]">{stats.total > 0 ? 'out of 5' : 'no ratings yet'}</span>
            </div>
            <div
              className="flex items-center gap-1 mt-3 text-amber-400"
              aria-label={stats.total > 0 ? `Average rating ${stats.average.toFixed(1)} out of 5` : 'No approved ratings yet'}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <Star
                  key={n}
                  className={`w-4 h-4 ${stats.total > 0 && n <= Math.round(stats.average) ? 'fill-current' : 'text-white/15'}`}
                />
              ))}
            </div>
            <p className="text-xs text-[#94A3B8] mt-4 pt-4 border-t border-white/[0.08] tabular-nums">
              {stats.total} approved {stats.total === 1 ? 'review' : 'reviews'} published
            </p>
          </div>

          <div className="lg:col-span-8 glass-panel rounded-2xl p-7 flex flex-col justify-center space-y-3">
            <p className="text-xs font-medium text-[#94A3B8] mb-1">Rating Breakdown</p>
            {[5, 4, 3, 2, 1].map((star) => {
              const count = stats.breakdown[star] || 0;
              const pct = stats.total > 0 ? Math.round((count / stats.total) * 100) : 0;
              return (
                <div key={star} className="flex items-center gap-3 text-xs">
                  <span className="w-12 text-[#CBD5E1] font-medium tabular-nums shrink-0">
                    {star} {star === 1 ? 'star' : 'stars'}
                  </span>
                  <div className="flex-1 h-2 bg-white/[0.07] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#00D98B] rounded-full transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="w-16 text-right text-[#94A3B8] tabular-nums shrink-0">
                    {count} ({pct}%)
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Review list + Authenticated submission */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className={canSubmit ? 'lg:col-span-7' : 'lg:col-span-12'}>
            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {[1, 2].map((i) => (
                  <div key={i} className="h-44 glass-surface rounded-2xl animate-pulse" />
                ))}
              </div>
            ) : error ? (
              <div className="glass-surface rounded-2xl p-8 text-center">
                <p className="text-sm font-medium text-rose-200">{error}</p>
              </div>
            ) : reviews.length === 0 ? (
              <div className="glass-panel rounded-2xl p-10 text-center space-y-2">
                <p className="text-base font-semibold text-[#F8FAFC]">No approved client reviews yet</p>
                <p className="text-sm text-[#94A3B8] max-w-md mx-auto leading-relaxed">
                  Verified clients can submit feedback from this section or inside their workspace. Every review is checked by moderation before appearing publicly.
                </p>
              </div>
            ) : (
              <div className={`grid grid-cols-1 ${canSubmit ? 'md:grid-cols-1 xl:grid-cols-2' : 'md:grid-cols-2 lg:grid-cols-3'} gap-5`}>
                {reviews.map((rev) => (
                  <article key={rev.id} className="glass-card rounded-2xl p-6 flex flex-col justify-between gap-5">
                    <div>
                      <div className="flex items-center gap-0.5 text-amber-400 mb-3" aria-label={`${rev.rating} out of 5 stars`}>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Star
                            key={n}
                            className={`w-4 h-4 ${n <= rev.rating ? 'fill-current' : 'text-white/15'}`}
                          />
                        ))}
                      </div>
                      <h3 className="text-base font-semibold text-[#F8FAFC] mb-2">{rev.title}</h3>
                      <p className="text-sm text-[#CBD5E1]/85 leading-relaxed whitespace-pre-line">{rev.body}</p>
                      {rev.adminResponse && (
                        <div className="mt-4 pt-3 border-t border-white/[0.08] text-xs text-[#CBD5E1]/85">
                          <span className="font-semibold text-[#00D98B]">Platform response: </span>
                          {rev.adminResponse}
                        </div>
                      )}
                    </div>
                    <div className="pt-4 border-t border-white/[0.08] text-xs text-[#94A3B8]">
                      <span className="font-semibold text-[#F8FAFC]">{rev.authorName}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{rev.authorRole}</span>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>

          {canSubmit && (
            <form onSubmit={handleSubmit} className="lg:col-span-5 glass-panel rounded-2xl p-6 sm:p-7 space-y-4">
              <div>
                <h3 className="tp-card-title text-[#F8FAFC]">Submit Client Feedback</h3>
                <p className="text-xs text-[#94A3B8] mt-1">
                  Submitted reviews enter moderation before appearing publicly.
                </p>
              </div>

              {submitMessage && (
                <div
                  role={submitMessage.type === 'error' ? 'alert' : 'status'}
                  className={`p-3 rounded-xl text-xs ${
                    submitMessage.type === 'success'
                      ? 'bg-[#00D98B]/12 border border-[#00D98B]/30 text-[#A7F3D0]'
                      : 'bg-rose-500/12 border border-rose-500/30 text-rose-200'
                  }`}
                >
                  {submitMessage.text}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-2">Star Rating (1–5)</label>
                <div className="flex items-center gap-1.5">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setRating(n)}
                      aria-label={`Rate ${n} out of 5 stars`}
                      className="p-1.5 rounded-lg hover:bg-white/[0.05] cursor-pointer"
                    >
                      <Star className={`w-6 h-6 ${n <= rating ? 'text-amber-400 fill-current' : 'text-white/20'}`} />
                    </button>
                  ))}
                  <span className="ml-2 text-xs text-[#94A3B8] tabular-nums">{rating}/5</span>
                </div>
              </div>

              <div>
                <label htmlFor="home-review-title" className="block text-xs font-medium text-[#CBD5E1] mb-1">
                  Summary Headline
                </label>
                <input
                  id="home-review-title"
                  type="text"
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Concise summary of your experience"
                  className="tp-input text-sm"
                />
              </div>

              <div>
                <label htmlFor="home-review-body" className="block text-xs font-medium text-[#CBD5E1] mb-1">
                  Written Feedback
                </label>
                <textarea
                  id="home-review-body"
                  rows={3}
                  required
                  maxLength={460}
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  placeholder="Share honest feedback about tasks, support, or payments..."
                  className="tp-input text-sm"
                />
              </div>

              <div>
                <label htmlFor="home-review-suggestions" className="block text-xs font-medium text-[#CBD5E1] mb-1">
                  Suggestions (optional)
                </label>
                <textarea
                  id="home-review-suggestions"
                  rows={2}
                  maxLength={120}
                  value={suggestions}
                  onChange={(e) => setSuggestions(e.target.value)}
                  placeholder="Optional improvements you would like to see"
                  className="tp-input text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="cta-emerald-glow w-full py-2.5 px-4 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] disabled:opacity-60 text-[#050A12] text-sm font-semibold cursor-pointer"
              >
                {submitting ? 'Submitting Review...' : 'Submit Review for Approval'}
              </button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
