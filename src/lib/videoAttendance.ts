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
import { auth, db } from './firebase';
import { makeId, todayDateKey } from './format';
import type {
  SanitizedVideoQuestion,
  VideoAlertSeverity,
  VideoAttendanceRecord,
  VideoAttendanceStatus,
  VideoCompletionRecord,
  VideoEventType,
  VideoIntegrityAlert,
  VideoSessionEvent,
  VideoTask,
  VideoVerificationQuestion,
  VideoVerificationResponse,
  VideoViewingSession,
} from '../types';

export const ATTENDANCE_STATUS_META: Record<
  VideoAttendanceStatus,
  { label: string; tone: string }
> = {
  NOT_STARTED: {
    label: 'NOT STARTED',
    tone: 'text-[#94A3B8] bg-white/[0.05] border-white/[0.1]',
  },
  SESSION_ACTIVE: {
    label: 'SESSION ACTIVE',
    tone: 'text-[#00D98B] bg-[#00D98B]/12 border-[#00D98B]/30',
  },
  VIEWING_VERIFIED: {
    label: 'VIEWING VERIFIED',
    tone: 'text-[#00D98B] bg-[#00D98B]/15 border-[#00D98B]/35',
  },
  VERIFICATION_REQUIRED: {
    label: 'VERIFICATION REQUIRED',
    tone: 'text-amber-300 bg-amber-500/12 border-amber-500/30',
  },
  INTERRUPTED: {
    label: 'INTERRUPTED',
    tone: 'text-amber-300 bg-amber-500/15 border-amber-500/35',
  },
  REVIEW_REQUIRED: {
    label: 'REVIEW REQUIRED',
    tone: 'text-[#38BDF8] bg-[#38BDF8]/12 border-[#38BDF8]/30',
  },
  COMPLETED: {
    label: 'COMPLETED',
    tone: 'text-[#00D98B] bg-[#00D98B]/18 border-[#00D98B]/40',
  },
  FAILED: {
    label: 'FAILED',
    tone: 'text-rose-300 bg-rose-500/12 border-rose-500/30',
  },
};

export interface ServerAlertPayload {
  alertType: VideoIntegrityAlert['alertType'];
  severity: VideoAlertSeverity;
  detail: string;
  evidenceSummary: string;
}

export interface StartedSessionPayload {
  sessionId: string;
  sessionReference: string;
  sessionToken: string;
  startedAtIso: string;
  requiredDurationSeconds: number;
  allowedPlaybackSpeed: number;
  minWatchPercent: number;
  gracePeriodSeconds: number;
  questionsRequired: number;
  status: VideoAttendanceStatus;
}

