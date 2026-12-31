import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  ChevronDown,
  Compass,
  CreditCard,
  Eye,
  Headphones,
  HelpCircle,
  Mail,
  MessageSquareWarning,
  PlayCircle,
  Share2,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react';
import { BRAND } from '../../config/brand';
import { DEFAULT_PLATFORM_SETTINGS, loadPlatformSettings } from '../../lib/settings';
import type { PlatformSettings } from '../../types';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';
import { PublicFooter } from './PublicFooter';

export type InfoPageType = 'about' | 'contact' | 'faq' | 'help' | 'guidelines';

interface InfoPageProps {
  pageType: InfoPageType;
  isAuthenticated: boolean;
  onNavigate: (path: string) => void;
  onOpenAuth: () => void;
  onEnterPortal?: () => void;
}

interface FaqItem {
  q: string;
  a: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    q: 'How do I create a TASKPAYCOM client account?',
    a: 'Select "Continue with Google" on the unified login portal. After your verified Google identity is confirmed, new client accounts complete a one-time onboarding profile covering legal name, contact details, location, username, preferred currency, payout destination, and policy acceptance.',
  },
  {
    q: 'Are there separate login pages for Staff, Admins, or Super Admins?',
    a: 'No. Every account uses the single TASKPAYCOM login portal. Your role and permissions are verified strictly against trusted Firestore records after authentication, and you are routed automatically to your assigned workplace.',
  },
  {
    q: 'How does video watching and reward verification work?',
    a: 'Open any eligible campaign from your Client Workplace. The built-in playback timer tracks active viewing and blocks reward claims until the full campaign duration finishes. Daily completion records prevent duplicate claims for the same task on the same date.',
  },
  {
    q: 'What is the wallet ledger and supported currencies?',
    a: 'Every reward credit, deposit, withdrawal hold, refund, and subscription record is stored inside your wallet history with a reference ID, timestamp, and status. Balances may be displayed in USD, NGN, KES, or GHS.',
  },
  {
    q: 'How are deposits and premium memberships handled?',
    a: 'Deposits and Growth/Pro membership payments are submitted with Paystack references. Requests remain pending until verified against Paystack or approved by authorized Finance operations — wallet balances are never credited automatically from client-side callbacks.',
  },
  {
    q: 'When can I request a withdrawal?',
    a: 'You may request a payout to your bank account or mobile money wallet once your available balance meets the active minimum withdrawal threshold configured by the Super Admin. Rejected requests return the held amount back to your available balance.',
  },
  {
    q: 'How do I submit a complaint or reach support?',
    a: 'Sign in and open the Reviews & Support section in your workplace to submit a categorized ticket with priority and details. Staff and Admin teams track, reply to, and resolve tickets directly in the system.',
  },
  {
    q: 'How are public reviews moderated?',
    a: 'Submitted client reviews enter a pending queue first. Authorized moderators review submissions before publishing them on the public homepage. TASKPAYCOM does not publish fabricated ratings or testimonials.',
  },
];

const GUIDELINE_SECTIONS = [
  {
    title: '1. Accurate Identity & One Account Policy',
    body: 'Register using your real legal name and a single verified Google account. Match your payout account name to your registered profile to prevent withdrawal delays during finance review.',
  },
  {
    title: '2. Honest Campaign Participation',
    body: 'Watch sponsored video campaigns attentively for the full required duration. Automated scripts, tab-bypass tools, VPN spoofing, or attempts to duplicate completion records violate platform rules and lead to suspension.',
  },
  {
    title: '3. Genuine Financial References',
    body: 'Submit only authentic Paystack transaction references for deposits or membership upgrades. Reused, altered, or fabricated payment references result in rejection and account compliance review.',
  },
  {
    title: '4. Respectful Reviews & Support Tickets',
    body: 'Keep public reviews factual and constructive. When filing complaints, include clear reference IDs and concise descriptions so Support and Finance can resolve the issue accurately. Abusive language toward staff is not tolerated.',
  },
  {
    title: '5. Security & Role Boundaries',
    body: 'Do not attempt to access endpoints, collections, or workplaces outside your assigned role. Report suspected security issues or unauthorized account access immediately through the Support email listed on the Contact page.',
  },
];

