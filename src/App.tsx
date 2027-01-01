import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ROLE_LABELS, ROLE_ROUTES } from './config/brand';
import { AUTH_PORTALS, resolveAuthPortal } from './config/authPortals';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AmbientBackdrop } from './components/AmbientBackdrop';
import { BrandMark } from './components/BrandMark';
import { LandingPage } from './components/public/LandingPage';
import { InfoPage } from './components/public/InfoPage';
import { PoliciesCentrePage } from './components/public/PoliciesCentrePage';
import { AcademicMarketplacePage } from './components/public/AcademicMarketplacePage';
import { LoginPage } from './components/auth/LoginPage';
import { ForgotPasswordPage } from './components/auth/ForgotPasswordPage';
import { ResetPasswordPage } from './components/auth/ResetPasswordPage';
import { AccountStatusGate } from './components/auth/AccountStatusGate';
import { OnboardingFlow } from './components/onboarding/OnboardingFlow';
import { ClientShell, type ClientTab } from './components/client/ClientShell';
import { ClientDashboard } from './components/client/ClientDashboard';
import { MyAcademicRequestsView } from './components/client/MyAcademicRequestsView';
import { VideoTasksView } from './components/client/VideoTasksView';
import { ClientHistoryView } from './components/client/ClientHistoryView';
import { DepositsView } from './components/client/DepositsView';
import { WalletView } from './components/client/WalletView';
import { SubscriptionsView } from './components/client/SubscriptionsView';
import { MembershipActivationView } from './components/client/MembershipActivationView';
import { ReferAndEarnView } from './components/client/ReferAndEarnView';
import { ReviewsSupportView } from './components/client/ReviewsSupportView';
import { RegistrationSuccessPage } from './components/client/RegistrationSuccessPage';
import { RegistrationStatusView } from './components/client/RegistrationStatusView';
import { ClientSectionGate } from './components/client/ClientSectionGate';
import { StaffWorkplace } from './components/staff/StaffWorkplace';
import { AdminWorkplace } from './components/admin/AdminWorkplace';
import { AdminShell, type AdminTab } from './components/admin/AdminShell';
import { AdminOverview } from './components/admin/AdminOverview';
import { ClientManagement } from './components/admin/ClientManagement';
import { ClientRegistrationManagement } from './components/admin/ClientRegistrationManagement';
import { ClientActivationManagement } from './components/admin/ClientActivationManagement';
import { PostActivationReviewAdmin } from './components/admin/PostActivationReviewAdmin';
import { MarketplaceControl } from './components/admin/MarketplaceControl';
import { AcademicMarketplaceAdmin } from './components/admin/AcademicMarketplaceAdmin';
import { VideoOperations } from './components/admin/VideoOperations';
import { VideoMonitoringAdmin } from './components/admin/VideoMonitoringAdmin';
import { PolicyComplianceCentre, type ComplianceSection } from './components/admin/PolicyComplianceCentre';
import { MembershipManagementAdmin } from './components/admin/MembershipManagementAdmin';
import { ReferralManagementAdmin } from './components/admin/ReferralManagementAdmin';
import { ClientComplianceView } from './components/client/ClientComplianceView';
import { loadClientActiveRestriction } from './lib/compliance';
import {
  DEFAULT_MEMBERSHIP_SETTINGS,
  computeEffectiveMembershipStatus,
} from './lib/membership';
import {
  WORKPLACE_ACTIVATION_WELCOME_BODY,
  WORKPLACE_ACTIVATION_WELCOME_TITLE,
  computeRegistrationState,
  emitAdminRegistrationAlert,
  getRegistrationReference,
  hasSeenWorkplaceWelcome,
  isActiveLifecycleStatus,
  markWorkplaceWelcomeSeen,
  purgeStaleRegistrationStorage,
  recordEmailVerifiedTimestamp,
} from './lib/registration';
import { authedFetch } from './lib/apiAuth';
import { autoActivateClientAccount, recordWorkplaceLinkOpened } from './lib/activationChecklist';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from './lib/firebase';
import { CheckCircle2, CreditCard, LogOut } from 'lucide-react';
import type { ClientRestrictionRecord } from './types/compliance';
import type { ClientMembershipRecord, MembershipSettings } from './types/membershipReferral';
import { FinanceControlCentre } from './components/admin/FinanceControlCentre';
import { CommercialControl } from './components/admin/CommercialControl';
import { CommsAndSupport } from './components/admin/CommsAndSupport';
import { PlatformControlSuite } from './components/admin/PlatformControlSuite';
import { SectionAccessControl } from './components/admin/SectionAccessControl';
import { AdminReports } from './components/admin/AdminReports';
import { TeamManagement } from './components/admin/TeamManagement';
import { NotificationsView } from './components/shared/NotificationsView';
import { ProfileSecurityView } from './components/shared/ProfileSecurityView';
import { GmailSupportView } from './components/shared/GmailSupportView';
import { Toast, type ToastMessage } from './components/Toast';

function normalizePath(raw: string): string {
  return raw.replace(/\/+$/, '') || '/';
}