async function getBearerHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required.');
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export function isSafeHttpsVideoUrl(raw?: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function extractYouTubeId(raw?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    if (u.hostname.includes('youtu.be')) {
      const id = u.pathname.replace('/', '').slice(0, 20);
      return /^[a-zA-Z0-9_-]{6,20}$/.test(id) ? id : null;
    }
    if (u.hostname.includes('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) return v;
      const parts = u.pathname.split('/');
      const embedIdx = parts.indexOf('embed');
      if (embedIdx >= 0 && parts[embedIdx + 1]) {
        const id = parts[embedIdx + 1].slice(0, 20);
        return /^[a-zA-Z0-9_-]{6,20}$/.test(id) ? id : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// API Calls to Server-Side Verification Engine
// ---------------------------------------------------------------------------

export async function apiStartVideoSession(params: {
  task: VideoTask;
  instructionsAcknowledged: boolean;
  monitoringDisclosed: boolean;
}): Promise<StartedSessionPayload> {
  const headers = await getBearerHeader();
  const resp = await fetch('/api/video/sessions/start', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      taskId: params.task.id,
      taskTitle: params.task.title,
      taskBrand: params.task.brand,
      videoId: params.task.videoUrl || params.task.id,
      requiredDurationSeconds: params.task.durationSeconds,
      allowedPlaybackSpeed: params.task.allowedPlaybackSpeed || 1,
      minWatchPercent: params.task.minWatchPercent || 95,
      questionsRequired: params.task.questionsRequired,
      gracePeriodSeconds: params.task.gracePeriodSeconds || 60,
      requireManualReview: params.task.requireManualReview !== false,
      instructionsAcknowledged: params.instructionsAcknowledged,
      monitoringDisclosed: params.monitoringDisclosed,
    }),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error || 'Unable to start verified viewing session.');
  }
  return data as StartedSessionPayload;
}

export async function apiSendHeartbeat(params: {
  sessionId: string;
  sessionToken: string;
  visibilityState: 'visible' | 'hidden';
  windowFocused: boolean;
  isPlaying: boolean;
  playbackTimeSeconds: number;
  playbackRate: number;
  deltaSeconds: number;
  videoEnded: boolean;
}): Promise<{
  status: VideoAttendanceStatus;
  serverTimestampIso: string;
  verifiedForegroundSeconds: number;
  totalElapsedSeconds: number;
  maxVerifiedPlaybackSeconds: number;
  completionPercent: number;
  suspiciousScore: number;
  suspiciousFlags: string[];
  question: SanitizedVideoQuestion | null;
  alerts: ServerAlertPayload[];
  alreadyCompleted?: boolean;
}> {
  const headers = await getBearerHeader();
  const resp = await fetch('/api/video/sessions/heartbeat', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error || 'Heartbeat validation failed.');
  }
  return data;
}

export async function apiRecordVideoEvent(params: {
  sessionId: string;
  sessionToken: string;
  eventType: VideoEventType;
  detail: string;
}): Promise<{
  ok: boolean;
  serverTimestampIso: string;
  status: VideoAttendanceStatus;
  tabVisibilityEventsCount: number;
  seekForwardCount: number;
  suspiciousScore: number;
  alerts: ServerAlertPayload[];
}> {
  const headers = await getBearerHeader();
  const resp = await fetch('/api/video/sessions/event', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error || 'Failed to record session event.');
  }
  return data;
}

export async function apiSubmitQuestionAnswer(params: {
  sessionId: string;
  sessionToken: string;
  questionId: string;
  selectedIndex: number;
}): Promise<{
  correct: boolean;
  timedOut: boolean;
  retryAllowed: boolean;
  retriesLeft?: number;
  responseTimeSeconds: number;
  attemptNumber: number;
  feedback: string;
  status: VideoAttendanceStatus;
  alerts: ServerAlertPayload[];
}> {
  const headers = await getBearerHeader();
  const resp = await fetch('/api/video/sessions/answer', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error || 'Unable to verify response.');
  }
  return data;
}

export async function apiCompleteVideoSession(params: {
  sessionId: string;
  sessionToken: string;
  videoEnded: boolean;
}): Promise<{
  ok?: boolean;
  status: VideoAttendanceStatus;
  completionRef: string;
  serverSignature: string;
  serverValidationPassed: boolean;
  serverValidationSummary: string;
  completedAtIso: string;
  sessionSnapshot: {
    sessionId: string;
    sessionReference: string;
    startedAtIso: string;
    totalElapsedSeconds: number;
    verifiedForegroundSeconds: number;
    requiredDurationSeconds: number;
    playbackProgressPercent: number;
    videoEnded: boolean;
    questionsRequired: number;
    questionsPresentedCount: number;
    questionsAnsweredCount: number;
    questionsCorrectCount: number;
    questionsMissedCount: number;
    tabVisibilityEventsCount: number;
    playbackInterruptionsCount: number;
    seekForwardCount: number;
    seekBackwardCount: number;
    speedChangeCount: number;
    suspiciousScore: number;
    suspiciousFlags: string[];
  };
  alerts: ServerAlertPayload[];
  question?: SanitizedVideoQuestion;
  error?: string;
}> {
  const headers = await getBearerHeader();
  const resp = await fetch('/api/video/sessions/complete', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await resp.json();
  if (!resp.ok) {
    if (data?.status === 'VERIFICATION_REQUIRED' && data?.question) {
      return data;
    }
    throw new Error(data?.error || 'Server completion validation failed.');
  }
  return data;
}

export async function apiRegisterQuestionBank(
  taskId: string,
  questions: Pick<
    VideoVerificationQuestion,
    'id' | 'prompt' | 'options' | 'correctIndex' | 'explanation' | 'responseWindowSeconds' | 'maxRetries' | 'source'
  >[],
): Promise<void> {
  const headers = await getBearerHeader();
  await fetch('/api/video/questions/register', {
    method: 'POST',
    headers,
    body: JSON.stringify({ taskId, questions, allowSync: true }),
  });
}

export async function apiGenerateQuestionsFromTranscript(params: {
  taskTitle: string;
  transcript: string;
  count: number;
}): Promise<{
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  source: 'ai_transcript';
}[]> {
  const headers = await getBearerHeader();
  const resp = await fetch('/api/video/questions/generate', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error || 'Unable to generate questions.');
  }
  return data.questions || [];
}

