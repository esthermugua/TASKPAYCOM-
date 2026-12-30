import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  Briefcase,
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { attachAuditLog } from '../../lib/audit';
import { creditSubmissionRewardAtomic } from '../../lib/enterpriseOps';
import { formatDateTime, formatUsd, makeId } from '../../lib/format';
import type { CurrencyCode } from '../../config/brand';
import type {
  AssignmentItem,
  AssignmentStatus,
  AssignmentSubmission,
  SubmissionStatus,
  UserProfile,
} from '../../types';
import { StatusLabel } from '../StatusLabel';

interface MarketplaceControlProps {
  initialSection: 'marketplace' | 'assignments' | 'submissions';
  onToast: (type: 'success' | 'error', text: string) => void;
}

const ASSIGNMENT_STATUS_LIST: AssignmentStatus[] = [
  'draft',
  'open',
  'proposal_pending',
  'assigned',
  'in_progress',
  'submitted',
  'under_review',
  'correction_requested',
  'resubmitted',
  'approved',
  'completed',
  'rejected',
  'disputed',
  'cancelled',
  'paused',
  'archived',
];

function formatReviewCountdown(reviewDueAt?: string): { text: string; urgent: boolean } {
  if (!reviewDueAt) return { text: '90m SLA ready', urgent: false };
  const due = new Date(reviewDueAt).getTime();
  if (Number.isNaN(due)) return { text: 'No timer', urgent: false };
  const diffMin = Math.round((due - Date.now()) / 60000);
  if (diffMin < 0) return { text: `Overdue ${Math.abs(diffMin)}m`, urgent: true };
  return { text: `${diffMin}m remaining`, urgent: diffMin <= 15 };
}

