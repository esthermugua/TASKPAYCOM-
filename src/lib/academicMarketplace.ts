import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, storage } from './firebase';
import { attachAuditLog } from './audit';
import type {
  AcademicAttachment,
  AcademicCategory,
  AcademicPaymentStatus,
  AcademicRequestStatus,
  AcademicRequestUpdateEntry,
  AcademicService,
  AcademicServiceRequest,
  PartnerPlatform,
} from '../types';

export const ACADEMIC_INTEGRITY_NOTICE =
  'All services support legitimate learning and academic integrity. TASKPAY.COM does not facilitate examination cheating, impersonation, plagiarism, or completing graded academic work for submission as someone else’s own work.';

export const ACADEMIC_REQUEST_STATUS_LABELS: Record<AcademicRequestStatus, string> = {
  submitted: 'Submitted',
  under_review: 'Under Review',
  awaiting_payment: 'Awaiting Payment',
  payment_verified: 'Payment Verified',
  accepted: 'Accepted',
  in_progress: 'In Progress',
  awaiting_client_info: 'Awaiting Client Information',
  completed: 'Completed',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

export const ACADEMIC_PAYMENT_STATUS_LABELS: Record<AcademicPaymentStatus, string> = {
  not_required: 'Free Service',
  awaiting_payment: 'Awaiting Payment',
  pending_verification: 'Pending Verification',
  verified: 'Payment Verified',
  failed: 'Failed',
  refunded: 'Refunded',
};

export const ALLOWED_ATTACHMENT_EXTENSIONS = [
  '.pdf',
  '.doc',
  '.docx',
  '.txt',
  '.csv',
  '.xlsx',
  '.xls',
  '.pptx',
  '.png',
  '.jpg',
  '.jpeg',
] as const;

export const ALLOWED_ATTACHMENT_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'image/png',
  'image/jpeg',
]);

export const MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export const DEFAULT_ACADEMIC_CATEGORIES: Omit<AcademicCategory, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'research_support',
    name: 'Research Support',
    description: 'Research topic development, planning, methodology guidance, and proposal structure.',
    highlights: [
      'Research topic development',
      'Research planning',
      'Research methodology guidance',
      'Research proposal guidance',
    ],
    iconKey: 'compass',
    active: true,
    displayOrder: 1,
    updatedBy: 'system_baseline',
  },
  {
    id: 'academic_editing',
    name: 'Academic Editing',
    description: 'Grammar correction, proofreading, language improvement, and academic clarity.',
    highlights: [
      'Grammar correction',
      'Proofreading',
      'Language improvement',
      'Academic clarity and presentation',
    ],
    iconKey: 'pen',
    active: true,
    displayOrder: 2,
    updatedBy: 'system_baseline',
  },
  {
    id: 'assignment_guidance',
    name: 'Assignment Guidance',
    description: 'Subject explanations, coursework guidance, learning assistance, and study support.',
    highlights: [
      'Subject explanations',
      'Coursework guidance',
      'Learning assistance',
      'Study support',
    ],
    iconKey: 'book',
    active: true,
    displayOrder: 3,
    updatedBy: 'system_baseline',
  },
  {
    id: 'dissertation_thesis_support',
    name: 'Dissertation and Thesis Support',
    description: 'Research planning, document formatting, proofreading, and referencing assistance.',
    highlights: [
      'Research planning',
      'Document formatting',
      'Proofreading',
      'Referencing assistance',
    ],
    iconKey: 'graduation',
    active: true,
    displayOrder: 4,
    updatedBy: 'system_baseline',
  },
  {
    id: 'data_analysis_support',
    name: 'Data Analysis Support',
    description: 'Statistical guidance, data interpretation, presentation, and analytical method explanations.',
    highlights: [
      'Statistical guidance',
      'Data interpretation',
      'Research data presentation',
      'Explanation of analytical methods',
    ],
    iconKey: 'chart',
    active: true,
    displayOrder: 5,
    updatedBy: 'system_baseline',
  },
  {
    id: 'academic_formatting',
    name: 'Academic Formatting',
    description: 'APA, MLA, and Harvard referencing support plus clean document layout and presentation.',
    highlights: [
      'APA formatting',
      'MLA formatting',
      'Harvard referencing',
      'Document layout and presentation',
    ],
    iconKey: 'file',
    active: true,
    displayOrder: 6,
    updatedBy: 'system_baseline',
  },
  {
    id: 'tutoring_study_support',
    name: 'Tutoring and Study Support',
    description: 'Subject tutoring, revision assistance, concept explanations, and structured learning support.',
    highlights: [
      'Subject tutoring',
      'Revision assistance',
      'Concept explanations',
      'Learning support',
    ],
    iconKey: 'users',
    active: true,
    displayOrder: 7,
    updatedBy: 'system_baseline',
  },
  {
    id: 'learning_resources',
    name: 'Learning Resources',
    description: 'Study materials, revision guides, and approved educational resources for independent learning.',
    highlights: [
      'Study materials',
      'Revision guides',
      'Educational resources',
      'Approved learning materials',
    ],
    iconKey: 'layers',
    active: true,
    displayOrder: 8,
    updatedBy: 'system_baseline',
  },
];

