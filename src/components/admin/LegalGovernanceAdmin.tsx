import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Archive,
  CheckCircle2,
  ClipboardList,
  Download,
  Eye,
  FilePlus2,
  History,
  Pencil,
  RefreshCw,
  Scale,
  Search,
  Send,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { attachAuditLog } from '../../lib/audit';
import {
  buildPolicyPlainContent,
  CLIENT_ONLY_80_POLICIES,
  downloadPolicyPdf,
  DRAFTING_REVIEW_NOTICE,
  getCategoryMeta,
  LEGAL_REVIEW_LABELS,
  matchesPolicySearch,
  POLICY_CATEGORIES_META,
  POLICY_DEFAULT_EFFECTIVE_DATE,
} from '../../data/policies';
import type {
  AuditLogItem,
  LegalPolicyItem,
  LegalReviewStatus,
  PolicyAcceptanceRecord,
  PolicyCategory,
} from '../../types';
import { StatusLabel } from '../StatusLabel';

interface LegalGovernanceAdminProps {
  policies: LegalPolicyItem[];
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error', text: string) => void;
}

type AdminLegalTab = 'policies' | 'acceptances' | 'audit';

interface EditablePolicyDraft {
  isNew: boolean;
  id: string;
  slug: string;
  title: string;
  category: PolicyCategory;
  status: LegalPolicyItem['status'];
  version: string;
  effectiveDate: string;
  scheduledPublishAt: string;
  legalReviewStatus: LegalReviewStatus;
  summary: string;
  keywordsText: string;
  purpose: string;
  scope: string;
  definitionsText: string;
  provisionsText: string;
  clientRespText: string;
  platformRespText: string;
  proceduresText: string;
  enforcement: string;
  complaintRoute: string;
  relatedIdsText: string;
  content: string;
  requireReacceptance: boolean;
  changeNote: string;
  existingHistory: LegalPolicyItem['history'];
}

