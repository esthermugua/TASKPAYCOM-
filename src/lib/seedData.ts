import { MEDIA, type PlanTier, type VideoCategory } from '../config/brand';

export interface SeedTaskInput {
  id: string;
  title: string;
  brand: string;
  category: VideoCategory;
  durationSeconds: number;
  rewardUsd: number;
  thumbnailUrl: string;
  description: string;
  active: boolean;
  minTier: PlanTier;
}

export const INITIAL_VIDEO_TASKS: SeedTaskInput[] = [
  {
    id: 'task_payflow_card_intro',
    title: 'Instant Cross-Border Transfers Walkthrough',
    brand: 'Meridian Pay',
    category: 'Fintech',
    durationSeconds: 18,
    rewardUsd: 1.25,
    thumbnailUrl: MEDIA.thumbFintech,
    description: 'Watch the 18-second product overview showcasing contactless titanium cards and real-time multi-currency settlement.',
    active: true,
    minTier: 'starter',
  },
  {
    id: 'task_studio_audio_drop',
    title: 'Minimalist Audio Packaging & Sound Demo',
    brand: 'Kora Acoustics',
    category: 'Commerce',
    durationSeconds: 15,
    rewardUsd: 0.95,
    thumbnailUrl: MEDIA.thumbEcommerce,
    description: 'Review the launch reel for wireless studio headphones highlighting recyclable rigid packaging and acoustic calibration.',
    active: true,
    minTier: 'starter',
  },
  {
    id: 'task_calm_hydration_reel',
    title: 'Morning Rituals & Sustainable Hydration',
    brand: 'Solstice Wellness',
    category: 'Wellness',
    durationSeconds: 20,
    rewardUsd: 1.40,
    thumbnailUrl: MEDIA.thumbWellness,
    description: 'Complete the full wellness brand story focusing on refillable frosted glass vessels and daily studio routines.',
    active: true,
    minTier: 'starter',
  },
  {
    id: 'task_urban_ebike_launch',
    title: 'Zero-Emission Urban Commuter Launch Film',
    brand: 'VeloGrid Mobility',
    category: 'Mobility',
    durationSeconds: 24,
    rewardUsd: 2.10,
    thumbnailUrl: MEDIA.thumbMobility,
    description: 'Watch the evening architectural ride film introducing the integrated belt-drive city commuter bicycle.',
    active: true,
    minTier: 'growth',
  },
  {
    id: 'task_treasury_vault_brief',
    title: 'Business Treasury & Payout Reconciliation',
    brand: 'Northstar Ledger',
    category: 'Fintech',
    durationSeconds: 25,
    rewardUsd: 3.00,
    thumbnailUrl: MEDIA.thumbFintech,
    description: 'Enterprise-tier campaign covering automated reconciliation rules and multi-region Paystack treasury sweeps.',
    active: true,
    minTier: 'pro',
  },
];