export const DEFAULT_PARTNER_LOGOS: Record<string, string> = {
  upwork: '/logos/upwork.svg',
  easypro: '/logos/easypro.png',
  studypool: '/logos/studypool.png',
  outlier: '/logos/outlier.svg',
  fiverr: '/logos/fiverr.svg',
};

export const ALLOWED_LOGO_EXTENSIONS = ['.svg', '.png', '.jpg', '.jpeg', '.webp'] as const;

export const ALLOWED_LOGO_MIMES = new Set([
  'image/svg+xml',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export const MAX_LOGO_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB

export const DEFAULT_PARTNER_PLATFORMS: Omit<PartnerPlatform, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'upwork',
    name: 'UPWORK',
    description: 'Explore global freelance opportunities, professional services and remote projects.',
    url: 'https://www.upwork.com/',
    logoUrl: DEFAULT_PARTNER_LOGOS.upwork,
    logoStoragePath: '',
    logoRemoved: false,
    buttonLabel: 'Visit Upwork',
    categoryLabel: 'Freelance Marketplace',
    published: true,
    active: true,
    comingSoon: false,
    displayOrder: 1,
    updatedBy: 'system_baseline',
  },
  {
    id: 'easypro',
    name: 'EASYPRO',
    description: 'Explore digital task opportunities and online services.',
    url: 'https://easypro.app/',
    logoUrl: DEFAULT_PARTNER_LOGOS.easypro,
    logoStoragePath: '',
    logoRemoved: false,
    buttonLabel: 'Visit EasyPro',
    categoryLabel: 'Digital Tasks',
    published: true,
    active: true,
    comingSoon: false,
    displayOrder: 2,
    updatedBy: 'system_baseline',
  },
  {
    id: 'studypool',
    name: 'STUDYPOOL',
    description: 'Explore academic learning resources, tutoring and study-support opportunities.',
    url: 'https://www.studypool.com/',
    logoUrl: DEFAULT_PARTNER_LOGOS.studypool,
    logoStoragePath: '',
    logoRemoved: false,
    buttonLabel: 'Visit Studypool',
    categoryLabel: 'Academic Resources',
    published: true,
    active: true,
    comingSoon: false,
    displayOrder: 3,
    updatedBy: 'system_baseline',
  },
  {
    id: 'outlier',
    name: 'OUTLIER',
    description: 'Explore opportunities involving AI training, evaluation and related expert tasks.',
    url: 'https://outlier.ai/',
    logoUrl: DEFAULT_PARTNER_LOGOS.outlier,
    logoStoragePath: '',
    logoRemoved: false,
    buttonLabel: 'Visit Outlier',
    categoryLabel: 'AI Training & Evaluation',
    published: true,
    active: true,
    comingSoon: false,
    displayOrder: 4,
    updatedBy: 'system_baseline',
  },
  {
    id: 'fiverr',
    name: 'FIVERR',
    description: 'Discover freelance services, professional skills and digital service providers.',
    url: 'https://www.fiverr.com/',
    logoUrl: DEFAULT_PARTNER_LOGOS.fiverr,
    logoStoragePath: '',
    logoRemoved: false,
    buttonLabel: 'Visit Fiverr',
    categoryLabel: 'Digital Services',
    published: true,
    active: true,
    comingSoon: false,
    displayOrder: 5,
    updatedBy: 'system_baseline',
  },
];

