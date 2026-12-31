import { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Clock,
  Lock,
  Menu,
  MessageSquare,
  Play,
  ShieldCheck,
  X,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { BRAND, MEDIA } from '../../config/brand';
import { DEFAULT_PLATFORM_SETTINGS, loadPlatformSettings } from '../../lib/settings';
import { formatDuration, formatMoney, formatUsd } from '../../lib/format';
import {
  ACADEMIC_INTEGRITY_NOTICE,
  loadPublicAcademicCategories,
  loadPublicPartnerPlatforms,
  loadPublishedAcademicServices,
} from '../../lib/academicMarketplace';
import type {
  AcademicCategory,
  AcademicService,
  AssignmentItem,
  PartnerPlatform,
  PlatformSettings,
  ReviewItem,
  VideoAssessment,
  VideoTask,
} from '../../types';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';
import { MediaFrame } from '../MediaFrame';
import { AcademicCategoryIcon } from '../academic/AcademicCategoryIcon';
import { PartnerPlatformsSection } from './PartnerPlatformsSection';
import { PublicFooter } from './PublicFooter';
import { PublicReviewsSection } from './PublicReviewsSection';
import {
  HOME_FAQ_ITEMS,
  HOW_IT_WORKS_STEPS,
  SERVICE_CATEGORIES,
  WHY_CHOOSE_FEATURES,
  WORKSPACE_CAPABILITIES,
} from './homepageContent';

interface LandingPageProps {
  onOpenAuth: () => void;
  onOpenRegister?: () => void;
  onEnterPortal?: () => void;
  onNavigate?: (path: string) => void;
  onToast?: (type: 'success' | 'error', text: string) => void;
  isAuthenticated: boolean;
}

export function LandingPage({
  onOpenAuth,
  onOpenRegister,
  onEnterPortal,
  onNavigate,
  onToast,
  isAuthenticated,
}: LandingPageProps) {
  const [settings, setSettings] = useState<PlatformSettings>({ ...DEFAULT_PLATFORM_SETTINGS });
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState(true);
  const [reviewsError, setReviewsError] = useState<string | null>(null);

  const [assignments, setAssignments] = useState<AssignmentItem[]>([]);
  const [assignmentsLoading, setAssignmentsLoading] = useState(true);
  const [assignmentsError, setAssignmentsError] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');

  const [videoTasks, setVideoTasks] = useState<VideoTask[]>([]);
  const [videoAssessments, setVideoAssessments] = useState<VideoAssessment[]>([]);
  const [videosLoading, setVideosLoading] = useState(true);
  const [videosError, setVideosError] = useState<string | null>(null);

  const [academicCategories, setAcademicCategories] = useState<AcademicCategory[]>([]);
  const [academicServices, setAcademicServices] = useState<AcademicService[]>([]);
  const [partnerPlatforms, setPartnerPlatforms] = useState<PartnerPlatform[]>([]);
  const [marketplaceLoading, setMarketplaceLoading] = useState(true);

  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navigate = (path: string) => {
    setMobileMenuOpen(false);
    if (onNavigate) {
      onNavigate(path);
    } else if (path === '/login') {
      onOpenAuth();
    } else if (path === '/login?mode=register') {
      (onOpenRegister || onOpenAuth)();
    }
  };

  const scrollToSection = (sectionId: string) => {
    setMobileMenuOpen(false);
    if (sectionId === 'top') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, '');
    if (hash) {
      window.setTimeout(() => {
        const el = document.getElementById(hash);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 100);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const loadPublicData = async () => {
      // Settings & Approved Reviews (publicly readable)
      try {
        const [loadedSettings, revSnap] = await Promise.all([
          loadPlatformSettings(),
          getDocs(query(collection(db, 'reviews'), where('status', '==', 'published'), limit(30))),
        ]);
        if (!active) return;
        setSettings(loadedSettings);
        setReviews(
          revSnap.docs
            .map((d) => ({ id: d.id, ...d.data() }) as ReviewItem)
            .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)),
        );
      } catch {
        if (active) setReviewsError('Unable to load approved reviews right now.');
      } finally {
        if (active) setReviewsLoading(false);
      }

      // Open Marketplace Assignments (publicly readable when status == 'open')
      try {
        const aSnap = await getDocs(
          query(collection(db, 'assignments'), where('status', '==', 'open'), limit(12)),
        );
        if (!active) return;
        setAssignments(aSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as AssignmentItem));
      } catch {
        if (active) {
          setAssignments([]);
          setAssignmentsError(null);
        }
      } finally {
        if (active) setAssignmentsLoading(false);
      }

      // Active Video Tasks & Video Assessments (publicly readable when active)
      try {
        const [vtSnap, vaSnap] = await Promise.all([
          getDocs(query(collection(db, 'videoTasks'), where('active', '==', true), limit(6))).catch(
            () => null,
          ),
          getDocs(
            query(collection(db, 'videoAssessments'), where('status', '==', 'active'), limit(6)),
          ).catch(() => null),
        ]);
        if (!active) return;
        setVideoTasks(vtSnap ? vtSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as VideoTask) : []);
        setVideoAssessments(
          vaSnap ? vaSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as VideoAssessment) : [],
        );
      } catch {
        if (active) setVideosError('Unable to load published video content right now.');
      } finally {
        if (active) setVideosLoading(false);
      }

      // Academic Marketplace categories/services & independent Partner Platforms
      try {
        const [cats, svcs, partners] = await Promise.all([
          loadPublicAcademicCategories(),
          loadPublishedAcademicServices(),
          loadPublicPartnerPlatforms(),
        ]);
        if (!active) return;
        setAcademicCategories(cats);
        setAcademicServices(svcs);
        setPartnerPlatforms(partners);
      } finally {
        if (active) setMarketplaceLoading(false);
      }
    };
    void loadPublicData();
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  const signInAction = isAuthenticated && onEnterPortal ? onEnterPortal : onOpenAuth;
  const registerAction =
    isAuthenticated && onEnterPortal ? onEnterPortal : onOpenRegister || onOpenAuth;

  const filteredAssignments = useMemo(() => {
    if (selectedCategory === 'All') return assignments;
    const key = selectedCategory.toLowerCase();
    return assignments.filter((a) =>
      `${a.category} ${a.title} ${a.description}`.toLowerCase().includes(key),
    );
  }, [assignments, selectedCategory]);

  const hasAnyVideos = videoTasks.length > 0 || videoAssessments.length > 0;
  const supportEmail = settings.supportEmail?.trim() || BRAND.publicSupportEmail;

  const serviceCountByCategory = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const s of academicServices) {
      counts[s.categoryId] = (counts[s.categoryId] || 0) + 1;
    }
    return counts;
  }, [academicServices]);

  const exploreCategory = (filterKey: string) => {
    setSelectedCategory(filterKey);
    scrollToSection('find-tasks');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#050A12] text-[#F8FAFC] relative overflow-x-clip">
      <AmbientBackdrop />

      {/* Section 2: Navigation */}
      <header className="sticky top-0 z-40 glass-nav h-16">
        <div className="max-w-[1440px] mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => scrollToSection('top')}
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D98B] rounded-lg cursor-pointer shrink-0"
          >
            <BrandMark variant="public" />
          </button>

          <nav
            aria-label="Primary navigation"
            className="hidden xl:flex items-center gap-5 text-[13px] font-medium text-[#CBD5E1]/90"
          >
            <button
              type="button"
              onClick={() => scrollToSection('top')}
              className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('how-it-works')}
              className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              How It Works
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('services')}
              className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Services
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('find-tasks')}
              className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Task Requests
            </button>
            <button
              type="button"
              onClick={() => navigate('/academic-marketplace')}
              className="hover:text-[#00D98B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Academic Marketplace
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('watch-videos')}
              className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Watch Videos
            </button>

            <button
              type="button"
              onClick={() => scrollToSection('reviews')}
              className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Client Reviews
            </button>
            <button
              type="button"
              onClick={() => navigate('/about')}
              className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              About Us
            </button>
            <button
              type="button"
              onClick={() => navigate('/contact')}
              className="hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Contact Support
            </button>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            {isAuthenticated ? (
              <button
                type="button"
                onClick={signInAction}
                className="cta-emerald-glow px-4 py-2 rounded-xl bg-[#00D98B] text-[#050A12] text-sm font-semibold hover:bg-[#0BE897] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Client Workspace
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={signInAction}
                  className="hidden sm:inline-flex px-3.5 py-2 rounded-xl text-sm font-medium text-[#CBD5E1] hover:text-[#F8FAFC] hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={registerAction}
                  className="cta-emerald-glow px-4 py-2 rounded-xl bg-[#00D98B] text-[#050A12] text-sm font-semibold hover:bg-[#0BE897] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Get an Account
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
              className="xl:hidden p-2 text-[#CBD5E1] hover:bg-white/[0.06] rounded-lg cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Responsive Drawer for Tablet & Mobile */}
        {mobileMenuOpen && (
          <div className="xl:hidden bg-[#080F1B]/95 backdrop-blur-xl border-b border-white/[0.08] px-4 sm:px-6 py-4 max-h-[80vh] overflow-y-auto">
            <nav className="flex flex-col gap-1 text-sm font-medium text-[#CBD5E1]">
              <button type="button" onClick={() => scrollToSection('top')} className="text-left py-2.5 px-3 rounded-lg hover:bg-white/[0.04] hover:text-[#F8FAFC] cursor-pointer">Home</button>
              <button type="button" onClick={() => scrollToSection('how-it-works')} className="text-left py-2.5 px-3 rounded-lg hover:bg-white/[0.04] hover:text-[#F8FAFC] cursor-pointer">How It Works</button>
              <button type="button" onClick={() => scrollToSection('services')} className="text-left py-2.5 px-3 rounded-lg hover:bg-white/[0.04] hover:text-[#F8FAFC] cursor-pointer">Services</button>
              <button type="button" onClick={() => scrollToSection('find-tasks')} className="text-left py-2.5 px-3 rounded-lg hover:bg-white/[0.04] hover:text-[#F8FAFC] cursor-pointer">Task Requests</button>
              <button type="button" onClick={() => navigate('/academic-marketplace')} className="text-left py-2.5 px-3 rounded-lg hover:bg-white/[0.04] hover:text-[#00D98B] cursor-pointer">Academic Marketplace</button>
              <button type="button" onClick={() => scrollToSection('watch-videos')} className="text-left py-2.5 px-3 rounded-lg hover:bg-white/[0.04] hover:text-[#F8FAFC] cursor-pointer">Watch Videos</button>

              <button type="button" onClick={() => scrollToSection('reviews')} className="text-left py-2.5 px-3 rounded-lg hover:bg-white/[0.04] hover:text-[#F8FAFC] cursor-pointer">Client Reviews</button>
              <button type="button" onClick={() => navigate('/about')} className="text-left py-2.5 px-3 rounded-lg hover:bg-white/[0.04] hover:text-[#F8FAFC] cursor-pointer">About Us</button>
              <button type="button" onClick={() => navigate('/contact')} className="text-left py-2.5 px-3 rounded-lg hover:bg-white/[0.04] hover:text-[#F8FAFC] cursor-pointer">Contact Support</button>
              {!isAuthenticated && (
                <div className="pt-3 mt-2 border-t border-white/[0.08] flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      signInAction();
                    }}
                    className="glass-btn py-2.5 px-4 rounded-xl text-sm font-medium text-[#F8FAFC] cursor-pointer"
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      registerAction();
                    }}
                    className="cta-emerald-glow py-2.5 px-4 rounded-xl bg-[#00D98B] text-[#050A12] text-sm font-semibold cursor-pointer"
                  >
                    Get an Account
                  </button>
                </div>
              )}
            </nav>
          </div>
        )}
      </header>

      {(settings.maintenanceMode || settings.announcement?.trim()) && (
        <div className="relative z-20 border-b border-white/[0.08] bg-[#080F1B]/90 backdrop-blur-md">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 text-center text-xs font-medium text-[#CBD5E1]">
            {settings.maintenanceMode
              ? settings.maintenanceNotice?.trim() ||
                'Scheduled platform maintenance is active. Some operations may be temporarily paused.'
              : settings.announcement}
          </div>
        </div>
      )}

      <main id="top" className="relative z-10 flex-1">
        {/* Section 3: Hero */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-16 lg:pt-20 lg:pb-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-sm font-semibold text-[#00D98B] tracking-wide mb-3">
                {BRAND.publicName}
              </p>
              <h1 className="tp-hero-title text-[#F8FAFC] mb-5">
                {BRAND.publicTagline}
              </h1>
              <p className="text-[15px] sm:text-[17px] text-[#CBD5E1]/90 leading-[1.68] max-w-xl mb-8">
                Manage your digital tasks, access services, monitor progress, communicate and manage payments from one secure client workspace.
              </p>

              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={registerAction}
                  className="cta-emerald-glow inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#00D98B] text-[#050A12] text-sm font-semibold hover:bg-[#0BE897] transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isAuthenticated ? 'Open Client Workspace' : 'Get Started'}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('services')}
                  className="glass-btn px-5 py-3 rounded-xl text-sm font-medium text-[#F8FAFC] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Explore Services
                </button>
              </div>
            </div>

            <div className="lg:col-span-6 relative">
              <div
                className="tp-hero-halo pointer-events-none absolute -inset-4 rounded-3xl opacity-70"
                aria-hidden="true"
                style={{
                  background:
                    'radial-gradient(ellipse at 50% 45%, rgba(0, 217, 139, 0.16), rgba(56, 189, 248, 0.08) 48%, transparent 74%)',
                  filter: 'blur(32px)',
                }}
              />
              <div className="glass-panel relative h-full min-h-[280px] lg:min-h-[420px] rounded-2xl overflow-hidden p-2">
                <div className="relative h-full w-full rounded-xl overflow-hidden">
                  <MediaFrame
                    src={MEDIA.heroWorkspace}
                    alt="Modern TASKPAY.COM digital client workspace"
                    className="w-full h-full object-cover"
                    fallbackTitle="TASKPAY.COM Client Workspace"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#050A12]/85 via-[#050A12]/25 to-transparent flex items-end p-6">
                    <div>
                      <p className="text-xs font-semibold text-[#00D98B] mb-1">
                        Client-Only Workspace
                      </p>
                      <p className="font-heading text-lg font-semibold text-[#F8FAFC] leading-snug">
                        Structured tasks, private messaging, and verified payment records
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 4 trust highlights below hero */}
          <div className="mt-14 pt-8 border-t border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 lg:gap-8">
            <div>
              <p className="text-sm font-semibold text-[#F8FAFC]">Secure Client Access</p>
              <p className="text-xs text-[#94A3B8] mt-1 leading-relaxed">
                Verified email identity and strict account-level privacy controls.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#F8FAFC]">Transparent Payment Processing</p>
              <p className="text-xs text-[#94A3B8] mt-1 leading-relaxed">
                Paystack-supported billing with server-side reference verification.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#F8FAFC]">Real-Time Updates</p>
              <p className="text-xs text-[#94A3B8] mt-1 leading-relaxed">
                Follow task stages, approvals, support replies, and ledger statuses.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#F8FAFC]">Dedicated Customer Support</p>
              <p className="text-xs text-[#94A3B8] mt-1 leading-relaxed">
                Private ticket desk and direct assistance at {supportEmail}.
              </p>
            </div>
          </div>
        </section>

        {/* Section 4: Overview */}
        <section className="glass-band py-20 sm:py-24">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
              <div className="lg:col-span-5">
                <p className="text-sm font-semibold text-[#38BDF8] mb-2">Platform Overview</p>
                <h2 className="tp-section-title text-[#F8FAFC] mb-4">
                  One Convenient Workspace for Clients
                </h2>
                <p className="text-sm sm:text-[15px] text-[#CBD5E1]/85 leading-relaxed mb-6">
                  TASKPAY.COM brings task requests, approved digital services, private communication, video content, reviews, support tickets, and transaction tracking into a single organized client portal—built exclusively for registered clients.
                </p>
                <button
                  type="button"
                  onClick={registerAction}
                  className="inline-flex items-center gap-2 text-sm font-semibold text-[#00D98B] hover:text-[#0BE897] cursor-pointer"
                >
                  {isAuthenticated ? 'Go to your client dashboard' : 'Create your client account'}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4">
                {WORKSPACE_CAPABILITIES.map((item) => (
                  <div
                    key={item}
                    className="flex items-start gap-3 py-3 border-b border-white/[0.07]"
                  >
                    <Check className="w-4 h-4 text-[#00D98B] shrink-0 mt-0.5" />
                    <span className="text-sm text-[#CBD5E1] leading-snug">{item}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Section 5: How TASKPAY.COM Works (7 steps) */}
        <section id="how-it-works" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 sm:py-24 scroll-mt-16">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-[#00D98B] mb-2">Step-by-Step Guide</p>
              <h2 className="tp-section-title text-[#F8FAFC]">How TASKPAY.COM Works</h2>
              <p className="text-sm text-[#94A3B8] mt-2 leading-relaxed">
                Follow seven clear steps from initial client registration to deliverable review and transparent payment management.
              </p>
            </div>
            <button
              type="button"
              onClick={registerAction}
              className="cta-emerald-glow inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#00D98B] text-[#050A12] text-sm font-semibold hover:bg-[#0BE897] cursor-pointer whitespace-nowrap self-start md:self-auto"
            >
              Get Started
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {HOW_IT_WORKS_STEPS.map((step) => (
              <div
                key={step.number}
                className={`glass-card rounded-2xl p-6 flex flex-col justify-between ${
                  step.number === '07' ? 'md:col-span-2 lg:col-span-3 lg:flex-row lg:items-center lg:gap-8' : ''
                }`}
              >
                <div>
                  <p className="text-xs font-semibold text-[#38BDF8] tabular-nums mb-2">
                    Step {step.number}
                  </p>
                  <h3 className="tp-card-title text-[#F8FAFC] mb-2">{step.title}</h3>
                  <p className="text-sm text-[#CBD5E1]/80 leading-relaxed max-w-2xl">
                    {step.description}
                  </p>
                </div>
                {step.number === '07' && (
                  <button
                    type="button"
                    onClick={registerAction}
                    className="glass-btn mt-5 lg:mt-0 px-5 py-2.5 rounded-xl text-sm font-medium text-[#F8FAFC] hover:text-[#00D98B] whitespace-nowrap shrink-0 cursor-pointer self-start lg:self-auto"
                  >
                    Create Client Account
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Section 6: Services & Task Categories (10 cards) */}
        <section id="services" className="glass-band py-20 sm:py-24 scroll-mt-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mb-12">
              <p className="text-sm font-semibold text-[#38BDF8] mb-2">Service Categories</p>
              <h2 className="tp-section-title text-[#F8FAFC]">
                Services and Digital Task Categories
              </h2>
              <p className="text-sm text-[#94A3B8] mt-2 leading-relaxed">
                Explore the structured service areas supported for clients across research, documentation, digital content, design, technical reviews, and administrative workflows.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
              {SERVICE_CATEGORIES.map((cat) => (
                <div
                  key={cat.id}
                  className="glass-card rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <h3 className="text-[15px] font-semibold text-[#F8FAFC] leading-snug mb-2">
                      {cat.title}
                    </h3>
                    <p className="text-xs text-[#CBD5E1]/80 leading-relaxed">{cat.description}</p>
                    {cat.policyNote && (
                      <p className="text-[11px] text-[#38BDF8] mt-2.5">
                        {cat.policyNote}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => exploreCategory(cat.filterKey)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00D98B] hover:text-[#0BE897] transition-colors cursor-pointer pt-2 border-t border-white/[0.06]"
                  >
                    Explore category
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Section 7: Task Marketplace Overview */}
        <section id="find-tasks" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 sm:py-24 scroll-mt-16">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-8">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-[#00D98B] mb-2">Task Marketplace</p>
              <h2 className="tp-section-title text-[#F8FAFC]">
                Explore Digital Tasks and Services
              </h2>
              <p className="text-sm text-[#94A3B8] mt-2 leading-relaxed">
                Clients can post task requests with requirements, attach supporting documents, define budgets and deadlines, and follow proposals and progress inside their workspace. Below are genuine published records approved for display.
              </p>
            </div>
            <button
              type="button"
              onClick={registerAction}
              className="glass-btn px-4 py-2.5 rounded-xl text-xs font-semibold text-[#F8FAFC] hover:text-[#00D98B] whitespace-nowrap shrink-0 cursor-pointer self-start lg:self-auto"
            >
              {isAuthenticated ? 'Open Workspace Tasks' : 'Get an Account to Participate'}
            </button>
          </div>

          {/* Interactive filter controls */}
          <div className="flex items-center gap-1.5 p-1 glass-surface rounded-xl overflow-x-auto max-w-full mb-8">
            {['All', 'Academic', 'Research', 'Data', 'Document', 'Transcription', 'Content', 'Design', 'Technical', 'Survey', 'General'].map(
              (filterName) => (
                <button
                  key={filterName}
                  type="button"
                  onClick={() => setSelectedCategory(filterName)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedCategory === filterName
                      ? 'bg-[#00D98B] text-[#050A12] font-semibold'
                      : 'text-[#CBD5E1] hover:text-[#F8FAFC]'
                  }`}
                >
                  {filterName}
                </button>
              ),
            )}
          </div>

          {assignmentsLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-48 glass-surface rounded-2xl animate-pulse" />
              ))}
            </div>
          ) : assignmentsError ? (
            <div className="glass-surface rounded-2xl p-8 text-center">
              <p className="text-sm text-rose-200">{assignmentsError}</p>
            </div>
          ) : filteredAssignments.length === 0 ? (
            <div className="glass-panel rounded-2xl p-10 text-center space-y-2">
              <p className="text-base font-semibold text-[#F8FAFC]">
                No available tasks have been published yet.
              </p>
              <p className="text-sm text-[#94A3B8] max-w-lg mx-auto leading-relaxed">
                {selectedCategory !== 'All'
                  ? `No open tasks match the "${selectedCategory}" filter right now. Try selecting "All" or create a client account to submit a request.`
                  : 'Authorized marketplace listings appear here automatically once published. No placeholder or sample tasks are displayed.'}
              </p>
              {selectedCategory !== 'All' && (
                <button
                  type="button"
                  onClick={() => setSelectedCategory('All')}
                  className="mt-3 text-xs font-semibold text-[#00D98B] hover:text-[#0BE897] underline underline-offset-4 cursor-pointer"
                >
                  Show all categories
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredAssignments.map((task) => (
                <article key={task.id} className="glass-card rounded-2xl p-6 flex flex-col justify-between gap-5">
                  <div>
                    <p className="text-xs text-[#94A3B8] mb-2">
                      <span>{task.category || 'General'}</span>
                      {task.deadline && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>Due {task.deadline}</span>
                        </>
                      )}
                    </p>
                    <h3 className="tp-card-title text-[#F8FAFC] mb-2">{task.title}</h3>
                    <p className="text-sm text-[#CBD5E1]/80 leading-relaxed line-clamp-3">
                      {task.description}
                    </p>
                  </div>
                  <div className="pt-4 border-t border-white/[0.08] flex items-center justify-between gap-4">
                    <span className="text-sm font-semibold text-[#00D98B] tabular-nums">
                      {task.rewardUsd > 0
                        ? formatMoney(task.rewardUsd, task.currency || 'USD')
                        : 'Scope-based'}
                    </span>
                    <button
                      type="button"
                      onClick={registerAction}
                      className="text-xs font-semibold text-[#F8FAFC] hover:text-[#00D98B] inline-flex items-center gap-1 cursor-pointer"
                    >
                      View details <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Section 8: Video Section */}
        <section id="watch-videos" className="glass-band py-20 sm:py-24 scroll-mt-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="max-w-2xl">
                <p className="text-sm font-semibold text-[#38BDF8] mb-2">Video Services</p>
                <h2 className="tp-section-title text-[#F8FAFC]">
                  Watch Videos and Explore Digital Content
                </h2>
                <p className="text-sm text-[#94A3B8] mt-2 leading-relaxed">
                  Browse educational, informational, and legitimately approved video services published for registered clients. Where a campaign includes compensation, rewards apply strictly after genuine completion verification—no earnings are guaranteed.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/policies/video-watching')}
                className="text-xs font-semibold text-[#38BDF8] hover:text-[#7DD3FC] underline underline-offset-4 cursor-pointer self-start md:self-auto whitespace-nowrap"
              >
                Read Video Watching Policy
              </button>
            </div>

            {videosLoading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-64 glass-surface rounded-2xl animate-pulse" />
                ))}
              </div>
            ) : videosError ? (
              <div className="glass-surface rounded-2xl p-8 text-center">
                <p className="text-sm text-rose-200">{videosError}</p>
              </div>
            ) : !hasAnyVideos ? (
              <div className="glass-panel rounded-2xl p-10 text-center space-y-2">
                <div className="w-10 h-10 rounded-xl bg-[#38BDF8]/12 border border-[#38BDF8]/25 text-[#38BDF8] flex items-center justify-center mx-auto mb-2">
                  <Play className="w-5 h-5" />
                </div>
                <p className="text-base font-semibold text-[#F8FAFC]">
                  No video campaigns are currently published
                </p>
                <p className="text-sm text-[#94A3B8] max-w-lg mx-auto leading-relaxed">
                  Approved educational and sponsored video content will appear here when published by platform operations. Sign in to check campaigns available to your account tier.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {videoTasks.map((video) => (
                  <article key={video.id} className="glass-card rounded-2xl overflow-hidden flex flex-col justify-between">
                    <div>
                      <div className="aspect-video bg-[#080F1B] relative overflow-hidden">
                        <MediaFrame
                          src={video.thumbnailUrl}
                          alt={video.title}
                          className="w-full h-full object-cover"
                          fallbackTitle={video.title}
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#050A12]/85 via-transparent to-transparent flex items-end justify-between p-3.5 text-xs">
                          <span className="text-[#F8FAFC] font-medium tabular-nums inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-[#38BDF8]" />
                            {formatDuration(video.durationSeconds)}
                          </span>
                          {video.rewardUsd > 0 && (
                            <span className="text-[#00D98B] font-semibold tabular-nums">
                              Up to {formatUsd(video.rewardUsd)} base
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="p-5 space-y-2">
                        <p className="text-xs text-[#94A3B8]">
                          {video.brand} <span aria-hidden="true">·</span> {video.category}
                          <span aria-hidden="true"> · </span>
                          <span className="capitalize">{video.minTier} tier+</span>
                        </p>
                        <h3 className="text-base font-semibold text-[#F8FAFC] leading-snug">
                          {video.title}
                        </h3>
                        <p className="text-xs text-[#CBD5E1]/80 leading-relaxed line-clamp-2">
                          {video.description}
                        </p>
                      </div>
                    </div>
                    <div className="px-5 pb-5">
                      <button
                        type="button"
                        onClick={signInAction}
                        className="glass-btn w-full py-2.5 px-4 rounded-xl text-xs font-semibold text-[#F8FAFC] hover:text-[#00D98B] cursor-pointer"
                      >
                        {isAuthenticated ? 'Open in Client Workplace' : 'Sign In to View Requirements'}
                      </button>
                    </div>
                  </article>
                ))}

                {videoAssessments.map((va) => (
                  <article key={va.id} className="glass-card rounded-2xl p-6 flex flex-col justify-between gap-4">
                    <div className="space-y-2">
                      <p className="text-xs text-[#38BDF8]">
                        Assessment Video <span aria-hidden="true">·</span> {va.durationMinutes} min
                      </p>
                      <h3 className="text-base font-semibold text-[#F8FAFC] leading-snug">
                        {va.title}
                      </h3>
                      <p className="text-xs text-[#CBD5E1]/80 leading-relaxed line-clamp-3">
                        {va.instructions}
                      </p>
                      <p className="text-xs text-[#94A3B8] pt-2">
                        Min. watch threshold: {va.initialThresholdPercent}%
                        {va.fiveGateRequired ? ' · Multi-gate verification' : ''}
                      </p>
                    </div>
                    <div className="pt-4 border-t border-white/[0.08] flex items-center justify-between gap-3">
                      {va.rewardUsd > 0 ? (
                        <span className="text-xs font-semibold text-[#00D98B] tabular-nums">
                          {formatMoney(va.rewardUsd, va.currency || 'USD')} if approved
                        </span>
                      ) : (
                        <span className="text-xs text-[#94A3B8]">Informational</span>
                      )}
                      <button
                        type="button"
                        onClick={signInAction}
                        className="text-xs font-semibold text-[#F8FAFC] hover:text-[#00D98B] cursor-pointer"
                      >
                        Access →
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Section 9: TASKPAY.COM Academic Marketplace */}
        <section
          id="academic-marketplace"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 sm:py-24 scroll-mt-16"
        >
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10">
            <div className="max-w-2xl space-y-2.5">
              <p className="text-xs font-semibold text-[#00D98B] uppercase tracking-[0.16em]">
                Education &amp; Study Services
              </p>
              <h2 className="tp-section-title text-[#F8FAFC]">
                TASKPAY.COM Academic Marketplace
              </h2>
              <p className="text-base font-medium text-[#CBD5E1]">
                Academic Support, Learning Resources and Professional Study Services
              </p>
              <p className="text-sm text-[#94A3B8] leading-relaxed">
                Discover academic support services and learning resources in one convenient marketplace. Explore research guidance, academic editing, proofreading, formatting, tutoring and other legitimate educational services.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/academic-marketplace')}
              className="cta-emerald-glow inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#84CC16] to-[#00D98B] text-[#050A12] text-sm font-semibold hover:brightness-110 transition whitespace-nowrap shrink-0 cursor-pointer self-start lg:self-auto"
            >
              Open Academic Marketplace
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {marketplaceLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <div key={n} className="h-48 glass-surface rounded-2xl animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {academicCategories.map((cat) => {
                const count = serviceCountByCategory[cat.id] || 0;
                return (
                  <article
                    key={cat.id}
                    className="glass-card rounded-2xl p-6 flex flex-col justify-between gap-5 border border-white/[0.08] hover:border-[#00D98B]/35 transition-colors"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="w-10 h-10 rounded-xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] flex items-center justify-center shrink-0">
                          <AcademicCategoryIcon
                            iconKey={cat.iconKey}
                            iconUrl={cat.iconUrl}
                            alt={cat.name}
                            className="w-5 h-5"
                          />
                        </div>
                        <span className="text-[11px] font-medium text-[#94A3B8] tabular-nums">
                          {count} {count === 1 ? 'service' : 'services'}
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        <h3 className="text-[15px] font-semibold text-[#F8FAFC] leading-snug">
                          {cat.name}
                        </h3>
                        <p className="text-xs text-[#94A3B8] leading-relaxed">
                          {cat.description}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        navigate(`/academic-marketplace?category=${encodeURIComponent(cat.id)}`)
                      }
                      className="inline-flex items-center justify-between gap-2 pt-3 border-t border-white/[0.06] text-xs font-semibold text-[#00D98B] hover:text-[#0BE897] cursor-pointer"
                    >
                      <span>Explore Services</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </article>
                );
              })}
            </div>
          )}

          <div className="mt-6 rounded-2xl bg-[#080F1B]/80 border border-white/[0.08] px-5 py-3.5 flex items-start gap-3 text-xs text-[#94A3B8] leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-[#00D98B] shrink-0 mt-0.5" />
            <span>{ACADEMIC_INTEGRITY_NOTICE}</span>
          </div>
        </section>

        {/* Partner Platforms (Independent External Platforms) */}
        <PartnerPlatformsSection
          platforms={partnerPlatforms}
          loading={marketplaceLoading}
        />

        {/* Section 10: TASKPAY CONNECT */}
        <section className="glass-band py-20 sm:py-24">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
              <div className="lg:col-span-6 relative min-h-[260px] glass-panel rounded-2xl p-2 order-2 lg:order-1">
                <div className="relative w-full h-full rounded-xl overflow-hidden">
                  <MediaFrame
                    src={MEDIA.connectComms}
                    alt="TASKPAY CONNECT private messaging and customer support"
                    className="w-full h-full object-cover"
                    fallbackTitle="TASKPAY CONNECT"
                  />
                </div>
              </div>
              <div className="lg:col-span-6 flex flex-col justify-center space-y-5 order-1 lg:order-2">
                <div className="w-10 h-10 rounded-xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] flex items-center justify-center">
                  <MessageSquare className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#00D98B] mb-2">Messaging &amp; Support</p>
                  <h2 className="tp-section-title text-[#F8FAFC]">TASKPAY CONNECT</h2>
                </div>
                <p className="text-sm sm:text-[15px] text-[#CBD5E1]/85 leading-relaxed">
                  Where enabled for your account, TASKPAY CONNECT keeps conversations between clients, authorized task participants, and customer support structured inside private, participant-scoped threads.
                </p>
                <ul className="space-y-2.5 text-sm text-[#CBD5E1]/90">
                  <li className="flex items-start gap-2.5">
                    <Lock className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
                    <span>Protected by authentication and strict participant-only access rules.</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-[#00D98B] shrink-0 mt-0.5" />
                    <span>Internal operational notes stay isolated from client-visible conversations.</span>
                  </li>
                </ul>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={signInAction}
                    className="glass-btn inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium text-[#F8FAFC] hover:text-[#00D98B] cursor-pointer"
                  >
                    {isAuthenticated ? 'Open Workspace Messaging' : 'Sign In to Access Messages'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>


        {/* Section 12: Why Clients Choose TASKPAY.COM */}
        <section className="glass-band py-20 sm:py-24">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mb-12">
              <p className="text-sm font-semibold text-[#00D98B] mb-2">Platform Standards</p>
              <h2 className="tp-section-title text-[#F8FAFC]">
                Why Clients Choose {BRAND.publicName}
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {WHY_CHOOSE_FEATURES.map((feat) => (
                <div key={feat.title} className="glass-card rounded-2xl p-6 space-y-2">
                  <h3 className="text-[15px] font-semibold text-[#F8FAFC]">{feat.title}</h3>
                  <p className="text-xs text-[#94A3B8] leading-relaxed">{feat.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Section 13: Client Reviews (Genuine Firestore-backed) */}
        <PublicReviewsSection
          reviews={reviews}
          loading={reviewsLoading}
          error={reviewsError}
          onOpenAuth={signInAction}
          onToast={onToast}
        />

        {/* Section 14: Complaints and Customer Support */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 sm:py-24">
          <div className="glass-panel rounded-3xl p-8 sm:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-4">
              <p className="text-sm font-semibold text-[#38BDF8]">Complaints &amp; Support</p>
              <h2 className="tp-section-title text-[#F8FAFC]">
                Have a Concern? We&apos;re Here to Help.
              </h2>
              <p className="text-sm text-[#CBD5E1]/85 leading-relaxed max-w-xl">
                Our support desk gives clients a private, structured way to report issues, attach supporting references or documents, track resolution progress, receive written support replies, and appeal eligible decisions.
              </p>
              <div className="flex flex-wrap gap-3 pt-2">
                <button
                  type="button"
                  onClick={signInAction}
                  className="cta-emerald-glow inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#00D98B] text-[#050A12] text-sm font-semibold hover:bg-[#0BE897] cursor-pointer"
                >
                  {isAuthenticated ? 'Open Support Desk' : 'Sign In to Submit a Complaint'}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/contact')}
                  className="glass-btn px-5 py-2.5 rounded-xl text-sm font-medium text-[#F8FAFC] cursor-pointer"
                >
                  Contact Support
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3 text-sm">
              {[
                { label: 'Submit a private complaint', path: '/policies/report-problem' },
                { label: 'Attach supporting documents & references', path: '/help' },
                { label: 'Track progress and receive responses', path: '/contact' },
                { label: 'Appeal applicable decisions', path: '/policies/appeals' },
              ].map((row) => (
                <button
                  key={row.label}
                  type="button"
                  onClick={() => navigate(row.path)}
                  className="glass-surface rounded-xl px-4 py-3 text-left flex items-center justify-between gap-3 text-[#CBD5E1] hover:text-[#F8FAFC] hover:border-[#00D98B]/40 transition-colors cursor-pointer"
                >
                  <span>{row.label}</span>
                  <ArrowRight className="w-4 h-4 text-[#00D98B] shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Section 15: FAQ (12 questions) */}
        <section id="faq" className="glass-band py-20 sm:py-24 scroll-mt-16">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <div className="text-center max-w-2xl mx-auto">
              <p className="text-sm font-semibold text-[#00D98B] mb-2">Help &amp; Clarity</p>
              <h2 className="tp-section-title text-[#F8FAFC]">Frequently Asked Questions</h2>
              <p className="text-sm text-[#94A3B8] mt-2">
                Straightforward answers to the most common questions before creating a client account.
              </p>
            </div>

            <div className="space-y-3">
              {HOME_FAQ_ITEMS.map((item, idx) => {
                const open = openFaqIndex === idx;
                return (
                  <div
                    key={item.q}
                    className="rounded-xl bg-[#080F1B]/80 border border-white/[0.08] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaqIndex(open ? null : idx)}
                      aria-expanded={open}
                      className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 hover:bg-white/[0.02] transition-colors cursor-pointer"
                    >
                      <span className="text-sm font-semibold text-[#F8FAFC]">{item.q}</span>
                      <ChevronDown
                        className={`w-4 h-4 text-[#00D98B] shrink-0 transition-transform duration-200 ${
                          open ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {open && (
                      <div className="px-5 pb-4 pt-3 text-sm text-[#CBD5E1]/85 leading-relaxed border-t border-white/[0.06]">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      {/* Section 16: Complete Public Footer */}
      <PublicFooter
        onNavigate={navigate}
        onScrollSection={scrollToSection}
        supportEmail={supportEmail}
      />
    </div>
  );
}
