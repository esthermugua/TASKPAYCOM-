import type { ClientPolicySeed } from './types';

export const CATEGORY_E_REFERRAL: ClientPolicySeed[] = [
  {
    id: 'TP-REF-057',
    slug: 'referral-policy',
    title: 'Client Referral Programme Policy',
    category: 'Referrals',
    summary: 'Establishes the operational framework for the optional TASKPAY.COM Client referral programme.',
    keywords: ['referral policy', 'referral programme', 'invite clients', 'referral link'],
    purpose: 'To describe how verified Clients may voluntarily invite other prospective Clients to TASKPAY.COM.',
    scope: 'Applies to every Client participating in referral link sharing, referral tracking, or promotional referral campaigns.',
    definitions: [
      'Referring Client: An existing verified Client in good standing sharing an assigned referral code or link.',
      'Referred Client: A new, unique individual registering their first Client account via an official referral link.',
    ],
    provisions: [
      'The Client Referral Programme is optional and available exclusively to verified Clients complying with platform rules.',
      'Referral programme availability, active promotional rules, and commission structures follow live Super Administrator configuration and may change prospectively.',
      'TASKPAY.COM does not promise passive income, guaranteed referral earnings, or permanent reward rates.',
      'Referrals must promote TASKPAY.COM honestly without misleading income claims, spam, or impersonation.',
    ],
    clientResponsibilities: [
      'Use official referral links truthfully and respect applicable anti-spam and advertising standards.',
    ],
    platformResponsibilities: [
      'Track eligible referral registrations accurately inside the Client Workspace and disclose current programme terms.',
    ],
    proceduresAndExceptions: [
      'Historical referrals recorded before programme updates are reviewed under the terms active at registration where reasonably documented.',
    ],
    enforcement: 'Misleading promotion or spam breaches TP-REF-061 and may disable referral access.',
    complaintRoute: 'Raise referral programme inquiries through Reviews & Support under the Referrals category.',
    relatedPolicyIds: ['TP-REF-058', 'TP-REF-059', 'TP-REF-061', 'TP-REF-062'],
    legalReviewStatus: 'legal_review_recommended',
  },
  {
    id: 'TP-REF-058',
    slug: 'referral-eligibility',
    title: 'Referral Eligibility Policy',
    category: 'Referrals',
    summary: 'Defines who qualifies to refer and be referred under the TASKPAY.COM Client Referral Programme.',
    keywords: ['referral eligibility', 'qualifying client', 'verification', 'new account'],
    purpose: 'To clarify objective criteria determining whether both parties in a referral relationship qualify for consideration.',
    scope: 'Applies to all referral attributions submitted through referral codes or links.',
    definitions: [
      'Qualifying Activity: Any verified onboarding or platform action defined by live programme configuration.',
    ],
    provisions: [
      'Both the Referring Client and Referred Client must maintain verified, single, compliant accounts in good standing.',
      'The Referred Client must be genuinely new to TASKPAY.COM and must register directly using the official referral code or link prior to account creation.',
      'Self-referrals, duplicate accounts, shared-device synthetic signups, and retroactively claimed referral codes do not qualify.',
      'Suspended or restricted accounts are ineligible to generate new referral rewards.',
    ],
    clientResponsibilities: [
      'Ensure invited contacts understand they must complete email verification and genuine onboarding.',
    ],
    platformResponsibilities: [
      'Display referral status clearly as pending, qualified, or disqualified with summarized reasoning.',
    ],
    proceduresAndExceptions: [
      'Technical tracking issues occurring during signup may be reviewed by support when supported by verifiable evidence.',
    ],
    enforcement: 'Manipulating eligibility signals triggers disqualification under TP-REF-061.',
    complaintRoute: 'Request eligibility clarification via Reviews & Support.',
    relatedPolicyIds: ['TP-GEN-007', 'TP-REF-057', 'TP-REF-060', 'TP-REF-061'],
    legalReviewStatus: 'approved_operational',
  },
  {
    id: 'TP-REF-059',
    slug: 'referral-reward-policy',
    title: 'Referral Reward Policy',
    category: 'Referrals',
    summary: 'Explains how optional referral rewards or credits are calculated, capped, and displayed without fixed guarantees.',
    keywords: ['referral reward', 'commission', 'bonus', 'credit', 'cap'],
    purpose: 'To ensure Clients understand how referral rewards function and that rates remain configurable.',
    scope: 'Applies to all pending or credited referral rewards inside the Client Workspace.',
    definitions: [
      'Referral Reward: An optional promotional credit or commission recorded upon verified completion of qualifying activity.',
    ],
    provisions: [
      'Any active referral reward amount, percentage, currency, or account cap is determined solely by live Super Administrator configuration.',
      'Rewards are not guaranteed upon registration alone unless specifically stated in an active written promotion.',
      'Pending rewards hold no cash value and cannot be withdrawn until verified and approved under TP-REF-060.',
      'Duplicate rewards for the same Referred Client are automatically prevented by unique attribution checks.',
    ],
    clientResponsibilities: [
      'Avoid representing referral rewards to prospective Clients as guaranteed or fixed lifetime earnings.',
    ],
    platformResponsibilities: [
      'Display accurate reward status and preserve immutable ledger entries for approved credits.',
    ],
    proceduresAndExceptions: [
      'Programme changes apply prospectively and do not silently revoke already approved and settled ledger credits.',
    ],
    enforcement: 'Deceptive reward advertising leads to referral revocation and account warnings.',
    complaintRoute: 'Contact Reviews & Support regarding reward calculation questions.',
    relatedPolicyIds: ['TP-REF-057', 'TP-REF-060', 'TP-FIN-043'],
    legalReviewStatus: 'legal_review_recommended',
  },
  {
    id: 'TP-REF-060',
    slug: 'referral-commission-approval',
    title: 'Referral Commission Approval Policy',
    category: 'Referrals',
    summary: 'Outlines verification and administrative approval gates required before pending referral credits move to available balance.',
    keywords: ['referral approval', 'commission verification', 'pending referral', 'anti-fraud'],
    purpose: 'To confirm that every credited referral commission represents a legitimate, non-fraudulent referral.',
    scope: 'Applies to all qualified referrals awaiting administrative or automated compliance clearance.',
    definitions: [
      'Approval Gate: Verification confirming account uniqueness, qualifying action completion, and absence of fraud indicators.',
    ],
    provisions: [
      'Referral rewards move from pending to approved status only after passing anti-fraud checks and any required administrative review.',
      'Review timelines depend on verification queue volume and external payment settlement confirmations where applicable.',
      'Approved rewards are credited once via immutable ledger entry linked to the referral record ID.',
      'Administrators may request clarifying details if unusual cluster signup patterns appear.',
    ],
    clientResponsibilities: [
      'Keep your account verified and respond cooperatively to compliance inquiries during review.',
    ],
    platformResponsibilities: [
      'Record approval or rejection decisions with timestamps and clear status explanations.',
    ],
    proceduresAndExceptions: [
      'Rejected referral commissions are documented so Clients may submit an appeal under TP-SUP-073 if eligible.',
    ],
    enforcement: 'Pressuring staff or submitting fabricated proof to force commission approval violates TP-GEN-004.',
    complaintRoute: 'Inquire about pending referral approvals via Reviews & Support.',
    relatedPolicyIds: ['TP-REF-058', 'TP-REF-059', 'TP-REF-061', 'TP-SUP-073'],
    legalReviewStatus: 'approved_operational',
  },
  {
    id: 'TP-REF-061',
    slug: 'referral-fraud-abuse',
    title: 'Referral Fraud and Abuse Policy',
    category: 'Referrals',
    summary: 'Prohibits self-referrals, duplicate accounts, bot signups, spam marketing, and brand impersonation.',
    keywords: ['referral fraud', 'self referral', 'spam', 'fake accounts', 'impersonation'],
    purpose: 'To preserve programme fairness and protect platform reputation against deceptive or automated referral abuse.',
    scope: 'Applies to all Clients sharing referral links or generating referral attributions.',
    definitions: [
      'Referral Abuse: Any deceptive practice intended to manufacture artificial referrals, mislead prospective Clients, or bypass eligibility checks.',
    ],
    provisions: [
      'Self-referrals using secondary emails, VPN masking, alternate phones, or fake identities are strictly forbidden.',
      'Unsolicited bulk messaging (SMS, WhatsApp, or email spam), misleading job ads, and unauthorized paid search bidding on TASKPAY.COM trademarks are prohibited.',
      'Clients must never falsely claim to be official employees, recruiters, or spokespersons of TASKPAY.COM.',
      'Coordinated signup rings designed solely to harvest promotional credits will be disqualified.',
    ],
    clientResponsibilities: [
      'Share referrals organically and disclose honestly that you are using a Client referral link.',
    ],
    platformResponsibilities: [
      'Detect anomalous referral clusters objectively and document evidence supporting fraud flags.',
    ],
    proceduresAndExceptions: [
      'Legitimate households sharing a network connection may verify distinct identities through support if flagged mistakenly.',
    ],
    enforcement: 'Confirmed referral abuse triggers reward forfeiture, referral privilege suspension, and potential account termination.',
    complaintRoute: 'Appeal mistaken fraud flags through TP-SUP-073.',
    relatedPolicyIds: ['TP-GEN-004', 'TP-REF-058', 'TP-REF-062', 'TP-SUP-078'],
    legalReviewStatus: 'legal_review_recommended',
  },
  {
    id: 'TP-REF-062',
    slug: 'referral-cancellation',
    title: 'Referral Cancellation Policy',
    category: 'Referrals',
    summary: 'Explains when pending or erroneously issued referral rewards are cancelled, reversed, or paused.',
    keywords: ['referral cancellation', 'reversed referral', 'programme pause', 'disqualification'],
    purpose: 'To define transparent grounds for cancelling individual referrals or pausing the referral programme.',
    scope: 'Applies to pending referrals, disputed attributions, reversed qualifying payments, and programme pauses.',
    definitions: [
      'Referral Cancellation: Removal of a pending attribution or compensating reversal of an unrightfully issued referral credit.',
    ],
    provisions: [
      'A referral may be cancelled if the Referred Client deletes their account prior to qualification, fails verification, reverses a qualifying payment, or breaches platform terms.',
      'Referral rewards credited in error or through confirmed abuse may be reversed via documented ledger adjustment under TP-FIN-056.',
      'TASKPAY.COM may temporarily pause or permanently discontinue the referral programme upon reasonable notice.',
      'Already cleared, legitimately earned credits are not removed solely because a future promotion ends.',
    ],
    clientResponsibilities: [
      'Ensure referred contacts comply with onboarding and platform rules.',
    ],
    platformResponsibilities: [
      'State clear reasons when cancelling referrals and notify Clients before broad programme discontinuation.',
    ],
    proceduresAndExceptions: [
      'Clients may contest individual cancellations within Reviews & Support attaching verifiable context.',
    ],
    enforcement: 'Attempting to re-register cancelled accounts to reclaim rewards constitutes fraud under TP-REF-061.',
    complaintRoute: 'Submit referral cancellation disputes via Reviews & Support or TP-SUP-073.',
    relatedPolicyIds: ['TP-REF-057', 'TP-REF-061', 'TP-FIN-056'],
    legalReviewStatus: 'legal_review_recommended',
  },
];
