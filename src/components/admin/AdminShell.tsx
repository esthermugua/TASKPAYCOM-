import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BadgeCheck,
  Bell,
  Briefcase,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CreditCard,
  Crown,
  Database,
  DollarSign,
  FileBarChart2,
  FileText,
  Film,
  GraduationCap,
  Headphones,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  Moon,
  Palette,
  Percent,
  PlaySquare,
  Scale,
  Search,
  Send,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Star,
  Sun,
  UserCheck,
  UserCog,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';

export type AdminTab =
  // OVERVIEW
  | 'overview'
  // CLIENT OPERATIONS
  | 'clients'
  | 'post_activation_review'
  | 'registration_management'
  | 'activation_management'
  | 'client_verification'
  | 'reviews'
  | 'complaints'
  | 'support'
  // MARKETPLACE
  | 'marketplace'
  | 'academic_marketplace'
  | 'assignments'
  | 'submissions'
  // VIDEO OPERATIONS
  | 'video_campaigns'
  | 'video_assessments'
  | 'video_reviews'
  | 'video_monitoring'
  // POLICY & COMPLIANCE
  | 'compliance_overview'
  | 'compliance_alerts'
  | 'compliance_cases'
  | 'compliance_checks'
  | 'compliance_restrictions'
  | 'compliance_appeals'
  | 'compliance_policies'
  | 'compliance_audit'
  | 'compliance_reports'
  | 'compliance_config'
  | 'compliance_notifications'
  // FINANCE
  | 'manual_payments'
  | 'finance'
  | 'paystack'
  | 'wallets'
  | 'withdrawals'
  | 'payouts'
  | 'referrals'
  | 'financial_reports'
  | 'legacy_migration'
  // COMMERCIAL
  | 'membership_mgmt'
  | 'referral_mgmt'
  | 'membership_reports'
  | 'referral_reports'
  | 'commercial_registration'
  | 'commercial_activation'
  | 'commercial_premium'
  | 'commercial_fees'
  | 'commercial_enforcement'
  // COMMUNICATION
  | 'connect'
  | 'notifications'
  | 'gmail'
  | 'email_delivery'
  // ORGANIZATION
  | 'team'
  | 'roles_permissions'
  // PLATFORM CONTROL
  | 'access_control'
  | 'portal_controls'
  | 'brand_manager'
  | 'settings'
  | 'legal_policies'
  | 'reports'
  | 'audit_logs'
  | 'profile';

interface NavItem {
  id: AdminTab;
  label: string;
  icon: typeof LayoutDashboard;
  superAdminOnly?: boolean;
  permission?: string;
}

interface NavGroup {
  key: string;
  title: string;
  items: NavItem[];
}

