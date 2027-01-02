import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  FileCode2,
  Loader2,
  Megaphone,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  DEFAULT_AUTOMATION_RULES,
  DEFAULT_BRANDED_EMAIL_WRAPPER,
  DEFAULT_SENDER_SETTINGS,
  EMAIL_TEMPLATE_VARIABLES,
  PRIMARY_GMAIL_ACCOUNT,
  extractTemplateVariables,
  interpolateTemplate,
  validateTemplateVariables,
  type AutomationEventCategory,
  type AutomationEventId,
  type EmailAutomationRule,
  type EmailCampaignRecord,
  type EmailContactGroup,
  type EmailDeliveryLogRecord,
  type EmailSenderSettings,
  type EmailTemplateRecord,
} from '../../types/emailCentre';
import type { UserProfile } from '../../types';
import type { GmailLabel, GmailSendAsAlias } from '../../lib/gmailClient';
import { listGmailSendAs, sanitizeEmailHtml } from '../../lib/gmailClient';
import { GmailSettingsPanel } from './GmailSettingsPanel';

interface EngineHealth {
  ok: boolean;
  configured: boolean;
  provider: string;
  fromAddressConfigured: boolean;
  primaryGmailAccount: string;
  manualPaymentGuardEnabled: boolean;
  maxBulkRecipientsPerCampaign: number;
  note?: string;
}

const CATEGORY_LABELS: Record<AutomationEventCategory, string> = {
  authentication: 'Authentication',
  registration: 'Registration',
  payments: 'Manual Payments',
  account: 'Account Lifecycle',
  communications: 'Communications',
};

const SAMPLE_PREVIEW_VALUES: Record<string, string> = {
  client_name: 'Client Name',
  client_email: 'client@example.com',
  account_id: 'TP-SAMPLE-001',
  payment_reference: 'MPE1234567',
  payment_amount: 'USD 25.00',
  payment_status: 'Under Manual Review',
  activation_date: new Date().toISOString().slice(0, 10),
  expiry_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
  support_contact: PRIMARY_GMAIL_ACCOUNT,
  reason: 'Additional verification details requested by administrator.',
  action_url: typeof window !== 'undefined' ? window.location.origin : 'https://taskpay.com',
};

export interface SharedEmailTabProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  engineHealth: EngineHealth | null;
  onRefreshHealth: () => void;
}

