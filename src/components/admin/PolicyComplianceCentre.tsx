import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Download,
  Eye,
  FileBarChart2,
  FileText,
  Gavel,
  Lock,
  Mail,
  RefreshCw,
  Scale,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { makeId } from '../../lib/format';
import {
  ACCOUNT_STATUS_STYLE,
  DEFAULT_POLICY_RULES,
  DEFAULT_SCREENING_CONFIG,
  PRIORITY_STYLE,
  acknowledgeAlert,
  addCaseNote,
  applyAdminCaseActionAtomic,
  decideClientAppealAtomic,
  exportComplianceCsv,
  exportComplianceSummaryPdf,
  loadAllComplianceCentreData,
} from '../../lib/compliance';
import type {
  AppealDecision,
  ClientRestrictionRecord,
  ComplianceAlert,
  ComplianceAppeal,
  ComplianceAuditLog,
  ComplianceDecision,
  ComplianceNote,
  CompliancePolicyRule,
  FraudCase,
  ManagedPolicyRecord,
  NotificationDeliveryLog,
  PolicyCheckRecord,
  PolicyRuleCategory,
  ScreeningConfiguration,
} from '../../types/compliance';

export type ComplianceSection =
  | 'overview'
  | 'alerts'
  | 'cases'
  | 'checks'
  | 'restrictions'
  | 'appeals'
  | 'policies'
  | 'audit'
  | 'reports'
  | 'config'
  | 'notifications';

interface PolicyComplianceCentreProps {
  initialSection?: ComplianceSection;
  onToast: (type: 'success' | 'error', text: string) => void;
}

const CATEGORIES: PolicyRuleCategory[] = [
  'Terms of Service',
  'Privacy Policy',
  'Academic Integrity Policy',
  'Acceptable Use Policy',
  'Marketplace Policy',
  'Payments and Refund Policy',
  'Account Security Policy',
  'Partner Platform Guidelines',
  'Client Conduct Policy',
];

