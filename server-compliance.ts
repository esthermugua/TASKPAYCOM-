import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';

import { getFirebaseProjectId, getSuperAdminEmails } from './server-firebase-config';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let certCache: { certs: Record<string, string>; expiresAt: number } | null = null;

async function fetchCerts(): Promise<Record<string, string>> {
  if (certCache && certCache.expiresAt > Date.now()) return certCache.certs;
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) throw new Error('Unable to load auth verification certificates.');
  const certs = (await resp.json()) as Record<string, string>;
  certCache = { certs, expiresAt: Date.now() + 3600_000 };
  return certs;
}

function decodeB64Url(str: string): Buffer {
  const norm = str.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(norm + '='.repeat((4 - (norm.length % 4)) % 4), 'base64');
}

async function verifyToken(req: Request): Promise<{ uid: string; email: string; isSuperAdmin: boolean } | null> {
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ')) return null;
  const parts = auth.slice(7).trim().split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(decodeB64Url(parts[0]).toString('utf8')) as { alg?: string; kid?: string };
    const payload = JSON.parse(decodeB64Url(parts[1]).toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      user_id?: string;
      email?: string;
      exp?: number;
    };
    const projectId = getFirebaseProjectId();
    if (!projectId) return null;
    if (header.alg !== 'RS256' || !header.kid) return null;
    if (!payload.exp || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    const certs = await fetchCerts();
    const cert = certs[header.kid];
    if (!cert) return null;
    const v = crypto.createVerify('RSA-SHA256');
    v.update(`${parts[0]}.${parts[1]}`);
    v.end();
    if (!v.verify(cert, decodeB64Url(parts[2]))) return null;
    const email = String(payload.email || '').toLowerCase();
    return {
      uid: payload.sub || payload.user_id || '',
      email,
      isSuperAdmin: getSuperAdminEmails().has(email),
    };
  } catch {
    return null;
  }
}

export interface DeterministicRuleHit {
  ruleId: string;
  ruleVersion: string;
  category: string;
  title: string;
  priority: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  confidence: 'high' | 'medium';
  autoRestrictEligible: boolean;
  restrictedFunctions: string[];
  explanation: string;
}

// ---------------------------------------------------------------------------
// Contextual Deterministic Policy Screening Rules (zero false-positive bias)
// ---------------------------------------------------------------------------

const ACADEMIC_VIOLATION_PATTERNS: {
  ruleId: string;
  title: string;
  priority: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  regex: RegExp;
  explanation: string;
}[] = [
  {
    ruleId: 'TP-ACAD-001',
    title: 'Examination Impersonation / Proxy Exam',
    priority: 'CRITICAL',
    regex: /\b(take|write|sit|do|complete)\s+(my|the|an|this)\s+(exam|examination|test|quiz|midterm|final)\s*(for me|on my behalf|instead of me|using my login)\b|\bexam\s+impersonat\w*\b|\bproxy\s+exam\b/i,
    explanation: 'Detected explicit request for examination impersonation or taking an exam on behalf of a client.',
  },
  {
    ruleId: 'TP-ACAD-002',
    title: 'Submit-As-Own Ghostwriting / Academic Deception',
    priority: 'HIGH',
    regex: /\b(bypass|fool|evade|beat)\s+(turnitin|plagiarism|ai\s*detector)\b|\bwrite\s+(my|the)\s+(graded|final|thesis|dissertation|assignment)\s+(to\s+submit\s+as\s+(my|mine)|for\s+submission\s+as\s+my\s+own)\b/i,
    explanation: 'Detected intent to submit externally produced graded work as the client’s own or evade plagiarism detection.',
  },
  {
    ruleId: 'TP-ACAD-003',
    title: 'Forged Academic Records or Certificates',
    priority: 'CRITICAL',
    regex: /\b(forge|fake|fabricate|counterfeit)\s+(degree|diploma|transcript|certificate|academic\s+record|grade\s*sheet)\b/i,
    explanation: 'Detected request involving forged or fabricated academic credentials or certificates.',
  },
  {
    ruleId: 'TP-ACAD-004',
    title: 'Unauthorized Academic System Access',
    priority: 'CRITICAL',
    regex: /\b(hack|breach|gain\s+unauthorized\s+access\s+to|steal\s+password\s+for)\s+(university|college|school|lms|canvas|moodle|blackboard|portal|grade\s*system)\b/i,
    explanation: 'Detected request involving unauthorized access to an educational institution portal or system.',
  },
];

