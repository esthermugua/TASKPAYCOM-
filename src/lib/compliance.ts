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
  writeBatch,
} from 'firebase/firestore';
import { jsPDF } from 'jspdf';
import { auth, db } from './firebase';
import { makeId } from './format';
import type {
  AccountProtectionStatus,
  AppealDecision,
  AppealStatus,
  ClientComplianceNotification,
  ClientRestrictionRecord,
  ComplianceAlert,
  ComplianceAppeal,
  ComplianceAuditLog,
  ComplianceDecision,
  ComplianceNote,
  CompliancePolicyRule,
  CompliancePriority,
  FraudCase,
  FraudCaseStatus,
  ManagedPolicyRecord,
  NotificationDeliveryLog,
  PolicyCheckRecord,
  ScreeningConfiguration,
  ScreeningOutcome,
} from '../types/compliance';

export const DEFAULT_SCREENING_CONFIG: Omit<ScreeningConfiguration, 'updatedAt'> = {
  id: 'default',
  academicScreeningEnabled: true,
  fraudScreeningEnabled: true,
  paymentMonitoringEnabled: true,
  documentValidationEnabled: true,
  messageMonitoringDisclosed: true,
  autoRestrictEnabled: true,
  aiScreeningEnabled: true,
  updatedBy: 'system_baseline',
};

export const PRIORITY_STYLE: Record<CompliancePriority, string> = {
  CRITICAL: 'text-rose-300 bg-rose-500/15 border-rose-500/35',
  HIGH: 'text-orange-300 bg-orange-500/15 border-orange-500/35',
  MEDIUM: 'text-amber-300 bg-amber-500/12 border-amber-500/30',
  LOW: 'text-[#38BDF8] bg-[#38BDF8]/12 border-[#38BDF8]/25',
};

export const ACCOUNT_STATUS_STYLE: Record<AccountProtectionStatus, string> = {
  ACTIVE: 'text-[#00D98B] bg-[#00D98B]/12 border-[#00D98B]/30',
  UNDER_REVIEW: 'text-[#38BDF8] bg-[#38BDF8]/12 border-[#38BDF8]/30',
  TEMPORARILY_RESTRICTED: 'text-rose-300 bg-rose-500/15 border-rose-500/35',
  ACTION_REQUIRED: 'text-amber-300 bg-amber-500/15 border-amber-500/35',
  RESTORED: 'text-[#00D98B] bg-[#00D98B]/15 border-[#00D98B]/35',
  SUSPENDED: 'text-orange-300 bg-orange-500/15 border-orange-500/35',
  TERMINATED: 'text-rose-400 bg-rose-950/60 border-rose-500/40',
};