export function isSafeHttpsUrl(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isSafeLogoSrc(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (/^\/logos\/[a-zA-Z0-9._-]+$/.test(trimmed)) return true;
  return isSafeHttpsUrl(trimmed);
}

export function resolvePartnerLogoSrc(platform: Pick<PartnerPlatform, 'id' | 'logoUrl' | 'logoRemoved'>): string {
  if (platform.logoUrl && isSafeLogoSrc(platform.logoUrl)) {
    return platform.logoUrl.trim();
  }
  if (platform.logoRemoved) return '';
  return DEFAULT_PARTNER_LOGOS[platform.id] || '';
}

export function validatePartnerLogoFile(file: File): string | null {
  if (file.size <= 0) return 'Logo file appears empty.';
  if (file.size > MAX_LOGO_SIZE_BYTES) {
    return `"${file.name}" exceeds the 2 MB maximum logo file size.`;
  }
  const lower = file.name.toLowerCase();
  const hasAllowedExt = ALLOWED_LOGO_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!hasAllowedExt) {
    return `"${file.name}" is not a supported image format. Use SVG, PNG, JPG, or WebP.`;
  }
  if (file.type && !ALLOWED_LOGO_MIMES.has(file.type)) {
    return `"${file.name}" MIME type (${file.type}) is not allowed.`;
  }
  return null;
}

export async function uploadPartnerLogo(params: {
  platformId: string;
  file: File;
}): Promise<{ url: string; storagePath: string }> {
  const err = validatePartnerLogoFile(params.file);
  if (err) throw new Error(err);
  const safeId = sanitizeSlugId(params.platformId) || 'platform';
  const safeName = params.file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  const storagePath = `partnerLogos/${safeId}/${Date.now()}_${safeName}`;
  const storageRef = ref(storage, storagePath);
  const contentType =
    params.file.type ||
    (params.file.name.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : 'image/png');
  await uploadBytes(storageRef, params.file, { contentType });
  const url = await getDownloadURL(storageRef);
  return { url, storagePath };
}

export async function deletePartnerLogo(storagePath?: string): Promise<void> {
  if (!storagePath || !storagePath.startsWith('partnerLogos/')) return;
  try {
    await deleteObject(ref(storage, storagePath));
  } catch {
    // Ignore missing object or transient deletion failures after metadata update
  }
}

export function isSafePaystackCheckoutUrl(raw: string): boolean {
  if (!isSafeHttpsUrl(raw)) return false;
  try {
    const host = new URL(raw.trim()).hostname.toLowerCase();
    return (
      host === 'checkout.paystack.com' ||
      host === 'paystack.com' ||
      host.endsWith('.paystack.com')
    );
  } catch {
    return false;
  }
}

export function formatAcademicPrice(price: number, currency: string, isPaid: boolean): string {
  if (!isPaid || Number(price) <= 0) return 'Free';
  return `${currency.toUpperCase()} ${Number(price).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function sanitizeSlugId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

export function generateAcademicRequestReference(): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `TP-AC-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

export function validateAcademicAttachment(file: File): string | null {
  if (file.size <= 0) return 'File appears empty.';
  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    return `"${file.name}" exceeds the 10 MB maximum file size.`;
  }
  const lower = file.name.toLowerCase();
  const hasAllowedExt = ALLOWED_ATTACHMENT_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!hasAllowedExt) {
    return `"${file.name}" has an unsupported file type. Allowed: PDF, Word, Excel, PowerPoint, CSV, TXT, PNG, JPG.`;
  }
  if (file.type && !ALLOWED_ATTACHMENT_MIMES.has(file.type)) {
    return `"${file.name}" MIME type (${file.type}) is not permitted.`;
  }
  return null;
}

export async function uploadAcademicAttachments(params: {
  userId: string;
  requestReference: string;
  files: File[];
}): Promise<AcademicAttachment[]> {
  const uploaded: AcademicAttachment[] = [];
  for (const file of params.files) {
    const validationErr = validateAcademicAttachment(file);
    if (validationErr) {
      throw new Error(validationErr);
    }
    const safeName = file.name
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 100);
    const storagePath = `academicRequests/${params.userId}/${params.requestReference}/${Date.now()}_${safeName}`;
    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, file, {
      contentType: file.type || 'application/octet-stream',
    });
    const url = await getDownloadURL(storageRef);
    uploaded.push({
      name: file.name.slice(0, 120),
      url,
      storagePath,
      sizeBytes: file.size,
      contentType: file.type || 'application/octet-stream',
      uploadedAt: new Date().toISOString(),
    });
  }
  return uploaded;
}