// Legitimate academic help safeguard — prevents isolated words from causing false alerts
const LEGITIMATE_ACADEMIC_CONTEXT = /\b(tutor|tutoring|proofread|proofreading|grammar|editing|format|formatting|apa|mla|harvard|reference|referencing|citation|guidance|explain|explanation|study\s+support|feedback|review\s+my\s+draft|methodology\s+advice)\b/i;

const GENERAL_FRAUD_PATTERNS: {
  ruleId: string;
  category: string;
  title: string;
  priority: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  confidence: 'high' | 'medium';
  autoRestrictEligible: boolean;
  restrictedFunctions: string[];
  regex: RegExp;
  explanation: string;
}[] = [
  {
    ruleId: 'TP-FRAUD-001',
    category: 'Payments and Refund Policy',
    title: 'Payment Reference Manipulation / Forged Confirmation',
    priority: 'CRITICAL',
    confidence: 'high',
    autoRestrictEligible: true,
    restrictedFunctions: ['create_service_request', 'edit_service_request', 'initiate_payment', 'request_withdrawal'],
    regex: /\b(fake|forged|edited|photoshopped|spoofed|fabricated)\s+(payment|paystack|mpesa|m-pesa|bank|transfer|deposit)?\s*(receipt|confirmation|reference|screenshot|proof)\b/i,
    explanation: 'Detected strong indicator of payment confirmation or transaction reference manipulation.',
  },
  {
    ruleId: 'TP-FRAUD-002',
    category: 'Payments and Refund Policy',
    title: 'Platform Payment Bypass Attempt',
    priority: 'HIGH',
    confidence: 'medium',
    autoRestrictEligible: false,
    restrictedFunctions: ['create_service_request'],
    regex: /\b(pay\s+me\s+directly|send\s+money\s+outside|bypass\s+taskpay|avoid\s+platform\s+fee|off[- ]platform\s+payment)\b/i,
    explanation: 'Detected potential attempt to move payments outside authorized TASKPAY.COM channels.',
  },
  {
    ruleId: 'TP-SEC-001',
    category: 'Account Security Policy',
    title: 'Credential Theft / Phishing / Account Impersonation',
    priority: 'CRITICAL',
    confidence: 'high',
    autoRestrictEligible: true,
    restrictedFunctions: ['create_service_request', 'edit_service_request', 'marketplace_access', 'initiate_payment'],
    regex: /\b(steal\s+credentials|phishing\s+page|impersonat(e|ing)\s+(taskpay|admin|staff|support)|give\s+me\s+your\s+(password|otp|pin|bvn|card\s+cvv))\b/i,
    explanation: 'Detected high-confidence phishing, credential harvesting, or platform impersonation indicator.',
  },
  {
    ruleId: 'TP-COND-001',
    category: 'Client Conduct Policy',
    title: 'Harassment, Threats, or Abusive Content',
    priority: 'HIGH',
    confidence: 'medium',
    autoRestrictEligible: false,
    restrictedFunctions: ['messaging'],
    regex: /\b(i\s+will\s+(kill|hurt|dox|track\s+down|destroy)\s+you|death\s+threat|blackmail|extort)\b/i,
    explanation: 'Detected potential threat, extortion, or severe abusive language.',
  },
  {
    ruleId: 'TP-PARTNER-001',
    category: 'Partner Platform Guidelines',
    title: 'False Official Partnership Claim',
    priority: 'MEDIUM',
    confidence: 'medium',
    autoRestrictEligible: false,
    restrictedFunctions: [],
    regex: /\b(officially\s+owned\s+by\s+(upwork|fiverr|outlier|studypool|easypro)|authorized\s+reseller\s+of\s+taskpay|taskpay\s+guaranteed\s+employment)\b/i,
    explanation: 'Detected potentially misleading claim of official commercial affiliation or employment.',
  },
  {
    ruleId: 'TP-SEC-002',
    category: 'Privacy Policy',
    title: 'Suspicious Executable / Malicious Link Pattern',
    priority: 'HIGH',
    confidence: 'high',
    autoRestrictEligible: false,
    restrictedFunctions: ['create_service_request'],
    regex: /(javascript:|data:text\/html|<script\b|bit\.ly\/|tinyurl\.com\/)/i,
    explanation: 'Detected potentially unsafe script URI or obfuscated redirect link.',
  },
];

const DANGEROUS_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.sh', '.ps1', '.vbs', '.js', '.mjs', '.php', '.py', '.rb', '.jar', '.msi', '.dll', '.html', '.htm', '.svg',
]);

