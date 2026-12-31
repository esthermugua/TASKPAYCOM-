import { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileText,
  HelpCircle,
  Mail,
  MessageSquareWarning,
  Printer,
  Scale,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import {
  downloadPolicyPdf,
  DRAFTING_REVIEW_NOTICE,
  findPolicyByIdOrSlug,
  getCategoryMeta,
  LEGAL_REVIEW_LABELS,
  matchesPolicySearch,
  mergePoliciesWithFirestore,
  POLICY_CATEGORIES_META,
  POLICY_DEFAULT_EFFECTIVE_DATE,
} from '../../data/policies';
import type { LegalPolicyItem, PolicyCategory } from '../../types';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';
import { PublicFooter } from './PublicFooter';

interface PoliciesCentrePageProps {
  slug?: string;
  isAuthenticated: boolean;
  onNavigate: (path: string) => void;
  onOpenAuth: () => void;
  onEnterPortal?: () => void;
}

export function PoliciesCentrePage({
  slug,
  isAuthenticated,
  onNavigate,
  onOpenAuth,
  onEnterPortal,
}: PoliciesCentrePageProps) {
  const [remotePolicies, setRemotePolicies] = useState<LegalPolicyItem[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeCategory, setActiveCategory] = useState<'all' | PolicyCategory>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pdfDownloading, setPdfDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    const loadPublished = async () => {
      try {
        const snap = await getDocs(
          query(collection(db, 'legalPolicies'), where('status', '==', 'published'), limit(200))
        );
        if (active) {
          setRemotePolicies(
            snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LegalPolicyItem)
          );
        }
      } catch {
        // Baseline 80 client-only policies remain available if Firestore has no published overrides yet
      }
    };
    void loadPublished();
    return () => {
      active = false;
    };
  }, []);

  const allPolicies = useMemo(
    () => mergePoliciesWithFirestore(remotePolicies, { includeNonPublished: false }),
    [remotePolicies]
  );

  const activeIndex = useMemo(() => {
    if (!slug) return -1;
    const matched = findPolicyByIdOrSlug(allPolicies, slug);
    if (!matched) return -1;
    return allPolicies.findIndex((p) => p.id === matched.id);
  }, [slug, allPolicies]);

  const activePolicy = activeIndex >= 0 ? allPolicies[activeIndex] : null;
  const prevPolicy = activeIndex > 0 ? allPolicies[activeIndex - 1] : null;
  const nextPolicy =
    activeIndex >= 0 && activeIndex < allPolicies.length - 1
      ? allPolicies[activeIndex + 1]
      : null;

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of allPolicies) {
      counts[p.category] = (counts[p.category] || 0) + 1;
    }
    return counts;
  }, [allPolicies]);

  const filteredPolicies = useMemo(() => {
    return allPolicies.filter((p) => {
      if (activeCategory !== 'all' && p.category !== activeCategory) return false;
      return matchesPolicySearch(p, searchTerm);
    });
  }, [allPolicies, activeCategory, searchTerm]);

  const relatedPolicies = useMemo(() => {
    if (!activePolicy?.relatedPolicyIds?.length) return [];
    return activePolicy.relatedPolicyIds
      .map((id) => allPolicies.find((p) => p.id === id))
      .filter((p): p is LegalPolicyItem => Boolean(p));
  }, [activePolicy, allPolicies]);

  const handleCopyLink = async (policy: LegalPolicyItem) => {
    const url = `${window.location.origin}/policies/${policy.id}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(policy.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === policy.id ? null : prev)), 2200);
    } catch {
      // Fallback ignored if clipboard permissions are denied inside iframe
    }
  };

  const handleDownloadPdf = (policy: LegalPolicyItem) => {
    setPdfDownloading(true);
    try {
      downloadPolicyPdf(policy);
    } finally {
      window.setTimeout(() => setPdfDownloading(false), 400);
    }
  };

  const supportAction = () => {
    if (isAuthenticated && onEnterPortal) {
      onEnterPortal();
    } else {
      onNavigate('/contact');
    }
  };

  const quickNavItems = [
    { label: 'Read FAQs', icon: HelpCircle, onClick: () => onNavigate('/faq') },
    { label: 'Submit a Complaint', icon: MessageSquareWarning, onClick: supportAction },
    { label: 'Contact Support', icon: Mail, onClick: () => onNavigate('/contact') },
    { label: 'Appeal a Decision', icon: Scale, onClick: () => onNavigate('/policies/TP-SUP-073') },
  ];

  const reviewBadgeTone = (status?: LegalPolicyItem['legalReviewStatus']) => {
    switch (status) {
      case 'approved_operational':
        return 'text-[#00D98B] bg-[#00D98B]/10 border-[#00D98B]/25';
      case 'legal_review_recommended':
        return 'text-amber-300 bg-amber-500/10 border-amber-400/25';
      case 'internal_review':
        return 'text-[#38BDF8] bg-[#38BDF8]/10 border-[#38BDF8]/25';
      default:
        return 'text-[#CBD5E1] bg-white/[0.06] border-white/[0.12]';
    }
  };

  const hasNotFoundSlug = Boolean(slug && !activePolicy);

  return (
    <div className="print-policy min-h-screen flex flex-col bg-[#050A12] text-[#F8FAFC] relative overflow-x-clip">
      <AmbientBackdrop />

      <header className="no-print sticky top-0 z-30 glass-nav h-16">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D98B] rounded-lg cursor-pointer"
          >
            <BrandMark variant="public" />
          </button>
          <div className="flex items-center gap-2.5">
            {activePolicy && (
              <>
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(activePolicy)}
                  disabled={pdfDownloading}
                  className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#00D98B] hover:text-[#0BE897] rounded-xl cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Print</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => onNavigate(activePolicy || hasNotFoundSlug ? '/policies' : '/')}
              className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {activePolicy || hasNotFoundSlug ? 'All 80 Policies' : 'Home'}
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
        {activePolicy ? (
          <div className="max-w-4xl mx-auto space-y-6">
            <nav className="no-print flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]" aria-label="Breadcrumb">
              <button
                type="button"
                onClick={() => onNavigate('/policies')}
                className="hover:text-[#00D98B] transition-colors cursor-pointer"
              >
                Legal &amp; Policies Centre
              </button>
              <span aria-hidden="true">/</span>
              <span className="text-[#CBD5E1]">
                {getCategoryMeta(activePolicy.category)?.label || activePolicy.category}
              </span>
              <span aria-hidden="true">/</span>
              <span className="font-mono text-[#00D98B]">{activePolicy.id}</span>
            </nav>

            <article className="glass-panel rounded-2xl p-6 sm:p-10 space-y-8">
              <header className="border-b border-white/[0.08] pb-6 space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold px-2.5 py-1 rounded-lg bg-[#00D98B]/12 text-[#00D98B] border border-[#00D98B]/25">
                    {activePolicy.id}
                  </span>
                  <span className="text-xs px-2.5 py-1 rounded-lg bg-white/[0.05] text-[#CBD5E1] border border-white/[0.1]">
                    {getCategoryMeta(activePolicy.category)?.code
                      ? `Category ${getCategoryMeta(activePolicy.category)?.code} — ${getCategoryMeta(activePolicy.category)?.label}`
                      : activePolicy.category}
                  </span>
                  <span
                    className={`text-xs px-2.5 py-1 rounded-lg border ${reviewBadgeTone(
                      activePolicy.legalReviewStatus
                    )}`}
                  >
                    {LEGAL_REVIEW_LABELS[activePolicy.legalReviewStatus || 'legal_review_recommended']}
                  </span>
                  {activePolicy.requireReacceptance && (
                    <span className="text-xs px-2.5 py-1 rounded-lg bg-sky-500/15 text-[#38BDF8] border border-[#38BDF8]/30">
                      Renewed Client Acceptance Required
                    </span>
                  )}
                </div>

                <div>
                  <h1 className="tp-page-title text-[#F8FAFC]">{activePolicy.title}</h1>
                  <p className="text-sm text-[#CBD5E1]/90 mt-2.5 leading-relaxed">
                    {activePolicy.summary}
                  </p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 text-xs">
                  <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3">
                    <p className="text-[#64748B]">Version</p>
                    <p className="font-mono font-semibold text-[#F8FAFC] mt-0.5">v{activePolicy.version}</p>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3">
                    <p className="text-[#64748B]">Effective Date</p>
                    <p className="font-medium text-[#F8FAFC] mt-0.5">
                      {activePolicy.effectiveDate || POLICY_DEFAULT_EFFECTIVE_DATE}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3">
                    <p className="text-[#64748B]">Last Updated</p>
                    <p className="font-medium text-[#F8FAFC] mt-0.5">
                      {activePolicy.lastUpdatedDate ||
                        activePolicy.effectiveDate ||
                        POLICY_DEFAULT_EFFECTIVE_DATE}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3">
                    <p className="text-[#64748B]">Applies To</p>
                    <p className="font-medium text-[#00D98B] mt-0.5">Clients Only</p>
                  </div>
                </div>

                <div className="no-print flex flex-wrap items-center gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadPdf(activePolicy)}
                    disabled={pdfDownloading}
                    className="cta-emerald-glow inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold hover:bg-[#0BE897] cursor-pointer disabled:opacity-60"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {pdfDownloading ? 'Generating PDF...' : 'Download PDF'}
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium text-[#F8FAFC] cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print Policy
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyLink(activePolicy)}
                    className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    {copiedId === activePolicy.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#00D98B]" />
                        Link Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Policy Link
                      </>
                    )}
                  </button>
                </div>
              </header>

              {/* Structured Document Body */}
              <div className="space-y-7 text-sm text-[#CBD5E1]/90 leading-relaxed">
                {activePolicy.purpose && (
                  <section className="space-y-2">
                    <h2 className="tp-card-title text-[#F8FAFC]">1. Purpose</h2>
                    <p>{activePolicy.purpose}</p>
                  </section>
                )}

                {activePolicy.scope && (
                  <section className="space-y-2">
                    <h2 className="tp-card-title text-[#F8FAFC]">2. Scope</h2>
                    <p>{activePolicy.scope}</p>
                  </section>
                )}

                {activePolicy.definitions && activePolicy.definitions.length > 0 && (
                  <section className="space-y-2">
                    <h2 className="tp-card-title text-[#F8FAFC]">3. Definitions</h2>
                    <ul className="space-y-2 list-disc list-inside text-[#CBD5E1]/90">
                      {activePolicy.definitions.map((def, i) => (
                        <li key={i}>{def}</li>
                      ))}
                    </ul>
                  </section>
                )}

                {activePolicy.provisions && activePolicy.provisions.length > 0 ? (
                  <section className="space-y-2.5">
                    <h2 className="tp-card-title text-[#F8FAFC]">4. Detailed Policy Provisions</h2>
                    <ol className="space-y-2.5 list-decimal list-inside text-[#CBD5E1]/90">
                      {activePolicy.provisions.map((item, i) => (
                        <li key={i} className="leading-relaxed">
                          {item}
                        </li>
                      ))}
                    </ol>
                  </section>
                ) : (
                  <section className="space-y-2">
                    <h2 className="tp-card-title text-[#F8FAFC]">Policy Provisions</h2>
                    <p className="whitespace-pre-line">{activePolicy.content}</p>
                  </section>
                )}

                {activePolicy.clientResponsibilities && activePolicy.clientResponsibilities.length > 0 && (
                  <section className="space-y-2">
                    <h2 className="tp-card-title text-[#F8FAFC]">5. Client Responsibilities</h2>
                    <ul className="space-y-2 list-disc list-inside">
                      {activePolicy.clientResponsibilities.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </section>
                )}

                {activePolicy.platformResponsibilities &&
                  activePolicy.platformResponsibilities.length > 0 && (
                    <section className="space-y-2">
                      <h2 className="tp-card-title text-[#F8FAFC]">6. TASKPAY.COM Responsibilities</h2>
                      <ul className="space-y-2 list-disc list-inside">
                        {activePolicy.platformResponsibilities.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </section>
                  )}

                {activePolicy.proceduresAndExceptions &&
                  activePolicy.proceduresAndExceptions.length > 0 && (
                    <section className="space-y-2">
                      <h2 className="tp-card-title text-[#F8FAFC]">7. Procedures &amp; Exceptions</h2>
                      <ul className="space-y-2 list-disc list-inside">
                        {activePolicy.proceduresAndExceptions.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </section>
                  )}

                {activePolicy.enforcement && (
                  <section className="space-y-2">
                    <h2 className="tp-card-title text-[#F8FAFC]">8. Enforcement Provisions</h2>
                    <p>{activePolicy.enforcement}</p>
                  </section>
                )}

                {activePolicy.complaintRoute && (
                  <section className="space-y-2">
                    <h2 className="tp-card-title text-[#F8FAFC]">9. Complaint or Appeal Route</h2>
                    <p>{activePolicy.complaintRoute}</p>
                    <div className="no-print flex flex-wrap gap-2 pt-2">
                      <button
                        type="button"
                        onClick={supportAction}
                        className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-[#00D98B] cursor-pointer"
                      >
                        Submit a Complaint <ArrowRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('/policies/TP-SUP-073')}
                        className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-[#38BDF8] cursor-pointer"
                      >
                        Client Appeals Policy <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </section>
                )}

                {relatedPolicies.length > 0 && (
                  <section className="space-y-3 pt-4 border-t border-white/[0.08]">
                    <h2 className="tp-card-title text-[#F8FAFC]">10. Related Policies</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {relatedPolicies.map((rel) => (
                        <button
                          key={rel.id}
                          type="button"
                          onClick={() => onNavigate(`/policies/${rel.id}`)}
                          className="glass-card rounded-xl p-3.5 text-left flex items-start justify-between gap-3 cursor-pointer"
                        >
                          <div>
                            <p className="font-mono text-[11px] text-[#00D98B]">{rel.id}</p>
                            <p className="text-xs font-semibold text-[#F8FAFC] mt-0.5">{rel.title}</p>
                          </div>
                          <ArrowRight className="w-3.5 h-3.5 text-[#94A3B8] shrink-0 mt-1" />
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                {activePolicy.history && activePolicy.history.length > 0 && (
                  <section className="space-y-3 pt-4 border-t border-white/[0.08]">
                    <h2 className="tp-card-title text-[#F8FAFC]">11. Version History</h2>
                    <div className="space-y-2">
                      {activePolicy.history.map((entry, idx) => (
                        <div
                          key={`${entry.version}-${idx}`}
                          className="rounded-xl bg-white/[0.03] border border-white/[0.07] px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                        >
                          <div>
                            <span className="font-mono font-semibold text-[#00D98B] mr-2">
                              v{entry.version}
                            </span>
                            <span className="text-[#CBD5E1]">{entry.note}</span>
                          </div>
                          <span className="text-[#64748B] whitespace-nowrap">
                            {entry.updatedAt?.slice(0, 10)} · {entry.updatedBy}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                <section className="rounded-xl bg-amber-500/[0.06] border border-amber-400/20 p-4 sm:p-5 flex items-start gap-3">
                  <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <div className="space-y-1 text-xs">
                    <p className="font-semibold text-amber-200">Drafting &amp; Legal Review Notice</p>
                    <p className="text-[#CBD5E1]/85 leading-relaxed">{DRAFTING_REVIEW_NOTICE}</p>
                  </div>
                </section>
              </div>

              {/* Prev / Next Navigation */}
              <div className="no-print pt-6 border-t border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 gap-3">
                {prevPolicy ? (
                  <button
                    type="button"
                    onClick={() => onNavigate(`/policies/${prevPolicy.id}`)}
                    className="glass-card rounded-xl p-4 text-left flex items-center gap-3 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4 text-[#00D98B] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[11px] text-[#64748B]">Previous Policy</p>
                      <p className="text-xs font-semibold text-[#F8FAFC] truncate">
                        {prevPolicy.id} — {prevPolicy.title}
                      </p>
                    </div>
                  </button>
                ) : (
                  <div />
                )}
                {nextPolicy && (
                  <button
                    type="button"
                    onClick={() => onNavigate(`/policies/${nextPolicy.id}`)}
                    className="glass-card rounded-xl p-4 text-right flex items-center justify-end gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] text-[#64748B]">Next Policy</p>
                      <p className="text-xs font-semibold text-[#F8FAFC] truncate">
                        {nextPolicy.id} — {nextPolicy.title}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#00D98B] shrink-0" />
                  </button>
                )}
              </div>
            </article>
          </div>
        ) : hasNotFoundSlug ? (
          <div className="glass-panel rounded-2xl p-10 max-w-xl mx-auto text-center space-y-4">
            <FileText className="w-10 h-10 text-[#64748B] mx-auto" />
            <h1 className="tp-section-title text-[#F8FAFC]">Policy Document Not Found</h1>
            <p className="text-sm text-[#94A3B8]">
              We could not locate a published client policy matching <span className="font-mono text-[#CBD5E1]">{slug}</span>.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('/policies')}
              className="cta-emerald-glow inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold cursor-pointer"
            >
              Browse All 80 Policies <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div className="space-y-8">
            {/* Hero Header */}
            <header className="glass-panel rounded-2xl p-6 sm:p-10 space-y-6">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                <div className="max-w-3xl space-y-2.5">
                  <p className="text-xs sm:text-sm font-semibold text-[#00D98B] tracking-wide">
                    TASKPAY.COM Legal &amp; Governance
                  </p>
                  <h1 className="tp-page-title text-[#F8FAFC]">Legal &amp; Policies Centre</h1>
                  <p className="text-sm text-[#CBD5E1]/85 leading-relaxed">
                    Browse all 80 structured platform policies covering client registration, account management, digital services, service requests, video campaigns, payments, wallet balances, withdrawals where applicable, referrals, data protection, complaints and customer support.
                  </p>
                </div>
                <div className="rounded-xl bg-[#00D98B]/10 border border-[#00D98B]/25 px-4 py-3 shrink-0">
                  <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">
                    Published Policies
                  </p>
                  <p className="text-2xl font-bold text-[#00D98B] tabular-nums">
                    {allPolicies.length}
                  </p>
                </div>
              </div>

              {/* Functional Quick Navigation */}
              <div className="flex flex-wrap gap-2.5 pt-2">
                {quickNavItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.label}
                      type="button"
                      onClick={item.onClick}
                      className="glass-btn inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium text-[#F8FAFC] hover:text-[#00D98B] cursor-pointer"
                    >
                      <Icon className="w-3.5 h-3.5 text-[#00D98B]" />
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {/* Drafting & Legal Review Notice */}
              <div className="rounded-xl bg-amber-500/[0.06] border border-amber-400/20 p-4 flex items-start gap-3">
                <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <p className="font-semibold text-amber-200">Drafting &amp; Legal Review Notice:</p>
                  <p className="text-[#CBD5E1]/85 leading-relaxed">{DRAFTING_REVIEW_NOTICE}</p>
                </div>
              </div>
            </header>

            {/* Search & Category Filters */}
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search policy ID (e.g. TP-FIN-041), title, keyword, or document text..."
                    aria-label="Search policies"
                    className="tp-input !pl-10 text-sm"
                  />
                </div>
                {(searchTerm || activeCategory !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchTerm('');
                      setActiveCategory('all');
                    }}
                    className="glass-btn px-4 py-2.5 rounded-xl text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer whitespace-nowrap"
                  >
                    Clear Filters
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Policy Categories">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeCategory === 'all'}
                  onClick={() => setActiveCategory('all')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                    activeCategory === 'all'
                      ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/35'
                      : 'glass-btn text-[#CBD5E1] border-white/[0.08] hover:text-[#F8FAFC]'
                  }`}
                >
                  All Categories ({allPolicies.length})
                </button>
                {POLICY_CATEGORIES_META.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={activeCategory === cat.id}
                    onClick={() => setActiveCategory(cat.id)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                      activeCategory === cat.id
                        ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/35'
                        : 'glass-btn text-[#CBD5E1] border-white/[0.08] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {cat.code}. {cat.shortLabel} ({categoryCounts[cat.id] || 0})
                  </button>
                ))}
              </div>
            </div>

            {/* Active Category Description */}
            {activeCategory !== 'all' && (
              <div className="glass-surface rounded-xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold text-[#F8FAFC]">
                    Category {getCategoryMeta(activeCategory)?.code} —{' '}
                    {getCategoryMeta(activeCategory)?.label}
                  </span>
                  <span className="text-[#94A3B8] ml-2">
                    {getCategoryMeta(activeCategory)?.description}
                  </span>
                </div>
                <span className="text-[#00D98B] font-semibold tabular-nums whitespace-nowrap">
                  {filteredPolicies.length} matching
                </span>
              </div>
            )}

            {/* Policy Grid */}
            {filteredPolicies.length === 0 ? (
              <div className="glass-panel rounded-2xl p-12 text-center space-y-3">
                <Search className="w-8 h-8 text-[#64748B] mx-auto" />
                <p className="text-sm font-semibold text-[#F8FAFC]">No matching policies found</p>
                <p className="text-xs text-[#94A3B8]">
                  Try searching by policy ID (e.g., TP-GEN-001, TP-FIN-041), keyword, or clear category filters.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredPolicies.map((pol) => {
                  const catMeta = getCategoryMeta(pol.category);
                  return (
                    <button
                      key={pol.id}
                      type="button"
                      onClick={() => onNavigate(`/policies/${pol.id}`)}
                      className="glass-card rounded-2xl p-5 text-left flex flex-col justify-between gap-4 cursor-pointer group"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold text-[#00D98B]">
                            {pol.id}
                          </span>
                          <span className="text-[11px] text-[#64748B] tabular-nums">
                            v{pol.version}
                          </span>
                        </div>
                        <h2 className="text-sm font-semibold text-[#F8FAFC] group-hover:text-[#00D98B] transition-colors leading-snug">
                          {pol.title}
                        </h2>
                        <p className="text-xs text-[#94A3B8] leading-relaxed line-clamp-3">
                          {pol.summary}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/[0.06] text-[11px]">
                        <span className="text-[#38BDF8] truncate">
                          {catMeta?.shortLabel || pol.category}
                        </span>
                        <span className="inline-flex items-center gap-1 font-semibold text-[#00D98B] whitespace-nowrap">
                          Read <ArrowRight className="w-3 h-3" />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* CTA Strip */}
            <div className="glass-panel rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
              <div>
                <h2 className="tp-card-title text-[#F8FAFC]">Need help understanding a policy?</h2>
                <p className="text-xs sm:text-sm text-[#94A3B8] mt-1">
                  Contact support or open a tracked ticket from your Client Workplace.
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onNavigate('/contact')}
                  className="glass-btn px-4 py-2.5 rounded-xl text-xs font-semibold text-[#F8FAFC] cursor-pointer"
                >
                  Contact Support
                </button>
                <button
                  type="button"
                  onClick={isAuthenticated && onEnterPortal ? onEnterPortal : onOpenAuth}
                  className="cta-emerald-glow px-4 py-2.5 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold cursor-pointer"
                >
                  {isAuthenticated ? 'Open Client Workplace' : 'Client Login'}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      <div className="no-print">
        <PublicFooter onNavigate={onNavigate} />
      </div>
    </div>
  );
}