export const ADMIN_NAV_GROUPS: NavGroup[] = [
  {
    key: 'overview',
    title: 'Overview',
    items: [
      { id: 'overview', label: 'Administration Dashboard', icon: LayoutDashboard },
    ],
  },
  {
    key: 'clients',
    title: 'Client Operations',
    items: [
      { id: 'activation_management', label: 'Client Activation Management', icon: ShieldCheck, permission: 'manage_clients' },
      { id: 'clients', label: 'Client Management', icon: Users, permission: 'manage_clients' },
      { id: 'registration_management', label: 'Client Registration Records', icon: UserCheck, permission: 'manage_clients' },
      { id: 'client_verification', label: 'Client Verification', icon: BadgeCheck, permission: 'manage_clients' },
      { id: 'reviews', label: 'Client Reviews', icon: Star, permission: 'moderate_reviews' },
      { id: 'complaints', label: 'Complaints', icon: ShieldAlert, permission: 'manage_support' },
      { id: 'support', label: 'Support', icon: Headphones, permission: 'manage_support' },
    ],
  },
  {
    key: 'marketplace',
    title: 'Marketplace',
    items: [
      { id: 'marketplace', label: 'Marketplace Control', icon: Briefcase, permission: 'manage_tasks' },
      { id: 'academic_marketplace', label: 'Academic Marketplace Management', icon: GraduationCap, superAdminOnly: true },
      { id: 'assignments', label: 'Assignments', icon: ClipboardList, permission: 'manage_tasks' },
      { id: 'submissions', label: 'Submission Reviews', icon: CheckSquare, permission: 'manage_tasks' },
    ],
  },
  {
    key: 'video',
    title: 'Video Operations',
    items: [
      { id: 'video_campaigns', label: 'Video Campaigns', icon: PlaySquare, permission: 'manage_tasks' },
      { id: 'video_assessments', label: 'Video Assessments', icon: Film, permission: 'manage_tasks' },
      { id: 'video_reviews', label: 'Video Reviews', icon: Activity, permission: 'manage_tasks' },
      { id: 'video_monitoring', label: 'Video Task Monitoring', icon: Activity, permission: 'manage_tasks' },
    ],
  },
  {
    key: 'compliance',
    title: 'Policy & Compliance',
    items: [
      { id: 'compliance_overview', label: 'Compliance Overview', icon: ShieldCheck, permission: 'manage_support' },
      { id: 'compliance_alerts', label: 'Live Alerts', icon: Bell, permission: 'manage_support' },
      { id: 'compliance_cases', label: 'Investigation Cases', icon: ShieldAlert, permission: 'manage_support' },
      { id: 'compliance_checks', label: 'Policy Checks', icon: Search, permission: 'manage_support' },
      { id: 'compliance_restrictions', label: 'Account Restrictions', icon: Lock, permission: 'manage_support' },
      { id: 'compliance_appeals', label: 'Appeals Queue', icon: Scale, permission: 'manage_support' },
      { id: 'compliance_policies', label: 'Policy & Rules', icon: FileText, superAdminOnly: true },
      { id: 'compliance_audit', label: 'Compliance Audit Logs', icon: ClipboardList, superAdminOnly: true },
      { id: 'compliance_reports', label: 'Compliance Reports', icon: FileBarChart2, permission: 'view_reports' },
      { id: 'compliance_config', label: 'Screening Configuration', icon: Sliders, superAdminOnly: true },
      { id: 'compliance_notifications', label: 'Delivery Logs', icon: Mail, superAdminOnly: true },
    ],
  },
  {
    key: 'finance',
    title: 'Finance',
    items: [
      { id: 'manual_payments', label: 'Manual Payments & Verification', icon: CreditCard, permission: 'manage_finance' },
      { id: 'finance', label: 'Finance Overview', icon: DollarSign, permission: 'manage_finance' },
      { id: 'paystack', label: 'Paystack', icon: CreditCard, permission: 'manage_finance' },
      { id: 'wallets', label: 'Client Wallets', icon: Wallet, permission: 'manage_finance' },
      { id: 'withdrawals', label: 'Withdrawals', icon: Send, permission: 'manage_finance' },
      { id: 'payouts', label: 'Payouts', icon: DollarSign, permission: 'manage_finance' },
      { id: 'referrals', label: 'Referrals', icon: Share2, permission: 'manage_finance' },
      { id: 'financial_reports', label: 'Financial Reports', icon: FileBarChart2, permission: 'view_reports' },
      { id: 'legacy_migration', label: 'Legacy Migration', icon: Database, superAdminOnly: true },
    ],
  },
  {
    key: 'commercial',
    title: 'Commercial',
    items: [
      { id: 'membership_mgmt', label: 'Membership & Activation Management', icon: CreditCard, superAdminOnly: true },
      { id: 'referral_mgmt', label: 'Referral Management', icon: Share2, superAdminOnly: true },
      { id: 'membership_reports', label: 'Membership Reports', icon: FileBarChart2, permission: 'view_reports' },
      { id: 'referral_reports', label: 'Referral Reports', icon: FileBarChart2, permission: 'view_reports' },
      { id: 'commercial_registration', label: 'Registration Control', icon: UserCheck, superAdminOnly: true },
      { id: 'commercial_activation', label: 'Activation Fees', icon: CreditCard, superAdminOnly: true },
      { id: 'commercial_premium', label: 'Premium Management', icon: Crown, superAdminOnly: true },
      { id: 'commercial_fees', label: 'Withdrawal Fees', icon: Percent, superAdminOnly: true },
      { id: 'commercial_enforcement', label: 'Payment Enforcement', icon: Lock, superAdminOnly: true },
    ],
  },
  {
    key: 'communication',
    title: 'Communication',
    items: [
      { id: 'connect', label: 'TASKPAY CONNECT', icon: MessageSquare },
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'gmail', label: 'Email Centre', icon: Mail },
      { id: 'email_delivery', label: 'Email Delivery', icon: Mail, superAdminOnly: true },
    ],
  },
  {
    key: 'organization',
    title: 'Organization',
    items: [
      { id: 'team', label: 'Staff Management', icon: UserCog, superAdminOnly: true },
      { id: 'roles_permissions', label: 'Roles & Permissions', icon: ShieldCheck, superAdminOnly: true },
    ],
  },
  {
    key: 'platform',
    title: 'Platform Control',
    items: [
      { id: 'access_control', label: 'Platform Access & Payment Control', icon: Lock, superAdminOnly: true },
      { id: 'portal_controls', label: 'Portal Controls', icon: Sliders, superAdminOnly: true },
      { id: 'brand_manager', label: 'Brand Manager', icon: Palette, superAdminOnly: true },
      { id: 'settings', label: 'Platform Configuration', icon: Settings, superAdminOnly: true },
      { id: 'legal_policies', label: 'Legal Policies', icon: Scale, superAdminOnly: true },
      { id: 'reports', label: 'Reports & Exports', icon: FileText, permission: 'view_reports' },
      { id: 'audit_logs', label: 'Audit Logs', icon: ShieldCheck, superAdminOnly: true },
      { id: 'profile', label: 'Profile & Security', icon: UserCheck },
    ],
  },
];

