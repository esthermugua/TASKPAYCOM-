import type { ClientPolicySeed } from './types';

export const CATEGORY_C_VIDEO: ClientPolicySeed[] = [
  {
    id: 'TP-VID-031',
    slug: 'video-watching',
    title: 'Video Campaign Policy',
    category: 'Video Watching',
    summary: 'Governs educational, informational, and legitimately authorized video campaigns published inside TASKPAY.COM.',
    keywords: ['video campaign', 'video policy', 'educational video', 'sponsored', 'authorized'],
    purpose: 'To establish transparent operational standards for publishing, accessing, and reviewing authorized video content on TASKPAY.COM.',
    scope: 'Applies to all video tasks, educational modules, and video assessments displayed publicly or inside the Client Workplace.',
    definitions: [
      'Authorized Video Campaign: Video content reviewed and published by authorized administrators with clear descriptions, durations, and viewing conditions.',
      'Campaign Availability: Live active status determined by schedule, quota, and platform configuration.',
    ],
    provisions: [
      'Video content published on TASKPAY.COM consists solely of educational, informational, or legitimately approved campaign media.',
      'Campaign descriptions disclose video duration, viewing requirements, eligibility tier, and—where genuinely attached and legally permitted—any associated credit or reward rate.',
      'TASKPAY.COM makes no guarantee of continuous video availability, daily income, or fixed campaign earnings.',
      'Administrators may pause, update, or retire campaigns at any time to preserve compliance or advertiser requirements.',
    ],
    clientResponsibilities: [
      'Read displayed viewing instructions before launching any campaign and participate authentically.',
    ],
    platformResponsibilities: [
      'Display accurate campaign status, duration, and completion criteria prior to playback.',
    ],
    proceduresAndExceptions: [
      'Campaigns paused for compliance review do not accept new completion submissions until reinstated.',
    ],
    enforcement: 'Campaign manipulation violates TP-VID-037 and leads to disqualified sessions or account restriction.',
    complaintRoute: 'Raise campaign questions through Reviews & Support under the Video Task category.',
    relatedPolicyIds: ['TP-VID-032', 'TP-VID-033', 'TP-VID-035', 'TP-VID-040'],
    legalReviewStatus: 'legal_review_recommended',
  },
  {
    id: 'TP-VID-032',
    slug: 'client-video-participation',
    title: 'Client Video Campaign Participation Policy',
    category: 'Video Watching',
    summary: 'Outlines voluntary participation expectations, tier limits, and respectful conduct for Clients accessing video campaigns.',
    keywords: ['participation', 'client video', 'voluntary', 'quotas', 'daily limits'],
    purpose: 'To clarify that video campaign participation is strictly voluntary for verified Clients and governed by configured account limits.',
    scope: 'Applies to every verified Client choosing to view active video campaigns inside the Client Workplace.',
    definitions: [
      'Daily Quota: Configurable maximum number of video completions allowed per day for a given membership tier.',
    ],
    provisions: [
      'Participation in available video campaigns is optional and restricted to verified Client accounts in good standing.',
      'Daily viewing quotas and tier eligibility rules follow live values configured by the Super Administrator.',
      'One Client must not operate multiple accounts to exceed daily viewing quotas or collect duplicate campaign credits.',
    ],
    clientResponsibilities: [
      'Participate honestly within configured daily quotas using your single verified account.',
    ],
    platformResponsibilities: [
      'Track remaining daily quotas accurately and display eligibility status clearly before playback.',
    ],
    proceduresAndExceptions: [
      'Accounts restricted from video participation due to active investigations regain access only after administrative clearance.',
    ],
    enforcement: 'Quota evasion or multi-account participation results in credit reversal and suspension under TP-VID-038.',
    complaintRoute: 'Contact Reviews & Support regarding quota discrepancies or eligibility questions.',
    relatedPolicyIds: ['TP-VID-031', 'TP-VID-034', 'TP-VID-037'],
    legalReviewStatus: 'approved_operational',
  },
  {
    id: 'TP-VID-033',
    slug: 'video-completion-requirements',
    title: 'Video Campaign Completion Requirements',
    category: 'Video Watching',
    summary: 'Sets mandatory viewing durations, checkpoint questions, and client attestation rules required for valid campaign completion.',
    keywords: ['completion', 'requirements', 'duration', 'checkpoints', 'attestation'],
    purpose: 'To ensure every completed video campaign represents genuine, attentive viewing meeting all disclosed requirements.',
    scope: 'Applies to standard video tasks and extended video assessments requiring checkpoints or attestation.',
    definitions: [
      'Checkpoint Question: A periodic comprehension question displayed during extended video assessments.',
      'Attestation: Client confirmation verifying genuine completion of viewing requirements.',
    ],
    provisions: [
      'A campaign session counts as complete only after active playback satisfies the full required viewing duration shown for that record.',
      'Where checkpoint questions or a signed attestation are specified, all required elements must be completed accurately within allowed attempt limits.',
      'Closing the browser, losing network connectivity before submission, or skipping required segments leaves the session incomplete.',
    ],
    clientResponsibilities: [
      'Watch videos actively from start to finish and answer checkpoint questions honestly.',
    ],
    platformResponsibilities: [
      'Present transparent progress indicators and clear confirmation once a completion record is saved.',
    ],
    proceduresAndExceptions: [
      'If a confirmed platform error interrupts saving a finished session, Clients may report timestamps to Support for manual verification.',
    ],
    enforcement: 'Incomplete or tampered completion records are declined automatically and excluded from approval.',
    complaintRoute: 'Report completion errors with campaign title and timestamp via Reviews & Support.',
    relatedPolicyIds: ['TP-VID-035', 'TP-VID-036', 'TP-VID-040'],
    legalReviewStatus: 'approved_operational',
  },
  {
    id: 'TP-VID-034',
    slug: 'video-campaign-eligibility',
    title: 'Video Campaign Eligibility Policy',
    category: 'Video Watching',
    summary: 'Defines account status, email verification, optional tier, and schedule criteria controlling who may access each campaign.',
    keywords: ['eligibility', 'tier', 'access', 'schedule', 'account status'],
    purpose: 'To explain transparently why certain video campaigns may be open, restricted to specific tiers, or unavailable to an account.',
    scope: 'Applies to all published video tasks and extended video assessments.',
    definitions: [
      'Eligible Client: A verified, active Client meeting the campaign’s status, schedule, and tier criteria.',
    ],
    provisions: [
      'Clients must hold an active, email-verified account free of active video restrictions to participate in campaigns.',
      'Certain campaigns may require a specified membership tier, completion window, or geographic eligibility set by the administrator.',
      'Accounts with pending onboarding or outstanding policy re-acceptance notices must complete those steps first.',
    ],
    clientResponsibilities: [
      'Keep account verification current and respect campaign eligibility windows.',
    ],
    platformResponsibilities: [
      'Display clear eligibility badges and active availability dates on every published campaign.',
    ],
    proceduresAndExceptions: [
      'Purchasing a higher optional tier unlocks eligible tier-gated campaigns only where active campaigns actually exist; it does not guarantee a fixed quantity of future campaigns.',
    ],
    enforcement: 'Attempting to submit completions for ineligible campaigns is rejected automatically by backend rules.',
    complaintRoute: 'Inquire about eligibility status via Reviews & Support.',
    relatedPolicyIds: ['TP-GEN-008', 'TP-VID-031', 'TP-VID-032'],
    legalReviewStatus: 'approved_operational',
  },
  {
    id: 'TP-VID-035',
    slug: 'video-verification-policy',
    title: 'Video Verification Policy',
    category: 'Video Watching',
    summary: 'Details automated and administrative verification gates used to validate authentic video viewing before approval.',
    keywords: ['verification', 'five gate', 'review queue', 'evidence', 'audit'],
    purpose: 'To describe how TASKPAY.COM verifies completion evidence objectively before approving campaign records or crediting associated balances.',
    scope: 'Applies to all video completion records and extended video assessment review queues.',
    definitions: [
      'Verification Gate: An objective check verifying duration met, checkpoints passed, integrity signals clean, attestation completed, and administrative approval where required.',
    ],
    provisions: [
      'Video completions may pass through automated duplicate checks as well as multi-gate administrative verification for extended assessments.',
      'Verification inspects watched duration, checkpoint responses, suspicious seeking or tab-switching signals, and attestation completeness.',
      'Only completions passing every required gate qualify for approval and any applicable authorized credit.',
    ],
    clientResponsibilities: [
      'Complete sessions in good faith without switching tabs excessively or attempting playback acceleration tricks.',
    ],
    platformResponsibilities: [
      'Record verification decisions objectively with reviewer notes and immutable audit entries.',
    ],
    proceduresAndExceptions: [
      'Flagged sessions remain pending until reviewed by authorized personnel; no credit is released automatically during active review.',
    ],
    enforcement: 'Confirmed verification failures result in rejection of the session record without credit.',
    complaintRoute: 'Request clarification or appeal a declined verification under TP-SUP-073.',
    relatedPolicyIds: ['TP-VID-033', 'TP-VID-036', 'TP-VID-037', 'TP-VID-040'],
    legalReviewStatus: 'approved_operational',
  },
  {
    id: 'TP-VID-036',
    slug: 'video-playback-engagement',
    title: 'Video Playback and Engagement Policy',
    category: 'Video Watching',
    summary: 'Outlines expected playback behavior including active focus, normal speed, no fast-forwarding, and honest engagement.',
    keywords: ['playback', 'engagement', 'seeking', 'tab switch', 'speed'],
    purpose: 'To set clear behavioral guidelines preserving fair and genuine engagement during video playback sessions.',
    scope: 'Applies during every active viewing session inside TASKPAY.COM.',
    definitions: [
      'Suspicious Seeking: Rapidly scrubbing or jumping forward across required playback segments.',
      'Tab Switching: Repeatedly leaving the active viewing tab while a session timer runs.',
    ],
    provisions: [
      'Sessions should be watched at normal playback speed with the viewing tab active and unobstructed.',
      'Browser extensions that alter video speed, mute/block telemetry illegally, or spoof focus events may invalidate the session.',
      'Brief accidental pauses caused by buffering or network drops should be resumed normally rather than skipped past.',
    ],
    clientResponsibilities: [
      'Disable ad/script blockers that interfere with authorized playback tracking when viewing campaigns.',
    ],
    platformResponsibilities: [
      'Provide reliable, mobile-friendly video playback interfaces with clear progress feedback.',
    ],
    proceduresAndExceptions: [
      'Occasional genuine network buffering is distinguishable from deliberate rapid seeking during review.',
    ],
    enforcement: 'Repeated suspicious playback triggers automatic review flags and potential rejection under TP-VID-035.',
    complaintRoute: 'Submit technical playback reports via Reviews & Support with browser and device details.',
    relatedPolicyIds: ['TP-VID-033', 'TP-VID-035', 'TP-VID-037'],
    legalReviewStatus: 'approved_operational',
  },
  {
    id: 'TP-VID-037',
    slug: 'duplicate-views-fraud-prevention',
    title: 'Duplicate Views and Fraud Prevention Policy',
    category: 'Video Watching',
    summary: 'Prohibits duplicate daily claims, automated scripts, bots, VPN/device spoofing, and fraudulent campaign inflation.',
    keywords: ['duplicate views', 'fraud prevention', 'bots', 'scripts', 'spoofing'],
    purpose: 'To safeguard campaign integrity, advertiser trust, and fair platform accounting by blocking duplicate or automated viewing.',
    scope: 'Applies to all video completion claims and automated integrity controls across TASKPAY.COM.',
    definitions: [
      'Duplicate Completion: Attempting to claim the same video task more than once within the restricted date window.',
    ],
    provisions: [
      'Database rules assign deterministic completion identifiers linking Client UID, task ID, and watch date to reject duplicate same-day submissions automatically.',
      'Using bots, headless browsers, macros, emulator farms, or scripted API calls to simulate viewing is strictly forbidden.',
      'Clients may not coordinate fraudulent click/view rings or share account credentials to inflate viewing totals.',
    ],
    clientResponsibilities: [
      'Submit each genuine viewing session once using your own verified account.',
    ],
    platformResponsibilities: [
      'Enforce deterministic duplicate guards and audit unusual completion patterns fairly.',
    ],
    proceduresAndExceptions: [
      'Where a double-click causes a harmless duplicate network request, the system keeps the single valid record without penalizing the Client.',
    ],
    enforcement: 'Deliberate fraud results in reversal of improper credits, campaign ban, and possible permanent suspension.',
    complaintRoute: 'Appeal mistaken fraud flags through TP-SUP-073.',
    relatedPolicyIds: ['TP-VID-038', 'TP-GEN-004', 'TP-FIN-054'],
    legalReviewStatus: 'approved_operational',
  },
  {
    id: 'TP-VID-038',
    slug: 'suspicious-activity-account-abuse',
    title: 'Suspicious Activity and Account Abuse Policy',
    category: 'Video Watching',
    summary: 'Covers detection, temporary holds, fair investigation, and outcomes when abnormal campaign or account patterns arise.',
    keywords: ['suspicious activity', 'account abuse', 'investigation', 'hold', 'compliance'],
    purpose: 'To outline transparent procedures protecting Clients and platform funds when anomalous activity triggers review.',
    scope: 'Applies to all Client accounts exhibiting abnormal viewing, login, referral, or payment patterns.',
    definitions: [
      'Compliance Hold: Temporary restriction pausing affected approvals or payouts while evidence is reviewed objectively.',
    ],
    provisions: [
      'Signals triggering review may include impossible completion velocities, coordinated multi-account patterns, repeated tampered requests, or mismatched identity signals.',
      'During investigation, affected credits or features may be placed on temporary hold to protect financial integrity.',
      'Review outcomes are recorded in audit logs and communicated clearly once finalized.',
    ],
    clientResponsibilities: [
      'Cooperate honestly with reasonable verification questions sent via official channels.',
    ],
    platformResponsibilities: [
      'Investigate anomalies impartially and lift holds promptly when legitimate explanations are confirmed.',
    ],
    proceduresAndExceptions: [
      'False-positive alerts resulting from shared Wi-Fi or legitimate travel are cleared upon verification without lasting penalty.',
    ],
    enforcement: 'Confirmed systematic abuse triggers credit clawback and account suspension or termination under TP-GEN-009.',
    complaintRoute: 'Submit an explanation or appeal under TP-SUP-073 via support@taskpay.com.',
    relatedPolicyIds: ['TP-VID-037', 'TP-FIN-054', 'TP-GEN-009', 'TP-SUP-074'],
    legalReviewStatus: 'approved_operational',
  },
  {
    id: 'TP-VID-039',
    slug: 'video-campaign-cancellation',
    title: 'Video Campaign Cancellation Policy',
    category: 'Video Watching',
    summary: 'Explains how paused, retired, or cancelled video campaigns affect in-progress sessions and already-approved records.',
    keywords: ['campaign cancellation', 'paused', 'retired', 'in-progress'],
    purpose: 'To clarify rights and expectations when administrators pause, modify, or cancel a video campaign.',
    scope: 'Applies to all active and scheduled video tasks and assessments.',
    definitions: [
      'Retired Campaign: A campaign closed to new viewing sessions after completing its schedule or being withdrawn.',
    ],
    provisions: [
      'Previously verified and approved completion records remain unaffected in the Client’s wallet ledger when a campaign later closes.',
      'Campaigns cancelled for legal, safety, or compliance reasons stop accepting new submissions immediately.',
      'Draft or incomplete viewing sessions underway when a campaign is withdrawn do not automatically qualify for credit unless confirmed before closure.',
    ],
    clientResponsibilities: [
      'Complete active viewing sessions promptly rather than holding unfinished tabs open across multiple days.',
    ],
    platformResponsibilities: [
      'Update campaign status labels promptly so Clients are not directed to retired content.',
    ],
    proceduresAndExceptions: [
      'Where a verified completion was properly submitted before cancellation entered effect, administrators evaluate it fairly under TP-VID-040.',
    ],
    enforcement: 'Attempts to force submissions against closed campaigns are blocked automatically.',
    complaintRoute: 'Inquire regarding a campaign closed mid-session via Reviews & Support.',
    relatedPolicyIds: ['TP-VID-031', 'TP-VID-040', 'TP-SUP-079'],
    legalReviewStatus: 'approved_operational',
  },
  {
    id: 'TP-VID-040',
    slug: 'video-campaign-payment-approval',
    title: 'Video Campaign Payment and Approval Policy',
    category: 'Video Watching',
    summary: 'States conditions under which verified video campaign credits are approved, recorded in the ledger, or withheld.',
    keywords: ['video payment', 'approval', 'reward', 'credit', 'ledger'],
    purpose: 'To ensure campaign credits are issued strictly for genuine, authorized, and legally permitted completions with transparent auditability.',
    scope: 'Applies to all video campaigns carrying a disclosed, authorized credit or reward value.',
    definitions: [
      'Authorized Reward: A credit explicitly attached to an active campaign approved by platform administrators.',
    ],
    provisions: [
      'No compensation applies to informational or educational videos unless an explicit authorized reward is disclosed on the live campaign record.',
      'Credits become payable strictly after duplicate checks, required viewing gates, and any necessary administrative approval succeed.',
      'Approved amounts are recorded as traceable entries inside the Client’s wallet ledger with reference ID, timestamp, and campaign title.',
      'TASKPAY.COM never guarantees fixed monthly or daily earnings from video participation.',
    ],
    clientResponsibilities: [
      'Confirm reward terms displayed on a campaign before viewing and review wallet ledger entries accurately.',
    ],
    platformResponsibilities: [
      'Maintain immutable wallet ledger records and communicate rejection reasons clearly where approval is withheld.',
    ],
    proceduresAndExceptions: [
      'Credits issued in error due to confirmed duplicate bugs or fraud may be reversed with written audit documentation under TP-FIN-056.',
    ],
    enforcement: 'Tampering with client-side reward calculations triggers immediate account review and rejection.',
    complaintRoute: 'Dispute missing or rejected campaign credits through Reviews & Support with the campaign ID.',
    relatedPolicyIds: ['TP-VID-033', 'TP-VID-035', 'TP-FIN-042', 'TP-FIN-045'],
    legalReviewStatus: 'legal_review_recommended',
  },
];
