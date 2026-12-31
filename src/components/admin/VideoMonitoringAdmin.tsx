import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  Flag,
  HelpCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { makeId } from '../../lib/format';
import {
  ATTENDANCE_STATUS_META,
  apiGenerateQuestionsFromTranscript,
  apiRegisterQuestionBank,
  loadAllVideoMonitoringData,
  loadSessionDrilldown,
} from '../../lib/videoAttendance';
import type {
  VideoAttendanceRecord,
  VideoCompletionRecord,
  VideoIntegrityAlert,
  VideoSessionEvent,
  VideoTask,
  VideoVerificationQuestion,
  VideoVerificationResponse,
  VideoViewingSession,
} from '../../types';

type SubView = 'sessions' | 'attendance' | 'alerts' | 'questions';

interface VideoMonitoringAdminProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  onNavigateCompliance?: () => void;
}

export function VideoMonitoringAdmin({ onToast, onNavigateCompliance }: VideoMonitoringAdminProps) {
  const { firebaseUser } = useAuth();
  const [subView, setSubView] = useState<SubView>('sessions');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const [sessions, setSessions] = useState<VideoViewingSession[]>([]);
  const [attendance, setAttendance] = useState<VideoAttendanceRecord[]>([]);
  const [completions, setCompletions] = useState<VideoCompletionRecord[]>([]);
  const [alerts, setAlerts] = useState<VideoIntegrityAlert[]>([]);
  const [questions, setQuestions] = useState<VideoVerificationQuestion[]>([]);
  const [tasks, setTasks] = useState<VideoTask[]>([]);

  const [selectedSession, setSelectedSession] = useState<VideoViewingSession | null>(null);
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillEvents, setDrillEvents] = useState<VideoSessionEvent[]>([]);
  const [drillResponses, setDrillResponses] = useState<VideoVerificationResponse[]>([]);
  const [decisionNote, setDecisionNote] = useState('');
  const [acting, setActing] = useState(false);

  // Question Bank state
  const [qTaskId, setQTaskId] = useState('');
  const [qPrompt, setQPrompt] = useState('');
  const [qOptions, setQOptions] = useState(['', '', '', '']);
  const [qCorrectIndex, setQCorrectIndex] = useState(0);
  const [qExplanation, setQExplanation] = useState('');
  const [qWindowSec, setQWindowSec] = useState(45);
  const [transcript, setTranscript] = useState('');
  const [genCount, setGenCount] = useState(2);
  const [generating, setGenerating] = useState(false);
  const [savingQ, setSavingQ] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [mon, taskSnap] = await Promise.all([
        loadAllVideoMonitoringData(),
        getDocs(query(collection(db, 'videoTasks'), limit(100))).catch(() => null),
      ]);
      setSessions(mon.sessions);
      setAttendance(mon.attendance);
      setCompletions(mon.completions);
      setAlerts(mon.alerts);
      setQuestions(mon.questions);
      const taskRows = taskSnap
        ? taskSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VideoTask, 'id'>) }))
        : [];
      setTasks(taskRows);
      setQTaskId((prev) => prev || taskRows[0]?.id || '');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to load video monitoring data.');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const metrics = useMemo(() => {
    const active = sessions.filter((s) => s.status === 'SESSION_ACTIVE').length;
    const completed = sessions.filter((s) => s.status === 'COMPLETED').length;
    const interrupted = sessions.filter((s) => s.status === 'INTERRUPTED').length;
    const failed = sessions.filter((s) => s.status === 'FAILED').length;
    const reviewReq = sessions.filter((s) => s.status === 'REVIEW_REQUIRED').length;
    const suspicious = sessions.filter((s) => s.suspiciousScore >= 35).length;
    const openAlerts = alerts.filter((a) => a.status === 'open').length;
    return { active, completed, interrupted, failed, reviewReq, suspicious, openAlerts };
  }, [sessions, alerts]);

  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessions.filter((s) => {
      if (statusFilter === 'SUSPICIOUS' && s.suspiciousScore < 35) return false;
      if (statusFilter !== 'ALL' && statusFilter !== 'SUSPICIOUS' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.sessionReference?.toLowerCase().includes(q) ||
        s.clientName?.toLowerCase().includes(q) ||
        s.clientEmail?.toLowerCase().includes(q) ||
        s.taskTitle?.toLowerCase().includes(q)
      );
    });
  }, [sessions, search, statusFilter]);

  const filteredAttendance = useMemo(() => {
    const q = search.trim().toLowerCase();
    return attendance.filter((a) => {
      if (statusFilter !== 'ALL' && statusFilter !== 'SUSPICIOUS' && a.status !== statusFilter) return false;
      if (!q) return true;
      return (
        a.completionRef?.toLowerCase().includes(q) ||
        a.clientName?.toLowerCase().includes(q) ||
        a.taskTitle?.toLowerCase().includes(q)
      );
    });
  }, [attendance, search, statusFilter]);

  const openDrilldown = async (session: VideoViewingSession) => {
    setSelectedSession(session);
    setDecisionNote(session.reviewerNote || '');
    setDrillLoading(true);
    try {
      const data = await loadSessionDrilldown(session.id);
      setDrillEvents(data.events);
      setDrillResponses(data.responses);
    } finally {
      setDrillLoading(false);
    }
  };

  const applySessionDecision = async (nextStatus: 'REVIEW_REQUIRED' | 'COMPLETED' | 'FAILED', reviewStatus: 'under_investigation' | 'approved' | 'rejected') => {
    if (!selectedSession || !firebaseUser) return;
    if ((reviewStatus === 'rejected') && !decisionNote.trim()) {
      onToast('error', 'Please document a reason before rejecting a completion.');
      return;
    }
    setActing(true);
    try {
      const note = decisionNote.trim() || `Reviewed by ${firebaseUser.email}`;
      await updateDoc(doc(db, 'videoViewingSessions', selectedSession.id), {
        status: nextStatus,
        reviewStatus,
        reviewerNote: note.slice(0, 400),
        updatedAt: serverTimestamp(),
      });

      const matchingAtt = attendance.find((a) => a.sessionId === selectedSession.id);
      if (matchingAtt) {
        await updateDoc(doc(db, 'videoAttendanceRecords', matchingAtt.id), {
          status: nextStatus,
          reviewStatus,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }

      const matchingComp = completions.find((c) => c.sessionId === selectedSession.id);
      if (matchingComp) {
        await updateDoc(doc(db, 'videoCompletionRecords', matchingComp.id), {
          status: nextStatus,
          reviewStatus,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }

      if (matchingAtt?.linkedReviewId) {
        await updateDoc(doc(db, 'videoAssessmentReviews', matchingAtt.linkedReviewId), {
          status:
            reviewStatus === 'approved'
              ? 'approved_pending_credit'
              : reviewStatus === 'rejected'
                ? 'rejected'
                : 'under_review',
          reviewerNote: note.slice(0, 400),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }

      onToast(
        'success',
        reviewStatus === 'approved'
          ? 'Session marked verified. Complete final payout inside Video Reviews.'
          : reviewStatus === 'rejected'
            ? 'Completion rejected with documented reason.'
            : 'Session marked under investigation.',
      );
      setSelectedSession(null);
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update session.');
    } finally {
      setActing(false);
    }
  };

  const bridgeAlertToCompliance = async (alert: VideoIntegrityAlert) => {
    if (!firebaseUser) return;
    setActing(true);
    try {
      const nowIso = new Date().toISOString();
      const compAlertId = `al_vid_${alert.id}`.slice(0, 128);
      const caseId = `fc_vid_${alert.id}`.slice(0, 128);
      const caseRef = `TASKPAY-VID-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-6)}`;
      const priority = alert.severity === 'high' ? 'HIGH' : alert.severity === 'medium' ? 'MEDIUM' : 'LOW';

      await setDoc(doc(db, 'complianceAlerts', compAlertId), {
        id: compAlertId,
        idempotencyKey: compAlertId,
        caseId,
        caseReference: caseRef,
        clientUid: alert.userId,
        clientName: alert.clientName,
        clientEmail: alert.clientEmail,
        priority,
        category: 'Video Integrity',
        title: `Video Integrity: ${alert.alertType.replace(/_/g, ' ')}`,
        reason: alert.detail,
        ruleId: 'TP-VID-001',
        ruleVersion: 'v1.0',
        evidenceRef: `videoViewingSessions/${alert.sessionId}`,
        sourceModule: 'video_monitoring',
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await setDoc(doc(db, 'fraudCases', caseId), {
        id: caseId,
        caseReference: caseRef,
        idempotencyKey: caseId,
        caseType: 'video_integrity',
        clientUid: alert.userId,
        clientName: alert.clientName,
        clientEmail: alert.clientEmail,
        priority,
        status: 'AWAITING_ADMIN_REVIEW',
        triggeringEvent: 'video_integrity_alert',
        ruleId: 'TP-VID-001',
        ruleVersion: 'v1.0',
        ruleTitle: `Video Integrity: ${alert.alertType.replace(/_/g, ' ')}`,
        screeningExplanation: `${alert.detail} — Evidence: ${alert.evidenceSummary}`,
        evidenceRefs: [`videoViewingSessions/${alert.sessionId}`, `videoIntegrityAlerts/${alert.id}`],
        autoRestrictionApplied: false,
        restrictedFunctions: [],
        previousAccountStatus: 'ACTIVE',
        currentAccountStatus: 'UNDER_REVIEW',
        clientVisibleSummary: 'A recent video task session is under routine verification review.',
        detectedAtIso: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await updateDoc(doc(db, 'videoIntegrityAlerts', alert.id), {
        status: 'investigating',
        investigatedBy: firebaseUser.email || firebaseUser.uid,
        resolutionNote: `Escalated to Policy & Compliance Centre (${caseRef}).`,
        updatedAt: serverTimestamp(),
      });

      onToast('success', `Escalated to Policy & Compliance Centre as ${caseRef}.`);
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not escalate alert.');
    } finally {
      setActing(false);
    }
  };

  const resolveVideoAlert = async (alert: VideoIntegrityAlert, status: 'resolved' | 'dismissed') => {
    if (!firebaseUser) return;
    try {
      await updateDoc(doc(db, 'videoIntegrityAlerts', alert.id), {
        status,
        investigatedBy: firebaseUser.email || firebaseUser.uid,
        resolutionNote: `Marked ${status} by administrator.`,
        updatedAt: serverTimestamp(),
      });
      onToast('success', `Alert marked ${status}.`);
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update alert.');
    }
  };

  const saveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = qOptions.map((o) => o.trim()).filter(Boolean);
    if (!qTaskId || !qPrompt.trim() || cleaned.length < 2) {
      onToast('error', 'Select a video task, enter a prompt, and provide at least 2 options.');
      return;
    }
    const safeIdx = Math.min(Math.max(0, qCorrectIndex), cleaned.length - 1);
    setSavingQ(true);
    try {
      const id = makeId('vvq');
      const taskTitle = tasks.find((t) => t.id === qTaskId)?.title || qTaskId;
      await setDoc(doc(db, 'videoVerificationQuestions', id), {
        id,
        taskId: qTaskId,
        prompt: qPrompt.trim().slice(0, 500),
        options: cleaned,
        correctIndex: safeIdx,
        explanation: qExplanation.trim().slice(0, 300),
        responseWindowSeconds: Math.max(15, Math.min(180, Number(qWindowSec) || 45)),
        maxRetries: 1,
        source: 'manual',
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const taskQuestions = [
        ...questions.filter((q) => q.taskId === qTaskId && q.active),
        {
          id,
          prompt: qPrompt.trim(),
          options: cleaned,
          correctIndex: safeIdx,
          explanation: qExplanation.trim(),
          responseWindowSeconds: qWindowSec,
          maxRetries: 1,
          source: 'manual' as const,
        },
      ];
      await apiRegisterQuestionBank(qTaskId, taskQuestions).catch(() => undefined);

      setQPrompt('');
      setQOptions(['', '', '', '']);
      setQCorrectIndex(0);
      setQExplanation('');
      onToast('success', `Verification question saved for "${taskTitle}".`);
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save question.');
    } finally {
      setSavingQ(false);
    }
  };

  const generateFromTranscript = async () => {
    if (!qTaskId || transcript.trim().length < 40) {
      onToast('error', 'Select a video task and paste at least 40 characters of transcript.');
      return;
    }
    setGenerating(true);
    try {
      const taskTitle = tasks.find((t) => t.id === qTaskId)?.title || 'Video Task';
      const generated = await apiGenerateQuestionsFromTranscript({
        taskTitle,
        transcript: transcript.trim(),
        count: genCount,
      });
      if (!generated.length) {
        onToast('error', 'No questions were generated from the transcript.');
        return;
      }
      for (const g of generated) {
        const id = makeId('vvq');
        await setDoc(doc(db, 'videoVerificationQuestions', id), {
          id,
          taskId: qTaskId,
          prompt: g.prompt.slice(0, 500),
          options: g.options,
          correctIndex: g.correctIndex,
          explanation: g.explanation.slice(0, 300),
          responseWindowSeconds: 45,
          maxRetries: 1,
          source: 'ai_transcript',
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setTranscript('');
      onToast('success', `Added ${generated.length} transcript verification questions.`);
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Transcript generation unavailable.');
    } finally {
      setGenerating(false);
    }
  };

  const removeQuestion = async (qId: string) => {
    try {
      await deleteDoc(doc(db, 'videoVerificationQuestions', qId));
      onToast('success', 'Question removed from bank.');
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to remove question.');
    }
  };

  const sessionAlerts = selectedSession
    ? alerts.filter((a) => a.sessionId === selectedSession.id)
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F8FAFC]">Video Task Monitoring</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Monitor active viewing sessions, tab-visibility signals, verification questions, and integrity alerts. No wallet credit occurs without review approval.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {onNavigateCompliance && (
            <button
              type="button"
              onClick={onNavigateCompliance}
              className="glass-btn px-3.5 py-2 text-xs font-medium text-[#38BDF8] rounded-xl cursor-pointer inline-flex items-center gap-1.5"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              Policy & Compliance
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadData()}
            className="glass-btn px-3.5 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Live KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {[
          { label: 'Active Sessions', value: metrics.active, tone: 'text-[#00D98B]' },
          { label: 'Completed', value: metrics.completed, tone: 'text-[#00D98B]' },
          { label: 'Interrupted', value: metrics.interrupted, tone: 'text-amber-300' },
          { label: 'Awaiting Review', value: metrics.reviewReq, tone: 'text-[#38BDF8]' },
          { label: 'Suspicious', value: metrics.suspicious, tone: 'text-rose-300' },
          { label: 'Open Alerts', value: metrics.openAlerts, tone: 'text-orange-300' },
        ].map((kpi) => (
          <div key={kpi.label} className="glass-card rounded-2xl p-4">
            <p className="text-[11px] font-medium text-[#94A3B8]">{kpi.label}</p>
            <p className={`text-2xl font-bold mt-1 ${kpi.tone}`}>{kpi.value}</p>
          </div>
        ))}
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.08] pb-3">
        {([
          { id: 'sessions', label: `Viewing Sessions (${sessions.length})`, icon: Activity },
          { id: 'attendance', label: `Attendance Records (${attendance.length})`, icon: CheckCircle2 },
          { id: 'alerts', label: `Integrity Alerts (${alerts.length})`, icon: AlertTriangle },
          { id: 'questions', label: `Verification Bank (${questions.length})`, icon: HelpCircle },
        ] as const).map((tab) => {
          const Icon = tab.icon;
          const active = subView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubView(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl cursor-pointer transition-colors ${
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

      {/* Filters for Sessions / Attendance */}
      {(subView === 'sessions' || subView === 'attendance') && (
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search reference, client, email, or task..."
              className="w-full rounded-xl pl-9 pr-3 py-2 text-sm bg-[#08101E] border border-white/[0.08] text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00D98B]"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl px-3 py-2 text-sm bg-[#08101E] border border-white/[0.08] text-[#F8FAFC] focus:outline-none focus:border-[#00D98B]"
          >
            <option value="ALL">All Statuses</option>
            <option value="SESSION_ACTIVE">Active</option>
            <option value="REVIEW_REQUIRED">Review Required</option>
            <option value="INTERRUPTED">Interrupted</option>
            <option value="COMPLETED">Completed</option>
            <option value="FAILED">Failed</option>
            <option value="SUSPICIOUS">Suspicious (Score 35+)</option>
          </select>
        </div>
      )}

      {/* Sessions Table */}
      {subView === 'sessions' && (
        <div className="glass-card rounded-2xl overflow-hidden">
          {filteredSessions.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#94A3B8]">
              {loading ? 'Loading viewing sessions...' : 'No video viewing sessions recorded yet.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/[0.03] text-[#94A3B8] border-b border-white/[0.06]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Reference</th>
                    <th className="px-4 py-3 font-semibold">Client</th>
                    <th className="px-4 py-3 font-semibold">Task</th>
                    <th className="px-4 py-3 font-semibold">Verified Time</th>
                    <th className="px-4 py-3 font-semibold">Signals</th>
                    <th className="px-4 py-3 font-semibold">Risk</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {filteredSessions.map((s) => {
                    const meta = ATTENDANCE_STATUS_META[s.status] || ATTENDANCE_STATUS_META.NOT_STARTED;
                    return (
                      <tr key={s.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3 font-mono text-[#CBD5E1]">{s.sessionReference}</td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-[#F8FAFC]">{s.clientName}</p>
                          <p className="text-[11px] text-[#64748B]">{s.clientEmail}</p>
                        </td>
                        <td className="px-4 py-3 text-[#CBD5E1] max-w-[200px] truncate">{s.taskTitle}</td>
                        <td className="px-4 py-3 text-[#CBD5E1]">
                          {Math.round(s.verifiedForegroundSeconds)}s / {Math.round(s.requiredDurationSeconds)}s ({Math.round(s.completionPercent)}%)
                        </td>
                        <td className="px-4 py-3 text-[#94A3B8]">
                          Tabs: {s.tabVisibilityEventsCount} · Seek: {s.seekForwardCount} · Q: {s.questionsCorrectCount}/{s.questionsRequired}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`font-bold ${s.suspiciousScore >= 60 ? 'text-rose-300' : s.suspiciousScore >= 35 ? 'text-amber-300' : 'text-[#00D98B]'}`}>
                            {s.suspiciousScore}/100
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.tone}`}>
                            {meta.label}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void openDrilldown(s)}
                            className="glass-btn px-2.5 py-1.5 text-[11px] font-semibold text-[#F8FAFC] rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            Inspect
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Attendance Table */}
      {subView === 'attendance' && (
        <div className="glass-card rounded-2xl overflow-hidden">
          {filteredAttendance.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#94A3B8]">
              No finalized attendance records found yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/[0.03] text-[#94A3B8] border-b border-white/[0.06]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Completion Ref</th>
                    <th className="px-4 py-3 font-semibold">Client</th>
                    <th className="px-4 py-3 font-semibold">Task</th>
                    <th className="px-4 py-3 font-semibold">Foreground / Required</th>
                    <th className="px-4 py-3 font-semibold">Questions</th>
                    <th className="px-4 py-3 font-semibold">Server Check</th>
                    <th className="px-4 py-3 font-semibold">Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {filteredAttendance.map((a) => (
                    <tr key={a.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3 font-mono text-[#00D98B]">{a.completionRef}</td>
                      <td className="px-4 py-3 text-[#F8FAFC]">{a.clientName}</td>
                      <td className="px-4 py-3 text-[#CBD5E1]">{a.taskTitle}</td>
                      <td className="px-4 py-3 text-[#CBD5E1]">
                        {Math.round(a.verifiedForegroundSeconds)}s / {Math.round(a.requiredDurationSeconds)}s
                      </td>
                      <td className="px-4 py-3 text-[#CBD5E1]">
                        {a.questionsCorrect}/{a.questionsRequired}
                      </td>
                      <td className="px-4 py-3">
                        <span className={a.serverValidationPassed ? 'text-[#00D98B] font-semibold' : 'text-amber-300 font-semibold'}>
                          {a.serverValidationPassed ? 'Verified' : 'Flagged'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[#94A3B8] uppercase text-[10px] font-bold">
                        {a.reviewStatus}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Integrity Alerts */}
      {subView === 'alerts' && (
        <div className="space-y-3">
          {alerts.length === 0 ? (
            <div className="glass-card rounded-2xl p-10 text-center text-sm text-[#94A3B8]">
              No video integrity alerts recorded.
            </div>
          ) : (
            alerts.map((a) => (
              <div key={a.id} className="glass-card rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase ${
                      a.severity === 'high'
                        ? 'text-rose-300 bg-rose-500/15 border-rose-500/35'
                        : a.severity === 'medium'
                          ? 'text-amber-300 bg-amber-500/15 border-amber-500/35'
                          : 'text-[#38BDF8] bg-[#38BDF8]/12 border-[#38BDF8]/30'
                    }`}>
                      {a.severity}
                    </span>
                    <span className="text-sm font-semibold text-[#F8FAFC]">
                      {a.alertType.replace(/_/g, ' ')}
                    </span>
                    <span className="text-xs font-mono text-[#64748B]">{a.sessionReference}</span>
                  </div>
                  <p className="text-xs text-[#CBD5E1]">{a.detail}</p>
                  <p className="text-[11px] text-[#94A3B8]">
                    {a.clientName} ({a.clientEmail}) · Task: {a.taskTitle} · Evidence: {a.evidenceSummary}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {a.status === 'open' && (
                    <>
                      <button
                        type="button"
                        disabled={acting}
                        onClick={() => void bridgeAlertToCompliance(a)}
                        className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 cursor-pointer inline-flex items-center gap-1"
                      >
                        <Flag className="w-3 h-3" />
                        Escalate to Compliance
                      </button>
                      <button
                        type="button"
                        onClick={() => void resolveVideoAlert(a, 'resolved')}
                        className="glass-btn px-3 py-1.5 text-xs font-semibold text-[#00D98B] rounded-xl cursor-pointer"
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        onClick={() => void resolveVideoAlert(a, 'dismissed')}
                        className="glass-btn px-3 py-1.5 text-xs font-medium text-[#94A3B8] rounded-xl cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </>
                  )}
                  {a.status !== 'open' && (
                    <span className="text-[11px] font-semibold uppercase text-[#64748B] px-2">
                      {a.status}
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Question Bank Manager */}
      {subView === 'questions' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-5">
            <form onSubmit={saveQuestion} className="glass-card rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Plus className="w-4 h-4 text-[#00D98B]" />
                <h2 className="text-sm font-bold text-[#F8FAFC]">Add Manual Verification Question</h2>
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Video Task</label>
                <select
                  value={qTaskId}
                  onChange={(e) => setQTaskId(e.target.value)}
                  className="w-full rounded-xl px-3 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
                >
                  {tasks.length === 0 && <option value="">No video tasks found</option>}
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Question Prompt</label>
                <textarea
                  value={qPrompt}
                  onChange={(e) => setQPrompt(e.target.value)}
                  rows={2}
                  placeholder="Ask about a key fact demonstrated in the video..."
                  className="w-full rounded-xl px-3 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
                />
              </div>
              <div className="space-y-2">
                <label className="block text-xs text-[#94A3B8]">Answer Options (select the correct one)</label>
                {qOptions.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="correctOpt"
                      checked={qCorrectIndex === idx}
                      onChange={() => setQCorrectIndex(idx)}
                      className="accent-[#00D98B]"
                    />
                    <input
                      type="text"
                      value={opt}
                      onChange={(e) => {
                        const next = [...qOptions];
                        next[idx] = e.target.value;
                        setQOptions(next);
                      }}
                      placeholder={`Option ${idx + 1}`}
                      className="flex-1 rounded-xl px-3 py-1.5 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
                    />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#94A3B8] mb-1">Response Window (sec)</label>
                  <input
                    type="number"
                    min={15}
                    max={180}
                    value={qWindowSec}
                    onChange={(e) => setQWindowSec(Number(e.target.value))}
                    className="w-full rounded-xl px-3 py-1.5 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8] mb-1">Explanation (optional)</label>
                  <input
                    type="text"
                    value={qExplanation}
                    onChange={(e) => setQExplanation(e.target.value)}
                    placeholder="Shown after submission"
                    className="w-full rounded-xl px-3 py-1.5 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingQ || !qTaskId}
                className="w-full py-2.5 text-xs font-bold rounded-xl bg-[#00D98B] text-[#050A12] hover:bg-[#0BE897] disabled:opacity-50 cursor-pointer"
              >
                {savingQ ? 'Saving...' : 'Save Question to Bank'}
              </button>
            </form>

            <div className="glass-card rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#38BDF8]" />
                <h2 className="text-sm font-bold text-[#F8FAFC]">Generate from Video Transcript (Optional)</h2>
              </div>
              <p className="text-[11px] text-[#94A3B8]">
                Requires server-side Gemini API configuration. Generated questions are stored directly in the task bank and never expose answers prior to submission.
              </p>
              <textarea
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                rows={4}
                placeholder="Paste the approved video transcript here..."
                className="w-full rounded-xl px-3 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
              />
              <div className="flex items-center gap-3">
                <select
                  value={genCount}
                  onChange={(e) => setGenCount(Number(e.target.value))}
                  className="rounded-xl px-3 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
                >
                  <option value={1}>1 question</option>
                  <option value={2}>2 questions</option>
                  <option value={3}>3 questions</option>
                  <option value={4}>4 questions</option>
                </select>
                <button
                  type="button"
                  disabled={generating || !qTaskId}
                  onClick={() => void generateFromTranscript()}
                  className="flex-1 py-2 text-xs font-semibold rounded-xl bg-[#38BDF8]/15 text-[#38BDF8] border border-[#38BDF8]/30 hover:bg-[#38BDF8]/25 disabled:opacity-50 cursor-pointer"
                >
                  {generating ? 'Generating...' : 'Generate Questions'}
                </button>
              </div>
            </div>
          </div>

          <div className="glass-card rounded-2xl p-5 space-y-3 max-h-[680px] overflow-y-auto">
            <h2 className="text-sm font-bold text-[#F8FAFC]">Saved Questions ({questions.length})</h2>
            {questions.length === 0 ? (
              <p className="text-xs text-[#94A3B8] py-8 text-center">
                No questions in bank yet. Clients receive neutral fallback participation checks when a task has no custom bank.
              </p>
            ) : (
              questions.map((q) => (
                <div key={q.id} className="rounded-xl bg-[#050A12]/70 border border-white/[0.06] p-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold text-[#F8FAFC]">{q.prompt}</p>
                    <button
                      type="button"
                      onClick={() => void removeQuestion(q.id)}
                      className="text-[#64748B] hover:text-rose-400 cursor-pointer shrink-0"
                      aria-label="Delete question"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-[10px] text-[#38BDF8] uppercase font-semibold">
                    Task: {tasks.find((t) => t.id === q.taskId)?.title || q.taskId} · {q.source} · {q.responseWindowSeconds}s
                  </p>
                  <ul className="space-y-1">
                    {q.options.map((opt, idx) => (
                      <li key={idx} className={`text-[11px] ${idx === q.correctIndex ? 'text-[#00D98B] font-semibold' : 'text-[#94A3B8]'}`}>
                        {idx === q.correctIndex ? '✓ ' : '• '}
                        {opt}
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Session Drilldown Modal */}
      {selectedSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm">
          <div className="glass-card w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl p-6 space-y-5 border border-white/[0.12]">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-mono text-[#00D98B]">{selectedSession.sessionReference}</p>
                <h2 className="text-lg font-bold text-[#F8FAFC]">{selectedSession.taskTitle}</h2>
                <p className="text-xs text-[#94A3B8]">
                  {selectedSession.clientName} ({selectedSession.clientEmail})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSession(null)}
                className="p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                aria-label="Close session inspector"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl bg-[#050A12]/70 p-3 border border-white/[0.06]">
                <p className="text-[#94A3B8]">Verified Foreground</p>
                <p className="font-bold text-[#F8FAFC] mt-0.5">
                  {Math.round(selectedSession.verifiedForegroundSeconds)}s / {Math.round(selectedSession.requiredDurationSeconds)}s
                </p>
              </div>
              <div className="rounded-xl bg-[#050A12]/70 p-3 border border-white/[0.06]">
                <p className="text-[#94A3B8]">Tab Switches</p>
                <p className="font-bold text-amber-300 mt-0.5">{selectedSession.tabVisibilityEventsCount}</p>
              </div>
              <div className="rounded-xl bg-[#050A12]/70 p-3 border border-white/[0.06]">
                <p className="text-[#94A3B8]">Seek / Speed</p>
                <p className="font-bold text-[#F8FAFC] mt-0.5">
                  {selectedSession.seekForwardCount} / {selectedSession.speedChangeCount}
                </p>
              </div>
              <div className="rounded-xl bg-[#050A12]/70 p-3 border border-white/[0.06]">
                <p className="text-[#94A3B8]">Risk Score</p>
                <p className={`font-bold mt-0.5 ${selectedSession.suspiciousScore >= 60 ? 'text-rose-300' : 'text-[#00D98B]'}`}>
                  {selectedSession.suspiciousScore}/100
                </p>
              </div>
            </div>

            {sessionAlerts.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-rose-300">Integrity Alerts</h3>
                {sessionAlerts.map((a) => (
                  <div key={a.id} className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 text-xs text-rose-200">
                    <span className="font-bold">{a.alertType.replace(/_/g, ' ')}:</span> {a.detail}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#94A3B8]">
                Verification Responses ({drillResponses.length})
              </h3>
              {drillLoading ? (
                <p className="text-xs text-[#64748B]">Loading drilldown...</p>
              ) : drillResponses.length === 0 ? (
                <p className="text-xs text-[#64748B]">No verification answers logged for this session.</p>
              ) : (
                <div className="space-y-1.5">
                  {drillResponses.map((r) => (
                    <div key={r.id} className="rounded-xl bg-[#050A12]/60 border border-white/[0.06] px-3 py-2 flex items-center justify-between text-xs">
                      <span className="text-[#CBD5E1] truncate pr-3">{r.prompt}</span>
                      <span className={r.isCorrect ? 'text-[#00D98B] font-semibold shrink-0' : 'text-rose-300 font-semibold shrink-0'}>
                        {r.timedOut ? 'TIMED OUT' : r.isCorrect ? 'CORRECT' : 'INCORRECT'} ({r.responseTimeSeconds}s)
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#94A3B8]">
                Event Timeline ({drillEvents.length})
              </h3>
              <div className="max-h-48 overflow-y-auto space-y-1.5 rounded-xl bg-[#050A12]/60 border border-white/[0.06] p-3">
                {drillEvents.length === 0 ? (
                  <p className="text-xs text-[#64748B]">No playback/visibility events logged.</p>
                ) : (
                  drillEvents.map((ev) => (
                    <div key={ev.id} className="flex items-start justify-between gap-2 text-[11px] border-b border-white/[0.04] pb-1">
                      <span className="text-[#CBD5E1]">
                        <span className="font-mono text-[#38BDF8]">{ev.eventType}</span> — {ev.detail}
                      </span>
                      <span className="text-[#64748B] shrink-0">
                        <Clock className="w-3 h-3 inline mr-0.5" />
                        {Math.round(ev.playbackTimeSeconds)}s
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-white/[0.08]">
              <label className="block text-xs font-semibold text-[#CBD5E1]">Administrator Review Note / Rejection Reason</label>
              <textarea
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                rows={2}
                placeholder="Document your findings before approving, investigating, or rejecting..."
                className="w-full rounded-xl px-3 py-2 text-xs bg-[#050A12] border border-white/[0.1] text-[#F8FAFC]"
              />
              <div className="flex flex-wrap gap-2 justify-end">
                <button
                  type="button"
                  disabled={acting}
                  onClick={() => void applySessionDecision('REVIEW_REQUIRED', 'under_investigation')}
                  className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 cursor-pointer"
                >
                  Mark Investigating
                </button>
                <button
                  type="button"
                  disabled={acting}
                  onClick={() => void applySessionDecision('FAILED', 'rejected')}
                  className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25 cursor-pointer inline-flex items-center gap-1"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Reject Completion
                </button>
                <button
                  type="button"
                  disabled={acting}
                  onClick={() => void applySessionDecision('COMPLETED', 'approved')}
                  className="px-4 py-2 text-xs font-bold rounded-xl bg-[#00D98B] text-[#050A12] hover:bg-[#0BE897] cursor-pointer inline-flex items-center gap-1"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Approve for Payout Review
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