export const DEFAULT_POLICY_RULES: Omit<CompliancePolicyRule, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'tp_fraud_001',
    ruleCode: 'TP-FRAUD-001',
    version: 'v1.0',
    title: 'Payment Reference Manipulation / Forged Confirmation',
    category: 'Payments and Refund Policy',
    description: 'Detects strong indicators of altered payment proofs or manipulated references.',
    priority: 'CRITICAL',
    enabled: true,
    autoRestrict: true,
    confidenceThreshold: 'high',
    restrictedFunctions: ['create_service_request', 'edit_service_request', 'initiate_payment', 'request_withdrawal'],
    updatedBy: 'system_baseline',
  },
  {
    id: 'tp_pay_dup_001',
    ruleCode: 'TP-PAY-DUP-001',
    version: 'v1.0',
    title: 'Duplicate Payment Reference Manipulation',
    category: 'Payments and Refund Policy',
    description: 'Triggers protective restriction when a previously settled payment reference is replayed.',
    priority: 'CRITICAL',
    enabled: true,
    autoRestrict: true,
    confidenceThreshold: 'high',
    restrictedFunctions: ['initiate_payment', 'request_withdrawal', 'create_service_request'],
    updatedBy: 'system_baseline',
  },
  {
    id: 'tp_sec_001',
    ruleCode: 'TP-SEC-001',
    version: 'v1.0',
    title: 'Credential Theft / Phishing / Account Impersonation',
    category: 'Account Security Policy',
    description: 'Detects high-confidence impersonation of TASKPAY.COM staff or credential theft.',
    priority: 'CRITICAL',
    enabled: true,
    autoRestrict: true,
    confidenceThreshold: 'high',
    restrictedFunctions: ['create_service_request', 'edit_service_request', 'marketplace_access', 'initiate_payment'],
    updatedBy: 'system_baseline',
  },
  {
    id: 'tp_acad_001',
    ruleCode: 'TP-ACAD-001',
    version: 'v1.0',
    title: 'Examination Impersonation / Proxy Exam',
    category: 'Academic Integrity Policy',
    description: 'Flags requests asking someone to take or impersonate a client in an exam for human review.',
    priority: 'CRITICAL',
    enabled: true,
    autoRestrict: false,
    confidenceThreshold: 'high',
    restrictedFunctions: ['create_service_request'],
    updatedBy: 'system_baseline',
  },
  {
    id: 'tp_acad_002',
    ruleCode: 'TP-ACAD-002',
    version: 'v1.0',
    title: 'Submit-As-Own Ghostwriting / Academic Deception',
    category: 'Academic Integrity Policy',
    description: 'Contextual flag for plagiarism evasion or submitting externally completed graded work.',
    priority: 'HIGH',
    enabled: true,
    autoRestrict: false,
    confidenceThreshold: 'medium',
    restrictedFunctions: ['create_service_request'],
    updatedBy: 'system_baseline',
  },
];

