import { Mail } from 'lucide-react';
import { BRAND } from '../../config/brand';
import { BrandMark } from '../BrandMark';

interface PublicFooterProps {
  onNavigate: (path: string) => void;
  onScrollSection?: (sectionId: string) => void;
  supportEmail?: string;
}

export function PublicFooter({
  onNavigate,
  onScrollSection,
  supportEmail,
}: PublicFooterProps) {
  const effectiveEmail = supportEmail?.trim() || BRAND.publicSupportEmail;

  const goSection = (id: string) => {
    if (onScrollSection) {
      onScrollSection(id);
    } else {
      onNavigate(`/#${id}`);
    }
  };

  return (
    <footer className="relative z-10 bg-[#070D18]/90 backdrop-blur-xl border-t border-white/[0.08] text-[#94A3B8]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10 lg:gap-8">
          {/* Brand Column */}
          <div className="lg:col-span-4 space-y-4">
            <button
              type="button"
              onClick={() => goSection('top')}
              className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D98B] rounded-lg cursor-pointer"
            >
              <BrandMark variant="public" />
            </button>
            <p className="text-sm font-medium text-[#CBD5E1]">
              Work Smarter. Access Digital Services. Get More Done.
            </p>
            <p className="text-xs text-[#94A3B8] leading-relaxed max-w-xs">
              A client-focused digital services and task marketplace built for transparent requests, authorized campaigns, clear payment records, and dedicated client support.
            </p>
            <div className="pt-2">
              <p className="text-xs font-semibold text-[#CBD5E1] mb-1.5">Contact</p>
              <a
                href={`mailto:${effectiveEmail}`}
                className="inline-flex items-center gap-2 text-sm text-[#00D98B] hover:text-[#0BE897] transition-colors"
              >
                <Mail className="w-4 h-4 shrink-0" />
                {effectiveEmail}
              </a>
            </div>
          </div>

          {/* Platform */}
          <div className="lg:col-span-2 space-y-3">
            <h3 className="text-xs font-semibold text-[#F8FAFC] tracking-wider uppercase">
              Platform
            </h3>
            <ul className="space-y-2.5 text-sm">
              <li>
                <button
                  type="button"
                  onClick={() => goSection('top')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Home
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => goSection('services')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Explore Services
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => goSection('how-it-works')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  How It Works
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/academic-marketplace')}
                  className="hover:text-[#00D98B] transition-colors cursor-pointer text-left"
                >
                  Academic Marketplace
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => goSection('partner-platforms')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Partner Platforms
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/about')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  About Us
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Legal &amp; Policies
                </button>
              </li>
            </ul>
          </div>

          {/* Legal & Policies */}
          <div className="lg:col-span-3 space-y-3">
            <h3 className="text-xs font-semibold text-[#F8FAFC] tracking-wider uppercase">
              Legal &amp; Policies
            </h3>
            <ul className="space-y-2.5 text-sm">
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-GEN-001')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Terms and Conditions
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-GEN-002')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Privacy Policy
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-GEN-003')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Cookie Policy
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-GEN-004')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Acceptable Use Policy
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-ASN-017')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Digital Services Policy
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-VID-031')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Video Campaign Policy
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-FIN-041')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Payment Policy
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-FIN-052')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Refund &amp; Cancellation Policy
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-REF-057')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Referral Policy
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-SEC-064')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Data Protection Policy
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-GEN-013')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Dispute Resolution Policy
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-SUP-073')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Client Appeals Policy
                </button>
              </li>
            </ul>
          </div>

          {/* Account & Support */}
          <div className="lg:col-span-3 space-y-3">
            <h3 className="text-xs font-semibold text-[#F8FAFC] tracking-wider uppercase">
              Account &amp; Support
            </h3>
            <ul className="space-y-2.5 text-sm">
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/login?mode=register')}
                  className="hover:text-[#00D98B] text-[#CBD5E1] transition-colors cursor-pointer text-left"
                >
                  Create Client Account
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/login')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Client Login
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/forgot-password')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Reset Password
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/contact')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Contact Support
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-SUP-072')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Report a Problem
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/policies/TP-SUP-073')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Appeal a Decision
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/faq')}
                  className="hover:text-[#F8FAFC] transition-colors cursor-pointer text-left"
                >
                  Frequently Asked Questions
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 pt-6 border-t border-white/[0.08] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#64748B]">
          <p>© TASKPAY.COM. All rights reserved.</p>
          <p>Client-only digital services and task marketplace.</p>
        </div>
      </div>
    </footer>
  );
}