const HELP_TOPICS = [
  {
    title: 'Getting Started & Onboarding',
    body: 'Sign in via the unified portal, verify your Google email, fill out your profile (legal name, phone, country, county/region, city, username), pick your currency, add your payout destination, and accept the Terms & Privacy Policy.',
  },
  {
    title: 'Daily Video Quotas',
    body: 'Starter, Growth, and Pro tiers set different daily task limits and reward multipliers. Your remaining quota resets daily and displays directly inside your Client Dashboard and Video Tasks page.',
  },
  {
    title: 'Deposits & Balance Reconciliation',
    body: 'If a Paystack deposit or subscription payment stays pending, confirm the exact reference ID from your payment receipt and attach it to a Support ticket under the "Subscription" or "Payout" category.',
  },
  {
    title: 'Withdrawals & Payout Windows',
    body: 'Ensure your bank name, account holder name, and account or mobile money number are up to date under Profile & Security before requesting a payout. Track status changes (pending, approved, processing, paid, rejected) inside Wallet & Payouts.',
  },
  {
    title: 'Account Status Messages',
    body: 'If you see a pending, suspended, or disabled status screen after signing in, your account requires administrative review. Contact support with your registered email address for assistance.',
  },
];

const ABOUT_OFFERINGS = [
  {
    title: 'Digital Services',
    body: 'Explore available digital services and submit service requests through a convenient online platform.',
    icon: Briefcase,
    accent: 'text-[#00D98B] bg-[#00D98B]/12 border-[#00D98B]/25',
  },
  {
    title: 'Sponsored Video Campaigns',
    body: 'Discover eligible sponsored video campaigns, participate according to campaign requirements and view the status of your participation.',
    icon: PlayCircle,
    accent: 'text-[#38BDF8] bg-[#38BDF8]/12 border-[#38BDF8]/25',
  },
  {
    title: 'Digital Wallet',
    body: 'View your account balance, review transaction history and monitor payment activities from your personal workplace.',
    icon: Wallet,
    accent: 'text-[#00D98B] bg-[#00D98B]/12 border-[#00D98B]/25',
  },
  {
    title: 'Convenient Payments',
    body: 'Access available payment options and receive transaction confirmations for successfully processed payments.',
    icon: CreditCard,
    accent: 'text-[#38BDF8] bg-[#38BDF8]/12 border-[#38BDF8]/25',
  },
  {
    title: 'Referral Opportunities',
    body: 'Participate in eligible referral programmes and monitor qualifying referrals and applicable rewards.',
    icon: Share2,
    accent: 'text-[#00D98B] bg-[#00D98B]/12 border-[#00D98B]/25',
  },
  {
    title: 'Dedicated Customer Support',
    body: 'Get assistance, submit complaints, ask questions and follow up on issues through our customer support channels.',
    icon: Headphones,
    accent: 'text-[#38BDF8] bg-[#38BDF8]/12 border-[#38BDF8]/25',
  },
];

const ABOUT_COMMITMENTS = [
  {
    title: 'Transparency',
    body: 'We aim to display applicable prices, charges, payment requirements and service conditions before clients proceed.',
    icon: Eye,
  },
  {
    title: 'Convenience',
    body: 'We bring essential digital services and account management features together in one accessible workplace.',
    icon: Compass,
  },
  {
    title: 'Accountability',
    body: 'Clients can review their transaction records, service requests and relevant account activities.',
    icon: ShieldCheck,
  },
  {
    title: 'Customer Experience',
    body: 'We continuously work to improve accessibility, communication and the overall experience of using TASKPAY.COM.',
    icon: Sparkles,
  },
];