interface AdminShellProps {
  activeTab: AdminTab;
  onSelectTab: (tab: AdminTab) => void;
  onBackToClient: () => void;
  children: React.ReactNode;
}

export function AdminShell({ activeTab, onSelectTab, onBackToClient, children }: AdminShellProps) {
  const { firebaseUser, isSuperAdmin, hasPermission, signOut } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [navSearch, setNavSearch] = useState('');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('tp_admin_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    overview: true,
    clients: true,
    marketplace: true,
    video: true,
    compliance: true,
    finance: true,
    commercial: true,
    communication: false,
    organization: false,
    platform: true,
  });

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try {
      localStorage.setItem('tp_admin_theme', next);
    } catch {
      // ignore storage quota errors
    }
  };

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const visibleGroups = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    return ADMIN_NAV_GROUPS.map((group) => {
      const items = group.items.filter((item) => {
        if (item.superAdminOnly && !isSuperAdmin) return false;
        if (!isSuperAdmin && item.permission && !hasPermission(item.permission)) return false;
        if (q && !item.label.toLowerCase().includes(q) && !group.title.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      });
      return { ...group, items };
    }).filter((g) => g.items.length > 0);
  }, [isSuperAdmin, hasPermission, navSearch]);

  const activeMeta = useMemo(() => {
    for (const g of ADMIN_NAV_GROUPS) {
      const found = g.items.find((i) => i.id === activeTab);
      if (found) return { group: g.title, label: found.label };
    }
    return { group: 'Overview', label: 'Administration Dashboard' };
  }, [activeTab]);

  const isLight = theme === 'light';

  const sidebar = (mobile = false) => {
    const isNarrow = collapsed && !mobile;
    return (
      <div
        className={`flex flex-col h-full border-r ${
          isLight
            ? 'bg-slate-100/95 border-slate-300 text-slate-900'
            : 'bg-[#080F1B]/95 backdrop-blur-xl border-white/[0.08] text-[#F8FAFC]'
        }`}
      >
        <div
          className={`h-16 flex items-center border-b shrink-0 ${
            isLight ? 'border-slate-300' : 'border-white/[0.08]'
          } ${isNarrow ? 'px-3 justify-center' : 'px-5 justify-between'}`}
        >
          <BrandMark showWordmark={!isNarrow} size={isNarrow ? 'sm' : 'md'} />
          {mobile && (
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close admin sidebar"
              className="p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {!isNarrow && (
          <div className="px-4 pt-3 pb-2 space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <p className={`text-[11px] font-semibold tracking-wide ${isSuperAdmin ? 'text-[#C4B5FD]' : 'text-[#38BDF8]'}`}>
                {isSuperAdmin ? 'Super Admin Control Centre' : 'Admin Workplace'}
              </p>
              {!mobile && (
                <button
                  type="button"
                  onClick={() => setCollapsed(true)}
                  aria-label="Collapse sidebar"
                  className="p-1 text-[#64748B] hover:text-[#F8FAFC] rounded-lg cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={navSearch}
                onChange={(e) => setNavSearch(e.target.value)}
                placeholder="Search modules..."
                className={`w-full rounded-lg pl-8 pr-2.5 py-1.5 text-xs border focus:outline-none focus:border-[#00D98B] ${
                  isLight
                    ? 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
                    : 'bg-[#050A12]/80 border-white/[0.08] text-[#F8FAFC] placeholder:text-[#64748B]'
                }`}
              />
            </div>
          </div>
        )}

        {isNarrow && !mobile && (
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            aria-label="Expand sidebar"
            className="mx-auto mt-3 p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.05] rounded-lg cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        )}

        <nav className="flex-1 px-2.5 py-2 space-y-2 overflow-y-auto">
          {visibleGroups.map((group) => {
            const groupContainsActive = group.items.some((i) => i.id === activeTab);
            const open =
              isNarrow || Boolean(navSearch.trim()) || expandedGroups[group.key] || groupContainsActive;

            return (
              <div key={group.key} className="space-y-0.5">
                {!isNarrow && (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.key)}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider rounded-lg cursor-pointer ${
                      isLight
                        ? 'text-slate-500 hover:bg-slate-200/80'
                        : 'text-[#64748B] hover:text-[#94A3B8] hover:bg-white/[0.03]'
                    }`}
                  >
                    <span>{group.title}</span>
                    {open ? (
                      <ChevronDown className="w-3 h-3 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3 h-3 shrink-0" />
                    )}
                  </button>
                )}

                {open && (
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          title={isNarrow ? `${group.title}: ${item.label}` : undefined}
                          onClick={() => {
                            onSelectTab(item.id);
                            setDrawerOpen(false);
                          }}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium rounded-xl transition-colors whitespace-nowrap cursor-pointer ${
                            isNarrow ? 'justify-center' : ''
                          } ${
                            active
                              ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/25'
                              : isLight
                                ? 'text-slate-700 hover:bg-slate-200/70 border border-transparent'
                                : 'text-[#CBD5E1]/80 hover:bg-white/[0.05] hover:text-[#F8FAFC] border border-transparent'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          {!isNarrow && <span className="truncate">{item.label}</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div
          className={`p-3 border-t space-y-2 shrink-0 ${
            isLight ? 'border-slate-300' : 'border-white/[0.08]'
          }`}
        >
          {!isNarrow && (
            <p className="text-[11px] text-[#94A3B8] px-2 truncate">{firebaseUser?.email}</p>
          )}
          <button
            type="button"
            onClick={onBackToClient}
            title="Client Workspace"
            className="glass-btn w-full inline-flex items-center justify-center gap-2 px-2.5 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {!isNarrow && <span>Client Workspace</span>}
          </button>
          <button
            type="button"
            onClick={signOut}
            title="Sign out"
            className="w-full inline-flex items-center justify-center gap-2 px-2.5 py-2 text-xs font-medium text-[#94A3B8] hover:text-rose-400 hover:bg-white/[0.04] rounded-xl cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            {!isNarrow && <span>Sign out</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className={`min-h-screen flex relative overflow-x-clip transition-colors ${
        isLight ? 'bg-slate-200 text-slate-900' : 'bg-[#050A12] text-[#F8FAFC]'
      }`}
    >
      {!isLight && <AmbientBackdrop />}

      <aside
        className={`hidden lg:block sticky top-0 h-screen shrink-0 z-20 transition-all duration-200 ${
          collapsed ? 'w-[76px]' : 'w-68'
        }`}
      >
        {sidebar(false)}
      </aside>

      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#050A12]/75 backdrop-blur-sm"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full shadow-2xl">{sidebar(true)}</aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col relative z-10">
        <header
          className={`sticky top-0 z-30 h-16 px-4 sm:px-8 flex items-center justify-between gap-4 border-b backdrop-blur-xl ${
            isLight
              ? 'bg-white/90 border-slate-300 text-slate-900'
              : 'glass-nav'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open admin menu"
              className="lg:hidden p-2 -ml-2 text-[#94A3B8] hover:bg-white/5 rounded-lg cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-[#94A3B8] truncate">
              <span>{activeMeta.group}</span>
              <span className="mx-2 opacity-40">/</span>
              <span className={`font-semibold ${isLight ? 'text-slate-900' : 'text-[#F8FAFC]'}`}>
                {activeMeta.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${isLight ? 'dark' : 'light'} theme`}
              title={`Switch to ${isLight ? 'dark' : 'light'} theme`}
              className="glass-btn p-2 rounded-xl text-[#CBD5E1] cursor-pointer"
            >
              {isLight ? <Moon className="w-4 h-4 text-slate-800" /> : <Sun className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onBackToClient}
              className="glass-btn px-3.5 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl whitespace-nowrap cursor-pointer"
            >
              Client View
            </button>
          </div>
        </header>

        <main
          className={`flex-1 p-5 sm:p-8 max-w-7xl w-full mx-auto ${
            isLight ? 'invert-[0.9] hue-rotate-180 [&_img]:invert [&_img]:hue-rotate-180' : ''
          }`}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