async function getBearerHeaders(getIdToken: () => Promise<string | null>): Promise<HeadersInit> {
  const token = await getIdToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

// ============================================================================
// 1. AUTOMATIONS TAB
// ============================================================================
export function AutomationsTab({ onToast, engineHealth }: SharedEmailTabProps) {
  const { firebaseUser, isAdmin } = useAuth();
  const [rules, setRules] = useState<EmailAutomationRule[]>(DEFAULT_AUTOMATION_RULES);
  const [templates, setTemplates] = useState<EmailTemplateRecord[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<'all' | AutomationEventCategory>('all');
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [editingRule, setEditingRule] = useState<EmailAutomationRule | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [rulesSnap, tplSnap] = await Promise.all([
        getDocs(query(collection(db, 'emailAutomations'), limit(100))),
        getDocs(query(collection(db, 'emailAutomationTemplates'), limit(100))),
      ]);
      const savedMap = new Map<string, Partial<EmailAutomationRule>>();
      rulesSnap.docs.forEach((d) => savedMap.set(d.id, d.data() as Partial<EmailAutomationRule>));
      setRules(
        DEFAULT_AUTOMATION_RULES.map((def) => {
          const override = savedMap.get(def.id);
          return override ? { ...def, ...override, id: def.id, requiresManualApprovalGuard: def.requiresManualApprovalGuard } : def;
        }),
      );
      setTemplates(tplSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as EmailTemplateRecord));
    } catch {
      setRules(DEFAULT_AUTOMATION_RULES);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const saveRule = async (rule: EmailAutomationRule) => {
    if (!isAdmin || !firebaseUser?.email) {
      onToast('error', 'Only authorized administrators can update automation rules.');
      return;
    }
    setSavingId(rule.id);
    try {
      const nowIso = new Date().toISOString();
      const payload: EmailAutomationRule = {
        ...rule,
        retryMaxAttempts: Math.max(0, Math.min(5, Number(rule.retryMaxAttempts) || 0)),
        dailySendLimit: Math.max(1, Math.min(1000, Number(rule.dailySendLimit) || 100)),
        updatedByEmail: firebaseUser.email,
        updatedAtIso: nowIso,
      };
      await setDoc(doc(db, 'emailAutomations', rule.id), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
      setRules((prev) => prev.map((r) => (r.id === rule.id ? payload : r)));
      setEditingRule(null);
      onToast('success', `Saved rule "${rule.name}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save automation rule.');
    } finally {
      setSavingId(null);
    }
  };

  const filtered = rules.filter((r) => categoryFilter === 'all' || r.category === categoryFilter);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#F8FAFC] flex items-center gap-2">
            <Zap className="w-5 h-5 text-[#00D98B]" /> Automated Email Rules
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            23 lifecycle events across authentication, registration, manual payments, account validity, and client notices.
          </p>
        </div>
        <button
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-white/10"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {!engineHealth?.configured && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 flex items-start gap-2.5 text-xs text-amber-100">
          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <div>
            <strong>Transactional email provider not configured yet:</strong> Rules can be configured and validated now. Live outbound automation requires setting <code className="text-amber-200">RESEND_API_KEY</code> and a verified <code className="text-amber-200">EMAIL_FROM</code> address on the server.
          </div>
        </div>
      )}

      <div className="rounded-xl border border-[#00D98B]/25 bg-[#00D98B]/10 p-3 flex items-start gap-2.5 text-xs text-[#D1FAE5]">
        <ShieldCheck className="w-4 h-4 text-[#00D98B] shrink-0 mt-0.5" />
        <div>
          <strong>Manual Payment Approval Guard Active:</strong> Events marked <span className="font-semibold">Manual Guard</span> (payment approved, payment rejected, account activated, suspension, restoration) strictly require explicit administrator approval confirmation before dispatch.
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(['all', 'authentication', 'registration', 'payments', 'account', 'communications'] as const).map((cat) => (
          <button
            key={cat}
            onClick={() => setCategoryFilter(cat)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              categoryFilter === cat
                ? 'bg-[#1e3a5f] text-white border border-[#60A5FA]/50'
                : 'bg-white/[0.04] text-[#94A3B8] border border-white/10 hover:text-white'
            }`}
          >
            {cat === 'all' ? `All (${rules.length})` : CATEGORY_LABELS[cat]}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12 text-xs text-[#94A3B8]">
          <Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading automation rules...
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {filtered.map((rule) => (
            <div key={rule.id} className="rounded-xl border border-white/10 bg-[#0C1628]/80 p-4 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#F8FAFC]">{rule.name}</span>
                    <span className="rounded bg-[#1e3a5f] px-2 py-0.5 text-[10px] font-medium text-[#60A5FA]">
                      {CATEGORY_LABELS[rule.category]}
                    </span>
                    {rule.requiresManualApprovalGuard && (
                      <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-200 border border-amber-400/30">
                        Manual Guard
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#94A3B8] mt-1">{rule.description}</p>
                </div>
                <button
                  disabled={savingId === rule.id}
                  onClick={() => void saveRule({ ...rule, enabled: !rule.enabled })}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold transition border ${
                    rule.enabled
                      ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/40'
                      : 'bg-white/5 text-[#94A3B8] border-white/10'
                  }`}
                >
                  {savingId === rule.id ? '...' : rule.enabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[11px] text-[#CBD5E1]">
                <span>Recipient: <strong>{rule.recipientRule.replace(/_/g, ' ')}</strong></span>
                <span>Retries: <strong>{rule.retryMaxAttempts}</strong> · Daily cap: <strong>{rule.dailySendLimit}</strong></span>
                <button
                  onClick={() => setEditingRule({ ...rule })}
                  className="inline-flex items-center gap-1 rounded-md border border-[#60A5FA]/30 bg-[#1e3a5f]/50 px-2.5 py-1 text-[11px] font-medium text-[#93C5FD] hover:bg-[#1e3a5f]"
                >
                  <Edit3 className="w-3 h-3" /> Configure
                </button>
              </div>
              {rule.updatedByEmail && (
                <div className="text-[10px] text-[#64748B]">
                  Updated by {rule.updatedByEmail} {rule.updatedAtIso ? `· ${new Date(rule.updatedAtIso).toLocaleString()}` : ''}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {editingRule && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#0C1628] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Configure: {editingRule.name}</h3>
              <button onClick={() => setEditingRule(null)} className="text-[#94A3B8] hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-[#CBD5E1]">Template Assignment</span>
                <select
                  value={editingRule.templateId}
                  onChange={(e) => setEditingRule({ ...editingRule, templateId: e.target.value })}
                  className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white"
                >
                  <option value={`default_${editingRule.id}`}>System Default ({editingRule.id})</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[#CBD5E1]">Recipient Rule</span>
                <select
                  value={editingRule.recipientRule}
                  onChange={(e) => setEditingRule({ ...editingRule, recipientRule: e.target.value as EmailAutomationRule['recipientRule'] })}
                  className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white"
                >
                  <option value="client_owner">Client owner only</option>
                  <option value="admins_only">Administrators only</option>
                  <option value="client_and_admin">Client &amp; Administrators</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[#CBD5E1]">Retry Limit (0–5)</span>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={editingRule.retryMaxAttempts}
                  onChange={(e) => setEditingRule({ ...editingRule, retryMaxAttempts: Number(e.target.value) })}
                  className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[#CBD5E1]">Daily Send Limit</span>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={editingRule.dailySendLimit}
                  onChange={(e) => setEditingRule({ ...editingRule, dailySendLimit: Number(e.target.value) })}
                  className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-xs text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={editingRule.notifyAdminsOnFailure}
                onChange={(e) => setEditingRule({ ...editingRule, notifyAdminsOnFailure: e.target.checked })}
                className="rounded border-white/20"
              />
              Notify administrators if delivery fails
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setEditingRule(null)} className="rounded-lg border border-white/10 px-4 py-2 text-xs text-[#CBD5E1]">Cancel</button>
              <button
                disabled={savingId === editingRule.id}
                onClick={() => void saveRule(editingRule)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#00D98B] px-4 py-2 text-xs font-semibold text-[#050A12] hover:bg-[#00c47d]"
              >
                <Save className="w-3.5 h-3.5" /> Save Rule
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 2. TEMPLATES TAB
// ============================================================================
export function TemplatesTab({ onToast }: SharedEmailTabProps) {
  const { firebaseUser, isAdmin } = useAuth();
  const [templates, setTemplates] = useState<EmailTemplateRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<EmailTemplateRecord | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewSubject, setPreviewSubject] = useState('');
  const [validating, setValidating] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'emailAutomationTemplates'), limit(100)));
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as EmailTemplateRecord);
      rows.sort((a, b) => (b.updatedAtIso || '').localeCompare(a.updatedAtIso || ''));
      setTemplates(rows);
    } catch {
      setTemplates([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const startNewTemplate = () => {
    const nowIso = new Date().toISOString();
    setEditing({
      id: `tpl_${Date.now().toString(36)}`,
      name: '',
      eventId: 'custom',
      category: 'communications',
      subject: 'TASKPAY.COM Notice — {{client_name}}',
      htmlBody: '<p>Hello <strong>{{client_name}}</strong>,</p><p>Your account ID is {{account_id}}. Please contact {{support_contact}} if you have questions.</p>',
      textBody: 'Hello {{client_name}},\n\nYour account ID is {{account_id}}. Please contact {{support_contact}} if you have questions.',
      active: true,
      isDefault: false,
      variablesUsed: ['client_name', 'account_id', 'support_contact'],
      updatedByEmail: firebaseUser?.email || '',
      updatedAtIso: nowIso,
      createdAtIso: nowIso,
    });
  };

  const duplicateTemplate = (tpl: EmailTemplateRecord) => {
    const nowIso = new Date().toISOString();
    setEditing({
      ...tpl,
      id: `tpl_${Date.now().toString(36)}`,
      name: `${tpl.name} (Copy)`,
      isDefault: false,
      updatedByEmail: firebaseUser?.email || '',
      updatedAtIso: nowIso,
      createdAtIso: nowIso,
    });
  };

  const openPreview = async (tpl: EmailTemplateRecord) => {
    setValidating(true);
    try {
      const headers = await getBearerHeaders(async () => (firebaseUser ? firebaseUser.getIdToken() : null));
      const res = await fetch('/api/email-engine/validate-template', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          subject: tpl.subject,
          htmlBody: tpl.htmlBody,
          textBody: tpl.textBody,
          sampleValues: SAMPLE_PREVIEW_VALUES,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          valid: boolean;
          unknownVariables: string[];
          previewSubject: string;
          previewHtml: string;
        };
        if (!data.valid) {
          onToast('error', `Unknown template variables: ${data.unknownVariables.join(', ')}`);
        }
        setPreviewSubject(data.previewSubject);
        setPreviewHtml(sanitizeEmailHtml(data.previewHtml));
      } else {
        // Fallback client-side branded preview
        const rendered = DEFAULT_BRANDED_EMAIL_WRAPPER({
          badge: CATEGORY_LABELS[tpl.category] || 'Notice',
          heading: interpolateTemplate(tpl.subject, SAMPLE_PREVIEW_VALUES, true),
          bodyHtml: interpolateTemplate(tpl.htmlBody, SAMPLE_PREVIEW_VALUES, true),
          ctaLabel: 'Open TASKPAY.COM',
          ctaUrl: SAMPLE_PREVIEW_VALUES.action_url,
        });
        setPreviewSubject(interpolateTemplate(tpl.subject, SAMPLE_PREVIEW_VALUES, false));
        setPreviewHtml(sanitizeEmailHtml(rendered));
      }
    } finally {
      setValidating(false);
    }
  };

  const saveTemplate = async () => {
    if (!editing || !isAdmin || !firebaseUser?.email) return;
    if (!editing.name.trim() || !editing.subject.trim()) {
      onToast('error', 'Template name and subject are required.');
      return;
    }
    const validation = validateTemplateVariables(editing.subject, `${editing.htmlBody} ${editing.textBody}`);
    if (!validation.valid) {
      onToast('error', `Unknown variable(s): ${validation.unknown.join(', ')}. Use only supported variables.`);
      return;
    }
    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const record: EmailTemplateRecord = {
        ...editing,
        name: editing.name.trim(),
        subject: editing.subject.trim(),
        variablesUsed: extractTemplateVariables(`${editing.subject} ${editing.htmlBody} ${editing.textBody}`),
        updatedByEmail: firebaseUser.email,
        updatedAtIso: nowIso,
      };
      await setDoc(doc(db, 'emailAutomationTemplates', record.id), {
        ...record,
        updatedAt: serverTimestamp(),
      });
      setEditing(null);
      await loadTemplates();
      onToast('success', `Template "${record.name}" saved.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save template.');
    } finally {
      setSaving(false);
    }
  };

  const deleteTemplate = async (tpl: EmailTemplateRecord) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(doc(db, 'emailAutomationTemplates', tpl.id));
      await loadTemplates();
      onToast('success', `Deleted template "${tpl.name}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to delete template.');
    }
  };

  const toggleActive = async (tpl: EmailTemplateRecord) => {
    if (!isAdmin || !firebaseUser?.email) return;
    try {
      await setDoc(
        doc(db, 'emailAutomationTemplates', tpl.id),
        { active: !tpl.active, updatedByEmail: firebaseUser.email, updatedAtIso: new Date().toISOString(), updatedAt: serverTimestamp() },
        { merge: true },
      );
      await loadTemplates();
      onToast('success', `Template ${!tpl.active ? 'activated' : 'deactivated'}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const insertVariable = (varName: string) => {
    if (!editing) return;
    const token = `{{${varName}}}`;
    setEditing({ ...editing, htmlBody: `${editing.htmlBody} ${token}`, textBody: `${editing.textBody} ${token}` });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#F8FAFC] flex items-center gap-2">
            <FileCode2 className="w-5 h-5 text-[#60A5FA]" /> Email Templates
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Create, validate, preview, duplicate, and manage branded TASKPAY.COM HTML and plain-text templates.
          </p>
        </div>
        <button
          onClick={startNewTemplate}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#00D98B] px-3.5 py-2 text-xs font-semibold text-[#050A12] hover:bg-[#00c47d]"
        >
          <Plus className="w-4 h-4" /> New Template
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12 text-xs text-[#94A3B8]">
          <Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading templates...
        </div>
      ) : templates.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/15 bg-[#0C1628]/50 p-8 text-center">
          <FileCode2 className="w-8 h-8 text-[#60A5FA] mx-auto mb-2 opacity-70" />
          <p className="text-sm font-medium text-white">No custom templates saved yet</p>
          <p className="text-xs text-[#94A3B8] mt-1">
            Built-in branded templates for all 23 events are active on the server. Create custom templates here to override or add reusable messages.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {templates.map((tpl) => (
            <div key={tpl.id} className="rounded-xl border border-white/10 bg-[#0C1628]/80 p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-white">{tpl.name}</span>
                    <span className="rounded bg-[#1e3a5f] px-2 py-0.5 text-[10px] text-[#60A5FA]">
                      {tpl.eventId}
                    </span>
                  </div>
                  <p className="text-xs text-[#94A3B8] mt-1 truncate">{tpl.subject}</p>
                </div>
                <button
                  onClick={() => void toggleActive(tpl)}
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold border ${
                    tpl.active ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/40' : 'bg-white/5 text-[#94A3B8] border-white/10'
                  }`}
                >
                  {tpl.active ? 'Active' : 'Inactive'}
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {(tpl.variablesUsed || []).slice(0, 6).map((v) => (
                  <code key={v} className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-[#93C5FD]">{`{{${v}}}`}</code>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.06]">
                <button onClick={() => void openPreview(tpl)} className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-[#E2E8F0] hover:bg-white/10">
                  <Eye className="w-3 h-3" /> Preview
                </button>
                <button onClick={() => setEditing({ ...tpl })} className="inline-flex items-center gap-1 rounded-md border border-[#60A5FA]/30 bg-[#1e3a5f]/50 px-2.5 py-1 text-[11px] text-[#93C5FD]">
                  <Edit3 className="w-3 h-3" /> Edit
                </button>
                <button onClick={() => duplicateTemplate(tpl)} className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-[#E2E8F0]">
                  <Copy className="w-3 h-3" /> Duplicate
                </button>
                <button onClick={() => void deleteTemplate(tpl)} className="ml-auto inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-300">
                  <Trash2 className="w-3 h-3" /> Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-white/15 bg-[#0C1628] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">{editing.name ? `Edit Template: ${editing.name}` : 'Create Email Template'}</h3>
              <button onClick={() => setEditing(null)} className="text-[#94A3B8] hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1 sm:col-span-2">
                <span className="text-[#CBD5E1]">Template Name</span>
                <input
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  placeholder="e.g. Manual Payment Approved Notice"
                  className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[#CBD5E1]">Event Mapping</span>
                <select
                  value={editing.eventId}
                  onChange={(e) => setEditing({ ...editing, eventId: e.target.value as AutomationEventId | 'custom' })}
                  className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white"
                >
                  <option value="custom">Custom / Reusable</option>
                  {DEFAULT_AUTOMATION_RULES.map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block space-y-1 text-xs">
              <span className="text-[#CBD5E1]">Subject Line</span>
              <input
                value={editing.subject}
                onChange={(e) => setEditing({ ...editing, subject: e.target.value })}
                className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white"
              />
            </label>
            <div className="space-y-1.5">
              <span className="text-[11px] font-medium text-[#CBD5E1]">Insert Dynamic Variable:</span>
              <div className="flex flex-wrap gap-1.5">
                {EMAIL_TEMPLATE_VARIABLES.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => insertVariable(v)}
                    className="rounded border border-[#60A5FA]/30 bg-[#1e3a5f]/50 px-2 py-0.5 text-[10px] text-[#93C5FD] hover:bg-[#1e3a5f]"
                  >
                    +{`{{${v}}}`}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-[#CBD5E1]">HTML Body</span>
                <textarea
                  rows={8}
                  value={editing.htmlBody}
                  onChange={(e) => setEditing({ ...editing, htmlBody: e.target.value })}
                  className="w-full rounded-lg border border-white/10 bg-[#080F1B] p-3 font-mono text-[11px] text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[#CBD5E1]">Plain-Text Fallback</span>
                <textarea
                  rows={8}
                  value={editing.textBody}
                  onChange={(e) => setEditing({ ...editing, textBody: e.target.value })}
                  className="w-full rounded-lg border border-white/10 bg-[#080F1B] p-3 font-mono text-[11px] text-white"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                disabled={validating}
                onClick={() => void openPreview(editing)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#60A5FA]/40 bg-[#1e3a5f]/50 px-3.5 py-2 text-xs text-[#93C5FD]"
              >
                <Eye className="w-3.5 h-3.5" /> {validating ? 'Validating...' : 'Validate & Preview'}
              </button>
              <div className="flex gap-2">
                <button onClick={() => setEditing(null)} className="rounded-lg border border-white/10 px-4 py-2 text-xs text-[#CBD5E1]">Cancel</button>
                <button
                  disabled={saving}
                  onClick={() => void saveTemplate()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#00D98B] px-4 py-2 text-xs font-semibold text-[#050A12]"
                >
                  <Save className="w-3.5 h-3.5" /> {saving ? 'Saving...' : 'Save Template'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {previewHtml && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-2xl border border-white/15 bg-[#0C1628] overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-[#60A5FA] font-semibold">Sandboxed Responsive Preview</p>
                <p className="text-xs font-semibold text-white truncate">{previewSubject}</p>
              </div>
              <button onClick={() => setPreviewHtml(null)} className="text-[#94A3B8] hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <iframe
              sandbox=""
              title="Email Template Preview"
              srcDoc={previewHtml}
              className="w-full h-[460px] bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 3. CONTACTS TAB (REAL FIRESTORE USERS + CUSTOM GROUPS)
// ============================================================================
export function ContactsTab({ onToast }: SharedEmailTabProps) {
  const { firebaseUser, isAdmin } = useAuth();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [groups, setGroups] = useState<EmailContactGroup[]>([]);
  const [logs, setLogs] = useState<EmailDeliveryLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'client' | 'admin' | 'support'>('all');
  const [selectedContact, setSelectedContact] = useState<UserProfile | null>(null);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [selectedEmails, setSelectedEmails] = useState<Set<string>>(new Set());

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [uSnap, gSnap, lSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(200))),
        getDocs(query(collection(db, 'emailContactGroups'), limit(50))),
        getDocs(query(collection(db, 'emailDeliveryLogs'), orderBy('createdAt', 'desc'), limit(150))),
      ]);
      setUsers(uSnap.docs.map((d) => d.data() as UserProfile).filter((u) => u.email));
      setGroups(gSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as EmailContactGroup));
      setLogs(lSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as EmailDeliveryLogRecord));
    } catch {
      setUsers([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter === 'client' && u.role !== 'client') return false;
      if (roleFilter === 'admin' && u.role !== 'admin' && u.role !== 'super_admin') return false;
      if (roleFilter === 'support' && u.role !== 'staff') return false;
      if (!q) return true;
      return `${u.displayName || ''} ${u.email || ''} ${u.uid || ''}`.toLowerCase().includes(q);
    });
  }, [users, search, roleFilter]);

  const contactHistory = useMemo(() => {
    if (!selectedContact?.email) return [];
    const target = selectedContact.email.toLowerCase();
    return logs.filter((l) => (l.recipientEmail || '').toLowerCase() === target);
  }, [selectedContact, logs]);

  const toggleEmail = (email: string) => {
    setSelectedEmails((prev) => {
      const next = new Set(prev);
      if (next.has(email)) next.delete(email);
      else next.add(email);
      return next;
    });
  };

  const createGroup = async () => {
    if (!isAdmin || !firebaseUser?.email) return;
    if (!newGroupName.trim() || selectedEmails.size === 0) {
      onToast('error', 'Enter a group name and select at least one real contact.');
      return;
    }
    try {
      const id = `grp_${Date.now().toString(36)}`;
      const nowIso = new Date().toISOString();
      await setDoc(doc(db, 'emailContactGroups', id), {
        id,
        name: newGroupName.trim().slice(0, 80),
        description: newGroupDesc.trim().slice(0, 200),
        memberEmails: Array.from(selectedEmails),
        createdByEmail: firebaseUser.email,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
        updatedAt: serverTimestamp(),
      });
      setNewGroupName('');
      setNewGroupDesc('');
      setSelectedEmails(new Set());
      await loadData();
      onToast('success', 'Contact group created.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save group.');
    }
  };

  const deleteGroup = async (id: string) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(doc(db, 'emailContactGroups', id));
      await loadData();
      onToast('success', 'Contact group deleted.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to delete group.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#F8FAFC] flex items-center gap-2">
            <Users className="w-5 h-5 text-[#60A5FA]" /> Real Contacts &amp; Groups
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Pulled strictly from verified Firestore user records ({users.length} real accounts loaded). No placeholder contacts.
          </p>
        </div>
        <button onClick={() => void loadData()} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-[#E2E8F0]">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Sync Users
        </button>
      </div>

      <div className="rounded-xl border border-[#60A5FA]/25 bg-[#1e3a5f]/25 p-3 text-xs text-[#CBD5E1]">
        Optional Google Contacts sync (People API) requires adding the People API OAuth scope separately. All client, admin, and support contacts below are live from TASKPAY.COM Firestore.
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 space-y-3">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, email, or UID..."
                className="w-full rounded-lg border border-white/10 bg-[#080F1B] pl-8 pr-3 py-2 text-xs text-white"
              />
            </div>
            {(['all', 'client', 'admin', 'support'] as const).map((rf) => (
              <button
                key={rf}
                onClick={() => setRoleFilter(rf)}
                className={`rounded-lg px-3 py-2 text-xs capitalize border ${
                  roleFilter === rf ? 'bg-[#1e3a5f] text-white border-[#60A5FA]/50' : 'bg-white/5 text-[#94A3B8] border-white/10'
                }`}
              >
                {rf}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-white/10 bg-[#0C1628]/80 divide-y divide-white/[0.06] max-h-[420px] overflow-y-auto">
            {loading ? (
              <div className="p-8 text-center text-xs text-[#94A3B8]">Loading Firestore users...</div>
            ) : filtered.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#94A3B8]">No matching accounts found.</div>
            ) : (
              filtered.map((u) => (
                <div
                  key={u.uid}
                  className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-white/[0.03] cursor-pointer"
                  onClick={() => setSelectedContact(u)}
                >
                  <input
                    type="checkbox"
                    checked={selectedEmails.has(u.email)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleEmail(u.email)}
                    className="rounded border-white/20"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white truncate">{u.displayName || 'Unnamed User'}</p>
                    <p className="text-[11px] text-[#94A3B8] truncate">{u.email}</p>
                  </div>
                  <span className="rounded bg-white/5 px-2 py-0.5 text-[10px] text-[#CBD5E1] capitalize">
                    {u.role.replace(/_/g, ' ')}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-white/10 bg-[#0C1628]/80 p-4 space-y-3">
            <h3 className="text-xs font-semibold text-white uppercase tracking-wider">Create Custom Group</h3>
            <p className="text-[11px] text-[#94A3B8]">{selectedEmails.size} real contact(s) selected</p>
            <input
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="Group name (e.g. Priority Clients)"
              className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-xs text-white"
            />
            <input
              value={newGroupDesc}
              onChange={(e) => setNewGroupDesc(e.target.value)}
              placeholder="Short description"
              className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-xs text-white"
            />
            <button
              onClick={() => void createGroup()}
              className="w-full rounded-lg bg-[#00D98B] py-2 text-xs font-semibold text-[#050A12] hover:bg-[#00c47d]"
            >
              Save Contact Group
            </button>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#0C1628]/80 p-4 space-y-2.5">
            <h3 className="text-xs font-semibold text-white uppercase tracking-wider">Saved Groups ({groups.length})</h3>
            {groups.length === 0 ? (
              <p className="text-xs text-[#64748B]">No custom groups yet.</p>
            ) : (
              groups.map((g) => (
                <div key={g.id} className="rounded-lg border border-white/10 bg-[#080F1B] p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">{g.name}</p>
                    <p className="text-[10px] text-[#94A3B8]">{g.memberEmails?.length || 0} member(s)</p>
                  </div>
                  <button onClick={() => void deleteGroup(g.id)} className="text-rose-400 hover:text-rose-300">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {selectedContact && (
        <div className="rounded-xl border border-[#60A5FA]/30 bg-[#0C1628] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#00D98B]" />
              <span className="text-sm font-semibold text-white">{selectedContact.displayName} ({selectedContact.email})</span>
            </div>
            <button onClick={() => setSelectedContact(null)} className="text-[#94A3B8] hover:text-white"><X className="w-4 h-4" /></button>
          </div>
          <p className="text-xs text-[#94A3B8]">Delivery History ({contactHistory.length} recorded attempts)</p>
          {contactHistory.length === 0 ? (
            <p className="text-xs text-[#64748B]">No automated or campaign email logs found for this account.</p>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {contactHistory.map((h) => (
                <div key={h.id} className="flex items-center justify-between gap-2 rounded-lg bg-[#080F1B] px-3 py-2 text-[11px]">
                  <span className="text-white truncate">{h.subject}</span>
                  <span className="text-[#60A5FA] shrink-0">{h.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 4. CAMPAIGNS TAB (INDIVIDUAL PER-RECIPIENT DELIVERY, NO EXPOSURE, CAP 200)
// ============================================================================
export function CampaignsTab({ onToast, engineHealth }: SharedEmailTabProps) {
  const { firebaseUser } = useAuth();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [groups, setGroups] = useState<EmailContactGroup[]>([]);
  const [campaigns, setCampaigns] = useState<EmailCampaignRecord[]>([]);
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyHtml, setBodyHtml] = useState('<p>Hello <strong>{{client_name}}</strong>,</p><p>We are sharing an important update from TASKPAY.COM.</p>');
  const [targetGroup, setTargetGroup] = useState<EmailCampaignRecord['targetGroup']>('all_active_clients');
  const [customGroupId, setCustomGroupId] = useState('');
  const [includeUnsubscribe, setIncludeUnsubscribe] = useState(true);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sending, setSending] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [uSnap, gSnap, cSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(250))),
        getDocs(query(collection(db, 'emailContactGroups'), limit(50))),
        getDocs(query(collection(db, 'emailCampaigns'), orderBy('createdAtIso', 'desc'), limit(25))),
      ]);
      setUsers(uSnap.docs.map((d) => d.data() as UserProfile).filter((u) => u.email));
      setGroups(gSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as EmailContactGroup));
      setCampaigns(cSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as EmailCampaignRecord));
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const resolvedRecipients = useMemo(() => {
    if (targetGroup === 'all_active_clients') {
      return users.filter((u) => u.role === 'client' && u.status === 'active').map((u) => ({ email: u.email, name: u.displayName || 'Client' }));
    }
    if (targetGroup === 'pending_clients') {
      return users.filter((u) => u.role === 'client' && u.status !== 'active').map((u) => ({ email: u.email, name: u.displayName || 'Client' }));
    }
    if (targetGroup === 'admins') {
      return users.filter((u) => u.role === 'admin' || u.role === 'super_admin').map((u) => ({ email: u.email, name: u.displayName || 'Admin' }));
    }
    const grp = groups.find((g) => g.id === customGroupId);
    if (!grp) return [];
    const byEmail = new Map(users.map((u) => [u.email.toLowerCase(), u.displayName || 'Client']));
    return grp.memberEmails.map((em) => ({ email: em, name: byEmail.get(em.toLowerCase()) || 'Client' }));
  }, [users, groups, targetGroup, customGroupId]);

  const maxCap = engineHealth?.maxBulkRecipientsPerCampaign || 200;

  const dispatchCampaign = async () => {
    if (!firebaseUser) return;
    setSending(true);
    try {
      const headers = await getBearerHeaders(() => firebaseUser.getIdToken());
      const res = await fetch('/api/email-engine/send-campaign', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: title.trim() || subject.trim(),
          subject: subject.trim(),
          bodyHtml,
          recipients: resolvedRecipients,
          includeUnsubscribeNotice: includeUnsubscribe,
          confirmed: true,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        campaignId?: string;
        acceptedCount?: number;
        failedCount?: number;
        skippedCount?: number;
      };
      if (!res.ok) {
        onToast('error', data.error || 'Campaign dispatch blocked or failed.');
      } else {
        await setDoc(doc(db, 'emailCampaigns', data.campaignId || `cmp_${Date.now().toString(36)}`), {
          id: data.campaignId || `cmp_${Date.now().toString(36)}`,
          title: title.trim() || subject.trim(),
          subject: subject.trim(),
          bodyHtml,
          targetGroup,
          ...(customGroupId ? { customGroupId } : {}),
          recipientCount: resolvedRecipients.length,
          acceptedCount: data.acceptedCount || 0,
          failedCount: data.failedCount || 0,
          skippedCount: data.skippedCount || 0,
          includeUnsubscribeNotice: includeUnsubscribe,
          status: (data.failedCount || 0) > 0 ? 'partial' : 'completed',
          createdByEmail: firebaseUser.email || '',
          createdAtIso: new Date().toISOString(),
          updatedAt: serverTimestamp(),
        });
        onToast('success', `Campaign processed: ${data.acceptedCount || 0} accepted by provider, ${data.failedCount || 0} failed.`);
        setTitle('');
        setSubject('');
        await loadData();
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Network error sending campaign.');
    } finally {
      setSending(false);
      setConfirmOpen(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-[#F8FAFC] flex items-center gap-2">
          <Megaphone className="w-5 h-5 text-[#00D98B]" /> Controlled Bulk Announcements
        </h2>
        <p className="text-xs text-[#94A3B8] mt-0.5">
          Every recipient receives an individual email so no addresses are exposed. Hard safety cap: {maxCap} recipients per campaign.
        </p>
      </div>

      {!engineHealth?.configured && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>Bulk dispatch is disabled until <code className="text-amber-200">RESEND_API_KEY</code> and a verified <code className="text-amber-200">EMAIL_FROM</code> address are configured server-side.</span>
        </div>
      )}

      <div className="rounded-xl border border-white/10 bg-[#0C1628]/80 p-4 space-y-3 text-xs">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-[#CBD5E1]">Campaign Title (internal)</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Monthly Platform Notice" className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white" />
          </label>
          <label className="space-y-1">
            <span className="text-[#CBD5E1]">Recipient Group</span>
            <select
              value={targetGroup}
              onChange={(e) => setTargetGroup(e.target.value as EmailCampaignRecord['targetGroup'])}
              className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white"
            >
              <option value="all_active_clients">All Active Clients</option>
              <option value="pending_clients">Pending / Inactive Clients</option>
              <option value="admins">Administrators Only</option>
              <option value="custom_group">Custom Contact Group</option>
            </select>
          </label>
        </div>
        {targetGroup === 'custom_group' && (
          <select
            value={customGroupId}
            onChange={(e) => setCustomGroupId(e.target.value)}
            className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white"
          >
            <option value="">Select saved group...</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>{g.name} ({g.memberEmails?.length || 0})</option>
            ))}
          </select>
        )}
        <div className="text-[11px] text-[#93C5FD]">
          Resolved real recipients: <strong>{resolvedRecipients.length}</strong> / {maxCap} max
        </div>
        <label className="block space-y-1">
          <span className="text-[#CBD5E1]">Subject Line</span>
          <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Important update from TASKPAY.COM" className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white" />
        </label>
        <label className="block space-y-1">
          <span className="text-[#CBD5E1]">Announcement HTML Body (supports {`{{client_name}}`})</span>
          <textarea rows={6} value={bodyHtml} onChange={(e) => setBodyHtml(e.target.value)} className="w-full rounded-lg border border-white/10 bg-[#080F1B] p-3 font-mono text-[11px] text-white" />
        </label>
        <label className="flex items-center gap-2 text-[#CBD5E1]">
          <input type="checkbox" checked={includeUnsubscribe} onChange={(e) => setIncludeUnsubscribe(e.target.checked)} />
          Include unsubscribe / communication preferences notice (required)
        </label>
        <div className="flex justify-end">
          <button
            disabled={
              !subject.trim() ||
              resolvedRecipients.length === 0 ||
              resolvedRecipients.length > maxCap ||
              !includeUnsubscribe ||
              sending
            }
            onClick={() => setConfirmOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#00D98B] px-4 py-2 text-xs font-semibold text-[#050A12] disabled:opacity-40"
          >
            <Send className="w-3.5 h-3.5" /> Review &amp; Send Individually
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#0C1628]/80 p-4 space-y-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-white">Campaign History ({campaigns.length})</h3>
        {campaigns.length === 0 ? (
          <p className="text-xs text-[#64748B]">No bulk announcements have been sent yet.</p>
        ) : (
          <div className="space-y-2">
            {campaigns.map((c) => (
              <div key={c.id} className="rounded-lg border border-white/10 bg-[#080F1B] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-semibold text-white">{c.title}</p>
                  <p className="text-[11px] text-[#94A3B8]">{c.subject} · {new Date(c.createdAtIso).toLocaleString()}</p>
                </div>
                <div className="text-right text-[11px]">
                  <span className="text-[#00D98B]">{c.acceptedCount} accepted</span> · <span className="text-rose-300">{c.failedCount} failed</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {confirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-amber-400/40 bg-[#0C1628] p-5 space-y-4">
            <h3 className="text-base font-semibold text-white flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-300" /> Confirm Bulk Dispatch
            </h3>
            <p className="text-xs text-[#CBD5E1] leading-relaxed">
              You are about to queue <strong>{resolvedRecipients.length}</strong> individual email(s) with subject <strong>&ldquo;{subject}&rdquo;</strong>. Recipient addresses will never be exposed to each other.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmOpen(false)} className="rounded-lg border border-white/10 px-4 py-2 text-xs text-[#CBD5E1]">Cancel</button>
              <button
                disabled={sending}
                onClick={() => void dispatchCampaign()}
                className="rounded-lg bg-[#00D98B] px-4 py-2 text-xs font-semibold text-[#050A12]"
              >
                {sending ? 'Sending...' : 'Confirm & Send'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 5. DELIVERY REPORTS TAB
// ============================================================================
export function DeliveryReportsTab({ onToast }: SharedEmailTabProps) {
  const { firebaseUser } = useAuth();
  const [logs, setLogs] = useState<EmailDeliveryLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | EmailDeliveryLogRecord['status']>('all');
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'emailDeliveryLogs'), orderBy('createdAt', 'desc'), limit(150)));
      setLogs(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as EmailDeliveryLogRecord));
    } catch {
      setLogs([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const stats = useMemo(() => {
    return {
      total: logs.length,
      accepted: logs.filter((l) => l.status === 'accepted_by_provider' || l.status === 'sent').length,
      failed: logs.filter((l) => l.status === 'failed' || l.status === 'provider_not_configured').length,
      blocked: logs.filter((l) => l.status === 'blocked_guard').length,
    };
  }, [logs]);

  const retryItem = async (log: EmailDeliveryLogRecord) => {
    if (!firebaseUser) return;
    setRetryingId(log.id);
    try {
      const headers = await getBearerHeaders(() => firebaseUser.getIdToken());
      const res = await fetch(`/api/email-engine/retry/${encodeURIComponent(log.id)}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          event: log.event,
          recipientEmail: log.recipientEmail,
          recipientName: log.recipientName,
          subject: log.subject,
        }),
      });
      const data = (await res.json()) as { error?: string; status?: string };
      if (!res.ok) {
        onToast('error', data.error || 'Retry failed.');
      } else {
        onToast('success', `Retry submitted (${data.status || 'logged'}).`);
        await loadLogs();
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Retry request failed.');
    } finally {
      setRetryingId(null);
    }
  };

  const filtered = logs.filter((l) => statusFilter === 'all' || l.status === statusFilter);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#F8FAFC]">Delivery Reports &amp; Retry Queue</h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Honest status tracking across automated messages, campaigns, and mailbox activity.
          </p>
        </div>
        <button onClick={() => void loadLogs()} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-[#E2E8F0]">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <div className="rounded-xl border border-[#60A5FA]/30 bg-[#1e3a5f]/25 p-3 text-xs text-[#DBEAFE] flex items-start gap-2">
        <AlertCircle className="w-4 h-4 text-[#60A5FA] shrink-0 mt-0.5" />
        <span>
          <strong>Important delivery distinction:</strong> &ldquo;Accepted by Provider&rdquo; confirms the email API accepted the message for queueing. It does <strong>not</strong> guarantee confirmed inbox placement, which requires provider webhook events (bounce/delivered/open).
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Total Logged', value: stats.total, color: 'text-white' },
          { label: 'Accepted by Provider', value: stats.accepted, color: 'text-[#00D98B]' },
          { label: 'Failed / Unconfigured', value: stats.failed, color: 'text-rose-300' },
          { label: 'Blocked by Guard', value: stats.blocked, color: 'text-amber-300' },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-white/10 bg-[#0C1628]/80 p-3.5">
            <p className="text-[11px] text-[#94A3B8]">{card.label}</p>
            <p className={`text-xl font-bold mt-1 ${card.color}`}>{card.value}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(['all', 'accepted_by_provider', 'failed', 'provider_not_configured', 'blocked_guard'] as const).map((st) => (
          <button
            key={st}
            onClick={() => setStatusFilter(st)}
            className={`rounded-lg px-2.5 py-1 text-[11px] border ${
              statusFilter === st ? 'bg-[#1e3a5f] text-white border-[#60A5FA]/50' : 'bg-white/5 text-[#94A3B8] border-white/10'
            }`}
          >
            {st.replace(/_/g, ' ')}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-white/10 bg-[#0C1628]/80 divide-y divide-white/[0.06] max-h-[460px] overflow-y-auto">
        {loading ? (
          <div className="p-8 text-center text-xs text-[#94A3B8]">Loading delivery logs...</div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#94A3B8]">No delivery log records match this filter.</div>
        ) : (
          filtered.map((log) => (
            <div key={log.id} className="p-3.5 flex flex-wrap items-start justify-between gap-3 text-xs">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-white truncate">{log.subject || log.event}</span>
                  <span className="rounded bg-white/5 px-2 py-0.5 text-[10px] text-[#CBD5E1]">{log.source || 'automated'}</span>
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                      log.status === 'accepted_by_provider' || log.status === 'sent'
                        ? 'bg-[#00D98B]/15 text-[#00D98B]'
                        : log.status === 'blocked_guard'
                          ? 'bg-amber-500/20 text-amber-200'
                          : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    {log.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="text-[11px] text-[#94A3B8]">To: {log.recipientEmail} · Provider: {log.provider || 'none'}</p>
                {log.error && <p className="text-[11px] text-rose-300">{log.error}</p>}
              </div>
              {(log.status === 'failed' || log.status === 'provider_not_configured') && (
                <button
                  disabled={retryingId === log.id}
                  onClick={() => void retryItem(log)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#60A5FA]/30 bg-[#1e3a5f]/50 px-3 py-1.5 text-[11px] text-[#93C5FD]"
                >
                  <RotateCcw className="w-3 h-3" /> {retryingId === log.id ? 'Retrying...' : 'Retry'}
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ============================================================================
// 6. EMAIL SETTINGS TAB
// ============================================================================
export function EmailSettingsTab({
  onToast,
  gmailToken,
  labels,
  onUnauthorized,
  onAudit,
}: SharedEmailTabProps & {
  gmailToken: string | null;
  labels: GmailLabel[];
  onUnauthorized: () => void;
  onAudit: (action: string, subject: string, result: 'success' | 'failed', errorMessage?: string) => void;
}) {
  const { firebaseUser, isAdmin } = useAuth();
  const [settings, setSettings] = useState<EmailSenderSettings>(DEFAULT_SENDER_SETTINGS);
  const [aliases, setAliases] = useState<GmailSendAsAlias[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const snap = await getDoc(doc(db, 'emailSenderSettings', 'senderSettings'));
        if (snap.exists()) {
          setSettings({ ...DEFAULT_SENDER_SETTINGS, ...(snap.data() as Partial<EmailSenderSettings>) });
        }
      } catch {
        // Fallback to defaults
      }
    })();
  }, []);

  useEffect(() => {
    if (!gmailToken) {
      setAliases([]);
      return;
    }
    void listGmailSendAs(gmailToken)
      .then(setAliases)
      .catch(() => setAliases([]));
  }, [gmailToken]);

  const saveSettings = async () => {
    if (!isAdmin || !firebaseUser?.email) return;
    setSaving(true);
    try {
      const payload: EmailSenderSettings = {
        ...settings,
        id: 'senderSettings',
        primaryGmailAccount: PRIMARY_GMAIL_ACCOUNT,
        updatedByEmail: firebaseUser.email,
        updatedAtIso: new Date().toISOString(),
      };
      await setDoc(doc(db, 'emailSenderSettings', 'senderSettings'), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
      setSettings(payload);
      onToast('success', 'Email sender settings saved.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#F8FAFC] flex items-center gap-2">
          <Settings className="w-5 h-5 text-[#60A5FA]" /> Email Sender &amp; Mailbox Settings
        </h2>
        <p className="text-xs text-[#94A3B8] mt-0.5">
          Manage TASKPAY.COM sender identity, signature, reply-to address, and connected Gmail preferences.
        </p>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#0C1628]/80 p-5 space-y-4 text-xs">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-[#CBD5E1]">Display Name</span>
            <input value={settings.displayName} onChange={(e) => setSettings({ ...settings, displayName: e.target.value })} className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white" />
          </label>
          <label className="space-y-1">
            <span className="text-[#CBD5E1]">Verified Server Sender Address (EMAIL_FROM)</span>
            <input
              value={settings.defaultSenderEmail}
              onChange={(e) => setSettings({ ...settings, defaultSenderEmail: e.target.value })}
              placeholder="Leave blank until verified in Resend / DNS"
              className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#CBD5E1]">Reply-To Address</span>
            <input value={settings.replyToAddress} onChange={(e) => setSettings({ ...settings, replyToAddress: e.target.value })} className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white" />
          </label>
          <label className="space-y-1">
            <span className="text-[#CBD5E1]">Daily Automated Quota Cap</span>
            <input
              type="number"
              min={10}
              max={5000}
              value={settings.dailyQuotaCap}
              onChange={(e) => setSettings({ ...settings, dailyQuotaCap: Number(e.target.value) })}
              className="w-full rounded-lg border border-white/10 bg-[#080F1B] px-3 py-2 text-white"
            />
          </label>
        </div>
        <label className="block space-y-1">
          <span className="text-[#CBD5E1]">Plain-Text Signature (available in Composer)</span>
          <textarea rows={3} value={settings.signatureText} onChange={(e) => setSettings({ ...settings, signatureText: e.target.value })} className="w-full rounded-lg border border-white/10 bg-[#080F1B] p-3 text-white" />
        </label>
        <div className="flex items-center justify-between gap-2 pt-2">
          <span className="text-[11px] text-[#94A3B8]">Primary Mailbox: <strong className="text-white">{PRIMARY_GMAIL_ACCOUNT}</strong></span>
          <button
            disabled={saving}
            onClick={() => void saveSettings()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#00D98B] px-4 py-2 text-xs font-semibold text-[#050A12]"
          >
            <Save className="w-3.5 h-3.5" /> {saving ? 'Saving...' : 'Save Sender Settings'}
          </button>
        </div>
      </div>

      {aliases.length > 0 && (
        <div className="rounded-xl border border-white/10 bg-[#0C1628]/80 p-4 space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-white">Verified Gmail Send-As Aliases</h3>
          {aliases.map((al) => (
            <div key={al.sendAsEmail} className="flex items-center justify-between text-xs rounded-lg bg-[#080F1B] px-3 py-2">
              <span className="text-white">{al.displayName ? `${al.displayName} <${al.sendAsEmail}>` : al.sendAsEmail}</span>
              <span className="inline-flex items-center gap-1 text-[10px] text-[#00D98B]">
                <CheckCircle2 className="w-3 h-3" /> {al.isPrimary ? 'Primary' : al.verificationStatus || 'Verified'}
              </span>
            </div>
          ))}
        </div>
      )}

      {gmailToken ? (
        <GmailSettingsPanel
          token={gmailToken}
          labels={labels}
          onUnauthorized={onUnauthorized}
          onAudit={onAudit}
          onToast={onToast}
        />
      ) : (
        <div className="rounded-xl border border-dashed border-white/15 bg-[#0C1628]/50 p-5 text-xs text-[#94A3B8]">
          Connect <strong>{PRIMARY_GMAIL_ACCOUNT}</strong> via Google OAuth in the Mailbox header to manage live Gmail vacation auto-responder, signature, send-as aliases, and inbox filters.
        </div>
      )}
    </div>
  );
}
