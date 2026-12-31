export interface ServiceCategoryDef {
  id: string;
  title: string;
  filterKey: string;
  description: string;
  policyNote?: string;
}

export const WORKSPACE_CAPABILITIES = [
  'Create and manage your client account securely',
  'Post and manage structured task requests',
  'Review available proposals and task briefs',
  'Track active task progress and milestones',
  'Communicate through TASKPAY CONNECT where enabled',
  'Review submitted deliverables before confirmation',
  'Monitor payments, confirmations, and transaction history',
  'Access approved digital services configured for your account',
  'Watch available educational and approved video content',
  'Submit moderated reviews and private complaints',
] as const;

export const HOW_IT_WORKS_STEPS = [
  {
    number: '01',
    title: 'Create Your Account',
    description:
      'Register using Google or email and provide the required client details to set up your profile.',
  },
  {
    number: '02',
    title: 'Verify Your Account',
    description:
      'Verify your email address before workplace access. Open the verification email sent to your inbox, click the confirmation link, then return and refresh your session.',
  },
  {
    number: '03',
    title: 'Access Your Client Workplace',
    description:
      'Complete onboarding to explore available services, published tasks, approved videos, and account features.',
  },
  {
    number: '04',
    title: 'Manage Your Tasks',
    description:
      'Create task requests with clear descriptions, requirements, deadlines, and supporting attachments.',
  },
  {
    number: '05',
    title: 'Follow Progress',
    description:
      'Review proposals, track assignments, communicate privately where enabled, and monitor submitted work.',
  },
  {
    number: '06',
    title: 'Review and Complete',
    description:
      'Inspect submitted deliverables carefully, request corrections where applicable, and confirm completion.',
  },
  {
    number: '07',
    title: 'Manage Payments',
    description:
      'View applicable charges, server-verified payment confirmations, and your complete transaction history.',
  },
] as const;

export const SERVICE_CATEGORIES: ServiceCategoryDef[] = [
  {
    id: 'academic-assistance',
    title: 'Academic Assistance',
    filterKey: 'Academic',
    description:
      'Study explanations, citation formatting, proofreading, and structured research guidance.',
    policyNote: 'Subject to academic integrity rules',
  },
  {
    id: 'research-analysis',
    title: 'Research and Analysis',
    filterKey: 'Research',
    description:
      'Structured literature summaries, market scans, comparative tables, and documented data insights.',
  },
  {
    id: 'data-entry',
    title: 'Data Entry and Spreadsheets',
    filterKey: 'Data',
    description:
      'Clean spreadsheet organization, structured data capture, validation checks, and formula summaries.',
  },
  {
    id: 'document-formatting',
    title: 'Document Formatting and Editing',
    filterKey: 'Document',
    description:
      'Professional layout styling, grammar proofreading, report structuring, and export-ready documents.',
  },
  {
    id: 'transcription-subtitling',
    title: 'Transcription and Subtitling',
    filterKey: 'Transcription',
    description:
      'Accurate audio-to-text transcripts, timestamped speaker notes, and clear video caption files.',
  },
  {
    id: 'digital-content',
    title: 'Digital Content Services',
    filterKey: 'Content',
    description:
      'Clear informational copywriting, web article drafting, product descriptions, and content summaries.',
  },
  {
    id: 'design-presentations',
    title: 'Design and Presentations',
    filterKey: 'Design',
    description:
      'Polished slide decks, visual report layouts, clean diagrams, and presentation formatting.',
  },
  {
    id: 'technical-web',
    title: 'Technical and Web Services',
    filterKey: 'Technical',
    description:
      'Website updates, form testing, structured QA reviews, troubleshooting, and digital tooling support.',
  },
  {
    id: 'surveys-field',
    title: 'Surveys and Field Support',
    filterKey: 'Survey',
    description:
      'Authorized questionnaire design, structured feedback collection, and organized field reporting.',
  },
  {
    id: 'general-digital',
    title: 'General Digital Services',
    filterKey: 'General',
    description:
      'Flexible online administrative support and custom digital requests scoped with clear briefs.',
  },
];