async function getBearer(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required.');
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export interface ScreeningApiResult {
  ok: boolean;
  idempotencyKey?: string;
  caseReference: string | null;
  outcome: ScreeningOutcome;
  priority: CompliancePriority;
  autoRestrictTriggered: boolean;
  restrictedFunctions: string[];
  matchedRules: {
    ruleId: string;
    ruleVersion: string;
    category: string;
    title: string;
    priority: CompliancePriority;
    confidence: 'high' | 'medium';
    autoRestrictEligible: boolean;
    restrictedFunctions: string[];
    explanation: string;
  }[];
  aiScreeningStatus: 'completed' | 'unavailable' | 'failed';
  deterministicPassed: boolean;
  explanation: string;
  checkedAtIso: string;
  error?: string;
}

export async function runServerComplianceScreening(params: {
  sourceEvent: string;
  text: string;
  targetType: string;
  targetId: string;
  clientUid: string;
  clientName: string;
  clientEmail: string;
  paymentSignals?: {
    duplicateReference?: boolean;
    amountMismatch?: boolean;
    invalidProviderResponse?: boolean;
    repeatedFailedAttempts?: number;
    browserCallbackWithoutServerVerify?: boolean;
  };
}): Promise<ScreeningApiResult> {
  try {
    const headers = await getBearer();
    const resp = await fetch('/api/compliance/screen', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sourceEvent: params.sourceEvent,
        text: params.text,
        targetType: params.targetType,
        targetId: params.targetId,
        paymentSignals: params.paymentSignals,
      }),
    });
    const data = (await resp.json()) as ScreeningApiResult;

    // Persist check record (NEVER falsely marks failed scan as CLEAR)
    const checkId = `chk_${data.idempotencyKey || makeId('sc')}`.slice(0, 128);
    await setDoc(doc(db, 'policyChecks', checkId), {
      id: checkId,
      idempotencyKey: data.idempotencyKey || checkId,
      sourceEvent: params.sourceEvent,
      targetType: params.targetType,
      targetId: params.targetId,
      clientUid: params.clientUid,
      clientName: params.clientName.slice(0, 120),
      clientEmail: params.clientEmail.slice(0, 160),
      outcome: data.outcome || 'SCAN_FAILED',
      priority: data.priority || 'MEDIUM',
      matchedRuleIds: (data.matchedRules || []).map((r) => r.ruleId),
      matchedRuleTitles: (data.matchedRules || []).map((r) => r.title),
      explanation: (data.explanation || 'Screening executed.').slice(0, 600),
      aiScreeningStatus: data.aiScreeningStatus || 'failed',
      deterministicPassed: Boolean(data.deterministicPassed),
      scanError: data.error || '',
      checkedAtIso: data.checkedAtIso || new Date().toISOString(),
      createdAt: serverTimestamp(),
    }).catch(() => undefined);

    // If rule matched, create idempotent alert, case, optional protective restriction & audit record
    if (data.matchedRules?.length) {
      const top = data.matchedRules[0];
      const caseId = `fc_${data.idempotencyKey || makeId('case')}`.slice(0, 128);
      const alertId = `al_${data.idempotencyKey || makeId('alert')}`.slice(0, 128);
      const caseRef = data.caseReference || `TASKPAY-FRAUD-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-6)}`;
      const nowIso = new Date().toISOString();

      const batch = writeBatch(db);
      batch.set(doc(db, 'complianceAlerts', alertId), {
        id: alertId,
        idempotencyKey: data.idempotencyKey || alertId,
        caseId,
        caseReference: caseRef,
        clientUid: params.clientUid,
        clientName: params.clientName.slice(0, 120),
        clientEmail: params.clientEmail.slice(0, 160),
        priority: data.priority,
        category: top.category,
        title: top.title,
        reason: top.explanation.slice(0, 400),
        ruleId: top.ruleId,
        ruleVersion: top.ruleVersion,
        evidenceRef: `${params.targetType}/${params.targetId}`,
        sourceModule: params.sourceEvent,
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'fraudCases', caseId), {
        id: caseId,
        caseReference: caseRef,
        idempotencyKey: data.idempotencyKey || caseId,
        caseType:
          top.category === 'Academic Integrity Policy'
            ? 'academic_integrity'
            : top.category === 'Payments and Refund Policy'
              ? 'payment'
              : top.category === 'Account Security Policy'
                ? 'security'
                : 'fraud',
        clientUid: params.clientUid,
        clientName: params.clientName.slice(0, 120),
        clientEmail: params.clientEmail.slice(0, 160),
        priority: data.priority,
        status: data.autoRestrictTriggered ? 'RESTRICTION_APPLIED' : 'AUTOMATICALLY_FLAGGED',
        triggeringEvent: params.sourceEvent,
        ruleId: top.ruleId,
        ruleVersion: top.ruleVersion,
        ruleTitle: top.title,
        screeningExplanation: data.explanation.slice(0, 600),
        evidenceRefs: [`${params.targetType}/${params.targetId}`],
        autoRestrictionApplied: data.autoRestrictTriggered,
        restrictedFunctions: data.restrictedFunctions || [],
        previousAccountStatus: 'ACTIVE',
        currentAccountStatus: data.autoRestrictTriggered ? 'TEMPORARILY_RESTRICTED' : 'UNDER_REVIEW',
        clientVisibleSummary: data.autoRestrictTriggered
          ? 'Your account has been temporarily restricted for protective review while our Compliance team investigates a flagged activity.'
          : 'A submitted activity has been flagged for standard policy review.',
        detectedAtIso: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (data.autoRestrictTriggered) {
        const restId = `rst_${caseId}`.slice(0, 128);
        batch.set(doc(db, 'clientRestrictions', restId), {
          id: restId,
          clientUid: params.clientUid,
          clientName: params.clientName.slice(0, 120),
          clientEmail: params.clientEmail.slice(0, 160),
          status: 'TEMPORARILY_RESTRICTED',
          caseId,
          caseReference: caseRef,
          ruleId: top.ruleId,
          restrictedFunctions: data.restrictedFunctions,
          clientVisibleReason:
            'A protective temporary restriction has been applied while our compliance team verifies recent activity linked to your account.',
          requiresClientAction: false,
          appliedBy: top.ruleId,
          appliedByType: 'automated_rule',
          active: true,
          appliedAtIso: nowIso,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const notifId = makeId('cn');
        batch.set(doc(db, 'clientNotifications', notifId), {
          id: notifId,
          userId: params.clientUid,
          type: 'account_restricted',
          title: 'Temporary Protective Restriction Applied',
          message: `Your account is temporarily restricted pending compliance review under reference ${caseRef}. You can view status details, contact support, or submit an appeal.`,
          caseReference: caseRef,
          policyRuleRef: top.ruleId,
          read: false,
          createdAtIso: nowIso,
          createdAt: serverTimestamp(),
        });
      }

      const auditId = makeId('cal');
      batch.set(doc(db, 'complianceAuditLogs', auditId), {
        id: auditId,
        actorUid: 'system',
        actorEmail: 'screening-engine@taskpay.com',
        actorType: 'automated_rule',
        action: data.autoRestrictTriggered ? 'AUTO_RESTRICTION_APPLIED' : 'COMPLIANCE_ALERT_CREATED',
        targetType: 'fraudCases',
        targetId: caseId,
        caseReference: caseRef,
        previousValue: 'ACTIVE',
        newValue: data.autoRestrictTriggered ? 'TEMPORARILY_RESTRICTED' : 'UNDER_REVIEW',
        reason: top.explanation.slice(0, 300),
        createdAtIso: nowIso,
        createdAt: serverTimestamp(),
      });

      await batch.commit().catch(() => undefined);

      // Dispatch email notification honestly (records failure/unconfigured if email not set up)
      void notifyAdminsHonest({
        eventType: data.autoRestrictTriggered ? 'AUTO_RESTRICTION' : 'COMPLIANCE_ALERT',
        subject: `[${data.priority}] ${caseRef}: ${top.title}`,
        body: `Case ${caseRef} opened for ${params.clientName} (${params.clientEmail}).\nRule: ${top.ruleId}\nSummary: ${top.explanation}`,
        caseReference: caseRef,
      });
    }

    return data;
  } catch (err) {
    return {
      ok: false,
      caseReference: null,
      outcome: 'SCAN_FAILED',
      priority: 'MEDIUM',
      autoRestrictTriggered: false,
      restrictedFunctions: [],
      matchedRules: [],
      aiScreeningStatus: 'failed',
      deterministicPassed: false,
      explanation: 'Screening service unavailable — content was NOT falsely marked CLEAR.',
      checkedAtIso: new Date().toISOString(),
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

export async function notifyAdminsHonest(params: {
  eventType: string;
  subject: string;
  body: string;
  caseReference?: string;
  recipient?: string;
}): Promise<void> {
  try {
    const headers = await getBearer();
    const resp = await fetch('/api/compliance/notify-admin', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const res = (await resp.json()) as {
      status?: 'delivered' | 'failed' | 'unconfigured';
      detail?: string;
      recipient?: string;
    };
    const id = makeId('ndl');
    await setDoc(doc(db, 'notificationDeliveryLogs', id), {
      id,
      channel: 'email',
      eventType: params.eventType,
      recipient: res.recipient || params.recipient || 'tderiv35@gmail.com',
      caseReference: params.caseReference || '',
      subject: params.subject.slice(0, 160),
      status: res.status || 'failed',
      detail: (res.detail || 'No delivery confirmation').slice(0, 300),
      createdAtIso: new Date().toISOString(),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Email failures never delete the underlying alert
  }
}

export async function loadClientActiveRestriction(
  userId: string,
): Promise<ClientRestrictionRecord | null> {
  if (!userId) return null;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'clientRestrictions'),
        where('clientUid', '==', userId),
        where('active', '==', true),
        limit(10),
      ),
    );
    if (snap.empty) return null;
    const rows = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ClientRestrictionRecord, 'id'>) }))
      .sort((a, b) => (b.appliedAtIso || '').localeCompare(a.appliedAtIso || ''));
    return rows[0] || null;
  } catch {
    return null;
  }
}