export function PolicyComplianceCentre({
  initialSection = 'overview',
  onToast,
}: PolicyComplianceCentreProps) {
  const { firebaseUser, isSuperAdmin } = useAuth();
  const [section, setSection] = useState<ComplianceSection>(initialSection);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [caseTypeFilter, setCaseTypeFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState<'ALL' | '7D' | '30D'>('ALL');
  const [serverStatus, setServerStatus] = useState<{
    aiConfigured: boolean;
    emailConfigured: boolean;
  } | null>(null);

  const [checks, setChecks] = useState<PolicyCheckRecord[]>([]);
  const [alerts, setAlerts] = useState<ComplianceAlert[]>([]);
  const [cases, setCases] = useState<FraudCase[]>([]);
  const [restrictions, setRestrictions] = useState<ClientRestrictionRecord[]>([]);
  const [appeals, setAppeals] = useState<ComplianceAppeal[]>([]);
  const [rules, setRules] = useState<CompliancePolicyRule[]>([]);
  const [policies, setPolicies] = useState<ManagedPolicyRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<ComplianceAuditLog[]>([]);
  const [deliveryLogs, setDeliveryLogs] = useState<NotificationDeliveryLog[]>([]);
  const [config, setConfig] = useState<ScreeningConfiguration | null>(null);

  // Case inspection drawer state
  const [selectedCase, setSelectedCase] = useState<FraudCase | null>(null);
  const [caseNotes, setCaseNotes] = useState<ComplianceNote[]>([]);
  const [noteBody, setNoteBody] = useState('');
  const [noteVisibility, setNoteVisibility] = useState<'internal_confidential' | 'client_visible'>('internal_confidential');
  const [actionReason, setActionReason] = useState('');
  const [confirmCritical, setConfirmCritical] = useState<'SUSPEND_ACCOUNT' | 'TERMINATE_ACCOUNT' | null>(null);
  const [acting, setActing] = useState(false);

  // Appeal review state
  const [selectedAppeal, setSelectedAppeal] = useState<ComplianceAppeal | null>(null);
  const [appealRationale, setAppealRationale] = useState('');

  // Policy draft state
  const [newPolicyTitle, setNewPolicyTitle] = useState('');
  const [newPolicyCat, setNewPolicyCat] = useState<PolicyRuleCategory>('Acceptable Use Policy');
  const [newPolicyVer, setNewPolicyVer] = useState('v1.0');
  const [newPolicyDesc, setNewPolicyDesc] = useState('');
  const [newPolicyBody, setNewPolicyBody] = useState('');

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [data, statusResp] = await Promise.all([
        loadAllComplianceCentreData(),
        fetch('/api/compliance/status').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      setChecks(data.checks);
      setAlerts(data.alerts);
      setCases(data.cases);
      setRestrictions(data.restrictions);
      setAppeals(data.appeals);
      setRules(data.rules);
      setPolicies(data.policies);
      setAuditLogs(data.auditLogs);
      setDeliveryLogs(data.deliveryLogs);
      setConfig(data.config);
      if (statusResp) {
        setServerStatus({
          aiConfigured: Boolean(statusResp.aiScreeningAvailable),
          emailConfigured: Boolean(statusResp.emailProviderConfigured),
        });
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to load compliance records.');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const inDateRange = useCallback((iso?: string) => {
    if (dateFilter === 'ALL' || !iso) return true;
    const ms = new Date(iso).getTime();
    if (Number.isNaN(ms)) return true;
    const days = dateFilter === '7D' ? 7 : 30;
    return Date.now() - ms <= days * 86_400_000;
  }, [dateFilter]);

  const metrics = useMemo(() => {
    const filteredChecks = checks.filter((c) => inDateRange(c.checkedAtIso));
    const filteredAlerts = alerts.filter((a) => a.status === 'open');
    const filteredCases = cases.filter((c) => inDateRange(c.detectedAtIso));
    const activeRestricts = restrictions.filter((r) => r.active);
    const pendingAppeals = appeals.filter((a) => ['SUBMITTED', 'RECEIVED', 'UNDER_REVIEW'].includes(a.status));
    const academicFlags = filteredCases.filter((c) => c.caseType === 'academic_integrity').length;
    const paymentFlags = filteredCases.filter((c) => c.caseType === 'payment').length;
    const securityFlags = filteredCases.filter((c) => c.caseType === 'security').length;
    const criticalAlerts = filteredAlerts.filter((a) => a.priority === 'CRITICAL').length;
    return {
      totalChecks: filteredChecks.length,
      openAlerts: filteredAlerts.length,
      criticalAlerts,
      openCases: filteredCases.filter((c) => !['CLEARED', 'DISMISSED', 'RESOLVED', 'CLOSED'].includes(c.status)).length,
      activeRestrictions: activeRestricts.length,
      pendingAppeals: pendingAppeals.length,
      academicFlags,
      paymentFlags,
      securityFlags,
      failedScans: filteredChecks.filter((c) => c.outcome === 'SCAN_FAILED').length,
      failedDeliveries: deliveryLogs.filter((d) => d.status !== 'delivered').length,
    };
  }, [checks, alerts, cases, restrictions, appeals, deliveryLogs, inDateRange]);

  const filteredCases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cases.filter((c) => {
      if (caseTypeFilter !== 'ALL' && c.caseType !== caseTypeFilter) return false;
      if (!inDateRange(c.detectedAtIso)) return false;
      if (!q) return true;
      return (
        c.caseReference?.toLowerCase().includes(q) ||
        c.clientName?.toLowerCase().includes(q) ||
        c.clientEmail?.toLowerCase().includes(q) ||
        c.ruleTitle?.toLowerCase().includes(q)
      );
    });
  }, [cases, caseTypeFilter, search, inDateRange]);

  const openCase = async (fc: FraudCase) => {
    setSelectedCase(fc);
    setActionReason('');
    setConfirmCritical(null);
    const snap = await getDocs(
      query(collection(db, 'complianceNotes'), where('caseId', '==', fc.id), limit(100)),
    ).catch(() => null);
    setCaseNotes(
      snap
        ? snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<ComplianceNote, 'id'>) }))
            .sort((a, b) => (a.createdAtIso || '').localeCompare(b.createdAtIso || ''))
        : [],
    );
  };

  const handleAddNote = async () => {
    if (!selectedCase || !firebaseUser || !noteBody.trim()) return;
    setActing(true);
    try {
      await addCaseNote({
        caseId: selectedCase.id,
        authorUid: firebaseUser.uid,
        authorEmail: firebaseUser.email || firebaseUser.uid,
        visibility: noteVisibility,
        body: noteBody,
      });
      setNoteBody('');
      onToast('success', noteVisibility === 'internal_confidential' ? 'Confidential note recorded.' : 'Client-visible message logged.');
      await openCase(selectedCase);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save note.');
    } finally {
      setActing(false);
    }
  };

  const handleCaseAction = async (
    action: ComplianceDecision['action'],
    nextCaseStatus: FraudCase['status'],
    nextAccountStatus?: FraudCase['currentAccountStatus'],
  ) => {
    if (!selectedCase || !firebaseUser) return;
    if (!actionReason.trim()) {
      onToast('error', 'Document a clear decision rationale before applying this enforcement action.');
      return;
    }
    if ((action === 'SUSPEND_ACCOUNT' || action === 'TERMINATE_ACCOUNT') && confirmCritical !== action) {
      setConfirmCritical(action);
      return;
    }
    setActing(true);
    try {
      await applyAdminCaseActionAtomic({
        actor: {
          uid: firebaseUser.uid,
          email: firebaseUser.email || firebaseUser.uid,
          isSuperAdmin,
        },
        fraudCase: selectedCase,
        action,
        reason: actionReason,
        nextCaseStatus,
        nextAccountStatus,
      });
      onToast('success', `Decision ${action.replace(/_/g, ' ')} recorded atomically.`);
      setSelectedCase(null);
      setConfirmCritical(null);
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Enforcement action failed.');
    } finally {
      setActing(false);
    }
  };

  const handleAppealDecision = async (decision: AppealDecision['decision']) => {
    if (!selectedAppeal || !firebaseUser) return;
    if (!appealRationale.trim()) {
      onToast('error', 'Provide a decision rationale before resolving this appeal.');
      return;
    }
    setActing(true);
    try {
      await decideClientAppealAtomic({
        actor: {
          uid: firebaseUser.uid,
          email: firebaseUser.email || firebaseUser.uid,
          isSuperAdmin,
        },
        appeal: selectedAppeal,
        decision,
        rationale: appealRationale,
      });
      onToast('success', `Appeal ${selectedAppeal.appealRef} marked ${decision}.`);
      setSelectedAppeal(null);
      setAppealRationale('');
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to decide appeal.');
    } finally {
      setActing(false);
    }
  };

  const seedBaselineRules = async () => {
    if (!isSuperAdmin || !firebaseUser) return;
    try {
      for (const r of DEFAULT_POLICY_RULES) {
        await setDoc(doc(db, 'policyRules', r.id), {
          ...r,
          updatedBy: firebaseUser.email || firebaseUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }, { merge: true });
      }
      await setDoc(doc(db, 'screeningConfiguration', 'default'), {
        ...DEFAULT_SCREENING_CONFIG,
        updatedBy: firebaseUser.email || firebaseUser.uid,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      onToast('success', 'Baseline policy rules and screening configuration initialized.');
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to initialize baseline rules.');
    }
  };

  const toggleRuleField = async (rule: CompliancePolicyRule, field: 'enabled' | 'autoRestrict') => {
    if (!isSuperAdmin || !firebaseUser) return;
    try {
      await updateDoc(doc(db, 'policyRules', rule.id), {
        [field]: !rule[field],
        updatedBy: firebaseUser.email || firebaseUser.uid,
        updatedAt: serverTimestamp(),
      });
      onToast('success', `${rule.ruleCode} updated.`);
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update rule.');
    }
  };

  const toggleConfigField = async (field: keyof Omit<ScreeningConfiguration, 'id' | 'updatedBy' | 'updatedAt'>) => {
    if (!isSuperAdmin || !firebaseUser) return;
    const base = config || { ...DEFAULT_SCREENING_CONFIG };
    try {
      await setDoc(doc(db, 'screeningConfiguration', 'default'), {
        ...base,
        [field]: !base[field],
        updatedBy: firebaseUser.email || firebaseUser.uid,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      onToast('success', 'Screening configuration saved.');
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save configuration.');
    }
  };

  const createPolicyDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || !firebaseUser || !newPolicyTitle.trim() || !newPolicyBody.trim()) {
      onToast('error', 'Policy title and body are required.');
      return;
    }
    try {
      const id = makeId('mpol');
      const nowIso = new Date().toISOString();
      await setDoc(doc(db, 'managedPolicies', id), {
        id,
        policyId: `TP-${Date.now().toString().slice(-6)}`,
        title: newPolicyTitle.trim(),
        category: newPolicyCat,
        description: newPolicyDesc.trim() || newPolicyTitle.trim(),
        content: newPolicyBody.trim(),
        version: newPolicyVer.trim() || 'v1.0',
        effectiveDate: nowIso.slice(0, 10),
        status: 'draft',
        updatedBy: firebaseUser.email || firebaseUser.uid,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setNewPolicyTitle('');
      setNewPolicyDesc('');
      setNewPolicyBody('');
      onToast('success', 'Policy draft saved.');
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to create policy.');
    }
  };

  const setPolicyStatus = async (p: ManagedPolicyRecord, status: 'published' | 'archived') => {
    if (!isSuperAdmin || !firebaseUser) return;
    try {
      await updateDoc(doc(db, 'managedPolicies', p.id), {
        status,
        updatedBy: firebaseUser.email || firebaseUser.uid,
        updatedAtIso: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
      onToast('success', `Policy "${p.title}" ${status}.`);
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update policy status.');
    }
  };

  const handleExportCsv = () => {
    void exportComplianceCsv(
      `taskpay-compliance-cases-${Date.now()}.csv`,
      ['CaseRef', 'Type', 'Priority', 'Status', 'AccountStatus', 'Client', 'Rule', 'DetectedAt'],
      cases.map((c) => [
        c.caseReference,
        c.caseType,
        c.priority,
        c.status,
        c.currentAccountStatus,
        c.clientEmail,
        c.ruleId,
        c.detectedAtIso,
      ]),
    );
    onToast('success', 'CSV report downloaded.');
  };

  const handleExportPdf = () => {
    exportComplianceSummaryPdf({
      title: 'Policy & Compliance Summary Report',
      generatedBy: firebaseUser?.email || 'Administrator',
      metrics: [
        { label: 'Total Policy Checks', value: metrics.totalChecks },
        { label: 'Open Live Alerts', value: metrics.openAlerts },
        { label: 'Critical Alerts', value: metrics.criticalAlerts },
        { label: 'Open Investigation Cases', value: metrics.openCases },
        { label: 'Active Restrictions', value: metrics.activeRestrictions },
        { label: 'Pending Client Appeals', value: metrics.pendingAppeals },
        { label: 'Academic Integrity Flags', value: metrics.academicFlags },
        { label: 'Payment Monitoring Flags', value: metrics.paymentFlags },
        { label: 'Security Flags', value: metrics.securityFlags },
        { label: 'Failed / Incomplete Scans', value: metrics.failedScans },
      ],
    });
    onToast('success', 'PDF compliance report downloaded.');
  };

  const activeConfig = config || DEFAULT_SCREENING_CONFIG;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F8FAFC] flex items-center gap-2.5">
            <ShieldAlert className="w-6 h-6 text-[#00D98B]" />
            Policy & Compliance Centre
          </h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Live policy screening, contextual fraud detection, protective account restrictions, appeals, and immutable enforcement audit logs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value as 'ALL' | '7D' | '30D')}
            className="rounded-xl px-3 py-2 text-xs bg-[#08101E] border border-white/[0.1] text-[#F8FAFC]"
          >
            <option value="ALL">All Time</option>
            <option value="7D">Last 7 Days</option>
            <option value="30D">Last 30 Days</option>
          </select>
          <button
            type="button"
            onClick={() => void loadData()}
            className="glass-btn px-3 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Sub-navigation bar */}
      <div className="flex flex-wrap gap-1.5 border-b border-white/[0.08] pb-3">
        {([
          { id: 'overview', label: 'Overview', icon: ShieldCheck },
          { id: 'alerts', label: `Live Alerts (${metrics.openAlerts})`, icon: Bell },
          { id: 'cases', label: `Cases (${cases.length})`, icon: Gavel },
          { id: 'checks', label: `Policy Checks (${checks.length})`, icon: Search },
          { id: 'restrictions', label: `Restrictions (${metrics.activeRestrictions})`, icon: Lock },
          { id: 'appeals', label: `Appeals (${metrics.pendingAppeals})`, icon: Scale },
          { id: 'policies', label: 'Policy & Rules', icon: FileText },
          { id: 'audit', label: 'Audit Logs', icon: FileBarChart2 },
          { id: 'reports', label: 'Reports', icon: Download },
          { id: 'config', label: 'Configuration', icon: Settings },
          { id: 'notifications', label: 'Delivery Logs', icon: Mail },
        ] as const).map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl cursor-pointer transition-colors ${
                active
                  ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.04] border border-transparent'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* OVERVIEW */}
      {section === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              { label: 'Policy Checks Executed', value: metrics.totalChecks, tone: 'text-[#F8FAFC]' },
              { label: 'Open Live Alerts', value: metrics.openAlerts, tone: metrics.openAlerts > 0 ? 'text-amber-300' : 'text-[#00D98B]' },
              { label: 'Critical Alerts', value: metrics.criticalAlerts, tone: metrics.criticalAlerts > 0 ? 'text-rose-300' : 'text-[#00D98B]' },
              { label: 'Open Investigation Cases', value: metrics.openCases, tone: 'text-[#38BDF8]' },
              { label: 'Active Account Restrictions', value: metrics.activeRestrictions, tone: metrics.activeRestrictions > 0 ? 'text-rose-300' : 'text-[#00D98B]' },
              { label: 'Pending Client Appeals', value: metrics.pendingAppeals, tone: 'text-amber-300' },
              { label: 'Academic Integrity Flags', value: metrics.academicFlags, tone: 'text-[#C4B5FD]' },
              { label: 'Failed / Incomplete Scans', value: metrics.failedScans, tone: metrics.failedScans > 0 ? 'text-orange-300' : 'text-[#00D98B]' },
            ].map((k) => (
              <div key={k.label} className="glass-card rounded-2xl p-4">
                <p className="text-[11px] text-[#94A3B8] font-medium">{k.label}</p>
                <p className={`text-2xl font-bold mt-1 ${k.tone}`}>{k.value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="glass-card rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-[#F8FAFC]">Screening Engine & External Services</h2>
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between py-2 border-b border-white/[0.06]">
                  <span className="text-[#CBD5E1]">Deterministic Contextual Policy Rules</span>
                  <span className="text-[#00D98B] font-semibold">Active</span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-white/[0.06]">
                  <span className="text-[#CBD5E1]">Protective Auto-Restriction (High-Confidence Rules Only)</span>
                  <span className={activeConfig.autoRestrictEnabled ? 'text-[#00D98B] font-semibold' : 'text-amber-300 font-semibold'}>
                    {activeConfig.autoRestrictEnabled ? 'Enabled' : 'Paused'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-white/[0.06]">
                  <span className="text-[#CBD5E1]">Optional AI Contextual Review (GEMINI_API_KEY)</span>
                  <span className={serverStatus?.aiConfigured ? 'text-[#00D98B] font-semibold' : 'text-[#94A3B8]'}>
                    {serverStatus?.aiConfigured ? 'Configured' : 'Not configured (rules active)'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2">
                  <span className="text-[#CBD5E1]">Admin Email Alerts (RESEND_API_KEY)</span>
                  <span className={serverStatus?.emailConfigured ? 'text-[#00D98B] font-semibold' : 'text-amber-300'}>
                    {serverStatus?.emailConfigured ? 'Configured' : 'Unconfigured (logged in Delivery Logs)'}
                  </span>
                </div>
              </div>
            </div>

            <div className="glass-card rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#F8FAFC]">Recent High-Priority Alerts</h2>
                <button type="button" onClick={() => setSection('alerts')} className="text-xs text-[#00D98B] hover:underline cursor-pointer">
                  View all
                </button>
              </div>
              {alerts.length === 0 ? (
                <p className="text-xs text-[#94A3B8] py-6 text-center">No compliance alerts recorded in Firestore yet.</p>
              ) : (
                <div className="space-y-2">
                  {alerts.slice(0, 4).map((a) => (
                    <div key={a.id} className="rounded-xl bg-[#050A12]/60 border border-white/[0.06] p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#F8FAFC] truncate">{a.title}</p>
                        <p className="text-[11px] text-[#94A3B8] truncate">{a.clientName} · {a.caseReference || a.ruleId}</p>
                      </div>
                      <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full border shrink-0 ${PRIORITY_STYLE[a.priority]}`}>
                        {a.priority}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* LIVE ALERTS */}
      {section === 'alerts' && (
        <div className="space-y-3">
          {alerts.length === 0 ? (
            <div className="glass-card rounded-2xl p-10 text-center text-sm text-[#94A3B8]">
              No live compliance alerts.
            </div>
          ) : (
            alerts.map((a) => (
              <div key={a.id} className="glass-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${PRIORITY_STYLE[a.priority]}`}>
                      {a.priority}
                    </span>
                    <span className="text-sm font-bold text-[#F8FAFC]">{a.title}</span>
                    {a.caseReference && <span className="font-mono text-xs text-[#00D98B]">{a.caseReference}</span>}
                  </div>
                  <p className="text-xs text-[#CBD5E1]">{a.reason}</p>
                  <p className="text-[11px] text-[#94A3B8]">
                    {a.clientName} ({a.clientEmail}) · Category: {a.category} · Rule: {a.ruleId}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {a.status === 'open' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await acknowledgeAlert(a.id, firebaseUser?.email || 'admin');
                        onToast('success', 'Alert acknowledged.');
                        await loadData();
                      }}
                      className="glass-btn px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] rounded-xl cursor-pointer"
                    >
                      Acknowledge
                    </button>
                  )}
                  {a.caseId && (
                    <button
                      type="button"
                      onClick={() => {
                        const fc = cases.find((c) => c.id === a.caseId);
                        if (fc) void openCase(fc);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30 cursor-pointer"
                    >
                      Open Case
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* INVESTIGATION CASES */}
      {section === 'cases' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search case reference, client, email, or rule..."
                className="w-full rounded-xl pl-9 pr-3 py-2 text-xs bg-[#08101E] border border-white/[0.1] text-[#F8FAFC]"
              />
            </div>
            <select
              value={caseTypeFilter}
              onChange={(e) => setCaseTypeFilter(e.target.value)}
              className="rounded-xl px-3 py-2 text-xs bg-[#08101E] border border-white/[0.1] text-[#F8FAFC]"
            >
              <option value="ALL">All Case Types</option>
              <option value="fraud">Fraud</option>
              <option value="academic_integrity">Academic Integrity</option>
              <option value="payment">Payment Monitoring</option>
              <option value="security">Security Monitoring</option>
              <option value="video_integrity">Video Integrity</option>
            </select>
          </div>
          <div className="glass-card rounded-2xl overflow-hidden">
            {filteredCases.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#94A3B8]">
                No investigation cases match your filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-white/[0.03] text-[#94A3B8] border-b border-white/[0.06]">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Case Reference</th>
                      <th className="px-4 py-3 font-semibold">Client</th>
                      <th className="px-4 py-3 font-semibold">Type / Rule</th>
                      <th className="px-4 py-3 font-semibold">Priority</th>
                      <th className="px-4 py-3 font-semibold">Case Status</th>
                      <th className="px-4 py-3 font-semibold">Account Status</th>
                      <th className="px-4 py-3 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredCases.map((c) => (
                      <tr key={c.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3 font-mono text-[#00D98B]">{c.caseReference}</td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-[#F8FAFC]">{c.clientName}</p>
                          <p className="text-[11px] text-[#64748B]">{c.clientEmail}</p>
                        </td>
                        <td className="px-4 py-3 text-[#CBD5E1]">
                          <p className="uppercase text-[10px] font-bold text-[#38BDF8]">{c.caseType.replace(/_/g, ' ')}</p>
                          <p className="text-[11px] truncate max-w-[200px]">{c.ruleTitle}</p>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${PRIORITY_STYLE[c.priority]}`}>
                            {c.priority}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-[#CBD5E1] text-[10px] font-bold">{c.status}</td>
                        <td className="px-4 py-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${ACCOUNT_STATUS_STYLE[c.currentAccountStatus] || ''}`}>
                            {c.currentAccountStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void openCase(c)}
                            className="glass-btn px-2.5 py-1.5 text-[11px] font-semibold text-[#F8FAFC] rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            Investigate
                          </button>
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

      {/* POLICY CHECKS */}
      {section === 'checks' && (
        <div className="glass-card rounded-2xl overflow-hidden">
          {checks.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#94A3B8]">No policy check executions recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/[0.03] text-[#94A3B8] border-b border-white/[0.06]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Checked</th>
                    <th className="px-4 py-3 font-semibold">Source Event</th>
                    <th className="px-4 py-3 font-semibold">Client</th>
                    <th className="px-4 py-3 font-semibold">Outcome</th>
                    <th className="px-4 py-3 font-semibold">Explanation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {checks.map((chk) => (
                    <tr key={chk.id}>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#94A3B8]">{chk.checkedAtIso?.slice(0, 19).replace('T', ' ')}</td>
                      <td className="px-4 py-3 text-[#CBD5E1]">{chk.sourceEvent}</td>
                      <td className="px-4 py-3 text-[#F8FAFC]">{chk.clientName}</td>
                      <td className="px-4 py-3 font-bold text-[10px] uppercase">
                        <span className={chk.outcome === 'CLEAR' ? 'text-[#00D98B]' : chk.outcome === 'SCAN_FAILED' ? 'text-orange-300' : 'text-rose-300'}>
                          {chk.outcome}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[#94A3B8] max-w-[340px] truncate">{chk.explanation}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ACCOUNT RESTRICTIONS */}
      {section === 'restrictions' && (
        <div className="space-y-3">
          {restrictions.length === 0 ? (
            <div className="glass-card rounded-2xl p-10 text-center text-sm text-[#94A3B8]">No account restrictions have been applied.</div>
          ) : (
            restrictions.map((r) => (
              <div key={r.id} className="glass-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${ACCOUNT_STATUS_STYLE[r.status] || ''}`}>
                      {r.status}
                    </span>
                    <span className="font-mono text-xs text-[#00D98B]">{r.caseReference}</span>
                    <span className={`text-[10px] font-bold uppercase ${r.active ? 'text-rose-300' : 'text-[#64748B]'}`}>
                      {r.active ? 'ACTIVE' : 'LIFTED'}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-[#F8FAFC]">{r.clientName} ({r.clientEmail})</p>
                  <p className="text-xs text-[#CBD5E1]">{r.clientVisibleReason}</p>
                  <p className="text-[11px] text-[#94A3B8]">
                    Restricted functions: {r.restrictedFunctions.join(', ')} · Applied by: {r.appliedBy} ({r.appliedByType})
                  </p>
                </div>
                {r.active && (
                  <button
                    type="button"
                    onClick={() => {
                      const fc = cases.find((c) => c.id === r.caseId);
                      if (fc) void openCase(fc);
                    }}
                    className="glass-btn px-3.5 py-2 text-xs font-semibold text-[#00D98B] rounded-xl cursor-pointer shrink-0"
                  >
                    Manage Case
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* APPEALS */}
      {section === 'appeals' && (
        <div className="space-y-3">
          {appeals.length === 0 ? (
            <div className="glass-card rounded-2xl p-10 text-center text-sm text-[#94A3B8]">No client appeals submitted yet.</div>
          ) : (
            appeals.map((a) => (
              <div key={a.id} className="glass-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-[#38BDF8]">{a.appealRef}</span>
                    <span className="font-mono text-xs text-[#94A3B8]">Case: {a.caseReference}</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/[0.06] text-[#F8FAFC] border border-white/[0.1]">
                      {a.status}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-[#F8FAFC]">{a.clientName} ({a.clientEmail})</p>
                  <p className="text-xs text-[#CBD5E1]">{a.explanation}</p>
                </div>
                {!['ACCEPTED', 'REJECTED', 'CLOSED'].includes(a.status) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedAppeal(a);
                      setAppealRationale('');
                    }}
                    className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30 cursor-pointer shrink-0"
                  >
                    Review Appeal
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* POLICY & RULES MANAGEMENT */}
      {section === 'policies' && (
        <div className="space-y-6">
          <div className="glass-card rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-[#F8FAFC]">Automated Compliance Rules</h2>
                <p className="text-xs text-[#94A3B8]">Toggle rule activation or high-confidence protective auto-restriction (Super Admin only).</p>
              </div>
              {isSuperAdmin && rules.length === 0 && (
                <button
                  type="button"
                  onClick={() => void seedBaselineRules()}
                  className="px-3.5 py-2 text-xs font-bold rounded-xl bg-[#00D98B] text-[#050A12] cursor-pointer"
                >
                  Initialize Baseline Rules
                </button>
              )}
            </div>
            {(rules.length > 0 ? rules : DEFAULT_POLICY_RULES).map((r) => (
              <div key={r.id} className="rounded-xl bg-[#050A12]/60 border border-white/[0.06] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-[#00D98B]">{r.ruleCode}</span>
                    <span className="text-xs font-bold text-[#F8FAFC]">{r.title}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${PRIORITY_STYLE[r.priority]}`}>
                      {r.priority}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">{r.description}</p>
                </div>
                {isSuperAdmin && rules.length > 0 && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void toggleRuleField(r as CompliancePolicyRule, 'enabled')}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer ${
                        r.enabled ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30' : 'text-[#64748B] border-white/[0.1]'
                      }`}
                    >
                      {r.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleRuleField(r as CompliancePolicyRule, 'autoRestrict')}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer ${
                        r.autoRestrict ? 'bg-rose-500/15 text-rose-300 border-rose-500/30' : 'text-[#94A3B8] border-white/[0.1]'
                      }`}
                    >
                      Auto-Restrict: {r.autoRestrict ? 'ON' : 'OFF'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form onSubmit={createPolicyDraft} className="glass-card rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-[#F8FAFC]">Create Versioned Policy Draft</h2>
              <input
                type="text"
                value={newPolicyTitle}
                onChange={(e) => setNewPolicyTitle(e.target.value)}
                placeholder="Policy title"
                className="w-full rounded-xl px-3 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newPolicyCat}
                  onChange={(e) => setNewPolicyCat(e.target.value as PolicyRuleCategory)}
                  className="rounded-xl px-3 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={newPolicyVer}
                  onChange={(e) => setNewPolicyVer(e.target.value)}
                  placeholder="Version (e.g. v2.0)"
                  className="rounded-xl px-3 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
                />
              </div>
              <input
                type="text"
                value={newPolicyDesc}
                onChange={(e) => setNewPolicyDesc(e.target.value)}
                placeholder="Short summary"
                className="w-full rounded-xl px-3 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
              />
              <textarea
                value={newPolicyBody}
                onChange={(e) => setNewPolicyBody(e.target.value)}
                rows={4}
                placeholder="Full policy clause text..."
                className="w-full rounded-xl px-3 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
              />
              <button
                type="submit"
                disabled={!isSuperAdmin}
                className="w-full py-2.5 text-xs font-bold rounded-xl bg-[#00D98B] text-[#050A12] disabled:opacity-40 cursor-pointer"
              >
                Save Policy Draft
              </button>
            </form>

            <div className="glass-card rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-[#F8FAFC]">Versioned Policies ({policies.length})</h2>
              {policies.length === 0 ? (
                <p className="text-xs text-[#94A3B8] py-8 text-center">No custom managed policies created yet.</p>
              ) : (
                policies.map((p) => (
                  <div key={p.id} className="rounded-xl bg-[#050A12]/60 border border-white/[0.06] p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#F8FAFC]">{p.title} ({p.version})</span>
                      <span className="text-[10px] font-bold uppercase text-[#38BDF8]">{p.status}</span>
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">{p.category} · Effective {p.effectiveDate}</p>
                    {isSuperAdmin && (
                      <div className="flex gap-2">
                        {p.status !== 'published' && (
                          <button type="button" onClick={() => void setPolicyStatus(p, 'published')} className="text-[11px] font-semibold text-[#00D98B] cursor-pointer">
                            Publish
                          </button>
                        )}
                        {p.status !== 'archived' && (
                          <button type="button" onClick={() => void setPolicyStatus(p, 'archived')} className="text-[11px] font-semibold text-[#94A3B8] cursor-pointer">
                            Archive
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* AUDIT LOGS */}
      {section === 'audit' && (
        <div className="glass-card rounded-2xl overflow-hidden">
          {auditLogs.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#94A3B8]">No compliance audit entries yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/[0.03] text-[#94A3B8] border-b border-white/[0.06]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Timestamp</th>
                    <th className="px-4 py-3 font-semibold">Actor</th>
                    <th className="px-4 py-3 font-semibold">Action</th>
                    <th className="px-4 py-3 font-semibold">Case Ref</th>
                    <th className="px-4 py-3 font-semibold">Change</th>
                    <th className="px-4 py-3 font-semibold">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {auditLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#94A3B8]">{l.createdAtIso?.slice(0, 19).replace('T', ' ')}</td>
                      <td className="px-4 py-3 text-[#F8FAFC]">{l.actorEmail}</td>
                      <td className="px-4 py-3 font-mono text-[#00D98B]">{l.action}</td>
                      <td className="px-4 py-3 font-mono text-[#CBD5E1]">{l.caseReference || '-'}</td>
                      <td className="px-4 py-3 text-[#94A3B8]">{l.previousValue ? `${l.previousValue} → ` : ''}{l.newValue}</td>
                      <td className="px-4 py-3 text-[#CBD5E1] max-w-[260px] truncate">{l.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* REPORTS */}
      {section === 'reports' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="glass-card rounded-2xl p-6 space-y-3">
            <h2 className="text-sm font-bold text-[#F8FAFC]">Export Cases CSV</h2>
            <p className="text-xs text-[#94A3B8]">Download all live Firestore investigation cases including references, rule IDs, priorities, and account statuses.</p>
            <button type="button" onClick={handleExportCsv} className="px-4 py-2 text-xs font-bold rounded-xl bg-[#00D98B] text-[#050A12] cursor-pointer inline-flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5" />
              Download CSV ({cases.length} cases)
            </button>
          </div>
          <div className="glass-card rounded-2xl p-6 space-y-3">
            <h2 className="text-sm font-bold text-[#F8FAFC]">Export Compliance Summary PDF</h2>
            <p className="text-xs text-[#94A3B8]">Generate a structured executive summary PDF computed directly from current Firestore records.</p>
            <button type="button" onClick={handleExportPdf} className="px-4 py-2 text-xs font-bold rounded-xl bg-[#38BDF8]/20 text-[#38BDF8] border border-[#38BDF8]/30 cursor-pointer inline-flex items-center gap-1.5">
              <FileBarChart2 className="w-3.5 h-3.5" />
              Download PDF Summary
            </button>
          </div>
        </div>
      )}

      {/* CONFIGURATION */}
      {section === 'config' && (
        <div className="glass-card rounded-2xl p-6 space-y-3 max-w-2xl">
          <h2 className="text-sm font-bold text-[#F8FAFC]">Screening & Protection Controls</h2>
          <p className="text-xs text-[#94A3B8]">Changes apply immediately across compliance screening workflows (Super Admin only).</p>
          {([
            ['academicScreeningEnabled', 'Academic Integrity Contextual Screening'],
            ['fraudScreeningEnabled', 'Fraud & Impersonation Screening'],
            ['paymentMonitoringEnabled', 'Payment Integrity & Duplicate Reference Monitoring'],
            ['documentValidationEnabled', 'Upload MIME / Extension Validation'],
            ['autoRestrictEnabled', 'Automated Protective Restriction (Approved High-Confidence Rules Only)'],
            ['aiScreeningEnabled', 'Optional AI Contextual Assist (when GEMINI_API_KEY configured)'],
          ] as const).map(([key, label]) => (
            <div key={key} className="flex items-center justify-between py-2.5 border-b border-white/[0.06] last:border-0">
              <span className="text-xs text-[#CBD5E1]">{label}</span>
              <button
                type="button"
                disabled={!isSuperAdmin}
                onClick={() => void toggleConfigField(key)}
                className={`px-3 py-1 text-[11px] font-bold rounded-lg border cursor-pointer disabled:opacity-40 ${
                  activeConfig[key] ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30' : 'text-[#94A3B8] border-white/[0.1]'
                }`}
              >
                {activeConfig[key] ? 'ON' : 'OFF'}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* NOTIFICATION DELIVERY LOGS */}
      {section === 'notifications' && (
        <div className="glass-card rounded-2xl overflow-hidden">
          {deliveryLogs.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#94A3B8]">No notification delivery attempts logged yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/[0.03] text-[#94A3B8] border-b border-white/[0.06]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Timestamp</th>
                    <th className="px-4 py-3 font-semibold">Recipient</th>
                    <th className="px-4 py-3 font-semibold">Subject</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {deliveryLogs.map((d) => (
                    <tr key={d.id}>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#94A3B8]">{d.createdAtIso?.slice(0, 19).replace('T', ' ')}</td>
                      <td className="px-4 py-3 text-[#CBD5E1]">{d.recipient}</td>
                      <td className="px-4 py-3 text-[#F8FAFC] max-w-[240px] truncate">{d.subject}</td>
                      <td className="px-4 py-3 font-bold uppercase text-[10px]">
                        <span className={d.status === 'delivered' ? 'text-[#00D98B]' : 'text-amber-300'}>
                          {d.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[#94A3B8] max-w-[280px] truncate">{d.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* CASE INVESTIGATION MODAL */}
      {selectedCase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm">
          <div className="glass-card w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl p-6 space-y-5 border border-white/[0.12]">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-mono text-[#00D98B]">{selectedCase.caseReference}</p>
                <h2 className="text-lg font-bold text-[#F8FAFC]">{selectedCase.ruleTitle}</h2>
                <p className="text-xs text-[#94A3B8]">
                  {selectedCase.clientName} ({selectedCase.clientEmail}) · Account: {selectedCase.currentAccountStatus}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedCase(null)} className="p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl bg-[#050A12]/70 border border-white/[0.06] p-4 space-y-1 text-xs">
              <p className="font-bold text-[#38BDF8]">Screening Explanation ({selectedCase.ruleId} {selectedCase.ruleVersion})</p>
              <p className="text-[#CBD5E1]">{selectedCase.screeningExplanation}</p>
              <p className="text-[#64748B] pt-1">Evidence: {selectedCase.evidenceRefs.join(', ')}</p>
            </div>

            {/* Notes */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#94A3B8]">Investigation Notes & Messages</h3>
              <div className="max-h-40 overflow-y-auto space-y-2">
                {caseNotes.length === 0 ? (
                  <p className="text-xs text-[#64748B]">No notes recorded yet.</p>
                ) : (
                  caseNotes.map((n) => (
                    <div key={n.id} className="rounded-xl bg-[#050A12]/60 border border-white/[0.06] p-2.5 text-xs">
                      <span className={`text-[10px] font-bold uppercase mr-2 ${n.visibility === 'internal_confidential' ? 'text-rose-300' : 'text-[#00D98B]'}`}>
                        {n.visibility === 'internal_confidential' ? 'CONFIDENTIAL' : 'CLIENT VISIBLE'}
                      </span>
                      <span className="text-[#CBD5E1]">{n.body}</span>
                    </div>
                  ))
                )}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={noteVisibility}
                  onChange={(e) => setNoteVisibility(e.target.value as 'internal_confidential' | 'client_visible')}
                  className="rounded-xl px-2.5 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
                >
                  <option value="internal_confidential">Internal Confidential</option>
                  <option value="client_visible">Client-Visible Message</option>
                </select>
                <input
                  type="text"
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="Add investigation note..."
                  className="flex-1 rounded-xl px-3 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
                />
                <button
                  type="button"
                  disabled={acting || !noteBody.trim()}
                  onClick={() => void handleAddNote()}
                  className="glass-btn px-3 py-2 text-xs font-semibold text-[#F8FAFC] rounded-xl cursor-pointer"
                >
                  Add Note
                </button>
              </div>
            </div>

            {/* Enforcement Actions */}
            <div className="space-y-3 pt-3 border-t border-white/[0.08]">
              <label className="block text-xs font-semibold text-[#CBD5E1]">Decision Rationale (required for audit log)</label>
              <textarea
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                rows={2}
                placeholder="Document findings, policy clause, and next steps..."
                className="w-full rounded-xl px-3 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
              />
              {confirmCritical && (
                <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 p-3 flex items-center justify-between gap-3 text-xs text-rose-200">
                  <span>
                    <AlertTriangle className="w-4 h-4 inline mr-1" />
                    Confirm {confirmCritical.replace(/_/g, ' ')} for {selectedCase.clientEmail}? Click the button again to execute.
                  </span>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={acting} onClick={() => void handleCaseAction('CLEAR_ALERT', 'CLEARED', 'RESTORED')} className="px-3 py-2 text-xs font-semibold rounded-xl bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30 cursor-pointer">
                  Clear & Restore
                </button>
                <button type="button" disabled={acting} onClick={() => void handleCaseAction('ISSUE_WARNING', 'RESOLVED')} className="px-3 py-2 text-xs font-semibold rounded-xl bg-amber-500/15 text-amber-300 border border-amber-500/30 cursor-pointer">
                  Issue Warning
                </button>
                <button type="button" disabled={acting} onClick={() => void handleCaseAction('REQUEST_CORRECTION', 'AWAITING_CLIENT_RESPONSE', 'ACTION_REQUIRED')} className="px-3 py-2 text-xs font-semibold rounded-xl bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/30 cursor-pointer">
                  Request Info
                </button>
                <button type="button" disabled={acting} onClick={() => void handleCaseAction('RESTORE_ACCOUNT', 'RESOLVED', 'RESTORED')} className="glass-btn px-3 py-2 text-xs font-semibold text-[#F8FAFC] rounded-xl cursor-pointer">
                  Restore Account
                </button>
                {isSuperAdmin && (
                  <>
                    <button type="button" disabled={acting} onClick={() => void handleCaseAction('SUSPEND_ACCOUNT', 'RESOLVED', 'SUSPENDED')} className="px-3 py-2 text-xs font-semibold rounded-xl bg-orange-500/20 text-orange-300 border border-orange-500/35 cursor-pointer">
                      {confirmCritical === 'SUSPEND_ACCOUNT' ? 'Confirm Suspend' : 'Suspend Account'}
                    </button>
                    <button type="button" disabled={acting} onClick={() => void handleCaseAction('TERMINATE_ACCOUNT', 'CLOSED', 'TERMINATED')} className="px-3 py-2 text-xs font-semibold rounded-xl bg-rose-600/25 text-rose-300 border border-rose-500/40 cursor-pointer">
                      {confirmCritical === 'TERMINATE_ACCOUNT' ? 'Confirm Terminate' : 'Terminate Account'}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* APPEAL REVIEW MODAL */}
      {selectedAppeal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm">
          <div className="glass-card w-full max-w-lg rounded-2xl p-6 space-y-4 border border-white/[0.12]">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-mono text-[#38BDF8]">{selectedAppeal.appealRef}</p>
                <h2 className="text-base font-bold text-[#F8FAFC]">Review Client Appeal</h2>
              </div>
              <button type="button" onClick={() => setSelectedAppeal(null)} className="text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-[#CBD5E1] bg-[#050A12]/70 p-3 rounded-xl border border-white/[0.06]">{selectedAppeal.explanation}</p>
            <textarea
              value={appealRationale}
              onChange={(e) => setAppealRationale(e.target.value)}
              rows={3}
              placeholder="Write the documented appeal decision rationale (visible to client)..."
              className="w-full rounded-xl px-3 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
            />
            <div className="flex flex-wrap gap-2 justify-end">
              <button type="button" disabled={acting} onClick={() => void handleAppealDecision('ADDITIONAL_INFORMATION_REQUIRED')} className="glass-btn px-3 py-2 text-xs font-semibold text-[#38BDF8] rounded-xl cursor-pointer">
                Request Info
              </button>
              <button type="button" disabled={acting} onClick={() => void handleAppealDecision('REJECTED')} className="px-3 py-2 text-xs font-semibold rounded-xl bg-rose-500/15 text-rose-300 border border-rose-500/30 cursor-pointer">
                Reject Appeal
              </button>
              <button type="button" disabled={acting} onClick={() => void handleAppealDecision('ACCEPTED')} className="px-4 py-2 text-xs font-bold rounded-xl bg-[#00D98B] text-[#050A12] cursor-pointer">
                Accept & Restore
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
