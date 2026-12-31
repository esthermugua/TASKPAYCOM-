import type { LegalReviewStatus, PolicyCategory } from '../../types';

export interface PolicyCategoryMeta {
  id: PolicyCategory;
  code: string;
  label: string;
  shortLabel: string;
  description: string;
  count: number;
}

export interface ClientPolicySeed {
  id: string;
  slug: string;
  title: string;
  category: PolicyCategory;
  summary: string;
  keywords: string[];
  purpose: string;
  scope: string;
  definitions: string[];
  provisions: string[];
  clientResponsibilities: string[];
  platformResponsibilities: string[];
  proceduresAndExceptions: string[];
  enforcement: string;
  complaintRoute: string;
  relatedPolicyIds: string[];
  legalReviewStatus: LegalReviewStatus;
}

export const DRAFTING_REVIEW_NOTICE =
  'These documents establish TASKPAY.COM operational rules and reference principles of applicable Kenyan law, including the Data Protection Act, 2019, where applicable. They do not represent external certification or claim attorney endorsement. Provisions involving statutory obligations should be reviewed by a qualified Kenyan legal professional before formal commercial reliance.';

export const POLICY_CATEGORIES_META: PolicyCategoryMeta[] = [
  {
    id: 'General',
    code: 'A',
    label: 'General Client Policies',
    shortLabel: 'General Client',
    description: 'Terms, privacy, cookies, eligibility, verification, IP, liability, disputes, and policy updates.',
    count: 16,
  },
  {
    id: 'Assignments & Tasks',
    code: 'B',
    label: 'Digital Services & Task Request Policies',
    shortLabel: 'Digital Services',
    description: 'Service requests, deliverables, review, revisions, deadlines, academic integrity, cancellations, and pricing.',
    count: 14,
  },
  {
    id: 'Video Watching',
    code: 'C',
    label: 'Video & Digital Campaign Policies',
    shortLabel: 'Video Campaigns',
    description: 'Authorized video campaigns, eligibility, verification, playback integrity, fraud prevention, and approval.',
    count: 10,
  },
  {
    id: 'Financial & Wallet',
    code: 'D',
    label: 'Financial & Payment Policies',
    shortLabel: 'Financial & Payments',
    description: 'Paystack processing, wallets, fees, transaction limits, pending/failed/reversed payments, disputes, and adjustments.',
    count: 16,
  },
  {
    id: 'Referrals',
    code: 'E',
    label: 'Client Referral Policies',
    shortLabel: 'Referrals',
    description: 'Referral programme eligibility, rewards, approvals, fraud prevention, and cancellation rules.',
    count: 6,
  },
  {
    id: 'Security & Data',
    code: 'F',
    label: 'Security & Data Protection Policies',
    shortLabel: 'Security & Data',
    description: 'Information security, Kenyan Data Protection Act, 2019 principles, account protection, retention, and privacy rights.',
    count: 8,
  },
  {
    id: 'Support & Admin',
    code: 'G',
    label: 'Support & Administrative Policies',
    shortLabel: 'Support & Governance',
    description: 'Client support, complaints, appeals, administrative review, confidentiality, audit logs, and official notices.',
    count: 10,
  },
];

export const LEGAL_REVIEW_LABELS: Record<LegalReviewStatus, string> = {
  draft: 'Draft Operational Policy',
  internal_review: 'Internal Operational Review',
  legal_review_recommended: 'Legal Review Recommended',
  approved_operational: 'Approved Operational Standard',
};

export const POLICY_DEFAULT_VERSION = '2.0.0';
export const POLICY_DEFAULT_EFFECTIVE_DATE = '2026-12-30';

export function buildPolicyPlainContent(p: ClientPolicySeed): string {
  return [
    `POLICY ID: ${p.id}`,
    `TITLE: ${p.title}`,
    `CATEGORY: ${p.category}`,
    `VERSION: ${POLICY_DEFAULT_VERSION}`,
    `EFFECTIVE DATE: ${POLICY_DEFAULT_EFFECTIVE_DATE}`,
    `LEGAL REVIEW STATUS: ${LEGAL_REVIEW_LABELS[p.legalReviewStatus]}`,
    '',
    'PURPOSE',
    p.purpose,
    '',
    'SCOPE',
    p.scope,
    '',
    'DEFINITIONS',
    ...p.definitions.map((d) => `- ${d}`),
    '',
    'DETAILED POLICY PROVISIONS',
    ...p.provisions.map((item, i) => `${i + 1}. ${item}`),
    '',
    'CLIENT RESPONSIBILITIES',
    ...p.clientResponsibilities.map((r) => `- ${r}`),
    '',
    'TASKPAY.COM RESPONSIBILITIES',
    ...p.platformResponsibilities.map((r) => `- ${r}`),
    '',
    'PROCEDURES & EXCEPTIONS',
    ...p.proceduresAndExceptions.map((r) => `- ${r}`),
    '',
    'ENFORCEMENT',
    p.enforcement,
    '',
    'COMPLAINT OR APPEAL ROUTE',
    p.complaintRoute,
    '',
    'RELATED POLICIES',
    p.relatedPolicyIds.join(', '),
    '',
    'DRAFTING & LEGAL REVIEW NOTICE',
    DRAFTING_REVIEW_NOTICE,
  ].join('\n');
}
