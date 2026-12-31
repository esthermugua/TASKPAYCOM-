import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  HelpCircle,
  Loader2,
  Lock,
  Pause,
  Play,
  ShieldCheck,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ATTENDANCE_STATUS_META,
  apiCompleteVideoSession,
  apiRecordVideoEvent,
  apiSendHeartbeat,
  apiStartVideoSession,
  apiSubmitQuestionAnswer,
  extractYouTubeId,
  finalizeVerifiedVideoCompletion,
  isSafeHttpsVideoUrl,
  persistIntegrityAlerts,
  persistSessionEvent,
  persistSessionProgress,
  persistSessionStart,
  persistVerificationResponse,
  type ServerAlertPayload,
  type StartedSessionPayload,
} from '../../lib/videoAttendance';
import { formatDuration, formatMoney } from '../../lib/format';
import type { CurrencyCode } from '../../config/brand';
import type {
  SanitizedVideoQuestion,
  VideoAttendanceStatus,
  VideoEventType,
  VideoTask,
} from '../../types';
import { MediaFrame } from '../MediaFrame';

interface VideoAttendancePlayerProps {
  task: VideoTask;
  userId: string;
  clientName: string;
  clientEmail: string;
  rewardUsd: number;
  currency: CurrencyCode;
  onClose: () => void;
  onCompleted: (completionRef: string, status: VideoAttendanceStatus) => void;
  onToast: (type: 'success' | 'error', text: string) => void;
}

