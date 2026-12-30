import { useCallback, useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  CheckCircle2,
  Film,
  PlaySquare,
  Plus,
  RefreshCw,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType, storage } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { attachAuditLog } from '../../lib/audit';
import { creditVideoAssessmentRewardAtomic } from '../../lib/enterpriseOps';
import { formatDateTime, formatUsd, makeId } from '../../lib/format';
import { CATEGORIES, MEDIA, type CurrencyCode, type PlanTier, type VideoCategory } from '../../config/brand';
import type {
  VideoAssessment,
  VideoAssessmentReview,
  VideoCheckpointQuestion,
  VideoCompletion,
  VideoTask,
} from '../../types';
import { StatusLabel } from '../StatusLabel';

interface VideoOperationsProps {
  initialSection: 'campaigns' | 'assessments' | 'reviews';
  onToast: (type: 'success' | 'error', text: string) => void;
}

export function VideoOperations({ initialSection, onToast }: VideoOperationsProps) {
  const { firebaseUser } = useAuth();
  const [section, setSection] = useState<'campaigns' | 'assessments' | 'reviews'>(initialSection);
  const [tasks, setTasks] = useState<VideoTask[]>([]);
  const [completions, setCompletions] = useState<VideoCompletion[]>([]);
  const [assessments, setAssessments] = useState<VideoAssessment[]>([]);
  const [reviews, setReviews] = useState<VideoAssessmentReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Quick video campaign form
  const [showCampForm, setShowCampForm] = useState(false);
  const [campTitle, setCampTitle] = useState('');
  const [campBrand, setCampBrand] = useState('');
  const [campCategory, setCampCategory] = useState<VideoCategory>('Fintech');
  const [campDuration, setCampDuration] = useState('30');
  const [campReward, setCampReward] = useState('1.50');
  const [campTier, setCampTier] = useState<PlanTier>('starter');
  const [campDesc, setCampDesc] = useState('');
  const [campThumb, setCampThumb] = useState<string>(MEDIA.thumbFintech);
  const [uploadingVideo, setUploadingVideo] = useState(false);

  // Dedicated Video Assessment form (>20m checkpoint support)
  const [showAssessForm, setShowAssessForm] = useState(false);
  const [aTitle, setATitle] = useState('');
  const [aInstructions, setAInstructions] = useState('');
  const [aSourceType, setASourceType] = useState<'youtube' | 'direct'>('youtube');
  const [aSourceUrl, setASourceUrl] = useState('');
  const [aDurationMin, setADurationMin] = useState('25');
  const [aIntervalMin, setAIntervalMin] = useState('5');
  const [aInitThresh, setAInitThresh] = useState('80');
  const [aReviewThresh, setAReviewThresh] = useState('90');
  const [aReward, setAReward] = useState('4.00');
  const [aCurrency, setACurrency] = useState<CurrencyCode>('USD');
  const [aMaxAttempts, setAMaxAttempts] = useState('2');
  const [aFrom, setAFrom] = useState('');
  const [aUntil, setAUntil] = useState('');
  const [aEligibility, setAEligibility] = useState('Verified active clients');
  const [aRequireSig, setARequireSig] = useState(true);
  const [aCheckpoints, setACheckpoints] = useState<VideoCheckpointQuestion[]>([]);
  const [cpQuestion, setCpQuestion] = useState('');
  const [cpMinute, setCpMinute] = useState('10');
  const [cpOptA, setCpOptA] = useState('');
  const [cpOptB, setCpOptB] = useState('');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [tSnap, cSnap, aSnap, rSnap] = await Promise.all([
        getDocs(query(collection(db, 'videoTasks'), limit(150))),
        getDocs(query(collection(db, 'videoCompletions'), limit(200))),
        getDocs(query(collection(db, 'videoAssessments'), limit(150))),
        getDocs(query(collection(db, 'videoAssessmentReviews'), limit(200))),
      ]);
      setTasks(tSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as VideoTask));
      setCompletions(cSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as VideoCompletion));
      setAssessments(aSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as VideoAssessment));
      setReviews(rSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as VideoAssessmentReview));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'videoTasks');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleVideoFileUpload = async (file: File) => {
    if (!firebaseUser) return;
    if (!file.type.startsWith('video/')) {
      onToast('error', 'Select a valid video file.');
      return;
    }
    setUploadingVideo(true);
    try {
      const storageRef = ref(storage, `campaignVideos/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`);
      await uploadBytes(storageRef, file);
      const url = await getDownloadURL(storageRef);
      setASourceType('direct');
      setASourceUrl(url);
      onToast('success', 'Video uploaded to Firebase Storage.');
    } catch {
      onToast('error', 'Video upload failed. Check Storage permissions or file size.');
    } finally {
      setUploadingVideo(false);
    }
  };

  const createCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    const id = makeId('vid');
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'videoTasks', id), {
        id,
        title: campTitle.trim().slice(0, 120),
        brand: campBrand.trim().slice(0, 80),
        category: campCategory,
        durationSeconds: Math.min(600, Math.max(5, Number(campDuration) || 30)),
        rewardUsd: Math.min(50, Math.max(0.1, Number(campReward) || 1)),
        thumbnailUrl: campThumb,
        description: campDesc.trim().slice(0, 500),
        active: true,
        minTier: campTier,
        createdBy: firebaseUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'VIDEO_CAMPAIGN_CREATED',
        targetType: 'videoTasks',
        targetId: id,
        summary: `Created video campaign "${campTitle.trim()}" ($${campReward}).`,
      });
      await batch.commit();
      setShowCampForm(false);
      setCampTitle('');
      setCampBrand('');
      setCampDesc('');
      onToast('success', 'Video campaign created.');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'videoTasks');
    }
  };

  const toggleCampaign = async (task: VideoTask) => {
    if (!firebaseUser) return;
    setBusyId(task.id);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'videoTasks', task.id), { active: !task.active, updatedAt: serverTimestamp() });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: task.active ? 'VIDEO_CAMPAIGN_PAUSED' : 'VIDEO_CAMPAIGN_RESUMED',
        targetType: 'videoTasks',
        targetId: task.id,
        summary: `${task.active ? 'Paused' : 'Resumed'} video campaign "${task.title}".`,
      });
      await batch.commit();
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `videoTasks/${task.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const addCheckpoint = () => {
    if (!cpQuestion.trim() || !cpOptA.trim() || !cpOptB.trim()) {
      onToast('error', 'Fill in checkpoint question and at least two options.');
      return;
    }
    setACheckpoints((prev) => [
      ...prev,
      {
        id: makeId('cp'),
        minuteMark: Math.max(1, Number(cpMinute) || 5),
        question: cpQuestion.trim(),
        options: [cpOptA.trim(), cpOptB.trim()],
        correctIndex: 0,
      },
    ]);
    setCpQuestion('');
    setCpOptA('');
    setCpOptB('');
  };

  const createAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    const durationMin = Math.max(1, Number(aDurationMin) || 1);
    if (durationMin > 20 && aCheckpoints.length === 0) {
      onToast('error', 'Videos longer than 20 minutes require at least one checkpoint question.');
      return;
    }
    const id = makeId('vas');
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'videoAssessments', id), {
        id,
        title: aTitle.trim().slice(0, 140),
        instructions: aInstructions.trim().slice(0, 1000),
        sourceType: aSourceType,
        sourceUrl: aSourceUrl.trim().slice(0, 500),
        durationMinutes: durationMin,
        viewingIntervalMinutes: Math.max(1, Number(aIntervalMin) || 5),
        initialThresholdPercent: Math.min(100, Math.max(10, Number(aInitThresh) || 80)),
        reviewThresholdPercent: Math.min(100, Math.max(10, Number(aReviewThresh) || 90)),
        rewardUsd: Math.max(0.25, Number(aReward) || 1),
        currency: aCurrency,
        maxAttempts: Math.max(1, Number(aMaxAttempts) || 1),
        availableFrom: aFrom,
        availableUntil: aUntil,
        eligibility: aEligibility.trim(),
        status: 'active',
        requireSignature: aRequireSig,
        checkpoints: aCheckpoints,
        fiveGateRequired: true,
        createdBy: firebaseUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'VIDEO_ASSESSMENT_CREATED',
        targetType: 'videoAssessments',
        targetId: id,
        summary: `Created video assessment "${aTitle.trim()}" (${durationMin}m, ${aCheckpoints.length} checkpoints).`,
      });
      await batch.commit();
      setShowAssessForm(false);
      setATitle('');
      setAInstructions('');
      setASourceUrl('');
      setACheckpoints([]);
      onToast('success', 'Video assessment published with 5-gate verification.');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'videoAssessments');
    }
  };

  const setAssessmentStatus = async (a: VideoAssessment, status: VideoAssessment['status']) => {
    if (!firebaseUser) return;
    setBusyId(a.id);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'videoAssessments', a.id), { status, updatedAt: serverTimestamp() });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'VIDEO_ASSESSMENT_STATUS',
        targetType: 'videoAssessments',
        targetId: a.id,
        summary: `Video assessment "${a.title}" set to ${status}.`,
      });
      await batch.commit();
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `videoAssessments/${a.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const approveReview = async (rev: VideoAssessmentReview) => {
    if (!firebaseUser) return;
    setBusyId(rev.id);
    try {
      const res = await creditVideoAssessmentRewardAtomic({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
        review: rev,
        reviewerNote: reviewNotes[rev.id] || 'Passed 5-gate payout verification.',
      });
      onToast(
        'success',
        res.alreadyCredited
          ? 'Reward already credited previously.'
          : `Approved & credited ${formatUsd(rev.rewardUsd)}.`,
      );
      await loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setBusyId(null);
    }
  };

  const rejectReview = async (rev: VideoAssessmentReview) => {
    if (!firebaseUser) return;
    setBusyId(rev.id);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'videoAssessmentReviews', rev.id), {
        status: 'rejected',
        reviewerNote: (reviewNotes[rev.id] || 'Failed verification check').slice(0, 500),
        reviewedBy: (firebaseUser.email || firebaseUser.uid).slice(0, 160),
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'VIDEO_ASSESSMENT_REJECTED',
        targetType: 'videoAssessmentReviews',
        targetId: rev.id,
        summary: `Rejected assessment submission for "${rev.assessmentTitle}" (${rev.clientName}).`,
      });
      await batch.commit();
      onToast('success', 'Submission rejected.');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `videoAssessmentReviews/${rev.id}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Video Operations &amp; Assessments</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Manage video campaigns, 20+ minute checkpoint assessments, signatures, and the 5-gate payout verification queue.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void loadAll()} className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs text-[#F8FAFC] rounded-xl cursor-pointer">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          <button type="button" onClick={() => setShowCampForm(true)} className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#00D98B] rounded-xl cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> New Campaign
          </button>
          <button type="button" onClick={() => setShowAssessForm(true)} className="cta-emerald-glow inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> New Assessment
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'campaigns', label: `Video Campaigns (${tasks.length})`, icon: PlaySquare },
            { id: 'assessments', label: `Video Assessments (${assessments.length})`, icon: Film },
            { id: 'reviews', label: `Review Queue & Signatures (${reviews.length})`, icon: ShieldCheck },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                section === t.id
                  ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30'
                  : 'glass-btn text-[#CBD5E1] border-white/[0.08]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {section === 'campaigns' && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-sm text-[#94A3B8]">Loading video campaigns...</div>
          ) : tasks.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#94A3B8]">No video campaigns published yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[#94A3B8] uppercase text-[11px]">
                    <th className="py-3 px-4">Campaign</th>
                    <th className="py-3 px-3">Category / Tier</th>
                    <th className="py-3 px-3">Duration</th>
                    <th className="py-3 px-3">Reward</th>
                    <th className="py-3 px-3">Completions</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {tasks.map((t) => {
                    const count = completions.filter((c) => c.taskId === t.id).length;
                    return (
                      <tr key={t.id} className="hover:bg-white/[0.03]">
                        <td className="py-3 px-4">
                          <p className="font-semibold text-[#F8FAFC]">{t.title}</p>
                          <p className="text-[11px] text-[#94A3B8]">{t.brand}</p>
                        </td>
                        <td className="py-3 px-3 text-[#CBD5E1] capitalize">{t.category} · {t.minTier}</td>
                        <td className="py-3 px-3 text-[#CBD5E1]">{t.durationSeconds}s</td>
                        <td className="py-3 px-3 font-semibold text-[#00D98B]">{formatUsd(t.rewardUsd)}</td>
                        <td className="py-3 px-3 text-[#CBD5E1]">{count}</td>
                        <td className="py-3 px-3"><StatusLabel status={t.active ? 'active' : 'suspended'} /></td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => void toggleCampaign(t)}
                            className="text-xs font-medium text-[#38BDF8] hover:underline cursor-pointer"
                          >
                            {t.active ? 'Pause' : 'Resume'}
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

      {section === 'assessments' && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          {assessments.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#94A3B8]">
              No dedicated video assessments configured yet. Videos over 20 minutes enforce checkpoint questions automatically.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[#94A3B8] uppercase text-[11px]">
                    <th className="py-3 px-4">Assessment</th>
                    <th className="py-3 px-3">Source</th>
                    <th className="py-3 px-3">Duration / Checkpoints</th>
                    <th className="py-3 px-3">Reward</th>
                    <th className="py-3 px-3">Gates</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {assessments.map((a) => (
                    <tr key={a.id} className="hover:bg-white/[0.03]">
                      <td className="py-3 px-4">
                        <p className="font-semibold text-[#F8FAFC]">{a.title}</p>
                        <p className="text-[11px] text-[#94A3B8]">Max {a.maxAttempts} attempt(s)</p>
                      </td>
                      <td className="py-3 px-3 uppercase text-[#CBD5E1]">{a.sourceType}</td>
                      <td className="py-3 px-3 text-[#CBD5E1]">
                        {a.durationMinutes} min · {a.checkpoints?.length || 0} Qs
                      </td>
                      <td className="py-3 px-3 font-semibold text-[#00D98B]">{formatUsd(a.rewardUsd)}</td>
                      <td className="py-3 px-3 text-[#38BDF8]">
                        {a.fiveGateRequired ? '5-Gate' : 'Standard'} {a.requireSignature ? '· Sig' : ''}
                      </td>
                      <td className="py-3 px-3"><StatusLabel status={a.status} /></td>
                      <td className="py-3 px-4 text-right space-x-2">
                        {a.status !== 'active' && (
                          <button type="button" onClick={() => void setAssessmentStatus(a, 'active')} className="text-[#00D98B] hover:underline cursor-pointer">Activate</button>
                        )}
                        {a.status === 'active' && (
                          <button type="button" onClick={() => void setAssessmentStatus(a, 'paused')} className="text-amber-300 hover:underline cursor-pointer">Pause</button>
                        )}
                        {a.status !== 'closed' && (
                          <button type="button" onClick={() => void setAssessmentStatus(a, 'closed')} className="text-[#94A3B8] hover:underline cursor-pointer">Close</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {section === 'reviews' && (
        <div className="space-y-4">
          {reviews.length === 0 ? (
            <div className="glass-panel rounded-2xl p-10 text-center text-sm text-[#94A3B8]">
              No video assessment submissions pending review. Quick campaign completions: <strong className="text-[#F8FAFC]">{completions.length}</strong>.
            </div>
          ) : (
            reviews.map((rev) => (
              <div key={rev.id} className="glass-panel rounded-2xl p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-[#F8FAFC]">{rev.assessmentTitle}</p>
                    <p className="text-xs text-[#94A3B8]">{rev.clientName} · {formatDateTime(rev.createdAt)}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-bold text-[#00D98B]">{formatUsd(rev.rewardUsd)}</span>
                    <StatusLabel status={rev.status} />
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                  <div className="p-2 rounded-lg bg-white/[0.04]">Watched: <strong>{rev.watchedMinutes}m</strong></div>
                  <div className={`p-2 rounded-lg bg-white/[0.04] ${rev.suspiciousSeekingCount > 0 ? 'text-rose-400' : ''}`}>Seeking Flags: <strong>{rev.suspiciousSeekingCount}</strong></div>
                  <div className={`p-2 rounded-lg bg-white/[0.04] ${rev.tabSwitchCount > 3 ? 'text-amber-300' : ''}`}>Tab Switches: <strong>{rev.tabSwitchCount}</strong></div>
                  <div className="p-2 rounded-lg bg-white/[0.04]">Checkpoints: <strong>{rev.checkpointsPassed}/{rev.checkpointsTotal}</strong></div>
                  <div className="p-2 rounded-lg bg-white/[0.04] truncate">Sig: <strong>{rev.signatureText || 'None'}</strong></div>
                </div>
                <input
                  value={reviewNotes[rev.id] ?? rev.reviewerNote ?? ''}
                  onChange={(e) => setReviewNotes((n) => ({ ...n, [rev.id]: e.target.value }))}
                  placeholder="Reviewer note for 5-gate decision..."
                  className="tp-input text-xs"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busyId === rev.id || Boolean(rev.payoutTxId)}
                    onClick={() => void approveReview(rev)}
                    className="cta-emerald-glow inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-lg cursor-pointer disabled:opacity-40"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> {rev.payoutTxId ? 'Credited' : '5-Gate Approve & Pay'}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === rev.id || Boolean(rev.payoutTxId)}
                    onClick={() => void rejectReview(rev)}
                    className="glass-btn inline-flex items-center gap-1 px-3 py-1.5 text-xs text-rose-400 rounded-lg cursor-pointer disabled:opacity-40"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Reject
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Create Campaign Modal */}
      {showCampForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm">
          <form onSubmit={createCampaign} className="glass-panel rounded-2xl w-full max-w-lg p-6 space-y-4">
            <h2 className="text-base font-bold text-[#F8FAFC]">Create Video Campaign</h2>
            <div className="grid grid-cols-2 gap-3">
              <input value={campTitle} onChange={(e) => setCampTitle(e.target.value)} placeholder="Campaign title" className="tp-input text-xs col-span-2" required />
              <input value={campBrand} onChange={(e) => setCampBrand(e.target.value)} placeholder="Brand / Sponsor" className="tp-input text-xs" required />
              <select value={campCategory} onChange={(e) => setCampCategory(e.target.value as VideoCategory)} className="tp-input text-xs">
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <input type="number" min="5" max="600" value={campDuration} onChange={(e) => setCampDuration(e.target.value)} placeholder="Seconds" className="tp-input text-xs" />
              <input type="number" step="0.1" min="0.1" max="50" value={campReward} onChange={(e) => setCampReward(e.target.value)} placeholder="Reward USD" className="tp-input text-xs" />
              <select value={campTier} onChange={(e) => setCampTier(e.target.value as PlanTier)} className="tp-input text-xs">
                <option value="starter">Starter</option>
                <option value="growth">Growth</option>
                <option value="pro">Pro</option>
              </select>
              <select value={campThumb} onChange={(e) => setCampThumb(e.target.value)} className="tp-input text-xs">
                <option value={MEDIA.thumbFintech}>Fintech Thumb</option>
                <option value={MEDIA.thumbEcommerce}>Commerce Thumb</option>
                <option value={MEDIA.thumbWellness}>Wellness Thumb</option>
                <option value={MEDIA.thumbMobility}>Mobility Thumb</option>
              </select>
              <textarea rows={2} value={campDesc} onChange={(e) => setCampDesc(e.target.value)} placeholder="Description" className="tp-input text-xs col-span-2" required />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCampForm(false)} className="glass-btn px-4 py-2 text-xs text-[#CBD5E1] rounded-xl cursor-pointer">Cancel</button>
              <button type="submit" className="cta-emerald-glow px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer">Publish</button>
            </div>
          </form>
        </div>
      )}

      {/* Create Assessment Modal */}
      {showAssessForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm overflow-y-auto">
          <form onSubmit={createAssessment} className="glass-panel rounded-2xl w-full max-w-2xl p-6 space-y-4 my-8">
            <h2 className="text-base font-bold text-[#F8FAFC]">Create Video Assessment (5-Gate)</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input value={aTitle} onChange={(e) => setATitle(e.target.value)} placeholder="Assessment title *" className="tp-input text-xs sm:col-span-2" required />
              <select value={aSourceType} onChange={(e) => setASourceType(e.target.value as 'youtube' | 'direct')} className="tp-input text-xs">
                <option value="youtube">YouTube Link</option>
                <option value="direct">Direct Video Upload</option>
              </select>
              <input type="number" min="1" value={aDurationMin} onChange={(e) => setADurationMin(e.target.value)} placeholder="Duration (minutes)" className="tp-input text-xs" />
              <input value={aSourceUrl} onChange={(e) => setASourceUrl(e.target.value)} placeholder="Video URL (YouTube or uploaded URL) *" className="tp-input text-xs sm:col-span-2" required />
              <label className="sm:col-span-2 glass-btn inline-flex items-center justify-center gap-2 px-3 py-2 text-xs text-[#38BDF8] rounded-xl cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                {uploadingVideo ? 'Uploading video to Firebase Storage...' : 'Or Upload Direct Video File'}
                <input type="file" accept="video/*" className="hidden" onChange={(e) => e.target.files?.[0] && void handleVideoFileUpload(e.target.files[0])} />
              </label>
              <input type="number" min="1" value={aIntervalMin} onChange={(e) => setAIntervalMin(e.target.value)} placeholder="Interval (min)" className="tp-input text-xs" />
              <input type="number" step="0.25" value={aReward} onChange={(e) => setAReward(e.target.value)} placeholder="Reward USD" className="tp-input text-xs" />
              <input type="number" min="10" max="100" value={aInitThresh} onChange={(e) => setAInitThresh(e.target.value)} placeholder="Initial threshold %" className="tp-input text-xs" />
              <input type="number" min="10" max="100" value={aReviewThresh} onChange={(e) => setAReviewThresh(e.target.value)} placeholder="Review threshold %" className="tp-input text-xs" />
              <select value={aCurrency} onChange={(e) => setACurrency(e.target.value as CurrencyCode)} className="tp-input text-xs">
                <option value="USD">USD</option><option value="KES">KES</option><option value="NGN">NGN</option><option value="GHS">GHS</option>
              </select>
              <input type="number" min="1" value={aMaxAttempts} onChange={(e) => setAMaxAttempts(e.target.value)} placeholder="Max attempts" className="tp-input text-xs" />
              <input type="date" value={aFrom} onChange={(e) => setAFrom(e.target.value)} className="tp-input text-xs" />
              <input type="date" value={aUntil} onChange={(e) => setAUntil(e.target.value)} className="tp-input text-xs" />
              <input value={aEligibility} onChange={(e) => setAEligibility(e.target.value)} placeholder="Eligibility" className="tp-input text-xs sm:col-span-2" />
              <textarea rows={2} value={aInstructions} onChange={(e) => setAInstructions(e.target.value)} placeholder="Viewing instructions *" className="tp-input text-xs sm:col-span-2" required />
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
              <input type="checkbox" checked={aRequireSig} onChange={(e) => setARequireSig(e.target.checked)} className="accent-[#00D98B]" />
              Require client signature attestation before payout
            </label>

            <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08] space-y-2">
              <p className="text-xs font-semibold text-[#F8FAFC]">
                Checkpoint Questions ({aCheckpoints.length}) {Number(aDurationMin) > 20 && <span className="text-amber-300">— Required for &gt;20 min videos</span>}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input value={cpMinute} onChange={(e) => setCpMinute(e.target.value)} type="number" min="1" placeholder="Min" className="tp-input text-xs" />
                <input value={cpQuestion} onChange={(e) => setCpQuestion(e.target.value)} placeholder="Question prompt" className="tp-input text-xs sm:col-span-3" />
                <input value={cpOptA} onChange={(e) => setCpOptA(e.target.value)} placeholder="Correct option" className="tp-input text-xs sm:col-span-2" />
                <input value={cpOptB} onChange={(e) => setCpOptB(e.target.value)} placeholder="Distractor option" className="tp-input text-xs sm:col-span-2" />
              </div>
              <button type="button" onClick={addCheckpoint} className="glass-btn px-3 py-1 text-xs text-[#00D98B] rounded-lg cursor-pointer">
                + Add Checkpoint
              </button>
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAssessForm(false)} className="glass-btn px-4 py-2 text-xs text-[#CBD5E1] rounded-xl cursor-pointer">Cancel</button>
              <button type="submit" className="cta-emerald-glow px-5 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer">Publish Assessment</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
