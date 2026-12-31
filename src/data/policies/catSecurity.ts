import type { ClientPolicySeed } from './types';

export const CATEGORY_F_SECURITY: ClientPolicySeed[] = [
  {
    id: 'TP-SEC-063',
    slug: 'information-security',
    title: 'Information Security Policy',
    category: 'Security & Data',
    summary: 'Outlines administrative, technical, and access-control safeguards protecting TASKPAY.COM infrastructure and Client records.',
    keywords: ['information security', 'cybersecurity', 'encryption', 'rbac', 'safeguards'],
    purpose: 'To establish security governance protecting the confidentiality, integrity, and availability of platform systems and Client data.',
    scope: 'Applies to all platform applications, databases, API routes, file storage, staff accounts, and administrative workflows.',
    definitions: [
      'Least Privilege: Granting users and staff only the minimum access required for their authorized responsibilities.',
      'Role-Based Access Control (RBAC): Enforced permissions separating Client, Staff, and Super Administrator capabilities.',
    ],
    provisions: [
      'TASKPAY.COM uses encrypted transport (HTTPS/TLS), authenticated cloud databases, and strict server-side and database security rules.',
      'Client, Staff, and Super Administrator permissions remain strictly isolated; Clients can access only their own authorized records.',
      'Sensitive credentials, API secrets, and payment verification keys remain restricted to protected server-side environments.',
      'Security controls are reviewed periodically and updated as operational threats evolve; however, no online system can guarantee absolute immunity from every risk.',
    ],
    clientResponsibilities: [
      'Access TASKPAY.COM only via official domains and updated, malware-free browsers or devices.',
    ],
    platformResponsibilities: [
      'Enforce authenticated access controls, audit privileged actions, and patch identified vulnerabilities promptly.',
    ],
    proceduresAndExceptions: [
      'Emergency maintenance or temporary containment measures may occur when protecting active security integrity.',
    ],
    enforcement: 'Unauthorized probing, exploitation, or disruption of security controls triggers immediate termination and lawful escalation.',
    complaintRoute: 'Report suspected security issues immediately to support@taskpay.com.',
    relatedPolicyIds: ['TP-SEC-064', 'TP-SEC-065', 'TP-SEC-066', 'TP-SEC-069'],
    legalReviewStatus: 'legal_review_recommended',
  },
  {
    id: 'TP-SEC-064',
    slug: 'data-protection',
    title: 'Personal Data Protection Policy',
    category: 'Security & Data',
    summary: 'Sets data protection principles referencing applicable Kenyan law, including the Data Protection Act, 2019.',
    keywords: ['data protection', 'personal data', 'kenya', 'dpa 2019', 'privacy principles'],
    purpose: 'To govern lawful, transparent, and proportionate processing of Client personal data on TASKPAY.COM.',
    scope: 'Applies to all personal information collected, stored, reviewed, or transferred in connection with Client accounts and services.',
    definitions: [
      'Personal Data: Information relating to an identified or identifiable individual, such as name, email, phone number, verification records, or transaction history.',
      'Data Processing: Collecting, recording, storing, consulting, transmitting, or deleting personal data.',
    ],
    provisions: [
      'Data handling follows core principles reflected in the Kenyan Data Protection Act, 2019: lawfulness, fairness, transparency, purpose limitation, data minimization, accuracy, storage limitation, and security.',
      'Personal data is processed to operate accounts, fulfill service requests, process verified payments, deliver support, prevent fraud, and comply with lawful obligations.',
      'TASKPAY.COM does not sell Client personal data to third-party data brokers.',
      'Cross-border cloud infrastructure processing relies on reputable providers operating appropriate contractual and technical safeguards.',
    ],
    clientResponsibilities: [
      'Keep your contact details accurate and avoid uploading unnecessary sensitive third-party data.',
    ],
    platformResponsibilities: [
      'Protect personal data against unauthorized disclosure, review legal obligations carefully, and respect verified Client privacy requests.',
    ],
    proceduresAndExceptions: [
      'Statutory compliance checks and attorney review are recommended prior to commercial expansion requiring formal regulatory registrations.',
    ],
    enforcement: 'Unauthorized staff access or improper data sharing triggers disciplinary and legal remedies.',
    complaintRoute: 'Submit data protection inquiries or requests to support@taskpay.com referencing TP-SEC-064.',
    relatedPolicyIds: ['TP-GEN-002', 'TP-SEC-067', 'TP-SEC-068', 'TP-SEC-070'],
    legalReviewStatus: 'legal_review_recommended',
  },
  {
    id: 'TP-SEC-065',
    slug: 'password-account-security',
    title: 'Password and Client Account Security Policy',
    category: 'Security & Data',
    summary: 'Details strong password hygiene, verified recovery flows, session management, and account protection duties.',
    keywords: ['password', 'account security', 'google sign-in', 'logout', 'recovery'],
    purpose: 'To help Clients keep their login credentials and active workspace sessions secure.',
    scope: 'Applies to all Client accounts authenticated via email/password or Google Sign-In.',
    definitions: [
      'Credential Compromise: Unauthorized disclosure, reuse, phishing, or theft of account login credentials.',
    ],
    provisions: [
      'Clients should choose strong, unique passwords not reused on other websites.',
      'Password resets use authenticated Firebase email reset links sent solely to the registered verified email address.',
      'TASKPAY.COM staff will never ask for your password, Google account code, or one-time verification PIN.',
      'Always sign out explicitly when finishing sessions on shared, public, or workplace computers.',
    ],
    clientResponsibilities: [
      'Safeguard login devices, verify reset emails originate from official senders, and change passwords immediately if compromise is suspected.',
    ],
    platformResponsibilities: [
      'Use managed identity authentication rather than storing plaintext passwords and protect recovery workflows.',
    ],
    proceduresAndExceptions: [
      'Repeated failed login attempts may trigger temporary protective throttling to block brute-force guessing.',
    ],
    enforcement: 'Knowingly sharing credentials with third parties invalidates disputed access claims.',
    complaintRoute: 'Report suspected password compromise immediately via Forgot Password and support@taskpay.com.',
    relatedPolicyIds: ['TP-SEC-063', 'TP-SEC-066', 'TP-GEN-009'],
    legalReviewStatus: 'approved_operational',
  },
  {
    id: 'TP-SEC-066',
    slug: 'unauthorized-access',
    title: 'Unauthorized Access Policy',
    category: 'Security & Data',
    summary: 'Prohibits accessing another account, bypassing permissions, credential stuffing, or tampering with protected portals.',
    keywords: ['unauthorized access', 'hacking', 'breach', 'permission bypass', 'account takeover'],
    purpose: 'To prohibit unauthorized entry into Client accounts, Staff portals, Super Administrator dashboards, or backend systems.',
    scope: 'Applies to all users, visitors, former users, and automated clients interacting with TASKPAY.COM.',
    definitions: [
      'Unauthorized Access: Any attempt to view, alter, download, or execute actions inside accounts, portals, or records without valid permission.',
    ],
    provisions: [
      'Accessing another Client workspace, attempting staff or Super Admin portal intrusion, or exploiting API routes is strictly prohibited.',
      'Role boundaries are enforced server-side and in Firestore security rules; client-side URL manipulation grants no elevated privileges.',
      'Suspected account takeovers may trigger immediate session suspension and identity re-verification.',
      'Clients discovering accidental exposure of unauthorized records must stop viewing and notify support immediately.',
    ],
    clientResponsibilities: [
      'Report unfamiliar login alerts, altered profile settings, or unexpected support messages immediately.',
    ],
    platformResponsibilities: [
      'Contain suspected unauthorized sessions rapidly and maintain security audit trails.',
    ],
    proceduresAndExceptions: [
      'Locked compromised accounts reopen only after verified ownership confirmation under TP-GEN-008.',
    ],
    enforcement: 'Deliberate unauthorized access attempts trigger permanent bans and potential referral to relevant authorities.',
    complaintRoute: 'Alert security urgently at support@taskpay.com with subject “Unauthorized Access”.',
    relatedPolicyIds: ['TP-SEC-063', 'TP-SEC-065', 'TP-SEC-069', 'TP-SUP-078'],
    legalReviewStatus: 'legal_review_recommended',
  },
  {
    id: 'TP-SEC-067',
    slug: 'data-retention-deletion',
    title: 'Data Retention and Deletion Policy',
    category: 'Security & Data',
    summary: 'Explains how account records, financial ledgers, support logs, and attachments are retained, archived, or deleted.',
    keywords: ['data retention', 'deletion', 'archival', 'closure', 'statutory retention'],
    purpose: 'To ensure Client data is retained only as long as legitimately necessary for operations, security, or legal compliance.',
    scope: 'Applies to profile data, files, messages, financial ledgers, audit logs, and policy acceptance records.',
    definitions: [
      'Retention Period: Duration for which specific record categories remain stored based on operational, dispute, or statutory obligations.',
    ],
    provisions: [
      'Profile and operational records are kept while an account remains active and archived appropriately following closure.',
      'Financial transaction ledgers, tax-relevant receipts, fraud investigations, policy acceptance records, and immutable audit logs may remain retained longer where required for legal compliance, accounting, or dispute defense.',
      'Clients may request deletion of non-essential personal data subject to lawful retention exceptions.',
      'Deletion requests are confirmed after verifying identity to prevent malicious erasure.',
    ],
    clientResponsibilities: [
      'Export any personal deliverable copies or statements you wish to retain prior to requesting account closure.',
    ],
    platformResponsibilities: [
      'Handle verified erasure requests fairly and explain clearly if specific financial or audit records must be retained by law.',
    ],
    proceduresAndExceptions: [
      'Accounts with open disputes, pending withdrawals, or active investigations complete resolution before final closure.',
    ],
    enforcement: 'Improper premature destruction of audited records by staff is strictly prohibited.',
    complaintRoute: 'Submit data retention or deletion requests to support@taskpay.com.',
    relatedPolicyIds: ['TP-GEN-002', 'TP-SEC-064', 'TP-SEC-070', 'TP-SUP-077'],
    legalReviewStatus: 'legal_review_recommended',
  },
  {
    id: 'TP-SEC-068',
    slug: 'third-party-services',
    title: 'Third-Party Services Policy',
    category: 'Security & Data',
    summary: 'Discloses reliance on integrated cloud, identity, email, analytics, and payment service providers.',
    keywords: ['third-party', 'firebase', 'paystack', 'gmail', 'subprocessors', 'external links'],
    purpose: 'To keep Clients informed about external infrastructure providers supporting core TASKPAY.COM functionality.',
    scope: 'Applies to third-party APIs, authentication, cloud hosting, storage, payment gateways, and linked external sites.',
    definitions: [
      'Service Provider: An authorized external vendor performing specialized infrastructure or payment functions on behalf of TASKPAY.COM.',
    ],
    provisions: [
      'TASKPAY.COM operates using trusted external services including Google Cloud / Firebase (authentication, database, hosting), Paystack (payment processing), and authorized email services.',
      'External websites linked from campaigns, deliverables, or documentation operate under their own independent terms and privacy policies.',
      'TASKPAY.COM selects providers offering appropriate security posture but cannot control third-party downtime or external policy revisions.',
      'Authorized service providers receive only the minimum data needed to execute their assigned service function.',
    ],
    clientResponsibilities: [
      'Exercise caution when following external links and review third-party checkout terms carefully.',
    ],
    platformResponsibilities: [
      'Keep key third-party integrations updated and disclose material additions affecting personal data processing.',
    ],
    proceduresAndExceptions: [
      'Temporary third-party outages are communicated on relevant workspace notices where feasible.',
    ],
    enforcement: 'Attempting to exploit third-party webhooks or API keys breaches TP-SEC-063.',
    complaintRoute: 'Inquire about integrated processors via support@taskpay.com.',
    relatedPolicyIds: ['TP-GEN-002', 'TP-FIN-048', 'TP-SEC-064'],
    legalReviewStatus: 'legal_review_recommended',
  },
  {
    id: 'TP-SEC-069',
    slug: 'security-incident-reporting',
    title: 'Security Incident Reporting Policy',
    category: 'Security & Data',
    summary: 'Establishes reporting channels, triage, containment, and notification principles for suspected security incidents.',
    keywords: ['security incident', 'data breach', 'vulnerability', 'incident response', 'reporting'],
    purpose: 'To enable rapid reporting, containment, and transparent response if a security vulnerability or data incident occurs.',
    scope: 'Applies to all Clients, staff, administrators, and researchers identifying suspected platform security risks.',
    definitions: [
      'Security Incident: Any suspected or confirmed event threatening data confidentiality, integrity, system availability, or unauthorized access.',
    ],
    provisions: [
      'Clients suspecting unauthorized activity, phishing impersonating TASKPAY.COM, or exposed data should report promptly to support@taskpay.com.',
      'Authorized teams triage reports, preserve forensic evidence, contain affected access paths, and remediate verified defects.',
      'Where a confirmed personal data breach creates material risk under applicable law, affected Clients and appropriate authorities will be notified in accordance with statutory requirements.',
      'Good-faith vulnerability reporters must avoid accessing, modifying, or publishing other Clients’ private records.',
    ],
    clientResponsibilities: [
      'Supply relevant URLs, timestamps, or anonymized screenshots when reporting suspected incidents.',
    ],
    platformResponsibilities: [
      'Acknowledge legitimate security alerts responsibly and coordinate remediation securely.',
    ],
    proceduresAndExceptions: [
      'Malicious extortion or destructive testing is not protected under good-faith reporting.',
    ],
    enforcement: 'Exploiting discovered vulnerabilities instead of reporting them violates TP-SEC-066.',
    complaintRoute: 'Report incidents directly to support@taskpay.com with subject “Security Incident”.',
    relatedPolicyIds: ['TP-SEC-063', 'TP-SEC-066', 'TP-SUP-079'],
    legalReviewStatus: 'legal_review_recommended',
  },
  {
    id: 'TP-SEC-070',
    slug: 'client-privacy-rights',
    title: 'Client Privacy Rights Policy',
    category: 'Security & Data',
    summary: 'Explains how Clients may exercise access, correction, objection, portability, and deletion rights under applicable principles.',
    keywords: ['privacy rights', 'access data', 'correction', 'deletion', 'consent', 'dpa 2019'],
    purpose: 'To provide clear instructions for Clients seeking to exercise personal data rights referenced in the Kenyan Data Protection Act, 2019.',
    scope: 'Applies to all verified Clients requesting information or changes concerning their personal data.',
    definitions: [
      'Data Subject Request: A formal Client request regarding access, correction, erasure, restriction, objection, or withdrawal of optional consent.',
    ],
    provisions: [
      'Subject to identity verification and statutory exemptions, Clients may request access to personal data held about them.',
      'Clients may request correction of inaccurate profile records, withdrawal of optional marketing consent, or deletion of eligible non-essential data.',
      'Certain requests may be partially declined or deferred where retention is required for financial auditing, fraud defense, active disputes, or lawful obligations.',
      'Where a Client believes privacy rights remain unresolved, applicable law may permit escalating to Kenya’s Office of the Data Protection Commissioner (ODPC).',
    ],
    clientResponsibilities: [
      'Submit clear requests from your verified account email and cooperate with identity checks.',
    ],
    platformResponsibilities: [
      'Respond within reasonable timeframes consistent with applicable statutory guidance and explain any partial exemption honestly.',
    ],
    proceduresAndExceptions: [
      'Routine profile updates can often be completed directly inside Client Account Settings.',
    ],
    enforcement: 'Bad-faith requests targeting another person’s records are refused to safeguard privacy.',
    complaintRoute: 'Send privacy rights requests to support@taskpay.com referencing TP-SEC-070.',
    relatedPolicyIds: ['TP-GEN-002', 'TP-SEC-064', 'TP-SEC-067'],
    legalReviewStatus: 'legal_review_recommended',
  },
];
