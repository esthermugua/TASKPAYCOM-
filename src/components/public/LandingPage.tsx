import { useEffect, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { ArrowRight, Check, Play, ShieldCheck, Star, Wallet, X } from 'lucide-react';
import { db } from '../../lib/firebase';
import { BRAND, MEDIA, PLANS, type PlanTier } from '../../config/brand';
import { DEFAULT_PLATFORM_SETTINGS, loadPlatformSettings } from '../../lib/settings';
import type { PlatformSettings, ReviewItem } from '../../types';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';
import { MediaFrame } from '../MediaFrame';
import { formatUsd } from '../../lib/format';

interface LandingPageProps {
  onOpenAuth: () => void;
  onOpenRegister?: () => void;
  onEnterPortal?: () => void;
  onNavigate?: (path: string) => void;
  isAuthenticated: boolean;
}

export function LandingPage({
  onOpenAuth,
  onOpenRegister,
  onEnterPortal,
  onNavigate,
  isAuthenticated,
}: LandingPageProps) {
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [settings, setSettings] = useState<PlatformSettings>({ ...DEFAULT_PLATFORM_SETTINGS });
  const [billing, setBilling] = useState<'monthly' | 'quarterly'>('monthly');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const loadPublicData = async () => {
      try {
        const [revSnap, loadedSettings] = await Promise.all([
          getDocs(
            query(
              collection(db, 'reviews'),
              where('status', '==', 'published'),
              limit(6),
            ),
          ),
          loadPlatformSettings(),
        ]);
        if (active) {
          setReviews(revSnap.docs.map((d) => d.data() as ReviewItem));
          setSettings(loadedSettings);
        }
      } catch {
        // Keep empty state cleanly if no public reviews yet
      }
    };
    void loadPublicData();
    return () => {
      active = false;
    };
  }, []);

  const primaryAction = isAuthenticated && onEnterPortal ? onEnterPortal : onOpenAuth;
  const registerAction = isAuthenticated && onEnterPortal ? onEnterPortal : (onOpenRegister || onOpenAuth);
  const primaryLabel = isAuthenticated ? 'Open Workspace' : 'Client Portal';
  const planOrder: PlanTier[] = ['starter', 'growth', 'pro'];

  return (
    <div className="min-h-screen flex flex-col bg-[#050A12] text-[#F8FAFC] relative overflow-x-clip">
      <AmbientBackdrop />

      {/* Top Bar Contract: 3 zones, exact glass-nav */}
      <header className="sticky top-0 z-40 glass-nav h-16">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
          <a href="#top" className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D98B] rounded-lg">
            <BrandMark />
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#CBD5E1]/85">
            <a href="#how-it-works" className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0">
              How It Works
            </a>
            <a href="#plans" className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0">
              Plans
            </a>
            <a href="#payouts" className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0">
              Payouts
            </a>
            <a href="#reviews" className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0">
              Reviews
            </a>
            {onNavigate && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('/about')}
                  className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  About
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/faq')}
                  className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  FAQ
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/contact')}
                  className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Contact
                </button>
              </>
            )}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={primaryAction}
              className="cta-emerald-glow px-4 py-2 rounded-xl bg-[#00D98B] text-[#050A12] text-sm font-semibold hover:bg-[#0BE897] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {primaryLabel}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="md:hidden p-2 text-[#CBD5E1] hover:bg-white/5 rounded-lg cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <span className="block w-5 h-0.5 bg-[#CBD5E1] shadow-[0_6px_0_#cbd5e1,0_-6px_0_#cbd5e1]" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden bg-[#080F1B]/95 backdrop-blur-xl border-b border-white/[0.08] px-6 py-4 flex flex-col gap-3 text-sm font-medium text-[#CBD5E1]">
            <a href="#how-it-works" onClick={() => setMobileMenuOpen(false)} className="py-1.5 hover:text-[#F8FAFC]">How It Works</a>
            <a href="#plans" onClick={() => setMobileMenuOpen(false)} className="py-1.5 hover:text-[#F8FAFC]">Plans</a>
            <a href="#payouts" onClick={() => setMobileMenuOpen(false)} className="py-1.5 hover:text-[#F8FAFC]">Payouts</a>
            <a href="#reviews" onClick={() => setMobileMenuOpen(false)} className="py-1.5 hover:text-[#F8FAFC]">Reviews</a>
            {onNavigate && (
              <>
                <button type="button" onClick={() => { setMobileMenuOpen(false); onNavigate('/about'); }} className="text-left py-1.5 hover:text-[#F8FAFC] cursor-pointer">About</button>
                <button type="button" onClick={() => { setMobileMenuOpen(false); onNavigate('/faq'); }} className="text-left py-1.5 hover:text-[#F8FAFC] cursor-pointer">FAQ</button>
                <button type="button" onClick={() => { setMobileMenuOpen(false); onNavigate('/help'); }} className="text-left py-1.5 hover:text-[#F8FAFC] cursor-pointer">Help Center</button>
                <button type="button" onClick={() => { setMobileMenuOpen(false); onNavigate('/contact'); }} className="text-left py-1.5 hover:text-[#F8FAFC] cursor-pointer">Contact &amp; Support</button>
              </>
            )}
          </div>
        )}
      </header>

      {(settings.maintenanceMode || settings.announcement?.trim()) && (
        <div className="relative z-20 border-b border-white/[0.08] bg-[#080F1B]/85 backdrop-blur-md">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 text-center text-xs font-medium text-[#CBD5E1]">
            {settings.maintenanceMode
              ? 'Platform maintenance is currently active. Some operations may be temporarily paused.'
              : settings.announcement}
          </div>
        </div>
      )}

      <main id="top" className="relative z-10 flex-1">
        {/* Hero Split */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-16 lg:pt-20 lg:pb-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-sm font-semibold text-[#00D98B] tracking-wide mb-4">
                Client Workplace &amp; Payout Platform
              </p>
              <h1 className="tp-hero-title text-[#F8FAFC] mb-5">
                Complete Tasks. Watch Videos. Earn Rewards.
              </h1>
              <p className="text-[15px] sm:text-[17px] text-[#CBD5E1]/85 leading-[1.65] max-w-xl mb-8">
                TASKPAYCOM gives registered clients a focused workplace to watch verified video campaigns, track every credit inside an immutable wallet ledger, and request Paystack payouts in USD, NGN, KES, or GHS.
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={registerAction}
                  className="cta-emerald-glow inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#00D98B] text-[#050A12] text-sm font-semibold hover:bg-[#0BE897] transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isAuthenticated ? 'Enter Client Dashboard' : 'Get an Account'}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <a
                  href="#plans"
                  className="glass-btn px-5 py-3 rounded-xl text-sm font-medium text-[#F8FAFC] transition-colors whitespace-nowrap"
                >
                  Compare Plans
                </a>
              </div>
              <p className="mt-6 text-xs text-[#94A3B8]">
                Dedicated Firebase backend · Paystack payout rails · Clients-only workspace
              </p>
            </div>

            <div className="lg:col-span-6 relative">
              <div
                className="tp-hero-halo pointer-events-none absolute -inset-4 rounded-3xl opacity-75"
                aria-hidden="true"
                style={{
                  background: 'radial-gradient(ellipse at 50% 45%, rgba(0, 217, 139, 0.16), rgba(56, 189, 248, 0.08) 45%, transparent 72%)',
                  filter: 'blur(32px)',
                }}
              />
              <div className="glass-panel relative h-full min-h-[300px] lg:min-h-[440px] rounded-2xl overflow-hidden p-2">
                <div className="relative h-full w-full rounded-xl overflow-hidden">
                  <MediaFrame
                    src={MEDIA.heroWorkspace}
                    alt="Sunlit modern TASKPAYCOM client workspace"
                    className="w-full h-full object-cover"
                    fallbackTitle="TASKPAYCOM Client Workplace"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#050A12]/90 via-[#050A12]/30 to-transparent flex items-end p-6">
                    <div>
                      <p className="text-xs font-semibold text-[#00D98B] mb-1">Daily Campaign Workspace</p>
                      <p className="font-heading text-lg font-semibold text-[#F8FAFC] leading-snug">
                        Watch sessions verified before crediting · Instant wallet history
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 4-column transparent metrics strip */}
          <div className="mt-14 pt-8 border-t border-white/[0.08] grid grid-cols-2 lg:grid-cols-4 gap-8">
            <div>
              <p className="text-2xl lg:text-3xl font-bold text-[#F8FAFC] tabular-nums">{formatUsd(settings.minWithdrawalUsd)}</p>
              <p className="text-sm text-[#94A3B8] mt-1">Minimum withdrawal equivalent</p>
            </div>
            <div>
              <p className="text-2xl lg:text-3xl font-bold text-[#38BDF8] tabular-nums">4 Currencies</p>
              <p className="text-sm text-[#94A3B8] mt-1">USD, NGN, KES &amp; GHS wallet display</p>
            </div>
            <div>
              <p className="text-2xl lg:text-3xl font-bold text-[#F8FAFC] tabular-nums">Up to 35/day</p>
              <p className="text-sm text-[#94A3B8] mt-1">Verified videos on Pro accounts</p>
            </div>
            <div>
              <p className="text-2xl lg:text-3xl font-bold text-[#00D98B] tabular-nums">1.85x</p>
              <p className="text-sm text-[#94A3B8] mt-1">Maximum campaign reward multiplier</p>
            </div>
          </div>
        </section>

        {/* How It Works — Glass Band + Asymmetric Bento Grid */}
        <section id="how-it-works" className="glass-band py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mb-12">
              <p className="text-sm font-semibold text-[#00D98B] mb-2">How TASKPAYCOM Works</p>
              <h2 className="tp-section-title text-[#F8FAFC]">
                Four clear steps from sign-up to verified payout
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 glass-card rounded-2xl p-8 flex flex-col justify-between">
                <div>
                  <h3 className="tp-card-title text-[#F8FAFC] mb-3">01. Complete Client Onboarding</h3>
                  <p className="text-sm text-[#CBD5E1]/80 leading-relaxed max-w-xl mb-6">
                    Every client finishes a one-time onboarding profile storing display identity, preferred wallet currency, and isolated payout banking details before accessing sponsored video campaigns.
                  </p>
                </div>
                <div className="aspect-[16/7] rounded-xl overflow-hidden border border-white/[0.08] bg-[#080F1B]">
                  <MediaFrame
                    src={MEDIA.thumbFintech}
                    alt="Digital payment card and mobile banking setup"
                    className="w-full h-full object-cover"
                    fallbackTitle="Verified Payout Onboarding"
                  />
                </div>
              </div>

              <div className="glass-card rounded-2xl p-8 flex flex-col justify-between">
                <div>
                  <div className="w-10 h-10 rounded-xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] flex items-center justify-center mb-5">
                    <Play className="w-5 h-5" />
                  </div>
                  <h3 className="tp-card-title text-[#F8FAFC] mb-3">02. Watch Verified Video Campaigns</h3>
                  <p className="text-sm text-[#CBD5E1]/80 leading-relaxed mb-6">
                    Open any assigned campaign across Fintech, Commerce, Wellness, or Mobility. Our playback timer tracks active viewing and blocks skipping until completion is confirmed.
                  </p>
                </div>
                <p className="text-xs text-[#94A3B8] border-t border-white/[0.08] pt-4">
                  Deduplicated daily proof records prevent double-claiming
                </p>
              </div>

              <div className="glass-card rounded-2xl p-8 flex flex-col justify-between">
                <div>
                  <div className="w-10 h-10 rounded-xl bg-[#38BDF8]/12 border border-[#38BDF8]/25 text-[#38BDF8] flex items-center justify-center mb-5">
                    <Wallet className="w-5 h-5" />
                  </div>
                  <h3 className="tp-card-title text-[#F8FAFC] mb-3">03. Immutable Wallet Ledger</h3>
                  <p className="text-sm text-[#CBD5E1]/80 leading-relaxed">
                    Every video credit, withdrawal hold, refund, and subscription upgrade writes an auditable ledger entry showing reference ID, currency, timestamp, and settlement status.
                  </p>
                </div>
              </div>

              <div id="payouts" className="lg:col-span-2 glass-card rounded-2xl p-8 flex flex-col md:flex-row gap-8 items-start md:items-center justify-between">
                <div className="max-w-lg">
                  <div className="w-10 h-10 rounded-xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 text-[#C4B5FD] flex items-center justify-center mb-4">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <h3 className="tp-card-title text-[#F8FAFC] mb-3">04. Paystack Withdrawals &amp; Finance Review</h3>
                  <p className="text-sm text-[#CBD5E1]/80 leading-relaxed">
                    Submit withdrawal requests to your bank account or mobile money wallet anytime your balance reaches {formatUsd(settings.minWithdrawalUsd)}. Super Admin Finance approves, processes, or refunds rejected requests atomically.
                  </p>
                </div>
                <div className="w-full md:w-56 shrink-0 border-t md:border-t-0 md:border-l border-white/[0.08] pt-5 md:pt-0 md:pl-8 space-y-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-[#94A3B8]">Starter</span>
                    <span className="font-medium text-[#F8FAFC]">48h window</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#94A3B8]">Growth</span>
                    <span className="font-medium text-[#38BDF8]">24h window</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#94A3B8]">Pro</span>
                    <span className="font-medium text-[#00D98B]">Same-day review</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Membership Plans */}
        <section id="plans" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
            <div className="max-w-xl">
              <p className="text-sm font-semibold text-[#38BDF8] mb-2">Membership Tiers</p>
              <h2 className="tp-section-title text-[#F8FAFC]">
                Built for steady daily volume or higher-tier campaigns
              </h2>
            </div>

            <div className="inline-flex items-center gap-1 p-1 glass-surface rounded-xl self-start">
              <button
                type="button"
                onClick={() => setBilling('monthly')}
                className={`px-4 py-1.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  billing === 'monthly' ? 'bg-[#00D98B] text-[#050A12] font-semibold' : 'text-[#CBD5E1] hover:text-[#F8FAFC]'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBilling('quarterly')}
                className={`px-4 py-1.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  billing === 'quarterly' ? 'bg-[#00D98B] text-[#050A12] font-semibold' : 'text-[#CBD5E1] hover:text-[#F8FAFC]'
                }`}
              >
                Quarterly
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {planOrder.map((tierId) => {
              const plan = PLANS[tierId];
              const price =
                tierId === 'starter'
                  ? settings.freeRegistration ? 0 : settings.registrationFeeUsd
                  : tierId === 'growth'
                    ? billing === 'monthly' ? settings.growthMonthlyUsd : settings.growthQuarterlyUsd
                    : billing === 'monthly' ? settings.proMonthlyUsd : settings.proQuarterlyUsd;
              const isFeatured = tierId === 'growth';
              return (
                <div
                  key={plan.id}
                  className={`rounded-2xl p-8 flex flex-col justify-between ${
                    isFeatured
                      ? 'glass-panel border-[#00D98B]/40 shadow-[0_0_40px_-16px_rgba(0,217,139,0.4)]'
                      : 'glass-card'
                  }`}
                >
                  <div>
                    <div className="mb-6">
                      <h3 className="tp-card-title text-[#F8FAFC]">{plan.name}</h3>
                      <p className="text-sm mt-1 text-[#94A3B8]">{plan.audience}</p>
                    </div>
                    <div className="mb-6 flex items-baseline gap-1.5">
                      <span className="text-4xl font-bold text-[#F8FAFC] tabular-nums">
                        ${price}
                      </span>
                      <span className="text-sm text-[#94A3B8]">
                        {price === 0 ? 'free forever' : billing === 'monthly' ? '/ month' : '/ quarter'}
                      </span>
                    </div>
                    <ul className="space-y-3 text-sm mb-8 border-t border-white/[0.08] pt-6 text-[#CBD5E1]/90">
                      {plan.limits.map((line) => (
                        <li key={line} className="flex items-start gap-2.5">
                          <Check className={`w-4 h-4 shrink-0 mt-0.5 ${isFeatured ? 'text-[#00D98B]' : 'text-[#38BDF8]'}`} />
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={registerAction}
                    className={`w-full py-2.5 px-4 text-sm font-semibold rounded-xl transition-all cursor-pointer whitespace-nowrap ${
                      isFeatured
                        ? 'cta-emerald-glow bg-[#00D98B] text-[#050A12] hover:bg-[#0BE897]'
                        : 'glass-btn text-[#F8FAFC]'
                    }`}
                  >
                    {tierId === 'starter' ? 'Create Free Account' : `Choose ${plan.name}`}
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Client Reviews */}
        <section id="reviews" className="glass-band py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-12">
              <div className="max-w-xl">
                <p className="text-sm font-semibold text-[#C4B5FD] mb-2">Verified Client Feedback</p>
                <h2 className="tp-section-title text-[#F8FAFC]">
                  Reviews moderated directly by TASKPAYCOM
                </h2>
              </div>
              <button
                type="button"
                onClick={primaryAction}
                className="text-sm font-medium text-[#00D98B] underline underline-offset-4 hover:text-[#0BE897] cursor-pointer self-start md:self-auto"
              >
                Submit a review after signing in
              </button>
            </div>

            {reviews.length === 0 ? (
              <div className="glass-panel rounded-2xl p-10 text-center">
                <p className="text-base font-semibold text-[#F8FAFC] mb-2">No published reviews yet</p>
                <p className="text-sm text-[#94A3B8] max-w-md mx-auto">
                  Every client review goes through Super Admin moderation before appearing on this page. Sign in to submit the first verified review.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {reviews.map((rev) => (
                  <article key={rev.id} className="glass-card rounded-2xl p-6 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center gap-0.5 text-amber-400 mb-3" aria-label={`${rev.rating} out of 5 stars`}>
                        {Array.from({ length: rev.rating }).map((_, idx) => (
                          <Star key={idx} className="w-4 h-4 fill-current" />
                        ))}
                      </div>
                      <h3 className="text-base font-semibold text-[#F8FAFC] mb-2">{rev.title}</h3>
                      <p className="text-sm text-[#CBD5E1]/80 leading-relaxed mb-6">{rev.body}</p>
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
        </section>
      </main>

      {/* Quiet Footer matching bg-[#080F1B]/55 */}
      <footer className="relative z-10 bg-[#080F1B]/55 backdrop-blur-xl border-t border-white/[0.08] py-12 text-[#94A3B8]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div>
            <BrandMark />
            <p className="text-xs text-[#94A3B8] mt-3 max-w-sm">
              Independent client task rewards, video campaigns, Paystack withdrawals, and administration platform.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs">
            <a href="#how-it-works" className="hover:text-[#F8FAFC] transition-colors">How It Works</a>
            <a href="#plans" className="hover:text-[#F8FAFC] transition-colors">Plans</a>
            <a href="#payouts" className="hover:text-[#F8FAFC] transition-colors">Payouts</a>
            <a href="#reviews" className="hover:text-[#F8FAFC] transition-colors">Reviews</a>
            {onNavigate && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('/about')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer"
                >
                  About
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/faq')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer"
                >
                  FAQ
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/help')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer"
                >
                  Help
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/guidelines')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer"
                >
                  Guidelines
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/contact')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer"
                >
                  Contact
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/terms')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer"
                >
                  Terms
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/privacy')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer"
                >
                  Privacy
                </button>
              </>
            )}
            <span className="text-[#64748B]">© {new Date().getFullYear()} {BRAND.name}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