function AppInner() {
  const {
    authReady,
    firebaseUser,
    profile,
    role,
    accountStatus,
    isSuperAdmin,
    isAdmin,
    isStaff,
    authError,
    refreshAccount,
    signOut,
  } = useAuth();

  const [pathname, setPathname] = useState<string>(() => normalizePath(window.location.pathname));
  const [search, setSearch] = useState<string>(() => window.location.search);
  const [clientTab, setClientTab] = useState<ClientTab>('dashboard');
  const [adminTab, setAdminTab] = useState<AdminTab>('overview');
  const [activationClientUid, setActivationClientUid] = useState<string | null>(null);
  const [workplaceLinkNotice, setWorkplaceLinkNotice] = useState<{
    type: 'expired' | 'revoked' | 'wrong_account' | 'invalid' | 'support';
    message: string;
  } | null>(null);
  const [activeRestriction, setActiveRestriction] = useState<ClientRestrictionRecord | null>(null);
  const [clientMembership, setClientMembership] = useState<ClientMembershipRecord | null>(null);
  const [membershipSettings, setMembershipSettings] = useState<MembershipSettings>({
    ...DEFAULT_MEMBERSHIP_SETTINGS,
  });
  const [membershipLoaded, setMembershipLoaded] = useState(false);
  const [showRegSuccess, setShowRegSuccess] = useState(false);
  const [gatedView, setGatedView] = useState<'status' | 'activation'>('status');
  const [dismissedWelcome, setDismissedWelcome] = useState(false);
  const [membershipBanner, setMembershipBanner] = useState<{
    settings: MembershipSettings;
    status: string;
  } | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const wasSignedIn = useRef(false);
  const verifiedWlinkRef = useRef<string>('');

  const navigate = useCallback((nextPath: string, replace = false) => {
    const hashIndex = nextPath.indexOf('#');
    const rawHash = hashIndex >= 0 ? nextPath.slice(hashIndex) : '';
    const withoutHash = hashIndex >= 0 ? nextPath.slice(0, hashIndex) : nextPath;

    const qIndex = withoutHash.indexOf('?');
    const rawPath = qIndex >= 0 ? withoutHash.slice(0, qIndex) : withoutHash;
    const rawSearch = qIndex >= 0 ? withoutHash.slice(qIndex) : '';
    const targetPath = normalizePath(rawPath || '/');
    const fullTarget = `${targetPath}${rawSearch}${rawHash}`;

    const currentFull = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (currentFull !== fullTarget) {
      if (replace) {
        window.history.replaceState({}, '', fullTarget);
      } else {
        window.history.pushState({}, '', fullTarget);
      }
    }
    const pathChanged = normalizePath(window.location.pathname) !== targetPath || pathname !== targetPath;
    setPathname(targetPath);
    setSearch(rawSearch);

    if (rawHash) {
      const targetId = rawHash.slice(1);
      const scrollToTarget = () => {
        const el = document.getElementById(targetId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      };
      if (pathChanged) {
        window.setTimeout(scrollToTarget, 120);
      } else {
        window.requestAnimationFrame(scrollToTarget);
      }
    } else {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [pathname]);

  useEffect(() => {
    const onPop = () => {
      setPathname(normalizePath(window.location.pathname));
      setSearch(window.location.search);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    const id = Date.now();
    setToast({ id, type, text });
    window.setTimeout(() => {
      setToast((curr) => (curr && curr.id === id ? null : curr));
    }, 4500);
  }, []);

  const isLoginRoute =
    pathname === '/login' ||
    pathname === '/register' ||
    pathname === '/staff/login' ||
    pathname === '/admin/login' ||
    pathname === '/super-admin/login';

  useEffect(() => {
    if (!authReady) return;
    const params = new URLSearchParams(search);
    const hasWlink = Boolean(params.get('wlink') && params.get('wtok'));

    if (!firebaseUser && pathname === '/client' && hasWlink) {
      try {
        window.sessionStorage.setItem('tp_return_to_workplace', `/client${search}`);
      } catch {
        // ignore storage errors
      }
      return;
    }

    if (firebaseUser && profile && isLoginRoute) {
      let returnTarget: string | null = null;
      try {
        const saved = window.sessionStorage.getItem('tp_return_to_workplace');
        if (saved && saved.startsWith('/client?wlink=')) {
          returnTarget = saved;
          window.sessionStorage.removeItem('tp_return_to_workplace');
        }
      } catch {
        // ignore
      }
      const requestedPortalId = resolveAuthPortal(pathname, search);
      const requestedPortal = AUTH_PORTALS[requestedPortalId];
      if (!requestedPortal.allowedRoles.includes(role)) {
        showToast(
          'error',
          `Access denied to ${requestedPortal.label}. Redirected to your authorized ${ROLE_LABELS[role]} Workplace.`,
        );
      }
      navigate(returnTarget || ROLE_ROUTES[role], true);
    } else if (wasSignedIn.current && !firebaseUser) {
      setClientTab('dashboard');
      setAdminTab('overview');
      if (['/client', '/staff', '/admin', '/super-admin'].includes(pathname)) {
        navigate('/', true);
      }
    }
    wasSignedIn.current = !!firebaseUser;
  }, [authReady, firebaseUser, profile, role, pathname, search, isLoginRoute, navigate, showToast]);

  // Verify direct client workplace access links strictly on the backend when opened by an authenticated user
  useEffect(() => {
    if (!authReady || !firebaseUser || pathname !== '/client') return;
    const params = new URLSearchParams(search);
    const linkId = params.get('wlink') || '';
    const wexp = params.get('wexp') || '';
    const wtok = params.get('wtok') || '';
    if (!linkId || !wtok) return;

    const key = `${firebaseUser.uid}:${linkId}:${wtok}`;
    if (verifiedWlinkRef.current === key) return;
    verifiedWlinkRef.current = key;

    let cancelled = false;
    void (async () => {
      try {
        const res = await authedFetch('/api/activation/workplace-link/verify', {
          method: 'POST',
          body: JSON.stringify({ linkId, wexp, wtok }),
        });
        const data = (await res.json()) as {
          valid?: boolean;
          reason?: string;
          error?: string;
          adminSupportView?: boolean;
          openCount?: number;
        };
        if (cancelled) return;

        // Always strip opaque link params from the address bar after verification
        window.history.replaceState({}, '', '/client');
        setSearch('');

        if (data.valid) {
          void recordWorkplaceLinkOpened(linkId, Number(data.openCount || 0));
          try {
            window.sessionStorage.removeItem('tp_return_to_workplace');
          } catch {
            // ignore
          }
          if (data.adminSupportView) {
            setWorkplaceLinkNotice({
              type: 'support',
              message: 'Opened via authorised administrator support link. Client identity and private credentials remain isolated.',
            });
          } else {
            setWorkplaceLinkNotice(null);
            showToast('success', 'Direct workplace link verified. Welcome to your TASKPAY.COM dashboard.');
          }
        } else if (data.reason === 'expired') {
          setWorkplaceLinkNotice({
            type: 'expired',
            message: data.error || 'This workplace access link has expired. Request a fresh link from TASKPAY.COM Support.',
          });
        } else if (data.reason === 'revoked') {
          setWorkplaceLinkNotice({
            type: 'revoked',
            message: data.error || 'This workplace access link has been revoked by administration.',
          });
        } else if (data.reason === 'wrong_account') {
          setWorkplaceLinkNotice({
            type: 'wrong_account',
            message: data.error || 'This workplace link belongs to a different TASKPAY.COM account.',
          });
        } else if (data.reason === 'account_not_active') {
          setGatedView('status');
          setClientTab('registration_status');
          showToast('error', data.error || 'Complete your outstanding activation requirement to enter your workplace.');
        } else {
          setWorkplaceLinkNotice({
            type: 'invalid',
            message: data.error || 'This workplace access link could not be verified.',
          });
        }
      } catch {
        if (!cancelled) {
          setWorkplaceLinkNotice({
            type: 'invalid',
            message: 'Unable to verify this workplace access link right now. Please try again.',
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser, pathname, search, showToast]);

  const isUnauthorizedRolePath =
    (pathname === '/super-admin' && !isSuperAdmin) ||
    (pathname === '/admin' && !isAdmin) ||
    (pathname === '/staff' && !isStaff);

  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    if (pathname === '/admin' && (adminTab === 'team' || adminTab === 'settings') && !isSuperAdmin) {
      setAdminTab('overview');
    }
  }, [authReady, firebaseUser, pathname, adminTab, isSuperAdmin]);

  useEffect(() => {
    if (authReady && firebaseUser && profile && isUnauthorizedRolePath) {
      navigate(ROLE_ROUTES[role], true);
    }
  }, [authReady, firebaseUser, profile, isUnauthorizedRolePath, role, navigate]);

  useEffect(() => {
    if (pathname === '/client' && search.includes('academicPayRef=')) {
      setClientTab('academic_requests');
    } else if (pathname === '/client' && search.includes('activationPayRef=')) {
      setClientTab('membership');
    }
  }, [pathname, search]);

  useEffect(() => {
    if (!authReady || !firebaseUser) {
      setActiveRestriction(null);
      setMembershipBanner(null);
      setClientMembership(null);
      setMembershipLoaded(false);
      setShowRegSuccess(false);
      return;
    }
    try {
      setShowRegSuccess(window.sessionStorage.getItem(`tp_reg_success_${firebaseUser.uid}`) === '1');
    } catch {
      setShowRegSuccess(false);
    }

    let cancelled = false;
    void loadClientActiveRestriction(firebaseUser.uid).then((res) => {
      if (!cancelled) setActiveRestriction(res);
    });

    if (role !== 'client') {
      setMembershipBanner(null);
      setMembershipLoaded(true);
      return () => {
        cancelled = true;
      };
    }

    let latestMem: ClientMembershipRecord | null = null;
    let latestSettings: MembershipSettings = { ...DEFAULT_MEMBERSHIP_SETTINGS };
    const syncBanner = () => {
      if (cancelled) return;
      if (!latestSettings.activationRequired) {
        setMembershipBanner(null);
        return;
      }
      const eff = computeEffectiveMembershipStatus(
        latestMem,
        latestSettings,
        profile?.registrationSubmittedAt || undefined,
      );
      if (eff.status === 'AWAITING_PAYMENT' || eff.status === 'EXPIRED') {
        setMembershipBanner({ settings: latestSettings, status: eff.status });
      } else {
        setMembershipBanner(null);
      }
    };

    const unsubMem = onSnapshot(
      doc(db, 'clientMemberships', firebaseUser.uid),
      (snap) => {
        latestMem = snap.exists() ? (snap.data() as ClientMembershipRecord) : null;
        if (!cancelled) {
          setClientMembership(latestMem);
          setMembershipLoaded(true);
          syncBanner();
        }
      },
      () => {
        if (!cancelled) setMembershipLoaded(true);
      },
    );
    const unsubSettings = onSnapshot(
      doc(db, 'membershipSettings', 'default'),
      (snap) => {
        if (snap.exists()) {
          latestSettings = {
            ...DEFAULT_MEMBERSHIP_SETTINGS,
            ...(snap.data() as Partial<MembershipSettings>),
          };
          if (!cancelled) {
            setMembershipSettings(latestSettings);
            syncBanner();
          }
        }
      },
      () => undefined,
    );

    return () => {
      cancelled = true;
      unsubMem();
      unsubSettings();
    };
  }, [authReady, firebaseUser, role, profile?.registrationSubmittedAt]);

  // Compute authoritative lifecycle state early so hooks can auto-activate & auto-admit active clients
  const activeRegState =
    firebaseUser && profile && role === 'client' && profile.uid === firebaseUser.uid
      ? computeRegistrationState({
          firebaseEmailVerified: Boolean(firebaseUser.emailVerified),
          profile,
          membership: clientMembership,
          membershipSettings,
          authUid: firebaseUser.uid,
        })
      : null;

  const autoActivateAttemptedRef = useRef<string>('');

  // Automatically activate clients who satisfy all 5 essential checks (including recovered pending accounts)
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile || role !== 'client' || !activeRegState) return;
    if (!activeRegState.eligibleForAutoActivation) return;
    if (autoActivateAttemptedRef.current === firebaseUser.uid) return;
    autoActivateAttemptedRef.current = firebaseUser.uid;
    void autoActivateClientAccount({
      uid: firebaseUser.uid,
      email: firebaseUser.email || profile.email || '',
      profile,
    }).then((res) => {
      if (res.activated) {
        purgeStaleRegistrationStorage(firebaseUser.uid);
        setShowRegSuccess(false);
        setClientTab('dashboard');
        showToast('success', 'Welcome to TASKPAY.COM! Your account is now active.');
        void refreshAccount();
      } else {
        autoActivateAttemptedRef.current = '';
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, firebaseUser?.uid, role, activeRegState?.eligibleForAutoActivation]);

  // Whenever the account is ACTIVE_REVIEW_PENDING or ACTIVE_VERIFIED, purge stale browser drafts /
  // session flags so refreshes and logins land directly inside the workplace (never Step 5).
  useEffect(() => {
    if (!authReady || !firebaseUser || !activeRegState) return;
    if (activeRegState.workplaceGranted && isActiveLifecycleStatus(activeRegState.lifecycleStatus)) {
      purgeStaleRegistrationStorage(firebaseUser.uid);
      setShowRegSuccess(false);
    }
  }, [authReady, firebaseUser, activeRegState?.workplaceGranted, activeRegState?.lifecycleStatus]);

  // Persist emailVerifiedAt timestamp & notify admin review queue once verified
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile || role !== 'client') return;
    if (firebaseUser.emailVerified && profile.onboardingComplete && !profile.emailVerifiedAt) {
      void recordEmailVerifiedTimestamp(firebaseUser.uid);
      if (profile.approvalStatus === 'pending') {
        void emitAdminRegistrationAlert({
          uid: firebaseUser.uid,
          event: 'verified',
          clientName: profile.displayName || 'Client',
          clientEmail: firebaseUser.email || '',
          reference: getRegistrationReference(profile),
        });
      }
    }
  }, [authReady, firebaseUser, profile, role]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col items-center justify-center gap-4 relative overflow-hidden">
        <AmbientBackdrop />
        <div className="relative z-10 flex flex-col items-center gap-4">
          <BrandMark />
          <p className="text-xs font-medium text-[#94A3B8]">Initializing workspace...</p>
        </div>
      </div>
    );
  }

  if (pathname === '/terms') {
    return (
      <>
        <PoliciesCentrePage
          slug="TP-GEN-001"
          isAuthenticated={!!firebaseUser}
          onNavigate={(p) => navigate(p)}
          onOpenAuth={() => navigate('/login')}
          onEnterPortal={() => navigate(ROLE_ROUTES[role])}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }
  if (pathname === '/privacy') {
    return (
      <>
        <PoliciesCentrePage
          slug="TP-GEN-002"
          isAuthenticated={!!firebaseUser}
          onNavigate={(p) => navigate(p)}
          onOpenAuth={() => navigate('/login')}
          onEnterPortal={() => navigate(ROLE_ROUTES[role])}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }
  if (pathname === '/guidelines') {
    return (
      <>
        <PoliciesCentrePage
          slug="TP-GEN-006"
          isAuthenticated={!!firebaseUser}
          onNavigate={(p) => navigate(p)}
          onOpenAuth={() => navigate('/login')}
          onEnterPortal={() => navigate(ROLE_ROUTES[role])}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }
  if (pathname === '/policies' || pathname.startsWith('/policies/')) {
    const slug = pathname.startsWith('/policies/') ? pathname.slice('/policies/'.length) : undefined;
    return (
      <>
        <PoliciesCentrePage
          slug={slug}
          isAuthenticated={!!firebaseUser}
          onNavigate={(p) => navigate(p)}
          onOpenAuth={() => navigate('/login')}
          onEnterPortal={() => navigate(ROLE_ROUTES[role])}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }
  const infoRouteMap = {
    '/about': 'about',
    '/contact': 'contact',
    '/faq': 'faq',
    '/help': 'help',
    '/guidelines': 'guidelines',
  } as const;
  if (pathname in infoRouteMap) {
    const pageType = infoRouteMap[pathname as keyof typeof infoRouteMap];
    return (
      <>
        <InfoPage
          pageType={pageType}
          isAuthenticated={!!firebaseUser}
          onNavigate={(p) => navigate(p)}
          onOpenAuth={() => navigate('/login')}
          onEnterPortal={() => navigate(ROLE_ROUTES[role])}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (pathname === '/academic-marketplace' || pathname.startsWith('/academic-marketplace/')) {
    const svcId = pathname.startsWith('/academic-marketplace/')
      ? decodeURIComponent(pathname.slice('/academic-marketplace/'.length))
      : undefined;
    return (
      <>
        <AcademicMarketplacePage
          serviceId={svcId}
          search={search}
          onNavigate={(p, r) => navigate(p, r)}
          onOpenAuth={() => navigate('/login')}
          onEnterPortal={() => {
            setClientTab('academic_requests');
            navigate(ROLE_ROUTES[role]);
          }}
          onToast={showToast}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (pathname === '/') {
    return (
      <>
        <LandingPage
          isAuthenticated={!!firebaseUser}
          onOpenAuth={() => navigate('/login')}
          onOpenRegister={() => navigate('/login?mode=register')}
          onEnterPortal={() => navigate(ROLE_ROUTES[role])}
          onNavigate={(p) => navigate(p)}
          onToast={showToast}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (pathname === '/forgot-password') {
    const recoveryPortalId = resolveAuthPortal(pathname, search);
    return (
      <>
        <ForgotPasswordPage portalId={recoveryPortalId} onNavigate={(p) => navigate(p)} />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (pathname === '/reset-password') {
    return (
      <>
        <ResetPasswordPage onNavigate={(p) => navigate(p)} />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (!firebaseUser) {
    const portalId = resolveAuthPortal(pathname, search);
    const portalConfig = AUTH_PORTALS[portalId];
    const loginParams = new URLSearchParams(search);
    const loginInitialMode =
      portalConfig.allowRegistration &&
      (pathname === '/register' || loginParams.get('mode') === 'register')
        ? 'register'
        : 'signin';
    const resetSuccessBanner = loginParams.get('reset') === 'success';
    return (
      <>
        <LoginPage
          key={`${portalId}_${loginInitialMode}_${resetSuccessBanner ? 'reset' : 'std'}`}
          portalId={portalId}
          initialMode={loginInitialMode}
          resetSuccessBanner={resetSuccessBanner}
          onNavigate={(p) => navigate(p)}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (!firebaseUser.emailVerified) {
    return (
      <>
        <AccountStatusGate reason="unverified" />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (accountStatus === 'suspended' || accountStatus === 'disabled') {
    return (
      <>
        <AccountStatusGate reason={accountStatus} />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (accountStatus === 'pending') {
    if (profile?.role === 'client' && (profile.approvalStatus === 'changes_requested' || profile.approvalStatus === 'rejected')) {
      return (
        <>
          <RegistrationStatusView
            standalone={true}
            onContactSupport={() => navigate('/contact')}
            onToast={showToast}
          />
          <Toast toast={toast} onDismiss={() => setToast(null)} />
        </>
      );
    }
    return (
      <>
        <AccountStatusGate reason="pending" />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (!profile || isLoginRoute) {
    if (!profile && authError && !isLoginRoute) {
      return (
        <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col relative overflow-x-clip">
          <AmbientBackdrop />
          <header className="sticky top-0 z-20 glass-nav px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            <BrandMark variant="public" />
            <span className="text-xs text-[#94A3B8] truncate max-w-[220px]">
              {firebaseUser.email}
            </span>
          </header>
          <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-12">
            <div className="w-full max-w-lg glass-panel rounded-2xl p-8 space-y-5 text-center border border-rose-500/30">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-300 flex items-center justify-center mx-auto">
                <LogOut className="w-6 h-6" />
              </div>
              <h1 className="tp-page-title text-[#F8FAFC]">Account Profile Recovery Needed</h1>
              <p className="text-xs text-rose-200 bg-rose-500/10 border border-rose-500/25 rounded-xl p-3.5 leading-relaxed text-left">
                {authError}
              </p>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Your Firebase Authentication login succeeded, so no duplicate account will be created. Once Firestore permissions are updated, click Retry Account Sync to complete loading your profile.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => void refreshAccount()}
                  className="cta-emerald-glow flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] rounded-xl cursor-pointer"
                >
                  Retry Account Sync
                </button>
                <button
                  type="button"
                  onClick={() => void signOut()}
                  className="glass-btn flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  Sign out
                </button>
              </div>
            </div>
          </main>
        </div>
      );
    }
    return (
      <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col items-center justify-center gap-4 relative overflow-hidden">
        <AmbientBackdrop />
        <div className="relative z-10 flex flex-col items-center gap-4">
          <BrandMark variant="public" />
          <p className="text-xs font-medium text-[#94A3B8]">
            {isLoginRoute ? 'Redirecting to your authorized workplace...' : 'Verifying account permissions...'}
          </p>
        </div>
      </div>
    );
  }

  if (pathname === '/super-admin' && isSuperAdmin) {
    return (
      <>
        <AdminShell
          activeTab={adminTab}
          onSelectTab={setAdminTab}
          onBackToClient={() => navigate('/client')}
        >
          {adminTab === 'overview' && (
            <AdminOverview onToast={showToast} onNavigateTab={setAdminTab} />
          )}

          {/* CLIENT OPERATIONS */}
          {(adminTab === 'clients' || adminTab === 'client_verification') && (
            <ClientManagement
              onToast={showToast}
              onOpenSettings={() => setAdminTab('commercial_registration')}
            />
          )}
          {adminTab === 'post_activation_review' && (
            <PostActivationReviewAdmin onToast={showToast} />
          )}
          {adminTab === 'registration_management' && (
            <ClientRegistrationManagement
              onToast={showToast}
              onOpenActivationSettings={() => setAdminTab('membership_mgmt')}
              onOpenActivationForClient={(uid) => {
                setActivationClientUid(uid);
                setAdminTab('activation_management');
              }}
            />
          )}
          {adminTab === 'activation_management' && (
            <ClientActivationManagement
              onToast={showToast}
              initialClientUid={activationClientUid}
            />
          )}
          {adminTab === 'reviews' && (
            <CommsAndSupport initialSection="reviews" onToast={showToast} />
          )}
          {adminTab === 'complaints' && (
            <CommsAndSupport initialSection="complaints" onToast={showToast} />
          )}
          {adminTab === 'support' && (
            <CommsAndSupport initialSection="support" onToast={showToast} />
          )}

          {/* MARKETPLACE */}
          {adminTab === 'academic_marketplace' && (
            <AcademicMarketplaceAdmin onToast={showToast} />
          )}
          {(adminTab === 'marketplace' ||
            adminTab === 'assignments' ||
            adminTab === 'submissions') && (
            <MarketplaceControl
              initialSection={adminTab}
              onToast={showToast}
            />
          )}

          {/* VIDEO OPERATIONS */}
          {(adminTab === 'video_campaigns' ||
            adminTab === 'video_assessments' ||
            adminTab === 'video_reviews') && (
            <VideoOperations
              initialSection={
                adminTab === 'video_campaigns'
                  ? 'campaigns'
                  : adminTab === 'video_assessments'
                    ? 'assessments'
                    : 'reviews'
              }
              onToast={showToast}
            />
          )}
          {adminTab === 'video_monitoring' && (
            <VideoMonitoringAdmin
              onToast={showToast}
              onNavigateCompliance={() => setAdminTab('compliance_alerts')}
            />
          )}

          {/* POLICY & COMPLIANCE CENTRE */}
          {adminTab.startsWith('compliance_') && (
            <PolicyComplianceCentre
              initialSection={adminTab.replace('compliance_', '') as ComplianceSection}
              onToast={showToast}
            />
          )}

          {/* FINANCE */}
          {(adminTab === 'finance' ||
            adminTab === 'paystack' ||
            adminTab === 'wallets' ||
            adminTab === 'withdrawals' ||
            adminTab === 'payouts' ||
            adminTab === 'referrals' ||
            adminTab === 'financial_reports' ||
            adminTab === 'legacy_migration') && (
            <FinanceControlCentre
              initialSection={
                adminTab === 'finance'
                  ? 'overview'
                  : adminTab === 'financial_reports'
                    ? 'reports'
                    : adminTab === 'legacy_migration'
                      ? 'legacy'
                      : adminTab
              }
              onToast={showToast}
            />
          )}

          {/* COMMERCIAL */}
          {(adminTab === 'membership_mgmt' || adminTab === 'membership_reports') && (
            <MembershipManagementAdmin
              initialSection={adminTab === 'membership_reports' ? 'reports' : 'overview'}
              onToast={showToast}
            />
          )}
          {(adminTab === 'referral_mgmt' || adminTab === 'referral_reports') && (
            <ReferralManagementAdmin
              initialSection={adminTab === 'referral_reports' ? 'reports' : 'overview'}
              onToast={showToast}
            />
          )}
          {(adminTab === 'commercial_registration' ||
            adminTab === 'commercial_activation' ||
            adminTab === 'commercial_premium' ||
            adminTab === 'commercial_fees' ||
            adminTab === 'commercial_enforcement') && (
            <CommercialControl
              initialSection={
                adminTab === 'commercial_registration'
                  ? 'registration'
                  : adminTab === 'commercial_activation'
                    ? 'activation'
                    : adminTab === 'commercial_premium'
                      ? 'premium'
                      : adminTab === 'commercial_fees'
                        ? 'fees'
                        : 'enforcement'
              }
              onToast={showToast}
            />
          )}

          {/* COMMUNICATION */}
          {adminTab === 'connect' && (
            <CommsAndSupport initialSection="connect" onToast={showToast} />
          )}
          {adminTab === 'notifications' && (
            <NotificationsView onToast={showToast} canBroadcast={true} />
          )}
          {adminTab === 'gmail' && (
            <GmailSupportView
              onToast={showToast}
              title="Super Admin Gmail Support"
              subtitle="Connect your authorized Google account to manage executive and escalated support emails."
            />
          )}
          {adminTab === 'email_delivery' && (
            <CommsAndSupport initialSection="email_delivery" onToast={showToast} />
          )}

          {/* ORGANIZATION */}
          {(adminTab === 'team' || adminTab === 'roles_permissions') && (
            <TeamManagement onToast={showToast} />
          )}

          {/* PLATFORM CONTROL */}
          {adminTab === 'access_control' && (
            <SectionAccessControl onToast={showToast} />
          )}
          {(adminTab === 'portal_controls' ||
            adminTab === 'brand_manager' ||
            adminTab === 'settings' ||
            adminTab === 'legal_policies') && (
            <PlatformControlSuite
              initialSection={
                adminTab === 'portal_controls'
                  ? 'portal'
                  : adminTab === 'brand_manager'
                    ? 'brand'
                    : adminTab === 'legal_policies'
                      ? 'legal'
                      : 'config'
              }
              onToast={showToast}
            />
          )}
          {(adminTab === 'reports' || adminTab === 'audit_logs') && <AdminReports />}
          {adminTab === 'profile' && <ProfileSecurityView onToast={showToast} />}
        </AdminShell>
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (pathname === '/admin' && isAdmin) {
    return (
      <>
        <AdminWorkplace
          onToast={showToast}
          onOpenClientView={() => navigate('/client')}
          onOpenSuperAdmin={isSuperAdmin ? () => navigate('/super-admin') : undefined}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (pathname === '/staff' && isStaff) {
    return (
      <>
        <StaffWorkplace
          onToast={showToast}
          onOpenClientView={() => navigate('/client')}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (isUnauthorizedRolePath) {
    return (
      <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col items-center justify-center gap-4 relative overflow-hidden">
        <AmbientBackdrop />
        <div className="relative z-10 flex flex-col items-center gap-4">
          <BrandMark />
          <p className="text-xs font-medium text-[#94A3B8]">Routing to your assigned workplace...</p>
        </div>
      </div>
    );
  }

  if (role === 'client' && profile.uid !== firebaseUser.uid) {
    return (
      <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col items-center justify-center gap-4 relative overflow-hidden">
        <AmbientBackdrop />
        <div className="relative z-10 flex flex-col items-center gap-4">
          <BrandMark />
          <p className="text-xs font-medium text-[#94A3B8]">Verifying client session identity...</p>
        </div>
      </div>
    );
  }

  // Compute authoritative lifecycle using the 5 essential checks (post-activation review never blocks basic access)
  const regState =
    role === 'client'
      ? computeRegistrationState({
          firebaseEmailVerified: Boolean(firebaseUser.emailVerified),
          profile,
          membership: clientMembership,
          membershipSettings,
          authUid: firebaseUser.uid,
        })
      : null;

  const isFullyActiveClient = Boolean(
    regState && regState.workplaceGranted && isActiveLifecycleStatus(regState.lifecycleStatus),
  );

  // Never send an already active or auto-activation-ready client back to Step 5 onboarding
  if (!profile.onboardingComplete && !isFullyActiveClient && !regState?.eligibleForAutoActivation && role === 'client') {
    return (
      <>
        <OnboardingFlow
          onComplete={(msg) => {
            purgeStaleRegistrationStorage(firebaseUser.uid);
            setShowRegSuccess(!firebaseUser.emailVerified);
            setGatedView('status');
            setClientTab('dashboard');
            if (pathname !== '/client') {
              navigate('/client', true);
            }
            showToast('success', msg);
          }}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  // Never trap an ACTIVE_REVIEW_PENDING or ACTIVE_VERIFIED client on the registration submission confirmation page
  if (role === 'client' && showRegSuccess && !isFullyActiveClient) {
    return (
      <>
        <RegistrationSuccessPage
          onViewStatus={() => {
            purgeStaleRegistrationStorage(firebaseUser.uid);
            setShowRegSuccess(false);
            setGatedView('status');
            setClientTab('registration_status');
          }}
          onContactSupport={() => navigate('/contact')}
          onEnterWorkplace={
            isFullyActiveClient
              ? () => {
                  purgeStaleRegistrationStorage(firebaseUser.uid);
                  setShowRegSuccess(false);
                  setClientTab('dashboard');
                  if (pathname !== '/client') navigate('/client', true);
                }
              : undefined
          }
          onToast={showToast}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (role === 'client' && regState && !regState.isLegacy && !membershipLoaded) {
    return (
      <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col items-center justify-center gap-4 relative overflow-hidden">
        <AmbientBackdrop />
        <div className="relative z-10 flex flex-col items-center gap-4">
          <BrandMark />
          <p className="text-xs font-medium text-[#94A3B8]">Loading your TASKPAY.COM account status...</p>
        </div>
      </div>
    );
  }

  if (role === 'client' && regState && !regState.isLegacy && membershipLoaded && !regState.workplaceGranted) {
    const showActivationScreen =
      (gatedView === 'activation' || search.includes('activationPayRef=')) &&
      profile.approvalStatus === 'approved' &&
      membershipSettings.activationRequired;

    if (showActivationScreen) {
      return (
        <>
          <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col relative overflow-x-clip">
            <AmbientBackdrop />
            <header className="sticky top-0 z-20 glass-nav px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
              <BrandMark />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setGatedView('status')}
                  className="glass-btn px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
                >
                  Registration Status
                </button>
                <button
                  type="button"
                  onClick={signOut}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  Sign out
                </button>
              </div>
            </header>
            <main className="relative z-10 flex-1 max-w-5xl w-full mx-auto px-4 py-8 space-y-5">
              <div className="rounded-2xl p-4 bg-amber-500/12 border border-amber-500/35 flex items-start gap-3">
                <CreditCard className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-100">
                  <p className="font-bold text-[#F8FAFC]">Activate Your TASKPAY.COM Account</p>
                  <p className="mt-0.5 text-amber-200/90">
                    Your registration is approved. Complete your verified Paystack monthly activation payment ({membershipSettings.currency} {membershipSettings.monthlyFee}) to unlock full access to the Client Workplace.
                  </p>
                </div>
              </div>
              <MembershipActivationView
                search={search}
                onNavigate={navigate}
                onToast={showToast}
              />
            </main>
          </div>
          <Toast toast={toast} onDismiss={() => setToast(null)} />
        </>
      );
    }

    return (
      <>
        <RegistrationStatusView
          standalone={true}
          onOpenActivation={
            profile.approvalStatus === 'approved' && membershipSettings.activationRequired
              ? () => setGatedView('activation')
              : undefined
          }
          onContactSupport={() => navigate('/contact')}
          onToast={showToast}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  const shouldShowWelcome =
    role === 'client' &&
    isFullyActiveClient &&
    !dismissedWelcome &&
    !hasSeenWorkplaceWelcome(profile);

  return (
    <>
      <ClientShell
        activeTab={clientTab}
        onSelectTab={setClientTab}
        onOpenAdmin={() => navigate(ROLE_ROUTES[role])}
        onOpenHome={() => navigate('/')}
      >
        {shouldShowWelcome && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="fixed inset-0 bg-[#050A12]/80 backdrop-blur-sm" />
            <div className="relative w-full max-w-md glass-panel rounded-2xl p-8 text-center space-y-5 border border-[#00D98B]/30">
              <div className="w-16 h-16 rounded-2xl bg-[#00D98B]/15 border border-[#00D98B]/30 text-[#00D98B] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div className="space-y-3">
                <h2 className="tp-page-title text-[#F8FAFC]">{WORKPLACE_ACTIVATION_WELCOME_TITLE}</h2>
                <p className="text-sm text-[#CBD5E1] leading-relaxed">
                  {WORKPLACE_ACTIVATION_WELCOME_BODY}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDismissedWelcome(true);
                  purgeStaleRegistrationStorage(firebaseUser.uid);
                  void markWorkplaceWelcomeSeen(firebaseUser.uid);
                }}
                className="cta-emerald-glow w-full inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-bold cursor-pointer"
              >
                Open My Client Dashboard
              </button>
            </div>
          </div>
        )}
        {role === 'client' &&
          regState?.lifecycleStatus === 'ACTIVE_REVIEW_PENDING' &&
          clientTab !== 'profile' && (
            <div className="mb-5 rounded-2xl bg-[#38BDF8]/10 border border-[#38BDF8]/25 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="text-[#BAE6FD]">
                <p className="font-semibold text-[#F8FAFC]">
                  Account Active · Post-Activation Review In Progress
                </p>
                <p className="mt-0.5 text-[#BAE6FD]/85">
                  {profile.missingInfoRequest?.message ||
                    'You have full basic workplace access while our team completes routine review. Phone verification is only required before withdrawals.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setClientTab('profile')}
                className="px-3 py-1.5 rounded-lg bg-[#38BDF8]/20 hover:bg-[#38BDF8]/30 text-[#F8FAFC] font-semibold shrink-0 cursor-pointer"
              >
                Complete Profile
              </button>
            </div>
          )}
        {workplaceLinkNotice && (
          <div
            className={`mb-5 rounded-2xl px-4 py-3.5 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
              workplaceLinkNotice.type === 'support'
                ? 'bg-[#38BDF8]/12 border-[#38BDF8]/35 text-[#BAE6FD]'
                : 'bg-amber-500/12 border-amber-500/35 text-amber-100'
            }`}
          >
            <p className="font-medium leading-relaxed">{workplaceLinkNotice.message}</p>
            <button
              type="button"
              onClick={() => setWorkplaceLinkNotice(null)}
              className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[#F8FAFC] font-semibold shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}
        {activeRestriction && clientTab !== 'compliance' && (
          <div className="mb-5 rounded-2xl bg-rose-500/12 border border-rose-500/35 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-rose-200">
              <p className="font-bold">
                Account Status: {activeRestriction.status.replace(/_/g, ' ')} · Ref {activeRestriction.caseReference}
              </p>
              <p className="text-rose-200/80 mt-0.5">{activeRestriction.clientVisibleReason}</p>
            </div>
            <button
              type="button"
              onClick={() => setClientTab('compliance')}
              className="px-3.5 py-1.5 text-xs font-bold rounded-xl bg-rose-500/25 border border-rose-400/40 text-rose-100 hover:bg-rose-500/35 shrink-0 cursor-pointer"
            >
              View Status & Appeal
            </button>
          </div>
        )}
        {membershipBanner && clientTab !== 'membership' && (
          <div className="mb-5 rounded-2xl bg-amber-500/12 border border-amber-500/35 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-amber-100">
              <p className="font-bold">
                Monthly Account Activation {membershipBanner.status === 'EXPIRED' ? 'Expired' : 'Required'} · {membershipBanner.settings.currency} {membershipBanner.settings.monthlyFee} / calendar month
              </p>
              <p className="text-amber-200/80 mt-0.5">
                Complete your verified Paystack activation payment to keep full access to client features.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setClientTab('membership')}
              className="px-3.5 py-1.5 text-xs font-bold rounded-xl bg-[#00D98B] text-[#050A12] hover:bg-[#0BE897] shrink-0 cursor-pointer"
            >
              Activate Now
            </button>
          </div>
        )}
        {clientTab === 'registration_status' ? (
          <RegistrationStatusView
            standalone={false}
            onOpenActivation={() => setClientTab('membership')}
            onContactSupport={() => setClientTab('support')}
            onToast={showToast}
          />
        ) : clientTab === 'compliance' ? (
          <ClientComplianceView
            onToast={showToast}
            onContactSupport={() => setClientTab('support')}
          />
        ) : clientTab === 'membership' ? (
          <MembershipActivationView
            search={search}
            onNavigate={navigate}
            onToast={showToast}
          />
        ) : clientTab === 'referrals' ? (
          <ReferAndEarnView onToast={showToast} />
        ) : clientTab === 'academic_requests' ? (
          <MyAcademicRequestsView
            search={search}
            onNavigate={navigate}
            onToast={showToast}
          />
        ) : (
          <ClientSectionGate
            tabKey={clientTab}
            search={search}
            onSelectClientTab={setClientTab}
            onNavigate={navigate}
            onToast={showToast}
          >
            {clientTab === 'dashboard' && <ClientDashboard onNavigate={setClientTab} />}
            {clientTab === 'videos' && (
              <VideoTasksView
                onToast={showToast}
                onGoSubscriptions={() => setClientTab('subscriptions')}
              />
            )}
            {clientTab === 'history' && <ClientHistoryView />}
            {clientTab === 'deposits' && <DepositsView onToast={showToast} />}
            {clientTab === 'wallet' && <WalletView onToast={showToast} />}
            {clientTab === 'subscriptions' && <SubscriptionsView onToast={showToast} />}
            {clientTab === 'support' && <ReviewsSupportView onToast={showToast} />}
            {clientTab === 'notifications' && (
              <NotificationsView onToast={showToast} canBroadcast={false} />
            )}
            {clientTab === 'profile' && <ProfileSecurityView onToast={showToast} />}
          </ClientSectionGate>
        )}
      </ClientShell>
      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppInner />
      </AuthProvider>
    </ErrorBoundary>
  );
}
