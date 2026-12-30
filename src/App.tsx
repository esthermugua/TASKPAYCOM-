import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ROLE_ROUTES } from './config/brand';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AmbientBackdrop } from './components/AmbientBackdrop';
import { BrandMark } from './components/BrandMark';
import { LandingPage } from './components/public/LandingPage';
import { LegalPage } from './components/public/LegalPage';
import { InfoPage } from './components/public/InfoPage';
import { LoginPage } from './components/auth/LoginPage';
import { ForgotPasswordPage } from './components/auth/ForgotPasswordPage';
import { ResetPasswordPage } from './components/auth/ResetPasswordPage';
import { AccountStatusGate } from './components/auth/AccountStatusGate';
import { OnboardingFlow } from './components/onboarding/OnboardingFlow';
import { ClientShell, type ClientTab } from './components/client/ClientShell';
import { ClientDashboard } from './components/client/ClientDashboard';
import { VideoTasksView } from './components/client/VideoTasksView';
import { ClientHistoryView } from './components/client/ClientHistoryView';
import { DepositsView } from './components/client/DepositsView';
import { WalletView } from './components/client/WalletView';
import { SubscriptionsView } from './components/client/SubscriptionsView';
import { ReviewsSupportView } from './components/client/ReviewsSupportView';
import { StaffWorkplace } from './components/staff/StaffWorkplace';
import { AdminWorkplace } from './components/admin/AdminWorkplace';
import { AdminShell, type AdminTab } from './components/admin/AdminShell';
import { AdminOverview } from './components/admin/AdminOverview';
import { ClientManagement } from './components/admin/ClientManagement';
import { MarketplaceControl } from './components/admin/MarketplaceControl';
import { VideoOperations } from './components/admin/VideoOperations';
import { FinanceControlCentre } from './components/admin/FinanceControlCentre';
import { CommercialControl } from './components/admin/CommercialControl';
import { CommsAndSupport } from './components/admin/CommsAndSupport';
import { PlatformControlSuite } from './components/admin/PlatformControlSuite';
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
  } = useAuth();

  const [pathname, setPathname] = useState<string>(() => normalizePath(window.location.pathname));
  const [search, setSearch] = useState<string>(() => window.location.search);
  const [clientTab, setClientTab] = useState<ClientTab>('dashboard');
  const [adminTab, setAdminTab] = useState<AdminTab>('overview');
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const wasSignedIn = useRef(false);

  const navigate = useCallback((nextPath: string, replace = false) => {
    const qIndex = nextPath.indexOf('?');
    const rawPath = qIndex >= 0 ? nextPath.slice(0, qIndex) : nextPath;
    const rawSearch = qIndex >= 0 ? nextPath.slice(qIndex) : '';
    const targetPath = normalizePath(rawPath || '/');
    const fullTarget = `${targetPath}${rawSearch}`;
    if (`${window.location.pathname}${window.location.search}` !== fullTarget) {
      if (replace) {
        window.history.replaceState({}, '', fullTarget);
      } else {
        window.history.pushState({}, '', fullTarget);
      }
    }
    setPathname(targetPath);
    setSearch(rawSearch);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const onPop = () => {
      setPathname(normalizePath(window.location.pathname));
      setSearch(window.location.search);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (firebaseUser && profile && pathname === '/login') {
      navigate(ROLE_ROUTES[role], true);
    } else if (wasSignedIn.current && !firebaseUser) {
      setClientTab('dashboard');
      setAdminTab('overview');
      if (['/client', '/staff', '/admin', '/super-admin'].includes(pathname)) {
        navigate('/', true);
      }
    }
    wasSignedIn.current = !!firebaseUser;
  }, [authReady, firebaseUser, profile, role, pathname, navigate]);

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

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    const id = Date.now();
    setToast({ id, type, text });
    window.setTimeout(() => {
      setToast((curr) => (curr && curr.id === id ? null : curr));
    }, 4500);
  }, []);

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
        <LegalPage docType="terms" onNavigate={(p) => navigate(p)} />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }
  if (pathname === '/privacy') {
    return (
      <>
        <LegalPage docType="privacy" onNavigate={(p) => navigate(p)} />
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

  if (pathname === '/') {
    return (
      <>
        <LandingPage
          isAuthenticated={!!firebaseUser}
          onOpenAuth={() => navigate('/login')}
          onOpenRegister={() => navigate('/login?mode=register')}
          onEnterPortal={() => navigate(ROLE_ROUTES[role])}
          onNavigate={(p) => navigate(p)}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (pathname === '/forgot-password') {
    return (
      <>
        <ForgotPasswordPage onNavigate={(p) => navigate(p)} />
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

  if (!firebaseUser || pathname === '/login') {
    const loginParams = new URLSearchParams(search);
    const loginInitialMode = loginParams.get('mode') === 'register' ? 'register' : 'signin';
    const resetSuccessBanner = loginParams.get('reset') === 'success';
    return (
      <>
        <LoginPage
          key={`${loginInitialMode}_${resetSuccessBanner ? 'reset' : 'std'}`}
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

  if (accountStatus === 'pending' || accountStatus === 'suspended' || accountStatus === 'disabled') {
    return (
      <>
        <AccountStatusGate reason={accountStatus} />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col items-center justify-center gap-4 relative overflow-hidden">
        <AmbientBackdrop />
        <div className="relative z-10 flex flex-col items-center gap-4">
          <BrandMark />
          <p className="text-xs font-medium text-[#94A3B8]">Verifying account permissions...</p>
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

  if (!profile.onboardingComplete && role === 'client') {
    return (
      <>
        <OnboardingFlow onComplete={(msg) => showToast('success', msg)} />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  return (
    <>
      <ClientShell
        activeTab={clientTab}
        onSelectTab={setClientTab}
        onOpenAdmin={() => navigate(ROLE_ROUTES[role])}
        onOpenHome={() => navigate('/')}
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