export async function loadClientComplianceData(userId: string): Promise<{
  notifications: ClientComplianceNotification[];
  appeals: ComplianceAppeal[];
  decisions: AppealDecision[];
  activeRestriction: ClientRestrictionRecord | null;
}> {
  const [nSnap, aSnap, dSnap, activeRestriction] = await Promise.all([
    getDocs(query(collection(db, 'clientNotifications'), where('userId', '==', userId), limit(50))).catch(() => null),
    getDocs(query(collection(db, 'appeals'), where('userId', '==', userId), limit(50))).catch(() => null),
    getDocs(query(collection(db, 'appealDecisions'), where('userId', '==', userId), limit(50))).catch(() => null),
    loadClientActiveRestriction(userId),
  ]);
  return {
    notifications: nSnap
      ? nSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ClientComplianceNotification, 'id'>) }))
          .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''))
      : [],
    appeals: aSnap
      ? aSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ComplianceAppeal, 'id'>) }))
          .sort((a, b) => (b.submittedAtIso || '').localeCompare(a.submittedAtIso || ''))
      : [],
    decisions: dSnap
      ? dSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AppealDecision, 'id'>) }))
      : [],
    activeRestriction,
  };
}

export async function submitClientAppeal(params: {
  userId: string;
  clientName: string;
  clientEmail: string;
  caseId: string;
  caseReference: string;
  policyRuleRef: string;
  explanation: string;
}): Promise<string> {
  const id = makeId('apl');
  const appealRef = `TASKPAY-APP-${new Date().getUTCFullYear()}-${Math.floor(100000 + Math.random() * 899999)}`;
  const nowIso = new Date().toISOString();

  await setDoc(doc(db, 'appeals', id), {
    id,
    appealRef,
    caseId: params.caseId,
    caseReference: params.caseReference,
    userId: params.userId,
    clientName: params.clientName.slice(0, 120),
    clientEmail: params.clientEmail.slice(0, 160),
    policyRuleRef: params.policyRuleRef,
    explanation: params.explanation.trim().slice(0, 2000),
    supportingAttachments: [],
    status: 'SUBMITTED',
    submittedAtIso: nowIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(db, 'complianceAuditLogs', makeId('cal')), {
    id: makeId('cal'),
    actorUid: params.userId,
    actorEmail: params.clientEmail,
    actorType: 'system',
    action: 'CLIENT_APPEAL_SUBMITTED',
    targetType: 'appeals',
    targetId: id,
    caseReference: params.caseReference,
    previousValue: '',
    newValue: 'SUBMITTED',
    reason: `Client submitted appeal ${appealRef}.`,
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  }).catch(() => undefined);

  return appealRef;
}

export async function loadAllComplianceCentreData(): Promise<{
  checks: PolicyCheckRecord[];
  alerts: ComplianceAlert[];
  cases: FraudCase[];
  restrictions: ClientRestrictionRecord[];
  appeals: ComplianceAppeal[];
  rules: CompliancePolicyRule[];
  policies: ManagedPolicyRecord[];
  auditLogs: ComplianceAuditLog[];
  deliveryLogs: NotificationDeliveryLog[];
  config: ScreeningConfiguration | null;
}> {
  const [chk, al, fc, rst, apl, rul, pol, aud, del, cfg] = await Promise.all([
    getDocs(query(collection(db, 'policyChecks'), limit(150))).catch(() => null),
    getDocs(query(collection(db, 'complianceAlerts'), limit(150))).catch(() => null),
    getDocs(query(collection(db, 'fraudCases'), limit(150))).catch(() => null),
    getDocs(query(collection(db, 'clientRestrictions'), limit(150))).catch(() => null),
    getDocs(query(collection(db, 'appeals'), limit(150))).catch(() => null),
    getDocs(query(collection(db, 'policyRules'), limit(100))).catch(() => null),
    getDocs(query(collection(db, 'managedPolicies'), limit(100))).catch(() => null),
    getDocs(query(collection(db, 'complianceAuditLogs'), limit(200))).catch(() => null),
    getDocs(query(collection(db, 'notificationDeliveryLogs'), limit(150))).catch(() => null),
    getDocs(query(collection(db, 'screeningConfiguration'), limit(5))).catch(() => null),
  ]);

  const sortLatest = <T extends { createdAt?: { toMillis?: () => number } | null }>(arr: T[]) =>
    arr.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

  return {
    checks: sortLatest(chk ? chk.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PolicyCheckRecord, 'id'>) })) : []),
    alerts: sortLatest(al ? al.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ComplianceAlert, 'id'>) })) : []),
    cases: sortLatest(fc ? fc.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FraudCase, 'id'>) })) : []),
    restrictions: sortLatest(rst ? rst.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClientRestrictionRecord, 'id'>) })) : []),
    appeals: sortLatest(apl ? apl.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ComplianceAppeal, 'id'>) })) : []),
    rules: rul ? rul.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CompliancePolicyRule, 'id'>) })) : [],
    policies: pol ? pol.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ManagedPolicyRecord, 'id'>) })) : [],
    auditLogs: sortLatest(aud ? aud.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ComplianceAuditLog, 'id'>) })) : []),
    deliveryLogs: sortLatest(del ? del.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationDeliveryLog, 'id'>) })) : []),
    config: cfg && !cfg.empty ? ({ id: cfg.docs[0].id, ...(cfg.docs[0].data() as Omit<ScreeningConfiguration, 'id'>) }) : null,
  };
}

