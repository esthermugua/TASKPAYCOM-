export const BRAND = {
  name: 'TASKPAYCOM',
  publicName: 'TASKPAY.COM',
  tagline: 'Client Task Rewards & Digital Wallet Platform',
  publicTagline: 'Work Smarter. Complete Tasks. Earn More.',
  supportEmail: 'support@taskpaycom.com',
  publicSupportEmail: 'support@taskpay.com',
  bootstrappedSuperAdminEmail: (
    (import.meta.env as Record<string, string | undefined>).VITE_SUPER_ADMIN_EMAIL || ''
  )
    .trim()
    .toLowerCase(),
  minWithdrawalUsd: 5,
} as const;

export const MEDIA = {
  heroWorkspace: '/src/assets/images/hero_taskpay_workspace_1798673078821.jpg',
  connectComms: '/src/assets/images/taskpay_connect_comms_1798673078097.jpg',
  paymentsSecurity: '/src/assets/images/taskpay_payments_security_1798673081107.jpg',
  heroWorkspaceLegacy: '/src/assets/images/hero_taskora_workspace_1798665374235.jpg',
  thumbFintech: '/src/assets/images/video_thumb_fintech_1798665373725.jpg',
  thumbEcommerce: '/src/assets/images/video_thumb_ecommerce_1798665375633.jpg',
  thumbWellness: '/src/assets/images/video_thumb_wellness_1798665373677.jpg',
  thumbMobility: '/src/assets/images/video_thumb_mobility_1798665374284.jpg',
} as const;

export type CurrencyCode = 'USD' | 'NGN' | 'KES' | 'GHS';
export type PlanTier = 'starter' | 'growth' | 'pro';
export type UserRole = 'client' | 'staff' | 'admin' | 'super_admin';
export type AccountStatus = 'active' | 'pending' | 'suspended' | 'disabled';

export const ROLE_ROUTES: Record<UserRole, string> = {
  super_admin: '/super-admin',
  admin: '/admin',
  staff: '/staff',
  client: '/client',
};

export const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  staff: 'Staff',
  client: 'Client',
};

export const DEPARTMENTS = [
  'Executive Operations',
  'Finance & Payouts',
  'Client Support',
  'Campaign QA',
  'Trust & Compliance',
] as const;

export interface PermissionDef {
  id: string;
  label: string;
  description: string;
}

export const STAFF_PERMISSIONS: PermissionDef[] = [
  { id: 'manage_support', label: 'Support & Tickets', description: 'Reply to complaints and update ticket status' },
  { id: 'moderate_reviews', label: 'Review Moderation', description: 'Publish or hide submitted client reviews' },
  { id: 'manage_tasks', label: 'Video Campaigns', description: 'Create, pause, or update sponsored video tasks' },
  { id: 'manage_finance', label: 'Finance & Payouts', description: 'Review withdrawals and verify Paystack references' },
  { id: 'view_reports', label: 'Reports & Audit', description: 'Export CSV snapshots and inspect audit trail' },
  { id: 'manage_clients', label: 'Client Directory', description: 'Search clients, change tiers, or manage client records' },
  { id: 'review_assigned_clients', label: 'Assigned Client Activations', description: 'Review, request info, activate, or reject assigned client registrations' },
  { id: 'activate_any_client', label: 'Activate Any Pending Client', description: 'Override assignment restriction to review or activate any unassigned pending client (Super Admin granted)' },
];

export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, string[]> = {
  super_admin: STAFF_PERMISSIONS.map((p) => p.id),
  admin: ['manage_support', 'moderate_reviews', 'manage_tasks', 'manage_finance', 'view_reports', 'manage_clients', 'review_assigned_clients', 'activate_any_client'],
  staff: ['manage_support', 'moderate_reviews', 'review_assigned_clients'],
  client: [],
};

export const CURRENCY_CONFIG: Record<CurrencyCode, { symbol: string; label: string; rateFromUsd: number }> = {
  USD: { symbol: '$', label: 'US Dollar', rateFromUsd: 1 },
  NGN: { symbol: '₦', label: 'Nigerian Naira', rateFromUsd: 1550 },
  KES: { symbol: 'KSh', label: 'Kenyan Shilling', rateFromUsd: 130 },
  GHS: { symbol: 'GH₵', label: 'Ghanaian Cedi', rateFromUsd: 15.2 },
};

export interface PlanSpec {
  id: PlanTier;
  name: string;
  audience: string;
  monthlyUsd: number;
  quarterlyUsd: number;
  dailyVideoLimit: number;
  rewardMultiplier: number;
  payoutWindow: string;
  supportLevel: string;
  limits: string[];
}

export const PLANS: Record<PlanTier, PlanSpec> = {
  starter: {
    id: 'starter',
    name: 'Starter',
    audience: 'For new clients getting started',
    monthlyUsd: 0,
    quarterlyUsd: 0,
    dailyVideoLimit: 5,
    rewardMultiplier: 1.0,
    payoutWindow: 'Within 48 hours',
    supportLevel: 'Standard ticket desk',
    limits: [
      '5 verified video tasks per day',
      '1.0x base campaign reward rate',
      'Bank & mobile money withdrawals via Paystack',
      'Minimum withdrawal equivalent of $5',
    ],
  },
  growth: {
    id: 'growth',
    name: 'Growth',
    audience: 'For active daily earners',
    monthlyUsd: 19,
    quarterlyUsd: 49,
    dailyVideoLimit: 15,
    rewardMultiplier: 1.4,
    payoutWindow: 'Within 24 hours',
    supportLevel: 'Priority ticket queue',
    limits: [
      '15 verified video tasks per day',
      '1.4x campaign reward multiplier',
      'Priority Paystack payout processing',
      'Access to Growth-tier sponsored campaigns',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    audience: 'For high-volume client accounts',
    monthlyUsd: 49,
    quarterlyUsd: 129,
    dailyVideoLimit: 35,
    rewardMultiplier: 1.85,
    payoutWindow: 'Same-day review',
    supportLevel: 'Dedicated account resolution',
    limits: [
      '35 verified video tasks per day',
      '1.85x campaign reward multiplier',
      'Same-day Super Admin finance review',
      'All Fintech, Mobility & Enterprise campaigns',
    ],
  },
};

export const CATEGORIES = ['Fintech', 'Commerce', 'Wellness', 'Mobility'] as const;
export type VideoCategory = (typeof CATEGORIES)[number];

export function emailToInviteId(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/@/g, '_at_')
    .replace(/\./g, '_dot_')
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 128);
}
