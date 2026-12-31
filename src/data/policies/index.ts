import { jsPDF } from 'jspdf';
import type { LegalPolicyItem, PolicyCategory } from '../../types';
import { CATEGORY_A_GENERAL } from './catGeneral';
import { CATEGORY_B_SERVICES } from './catServices';
import { CATEGORY_C_VIDEO } from './catVideo';
import { CATEGORY_D_FINANCE } from './catFinance';
import { CATEGORY_E_REFERRAL } from './catReferral';
import { CATEGORY_F_SECURITY } from './catSecurity';
import { CATEGORY_G_SUPPORT } from './catSupport';
import {
  buildPolicyPlainContent,
  DRAFTING_REVIEW_NOTICE,
  LEGAL_REVIEW_LABELS,
  POLICY_CATEGORIES_META,
  POLICY_DEFAULT_EFFECTIVE_DATE,
  POLICY_DEFAULT_VERSION,
  type ClientPolicySeed,
} from './types';

export {
  buildPolicyPlainContent,
  DRAFTING_REVIEW_NOTICE,
  LEGAL_REVIEW_LABELS,
  POLICY_CATEGORIES_META,
  POLICY_DEFAULT_EFFECTIVE_DATE,
  POLICY_DEFAULT_VERSION,
  type ClientPolicySeed,
};

export const CLIENT_ONLY_80_SEEDS: ClientPolicySeed[] = [
  ...CATEGORY_A_GENERAL,
  ...CATEGORY_B_SERVICES,
  ...CATEGORY_C_VIDEO,
  ...CATEGORY_D_FINANCE,
  ...CATEGORY_E_REFERRAL,
  ...CATEGORY_F_SECURITY,
  ...CATEGORY_G_SUPPORT,
];

export function toLegalPolicyItem(seed: ClientPolicySeed): LegalPolicyItem {
  return {
    id: seed.id,
    slug: seed.slug,
    title: seed.title,
    category: seed.category,
    status: 'published',
    version: POLICY_DEFAULT_VERSION,
    effectiveDate: POLICY_DEFAULT_EFFECTIVE_DATE,
    lastUpdatedDate: POLICY_DEFAULT_EFFECTIVE_DATE,
    summary: seed.summary,
    keywords: seed.keywords,
    purpose: seed.purpose,
    scope: seed.scope,
    definitions: seed.definitions,
    provisions: seed.provisions,
    clientResponsibilities: seed.clientResponsibilities,
    platformResponsibilities: seed.platformResponsibilities,
    proceduresAndExceptions: seed.proceduresAndExceptions,
    enforcement: seed.enforcement,
    complaintRoute: seed.complaintRoute,
    relatedPolicyIds: seed.relatedPolicyIds,
    legalReviewStatus: seed.legalReviewStatus,
    content: buildPolicyPlainContent(seed),
    requireReacceptance: false,
    history: [
      {
        version: POLICY_DEFAULT_VERSION,
        updatedAt: POLICY_DEFAULT_EFFECTIVE_DATE,
        updatedBy: 'TASKPAY.COM Legal & Governance Baseline',
        note: 'Initial client-only structured operational policy baseline.',
        status: 'published',
      },
    ],
    updatedBy: 'TASKPAY.COM Legal & Governance Baseline',
  };
}

export const CLIENT_ONLY_80_POLICIES: LegalPolicyItem[] =
  CLIENT_ONLY_80_SEEDS.map(toLegalPolicyItem);

/** Extra readable route aliases for footer and legacy links */
const POLICY_ROUTE_ALIASES: Record<string, string> = {
  terms: 'TP-GEN-001',
  'terms-and-conditions': 'TP-GEN-001',
  privacy: 'TP-GEN-002',
  'privacy-policy': 'TP-GEN-002',
  cookies: 'TP-GEN-003',
  'cookie-policy': 'TP-GEN-003',
  'acceptable-use': 'TP-GEN-004',
  guidelines: 'TP-GEN-006',
  'client-guidelines': 'TP-GEN-006',
  'digital-services': 'TP-ASN-017',
  'task-requests': 'TP-ASN-017',
  'video-policy': 'TP-VID-031',
  'video-watching': 'TP-VID-031',
  payments: 'TP-FIN-041',
  'payment-policy': 'TP-FIN-041',
  wallet: 'TP-FIN-042',
  withdrawals: 'TP-FIN-046',
  'refund-cancellation': 'TP-FIN-052',
  refunds: 'TP-FIN-052',
  referrals: 'TP-REF-057',
  'referral-policy': 'TP-REF-057',
  'data-protection': 'TP-SEC-064',
  security: 'TP-SEC-063',
  'dispute-resolution': 'TP-GEN-013',
  complaints: 'TP-SUP-072',
  'report-problem': 'TP-SUP-072',
  appeals: 'TP-SUP-073',
  'appeal-decision': 'TP-SUP-073',
};

