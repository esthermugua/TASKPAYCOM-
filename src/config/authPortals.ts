import type { UserRole } from './brand';

export type AuthPortalId = 'client' | 'staff' | 'super_admin';

export interface AuthPortalFeature {
  title: string;
  description: string;
}

export interface AuthPortalConfig {
  id: AuthPortalId;
  route: string;
  label: string;
  shortLabel: string;
  eyebrow: string;
  heroHeadline: string;
  heroDescription: string;
  welcomeTitle: string;
  welcomeSubtitle: string;
  features: AuthPortalFeature[];
  allowRegistration: boolean;
  allowedRoles: UserRole[];
  restrictionNote: string;
  primaryButtonLabel: string;
  showGoogleAuth: boolean;
}

export const AUTH_PORTALS: Record<AuthPortalId, AuthPortalConfig> = {
  client: {
    id: 'client',
    route: '/login',
    label: 'Client Portal',
    shortLabel: 'Client Login',
    eyebrow: 'Client Workspace Access',
    heroHeadline: 'Manage your digital tasks, services, and payments with clarity.',
    heroDescription:
      'One secure TASKPAY.COM client workspace to submit requests, track task progress, review approved videos, communicate directly, and monitor verified payment records.',
    welcomeTitle: 'Welcome Back',
    welcomeSubtitle:
      'Sign in with Google or your registered email to access your Client Workplace.',
    features: [
      {
        title: 'Verified Client Identity',
        description: 'Protected Firebase sign-in with mandatory email verification before access.',
      },
      {
        title: 'Task & Progress Tracking',
        description: 'Follow requests, deliverables, approvals, and updates from one workspace.',
      },
      {
        title: 'Transparent Payment Records',
        description: 'Server-verified Paystack payment status, receipts, and wallet history.',
      },
      {
        title: 'Dedicated Client Support',
        description: 'Submit inquiries, track resolutions, and review platform policies anytime.',
      },
    ],
    allowRegistration: true,
    allowedRoles: ['client', 'staff', 'admin', 'super_admin'],
    restrictionNote:
      'Account type and permissions are verified strictly against the authorized Firestore role registry.',
    primaryButtonLabel: 'Sign In',
    showGoogleAuth: true,
  },
  staff: {
    id: 'staff',
    route: '/staff/login',
    label: 'Staff Portal',
    shortLabel: 'Staff Login',
    eyebrow: 'Authorized Staff Operations',
    heroHeadline: 'Operational precision inside a role-isolated staff workplace.',
    heroDescription:
      'Review assigned queues, support client inquiries, moderate published reviews, and coordinate campaign workflows with full accountability and audit logging.',
    welcomeTitle: 'Welcome Back',
    welcomeSubtitle:
      'Sign in with your authorized staff account to enter the Staff Workplace.',
    features: [
      {
        title: 'Role-Gated Permissions',
        description: 'Access is granted exclusively to verified Staff and Administrator accounts.',
      },
      {
        title: 'Support & Queue Management',
        description: 'Respond to tickets, review submissions, and track escalations efficiently.',
      },
      {
        title: 'Immutable Audit Trails',
        description: 'Every operational update is recorded against your verified staff identity.',
      },
      {
        title: 'Invite-Only Provisioning',
        description: 'Self-registration is disabled. Roles are issued by Super Administrators.',
      },
    ],
    allowRegistration: false,
    allowedRoles: ['staff', 'admin', 'super_admin'],
    restrictionNote:
      'Staff login is restricted to invited operational accounts. Public self-registration is disabled.',
    primaryButtonLabel: 'Sign In to Staff Workplace',
    showGoogleAuth: true,
  },
  super_admin: {
    id: 'super_admin',
    route: '/super-admin/login',
    label: 'Super Administrator Portal',
    shortLabel: 'Super Admin Login',
    eyebrow: 'Executive Governance Console',
    heroHeadline: 'Centralized oversight, security governance, and financial control.',
    heroDescription:
      'Administer platform configuration, team roles, commercial rules, Paystack oversight, legal policies, and organization-wide audit logs from a strictly protected console.',
    welcomeTitle: 'Welcome Back',
    welcomeSubtitle:
      'Authenticate with your verified Super Administrator identity to continue.',
    features: [
      {
        title: 'Executive Registry Enforcement',
        description: 'Identity is verified strictly against trusted Firestore admin records.',
      },
      {
        title: 'Organization & Role Control',
        description: 'Issue or revoke authorized Staff and Admin invitations with scoped permissions.',
      },
      {
        title: 'Financial & Policy Oversight',
        description: 'Govern commercial pricing, payout approvals, and published legal policies.',
      },
      {
        title: 'Full Security Auditability',
        description: 'Monitor login events, privileged mutations, and system access logs.',
      },
    ],
    allowRegistration: false,
    allowedRoles: ['super_admin'],
    restrictionNote:
      'Super Administrator access requires verified executive authorization. Self-registration is disabled.',
    primaryButtonLabel: 'Sign In as Super Admin',
    showGoogleAuth: true,
  },
};

export const AUTH_PORTAL_LIST: AuthPortalConfig[] = [
  AUTH_PORTALS.client,
  AUTH_PORTALS.staff,
  AUTH_PORTALS.super_admin,
];

export function resolveAuthPortal(pathname: string, search: string): AuthPortalId {
  const cleanPath = pathname.replace(/\/+$/, '').toLowerCase();
  if (cleanPath === '/super-admin/login') return 'super_admin';
  if (cleanPath === '/staff/login' || cleanPath === '/admin/login') return 'staff';
  const params = new URLSearchParams(search);
  const param = (params.get('portal') || '').toLowerCase();
  if (param === 'super_admin' || param === 'super-admin') return 'super_admin';
  if (param === 'staff' || param === 'admin') return 'staff';
  return 'client';
}
