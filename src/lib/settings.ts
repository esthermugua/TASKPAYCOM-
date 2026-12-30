import { doc, getDoc } from 'firebase/firestore';
import { db } from './firebase';
import { BRAND, PLANS } from '../config/brand';
import type { PlatformSettings } from '../types';

export const DEFAULT_PLATFORM_SETTINGS: Omit<PlatformSettings, 'updatedAt'> = {
  registrationOpen: true,
  freeRegistration: true,
  registrationFeeUsd: 0,
  requirePaymentBeforeTasks: false,
  minWithdrawalUsd: BRAND.minWithdrawalUsd,
  withdrawalFeePercent: 0,
  requireWithdrawalApproval: true,
  growthMonthlyUsd: PLANS.growth.monthlyUsd,
  growthQuarterlyUsd: PLANS.growth.quarterlyUsd,
  proMonthlyUsd: PLANS.pro.monthlyUsd,
  proQuarterlyUsd: PLANS.pro.quarterlyUsd,
  maintenanceMode: false,
  brandTagline: BRAND.tagline,
  supportEmail: BRAND.supportEmail,
  announcement: '',
  activationFeeUsd: 0,
  activationFeeEnabled: false,
  requireAdminApproval: false,
  premiumEnabled: true,
  requireOnboardingComplete: true,
  registrationMode: 'open',
  globalFreeRegistration: true,
  paymentEnforcementMode: 'before_tasks',
  premiumDurationDays: 30,
  withdrawalFeeMandatory: false,
  maxWithdrawalUsd: 5000,
  dailyWithdrawalLimitUsd: 10000,
  referralCommissionUsd: 1,
  referralCommissionPercent: 0,
  maxUploadSizeMb: 15,
  withdrawalProcessingTime: '24–48 business hours',
  marketplaceEnabled: true,
  videoCampaignsEnabled: true,
  defaultCurrency: 'USD',
  fxRates: { USD: 1, KES: 130, NGN: 1550, GHS: 15.2 },
  websiteName: BRAND.name,
  primaryColor: '#00D98B',
  secondaryColor: '#38BDF8',
  whatsappNumber: '',
  maintenanceNotice: '',
  footerNotice: '',
  logoUrl: '',
  faviconUrl: '',
  heroBackgroundUrl: '',
  dashboardWallpaperUrl: '',
  updatedBy: 'system',
};

export async function loadPlatformSettings(): Promise<PlatformSettings> {
  try {
    const snap = await getDoc(doc(db, 'platformMeta', 'settings'));
    if (snap.exists()) {
      return {
        ...DEFAULT_PLATFORM_SETTINGS,
        ...(snap.data() as Partial<PlatformSettings>),
      };
    }
  } catch {
    // Return defaults if settings document has not been initialized yet
  }
  return { ...DEFAULT_PLATFORM_SETTINGS };
}
