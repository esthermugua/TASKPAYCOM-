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
import { ClientSectionGate } from './components/client/ClientSectionGate';
import { StaffWorkplace } from './components/staff/StaffWorkplace';
import { AdminWorkplace } from './components/admin/AdminWorkplace';
import { AdminShell, type AdminTab } from './components/admin/AdminShell';
import { AdminOverview } from './components/admin/AdminOverview';
import { ClientManagement } from './components/admin/ClientManagement';
import { MarketplaceControl } from './components/admin/MarketplaceControl';
import { AcademicMarketplaceAdmin } from './components/admin/AcademicMarketplaceAdmin';
import { VideoOperations } from './components/admin/VideoOperations';
import { VideoMonitoringAdmin } from './components/admin/VideoMonitoringAdmin';
import { PolicyComplianceCentre, type ComplianceSection } from './components/admin/PolicyComplianceCentre';
import { MembershipManagementAdmin } from './components/admin/MembershipManagementAdmin';
import { ReferralManagementAdmin } from './components/admin/ReferralManagementAdmin';
import { ClientComplianceView } from './components/client/ClientComplianceView';
import { loadClientActiveRestriction } from './lib/compliance';
import { computeEffectiveMembershipStatus, loadClientMembershipBundle } from './lib/membership';
import type { ClientRestrictionRecord } from './types/compliance';
import type { MembershipSettings } from './types/membershipReferral';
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
  } = useAuth();

  const [pathname, setPathname] = useState<string>(() => normalizePath(window.location.pathname));
  const [search, setSearch] = useState<string>(() => window.location.search);
  const [clientTab, setClientTab] = useState<ClientTab>('dashboard');
  const [adminTab, setAdminTab] = useState<AdminTab>('overview');
  const [activeRestriction, setActiveRestriction] = useState<ClientRestrictionRecord | null>(null);
  const [membershipBanner, setMembershipBanner] = useState<{
    settings: MembershipSettings;
    status: string;
  } | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const wasSignedIn = useRef(false);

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
    if (firebaseUser && profile && isLoginRoute) {
      const requestedPortalId = resolveAuthPortal(pathname, search);
      const requestedPortal = AUTH_PORTALS[requestedPortalId];
      if (!requestedPortal.allowedRoles.includes(role)) {
        showToast(
          'error',
          `Access denied to ${requestedPortal.label}. Redirected to your authorized ${ROLE_LABELS[role]} Workplace.`,
        );
      }
      navigate(ROLE_ROUTES[role], true);
    } else if (wasSignedIn.current && !firebaseUser) {
      setClientTab('dashboard');
      setAdminTab('overview');
      if (['/client', '/staff', '/admin', '/super-admin'].includes(pathname)) {
        navigate('/', true);
      }
    }
    wasSignedIn.current = !!firebaseUser;
  }, [authReady, firebaseUser, profile, role, pathname, search, isLoginRoute, navigate, showToast]);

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
      return;
    }
    let cancelled = false;
    void loadClientActiveRestriction(firebaseUser.uid).then((res) => {
      if (!cancelled) setActiveRestriction(res);
    });
    if (role === 'client') {
      void loadClientMembershipBundle(firebaseUser.uid)
        .then((bundle) => {
          if (cancelled) return;
          if (!bundle.settings.activationRequired) {
            setMembershipBanner(null);
            return;
          }
          const eff = computeEffectiveMembershipStatus(bundle.membership, bundle.settings);
          if (eff.status === 'AWAITING_PAYMENT' || eff.status === 'EXPIRED') {
            setMembershipBanner({ settings: bundle.settings, status: eff.status });
          } else {
            setMembershipBanner(null);
          }
        })
        .catch(() => {
          if (!cancelled) setMembershipBanner(null);
        });
    } else {
      setMembershipBanner(null);
    }
    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser, pathname, role, clientTab]);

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

  if (accountStatus === 'pending' || accountStatus === 'suspended' || accountStatus === 'disabled') {
    return (
      <>
        <AccountStatusGate reason={accountStatus} />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (!profile || isLoginRoute) {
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
        {clientTab === 'compliance' ? (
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