export function MarketplaceControl({ initialSection, onToast }: MarketplaceControlProps) {
  const { firebaseUser } = useAuth();
  const [section, setSection] = useState<'marketplace' | 'assignments' | 'submissions'>(initialSection);
  const [assignments, setAssignments] = useState<AssignmentItem[]>([]);
  const [submissions, setSubmissions] = useState<AssignmentSubmission[]>([]);
  const [clients, setClients] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Create / Edit Assignment form
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [category, setCategory] = useState('Research');
  const [rewardUsd, setRewardUsd] = useState('10');
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [deadline, setDeadline] = useState('');
  const [maxParticipants, setMaxParticipants] = useState('5');
  const [eligibility, setEligibility] = useState('Verified active clients');
  const [requiredAttachments, setRequiredAttachments] = useState('PDF or DOCX report');
  const [briefingUrl, setBriefingUrl] = useState('');
  const [formStatus, setFormStatus] = useState<AssignmentStatus>('draft');
  const [saving, setSaving] = useState(false);

  // Submission review feedback drafts
  const [feedbackDrafts, setFeedbackDrafts] = useState<Record<string, string>>({});
  const [allocatingId, setAllocatingId] = useState<string | null>(null);
  const [allocateUid, setAllocateUid] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [aSnap, sSnap, uSnap] = await Promise.all([
        getDocs(query(collection(db, 'assignments'), limit(200))),
        getDocs(query(collection(db, 'assignmentSubmissions'), limit(300))),
        getDocs(query(collection(db, 'users'), limit(200))),
      ]);
      setAssignments(aSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as AssignmentItem));
      setSubmissions(sSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as AssignmentSubmission));
      setClients(
        uSnap.docs
          .map((d) => ({ uid: d.id, ...d.data() }) as UserProfile)
          .filter((u) => u.role === 'client'),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'assignments');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setInstructions('');
    setCategory('Research');
    setRewardUsd('10');
    setCurrency('USD');
    setDeadline('');
    setMaxParticipants('5');
    setEligibility('Verified active clients');
    setRequiredAttachments('PDF or DOCX report');
    setBriefingUrl('');
    setFormStatus('draft');
  };

  const openEdit = (a: AssignmentItem) => {
    setEditingId(a.id);
    setTitle(a.title);
    setDescription(a.description);
    setInstructions(a.instructions);
    setCategory(a.category);
    setRewardUsd(String(a.rewardUsd));
    setCurrency(a.currency);
    setDeadline(a.deadline);
    setMaxParticipants(String(a.maxParticipants));
    setEligibility(a.eligibility);
    setRequiredAttachments(a.requiredAttachments);
    setBriefingUrl(a.briefingUrl);
    setFormStatus(a.status);
    setShowForm(true);
  };

  const handleSaveAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    if (!title.trim() || !description.trim()) {
      onToast('error', 'Title and description are required.');
      return;
    }
    setSaving(true);
    try {
      const id = editingId || makeId('asg');
      const existing = editingId ? assignments.find((a) => a.id === editingId) : null;
      const batch = writeBatch(db);
      const payload = {
        id,
        title: title.trim().slice(0, 140),
        description: description.trim().slice(0, 1000),
        instructions: instructions.trim().slice(0, 2000),
        category: category.trim().slice(0, 60),
        rewardUsd: Math.max(0.5, Number(rewardUsd) || 1),
        currency,
        deadline: deadline.trim(),
        maxParticipants: Math.max(1, Number(maxParticipants) || 1),
        eligibility: eligibility.trim().slice(0, 200),
        requiredAttachments: requiredAttachments.trim().slice(0, 200),
        briefingUrl: briefingUrl.trim().slice(0, 500),
        status: formStatus,
        assignedToUid: existing?.assignedToUid || '',
        assignedToName: existing?.assignedToName || '',
        version: existing ? (existing.version || 1) + 1 : 1,
        createdBy: existing?.createdBy || firebaseUser.uid,
        updatedAt: serverTimestamp(),
      };
      if (editingId) {
        batch.update(doc(db, 'assignments', id), payload);
      } else {
        batch.set(doc(db, 'assignments', id), { ...payload, createdAt: serverTimestamp() });
      }
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: editingId ? 'ASSIGNMENT_UPDATED' : 'ASSIGNMENT_CREATED',
        targetType: 'assignments',
        targetId: id,
        summary: `${editingId ? 'Updated' : 'Created'} assignment "${payload.title}" (${payload.status}, $${payload.rewardUsd}).`,
      });
      await batch.commit();
      onToast('success', editingId ? 'Assignment updated.' : 'Assignment saved.');
      setShowForm(false);
      resetForm();
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'assignments');
    } finally {
      setSaving(false);
    }
  };

  const changeAssignmentStatus = async (a: AssignmentItem, nextStatus: AssignmentStatus) => {
    if (!firebaseUser) return;
    setBusyId(a.id);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'assignments', a.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'ASSIGNMENT_STATUS_CHANGED',
        targetType: 'assignments',
        targetId: a.id,
        summary: `Assignment "${a.title}" changed ${a.status} → ${nextStatus}.`,
        previousValue: a.status,
        newValue: nextStatus,
      });
      await batch.commit();
      onToast('success', `Assignment moved to ${nextStatus.replace(/_/g, ' ')}.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `assignments/${a.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const allocateAssignment = async (a: AssignmentItem) => {
    if (!firebaseUser || !allocateUid) return;
    const client = clients.find((c) => c.uid === allocateUid);
    if (!client) return;
    setBusyId(a.id);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'assignments', a.id), {
        assignedToUid: client.uid,
        assignedToName: client.displayName || client.email,
        status: 'assigned',
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'ASSIGNMENT_ALLOCATED',
        targetType: 'assignments',
        targetId: a.id,
        summary: `Allocated "${a.title}" to ${client.displayName || client.email}.`,
      });
      await batch.commit();
      setAllocatingId(null);
      setAllocateUid('');
      onToast('success', `Allocated to ${client.displayName || client.email}.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `assignments/${a.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmissionAction = async (
    sub: AssignmentSubmission,
    action: SubmissionStatus,
  ) => {
    if (!firebaseUser) return;
    const feedback = (feedbackDrafts[sub.id] ?? sub.reviewerFeedback ?? '').trim();
    const actor = { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' };
    setBusyId(sub.id);
    try {
      if (action === 'approved') {
        const res = await creditSubmissionRewardAtomic({ actor, submission: sub, feedback });
        onToast(
          'success',
          res.alreadyCredited
            ? 'Submission already credited previously (duplicate prevented).'
            : `Approved and credited ${formatUsd(sub.rewardUsd)} atomically.`,
        );
      } else {
        const batch = writeBatch(db);
        const updates: Record<string, unknown> = {
          status: action,
          reviewerFeedback: feedback.slice(0, 600),
          reviewedBy: actor.email.slice(0, 160),
          updatedAt: serverTimestamp(),
        };
        if (action === 'under_review' && !sub.reviewDueAt) {
          updates.reviewDueAt = new Date(Date.now() + 90 * 60 * 1000).toISOString();
        }
        batch.update(doc(db, 'assignmentSubmissions', sub.id), updates);
        attachAuditLog(batch, {
          actorUid: actor.uid,
          actorEmail: actor.email,
          action: `SUBMISSION_${action.toUpperCase()}`,
          targetType: 'assignmentSubmissions',
          targetId: sub.id,
          summary: `Submission for "${sub.assignmentTitle}" (${sub.clientName}) moved to ${action}.`,
          previousValue: sub.status,
          newValue: action,
          reason: feedback || `Transitioned to ${action}`,
        });
        await batch.commit();
        onToast('success', `Submission marked ${action.replace(/_/g, ' ')}.`);
      }
      await loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update submission.');
    } finally {
      setBusyId(null);
    }
  };

  const filteredAssignments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assignments.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (q && !`${a.title} ${a.category} ${a.assignedToName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [assignments, search, statusFilter]);

  const filteredSubmissions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return submissions.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (q && !`${s.assignmentTitle} ${s.clientName} ${s.workSummary}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [submissions, search, statusFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Marketplace &amp; Assignment Control</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Manage full assignment lifecycles, 90-minute review queues, corrections, disputes, and duplicate-safe wallet credits.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              resetForm();
              setShowForm(true);
            }}
            className="cta-emerald-glow inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            New Assignment
          </button>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'marketplace', label: 'Marketplace Control', icon: Briefcase },
            { id: 'assignments', label: `Assignments (${assignments.length})`, icon: ClipboardList },
            { id: 'submissions', label: `Submission Reviews (${submissions.length})`, icon: Clock },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = section === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSection(t.id);
                setStatusFilter('all');
              }}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                active
                  ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30'
                  : 'glass-btn text-[#CBD5E1] border-white/[0.08]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Filters */}
      <div className="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title, category, or client..."
            className="tp-input !pl-9 text-xs"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="tp-input !w-auto text-xs"
        >
          <option value="all">All Statuses</option>
          {(section === 'submissions'
            ? ['proposal_pending', 'in_progress', 'submitted', 'under_review', 'correction_requested', 'resubmitted', 'approved', 'rejected', 'disputed', 'completed']
            : ASSIGNMENT_STATUS_LIST
          ).map((st) => (
            <option key={st} value={st}>
              {st.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      </div>

      {/* Create/Edit Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm overflow-y-auto">
          <form onSubmit={handleSaveAssignment} className="glass-panel rounded-2xl w-full max-w-2xl p-6 space-y-4 my-8">
            <h2 className="text-base font-bold text-[#F8FAFC]">
              {editingId ? 'Edit Assignment' : 'Create Marketplace Assignment'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#CBD5E1] mb-1">Assignment Title *</label>
                <input value={title} onChange={(e) => setTitle(e.target.value)} className="tp-input text-xs" required />
              </div>
              <div>
                <label className="block text-xs text-[#CBD5E1] mb-1">Category</label>
                <input value={category} onChange={(e) => setCategory(e.target.value)} className="tp-input text-xs" />
              </div>
              <div>
                <label className="block text-xs text-[#CBD5E1] mb-1">Publication Status</label>
                <select value={formStatus} onChange={(e) => setFormStatus(e.target.value as AssignmentStatus)} className="tp-input text-xs">
                  {ASSIGNMENT_STATUS_LIST.map((s) => (
                    <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#CBD5E1] mb-1">Reward Amount</label>
                <input type="number" step="0.5" min="0.5" value={rewardUsd} onChange={(e) => setRewardUsd(e.target.value)} className="tp-input text-xs" />
              </div>
              <div>
                <label className="block text-xs text-[#CBD5E1] mb-1">Currency</label>
                <select value={currency} onChange={(e) => setCurrency(e.target.value as CurrencyCode)} className="tp-input text-xs">
                  <option value="USD">USD</option>
                  <option value="KES">KES</option>
                  <option value="NGN">NGN</option>
                  <option value="GHS">GHS</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#CBD5E1] mb-1">Deadline</label>
                <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className="tp-input text-xs" />
              </div>
              <div>
                <label className="block text-xs text-[#CBD5E1] mb-1">Max Participants</label>
                <input type="number" min="1" value={maxParticipants} onChange={(e) => setMaxParticipants(e.target.value)} className="tp-input text-xs" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#CBD5E1] mb-1">Description *</label>
                <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className="tp-input text-xs" required />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#CBD5E1] mb-1">Instructions</label>
                <textarea rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} className="tp-input text-xs" />
              </div>
              <div>
                <label className="block text-xs text-[#CBD5E1] mb-1">Eligibility</label>
                <input value={eligibility} onChange={(e) => setEligibility(e.target.value)} className="tp-input text-xs" />
              </div>
              <div>
                <label className="block text-xs text-[#CBD5E1] mb-1">Required Attachments</label>
                <input value={requiredAttachments} onChange={(e) => setRequiredAttachments(e.target.value)} className="tp-input text-xs" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#CBD5E1] mb-1">Briefing Document URL</label>
                <input value={briefingUrl} onChange={(e) => setBriefingUrl(e.target.value)} placeholder="https://..." className="tp-input text-xs" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowForm(false)} className="glass-btn px-4 py-2 text-xs text-[#CBD5E1] rounded-xl cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="cta-emerald-glow px-5 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer disabled:opacity-60">
                {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Assignment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Body */}
      {section === 'submissions' ? (
        <div className="space-y-4">
          {loading ? (
            <div className="glass-panel rounded-2xl p-8 text-center text-sm text-[#94A3B8]">Loading submission review queue...</div>
          ) : filteredSubmissions.length === 0 ? (
            <div className="glass-panel rounded-2xl p-10 text-center text-sm text-[#94A3B8]">
              No assignment submissions recorded yet.
            </div>
          ) : (
            filteredSubmissions.map((sub) => {
              const timer = formatReviewCountdown(sub.reviewDueAt);
              return (
                <div key={sub.id} className="glass-panel rounded-2xl p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-[#F8FAFC]">{sub.assignmentTitle}</p>
                      <p className="text-xs text-[#94A3B8] mt-0.5">
                        Client: <strong className="text-[#CBD5E1]">{sub.clientName}</strong> · Version v{sub.version || 1} · {formatDateTime(sub.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className={`text-xs font-semibold ${timer.urgent ? 'text-rose-400' : 'text-[#38BDF8]'}`}>
                        {timer.text}
                      </span>
                      <StatusLabel status={sub.status} />
                      <span className="text-xs font-bold text-[#00D98B]">{formatUsd(sub.rewardUsd)}</span>
                    </div>
                  </div>
                  <p className="text-xs text-[#CBD5E1] whitespace-pre-wrap">{sub.workSummary}</p>
                  {sub.attachmentUrls?.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {sub.attachmentUrls.map((url, idx) => (
                        <a
                          key={idx}
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="glass-btn inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-[#38BDF8] rounded-lg"
                        >
                          <ExternalLink className="w-3 h-3" /> Attachment {idx + 1}
                        </a>
                      ))}
                    </div>
                  )}
                  <textarea
                    rows={2}
                    value={feedbackDrafts[sub.id] ?? sub.reviewerFeedback ?? ''}
                    onChange={(e) => setFeedbackDrafts((d) => ({ ...d, [sub.id]: e.target.value }))}
                    placeholder="Reviewer feedback / correction instructions..."
                    className="tp-input text-xs"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === sub.id || Boolean(sub.creditedTxId)}
                      onClick={() => void handleSubmissionAction(sub, 'under_review')}
                      className="glass-btn px-3 py-1.5 text-xs text-[#38BDF8] rounded-lg cursor-pointer disabled:opacity-40"
                    >
                      Start 90m Review
                    </button>
                    <button
                      type="button"
                      disabled={busyId === sub.id || Boolean(sub.creditedTxId)}
                      onClick={() => void handleSubmissionAction(sub, 'correction_requested')}
                      className="glass-btn px-3 py-1.5 text-xs text-amber-300 rounded-lg cursor-pointer disabled:opacity-40"
                    >
                      Request Correction
                    </button>
                    <button
                      type="button"
                      disabled={busyId === sub.id || Boolean(sub.creditedTxId)}
                      onClick={() => void handleSubmissionAction(sub, 'approved')}
                      className="cta-emerald-glow inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-lg cursor-pointer disabled:opacity-40"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {sub.creditedTxId ? 'Credited' : 'Approve & Credit'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === sub.id || Boolean(sub.creditedTxId)}
                      onClick={() => void handleSubmissionAction(sub, 'rejected')}
                      className="glass-btn inline-flex items-center gap-1 px-3 py-1.5 text-xs text-rose-400 rounded-lg cursor-pointer disabled:opacity-40"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Reject
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="glass-panel rounded-2xl overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-sm text-[#94A3B8]">Loading marketplace assignments...</div>
          ) : filteredAssignments.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#94A3B8]">
              No assignments yet. Click <strong>New Assignment</strong> to publish one.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[#94A3B8] uppercase text-[11px]">
                    <th className="py-3 px-4">Assignment</th>
                    <th className="py-3 px-3">Reward</th>
                    <th className="py-3 px-3">Deadline / Cap</th>
                    <th className="py-3 px-3">Assigned Client</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {filteredAssignments.map((a) => (
                    <tr key={a.id} className="hover:bg-white/[0.03]">
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-[#F8FAFC]">{a.title}</p>
                        <p className="text-[11px] text-[#94A3B8]">{a.category} · v{a.version || 1}</p>
                      </td>
                      <td className="py-3.5 px-3 font-semibold text-[#00D98B] tabular-nums">
                        {formatUsd(a.rewardUsd)}
                      </td>
                      <td className="py-3.5 px-3 text-[#CBD5E1]">
                        <p>{a.deadline || 'No deadline'}</p>
                        <p className="text-[11px] text-[#64748B]">Max {a.maxParticipants} client(s)</p>
                      </td>
                      <td className="py-3.5 px-3 text-[#CBD5E1]">
                        {allocatingId === a.id ? (
                          <div className="flex items-center gap-1.5">
                            <select value={allocateUid} onChange={(e) => setAllocateUid(e.target.value)} className="tp-input !py-1 !w-36 text-[11px]">
                              <option value="">Pick client</option>
                              {clients.map((c) => (
                                <option key={c.uid} value={c.uid}>{c.displayName || c.email}</option>
                              ))}
                            </select>
                            <button type="button" onClick={() => void allocateAssignment(a)} className="text-[#00D98B] font-semibold cursor-pointer">Save</button>
                            <button type="button" onClick={() => setAllocatingId(null)} className="text-[#94A3B8] cursor-pointer">Cancel</button>
                          </div>
                        ) : (
                          <button type="button" onClick={() => setAllocatingId(a.id)} className="text-[#38BDF8] hover:underline cursor-pointer">
                            {a.assignedToName || 'Allocate client'}
                          </button>
                        )}
                      </td>
                      <td className="py-3.5 px-3"><StatusLabel status={a.status} /></td>
                      <td className="py-3.5 px-4 text-right space-x-2 whitespace-nowrap">
                        <button type="button" onClick={() => openEdit(a)} className="text-[#38BDF8] hover:underline cursor-pointer">Edit</button>
                        {a.status === 'draft' && (
                          <button type="button" disabled={busyId === a.id} onClick={() => void changeAssignmentStatus(a, 'open')} className="text-[#00D98B] hover:underline cursor-pointer">Publish</button>
                        )}
                        {a.status === 'open' && (
                          <button type="button" disabled={busyId === a.id} onClick={() => void changeAssignmentStatus(a, 'paused')} className="text-amber-300 hover:underline cursor-pointer">Pause</button>
                        )}
                        {a.status === 'paused' && (
                          <button type="button" disabled={busyId === a.id} onClick={() => void changeAssignmentStatus(a, 'open')} className="text-[#00D98B] hover:underline cursor-pointer">Resume</button>
                        )}
                        {a.status !== 'archived' && (
                          <button type="button" disabled={busyId === a.id} onClick={() => void changeAssignmentStatus(a, 'archived')} className="text-[#94A3B8] hover:underline cursor-pointer">Archive</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