function linesToArray(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function csvToArray(text: string): string[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function toDraft(p: LegalPolicyItem): EditablePolicyDraft {
  return {
    isNew: false,
    id: p.id,
    slug: p.slug || p.id.toLowerCase(),
    title: p.title,
    category: p.category,
    status: p.status,
    version: p.version || '2.0.0',
    effectiveDate: p.effectiveDate || POLICY_DEFAULT_EFFECTIVE_DATE,
    scheduledPublishAt: p.scheduledPublishAt || '',
    legalReviewStatus: p.legalReviewStatus || 'legal_review_recommended',
    summary: p.summary || '',
    keywordsText: (p.keywords || []).join(', '),
    purpose: p.purpose || '',
    scope: p.scope || '',
    definitionsText: (p.definitions || []).join('\n'),
    provisionsText: (p.provisions || []).join('\n'),
    clientRespText: (p.clientResponsibilities || []).join('\n'),
    platformRespText: (p.platformResponsibilities || []).join('\n'),
    proceduresText: (p.proceduresAndExceptions || []).join('\n'),
    enforcement: p.enforcement || '',
    complaintRoute: p.complaintRoute || '',
    relatedIdsText: (p.relatedPolicyIds || []).join(', '),
    content: p.content || '',
    requireReacceptance: Boolean(p.requireReacceptance),
    changeNote: '',
    existingHistory: p.history || [],
  };
}

function emptyDraft(): EditablePolicyDraft {
  const today = new Date().toISOString().slice(0, 10);
  return {
    isNew: true,
    id: `TP-CUS-${String(Math.floor(100 + Math.random() * 899))}`,
    slug: '',
    title: '',
    category: 'General',
    status: 'draft',
    version: '1.0.0',
    effectiveDate: today,
    scheduledPublishAt: '',
    legalReviewStatus: 'draft',
    summary: '',
    keywordsText: '',
    purpose: '',
    scope: '',
    definitionsText: '',
    provisionsText: '',
    clientRespText: '',
    platformRespText: '',
    proceduresText: '',
    enforcement: '',
    complaintRoute: 'Contact support through Reviews & Support or support@taskpay.com.',
    relatedIdsText: 'TP-GEN-001, TP-GEN-002',
    content: '',
    requireReacceptance: false,
    changeNote: 'Created new client-only policy draft.',
    existingHistory: [],
  };
}

export function LegalGovernanceAdmin({
  policies,
  onRefresh,
  onToast,
}: LegalGovernanceAdminProps) {
  const { firebaseUser } = useAuth();
  const [subTab, setSubTab] = useState<AdminLegalTab>('policies');
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'all' | PolicyCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'draft' | 'published' | 'archived'>('all');
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<EditablePolicyDraft | null>(null);
  const [previewPolicy, setPreviewPolicy] = useState<LegalPolicyItem | null>(null);

  // Acceptance & audit logs state
  const [acceptances, setAcceptances] = useState<PolicyAcceptanceRecord[]>([]);
  const [accSearch, setAccSearch] = useState('');
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const loadGovernanceLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const [accSnap, audSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'policyAcceptances'),
            orderBy('acceptedAt', 'desc'),
            limit(150)
          )
        ).catch(() => null),
        getDocs(
          query(
            collection(db, 'auditLogs'),
            where('targetType', '==', 'legalPolicies'),
            orderBy('createdAt', 'desc'),
            limit(100)
          )
        ).catch(() => null),
      ]);
      setAcceptances(
        accSnap
          ? accSnap.docs.map(
              (d) => ({ id: d.id, ...(d.data() as Omit<PolicyAcceptanceRecord, 'id'>) })
            )
          : []
      );
      setAuditLogs(
        audSnap
          ? audSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogItem, 'id'>) }))
          : []
      );
    } finally {
      setLoadingLogs(false);
    }
  }, []);

  useEffect(() => {
    if (subTab !== 'policies') {
      void loadGovernanceLogs();
    }
  }, [subTab, loadGovernanceLogs]);

  const syncBaseline80 = async () => {
    if (!firebaseUser) return;
    setSyncing(true);
    try {
      const existingIds = new Set(policies.map((p) => p.id));
      const toCreate = CLIENT_ONLY_80_POLICIES.filter((b) => !existingIds.has(b.id));
      if (toCreate.length === 0) {
        onToast('success', 'All 80 client-only policy IDs (TP-GEN-001 to TP-SUP-080) already exist.');
        setSyncing(false);
        return;
      }
      const batch = writeBatch(db);
      const actorEmail = firebaseUser.email || 'super_admin';
      for (const b of toCreate) {
        batch.set(doc(db, 'legalPolicies', b.id), {
          ...b,
          status: 'published',
          updatedBy: actorEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail,
        action: 'LEGAL_BASELINE_80_SYNCED',
        targetType: 'legalPolicies',
        targetId: 'TP-GEN-001_TP-SUP-080',
        summary: `Synced ${toCreate.length} client-only policies without overwriting existing records.`,
      });
      await batch.commit();
      onToast('success', `Synced ${toCreate.length} client-only policies to Firestore.`);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'legalPolicies');
      onToast('error', 'Failed to sync policies. Verify Super Admin permissions.');
    } finally {
      setSyncing(false);
    }
  };

  const quickStatusChange = async (
    policy: LegalPolicyItem,
    nextStatus: LegalPolicyItem['status']
  ) => {
    if (!firebaseUser) return;
    try {
      const actorEmail = firebaseUser.email || 'super_admin';
      const today = new Date().toISOString().slice(0, 10);
      const batch = writeBatch(db);
      const history = [
        ...(policy.history || []),
        {
          version: policy.version,
          updatedAt: today,
          updatedBy: actorEmail,
          note: `Status changed to ${nextStatus}`,
          status: nextStatus,
        },
      ];
      batch.update(doc(db, 'legalPolicies', policy.id), {
        status: nextStatus,
        lastUpdatedDate: today,
        history,
        updatedBy: actorEmail,
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail,
        action: `LEGAL_POLICY_${nextStatus.toUpperCase()}`,
        targetType: 'legalPolicies',
        targetId: policy.id,
        summary: `Changed "${policy.title}" (${policy.id}) v${policy.version} to ${nextStatus}.`,
      });
      await batch.commit();
      onToast('success', `${policy.id} marked as ${nextStatus}.`);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `legalPolicies/${policy.id}`);
      onToast('error', 'Status update failed.');
    }
  };

  const buildItemFromDraft = (d: EditablePolicyDraft): LegalPolicyItem => {
    const today = new Date().toISOString().slice(0, 10);
    const definitions = linesToArray(d.definitionsText);
    const provisions = linesToArray(d.provisionsText);
    const clientResponsibilities = linesToArray(d.clientRespText);
    const platformResponsibilities = linesToArray(d.platformRespText);
    const proceduresAndExceptions = linesToArray(d.proceduresText);
    const keywords = csvToArray(d.keywordsText);
    const relatedPolicyIds = csvToArray(d.relatedIdsText);
    const slug =
      d.slug.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-') ||
      d.id.trim().toLowerCase();

    const plainFallback = buildPolicyPlainContent({
      id: d.id.trim(),
      slug,
      title: d.title.trim(),
      category: d.category,
      summary: d.summary.trim(),
      keywords,
      purpose: d.purpose.trim(),
      scope: d.scope.trim(),
      definitions,
      provisions,
      clientResponsibilities,
      platformResponsibilities,
      proceduresAndExceptions,
      enforcement: d.enforcement.trim(),
      complaintRoute: d.complaintRoute.trim(),
      relatedPolicyIds,
      legalReviewStatus: d.legalReviewStatus,
    });

    return {
      id: d.id.trim(),
      slug,
      title: d.title.trim(),
      category: d.category,
      status: d.status,
      version: d.version.trim() || '1.0.0',
      effectiveDate: d.effectiveDate || today,
      lastUpdatedDate: today,
      scheduledPublishAt: d.scheduledPublishAt || '',
      summary: d.summary.trim(),
      keywords,
      purpose: d.purpose.trim(),
      scope: d.scope.trim(),
      definitions,
      provisions,
      clientResponsibilities,
      platformResponsibilities,
      proceduresAndExceptions,
      enforcement: d.enforcement.trim(),
      complaintRoute: d.complaintRoute.trim(),
      relatedPolicyIds,
      legalReviewStatus: d.legalReviewStatus,
      content: provisions.length > 0 ? plainFallback : d.content.trim() || plainFallback,
      requireReacceptance: d.requireReacceptance,
      history: d.existingHistory,
      updatedBy: firebaseUser?.email || 'super_admin',
    };
  };

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !draft) return;
    if (!draft.id.trim() || !draft.title.trim()) {
      onToast('error', 'Policy ID and title are required.');
      return;
    }
    setSaving(true);
    try {
      const actorEmail = firebaseUser.email || 'super_admin';
      const today = new Date().toISOString().slice(0, 10);
      const item = buildItemFromDraft(draft);
      const history = [
        ...(draft.existingHistory || []),
        {
          version: item.version,
          updatedAt: today,
          updatedBy: actorEmail,
          note:
            draft.changeNote.trim() ||
            (draft.isNew ? 'Created new policy.' : `Updated policy (${item.status}).`),
          status: item.status,
        },
      ];
      const batch = writeBatch(db);
      const payload = {
        ...item,
        history,
        updatedBy: actorEmail,
        updatedAt: serverTimestamp(),
        ...(draft.isNew ? { createdAt: serverTimestamp() } : {}),
      };
      batch.set(doc(db, 'legalPolicies', item.id), payload, { merge: true });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail,
        action: draft.isNew ? 'LEGAL_POLICY_CREATED' : 'LEGAL_POLICY_UPDATED',
        targetType: 'legalPolicies',
        targetId: item.id,
        summary: `${draft.isNew ? 'Created' : 'Updated'} "${item.title}" (${item.id}) v${item.version} [${item.status}] reaccept=${item.requireReacceptance}.`,
      });
      await batch.commit();
      setDraft(null);
      onToast('success', `${item.id} saved with version history and audit log.`);
      await onRefresh();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `legalPolicies/${draft.id}`);
      onToast('error', 'Failed to save policy.');
    } finally {
      setSaving(false);
    }
  };

  const filteredPolicies = useMemo(() => {
    return policies.filter((p) => {
      if (catFilter !== 'all' && p.category !== catFilter) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      return matchesPolicySearch(p, search);
    });
  }, [policies, catFilter, statusFilter, search]);

  const filteredAcceptances = useMemo(() => {
    const q = accSearch.trim().toLowerCase();
    if (!q) return acceptances;
    return acceptances.filter((a) =>
      `${a.userId} ${a.clientName} ${a.policyId} ${a.policyTitle} ${a.policyVersion} ${a.event}`
        .toLowerCase()
        .includes(q)
    );
  }, [acceptances, accSearch]);

  const stats = useMemo(() => {
    const published = policies.filter((p) => p.status === 'published').length;
    const drafts = policies.filter((p) => p.status === 'draft').length;
    const archived = policies.filter((p) => p.status === 'archived').length;
    const reaccept = policies.filter((p) => p.requireReacceptance && p.status === 'published').length;
    return { published, drafts, archived, reaccept };
  }, [policies]);

  const formatTimestamp = (ts: unknown) => {
    if (!ts) return '—';
    if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
      return (ts as { toDate: () => Date }).toDate().toISOString().replace('T', ' ').slice(0, 16);
    }
    return String(ts).slice(0, 16);
  };

  return (
    <div className="space-y-5">
      {/* Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-surface rounded-xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">Published</p>
          <p className="text-xl font-bold text-[#00D98B] tabular-nums mt-1">{stats.published}</p>
        </div>
        <div className="glass-surface rounded-xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">Drafts</p>
          <p className="text-xl font-bold text-[#38BDF8] tabular-nums mt-1">{stats.drafts}</p>
        </div>
        <div className="glass-surface rounded-xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">Archived</p>
          <p className="text-xl font-bold text-[#CBD5E1] tabular-nums mt-1">{stats.archived}</p>
        </div>
        <div className="glass-surface rounded-xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">Re-acceptance Flagged</p>
          <p className="text-xl font-bold text-amber-300 tabular-nums mt-1">{stats.reaccept}</p>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'policies', label: `Policies (${policies.length})`, icon: Scale },
              { id: 'acceptances', label: 'Client Acceptances', icon: CheckCircle2 },
              { id: 'audit', label: 'Legal Audit Logs', icon: History },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                  subTab === t.id
                    ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30'
                    : 'glass-btn text-[#CBD5E1] border-white/[0.08]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {t.label}
              </button>
            );
          })}
        </div>

        {subTab === 'policies' && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setDraft(emptyDraft())}
              className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#F8FAFC] rounded-xl cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5 text-[#00D98B]" /> New Policy
            </button>
            <button
              type="button"
              disabled={syncing}
              onClick={() => void syncBaseline80()}
              className="cta-emerald-glow inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing...' : 'Sync 80 Client-Only Policies'}
            </button>
          </div>
        )}
      </div>

      {/* Policies Tab */}
      {subTab === 'policies' && (
        <div className="space-y-4">
          <div className="glass-panel rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, title, keywords, or full policy text..."
                className="tp-input !pl-9 text-xs"
              />
            </div>
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value as 'all' | PolicyCategory)}
              className="tp-input !w-auto text-xs"
            >
              <option value="all">All 7 Categories</option>
              {POLICY_CATEGORIES_META.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code}. {c.shortLabel}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="tp-input !w-auto text-xs"
            >
              <option value="all">All Statuses</option>
              <option value="published">Published</option>
              <option value="draft">Draft</option>
              <option value="archived">Archived</option>
            </select>
          </div>

          <div className="glass-panel rounded-2xl overflow-hidden">
            {filteredPolicies.length === 0 ? (
              <div className="p-10 text-center space-y-2 text-sm text-[#94A3B8]">
                <p>No matching policies in Firestore yet.</p>
                <p className="text-xs">
                  Click <strong>Sync 80 Client-Only Policies</strong> to populate{' '}
                  <span className="font-mono">TP-GEN-001</span> through{' '}
                  <span className="font-mono">TP-SUP-080</span> without overwriting existing entries.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[#94A3B8] uppercase text-[11px]">
                      <th className="py-3 px-4">Policy / ID</th>
                      <th className="py-3 px-3">Category</th>
                      <th className="py-3 px-3">Version</th>
                      <th className="py-3 px-3">Effective</th>
                      <th className="py-3 px-3">Re-accept</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredPolicies.map((p) => (
                      <tr key={p.id} className="hover:bg-white/[0.02]">
                        <td className="py-3 px-4">
                          <p className="font-semibold text-[#F8FAFC]">{p.title}</p>
                          <p className="text-[10px] font-mono text-[#00D98B]">{p.id}</p>
                        </td>
                        <td className="py-3 px-3 text-[#CBD5E1]">
                          {getCategoryMeta(p.category)?.shortLabel || p.category}
                        </td>
                        <td className="py-3 px-3 font-mono text-[#CBD5E1]">v{p.version}</td>
                        <td className="py-3 px-3 text-[#94A3B8] whitespace-nowrap">
                          {p.effectiveDate || POLICY_DEFAULT_EFFECTIVE_DATE}
                        </td>
                        <td className="py-3 px-3">
                          {p.requireReacceptance ? (
                            <span className="text-amber-300 font-medium">Required</span>
                          ) : (
                            <span className="text-[#64748B]">No</span>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <StatusLabel status={p.status} />
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              title="Preview"
                              onClick={() => setPreviewPolicy(p)}
                              className="p-1.5 rounded-lg hover:bg-white/[0.08] text-[#CBD5E1] cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Edit"
                              onClick={() => setDraft(toDraft(p))}
                              className="p-1.5 rounded-lg hover:bg-white/[0.08] text-[#38BDF8] cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Download PDF"
                              onClick={() => downloadPolicyPdf(p)}
                              className="p-1.5 rounded-lg hover:bg-white/[0.08] text-[#00D98B] cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            {p.status !== 'published' ? (
                              <button
                                type="button"
                                title="Publish"
                                onClick={() => void quickStatusChange(p, 'published')}
                                className="p-1.5 rounded-lg hover:bg-[#00D98B]/15 text-[#00D98B] cursor-pointer"
                              >
                                <Send className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <button
                                type="button"
                                title="Archive"
                                onClick={() => void quickStatusChange(p, 'archived')}
                                className="p-1.5 rounded-lg hover:bg-amber-500/15 text-amber-300 cursor-pointer"
                              >
                                <Archive className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Client Acceptances Tab */}
      {subTab === 'acceptances' && (
        <div className="space-y-4">
          <div className="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={accSearch}
                onChange={(e) => setAccSearch(e.target.value)}
                placeholder="Search client name, UID, policy ID, or event..."
                className="tp-input !pl-9 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadGovernanceLogs()}
              className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 text-xs text-[#F8FAFC] rounded-xl cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          <div className="glass-panel rounded-2xl overflow-hidden">
            {filteredAcceptances.length === 0 ? (
              <div className="p-10 text-center space-y-2 text-sm text-[#94A3B8]">
                <ClipboardList className="w-8 h-8 mx-auto text-[#64748B]" />
                <p>No policy acceptance records recorded yet.</p>
                <p className="text-xs">
                  Real client acceptance logs appear automatically upon client registration and policy re-acceptance.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[#94A3B8] uppercase text-[11px]">
                      <th className="py-3 px-4">Client</th>
                      <th className="py-3 px-3">Policy</th>
                      <th className="py-3 px-3">Version</th>
                      <th className="py-3 px-3">Event</th>
                      <th className="py-3 px-4">Accepted At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredAcceptances.map((a) => (
                      <tr key={a.id}>
                        <td className="py-3 px-4">
                          <p className="font-semibold text-[#F8FAFC]">{a.clientName}</p>
                          <p className="text-[10px] font-mono text-[#64748B]">{a.userId}</p>
                        </td>
                        <td className="py-3 px-3">
                          <p className="text-[#CBD5E1]">{a.policyTitle}</p>
                          <p className="text-[10px] font-mono text-[#00D98B]">{a.policyId}</p>
                        </td>
                        <td className="py-3 px-3 font-mono text-[#CBD5E1]">v{a.policyVersion}</td>
                        <td className="py-3 px-3 capitalize text-[#38BDF8]">{a.event}</td>
                        <td className="py-3 px-4 text-[#94A3B8] whitespace-nowrap">
                          {formatTimestamp(a.acceptedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Legal Audit Logs Tab */}
      {subTab === 'audit' && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-white/[0.08] flex items-center justify-between">
            <p className="text-xs font-semibold text-[#F8FAFC]">
              Immutable Legal Governance Audit Trail
            </p>
            <button
              type="button"
              onClick={() => void loadGovernanceLogs()}
              className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-[#F8FAFC] rounded-lg cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
          {auditLogs.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#94A3B8]">
              No legal policy audit logs yet. Actions like syncing, publishing, or editing policies are logged automatically.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[#94A3B8] uppercase text-[11px]">
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-3">Target</th>
                    <th className="py-3 px-3">Summary</th>
                    <th className="py-3 px-3">Actor</th>
                    <th className="py-3 px-4">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-3 px-4 font-mono text-[11px] text-[#00D98B]">
                        {log.action}
                      </td>
                      <td className="py-3 px-3 font-mono text-[#CBD5E1]">{log.targetId}</td>
                      <td className="py-3 px-3 text-[#CBD5E1] max-w-md">{log.summary}</td>
                      <td className="py-3 px-3 text-[#94A3B8]">{log.actorEmail}</td>
                      <td className="py-3 px-4 text-[#94A3B8] whitespace-nowrap">
                        {formatTimestamp(log.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Editor Modal */}
      {draft && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 bg-[#050A12]/85 backdrop-blur-sm overflow-y-auto">
          <form
            onSubmit={handleSaveDraft}
            className="glass-panel rounded-2xl w-full max-w-4xl p-6 space-y-5 my-8"
          >
            <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
              <div>
                <h2 className="text-base font-bold text-[#F8FAFC]">
                  {draft.isNew ? 'Create New Client Policy' : `Edit Policy — ${draft.id}`}
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Changes are recorded in policy version history and the immutable audit log.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="p-2 rounded-lg hover:bg-white/[0.08] text-[#94A3B8] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block text-[#94A3B8] mb-1">Policy ID *</label>
                <input
                  value={draft.id}
                  disabled={!draft.isNew}
                  onChange={(e) => setDraft({ ...draft, id: e.target.value })}
                  className="tp-input text-xs font-mono disabled:opacity-60"
                  required
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[#94A3B8] mb-1">Title *</label>
                <input
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  className="tp-input text-xs"
                  required
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Category</label>
                <select
                  value={draft.category}
                  onChange={(e) => setDraft({ ...draft, category: e.target.value as PolicyCategory })}
                  className="tp-input text-xs"
                >
                  {POLICY_CATEGORIES_META.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code}. {c.shortLabel}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Status</label>
                <select
                  value={draft.status}
                  onChange={(e) =>
                    setDraft({ ...draft, status: e.target.value as LegalPolicyItem['status'] })
                  }
                  className="tp-input text-xs"
                >
                  <option value="draft">Draft</option>
                  <option value="published">Published</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Version *</label>
                <input
                  value={draft.version}
                  onChange={(e) => setDraft({ ...draft, version: e.target.value })}
                  placeholder="2.0.0"
                  className="tp-input text-xs font-mono"
                  required
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Effective Date</label>
                <input
                  type="date"
                  value={draft.effectiveDate}
                  onChange={(e) => setDraft({ ...draft, effectiveDate: e.target.value })}
                  className="tp-input text-xs"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Scheduled Publish (Optional)</label>
                <input
                  type="datetime-local"
                  value={draft.scheduledPublishAt}
                  onChange={(e) => setDraft({ ...draft, scheduledPublishAt: e.target.value })}
                  className="tp-input text-xs"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Legal Review Status</label>
                <select
                  value={draft.legalReviewStatus}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      legalReviewStatus: e.target.value as LegalReviewStatus,
                    })
                  }
                  className="tp-input text-xs"
                >
                  {Object.entries(LEGAL_REVIEW_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-amber-200 bg-amber-500/10 border border-amber-400/20 rounded-xl p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.requireReacceptance}
                onChange={(e) =>
                  setDraft({ ...draft, requireReacceptance: e.target.checked })
                }
                className="accent-amber-400"
              />
              Require renewed explicit Client acceptance for this version (prompts signed-in Clients)
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block text-[#94A3B8] mb-1">Summary</label>
                <input
                  value={draft.summary}
                  onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
                  className="tp-input text-xs"
                  required
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Purpose</label>
                <textarea
                  rows={2}
                  value={draft.purpose}
                  onChange={(e) => setDraft({ ...draft, purpose: e.target.value })}
                  className="tp-input text-xs"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Scope</label>
                <textarea
                  rows={2}
                  value={draft.scope}
                  onChange={(e) => setDraft({ ...draft, scope: e.target.value })}
                  className="tp-input text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[#94A3B8] mb-1">
                  Detailed Policy Provisions (one per line)
                </label>
                <textarea
                  rows={4}
                  value={draft.provisionsText}
                  onChange={(e) => setDraft({ ...draft, provisionsText: e.target.value })}
                  className="tp-input text-xs"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Definitions (one per line)</label>
                <textarea
                  rows={3}
                  value={draft.definitionsText}
                  onChange={(e) => setDraft({ ...draft, definitionsText: e.target.value })}
                  className="tp-input text-xs"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">
                  Procedures &amp; Exceptions (one per line)
                </label>
                <textarea
                  rows={3}
                  value={draft.proceduresText}
                  onChange={(e) => setDraft({ ...draft, proceduresText: e.target.value })}
                  className="tp-input text-xs"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">
                  Client Responsibilities (one per line)
                </label>
                <textarea
                  rows={2}
                  value={draft.clientRespText}
                  onChange={(e) => setDraft({ ...draft, clientRespText: e.target.value })}
                  className="tp-input text-xs"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">
                  TASKPAY.COM Responsibilities (one per line)
                </label>
                <textarea
                  rows={2}
                  value={draft.platformRespText}
                  onChange={(e) => setDraft({ ...draft, platformRespText: e.target.value })}
                  className="tp-input text-xs"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Enforcement Provisions</label>
                <textarea
                  rows={2}
                  value={draft.enforcement}
                  onChange={(e) => setDraft({ ...draft, enforcement: e.target.value })}
                  className="tp-input text-xs"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Complaint or Appeal Route</label>
                <textarea
                  rows={2}
                  value={draft.complaintRoute}
                  onChange={(e) => setDraft({ ...draft, complaintRoute: e.target.value })}
                  className="tp-input text-xs"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Keywords (comma separated)</label>
                <input
                  value={draft.keywordsText}
                  onChange={(e) => setDraft({ ...draft, keywordsText: e.target.value })}
                  className="tp-input text-xs"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">
                  Related Policy IDs (comma separated)
                </label>
                <input
                  value={draft.relatedIdsText}
                  onChange={(e) => setDraft({ ...draft, relatedIdsText: e.target.value })}
                  className="tp-input text-xs font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[#94A3B8] mb-1">
                  Version History Note (logged on save)
                </label>
                <input
                  value={draft.changeNote}
                  onChange={(e) => setDraft({ ...draft, changeNote: e.target.value })}
                  placeholder="e.g., Clarified Paystack refund review language"
                  className="tp-input text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-white/[0.08]">
              <button
                type="button"
                onClick={() => setPreviewPolicy(buildItemFromDraft(draft))}
                className="glass-btn inline-flex items-center gap-1.5 px-4 py-2 text-xs text-[#CBD5E1] rounded-xl cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" /> Preview Before Publish
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  className="glass-btn px-4 py-2 text-xs text-[#CBD5E1] rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="cta-emerald-glow px-5 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Policy'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Preview Modal */}
      {previewPolicy && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center p-4 bg-[#050A12]/90 backdrop-blur-sm overflow-y-auto">
          <div className="glass-panel rounded-2xl w-full max-w-3xl p-6 space-y-5 my-8 text-xs text-[#CBD5E1]">
            <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
              <div>
                <p className="font-mono text-[#00D98B]">{previewPolicy.id} · v{previewPolicy.version}</p>
                <h2 className="text-lg font-bold text-[#F8FAFC] mt-1">{previewPolicy.title}</h2>
                <p className="text-[#94A3B8] mt-1">{previewPolicy.summary}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPolicy(null)}
                className="p-2 rounded-lg hover:bg-white/[0.08] text-[#94A3B8] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {previewPolicy.purpose && (
              <div>
                <h3 className="font-semibold text-[#F8FAFC] mb-1">Purpose</h3>
                <p>{previewPolicy.purpose}</p>
              </div>
            )}
            {previewPolicy.scope && (
              <div>
                <h3 className="font-semibold text-[#F8FAFC] mb-1">Scope</h3>
                <p>{previewPolicy.scope}</p>
              </div>
            )}
            {previewPolicy.provisions && previewPolicy.provisions.length > 0 && (
              <div>
                <h3 className="font-semibold text-[#F8FAFC] mb-1">Detailed Policy Provisions</h3>
                <ol className="list-decimal list-inside space-y-1">
                  {previewPolicy.provisions.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ol>
              </div>
            )}
            <div className="rounded-xl bg-amber-500/[0.06] border border-amber-400/20 p-3 text-[11px] text-amber-100/90">
              {DRAFTING_REVIEW_NOTICE}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => downloadPolicyPdf(previewPolicy)}
                className="glass-btn inline-flex items-center gap-1.5 px-4 py-2 text-xs text-[#00D98B] rounded-xl cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Download PDF
              </button>
              <button
                type="button"
                onClick={() => setPreviewPolicy(null)}
                className="cta-emerald-glow px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
