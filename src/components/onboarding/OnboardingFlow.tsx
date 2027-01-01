import { useEffect, useState } from 'react';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { CheckCircle2, Loader2, LogOut, Phone, ShieldCheck, UserCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { BRAND, CURRENCY_CONFIG, type CurrencyCode } from '../../config/brand';
import { COUNTRIES } from '../../config/locations';
import {
  appendHistoryEntry,
  emitAdminRegistrationAlert,
  generateRegistrationReference,
  getRegistrationReference,
  purgeStaleRegistrationStorage,
} from '../../lib/registration';
import { recordClientPoliciesViaBackend } from '../../lib/activationChecklist';
import {
  advanceReferralProfileCompleted,
  normalizeReferralCode,
  recordReferralAttributionOnce,
} from '../../lib/referrals';
import { POLICY_DEFAULT_VERSION } from '../../data/policies/types';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';

interface OnboardingFlowProps {
  onComplete: (message: string) => void;
}

export function OnboardingFlow({ onComplete }: OnboardingFlowProps) {
  const { firebaseUser, profile, privateProfile, signOut, refreshAccount } = useAuth();

  const [fullName, setFullName] = useState(profile?.displayName || firebaseUser?.displayName || '');
  const [phone, setPhone] = useState(profile?.contactPhone || privateProfile?.phone || '');
  const [country, setCountry] = useState(profile?.country || 'Kenya');
  const [city, setCity] = useState(profile?.city || '');
  const [accountType, setAccountType] = useState<'individual' | 'business'>(
    profile?.accountType || 'individual',
  );
  const [currency, setCurrency] = useState<CurrencyCode>(profile?.currency || 'USD');
  const [acceptedTerms, setAcceptedTerms] = useState(Boolean(profile?.termsAccepted));
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(Boolean(profile?.privacyAccepted));

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!firebaseUser) return;
    try {
      const raw = window.localStorage.getItem(`taskpaycom_reg_draft_${firebaseUser.uid}`);
      if (raw) {
        const draft = JSON.parse(raw) as {
          fullName?: string;
          phone?: string;
          country?: string;
          acceptedTerms?: boolean;
        };
        if (draft.fullName && !fullName) setFullName(draft.fullName);
        if (draft.phone && !phone) setPhone(draft.phone);
        if (draft.country && !profile?.country) setCountry(draft.country);
        if (draft.acceptedTerms) {
          setAcceptedTerms(true);
          setAcceptedPrivacy(true);
        }
      }
    } catch {
      // Ignore draft parse errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firebaseUser?.uid]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;

    const cleanName = fullName.trim();
    const cleanPhone = phone.trim();
    const cleanDigits = cleanPhone.replace(/[^\d]/g, '');

    if (cleanName.length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (cleanDigits.length < 8 || cleanDigits.length > 15) {
      setError('Please enter a valid phone number (8 to 15 digits, including country code).');
      return;
    }
    if (!country.trim()) {
      setError('Please select or enter your country.');
      return;
    }
    if (!acceptedTerms || !acceptedPrivacy) {
      setError('Please accept the Terms and Conditions and Privacy Policy to continue.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const nowIso = new Date().toISOString();
      const refNumber = profile?.registrationReference || generateRegistrationReference(firebaseUser.uid);
      const userEmail = (firebaseUser.email || profile?.email || '').trim().toLowerCase();

      // Record immutable policy acceptance records via backend (best-effort, non-blocking for manual queue)
      await recordClientPoliciesViaBackend({
        termsVersion: POLICY_DEFAULT_VERSION,
        privacyVersion: POLICY_DEFAULT_VERSION,
        event: 'registration',
      }).catch(() => undefined);

      const history = appendHistoryEntry(profile?.registrationHistory, {
        stage: 'submitted',
        title: 'Registration submitted for manual review',
        detail: `Submitted with essential client details (${refNumber}). Awaiting administrator or assigned staff activation.`,
        actorEmail: userEmail,
        timestampIso: nowIso,
      });

      let pendingRef = '';
      try {
        pendingRef = window.localStorage.getItem('taskpaycom_pending_ref') || '';
      } catch {
        pendingRef = '';
      }
      const existingRef = normalizeReferralCode(profile?.referralCodeUsed || '');
      const cleanRef = existingRef || normalizeReferralCode(pendingRef);

      const batch = writeBatch(db);
      const userRef = doc(db, 'users', firebaseUser.uid);
      batch.update(userRef, {
        displayName: cleanName.slice(0, 100),
        contactPhone: cleanPhone.slice(0, 40),
        country: country.trim().slice(0, 80),
        city: city.trim().slice(0, 80),
        accountType,
        currency,
        email: userEmail.slice(0, 160),
        emailVerified: Boolean(firebaseUser.emailVerified),
        emailVerifiedAt: profile?.emailVerifiedAt || (firebaseUser.emailVerified ? nowIso : ''),
        termsAccepted: true,
        privacyAccepted: true,
        termsAcceptedAt: nowIso,
        privacyAcceptedAt: nowIso,
        termsVersion: POLICY_DEFAULT_VERSION,
        privacyVersion: POLICY_DEFAULT_VERSION,
        onboardingComplete: true,
        onboardingStep: 1,
        approvalStatus: 'pending',
        accountLifecycleStatus: 'pending_activation',
        registrationReference: refNumber,
        registrationSubmittedAt: profile?.registrationSubmittedAt || nowIso,
        ...(!existingRef && cleanRef ? { referralCodeUsed: cleanRef.slice(0, 32) } : {}),
        registrationHistory: history,
        updatedAt: serverTimestamp(),
      });

      const privateRef = doc(db, 'users', firebaseUser.uid, 'private', 'profile');
      batch.set(
        privateRef,
        {
          uid: firebaseUser.uid,
          email: userEmail.slice(0, 160),
          phone: cleanPhone.slice(0, 30),
          payoutMethod: privateProfile?.payoutMethod || 'bank',
          bankName: privateProfile?.bankName || '',
          accountName: privateProfile?.accountName || cleanName.slice(0, 120),
          accountNumber: privateProfile?.accountNumber || '',
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      await batch.commit();

      let preservePendingRef = false;
      if (cleanRef) {
        const attrRes = await recordReferralAttributionOnce({
          referredUid: firebaseUser.uid,
          referredName: cleanName,
          referredEmail: userEmail,
          rawCode: cleanRef,
          emailVerified: Boolean(firebaseUser.emailVerified),
          registrationSource: String(profile?.registrationMethod || 'unknown'),
          registeredAtIso: profile?.registrationSubmittedAt || nowIso,
        }).catch(() => ({ recorded: false, alreadyExists: false, fatal: false }));
        if (!attrRes.recorded && !attrRes.alreadyExists && !attrRes.fatal) {
          preservePendingRef = true;
        }
      }
      if (firebaseUser.emailVerified) {
        await advanceReferralProfileCompleted(firebaseUser.uid).catch((err) =>
          console.warn('Referral profile completion update skipped:', err),
        );
      }

      void emitAdminRegistrationAlert({
        uid: firebaseUser.uid,
        event: 'submitted',
        clientName: cleanName,
        clientEmail: userEmail,
        reference: refNumber,
      });

      let savedRefBackup = '';
      if (preservePendingRef) {
        try {
          savedRefBackup = window.localStorage.getItem('taskpaycom_pending_ref') || cleanRef;
        } catch {
          savedRefBackup = cleanRef;
        }
      }
      purgeStaleRegistrationStorage(firebaseUser.uid);
      if (preservePendingRef && savedRefBackup) {
        try {
          window.localStorage.setItem('taskpaycom_pending_ref', savedRefBackup);
        } catch {
          // ignore
        }
      }
      await refreshAccount();

      onComplete(
        'Registration submitted! Your account is now pending activation by an administrator or assigned staff reviewer.',
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to submit your registration right now. Please try again.';
      setError(msg);
      handleFirestoreError(err, OperationType.UPDATE, `users/${firebaseUser.uid}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col relative overflow-x-clip">
      <AmbientBackdrop />
      <header className="sticky top-0 z-20 glass-nav px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <BrandMark variant="public" />
        <div className="flex items-center gap-3">
          <span className="hidden sm:inline text-xs text-[#94A3B8] truncate max-w-[220px]">
            {firebaseUser?.email}
          </span>
          <button
            type="button"
            onClick={() => void signOut()}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 max-w-2xl w-full mx-auto px-4 py-8 sm:py-12">
        <form onSubmit={(e) => void handleSubmit(e)} className="glass-panel rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
              <UserCheck className="w-4 h-4" />
              Complete Client Registration
            </div>
            <h1 className="tp-page-title text-[#F8FAFC]">Essential Account Details</h1>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              Provide your essential information below. After submission, your account will be set to{' '}
              <span className="text-amber-300 font-semibold">Pending Activation</span> for review by a{' '}
              {BRAND.publicName} administrator or assigned staff member.
            </p>
            {profile?.registrationReference && (
              <p className="text-xs text-[#64748B]">
                Reference: <span className="font-mono text-[#CBD5E1]">{getRegistrationReference(profile)}</span>
              </p>
            )}
          </div>

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs text-rose-200 leading-relaxed">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="reg-fullname" className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                Full Name *
              </label>
              <input
                id="reg-fullname"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Enter your full name"
                className="tp-input"
                maxLength={100}
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="reg-email" className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                Email Address (Verified)
              </label>
              <input
                id="reg-email"
                type="email"
                value={firebaseUser?.email || profile?.email || ''}
                readOnly
                disabled
                className="tp-input opacity-70 cursor-not-allowed"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="reg-phone" className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                Phone Number *
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="reg-phone"
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+254 712 345 678"
                  className="tp-input pl-10"
                  maxLength={30}
                />
              </div>
              <p className="text-[11px] text-[#64748B] mt-1">
                Used by our review team to contact you if verification details are needed.
              </p>
            </div>

            <div>
              <label htmlFor="reg-country" className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                Country *
              </label>
              <select
                id="reg-country"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="tp-input"
                required
              >
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.name} className="bg-[#080F1B]">
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="reg-city" className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                City / Town (Optional)
              </label>
              <input
                id="reg-city"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g. Nairobi"
                className="tp-input"
                maxLength={80}
              />
            </div>

            <div>
              <label htmlFor="reg-type" className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                Account Type
              </label>
              <select
                id="reg-type"
                value={accountType}
                onChange={(e) => setAccountType(e.target.value as 'individual' | 'business')}
                className="tp-input"
              >
                <option value="individual" className="bg-[#080F1B]">
                  Individual Client
                </option>
                <option value="business" className="bg-[#080F1B]">
                  Business / Organization
                </option>
              </select>
            </div>

            <div>
              <label htmlFor="reg-currency" className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                Preferred Currency
              </label>
              <select
                id="reg-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="tp-input"
              >
                {(Object.keys(CURRENCY_CONFIG) as CurrencyCode[]).map((code) => (
                  <option key={code} value={code} className="bg-[#080F1B]">
                    {code} — {CURRENCY_CONFIG[code].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-xl bg-[#080F1B]/70 border border-white/[0.08] p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC]">
              <ShieldCheck className="w-4 h-4 text-[#00D98B]" />
              Account Terms &amp; Privacy
            </div>
            <label className="flex items-start gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={acceptedTerms}
                onChange={(e) => setAcceptedTerms(e.target.checked)}
                className="accent-[#00D98B] mt-0.5"
              />
              <span>
                I accept the{' '}
                <a
                  href="/terms"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#38BDF8] hover:underline font-medium"
                >
                  {BRAND.publicName} Terms and Conditions
                </a>{' '}
                (v{POLICY_DEFAULT_VERSION}).
              </span>
            </label>
            <label className="flex items-start gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={acceptedPrivacy}
                onChange={(e) => setAcceptedPrivacy(e.target.checked)}
                className="accent-[#00D98B] mt-0.5"
              />
              <span>
                I acknowledge the{' '}
                <a
                  href="/privacy"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#38BDF8] hover:underline font-medium"
                >
                  Client Privacy Policy
                </a>{' '}
                (v{POLICY_DEFAULT_VERSION}).
              </span>
            </label>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="cta-emerald-glow w-full inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-bold disabled:opacity-60 cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Submitting Registration...
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                Submit Registration for Activation Review
              </>
            )}
          </button>

          <p className="text-[11px] text-center text-[#64748B]">
            Questions? Reach our support team at{' '}
            <a href={`mailto:${BRAND.publicSupportEmail}`} className="text-[#38BDF8] hover:underline">
              {BRAND.publicSupportEmail}
            </a>
            .
          </p>
        </form>
      </main>
    </div>
  );
}