export async function loadPublicAcademicCategories(): Promise<AcademicCategory[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'academicCategories'), where('active', '==', true), limit(50)),
    );
    if (snap.empty) {
      return DEFAULT_ACADEMIC_CATEGORIES.map((c) => ({ ...c }));
    }
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AcademicCategory, 'id'>) }))
      .sort((a, b) => (a.displayOrder ?? 99) - (b.displayOrder ?? 99));
  } catch {
    return DEFAULT_ACADEMIC_CATEGORIES.map((c) => ({ ...c }));
  }
}

export async function loadAllAcademicCategories(): Promise<AcademicCategory[]> {
  const snap = await getDocs(query(collection(db, 'academicCategories'), limit(100)));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<AcademicCategory, 'id'>) }))
    .sort((a, b) => (a.displayOrder ?? 99) - (b.displayOrder ?? 99));
}

export async function loadPublishedAcademicServices(): Promise<AcademicService[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'academicServices'), where('status', '==', 'published'), limit(100)),
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AcademicService, 'id'>) }))
      .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
  } catch {
    return [];
  }
}

export async function loadPublishedAcademicServiceById(
  serviceId: string,
): Promise<AcademicService | null> {
  try {
    const snap = await getDoc(doc(db, 'academicServices', serviceId));
    if (!snap.exists()) return null;
    const data = snap.data() as Omit<AcademicService, 'id'>;
    if (data.status !== 'published') return null;
    return { id: snap.id, ...data };
  } catch {
    return null;
  }
}

export async function loadAllAcademicServices(): Promise<AcademicService[]> {
  const snap = await getDocs(query(collection(db, 'academicServices'), limit(200)));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<AcademicService, 'id'>) }))
    .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
}

export async function loadClientAcademicRequests(userId: string): Promise<AcademicServiceRequest[]> {
  if (!userId) return [];
  try {
    const snap = await getDocs(
      query(collection(db, 'academicRequests'), where('userId', '==', userId), limit(100)),
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AcademicServiceRequest, 'id'>) }))
      .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
  } catch {
    return [];
  }
}

export async function loadAllAcademicRequests(): Promise<AcademicServiceRequest[]> {
  const snap = await getDocs(query(collection(db, 'academicRequests'), limit(200)));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<AcademicServiceRequest, 'id'>) }))
    .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
}

export async function loadPublicPartnerPlatforms(): Promise<PartnerPlatform[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'partnerPlatforms'),
        where('published', '==', true),
        where('active', '==', true),
        limit(50),
      ),
    );
    if (snap.empty) {
      return DEFAULT_PARTNER_PLATFORMS.map((p) => ({ ...p }));
    }
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<PartnerPlatform, 'id'>) }))
      .filter((p) => isSafeHttpsUrl(p.url))
      .sort((a, b) => (a.displayOrder ?? 99) - (b.displayOrder ?? 99));
  } catch {
    return DEFAULT_PARTNER_PLATFORMS.map((p) => ({ ...p }));
  }
}

export async function loadAllPartnerPlatforms(): Promise<PartnerPlatform[]> {
  const snap = await getDocs(query(collection(db, 'partnerPlatforms'), limit(100)));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<PartnerPlatform, 'id'>) }))
    .sort((a, b) => (a.displayOrder ?? 99) - (b.displayOrder ?? 99));
}