export function findPolicyByIdOrSlug(
  policies: LegalPolicyItem[],
  identifier: string
): LegalPolicyItem | undefined {
  const clean = decodeURIComponent(identifier || '').trim();
  if (!clean) return undefined;
  const upper = clean.toUpperCase();
  const lower = clean.toLowerCase();

  const aliasId = POLICY_ROUTE_ALIASES[lower];
  if (aliasId) {
    const matched = policies.find((p) => p.id.toUpperCase() === aliasId);
    if (matched) return matched;
  }

  return (
    policies.find((p) => p.id.toUpperCase() === upper) ||
    policies.find((p) => (p.slug || '').toLowerCase() === lower)
  );
}

/**
 * Merges live Firestore policy overrides on top of the 80 client-only canonical policies.
 * - Preserves Firestore status, version, content, effectiveDate, requireReacceptance, history.
 * - Drops obsolete pre-migration `pol_01_...` records when displaying the public client-only centre.
 * - Includes any brand-new custom policies created by Super Admin (`TP-...` or custom IDs).
 */
export function mergePoliciesWithFirestore(
  remotePolicies: LegalPolicyItem[],
  options: { includeNonPublished?: boolean } = {}
): LegalPolicyItem[] {
  const includeNonPublished = options.includeNonPublished ?? false;
  const baseMap = new Map<string, LegalPolicyItem>();
  for (const item of CLIENT_ONLY_80_POLICIES) {
    baseMap.set(item.id, item);
  }

  const extras: LegalPolicyItem[] = [];
  for (const remote of remotePolicies) {
    if (!remote?.id) continue;
    // Hide legacy pre-migration records with `pol_01_` IDs in the public client-only centre
    if (!includeNonPublished && /^pol_\d+_/i.test(remote.id)) continue;

    const existing = baseMap.get(remote.id);
    if (existing) {
      baseMap.set(remote.id, {
        ...existing,
        ...remote,
        slug: remote.slug || existing.slug,
        keywords: remote.keywords?.length ? remote.keywords : existing.keywords,
        purpose: remote.purpose || existing.purpose,
        scope: remote.scope || existing.scope,
        definitions: remote.definitions?.length ? remote.definitions : existing.definitions,
        provisions: remote.provisions?.length ? remote.provisions : existing.provisions,
        clientResponsibilities: remote.clientResponsibilities?.length
          ? remote.clientResponsibilities
          : existing.clientResponsibilities,
        platformResponsibilities: remote.platformResponsibilities?.length
          ? remote.platformResponsibilities
          : existing.platformResponsibilities,
        proceduresAndExceptions: remote.proceduresAndExceptions?.length
          ? remote.proceduresAndExceptions
          : existing.proceduresAndExceptions,
        enforcement: remote.enforcement || existing.enforcement,
        complaintRoute: remote.complaintRoute || existing.complaintRoute,
        relatedPolicyIds: remote.relatedPolicyIds?.length
          ? remote.relatedPolicyIds
          : existing.relatedPolicyIds,
        legalReviewStatus: remote.legalReviewStatus || existing.legalReviewStatus,
        effectiveDate: remote.effectiveDate || existing.effectiveDate,
        lastUpdatedDate: remote.lastUpdatedDate || existing.lastUpdatedDate,
        history: remote.history?.length ? remote.history : existing.history,
      });
    } else if (!/^pol_\d+_/i.test(remote.id)) {
      extras.push(remote);
    }
  }

  const merged = [...baseMap.values(), ...extras];
  if (includeNonPublished) return merged;
  return merged.filter((p) => {
    if (p.status !== 'published') return false;
    if (p.scheduledPublishAt) {
      const scheduled = Date.parse(p.scheduledPublishAt);
      if (Number.isFinite(scheduled) && scheduled > Date.now()) return false;
    }
    return true;
  });
}

export function getCategoryMeta(category: PolicyCategory) {
  return POLICY_CATEGORIES_META.find((m) => m.id === category);
}

