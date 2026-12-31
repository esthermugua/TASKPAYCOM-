import { ArrowLeft, Printer } from 'lucide-react';
import { BRAND } from '../../config/brand';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';
import { PublicFooter } from './PublicFooter';

interface LegalPageProps {
  docType: 'terms' | 'privacy';
  onNavigate: (path: string) => void;
}

const UPDATED_DATE = 'December 2026';

export function LegalPage({ docType, onNavigate }: LegalPageProps) {
  const isTerms = docType === 'terms';

  return (
    <div className="print-policy min-h-screen flex flex-col bg-[#050A12] text-[#F8FAFC] relative overflow-x-clip">
      <AmbientBackdrop />

      <header className="no-print sticky top-0 z-30 glass-nav h-16">
        <div className="max-w-5xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D98B] rounded-lg cursor-pointer"
          >
            <BrandMark variant="public" />
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('/policies')}
              className="hidden sm:inline-flex glass-btn items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer whitespace-nowrap"
            >
              All Policies
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Home
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        <div className="glass-panel rounded-2xl p-6 sm:p-10 space-y-8">
          <header className="border-b border-white/[0.08] pb-6">
            <p className="text-xs font-semibold text-[#00D98B] tracking-wide uppercase mb-2">
              {BRAND.publicName} Legal Documentation
            </p>
            <h1 className="tp-page-title text-[#F8FAFC]">
              {isTerms ? 'Terms of Service' : 'Privacy Policy'}
            </h1>
            <p className="text-sm text-[#94A3B8] mt-2">
              Last updated: {UPDATED_DATE}
            </p>
          </header>

          {isTerms ? (
            <div className="space-y-7 text-sm text-[#CBD5E1]/90 leading-relaxed">
              <section className="space-y-2">
                <h2 className="tp-card-title text-[#F8FAFC]">1. Platform Scope</h2>
                <p>
                  {BRAND.publicName} is an independent client platform where verified clients manage digital task requests, access approved services, complete authorized video campaigns, track credits in an auditable ledger, manage optional subscriptions, and submit withdrawal requests via Paystack.
                </p>
              </section>
              <section className="space-y-2">
                <h2 className="tp-card-title text-[#F8FAFC]">2. Accounts &amp; Role Verification</h2>
                <p>
                  All users sign in through a single unified authentication portal powered by Firebase Authentication. Access to Client, Staff, Admin, and Super Admin workplaces is assigned exclusively by verified Firestore records and may be suspended or disabled if platform rules are violated.
                </p>
              </section>
              <section className="space-y-2">
                <h2 className="tp-card-title text-[#F8FAFC]">3. Video Campaigns &amp; Daily Limits</h2>
                <p>
                  Campaign rewards require full active viewing duration without skipping or automated manipulation. Duplicate completions on the same date are rejected automatically. Daily video quotas and reward multipliers follow the client’s verified membership tier.
                </p>
              </section>
              <section className="space-y-2">
                <h2 className="tp-card-title text-[#F8FAFC]">4. Wallets, Subscriptions &amp; Withdrawals</h2>
                <p>
                  Balances reach withdrawal eligibility at the equivalent of ${BRAND.minWithdrawalUsd}. Payout requests enter finance review and are marked paid, processing, or rejected (with atomic refund back to wallet balance). Subscription payments are confirmed against Paystack transaction references.
                </p>
              </section>
              <section className="space-y-2">
                <h2 className="tp-card-title text-[#F8FAFC]">5. Acceptable Conduct &amp; Support</h2>
                <p>
                  Fraudulent activity, spoofed references, multi-account abuse, or attempts to bypass role controls result in immediate suspension. Inquiries and disputes may be raised via the Support desk or by emailing{' '}
                  <a href={`mailto:${BRAND.publicSupportEmail}`} className="text-[#00D98B] underline underline-offset-4">
                    {BRAND.publicSupportEmail}
                  </a>.
                </p>
              </section>
            </div>
          ) : (
            <div className="space-y-7 text-sm text-[#CBD5E1]/90 leading-relaxed">
              <section className="space-y-2">
                <h2 className="tp-card-title text-[#F8FAFC]">1. Information We Collect</h2>
                <p>
                  When you sign in with Google or email, {BRAND.publicName} receives your Firebase UID, verified email address, display name, and optional profile photo URL. During mandatory client onboarding, you provide your preferred currency, country, phone number, and payout destination details.
                </p>
              </section>
              <section className="space-y-2">
                <h2 className="tp-card-title text-[#F8FAFC]">2. Isolated Payout &amp; Banking Details</h2>
                <p>
                  Sensitive personal data such as phone numbers, bank names, account names, and account numbers are stored in an isolated subcollection accessible only to the account owner and authorized Super Administrators.
                </p>
              </section>
              <section className="space-y-2">
                <h2 className="tp-card-title text-[#F8FAFC]">3. Authentication &amp; Audit Records</h2>
                <p>
                  To protect wallet balances and administrative integrity, {BRAND.publicName} maintains immutable authentication logs and privileged action audit trails recording event timestamps, actor UIDs, and action summaries.
                </p>
              </section>
              <section className="space-y-2">
                <h2 className="tp-card-title text-[#F8FAFC]">4. Data Security &amp; Third-Party Services</h2>
                <p>
                  Application data is hosted on Google Firebase (Authentication and Cloud Firestore) with default-deny security rules. Payment references are processed via Paystack. {BRAND.publicName} does not sell client personal information to advertisers or third parties.
                </p>
              </section>
              <section className="space-y-2">
                <h2 className="tp-card-title text-[#F8FAFC]">5. Contact &amp; Data Requests</h2>
                <p>
                  To request corrections, export, or removal of personal information, contact{' '}
                  <a href={`mailto:${BRAND.publicSupportEmail}`} className="text-[#00D98B] underline underline-offset-4">
                    {BRAND.publicSupportEmail}
                  </a>.
                </p>
              </section>
            </div>
          )}

          <div className="no-print pt-6 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-4 text-xs text-[#94A3B8]">
            <button
              type="button"
              onClick={() => onNavigate(isTerms ? '/privacy' : '/terms')}
              className="text-[#00D98B] hover:text-[#0BE897] transition-colors cursor-pointer"
            >
              Read {isTerms ? 'Privacy Policy' : 'Terms of Service'}
            </button>
            <div className="flex items-center gap-5">
              <button
                type="button"
                onClick={() => onNavigate('/policies')}
                className="hover:text-[#F8FAFC] transition-colors cursor-pointer"
              >
                Legal &amp; Policies Centre
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/login')}
                className="hover:text-[#F8FAFC] transition-colors cursor-pointer"
              >
                Sign In
              </button>
            </div>
          </div>
        </div>
      </main>

      <div className="no-print relative z-10">
        <PublicFooter onNavigate={onNavigate} />
      </div>
    </div>
  );
}
