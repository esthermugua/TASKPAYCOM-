import { useEffect, useState } from 'react';
import {
  collection,
  getDocs,
  limit,
  query,
  where,
} from 'firebase/firestore';
import { CheckCircle2, Clock, Lock, Play, ShieldCheck } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { CATEGORIES, PLANS, type PlanTier, type VideoCategory } from '../../config/brand';
import { formatDuration, formatMoney, todayDateKey } from '../../lib/format';
import {
  ATTENDANCE_STATUS_META,
  loadClientVideoAttendanceHistory,
} from '../../lib/videoAttendance';
import type {
  VideoAttendanceRecord,
  VideoCompletion,
  VideoCompletionRecord,
  VideoTask,
} from '../../types';
import { MediaFrame } from '../MediaFrame';
import { VideoAttendancePlayer } from './VideoAttendancePlayer';

interface VideoTasksViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  onGoSubscriptions: () => void;
}

const TIER_RANK: Record<PlanTier, number> = { starter: 0, growth: 1, pro: 2 };

export function VideoTasksView({ onToast, onGoSubscriptions }: VideoTasksViewProps) {
  const { authReady, firebaseUser, profile, isAdmin } = useAuth();
  const [tasks, setTasks] = useState<VideoTask[]>([]);
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState<VideoAttendanceRecord[]>([]);
  const [filter, setFilter] = useState<'All' | VideoCategory>('All');
  const [loading, setLoading] = useState(true);
  const [activeTask, setActiveTask] = useState<VideoTask | null>(null);

  const uid = firebaseUser?.uid;
  const currency = profile?.currency || 'USD';
  const userTier = profile?.tier || 'starter';
  const plan = PLANS[userTier];
  const todayKey = todayDateKey();
  const watchedToday = profile?.lastWatchDate === todayKey ? profile?.videosWatchedToday || 0 : 0;

  useEffect(() => {
    if (!authReady || !uid) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const [tasksSnap, legacyCompSnap, newCompSnap, attHistory] = await Promise.all([
          getDocs(query(collection(db, 'videoTasks'), limit(50))),
          getDocs(
            query(
              collection(db, 'videoCompletions'),
              where('userId', '==', uid),
              where('watchDate', '==', todayKey),
              limit(50),
            ),
          ).catch(() => null),
          getDocs(
            query(
              collection(db, 'videoCompletionRecords'),
              where('userId', '==', uid),
              where('watchDate', '==', todayKey),
              limit(50),
            ),
          ).catch(() => null),
          loadClientVideoAttendanceHistory(uid),
        ]);
        if (!active) return;
        setTasks(tasksSnap.docs.map((d) => d.data() as VideoTask).filter((t) => t.active));
        const done = new Set<string>();
        legacyCompSnap?.docs.forEach((d) => done.add((d.data() as VideoCompletion).taskId));
        newCompSnap?.docs.forEach((d) => done.add((d.data() as VideoCompletionRecord).taskId));
        setCompletedIds(done);
        setHistory(attHistory);
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'videoTasks');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [authReady, uid, todayKey]);

  const filteredTasks = tasks.filter((t) => filter === 'All' || t.category === filter);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Video Tasks</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            {watchedToday} of {plan.dailyVideoLimit} daily slots used · Active foreground viewing &amp; verification required before review approval
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 glass-surface rounded-xl overflow-x-auto max-w-full">
          {(['All', ...CATEGORIES] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilter(cat)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === cat ? 'bg-[#00D98B] text-[#050A12] font-semibold' : 'text-[#CBD5E1] hover:text-[#F8FAFC]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Monitoring Policy Notice */}
      <div className="rounded-xl bg-[#08101E]/90 border border-white/[0.08] px-4 py-3 flex items-center gap-3 text-xs text-[#94A3B8]">
        <ShieldCheck className="w-4 h-4 text-[#00D98B] shrink-0" />
        <span>
          Completed video sessions are validated on the server and submitted to the review queue before any wallet credit. No camera, microphone, or screen recording is used.
        </span>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-72 glass-surface rounded-2xl animate-pulse" />
          ))}
        </div>
      ) : filteredTasks.length === 0 ? (
        <div className="glass-panel rounded-2xl p-12 text-center">
          <p className="text-base font-semibold text-[#F8FAFC] mb-2">No active video campaigns in this category</p>
          <p className="text-sm text-[#94A3B8] max-w-md mx-auto">
            {isAdmin
              ? 'Open the Super Admin Console to publish the starter campaign catalog or add a custom video task.'
              : 'Check back soon — Super Admin adds verified sponsored videos regularly.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredTasks.map((task) => {
            const doneToday = completedIds.has(task.id);
            const locked = TIER_RANK[userTier] < TIER_RANK[task.minTier];
            const boostedReward = task.rewardUsd * plan.rewardMultiplier;

            return (
              <div key={task.id} className="glass-card rounded-2xl overflow-hidden flex flex-col justify-between">
                <div>
                  <div className="aspect-video bg-[#080F1B] relative overflow-hidden">
                    <MediaFrame
                      src={task.thumbnailUrl}
                      alt={task.title}
                      className="w-full h-full object-cover"
                      fallbackTitle={task.title}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#050A12]/85 via-transparent to-transparent flex items-end justify-between p-3">
                      <span className="text-xs font-medium text-[#F8FAFC] tabular-nums">
                        {formatDuration(task.durationSeconds)}
                      </span>
                      <span className="text-xs font-semibold text-[#00D98B] tabular-nums">
                        +{formatMoney(boostedReward, currency)}
                      </span>
                    </div>
                  </div>
                  <div className="p-5">
                    <p className="text-xs text-[#94A3B8] mb-1.5">
                      {task.brand} <span aria-hidden="true">·</span> {task.category}
                      {task.minTier !== 'starter' && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="capitalize font-medium text-[#38BDF8]">{task.minTier} tier</span>
                        </>
                      )}
                    </p>
                    <h3 className="text-base font-semibold text-[#F8FAFC] leading-snug mb-2">
                      {task.title}
                    </h3>
                    <p className="text-xs text-[#CBD5E1]/75 leading-relaxed line-clamp-2">
                      {task.description}
                    </p>
                  </div>
                </div>

                <div className="px-5 pb-5">
                  {doneToday ? (
                    <div className="w-full py-2.5 px-4 rounded-xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] text-xs font-semibold flex items-center justify-center gap-2">
                      <CheckCircle2 className="w-4 h-4" />
                      Submitted Today
                    </div>
                  ) : locked ? (
                    <button
                      type="button"
                      onClick={onGoSubscriptions}
                      className="glass-btn w-full py-2.5 px-4 rounded-xl text-[#F8FAFC] text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5 text-[#C4B5FD]" />
                      Upgrade to {task.minTier.charAt(0).toUpperCase() + task.minTier.slice(1)}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={watchedToday >= plan.dailyVideoLimit || profile?.status === 'suspended'}
                      onClick={() => setActiveTask(task)}
                      className="cta-emerald-glow w-full py-2.5 px-4 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] disabled:opacity-45 text-[#050A12] text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Start Verified Task
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Client Attendance History */}
      {history.length > 0 && (
        <div className="glass-panel rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#38BDF8]" />
            <h2 className="text-sm font-semibold text-[#F8FAFC]">Your Verified Viewing Attendance History</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] text-[#64748B] uppercase tracking-wider text-[10px]">
                  <th className="py-2 pr-4">Reference</th>
                  <th className="py-2 pr-4">Video Task</th>
                  <th className="py-2 pr-4">Verified Time</th>
                  <th className="py-2 pr-4">Attendance</th>
                  <th className="py-2">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {history.slice(0, 10).map((row) => {
                  const meta = ATTENDANCE_STATUS_META[row.status];
                  return (
                    <tr key={row.id} className="text-[#CBD5E1]">
                      <td className="py-2.5 pr-4 font-mono text-[11px]">{row.completionRef}</td>
                      <td className="py-2.5 pr-4">{row.taskTitle}</td>
                      <td className="py-2.5 pr-4 tabular-nums">
                        {formatDuration(row.verifiedForegroundSeconds)} ({row.playbackProgressPercent}%)
                      </td>
                      <td className="py-2.5 pr-4">
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${meta.tone}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="py-2.5 capitalize">{row.reviewStatus.replace('_', ' ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Controlled Verified Video Attendance Player */}
      {activeTask && uid && profile && (
        <VideoAttendancePlayer
          task={activeTask}
          userId={uid}
          clientName={profile.displayName || profile.email}
          clientEmail={profile.email}
          rewardUsd={Number((activeTask.rewardUsd * plan.rewardMultiplier).toFixed(2))}
          currency={currency}
          onClose={() => setActiveTask(null)}
          onCompleted={() => {
            setCompletedIds((prev) => new Set(prev).add(activeTask.id));
            void loadClientVideoAttendanceHistory(uid).then(setHistory);
          }}
          onToast={onToast}
        />
      )}
    </div>
  );
}
