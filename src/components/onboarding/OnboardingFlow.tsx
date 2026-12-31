import { useEffect, useMemo, useRef, useState } from 'react';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Edit3,
  Loader2,
  LogOut,
  Save,
  ShieldCheck,
  Upload,
  User,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType, storage } from '../../lib/firebase';
import { advanceReferralProfileCompleted } from '../../lib/referrals';
import { useAuth } from '../../contexts/AuthContext';
import { CURRENCY_CONFIG, type CurrencyCode } from '../../config/brand';
import {
  BUSINESS_CATEGORIES,
  COUNTRIES,
  DIAL_CODES,
  POLICY_VERSIONS,
  getCountryByName,
  normalizeUsername,
} from '../../config/locations';
import { AmbientBackdrop } from '../AmbientBackdrop';
import { BrandMark } from '../BrandMark';

interface OnboardingFlowProps {
  onComplete: (text: string) => void;
}

type StepNum = 1 | 2 | 3 | 4 | 5;

const STEP_LABELS: Array<{ num: StepNum; label: string }> = [
  { num: 1, label: 'Personal' },
  { num: 2, label: 'Location' },
  { num: 3, label: 'Account' },
  { num: 4, label: 'Client Profile' },
  { num: 5, label: 'Confirm' },
];

export function OnboardingFlow({ onComplete }: OnboardingFlowProps) {
  const { firebaseUser, profile, privateProfile, refreshPrivateProfile, signOut } = useAuth();
  const draftKey = firebaseUser ? `taskpaycom_reg_draft_${firebaseUser.uid}` : '';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<StepNum>(
    profile?.onboardingStep && profile.onboardingStep >= 1 && profile.onboardingStep <= 5
      ? (profile.onboardingStep as StepNum)
      : 1,
  );
  const [submitted, setSubmitted] = useState(false);

  // Step 1 — Personal
  const [displayName, setDisplayName] = useState(profile?.displayName || firebaseUser?.displayName || '');
  const [preferredName, setPreferredName] = useState(profile?.preferredName || '');
  const [dialCode, setDialCode] = useState('+254');
  const [phoneLocal, setPhoneLocal] = useState('');
  const [altPhone, setAltPhone] = useState(privateProfile?.altPhone || '');
  const [gender, setGender] = useState(profile?.gender || '');
  const [photoURL, setPhotoURL] = useState(profile?.photoURL || firebaseUser?.photoURL || '');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Step 2 — Location
  const [countrySearch, setCountrySearch] = useState('');
  const [country, setCountry] = useState(profile?.country || 'Kenya');
  const [regionSearch, setRegionSearch] = useState('');
  const [county, setCounty] = useState(profile?.county || '');
  const [city, setCity] = useState(profile?.city || '');
  const [locationType, setLocationType] = useState(profile?.locationType || 'residential');
  const [postalAddress, setPostalAddress] = useState(privateProfile?.postalAddress || '');

  // Step 3 — Account
  const [handle, setHandle] = useState(profile?.handle || '');
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'taken'>('idle');
  const [currency, setCurrency] = useState<CurrencyCode>(profile?.currency || 'KES');

  // Step 4 — Client Profile
  const [accountType, setAccountType] = useState<'individual' | 'business'>(profile?.accountType || 'individual');
  const [occupation, setOccupation] = useState(profile?.occupation || '');
  const [joinReason, setJoinReason] = useState(profile?.joinReason || '');
  const [preferredContact, setPreferredContact] = useState(profile?.preferredContact || 'email');
  const [businessName, setBusinessName] = useState(profile?.businessName || '');
  const [businessCategory, setBusinessCategory] = useState(profile?.businessCategory || BUSINESS_CATEGORIES[0]);
  const [businessPhone, setBusinessPhone] = useState(privateProfile?.businessPhone || '');
  const [businessEmail, setBusinessEmail] = useState(privateProfile?.businessEmail || '');
  const [businessLocation, setBusinessLocation] = useState(profile?.businessLocation || '');
  const [businessWebsite, setBusinessWebsite] = useState(profile?.businessWebsite || '');
  const [businessRegNumber, setBusinessRegNumber] = useState(profile?.businessRegNumber || '');

  // Step 5 — Confirmation
  const [termsAccepted, setTermsAccepted] = useState(Boolean(profile?.termsAccepted));
  const [privacyAccepted, setPrivacyAccepted] = useState(Boolean(profile?.privacyAccepted));
  const [accuracyConfirmed, setAccuracyConfirmed] = useState(Boolean(profile?.accuracyConfirmed));

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Hydrate draft from localStorage once (non-sensitive fields only)
  useEffect(() => {
    if (!draftKey) return;
    try {
      const raw = window.localStorage.getItem(draftKey);
      if (!raw) return;
      const d = JSON.parse(raw) as Record<string, string | number | boolean>;
      if (typeof d.fullName === 'string' && d.fullName && !displayName) setDisplayName(d.fullName);
      if (typeof d.displayName === 'string' && d.displayName && !displayName) setDisplayName(d.displayName);
      if (typeof d.preferredName === 'string' && d.preferredName && !preferredName) setPreferredName(d.preferredName);
      if (typeof d.phone === 'string' && d.phone && !phoneLocal) {
        const matchedDial = DIAL_CODES.find((dc) => dc.code !== '+' && (d.phone as string).startsWith(dc.code));
        if (matchedDial) {
          setDialCode(matchedDial.code);
          setPhoneLocal((d.phone as string).slice(matchedDial.code.length).trim());
        } else {
          setPhoneLocal(d.phone as string);
        }
      }
      if (typeof d.dialCode === 'string' && d.dialCode) setDialCode(d.dialCode);
      if (typeof d.phoneLocal === 'string' && d.phoneLocal && !phoneLocal) setPhoneLocal(d.phoneLocal);
      if (typeof d.altPhone === 'string' && d.altPhone && !altPhone) setAltPhone(d.altPhone);
      if (typeof d.gender === 'string' && d.gender && !gender) setGender(d.gender);
      if (typeof d.country === 'string' && d.country) {
        setCountry(d.country);
        const spec = getCountryByName(d.country);
        setCurrency((prev) => (prev ? prev : spec.defaultCurrency));
      }
      if (typeof d.county === 'string' && d.county && !county) setCounty(d.county);
      if (typeof d.city === 'string' && d.city && !city) setCity(d.city);
      if (typeof d.locationType === 'string' && d.locationType) setLocationType(d.locationType);
      if (typeof d.postalAddress === 'string' && d.postalAddress && !postalAddress) setPostalAddress(d.postalAddress);
      if (typeof d.username === 'string' && d.username && !handle) setHandle(d.username);
      if (typeof d.handle === 'string' && d.handle && !handle) setHandle(d.handle);
      if (d.accountType === 'individual' || d.accountType === 'business') setAccountType(d.accountType);
      if (typeof d.occupation === 'string' && d.occupation) setOccupation(d.occupation);
      if (typeof d.joinReason === 'string' && d.joinReason) setJoinReason(d.joinReason);
      if (typeof d.preferredContact === 'string' && d.preferredContact) setPreferredContact(d.preferredContact);
      if (typeof d.businessName === 'string' && d.businessName) setBusinessName(d.businessName);
      if (typeof d.businessCategory === 'string' && d.businessCategory) setBusinessCategory(d.businessCategory);
      if (typeof d.businessPhone === 'string' && d.businessPhone) setBusinessPhone(d.businessPhone);
      if (typeof d.businessEmail === 'string' && d.businessEmail) setBusinessEmail(d.businessEmail);
      if (typeof d.businessLocation === 'string' && d.businessLocation) setBusinessLocation(d.businessLocation);
      if (typeof d.businessWebsite === 'string' && d.businessWebsite) setBusinessWebsite(d.businessWebsite);
      if (typeof d.businessRegNumber === 'string' && d.businessRegNumber) setBusinessRegNumber(d.businessRegNumber);
      if (typeof d.step === 'number' && d.step >= 1 && d.step <= 5) setStep(d.step as StepNum);
    } catch {
      // Ignore malformed draft
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  const activeCountry = useMemo(() => getCountryByName(country), [country]);
  const filteredCountries = useMemo(
    () =>
      COUNTRIES.filter((c) => c.name.toLowerCase().includes(countrySearch.trim().toLowerCase())),
    [countrySearch],
  );
  const filteredRegions = useMemo(
    () =>
      activeCountry.regions.filter((r) => r.toLowerCase().includes(regionSearch.trim().toLowerCase())),
    [activeCountry, regionSearch],
  );
  const suggestedTowns = useMemo(
    () => activeCountry.sampleCities?.[county] || [],
    [activeCountry, county],
  );

  const authProviderLabel = useMemo(() => {
    const ids = firebaseUser?.providerData.map((p) => p.providerId) || [];
    if (ids.includes('google.com')) return 'Google Sign-In (Verified)';
    if (ids.includes('password')) return 'Email & Password';
    return 'Verified Account';
  }, [firebaseUser]);

  const handleCountrySelect = (nextName: string) => {
    const spec = getCountryByName(nextName);
    setCountry(nextName);
    setCounty('');
    setCity('');
    setRegionSearch('');
    setCurrency(spec.defaultCurrency);
    if (spec.dialCode !== '+') setDialCode(spec.dialCode);
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !firebaseUser) return;
    setError(null);
    if (!file.type.startsWith('image/')) {
      setError('Select a valid image file (PNG, JPG, or WebP).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Profile photo must be smaller than 2 MB.');
      return;
    }
    setUploadingPhoto(true);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
      const storageRef = ref(storage, `profilePhotos/${firebaseUser.uid}/avatar.${ext}`);
      await uploadBytes(storageRef, file, { contentType: file.type });
      const url = await getDownloadURL(storageRef);
      setPhotoURL(url);
      setNotice('Profile photo uploaded successfully.');
    } catch {
      setError('Could not upload photo to Firebase Storage right now. Check Storage rules or paste an https:// image URL instead.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const checkUsernameAvailability = async (): Promise<boolean> => {
    const clean = normalizeUsername(handle);
    if (clean.length < 3) {
      setError('Username must be at least 3 characters (letters, numbers, dot, dash, or underscore).');
      setUsernameStatus('idle');
      return false;
    }
    setHandle(clean);
    setUsernameStatus('checking');
    setError(null);
    try {
      const snap = await getDoc(doc(db, 'usernames', clean));
      if (!snap.exists() || snap.data()?.uid === firebaseUser?.uid) {
        setUsernameStatus('available');
        return true;
      }
      setUsernameStatus('taken');
      setError(`Username "@${clean}" is already taken. Please choose another.`);
      return false;
    } catch {
      setUsernameStatus('idle');
      setError('Unable to verify username availability right now. Please try again.');
      return false;
    }
  };

  const persistDraftLocally = (nextStep: StepNum) => {
    if (!draftKey) return;
    try {
      window.localStorage.setItem(
        draftKey,
        JSON.stringify({
          step: nextStep,
          displayName,
          preferredName,
          dialCode,
          phoneLocal,
          altPhone,
          gender,
          country,
          county,
          city,
          locationType,
          postalAddress,
          handle: normalizeUsername(handle),
          accountType,
          occupation,
          joinReason,
          preferredContact,
          businessName,
          businessCategory,
          businessPhone,
          businessEmail,
          businessLocation,
          businessWebsite,
          businessRegNumber,
        }),
      );
    } catch {
      // Ignore storage limits
    }
  };

  const handleSaveAndExit = async () => {
    if (!firebaseUser) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    persistDraftLocally(step);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', firebaseUser.uid), {
        displayName: (displayName.trim() || profile?.displayName || 'Client').slice(0, 100),
        preferredName: preferredName.trim().slice(0, 60),
        country: country.trim().slice(0, 80),
        county: county.trim().slice(0, 80),
        city: city.trim().slice(0, 80),
        currency,
        onboardingStep: step,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setNotice('Progress saved. You can safely continue later from this step.');
    } catch {
      setNotice('Draft saved on this device. You can continue where you left off.');
    } finally {
      setSaving(false);
    }
  };

  const validateStep = async (target: StepNum): Promise<boolean> => {
    setError(null);
    setNotice(null);
    if (target === 1) {
      if (displayName.trim().length < 2) {
        setError('Please enter your full legal name.');
        return false;
      }
      if (phoneLocal.trim().length < 6) {
        setError('Please enter a valid primary phone number.');
        return false;
      }
    }
    if (target === 2) {
      if (!country.trim()) {
        setError('Please select your country.');
        return false;
      }
      if (county.trim().length < 2) {
        setError(`Please select or enter your ${activeCountry.regionLabel.toLowerCase()}.`);
        return false;
      }
      if (city.trim().length < 2) {
        setError('Please enter your town or city.');
        return false;
      }
    }
    if (target === 3) {
      const ok = await checkUsernameAvailability();
      if (!ok) return false;
    }
    if (target === 4) {
      if (accountType === 'individual') {
        if (joinReason.trim().length < 4) {
          setError('Please share briefly why you are joining TASKPAYCOM.');
          return false;
        }
      } else {
        if (businessName.trim().length < 2) {
          setError('Please enter your business or organization name.');
          return false;
        }
        if (businessPhone.trim().length < 6) {
          setError('Please enter a valid business phone number.');
          return false;
        }
        if (businessLocation.trim().length < 2) {
          setError('Please enter your business location.');
          return false;
        }
      }
    }
    if (target === 5) {
      if (!termsAccepted || !privacyAccepted || !accuracyConfirmed) {
        setError('Please accept the Terms, Privacy Policy, and confirm your information is accurate.');
        return false;
      }
    }
    return true;
  };

  const handleNext = async () => {
    const ok = await validateStep(step);
    if (!ok) return;
    const next = Math.min(5, step + 1) as StepNum;
    persistDraftLocally(next);
    setStep(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async () => {
    if (!firebaseUser) return;
    const okUser = await validateStep(3);
    if (!okUser) {
      setStep(3);
      return;
    }
    const okConfirm = await validateStep(5);
    if (!okConfirm) return;

    setSaving(true);
    setError(null);
    const cleanHandle = normalizeUsername(handle);
    const nowIso = new Date().toISOString();
    const fullPhone = `${dialCode} ${phoneLocal.trim()}`.trim().slice(0, 30);

    try {
      const batch = writeBatch(db);
      const userRef = doc(db, 'users', firebaseUser.uid);
      const privateRef = doc(db, 'users', firebaseUser.uid, 'private', 'profile');

      // Reserve unique username atomically
      const oldHandle = normalizeUsername(profile?.handle || '');
      if (oldHandle && oldHandle !== cleanHandle) {
        batch.delete(doc(db, 'usernames', oldHandle));
      }
      if (cleanHandle !== oldHandle) {
        batch.set(doc(db, 'usernames', cleanHandle), {
          username: cleanHandle,
          uid: firebaseUser.uid,
          createdAt: serverTimestamp(),
        });
      }

      const userPayload: Record<string, unknown> = {
        displayName: displayName.trim().slice(0, 100),
        preferredName: preferredName.trim().slice(0, 60),
        handle: cleanHandle.slice(0, 40),
        photoURL: photoURL.trim().slice(0, 500),
        gender: gender.trim().slice(0, 30),
        country: country.trim().slice(0, 80),
        county: county.trim().slice(0, 80),
        city: city.trim().slice(0, 80),
        locationType: locationType.trim().slice(0, 20),
        currency,
        accountType,
        occupation: accountType === 'individual' ? occupation.trim().slice(0, 100) : '',
        joinReason: accountType === 'individual' ? joinReason.trim().slice(0, 240) : '',
        preferredContact: preferredContact.trim().slice(0, 30),
        businessName: accountType === 'business' ? businessName.trim().slice(0, 120) : '',
        businessCategory: accountType === 'business' ? businessCategory.trim().slice(0, 100) : '',
        businessLocation: accountType === 'business' ? businessLocation.trim().slice(0, 160) : '',
        businessWebsite: accountType === 'business' ? businessWebsite.trim().slice(0, 240) : '',
        businessRegNumber: accountType === 'business' ? businessRegNumber.trim().slice(0, 80) : '',
        termsAccepted: true,
        privacyAccepted: true,
        termsAcceptedAt: nowIso,
        privacyAcceptedAt: nowIso,
        termsVersion: POLICY_VERSIONS.terms,
        privacyVersion: POLICY_VERSIONS.privacy,
        accuracyConfirmed: true,
        accuracyConfirmedAt: nowIso,
        onboardingStep: 5,
        onboardingComplete: true,
        updatedAt: serverTimestamp(),
      };

      batch.update(userRef, userPayload);
      batch.set(
        privateRef,
        {
          uid: firebaseUser.uid,
          email: (firebaseUser.email || '').slice(0, 160),
          phone: fullPhone,
          altPhone: altPhone.trim().slice(0, 30),
          postalAddress: postalAddress.trim().slice(0, 160),
          businessPhone: accountType === 'business' ? businessPhone.trim().slice(0, 30) : '',
          businessEmail: accountType === 'business' ? businessEmail.trim().slice(0, 160) : '',
          payoutMethod: privateProfile?.payoutMethod || 'bank',
          bankName: privateProfile?.bankName || '',
          accountName: privateProfile?.accountName || displayName.trim().slice(0, 120),
          accountNumber: privateProfile?.accountNumber || '',
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      await batch.commit();
      void advanceReferralProfileCompleted(firebaseUser.uid).catch(() => undefined);
      if (draftKey) {
        try {
          window.localStorage.removeItem(draftKey);
        } catch {
          // Ignore
        }
      }
      await refreshPrivateProfile();
      setSubmitted(true);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}`);
    } finally {
      setSaving(false);
    }
  };

  if (submitted) {
    return (
      <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col relative overflow-x-clip">
        <AmbientBackdrop />
        <header className="relative z-10 glass-nav px-6 h-16 flex items-center justify-between">
          <BrandMark />
        </header>
        <main className="relative z-10 flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-lg glass-panel rounded-2xl p-8 sm:p-10 text-center space-y-5">
            <div className="w-14 h-14 rounded-2xl bg-[#00D98B]/15 border border-[#00D98B]/30 text-[#00D98B] flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <h1 className="tp-page-title text-[#F8FAFC]">Your client profile is complete</h1>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              Welcome to TASKPAYCOM, <span className="text-[#F8FAFC] font-medium">{preferredName || displayName}</span>. Your account (<span className="text-[#00D98B] font-medium">@{normalizeUsername(handle)}</span>) is verified and ready. You can add or update your payout banking details anytime inside Profile &amp; Security.
            </p>
            <button
              type="button"
              onClick={() => onComplete('Client profile completed. Welcome to TASKPAYCOM!')}
              className="cta-emerald-glow w-full inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold cursor-pointer"
            >
              Enter Client Workplace
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050A12] text-[#F8FAFC] flex flex-col relative overflow-x-clip">
      <AmbientBackdrop />

      <header className="sticky top-0 z-20 glass-nav px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <BrandMark />
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveAndExit}
            className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-xl cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Save &amp; continue later</span>
          </button>
          <button
            type="button"
            onClick={signOut}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 flex items-start justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-2xl glass-panel rounded-2xl p-6 sm:p-9">
          {/* Header & Progress Bar */}
          <div className="mb-7">
            <p className="text-xs font-semibold text-[#00D98B] tracking-wide mb-1">
              TASKPAYCOM Client Registration · Step {step} of 5
            </p>
            <h1 className="tp-page-title text-[#F8FAFC]">
              {step === 1 && 'Personal Information'}
              {step === 2 && 'Location Information'}
              {step === 3 && 'Account Setup'}
              {step === 4 && 'Client Profile'}
              {step === 5 && 'Review, Verification & Confirmation'}
            </h1>
            <p className="text-xs text-[#94A3B8] mt-1">
              {step === 1 && 'Tell us about yourself so we can prepare your verified client profile.'}
              {step === 2 && 'Provide your location details. Fields adapt automatically to your country.'}
              {step === 3 && 'Reserve your unique username and confirm your wallet display currency.'}
              {step === 4 && 'Let us know whether you are joining as an individual or business client.'}
              {step === 5 && 'Review your details, confirm policy acceptance, and finish setting up your workplace.'}
            </p>

            <div className="mt-5 grid grid-cols-5 gap-2">
              {STEP_LABELS.map((item) => {
                const done = item.num < step;
                const active = item.num === step;
                return (
                  <div key={item.num} className="space-y-1.5">
                    <div
                      className={`h-1.5 rounded-full transition-colors ${
                        done || active ? 'bg-[#00D98B]' : 'bg-white/10'
                      }`}
                    />
                    <span
                      className={`hidden sm:block text-[11px] font-medium truncate ${
                        active ? 'text-[#00D98B]' : done ? 'text-[#CBD5E1]' : 'text-[#64748B]'
                      }`}
                    >
                      {item.num}. {item.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {error && (
            <div className="mb-5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
              {error}
            </div>
          )}
          {notice && (
            <div className="mb-5 p-3.5 rounded-xl bg-[#00D98B]/10 border border-[#00D98B]/25 text-xs text-[#00D98B]">
              {notice}
            </div>
          )}

          {/* STEP 1 — PERSONAL */}
          {step === 1 && (
            <div className="space-y-4">
              {/* Photo preview & upload */}
              <div className="flex flex-wrap items-center gap-4 p-4 rounded-xl bg-[#080F1B]/70 border border-white/[0.08]">
                <div className="w-16 h-16 rounded-full bg-[#0D1726] border border-white/15 overflow-hidden flex items-center justify-center shrink-0">
                  {photoURL ? (
                    <img src={photoURL} alt="Profile preview" className="w-full h-full object-cover" />
                  ) : (
                    <User className="w-6 h-6 text-[#64748B]" />
                  )}
                </div>
                <div className="flex-1 min-w-[200px] space-y-2">
                  <p className="text-xs font-medium text-[#F8FAFC]">Profile Photograph (optional)</p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handlePhotoUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingPhoto}
                      onClick={() => fileInputRef.current?.click()}
                      className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-[#F8FAFC] rounded-lg cursor-pointer"
                    >
                      {uploadingPhoto ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                      {uploadingPhoto ? 'Uploading...' : 'Upload Photo'}
                    </button>
                    <input
                      type="url"
                      value={photoURL}
                      onChange={(e) => setPhotoURL(e.target.value)}
                      maxLength={500}
                      placeholder="or paste https:// image URL"
                      className="tp-input py-1.5 text-xs flex-1 min-w-[160px]"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Full Legal Name *</label>
                  <input
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    maxLength={100}
                    placeholder="Matches your payout account"
                    className="tp-input"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Preferred Name (optional)</label>
                  <input
                    value={preferredName}
                    onChange={(e) => setPreferredName(e.target.value)}
                    maxLength={60}
                    placeholder="How should we greet you?"
                    className="tp-input"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Verified Email Address *</label>
                  <div className="tp-input flex items-center justify-between gap-2 bg-[#080F1B]/60 text-[#94A3B8]">
                    <span className="truncate">{firebaseUser?.email}</span>
                    <span className="text-[11px] font-semibold text-[#00D98B] shrink-0">Verified</span>
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Primary Phone Number (kept private) *</label>
                  <div className="flex gap-2">
                    <select
                      value={dialCode}
                      onChange={(e) => setDialCode(e.target.value)}
                      className="tp-input w-40 shrink-0"
                    >
                      {DIAL_CODES.map((d) => (
                        <option key={d.label} value={d.code} className="bg-[#080F1B]">
                          {d.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="tel"
                      value={phoneLocal}
                      onChange={(e) => setPhoneLocal(e.target.value)}
                      maxLength={20}
                      placeholder="700 000 000"
                      className="tp-input flex-1"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Alternative Phone (optional)</label>
                  <input
                    type="tel"
                    value={altPhone}
                    onChange={(e) => setAltPhone(e.target.value)}
                    maxLength={30}
                    placeholder="Optional backup number"
                    className="tp-input"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Gender (optional)</label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value)}
                    className="tp-input"
                  >
                    <option value="" className="bg-[#080F1B]">Select if you wish</option>
                    <option value="female" className="bg-[#080F1B]">Female</option>
                    <option value="male" className="bg-[#080F1B]">Male</option>
                    <option value="non_binary" className="bg-[#080F1B]">Non-binary</option>
                    <option value="prefer_not_to_say" className="bg-[#080F1B]">Prefer not to say</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2 — LOCATION */}
          {step === 2 && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Search &amp; Select Country *</label>
                <input
                  type="text"
                  value={countrySearch}
                  onChange={(e) => setCountrySearch(e.target.value)}
                  placeholder="Filter countries (e.g. Kenya, Nigeria, Ghana)..."
                  className="tp-input mb-2 text-xs py-2"
                />
                <select
                  value={country}
                  onChange={(e) => handleCountrySelect(e.target.value)}
                  className="tp-input"
                >
                  {filteredCountries.map((c) => (
                    <option key={c.code} value={c.name} className="bg-[#080F1B]">
                      {c.name} ({c.dialCode})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                    {activeCountry.regionLabel} *
                  </label>
                  {activeCountry.regions.length > 0 ? (
                    <>
                      <input
                        type="text"
                        value={regionSearch}
                        onChange={(e) => setRegionSearch(e.target.value)}
                        placeholder={`Search ${activeCountry.regionLabel.toLowerCase()}...`}
                        className="tp-input mb-2 text-xs py-2"
                      />
                      <select
                        value={county}
                        onChange={(e) => {
                          setCounty(e.target.value);
                          setCity('');
                        }}
                        className="tp-input"
                      >
                        <option value="" className="bg-[#080F1B]">
                          Select {activeCountry.regionLabel}
                        </option>
                        {filteredRegions.map((r) => (
                          <option key={r} value={r} className="bg-[#080F1B]">
                            {r}
                          </option>
                        ))}
                      </select>
                    </>
                  ) : (
                    <input
                      value={county}
                      onChange={(e) => setCounty(e.target.value)}
                      maxLength={80}
                      placeholder={`Enter your ${activeCountry.regionLabel.toLowerCase()}`}
                      className="tp-input"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Town / City *</label>
                  <input
                    list="town-suggestions"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    maxLength={80}
                    placeholder={activeCountry.name === 'Kenya' ? 'e.g. Westlands, Mombasa, Eldoret' : 'Enter your town or city'}
                    className="tp-input"
                  />
                  {suggestedTowns.length > 0 && (
                    <datalist id="town-suggestions">
                      {suggestedTowns.map((t) => (
                        <option key={t} value={t} />
                      ))}
                    </datalist>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Location Type (optional)</label>
                  <select
                    value={locationType}
                    onChange={(e) => setLocationType(e.target.value)}
                    className="tp-input"
                  >
                    <option value="residential" className="bg-[#080F1B]">Residential</option>
                    <option value="business" className="bg-[#080F1B]">Business Premises</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Postal Address (optional, private)</label>
                  <input
                    value={postalAddress}
                    onChange={(e) => setPostalAddress(e.target.value)}
                    maxLength={160}
                    placeholder="e.g. P.O. Box 12345 - 00100"
                    className="tp-input"
                  />
                </div>
              </div>
            </div>
          )}

          {/* STEP 3 — ACCOUNT */}
          {step === 3 && (
            <div className="space-y-5">
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Unique Username *</label>
                <div className="flex gap-2">
                  <input
                    value={handle}
                    onChange={(e) => {
                      setHandle(e.target.value);
                      setUsernameStatus('idle');
                    }}
                    maxLength={40}
                    placeholder="e.g. wanjiku_client"
                    className="tp-input flex-1"
                  />
                  <button
                    type="button"
                    onClick={() => void checkUsernameAvailability()}
                    disabled={usernameStatus === 'checking'}
                    className="glass-btn px-4 py-2 text-xs font-medium text-[#F8FAFC] rounded-xl shrink-0 cursor-pointer"
                  >
                    {usernameStatus === 'checking' ? 'Checking...' : 'Check'}
                  </button>
                </div>
                {usernameStatus === 'available' && (
                  <p className="text-xs text-[#00D98B] mt-1.5 font-medium">
                    @{normalizeUsername(handle)} is available.
                  </p>
                )}
                {usernameStatus === 'taken' && (
                  <p className="text-xs text-rose-300 mt-1.5 font-medium">
                    That username is already reserved. Choose another.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-2">Preferred Wallet Currency Display</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {(Object.keys(CURRENCY_CONFIG) as CurrencyCode[]).map((code) => {
                    const cfg = CURRENCY_CONFIG[code];
                    const selected = currency === code;
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setCurrency(code)}
                        className={`p-3 text-left rounded-xl border transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#00D98B] bg-[#00D98B]/12 text-[#F8FAFC]'
                            : 'border-white/10 bg-[#080F1B]/70 hover:border-white/25 text-[#CBD5E1]'
                        }`}
                      >
                        <div className="text-sm font-bold tabular-nums">{code} ({cfg.symbol})</div>
                        <div className="text-[11px] text-[#94A3B8] truncate">{cfg.label}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[#080F1B]/70 border border-white/[0.08] flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-[#00D98B] shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <p className="font-semibold text-[#F8FAFC]">Account Security Method: {authProviderLabel}</p>
                  <p className="text-[#94A3B8] leading-relaxed">
                    Passwords are never stored in Firestore. Google accounts do not need a separate password to access TASKPAYCOM.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* STEP 4 — CLIENT PROFILE */}
          {step === 4 && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setAccountType('individual')}
                  className={`p-4 rounded-xl border text-left flex items-start gap-3 transition-colors cursor-pointer ${
                    accountType === 'individual'
                      ? 'border-[#00D98B] bg-[#00D98B]/12'
                      : 'border-white/10 bg-[#080F1B]/70 hover:border-white/25'
                  }`}
                >
                  <User className="w-5 h-5 text-[#00D98B] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-[#F8FAFC]">Individual Client</p>
                    <p className="text-xs text-[#94A3B8] mt-0.5">Personal account for tasks, wallet &amp; payouts.</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setAccountType('business')}
                  className={`p-4 rounded-xl border text-left flex items-start gap-3 transition-colors cursor-pointer ${
                    accountType === 'business'
                      ? 'border-[#00D98B] bg-[#00D98B]/12'
                      : 'border-white/10 bg-[#080F1B]/70 hover:border-white/25'
                  }`}
                >
                  <Building2 className="w-5 h-5 text-[#38BDF8] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-[#F8FAFC]">Business or Organization</p>
                    <p className="text-xs text-[#94A3B8] mt-0.5">Company or team account details.</p>
                  </div>
                </button>
              </div>

              {accountType === 'individual' ? (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Occupation or Area of Activity (optional)</label>
                    <input
                      value={occupation}
                      onChange={(e) => setOccupation(e.target.value)}
                      maxLength={100}
                      placeholder="e.g. Student, Freelancer, Designer"
                      className="tp-input"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Reason for Joining TASKPAYCOM *</label>
                    <textarea
                      rows={2}
                      value={joinReason}
                      onChange={(e) => setJoinReason(e.target.value)}
                      maxLength={240}
                      placeholder="e.g. Completing verified campaigns and tracking rewards in my wallet"
                      className="tp-input"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Preferred Contact Method</label>
                    <select
                      value={preferredContact}
                      onChange={(e) => setPreferredContact(e.target.value)}
                      className="tp-input"
                    >
                      <option value="email" className="bg-[#080F1B]">Email</option>
                      <option value="phone" className="bg-[#080F1B]">Phone Call / SMS</option>
                      <option value="whatsapp" className="bg-[#080F1B]">WhatsApp</option>
                    </select>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Business / Organization Name *</label>
                    <input
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      maxLength={120}
                      placeholder="Registered trading name"
                      className="tp-input"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Industry / Category *</label>
                    <select
                      value={businessCategory}
                      onChange={(e) => setBusinessCategory(e.target.value)}
                      className="tp-input"
                    >
                      {BUSINESS_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat} className="bg-[#080F1B]">{cat}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Business Phone (private) *</label>
                    <input
                      type="tel"
                      value={businessPhone}
                      onChange={(e) => setBusinessPhone(e.target.value)}
                      maxLength={30}
                      placeholder="+254 ..."
                      className="tp-input"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Business Email (optional, private)</label>
                    <input
                      type="email"
                      value={businessEmail}
                      onChange={(e) => setBusinessEmail(e.target.value)}
                      maxLength={160}
                      placeholder="office@company.com"
                      className="tp-input"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Business Location *</label>
                    <input
                      value={businessLocation}
                      onChange={(e) => setBusinessLocation(e.target.value)}
                      maxLength={160}
                      placeholder="Street, building, or area"
                      className="tp-input"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Website / Social Page (optional)</label>
                    <input
                      type="url"
                      value={businessWebsite}
                      onChange={(e) => setBusinessWebsite(e.target.value)}
                      maxLength={240}
                      placeholder="https://..."
                      className="tp-input"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Registration Number (optional)</label>
                    <input
                      value={businessRegNumber}
                      onChange={(e) => setBusinessRegNumber(e.target.value)}
                      maxLength={80}
                      placeholder="Only where required"
                      className="tp-input"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 5 — REVIEW & CONFIRM */}
          {step === 5 && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {[
                  {
                    s: 1 as StepNum,
                    title: 'Personal',
                    lines: [
                      displayName,
                      preferredName ? `Preferred: ${preferredName}` : '',
                      firebaseUser?.email || '',
                      `${dialCode} ${phoneLocal.trim()}`,
                    ].filter(Boolean),
                  },
                  {
                    s: 2 as StepNum,
                    title: 'Location',
                    lines: [country, `${activeCountry.regionLabel}: ${county}`, city, postalAddress].filter(Boolean),
                  },
                  {
                    s: 3 as StepNum,
                    title: 'Account',
                    lines: [`@${normalizeUsername(handle)}`, `Currency: ${currency}`, authProviderLabel],
                  },
                  {
                    s: 4 as StepNum,
                    title: accountType === 'business' ? 'Business Profile' : 'Individual Profile',
                    lines:
                      accountType === 'business'
                        ? [businessName, businessCategory, businessLocation].filter(Boolean)
                        : [occupation || 'Individual client', `Contact: ${preferredContact}`, joinReason].filter(Boolean),
                  },
                ].map((block) => (
                  <div
                    key={block.title}
                    className="p-4 rounded-xl bg-[#080F1B]/70 border border-white/[0.08] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#00D98B]">{block.title}</span>
                      <button
                        type="button"
                        onClick={() => setStep(block.s)}
                        className="inline-flex items-center gap-1 text-[11px] text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" /> Edit
                      </button>
                    </div>
                    {block.lines.map((line, i) => (
                      <p key={i} className="text-[#CBD5E1] truncate">{line}</p>
                    ))}
                  </div>
                ))}
              </div>

              <div className="p-4 rounded-xl bg-[#080F1B]/70 border border-white/[0.08] space-y-3">
                <label className="flex items-start gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={(e) => setTermsAccepted(e.target.checked)}
                    className="mt-0.5 accent-[#00D98B] rounded"
                  />
                  <span>
                    I accept the{' '}
                    <a href="/terms" target="_blank" rel="noopener noreferrer" className="text-[#00D98B] underline underline-offset-2">
                      Terms of Service
                    </a>{' '}
                    ({POLICY_VERSIONS.terms}). *
                  </span>
                </label>
                <label className="flex items-start gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={privacyAccepted}
                    onChange={(e) => setPrivacyAccepted(e.target.checked)}
                    className="mt-0.5 accent-[#00D98B] rounded"
                  />
                  <span>
                    I accept the{' '}
                    <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-[#00D98B] underline underline-offset-2">
                      Privacy Policy
                    </a>{' '}
                    ({POLICY_VERSIONS.privacy}). *
                  </span>
                </label>
                <label className="flex items-start gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={accuracyConfirmed}
                    onChange={(e) => setAccuracyConfirmed(e.target.checked)}
                    className="mt-0.5 accent-[#00D98B] rounded"
                  />
                  <span>
                    I confirm that the information submitted above is accurate and belongs to me or my authorized organization. *
                  </span>
                </label>
              </div>
            </div>
          )}

          {/* Footer Navigation */}
          <div className="mt-8 pt-6 border-t border-white/[0.08] flex items-center justify-between gap-4">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.max(1, s - 1) as StepNum)}
                className="glass-btn inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-[#F8FAFC] rounded-xl cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Previous
              </button>
            ) : (
              <span />
            )}

            {step < 5 ? (
              <button
                type="button"
                onClick={() => void handleNext()}
                className="cta-emerald-glow inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] rounded-xl cursor-pointer"
              >
                Continue
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSubmit()}
                className="cta-emerald-glow inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-[#050A12] bg-[#00D98B] hover:bg-[#0BE897] disabled:opacity-60 rounded-xl cursor-pointer"
              >
                <Check className="w-4 h-4" />
                {saving ? 'Completing Setup...' : 'Confirm & Create Workplace'}
              </button>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
