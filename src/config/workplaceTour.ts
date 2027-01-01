import type { ClientTab } from '../components/client/ClientShell';

export const WELCOME_POPUP_TITLE = 'Welcome to TASKPAY.COM!';

export const WELCOME_POPUP_PARAGRAPHS = [
  'Congratulations! Your client registration has been successfully reviewed and approved.',
  'Your client workplace is now active, and you can begin exploring the services and tools available to you.',
  'We are delighted to have you as part of TASKPAY.COM.',
] as const;

export const JOB_WORKFLOW_STAGES = [
  'Posted job',
  'Proposal submission',
  'Proposal acceptance',
  'Job start',
  'Work submission',
  'Review and approval',
  'Completion',
] as const;

export interface WorkplaceTourStep {
  step: number;
  id: string;
  title: string;
  subtitle: string;
  targetTab: ClientTab;
  targetSelector: string;
  summary: string;
  highlights: string[];
  workflowStages?: readonly string[];
  secondaryAction?: {
    label: string;
    tab: ClientTab;
  };
}

export const WORKPLACE_TOUR_STEPS: readonly WorkplaceTourStep[] = [
  {
    step: 1,
    id: 'client_dashboard',
    title: 'Client Dashboard',
    subtitle: 'Your central overview and account summary',
    targetTab: 'dashboard',
    targetSelector: '[data-tour-id="nav-dashboard"]',
    summary:
      'Start here every time you sign in to see your account summary, live updates, notifications, and quick links to your active workplace tools.',
    highlights: [
      'Account summary and current tier overview',
      'Recent activities and account updates',
      'Quick navigation into workplace sections',
    ],
  },
  {
    step: 2,
    id: 'my_workplace',
    title: 'My Workplace',
    subtitle: 'Access tasks, active work, and ongoing records',
    targetTab: 'videos',
    targetSelector: '[data-tour-id="nav-videos"]',
    summary:
      'Use your workplace area to view available campaigns, manage active requests, and keep track of your ongoing work records in one place.',
    highlights: [
      'Access available client workplace tasks and queues',
      'Manage your ongoing activities and records',
      'Monitor active participation and progress',
    ],
    secondaryAction: {
      label: 'Open Academic Requests',
      tab: 'academic_requests',
    },
  },
  {
    step: 3,
    id: 'post_a_job',
    title: 'Post a Job',
    subtitle: 'Submit new requests with clear instructions',
    targetTab: 'academic_requests',
    targetSelector: '[data-tour-id="nav-academic_requests"]',
    summary:
      'Create and manage work requests from My Academic Requests. Add a clear title and description, detailed instructions, and any supporting files before submitting.',
    highlights: [
      'Create a new work or service request',
      'Provide title, description, and detailed instructions',
      'Attach supporting documents and submit securely',
    ],
  },
  {
    step: 4,
    id: 'track_your_jobs',
    title: 'Track Your Jobs',
    subtitle: 'Follow every stage from posting to completion',
    targetTab: 'history',
    targetSelector: '[data-tour-id="nav-history"]',
    summary:
      'Monitor progress and review your completed records here. TASKPAY.COM organizes work requests through seven clear stages:',
    highlights: [
      'Check live status updates and history records',
      'Review completed submissions and approvals',
      'Keep full visibility over each stage of your request',
    ],
    workflowStages: JOB_WORKFLOW_STAGES,
    secondaryAction: {
      label: 'View My Requests',
      tab: 'academic_requests',
    },
  },
  {
    step: 5,
    id: 'payments_transactions',
    title: 'Payments and Transactions',
    subtitle: 'Wallet activity, confirmations, and receipts',
    targetTab: 'wallet',
    targetSelector: '[data-tour-id="nav-wallet"]',
    summary:
      'Review your wallet balance, client payments, activation charges where applicable, transaction history, confirmations, and available receipts.',
    highlights: [
      'View transaction history and payout confirmations',
      'Review deposits and membership activation charges where applicable',
      'Keep track of available receipts and financial records',
    ],
    secondaryAction: {
      label: 'Open Deposits',
      tab: 'deposits',
    },
  },
  {
    step: 6,
    id: 'messages_support',
    title: 'Messages and Support',
    subtitle: 'Notifications, updates, and direct assistance',
    targetTab: 'support',
    targetSelector: '[data-tour-id="nav-support"]',
    summary:
      'Check important account alerts in Notifications, read administrator updates, submit support requests, or reach TASKPAY.COM support (including WhatsApp where configured).',
    highlights: [
      'Open Notifications for important account alerts and updates',
      'Contact TASKPAY.COM support or submit a ticket',
      'Access WhatsApp support where configured by administration',
    ],
    secondaryAction: {
      label: 'Open Notifications',
      tab: 'notifications',
    },
  },
  {
    step: 7,
    id: 'my_account',
    title: 'My Account',
    subtitle: 'Profile details, security settings, and sign out',
    targetTab: 'profile',
    targetSelector: '[data-tour-id="nav-profile"]',
    summary:
      'Manage your personal information, permitted profile updates, password and security controls, and securely sign out whenever you finish your session.',
    highlights: [
      'Update permitted personal and contact details',
      'Manage password, email, and account security settings',
      'Use the Exit button in the sidebar to sign out securely',
    ],
  },
] as const;

export const TOTAL_TOUR_STEPS = WORKPLACE_TOUR_STEPS.length;