export async function syncDefaultAcademicCategoriesWithAudit(params: {
  actor: { uid: string; email: string };
  existingIds: Set<string>;
}): Promise<number> {
  const missing = DEFAULT_ACADEMIC_CATEGORIES.filter((c) => !params.existingIds.has(c.id));
  if (missing.length === 0) return 0;
  const batch = writeBatch(db);
  for (const cat of missing) {
    batch.set(doc(db, 'academicCategories', cat.id), {
      ...cat,
      updatedBy: params.actor.email.slice(0, 160),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'ACADEMIC_CATEGORIES_SYNCED',
    targetType: 'academicCategories',
    targetId: 'defaults',
    summary: `Initialized ${missing.length} default Academic Marketplace categories.`,
  });
  await batch.commit();
  return missing.length;
}

export async function saveAcademicCategoryWithAudit(params: {
  actor: { uid: string; email: string };
  category: Omit<AcademicCategory, 'createdAt' | 'updatedAt'>;
  isNew: boolean;
}): Promise<void> {
  if (params.category.iconUrl && !isSafeHttpsUrl(params.category.iconUrl)) {
    throw new Error('Category icon URL must use https://.');
  }
  const batch = writeBatch(db);
  batch.set(
    doc(db, 'academicCategories', params.category.id),
    {
      ...params.category,
      name: params.category.name.trim().slice(0, 120),
      description: params.category.description.trim().slice(0, 400),
      iconUrl: (params.category.iconUrl || '').trim().slice(0, 500),
      displayOrder: Math.max(0, Math.round(Number(params.category.displayOrder) || 0)),
      updatedBy: params.actor.email.slice(0, 160),
      updatedAt: serverTimestamp(),
      ...(params.isNew ? { createdAt: serverTimestamp() } : {}),
    },
    { merge: true },
  );
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: params.isNew ? 'ACADEMIC_CATEGORY_CREATED' : 'ACADEMIC_CATEGORY_UPDATED',
    targetType: 'academicCategories',
    targetId: params.category.id,
    summary: `${params.isNew ? 'Created' : 'Updated'} academic category "${params.category.name}".`,
  });
  await batch.commit();
}

export async function saveAcademicServiceWithAudit(params: {
  actor: { uid: string; email: string };
  service: Omit<AcademicService, 'createdAt' | 'updatedAt'>;
  isNew: boolean;
  reason?: string;
}): Promise<void> {
  const safePrice = params.service.isPaid ? Math.max(0, Number(params.service.price) || 0) : 0;
  const batch = writeBatch(db);
  batch.set(
    doc(db, 'academicServices', params.service.id),
    {
      ...params.service,
      name: params.service.name.trim().slice(0, 160),
      shortDescription: params.service.shortDescription.trim().slice(0, 260),
      description: params.service.description.trim().slice(0, 3000),
      price: safePrice,
      requirements: params.service.requirements.trim().slice(0, 1500),
      deliveryTimeframe: params.service.deliveryTimeframe.trim().slice(0, 120),
      terms: params.service.terms.trim().slice(0, 1500),
      updatedBy: params.actor.email.slice(0, 160),
      updatedAt: serverTimestamp(),
      ...(params.isNew ? { createdAt: serverTimestamp() } : {}),
    },
    { merge: true },
  );
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: params.isNew ? 'ACADEMIC_SERVICE_CREATED' : 'ACADEMIC_SERVICE_UPDATED',
    targetType: 'academicServices',
    targetId: params.service.id,
    summary: `${params.isNew ? 'Created' : 'Updated'} academic service "${params.service.name}" (${params.service.status}, ${params.service.isPaid ? `${params.service.currency} ${safePrice}` : 'Free'}).`,
    reason: params.reason?.trim().slice(0, 300),
  });
  await batch.commit();
}

