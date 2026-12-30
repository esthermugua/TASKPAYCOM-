import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Headphones,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Star,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { attachAuditLog, writeAuditLog } from '../../lib/audit';
import { formatDateTime, makeId } from '../../lib/format';
import type {
  ComplaintCategory,
  ComplaintItem,
  ComplaintStatus,
  ConnectConversation,
  ConnectMessage,
  EmailQueueItem,
  ReviewItem,
  ReviewStatus,
  TicketItem,
  TicketStatus,
  UserProfile,
} from '../../types';
import { StatusLabel } from '../StatusLabel';

export type CommsSection = 'connect' | 'complaints' | 'support' | 'reviews' | 'email_delivery';

interface CommsAndSupportProps {
  initialSection: CommsSection;
  onToast: (type: 'success' | 'error', text: string) => void;
}

interface ProviderStatus {
  transactionalConfigured: boolean;
  provider: string;
  gmailOAuthAvailable: boolean;
}

export function CommsAndSupport({ initialSection, onToast }: CommsAndSupportProps) {
  const { firebaseUser } = useAuth();
  const [section, setSection] = useState<CommsSection>(initialSection);

  // Reviews & Tickets
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [complaints, setComplaints] = useState<ComplaintItem[]>([]);
  const [emailQueue, setEmailQueue] = useState<EmailQueueItem[]>([]);
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);

  // TASKPAY CONNECT
  const [conversations, setConversations] = useState<ConnectConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ConnectMessage[]>([]);
  const [msgDraft, setMsgDraft] = useState('');
  const [newConvOpen, setNewConvOpen] = useState(false);
  const [newConvSubject, setNewConvSubject] = useState('');
  const [newConvType, setNewConvType] = useState<ConnectConversation['type']>('client');
  const [newConvParticipant, setNewConvParticipant] = useState('');

  // Reply drafts
  const [ticketReplies, setTicketReplies] = useState<Record<string, string>>({});
  const [complaintReplies, setComplaintReplies] = useState<Record<string, string>>({});
  const [showNewComplaint, setShowNewComplaint] = useState(false);
  const [compClientUid, setCompClientUid] = useState('');
  const [compCat, setCompCat] = useState<ComplaintCategory>('payment');
  const [compSubject, setCompSubject] = useState('');
  const [compDesc, setCompDesc] = useState('');

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const loadAll = useCallback(async () => {
    try {
      const [rSnap, tSnap, cSnap, eqSnap, uSnap] = await Promise.all([
        getDocs(query(collection(db, 'reviews'), limit(200))),
        getDocs(query(collection(db, 'tickets'), limit(200))),
        getDocs(query(collection(db, 'complaints'), limit(200))).catch(() => null),
        getDocs(query(collection(db, 'emailQueue'), limit(150))).catch(() => null),
        getDocs(query(collection(db, 'users'), limit(200))),
      ]);
      setReviews(rSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as ReviewItem));
      setTickets(tSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as TicketItem));
      setComplaints(cSnap ? cSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as ComplaintItem) : []);
      setEmailQueue(eqSnap ? eqSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as EmailQueueItem) : []);
      const uList = uSnap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
      setUsers(uList);
      if (!newConvParticipant && uList.length > 0) setNewConvParticipant(uList[0].uid);
      if (!compClientUid) {
        const fc = uList.find((u) => u.role === 'client');
        if (fc) setCompClientUid(fc.uid);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'reviews');
    }
    try {
      const res = await fetch('/api/email/provider-status');
      if (res.ok) setProviderStatus((await res.json()) as ProviderStatus);
    } catch {
      setProviderStatus({ transactionalConfigured: false, provider: 'none', gmailOAuthAvailable: false });
    }
  }, [newConvParticipant, compClientUid]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Real-time conversations listener
  useEffect(() => {
    const unsub = onSnapshot(
      query(collection(db, 'conversations'), limit(100)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ConnectConversation);
        setConversations(list);
      },
      () => {},
    );
    return () => unsub();
  }, []);

  // Real-time active conversation messages
  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    const unsub = onSnapshot(
      query(collection(db, 'conversations', activeConvId, 'messages'), limit(200)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }) as ConnectMessage)
          .sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0));
        setMessages(list);
      },
      () => {},
    );
    return () => unsub();
  }, [activeConvId]);

  const createConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !newConvSubject.trim()) return;
    const other = users.find((u) => u.uid === newConvParticipant);
    const id = makeId('cnv');
    const participants = Array.from(new Set([firebaseUser.uid, ...(other ? [other.uid] : [])]));
    const names: Record<string, string> = {
      [firebaseUser.uid]: firebaseUser.email || 'Super Admin',
    };
    if (other) names[other.uid] = other.displayName || other.email;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'conversations', id), {
        id,
        type: newConvType,
        subject: newConvSubject.trim().slice(0, 140),
        participants,
        participantNames: names,
        assignedToUid: firebaseUser.uid,
        assignedToName: firebaseUser.email || 'Super Admin',
        status: 'open',
        lastMessage: 'Conversation started.',
        lastSenderEmail: firebaseUser.email || 'super_admin',
        createdBy: firebaseUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setNewConvOpen(false);
      setNewConvSubject('');
      setActiveConvId(id);
      onToast('success', 'TASKPAY CONNECT conversation created.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'conversations');
    }
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !activeConvId || !msgDraft.trim()) return;
    const msgId = makeId('msg');
    const text = msgDraft.trim().slice(0, 2000);
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'conversations', activeConvId, 'messages', msgId), {
        id: msgId,
        conversationId: activeConvId,
        senderUid: firebaseUser.uid,
        senderEmail: firebaseUser.email || 'super_admin',
        senderName: firebaseUser.displayName || firebaseUser.email || 'Super Admin',
        body: text,
        isInternal: false,
        attachmentUrl: '',
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'conversations', activeConvId), {
        lastMessage: text.slice(0, 160),
        lastSenderEmail: firebaseUser.email || 'super_admin',
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setMsgDraft('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `conversations/${activeConvId}/messages`);
    }
  };

  const reviewStats = useMemo(() => {
    if (reviews.length === 0) return { avg: 0, dist: [0, 0, 0, 0, 0] };
    const dist = [0, 0, 0, 0, 0];
    let sum = 0;
    reviews.forEach((r) => {
      sum += r.rating;
      const idx = Math.max(0, Math.min(4, Math.round(r.rating) - 1));
      dist[idx] += 1;
    });
    return { avg: sum / reviews.length, dist };
  }, [reviews]);

  const moderateReview = async (rev: ReviewItem, status: ReviewStatus, featured?: boolean) => {
    if (!firebaseUser) return;
    const batch = writeBatch(db);
    const updates: Record<string, unknown> = {
      status,
      moderatedBy: (firebaseUser.email || firebaseUser.uid).slice(0, 160),
      updatedAt: serverTimestamp(),
    };
    if (featured !== undefined) updates.featuredOnHomepage = featured;
    batch.update(doc(db, 'reviews', rev.id), updates);
    attachAuditLog(batch, {
      actorUid: firebaseUser.uid,
      actorEmail: firebaseUser.email || 'super_admin',
      action: `REVIEW_${status.toUpperCase()}`,
      targetType: 'reviews',
      targetId: rev.id,
      summary: `Set review "${rev.title}" to ${status}${featured !== undefined ? ` (featured=${featured})` : ''}.`,
    });
    await batch.commit();
    onToast('success', 'Review updated.');
    await loadAll();
  };

  const deleteReview = async (rev: ReviewItem) => {
    if (!firebaseUser) return;
    await deleteDoc(doc(db, 'reviews', rev.id));
    await writeAuditLog({
      actorUid: firebaseUser.uid,
      actorEmail: firebaseUser.email || 'super_admin',
      action: 'REVIEW_DELETED',
      targetType: 'reviews',
      targetId: rev.id,
      summary: `Deleted review "${rev.title}".`,
    });
    onToast('success', 'Review deleted.');
    await loadAll();
  };

  const updateTicket = async (t: TicketItem, nextStatus: TicketStatus) => {
    if (!firebaseUser) return;
    const reply = (ticketReplies[t.id] ?? t.adminReply ?? '').trim();
    const batch = writeBatch(db);
    batch.update(doc(db, 'tickets', t.id), {
      status: nextStatus,
      adminReply: reply.slice(0, 1000),
      resolvedBy: (firebaseUser.email || firebaseUser.uid).slice(0, 160),
      updatedAt: serverTimestamp(),
    });
    attachAuditLog(batch, {
      actorUid: firebaseUser.uid,
      actorEmail: firebaseUser.email || 'super_admin',
      action: `TICKET_${nextStatus.toUpperCase()}`,
      targetType: 'tickets',
      targetId: t.id,
      summary: `Updated ticket "${t.subject}" to ${nextStatus}.`,
    });
    await batch.commit();
    onToast('success', `Ticket marked ${nextStatus}.`);
    await loadAll();
  };

  const createComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !compSubject.trim() || !compDesc.trim()) return;
    const client = users.find((u) => u.uid === compClientUid);
    const id = makeId('cmp');
    const batch = writeBatch(db);
    batch.set(doc(db, 'complaints', id), {
      id,
      clientUid: client?.uid || firebaseUser.uid,
      clientName: client?.displayName || client?.email || 'Client',
      category: compCat,
      subject: compSubject.trim(),
      description: compDesc.trim(),
      status: 'new',
      priority: 'medium',
      assignedToUid: firebaseUser.uid,
      assignedToName: firebaseUser.email || 'Super Admin',
      clientResponse: '',
      evidenceUrls: [],
      resolutionSummary: '',
      escalated: false,
      updatedBy: firebaseUser.email || 'super_admin',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    attachAuditLog(batch, {
      actorUid: firebaseUser.uid,
      actorEmail: firebaseUser.email || 'super_admin',
      action: 'COMPLAINT_LOGGED',
      targetType: 'complaints',
      targetId: id,
      summary: `Logged complaint "${compSubject.trim()}" (${compCat}).`,
    });
    await batch.commit();
    setShowNewComplaint(false);
    setCompSubject('');
    setCompDesc('');
    onToast('success', 'Complaint logged.');
    await loadAll();
  };

  const updateComplaint = async (c: ComplaintItem, status: ComplaintStatus, escalated?: boolean) => {
    if (!firebaseUser) return;
    const response = (complaintReplies[c.id] ?? c.clientResponse ?? '').trim();
    const batch = writeBatch(db);
    batch.update(doc(db, 'complaints', c.id), {
      status,
      clientResponse: response.slice(0, 1000),
      escalated: escalated ?? c.escalated,
      updatedBy: firebaseUser.email || 'super_admin',
      updatedAt: serverTimestamp(),
    });
    attachAuditLog(batch, {
      actorUid: firebaseUser.uid,
      actorEmail: firebaseUser.email || 'super_admin',
      action: `COMPLAINT_${status.toUpperCase()}`,
      targetType: 'complaints',
      targetId: c.id,
      summary: `Updated complaint "${c.subject}" to ${status}.`,
    });
    await batch.commit();
    onToast('success', `Complaint marked ${status.replace(/_/g, ' ')}.`);
    await loadAll();
  };

  const tabs: { id: CommsSection; label: string; icon: typeof MessageSquare }[] = [
    { id: 'connect', label: 'TASKPAY CONNECT', icon: MessageSquare },
    { id: 'complaints', label: `Complaints (${complaints.length})`, icon: ShieldAlert },
    { id: 'support', label: `Support (${tickets.length})`, icon: Headphones },
    { id: 'reviews', label: `Reviews (${reviews.length})`, icon: Star },
    { id: 'email_delivery', label: 'Email Delivery', icon: Mail },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Communication, Support &amp; Reviews</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Participant-scoped messaging, complaints escalation, ticket support, review moderation, and honest email queue telemetry.
          </p>
        </div>
        <button type="button" onClick={() => void loadAll()} className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs text-[#F8FAFC] rounded-xl cursor-pointer">
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                section === t.id
                  ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30'
                  : 'glass-btn text-[#CBD5E1] border-white/[0.08]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {section === 'connect' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 min-h-[420px]">
          <div className="glass-panel rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#F8FAFC]">Conversations</h2>
              <button type="button" onClick={() => setNewConvOpen(true)} className="text-xs font-semibold text-[#00D98B] cursor-pointer">+ New</button>
            </div>
            <div className="space-y-1.5 max-h-[380px] overflow-y-auto">
              {conversations.length === 0 ? (
                <p className="text-xs text-[#94A3B8]">No participant-scoped conversations yet.</p>
              ) : (
                conversations.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setActiveConvId(c.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                      activeConvId === c.id ? 'bg-[#00D98B]/12 border-[#00D98B]/30' : 'bg-white/[0.03] border-white/[0.06] hover:border-white/20'
                    }`}
                  >
                    <p className="text-xs font-semibold text-[#F8FAFC] truncate">{c.subject}</p>
                    <p className="text-[11px] text-[#94A3B8] truncate mt-0.5">{c.lastMessage}</p>
                    <p className="text-[10px] text-[#64748B] capitalize mt-1">{c.type} · {c.status}</p>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="lg:col-span-2 glass-panel rounded-2xl p-4 flex flex-col">
            {!activeConvId ? (
              <div className="flex-1 flex items-center justify-center text-xs text-[#94A3B8]">
                Select or start a TASKPAY CONNECT conversation.
              </div>
            ) : (
              <>
                <div className="flex-1 space-y-2.5 overflow-y-auto max-h-[340px] pr-1">
                  {messages.map((m) => (
                    <div
                      key={m.id}
                      className={`p-3 rounded-xl text-xs max-w-[85%] ${
                        m.senderUid === firebaseUser?.uid
                          ? 'bg-[#00D98B]/15 border border-[#00D98B]/25 ml-auto'
                          : 'bg-white/[0.04] border border-white/[0.08]'
                      }`}
                    >
                      <p className="font-semibold text-[#F8FAFC]">{m.senderName}</p>
                      <p className="text-[#CBD5E1] mt-0.5 whitespace-pre-wrap">{m.body}</p>
                      <p className="text-[10px] text-[#64748B] mt-1">{formatDateTime(m.createdAt)}</p>
                    </div>
                  ))}
                </div>
                <form onSubmit={sendMessage} className="pt-3 border-t border-white/[0.08] flex gap-2 mt-3">
                  <input value={msgDraft} onChange={(e) => setMsgDraft(e.target.value)} placeholder="Type message..." className="tp-input text-xs flex-1" />
                  <button type="submit" className="cta-emerald-glow px-4 py-2 bg-[#00D98B] text-[#050A12] rounded-xl text-xs font-semibold inline-flex items-center gap-1 cursor-pointer">
                    <Send className="w-3.5 h-3.5" /> Send
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {section === 'complaints' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button type="button" onClick={() => setShowNewComplaint(true)} className="cta-emerald-glow inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Log Complaint
            </button>
          </div>
          {complaints.length === 0 ? (
            <div className="glass-panel rounded-2xl p-10 text-center text-sm text-[#94A3B8]">No complaints recorded yet.</div>
          ) : (
            complaints.map((c) => (
              <div key={c.id} className="glass-panel rounded-2xl p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-[#F8FAFC]">{c.subject}</p>
                    <p className="text-[#94A3B8]">{c.clientName} · {c.category.replace(/_/g, ' ')} {c.escalated && <span className="text-rose-400 font-semibold">· Escalated</span>}</p>
                  </div>
                  <StatusLabel status={c.status} />
                </div>
                <p className="text-[#CBD5E1]">{c.description}</p>
                <input
                  value={complaintReplies[c.id] ?? c.clientResponse ?? ''}
                  onChange={(e) => setComplaintReplies((r) => ({ ...r, [c.id]: e.target.value }))}
                  placeholder="Client-facing response (keep internal notes in Client Management → Notes)..."
                  className="tp-input text-xs"
                />
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => void updateComplaint(c, 'under_review')} className="glass-btn px-3 py-1.5 rounded-lg text-[#38BDF8] cursor-pointer">Under Review</button>
                  <button type="button" onClick={() => void updateComplaint(c, 'escalated', true)} className="glass-btn px-3 py-1.5 rounded-lg text-rose-400 cursor-pointer">Escalate</button>
                  <button type="button" onClick={() => void updateComplaint(c, 'resolved')} className="glass-btn px-3 py-1.5 rounded-lg text-[#00D98B] cursor-pointer">Resolve</button>
                  <button type="button" onClick={() => void updateComplaint(c, 'closed')} className="glass-btn px-3 py-1.5 rounded-lg text-[#94A3B8] cursor-pointer">Close</button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {section === 'support' && (
        <div className="space-y-4">
          {tickets.length === 0 ? (
            <div className="glass-panel rounded-2xl p-10 text-center text-sm text-[#94A3B8]">No support tickets open.</div>
          ) : (
            tickets.map((t) => (
              <div key={t.id} className="glass-panel rounded-2xl p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-[#F8FAFC]">{t.subject}</p>
                    <p className="text-[#94A3B8]">{t.userName} · {t.category.replace(/_/g, ' ')} · Priority: {t.priority}</p>
                  </div>
                  <StatusLabel status={t.status} />
                </div>
                <p className="text-[#CBD5E1]">{t.description}</p>
                <input value={ticketReplies[t.id] ?? t.adminReply ?? ''} onChange={(e) => setTicketReplies((r) => ({ ...r, [t.id]: e.target.value }))} placeholder="Reply to client..." className="tp-input text-xs" />
                <div className="flex gap-2">
                  <button type="button" onClick={() => void updateTicket(t, 'in_review')} className="glass-btn px-3 py-1.5 rounded-lg text-[#38BDF8] cursor-pointer">In Review</button>
                  <button type="button" onClick={() => void updateTicket(t, 'resolved')} className="glass-btn px-3 py-1.5 rounded-lg text-[#00D98B] cursor-pointer">Resolve</button>
                  <button type="button" onClick={() => void updateTicket(t, 'closed')} className="glass-btn px-3 py-1.5 rounded-lg text-[#94A3B8] cursor-pointer">Close</button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {section === 'reviews' && (
        <div className="space-y-4">
          <div className="glass-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs text-[#94A3B8]">Average Client Rating</p>
              <p className="text-3xl font-bold text-[#00D98B]">{reviewStats.avg.toFixed(1)} <span className="text-sm text-[#94A3B8]">/ 5.0</span></p>
            </div>
            <div className="flex gap-3 text-xs text-[#CBD5E1]">
              {[5, 4, 3, 2, 1].map((star) => (
                <div key={star} className="text-center">
                  <p className="font-semibold">{star}★</p>
                  <p className="text-[#94A3B8]">{reviewStats.dist[star - 1]}</p>
                </div>
              ))}
            </div>
          </div>

          {reviews.length === 0 ? (
            <div className="glass-panel rounded-2xl p-10 text-center text-sm text-[#94A3B8]">No client reviews submitted yet.</div>
          ) : (
            reviews.map((rev) => (
              <div key={rev.id} className="glass-panel rounded-2xl p-5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold text-[#F8FAFC]">{rev.title} <span className="text-[#00D98B]">({rev.rating}★)</span></p>
                  <StatusLabel status={rev.status} />
                </div>
                <p className="text-[#94A3B8]">{rev.authorName} · {formatDateTime(rev.createdAt)} {rev.featuredOnHomepage && <span className="text-[#38BDF8] font-semibold">· Homepage Testimonial</span>}</p>
                <p className="text-[#CBD5E1]">{rev.body}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="button" onClick={() => void moderateReview(rev, 'published')} className="glass-btn px-3 py-1 text-[#00D98B] rounded-lg cursor-pointer">Approve</button>
                  <button type="button" onClick={() => void moderateReview(rev, 'hidden')} className="glass-btn px-3 py-1 text-[#94A3B8] rounded-lg cursor-pointer">Hide</button>
                  <button type="button" onClick={() => void moderateReview(rev, 'rejected')} className="glass-btn px-3 py-1 text-amber-300 rounded-lg cursor-pointer">Reject</button>
                  <button type="button" onClick={() => void moderateReview(rev, 'published', !rev.featuredOnHomepage)} className="glass-btn px-3 py-1 text-[#38BDF8] rounded-lg cursor-pointer">
                    {rev.featuredOnHomepage ? 'Remove from Homepage' : 'Feature on Homepage'}
                  </button>
                  <button type="button" onClick={() => void deleteReview(rev)} className="glass-btn px-3 py-1 text-rose-400 rounded-lg cursor-pointer">Delete</button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {section === 'email_delivery' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="glass-card rounded-2xl p-4">
              <p className="text-xs text-[#94A3B8]">Transactional Provider</p>
              <p className={`text-sm font-bold mt-1 ${providerStatus?.transactionalConfigured ? 'text-[#00D98B]' : 'text-amber-300'}`}>
                {providerStatus?.transactionalConfigured ? `Active (${providerStatus.provider})` : 'Not Configured'}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-4">
              <p className="text-xs text-[#94A3B8]">Gmail OAuth</p>
              <p className="text-sm font-bold mt-1 text-[#38BDF8]">
                {providerStatus?.gmailOAuthAvailable ? 'Available' : 'Check OAuth Env'}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-4">
              <p className="text-xs text-[#94A3B8]">Queued Records</p>
              <p className="text-xl font-bold text-[#F8FAFC] mt-1">{emailQueue.length}</p>
            </div>
          </div>
          {!providerStatus?.transactionalConfigured && (
            <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 p-4 text-xs text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
              <span>
                No transactional email provider (<code className="text-white">RESEND_API_KEY</code> or <code className="text-white">SMTP_HOST</code>) is configured on the server. Delivery logs reflect actual provider confirmations only — zero simulated deliveries are shown. Use the <strong>Gmail</strong> module for authorized OAuth email communication.
              </span>
            </div>
          )}
          <div className="glass-panel rounded-2xl p-5">
            <h2 className="tp-card-title text-[#F8FAFC] mb-3">Delivery Queue ({emailQueue.length})</h2>
            {emailQueue.length === 0 ? (
              <p className="text-xs text-[#94A3B8]">No transactional emails queued yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[#94A3B8]">
                      <th className="py-2 pr-3">Recipient</th><th className="py-2 px-2">Subject</th><th className="py-2 px-2">Template</th><th className="py-2 px-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {emailQueue.map((q) => (
                      <tr key={q.id}><td className="py-2 pr-3">{q.to}</td><td className="py-2 px-2">{q.subject}</td><td className="py-2 px-2">{q.templateKey}</td><td className="py-2 px-2"><StatusLabel status={q.status} /></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {newConvOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm">
          <form onSubmit={createConversation} className="glass-panel rounded-2xl w-full max-w-md p-6 space-y-4">
            <h2 className="text-base font-bold text-[#F8FAFC]">Start TASKPAY CONNECT Thread</h2>
            <select value={newConvType} onChange={(e) => setNewConvType(e.target.value as ConnectConversation['type'])} className="tp-input text-xs">
              <option value="client">Client Conversation</option>
              <option value="support">Support Conversation</option>
              <option value="staff">Staff Conversation</option>
              <option value="admin">Admin Conversation</option>
            </select>
            <select value={newConvParticipant} onChange={(e) => setNewConvParticipant(e.target.value)} className="tp-input text-xs">
              {users.map((u) => <option key={u.uid} value={u.uid}>{u.displayName || u.email} ({u.role})</option>)}
            </select>
            <input value={newConvSubject} onChange={(e) => setNewConvSubject(e.target.value)} placeholder="Conversation subject *" className="tp-input text-xs" required />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setNewConvOpen(false)} className="glass-btn px-4 py-2 text-xs text-[#CBD5E1] rounded-xl cursor-pointer">Cancel</button>
              <button type="submit" className="cta-emerald-glow px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer">Create</button>
            </div>
          </form>
        </div>
      )}

      {showNewComplaint && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm">
          <form onSubmit={createComplaint} className="glass-panel rounded-2xl w-full max-w-md p-6 space-y-3">
            <h2 className="text-base font-bold text-[#F8FAFC]">Log Client Complaint</h2>
            <select value={compClientUid} onChange={(e) => setCompClientUid(e.target.value)} className="tp-input text-xs">
              {users.filter((u) => u.role === 'client').map((u) => <option key={u.uid} value={u.uid}>{u.displayName || u.email}</option>)}
            </select>
            <select value={compCat} onChange={(e) => setCompCat(e.target.value as ComplaintCategory)} className="tp-input text-xs">
              <option value="payment">Payment Problem</option>
              <option value="withdrawal">Withdrawal Problem</option>
              <option value="premium_activation">Premium &amp; Activation</option>
              <option value="account_access">Account Access</option>
              <option value="task">Task-Related Issue</option>
              <option value="technical">Technical Problem</option>
              <option value="other">Other</option>
            </select>
            <input value={compSubject} onChange={(e) => setCompSubject(e.target.value)} placeholder="Subject *" className="tp-input text-xs" required />
            <textarea rows={3} value={compDesc} onChange={(e) => setCompDesc(e.target.value)} placeholder="Details *" className="tp-input text-xs" required />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowNewComplaint(false)} className="glass-btn px-4 py-2 text-xs text-[#CBD5E1] rounded-xl cursor-pointer">Cancel</button>
              <button type="submit" className="cta-emerald-glow px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer">Save</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