// ---------------------------------------------------------------------------
// Firestore Persistence Helpers (strictly respecting security rules)
// ---------------------------------------------------------------------------

export async function persistSessionStart(params: {
  started: StartedSessionPayload;
  userId: string;
  clientName: string;
  clientEmail: string;
  task: VideoTask;
}): Promise<void> {
  const { started, userId, clientName, clientEmail, task } = params;
  await setDoc(doc(db, 'videoViewingSessions', started.sessionId), {
    id: started.sessionId,
    sessionReference: started.sessionReference,
    userId,
    clientName: clientName.slice(0, 120),
    clientEmail: clientEmail.slice(0, 160),
    taskId: task.id,
    taskTitle: task.title.slice(0, 140),
    videoId: (task.videoUrl || task.id).slice(0, 140),
    status: 'SESSION_ACTIVE',
    instructionsAcknowledged: true,
    monitoringDisclosed: true,
    startedAtIso: started.startedAtIso,
    lastHeartbeatAtIso: started.startedAtIso,
    totalElapsedSeconds: 0,
    verifiedForegroundSeconds: 0,
    requiredDurationSeconds: started.requiredDurationSeconds,
    playbackProgressSeconds: 0,
    completionPercent: 0,
    videoEnded: false,
    currentPlaybackRate: started.allowedPlaybackSpeed,
    allowedPlaybackSpeed: started.allowedPlaybackSpeed,
    tabVisibilityEventsCount: 0,
    playbackInterruptionsCount: 0,
    seekForwardCount: 0,
    seekBackwardCount: 0,
    speedChangeCount: 0,
    questionsRequired: started.questionsRequired,
    questionsPresentedCount: 0,
    questionsAnsweredCount: 0,
    questionsCorrectCount: 0,
    questionsMissedCount: 0,
    suspiciousScore: 0,
    suspiciousFlags: [],
    interruptionHistory: [],
    serverReceiptIssued: false,
    serverValidationPassed: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function persistSessionProgress(
  sessionId: string,
  patch: Partial<Omit<VideoViewingSession, 'id' | 'userId' | 'taskId' | 'sessionReference' | 'createdAt'>>,
): Promise<void> {
  await updateDoc(doc(db, 'videoViewingSessions', sessionId), {
    ...patch,
    updatedAt: serverTimestamp(),
  });
}

export async function persistSessionEvent(params: {
  sessionId: string;
  sessionReference: string;
  userId: string;
  taskId: string;
  eventType: VideoEventType;
  detail: string;
  playbackTimeSeconds: number;
  playbackRate: number;
  visibilityState: 'visible' | 'hidden';
  serverTimestampIso?: string;
}): Promise<void> {
  const id = makeId('vse');
  const nowIso = new Date().toISOString();
  await setDoc(doc(db, 'videoSessionEvents', id), {
    id,
    sessionId: params.sessionId,
    sessionReference: params.sessionReference,
    userId: params.userId,
    taskId: params.taskId,
    eventType: params.eventType,
    detail: params.detail.slice(0, 300),
    playbackTimeSeconds: Number(params.playbackTimeSeconds.toFixed(1)),
    playbackRate: Number(params.playbackRate.toFixed(2)),
    visibilityState: params.visibilityState,
    clientTimestampIso: nowIso,
    serverTimestampIso: params.serverTimestampIso || nowIso,
    createdAt: serverTimestamp(),
  });
}

export async function persistVerificationResponse(params: {
  sessionId: string;
  sessionReference: string;
  userId: string;
  taskId: string;
  questionId: string;
  prompt: string;
  selectedIndex: number;
  isCorrect: boolean;
  responseTimeSeconds: number;
  attemptNumber: number;
  timedOut: boolean;
  feedback?: string;
}): Promise<void> {
  const id = makeId('vvr');
  await setDoc(doc(db, 'videoVerificationResponses', id), {
    id,
    sessionId: params.sessionId,
    sessionReference: params.sessionReference,
    userId: params.userId,
    taskId: params.taskId,
    questionId: params.questionId,
    prompt: params.prompt.slice(0, 500),
    selectedIndex: params.selectedIndex,
    isCorrect: params.isCorrect,
    responseTimeSeconds: params.responseTimeSeconds,
    attemptNumber: params.attemptNumber,
    timedOut: params.timedOut,
    feedback: (params.feedback || '').slice(0, 300),
    answeredAt: new Date().toISOString(),
    createdAt: serverTimestamp(),
  });
}

export async function persistIntegrityAlerts(params: {
  sessionId: string;
  sessionReference: string;
  userId: string;
  clientName: string;
  clientEmail: string;
  taskId: string;
  taskTitle: string;
  alerts: ServerAlertPayload[];
}): Promise<void> {
  if (!params.alerts.length) return;
  const batch = writeBatch(db);
  for (const a of params.alerts) {
    const id = `via_${params.sessionId}_${a.alertType}`.slice(0, 128);
    batch.set(doc(db, 'videoIntegrityAlerts', id), {
      id,
      sessionId: params.sessionId,
      sessionReference: params.sessionReference,
      userId: params.userId,
      clientName: params.clientName.slice(0, 120),
      clientEmail: params.clientEmail.slice(0, 160),
      taskId: params.taskId,
      taskTitle: params.taskTitle.slice(0, 140),
      alertType: a.alertType,
      severity: a.severity,
      detail: a.detail.slice(0, 400),
      evidenceSummary: a.evidenceSummary.slice(0, 400),
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
}

export async function finalizeVerifiedVideoCompletion(params: {
  sessionId: string;
  sessionReference: string;
  userId: string;
  clientName: string;
  clientEmail: string;
  task: VideoTask;
  rewardUsd: number;
  completionRef: string;
  serverSignature: string;
  serverValidationPassed: boolean;
  serverValidationSummary: string;
  status: VideoAttendanceStatus;
  completedAtIso: string;
  snapshot: {
    totalElapsedSeconds: number;
    verifiedForegroundSeconds: number;
    requiredDurationSeconds: number;
    playbackProgressPercent: number;
    videoEnded: boolean;
    questionsRequired: number;
    questionsAnsweredCount: number;
    questionsCorrectCount: number;
    questionsMissedCount: number;
    tabVisibilityEventsCount: number;
    playbackInterruptionsCount: number;
    seekForwardCount: number;
    seekBackwardCount: number;
    speedChangeCount: number;
    suspiciousScore: number;
    suspiciousFlags: string[];
  };
}): Promise<{ reviewId: string; completionRecordId: string; attendanceRecordId: string }> {
  const attendanceRecordId = params.completionRef;
  const completionRecordId = `${params.userId}_${params.task.id}_${todayDateKey()}`;
  const reviewId = `var_${params.completionRef}`.slice(0, 128);

  const batch = writeBatch(db);

  // 1. Update viewing session with server receipt
  batch.update(doc(db, 'videoViewingSessions', params.sessionId), {
    status: params.status,
    verifiedForegroundSeconds: params.snapshot.verifiedForegroundSeconds,
    totalElapsedSeconds: params.snapshot.totalElapsedSeconds,
    completionPercent: params.snapshot.playbackProgressPercent,
    videoEnded: params.snapshot.videoEnded,
    tabVisibilityEventsCount: params.snapshot.tabVisibilityEventsCount,
    playbackInterruptionsCount: params.snapshot.playbackInterruptionsCount,
    seekForwardCount: params.snapshot.seekForwardCount,
    seekBackwardCount: params.snapshot.seekBackwardCount,
    speedChangeCount: params.snapshot.speedChangeCount,
    questionsAnsweredCount: params.snapshot.questionsAnsweredCount,
    questionsCorrectCount: params.snapshot.questionsCorrectCount,
    questionsMissedCount: params.snapshot.questionsMissedCount,
    suspiciousScore: params.snapshot.suspiciousScore,
    suspiciousFlags: params.snapshot.suspiciousFlags,
    serverReceiptIssued: true,
    serverValidationPassed: params.serverValidationPassed,
    serverSignature: params.serverSignature,
    completionRef: params.completionRef,
    completedAtIso: params.completedAtIso,
    reviewStatus: 'pending_review',
    updatedAt: serverTimestamp(),
  });

  // 2. Immutable official attendance evidence record
  batch.set(doc(db, 'videoAttendanceRecords', attendanceRecordId), {
    id: attendanceRecordId,
    sessionId: params.sessionId,
    sessionReference: params.sessionReference,
    completionRef: params.completionRef,
    userId: params.userId,
    clientName: params.clientName.slice(0, 120),
    clientEmail: params.clientEmail.slice(0, 160),
    taskId: params.task.id,
    taskTitle: params.task.title.slice(0, 140),
    videoId: (params.task.videoUrl || params.task.id).slice(0, 140),
    status: params.status,
    requiredDurationSeconds: params.snapshot.requiredDurationSeconds,
    totalElapsedSeconds: params.snapshot.totalElapsedSeconds,
    verifiedForegroundSeconds: params.snapshot.verifiedForegroundSeconds,
    playbackProgressPercent: params.snapshot.playbackProgressPercent,
    videoEnded: params.snapshot.videoEnded,
    questionsRequired: params.snapshot.questionsRequired,
    questionsAnswered: params.snapshot.questionsAnsweredCount,
    questionsCorrect: params.snapshot.questionsCorrectCount,
    questionsMissed: params.snapshot.questionsMissedCount,
    tabSwitches: params.snapshot.tabVisibilityEventsCount,
    playbackInterruptions: params.snapshot.playbackInterruptionsCount,
    seekForwardAttempts: params.snapshot.seekForwardCount,
    seekBackwardAttempts: params.snapshot.seekBackwardCount,
    speedChanges: params.snapshot.speedChangeCount,
    suspiciousScore: params.snapshot.suspiciousScore,
    suspiciousFlags: params.snapshot.suspiciousFlags,
    serverValidationPassed: params.serverValidationPassed,
    serverValidationSummary: params.serverValidationSummary.slice(0, 400),
    serverSignature: params.serverSignature,
    reviewStatus: 'pending_review',
    linkedReviewId: reviewId,
    completedAtIso: params.completedAtIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 3. Unique duplicate-safe video completion record (NO auto wallet credit!)
  batch.set(doc(db, 'videoCompletionRecords', completionRecordId), {
    id: completionRecordId,
    completionRef: params.completionRef,
    sessionId: params.sessionId,
    sessionReference: params.sessionReference,
    userId: params.userId,
    clientName: params.clientName.slice(0, 120),
    taskId: params.task.id,
    taskTitle: params.task.title.slice(0, 140),
    videoId: (params.task.videoUrl || params.task.id).slice(0, 140),
    watchDate: todayDateKey(),
    rewardUsd: params.rewardUsd,
    status: params.status,
    reviewStatus: 'pending_review',
    linkedReviewId: reviewId,
    serverSignature: params.serverSignature,
    completedAtIso: params.completedAtIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 4. Submit into existing Video Operations 5-gate review queue (reuses existing payout approval!)
  batch.set(doc(db, 'videoAssessmentReviews', reviewId), {
    id: reviewId,
    assessmentId: params.task.id,
    assessmentTitle: params.task.title.slice(0, 140),
    clientUid: params.userId,
    clientName: params.clientName.slice(0, 120),
    clientEmail: params.clientEmail.slice(0, 160),
    rewardUsd: params.rewardUsd,
    watchedMinutes: Number((params.snapshot.verifiedForegroundSeconds / 60).toFixed(2)),
    suspiciousSeekingCount: params.snapshot.seekForwardCount,
    tabSwitchCount: params.snapshot.tabVisibilityEventsCount,
    checkpointsPassed: params.snapshot.questionsCorrectCount,
    checkpointsTotal: params.snapshot.questionsRequired,
    signatureText: params.completionRef,
    status: 'pending_review',
    gates: {
      durationMet: params.snapshot.verifiedForegroundSeconds >= params.snapshot.requiredDurationSeconds * 0.9,
      foregroundVerified: params.serverValidationPassed,
      videoEnded: params.snapshot.videoEnded,
      checkpointsPassed:
        params.snapshot.questionsCorrectCount >= Math.max(1, params.snapshot.questionsRequired) ||
        params.snapshot.questionsRequired === 0,
      adminApproved: false,
    },
    reviewerNote: `Attendance ref ${params.completionRef} · ${params.status} · Server score ${params.snapshot.suspiciousScore}/100`,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await batch.commit();
  return { reviewId, completionRecordId, attendanceRecordId };
}

export async function loadClientVideoAttendanceHistory(
  userId: string,
): Promise<VideoAttendanceRecord[]> {
  if (!userId) return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'videoAttendanceRecords'),
        where('userId', '==', userId),
        limit(50),
      ),
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<VideoAttendanceRecord, 'id'>) }))
      .sort((a, b) => (b.completedAtIso || '').localeCompare(a.completedAtIso || ''));
  } catch {
    return [];
  }
}

export async function loadAllVideoMonitoringData(): Promise<{
  sessions: VideoViewingSession[];
  attendance: VideoAttendanceRecord[];
  completions: VideoCompletionRecord[];
  alerts: VideoIntegrityAlert[];
  questions: VideoVerificationQuestion[];
}> {
  const [sessSnap, attSnap, compSnap, alertSnap, qSnap] = await Promise.all([
    getDocs(query(collection(db, 'videoViewingSessions'), limit(150))).catch(() => null),
    getDocs(query(collection(db, 'videoAttendanceRecords'), limit(150))).catch(() => null),
    getDocs(query(collection(db, 'videoCompletionRecords'), limit(150))).catch(() => null),
    getDocs(query(collection(db, 'videoIntegrityAlerts'), limit(150))).catch(() => null),
    getDocs(query(collection(db, 'videoVerificationQuestions'), limit(200))).catch(() => null),
  ]);

  const sortByIso = <T extends { createdAt?: { toMillis?: () => number } | null }>(items: T[]) =>
    items.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));

  return {
    sessions: sortByIso(
      sessSnap ? sessSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VideoViewingSession, 'id'>) })) : [],
    ),
    attendance: sortByIso(
      attSnap ? attSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VideoAttendanceRecord, 'id'>) })) : [],
    ),
    completions: sortByIso(
      compSnap ? compSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VideoCompletionRecord, 'id'>) })) : [],
    ),
    alerts: sortByIso(
      alertSnap ? alertSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VideoIntegrityAlert, 'id'>) })) : [],
    ),
    questions: qSnap
      ? qSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VideoVerificationQuestion, 'id'>) }))
      : [],
  };
}

export async function loadSessionDrilldown(sessionId: string): Promise<{
  events: VideoSessionEvent[];
  responses: VideoVerificationResponse[];
}> {
  const [evSnap, resSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'videoSessionEvents'),
        where('sessionId', '==', sessionId),
        limit(200),
      ),
    ).catch(() => null),
    getDocs(
      query(
        collection(db, 'videoVerificationResponses'),
        where('sessionId', '==', sessionId),
        limit(100),
      ),
    ).catch(() => null),
  ]);

  return {
    events: evSnap
      ? evSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<VideoSessionEvent, 'id'>) }))
          .sort((a, b) => (a.clientTimestampIso || '').localeCompare(b.clientTimestampIso || ''))
      : [],
    responses: resSnap
      ? resSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<VideoVerificationResponse, 'id'>) }))
          .sort((a, b) => (a.answeredAt || '').localeCompare(b.answeredAt || ''))
      : [],
  };
}
