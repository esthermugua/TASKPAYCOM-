import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import {
  Archive,
  Download,
  ExternalLink,
  FolderPlus,
  Globe,
  GraduationCap,
  History,
  ImagePlus,
  Loader2,
  Monitor,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  ACADEMIC_PAYMENT_STATUS_LABELS,
  ACADEMIC_REQUEST_STATUS_LABELS,
  DEFAULT_PARTNER_LOGOS,
  deletePartnerLogo,
  formatAcademicPrice,
  isSafeHttpsUrl,
  loadAllAcademicCategories,
  loadAllAcademicRequests,
  loadAllAcademicServices,
  loadAllPartnerPlatforms,
  resolvePartnerLogoSrc,
  sanitizeSlugId,
  saveAcademicCategoryWithAudit,
  saveAcademicServiceWithAudit,
  savePartnerPlatformWithAudit,
  syncDefaultAcademicCategoriesWithAudit,
  syncDefaultPartnerPlatformsWithAudit,
  updateAcademicRequestByAdminWithAudit,
  uploadPartnerLogo,
  validatePartnerLogoFile,
} from '../../lib/academicMarketplace';
import type {
  AcademicCategory,
  AcademicPaymentStatus,
  AcademicRequestStatus,
  AcademicService,
  AcademicServiceRequest,
  AcademicServiceStatus,
  AuditLogItem,
  PartnerPlatform,
  SectionCurrency,
  UserProfile,
} from '../../types';
import { AcademicCategoryIcon } from '../academic/AcademicCategoryIcon';
import { PartnerPlatformCard } from '../public/PartnerPlatformsSection';

interface AcademicMarketplaceAdminProps {
  onToast: (type: 'success' | 'error', text: string) => void;
}

type AdminSection = 'categories' | 'services' | 'requests' | 'partners' | 'audit';

const ICON_OPTIONS = [
  { key: 'compass', label: 'Compass (Research)' },
  { key: 'pen', label: 'Pen (Editing)' },
  { key: 'book', label: 'Book (Guidance)' },
  { key: 'graduation', label: 'Graduation Cap (Thesis)' },
  { key: 'chart', label: 'Bar Chart (Data)' },
  { key: 'file', label: 'Document (Formatting)' },
  { key: 'users', label: 'Users (Tutoring)' },
  { key: 'layers', label: 'Layers (Resources)' },
];

const CURRENCIES: SectionCurrency[] = ['KES', 'USD', 'NGN', 'GHS', 'ZAR'];

const REQUEST_STATUS_LIST = Object.keys(ACADEMIC_REQUEST_STATUS_LABELS) as AcademicRequestStatus[];

