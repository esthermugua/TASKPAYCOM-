import { useEffect, useState } from 'react';
import { Crown, Lock, Percent, ShieldCheck, UserCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { saveEnterpriseSettingsWithAudit } from '../../lib/enterpriseOps';
import { DEFAULT_PLATFORM_SETTINGS, loadPlatformSettings } from '../../lib/settings';
import type { PlatformSettings } from '../../types';

export type CommercialSection = 'registration' | 'activation' | 'premium' | 'fees' | 'enforcement';

interface CommercialControlProps {
  initialSection: CommercialSection;
  onToast: (type: 'success' | 'error', text: string) => void;
}

export function CommercialControl({ initialSection, onToast }: CommercialControlProps) {
  const { firebaseUser } = useAuth();
  const [section, setSection] = useState<CommercialSection>(initialSection);
  const [settings, setSettings] = useState<PlatformSettings>({ ...DEFAULT_PLATFORM_SETTINGS });
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setSettings(await loadPlatformSettings());
      setLoading(false);
    };
    void load();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSaving(true);
    try {
      await saveEnterpriseSettingsWithAudit({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
        settings,
        actionCode: `COMMERCIAL_${section.toUpperCase()}_UPDATED`,
        reason,
        summary: `Updated commercial ${section} policy (mode=${settings.registrationMode}, activation=$${settings.activationFeeUsd}, minWd=$${settings.minWithdrawalUsd}, fee=${settings.withdrawalFeePercent}%).`,
      });
      setReason('');
      onToast('success', 'Commercial configuration saved and audited.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save commercial settings.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="glass-panel rounded-2xl p-8 text-sm text-[#94A3B8]">Loading commercial controls...</div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="tp-page-title text-[#F8FAFC]">Commercial Control Centre</h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Configure registration modes, activation charges, premium pricing, withdrawal fees, and payment enforcement. Every change requires an audit reason.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'registration', label: 'Registration Control', icon: UserCheck },
            { id: 'activation', label: 'Activation Fees', icon: ShieldCheck },
            { id: 'premium', label: 'Premium Management', icon: Crown },
            { id: 'fees', label: 'Withdrawal Fees', icon: Percent },
            { id: 'enforcement', label: 'Payment Enforcement', icon: Lock },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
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

      <form onSubmit={handleSave} className="glass-panel rounded-2xl p-6 space-y-6">
        {section === 'registration' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1.5">Public Registration Mode</label>
              <select
                value={settings.registrationMode || 'open'}
                onChange={(e) => {
                  const mode = e.target.value as PlatformSettings['registrationMode'];
                  setSettings((s) => ({ ...s, registrationMode: mode, registrationOpen: mode === 'open' }));
                }}
                className="tp-input text-xs"
              >
                <option value="open">Open Public Client Registration</option>
                <option value="invite_only">Invitation-Only Registration</option>
                <option value="suspended">Temporarily Suspended</option>
                <option value="closed">Closed</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1.5">Registration Fee (USD)</label>
              <input type="number" step="0.5" min="0" value={settings.registrationFeeUsd} onChange={(e) => setSettings((s) => ({ ...s, registrationFeeUsd: Number(e.target.value) }))} className="tp-input text-xs" />
            </div>
            <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
              <input type="checkbox" checked={Boolean(settings.freeRegistration)} onChange={(e) => setSettings((s) => ({ ...s, freeRegistration: e.target.checked }))} className="accent-[#00D98B]" />
              Allow Free Registration
            </label>
            <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
              <input type="checkbox" checked={Boolean(settings.globalFreeRegistration)} onChange={(e) => setSettings((s) => ({ ...s, globalFreeRegistration: e.target.checked }))} className="accent-[#00D98B]" />
              Temporary Global Free Registration Override
            </label>
            <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
              <input type="checkbox" checked={Boolean(settings.requireAdminApproval)} onChange={(e) => setSettings((s) => ({ ...s, requireAdminApproval: e.target.checked }))} className="accent-[#00D98B]" />
              Require Manual Admin Approval for New Clients
            </label>
            <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
              <input type="checkbox" checked={settings.requireOnboardingComplete !== false} onChange={(e) => setSettings((s) => ({ ...s, requireOnboardingComplete: e.target.checked }))} className="accent-[#00D98B]" />
              Require Full Onboarding Before Workplace Access
            </label>
          </div>
        )}

        {section === 'activation' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer md:col-span-2">
              <input type="checkbox" checked={Boolean(settings.activationFeeEnabled)} onChange={(e) => setSettings((s) => ({ ...s, activationFeeEnabled: e.target.checked }))} className="accent-[#00D98B]" />
              Enable Client Workplace Activation Charge
            </label>
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1.5">Activation Fee Amount (USD)</label>
              <input type="number" step="0.5" min="0" value={settings.activationFeeUsd ?? 0} onChange={(e) => setSettings((s) => ({ ...s, activationFeeUsd: Number(e.target.value) }))} className="tp-input text-xs" />
            </div>
            <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer mt-5">
              <input type="checkbox" checked={Boolean(settings.requirePaymentBeforeTasks)} onChange={(e) => setSettings((s) => ({ ...s, requirePaymentBeforeTasks: e.target.checked }))} className="accent-[#00D98B]" />
              Enforce Activation Payment Before Tasks
            </label>
          </div>
        )}

        {section === 'premium' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer sm:col-span-2 lg:col-span-3">
              <input type="checkbox" checked={settings.premiumEnabled !== false} onChange={(e) => setSettings((s) => ({ ...s, premiumEnabled: e.target.checked }))} className="accent-[#00D98B]" />
              Enable Premium Subscriptions (Growth &amp; Pro)
            </label>
            <div><label className="block text-xs text-[#CBD5E1] mb-1">Growth Monthly (USD)</label><input type="number" value={settings.growthMonthlyUsd} onChange={(e) => setSettings((s) => ({ ...s, growthMonthlyUsd: Number(e.target.value) }))} className="tp-input text-xs" /></div>
            <div><label className="block text-xs text-[#CBD5E1] mb-1">Growth Quarterly (USD)</label><input type="number" value={settings.growthQuarterlyUsd} onChange={(e) => setSettings((s) => ({ ...s, growthQuarterlyUsd: Number(e.target.value) }))} className="tp-input text-xs" /></div>
            <div><label className="block text-xs text-[#CBD5E1] mb-1">Pro Monthly (USD)</label><input type="number" value={settings.proMonthlyUsd} onChange={(e) => setSettings((s) => ({ ...s, proMonthlyUsd: Number(e.target.value) }))} className="tp-input text-xs" /></div>
            <div><label className="block text-xs text-[#CBD5E1] mb-1">Pro Quarterly (USD)</label><input type="number" value={settings.proQuarterlyUsd} onChange={(e) => setSettings((s) => ({ ...s, proQuarterlyUsd: Number(e.target.value) }))} className="tp-input text-xs" /></div>
            <div><label className="block text-xs text-[#CBD5E1] mb-1">Subscription Duration (Days)</label><input type="number" min="1" max="730" value={settings.premiumDurationDays ?? 30} onChange={(e) => setSettings((s) => ({ ...s, premiumDurationDays: Number(e.target.value) }))} className="tp-input text-xs" /></div>
          </div>
        )}

        {section === 'fees' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div><label className="block text-xs text-[#CBD5E1] mb-1">Withdrawal Charge (%)</label><input type="number" step="0.5" min="0" max="25" value={settings.withdrawalFeePercent} onChange={(e) => setSettings((s) => ({ ...s, withdrawalFeePercent: Number(e.target.value) }))} className="tp-input text-xs" /></div>
            <div><label className="block text-xs text-[#CBD5E1] mb-1">Minimum Withdrawal (USD)</label><input type="number" min="1" value={settings.minWithdrawalUsd} onChange={(e) => setSettings((s) => ({ ...s, minWithdrawalUsd: Number(e.target.value) }))} className="tp-input text-xs" /></div>
            <div><label className="block text-xs text-[#CBD5E1] mb-1">Maximum Withdrawal (USD)</label><input type="number" min="5" value={settings.maxWithdrawalUsd ?? 5000} onChange={(e) => setSettings((s) => ({ ...s, maxWithdrawalUsd: Number(e.target.value) }))} className="tp-input text-xs" /></div>
            <div><label className="block text-xs text-[#CBD5E1] mb-1">Daily Limit (USD)</label><input type="number" min="5" value={settings.dailyWithdrawalLimitUsd ?? 10000} onChange={(e) => setSettings((s) => ({ ...s, dailyWithdrawalLimitUsd: Number(e.target.value) }))} className="tp-input text-xs" /></div>
            <div><label className="block text-xs text-[#CBD5E1] mb-1">Processing SLA</label><input value={settings.withdrawalProcessingTime ?? '24–48 business hours'} onChange={(e) => setSettings((s) => ({ ...s, withdrawalProcessingTime: e.target.value }))} className="tp-input text-xs" /></div>
            <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer mt-5">
              <input type="checkbox" checked={Boolean(settings.withdrawalFeeMandatory)} onChange={(e) => setSettings((s) => ({ ...s, withdrawalFeeMandatory: e.target.checked }))} className="accent-[#00D98B]" />
              Mandatory Withdrawal Fee
            </label>
          </div>
        )}

        {section === 'enforcement' && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1.5">Payment Enforcement Policy</label>
              <select value={settings.paymentEnforcementMode || 'before_tasks'} onChange={(e) => setSettings((s) => ({ ...s, paymentEnforcementMode: e.target.value as PlatformSettings['paymentEnforcementMode'] }))} className="tp-input text-xs max-w-md">
                <option value="none">No mandatory upfront charge</option>
                <option value="before_tasks">Require payment before accessing paid tasks</option>
                <option value="before_withdrawals">Require activation payment before withdrawals</option>
                <option value="always">Always enforce before workplace entry</option>
              </select>
            </div>
            <p className="text-xs text-[#94A3B8]">
              Manual grants, exemptions, and individual cancellations can be performed per-client inside Client Management → Membership tab.
            </p>
          </div>
        )}

        <div className="pt-4 border-t border-white/[0.08] space-y-3">
          <div>
            <label className="block text-xs font-semibold text-[#CBD5E1] mb-1.5">
              Mandatory Audit Reason *
            </label>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why this commercial policy is being updated..."
              className="tp-input text-xs"
              required
            />
          </div>
          <div className="flex justify-end">
            <button type="submit" disabled={saving} className="cta-emerald-glow px-5 py-2.5 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer disabled:opacity-60">
              {saving ? 'Saving & Auditing...' : 'Save Commercial Policy'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
