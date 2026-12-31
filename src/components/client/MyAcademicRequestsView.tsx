import { useCallback, useEffect, useRef, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { authedFetch } from '../../lib/apiAuth';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  GraduationCap,
  Loader2,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Send,
  XCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  ACADEMIC_PAYMENT_STATUS_LABELS,
  ACADEMIC_REQUEST_STATUS_LABELS,
  formatAcademicPrice,
  isSafeHttpsUrl,
  isSafePaystackCheckoutUrl,
  loadClientAcademicRequests,
} from '../../lib/academicMarketplace';
import type { AcademicRequestStatus, AcademicServiceRequest } from '../../types';

interface MyAcademicRequestsViewProps {
  search?: string;
  onNavigate: (path: string, replace?: boolean) => void;
  onToast: (type: 'success' | 'error', text: string) => void;
}

const STATUS_STYLE: Record<AcademicRequestStatus, string> = {
  submitted: 'text-sky-300 bg-sky-500/10 border-sky-500/25',
  under_review: 'text-indigo-200 bg-indigo-500/10 border-indigo-400/25',
  awaiting_payment: 'text-amber-300 bg-amber-500/10 border-amber-500/25',
  payment_verified: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25',
  accepted: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25',
  in_progress: 'text-cyan-300 bg-cyan-500/10 border-cyan-500/25',
  awaiting_client_info: 'text-amber-200 bg-amber-500/15 border-amber-500/35',
  completed: 'text-[#00D98B] bg-[#00D98B]/15 border-[#00D98B]/30',
  rejected: 'text-rose-300 bg-rose-500/10 border-rose-500/25',
  cancelled: 'text-[#94A3B8] bg-white/[0.04] border-white/[0.1]',
};