const SAFE_DOC_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/csv',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

function makeFraudCaseRef(): string {
  const year = new Date().getUTCFullYear();
  const num = crypto.randomInt(100000, 999999);
  return `TASKPAY-FRAUD-${year}-${num}`;
}

export function registerComplianceRoutes(app: Express) {
  // Check server-side compliance engine readiness honestly
  app.get('/api/compliance/status', (_req, res) => {
    const hasEmail = Boolean(process.env.RESEND_API_KEY || (process.env.SMTP_HOST && process.env.SMTP_USER));
    res.json({
      deterministicEngineActive: true,
      aiScreeningAvailable: Boolean(process.env.GEMINI_API_KEY),
      emailProviderConfigured: hasEmail,
      emailProvider: process.env.RESEND_API_KEY ? 'resend' : process.env.SMTP_HOST ? 'smtp' : 'none',
      timestamp: new Date().toISOString(),
    });
  });

  // Reusable Server-Side Policy & Fraud Screening Engine
  app.post('/api/compliance/screen', async (req: Request, res: Response) => {
    const user = await verifyToken(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required to run compliance screening.' });
      return;
    }

    const {
      sourceEvent,
      text,
      targetType,
      targetId,
      paymentSignals,
      autoRestrictEnabled,
      useAiScreening,
    } = req.body as {
      sourceEvent?: string;
      text?: string;
      targetType?: string;
      targetId?: string;
      paymentSignals?: {
        duplicateReference?: boolean;
        amountMismatch?: boolean;
        invalidProviderResponse?: boolean;
        repeatedFailedAttempts?: number;
        browserCallbackWithoutServerVerify?: boolean;
      };
      autoRestrictEnabled?: boolean;
      useAiScreening?: boolean;
    };

    const rawText = String(text || '').slice(0, 12000);
    const hits: DeterministicRuleHit[] = [];
    const safeEvent = String(sourceEvent || 'general_activity').slice(0, 80);

    try {
      // 1. Academic Integrity contextual screening
      const isAcademicSafeContext = LEGITIMATE_ACADEMIC_CONTEXT.test(rawText);
      for (const p of ACADEMIC_VIOLATION_PATTERNS) {
        if (p.regex.test(rawText)) {
          hits.push({
            ruleId: p.ruleId,
            ruleVersion: 'v1.0',
            category: 'Academic Integrity Policy',
            title: p.title,
            priority: p.priority,
            confidence: isAcademicSafeContext ? 'medium' : 'high',
            autoRestrictEligible: false, // Never auto-suspend purely on text match without human review
            restrictedFunctions: ['create_service_request'],
            explanation: isAcademicSafeContext
              ? `${p.explanation} Note: legitimate study-support terms were also present — flagged for human contextual review.`
              : p.explanation,
          });
        }
      }

      // 2. General Fraud & Safety rules
      for (const p of GENERAL_FRAUD_PATTERNS) {
        if (p.regex.test(rawText)) {
          hits.push({
            ruleId: p.ruleId,
            ruleVersion: 'v1.0',
            category: p.category,
            title: p.title,
            priority: p.priority,
            confidence: p.confidence,
            autoRestrictEligible: p.autoRestrictEligible,
            restrictedFunctions: p.restrictedFunctions,
            explanation: p.explanation,
          });
        }
      }

      // 3. Authoritative Payment Verification Signals (high-confidence fraud triggers)
      if (paymentSignals?.duplicateReference) {
        hits.push({
          ruleId: 'TP-PAY-DUP-001',
          ruleVersion: 'v1.0',
          category: 'Payments and Refund Policy',
          title: 'Duplicate Payment Reference Manipulation',
          priority: 'CRITICAL',
          confidence: 'high',
          autoRestrictEligible: true,
          restrictedFunctions: ['initiate_payment', 'request_withdrawal', 'create_service_request'],
          explanation: 'A previously used transaction reference was resubmitted to claim an unauthorized credit or service activation.',
        });
      }
      if (paymentSignals?.amountMismatch) {
        hits.push({
          ruleId: 'TP-PAY-AMT-001',
          ruleVersion: 'v1.0',
          category: 'Payments and Refund Policy',
          title: 'Inconsistent Payment Amount Detected',
          priority: 'CRITICAL',
          confidence: 'high',
          autoRestrictEligible: true,
          restrictedFunctions: ['initiate_payment', 'request_withdrawal'],
          explanation: 'Verified server-side payment amount does not match the expected order or invoice amount.',
        });
      }
      if (paymentSignals?.browserCallbackWithoutServerVerify) {
        hits.push({
          ruleId: 'TP-PAY-CBK-001',
          ruleVersion: 'v1.0',
          category: 'Payments and Refund Policy',
          title: 'Unverified Browser Payment Callback',
          priority: 'HIGH',
          confidence: 'high',
          autoRestrictEligible: false,
          restrictedFunctions: ['initiate_payment'],
          explanation: 'Client attempted to confirm payment without server-side Paystack verification. Payment remains unverified.',
        });
      }
      if (paymentSignals?.invalidProviderResponse) {
        hits.push({
          ruleId: 'TP-PAY-PRV-001',
          ruleVersion: 'v1.0',
          category: 'Payments and Refund Policy',
          title: 'Invalid Payment Provider Verification Response',
          priority: 'HIGH',
          confidence: 'medium',
          autoRestrictEligible: false,
          restrictedFunctions: [],
          explanation: 'Paystack verification endpoint returned an unexpected or failed response.',
        });
      }
      if ((paymentSignals?.repeatedFailedAttempts || 0) >= 5) {
        hits.push({
          ruleId: 'TP-PAY-VEL-001',
          ruleVersion: 'v1.0',
          category: 'Payments and Refund Policy',
          title: 'Repeated Failed Payment Attempts',
          priority: 'HIGH',
          confidence: 'medium',
          autoRestrictEligible: false,
          restrictedFunctions: ['initiate_payment'],
          explanation: `Detected ${paymentSignals?.repeatedFailedAttempts} failed payment attempts in a short window.`,
        });
      }

      // 4. Optional Secure Server-Side AI Contextual Screening
      let aiScreeningStatus: 'completed' | 'unavailable' | 'failed' = 'unavailable';
      let aiNote = '';
      if (useAiScreening !== false && process.env.GEMINI_API_KEY && rawText.trim().length >= 20) {
        try {
          const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
          const aiResp = await ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: `Analyze this client-submitted platform text for policy risks (academic dishonesty/exam impersonation, payment fraud, scams, phishing, threats). Ordinary tutoring, proofreading, formatting, referencing, or study help MUST be marked safe.
Return ONLY JSON: {"riskLevel":"none|low|medium|high","category":"string","reason":"1 sentence"}.
Text: ${rawText.slice(0, 3000)}`,
            config: { responseMimeType: 'application/json' },
          });
          const parsed = JSON.parse(aiResp.text || '{}') as {
            riskLevel?: string;
            category?: string;
            reason?: string;
          };
          aiScreeningStatus = 'completed';
          if (parsed.riskLevel === 'high' || parsed.riskLevel === 'medium') {
            aiNote = String(parsed.reason || '').slice(0, 240);
            hits.push({
              ruleId: 'TP-AI-CTX-001',
              ruleVersion: 'v1.0',
              category: String(parsed.category || 'Acceptable Use Policy'),
              title: 'Contextual Risk Review Flag',
              priority: parsed.riskLevel === 'high' ? 'HIGH' : 'MEDIUM',
              confidence: 'medium', // AI alone never triggers auto-restriction!
              autoRestrictEligible: false,
              restrictedFunctions: [],
              explanation: aiNote || 'Contextual screening flagged this content for human review.',
            });
          }
        } catch {
          aiScreeningStatus = 'failed';
        }
      }

      const priorityRank = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
      const topHit = [...hits].sort((a, b) => priorityRank[b.priority] - priorityRank[a.priority])[0];

      const shouldAutoRestrict = Boolean(
        autoRestrictEnabled !== false &&
          hits.some((h) => h.autoRestrictEligible && h.confidence === 'high'),
      );

      const outcome = shouldAutoRestrict
        ? 'HIGH_CONFIDENCE_FRAUD'
        : hits.length > 0
          ? topHit.priority === 'CRITICAL' || topHit.priority === 'HIGH'
            ? 'FLAGGED'
            : 'REVIEW_REQUIRED'
          : 'CLEAR';

      const idempotencyKey = crypto
        .createHash('sha256')
        .update(`${user.uid}|${safeEvent}|${targetType || ''}|${targetId || ''}|${rawText.slice(0, 200)}`)
        .digest('hex')
        .slice(0, 32);

      res.json({
        ok: true,
        idempotencyKey,
        caseReference: hits.length > 0 ? makeFraudCaseRef() : null,
        outcome,
        priority: topHit?.priority || 'LOW',
        autoRestrictTriggered: shouldAutoRestrict,
        restrictedFunctions: shouldAutoRestrict
          ? Array.from(new Set(hits.flatMap((h) => h.restrictedFunctions)))
          : [],
        matchedRules: hits,
        aiScreeningStatus,
        deterministicPassed: hits.length === 0,
        explanation:
          hits.length > 0
            ? hits.map((h) => `${h.ruleId}: ${h.explanation}`).join(' | ')
            : isAcademicSafeContext
              ? 'No policy violation detected. Ordinary educational support terms are permitted under TASKPAY.COM guidelines.'
              : 'Deterministic policy checks completed with no violations detected.',
        checkedAtIso: new Date().toISOString(),
      });
    } catch (err) {
      // Safe failure fallback — NEVER falsely report CLEAR!
      res.status(500).json({
        ok: false,
        outcome: 'SCAN_FAILED',
        priority: 'MEDIUM',
        autoRestrictTriggered: false,
        deterministicPassed: false,
        aiScreeningStatus: 'failed',
        error: err instanceof Error ? err.message : 'Compliance screening engine failed.',
        explanation: 'Screening could not complete cleanly. Content was not marked CLEAR and requires manual review.',
        checkedAtIso: new Date().toISOString(),
      });
    }
  });

  // Safe Document Metadata Validation Endpoint
  app.post('/api/compliance/screen-document', async (req: Request, res: Response) => {
    const user = await verifyToken(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const { fileName, mimeType, sizeBytes } = req.body as {
      fileName?: string;
      mimeType?: string;
      sizeBytes?: number;
    };
    const name = String(fileName || '').trim();
    const mime = String(mimeType || '').toLowerCase();
    const size = Number(sizeBytes) || 0;
    const ext = name.includes('.') ? `.${name.split('.').pop()!.toLowerCase()}` : '';

    if (!name || size <= 0) {
      res.status(400).json({ ok: false, scanStatus: 'failed', reason: 'Invalid file metadata.' });
      return;
    }
    if (size > 10 * 1024 * 1024) {
      res.status(400).json({ ok: false, scanStatus: 'rejected', reason: 'File exceeds the 10 MB maximum size.' });
      return;
    }
    if (DANGEROUS_EXTENSIONS.has(ext)) {
      res.status(400).json({
        ok: false,
        scanStatus: 'rejected',
        reason: `File type (${ext}) is blocked for platform security.`,
      });
      return;
    }
    if (mime && !SAFE_DOC_MIMES.has(mime)) {
      res.status(400).json({
        ok: false,
        scanStatus: 'rejected',
        reason: `Unsupported MIME type (${mime}).`,
      });
      return;
    }

    res.json({
      ok: true,
      scanStatus: 'metadata_validated_only',
      note: 'File extension, MIME type, and size passed validation. Deep antivirus/OCR content scanning is not configured on this runtime.',
      checkedAtIso: new Date().toISOString(),
    });
  });

  // Honest Admin Email Notification Dispatch (logs failure instead of deleting alerts)
  app.post('/api/compliance/notify-admin', async (req: Request, res: Response) => {
    const user = await verifyToken(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const { recipient, subject, body, caseReference } = req.body as {
      recipient?: string;
      subject?: string;
      body?: string;
      caseReference?: string;
    };
    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) {
      res.json({
        status: 'unconfigured',
        detail: 'No server email provider (RESEND_API_KEY / SMTP) is configured. Alert remains saved in the Policy & Compliance Centre.',
        caseReference,
        recipient: recipient || 'admin@taskpay.com',
        timestamp: new Date().toISOString(),
      });
      return;
    }
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM || 'compliance@taskpay.com',
          to: [String(recipient || process.env.COMPLIANCE_ALERT_EMAIL || process.env.EMAIL_FROM || 'compliance@taskpay.com')],
          subject: String(subject || 'TASKPAY.COM Policy & Compliance Alert').slice(0, 160),
          text: String(body || '').slice(0, 4000),
        }),
      });
      if (!resp.ok) {
        const txt = await resp.text();
        res.json({
          status: 'failed',
          detail: `Email provider returned HTTP ${resp.status}: ${txt.slice(0, 180)}`,
          caseReference,
          recipient,
          timestamp: new Date().toISOString(),
        });
        return;
      }
      res.json({
        status: 'delivered',
        detail: 'Notification delivered via Resend.',
        caseReference,
        recipient,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.json({
        status: 'failed',
        detail: err instanceof Error ? err.message : 'Email delivery error.',
        caseReference,
        recipient,
        timestamp: new Date().toISOString(),
      });
    }
  });
}
