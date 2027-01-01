import { useState } from 'react';
import {
  ArrowDownLeft,
  Bell,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Gift,
  GraduationCap,
  HelpCircle,
  History,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  PlaySquare,
  ShieldCheck,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { PLANS } from '../../config/brand';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';
import { PolicyReacceptanceBanner } from './PolicyReacceptanceBanner';

export type ClientTab =
  | 'dashboard'
  | 'academic_requests'
  | 'videos'
  | 'history'
  | 'deposits'
  | 'wallet'
  | 'membership'
  | 'referrals'
  | 'subscriptions'
  | 'support'
  | 'compliance'
  | 'registration_status'
  | 'notifications'
  | 'help_guide'
  | 'profile';

interface ClientShellProps {
  activeTab: ClientTab;
  onSelectTab: (tab: ClientTab) => void;
  onOpenAdmin: () => void;
  onOpenHome: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: { id: ClientTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'academic_requests', label: 'My Academic Requests', icon: GraduationCap },
  { id: 'videos', label: 'Video Queue', icon: PlaySquare },
  { id: 'history', label: 'Viewing History', icon: History },
  { id: 'deposits', label: 'Deposits', icon: ArrowDownLeft },
  { id: 'wallet', label: 'Wallet & Payouts', icon: Wallet },
  { id: 'membership', label: 'Membership & Activation', icon: CreditCard },
  { id: 'referrals', label: 'Refer & Earn', icon: Gift },
  { id: 'subscriptions', label: 'Plans & Upgrades', icon: CreditCard },
  { id: 'support', label: 'Reviews & Support', icon: MessageSquare },
  { id: 'registration_status', label: 'Registration Status', icon: UserCheck },
  { id: 'compliance', label: 'Account Status & Appeals', icon: ShieldCheck },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'help_guide', label: 'Help / Workplace Guide', icon: HelpCircle },
  { id: 'profile', label: 'Profile & Security', icon: UserCheck },
];

export function ClientShell({ activeTab, onSelectTab, onOpenAdmin, onOpenHome, children }: ClientShellProps) {
  const { profile, isSuperAdmin, isAdmin, isStaff, signOut } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  const plan = PLANS[profile?.tier || 'starter'];
  const currentTitle = NAV_ITEMS.find((i) => i.id === activeTab)?.label || 'Dashboard';
  const workplaceLabel = isSuperAdmin
    ? 'Super Admin Console'
    : isAdmin
      ? 'Admin Workplace'
      : 'Staff Workplace';

  const navContent = (mobile = false) => {
    const isNarrow = collapsed && !mobile;
    return (
      <div className="flex flex-col h-full bg-[#080F1B]/90 backdrop-blur-xl border-r border-white/[0.08]">
        <div className={`h-16 flex items-center border-b border-white/[0.08] shrink-0 ${isNarrow ? 'px-3 justify-center' : 'px-5 justify-between'}`}>
          <button type="button" onClick={onOpenHome} className="cursor-pointer">
            <BrandMark showWordmark={!isNarrow} size={isNarrow ? 'sm' : 'md'} />
          </button>
          {mobile && (
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close sidebar"
              className="p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {!isNarrow && (
          <div className="px-5 pt-4 pb-1 flex items-center justify-between">
            <p className="text-[11px] font-semibold text-[#00D98B] tracking-wide">Client Workplace</p>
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

        <nav className="flex-1 px-2.5 py-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-tour-id={`nav-${item.id}`}
                title={isNarrow ? item.label : undefined}
                onClick={() => {
                  onSelectTab(item.id);
                  setDrawerOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-xl transition-colors whitespace-nowrap cursor-pointer ${
                  isNarrow ? 'justify-center' : ''
                } ${
                  active
                    ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/25'
                    : 'text-[#CBD5E1]/80 hover:bg-white/[0.05] hover:text-[#F8FAFC] border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!isNarrow && <span>{item.label}</span>}
              </button>
            );
          })}

          {isStaff && (
            <div className="pt-3 mt-3 border-t border-white/[0.08]">
              <button
                type="button"
                title={isNarrow ? workplaceLabel : undefined}
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenAdmin();
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-[#C4B5FD] bg-[#8B5CF6]/12 hover:bg-[#8B5CF6]/20 border border-[#8B5CF6]/25 rounded-xl transition-colors whitespace-nowrap cursor-pointer ${
                  isNarrow ? 'justify-center' : ''
                }`}
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                {!isNarrow && <span>{workplaceLabel}</span>}
              </button>
            </div>
          )}
        </nav>

        <div className="p-3 border-t border-white/[0.08] shrink-0 space-y-2.5">
          {!isNarrow && (
            <div className="px-2">
              <p className="text-sm font-semibold text-[#F8FAFC] truncate">{profile?.displayName || 'Client'}</p>
              <p className="text-xs text-[#94A3B8] truncate">
                {plan.name} Tier · {profile?.currency || 'USD'}
              </p>
            </div>
          )}
          <div className={`flex items-center gap-2 ${isNarrow ? 'flex-col' : ''}`}>
            <button
              type="button"
              onClick={onOpenHome}
              title="Homepage"
              className="glass-btn flex-1 w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
            >
              <Home className="w-3.5 h-3.5" />
              {!isNarrow && <span>Site</span>}
            </button>
            <button
              type="button"
              data-tour-id="btn-sign-out"
              onClick={signOut}
              title="Sign out"
              className="glass-btn flex-1 w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium text-[#CBD5E1] hover:text-rose-300 rounded-xl cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              {!isNarrow && <span>Exit</span>}
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex relative overflow-x-clip">
      <AmbientBackdrop />

      <aside className={`hidden lg:block sticky top-0 h-screen shrink-0 z-20 transition-all duration-200 ${collapsed ? 'w-[76px]' : 'w-64'}`}>
        {navContent(false)}
      </aside>

      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-[#050A12]/75 backdrop-blur-sm" onClick={() => setDrawerOpen(false)} />
          <aside className="relative w-64 max-w-[85vw] h-full shadow-2xl">{navContent(true)}</aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col relative z-10">
        <header className="sticky top-0 z-30 h-16 glass-nav px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-[#CBD5E1] hover:bg-white/5 rounded-lg cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-[#94A3B8] truncate">
              <span>Client Portal</span>
              <span className="mx-2 text-white/20">/</span>
              <span className="font-semibold text-[#F8FAFC]">{currentTitle}</span>
            </div>
          </div>

          <button
            type="button"
            data-tour-id="header-watch-videos"
            onClick={() => onSelectTab('videos')}
            className="cta-emerald-glow px-4 py-2 text-xs font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Watch Videos
          </button>
        </header>

        <main className="flex-1 p-5 sm:p-8 max-w-6xl w-full mx-auto">
          <PolicyReacceptanceBanner />
          {children}
        </main>
      </div>
    </div>
  );
}
