import { useEffect, useState, type ReactNode } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { ArrowLeft, Check, ChevronRight, Lock, ShieldCheck, Star } from 'lucide-react';
import { db } from '../../lib/firebase';
import { type AuthPortalConfig } from '../../config/authPortals';
import type { ReviewItem } from '../../types';
import { BrandMark } from '../BrandMark';

interface AuthPortalShellProps {
  portal: AuthPortalConfig;
  onNavigate: (path: string) => void;
  backPath?: string;
  backLabel?: string;
  children: ReactNode;
}

export function AuthPortalShell({
  portal,
  onNavigate,
  backPath = '/',
  backLabel = 'Back to homepage',
  children,
}: AuthPortalShellProps) {
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    let active = true;
    const loadReviews = async () => {
      try {
        const snap = await getDocs(
          query(collection(db, 'reviews'), where('status', '==', 'published'), limit(8)),
        );
        if (!active) return;
        const loaded = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }) as ReviewItem)
          .sort((a, b) => {
            const featDiff = Number(Boolean(b.featuredOnHomepage)) - Number(Boolean(a.featuredOnHomepage));
            if (featDiff !== 0) return featDiff;
            return b.rating - a.rating || (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0);
          });
        setReviews(loaded);
        setActiveIdx(0);
      } catch {
        if (active) setReviews([]);
      }
    };
    void loadReviews();
    return () => {
      active = false;
    };
  }, []);

  const currentReview = reviews.length > 0 ? reviews[activeIdx % reviews.length] : null;

  return (
    <div className="min-h-screen w-full flex flex-col lg:grid lg:grid-cols-[minmax(0,1.06fr)_minmax(0,0.94fr)] bg-[#04070E] text-[#F8FAFC] overflow-x-clip">
      {/* LEFT COLUMN — Brand, Headline, 4 Green Feature Highlights, Approved Review / Standards */}
      <aside className="auth-geo-left relative order-2 lg:order-1 flex flex-col justify-between px-6 sm:px-10 lg:px-12 xl:px-16 py-10 lg:py-12 border-t lg:border-t-0 lg:border-r border-white/[0.08] overflow-hidden">
        {/* Crisp geometric line accent SVG (Doppler-inspired) */}
        <svg
          aria-hidden="true"
          viewBox="0 0 600 600"
          className="pointer-events-none absolute -top-24 -right-28 w-[420px] h-[420px] text-[#22C55E]/[0.09]"
          fill="none"
        >
          <polygon points="300,30 560,180 560,420 300,570 40,420 40,180" stroke="currentColor" strokeWidth="1" />
          <polygon points="300,95 505,212 505,388 300,505 95,388 95,212" stroke="currentColor" strokeWidth="1" />
          <polygon points="300,160 448,245 448,355 300,440 152,355 152,245" stroke="currentColor" strokeWidth="1" />
          <line x1="300" y1="30" x2="300" y2="570" stroke="currentColor" strokeWidth="0.75" />
          <line x1="40" y1="180" x2="560" y2="420" stroke="currentColor" strokeWidth="0.75" />
          <line x1="560" y1="180" x2="40" y2="420" stroke="currentColor" strokeWidth="0.75" />
        </svg>

        <div className="relative z-10 space-y-8 lg:space-y-10 max-w-xl">
          {/* Top Brand Header (desktop) */}
          <div className="hidden lg:flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22C55E] rounded-lg cursor-pointer"
            >
              <BrandMark variant="public" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate(backPath)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] transition-colors whitespace-nowrap cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {backLabel}
            </button>
          </div>

          {/* Portal Eyebrow + Headline + Description */}
          <div className="space-y-4">
            <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider uppercase text-[#4ADE80]">
              {portal.id === 'client' ? (
                <ShieldCheck className="w-4 h-4 shrink-0" />
              ) : (
                <Lock className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{portal.eyebrow}</span>
            </div>

            <h2 className="font-heading text-2xl sm:text-3xl xl:text-[2.15rem] font-bold tracking-tight text-[#F8FAFC] leading-[1.18]">
              {portal.heroHeadline}
            </h2>

            <p className="text-sm sm:text-[15px] text-[#94A3B8] leading-relaxed">
              {portal.heroDescription}
            </p>
          </div>

          {/* 4 Feature Highlights with Green Indicators */}
          <ul className="space-y-4" aria-label="Platform highlights">
            {portal.features.map((feat) => (
              <li key={feat.title} className="flex items-start gap-3.5">
                <span
                  aria-hidden="true"
                  className="mt-0.5 w-6 h-6 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/35 text-[#4ADE80] flex items-center justify-center shrink-0"
                >
                  <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#F8FAFC] leading-snug">
                    {feat.title}
                  </p>
                  <p className="text-xs sm:text-[13px] text-[#94A3B8] leading-relaxed mt-0.5">
                    {feat.description}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        {/* Bottom Testimonial / Verified Standards Section */}
        <div className="relative z-10 mt-10 pt-8 max-w-xl">
          {currentReview ? (
            <div className="rounded-2xl bg-[#0B1322]/75 backdrop-blur-md border border-white/[0.09] p-5 sm:p-6 space-y-3.5 shadow-[0_18px_40px_-24px_rgba(0,0,0,0.8)]">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1" aria-label={`Rated ${currentReview.rating} out of 5 stars`}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Star
                      key={n}
                      className={`w-3.5 h-3.5 ${
                        n <= currentReview.rating
                          ? 'text-[#84CC16] fill-[#84CC16]'
                          : 'text-[#334155]'
                      }`}
                    />
                  ))}
                  <span className="ml-2 text-[11px] font-medium text-[#94A3B8] tabular-nums">
                    {currentReview.rating}.0 / 5
                  </span>
                </div>
                {reviews.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setActiveIdx((idx) => (idx + 1) % reviews.length)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4ADE80] hover:text-[#86EFAC] transition-colors cursor-pointer"
                  >
                    Next review
                    <ChevronRight className="w-3 h-3" />
                  </button>
                )}
              </div>

              <blockquote className="text-sm text-[#E2E8F0] leading-relaxed">
                “{currentReview.body}”
              </blockquote>

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.07]">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#F8FAFC] truncate">
                    {currentReview.authorName}
                  </p>
                  <p className="text-[11px] text-[#94A3B8] truncate">
                    {currentReview.authorRole || 'Verified Client'}
                  </p>
                </div>
                <span className="text-[11px] font-medium text-[#4ADE80] shrink-0">
                  Verified Review
                </span>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-[#0B1322]/70 backdrop-blur-md border border-white/[0.09] p-5 sm:p-6 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#4ADE80]">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Verified Platform Standards</span>
              </div>
              <p className="text-xs sm:text-[13px] text-[#CBD5E1]/90 leading-relaxed">
                Every review displayed on TASKPAY.COM is submitted by a verified client and approved by moderation before publication. No fabricated testimonials or guaranteed earnings claims are shown.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('/#client-reviews')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#4ADE80] hover:text-[#86EFAC] transition-colors cursor-pointer"
              >
                Explore Client Reviews
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Legal links */}
          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#64748B]">
            <button
              type="button"
              onClick={() => onNavigate('/terms')}
              className="hover:text-[#CBD5E1] transition-colors cursor-pointer"
            >
              Terms of Service
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onNavigate('/privacy')}
              className="hover:text-[#CBD5E1] transition-colors cursor-pointer"
            >
              Privacy Policy
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onNavigate('/policies')}
              className="hover:text-[#CBD5E1] transition-colors cursor-pointer"
            >
              Policies Centre
            </button>
          </div>
        </div>
      </aside>

      {/* RIGHT COLUMN — Dark Geometric Auth Panel */}
      <main className="auth-geo-right relative order-1 lg:order-2 flex flex-col min-h-[100svh] lg:min-h-screen px-4 sm:px-8 lg:px-10 xl:px-14 py-6 lg:py-10 overflow-hidden">
        {/* Subtle geometric orbital corner line art */}
        <svg
          aria-hidden="true"
          viewBox="0 0 400 400"
          className="pointer-events-none absolute -bottom-24 -right-24 w-[360px] h-[360px] text-white/[0.04]"
          fill="none"
        >
          <circle cx="200" cy="200" r="185" stroke="currentColor" strokeWidth="1" />
          <circle cx="200" cy="200" r="130" stroke="currentColor" strokeWidth="1" />
          <circle cx="200" cy="200" r="76" stroke="currentColor" strokeWidth="1" />
          <line x1="200" y1="0" x2="200" y2="400" stroke="currentColor" strokeWidth="0.75" />
          <line x1="0" y1="200" x2="400" y2="200" stroke="currentColor" strokeWidth="0.75" />
        </svg>

        {/* Mobile / Tablet compact top bar */}
        <div className="relative z-10 flex lg:hidden items-center justify-between gap-3 mb-6">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22C55E] rounded-lg cursor-pointer"
          >
            <BrandMark variant="public" size="sm" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate(backPath)}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-lg cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {backLabel}
          </button>
        </div>

        {/* Centered Form Card */}
        <div className="relative z-10 flex-1 flex flex-col items-center justify-center">
          <div className="w-full max-w-[440px]">
            <div className="rounded-2xl bg-[#0B1220]/75 backdrop-blur-xl border border-white/[0.1] p-6 sm:p-8 shadow-[0_28px_70px_-30px_rgba(0,0,0,0.9),inset_0_1px_rgba(255,255,255,0.08)]">
              {children}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
