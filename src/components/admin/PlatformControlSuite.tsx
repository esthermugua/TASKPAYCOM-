import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  Palette,
  RefreshCw,
  Scale,
  Search,
  Settings,
  Sliders,
  Upload,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType, storage } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { attachAuditLog } from '../../lib/audit';
import {
  getBaseline80Policies,
  POLICY_CATEGORIES,
  saveEnterpriseSettingsWithAudit,
} from '../../lib/enterpriseOps';
import { DEFAULT_PLATFORM_SETTINGS, loadPlatformSettings } from '../../lib/settings';
import type { LegalPolicyItem, PlatformSettings, PolicyCategory } from '../../types';
import { StatusLabel } from '../StatusLabel';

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
  const [polSearch, setPolSearch] = useState('');
  const [polCat, setPolCat] = useState<'all' | PolicyCategory>('all');
  const [polStatus, setPolStatus] = useState<'all' | 'draft' | 'published' | 'archived'>('all');
  const [importing, setImporting] = useState(false);
  const [editingPol, setEditingPol] = useState<LegalPolicyItem | null>(null);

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

  const initializeBaseline80 = async () => {
    if (!firebaseUser) return;
    setImporting(true);
    try {
      const baseline = getBaseline80Policies();
      const existingIds = new Set(policies.map((p) => p.id));
      const toCreate = baseline.filter((b) => !existingIds.has(b.id));
      if (toCreate.length === 0) {
        onToast('success', 'All 80 baseline policy records already exist.');
        setImporting(false);
        return;
      }
      // Firestore batches max 500 ops; 80 policies fits comfortably in one batch
      const batch = writeBatch(db);
      for (const b of toCreate) {
        batch.set(doc(db, 'legalPolicies', b.id), {
          id: b.id,
          title: b.title,
          category: b.category,
          status: 'draft',
          version: '1.0.0',
          summary: b.summary,
          content: b.content,
          requireReacceptance: false,
          history: [{ version: '1.0.0', updatedAt: new Date().toISOString(), updatedBy: firebaseUser.email || 'super_admin', note: 'Baseline initialized' }],
          updatedBy: firebaseUser.email || 'super_admin',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'LEGAL_BASELINE_INITIALIZED',
        targetType: 'legalPolicies',
        targetId: 'baseline_80',
        summary: `Initialized ${toCreate.length} missing baseline legal policies (preserved all existing IDs).`,
      });
      await batch.commit();
      onToast('success', `Initialized ${toCreate.length} baseline policy records as drafts.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'legalPolicies');
    } finally {
      setImporting(false);
    }
  };

  const savePolicyEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !editingPol) return;
    try {
      const nextVer = editingPol.version.trim() || '1.0.1';
      const batch = writeBatch(db);
      const history = [
        ...(editingPol.history || []),
        { version: nextVer, updatedAt: new Date().toISOString(), updatedBy: firebaseUser.email || 'super_admin', note: `Status: ${editingPol.status}` },
      ];
      batch.update(doc(db, 'legalPolicies', editingPol.id), {
        title: editingPol.title,
        category: editingPol.category,
        status: editingPol.status,
        version: nextVer,
        summary: editingPol.summary,
        content: editingPol.content,
        requireReacceptance: editingPol.requireReacceptance,
        history,
        updatedBy: firebaseUser.email || 'super_admin',
        updatedAt: serverTimestamp(),
      });
      attachAuditLog(batch, {
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || 'super_admin',
        action: 'LEGAL_POLICY_UPDATED',
        targetType: 'legalPolicies',
        targetId: editingPol.id,
        summary: `Updated policy "${editingPol.title}" v${nextVer} (${editingPol.status}).`,
      });
      await batch.commit();
      setEditingPol(null);
      onToast('success', 'Policy saved with version history.');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `legalPolicies/${editingPol.id}`);
    }
  };

  const filteredPolicies = useMemo(() => {
    const q = polSearch.trim().toLowerCase();
    return policies.filter((p) => {
      if (polCat !== 'all' && p.category !== polCat) return false;
      if (polStatus !== 'all' && p.status !== polStatus) return false;
      if (q && !`${p.title} ${p.id} ${p.summary}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [policies, polSearch, polCat, polStatus]);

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
        <div className="space-y-4">
          <div className="glass-panel rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input value={polSearch} onChange={(e) => setPolSearch(e.target.value)} placeholder="Search policy ID, title, or summary..." className="tp-input !pl-9 text-xs" />
            </div>
            <select value={polCat} onChange={(e) => setPolCat(e.target.value as 'all' | PolicyCategory)} className="tp-input !w-auto text-xs">
              <option value="all">All Categories</option>
              {POLICY_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <select value={polStatus} onChange={(e) => setPolStatus(e.target.value as typeof polStatus)} className="tp-input !w-auto text-xs">
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="published">Published</option>
              <option value="archived">Archived</option>
            </select>
            <button type="button" disabled={importing} onClick={() => void initializeBaseline80()} className="cta-emerald-glow px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl whitespace-nowrap cursor-pointer disabled:opacity-60">
              {importing ? 'Syncing...' : 'Sync 80 Baseline Policies'}
            </button>
          </div>

          <div className="glass-panel rounded-2xl overflow-hidden">
            {filteredPolicies.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#94A3B8]">
                No legal policies stored yet. Click <strong>Sync 80 Baseline Policies</strong> to initialize the preserved-ID baseline catalog as drafts.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-[#080F1B]/70 text-[#94A3B8] uppercase text-[11px]">
                      <th className="py-3 px-4">Policy / ID</th>
                      <th className="py-3 px-3">Category</th>
                      <th className="py-3 px-3">Version</th>
                      <th className="py-3 px-3">Reaccept</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-4 text-right">Edit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredPolicies.map((p) => (
                      <tr key={p.id}>
                        <td className="py-3 px-4"><p className="font-semibold text-[#F8FAFC]">{p.title}</p><p className="text-[10px] font-mono text-[#64748B]">{p.id}</p></td>
                        <td className="py-3 px-3 text-[#CBD5E1]">{p.category}</td>
                        <td className="py-3 px-3 font-mono">v{p.version}</td>
                        <td className="py-3 px-3">{p.requireReacceptance ? 'Required' : 'No'}</td>
                        <td className="py-3 px-3"><StatusLabel status={p.status} /></td>
                        <td className="py-3 px-4 text-right"><button type="button" onClick={() => setEditingPol(p)} className="text-[#38BDF8] hover:underline cursor-pointer">Edit / Preview</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {editingPol && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm overflow-y-auto">
          <form onSubmit={savePolicyEdit} className="glass-panel rounded-2xl w-full max-w-2xl p-6 space-y-4 my-8">
            <h2 className="text-base font-bold text-[#F8FAFC]">Edit Policy — {editingPol.id}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input value={editingPol.title} onChange={(e) => setEditingPol({ ...editingPol, title: e.target.value })} className="tp-input text-xs sm:col-span-2" required />
              <input value={editingPol.version} onChange={(e) => setEditingPol({ ...editingPol, version: e.target.value })} placeholder="Version" className="tp-input text-xs" required />
              <select value={editingPol.category} onChange={(e) => setEditingPol({ ...editingPol, category: e.target.value as PolicyCategory })} className="tp-input text-xs">
                {POLICY_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select value={editingPol.status} onChange={(e) => setEditingPol({ ...editingPol, status: e.target.value as LegalPolicyItem['status'] })} className="tp-input text-xs">
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="archived">Archived</option>
              </select>
              <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                <input type="checkbox" checked={editingPol.requireReacceptance} onChange={(e) => setEditingPol({ ...editingPol, requireReacceptance: e.target.checked })} className="accent-[#00D98B]" />
                Require Reacceptance
              </label>
            </div>
            <input value={editingPol.summary} onChange={(e) => setEditingPol({ ...editingPol, summary: e.target.value })} placeholder="Summary" className="tp-input text-xs" />
            <textarea rows={8} value={editingPol.content} onChange={(e) => setEditingPol({ ...editingPol, content: e.target.value })} className="tp-input text-xs" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingPol(null)} className="glass-btn px-4 py-2 text-xs text-[#CBD5E1] rounded-xl cursor-pointer">Cancel</button>
              <button type="submit" className="cta-emerald-glow px-5 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] rounded-xl cursor-pointer">Save Policy</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
