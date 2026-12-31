import { useCallback, useEffect, useState } from 'react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  Palette,
  RefreshCw,
  Scale,
  Settings,
  Sliders,
  Upload,
} from 'lucide-react';
import { db, storage } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { saveEnterpriseSettingsWithAudit } from '../../lib/enterpriseOps';
import { DEFAULT_PLATFORM_SETTINGS, loadPlatformSettings } from '../../lib/settings';
import type { LegalPolicyItem, PlatformSettings } from '../../types';
import { LegalGovernanceAdmin } from './LegalGovernanceAdmin';

export type PlatformSection = 'portal' | 'brand' | 'config' | 'legal';

interface PlatformControlSuiteProps {
  initialSection: PlatformSection;
  onToast: (type: 'success' | 'error', text: string) => void;
}

export function PlatformControlSuite({ initialSection, onToast }: PlatformControlSuiteProps) {
  const { firebaseUser } = useAuth();
  const [section, setSection] = useState<PlatformSection>(initialSection);
  const [settings, setSettings] = useState<PlatformSettings>({ ...DEFAULT_PLATFORM_SETTINGS });
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);

  // Legal policies state
  const [policies, setPolicies] = useState<LegalPolicyItem[]>([]);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const loadAll = useCallback(async () => {
    const [cfg, pSnap] = await Promise.all([
      loadPlatformSettings(),
      getDocs(query(collection(db, 'legalPolicies'), limit(200))).catch(() => null),
    ]);
    setSettings(cfg);
    setPolicies(pSnap ? pSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as LegalPolicyItem) : []);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const uploadBrandAsset = async (
    field: 'logoUrl' | 'faviconUrl' | 'heroBackgroundUrl' | 'dashboardWallpaperUrl',
    file: File,
  ) => {
    if (!file.type.startsWith('image/')) {
      onToast('error', 'Select a valid image file (PNG, JPG, WebP, SVG).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      onToast('error', 'Brand media must be 5MB or smaller.');
      return;
    }
    setUploadingKey(field);
    try {
      const storageRef = ref(storage, `brandMedia/${field}_${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`);
      await uploadBytes(storageRef, file);
      const url = await getDownloadURL(storageRef);
      setSettings((s) => ({ ...s, [field]: url }));
      onToast('success', 'Asset uploaded. Save configuration with an audit reason to publish.');
    } catch {
      onToast('error', 'Upload failed. Existing asset was preserved.');
    } finally {
      setUploadingKey(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSaving(true);
    try {
      await saveEnterpriseSettingsWithAudit({
        actor: { uid: firebaseUser.uid, email: firebaseUser.email || 'super_admin' },
        settings,
        actionCode: `PLATFORM_${section.toUpperCase()}_UPDATED`,
        reason,
        summary: `Updated platform ${section} settings (name=${settings.websiteName}, marketplace=${settings.marketplaceEnabled}, videos=${settings.videoCampaignsEnabled}).`,
      });
      setReason('');
      onToast('success', 'Platform configuration saved and audited.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };



  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="tp-page-title text-[#F8FAFC]">Platform Control, Brand &amp; Legal Policies</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Manage portal availability, brand identity &amp; Firebase Storage media, global configuration, and the 80-policy legal directory.
          </p>
        </div>
        <button type="button" onClick={() => void loadAll()} className="glass-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs text-[#F8FAFC] rounded-xl cursor-pointer">
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'portal', label: 'Portal Controls', icon: Sliders },
            { id: 'brand', label: 'Brand Manager', icon: Palette },
            { id: 'config', label: 'Platform Configuration', icon: Settings },
            { id: 'legal', label: `Legal Policies (${policies.length})`, icon: Scale },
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

      {section !== 'legal' ? (
        <form onSubmit={handleSaveSettings} className="glass-panel rounded-2xl p-6 space-y-6">
          {section === 'portal' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-[#CBD5E1]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={settings.registrationOpen} onChange={(e) => setSettings((s) => ({ ...s, registrationOpen: e.target.checked }))} className="accent-[#00D98B]" />
                Public Client Registration Open
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={settings.marketplaceEnabled !== false} onChange={(e) => setSettings((s) => ({ ...s, marketplaceEnabled: e.target.checked }))} className="accent-[#00D98B]" />
                Marketplace Availability Enabled
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={settings.videoCampaignsEnabled !== false} onChange={(e) => setSettings((s) => ({ ...s, videoCampaignsEnabled: e.target.checked }))} className="accent-[#00D98B]" />
                Video Campaigns Enabled
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={settings.maintenanceMode} onChange={(e) => setSettings((s) => ({ ...s, maintenanceMode: e.target.checked }))} className="accent-amber-400" />
                Maintenance Mode Active
              </label>
              <div className="sm:col-span-2">
                <label className="block mb-1">Global Announcement Banner</label>
                <input value={settings.announcement || ''} onChange={(e) => setSettings((s) => ({ ...s, announcement: e.target.value }))} className="tp-input text-xs" maxLength={240} />
              </div>
              <div className="sm:col-span-2">
                <label className="block mb-1">Maintenance Notice</label>
                <textarea rows={2} value={settings.maintenanceNotice || ''} onChange={(e) => setSettings((s) => ({ ...s, maintenanceNotice: e.target.value }))} className="tp-input text-xs" />
              </div>
            </div>
          )}

          {section === 'brand' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div><label className="block text-[#CBD5E1] mb-1">Website Name</label><input value={settings.websiteName || 'TASKPAYCOM'} onChange={(e) => setSettings((s) => ({ ...s, websiteName: e.target.value }))} className="tp-input text-xs" /></div>
                <div><label className="block text-[#CBD5E1] mb-1">Tagline</label><input value={settings.brandTagline} onChange={(e) => setSettings((s) => ({ ...s, brandTagline: e.target.value }))} className="tp-input text-xs" /></div>
                <div><label className="block text-[#CBD5E1] mb-1">Primary Colour</label><input value={settings.primaryColor || '#00D98B'} onChange={(e) => setSettings((s) => ({ ...s, primaryColor: e.target.value }))} className="tp-input text-xs" /></div>
                <div><label className="block text-[#CBD5E1] mb-1">Secondary Colour</label><input value={settings.secondaryColor || '#38BDF8'} onChange={(e) => setSettings((s) => ({ ...s, secondaryColor: e.target.value }))} className="tp-input text-xs" /></div>
                <div><label className="block text-[#CBD5E1] mb-1">Support Email</label><input value={settings.supportEmail} onChange={(e) => setSettings((s) => ({ ...s, supportEmail: e.target.value }))} className="tp-input text-xs" /></div>
                <div><label className="block text-[#CBD5E1] mb-1">WhatsApp Support Number</label><input value={settings.whatsappNumber || ''} onChange={(e) => setSettings((s) => ({ ...s, whatsappNumber: e.target.value }))} className="tp-input text-xs" /></div>
                <div className="sm:col-span-2"><label className="block text-[#CBD5E1] mb-1">Footer Notice</label><input value={settings.footerNotice || ''} onChange={(e) => setSettings((s) => ({ ...s, footerNotice: e.target.value }))} className="tp-input text-xs" /></div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-white/[0.08]">
                {(
                  [
                    { key: 'logoUrl', label: 'Website Logo' },
                    { key: 'faviconUrl', label: 'Favicon' },
                    { key: 'heroBackgroundUrl', label: 'Homepage Background' },
                    { key: 'dashboardWallpaperUrl', label: 'Dashboard Wallpaper' },
                  ] as const
                ).map((asset) => (
                  <div key={asset.key} className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08] space-y-2 text-xs">
                    <p className="font-semibold text-[#F8FAFC]">{asset.label}</p>
                    <p className="text-[11px] text-[#94A3B8] truncate">{settings[asset.key] ? 'Asset uploaded' : 'Using default'}</p>
                    <label className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[#38BDF8] cursor-pointer">
                      <Upload className="w-3 h-3" />
                      {uploadingKey === asset.key ? 'Uploading...' : 'Upload Image'}
                      <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && void uploadBrandAsset(asset.key, e.target.files[0])} />
                    </label>
                  </div>
                ))}
              </div>
            </div>
          )}

          {section === 'config' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block text-[#CBD5E1] mb-1">Default Currency</label>
                <select value={settings.defaultCurrency || 'USD'} onChange={(e) => setSettings((s) => ({ ...s, defaultCurrency: e.target.value as PlatformSettings['defaultCurrency'] }))} className="tp-input text-xs">
                  <option value="USD">USD</option><option value="KES">KES</option><option value="NGN">NGN</option><option value="GHS">GHS</option>
                </select>
              </div>
              <div><label className="block text-[#CBD5E1] mb-1">Referral Commission (USD)</label><input type="number" step="0.5" min="0" value={settings.referralCommissionUsd ?? 1} onChange={(e) => setSettings((s) => ({ ...s, referralCommissionUsd: Number(e.target.value) }))} className="tp-input text-xs" /></div>
              <div><label className="block text-[#CBD5E1] mb-1">Referral Commission (%)</label><input type="number" step="0.5" min="0" max="50" value={settings.referralCommissionPercent ?? 0} onChange={(e) => setSettings((s) => ({ ...s, referralCommissionPercent: Number(e.target.value) }))} className="tp-input text-xs" /></div>
              <div><label className="block text-[#CBD5E1] mb-1">Max Upload Size (MB)</label><input type="number" min="1" max="100" value={settings.maxUploadSizeMb ?? 15} onChange={(e) => setSettings((s) => ({ ...s, maxUploadSizeMb: Number(e.target.value) }))} className="tp-input text-xs" /></div>
              <div><label className="block text-[#CBD5E1] mb-1">Min Withdrawal (USD)</label><input type="number" min="1" value={settings.minWithdrawalUsd} onChange={(e) => setSettings((s) => ({ ...s, minWithdrawalUsd: Number(e.target.value) }))} className="tp-input text-xs" /></div>
              <div><label className="block text-[#CBD5E1] mb-1">Max Withdrawal (USD)</label><input type="number" min="5" value={settings.maxWithdrawalUsd ?? 5000} onChange={(e) => setSettings((s) => ({ ...s, maxWithdrawalUsd: Number(e.target.value) }))} className="tp-input text-xs" /></div>
            </div>
          )}

          <div className="pt-4 border-t border-white/[0.08] space-y-3">
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Mandatory audit reason for configuration change *" className="tp-input text-xs" required />
            <div className="flex justify-end">
              <button type="submit" disabled={saving} className="cta-emerald-glow px-5 py-2.5 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer disabled:opacity-60">
                {saving ? 'Saving...' : 'Save Configuration'}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <LegalGovernanceAdmin
          policies={policies}
          onRefresh={loadAll}
          onToast={onToast}
        />
      )}
    </div>
  );
}