export const PAYMENT_SECURITY_POINTS = [
  {
    title: 'Paystack-Supported Processing',
    description: 'Eligible service payments use Paystack payment channels configured for your supported currency.',
  },
  {
    title: 'Clear Prices Before Payment',
    description: 'Applicable fees, plan rates, and activation charges (when enabled) are displayed clearly before checkout.',
  },
  {
    title: 'Server-Side Verification',
    description: 'Payment references are confirmed strictly on the server via Paystack APIs—never from browser callbacks alone.',
  },
  {
    title: 'Status Confirmations',
    description: 'Track pending, verified, processing, paid, or rejected transaction statuses directly inside your workspace.',
  },
  {
    title: 'Transparent Transaction History',
    description: 'Every confirmed entry records a reference code, currency, amount, timestamp, and clear description.',
  },
  {
    title: 'Refund & Cancellation Procedures',
    description: 'Submit eligible duplicate, failed, or disputed charge reviews through our tracked support ticket desk.',
  },
  {
    title: 'Secure Account Authentication',
    description: 'Email verification, strong password requirements, Google sign-in, and role-isolated database rules.',
  },
  {
    title: 'Appropriate Audit Records',
    description: 'Sensitive administrative actions and status changes are recorded in immutable audit logs for accountability.',
  },
] as const;

export const WHY_CHOOSE_FEATURES = [
  {
    title: 'Structured task management',
    description: 'Organize requests with clear briefs, deadlines, attachments, and defined review stages.',
  },
  {
    title: 'Secure account access',
    description: 'Protected by Firebase Authentication, mandatory email verification, and isolated private records.',
  },
  {
    title: 'Transparent payment records',
    description: 'Every transaction shows its exact reference ID, currency, status, and timestamp in one ledger.',
  },
  {
    title: 'Real-time updates',
    description: 'Stay informed as task statuses, ticket replies, verification steps, and payment confirmations change.',
  },
  {
    title: 'Reliable customer support',
    description: 'Reach authorized support personnel through private tickets or directly via support@taskpay.com.',
  },
  {
    title: 'Clear platform policies',
    description: 'Accessible terms, privacy, payment, academic integrity, video viewing, and dispute resolution rules.',
  },
  {
    title: 'Client-controlled workspace',
    description: 'Manage your profile, preferences, reviews, notifications, and active requests from one portal.',
  },
  {
    title: 'Account and activity history',
    description: 'Review your full history of completed items, submissions, support tickets, and account updates.',
  },
] as const;

export const HOME_FAQ_ITEMS = [
  {
    q: 'What is TASKPAY.COM?',
    a: 'TASKPAY.COM is a client-focused digital platform where registered clients manage task requests, explore approved digital and video services, communicate privately where enabled, monitor payment records, and reach customer support from one secure workspace.',
  },
  {
    q: 'How do I create an account?',
    a: 'Click "Get an Account" or "Get Started" anywhere on the homepage to open the unified client registration page. You can register with Google or provide your full legal name, email address, phone number, country, username, and a strong password.',
  },
  {
    q: 'Can I register with Google?',
    a: 'Yes. Select "Continue with Google" on the registration or sign-in page to create and access your client account using your verified Google identity.',
  },
  {
    q: 'Why must I verify my email?',
    a: 'Email verification protects your account, ensures important payment and support notifications reach you, and enforces ownership security before accessing your workplace or submitting tasks, reviews, or tickets.',
  },
  {
    q: 'How do I access my client workplace?',
    a: 'Sign in through the unified login portal with your verified email or Google account. New client accounts complete a short onboarding flow once, and returning clients are routed straight to their dashboard.',
  },
  {
    q: 'How do I post a task?',
    a: 'Sign in to your client workplace to explore available task services and submit structured requests including titles, clear descriptions, requirements, deadlines, and supporting attachments.',
  },
  {
    q: 'How do proposals and task progress work?',
    a: 'Where marketplace workflows apply, published requests progress through structured stages—from brief review and active progress to deliverable submission, correction requests where needed, and final completion confirmation.',
  },
  {
    q: 'How do video services work?',
    a: 'Authorized educational, informational, or approved sponsored videos appear with descriptions, durations, and viewing requirements. Rewards or compensation apply only to genuine, authorized, and legally permitted campaigns after full verification; earnings are never guaranteed.',
  },
  {
    q: 'How do premium services work?',
    a: 'Optional premium memberships provide expanded account limits and priority support options. All active prices, billing cycles, and any administrator-configured activation fees are displayed clearly before payment and follow transparent cancellation and refund policies.',
  },
  {
    q: 'How are payments processed?',
    a: 'Eligible service payments are supported through Paystack and verified strictly on the server against official transaction references. Browser callbacks alone never confirm payment or credit balances. Every confirmed entry appears in your transaction history.',
  },
  {
    q: 'How can I contact support?',
    a: 'Visit the Contact Support page, email support@taskpay.com for general or pre-login inquiries, or sign in to open a private tracked ticket inside the Reviews & Support section of your workspace.',
  },
  {
    q: 'How do I submit a complaint?',
    a: 'Signed-in clients can submit a private complaint under Reviews & Support → Complaints & Tickets, selecting a category, priority, and attaching supporting details or reference codes. Unresolved concerns can be escalated or appealed under our Dispute Resolution Policy.',
  },
] as const;
