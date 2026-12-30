import { useEffect, useState } from 'react';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { Activity, CreditCard, RefreshCw, Settings, ShieldCheck } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { DEFAULT_PLATFORM_SETTINGS, loadPlatformSettings } from '../../lib/settings';
import { attachAuditLog } from '../../lib/audit';
import type { PlatformSettings } from '../../types';

interface PlatformSettingsViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
}

interface PaystackStatus {
  configured: boolean;
  mode: string;
  publicKeySet: boolean;
}

export function PlatformSettingsView({ onToast }: PlatformSettingsViewProps) {
  const { firebaseUser } = useAuth();
  const [settings, setSettings] = useState<PlatformSettings>({ ...DEFAULT_PLATFORM_SETTINGS });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [paystackStatus, setPaystackStatus] = useState<PaystackStatus | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const checkIntegrations = async () => {
    setCheckingHealth(true);
    try {
      const res = await fetch('/api/paystack/status');
      if (res.ok) {
        setPaystackStatus((await res.json()) as PaystackStatus);
      }
    } catch {
      setPaystackStatus({ configured: false, mode: 'unreachable', publicKeySet: false });
    } finally {
      setCheckingHealth(false);
    }
  };

  useEffect(() => {
    const init = async () => {
      setLoading(true);
      const loaded = await loadPlatformSettings();
      setSettings(loaded);
      setLoading(false);
    };
    void init();
    void checkIntegrations();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      const payload = {
        registrationOpen: Boolean(settings.registrationOpen),
        freeRegistration: Boolean(settings.freeRegistration),
        registrationFeeUsd: Math.max(0, Math.min(500, Number(settings.registrationFeeUsd) || 0)),
        activationFeeUsd: Math.max(0, Math.min(500, Number(settings.activationFeeUsd) || 0)),
        requireAdminApproval: Boolean(settings.requireAdminApproval),
        requireOnboardingComplete: settings.requireOnboardingComplete !== false,
        premiumEnabled: settings.premiumEnabled !== false,
        requirePaymentBeforeTasks: Boolean(settings.requirePaymentBeforeTasks),
        minWithdrawalUsd: Math.max(1, Math.min(1000, Number(settings.minWithdrawalUsd) || 5)),
        withdrawalFeePercent: Math.max(0, Math.min(25, Number(settings.withdrawalFeePercent) || 0)),
        requireWithdrawalApproval: Boolean(settings.requireWithdrawalApproval),
        growthMonthlyUsd: Math.max(0, Math.min(1000, Number(settings.growthMonthlyUsd) || 0)),
        growthQuarterlyUsd: Math.max(0, Math.min(3000, Number(settings.growthQuarterlyUsd) || 0)),
        proMonthlyUsd: Math.max(0, Math.min(1000, Number(settings.proMonthlyUsd) || 0)),
        proQuarterlyUsd: Math.max(0, Math.min(3000, Number(settings.proQuarterlyUsd) || 0)),
        maintenanceMode: Boolean(settings.maintenanceMode),
        brandTagline: settings.brandTagline.trim().slice(0, 160) || DEFAULT_PLATFORM_SETTINGS.brandTagline,
        supportEmail: settings.supportEmail.trim().slice(0, 160) || DEFAULT_PLATFORM_SETTINGS.supportEmail,
        announcement: (settings.announcement || '').trim().slice(0, 240),
        updatedBy: (firebaseUser.email || firebaseUser.uid).slice(0, 160),
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, 'platformMeta', 'settings'), payload);
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'SETTINGS_UPDATED',
        targetType: 'platformSettings',
        targetId: 'settings',
        summary: `Updated platform settings: regOpen=${payload.registrationOpen}, freeReg=${payload.freeRegistration}, approvalReq=${payload.requireAdminApproval}, onboardingReq=${payload.requireOnboardingComplete}, premium=${payload.premiumEnabled}, activationFee=$${payload.activationFeeUsd}, minWd=$${payload.minWithdrawalUsd}, fee=${payload.withdrawalFeePercent}%.`,
      });
      await batch.commit();
      onToast('success', 'System settings and fee controls saved.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'platformMeta/settings');
    } finally {
      setSaving(false);
    }
  };

  const toggleField = (key: keyof PlatformSettings) => {
    setSettings((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  if (loading) {
    return (
      <div className="space-y-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-28 glass-surface rounded-2xl animate-pulse" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="tp-page-title text-[#F8FAFC]">System Settings, Fees &amp; Integrations</h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Configure registration availability, fee structures, withdrawal rules, branding, and monitor Paystack &amp; Firebase status.
        </p>
      </div>

      {/* Live Integration Monitoring */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="glass-card rounded-2xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-[#00D98B] text-xs font-semibold">
            <ShieldCheck className="w-4 h-4" />
            Firebase Auth &amp; Firestore
          </div>
          <p className="text-sm font-semibold text-[#F8FAFC]">Connected</p>
          <p className="text-xs text-[#94A3B8]">Dedicated project &amp; verified role rules active.</p>
        </div>

        <div className="glass-card rounded-2xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-[#38BDF8] text-xs font-semibold">
            <CreditCard className="w-4 h-4" />
            Paystack Backend Proxy
          </div>
          <p className="text-sm font-semibold text-[#F8FAFC]">
            {paystackStatus?.configured ? `Configured (${paystackStatus.mode})` : 'Awaiting Secret Key'}
          </p>
          <p className="text-xs text-[#94A3B8]">
            {paystackStatus?.configured
              ? 'Server-side initialize & verify routes active.'
              : 'Set PAYSTACK_SECRET_KEY on server environment.'}
          </p>
        </div>

        <div className="glass-card rounded-2xl p-5 flex flex-col justify-between gap-2">
          <div className="flex items-center gap-2 text-[#C4B5FD] text-xs font-semibold">
            <Activity className="w-4 h-4" />
            Health Monitor
          </div>
          <button
            type="button"
            onClick={checkIntegrations}
            disabled={checkingHealth}
            className="glass-btn inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
            Recheck Integrations
          </button>
        </div>
      </div>

      {/* Configurable Platform Settings Form */}
      <form onSubmit={handleSave} className="glass-panel rounded-2xl p-6 space-y-8">
        <div className="flex items-center gap-2.5">
          <Settings className="w-5 h-5 text-[#00D98B]" />
          <h2 className="tp-card-title text-[#F8FAFC]">Registration, Fee &amp; Payout Controls</h2>
        </div>

        {/* Toggle switches */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[
            {
              key: 'registrationOpen' as const,
              label: 'Registration Open',
              desc: 'Allow new client accounts to register via the unified login portal.',
            },
            {
              key: 'freeRegistration' as const,
              label: 'Free Registration',
              desc: 'When off, new clients must satisfy the configured registration fee.',
            },
            {
              key: 'requireAdminApproval' as const,
              label: 'Require Admin Approval',
              desc: 'Hold new client registrations in Pending Review until approved by an admin.',
            },
            {
              key: 'requireOnboardingComplete' as const,
              label: 'Require Onboarding Completion',
              desc: 'Require clients to finish all onboarding steps before workspace access.',
            },
            {
              key: 'premiumEnabled' as const,
              label: 'Premium Memberships Enabled',
              desc: 'Allow clients to upgrade to Growth or Pro subscription tiers.',
            },
            {
              key: 'requirePaymentBeforeTasks' as const,
              label: 'Mandatory Payment Before Tasks',
              desc: 'Require a verified fee or paid tier before video campaigns unlock.',
            },
            {
              key: 'requireWithdrawalApproval' as const,
              label: 'Manual Withdrawal Approval',
              desc: 'Route all Paystack withdrawal requests through Finance review.',
            },
            {
              key: 'maintenanceMode' as const,
              label: 'Maintenance Mode',
              desc: 'Flag platform maintenance status across operations.',
            },
          ].map((item) => {
            const on =
              item.key === 'requireOnboardingComplete' || item.key === 'premiumEnabled'
                ? settings[item.key] !== false
                : Boolean(settings[item.key]);
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => toggleField(item.key)}
                className={`text-left p-4 rounded-xl border transition-colors flex items-start justify-between gap-4 cursor-pointer ${
                  on
                    ? 'bg-[#00D98B]/10 border-[#00D98B]/30'
                    : 'bg-[#080F1B]/70 border-white/[0.08] hover:border-white/20'
                }`}
              >
                <div>
                  <p className="text-sm font-semibold text-[#F8FAFC]">{item.label}</p>
                  <p className="text-xs text-[#94A3B8] mt-1">{item.desc}</p>
                </div>
                <span
                  className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                    on ? 'bg-[#00D98B]' : 'bg-white/15'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-[#050A12] transition-transform ${
                      on ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            );
          })}
        </div>

        {/* Numeric Fee Controls */}
        <div className="pt-6 border-t border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Registration Fee (USD)</label>
            <input
              type="number"
              step="0.5"
              min="0"
              max="500"
              value={settings.registrationFeeUsd}
              onChange={(e) => setSettings((s) => ({ ...s, registrationFeeUsd: Number(e.target.value) }))}
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Activation Fee (USD)</label>
            <input
              type="number"
              step="0.5"
              min="0"
              max="500"
              value={settings.activationFeeUsd ?? 0}
              onChange={(e) => setSettings((s) => ({ ...s, activationFeeUsd: Number(e.target.value) }))}
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Min Withdrawal (USD)</label>
            <input
              type="number"
              step="1"
              min="1"
              max="1000"
              value={settings.minWithdrawalUsd}
              onChange={(e) => setSettings((s) => ({ ...s, minWithdrawalUsd: Number(e.target.value) }))}
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Withdrawal Charge (%)</label>
            <input
              type="number"
              step="0.5"
              min="0"
              max="25"
              value={settings.withdrawalFeePercent}
              onChange={(e) => setSettings((s) => ({ ...s, withdrawalFeePercent: Number(e.target.value) }))}
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Growth Monthly (USD)</label>
            <input
              type="number"
              min="0"
              max="1000"
              value={settings.growthMonthlyUsd}
              onChange={(e) => setSettings((s) => ({ ...s, growthMonthlyUsd: Number(e.target.value) }))}
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Growth Quarterly (USD)</label>
            <input
              type="number"
              min="0"
              max="3000"
              value={settings.growthQuarterlyUsd}
              onChange={(e) => setSettings((s) => ({ ...s, growthQuarterlyUsd: Number(e.target.value) }))}
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Pro Monthly (USD)</label>
            <input
              type="number"
              min="0"
              max="1000"
              value={settings.proMonthlyUsd}
              onChange={(e) => setSettings((s) => ({ ...s, proMonthlyUsd: Number(e.target.value) }))}
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Pro Quarterly (USD)</label>
            <input
              type="number"
              min="0"
              max="3000"
              value={settings.proQuarterlyUsd}
              onChange={(e) => setSettings((s) => ({ ...s, proQuarterlyUsd: Number(e.target.value) }))}
              className="tp-input"
            />
          </div>
        </div>

        {/* Branding Settings */}
        <div className="pt-6 border-t border-white/[0.08] grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Brand Tagline</label>
            <input
              value={settings.brandTagline}
              onChange={(e) => setSettings((s) => ({ ...s, brandTagline: e.target.value }))}
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Support Email</label>
            <input
              type="email"
              value={settings.supportEmail}
              onChange={(e) => setSettings((s) => ({ ...s, supportEmail: e.target.value }))}
              className="tp-input"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
              Homepage Announcement Banner (optional, max 240 characters)
            </label>
            <textarea
              rows={2}
              maxLength={240}
              value={settings.announcement || ''}
              onChange={(e) => setSettings((s) => ({ ...s, announcement: e.target.value }))}
              placeholder="Leave empty to hide the announcement bar on the public homepage."
              className="tp-input"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="cta-emerald-glow px-6 py-2.5 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Saving Settings...' : 'Save Platform Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