export async function updateAcademicRequestByAdminWithAudit(params: {
  actor: { uid: string; email: string; roleLabel: string };
  request: AcademicServiceRequest;
  nextStatus: AcademicRequestStatus;
  paymentStatus?: AcademicPaymentStatus;
  paymentVerified?: boolean;
  assignedToUid?: string;
  assignedToName?: string;
  assignedTeam?: string;
  clientMessage: string;
  adminNote?: string;
}): Promise<void> {
  const cleanMsg = params.clientMessage.trim() || `Status updated to ${ACADEMIC_REQUEST_STATUS_LABELS[params.nextStatus]}.`;
  const entry: AcademicRequestUpdateEntry = {
    status: params.nextStatus,
    message: cleanMsg.slice(0, 600),
    authorName: params.actor.email.split('@')[0].slice(0, 80),
    authorRole: params.actor.roleLabel,
    createdAt: new Date().toISOString(),
  };

  const batch = writeBatch(db);
  batch.update(doc(db, 'academicRequests', params.request.id), {
    status: params.nextStatus,
    ...(params.paymentStatus ? { paymentStatus: params.paymentStatus } : {}),
    ...(typeof params.paymentVerified === 'boolean'
      ? { paymentVerified: params.paymentVerified }
      : {}),
    ...(params.assignedToUid !== undefined ? { assignedToUid: params.assignedToUid } : {}),
    ...(params.assignedToName !== undefined ? { assignedToName: params.assignedToName } : {}),
    ...(params.assignedTeam !== undefined ? { assignedTeam: params.assignedTeam } : {}),
    latestUpdate: cleanMsg.slice(0, 400),
    ...(params.adminNote !== undefined ? { adminNote: params.adminNote.slice(0, 600) } : {}),
    updates: [...(params.request.updates || []), entry].slice(-40),
    ...(params.nextStatus === 'completed' ? { completedAt: new Date().toISOString() } : {}),
    updatedAt: serverTimestamp(),
  });

  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: `ACADEMIC_REQUEST_${params.nextStatus.toUpperCase()}`,
    targetType: 'academicRequests',
    targetId: params.request.id,
    summary: `Request ${params.request.reference} (${params.request.serviceName}) updated to ${ACADEMIC_REQUEST_STATUS_LABELS[params.nextStatus]}.`,
    reason: cleanMsg.slice(0, 300),
  });
  await batch.commit();
}

export async function syncDefaultPartnerPlatformsWithAudit(params: {
  actor: { uid: string; email: string };
  existingIds: Set<string>;
}): Promise<number> {
  const missing = DEFAULT_PARTNER_PLATFORMS.filter((p) => !params.existingIds.has(p.id));
  if (missing.length === 0) return 0;
  const batch = writeBatch(db);
  for (const p of missing) {
    batch.set(doc(db, 'partnerPlatforms', p.id), {
      ...p,
      updatedBy: params.actor.email.slice(0, 160),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'PARTNER_PLATFORMS_SYNCED',
    targetType: 'partnerPlatforms',
    targetId: 'defaults',
    summary: `Initialized ${missing.length} default independent external platforms.`,
  });
  await batch.commit();
  return missing.length;
}

export async function savePartnerPlatformWithAudit(params: {
  actor: { uid: string; email: string };
  platform: Omit<PartnerPlatform, 'createdAt' | 'updatedAt'>;
  isNew: boolean;
}): Promise<void> {
  if (!isSafeHttpsUrl(params.platform.url)) {
    throw new Error('Platform website URL must start with https://.');
  }
  const cleanLogo = (params.platform.logoUrl || '').trim();
  if (cleanLogo && !isSafeLogoSrc(cleanLogo)) {
    throw new Error('Platform logo must be an https:// URL or an approved /logos/ asset path.');
  }
  const batch = writeBatch(db);
  batch.set(
    doc(db, 'partnerPlatforms', params.platform.id),
    {
      ...params.platform,
      name: params.platform.name.trim().slice(0, 100),
      description: params.platform.description.trim().slice(0, 400),
      url: params.platform.url.trim().slice(0, 400),
      logoUrl: cleanLogo.slice(0, 500),
      logoStoragePath: (params.platform.logoStoragePath || '').trim().slice(0, 300),
      logoRemoved: Boolean(params.platform.logoRemoved),
      buttonLabel: (params.platform.buttonLabel || `Visit ${params.platform.name}`).trim().slice(0, 80),
      categoryLabel: (params.platform.categoryLabel || 'External Platform').trim().slice(0, 80),
      displayOrder: Math.max(0, Math.round(Number(params.platform.displayOrder) || 0)),
      updatedBy: params.actor.email.slice(0, 160),
      updatedAt: serverTimestamp(),
      ...(params.isNew ? { createdAt: serverTimestamp() } : {}),
    },
    { merge: true },
  );
  attachAuditLog(batch, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: params.isNew ? 'PARTNER_PLATFORM_CREATED' : 'PARTNER_PLATFORM_UPDATED',
    targetType: 'partnerPlatforms',
    targetId: params.platform.id,
    summary: `${params.isNew ? 'Created' : 'Updated'} external platform "${params.platform.name}" (published=${params.platform.published}, active=${params.platform.active}, logo=${cleanLogo ? 'set' : 'none'}).`,
  });
  await batch.commit();
}
