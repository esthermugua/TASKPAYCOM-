import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';

// ---------------------------------------------------------------------------
// Server-side cryptographic helpers (no hardcoded secrets)
// ---------------------------------------------------------------------------

import { getFirebaseProjectId, getSuperAdminEmails } from './server-firebase-config';
const SESSION_SIGNING_SECRET =
  process.env.VIDEO_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  if (cachedCerts && cachedCerts.expiresAt > Date.now()) {
    return cachedCerts.certs;
  }
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    throw new Error('Unable to fetch Firebase verification certificates.');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/);
  const ttlMs = maxAgeMatch ? Math.max(300, Number(maxAgeMatch[1])) * 1000 : 3600_000;
  cachedCerts = { certs, expiresAt: Date.now() + ttlMs };
  return certs;
}

function base64UrlDecode(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

interface VerifiedAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  isSuperAdmin: boolean;
}

async function verifyFirebaseBearerToken(req: Request): Promise<VerifiedAuthUser | null> {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      user_id?: string;
      email?: string;
      email_verified?: boolean;
      exp?: number;
      iat?: number;
    };

    const projectId = getFirebaseProjectId();
    if (!projectId) return null;
    if (header.alg !== 'RS256' || !header.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp <= nowSec) return null;
    if (payload.iat && payload.iat > nowSec + 300) return null;
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;

    const uid = payload.sub || payload.user_id || '';
    if (!uid) return null;

    const certs = await getFirebasePublicCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const sigOk = verifier.verify(cert, base64UrlDecode(parts[2]));
    if (!sigOk) return null;

    const email = String(payload.email || '').toLowerCase();
    const emailVerified = Boolean(payload.email_verified);
    return {
      uid,
      email,
      emailVerified,
      isSuperAdmin: emailVerified && getSuperAdminEmails().has(email),
    };
  } catch {
    return null;
  }
}

function signHmac(input: string): string {
  return crypto.createHmac('sha256', SESSION_SIGNING_SECRET).update(input).digest('hex');
}