export async function applyAdminCaseActionAtomic(params: {
  actor: { uid: string; email: string; isSuperAdmin: boolean };
  fraudCase: FraudCase;
  action: ComplianceDecision['action'];
  reason: string;
  nextCaseStatus: FraudCaseStatus;
  nextAccountStatus?: AccountProtectionStatus;
}): Promise<void> {
  if ((params.action === 'SUSPEND_ACCOUNT' || params.action === 'TERMINATE_ACCOUNT') && !params.actor.isSuperAdmin) {
    throw new Error('Only a Super Administrator can approve account suspension or termination.');
  }
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);

  batch.update(doc(db, 'fraudCases', params.fraudCase.id), {
    status: params.nextCaseStatus,
    ...(params.nextAccountStatus ? { currentAccountStatus: params.nextAccountStatus } : {}),
    resolutionSummary: params.reason.trim().slice(0, 500),
    resolvedBy: params.actor.email,
    resolvedAtIso: nowIso,
    updatedAt: serverTimestamp(),
  });

  const decId = makeId('cd');
  batch.set(doc(db, 'complianceDecisions', decId), {
    id: decId,
    caseId: params.fraudCase.id,
    caseReference: params.fraudCase.caseReference,
    clientUid: params.fraudCase.clientUid,
    action: params.action,
    previousStatus: params.fraudCase.status,
    newStatus: params.nextCaseStatus,
    reason: params.reason.trim().slice(0, 500),
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  });

  // Lift restriction cleanly when restoring account
  if (params.action === 'RESTORE_ACCOUNT' || params.action === 'CLEAR_ALERT') {
    const restSnap = await getDocs(
      query(
        collection(db, 'clientRestrictions'),
        where('caseId', '==', params.fraudCase.id),
        limit(5),
      ),
    );
    restSnap.docs.forEach((d) => {
      batch.update(d.ref, {
        active: false,
        status: 'RESTORED',
        liftedBy: params.actor.email,
        liftedReason: params.reason.trim().slice(0, 400),
        liftedAtIso: nowIso,
        updatedAt: serverTimestamp(),
      });
    });

    const nId = makeId('cn');
    batch.set(doc(db, 'clientNotifications', nId), {
      id: nId,
      userId: params.fraudCase.clientUid,
      type: 'restriction_lifted',
      title: 'Account Access Restored',
      message: `Compliance review ${params.fraudCase.caseReference} has been cleared. Your account access has been restored and all historical records remain intact.`,
      caseReference: params.fraudCase.caseReference,
      policyRuleRef: params.fraudCase.ruleId,
      read: false,
      createdAtIso: nowIso,
      createdAt: serverTimestamp(),
    });
  } else if (params.action === 'ISSUE_WARNING') {
    const nId = makeId('cn');
    batch.set(doc(db, 'clientNotifications', nId), {
      id: nId,
      userId: params.fraudCase.clientUid,
      type: 'warning_issued',
      title: 'Formal Policy Warning Issued',
      message: `Reference ${params.fraudCase.caseReference}: ${params.reason.trim().slice(0, 300)}`,
      caseReference: params.fraudCase.caseReference,
      policyRuleRef: params.fraudCase.ruleId,
      read: false,
      createdAtIso: nowIso,
      createdAt: serverTimestamp(),
    });
  } else if (params.action === 'REQUEST_CORRECTION') {
    const nId = makeId('cn');
    batch.set(doc(db, 'clientNotifications', nId), {
      id: nId,
      userId: params.fraudCase.clientUid,
      type: 'info_requested',
      title: 'Additional Information Requested',
      message: `Reference ${params.fraudCase.caseReference}: ${params.reason.trim().slice(0, 300)}`,
      caseReference: params.fraudCase.caseReference,
      policyRuleRef: params.fraudCase.ruleId,
      read: false,
      createdAtIso: nowIso,
      createdAt: serverTimestamp(),
    });
  } else if (params.action === 'SUSPEND_ACCOUNT' || params.action === 'TERMINATE_ACCOUNT') {
    const restId = `rst_enf_${params.fraudCase.id}`.slice(0, 128);
    batch.set(doc(db, 'clientRestrictions', restId), {
      id: restId,
      clientUid: params.fraudCase.clientUid,
      clientName: params.fraudCase.clientName,
      clientEmail: params.fraudCase.clientEmail,
      status: params.action === 'TERMINATE_ACCOUNT' ? 'TERMINATED' : 'SUSPENDED',
      caseId: params.fraudCase.id,
      caseReference: params.fraudCase.caseReference,
      ruleId: params.fraudCase.ruleId,
      restrictedFunctions: ['create_service_request', 'edit_service_request', 'marketplace_access', 'initiate_payment', 'request_withdrawal'],
      clientVisibleReason: params.reason.trim().slice(0, 400),
      requiresClientAction: false,
      appliedBy: params.actor.email,
      appliedByType: 'admin',
      active: true,
      appliedAtIso: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const audId = makeId('cal');
  batch.set(doc(db, 'complianceAuditLogs', audId), {
    id: audId,
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    actorType: params.actor.isSuperAdmin ? 'super_admin' : 'admin',
    action: params.action,
    targetType: 'fraudCases',
    targetId: params.fraudCase.id,
    caseReference: params.fraudCase.caseReference,
    previousValue: params.fraudCase.status,
    newValue: params.nextCaseStatus,
    reason: params.reason.trim().slice(0, 400),
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  });

  await batch.commit();
}

export async function addCaseNote(params: {
  caseId: string;
  authorUid: string;
  authorEmail: string;
  visibility: ComplianceNote['visibility'];
  body: string;
}): Promise<void> {
  const id = makeId('cnote');
  await setDoc(doc(db, 'complianceNotes', id), {
    id,
    caseId: params.caseId,
    authorUid: params.authorUid,
    authorEmail: params.authorEmail,
    visibility: params.visibility,
    body: params.body.trim().slice(0, 1500),
    createdAtIso: new Date().toISOString(),
    createdAt: serverTimestamp(),
  });
}

export async function decideClientAppealAtomic(params: {
  actor: { uid: string; email: string; isSuperAdmin: boolean };
  appeal: ComplianceAppeal;
  decision: AppealDecision['decision'];
  rationale: string;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  const decId = makeId('ad');

  batch.update(doc(db, 'appeals', params.appeal.id), {
    status: params.decision as AppealStatus,
    decisionSummary: params.rationale.trim().slice(0, 500),
    decidedBy: params.actor.email,
    decidedAtIso: nowIso,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'appealDecisions', decId), {
    id: decId,
    appealId: params.appeal.id,
    appealRef: params.appeal.appealRef,
    caseId: params.appeal.caseId,
    caseReference: params.appeal.caseReference,
    userId: params.appeal.userId,
    decision: params.decision,
    rationale: params.rationale.trim().slice(0, 600),
    decidedBy: params.actor.email,
    decidedAtIso: nowIso,
    createdAt: serverTimestamp(),
  });

  const nId = makeId('cn');
  batch.set(doc(db, 'clientNotifications', nId), {
    id: nId,
    userId: params.appeal.userId,
    type: 'appeal_decision',
    title: `Appeal Decision: ${params.appeal.appealRef}`,
    message: `Your appeal has been updated to ${params.decision.replace(/_/g, ' ')}. ${params.rationale.trim().slice(0, 260)}`,
    caseReference: params.appeal.caseReference,
    policyRuleRef: params.appeal.policyRuleRef,
    read: false,
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  });

  if (params.decision === 'ACCEPTED') {
    const restSnap = await getDocs(
      query(
        collection(db, 'clientRestrictions'),
        where('caseId', '==', params.appeal.caseId),
        limit(5),
      ),
    );
    restSnap.docs.forEach((d) => {
      batch.update(d.ref, {
        active: false,
        status: 'RESTORED',
        liftedBy: params.actor.email,
        liftedReason: `Appeal ${params.appeal.appealRef} accepted`,
        liftedAtIso: nowIso,
        updatedAt: serverTimestamp(),
      });
    });
  }

  const audId = makeId('cal');
  batch.set(doc(db, 'complianceAuditLogs', audId), {
    id: audId,
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    actorType: params.actor.isSuperAdmin ? 'super_admin' : 'admin',
    action: `APPEAL_${params.decision}`,
    targetType: 'appeals',
    targetId: params.appeal.id,
    caseReference: params.appeal.caseReference,
    previousValue: params.appeal.status,
    newValue: params.decision,
    reason: params.rationale.trim().slice(0, 400),
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  });

  await batch.commit();
}

export async function exportComplianceCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const csv = [headers, ...rows]
    .map((cols) => cols.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportComplianceSummaryPdf(summary: {
  title: string;
  generatedBy: string;
  metrics: { label: string; value: string | number }[];
}) {
  const pdf = new jsPDF();
  pdf.setFontSize(16);
  pdf.text(`TASKPAY.COM — ${summary.title}`, 14, 18);
  pdf.setFontSize(10);
  pdf.text(`Generated: ${new Date().toISOString()} | By: ${summary.generatedBy}`, 14, 26);
  let y = 38;
  for (const m of summary.metrics) {
    pdf.text(`${m.label}: ${m.value}`, 14, y);
    y += 8;
    if (y > 275) {
      pdf.addPage();
      y = 20;
    }
  }
  pdf.save(`taskpay-compliance-report-${Date.now()}.pdf`);
}

export async function acknowledgeAlert(alertId: string, actorEmail: string): Promise<void> {
  await updateDoc(doc(db, 'complianceAlerts', alertId), {
    status: 'acknowledged',
    acknowledgedBy: actorEmail,
    acknowledgedAtIso: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  });
}
