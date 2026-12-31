import { useCallback, useEffect, useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { authedFetch } from '../../lib/apiAuth';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  FileText,
  GraduationCap,
  Loader2,
  Paperclip,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { BRAND } from '../../config/brand';
import { DEFAULT_PLATFORM_SETTINGS, loadPlatformSettings } from '../../lib/settings';
import {
  ACADEMIC_INTEGRITY_NOTICE,
  ALLOWED_ATTACHMENT_EXTENSIONS,
  formatAcademicPrice,
  generateAcademicRequestReference,
  isSafePaystackCheckoutUrl,
  loadPublicAcademicCategories,
  loadPublishedAcademicServiceById,
  loadPublishedAcademicServices,
  uploadAcademicAttachments,
  validateAcademicAttachment,
} from '../../lib/academicMarketplace';
import type {
  AcademicCategory,
  AcademicService,
  AcademicServiceOption,
  PlatformSettings,
} from '../../types';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';
import { AcademicCategoryIcon } from '../academic/AcademicCategoryIcon';
import { PublicFooter } from './PublicFooter';

interface AcademicMarketplacePageProps {
  serviceId?: string;
  search?: string;
  onNavigate: (path: string, replace?: boolean) => void;
  onOpenAuth: () => void;
  onEnterPortal: () => void;
  onToast: (type: 'success' | 'error', text: string) => void;
}

type SortOption = 'newest' | 'price_asc' | 'price_desc' | 'name_asc';

export function AcademicMarketplacePage({
  serviceId,
  search = '',
  onNavigate,
  onOpenAuth,
  onEnterPortal,
  onToast,
}: AcademicMarketplacePageProps) {
  const { firebaseUser, profile } = useAuth();
  const isAuthenticated = Boolean(firebaseUser);
  const [settings, setSettings] = useState<PlatformSettings>({ ...DEFAULT_PLATFORM_SETTINGS });
  const [categories, setCategories] = useState<AcademicCategory[]>([]);
  const [services, setServices] = useState<AcademicService[]>([]);
  const [detailService, setDetailService] = useState<AcademicService | null>(null);
  const [loading, setLoading] = useState(true);

  const initialCat = useMemo(() => {
    const params = new URLSearchParams(search);
    return params.get('category') || 'all';
  }, [search]);

  const [selectedCategory, setSelectedCategory] = useState<string>(initialCat);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('newest');

  // Service request form state
  const [showRequestForm, setShowRequestForm] = useState(false);
  const [selectedOption, setSelectedOption] = useState<AcademicServiceOption | null>(null);
  const [instructions, setInstructions] = useState('');
  const [subjectDiscipline, setSubjectDiscipline] = useState('');
  const [requiredDate, setRequiredDate] = useState('');
  const [additionalInfo, setAdditionalInfo] = useState('');
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submittedRef, setSubmittedRef] = useState('');
  const [checkoutUrl, setCheckoutUrl] = useState('');
  const [payRef, setPayRef] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [paymentNotice, setPaymentNotice] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setSelectedCategory(initialCat);
  }, [initialCat]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [loadedSettings, cats, svcs] = await Promise.all([
        loadPlatformSettings(),
        loadPublicAcademicCategories(),
        loadPublishedAcademicServices(),
      ]);
      setSettings(loadedSettings);
      setCategories(cats);
      setServices(svcs);

      if (serviceId) {
        const direct =
          svcs.find((s) => s.id === serviceId) ||
          (await loadPublishedAcademicServiceById(serviceId));
        setDetailService(direct);
        setSelectedOption(direct?.options?.[0] || null);
      } else {
        setDetailService(null);
        setSelectedOption(null);
      }
    } finally {
      setLoading(false);
    }
  }, [serviceId]);

  useEffect(() => {
    void loadData();
    setShowRequestForm(false);
    setSubmittedRef('');
    setCheckoutUrl('');
    setPayRef('');
    setPaymentNotice(null);
  }, [loadData]);

  const serviceCountByCat = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of services) {
      map[s.categoryId] = (map[s.categoryId] || 0) + 1;
    }
    return map;
  }, [services]);

  const filteredServices = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = services.filter((s) => {
      if (selectedCategory !== 'all' && s.categoryId !== selectedCategory) return false;
      if (q) {
        const hay = `${s.name} ${s.categoryName} ${s.shortDescription} ${s.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortBy === 'price_asc') {
      sorted.sort((a, b) => (a.isPaid ? a.price : 0) - (b.isPaid ? b.price : 0));
    } else if (sortBy === 'price_desc') {
      sorted.sort((a, b) => (b.isPaid ? b.price : 0) - (a.isPaid ? a.price : 0));
    } else if (sortBy === 'name_asc') {
      sorted.sort((a, b) => a.name.localeCompare(b.name));
    } else {
      sorted.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    }
    return sorted;
  }, [services, selectedCategory, searchTerm, sortBy]);

  const computedAmount = useMemo(() => {
    if (!detailService || !detailService.isPaid) return 0;
    const base = Math.max(0, Number(detailService.price) || 0);
    const extra = selectedOption ? Math.max(0, Number(selectedOption.additionalPrice) || 0) : 0;
    return Number((base + extra).toFixed(2));
  }, [detailService, selectedOption]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const next: File[] = [...pendingFiles];
    for (const file of files) {
      if (next.length >= 5) {
        onToast('error', 'You can attach up to 5 files per service request.');
        break;
      }
      const err = validateAcademicAttachment(file);
      if (err) {
        onToast('error', err);
        continue;
      }
      next.push(file);
    }
    setPendingFiles(next);
    e.target.value = '';
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailService) return;
    if (!firebaseUser) {
      onNavigate('/login');
      return;
    }
    if (!firebaseUser.emailVerified) {
      onToast('error', 'Please verify your email address before submitting a service request.');
      return;
    }
    const cleanInstructions = instructions.trim();
    if (cleanInstructions.length < 15) {
      onToast('error', 'Please provide clear instructions (at least 15 characters).');
      return;
    }

    setSubmitting(true);
    setPaymentNotice(null);
    setCheckoutUrl('');

    const requestRef = generateAcademicRequestReference();
    const isPaidRequest = Boolean(detailService.isPaid && computedAmount > 0);
    const clientName = (profile?.displayName || firebaseUser.email?.split('@')[0] || 'Client').slice(0, 160);
    const clientEmail = (firebaseUser.email || profile?.email || '').slice(0, 160);

    try {
      let uploadedAttachments = [] as Awaited<ReturnType<typeof uploadAcademicAttachments>>;
      if (pendingFiles.length > 0) {
        try {
          uploadedAttachments = await uploadAcademicAttachments({
            userId: firebaseUser.uid,
            requestReference: requestRef,
            files: pendingFiles,
          });
        } catch (uploadErr) {
          const msg =
            uploadErr instanceof Error
              ? uploadErr.message
              : 'File upload failed. Check storage access or submit without attachments.';
          onToast('error', msg);
          setSubmitting(false);
          return;
        }
      }

      const initialStatus = isPaidRequest ? 'awaiting_payment' : 'submitted';
      const initialPayStatus = isPaidRequest ? 'awaiting_payment' : 'not_required';
      const initMsg = isPaidRequest
        ? `Request created. Complete payment of ${formatAcademicPrice(computedAmount, detailService.currency, true)} to proceed.`
        : 'Request submitted and queued for review.';

      await setDoc(doc(db, 'academicRequests', requestRef), {
        id: requestRef,
        reference: requestRef,
        userId: firebaseUser.uid,
        clientName,
        clientEmail,
        serviceId: detailService.id,
        serviceName: detailService.name.slice(0, 160),
        categoryId: detailService.categoryId,
        categoryName: detailService.categoryName.slice(0, 120),
        selectedOptionLabel: selectedOption ? selectedOption.label.slice(0, 120) : '',
        instructions: cleanInstructions.slice(0, 3000),
        subjectDiscipline: subjectDiscipline.trim().slice(0, 160),
        requiredDeliveryDate: requiredDate.trim().slice(0, 40),
        additionalInfo: additionalInfo.trim().slice(0, 1500),
        attachments: uploadedAttachments,
        isPaid: isPaidRequest,
        amount: isPaidRequest ? computedAmount : 0,
        currency: detailService.currency,
        paymentReference: isPaidRequest ? requestRef : '',
        paymentStatus: initialPayStatus,
        paymentVerified: false,
        paymentReceipt: '',
        status: initialStatus,
        assignedToUid: '',
        assignedToName: '',
        assignedTeam: '',
        latestUpdate: initMsg.slice(0, 400),
        adminNote: '',
        updates: [
          {
            status: initialStatus,
            message: initMsg.slice(0, 400),
            authorName: clientName.slice(0, 80),
            authorRole: 'Client',
            createdAt: new Date().toISOString(),
          },
        ],
        completedAt: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setSubmittedRef(requestRef);
      setPendingFiles([]);
      setInstructions('');
      setAdditionalInfo('');

      if (!isPaidRequest) {
        onToast('success', `Service request ${requestRef} submitted successfully.`);
        return;
      }

      // Paid service: initialize Paystack checkout strictly on server
      const payResponse = await authedFetch('/api/academic-payments/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: clientEmail,
          amount: computedAmount,
          currency: detailService.currency,
          reference: requestRef,
          requestId: requestRef,
          serviceId: detailService.id,
          serviceName: detailService.name,
          userId: firebaseUser.uid,
        }),
      });
      const payData = (await payResponse.json().catch(() => ({}))) as {
        error?: string;
        authorizationUrl?: string;
        reference?: string;
      };

      if (!payResponse.ok || !payData.authorizationUrl) {
        setPaymentNotice({
          tone: 'warning',
          text:
            payData.error ||
            'Your request has been saved as Awaiting Payment. You can complete checkout later from My Academic Requests once Paystack is configured.',
        });
        onToast('error', payData.error || 'Unable to start Paystack checkout right now.');
        return;
      }

      if (!isSafePaystackCheckoutUrl(payData.authorizationUrl)) {
        setPaymentNotice({
          tone: 'error',
          text: 'Checkout link failed security validation. Payment was aborted.',
        });
        return;
      }

      setCheckoutUrl(payData.authorizationUrl);
      setPayRef(payData.reference || requestRef);
      setPaymentNotice({
        tone: 'success',
        text: 'Paystack checkout link ready. Open the link below to pay, then click Verify Payment Status.',
      });
      onToast('success', `Request ${requestRef} created. Proceed to Paystack checkout.`);
    } catch {
      onToast('error', 'Could not submit your service request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyAcademicPayment = async () => {
    const refToVerify = payRef || submittedRef;
    if (!refToVerify || !firebaseUser || !detailService) return;
    setVerifying(true);
    setPaymentNotice(null);
    try {
      const response = await authedFetch('/api/academic-payments/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reference: refToVerify,
          expectedAmount: computedAmount,
          expectedCurrency: detailService.currency,
          requestId: submittedRef,
          userId: firebaseUser.uid,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        verified?: boolean;
        status?: string;
        gatewayStatus?: string;
        receipt?: string;
      };

      if (!response.ok) {
        setPaymentNotice({
          tone: 'error',
          text: data.error || 'Unable to verify payment right now.',
        });
        return;
      }

      if (data.verified && data.receipt) {
        await updateDoc(doc(db, 'academicRequests', submittedRef), {
          paymentStatus: 'pending_verification',
          paymentReceipt: String(data.receipt).slice(0, 128),
          latestUpdate: 'Paystack confirmed payment. Awaiting final administrator confirmation.',
          updatedAt: serverTimestamp(),
        });
        setPaymentNotice({
          tone: 'success',
          text: 'Paystack confirmed your payment. It is now queued for final confirmation by platform administration. Track updates inside My Academic Requests.',
        });
        onToast('success', 'Payment confirmed by Paystack.');
      } else if (data.status === 'failed') {
        await updateDoc(doc(db, 'academicRequests', submittedRef), {
          paymentStatus: 'failed',
          latestUpdate: `Payment reported status: ${data.gatewayStatus || 'failed'}.`,
          updatedAt: serverTimestamp(),
        });
        setPaymentNotice({
          tone: 'error',
          text: `Paystack reported transaction status: ${data.gatewayStatus || 'failed'}.`,
        });
      } else {
        setPaymentNotice({
          tone: 'warning',
          text: `Payment status is currently "${data.gatewayStatus || 'pending'}". Complete checkout and check again shortly.`,
        });
      }
    } catch {
      setPaymentNotice({
        tone: 'error',
        text: 'Network error verifying payment status.',
      });
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#050A12] text-[#F8FAFC] relative overflow-x-clip">
      <AmbientBackdrop />

      <header className="sticky top-0 z-30 glass-nav h-16">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D98B] rounded-lg cursor-pointer"
          >
            <BrandMark variant="public" />
          </button>

          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-[#CBD5E1]/85">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="hover:text-[#F8FAFC] cursor-pointer"
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/academic-marketplace')}
              className="text-[#00D98B] cursor-pointer"
            >
              Academic Marketplace
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/#partner-platforms')}
              className="hover:text-[#F8FAFC] cursor-pointer"
            >
              Partner Platforms
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/about')}
              className="hover:text-[#F8FAFC] cursor-pointer"
            >
              About Us
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/contact')}
              className="hover:text-[#F8FAFC] cursor-pointer"
            >
              Contact
            </button>
          </nav>

          <div className="flex items-center gap-2.5">
            {isAuthenticated ? (
              <button
                type="button"
                onClick={onEnterPortal}
                className="cta-emerald-glow px-4 py-2 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold hover:bg-[#0BE897] cursor-pointer"
              >
                Client Workspace
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="hidden sm:inline-flex px-3 py-2 rounded-xl text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/login?mode=register')}
                  className="cta-emerald-glow px-4 py-2 rounded-xl bg-[#00D98B] text-[#050A12] text-xs font-semibold hover:bg-[#0BE897] cursor-pointer"
                >
                  Get an Account
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-10">
        {loading ? (
          <div className="glass-panel rounded-3xl p-12 flex items-center justify-center gap-3 text-sm text-[#94A3B8]">
            <Loader2 className="w-5 h-5 animate-spin text-[#00D98B]" />
            <span>Loading Academic Marketplace...</span>
          </div>
        ) : serviceId ? (
          !detailService ? (
            <div className="glass-panel rounded-3xl p-10 text-center space-y-4 max-w-2xl mx-auto">
              <GraduationCap className="w-10 h-10 text-[#64748B] mx-auto" />
              <h1 className="text-2xl font-bold text-[#F8FAFC]">Service Not Available</h1>
              <p className="text-sm text-[#94A3B8]">
                This academic service is not currently published or has been archived.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('/academic-marketplace')}
                className="glass-btn inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold text-[#F8FAFC] cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to Academic Marketplace
              </button>
            </div>
          ) : (
            <div className="space-y-8">
              <button
                type="button"
                onClick={() => onNavigate('/academic-marketplace')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8] hover:text-[#00D98B] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to all Academic Services
              </button>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                <div className="lg:col-span-8 glass-panel rounded-3xl p-6 sm:p-9 space-y-7 border border-white/[0.08]">
                  <div className="space-y-3">
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#00D98B]">
                      {detailService.categoryName}
                    </p>
                    <h1 className="text-2xl sm:text-4xl font-bold text-[#F8FAFC] tracking-tight">
                      {detailService.name}
                    </h1>
                    <p className="text-sm sm:text-base text-[#CBD5E1]/90 leading-relaxed whitespace-pre-line">
                      {detailService.description}
                    </p>
                  </div>

                  {detailService.options && detailService.options.length > 0 && (
                    <div className="space-y-3 pt-4 border-t border-white/[0.08]">
                      <h2 className="text-sm font-semibold text-[#F8FAFC]">
                        Available Service Options
                      </h2>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {detailService.options.map((opt) => {
                          const active = selectedOption?.id === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setSelectedOption(opt)}
                              className={`text-left rounded-2xl p-4 border transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#00D98B]/12 border-[#00D98B]/45'
                                  : 'bg-[#080F1B]/70 border-white/[0.08] hover:border-white/20'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-sm font-semibold text-[#F8FAFC]">
                                  {opt.label}
                                </span>
                                {opt.additionalPrice > 0 && detailService.isPaid && (
                                  <span className="text-xs font-semibold text-[#00D98B] tabular-nums shrink-0">
                                    +{formatAcademicPrice(opt.additionalPrice, detailService.currency, true)}
                                  </span>
                                )}
                              </div>
                              {opt.description && (
                                <p className="text-xs text-[#94A3B8] mt-1 leading-relaxed">
                                  {opt.description}
                                </p>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {detailService.requirements && (
                    <div className="space-y-2 pt-4 border-t border-white/[0.08]">
                      <h2 className="text-sm font-semibold text-[#F8FAFC]">Requirements</h2>
                      <p className="text-sm text-[#94A3B8] leading-relaxed whitespace-pre-line">
                        {detailService.requirements}
                      </p>
                    </div>
                  )}

                  {detailService.terms && (
                    <div className="space-y-2 pt-4 border-t border-white/[0.08]">
                      <h2 className="text-sm font-semibold text-[#F8FAFC]">Service Terms</h2>
                      <p className="text-xs text-[#94A3B8] leading-relaxed whitespace-pre-line">
                        {detailService.terms}
                      </p>
                    </div>
                  )}

                  <div className="rounded-2xl bg-[#080F1B]/80 border border-white/[0.08] p-4 flex items-start gap-3 text-xs text-[#94A3B8]">
                    <ShieldCheck className="w-4 h-4 text-[#00D98B] shrink-0 mt-0.5" />
                    <span>{ACADEMIC_INTEGRITY_NOTICE}</span>
                  </div>
                </div>

                {/* Summary / CTA sidebar */}
                <aside className="lg:col-span-4 glass-card rounded-3xl p-6 space-y-5 border border-[#00D98B]/20 sticky top-24">
                  <div className="space-y-1">
                    <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">
                      Service Fee
                    </p>
                    <p className="text-3xl font-bold text-[#00D98B] tabular-nums">
                      {formatAcademicPrice(computedAmount, detailService.currency, detailService.isPaid)}
                    </p>
                    {selectedOption && (
                      <p className="text-xs text-[#CBD5E1]">Option: {selectedOption.label}</p>
                    )}
                  </div>

                  <div className="space-y-2.5 pt-4 border-t border-white/[0.08] text-xs text-[#CBD5E1]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#94A3B8] inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#38BDF8]" />
                        Expected Delivery
                      </span>
                      <span className="font-medium text-right">
                        {detailService.deliveryTimeframe || 'Confirmed upon review'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#94A3B8] inline-flex items-center gap-1.5">
                        <CreditCard className="w-3.5 h-3.5 text-[#00D98B]" />
                        Payment Mode
                      </span>
                      <span className="font-medium">
                        {detailService.isPaid ? 'Paystack Checkout' : 'Free Submission'}
                      </span>
                    </div>
                  </div>

                  {!showRequestForm && !submittedRef && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!isAuthenticated) {
                          onNavigate('/login');
                          return;
                        }
                        setShowRequestForm(true);
                      }}
                      className="cta-emerald-glow w-full inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold bg-gradient-to-r from-[#84CC16] to-[#00D98B] text-[#050A12] hover:brightness-110 transition cursor-pointer"
                    >
                      <span>{isAuthenticated ? 'Request Service' : 'Sign In to Request Service'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  )}

                  {submittedRef && (
                    <div className="space-y-3 pt-2">
                      <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-3.5 text-xs text-emerald-200 space-y-1">
                        <p className="font-semibold flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-[#00D98B]" />
                          Request Saved
                        </p>
                        <p className="font-mono text-[11px]">{submittedRef}</p>
                      </div>

                      {paymentNotice && (
                        <div
                          className={`rounded-xl p-3 text-xs border flex items-start gap-2 ${
                            paymentNotice.tone === 'success'
                              ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                              : paymentNotice.tone === 'warning'
                                ? 'bg-amber-500/10 border-amber-500/25 text-amber-200'
                                : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                          }`}
                        >
                          {paymentNotice.tone === 'success' ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#00D98B]" />
                          ) : paymentNotice.tone === 'warning' ? (
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                          ) : (
                            <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                          )}
                          <span>{paymentNotice.text}</span>
                        </div>
                      )}

                      {checkoutUrl && isSafePaystackCheckoutUrl(checkoutUrl) && (
                        <div className="space-y-2">
                          <a
                            href={checkoutUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold bg-gradient-to-r from-[#84CC16] to-[#00D98B] text-[#050A12]"
                          >
                            <span>Open Paystack Checkout</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => void handleVerifyAcademicPayment()}
                            disabled={verifying}
                            className="glass-btn w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-[#F8FAFC] cursor-pointer"
                          >
                            {verifying ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5" />
                            )}
                            <span>Verify Payment Status</span>
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={onEnterPortal}
                        className="glass-btn w-full rounded-xl px-4 py-2.5 text-xs font-semibold text-[#F8FAFC] cursor-pointer"
                      >
                        Track in My Academic Requests
                      </button>
                    </div>
                  )}

                  <div className="pt-3 border-t border-white/[0.06] flex flex-wrap gap-3 text-[11px] text-[#94A3B8]">
                    <button
                      type="button"
                      onClick={() => onNavigate('/policies/TP-FIN-041')}
                      className="hover:text-[#00D98B] underline underline-offset-2 cursor-pointer"
                    >
                      Payment Policy
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('/policies/TP-FIN-052')}
                      className="hover:text-[#00D98B] underline underline-offset-2 cursor-pointer"
                    >
                      Refund Policy
                    </button>
                  </div>
                </aside>
              </div>

              {showRequestForm && !submittedRef && (
                <section className="glass-panel rounded-3xl p-6 sm:p-9 border border-[#00D98B]/25 space-y-6">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-xs font-semibold text-[#00D98B] uppercase tracking-wider">
                        Service Request Form
                      </p>
                      <h2 className="text-xl sm:text-2xl font-bold text-[#F8FAFC] mt-1">
                        Request: {detailService.name}
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowRequestForm(false)}
                      className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.05] cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <form onSubmit={handleSubmitRequest} className="space-y-5">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                          Client Name (from account)
                        </label>
                        <input
                          type="text"
                          readOnly
                          value={profile?.displayName || firebaseUser?.email?.split('@')[0] || ''}
                          className="w-full rounded-xl bg-white/[0.03] border border-white/[0.08] px-4 py-2.5 text-sm text-[#94A3B8]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                          Client Email (from account)
                        </label>
                        <input
                          type="email"
                          readOnly
                          value={firebaseUser?.email || profile?.email || ''}
                          className="w-full rounded-xl bg-white/[0.03] border border-white/[0.08] px-4 py-2.5 text-sm text-[#94A3B8]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                          Academic Subject or Discipline
                        </label>
                        <input
                          type="text"
                          value={subjectDiscipline}
                          onChange={(e) => setSubjectDiscipline(e.target.value)}
                          placeholder="e.g. Business Administration, Public Health, Computer Science"
                          maxLength={160}
                          className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-4 py-2.5 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00D98B]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                          Required Delivery Date (optional)
                        </label>
                        <div className="relative">
                          <Calendar className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="date"
                            value={requiredDate}
                            onChange={(e) => setRequiredDate(e.target.value)}
                            className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] pl-10 pr-4 py-2.5 text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00D98B]"
                          />
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                        Service Instructions *
                      </label>
                      <textarea
                        required
                        rows={5}
                        maxLength={3000}
                        value={instructions}
                        onChange={(e) => setInstructions(e.target.value)}
                        placeholder="Describe what guidance, formatting, editing, or study support you need..."
                        className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] p-4 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00D98B]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                        Supporting Document Attachments (optional, max 5 files, 10 MB each)
                      </label>
                      <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.18] bg-[#050A12]/60 hover:border-[#00D98B]/50 px-4 py-5 text-xs text-[#CBD5E1] cursor-pointer transition">
                        <Upload className="w-4 h-4 text-[#00D98B]" />
                        <span>
                          Click to upload ({ALLOWED_ATTACHMENT_EXTENSIONS.join(', ')})
                        </span>
                        <input
                          type="file"
                          multiple
                          accept={ALLOWED_ATTACHMENT_EXTENSIONS.join(',')}
                          onChange={handleFileChange}
                          className="hidden"
                        />
                      </label>
                      {pendingFiles.length > 0 && (
                        <ul className="mt-3 space-y-2">
                          {pendingFiles.map((f, idx) => (
                            <li
                              key={`${f.name}-${idx}`}
                              className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.03] border border-white/[0.08] px-3.5 py-2 text-xs"
                            >
                              <span className="inline-flex items-center gap-2 truncate text-[#CBD5E1]">
                                <Paperclip className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                                <span className="truncate">{f.name}</span>
                                <span className="text-[#64748B] shrink-0">
                                  ({(f.size / 1024).toFixed(0)} KB)
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingFiles((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-[#64748B] hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                        Additional Information (optional)
                      </label>
                      <textarea
                        rows={2}
                        maxLength={1500}
                        value={additionalInfo}
                        onChange={(e) => setAdditionalInfo(e.target.value)}
                        placeholder="Referencing style, preferred format, or other notes..."
                        className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] p-3.5 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00D98B]"
                      />
                    </div>

                    {detailService.isPaid && computedAmount > 0 && (
                      <div className="rounded-xl bg-[#050A12]/80 border border-[#00D98B]/25 p-4 text-xs text-[#CBD5E1]">
                        <strong className="text-[#F8FAFC]">Payment Terms:</strong> Submitting this
                        request creates your record as <em>Awaiting Payment</em> for{' '}
                        <strong className="text-[#00D98B]">
                          {formatAcademicPrice(computedAmount, detailService.currency, true)}
                        </strong>
                        . Payment is verified strictly on the server via Paystack before processing
                        begins.
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowRequestForm(false)}
                        className="glass-btn px-5 py-2.5 rounded-xl text-xs font-semibold text-[#CBD5E1] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="cta-emerald-glow inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold bg-gradient-to-r from-[#84CC16] to-[#00D98B] text-[#050A12] hover:brightness-110 cursor-pointer disabled:opacity-60"
                      >
                        {submitting ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <ArrowRight className="w-4 h-4" />
                        )}
                        <span>
                          {detailService.isPaid && computedAmount > 0
                            ? `Submit & Pay ${formatAcademicPrice(computedAmount, detailService.currency, true)}`
                            : 'Submit Free Request'}
                        </span>
                      </button>
                    </div>
                  </form>
                </section>
              )}
            </div>
          )
        ) : (
          /* Catalog View */
          <div className="space-y-12">
            <section className="glass-panel rounded-3xl p-7 sm:p-11 border border-white/[0.08] space-y-4">
              <p className="text-xs font-semibold text-[#00D98B] uppercase tracking-[0.18em]">
                TASKPAY.COM
              </p>
              <h1 className="text-3xl sm:text-5xl font-bold text-[#F8FAFC] tracking-tight">
                Academic Marketplace
              </h1>
              <p className="text-base sm:text-lg font-medium text-[#CBD5E1]">
                Academic Support, Learning Resources and Professional Study Services
              </p>
              <p className="text-sm text-[#94A3B8] max-w-2xl leading-relaxed">
                Discover academic support services and learning resources in one convenient marketplace. Explore research guidance, academic editing, proofreading, formatting, tutoring and other legitimate educational services.
              </p>
              <div className="pt-2 flex items-start gap-2.5 text-xs text-[#94A3B8] max-w-3xl">
                <ShieldCheck className="w-4 h-4 text-[#00D98B] shrink-0 mt-0.5" />
                <span>{ACADEMIC_INTEGRITY_NOTICE}</span>
              </div>
            </section>

            {/* Category Cards */}
            <section className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl sm:text-2xl font-bold text-[#F8FAFC]">
                  Browse by Category
                </h2>
                {selectedCategory !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('all')}
                    className="text-xs font-semibold text-[#00D98B] hover:underline cursor-pointer"
                  >
                    Show All Categories
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {categories.map((cat) => {
                  const count = serviceCountByCat[cat.id] || 0;
                  const active = selectedCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategory(active ? 'all' : cat.id)}
                      className={`text-left rounded-2xl p-5 border transition-colors cursor-pointer flex flex-col justify-between gap-4 ${
                        active
                          ? 'bg-[#00D98B]/12 border-[#00D98B]/45'
                          : 'glass-card border-white/[0.08] hover:border-[#00D98B]/30'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="w-9 h-9 rounded-xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] flex items-center justify-center">
                            <AcademicCategoryIcon
                              iconKey={cat.iconKey}
                              iconUrl={cat.iconUrl}
                              alt={cat.name}
                              className="w-4 h-4"
                            />
                          </div>
                          <span className="text-[11px] text-[#94A3B8] tabular-nums">
                            {count} published
                          </span>
                        </div>
                        <h3 className="text-sm font-semibold text-[#F8FAFC]">{cat.name}</h3>
                        <p className="text-xs text-[#94A3B8] leading-relaxed">{cat.description}</p>
                        {cat.highlights && cat.highlights.length > 0 && (
                          <ul className="text-[11px] text-[#CBD5E1]/75 space-y-0.5 pt-1">
                            {cat.highlights.slice(0, 4).map((h) => (
                              <li key={h}>• {h}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <span className="text-xs font-semibold text-[#00D98B] inline-flex items-center gap-1">
                        {active ? 'Selected' : 'Explore Services'}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Published Services List */}
            <section className="space-y-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <h2 className="text-xl sm:text-2xl font-bold text-[#F8FAFC]">
                  Published Services
                  <span className="ml-2 text-sm font-medium text-[#64748B] tabular-nums">
                    ({filteredServices.length})
                  </span>
                </h2>

                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="relative">
                    <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Search services..."
                      className="w-full sm:w-64 rounded-xl bg-[#080F1B]/90 border border-white/[0.1] pl-9 pr-3 py-2 text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00D98B]"
                    />
                  </div>
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortOption)}
                    className="rounded-xl bg-[#080F1B]/90 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#00D98B]"
                  >
                    <option value="newest">Sort: Newest</option>
                    <option value="price_asc">Price: Low to High</option>
                    <option value="price_desc">Price: High to Low</option>
                    <option value="name_asc">Name: A to Z</option>
                  </select>
                </div>
              </div>

              {filteredServices.length === 0 ? (
                <div className="glass-panel rounded-3xl p-12 text-center space-y-3">
                  <FileText className="w-10 h-10 text-[#64748B] mx-auto" />
                  <h3 className="text-lg font-semibold text-[#F8FAFC]">
                    No published services match right now
                  </h3>
                  <p className="text-sm text-[#94A3B8] max-w-md mx-auto">
                    Only actual published academic services approved by platform administration appear here. No sample listings or fabricated providers are displayed.
                  </p>
                  {(selectedCategory !== 'all' || searchTerm.trim()) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCategory('all');
                        setSearchTerm('');
                      }}
                      className="mt-2 text-xs font-semibold text-[#00D98B] underline underline-offset-4 cursor-pointer"
                    >
                      Clear filters
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {filteredServices.map((svc) => (
                    <article
                      key={svc.id}
                      className="glass-card rounded-2xl p-6 flex flex-col justify-between gap-5 border border-white/[0.08] hover:border-[#00D98B]/35 transition-colors"
                    >
                      <div className="space-y-2.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
                          {svc.categoryName}
                        </p>
                        <h3 className="text-lg font-semibold text-[#F8FAFC] leading-snug">
                          {svc.name}
                        </h3>
                        <p className="text-xs text-[#94A3B8] leading-relaxed line-clamp-3">
                          {svc.shortDescription || svc.description}
                        </p>
                        {svc.deliveryTimeframe && (
                          <p className="text-[11px] text-[#CBD5E1]/75 inline-flex items-center gap-1.5 pt-1">
                            <Clock className="w-3.5 h-3.5 text-[#00D98B]" />
                            Delivery: {svc.deliveryTimeframe}
                          </p>
                        )}
                      </div>

                      <div className="pt-4 border-t border-white/[0.08] flex items-center justify-between gap-3">
                        <span className="text-base font-bold text-[#00D98B] tabular-nums">
                          {formatAcademicPrice(svc.price, svc.currency, svc.isPaid)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onNavigate(`/academic-marketplace/${encodeURIComponent(svc.id)}`)
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold bg-white/[0.06] text-[#F8FAFC] hover:bg-[#00D98B] hover:text-[#050A12] transition cursor-pointer"
                        >
                          <span>View Service</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      <PublicFooter
        onNavigate={onNavigate}
        supportEmail={settings.supportEmail || BRAND.publicSupportEmail}
      />
    </div>
  );
}
