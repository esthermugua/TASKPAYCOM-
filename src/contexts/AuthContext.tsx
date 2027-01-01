import { createContext, useContext, useEffect, useRef, useState, useCallback, type ReactNode } from 'react';
import {
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  verifyPasswordResetCode,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type DocumentSnapshot,
} from 'firebase/firestore';
import { auth, db, gmailProvider, googleProvider, OperationType } from '../lib/firebase';
import { ACTIVE_FIREBASE_PROJECT_ID, ACTIVE_FIRESTORE_DATABASE_ID } from '../config/firebaseEnv';
import { clearAllMailboxSessions } from '../lib/gmailVault';
import {
  BRAND,
  DEFAULT_ROLE_PERMISSIONS,
  emailToInviteId,
  type AccountStatus,
  type UserRole,
} from '../config/brand';
import type { RoleInvite, UserPrivateProfile, UserProfile } from '../types';
import { makeId, todayDateKey } from '../lib/format';
import {
  REGISTRATION_REQUIRED_POLICIES,
  recordPolicyAcceptances,
} from '../lib/policyAcceptance';
import {
  ensureClientReferralCode,
  normalizeReferralCode,
  recordReferralAttributionOnce,
} from '../lib/referrals';
import {
  checkResetRateLimit,
  getPasswordResetActionSettings,
  isValidRecoveryEmail,
  mapActionCodeError,
  mapPasswordResetRequestError,
  normalizeRecoveryEmail,
  recordResetAttempt,
  type ResetCodeFailureReason,
} from '../lib/passwordRecovery';