export function InfoPage({
  pageType,
  isAuthenticated,
  onNavigate,
  onOpenAuth,
  onEnterPortal,
}: InfoPageProps) {
  const [settings, setSettings] = useState<PlatformSettings>({ ...DEFAULT_PLATFORM_SETTINGS });
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  useEffect(() => {
    let active = true;
    void loadPlatformSettings().then((loaded) => {
      if (active) setSettings(loaded);
    });
    return () => {
      active = false;
    };
  }, []);

  const primaryAction = isAuthenticated && onEnterPortal ? onEnterPortal : onOpenAuth;
  const primaryLabel = isAuthenticated ? 'Open Workspace' : 'Sign In / Register';

  const metaByType: Record<InfoPageType, { kicker: string; title: string; subtitle: string }> = {
    about: {
      kicker: 'ABOUT TASKPAY.COM',
      title: 'Your Digital Workplace. One Platform. More Possibilities.',
      subtitle: 'A modern digital platform designed to make accessing services, participating in digital opportunities and managing your account easier.',
    },
    contact: {
      kicker: 'Contact & Support',
      title: `Reach the ${BRAND.publicName} Support & Operations Team`,
      subtitle: 'Use the in-app ticket desk for account-linked complaints, or email our operations team directly.',
    },
    faq: {
      kicker: 'Frequently Asked Questions',
      title: 'Clear answers about accounts, tasks, videos, wallets, and payouts',
      subtitle: `Straightforward policies covering how ${BRAND.publicName} operates across every module.`,
    },
    help: {
      kicker: 'Help Center',
      title: `Step-by-step guidance for using your ${BRAND.publicName} workplace`,
      subtitle: 'Quick reference guides for onboarding, tasks, campaigns, Paystack payments, and withdrawals.',
    },
    guidelines: {
      kicker: 'Community Guidelines',
      title: 'Fair participation and platform integrity standards',
      subtitle: `Rules that protect honest clients, advertisers, and financial accuracy across ${BRAND.publicName}.`,
    },
  };

  const meta = metaByType[pageType];

  const navLinks: Array<{ label: string; path: string; type?: InfoPageType }> = [
    { label: 'About', path: '/about', type: 'about' },
    { label: 'FAQ', path: '/faq', type: 'faq' },
    { label: 'Help', path: '/help', type: 'help' },
    { label: 'Guidelines', path: '/guidelines', type: 'guidelines' },
    { label: 'Contact', path: '/contact', type: 'contact' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#050A12] text-[#F8FAFC] relative overflow-x-clip">
      <AmbientBackdrop />

      <header className="sticky top-0 z-30 glass-nav h-16">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D98B] rounded-lg cursor-pointer"
          >
            <BrandMark variant="public" />
          </button>

          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-[#CBD5E1]/85">
            {navLinks.map((link) => (
              <button
                key={link.path}
                type="button"
                onClick={() => onNavigate(link.path)}
                className={`transition-colors whitespace-nowrap cursor-pointer ${
                  pageType === link.type ? 'text-[#00D98B]' : 'hover:text-[#F8FAFC]'
                }`}
              >
                {link.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Home
            </button>
            <button
              type="button"
              onClick={primaryAction}
              className="cta-emerald-glow px-3.5 py-2 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold hover:bg-[#0BE897] transition-colors whitespace-nowrap cursor-pointer"
            >
              {primaryLabel}
            </button>
          </div>
        </div>
      </header>

      {pageType === 'about' ? (
        <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 space-y-14">
          {/* Hero Intro */}
          <section className="glass-panel rounded-3xl p-7 sm:p-12 border border-white/[0.08] relative overflow-hidden">
            <div className="absolute -top-24 -right-24 w-72 h-72 rounded-full bg-[#00D98B]/10 blur-3xl pointer-events-none" />
            <div className="relative max-w-3xl space-y-5">
              <p className="text-xs font-semibold text-[#00D98B] tracking-[0.18em] uppercase">
                ABOUT TASKPAY.COM
              </p>
              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-[#F8FAFC] leading-[1.12]">
                Your Digital Workplace. One Platform. More Possibilities.
              </h1>
              <p className="text-base sm:text-lg font-medium text-[#CBD5E1] leading-relaxed">
                A modern digital platform designed to make accessing services, participating in digital opportunities and managing your account easier.
              </p>
              <div className="space-y-3 text-sm sm:text-[15px] text-[#94A3B8] leading-relaxed max-w-2xl">
                <p>
                  TASKPAY.COM provides clients with a convenient digital workplace where they can explore available services, participate in eligible sponsored video campaigns, manage their transactions, view their account balances and access customer support.
                </p>
                <p>
                  Our goal is to provide a transparent, accessible and reliable experience where clients can manage their activities in one convenient place.
                </p>
              </div>
              <div className="pt-3 flex flex-wrap items-center gap-3">
                {isAuthenticated && onEnterPortal ? (
                  <button
                    type="button"
                    onClick={onEnterPortal}
                    className="cta-emerald-glow inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-[#84CC16] to-[#00D98B] text-[#050A12] text-sm font-semibold hover:brightness-110 transition cursor-pointer"
                  >
                    Open Workspace
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onNavigate('/login?mode=register')}
                      className="cta-emerald-glow inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-[#84CC16] to-[#00D98B] text-[#050A12] text-sm font-semibold hover:brightness-110 transition cursor-pointer"
                    >
                      Create Your Client Account
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={onOpenAuth}
                      className="glass-btn px-6 py-3 rounded-xl text-sm font-semibold text-[#F8FAFC] hover:border-[#00D98B]/40 transition cursor-pointer"
                    >
                      Sign In
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>

          {/* What We Offer */}
          <section className="space-y-6">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#00D98B] tracking-[0.16em] uppercase">
                Services &amp; Features
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold text-[#F8FAFC] tracking-tight">
                What We Offer
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {ABOUT_OFFERINGS.map((item) => {
                const Icon = item.icon;
                return (
                  <article
                    key={item.title}
                    className="glass-card rounded-2xl p-6 border border-white/[0.08] hover:border-[#00D98B]/30 transition-colors flex flex-col gap-3"
                  >
                    <div
                      className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${item.accent}`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <h3 className="text-base font-semibold text-[#F8FAFC]">{item.title}</h3>
                    <p className="text-sm text-[#94A3B8] leading-relaxed">{item.body}</p>
                  </article>
                );
              })}
            </div>
          </section>

          {/* Our Commitment */}
          <section className="space-y-6">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#00D98B] tracking-[0.16em] uppercase">
                Standards
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold text-[#F8FAFC] tracking-tight">
                Our Commitment
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {ABOUT_COMMITMENTS.map((item) => {
                const Icon = item.icon;
                return (
                  <article
                    key={item.title}
                    className="rounded-2xl bg-[#080F1B]/85 border border-white/[0.08] p-5 space-y-3 hover:border-[#00D98B]/25 transition-colors"
                  >
                    <div className="w-9 h-9 rounded-xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] flex items-center justify-center">
                      <Icon className="w-4 h-4" />
                    </div>
                    <h3 className="text-sm font-semibold text-[#F8FAFC]">{item.title}</h3>
                    <p className="text-xs sm:text-[13px] text-[#94A3B8] leading-relaxed">
                      {item.body}
                    </p>
                  </article>
                );
              })}
            </div>
          </section>

          {/* Who Can Use & Our Vision */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <article className="lg:col-span-7 glass-card rounded-3xl p-7 sm:p-8 border border-white/[0.08] space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#38BDF8]/12 border border-[#38BDF8]/25 text-[#38BDF8] flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <h2 className="text-xl sm:text-2xl font-bold text-[#F8FAFC] tracking-tight">
                  Who Can Use TASKPAY.COM?
                </h2>
              </div>
              <div className="space-y-3 text-sm text-[#CBD5E1]/90 leading-relaxed">
                <p>
                  TASKPAY.COM is designed for clients who want to access digital services, participate in available campaigns and manage their platform activities online.
                </p>
                <p>
                  Clients can create an account, access their personal workplace and explore the services available to them.
                </p>
                <p className="text-[#94A3B8]">
                  Some services or platform features may require payment or additional eligibility conditions. Applicable requirements are displayed before access or payment.
                </p>
              </div>
            </article>

            <article className="lg:col-span-5 rounded-3xl p-7 sm:p-8 bg-gradient-to-br from-[#0A1A2B] via-[#081322] to-[#06181A] border border-[#00D98B]/20 flex flex-col justify-between gap-6">
              <div className="space-y-3">
                <p className="text-xs font-semibold text-[#00D98B] tracking-[0.16em] uppercase">
                  Looking Ahead
                </p>
                <h2 className="text-xl sm:text-2xl font-bold text-[#F8FAFC] tracking-tight">
                  Our Vision
                </h2>
                <p className="text-sm text-[#CBD5E1]/90 leading-relaxed">
                  To build a trusted and convenient digital workplace that makes online services, digital opportunities and account management more accessible.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-white/[0.08] text-xs font-medium">
                <button
                  type="button"
                  onClick={() => onNavigate('/faq')}
                  className="text-[#00D98B] hover:text-[#0BE897] cursor-pointer"
                >
                  Frequently Asked Questions →
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies')}
                  className="text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
                >
                  Legal &amp; Policies →
                </button>
              </div>
            </article>
          </section>

          {/* Get Started CTA */}
          <section className="glass-panel rounded-3xl p-8 sm:p-10 border border-[#00D98B]/20 text-center space-y-5">
            <div className="space-y-2 max-w-xl mx-auto">
              <h2 className="text-2xl sm:text-3xl font-bold text-[#F8FAFC] tracking-tight">
                Get Started
              </h2>
              <p className="text-sm sm:text-base text-[#94A3B8]">
                Discover what TASKPAY.COM has to offer.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {isAuthenticated && onEnterPortal ? (
                <button
                  type="button"
                  onClick={onEnterPortal}
                  className="cta-emerald-glow inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-[#84CC16] to-[#00D98B] text-[#050A12] text-sm font-semibold hover:brightness-110 transition cursor-pointer"
                >
                  Open Workspace
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigate('/login?mode=register')}
                    className="cta-emerald-glow inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-[#84CC16] to-[#00D98B] text-[#050A12] text-sm font-semibold hover:brightness-110 transition cursor-pointer"
                  >
                    Create Your Client Account
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="glass-btn px-6 py-3 rounded-xl text-sm font-semibold text-[#F8FAFC] hover:border-[#00D98B]/40 transition cursor-pointer"
                  >
                    Sign In
                  </button>
                </>
              )}
            </div>
            <div className="pt-5 border-t border-white/[0.08] space-y-1 text-xs text-[#94A3B8]">
              <p className="font-semibold text-[#F8FAFC] tracking-wide">TASKPAY.COM</p>
              <p>Work Smarter. Access Digital Services. Get More Done.</p>
              <p className="pt-1">
                <a
                  href={`mailto:${settings.supportEmail || BRAND.publicSupportEmail}`}
                  className="inline-flex items-center gap-1.5 text-[#00D98B] hover:text-[#0BE897]"
                >
                  <Mail className="w-3.5 h-3.5" />
                  {settings.supportEmail || BRAND.publicSupportEmail}
                </a>
              </p>
            </div>
          </section>
        </main>
      ) : (
      <main className="relative z-10 flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 space-y-8">
        <div className="glass-panel rounded-2xl p-6 sm:p-10 space-y-8">
          <header className="border-b border-white/[0.08] pb-6">
            <p className="text-xs font-semibold text-[#00D98B] tracking-wide uppercase mb-2">
              {meta.kicker}
            </p>
            <h1 className="tp-page-title text-[#F8FAFC]">{meta.title}</h1>
            <p className="text-sm text-[#94A3B8] mt-2 leading-relaxed">{meta.subtitle}</p>
          </header>

          {pageType === 'contact' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="glass-card rounded-2xl p-6 space-y-3">
                  <div className="w-10 h-10 rounded-xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] flex items-center justify-center">
                    <Mail className="w-5 h-5" />
                  </div>
                  <h2 className="tp-card-title text-[#F8FAFC]">Direct Support Email</h2>
                  <p className="text-xs text-[#94A3B8] leading-relaxed">
                    For general questions, account access issues, privacy requests, or pre-registration inquiries:
                  </p>
                  <a
                    href={`mailto:${settings.supportEmail || BRAND.publicSupportEmail}`}
                    className="inline-block text-sm font-semibold text-[#00D98B] underline underline-offset-4 hover:text-[#0BE897]"
                  >
                    {settings.supportEmail || BRAND.publicSupportEmail}
                  </a>
                </div>

                <div className="glass-card rounded-2xl p-6 space-y-3">
                  <div className="w-10 h-10 rounded-xl bg-[#38BDF8]/12 border border-[#38BDF8]/25 text-[#38BDF8] flex items-center justify-center">
                    <MessageSquareWarning className="w-5 h-5" />
                  </div>
                  <h2 className="tp-card-title text-[#F8FAFC]">Complaints &amp; Ticket Desk</h2>
                  <p className="text-xs text-[#94A3B8] leading-relaxed">
                    Already registered? Open a tracked complaint or payout inquiry inside your workplace so Staff and Finance can respond directly against your account UID.
                  </p>
                  <button
                    type="button"
                    onClick={primaryAction}
                    className="cta-emerald-glow inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold hover:bg-[#0BE897] cursor-pointer"
                  >
                    {isAuthenticated ? 'Open Support Desk' : 'Sign In to File a Ticket'}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="p-5 rounded-xl bg-[#080F1B]/70 border border-white/[0.08] text-xs text-[#94A3B8] leading-relaxed space-y-1.5">
                <p className="font-semibold text-[#F8FAFC]">What to include when reporting an issue</p>
                <p>1. Your registered email address (never send passwords or bank PINs).</p>
                <p>2. Relevant transaction or Paystack reference ID, if applicable.</p>
                <p>3. A brief description of the issue and the date it occurred.</p>
              </div>
            </div>
          )}

          {pageType === 'faq' && (
            <div className="space-y-3">
              {FAQ_ITEMS.map((item, idx) => {
                const open = openFaqIndex === idx;
                return (
                  <div
                    key={item.q}
                    className="rounded-xl bg-[#080F1B]/70 border border-white/[0.08] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaqIndex(open ? null : idx)}
                      aria-expanded={open}
                      className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 hover:bg-white/[0.02] transition-colors cursor-pointer"
                    >
                      <span className="text-sm font-semibold text-[#F8FAFC]">{item.q}</span>
                      <ChevronDown
                        className={`w-4 h-4 text-[#00D98B] shrink-0 transition-transform ${
                          open ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {open && (
                      <div className="px-5 pb-4 text-sm text-[#CBD5E1]/85 leading-relaxed border-t border-white/[0.06] pt-3">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
              <div className="pt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#94A3B8]">
                <span className="inline-flex items-center gap-1.5">
                  <HelpCircle className="w-3.5 h-3.5 text-[#00D98B]" />
                  Need more help?
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('/contact')}
                  className="text-[#00D98B] hover:text-[#0BE897] font-medium cursor-pointer"
                >
                  Contact Support →
                </button>
              </div>
            </div>
          )}

          {pageType === 'help' && (
            <div className="space-y-4">
              {HELP_TOPICS.map((topic) => (
                <section
                  key={topic.title}
                  className="p-5 rounded-xl bg-[#080F1B]/70 border border-white/[0.08] space-y-2"
                >
                  <h2 className="tp-card-title text-[#F8FAFC]">{topic.title}</h2>
                  <p className="text-sm text-[#CBD5E1]/85 leading-relaxed">{topic.body}</p>
                </section>
              ))}
              <div className="pt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('/faq')}
                  className="glass-btn px-4 py-2 rounded-xl text-xs font-medium text-[#F8FAFC] cursor-pointer"
                >
                  View FAQ
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/contact')}
                  className="cta-emerald-glow px-4 py-2 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold hover:bg-[#0BE897] cursor-pointer"
                >
                  Contact &amp; Support
                </button>
              </div>
            </div>
          )}

          {pageType === 'guidelines' && (
            <div className="space-y-5 text-sm text-[#CBD5E1]/90 leading-relaxed">
              {GUIDELINE_SECTIONS.map((sec) => (
                <section key={sec.title} className="space-y-1.5">
                  <h2 className="tp-card-title text-[#F8FAFC]">{sec.title}</h2>
                  <p>{sec.body}</p>
                </section>
              ))}
            </div>
          )}

        </div>
      </main>
      )}

      <div className="relative z-10">
        <PublicFooter onNavigate={onNavigate} supportEmail={settings.supportEmail || BRAND.publicSupportEmail} />
      </div>
    </div>
  );
}