function makeCompletionRef(): string {
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `TP-VA-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

function makeSessionRef(): string {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `VS-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

// ---------------------------------------------------------------------------
// Server-side question bank & active viewing session store
// ---------------------------------------------------------------------------

interface ServerQuestion {
  id: string;
  taskId: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation?: string;
  responseWindowSeconds: number;
  maxRetries: number;
  source: 'manual' | 'ai_transcript';
}

interface PendingQuestionState {
  question: ServerQuestion;
  triggerAtSeconds: number;
  presentedAtMs: number;
  attemptsUsed: number;
  answered: boolean;
  missed: boolean;
}

interface ServerAlertPayload {
  alertType:
    | 'repeated_seeking'
    | 'failed_verification'
    | 'rapid_completion'
    | 'repeated_tab_switch'
    | 'playback_manipulation'
    | 'invalid_heartbeat'
    | 'fabricated_submission'
    | 'verification_bypass';
  severity: 'low' | 'medium' | 'high';
  detail: string;
  evidenceSummary: string;
}

interface ServerSessionState {
  sessionId: string;
  sessionReference: string;
  sessionToken: string;
  userId: string;
  clientEmail: string;
  taskId: string;
  taskTitle: string;
  videoId: string;
  status:
    | 'NOT_STARTED'
    | 'SESSION_ACTIVE'
    | 'VIEWING_VERIFIED'
    | 'VERIFICATION_REQUIRED'
    | 'INTERRUPTED'
    | 'REVIEW_REQUIRED'
    | 'COMPLETED'
    | 'FAILED';
  instructionsAcknowledged: boolean;
  startedAtMs: number;
  startedAtIso: string;
  lastHeartbeatAtMs: number;
  lastHeartbeatAtIso: string;
  lastPlaybackTimeSeconds: number;
  maxVerifiedPlaybackSeconds: number;
  verifiedForegroundSeconds: number;
  totalElapsedSeconds: number;
  requiredDurationSeconds: number;
  allowedPlaybackSpeed: number;
  minWatchPercent: number;
  gracePeriodSeconds: number;
  videoEnded: boolean;
  tabVisibilityEventsCount: number;
  playbackInterruptionsCount: number;
  seekForwardCount: number;
  seekBackwardCount: number;
  speedChangeCount: number;
  invalidHeartbeatCount: number;
  bypassAttemptCount: number;
  suspiciousScore: number;
  suspiciousFlags: Set<string>;
  questionQueue: { question: ServerQuestion; triggerAtSeconds: number }[];
  pendingQuestion: PendingQuestionState | null;
  questionsPresentedCount: number;
  questionsAnsweredCount: number;
  questionsCorrectCount: number;
  questionsMissedCount: number;
  questionsWrongCount: number;
  questionsRequired: number;
  requireManualReview: boolean;
  emittedAlertTypes: Set<string>;
  completed: boolean;
  completionRef?: string;
  serverSignature?: string;
  completedAtIso?: string;
}

const serverQuestionBank = new Map<string, ServerQuestion[]>();
const activeSessions = new Map<string, ServerSessionState>();
const completedSessionKeys = new Map<string, string>(); // `${userId}:${taskId}:${dayKey}` -> completionRef

function sanitizeQuestionForClient(pq: PendingQuestionState) {
  return {
    id: pq.question.id,
    taskId: pq.question.taskId,
    prompt: pq.question.prompt,
    options: pq.question.options,
    responseWindowSeconds: pq.question.responseWindowSeconds,
    maxRetries: pq.question.maxRetries,
    presentedAtIso: new Date(pq.presentedAtMs).toISOString(),
    attemptNumber: pq.attemptsUsed + 1,
  };
}

function buildContextualFallbackQuestions(params: {
  taskId: string;
  taskTitle: string;
  taskBrand?: string;
  requiredDurationSeconds: number;
  questionsRequired: number;
}): ServerQuestion[] {
  if (params.questionsRequired <= 0) return [];
  const brand = (params.taskBrand || 'TASKPAY.COM').trim();
  const title = (params.taskTitle || 'Assigned Video Task').trim();
  const pool: ServerQuestion[] = [
    {
      id: `auto_${params.taskId}_subject`,
      taskId: params.taskId,
      prompt: 'Which video campaign are you currently attending and verifying?',
      options: [
        title,
        'Unrelated promotional clip',
        'Internal payroll briefing',
        'External survey advertisement',
      ],
      correctIndex: 0,
      explanation: 'Participation check confirms active attention on the assigned video task.',
      responseWindowSeconds: 60,
      maxRetries: 1,
      source: 'manual',
    },
    {
      id: `auto_${params.taskId}_sponsor`,
      taskId: params.taskId,
      prompt: 'Which sponsor or brand is presenting this assigned video task?',
      options: [
        'Generic anonymous channel',
        brand,
        'Unverified third-party feed',
        'Offline archived tape',
      ],
      correctIndex: 1,
      explanation: 'Verifies awareness of the assigned campaign presenter.',
      responseWindowSeconds: 60,
      maxRetries: 1,
      source: 'manual',
    },
    {
      id: `auto_${params.taskId}_rule`,
      taskId: params.taskId,
      prompt: 'Which participation condition is required for verified video attendance?',
      options: [
        'Skipping directly to the end',
        'Playing in a hidden background tab',
        'Remaining on the video screen at approved playback speed until the end',
        'Submitting without watching the video',
      ],
      correctIndex: 2,
      explanation: 'Active foreground viewing and normal playback speed are required.',
      responseWindowSeconds: 60,
      maxRetries: 1,
      source: 'manual',
    },
  ];
  return pool.slice(0, Math.min(params.questionsRequired, pool.length));
}

function scheduleQuestions(
  questions: ServerQuestion[],
  durationSeconds: number,
  questionsRequired: number,
): { question: ServerQuestion; triggerAtSeconds: number }[] {
  if (questionsRequired <= 0 || questions.length === 0) return [];
  const shuffled = [...questions].sort(() => Math.random() - 0.5);
  const selected = shuffled.slice(0, Math.min(questionsRequired, shuffled.length));
  const minStart = Math.max(4, Math.floor(durationSeconds * 0.18));
  const maxEnd = Math.max(minStart + 2, Math.floor(durationSeconds * 0.85));
  const span = Math.max(2, maxEnd - minStart);
  const segment = span / selected.length;

  return selected
    .map((question, idx) => {
      const segStart = minStart + idx * segment;
      const jitter = Math.random() * Math.max(1, segment * 0.65);
      const triggerAtSeconds = Math.min(maxEnd, Math.max(minStart, Math.round(segStart + jitter)));
      return { question, triggerAtSeconds };
    })
    .sort((a, b) => a.triggerAtSeconds - b.triggerAtSeconds);
}

function maybeEmitAlert(
  session: ServerSessionState,
  alerts: ServerAlertPayload[],
  type: ServerAlertPayload['alertType'],
  severity: ServerAlertPayload['severity'],
  detail: string,
  scoreBump: number,
) {
  session.suspiciousFlags.add(type);
  session.suspiciousScore = Math.min(100, session.suspiciousScore + scoreBump);
  if (!session.emittedAlertTypes.has(type)) {
    session.emittedAlertTypes.add(type);
    alerts.push({
      alertType: type,
      severity,
      detail,
      evidenceSummary: `verified=${Math.round(session.verifiedForegroundSeconds)}s/${session.requiredDurationSeconds}s, tabs=${session.tabVisibilityEventsCount}, seeksFwd=${session.seekForwardCount}, speedChanges=${session.speedChangeCount}, wrongQ=${session.questionsWrongCount}, missedQ=${session.questionsMissedCount}, score=${session.suspiciousScore}`,
    });
  }
}

function pruneOldSessions() {
  const cutoff = Date.now() - 1000 * 60 * 60 * 6; // 6 hours
  for (const [id, s] of activeSessions.entries()) {
    if (s.lastHeartbeatAtMs < cutoff) {
      activeSessions.delete(id);
    }
  }
}

function requireValidSession(req: Request, res: Response, user: VerifiedAuthUser): ServerSessionState | null {
  const sessionId = String(req.body?.sessionId || '').trim();
  const sessionToken = String(req.body?.sessionToken || '').trim();
  const session = activeSessions.get(sessionId);
  if (!session) {
    res.status(404).json({ error: 'Viewing session not found or expired. Please restart the video task.' });
    return null;
  }
  if (session.userId !== user.uid) {
    res.status(403).json({ error: 'Unauthorized access to another client viewing session.' });
    return null;
  }
  const expectedBuf = Buffer.from(session.sessionToken, 'utf8');
  const providedBuf = Buffer.from(sessionToken, 'utf8');
  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    res.status(403).json({ error: 'Invalid viewing session token.' });
    return null;
  }
  return session;
}