export function VideoAttendancePlayer({
  task,
  userId,
  clientName,
  clientEmail,
  rewardUsd,
  currency,
  onClose,
  onCompleted,
  onToast,
}: VideoAttendancePlayerProps) {
  // Phase: instructions -> active -> completed
  const [phase, setPhase] = useState<'instructions' | 'active' | 'completed'>('instructions');
  const [ackInstructions, setAckInstructions] = useState(false);
  const [ackMonitoring, setAckMonitoring] = useState(false);
  const [starting, setStarting] = useState(false);

  // Authoritative session refs
  const sessionRef = useRef<StartedSessionPayload | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const lastVerifiedTimeRef = useRef(0);
  const lastHeartbeatClientRef = useRef(Date.now());
  const playingRef = useRef(false);
  const videoEndedRef = useRef(false);
  const windowFocusedRef = useRef(true);
  const questionActiveRef = useRef<SanitizedVideoQuestion | null>(null);

  // Reactive HUD state
  const [sessionInfo, setSessionInfo] = useState<StartedSessionPayload | null>(null);
  const [status, setStatus] = useState<VideoAttendanceStatus>('NOT_STARTED');
  const [isPlaying, setIsPlaying] = useState(false);
  const [verifiedSeconds, setVerifiedSeconds] = useState(0);
  const [playbackSeconds, setPlaybackSeconds] = useState(0);
  const [completionPct, setCompletionPct] = useState(0);
  const [videoEnded, setVideoEnded] = useState(false);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [leftScreenNotice, setLeftScreenNotice] = useState(false);
  const [seekNotice, setSeekNotice] = useState('');
  const [speedNotice, setSpeedNotice] = useState('');
  const [tabSwitches, setTabSwitches] = useState(0);
  const [seekAttempts, setSeekAttempts] = useState(0);
  const [graceRemaining, setGraceRemaining] = useState<number | null>(null);
  const [submittingCompletion, setSubmittingCompletion] = useState(false);
  const [completionResult, setCompletionResult] = useState<{
    completionRef: string;
    status: VideoAttendanceStatus;
    summary: string;
    verifiedSeconds: number;
  } | null>(null);

  // Active automated verification question state
  const [activeQuestion, setActiveQuestion] = useState<SanitizedVideoQuestion | null>(null);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [questionSecondsLeft, setQuestionSecondsLeft] = useState<number>(60);
  const [questionFeedback, setQuestionFeedback] = useState<string>('');
  const [answeringQuestion, setAnsweringQuestion] = useState(false);
  const [questionsAnswered, setQuestionsAnswered] = useState(0);

  const allowedSpeed = task.allowedPlaybackSpeed || 1;
  const minWatchPct = task.minWatchPercent || 95;
  const requiredSeconds = task.durationSeconds;
  const directVideoUrl = isSafeHttpsVideoUrl(task.videoUrl) && !extractYouTubeId(task.videoUrl)
    ? task.videoUrl
    : undefined;
  const ytId = extractYouTubeId(task.videoUrl);

  const flushAlertsToFirestore = useCallback(
    async (alerts: ServerAlertPayload[]) => {
      const s = sessionRef.current;
      if (!s || !alerts.length) return;
      try {
        await persistIntegrityAlerts({
          sessionId: s.sessionId,
          sessionReference: s.sessionReference,
          userId,
          clientName,
          clientEmail,
          taskId: task.id,
          taskTitle: task.title,
          alerts,
        });
      } catch {
        // Alert persistence must not crash active playback UI
      }
    },
    [userId, clientName, clientEmail, task.id, task.title],
  );

  const logEvent = useCallback(
    async (eventType: VideoEventType, detail: string) => {
      const s = sessionRef.current;
      if (!s) return;
      const vis: 'visible' | 'hidden' = document.hidden ? 'hidden' : 'visible';
      const pbTime = videoElRef.current?.currentTime ?? lastVerifiedTimeRef.current;
      const pbRate = videoElRef.current?.playbackRate ?? allowedSpeed;
      try {
        const res = await apiRecordVideoEvent({
          sessionId: s.sessionId,
          sessionToken: s.sessionToken,
          eventType,
          detail,
        });
        setTabSwitches(res.tabVisibilityEventsCount);
        setSeekAttempts(res.seekForwardCount);
        if (res.alerts?.length) {
          void flushAlertsToFirestore(res.alerts);
        }
        void persistSessionEvent({
          sessionId: s.sessionId,
          sessionReference: s.sessionReference,
          userId,
          taskId: task.id,
          eventType,
          detail,
          playbackTimeSeconds: pbTime,
          playbackRate: pbRate,
          visibilityState: vis,
          serverTimestampIso: res.serverTimestampIso,
        });
      } catch {
        // Keep UI responsive even during temporary network hiccups
      }
    },
    [allowedSpeed, flushAlertsToFirestore, userId, task.id],
  );

  const pausePlayback = useCallback(
    (reasonEvent?: VideoEventType, reasonDetail?: string) => {
      playingRef.current = false;
      setIsPlaying(false);
      if (videoElRef.current && !videoElRef.current.paused) {
        videoElRef.current.pause();
      }
      if (reasonEvent) {
        void logEvent(reasonEvent, reasonDetail || 'Playback paused');
      }
    },
    [logEvent],
  );

  // Start verified session after instruction & disclosure acknowledgement
  const handleStartSession = async () => {
    if (!ackInstructions || !ackMonitoring) {
      onToast('error', 'Please acknowledge the task instructions and monitoring disclosure first.');
      return;
    }
    setStarting(true);
    try {
      const started = await apiStartVideoSession({
        task,
        instructionsAcknowledged: true,
        monitoringDisclosed: true,
      });
      sessionRef.current = started;
      setSessionInfo(started);
      setStatus('SESSION_ACTIVE');
      setPhase('active');
      lastHeartbeatClientRef.current = Date.now();
      playingRef.current = true;
      setIsPlaying(true);

      await persistSessionStart({
        started,
        userId,
        clientName,
        clientEmail,
        task,
      }).catch(() => undefined);

      void logEvent('session_started', 'Client acknowledged instructions and started viewing session.');
      if (videoElRef.current) {
        videoElRef.current.playbackRate = allowedSpeed;
        void videoElRef.current.play().catch(() => {
          playingRef.current = false;
          setIsPlaying(false);
        });
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not start video session.');
    } finally {
      setStarting(false);
    }
  };

  // Visibility, Focus, and Online/Offline Monitoring
  useEffect(() => {
    if (phase !== 'active') return;

    const handleVisibility = () => {
      if (document.hidden) {
        setLeftScreenNotice(true);
        setStatus('INTERRUPTED');
        setGraceRemaining(sessionRef.current?.gracePeriodSeconds || 60);
        pausePlayback('tab_hidden', 'Browser tab hidden or minimized.');
      } else {
        setLeftScreenNotice(false);
        setGraceRemaining(null);
        if (!questionActiveRef.current) {
          setStatus('SESSION_ACTIVE');
        }
        void logEvent('tab_visible', 'Returned to video task screen.');
      }
    };

    const handleBlur = () => {
      windowFocusedRef.current = false;
      setLeftScreenNotice(true);
      setStatus('INTERRUPTED');
      pausePlayback('window_blur', 'Browser window lost focus.');
    };

    const handleFocus = () => {
      windowFocusedRef.current = true;
      if (!document.hidden) {
        setLeftScreenNotice(false);
        setGraceRemaining(null);
        if (!questionActiveRef.current) {
          setStatus('SESSION_ACTIVE');
        }
        void logEvent('window_focus', 'Browser window regained focus.');
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
      setStatus('INTERRUPTED');
      setGraceRemaining(sessionRef.current?.gracePeriodSeconds || 60);
      pausePlayback('connection_lost', 'Internet connection disconnected.');
    };

    const handleOnline = () => {
      setIsOnline(true);
      setGraceRemaining(null);
      if (!document.hidden && !questionActiveRef.current) {
        setStatus('SESSION_ACTIVE');
      }
      void logEvent('connection_restored', 'Internet connection restored within grace period.');
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [phase, pausePlayback, logEvent]);

  // Grace period countdown while interrupted
  useEffect(() => {
    if (graceRemaining === null || graceRemaining <= 0) return;
    const t = window.setInterval(() => {
      setGraceRemaining((prev) => (prev === null || prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [graceRemaining]);

  // Question countdown timer
  useEffect(() => {
    if (!activeQuestion) return;
    questionActiveRef.current = activeQuestion;
    setQuestionSecondsLeft(activeQuestion.responseWindowSeconds);
    const t = window.setInterval(() => {
      setQuestionSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => {
      window.clearInterval(t);
    };
  }, [activeQuestion]);

  // Server Heartbeat Loop (authoritative foreground timer verification)
  useEffect(() => {
    if (phase !== 'active') return;

    const timer = window.setInterval(() => {
      const s = sessionRef.current;
      if (!s) return;

      const now = Date.now();
      const deltaSec = Math.max(0, (now - lastHeartbeatClientRef.current) / 1000);
      lastHeartbeatClientRef.current = now;

      const isVis = !document.hidden;
      const isFocused = windowFocusedRef.current && document.hasFocus();
      const pbTime = videoElRef.current
        ? videoElRef.current.currentTime
        : playbackSeconds;
      const pbRate = videoElRef.current ? videoElRef.current.playbackRate : allowedSpeed;

      // Advance guided fallback playback pointer locally only when truly active
      if (!directVideoUrl && playingRef.current && isVis && isFocused && !questionActiveRef.current && navigator.onLine) {
        setPlaybackSeconds((prev) => {
          const next = Math.min(requiredSeconds, prev + deltaSec);
          lastVerifiedTimeRef.current = Math.max(lastVerifiedTimeRef.current, next);
          if (next >= requiredSeconds && !videoEndedRef.current) {
            videoEndedRef.current = true;
            setVideoEnded(true);
            playingRef.current = false;
            setIsPlaying(false);
            void logEvent('playback_ended', 'Video playback reached the end.');
          }
          return next;
        });
      }

      if (!navigator.onLine) return;

      void apiSendHeartbeat({
        sessionId: s.sessionId,
        sessionToken: s.sessionToken,
        visibilityState: isVis ? 'visible' : 'hidden',
        windowFocused: isFocused,
        isPlaying: playingRef.current,
        playbackTimeSeconds: pbTime,
        playbackRate: pbRate,
        deltaSeconds: deltaSec,
        videoEnded: videoEndedRef.current,
      })
        .then((res) => {
          setVerifiedSeconds(res.verifiedForegroundSeconds);
          setCompletionPct(res.completionPercent);
          setStatus(res.status);

          if (res.alerts?.length) {
            void flushAlertsToFirestore(res.alerts);
          }

          if (res.question && !questionActiveRef.current) {
            questionActiveRef.current = res.question;
            setActiveQuestion(res.question);
            setSelectedOption(null);
            setQuestionFeedback('');
            pausePlayback('question_presented', `Participation question presented: ${res.question.id}`);
          } else if (!res.question && questionActiveRef.current) {
            questionActiveRef.current = null;
            setActiveQuestion(null);
          }

          // Periodically sync compact session snapshot to Firestore
          if (Math.round(res.verifiedForegroundSeconds) % 6 === 0) {
            void persistSessionProgress(s.sessionId, {
              status: res.status,
              lastHeartbeatAtIso: res.serverTimestampIso,
              totalElapsedSeconds: res.totalElapsedSeconds,
              verifiedForegroundSeconds: res.verifiedForegroundSeconds,
              playbackProgressSeconds: pbTime,
              completionPercent: res.completionPercent,
              videoEnded: videoEndedRef.current,
              suspiciousScore: res.suspiciousScore,
              suspiciousFlags: res.suspiciousFlags,
            }).catch(() => undefined);
          }
        })
        .catch(() => {
          // Temporary heartbeat failure keeps session intact until connectivity returns
        });
    }, 2000);

    return () => window.clearInterval(timer);
  }, [phase, allowedSpeed, directVideoUrl, requiredSeconds, playbackSeconds, flushAlertsToFirestore, logEvent, pausePlayback]);

  // Controlled HTML5 video element handlers (prevent forward seek + lock speed)
  const handleVideoSeeking = () => {
    const el = videoElRef.current;
    if (!el) return;
    if (el.currentTime > lastVerifiedTimeRef.current + 1.5) {
      el.currentTime = lastVerifiedTimeRef.current;
      setSeekNotice('Forward skipping is disabled during verified viewing tasks.');
      void logEvent('seek_forward_blocked', 'Attempted to seek ahead past verified position.');
      window.setTimeout(() => setSeekNotice(''), 3500);
    } else if (el.currentTime < lastVerifiedTimeRef.current - 2) {
      void logEvent('seek_backward', 'Rewound video to review previous content.');
    }
  };

  const handleVideoTimeUpdate = () => {
    const el = videoElRef.current;
    if (!el) return;
    if (!el.seeking && el.currentTime <= lastVerifiedTimeRef.current + 2.5) {
      lastVerifiedTimeRef.current = Math.max(lastVerifiedTimeRef.current, el.currentTime);
    }
    setPlaybackSeconds(el.currentTime);
  };

  const handleVideoRateChange = () => {
    const el = videoElRef.current;
    if (!el) return;
    if (Math.abs(el.playbackRate - allowedSpeed) > 0.05) {
      const attempted = el.playbackRate;
      el.playbackRate = allowedSpeed;
      setSpeedNotice(`Playback speed reset to approved ${allowedSpeed}x.`);
      void logEvent('speed_change', `Attempted playback speed ${attempted.toFixed(2)}x (reset to ${allowedSpeed}x).`);
      window.setTimeout(() => setSpeedNotice(''), 3500);
    }
  };

  const handleVideoEnded = () => {
    videoEndedRef.current = true;
    setVideoEnded(true);
    playingRef.current = false;
    setIsPlaying(false);
    void logEvent('playback_ended', 'Direct video reached actual end.');
  };

  const togglePlay = () => {
    if (activeQuestion) return;
    if (playingRef.current) {
      pausePlayback('playback_paused', 'Client paused playback.');
      return;
    }
    if (document.hidden || !navigator.onLine) return;
    playingRef.current = true;
    setIsPlaying(true);
    setLeftScreenNotice(false);
    setGraceRemaining(null);
    if (videoElRef.current) {
      videoElRef.current.playbackRate = allowedSpeed;
      void videoElRef.current.play().catch(() => {
        playingRef.current = false;
        setIsPlaying(false);
      });
    }
    void logEvent('playback_resumed', 'Client resumed playback.');
  };

  // Answer automated verification question
  const handleSubmitAnswer = async () => {
    const s = sessionRef.current;
    if (!s || !activeQuestion || selectedOption === null) return;
    setAnsweringQuestion(true);
    try {
      const res = await apiSubmitQuestionAnswer({
        sessionId: s.sessionId,
        sessionToken: s.sessionToken,
        questionId: activeQuestion.id,
        selectedIndex: selectedOption,
      });

      setQuestionFeedback(res.feedback);
      if (res.alerts?.length) {
        void flushAlertsToFirestore(res.alerts);
      }

      void persistVerificationResponse({
        sessionId: s.sessionId,
        sessionReference: s.sessionReference,
        userId,
        taskId: task.id,
        questionId: activeQuestion.id,
        prompt: activeQuestion.prompt,
        selectedIndex: selectedOption,
        isCorrect: res.correct,
        responseTimeSeconds: res.responseTimeSeconds,
        attemptNumber: res.attemptNumber,
        timedOut: res.timedOut,
        feedback: res.feedback,
      }).catch(() => undefined);

      if (!res.retryAllowed) {
        setQuestionsAnswered((n) => n + 1);
        questionActiveRef.current = null;
        window.setTimeout(() => {
          setActiveQuestion(null);
          setSelectedOption(null);
          setQuestionFeedback('');
          setStatus('SESSION_ACTIVE');
        }, 1200);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to submit response.');
    } finally {
      setAnsweringQuestion(false);
    }
  };

  // Complete & submit for existing approval workflow (NO auto wallet credit!)
  const handleCompleteTask = async () => {
    const s = sessionRef.current;
    if (!s) return;
    setSubmittingCompletion(true);
    try {
      const res = await apiCompleteVideoSession({
        sessionId: s.sessionId,
        sessionToken: s.sessionToken,
        videoEnded: videoEndedRef.current,
      });

      if (res.status === 'VERIFICATION_REQUIRED' && res.question) {
        questionActiveRef.current = res.question;
        setActiveQuestion(res.question);
        setSelectedOption(null);
        setQuestionFeedback('');
        setStatus('VERIFICATION_REQUIRED');
        onToast('error', res.error || 'Complete the final verification check first.');
        return;
      }

      if (res.alerts?.length) {
        void flushAlertsToFirestore(res.alerts);
      }

      await finalizeVerifiedVideoCompletion({
        sessionId: s.sessionId,
        sessionReference: s.sessionReference,
        userId,
        clientName,
        clientEmail,
        task,
        rewardUsd,
        completionRef: res.completionRef,
        serverSignature: res.serverSignature,
        serverValidationPassed: res.serverValidationPassed,
        serverValidationSummary: res.serverValidationSummary,
        status: res.status,
        completedAtIso: res.completedAtIso,
        snapshot: {
          totalElapsedSeconds: res.sessionSnapshot.totalElapsedSeconds,
          verifiedForegroundSeconds: res.sessionSnapshot.verifiedForegroundSeconds,
          requiredDurationSeconds: res.sessionSnapshot.requiredDurationSeconds,
          playbackProgressPercent: res.sessionSnapshot.playbackProgressPercent,
          videoEnded: res.sessionSnapshot.videoEnded,
          questionsRequired: res.sessionSnapshot.questionsRequired,
          questionsAnsweredCount: res.sessionSnapshot.questionsAnsweredCount,
          questionsCorrectCount: res.sessionSnapshot.questionsCorrectCount,
          questionsMissedCount: res.sessionSnapshot.questionsMissedCount,
          tabVisibilityEventsCount: res.sessionSnapshot.tabVisibilityEventsCount,
          playbackInterruptionsCount: res.sessionSnapshot.playbackInterruptionsCount,
          seekForwardCount: res.sessionSnapshot.seekForwardCount,
          seekBackwardCount: res.sessionSnapshot.seekBackwardCount,
          speedChangeCount: res.sessionSnapshot.speedChangeCount,
          suspiciousScore: res.sessionSnapshot.suspiciousScore,
          suspiciousFlags: res.sessionSnapshot.suspiciousFlags,
        },
      });

      setCompletionResult({
        completionRef: res.completionRef,
        status: res.status,
        summary: res.serverValidationSummary,
        verifiedSeconds: res.sessionSnapshot.verifiedForegroundSeconds,
      });
      setStatus(res.status);
      setPhase('completed');
      onCompleted(res.completionRef, res.status);
      onToast(
        'success',
        `Attendance verified (${res.completionRef}) and submitted for review.`,
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to finalize viewing session.');
    } finally {
      setSubmittingCompletion(false);
    }
  };

  const canFinish =
    verifiedSeconds >= Math.floor(requiredSeconds * (minWatchPct / 100)) &&
    videoEnded &&
    !activeQuestion;

  const statusMeta = ATTENDANCE_STATUS_META[status];

  return (
    <div className="fixed inset-0 z-50 bg-[#050A12]/90 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="video-attendance-title"
        className="w-full max-w-4xl glass-panel rounded-2xl border border-white/[0.1] overflow-hidden my-auto"
      >
        {/* Header Bar */}
        <div className="px-5 py-4 bg-[#070D19]/90 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold tracking-wider uppercase text-[#00D98B]">
                VIDEO TASK: {phase === 'active' ? 'ACTIVE' : phase === 'completed' ? 'SUBMITTED' : 'READY'}
              </span>
              <span className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md border ${statusMeta.tone}`}>
                {statusMeta.label}
              </span>
              {sessionInfo && (
                <span className="text-[10px] font-mono text-[#64748B]">
                  Ref: {sessionInfo.sessionReference}
                </span>
              )}
            </div>
            <h2
              id="video-attendance-title"
              className="text-base sm:text-lg font-semibold text-[#F8FAFC] truncate mt-0.5"
            >
              {task.title}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close video task"
            className="p-2 rounded-xl bg-white/[0.05] text-[#CBD5E1] hover:text-[#F8FAFC] hover:bg-white/[0.1] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* PHASE 1: PRE-START INSTRUCTIONS & PRIVACY DISCLOSURE */}
        {phase === 'instructions' && (
          <div className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2 space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-[#38BDF8]">
                  {task.brand} · {task.category}
                </p>
                <p className="text-sm text-[#CBD5E1] leading-relaxed">
                  {task.description}
                </p>
                {task.instructions && (
                  <div className="rounded-xl bg-[#08101E] border border-white/[0.08] p-4 text-xs text-[#CBD5E1] leading-relaxed">
                    <p className="font-semibold text-[#F8FAFC] mb-1">Viewing Instructions</p>
                    {task.instructions}
                  </div>
                )}
              </div>
              <div className="rounded-xl bg-[#08101E] border border-white/[0.08] p-4 space-y-2.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#94A3B8]">Required Duration</span>
                  <span className="font-semibold text-[#F8FAFC] tabular-nums">{formatDuration(requiredSeconds)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#94A3B8]">Approved Speed</span>
                  <span className="font-semibold text-[#F8FAFC]">{allowedSpeed}x</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#94A3B8]">Min. Watch Progress</span>
                  <span className="font-semibold text-[#F8FAFC]">{minWatchPct}%</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#94A3B8]">Task Reward (on approval)</span>
                  <span className="font-semibold text-[#00D98B] tabular-nums">+{formatMoney(rewardUsd, currency)}</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-1">
                <p className="font-semibold text-[#F8FAFC]">Participation Requirements</p>
                <p className="text-[#94A3B8] leading-relaxed">
                  {task.participationRequirements || 'Remain on the video screen with playback active at the approved speed. Paused or background time is not counted.'}
                </p>
              </div>
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-1">
                <p className="font-semibold text-[#F8FAFC]">Verification Requirements</p>
                <p className="text-[#94A3B8] leading-relaxed">
                  Occasional participation questions may appear during playback. Your viewing timer pauses until you respond.
                </p>
              </div>
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-1">
                <p className="font-semibold text-[#F8FAFC]">Completion Conditions</p>
                <p className="text-[#94A3B8] leading-relaxed">
                  {task.completionConditions || 'Reach the actual end of the video, pass server-side checks, and answer required prompts. Rewards are credited only after review approval.'}
                </p>
              </div>
            </div>

            {/* Honest Privacy Disclosure */}
            <div className="rounded-xl bg-[#38BDF8]/8 border border-[#38BDF8]/25 p-4 flex items-start gap-3 text-xs text-[#CBD5E1]">
              <ShieldCheck className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-[#F8FAFC]">Participation Monitoring &amp; Privacy Disclosure</p>
                <p className="text-[#94A3B8] leading-relaxed">
                  TASKPAY.COM records browser visibility, window focus, playback progress, seeking/speed events, and verification responses to establish attendance evidence. We never activate your webcam, microphone, or screen recording, and this system does not claim to prove continuous physical eye contact.
                </p>
              </div>
            </div>

            <div className="space-y-2.5 text-xs text-[#CBD5E1]">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ackInstructions}
                  onChange={(e) => setAckInstructions(e.target.checked)}
                  className="mt-0.5 accent-[#00D98B]"
                />
                <span>I have read and understood the viewing instructions, required duration, and completion conditions.</span>
              </label>
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ackMonitoring}
                  onChange={(e) => setAckMonitoring(e.target.checked)}
                  className="mt-0.5 accent-[#00D98B]"
                />
                <span>I acknowledge that browser visibility, playback events, and verification answers will be logged for attendance review.</span>
              </label>
            </div>

            <div className="flex justify-end gap-3 pt-2 border-t border-white/[0.08]">
              <button
                type="button"
                onClick={onClose}
                className="glass-btn px-4 py-2.5 rounded-xl text-xs font-medium text-[#CBD5E1] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!ackInstructions || !ackMonitoring || starting}
                onClick={() => void handleStartSession()}
                className="cta-emerald-glow inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-[#00D98B] hover:bg-[#0BE897] disabled:opacity-45 text-[#050A12] cursor-pointer"
              >
                {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current" />}
                {starting ? 'Initializing Verified Session...' : 'Start Verified Viewing Session'}
              </button>
            </div>
          </div>
        )}

        {/* PHASE 2: ACTIVE VERIFIED VIEWING SESSION */}
        {phase === 'active' && (
          <div className="space-y-4 pb-5">
            {/* Pause / Tab-Leave Warning Banner */}
            {leftScreenNotice && (
              <div
                role="alert"
                className="mx-5 mt-4 rounded-xl bg-amber-500/15 border border-amber-500/40 px-4 py-3 flex items-start gap-3 text-xs text-amber-200"
              >
                <EyeOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                <div>
                  <p className="font-semibold">
                    Your verified viewing session has been paused. Return to the video screen to continue your task.
                  </p>
                  {graceRemaining !== null && (
                    <p className="text-[11px] text-amber-300/80 mt-0.5">
                      Reconnection grace window: {graceRemaining}s remaining. Legitimate progress is preserved.
                    </p>
                  )}
                </div>
              </div>
            )}

            {(seekNotice || speedNotice) && (
              <div className="mx-5 rounded-xl bg-rose-500/12 border border-rose-500/35 px-4 py-2 text-xs text-rose-200 flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{seekNotice || speedNotice}</span>
              </div>
            )}

            {/* Video Stage */}
            <div className="relative aspect-video bg-[#080F1B] mx-5 mt-4 rounded-xl overflow-hidden border border-white/[0.1]">
              {directVideoUrl ? (
                <video
                  ref={videoElRef}
                  src={directVideoUrl}
                  playsInline
                  controls
                  controlsList="nodownload noplaybackrate"
                  disablePictureInPicture
                  onSeeking={handleVideoSeeking}
                  onTimeUpdate={handleVideoTimeUpdate}
                  onRateChange={handleVideoRateChange}
                  onEnded={handleVideoEnded}
                  onPlay={() => {
                    if (!activeQuestion && !document.hidden) {
                      playingRef.current = true;
                      setIsPlaying(true);
                    } else {
                      videoElRef.current?.pause();
                    }
                  }}
                  onPause={() => {
                    if (playingRef.current) {
                      pausePlayback('playback_paused', 'Video element paused.');
                    }
                  }}
                  className="w-full h-full object-contain bg-black"
                />
              ) : ytId ? (
                <iframe
                  title={task.title}
                  src={`https://www.youtube-nocookie.com/embed/${ytId}?rel=0&modestbranding=1&disablekb=1`}
                  className="w-full h-full"
                  allow="encrypted-media; picture-in-picture"
                  sandbox="allow-scripts allow-same-origin allow-presentation"
                />
              ) : (
                <>
                  <MediaFrame
                    src={task.thumbnailUrl}
                    alt={task.title}
                    className={`w-full h-full object-cover transition-transform duration-1000 ${isPlaying ? 'scale-105' : 'scale-100 opacity-80'}`}
                    fallbackTitle={task.title}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#050A12]/90 via-[#050A12]/25 to-[#050A12]/40 flex flex-col justify-end p-5">
                    <p className="text-xs text-[#CBD5E1]/90 max-w-lg">
                      {task.description}
                    </p>
                    <p className="text-[11px] text-[#00D98B] mt-1 font-medium">
                      Guided campaign preview · Verified foreground playback active
                    </p>
                  </div>
                </>
              )}

              {/* Automated Verification Question Overlay */}
              {activeQuestion && (
                <div className="absolute inset-0 bg-[#050A12]/92 backdrop-blur-md flex items-center justify-center p-4 z-20">
                  <div className="w-full max-w-lg rounded-2xl bg-[#0B1526] border border-[#38BDF8]/40 p-5 space-y-4 shadow-2xl">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <HelpCircle className="w-4 h-4 text-[#38BDF8]" />
                        <span className="text-xs font-semibold uppercase tracking-wider text-[#38BDF8]">
                          Participation Verification Check
                        </span>
                      </div>
                      <span className="text-xs font-mono text-amber-300 tabular-nums">
                        {questionSecondsLeft}s left
                      </span>
                    </div>

                    <p className="text-sm font-medium text-[#F8FAFC] leading-relaxed">
                      {activeQuestion.prompt}
                    </p>

                    <div className="space-y-2" role="radiogroup" aria-label="Verification options">
                      {activeQuestion.options.map((opt, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setSelectedOption(idx)}
                          className={`w-full text-left rounded-xl px-4 py-2.5 text-xs border transition cursor-pointer ${
                            selectedOption === idx
                              ? 'bg-[#00D98B]/18 border-[#00D98B] text-[#F8FAFC] font-medium'
                              : 'bg-white/[0.04] border-white/[0.1] text-[#CBD5E1] hover:border-white/[0.25]'
                          }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>

                    {questionFeedback && (
                      <p className="text-xs text-[#7DD3FC] bg-[#38BDF8]/10 border border-[#38BDF8]/25 rounded-lg px-3 py-2">
                        {questionFeedback}
                      </p>
                    )}

                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[11px] text-[#64748B]">
                        Viewing timer is paused until you respond.
                      </span>
                      <button
                        type="button"
                        disabled={selectedOption === null || answeringQuestion}
                        onClick={() => void handleSubmitAnswer()}
                        className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#00D98B] text-[#050A12] disabled:opacity-40 cursor-pointer"
                      >
                        {answeringQuestion ? 'Checking...' : 'Submit Answer'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Live Attendance Telemetry Grid */}
            <div className="px-5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl bg-[#08101E] border border-white/[0.08] p-3">
                <p className="text-[10px] uppercase tracking-wider text-[#64748B]">Verified Viewing Time</p>
                <p className="text-base font-bold text-[#00D98B] tabular-nums mt-0.5">
                  {formatDuration(Math.round(verifiedSeconds))} / {formatDuration(requiredSeconds)}
                </p>
              </div>
              <div className="rounded-xl bg-[#08101E] border border-white/[0.08] p-3">
                <p className="text-[10px] uppercase tracking-wider text-[#64748B]">Playback Progress</p>
                <p className="text-base font-bold text-[#F8FAFC] tabular-nums mt-0.5">
                  {completionPct}% {videoEnded ? '· Ended' : ''}
                </p>
              </div>
              <div className="rounded-xl bg-[#08101E] border border-white/[0.08] p-3">
                <p className="text-[10px] uppercase tracking-wider text-[#64748B]">Verification Checks</p>
                <p className="text-sm font-semibold text-[#F8FAFC] mt-0.5">
                  {activeQuestion
                    ? 'Response Required'
                    : questionsAnswered > 0
                      ? `${questionsAnswered} Answered`
                      : 'Awaiting next check'}
                </p>
              </div>
              <div className="rounded-xl bg-[#08101E] border border-white/[0.08] p-3">
                <p className="text-[10px] uppercase tracking-wider text-[#64748B]">Connection &amp; Integrity</p>
                <p className="text-sm font-semibold mt-0.5 flex items-center gap-1.5">
                  {isOnline ? (
                    <span className="inline-flex items-center gap-1 text-[#00D98B]">
                      <Wifi className="w-3.5 h-3.5" /> Online
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-amber-300">
                      <WifiOff className="w-3.5 h-3.5" /> Offline
                    </span>
                  )}
                  <span className="text-[10px] text-[#64748B]">
                    · {tabSwitches} tabs · {seekAttempts} seeks
                  </span>
                </p>
              </div>
            </div>

            {/* Progress Bar */}
            <div className="px-5">
              <div className="h-2 bg-white/[0.1] rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#00D98B] to-[#38BDF8] transition-all duration-300"
                  style={{ width: `${completionPct}%` }}
                />
              </div>
            </div>

            {/* Controls Footer */}
            <div className="px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-white/[0.08]">
              <div className="flex items-center gap-2 text-xs text-[#94A3B8]">
                {leftScreenNotice ? (
                  <EyeOff className="w-3.5 h-3.5 text-amber-300" />
                ) : (
                  <Eye className="w-3.5 h-3.5 text-[#00D98B]" />
                )}
                <span>
                  Approved speed {allowedSpeed}x · No auto-credit until authorized review
                </span>
              </div>

              <div className="flex items-center gap-2.5">
                {!videoEnded && (
                  <button
                    type="button"
                    disabled={Boolean(activeQuestion)}
                    onClick={togglePlay}
                    className="glass-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-[#F8FAFC] cursor-pointer disabled:opacity-40"
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {isPlaying ? 'Pause' : 'Resume'}
                  </button>
                )}

                <button
                  type="button"
                  disabled={!canFinish || submittingCompletion}
                  onClick={() => void handleCompleteTask()}
                  className="cta-emerald-glow inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-semibold bg-[#00D98B] hover:bg-[#0BE897] disabled:bg-white/[0.08] disabled:text-[#64748B] disabled:shadow-none text-[#050A12] cursor-pointer"
                >
                  {submittingCompletion ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : canFinish ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <Lock className="w-3.5 h-3.5" />
                  )}
                  {submittingCompletion
                    ? 'Validating on Server...'
                    : canFinish
                      ? 'Submit Verified Attendance'
                      : `${Math.max(0, Math.round(requiredSeconds - verifiedSeconds))}s remaining`}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PHASE 3: VERIFIED ATTENDANCE SUBMITTED TO REVIEW WORKFLOW */}
        {phase === 'completed' && completionResult && (
          <div className="p-8 text-center space-y-5">
            <div className="w-14 h-14 rounded-2xl bg-[#00D98B]/15 border border-[#00D98B]/30 text-[#00D98B] flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <div className="space-y-2 max-w-lg mx-auto">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
                Attendance Status: {ATTENDANCE_STATUS_META[completionResult.status].label}
              </p>
              <h3 className="text-xl font-bold text-[#F8FAFC]">
                Verified Session Submitted for Review
              </h3>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                {completionResult.summary}
              </p>
            </div>

            <div className="max-w-md mx-auto rounded-xl bg-[#08101E] border border-white/[0.08] p-4 text-xs space-y-2 text-left">
              <div className="flex justify-between">
                <span className="text-[#94A3B8]">Completion Reference</span>
                <span className="font-mono text-[#00D98B]">{completionResult.completionRef}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#94A3B8]">Verified Foreground Time</span>
                <span className="font-semibold text-[#F8FAFC] tabular-nums">
                  {formatDuration(completionResult.verifiedSeconds)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#94A3B8]">Wallet Credit Status</span>
                <span className="font-semibold text-amber-300">Pending Review Approval</span>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="cta-emerald-glow px-6 py-2.5 rounded-xl text-xs font-semibold bg-[#00D98B] text-[#050A12] cursor-pointer"
            >
              Return to Video Tasks
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