export function AcademicMarketplaceAdmin({ onToast }: AcademicMarketplaceAdminProps) {
  const { firebaseUser, isSuperAdmin } = useAuth();
  const actor = useMemo(
    () => ({
      uid: firebaseUser?.uid || '',
      email: firebaseUser?.email || 'admin@taskpay.com',
      roleLabel: isSuperAdmin ? 'Super Admin' : 'Admin',
    }),
    [firebaseUser, isSuperAdmin],
  );

  const [tab, setTab] = useState<AdminSection>('requests');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [categories, setCategories] = useState<AcademicCategory[]>([]);
  const [services, setServices] = useState<AcademicService[]>([]);
  const [requests, setRequests] = useState<AcademicServiceRequest[]>([]);
  const [partners, setPartners] = useState<PartnerPlatform[]>([]);
  const [staffMembers, setStaffMembers] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  // Filters
  const [reqSearch, setReqSearch] = useState('');
  const [reqStatusFilter, setReqStatusFilter] = useState<string>('all');
  const [reqServiceFilter, setReqServiceFilter] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState('');

  // Modals
  const [editingCategory, setEditingCategory] = useState<Partial<AcademicCategory> | null>(null);
  const [catIsNew, setCatIsNew] = useState(false);

  const [editingService, setEditingService] = useState<Partial<AcademicService> | null>(null);
  const [svcIsNew, setSvcIsNew] = useState(false);
  const [svcReason, setSvcReason] = useState('');

  const [activeRequest, setActiveRequest] = useState<AcademicServiceRequest | null>(null);
  const [reqNextStatus, setReqNextStatus] = useState<AcademicRequestStatus>('under_review');
  const [reqNextPayStatus, setReqNextPayStatus] = useState<AcademicPaymentStatus>('not_required');
  const [reqAssignUid, setReqAssignUid] = useState('');
  const [reqAssignTeam, setReqAssignTeam] = useState('');
  const [reqClientMsg, setReqClientMsg] = useState('');
  const [reqAdminNote, setReqAdminNote] = useState('');

  const [editingPartner, setEditingPartner] = useState<Partial<PartnerPlatform> | null>(null);
  const [partnerIsNew, setPartnerIsNew] = useState(false);
  const [partnerLogoUploading, setPartnerLogoUploading] = useState(false);
  const [partnerPreviewViewport, setPartnerPreviewViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [pendingDeletePaths, setPendingDeletePaths] = useState<string[]>([]);
  const partnerLogoInputRef = useRef<HTMLInputElement | null>(null);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cats, svcs, reqs, prts, staffSnap, logSnap] = await Promise.all([
        loadAllAcademicCategories().catch(() => []),
        loadAllAcademicServices().catch(() => []),
        loadAllAcademicRequests().catch(() => []),
        loadAllPartnerPlatforms().catch(() => []),
        getDocs(
          query(
            collection(db, 'users'),
            where('role', 'in', ['staff', 'admin', 'super_admin']),
            limit(60),
          ),
        ).catch(() => null),
        getDocs(
          query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(200)),
        ).catch(() => null),
      ]);

      setCategories(cats);
      setServices(svcs);
      setRequests(reqs);
      setPartners(prts);
      setStaffMembers(
        staffSnap
          ? staffSnap.docs.map((d) => ({ ...(d.data() as UserProfile), uid: d.id }))
          : [],
      );
      setAuditLogs(
        logSnap
          ? logSnap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogItem, 'id'>) }))
              .filter((l) =>
                [
                  'academicCategories',
                  'academicServices',
                  'academicRequests',
                  'partnerPlatforms',
                ].includes(l.targetType),
              )
          : [],
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const filteredRequests = useMemo(() => {
    const q = reqSearch.trim().toLowerCase();
    return requests.filter((r) => {
      if (reqStatusFilter !== 'all' && r.status !== reqStatusFilter) return false;
      if (reqServiceFilter !== 'all' && r.serviceId !== reqServiceFilter) return false;
      if (q) {
        const hay = `${r.reference} ${r.clientName} ${r.clientEmail} ${r.serviceName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [requests, reqSearch, reqStatusFilter, reqServiceFilter]);

  const filteredAudit = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter((l) =>
      `${l.action} ${l.targetType} ${l.actorEmail} ${l.summary} ${l.reason || ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [auditLogs, auditSearch]);

  const exportAuditCsv = () => {
    const header = ['Timestamp', 'Actor', 'Action', 'Target Type', 'Target ID', 'Summary', 'Reason'];
    const rows = filteredAudit.map((l) => [
      l.createdAt?.toDate ? l.createdAt.toDate().toISOString() : '',
      l.actorEmail,
      l.action,
      l.targetType,
      l.targetId,
      l.summary,
      l.reason || '',
    ]);
    const csv = [header, ...rows]
      .map((cols) => cols.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `taskpay-academic-audit-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCategory?.name?.trim()) {
      onToast('error', 'Category name is required.');
      return;
    }
    const id = catIsNew
      ? sanitizeSlugId(editingCategory.id || editingCategory.name)
      : editingCategory.id!;
    if (!id) {
      onToast('error', 'Valid category ID is required.');
      return;
    }
    setSaving(true);
    try {
      await saveAcademicCategoryWithAudit({
        actor,
        isNew: catIsNew,
        category: {
          id,
          name: editingCategory.name.trim(),
          description: (editingCategory.description || '').trim(),
          highlights: (editingCategory.highlights || []).filter(Boolean),
          iconKey: editingCategory.iconKey || 'book',
          iconUrl: (editingCategory.iconUrl || '').trim(),
          active: editingCategory.active !== false,
          displayOrder: Number(editingCategory.displayOrder) || 1,
          updatedBy: actor.email,
        },
      });
      onToast('success', `Category "${editingCategory.name}" saved.`);
      setEditingCategory(null);
      await refreshAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save category.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingService?.name?.trim() || !editingService.categoryId) {
      onToast('error', 'Service name and category are required.');
      return;
    }
    const cat = categories.find((c) => c.id === editingService.categoryId);
    const id = svcIsNew
      ? sanitizeSlugId(editingService.id || `${editingService.name}_${Date.now().toString(36)}`)
      : editingService.id!;
    setSaving(true);
    try {
      await saveAcademicServiceWithAudit({
        actor,
        isNew: svcIsNew,
        reason: svcReason,
        service: {
          id,
          categoryId: editingService.categoryId,
          categoryName: cat?.name || editingService.categoryName || editingService.categoryId,
          name: editingService.name.trim(),
          shortDescription: (editingService.shortDescription || '').trim(),
          description: (editingService.description || '').trim(),
          options: editingService.options || [],
          isPaid: Boolean(editingService.isPaid),
          price: editingService.isPaid ? Math.max(0, Number(editingService.price) || 0) : 0,
          currency: (editingService.currency || 'KES') as SectionCurrency,
          requirements: (editingService.requirements || '').trim(),
          deliveryTimeframe: (editingService.deliveryTimeframe || '').trim(),
          terms: (editingService.terms || '').trim(),
          status: (editingService.status || 'draft') as AcademicServiceStatus,
          updatedBy: actor.email,
        },
      });
      onToast('success', `Service "${editingService.name}" saved.`);
      setEditingService(null);
      setSvcReason('');
      await refreshAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save service.');
    } finally {
      setSaving(false);
    }
  };

  const openRequestModal = (req: AcademicServiceRequest) => {
    setActiveRequest(req);
    setReqNextStatus(req.status);
    setReqNextPayStatus(req.paymentStatus);
    setReqAssignUid(req.assignedToUid || '');
    setReqAssignTeam(req.assignedTeam || '');
    setReqClientMsg('');
    setReqAdminNote(req.adminNote || '');
  };

  const handleUpdateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRequest) return;
    const assigned = staffMembers.find((s) => s.uid === reqAssignUid);
    setSaving(true);
    try {
      await updateAcademicRequestByAdminWithAudit({
        actor,
        request: activeRequest,
        nextStatus: reqNextStatus,
        paymentStatus: reqNextPayStatus,
        paymentVerified: reqNextPayStatus === 'verified',
        assignedToUid: reqAssignUid,
        assignedToName: assigned?.displayName || activeRequest.assignedToName || '',
        assignedTeam: reqAssignTeam.trim(),
        clientMessage: reqClientMsg,
        adminNote: reqAdminNote.trim(),
      });
      onToast('success', `Updated request ${activeRequest.reference}.`);
      setActiveRequest(null);
      await refreshAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to update request.');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadPartnerLogo = async (file: File | undefined) => {
    if (!file || !editingPartner) return;
    const validationErr = validatePartnerLogoFile(file);
    if (validationErr) {
      onToast('error', validationErr);
      return;
    }
    const platformId = partnerIsNew
      ? sanitizeSlugId(editingPartner.id || editingPartner.name || 'partner')
      : editingPartner.id || 'partner';
    const previousStoragePath = editingPartner.logoStoragePath || '';

    setPartnerLogoUploading(true);
    try {
      const { url, storagePath } = await uploadPartnerLogo({ platformId, file });
      if (previousStoragePath && previousStoragePath !== storagePath) {
        setPendingDeletePaths((prev) => [...prev, previousStoragePath]);
      }
      setEditingPartner((prev) =>
        prev
          ? {
              ...prev,
              logoUrl: url,
              logoStoragePath: storagePath,
              logoRemoved: false,
            }
          : prev,
      );
      onToast('success', 'Official logo uploaded. Click Save & Publish to apply.');
    } catch (err) {
      onToast(
        'error',
        err instanceof Error ? err.message : 'Unable to upload logo to Firebase Storage.',
      );
    } finally {
      setPartnerLogoUploading(false);
      if (partnerLogoInputRef.current) {
        partnerLogoInputRef.current.value = '';
      }
    }
  };

  const handleRemovePartnerLogo = () => {
    if (!editingPartner) return;
    const prevPath = editingPartner.logoStoragePath || '';
    if (prevPath) {
      setPendingDeletePaths((prev) => [...prev, prevPath]);
    }
    setEditingPartner({
      ...editingPartner,
      logoUrl: '',
      logoStoragePath: '',
      logoRemoved: true,
    });
  };

  const handleRestoreDefaultLogo = () => {
    if (!editingPartner?.id) return;
    const defaultLogo = DEFAULT_PARTNER_LOGOS[editingPartner.id];
    if (!defaultLogo) return;
    const prevPath = editingPartner.logoStoragePath || '';
    if (prevPath) {
      setPendingDeletePaths((prev) => [...prev, prevPath]);
    }
    setEditingPartner({
      ...editingPartner,
      logoUrl: defaultLogo,
      logoStoragePath: '',
      logoRemoved: false,
    });
  };

  const handleClosePartnerModal = () => {
    // Discard any newly uploaded object if admin closed without saving
    const currentNewPath = editingPartner?.logoStoragePath || '';
    const original = partners.find((p) => p.id === editingPartner?.id);
    if (currentNewPath && currentNewPath !== (original?.logoStoragePath || '')) {
      void deletePartnerLogo(currentNewPath);
    }
    setPendingDeletePaths([]);
    setEditingPartner(null);
  };

  const handleSavePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPartner?.name?.trim() || !editingPartner?.url?.trim()) {
      onToast('error', 'Platform name and https:// URL are required.');
      return;
    }
    const id = partnerIsNew
      ? sanitizeSlugId(editingPartner.id || editingPartner.name)
      : editingPartner.id!;
    if (!id) {
      onToast('error', 'Please enter a valid platform name.');
      return;
    }
    setSaving(true);
    try {
      await savePartnerPlatformWithAudit({
        actor,
        isNew: partnerIsNew,
        platform: {
          id,
          name: editingPartner.name.trim(),
          description: (editingPartner.description || '').trim(),
          url: editingPartner.url.trim(),
          logoUrl: (editingPartner.logoUrl || '').trim(),
          logoStoragePath: (editingPartner.logoStoragePath || '').trim(),
          logoRemoved: Boolean(editingPartner.logoRemoved),
          buttonLabel: (editingPartner.buttonLabel || `Visit ${editingPartner.name}`).trim(),
          categoryLabel: (editingPartner.categoryLabel || 'External Platform').trim(),
          published: editingPartner.published !== false,
          active: editingPartner.active !== false,
          comingSoon: Boolean(editingPartner.comingSoon),
          displayOrder: Number(editingPartner.displayOrder) || 1,
          updatedBy: actor.email,
        },
      });
      // Delete superseded/removed storage files only after Firestore write succeeds
      const toDelete = pendingDeletePaths.filter((p) => p !== editingPartner.logoStoragePath);
      await Promise.all(toDelete.map((path) => deletePartnerLogo(path)));
      setPendingDeletePaths([]);
      onToast('success', `External platform "${editingPartner.name}" saved.`);
      setEditingPartner(null);
      await refreshAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to save platform.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#00D98B]">
            Super Administrator Controls
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#F8FAFC] mt-1">
            Academic Marketplace Management
          </h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Manage categories, published academic services, client requests, independent external platforms, and audit logs.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refreshAll()}
          className="glass-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-[#F8FAFC] cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh All
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Categories', value: categories.length, tone: 'text-[#00D98B]' },
          {
            label: 'Published Services',
            value: services.filter((s) => s.status === 'published').length,
            tone: 'text-[#38BDF8]',
          },
          { label: 'Client Requests', value: requests.length, tone: 'text-[#F8FAFC]' },
          {
            label: 'Published Partners',
            value: partners.filter((p) => p.published && p.active).length,
            tone: 'text-[#C4B5FD]',
          },
        ].map((k) => (
          <div key={k.label} className="glass-card rounded-2xl p-4 border border-white/[0.08]">
            <p className="text-[11px] uppercase tracking-wider text-[#64748B]">{k.label}</p>
            <p className={`text-2xl font-bold mt-1 tabular-nums ${k.tone}`}>{k.value}</p>
          </div>
        ))}
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.08] pb-3">
        {(
          [
            { id: 'requests', label: 'Request Management', icon: GraduationCap },
            { id: 'services', label: 'Service Management', icon: Plus },
            { id: 'categories', label: 'Category Management', icon: FolderPlus },
            { id: 'partners', label: 'Partner Platforms', icon: Globe },
            { id: 'audit', label: 'Audit & Reporting', icon: History },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                active
                  ? 'bg-[#00D98B]/15 text-[#00D98B] border border-[#00D98B]/30'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.04] border border-transparent'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="glass-card rounded-2xl p-10 flex items-center justify-center gap-3 text-sm text-[#94A3B8]">
          <Loader2 className="w-4 h-4 animate-spin text-[#00D98B]" />
          Loading Academic Marketplace data...
        </div>
      ) : (
        <>
          {/* TAB: REQUEST MANAGEMENT */}
          {tab === 'requests' && (
            <div className="space-y-4">
              <div className="flex flex-col md:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={reqSearch}
                    onChange={(e) => setReqSearch(e.target.value)}
                    placeholder="Search by reference, client name, email, or service..."
                    className="w-full rounded-xl bg-[#080F1B]/90 border border-white/[0.1] pl-9 pr-3 py-2 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#00D98B]"
                  />
                </div>
                <select
                  value={reqStatusFilter}
                  onChange={(e) => setReqStatusFilter(e.target.value)}
                  className="rounded-xl bg-[#080F1B]/90 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC]"
                >
                  <option value="all">All Statuses</option>
                  {REQUEST_STATUS_LIST.map((s) => (
                    <option key={s} value={s}>
                      {ACADEMIC_REQUEST_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
                <select
                  value={reqServiceFilter}
                  onChange={(e) => setReqServiceFilter(e.target.value)}
                  className="rounded-xl bg-[#080F1B]/90 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC]"
                >
                  <option value="all">All Services</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              {filteredRequests.length === 0 ? (
                <div className="glass-panel rounded-2xl p-10 text-center text-sm text-[#94A3B8]">
                  No academic service requests match your filters yet.
                </div>
              ) : (
                <div className="glass-card rounded-2xl border border-white/[0.08] overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-[#64748B] uppercase tracking-wider text-[10px]">
                        <th className="py-3 px-4">Reference</th>
                        <th className="py-3 px-4">Client</th>
                        <th className="py-3 px-4">Service</th>
                        <th className="py-3 px-4">Payment</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Assigned</th>
                        <th className="py-3 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {filteredRequests.map((r) => (
                        <tr key={r.id} className="hover:bg-white/[0.02] text-[#CBD5E1]">
                          <td className="py-3 px-4 font-mono text-[11px]">{r.reference}</td>
                          <td className="py-3 px-4">
                            <p className="font-medium text-[#F8FAFC]">{r.clientName}</p>
                            <p className="text-[11px] text-[#64748B]">{r.clientEmail}</p>
                          </td>
                          <td className="py-3 px-4">{r.serviceName}</td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <p>{ACADEMIC_PAYMENT_STATUS_LABELS[r.paymentStatus]}</p>
                            <p className="text-[11px] text-[#64748B]">
                              {formatAcademicPrice(r.amount, r.currency, r.isPaid)}
                            </p>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {ACADEMIC_REQUEST_STATUS_LABELS[r.status]}
                          </td>
                          <td className="py-3 px-4">
                            {r.assignedToName || r.assignedTeam || 'Unassigned'}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => openRequestModal(r)}
                              className="glass-btn rounded-lg px-3 py-1.5 text-xs font-semibold text-[#00D98B] cursor-pointer"
                            >
                              Manage
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB: SERVICE MANAGEMENT */}
          {tab === 'services' && (
            <div className="space-y-4">
              <div className="flex flex-wrap justify-between items-center gap-3">
                <p className="text-xs text-[#94A3B8]">
                  Only services marked <strong className="text-[#00D98B]">published</strong> appear on the public marketplace.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSvcIsNew(true);
                    setSvcReason('');
                    setEditingService({
                      categoryId: categories[0]?.id || 'research_support',
                      name: '',
                      shortDescription: '',
                      description: '',
                      options: [],
                      isPaid: false,
                      price: 0,
                      currency: 'KES',
                      requirements: '',
                      deliveryTimeframe: '',
                      terms: '',
                      status: 'draft',
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Service
                </button>
              </div>

              {services.length === 0 ? (
                <div className="glass-panel rounded-2xl p-10 text-center text-sm text-[#94A3B8]">
                  No academic services created yet. Click <strong>Add Service</strong> to publish your first real listing.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {services.map((s) => (
                    <div
                      key={s.id}
                      className="glass-card rounded-2xl p-5 border border-white/[0.08] flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-[#38BDF8] font-semibold uppercase tracking-wider">
                            {s.categoryName}
                          </span>
                          <span className="text-[11px] capitalize text-[#CBD5E1] bg-white/[0.05] rounded-lg px-2 py-0.5">
                            {s.status}
                          </span>
                        </div>
                        <h3 className="text-base font-semibold text-[#F8FAFC]">{s.name}</h3>
                        <p className="text-xs text-[#94A3B8] line-clamp-2">
                          {s.shortDescription || s.description}
                        </p>
                      </div>
                      <div className="flex items-center justify-between pt-3 border-t border-white/[0.06]">
                        <span className="text-sm font-bold text-[#00D98B]">
                          {formatAcademicPrice(s.price, s.currency, s.isPaid)}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSvcIsNew(false);
                              setSvcReason('');
                              setEditingService(s);
                            }}
                            className="glass-btn inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs text-[#F8FAFC] cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                          {s.status !== 'archived' && (
                            <button
                              type="button"
                              onClick={() =>
                                void saveAcademicServiceWithAudit({
                                  actor,
                                  isNew: false,
                                  reason: 'Archived service',
                                  service: { ...s, status: 'archived' },
                                }).then(() => {
                                  onToast('success', 'Service archived.');
                                  return refreshAll();
                                })
                              }
                              className="glass-btn inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-[#94A3B8] hover:text-amber-300 cursor-pointer"
                            >
                              <Archive className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB: CATEGORY MANAGEMENT */}
          {tab === 'categories' && (
            <div className="space-y-4">
              <div className="flex flex-wrap justify-between items-center gap-3">
                <p className="text-xs text-[#94A3B8]">
                  Manage the Academic Marketplace categories shown on the homepage and marketplace page.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void syncDefaultAcademicCategoriesWithAudit({
                        actor,
                        existingIds: new Set(categories.map((c) => c.id)),
                      }).then((count) => {
                        onToast(
                          'success',
                          count > 0
                            ? `Synced ${count} default categories.`
                            : 'All 8 default categories already exist.',
                        );
                        return refreshAll();
                      })
                    }
                    className="glass-btn rounded-xl px-3.5 py-2 text-xs font-medium text-[#CBD5E1] cursor-pointer"
                  >
                    Sync 8 Defaults
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCatIsNew(true);
                      setEditingCategory({
                        name: '',
                        description: '',
                        highlights: [],
                        iconKey: 'book',
                        iconUrl: '',
                        active: true,
                        displayOrder: categories.length + 1,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Category
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {categories.map((c) => (
                  <div
                    key={c.id}
                    className="glass-card rounded-2xl p-5 border border-white/[0.08] flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="w-9 h-9 rounded-xl bg-[#00D98B]/12 border border-[#00D98B]/25 text-[#00D98B] flex items-center justify-center">
                          <AcademicCategoryIcon
                            iconKey={c.iconKey}
                            iconUrl={c.iconUrl}
                            alt={c.name}
                            className="w-4 h-4"
                          />
                        </div>
                        <span className="text-[10px] text-[#94A3B8]">
                          #{c.displayOrder} · {c.active ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-[#F8FAFC]">{c.name}</h3>
                      <p className="text-xs text-[#94A3B8] line-clamp-2">{c.description}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCatIsNew(false);
                        setEditingCategory(c);
                      }}
                      className="glass-btn w-full rounded-lg py-1.5 text-xs font-medium text-[#F8FAFC] cursor-pointer"
                    >
                      Edit Category
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB: PARTNER PLATFORMS */}
          {tab === 'partners' && (
            <div className="space-y-4">
              <div className="flex flex-wrap justify-between items-center gap-3">
                <p className="text-xs text-[#94A3B8]">
                  Manage independent external platforms displayed on the TASKPAY.COM homepage.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void syncDefaultPartnerPlatformsWithAudit({
                        actor,
                        existingIds: new Set(partners.map((p) => p.id)),
                      }).then((count) => {
                        onToast(
                          'success',
                          count > 0
                            ? `Synced ${count} default external platforms.`
                            : 'All 5 default external platforms already exist.',
                        );
                        return refreshAll();
                      })
                    }
                    className="glass-btn rounded-xl px-3.5 py-2 text-xs font-medium text-[#CBD5E1] cursor-pointer"
                  >
                    Sync 5 Defaults
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPartnerIsNew(true);
                      setPendingDeletePaths([]);
                      setPartnerPreviewViewport('desktop');
                      setEditingPartner({
                        name: '',
                        description: '',
                        url: 'https://',
                        logoUrl: '',
                        logoStoragePath: '',
                        logoRemoved: false,
                        buttonLabel: '',
                        categoryLabel: 'External Platform',
                        published: true,
                        active: true,
                        comingSoon: false,
                        displayOrder: partners.length + 1,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Platform
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {partners.map((p) => {
                  const logoSrc = resolvePartnerLogoSrc(p);
                  return (
                    <div
                      key={p.id}
                      className="glass-card rounded-2xl p-5 border border-white/[0.08] flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 text-[10px] text-[#94A3B8]">
                          <span>
                            #{p.displayOrder} · {p.published && p.active ? 'Published' : 'Hidden'}
                            {p.comingSoon ? ' · Coming Soon' : ''}
                          </span>
                          <span>{logoSrc ? 'Logo Active' : 'Text Fallback'}</span>
                        </div>
                        <div
                          className={`h-14 w-full rounded-xl px-4 flex items-center justify-center overflow-hidden border ${
                            logoSrc
                              ? 'bg-white/[0.96] border-white/[0.18]'
                              : 'bg-white/[0.04] border-white/[0.1]'
                          }`}
                        >
                          {logoSrc ? (
                            <img
                              src={logoSrc}
                              alt={`${p.name} official logo`}
                              className="max-h-8 max-w-full w-auto h-auto object-contain"
                              loading="lazy"
                            />
                          ) : (
                            <span className="text-xs font-bold tracking-[0.14em] text-[#F8FAFC] uppercase">
                              {p.name}
                            </span>
                          )}
                        </div>
                        <div>
                          <h3 className="text-base font-bold text-[#F8FAFC]">{p.name}</h3>
                          <p className="text-xs text-[#94A3B8] mt-1">{p.description}</p>
                        </div>
                        {isSafeHttpsUrl(p.url) && (
                          <a
                            href={p.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-[#38BDF8] hover:underline"
                          >
                            {p.url} <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPartnerIsNew(false);
                          setPendingDeletePaths([]);
                          setPartnerPreviewViewport('desktop');
                          setEditingPartner(p);
                        }}
                        className="glass-btn w-full rounded-lg py-1.5 text-xs font-medium text-[#F8FAFC] cursor-pointer"
                      >
                        Edit Platform &amp; Logo
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB: AUDIT & REPORTING */}
          {tab === 'audit' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row justify-between gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="Search audit records..."
                    className="w-full rounded-xl bg-[#080F1B]/90 border border-white/[0.1] pl-9 pr-3 py-2 text-xs text-[#F8FAFC]"
                  />
                </div>
                <button
                  type="button"
                  onClick={exportAuditCsv}
                  className="glass-btn inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-[#F8FAFC] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
              </div>

              {filteredAudit.length === 0 ? (
                <div className="glass-panel rounded-2xl p-10 text-center text-sm text-[#94A3B8]">
                  No Academic Marketplace audit events recorded yet.
                </div>
              ) : (
                <div className="glass-card rounded-2xl border border-white/[0.08] overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-[#64748B] uppercase tracking-wider text-[10px]">
                        <th className="py-3 px-4">Time</th>
                        <th className="py-3 px-4">Actor</th>
                        <th className="py-3 px-4">Action</th>
                        <th className="py-3 px-4">Summary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {filteredAudit.map((l) => (
                        <tr key={l.id} className="text-[#CBD5E1]">
                          <td className="py-2.5 px-4 whitespace-nowrap text-[11px] text-[#94A3B8]">
                            {l.createdAt?.toDate ? l.createdAt.toDate().toLocaleString() : '—'}
                          </td>
                          <td className="py-2.5 px-4">{l.actorEmail}</td>
                          <td className="py-2.5 px-4 font-mono text-[11px] text-[#00D98B]">
                            {l.action}
                          </td>
                          <td className="py-2.5 px-4">{l.summary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* MODAL: Category Editor */}
      {editingCategory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm">
          <form
            onSubmit={handleSaveCategory}
            className="glass-card w-full max-w-lg rounded-2xl border border-white/[0.1] p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#F8FAFC]">
                {catIsNew ? 'Create Category' : 'Edit Category'}
              </h3>
              <button type="button" onClick={() => setEditingCategory(null)} className="text-[#94A3B8] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              required
              type="text"
              placeholder="Category Name"
              value={editingCategory.name || ''}
              onChange={(e) => setEditingCategory({ ...editingCategory, name: e.target.value })}
              className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3.5 py-2 text-sm text-[#F8FAFC]"
            />
            <textarea
              rows={2}
              placeholder="Short Description"
              value={editingCategory.description || ''}
              onChange={(e) => setEditingCategory({ ...editingCategory, description: e.target.value })}
              className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] p-3 text-sm text-[#F8FAFC]"
            />
            <div className="grid grid-cols-2 gap-3">
              <select
                value={editingCategory.iconKey || 'book'}
                onChange={(e) => setEditingCategory({ ...editingCategory, iconKey: e.target.value })}
                className="rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC]"
              >
                {ICON_OPTIONS.map((i) => (
                  <option key={i.key} value={i.key}>
                    {i.label}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                placeholder="Display Order"
                value={editingCategory.displayOrder ?? 1}
                onChange={(e) =>
                  setEditingCategory({ ...editingCategory, displayOrder: Number(e.target.value) })
                }
                className="rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC]"
              />
            </div>
            <input
              type="url"
              placeholder="Optional custom HTTPS icon URL"
              value={editingCategory.iconUrl || ''}
              onChange={(e) => setEditingCategory({ ...editingCategory, iconUrl: e.target.value })}
              className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3.5 py-2 text-xs text-[#F8FAFC]"
            />
            <label className="flex items-center gap-2 text-xs text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={editingCategory.active !== false}
                onChange={(e) => setEditingCategory({ ...editingCategory, active: e.target.checked })}
              />
              Active (visible publicly)
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingCategory(null)} className="glass-btn rounded-xl px-4 py-2 text-xs cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="rounded-xl px-5 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] cursor-pointer">
                {saving ? 'Saving...' : 'Save Category'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Service Editor */}
      {editingService && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm">
          <form
            onSubmit={handleSaveService}
            className="glass-card w-full max-w-2xl rounded-2xl border border-white/[0.1] p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#F8FAFC]">
                {svcIsNew ? 'Create Academic Service' : 'Edit Academic Service'}
              </h3>
              <button type="button" onClick={() => setEditingService(null)} className="text-[#94A3B8] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                required
                type="text"
                placeholder="Service Name"
                value={editingService.name || ''}
                onChange={(e) => setEditingService({ ...editingService, name: e.target.value })}
                className="rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3.5 py-2 text-sm text-[#F8FAFC]"
              />
              <select
                value={editingService.categoryId || ''}
                onChange={(e) => setEditingService({ ...editingService, categoryId: e.target.value })}
                className="rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3 py-2 text-sm text-[#F8FAFC]"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              placeholder="Short Description (card preview)"
              value={editingService.shortDescription || ''}
              onChange={(e) =>
                setEditingService({ ...editingService, shortDescription: e.target.value })
              }
              className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3.5 py-2 text-sm text-[#F8FAFC]"
            />
            <textarea
              required
              rows={3}
              placeholder="Full Service Description"
              value={editingService.description || ''}
              onChange={(e) => setEditingService({ ...editingService, description: e.target.value })}
              className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] p-3 text-sm text-[#F8FAFC]"
            />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
              <label className="flex items-center gap-2 text-xs text-[#CBD5E1]">
                <input
                  type="checkbox"
                  checked={Boolean(editingService.isPaid)}
                  onChange={(e) => setEditingService({ ...editingService, isPaid: e.target.checked })}
                />
                Paid Service
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                disabled={!editingService.isPaid}
                placeholder="Price"
                value={editingService.price ?? 0}
                onChange={(e) =>
                  setEditingService({ ...editingService, price: Number(e.target.value) })
                }
                className="rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC] disabled:opacity-40"
              />
              <select
                value={editingService.currency || 'KES'}
                onChange={(e) =>
                  setEditingService({
                    ...editingService,
                    currency: e.target.value as SectionCurrency,
                  })
                }
                className="rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC]"
              >
                {CURRENCIES.map((cur) => (
                  <option key={cur} value={cur}>
                    {cur}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="Delivery Timeframe (e.g. 2–4 business days)"
                value={editingService.deliveryTimeframe || ''}
                onChange={(e) =>
                  setEditingService({ ...editingService, deliveryTimeframe: e.target.value })
                }
                className="rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3.5 py-2 text-xs text-[#F8FAFC]"
              />
              <select
                value={editingService.status || 'draft'}
                onChange={(e) =>
                  setEditingService({
                    ...editingService,
                    status: e.target.value as AcademicServiceStatus,
                  })
                }
                className="rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC]"
              >
                <option value="draft">Draft</option>
                <option value="published">Published (Public)</option>
                <option value="unpublished">Unpublished</option>
                <option value="archived">Archived</option>
              </select>
            </div>
            <textarea
              rows={2}
              placeholder="Client Requirements"
              value={editingService.requirements || ''}
              onChange={(e) =>
                setEditingService({ ...editingService, requirements: e.target.value })
              }
              className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] p-3 text-xs text-[#F8FAFC]"
            />
            <textarea
              rows={2}
              placeholder="Relevant Terms"
              value={editingService.terms || ''}
              onChange={(e) => setEditingService({ ...editingService, terms: e.target.value })}
              className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] p-3 text-xs text-[#F8FAFC]"
            />
            <input
              type="text"
              placeholder="Audit note (optional)"
              value={svcReason}
              onChange={(e) => setSvcReason(e.target.value)}
              className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3.5 py-2 text-xs text-[#F8FAFC]"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingService(null)} className="glass-btn rounded-xl px-4 py-2 text-xs cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="rounded-xl px-5 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] cursor-pointer">
                {saving ? 'Saving...' : 'Save Service'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Request Management */}
      {activeRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/80 backdrop-blur-sm">
          <form
            onSubmit={handleUpdateRequest}
            className="glass-card w-full max-w-2xl rounded-2xl border border-white/[0.1] p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="font-mono text-xs text-[#00D98B]">{activeRequest.reference}</p>
                <h3 className="text-lg font-semibold text-[#F8FAFC]">
                  {activeRequest.serviceName}
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  {activeRequest.clientName} · {activeRequest.clientEmail}
                </p>
              </div>
              <button type="button" onClick={() => setActiveRequest(null)} className="text-[#94A3B8] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-[#050A12]/60 border border-white/[0.06] p-3.5 text-xs text-[#CBD5E1] space-y-1.5">
              <p className="font-semibold text-[#F8FAFC]">Instructions</p>
              <p className="whitespace-pre-line">{activeRequest.instructions}</p>
              {activeRequest.subjectDiscipline && (
                <p className="text-[#94A3B8]">Subject: {activeRequest.subjectDiscipline}</p>
              )}
              {activeRequest.attachments?.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2">
                  {activeRequest.attachments
                    .filter((a) => isSafeHttpsUrl(a.url))
                    .map((a) => (
                      <a
                        key={a.url}
                        href={a.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 py-1 text-[11px] text-[#38BDF8]"
                      >
                        <Paperclip className="w-3 h-3" /> {a.name}
                      </a>
                    ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#94A3B8] mb-1">Processing Status</label>
                <select
                  value={reqNextStatus}
                  onChange={(e) => setReqNextStatus(e.target.value as AcademicRequestStatus)}
                  className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC]"
                >
                  {REQUEST_STATUS_LIST.map((s) => (
                    <option key={s} value={s}>
                      {ACADEMIC_REQUEST_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#94A3B8] mb-1">Payment Status</label>
                <select
                  value={reqNextPayStatus}
                  onChange={(e) => setReqNextPayStatus(e.target.value as AcademicPaymentStatus)}
                  className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC]"
                >
                  {(Object.keys(ACADEMIC_PAYMENT_STATUS_LABELS) as AcademicPaymentStatus[]).map(
                    (ps) => (
                      <option key={ps} value={ps}>
                        {ACADEMIC_PAYMENT_STATUS_LABELS[ps]}
                      </option>
                    ),
                  )}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#94A3B8] mb-1">Assign Personnel</label>
                <select
                  value={reqAssignUid}
                  onChange={(e) => setReqAssignUid(e.target.value)}
                  className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC]"
                >
                  <option value="">Unassigned</option>
                  {staffMembers.map((m) => (
                    <option key={m.uid} value={m.uid}>
                      {m.displayName || m.email} ({m.role})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#94A3B8] mb-1">Assigned Team Label</label>
                <input
                  type="text"
                  placeholder="e.g. Research Support Desk"
                  value={reqAssignTeam}
                  onChange={(e) => setReqAssignTeam(e.target.value)}
                  className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[#94A3B8] mb-1">
                Client-Visible Update Message
              </label>
              <textarea
                rows={2}
                placeholder="Share progress, request clarification, or confirm completion..."
                value={reqClientMsg}
                onChange={(e) => setReqClientMsg(e.target.value)}
                className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] p-3 text-xs text-[#F8FAFC]"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#94A3B8] mb-1">
                Internal Admin Note (not shown to client)
              </label>
              <textarea
                rows={2}
                value={reqAdminNote}
                onChange={(e) => setReqAdminNote(e.target.value)}
                className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] p-3 text-xs text-[#F8FAFC]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setActiveRequest(null)} className="glass-btn rounded-xl px-4 py-2 text-xs cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="rounded-xl px-5 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] cursor-pointer">
                {saving ? 'Updating...' : 'Save Update'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Partner Platform Editor with Official Logo Upload & Desktop/Mobile Preview */}
      {editingPartner && (() => {
        const effectiveLogoSrc = resolvePartnerLogoSrc({
          id: editingPartner.id || '',
          logoUrl: editingPartner.logoUrl || '',
          logoRemoved: editingPartner.logoRemoved,
        });
        const hasDefaultLogo = Boolean(
          editingPartner.id && DEFAULT_PARTNER_LOGOS[editingPartner.id],
        );

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050A12]/85 backdrop-blur-sm">
            <form
              onSubmit={handleSavePartner}
              className="glass-card w-full max-w-4xl rounded-2xl border border-white/[0.1] p-6 space-y-5 max-h-[92vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] pb-3">
                <div>
                  <h3 className="text-lg font-semibold text-[#F8FAFC]">
                    {partnerIsNew ? 'Add External Platform' : `Edit ${editingPartner.name || 'External Platform'}`}
                  </h3>
                  <p className="text-xs text-[#94A3B8] mt-0.5">
                    Upload an official SVG/PNG logo, preview desktop and mobile display, then save to publish.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleClosePartnerModal}
                  className="text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer p-1"
                  aria-label="Close modal"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Form Controls */}
                <div className="lg:col-span-7 space-y-4">
                  {/* Official Logo Upload Panel */}
                  <div className="rounded-xl bg-[#080F1B]/80 border border-white/[0.1] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#F8FAFC]">
                        Official Brand Logo
                      </span>
                      <span className="text-[10px] text-[#64748B]">
                        SVG, PNG, JPG, WebP · Max 2 MB
                      </span>
                    </div>

                    <div
                      className={`h-20 w-full rounded-xl px-5 flex items-center justify-center overflow-hidden border ${
                        effectiveLogoSrc
                          ? 'bg-white/[0.96] border-white/[0.2]'
                          : 'bg-white/[0.04] border-dashed border-white/[0.15]'
                      }`}
                    >
                      {effectiveLogoSrc ? (
                        <img
                          src={effectiveLogoSrc}
                          alt={`${editingPartner.name || 'Platform'} logo preview`}
                          className="max-h-12 max-w-full w-auto h-auto object-contain"
                        />
                      ) : (
                        <span className="text-xs font-semibold text-[#94A3B8]">
                          No logo set — clean typography will be displayed
                        </span>
                      )}
                    </div>

                    <input
                      ref={partnerLogoInputRef}
                      type="file"
                      accept=".svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => void handleUploadPartnerLogo(e.target.files?.[0])}
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={partnerLogoUploading}
                        onClick={() => partnerLogoInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold bg-[#38BDF8]/15 text-[#7DD3FC] border border-[#38BDF8]/30 hover:bg-[#38BDF8]/25 cursor-pointer disabled:opacity-50"
                      >
                        {partnerLogoUploading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ImagePlus className="w-3.5 h-3.5" />
                        )}
                        {partnerLogoUploading
                          ? 'Uploading...'
                          : effectiveLogoSrc
                            ? 'Replace Logo'
                            : 'Upload Logo'}
                      </button>

                      {effectiveLogoSrc && (
                        <button
                          type="button"
                          onClick={handleRemovePartnerLogo}
                          className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-rose-300 bg-rose-500/10 border border-rose-500/25 hover:bg-rose-500/20 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove Logo
                        </button>
                      )}

                      {hasDefaultLogo &&
                        editingPartner.logoUrl !== DEFAULT_PARTNER_LOGOS[editingPartner.id!] && (
                          <button
                            type="button"
                            onClick={handleRestoreDefaultLogo}
                            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-[#CBD5E1] bg-white/[0.05] border border-white/[0.1] hover:bg-white/[0.1] cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Restore Official Default
                          </button>
                        )}
                    </div>

                    <div>
                      <label className="block text-[10px] text-[#64748B] mb-1">
                        Logo Source URL (optional approved HTTPS URL or /logos/ path)
                      </label>
                      <input
                        type="text"
                        placeholder="https://... or /logos/platform.svg"
                        value={editingPartner.logoUrl || ''}
                        onChange={(e) =>
                          setEditingPartner({
                            ...editingPartner,
                            logoUrl: e.target.value,
                            logoRemoved: e.target.value.trim() === '' ? editingPartner.logoRemoved : false,
                          })
                        }
                        className="w-full rounded-lg bg-[#050A12]/80 border border-white/[0.1] px-3 py-1.5 text-xs text-[#F8FAFC]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-[#94A3B8] mb-1">Platform Name</label>
                      <input
                        required
                        type="text"
                        placeholder="Platform Name"
                        value={editingPartner.name || ''}
                        onChange={(e) =>
                          setEditingPartner({ ...editingPartner, name: e.target.value })
                        }
                        className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3.5 py-2 text-sm text-[#F8FAFC]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#94A3B8] mb-1">Category Label</label>
                      <input
                        type="text"
                        placeholder="e.g. Freelance Marketplace"
                        value={editingPartner.categoryLabel || ''}
                        onChange={(e) =>
                          setEditingPartner({ ...editingPartner, categoryLabel: e.target.value })
                        }
                        className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3.5 py-2 text-sm text-[#F8FAFC]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#94A3B8] mb-1">
                      Official Website URL (HTTPS)
                    </label>
                    <input
                      required
                      type="url"
                      placeholder="https://official-website.com/"
                      value={editingPartner.url || ''}
                      onChange={(e) =>
                        setEditingPartner({ ...editingPartner, url: e.target.value })
                      }
                      className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3.5 py-2 text-sm text-[#F8FAFC]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#94A3B8] mb-1">Short Description</label>
                    <textarea
                      rows={2}
                      placeholder="Short description shown on the public card"
                      value={editingPartner.description || ''}
                      onChange={(e) =>
                        setEditingPartner({ ...editingPartner, description: e.target.value })
                      }
                      className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] p-3 text-sm text-[#F8FAFC]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-[#94A3B8] mb-1">Button Label</label>
                      <input
                        type="text"
                        placeholder="Visit Platform"
                        value={editingPartner.buttonLabel || ''}
                        onChange={(e) =>
                          setEditingPartner({ ...editingPartner, buttonLabel: e.target.value })
                        }
                        className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#94A3B8] mb-1">Display Order</label>
                      <input
                        type="number"
                        min={1}
                        placeholder="Display Order"
                        value={editingPartner.displayOrder ?? 1}
                        onChange={(e) =>
                          setEditingPartner({
                            ...editingPartner,
                            displayOrder: Number(e.target.value),
                          })
                        }
                        className="w-full rounded-xl bg-[#050A12]/80 border border-white/[0.1] px-3 py-2 text-xs text-[#F8FAFC]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-5 text-xs text-[#CBD5E1] pt-1">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editingPartner.published !== false}
                        onChange={(e) =>
                          setEditingPartner({ ...editingPartner, published: e.target.checked })
                        }
                      />
                      Published
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editingPartner.active !== false}
                        onChange={(e) =>
                          setEditingPartner({ ...editingPartner, active: e.target.checked })
                        }
                      />
                      Active
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(editingPartner.comingSoon)}
                        onChange={(e) =>
                          setEditingPartner({ ...editingPartner, comingSoon: e.target.checked })
                        }
                      />
                      Coming Soon
                    </label>
                  </div>
                </div>

                {/* Live Desktop / Mobile Card Preview */}
                <div className="lg:col-span-5 rounded-xl bg-[#050A12]/90 border border-white/[0.08] p-4 flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#F8FAFC]">Live Card Preview</span>
                    <div className="inline-flex rounded-lg bg-white/[0.04] border border-white/[0.08] p-0.5">
                      <button
                        type="button"
                        onClick={() => setPartnerPreviewViewport('desktop')}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium cursor-pointer transition ${
                          partnerPreviewViewport === 'desktop'
                            ? 'bg-[#38BDF8]/20 text-[#7DD3FC]'
                            : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                        }`}
                      >
                        <Monitor className="w-3 h-3" /> Desktop
                      </button>
                      <button
                        type="button"
                        onClick={() => setPartnerPreviewViewport('mobile')}
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium cursor-pointer transition ${
                          partnerPreviewViewport === 'mobile'
                            ? 'bg-[#38BDF8]/20 text-[#7DD3FC]'
                            : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                        }`}
                      >
                        <Smartphone className="w-3 h-3" /> Mobile
                      </button>
                    </div>
                  </div>

                  <div className="flex-1 flex items-center justify-center rounded-xl bg-[#070D19] border border-white/[0.06] p-4">
                    <div
                      className={`w-full transition-all duration-200 ${
                        partnerPreviewViewport === 'mobile' ? 'max-w-[260px]' : 'max-w-[300px]'
                      }`}
                    >
                      <PartnerPlatformCard
                        previewMode
                        platform={{
                          id: editingPartner.id || '',
                          name: editingPartner.name || 'PLATFORM NAME',
                          description:
                            editingPartner.description ||
                            'Explore opportunities on this independent external platform.',
                          url: editingPartner.url || 'https://example.com',
                          logoUrl: editingPartner.logoUrl || '',
                          logoRemoved: editingPartner.logoRemoved,
                          buttonLabel:
                            editingPartner.buttonLabel ||
                            `Visit ${editingPartner.name || 'Platform'}`,
                          categoryLabel: editingPartner.categoryLabel || 'External Platform',
                          comingSoon: Boolean(editingPartner.comingSoon),
                        }}
                      />
                    </div>
                  </div>

                  <p className="text-[11px] text-[#64748B] leading-relaxed">
                    Logos are displayed inside a uniform neutral container preserving natural proportions without stretching or recoloring.
                  </p>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={handleClosePartnerModal}
                  className="glass-btn rounded-xl px-4 py-2 text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || partnerLogoUploading}
                  className="rounded-xl px-5 py-2 text-xs font-semibold bg-[#00D98B] text-[#050A12] cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save & Publish Platform'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
}