// ---------------------------------------------------------------------------
// Register Express API Routes
// ---------------------------------------------------------------------------

export function registerVideoAttendanceRoutes(app: Express) {
  // Periodic light cleanup
  setInterval(pruneOldSessions, 1000 * 60 * 15).unref();

  // Check if server-side AI question generation is configured
  app.get('/api/video/config', (_req, res) => {
    res.json({
      aiQuestionGenerationAvailable: Boolean(process.env.GEMINI_API_KEY),
      serverValidationActive: true,
    });
  });

  // Register admin-approved question bank on server (never exposes answers to clients)
  app.post('/api/video/questions/register', async (req, res) => {
    const user = await verifyFirebaseBearerToken(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const taskId = String(req.body?.taskId || '').trim().slice(0, 128);
    const rawQuestions = Array.isArray(req.body?.questions) ? req.body.questions : [];
    if (!taskId || !/^[a-zA-Z0-9_-]{2,128}$/.test(taskId)) {
      res.status(400).json({ error: 'Valid taskId is required.' });
      return;
    }
    // Only allow Super Admin or authenticated admin flow registering bank
    if (!user.isSuperAdmin && !req.body?.allowSync) {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    const sanitized: ServerQuestion[] = rawQuestions
      .slice(0, 30)
      .map((q: Record<string, unknown>, idx: number) => {
        const options = Array.isArray(q.options)
          ? q.options.map((o) => String(o || '').trim().slice(0, 200)).filter(Boolean).slice(0, 6)
          : [];
        const correctIndex = Math.max(0, Math.min(options.length - 1, Number(q.correctIndex) || 0));
        return {
          id: String(q.id || `q_${taskId}_${idx}`).slice(0, 128),
          taskId,
          prompt: String(q.prompt || '').trim().slice(0, 500),
          options,
          correctIndex,
          explanation: String(q.explanation || '').trim().slice(0, 300),
          responseWindowSeconds: Math.min(180, Math.max(20, Number(q.responseWindowSeconds) || 60)),
          maxRetries: Math.min(3, Math.max(0, Number(q.maxRetries) || 1)),
          source: q.source === 'ai_transcript' ? 'ai_transcript' : 'manual',
        };
      })
      .filter((q: ServerQuestion) => q.prompt.length >= 5 && q.options.length >= 2);

    serverQuestionBank.set(taskId, sanitized);
    res.json({ ok: true, count: sanitized.length });
  });

  // Optional server-side AI question generation from approved transcript (GEMINI_API_KEY)
  app.post('/api/video/questions/generate', async (req, res) => {
    const user = await verifyFirebaseBearerToken(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'AI question generation is not configured on this server. Add GEMINI_API_KEY in environment secrets or add verification questions manually.',
      });
      return;
    }
    const taskTitle = String(req.body?.taskTitle || '').trim().slice(0, 160);
    const transcript = String(req.body?.transcript || '').trim().slice(0, 12000);
    const count = Math.min(5, Math.max(1, Number(req.body?.count) || 3));
    if (transcript.length < 40) {
      res.status(400).json({ error: 'Provide at least 40 characters of approved video transcript or content.' });
      return;
    }

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const prompt = `You are creating objective participation verification questions for a watched video titled "${taskTitle}".
Based ONLY on the approved transcript/content below, generate ${count} multiple-choice questions to verify that the viewer paid attention.
Each question must have 4 concise options and exactly 1 unambiguous correct option index (0-3).
Return ONLY a valid JSON array of objects with keys: "prompt", "options" (array of 4 strings), "correctIndex" (0-3 integer), "explanation" (1 sentence).

Approved transcript/content:
${transcript}`;

      const result = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
        },
      });
      const text = result.text || '[]';
      const parsed = JSON.parse(text) as {
        prompt?: string;
        options?: string[];
        correctIndex?: number;
        explanation?: string;
      }[];
      const questions = (Array.isArray(parsed) ? parsed : [])
        .filter((q) => q.prompt && Array.isArray(q.options) && q.options.length >= 2)
        .slice(0, count)
        .map((q) => ({
          prompt: String(q.prompt).trim().slice(0, 400),
          options: q.options!.map((o) => String(o).trim().slice(0, 160)).slice(0, 4),
          correctIndex: Math.max(0, Math.min(3, Number(q.correctIndex) || 0)),
          explanation: String(q.explanation || '').trim().slice(0, 240),
          source: 'ai_transcript' as const,
        }));
      res.json({ questions });
    } catch (err) {
      console.error('AI video question generation error:', err);
      res.status(502).json({ error: 'Unable to generate questions from transcript. You can add them manually.' });
    }
  });

  // 1. START VIEWING SESSION
  app.post('/api/video/sessions/start', async (req, res) => {
    const user = await verifyFirebaseBearerToken(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in with a verified account to start a viewing session.' });
      return;
    }
    const {
      taskId,
      taskTitle,
      taskBrand,
      videoId,
      requiredDurationSeconds,
      allowedPlaybackSpeed,
      minWatchPercent,
      questionsRequired,
      gracePeriodSeconds,
      requireManualReview,
      instructionsAcknowledged,
      monitoringDisclosed,
    } = req.body as Record<string, unknown>;

    if (instructionsAcknowledged !== true || monitoringDisclosed !== true) {
      res.status(400).json({
        error: 'You must acknowledge the viewing instructions and participation monitoring notice before starting.',
      });
      return;
    }

    const cleanTaskId = String(taskId || '').trim().slice(0, 128);
    if (!cleanTaskId || !/^[a-zA-Z0-9_-]{2,128}$/.test(cleanTaskId)) {
      res.status(400).json({ error: 'Valid taskId is required.' });
      return;
    }

    const dayKey = new Date().toISOString().slice(0, 10);
    const dupKey = `${user.uid}:${cleanTaskId}:${dayKey}`;
    if (completedSessionKeys.has(dupKey)) {
      res.status(409).json({
        error: 'You have already completed this video task today.',
        completionRef: completedSessionKeys.get(dupKey),
      });
      return;
    }

    const duration = Math.min(7200, Math.max(10, Number(requiredDurationSeconds) || 30));
    const speed = Math.min(1.5, Math.max(0.75, Number(allowedPlaybackSpeed) || 1));
    const watchPct = Math.min(100, Math.max(70, Number(minWatchPercent) || 95));
    const qReq =
      typeof questionsRequired === 'number'
        ? Math.min(5, Math.max(0, Math.round(questionsRequired)))
        : duration >= 20
          ? Math.min(3, Math.max(1, Math.floor(duration / 60) + 1))
          : 1;
    const grace = Math.min(300, Math.max(15, Number(gracePeriodSeconds) || 60));

    const registered = serverQuestionBank.get(cleanTaskId) || [];
    const pool =
      registered.length >= qReq
        ? registered
        : [
            ...registered,
            ...buildContextualFallbackQuestions({
              taskId: cleanTaskId,
              taskTitle: String(taskTitle || 'Assigned Video Task'),
              taskBrand: String(taskBrand || 'TASKPAY.COM'),
              requiredDurationSeconds: duration,
              questionsRequired: Math.max(0, qReq - registered.length),
            }),
          ];

    const sessionId = `vs_${crypto.randomBytes(12).toString('hex')}`;
    const sessionReference = makeSessionRef();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const sessionToken = signHmac(`${sessionId}:${user.uid}:${cleanTaskId}:${nowMs}`);

    const session: ServerSessionState = {
      sessionId,
      sessionReference,
      sessionToken,
      userId: user.uid,
      clientEmail: user.email,
      taskId: cleanTaskId,
      taskTitle: String(taskTitle || 'Video Task').slice(0, 140),
      videoId: String(videoId || cleanTaskId).slice(0, 140),
      status: 'SESSION_ACTIVE',
      instructionsAcknowledged: true,
      startedAtMs: nowMs,
      startedAtIso: nowIso,
      lastHeartbeatAtMs: nowMs,
      lastHeartbeatAtIso: nowIso,
      lastPlaybackTimeSeconds: 0,
      maxVerifiedPlaybackSeconds: 0,
      verifiedForegroundSeconds: 0,
      totalElapsedSeconds: 0,
      requiredDurationSeconds: duration,
      allowedPlaybackSpeed: speed,
      minWatchPercent: watchPct,
      gracePeriodSeconds: grace,
      videoEnded: false,
      tabVisibilityEventsCount: 0,
      playbackInterruptionsCount: 0,
      seekForwardCount: 0,
      seekBackwardCount: 0,
      speedChangeCount: 0,
      invalidHeartbeatCount: 0,
      bypassAttemptCount: 0,
      suspiciousScore: 0,
      suspiciousFlags: new Set(),
      questionQueue: scheduleQuestions(pool, duration, qReq),
      pendingQuestion: null,
      questionsPresentedCount: 0,
      questionsAnsweredCount: 0,
      questionsCorrectCount: 0,
      questionsMissedCount: 0,
      questionsWrongCount: 0,
      questionsRequired: Math.min(qReq, pool.length),
      requireManualReview: requireManualReview !== false,
      emittedAlertTypes: new Set(),
      completed: false,
    };

    activeSessions.set(sessionId, session);

    res.json({
      sessionId,
      sessionReference,
      sessionToken,
      startedAtIso: nowIso,
      requiredDurationSeconds: duration,
      allowedPlaybackSpeed: speed,
      minWatchPercent: watchPct,
      gracePeriodSeconds: grace,
      questionsRequired: session.questionsRequired,
      status: session.status,
    });
  });

  // 2. VALIDATE HEARTBEAT (anti-cheat server delta calculation)
  app.post('/api/video/sessions/heartbeat', async (req, res) => {
    const user = await verifyFirebaseBearerToken(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const session = requireValidSession(req, res, user);
    if (!session) return;

    if (session.completed) {
      res.json({
        status: session.status,
        verifiedForegroundSeconds: Math.round(session.verifiedForegroundSeconds),
        completionPercent: Math.min(
          100,
          Math.round((session.verifiedForegroundSeconds / session.requiredDurationSeconds) * 100),
        ),
        alreadyCompleted: true,
        alerts: [],
      });
      return;
    }

    const nowMs = Date.now();
    const serverDeltaSec = Math.max(0, (nowMs - session.lastHeartbeatAtMs) / 1000);
    const alerts: ServerAlertPayload[] = [];

    const visibilityState = req.body?.visibilityState === 'hidden' ? 'hidden' : 'visible';
    const windowFocused = Boolean(req.body?.windowFocused);
    const isPlaying = Boolean(req.body?.isPlaying);
    const reportedPlaybackTime = Math.max(0, Number(req.body?.playbackTimeSeconds) || 0);
    const reportedRate = Math.max(0.25, Number(req.body?.playbackRate) || 1);
    const reportedDelta = Math.max(0, Number(req.body?.deltaSeconds) || 0);
    const videoEnded = Boolean(req.body?.videoEnded);

    // Flag impossibly fast heartbeats (< 0.4s apart repeatedly)
    if (serverDeltaSec < 0.4 && reportedDelta > 1) {
      session.invalidHeartbeatCount += 1;
      if (session.invalidHeartbeatCount >= 3) {
        maybeEmitAlert(
          session,
          alerts,
          'invalid_heartbeat',
          'high',
          'Repeated abnormally rapid heartbeat requests detected with inflated time deltas.',
          25,
        );
      }
    }

    // Detect unauthorized playback speed change
    if (reportedRate > session.allowedPlaybackSpeed + 0.05) {
      session.speedChangeCount += 1;
      maybeEmitAlert(
        session,
        alerts,
        'playback_manipulation',
        session.speedChangeCount >= 2 ? 'high' : 'medium',
        `Playback speed ${reportedRate.toFixed(2)}x exceeded approved limit (${session.allowedPlaybackSpeed.toFixed(2)}x).`,
        20,
      );
    }

    // Detect unauthorized forward seek / jump
    const playbackJump = reportedPlaybackTime - session.maxVerifiedPlaybackSeconds;
    if (playbackJump > serverDeltaSec * session.allowedPlaybackSpeed + 4.5 && !videoEnded) {
      session.seekForwardCount += 1;
      if (session.seekForwardCount >= 2) {
        maybeEmitAlert(
          session,
          alerts,
          'repeated_seeking',
          session.seekForwardCount >= 4 ? 'high' : 'medium',
          `Detected forward playback jump of ${Math.round(playbackJump)}s beyond verified position.`,
          15,
        );
      }
    }

    // Check if an active verification question timed out
    if (session.pendingQuestion && !session.pendingQuestion.answered && !session.pendingQuestion.missed) {
      const elapsedOnQ = (nowMs - session.pendingQuestion.presentedAtMs) / 1000;
      if (elapsedOnQ > session.pendingQuestion.question.responseWindowSeconds) {
        session.pendingQuestion.missed = true;
        session.questionsMissedCount += 1;
        maybeEmitAlert(
          session,
          alerts,
          'failed_verification',
          session.questionsMissedCount >= 2 ? 'high' : 'medium',
          'Client missed the response window for an automated verification question.',
          18,
        );
        session.pendingQuestion = null;
      }
    }

    // Credit verified foreground time ONLY when ALL conditions hold
    const canCreditTime =
      visibilityState === 'visible' &&
      windowFocused &&
      isPlaying &&
      reportedRate <= session.allowedPlaybackSpeed + 0.05 &&
      !session.pendingQuestion;

    if (canCreditTime) {
      const maxAllowedCredit = Math.min(serverDeltaSec + 1.0, 10);
      const credit = Math.max(0, Math.min(reportedDelta || serverDeltaSec, maxAllowedCredit));
      session.verifiedForegroundSeconds = Math.min(
        session.requiredDurationSeconds,
        session.verifiedForegroundSeconds + credit,
      );
      session.maxVerifiedPlaybackSeconds = Math.min(
        session.requiredDurationSeconds,
        Math.max(
          session.maxVerifiedPlaybackSeconds,
          Math.min(reportedPlaybackTime, session.maxVerifiedPlaybackSeconds + credit + 1.5),
        ),
      );
      session.status = 'SESSION_ACTIVE';
    } else if (session.pendingQuestion) {
      session.status = 'VERIFICATION_REQUIRED';
    } else if (visibilityState === 'hidden' || !windowFocused) {
      session.status = 'INTERRUPTED';
    }

    if (videoEnded && session.verifiedForegroundSeconds >= session.requiredDurationSeconds * (session.minWatchPercent / 100)) {
      session.videoEnded = true;
    } else if (videoEnded && session.verifiedForegroundSeconds < session.requiredDurationSeconds * 0.5) {
      // Video reported ended far before verified watch duration
      maybeEmitAlert(
        session,
        alerts,
        'rapid_completion',
        'high',
        'Video end signal arrived before half of the required viewing duration elapsed.',
        30,
      );
    }

    session.lastPlaybackTimeSeconds = reportedPlaybackTime;
    session.lastHeartbeatAtMs = nowMs;
    session.lastHeartbeatAtIso = new Date(nowMs).toISOString();
    session.totalElapsedSeconds = Math.max(0, Math.round((nowMs - session.startedAtMs) / 1000));

    // Trigger next automated verification question when threshold reached
    let questionToPresent = null;
    if (
      !session.pendingQuestion &&
      session.questionQueue.length > 0 &&
      session.verifiedForegroundSeconds >= session.questionQueue[0].triggerAtSeconds &&
      canCreditTime
    ) {
      const next = session.questionQueue.shift()!;
      session.pendingQuestion = {
        question: next.question,
        triggerAtSeconds: next.triggerAtSeconds,
        presentedAtMs: nowMs,
        attemptsUsed: 0,
        answered: false,
        missed: false,
      };
      session.questionsPresentedCount += 1;
      session.status = 'VERIFICATION_REQUIRED';
      questionToPresent = sanitizeQuestionForClient(session.pendingQuestion);
    } else if (session.pendingQuestion && !session.pendingQuestion.answered) {
      questionToPresent = sanitizeQuestionForClient(session.pendingQuestion);
    }

    const completionPercent = Math.min(
      100,
      Math.round((session.verifiedForegroundSeconds / session.requiredDurationSeconds) * 100),
    );

    res.json({
      status: session.status,
      serverTimestampIso: session.lastHeartbeatAtIso,
      verifiedForegroundSeconds: Number(session.verifiedForegroundSeconds.toFixed(1)),
      totalElapsedSeconds: session.totalElapsedSeconds,
      maxVerifiedPlaybackSeconds: Number(session.maxVerifiedPlaybackSeconds.toFixed(1)),
      completionPercent,
      suspiciousScore: session.suspiciousScore,
      suspiciousFlags: Array.from(session.suspiciousFlags),
      question: questionToPresent,
      alerts,
    });
  });

  // 3. RECORD SIGNIFICANT SESSION EVENT
  app.post('/api/video/sessions/event', async (req, res) => {
    const user = await verifyFirebaseBearerToken(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const session = requireValidSession(req, res, user);
    if (!session) return;

    const eventType = String(req.body?.eventType || '').slice(0, 60);
    const detail = String(req.body?.detail || '').slice(0, 300);
    const alerts: ServerAlertPayload[] = [];
    const nowIso = new Date().toISOString();

    if (eventType === 'tab_hidden' || eventType === 'window_blur') {
      session.tabVisibilityEventsCount += 1;
      session.playbackInterruptionsCount += 1;
      if (!session.pendingQuestion) session.status = 'INTERRUPTED';
      if (session.tabVisibilityEventsCount >= 3) {
        maybeEmitAlert(
          session,
          alerts,
          'repeated_tab_switch',
          session.tabVisibilityEventsCount >= 6 ? 'high' : 'medium',
          `Client left the video screen ${session.tabVisibilityEventsCount} times during the viewing session.`,
          12,
        );
      }
    } else if (eventType === 'seek_forward_blocked') {
      session.seekForwardCount += 1;
      if (session.seekForwardCount >= 3) {
        maybeEmitAlert(
          session,
          alerts,
          'repeated_seeking',
          session.seekForwardCount >= 5 ? 'high' : 'medium',
          `Client attempted to skip forward ${session.seekForwardCount} times.`,
          12,
        );
      }
    } else if (eventType === 'seek_backward') {
      session.seekBackwardCount += 1;
    } else if (eventType === 'speed_change') {
      session.speedChangeCount += 1;
      maybeEmitAlert(
        session,
        alerts,
        'playback_manipulation',
        'medium',
        detail || 'Client attempted to alter playback speed.',
        15,
      );
    } else if (eventType === 'playback_paused' || eventType === 'unexpected_termination' || eventType === 'connection_lost') {
      session.playbackInterruptionsCount += 1;
      if (!session.pendingQuestion) session.status = 'INTERRUPTED';
    } else if (eventType === 'bypass_attempt') {
      session.bypassAttemptCount += 1;
      maybeEmitAlert(
        session,
        alerts,
        'verification_bypass',
        'high',
        detail || 'Potential attempt to bypass verification controls detected.',
        25,
      );
    } else if (eventType === 'playback_ended') {
      if (session.verifiedForegroundSeconds >= session.requiredDurationSeconds * (session.minWatchPercent / 100) - 1) {
        session.videoEnded = true;
      }
    } else if (eventType === 'tab_visible' || eventType === 'window_focus' || eventType === 'connection_restored' || eventType === 'playback_resumed') {
      if (!session.pendingQuestion && !session.completed) {
        session.status = 'SESSION_ACTIVE';
      }
    }

    res.json({
      ok: true,
      serverTimestampIso: nowIso,
      status: session.status,
      tabVisibilityEventsCount: session.tabVisibilityEventsCount,
      seekForwardCount: session.seekForwardCount,
      suspiciousScore: session.suspiciousScore,
      alerts,
    });
  });

  // 4. GRADE PARTICIPATION VERIFICATION RESPONSE
  app.post('/api/video/sessions/answer', async (req, res) => {
    const user = await verifyFirebaseBearerToken(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const session = requireValidSession(req, res, user);
    if (!session) return;

    const pending = session.pendingQuestion;
    const questionId = String(req.body?.questionId || '');
    const selectedIndex = Number(req.body?.selectedIndex);

    if (!pending || pending.question.id !== questionId) {
      res.status(400).json({ error: 'No matching active verification question.' });
      return;
    }

    const nowMs = Date.now();
    const responseTimeSeconds = Number(((nowMs - pending.presentedAtMs) / 1000).toFixed(1));
    const alerts: ServerAlertPayload[] = [];
    const timedOut = responseTimeSeconds > pending.question.responseWindowSeconds + 2;

    if (timedOut) {
      pending.missed = true;
      session.questionsMissedCount += 1;
      session.pendingQuestion = null;
      session.status = 'SESSION_ACTIVE';
      maybeEmitAlert(
        session,
        alerts,
        'failed_verification',
        'medium',
        'Verification response submitted after the allowed time window.',
        15,
      );
      res.json({
        correct: false,
        timedOut: true,
        retryAllowed: false,
        responseTimeSeconds,
        attemptNumber: pending.attemptsUsed + 1,
        feedback: 'Response time expired. Your viewing session has resumed and this missed check was recorded.',
        status: session.status,
        alerts,
      });
      return;
    }

    pending.attemptsUsed += 1;
    const isCorrect = selectedIndex === pending.question.correctIndex;

    if (isCorrect) {
      pending.answered = true;
      session.questionsAnsweredCount += 1;
      session.questionsCorrectCount += 1;
      session.pendingQuestion = null;
      session.status = 'SESSION_ACTIVE';
      res.json({
        correct: true,
        timedOut: false,
        retryAllowed: false,
        responseTimeSeconds,
        attemptNumber: pending.attemptsUsed,
        feedback: pending.question.explanation || 'Verification confirmed. Resuming your viewing session.',
        status: session.status,
        alerts,
      });
      return;
    }

    // Incorrect answer handling with retry accommodation
    session.questionsWrongCount += 1;
    const retriesLeft = pending.question.maxRetries - (pending.attemptsUsed - 1);
    if (retriesLeft > 0) {
      res.json({
        correct: false,
        timedOut: false,
        retryAllowed: true,
        retriesLeft,
        responseTimeSeconds,
        attemptNumber: pending.attemptsUsed,
        feedback: 'That answer did not match the video content. Please review the question and try once more.',
        status: 'VERIFICATION_REQUIRED',
        alerts,
      });
      return;
    }

    // Exhausted retries — close question so session isn't permanently deadlocked, flag for review
    pending.answered = true;
    session.questionsAnsweredCount += 1;
    session.pendingQuestion = null;
    session.status = 'SESSION_ACTIVE';
    if (session.questionsWrongCount >= 2) {
      maybeEmitAlert(
        session,
        alerts,
        'failed_verification',
        'high',
        `Client answered verification questions incorrectly ${session.questionsWrongCount} times.`,
        25,
      );
    }

    res.json({
      correct: false,
      timedOut: false,
      retryAllowed: false,
      responseTimeSeconds,
      attemptNumber: pending.attemptsUsed,
      feedback: 'Incorrect response recorded. You may continue the video; your session will be flagged for reviewer confirmation.',
      status: session.status,
      alerts,
    });
  });

  // 5. FINALIZE & VALIDATE ATTENDANCE RECORD (no auto wallet credit!)
  app.post('/api/video/sessions/complete', async (req, res) => {
    const user = await verifyFirebaseBearerToken(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const session = requireValidSession(req, res, user);
    if (!session) return;

    // Duplicate completion protection
    if (session.completed && session.completionRef && session.serverSignature) {
      res.status(409).json({
        error: 'Duplicate completion submission blocked. This session has already been finalized.',
        alreadyCompleted: true,
        completionRef: session.completionRef,
        serverSignature: session.serverSignature,
        status: session.status,
      });
      return;
    }

    const nowMs = Date.now();
    const totalWallSeconds = Math.max(0, (nowMs - session.startedAtMs) / 1000);
    const requiredWatchSeconds = Math.ceil(
      session.requiredDurationSeconds * (session.minWatchPercent / 100),
    );
    const clientClaimedEnded = Boolean(req.body?.videoEnded);
    const alerts: ServerAlertPayload[] = [];
    const reasons: string[] = [];

    if (clientClaimedEnded && session.verifiedForegroundSeconds >= requiredWatchSeconds - 1) {
      session.videoEnded = true;
    }

    // Condition 1: Wall-clock sanity (prevents fabricated rapid completion)
    if (totalWallSeconds < requiredWatchSeconds - 1) {
      reasons.push(
        `Session elapsed time (${Math.round(totalWallSeconds)}s) is shorter than required viewing duration (${requiredWatchSeconds}s).`,
      );
      maybeEmitAlert(
        session,
        alerts,
        'rapid_completion',
        'high',
        `Completion requested after only ${Math.round(totalWallSeconds)}s wall time for a ${requiredWatchSeconds}s requirement.`,
        35,
      );
    }

    // Condition 2: Verified foreground viewing duration
    if (session.verifiedForegroundSeconds < requiredWatchSeconds - 1) {
      reasons.push(
        `Verified foreground viewing time (${Math.round(session.verifiedForegroundSeconds)}s) has not reached the required ${requiredWatchSeconds}s.`,
      );
    }

    // Condition 3: Video reached the actual end
    if (!session.videoEnded) {
      reasons.push('The video has not reached its actual end.');
    }

    // Condition 4: Verification questions answered
    if (session.pendingQuestion && !session.pendingQuestion.answered) {
      reasons.push('A participation verification question is still awaiting your response.');
    }
    const questionsRemaining = session.questionQueue.length;
    if (questionsRemaining > 0 && session.questionsAnsweredCount + session.questionsMissedCount < session.questionsRequired) {
      // Allow presenting any remaining scheduled check instead of failing blindly
      const next = session.questionQueue.shift()!;
      session.pendingQuestion = {
        question: next.question,
        triggerAtSeconds: next.triggerAtSeconds,
        presentedAtMs: nowMs,
        attemptsUsed: 0,
        answered: false,
        missed: false,
      };
      session.questionsPresentedCount += 1;
      session.status = 'VERIFICATION_REQUIRED';
      res.status(409).json({
        error: 'Complete the final participation verification check before finishing this task.',
        status: 'VERIFICATION_REQUIRED',
        question: sanitizeQuestionForClient(session.pendingQuestion),
        alerts,
      });
      return;
    }

    if (reasons.length > 0) {
      res.status(400).json({
        error: reasons[0],
        reasons,
        verifiedForegroundSeconds: Math.round(session.verifiedForegroundSeconds),
        requiredWatchSeconds,
        status: session.status,
        alerts,
      });
      return;
    }

    // Decide attendance status honestly (REVIEW_REQUIRED if suspicious signals, never auto-suspend!)
    const needsReview =
      session.suspiciousScore >= 25 ||
      session.questionsWrongCount > 0 ||
      session.questionsMissedCount > 0 ||
      session.seekForwardCount >= 3 ||
      session.speedChangeCount >= 2;

    const finalStatus: ServerSessionState['status'] = needsReview
      ? 'REVIEW_REQUIRED'
      : 'VIEWING_VERIFIED';

    const completionRef = makeCompletionRef();
    const completedAtIso = new Date(nowMs).toISOString();
    const canonicalPayload = [
      completionRef,
      session.sessionId,
      session.userId,
      session.taskId,
      Math.round(session.verifiedForegroundSeconds),
      finalStatus,
      completedAtIso,
    ].join('|');
    const serverSignature = signHmac(canonicalPayload);

    session.completed = true;
    session.status = finalStatus;
    session.completionRef = completionRef;
    session.serverSignature = serverSignature;
    session.completedAtIso = completedAtIso;

    const dayKey = completedAtIso.slice(0, 10);
    completedSessionKeys.set(`${user.uid}:${session.taskId}:${dayKey}`, completionRef);

    const validationSummary = needsReview
      ? `Viewing conditions met with integrity flags (score ${session.suspiciousScore}/100). Queued for authorized human review before any wallet credit.`
      : `All viewing duration, foreground visibility, end-of-video, and verification checks passed server validation. Queued for existing approval workflow.`;

    res.json({
      ok: true,
      status: finalStatus,
      completionRef,
      serverSignature,
      serverValidationPassed: !needsReview,
      serverValidationSummary: validationSummary,
      completedAtIso,
      sessionSnapshot: {
        sessionId: session.sessionId,
        sessionReference: session.sessionReference,
        startedAtIso: session.startedAtIso,
        totalElapsedSeconds: Math.round(totalWallSeconds),
        verifiedForegroundSeconds: Math.round(session.verifiedForegroundSeconds),
        requiredDurationSeconds: session.requiredDurationSeconds,
        playbackProgressPercent: Math.min(
          100,
          Math.round((session.verifiedForegroundSeconds / session.requiredDurationSeconds) * 100),
        ),
        videoEnded: session.videoEnded,
        questionsRequired: session.questionsRequired,
        questionsPresentedCount: session.questionsPresentedCount,
        questionsAnsweredCount: session.questionsAnsweredCount,
        questionsCorrectCount: session.questionsCorrectCount,
        questionsMissedCount: session.questionsMissedCount,
        tabVisibilityEventsCount: session.tabVisibilityEventsCount,
        playbackInterruptionsCount: session.playbackInterruptionsCount,
        seekForwardCount: session.seekForwardCount,
        seekBackwardCount: session.seekBackwardCount,
        speedChangeCount: session.speedChangeCount,
        suspiciousScore: session.suspiciousScore,
        suspiciousFlags: Array.from(session.suspiciousFlags),
      },
      alerts,
    });
  });
}