export function matchesPolicySearch(policy: LegalPolicyItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    policy.id,
    policy.slug || '',
    policy.title,
    policy.category,
    policy.summary,
    (policy.keywords || []).join(' '),
    policy.purpose || '',
    policy.scope || '',
    (policy.definitions || []).join(' '),
    (policy.provisions || []).join(' '),
    (policy.clientResponsibilities || []).join(' '),
    (policy.platformResponsibilities || []).join(' '),
    (policy.proceduresAndExceptions || []).join(' '),
    policy.enforcement || '',
    policy.complaintRoute || '',
    policy.content || '',
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

export function downloadPolicyPdf(policy: LegalPolicyItem): void {
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 48;
  const maxWidth = pageWidth - margin * 2;
  let y = 52;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 54) {
      pdf.addPage();
      y = 52;
    }
  };

  const addParagraph = (text: string, fontSize = 10, color: [number, number, number] = [30, 41, 59], lineGap = 14) => {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(fontSize);
    pdf.setTextColor(color[0], color[1], color[2]);
    const lines = pdf.splitTextToSize(text, maxWidth) as string[];
    for (const line of lines) {
      ensureSpace(lineGap);
      pdf.text(line, margin, y);
      y += lineGap;
    }
    y += 4;
  };

  const addSectionHeading = (heading: string) => {
    ensureSpace(28);
    y += 8;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.setTextColor(5, 102, 74);
    pdf.text(heading.toUpperCase(), margin, y);
    y += 6;
    pdf.setDrawColor(209, 250, 229);
    pdf.setLineWidth(1);
    pdf.line(margin, y, pageWidth - margin, y);
    y += 14;
  };

  // Header band
  pdf.setFillColor(6, 17, 33);
  pdf.rect(0, 0, pageWidth, 108, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(52, 211, 153);
  pdf.text('TASKPAY.COM  •  LEGAL & GOVERNANCE CENTRE', margin, 32);
  pdf.setFontSize(18);
  pdf.setTextColor(255, 255, 255);
  const titleLines = pdf.splitTextToSize(policy.title, maxWidth) as string[];
  pdf.text(titleLines.slice(0, 2), margin, 56);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(203, 213, 225);
  const metaLine = `${policy.id}  |  Version ${policy.version}  |  Effective: ${policy.effectiveDate || POLICY_DEFAULT_EFFECTIVE_DATE}  |  Updated: ${policy.lastUpdatedDate || policy.effectiveDate || POLICY_DEFAULT_EFFECTIVE_DATE}`;
  pdf.text(metaLine, margin, 92);

  y = 132;
  const catMeta = getCategoryMeta(policy.category);
  const reviewLabel =
    LEGAL_REVIEW_LABELS[policy.legalReviewStatus || 'legal_review_recommended'];
  addParagraph(
    `Category: ${catMeta ? `${catMeta.code}. ${catMeta.label}` : policy.category}   •   Review Status: ${reviewLabel}`,
    9.5,
    [71, 85, 105],
    13
  );
  addParagraph(policy.summary, 10.5, [15, 23, 42], 15);

  if (policy.purpose) {
    addSectionHeading('1. Purpose');
    addParagraph(policy.purpose);
  }
  if (policy.scope) {
    addSectionHeading('2. Scope');
    addParagraph(policy.scope);
  }
  if (policy.definitions?.length) {
    addSectionHeading('3. Definitions');
    for (const def of policy.definitions) addParagraph(`• ${def}`);
  }
  if (policy.provisions?.length) {
    addSectionHeading('4. Detailed Policy Provisions');
    policy.provisions.forEach((item, idx) => addParagraph(`${idx + 1}. ${item}`));
  } else if (policy.content) {
    addSectionHeading('4. Policy Content');
    addParagraph(policy.content);
  }
  if (policy.clientResponsibilities?.length) {
    addSectionHeading('5. Client Responsibilities');
    for (const item of policy.clientResponsibilities) addParagraph(`• ${item}`);
  }
  if (policy.platformResponsibilities?.length) {
    addSectionHeading('6. TASKPAY.COM Responsibilities');
    for (const item of policy.platformResponsibilities) addParagraph(`• ${item}`);
  }
  if (policy.proceduresAndExceptions?.length) {
    addSectionHeading('7. Procedures & Exceptions');
    for (const item of policy.proceduresAndExceptions) addParagraph(`• ${item}`);
  }
  if (policy.enforcement) {
    addSectionHeading('8. Enforcement Provisions');
    addParagraph(policy.enforcement);
  }
  if (policy.complaintRoute) {
    addSectionHeading('9. Complaint or Appeal Route');
    addParagraph(policy.complaintRoute);
  }
  if (policy.relatedPolicyIds?.length) {
    addSectionHeading('10. Related Policies');
    addParagraph(policy.relatedPolicyIds.join(', '));
  }
  if (policy.history?.length) {
    addSectionHeading('11. Version History');
    for (const h of policy.history) {
      addParagraph(`v${h.version} (${h.updatedAt}) — ${h.note} [${h.updatedBy}]`, 9, [71, 85, 105], 13);
    }
  }

  addSectionHeading('Drafting & Legal Review Notice');
  addParagraph(DRAFTING_REVIEW_NOTICE, 8.5, [100, 116, 139], 12);

  const totalPages = pdf.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    pdf.setPage(i);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(148, 163, 184);
    pdf.text(
      `© TASKPAY.COM  •  ${policy.id} (v${policy.version})  •  Client-Only Operational Policy`,
      margin,
      pageHeight - 24
    );
    pdf.text(`Page ${i} of ${totalPages}`, pageWidth - margin - 52, pageHeight - 24);
  }

  const safeName = `${policy.id}-${policy.slug || 'policy'}-v${policy.version}`.replace(/[^a-zA-Z0-9._-]+/g, '_');
  pdf.save(`${safeName}.pdf`);
}
