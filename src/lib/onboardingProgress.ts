import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { normalizeManualAccountStatus } from './registration';
import { TOTAL_TOUR_STEPS } from '../config/workplaceTour';
import type { UserProfile } from '../types';

export interface OnboardingProgressPatch {
  welcomePopupSeen?: boolean;
  welcomePopupSeenAt?: string;
  tutorialStarted?: boolean;
  tutorialCompleted?: boolean;
  tutorialCompletedAt?: string;
  currentTutorialStep?: number;
  lastTutorialUpdate?: string;
}

function localSeenKey(uid: string, triggerId?: string): string {
  return triggerId ? `tp_welcome_seen_${uid}_${triggerId}` : `tp_welcome_seen_${uid}`;
}

/**
 * Strictly determines whether the approval-triggered welcome popup should appear.
 * - NEVER shows for pending_activation, under_review, information_required, rejected, or suspended accounts.
 * - NEVER shows for staff/admin/super_admin accounts.
 * - Shows ONLY for active clients whose approval created an onboardingTriggerId (or recorded activatedAt)
 *   and who have NOT yet seen the welcome popup for that trigger.
 * - Preserves legacy active clients without unexpectedly interrupting them.
 */
export function shouldShowApprovalWelcomePopup(profile?: Partial<UserProfile> | null): boolean {
  if (!profile || !profile.uid) return false;
  if (profile.role && profile.role !== 'client') return false;
  if (normalizeManualAccountStatus(profile) !== 'active') return false;

  // Must explicitly be triggered by an authorized approval/activation event
  const hasApprovalTrigger = Boolean(profile.onboardingTriggerId) || Boolean(profile.activatedAt);
  if (!hasApprovalTrigger) return false;

  // If server explicitly reset welcomePopupSeen: false on fresh approval/activation, honor it
  if (profile.welcomePopupSeen === true) return false;
  if (!profile.onboardingTriggerId && profile.workplaceWelcomeSeen === true) return false;

  try {
    if (window.localStorage.getItem(localSeenKey(profile.uid, profile.onboardingTriggerId)) === '1') {
      return false;
    }
  } catch {
    // ignore storage errors
  }

  return true;
}

function clampStep(step: number): number {
  if (!Number.isFinite(step)) return 1;
  return Math.min(TOTAL_TOUR_STEPS, Math.max(1, Math.round(step)));
}

/**
 * Persists client-owned onboarding progress fields under users/{uid}.
 * Never touches account status, activation fields, or onboardingTriggerId.
 */
export async function saveOnboardingProgress(
  uid: string,
  patch: OnboardingProgressPatch,
): Promise<void> {
  if (!uid) return;
  const nowIso = new Date().toISOString();
  const safePayload: Record<string, unknown> = {
    lastTutorialUpdate: nowIso,
  };

  if (typeof patch.welcomePopupSeen === 'boolean') {
    safePayload.welcomePopupSeen = patch.welcomePopupSeen;
  }
  if (patch.welcomePopupSeenAt) {
    safePayload.welcomePopupSeenAt = patch.welcomePopupSeenAt;
  }
  if (typeof patch.tutorialStarted === 'boolean') {
    safePayload.tutorialStarted = patch.tutorialStarted;
  }
  if (typeof patch.tutorialCompleted === 'boolean') {
    safePayload.tutorialCompleted = patch.tutorialCompleted;
  }
  if (patch.tutorialCompletedAt) {
    safePayload.tutorialCompletedAt = patch.tutorialCompletedAt;
  }
  if (typeof patch.currentTutorialStep === 'number') {
    safePayload.currentTutorialStep = clampStep(patch.currentTutorialStep);
  }

  try {
    await updateDoc(doc(db, 'users', uid), {
      ...safePayload,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking if older firestore.rules are still being deployed in Firebase Console
  }
}

export function cacheWelcomeSeenLocally(uid: string, triggerId?: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(localSeenKey(uid, triggerId), '1');
    window.localStorage.setItem(`tp_welcome_seen_${uid}`, '1');
  } catch {
    // ignore storage errors
  }
}

export async function recordWelcomePopupDismissed(
  uid: string,
  triggerId?: string,
): Promise<void> {
  const nowIso = new Date().toISOString();
  cacheWelcomeSeenLocally(uid, triggerId);
  await saveOnboardingProgress(uid, {
    welcomePopupSeen: true,
    welcomePopupSeenAt: nowIso,
    lastTutorialUpdate: nowIso,
  });
}

export async function recordTutorialStarted(
  uid: string,
  triggerId?: string,
  initialStep = 1,
): Promise<void> {
  const nowIso = new Date().toISOString();
  cacheWelcomeSeenLocally(uid, triggerId);
  await saveOnboardingProgress(uid, {
    welcomePopupSeen: true,
    welcomePopupSeenAt: nowIso,
    tutorialStarted: true,
    currentTutorialStep: clampStep(initialStep),
    lastTutorialUpdate: nowIso,
  });
}

export async function recordTutorialStep(uid: string, step: number): Promise<void> {
  const nowIso = new Date().toISOString();
  await saveOnboardingProgress(uid, {
    tutorialStarted: true,
    currentTutorialStep: clampStep(step),
    lastTutorialUpdate: nowIso,
  });
}

export async function recordTutorialCompleted(uid: string): Promise<void> {
  const nowIso = new Date().toISOString();
  await saveOnboardingProgress(uid, {
    tutorialStarted: true,
    tutorialCompleted: true,
    tutorialCompletedAt: nowIso,
    currentTutorialStep: TOTAL_TOUR_STEPS,
    lastTutorialUpdate: nowIso,
  });
}

export async function recordTutorialSkipped(uid: string, currentStep: number): Promise<void> {
  const nowIso = new Date().toISOString();
  await saveOnboardingProgress(uid, {
    tutorialStarted: true,
    currentTutorialStep: clampStep(currentStep),
    lastTutorialUpdate: nowIso,
  });
}