interface AuthContextValue {
  authReady: boolean;
  firebaseUser: FirebaseUser | null;
  profile: UserProfile | null;
  privateProfile: UserPrivateProfile | null;
  role: UserRole;
  permissions: string[];
  accountStatus: AccountStatus;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isStaff: boolean;
  hasPermission: (perm: string) => boolean;
  signingIn: boolean;
  profileLoading: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (params: {
    fullName: string;
    email: string;
    phone: string;
    country: string;
    username: string;
    password: string;
    acceptedTerms?: boolean;
    referralCode?: string;
  }) => Promise<boolean>;
  resendVerificationEmail: () => Promise<boolean>;
  requestPasswordReset: (
    email: string,
  ) => Promise<{ ok: boolean; error?: string; cooldownSeconds?: number }>;
  verifyResetCode: (oobCode: string) => Promise<{
    ok: boolean;
    email?: string;
    reason?: ResetCodeFailureReason;
    error?: string;
  }>;
  completePasswordReset: (
    oobCode: string,
    newPassword: string,
  ) => Promise<{ ok: boolean; reason?: ResetCodeFailureReason; error?: string }>;
  signOut: () => Promise<void>;
  refreshPrivateProfile: () => Promise<void>;
  refreshAccount: () => Promise<void>;
  clearAuthError: () => void;
  gmailAccessToken: string | null;
  gmailConnecting: boolean;
  gmailError: string | null;
  connectGmail: () => Promise<boolean>;
  disconnectGmail: () => void;
  clearGmailToken: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function writeAuthLogSafe(params: {
  uid: string;
  email: string;
  role: UserRole;
  event: 'login' | 'invite_claimed' | 'account_created' | 'access_blocked';
  detail: string;
}) {
  try {
    const id = makeId('auth');
    await setDoc(doc(db, 'authLogs', id), {
      id,
      uid: params.uid,
      email: params.email.slice(0, 160),
      role: params.role,
      event: params.event,
      detail: params.detail.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Auth log write skipped:', err);
  }
}

interface RegistrationDraft {
  fullName?: string;
  phone?: string;
  username?: string;
  country?: string;
  acceptedTerms?: boolean;
  referralCode?: string;
}

async function reportRegistrationProfileIssue(
  user: FirebaseUser,
  stage: string,
  err: unknown,
): Promise<void> {
  try {
    const token = await user.getIdToken();
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code || 'unknown')
        : 'error';
    const message = err instanceof Error ? err.message : String(err);
    await fetch('/api/registration/report-issue', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        stage: stage.slice(0, 60),
        code: code.slice(0, 80),
        message: message.slice(0, 300),
      }),
    });
  } catch {
    // Non-blocking best-effort server log
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateProfile, setPrivateProfile] = useState<UserPrivateProfile | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  // In-memory only: NEVER persist OAuth access tokens to localStorage/sessionStorage
  const [gmailAccessToken, setGmailAccessToken] = useState<string | null>(null);
  const [gmailConnecting, setGmailConnecting] = useState(false);
  const [gmailError, setGmailError] = useState<string | null>(null);
  const profileUnsubRef = useRef<(() => void) | null>(null);
  const sessionSeqRef = useRef(0);
  const latestKnownProfileRef = useRef<UserProfile | null>(null);

  const loadPrivateProfile = useCallback(async (uid: string) => {
    try {
      const ref = doc(db, 'users', uid, 'private', 'profile');
      const snap = await getDoc(ref);
      setPrivateProfile(snap.exists() ? (snap.data() as UserPrivateProfile) : null);
    } catch (error) {
      console.error('Private profile read issue:', error);
    }
  }, []);

  const logFirestoreIssue = useCallback((error: unknown, operationType: OperationType, path: string) => {
    const errInfo = {
      error: error instanceof Error ? error.message : String(error),
      operationType,
      path,
      projectId: ACTIVE_FIREBASE_PROJECT_ID,
      databaseId: ACTIVE_FIRESTORE_DATABASE_ID,
      authInfo: {
        userId: auth.currentUser?.uid,
        email: auth.currentUser?.email,
        emailVerified: auth.currentUser?.emailVerified,
        isAnonymous: auth.currentUser?.isAnonymous,
        tenantId: auth.currentUser?.tenantId,
        providerInfo:
          auth.currentUser?.providerData?.map((provider) => ({
            providerId: provider.providerId,
            email: provider.email,
          })) || [],
      },
    };
    console.error('Firestore Error:', JSON.stringify(errInfo));
  }, []);

  const isPermissionDeniedError = (err: unknown): boolean => {
    if (!err || typeof err !== 'object') return false;
    const code = (err as { code?: string }).code || '';
    const msg = (err as { message?: string }).message || '';
    return code === 'permission-denied' || msg.includes('Missing or insufficient permissions');
  };

  const isOfflineOrTransientError = (err: unknown): boolean => {
    if (!err || typeof err !== 'object') return false;
    const code = (err as { code?: string }).code || '';
    const msg = ((err as { message?: string }).message || '').toLowerCase();
    return (
      code === 'unavailable' ||
      code === 'deadline-exceeded' ||
      msg.includes('client is offline') ||
      msg.includes('failed to get document because the client is offline') ||
      msg.includes('network')
    );
  };

  const formatProfilePermissionError = (
    uid: string,
    operation: 'GET' | 'CREATE' | 'UPDATE' | 'LISTEN' = 'GET',
    rawErr?: unknown,
  ): string => {
    const code =
      rawErr && typeof rawErr === 'object' && 'code' in rawErr
        ? String((rawErr as { code?: unknown }).code || '')
        : '';
    const detail = code ? ` [${code}]` : '';
    return `Database permission denied (${operation}${detail}) for your user profile (users/${uid}) on project ${ACTIVE_FIREBASE_PROJECT_ID} (database: ${ACTIVE_FIRESTORE_DATABASE_ID}). Ensure the latest firestore.rules are deployed to this database and Vercel VITE_FIREBASE_* variables match.`;
  };

  const ensureValidIdToken = useCallback(async (user: FirebaseUser, forceRefresh = false) => {
    try {
      if (forceRefresh) {
        await user.getIdToken(true);
        return;
      }
      const tokenResult = await user.getIdTokenResult();
      if (user.emailVerified && tokenResult.claims.email_verified !== true) {
        await user.getIdToken(true);
      }
    } catch {
      // Proceed with cached token; Firestore read/write error handling will surface any denial
    }
  }, []);

  const createMissingProfileSafely = useCallback(
    async (
      user: FirebaseUser,
      explicitDraft?: RegistrationDraft,
    ): Promise<'created' | 'exists' | 'permission-denied'> => {
      const email = (user.email || '').trim().toLowerCase();
      const isVerified = user.emailVerified === true;
      const isBootstrappedOwner =
        isVerified &&
        Boolean(BRAND.bootstrappedSuperAdminEmail) &&
        email === BRAND.bootstrappedSuperAdminEmail;
      const userRef = doc(db, 'users', user.uid);

      let pendingInvite: RoleInvite | null = null;
      if (isVerified && email) {
        try {
          const inviteId = emailToInviteId(email);
          const inviteSnap = await getDoc(doc(db, 'roleInvites', inviteId));
          if (inviteSnap.exists()) {
            const data = inviteSnap.data() as RoleInvite;
            if (data.status === 'pending' && data.email.toLowerCase() === email) {
              pendingInvite = data;
            }
          }
        } catch {
          pendingInvite = null;
        }
      }

      const initialRole: UserRole = isBootstrappedOwner
        ? 'super_admin'
        : pendingInvite
          ? pendingInvite.role
          : 'client';
      const initialDepartment = isBootstrappedOwner
        ? 'Executive Operations'
        : pendingInvite?.department || '';
      const initialPosition = isBootstrappedOwner
        ? 'Platform Owner'
        : pendingInvite?.position || '';
      const initialPermissions = isBootstrappedOwner
        ? DEFAULT_ROLE_PERMISSIONS.super_admin
        : pendingInvite?.permissions || [];

      let savedDraft: RegistrationDraft | null = explicitDraft || null;
      if (!savedDraft) {
        try {
          const rawDraft = window.localStorage.getItem(`taskpaycom_reg_draft_${user.uid}`);
          if (rawDraft) {
            savedDraft = JSON.parse(rawDraft) as RegistrationDraft;
          }
        } catch {
          savedDraft = null;
        }
      }

      const nowIso = new Date().toISOString();
      const cleanPhone = (savedDraft?.phone || '').trim().slice(0, 40);
      let rawRef = savedDraft?.referralCode || '';
      if (!rawRef) {
        try {
          rawRef = window.localStorage.getItem('taskpaycom_pending_ref') || '';
        } catch {
          rawRef = '';
        }
      }
      const cleanRef = rawRef ? normalizeReferralCode(rawRef) : '';

      const payload: Record<string, unknown> = {
        uid: user.uid,
        email: email.slice(0, 160),
        displayName: (savedDraft?.fullName || user.displayName || email.split('@')[0] || 'Client').slice(0, 100),
        // Do not copy an unreserved draft username onto users/{uid} before OnboardingFlow atomically reserves usernames/{handle}
        handle: '',
        photoURL: (user.photoURL || '').slice(0, 500),
        role: initialRole,
        department: initialDepartment.slice(0, 80),
        position: initialPosition.slice(0, 80),
        permissions: initialPermissions,
        status: initialRole === 'client' ? 'pending' : 'active',
        emailVerified: isVerified,
        onboardingComplete: initialRole !== 'client',
        ...(initialRole === 'client'
          ? {
              approvalStatus: 'pending',
              accountLifecycleStatus: 'pending_activation',
              registrationSubmittedAt: explicitDraft ? nowIso : '',
              ...(cleanPhone ? { contactPhone: cleanPhone } : {}),
              ...(savedDraft?.acceptedTerms
                ? {
                    termsAccepted: true,
                    privacyAccepted: true,
                    termsAcceptedAt: nowIso,
                    privacyAcceptedAt: nowIso,
                    termsVersion: 'TP-GEN-001',
                    privacyVersion: 'TP-GEN-002',
                  }
                : {}),
              ...(cleanRef ? { referralCodeUsed: cleanRef.slice(0, 32) } : {}),
              registrationHistory: [
                {
                  id: makeId('rh'),
                  stage: explicitDraft ? 'registered' : 'recovered',
                  title: explicitDraft
                    ? 'Client account registered'
                    : 'Missing client profile recovered',
                  detail: explicitDraft
                    ? 'Account created and initial client profile saved to Firestore.'
                    : 'Profile document was missing and safely initialized from Firebase Authentication without overwriting existing data.',
                  actorEmail: email || 'system',
                  timestampIso: nowIso,
                },
              ],
            }
          : {}),
        tier: 'starter',
        currency: 'USD',
        country: (savedDraft?.country || '').slice(0, 80),
        walletBalance: 0,
        pendingBalance: 0,
        totalEarned: 0,
        totalWithdrawn: 0,
        videosWatchedToday: 0,
        lastWatchDate: todayDateKey(),
        registrationMethod: user.providerData.some((p) => p.providerId === 'google.com')
          ? 'google'
          : user.providerData.some((p) => p.providerId === 'password')
            ? 'password'
            : 'unknown',
        lastLoginAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (initialRole === 'client' && !explicitDraft) {
        delete payload.registrationSubmittedAt;
      }

      // Final server existence check immediately prior to create to prevent overwriting an existing profile
      try {
        const doubleCheck = await getDocFromServer(userRef);
        if (doubleCheck.exists()) {
          return 'exists';
        }
      } catch (checkErr) {
        if (isPermissionDeniedError(checkErr)) {
          logFirestoreIssue(checkErr, OperationType.GET, `users/${user.uid}`);
          return 'permission-denied';
        }
        throw checkErr;
      }

      if (pendingInvite) {
        payload.lastInviteId = pendingInvite.id;
        const batch = writeBatch(db);
        batch.set(userRef, payload);
        batch.update(doc(db, 'roleInvites', pendingInvite.id), {
          status: 'claimed',
          claimedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        if (isVerified && email) {
          void writeAuthLogSafe({
            uid: user.uid,
            email,
            role: initialRole,
            event: 'invite_claimed',
            detail: `Account created and claimed ${initialRole} invite for ${initialDepartment}.`,
          });
        }
        return 'created';
      }

      try {
        await setDoc(userRef, payload);
      } catch (createErr) {
        if (!isPermissionDeniedError(createErr)) throw createErr;
        // Fallback for older deployed Firestore rules that omit later optional user fields
        const withoutLatestOptional: Record<string, unknown> = { ...payload };
        delete withoutLatestOptional.registrationMethod;
        try {
          await setDoc(userRef, withoutLatestOptional);
        } catch (secondErr) {
          if (!isPermissionDeniedError(secondErr)) throw secondErr;
          const coreWithRef: Record<string, unknown> = {
            uid: user.uid,
            email: email.slice(0, 160),
            displayName: payload.displayName,
            role: initialRole,
            status: initialRole === 'client' ? 'pending' : 'active',
            emailVerified: isVerified,
            onboardingComplete: initialRole !== 'client',
            ...(initialRole === 'client'
              ? {
                  approvalStatus: 'pending',
                  accountLifecycleStatus: 'pending_activation',
                  ...(cleanRef ? { referralCodeUsed: cleanRef.slice(0, 32) } : {}),
                }
              : {}),
            tier: 'starter',
            currency: 'USD',
            walletBalance: 0,
            pendingBalance: 0,
            totalEarned: 0,
            totalWithdrawn: 0,
            videosWatchedToday: 0,
            lastWatchDate: todayDateKey(),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          try {
            await setDoc(userRef, coreWithRef);
          } catch (thirdErr) {
            if (!isPermissionDeniedError(thirdErr) || !cleanRef) {
              void reportRegistrationProfileIssue(user, 'profile_create_core', thirdErr);
              if (isPermissionDeniedError(thirdErr)) {
                logFirestoreIssue(thirdErr, OperationType.CREATE, `users/${user.uid}`);
                return 'permission-denied';
              }
              throw thirdErr;
            }
            const bareCore = { ...coreWithRef };
            delete bareCore.referralCodeUsed;
            try {
              await setDoc(userRef, bareCore);
            } catch (fourthErr) {
              void reportRegistrationProfileIssue(user, 'profile_create_core', fourthErr);
              if (isPermissionDeniedError(fourthErr)) {
                logFirestoreIssue(fourthErr, OperationType.CREATE, `users/${user.uid}`);
                return 'permission-denied';
              }
              throw fourthErr;
            }
          }
        }
      }

      // Persist initial private contact phone right away so it is never trapped in one browser's localStorage
      if (initialRole === 'client' && cleanPhone && email) {
        try {
          const privateRef = doc(db, 'users', user.uid, 'private', 'profile');
          const privSnap = await getDocFromServer(privateRef);
          if (!privSnap.exists()) {
            await setDoc(privateRef, {
              uid: user.uid,
              email: email.slice(0, 160),
              phone: cleanPhone.slice(0, 30),
              payoutMethod: 'bank',
              updatedAt: serverTimestamp(),
            });
          }
        } catch (privErr) {
          console.warn('Initial private profile phone write skipped:', privErr);
        }
      }

      if (isVerified && initialRole === 'client' && savedDraft?.acceptedTerms) {
        void recordPolicyAcceptances({
          userId: user.uid,
          clientName: String(payload.displayName || 'Client'),
          policies: REGISTRATION_REQUIRED_POLICIES,
          event: 'registration',
        }).catch((err) => console.warn('Policy acceptance write skipped:', err));
      }
      if (initialRole === 'client' && cleanRef) {
        void recordReferralAttributionOnce({
          referredUid: user.uid,
          referredName: String(payload.displayName || 'Client'),
          referredEmail: email,
          rawCode: cleanRef,
          emailVerified: isVerified,
          registrationSource: String(payload.registrationMethod || 'unknown'),
          registeredAtIso: nowIso,
        })
          .then((res) => {
            if (res.recorded || res.alreadyExists || res.fatal) {
              if (res.fatal && res.error) {
                console.warn('Referral attribution rejected:', res.error);
              }
              if (isVerified || res.recorded || res.alreadyExists) {
                try {
                  window.localStorage.removeItem('taskpaycom_pending_ref');
                } catch {
                  // ignore
                }
              }
            }
          })
          .catch((err) => console.warn('Referral attribution skipped:', err));
      }
      if (isVerified && initialRole === 'client') {
        void ensureClientReferralCode(user.uid, String(payload.displayName || 'TASKPAY Client')).catch((err) =>
          console.warn('Referral code initialization skipped:', err),
        );
      }
      if (isVerified && email) {
        void writeAuthLogSafe({
          uid: user.uid,
          email,
          role: initialRole,
          event: 'account_created',
          detail: `New ${initialRole} account registered via unified login portal.`,
        });
      }
      return 'created';
    },
    [logFirestoreIssue],
  );

  // Best-effort metadata sync for an already-existing profile.
  // NEVER throws or blocks profile reading when metadata updates are denied by rules.
  const syncExistingProfileMetadataBestEffort = useCallback(
    async (user: FirebaseUser, existing: UserProfile) => {
      if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
      const email = (user.email || '').trim().toLowerCase();
      const isVerified = user.emailVerified === true;
      if (!isVerified) return;

      const isBootstrappedOwner =
        isVerified &&
        Boolean(BRAND.bootstrappedSuperAdminEmail) &&
        email === BRAND.bootstrappedSuperAdminEmail;
      const userRef = doc(db, 'users', user.uid);

      let pendingInvite: RoleInvite | null = null;
      if (email) {
        try {
          const inviteId = emailToInviteId(email);
          const inviteSnap = await getDoc(doc(db, 'roleInvites', inviteId));
          if (inviteSnap.exists()) {
            const data = inviteSnap.data() as RoleInvite;
            if (data.status === 'pending' && data.email.toLowerCase() === email) {
              pendingInvite = data;
            }
          }
        } catch {
          pendingInvite = null;
        }
      }

      if (pendingInvite) {
        try {
          const batch = writeBatch(db);
          batch.update(userRef, {
            role: pendingInvite.role,
            department: (pendingInvite.department || '').slice(0, 80),
            position: (pendingInvite.position || '').slice(0, 80),
            permissions: pendingInvite.permissions || [],
            lastInviteId: pendingInvite.id,
            emailVerified: isVerified,
            lastLoginAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'roleInvites', pendingInvite.id), {
            status: 'claimed',
            claimedByUid: user.uid,
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
          void writeAuthLogSafe({
            uid: user.uid,
            email,
            role: pendingInvite.role,
            event: 'invite_claimed',
            detail: `Existing account upgraded to ${pendingInvite.role} (${pendingInvite.department}).`,
          });
        } catch (inviteErr) {
          logFirestoreIssue(inviteErr, OperationType.UPDATE, `users/${user.uid}`);
        }
        return;
      }

      let pendingDraftRef = '';
      try {
        const rawDraft = window.localStorage.getItem(`taskpaycom_reg_draft_${user.uid}`);
        if (rawDraft) {
          const parsed = JSON.parse(rawDraft) as Partial<RegistrationDraft>;
          pendingDraftRef = parsed.referralCode || '';
        }
      } catch {
        pendingDraftRef = '';
      }
      if (!pendingDraftRef) {
        try {
          pendingDraftRef = window.localStorage.getItem('taskpaycom_pending_ref') || '';
        } catch {
          pendingDraftRef = '';
        }
      }
      const existingRefCode = normalizeReferralCode(existing.referralCodeUsed || '');
      const candidateRefCode = existingRefCode || normalizeReferralCode(pendingDraftRef);

      const updates: Record<string, unknown> = {
        emailVerified: isVerified,
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (email && existing.email !== email) {
        updates.email = email.slice(0, 160);
      }
      if (!existingRefCode && candidateRefCode && existing.role === 'client') {
        updates.referralCodeUsed = candidateRefCode.slice(0, 32);
      }
      if (isBootstrappedOwner && existing.role !== 'super_admin') {
        updates.role = 'super_admin';
        updates.department = 'Executive Operations';
        updates.position = 'Platform Owner';
        updates.permissions = DEFAULT_ROLE_PERMISSIONS.super_admin;
      }

      try {
        await updateDoc(userRef, updates);
      } catch (updateErr) {
        if (!isPermissionDeniedError(updateErr)) {
          logFirestoreIssue(updateErr, OperationType.UPDATE, `users/${user.uid}`);
          return;
        }
        try {
          await updateDoc(userRef, { updatedAt: serverTimestamp() });
        } catch (fallbackErr) {
          if (isPermissionDeniedError(fallbackErr)) {
            console.warn(
              `Login metadata update skipped for users/${user.uid}: existing profile loaded, but deployed Firestore rules denied metadata update.`,
            );
          } else {
            logFirestoreIssue(fallbackErr, OperationType.UPDATE, `users/${user.uid}`);
          }
        }
      }

      const effectiveRole: UserRole = isBootstrappedOwner ? 'super_admin' : existing.role;
      if (isVerified && effectiveRole === 'client') {
        void ensureClientReferralCode(
          user.uid,
          String(existing.displayName || user.displayName || 'TASKPAY Client'),
        ).catch((err) => console.warn('Referral code sync skipped:', err));

        if (candidateRefCode) {
          void recordReferralAttributionOnce({
            referredUid: user.uid,
            referredName: String(existing.displayName || user.displayName || 'Client'),
            referredEmail: email || existing.email || '',
            rawCode: candidateRefCode,
            emailVerified: true,
            registrationSource: String(existing.registrationMethod || 'unknown'),
            registeredAtIso: existing.registrationSubmittedAt || undefined,
          })
            .then((res) => {
              if (res.recorded || res.alreadyExists || res.fatal) {
                try {
                  window.localStorage.removeItem('taskpaycom_pending_ref');
                } catch {
                  // ignore
                }
              }
            })
            .catch((err) => console.warn('Referral attribution sync skipped:', err));
        }
      }

      if (email) {
        const blocked = existing.status !== 'active';
        void writeAuthLogSafe({
          uid: user.uid,
          email,
          role: effectiveRole,
          event: blocked ? 'access_blocked' : 'login',
          detail: blocked
            ? `Access blocked: account status is ${existing.status}.`
            : `Signed in and routed to ${effectiveRole} workplace.`,
        });
      }
    },
    [logFirestoreIssue],
  );

  const attachProfileListener = useCallback(
    (user: FirebaseUser, seq: number) => {
      if (profileUnsubRef.current) {
        profileUnsubRef.current();
        profileUnsubRef.current = null;
      }
      const userRef = doc(db, 'users', user.uid);
      profileUnsubRef.current = onSnapshot(
        userRef,
        (docSnap) => {
          if (seq !== sessionSeqRef.current) return;
          if (docSnap.exists()) {
            const data = docSnap.data() as UserProfile;
            if (data.uid !== user.uid) {
              setAuthError(`Account profile UID mismatch at users/${user.uid}.`);
              setAuthReady(true);
              return;
            }
            const prev = latestKnownProfileRef.current;
            const prevActive =
              prev?.accountLifecycleStatus === 'active' ||
              prev?.accountLifecycleStatus === 'ACTIVE_REVIEW_PENDING' ||
              prev?.accountLifecycleStatus === 'ACTIVE_VERIFIED' ||
              prev?.accountLifecycleStatus === 'ACTIVE';
            const nextActive =
              data.accountLifecycleStatus === 'active' ||
              data.accountLifecycleStatus === 'ACTIVE_REVIEW_PENDING' ||
              data.accountLifecycleStatus === 'ACTIVE_VERIFIED' ||
              data.accountLifecycleStatus === 'ACTIVE';
            const wouldRegress =
              docSnap.metadata.fromCache &&
              prev !== null &&
              ((prev.onboardingComplete && !data.onboardingComplete) ||
                (prev.approvalStatus === 'approved' && data.approvalStatus !== 'approved') ||
                (prevActive && !nextActive));
            if (!wouldRegress) {
              latestKnownProfileRef.current = data;
              setProfile(data);
              setAuthError(null);
            }
          }
          setAuthReady(true);
        },
        (error) => {
          if (seq !== sessionSeqRef.current) return;
          // Do NOT throw uncaught inside onSnapshot error callback; preserve any loaded profile and allow retry.
          logFirestoreIssue(error, OperationType.GET, `users/${user.uid}`);
          if (!latestKnownProfileRef.current) {
            if (isPermissionDeniedError(error)) {
              setAuthError(formatProfilePermissionError(user.uid, 'LISTEN', error));
            } else {
              setAuthError(
                `Unable to load your account profile (users/${user.uid}) right now. Click Retry Account Sync to try again.`,
              );
            }
          }
          setAuthReady(true);
        },
      );
    },
    [logFirestoreIssue],
  );

  // Read-first, non-destructive profile loader & recovery coordinator.
  const loadAndRecoverUserProfile = useCallback(
    async (user: FirebaseUser, opts?: { forceTokenRefresh?: boolean }) => {
      const seq = ++sessionSeqRef.current;
      setProfileLoading(true);
      try {
        await ensureValidIdToken(user, Boolean(opts?.forceTokenRefresh));
        if (seq !== sessionSeqRef.current) return;

        const userRef = doc(db, 'users', user.uid);
        let serverSnap: DocumentSnapshot | null = null;
        let readCameFromServer = false;

        try {
          serverSnap = await getDocFromServer(userRef);
          readCameFromServer = true;
        } catch (readErr) {
          if (isPermissionDeniedError(readErr)) {
            // Retry once with a forced ID token refresh in case claims were stale
            if (!opts?.forceTokenRefresh) {
              await ensureValidIdToken(user, true);
              if (seq !== sessionSeqRef.current) return;
              try {
                serverSnap = await getDocFromServer(userRef);
                readCameFromServer = true;
              } catch (retryErr) {
                logFirestoreIssue(retryErr, OperationType.GET, `users/${user.uid}`);
                if (isPermissionDeniedError(retryErr)) {
                  setAuthError(formatProfilePermissionError(user.uid, 'GET', retryErr));
                } else {
                  setAuthError(
                    `Unable to read your account profile (users/${user.uid}). Click Retry Account Sync to try again.`,
                  );
                }
                setAuthReady(true);
                return;
              }
            } else {
              logFirestoreIssue(readErr, OperationType.GET, `users/${user.uid}`);
              setAuthError(formatProfilePermissionError(user.uid, 'GET', readErr));
              setAuthReady(true);
              return;
            }
          } else if (isOfflineOrTransientError(readErr)) {
            try {
              const cachedSnap = await getDoc(userRef);
              if (seq !== sessionSeqRef.current) return;
              if (cachedSnap.exists()) {
                serverSnap = cachedSnap;
              }
            } catch {
              // Fall through to listener / recoverable error below
            }
          } else {
            logFirestoreIssue(readErr, OperationType.GET, `users/${user.uid}`);
          }
        }

        if (seq !== sessionSeqRef.current) return;

        if (serverSnap && serverSnap.exists()) {
          const data = serverSnap.data() as UserProfile;
          if (data.uid !== user.uid) {
            setAuthError(`Account profile UID mismatch at users/${user.uid}.`);
            setAuthReady(true);
            return;
          }
          latestKnownProfileRef.current = data;
          setProfile(data);
          setAuthError(null);
          attachProfileListener(user, seq);
          setAuthReady(true);

          // Non-blocking best-effort metadata update & private profile load
          void syncExistingProfileMetadataBestEffort(user, data);
          void loadPrivateProfile(user.uid);
          return;
        }

        // Only attempt missing-profile recovery create when the server CONFIRMED !exists()
        if (readCameFromServer && serverSnap && !serverSnap.exists()) {
          if (!user.emailVerified) {
            setProfile(null);
            setPrivateProfile(null);
            setAuthReady(true);
            return;
          }
          let createOutcome: 'created' | 'exists' | 'permission-denied';
          try {
            createOutcome = await createMissingProfileSafely(user);
          } catch (createErr) {
            logFirestoreIssue(createErr, OperationType.CREATE, `users/${user.uid}`);
            if (isPermissionDeniedError(createErr)) {
              setAuthError(formatProfilePermissionError(user.uid, 'CREATE', createErr));
            } else {
              setAuthError(
                'Unable to complete initial profile recovery right now. No duplicate account was created — click Retry Account Sync.',
              );
            }
            setAuthReady(true);
            return;
          }
          if (seq !== sessionSeqRef.current) return;

          if (createOutcome === 'permission-denied') {
            setAuthError(formatProfilePermissionError(user.uid, 'CREATE'));
            setAuthReady(true);
            return;
          }

          try {
            const recoveredSnap = await getDocFromServer(userRef);
            if (seq !== sessionSeqRef.current) return;
            if (recoveredSnap.exists()) {
              const recoveredData = recoveredSnap.data() as UserProfile;
              if (recoveredData.uid === user.uid) {
                latestKnownProfileRef.current = recoveredData;
                setProfile(recoveredData);
                setAuthError(null);
                attachProfileListener(user, seq);
                void loadPrivateProfile(user.uid);
                setAuthReady(true);
                return;
              }
              setAuthError(`Account profile UID mismatch at users/${user.uid}.`);
              setAuthReady(true);
              return;
            }
          } catch (postCreateReadErr) {
            logFirestoreIssue(postCreateReadErr, OperationType.GET, `users/${user.uid}`);
          }
        }

        // Fallback for offline/transient read failures without overwriting any document
        attachProfileListener(user, seq);
        if (!readCameFromServer) {
          setAuthError(
            `Unable to reach the database to load your profile (users/${user.uid}). Check your connection and click Retry Account Sync.`,
          );
        } else {
          setAuthError(
            `Your profile record (users/${user.uid}) could not be loaded yet. Click Retry Account Sync to try again.`,
          );
        }
        setAuthReady(true);
      } finally {
        if (seq === sessionSeqRef.current) {
          setProfileLoading(false);
        }
      }
    },
    [
      attachProfileListener,
      createMissingProfileSafely,
      ensureValidIdToken,
      loadPrivateProfile,
      logFirestoreIssue,
      syncExistingProfileMetadataBestEffort,
    ],
  );

  useEffect(() => {
    let active = true;
    let authUnsub: (() => void) | null = null;

    const startAuth = async () => {
      try {
        if (typeof auth.authStateReady === 'function') {
          await auth.authStateReady();
        }
      } catch {
        // Proceed with onAuthStateChanged fallback
      }
      if (!active) return;

      authUnsub = onAuthStateChanged(auth, async (user) => {
        if (!active) return;
        if (profileUnsubRef.current) {
          profileUnsubRef.current();
          profileUnsubRef.current = null;
        }

        if (!user) {
          sessionSeqRef.current += 1;
          latestKnownProfileRef.current = null;
          setFirebaseUser(null);
          setProfile(null);
          setPrivateProfile(null);
          setAuthError(null);
          setProfileLoading(false);
          setGmailAccessToken(null);
          setGmailError(null);
          clearAllMailboxSessions();
          setAuthReady(true);
          return;
        }

        try {
          const wasVerified = user.emailVerified;
          await user.reload();
          if (!wasVerified && user.emailVerified) {
            await user.getIdToken(true);
          }
        } catch {
          // Offline or transient reload error — continue with restored auth state
        }
        if (!active) return;

        setFirebaseUser(user);
        if (!user.emailVerified) {
          sessionSeqRef.current += 1;
          latestKnownProfileRef.current = null;
          setProfile(null);
          setPrivateProfile(null);
          setProfileLoading(false);
          setAuthReady(true);

          // Safely ensure unverified email/password accounts still have a pending users/{uid}
          // profile in Firestore so administrators can see every registered client across devices.
          // Does NOT bypass email verification gate (App.tsx still holds them at AccountStatusGate).
          void (async () => {
            try {
              const userRef = doc(db, 'users', user.uid);
              const snap = await getDocFromServer(userRef);
              if (!snap.exists()) {
                const outcome = await createMissingProfileSafely(user);
                if (outcome === 'permission-denied') {
                  setAuthError(
                    'Your login account is created, but your registration profile could not be saved yet. Please verify your email and click Refresh status so no duplicate account is created.',
                  );
                }
              }
            } catch (err) {
              void reportRegistrationProfileIssue(user, 'unverified_profile_recovery', err);
            }
          })();
          return;
        }

        await loadAndRecoverUserProfile(user);
      });
    };

    void startAuth();

    return () => {
      active = false;
      sessionSeqRef.current += 1;
      if (authUnsub) authUnsub();
      if (profileUnsubRef.current) {
        profileUnsubRef.current();
        profileUnsubRef.current = null;
      }
    };
  }, [loadAndRecoverUserProfile]);

  const signInWithGoogle = useCallback(async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const err = error as { code?: string; message?: string };
      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') {
        setAuthError(null);
      } else if (err.code === 'auth/account-exists-with-different-credential') {
        setAuthError('An account already exists with this email using a different sign-in method. Sign in with your existing method first to prevent duplicate accounts.');
      } else if (err.code === 'auth/popup-blocked') {
        setAuthError('The sign-in popup was blocked by your browser. Allow popups for this site and try again.');
      } else if (err.code === 'auth/network-request-failed') {
        setAuthError('Network connection error. Check your internet connection and try again.');
      } else {
        setAuthError(err.message || 'Unable to sign in with Google right now.');
      }
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
    } catch (error) {
      const err = error as { code?: string; message?: string };
      if (err.code === 'auth/operation-not-allowed') {
        setAuthError('Email/password sign-in is not yet enabled in Firebase Authentication. Enable the Email/Password provider in your Firebase Console or continue with Google.');
      } else if (err.code === 'auth/invalid-credential' || err.code === 'auth/wrong-password' || err.code === 'auth/user-not-found') {
        setAuthError('Incorrect email or password. If you originally registered with Google, click "Continue with Google".');
      } else if (err.code === 'auth/invalid-email') {
        setAuthError('Enter a valid email address (for example, name@example.com).');
      } else if (err.code === 'auth/user-disabled') {
        setAuthError('This account has been disabled. Contact support@taskpay.com for assistance.');
      } else if (err.code === 'auth/network-request-failed') {
        setAuthError('Network connection error. Check your internet connection and try again.');
      } else if (err.code === 'auth/too-many-requests') {
        setAuthError('Too many attempts. Please wait a moment and try again.');
      } else {
        setAuthError(err.message || 'Unable to sign in right now.');
      }
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signUpWithEmail = useCallback(
    async (params: {
      fullName: string;
      email: string;
      phone: string;
      country: string;
      username: string;
      password: string;
      acceptedTerms?: boolean;
      referralCode?: string;
    }): Promise<boolean> => {
      setSigningIn(true);
      setAuthError(null);
      try {
        const cleanEmail = params.email.trim().toLowerCase();
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, params.password);
        await updateProfile(cred.user, { displayName: params.fullName.trim().slice(0, 100) });

        const explicitDraft: RegistrationDraft = {
          fullName: params.fullName.trim().slice(0, 100),
          phone: params.phone.trim().slice(0, 30),
          country: params.country.trim().slice(0, 80),
          username: params.username.trim().replace(/^@/, '').toLowerCase().slice(0, 40),
          acceptedTerms: Boolean(params.acceptedTerms),
          referralCode: params.referralCode ? normalizeReferralCode(params.referralCode) : undefined,
        };

        // Persist non-sensitive onboarding draft as a backup only (NEVER store passwords)
        try {
          window.localStorage.setItem(
            `taskpaycom_reg_draft_${cred.user.uid}`,
            JSON.stringify(explicitDraft),
          );
        } catch {
          // Ignore storage quota issues gracefully
        }

        // Immediately create the real users/{uid} + private/profile records in Firestore
        let profileSaved = false;
        try {
          const outcome = await createMissingProfileSafely(cred.user, explicitDraft);
          profileSaved = outcome === 'created' || outcome === 'exists';
          if (outcome === 'permission-denied') {
            setAuthError(
              'Your login account was created, so do NOT register again. However, saving your registration profile was blocked by database permissions. Please open your verification email and click Refresh status to complete setup.',
            );
          }
        } catch (profileErr) {
          void reportRegistrationProfileIssue(cred.user, 'signup_profile_create', profileErr);
          setAuthError(
            'Your login account was created (do NOT create a duplicate account), but saving your profile encountered an error. Open your verification email and click Refresh status to finish setup.',
          );
        }

        try {
          await sendEmailVerification(cred.user);
        } catch (verifyErr) {
          void reportRegistrationProfileIssue(cred.user, 'send_email_verification', verifyErr);
          if (profileSaved) {
            setAuthError(
              'Your account and profile were created, but we could not send the verification email yet. Click Resend verification email on the next screen.',
            );
          }
        }
        return true;
      } catch (error) {
        const err = error as { code?: string; message?: string };
        if (err.code === 'auth/operation-not-allowed') {
          setAuthError('Email/password registration is not yet enabled in Firebase Authentication. Enable the Email/Password provider in your Firebase Console or use "Continue with Google".');
        } else if (err.code === 'auth/email-already-in-use') {
          setAuthError('An account already exists with this email address. Please sign in with your existing method (Google or Password) to avoid creating a duplicate account.');
        } else if (err.code === 'auth/weak-password') {
          setAuthError('Please choose a stronger password (at least 8 characters with mixed case, numbers, and a symbol).');
        } else {
          setAuthError(err.message || 'Unable to register with email right now.');
        }
        return false;
      } finally {
        setSigningIn(false);
      }
    },
    [createMissingProfileSafely],
  );

  const resendVerificationEmail = useCallback(async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    try {
      await sendEmailVerification(auth.currentUser);
      setAuthError(null);
      return true;
    } catch (error) {
      const err = error as { message?: string };
      setAuthError(err.message || 'Unable to send verification email right now.');
      return false;
    }
  }, []);

  const requestPasswordReset = useCallback(
    async (
      rawEmail: string,
    ): Promise<{ ok: boolean; error?: string; cooldownSeconds?: number }> => {
      const cleanEmail = normalizeRecoveryEmail(rawEmail);
      if (!isValidRecoveryEmail(cleanEmail)) {
        return {
          ok: false,
          error: 'Enter a valid email address associated with your TASKPAYCOM account.',
        };
      }

      const rate = checkResetRateLimit();
      if (!rate.allowed) {
        return {
          ok: false,
          error: rate.message || 'Please wait before requesting another reset link.',
          cooldownSeconds: rate.waitSeconds,
        };
      }

      try {
        await sendPasswordResetEmail(auth, cleanEmail, getPasswordResetActionSettings());
        const cooldownSeconds = recordResetAttempt();
        return { ok: true, cooldownSeconds };
      } catch (error) {
        const err = error as { code?: string };
        // Prevent account enumeration: even if user-not-found ever surfaces, return generic success.
        if (err.code === 'auth/user-not-found') {
          const cooldownSeconds = recordResetAttempt();
          return { ok: true, cooldownSeconds };
        }
        return {
          ok: false,
          error: mapPasswordResetRequestError(err.code),
        };
      }
    },
    [],
  );

  const verifyResetCode = useCallback(
    async (
      oobCode: string,
    ): Promise<{
      ok: boolean;
      email?: string;
      reason?: ResetCodeFailureReason;
      error?: string;
    }> => {
      const trimmed = oobCode.trim();
      if (!trimmed || trimmed.length < 10) {
        return {
          ok: false,
          reason: 'invalid',
          error: 'This password reset link is missing or malformed. Please request a new reset link.',
        };
      }
      try {
        const email = await verifyPasswordResetCode(auth, trimmed);
        return { ok: true, email };
      } catch (error) {
        const err = error as { code?: string };
        const mapped = mapActionCodeError(err.code);
        return { ok: false, reason: mapped.reason, error: mapped.message };
      }
    },
    [],
  );

  const completePasswordReset = useCallback(
    async (
      oobCode: string,
      newPassword: string,
    ): Promise<{ ok: boolean; reason?: ResetCodeFailureReason; error?: string }> => {
      const trimmed = oobCode.trim();
      if (!trimmed) {
        return {
          ok: false,
          reason: 'invalid',
          error: 'This password reset link is missing or has already been used.',
        };
      }
      try {
        await confirmPasswordReset(auth, trimmed, newPassword);
        return { ok: true };
      } catch (error) {
        const err = error as { code?: string };
        const mapped = mapActionCodeError(err.code);
        return { ok: false, reason: mapped.reason, error: mapped.message };
      }
    },
    [],
  );

  const signOut = useCallback(async () => {
    setGmailAccessToken(null);
    setGmailError(null);
    clearAllMailboxSessions();
    await firebaseSignOut(auth);
  }, []);

  const clearGmailToken = useCallback(() => {
    setGmailAccessToken(null);
  }, []);

  const disconnectGmail = useCallback(() => {
    setGmailAccessToken(null);
    setGmailError(null);
  }, []);

  const connectGmail = useCallback(async (): Promise<boolean> => {
    if (!auth.currentUser) {
      setGmailError('Sign in to your TASKPAYCOM account before connecting Gmail.');
      return false;
    }
    setGmailConnecting(true);
    setGmailError(null);
    try {
      const hasGoogle = auth.currentUser.providerData.some((p) => p.providerId === 'google.com');
      const result = hasGoogle
        ? await reauthenticateWithPopup(auth.currentUser, gmailProvider)
        : await linkWithPopup(auth.currentUser, gmailProvider);
      const cred = GoogleAuthProvider.credentialFromResult(result);
      const token = cred?.accessToken || null;
      if (!token) {
        setGmailError('Google did not return an active Gmail access token. Please try connecting again.');
        return false;
      }
      setGmailAccessToken(token);
      return true;
    } catch (error) {
      const err = error as { code?: string; message?: string };
      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') {
        setGmailError(null);
      } else if (err.code === 'auth/user-mismatch') {
        setGmailError('Please select the same Google account you used to sign in to TASKPAYCOM.');
      } else if (err.code === 'auth/credential-already-in-use') {
        setGmailError('That Google account is already linked to another TASKPAYCOM user. Sign in with that Google account instead.');
      } else if (err.code === 'auth/popup-blocked') {
        setGmailError('Popup was blocked by your browser. Allow popups for this site and click Connect Gmail again.');
      } else {
        setGmailError(err.message || 'Unable to connect Gmail right now.');
      }
      return false;
    } finally {
      setGmailConnecting(false);
    }
  }, []);

  const refreshPrivateProfile = useCallback(async () => {
    if (firebaseUser) {
      await loadPrivateProfile(firebaseUser.uid);
    }
  }, [firebaseUser, loadPrivateProfile]);

  const refreshAccount = useCallback(async () => {
    if (!auth.currentUser) return;
    setProfileLoading(true);
    try {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      const refreshed = auth.currentUser;
      setFirebaseUser(refreshed);
      if (refreshed.emailVerified) {
        await loadAndRecoverUserProfile(refreshed, { forceTokenRefresh: true });
      } else {
        const userRef = doc(db, 'users', refreshed.uid);
        const snap = await getDocFromServer(userRef);
        if (!snap.exists()) {
          const outcome = await createMissingProfileSafely(refreshed);
          if (outcome === 'permission-denied') {
            setAuthError(formatProfilePermissionError(refreshed.uid, 'CREATE'));
          } else {
            setAuthError(null);
          }
        }
      }
    } catch (err) {
      logFirestoreIssue(err, OperationType.GET, `users/${auth.currentUser?.uid || 'unknown'}`);
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('Missing or insufficient permissions') && auth.currentUser) {
        setAuthError(formatProfilePermissionError(auth.currentUser.uid, 'GET', err));
      } else {
        setAuthError('Unable to synchronize your account profile right now. Please try again.');
      }
    } finally {
      setProfileLoading(false);
    }
  }, [createMissingProfileSafely, loadAndRecoverUserProfile, logFirestoreIssue]);

  const isVerifiedOwner =
    !!firebaseUser &&
    firebaseUser.emailVerified === true &&
    Boolean(BRAND.bootstrappedSuperAdminEmail) &&
    (firebaseUser.email || '').toLowerCase() === BRAND.bootstrappedSuperAdminEmail;

  const role: UserRole = isVerifiedOwner ? 'super_admin' : profile?.role || 'client';
  const accountStatus: AccountStatus = profile?.status || 'active';
  const permissions: string[] = isVerifiedOwner
    ? DEFAULT_ROLE_PERMISSIONS.super_admin
    : profile?.permissions && profile.permissions.length > 0
      ? profile.permissions
      : role === 'super_admin'
        ? DEFAULT_ROLE_PERMISSIONS.super_admin
        : role === 'admin'
          ? DEFAULT_ROLE_PERMISSIONS.admin
          : [];

  const isSuperAdmin = role === 'super_admin';
  const isAdmin = role === 'admin' || role === 'super_admin';
  const isStaff = role === 'staff' || role === 'admin' || role === 'super_admin';

  const hasPermission = useCallback(
    (perm: string) => isSuperAdmin || permissions.includes(perm),
    [isSuperAdmin, permissions],
  );

  return (
    <AuthContext.Provider
      value={{
        authReady,
        firebaseUser,
        profile,
        privateProfile,
        role,
        permissions,
        accountStatus,
        isSuperAdmin,
        isAdmin,
        isStaff,
        hasPermission,
        signingIn,
        profileLoading,
        authError,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        resendVerificationEmail,
        requestPasswordReset,
        verifyResetCode,
        completePasswordReset,
        signOut,
        refreshPrivateProfile,
        refreshAccount,
        clearAuthError: () => setAuthError(null),
        gmailAccessToken,
        gmailConnecting,
        gmailError,
        connectGmail,
        disconnectGmail,
        clearGmailToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