export function MyAcademicRequestsView({
  search = '',
  onNavigate,
  onToast,
}: MyAcademicRequestsViewProps) {
  const { firebaseUser, profile } = useAuth();
  const uid = firebaseUser?.uid || '';

  const [requests, setRequests] = useState<AcademicServiceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [checkoutUrls, setCheckoutUrls] = useState<Record<string, string>>({});
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const autoVerifiedRef = useRef('');

  const refresh = useCallback(async () => {
    if (!uid) {
      setLoading(false);
      return;
    }
    try {
      const list = await loadClientAcademicRequests(uid);
      setRequests(list);
    } finally {
      setLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleVerifyPayment = useCallback(
    async (req: AcademicServiceRequest, refOverride?: string) => {
      const cleanRef = (refOverride || req.paymentReference || req.reference).trim();
      if (!cleanRef || !uid) return;
      setBusyId(req.id);
      try {
        const response = await authedFetch('/api/academic-payments/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reference: cleanRef,
            expectedAmount: req.amount,
            expectedCurrency: req.currency,
            requestId: req.id,
            userId: uid,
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
          onToast('error', data.error || 'Unable to verify payment right now.');
          return;
        }
        if (data.verified && data.receipt) {
          await updateDoc(doc(db, 'academicRequests', req.id), {
            paymentStatus: 'pending_verification',
            paymentReceipt: String(data.receipt).slice(0, 128),
            latestUpdate: 'Paystack confirmed payment. Awaiting final administrator confirmation.',
            updatedAt: serverTimestamp(),
          });
          onToast('success', 'Paystack confirmed your payment and queued it for approval.');
          await refresh();
        } else if (data.status === 'failed') {
          await updateDoc(doc(db, 'academicRequests', req.id), {
            paymentStatus: 'failed',
            latestUpdate: `Payment reported status: ${data.gatewayStatus || 'failed'}.`,
            updatedAt: serverTimestamp(),
          });
          onToast('error', `Paystack reported status: ${data.gatewayStatus || 'failed'}.`);
          await refresh();
        } else {
          onToast('error', `Payment is currently "${data.gatewayStatus || 'pending'}".`);
        }
      } catch {
        onToast('error', 'Network error verifying payment.');
      } finally {
        setBusyId(null);
      }
    },
    [uid, onToast, refresh],
  );

  useEffect(() => {
    if (loading || !search || requests.length === 0) return;
    const params = new URLSearchParams(search);
    const refParam = (params.get('academicPayRef') || '').trim();
    const reqIdParam = (params.get('requestId') || '').trim();
    if (!refParam || autoVerifiedRef.current === refParam) return;
    const target = requests.find((r) => r.id === reqIdParam || r.reference === refParam);
    if (!target) return;
    autoVerifiedRef.current = refParam;
    void handleVerifyPayment(target, refParam).finally(() => {
      onNavigate('/client', true);
    });
  }, [loading, search, requests, handleVerifyPayment, onNavigate]);

  const handleStartPaystack = async (req: AcademicServiceRequest) => {
    if (!firebaseUser?.email) {
      onToast('error', 'A verified client email is required.');
      return;
    }
    setBusyId(req.id);
    try {
      const response = await authedFetch('/api/academic-payments/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: firebaseUser.email,
          amount: req.amount,
          currency: req.currency,
          reference: req.paymentReference || req.reference,
          requestId: req.id,
          serviceId: req.serviceId,
          serviceName: req.serviceName,
          userId: uid,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        authorizationUrl?: string;
      };
      if (!response.ok || !data.authorizationUrl) {
        onToast('error', data.error || 'Unable to start Paystack checkout.');
        return;
      }
      if (!isSafePaystackCheckoutUrl(data.authorizationUrl)) {
        onToast('error', 'Received an invalid checkout link. Aborted for safety.');
        return;
      }
      setCheckoutUrls((prev) => ({ ...prev, [req.id]: data.authorizationUrl! }));
      onToast('success', 'Paystack checkout link ready below.');
    } catch {
      onToast('error', 'Network error initializing Paystack checkout.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelRequest = async (req: AcademicServiceRequest) => {
    setBusyId(req.id);
    try {
      await updateDoc(doc(db, 'academicRequests', req.id), {
        status: 'cancelled',
        latestUpdate: 'Cancelled by client.',
        updates: [
          ...(req.updates || []),
          {
            status: 'cancelled',
            message: 'Cancelled by client.',
            authorName: (profile?.displayName || 'Client').slice(0, 80),
            authorRole: 'Client',
            createdAt: new Date().toISOString(),
          },
        ].slice(-40),
        updatedAt: serverTimestamp(),
      });
      onToast('success', `Request ${req.reference} cancelled.`);
      await refresh();
    } catch {
      onToast('error', 'Could not cancel this request.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSendClarification = async (req: AcademicServiceRequest) => {
    const msg = (replyText[req.id] || '').trim();
    if (msg.length < 3) {
      onToast('error', 'Enter your reply before sending.');
      return;
    }
    setBusyId(req.id);
    try {
      await updateDoc(doc(db, 'academicRequests', req.id), {
        status: 'under_review',
        latestUpdate: `Client replied: ${msg.slice(0, 320)}`,
        updates: [
          ...(req.updates || []),
          {
            status: 'under_review',
            message: msg.slice(0, 600),
            authorName: (profile?.displayName || 'Client').slice(0, 80),
            authorRole: 'Client',
            createdAt: new Date().toISOString(),
          },
        ].slice(-40),
        updatedAt: serverTimestamp(),
      });
      setReplyText((prev) => ({ ...prev, [req.id]: '' }));
      onToast('success', 'Your clarification has been sent.');
      await refresh();
    } catch {
      onToast('error', 'Could not send clarification right now.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#00D98B]">
            Academic Marketplace
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#F8FAFC] mt-1">
            My Academic Requests
          </h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Track submissions, payment verification, processing updates, and completed requests.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void refresh()}
            className="glass-btn inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium text-[#CBD5E1] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/academic-marketplace')}
            className="cta-emerald-glow inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] hover:bg-[#0BE897] cursor-pointer"
          >
            Browse Services
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="glass-card rounded-2xl p-10 flex items-center justify-center gap-3 text-sm text-[#94A3B8]">
          <Loader2 className="w-4 h-4 animate-spin text-[#00D98B]" />
          <span>Loading your academic requests...</span>
        </div>
      ) : requests.length === 0 ? (
        <div className="glass-panel rounded-3xl p-12 text-center space-y-3">
          <GraduationCap className="w-10 h-10 text-[#64748B] mx-auto" />
          <h2 className="text-lg font-semibold text-[#F8FAFC]">No academic requests yet</h2>
          <p className="text-sm text-[#94A3B8] max-w-md mx-auto">
            Explore legitimate academic guidance, editing, formatting, tutoring, and learning resources in the TASKPAY.COM Academic Marketplace.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('/academic-marketplace')}
            className="mt-2 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-[#84CC16] to-[#00D98B] text-[#050A12] cursor-pointer"
          >
            Explore Academic Marketplace
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {requests.map((req) => {
            const expanded = expandedId === req.id;
            const createdStr = req.createdAt?.toDate
              ? req.createdAt.toDate().toLocaleDateString('en-US', {
                  year: 'numeric',
                  month: 'short',
                  day: 'numeric',
                })
              : '—';
            const canCancel = ['submitted', 'awaiting_payment', 'under_review'].includes(
              req.status,
            );
            const url = checkoutUrls[req.id];

            return (
              <article
                key={req.id}
                className="glass-card rounded-2xl border border-white/[0.08] overflow-hidden"
              >
                <div className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono text-xs text-[#94A3B8]">{req.reference}</span>
                      <span
                        className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-lg border ${STATUS_STYLE[req.status]}`}
                      >
                        {ACADEMIC_REQUEST_STATUS_LABELS[req.status]}
                      </span>
                      <span className="text-[11px] text-[#CBD5E1] bg-white/[0.05] border border-white/[0.08] rounded-lg px-2 py-0.5">
                        {ACADEMIC_PAYMENT_STATUS_LABELS[req.paymentStatus]}
                      </span>
                    </div>
                    <h2 className="text-base font-semibold text-[#F8FAFC] truncate">
                      {req.serviceName}
                    </h2>
                    <p className="text-xs text-[#94A3B8]">
                      Submitted {createdStr} · {req.categoryName}
                      {req.isPaid ? ` · ${formatAcademicPrice(req.amount, req.currency, true)}` : ' · Free'}
                      {req.assignedTeam ? ` · Team: ${req.assignedTeam}` : ''}
                    </p>
                    {req.latestUpdate && (
                      <p className="text-xs text-[#CBD5E1]/90 pt-1">
                        <span className="text-[#00D98B] font-medium">Latest update:</span>{' '}
                        {req.latestUpdate}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {req.isPaid && req.paymentStatus === 'awaiting_payment' && req.status !== 'cancelled' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleStartPaystack(req)}
                          disabled={busyId === req.id}
                          className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold bg-gradient-to-r from-[#84CC16] to-[#00D98B] text-[#050A12] cursor-pointer disabled:opacity-60"
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          Pay Now
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleVerifyPayment(req)}
                          disabled={busyId === req.id}
                          className="glass-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-[#CBD5E1] cursor-pointer disabled:opacity-60"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Verify
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setExpandedId(expanded ? null : req.id)}
                      className="glass-btn rounded-xl px-3.5 py-2 text-xs font-medium text-[#F8FAFC] cursor-pointer"
                    >
                      {expanded ? 'Hide Details' : 'View Details'}
                    </button>
                  </div>
                </div>

                {url && isSafePaystackCheckoutUrl(url) && (
                  <div className="mx-5 sm:mx-6 mb-4 rounded-xl bg-[#050A12]/80 border border-[#00D98B]/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-[#CBD5E1]">
                      Paystack Checkout ready for <strong className="font-mono">{req.reference}</strong>
                    </span>
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30"
                    >
                      Open Checkout <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}

                {expanded && (
                  <div className="border-t border-white/[0.06] bg-[#050A12]/40 p-5 sm:p-6 space-y-5 text-xs">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <p className="text-[#64748B] uppercase tracking-wider text-[10px] mb-1">
                          Instructions
                        </p>
                        <p className="text-[#CBD5E1] leading-relaxed whitespace-pre-line">
                          {req.instructions}
                        </p>
                      </div>
                      <div className="space-y-2">
                        {req.selectedOptionLabel && (
                          <p className="text-[#CBD5E1]">
                            <span className="text-[#64748B]">Option:</span> {req.selectedOptionLabel}
                          </p>
                        )}
                        {req.subjectDiscipline && (
                          <p className="text-[#CBD5E1]">
                            <span className="text-[#64748B]">Subject / Discipline:</span>{' '}
                            {req.subjectDiscipline}
                          </p>
                        )}
                        {req.requiredDeliveryDate && (
                          <p className="text-[#CBD5E1]">
                            <span className="text-[#64748B]">Requested Date:</span>{' '}
                            {req.requiredDeliveryDate}
                          </p>
                        )}
                        {req.assignedToName && (
                          <p className="text-[#CBD5E1]">
                            <span className="text-[#64748B]">Assigned Specialist:</span>{' '}
                            {req.assignedToName}
                          </p>
                        )}
                        {req.completedAt && (
                          <p className="text-[#00D98B] inline-flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Completed {new Date(req.completedAt).toLocaleDateString()}
                          </p>
                        )}
                      </div>
                    </div>

                    {req.attachments && req.attachments.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-[#64748B] uppercase tracking-wider text-[10px]">
                          Attached Documents
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {req.attachments
                            .filter((att) => isSafeHttpsUrl(att.url))
                            .map((att) => (
                              <a
                                key={att.storagePath || att.url}
                                href={att.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.04] border border-white/[0.1] px-3 py-1.5 text-xs text-[#CBD5E1] hover:border-[#00D98B]/40 hover:text-[#00D98B]"
                              >
                                <Paperclip className="w-3.5 h-3.5" />
                                <span>{att.name}</span>
                              </a>
                            ))}
                        </div>
                      </div>
                    )}

                    {req.status === 'awaiting_client_info' && (
                      <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-4 space-y-2.5">
                        <p className="text-amber-200 font-semibold flex items-center gap-1.5">
                          <AlertTriangle className="w-4 h-4" />
                          Additional Information Requested
                        </p>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={replyText[req.id] || ''}
                            onChange={(e) =>
                              setReplyText((prev) => ({ ...prev, [req.id]: e.target.value }))
                            }
                            placeholder="Write your clarification..."
                            className="flex-1 rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3.5 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#00D98B]"
                          />
                          <button
                            type="button"
                            onClick={() => void handleSendClarification(req)}
                            disabled={busyId === req.id}
                            className="inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" />
                            Send Reply
                          </button>
                        </div>
                      </div>
                    )}

                    {req.updates && req.updates.length > 0 && (
                      <div className="space-y-2 pt-3 border-t border-white/[0.06]">
                        <p className="text-[#64748B] uppercase tracking-wider text-[10px] inline-flex items-center gap-1.5">
                          <MessageSquare className="w-3 h-3" />
                          Update Timeline
                        </p>
                        <ul className="space-y-2">
                          {req.updates.map((u, idx) => (
                            <li
                              key={`${u.createdAt}-${idx}`}
                              className="rounded-lg bg-white/[0.03] border border-white/[0.05] px-3.5 py-2 flex flex-col gap-0.5"
                            >
                              <div className="flex items-center justify-between gap-2 text-[10px] text-[#64748B]">
                                <span className="font-semibold text-[#CBD5E1]">
                                  {ACADEMIC_REQUEST_STATUS_LABELS[u.status]} · {u.authorRole}
                                </span>
                                <span>{new Date(u.createdAt).toLocaleString()}</span>
                              </div>
                              <p className="text-xs text-[#CBD5E1]/90">{u.message}</p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {canCancel && (
                      <div className="pt-2 flex justify-end">
                        <button
                          type="button"
                          onClick={() => void handleCancelRequest(req)}
                          disabled={busyId === req.id}
                          className="inline-flex items-center gap-1.5 text-xs text-rose-300 hover:text-rose-200 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Cancel Request
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
