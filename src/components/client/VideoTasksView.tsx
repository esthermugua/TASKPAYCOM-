import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { CheckCircle2, Lock, Pause, Play, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { CATEGORIES, PLANS, type PlanTier, type VideoCategory } from '../../config/brand';
import { formatDuration, formatMoney, makeId, makeReference, todayDateKey } from '../../lib/format';
import type { VideoCompletion, VideoTask } from '../../types';
import { MediaFrame } from '../MediaFrame';

interface VideoTasksViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
  onGoSubscriptions: () => void;
}

const TIER_RANK: Record<PlanTier, number> = { starter: 0, growth: 1, pro: 2 };

export function VideoTasksView({ onToast, onGoSubscriptions }: VideoTasksViewProps) {
  const { authReady, firebaseUser, profile, isAdmin } = useAuth();
  const [tasks, setTasks] = useState<VideoTask[]>([]);
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<'All' | VideoCategory>('All');
  const [loading, setLoading] = useState(true);
  const [activeTask, setActiveTask] = useState<VideoTask | null>(null);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [claiming, setClaiming] = useState(false);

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
        const tasksSnap = await getDocs(query(collection(db, 'videoTasks'), limit(50)));
        const compSnap = await getDocs(
          query(
            collection(db, 'videoCompletions'),
            where('userId', '==', uid),
            where('watchDate', '==', todayKey),
            limit(50),
          ),
        );
        if (!active) return;
        setTasks(tasksSnap.docs.map((d) => d.data() as VideoTask).filter((t) => t.active));
        setCompletedIds(new Set(compSnap.docs.map((d) => (d.data() as VideoCompletion).taskId)));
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

  useEffect(() => {
    if (!activeTask || !playing) return;
    const onVisibility = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    const interval = window.setInterval(() => {
      setElapsed((prev) => {
        if (prev + 1 >= activeTask.durationSeconds) {
          setPlaying(false);
          return activeTask.durationSeconds;
        }
        return prev + 1;
      });
    }, 1000);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(interval);
    };
  }, [activeTask, playing]);

  const openTask = (task: VideoTask) => {
    setActiveTask(task);
    setElapsed(0);
    setPlaying(true);
  };

  const closePlayer = () => {
    setPlaying(false);
    setActiveTask(null);
    setElapsed(0);
  };

  const claimReward = async () => {
    if (!activeTask || !uid || !profile) return;
    if (elapsed < activeTask.durationSeconds) {
      onToast('error', 'Watch the full campaign before claiming your reward.');
      return;
    }
    if (profile.status === 'suspended') {
      onToast('error', 'Your account is suspended and cannot claim rewards.');
      return;
    }
    if (watchedToday >= plan.dailyVideoLimit) {
      onToast('error', 'Daily video limit reached. Upgrade your plan for higher daily capacity.');
      return;
    }
    setClaiming(true);
    const effectiveReward = Number((activeTask.rewardUsd * plan.rewardMultiplier).toFixed(2));
    const completionId = `${uid}_${activeTask.id}_${todayKey}`;
    const txId = makeId('tx');
    const refCode = makeReference('VID');

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'videoCompletions', completionId), {
        id: completionId,
        userId: uid,
        taskId: activeTask.id,
        taskTitle: activeTask.title.slice(0, 120),
        rewardUsd: effectiveReward,
        watchDate: todayKey,
        watchedSeconds: activeTask.durationSeconds,
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, 'walletTransactions', txId), {
        id: txId,
        userId: uid,
        type: 'reward',
        direction: 'credit',
        amountUsd: effectiveReward,
        currency,
        description: `Video reward: ${activeTask.title}`.slice(0, 240),
        reference: refCode,
        status: 'completed',
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'users', uid), {
        walletBalance: Number((profile.walletBalance + effectiveReward).toFixed(2)),
        totalEarned: Number((profile.totalEarned + effectiveReward).toFixed(2)),
        videosWatchedToday: watchedToday + 1,
        lastWatchDate: todayKey,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setCompletedIds((prev) => new Set(prev).add(activeTask.id));
      onToast('success', `Credited ${formatMoney(effectiveReward, currency)} to your wallet.`);
      closePlayer();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'videoCompletions');
    } finally {
      setClaiming(false);
    }
  };

  const filteredTasks = tasks.filter((t) => filter === 'All' || t.category === filter);
  const watchProgress = activeTask
    ? Math.min(100, Math.round((elapsed / activeTask.durationSeconds) * 100))
    : 0;
  const readyToClaim = !!activeTask && elapsed >= activeTask.durationSeconds;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Video Tasks</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            {watchedToday} of {plan.dailyVideoLimit} daily slots used · Rewards include your {plan.rewardMultiplier}x {plan.name} multiplier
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
                      Claimed Today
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
                      onClick={() => openTask(task)}
                      className="cta-emerald-glow w-full py-2.5 px-4 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] disabled:opacity-45 text-[#050A12] text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Watch &amp; Earn
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Interactive Verified Video Player Modal */}
      {activeTask && (
        <div className="fixed inset-0 z-50 bg-[#050A12]/85 backdrop-blur-md flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="video-player-title"
            className="w-full max-w-2xl glass-panel rounded-2xl overflow-hidden"
          >
            <div className="relative aspect-video bg-[#080F1B]">
              <MediaFrame
                src={activeTask.thumbnailUrl}
                alt={activeTask.title}
                className={`w-full h-full object-cover transition-transform duration-1000 ${playing ? 'scale-105' : 'scale-100 opacity-85'}`}
                fallbackTitle={activeTask.title}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#050A12]/95 via-[#050A12]/30 to-[#050A12]/45 flex flex-col justify-between p-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-xs text-[#00D98B] font-semibold">{activeTask.brand} · {activeTask.category}</p>
                    <h2 id="video-player-title" className="font-heading text-lg font-semibold text-[#F8FAFC] leading-snug mt-0.5">
                      {activeTask.title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={closePlayer}
                    aria-label="Close video player"
                    className="p-2 rounded-xl bg-[#050A12]/70 text-[#F8FAFC] hover:bg-[#050A12] border border-white/10 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-[#E2E8F0] tabular-nums">
                    <span>{formatDuration(elapsed)} / {formatDuration(activeTask.durationSeconds)}</span>
                    <span className={readyToClaim ? 'text-[#00D98B] font-semibold' : ''}>
                      {readyToClaim ? 'Verification Complete' : playing ? 'Active Session Recording' : 'Session Paused'}
                    </span>
                  </div>
                  <div className="h-2 bg-white/15 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#00D98B] transition-all duration-300"
                      style={{ width: `${watchProgress}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#F8FAFC]">
                  Verified Reward:{' '}
                  <span className="font-bold text-[#00D98B] tabular-nums">
                    +{formatMoney(activeTask.rewardUsd * plan.rewardMultiplier, currency)}
                  </span>
                </p>
                <p className="text-xs text-[#94A3B8] mt-0.5">
                  Timer pauses automatically if you switch browser tabs. Skipping is disabled.
                </p>
              </div>

              <div className="flex items-center gap-3 w-full sm:w-auto">
                {!readyToClaim && (
                  <button
                    type="button"
                    onClick={() => setPlaying((p) => !p)}
                    className="glass-btn flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
                  >
                    {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    {playing ? 'Pause' : 'Resume'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={!readyToClaim || claiming}
                  onClick={claimReward}
                  className="cta-emerald-glow flex-1 sm:flex-none px-5 py-2.5 text-sm font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] disabled:bg-white/10 disabled:text-[#64748B] disabled:shadow-none rounded-xl transition-colors whitespace-nowrap cursor-pointer"
                >
                  {claiming ? 'Crediting...' : readyToClaim ? 'Claim Reward' : `${activeTask.durationSeconds - elapsed}s remaining`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
