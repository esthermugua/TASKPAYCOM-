import { useEffect, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { CheckCircle2, Lock, ShieldCheck, UserCheck } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  CURRENCY_CONFIG,
  ROLE_LABELS,
  STAFF_PERMISSIONS,
  type CurrencyCode,
} from '../../config/brand';
import { formatDateTime } from '../../lib/format';
import type { PayoutMethod } from '../../types';

import { BUSINESS_CATEGORIES, COUNTRIES } from '../../config/locations';

interface ProfileSecurityViewProps {
  onToast: (type: 'success' | 'error', text: string) => void;
}

export function ProfileSecurityView({ onToast }: ProfileSecurityViewProps) {
  const { firebaseUser, profile, privateProfile, role, permissions, refreshPrivateProfile } = useAuth();

  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [preferredName, setPreferredName] = useState(profile?.preferredName || '');
  const [handle, setHandle] = useState(profile?.handle || '');
  const [gender, setGender] = useState(profile?.gender || '');
  const [photoURL, setPhotoURL] = useState(profile?.photoURL || '');
  const [country, setCountry] = useState(profile?.country || '');
  const [county, setCounty] = useState(profile?.county || '');
  const [city, setCity] = useState(profile?.city || '');
  const [locationType, setLocationType] = useState(profile?.locationType || '');
  const [accountType, setAccountType] = useState<'individual' | 'business'>(profile?.accountType || 'individual');
  const [occupation, setOccupation] = useState(profile?.occupation || '');
  const [joinReason, setJoinReason] = useState(profile?.joinReason || '');
  const [preferredContact, setPreferredContact] = useState(profile?.preferredContact || 'Email');
  const [businessName, setBusinessName] = useState(profile?.businessName || '');
  const [businessCategory, setBusinessCategory] = useState(profile?.businessCategory || '');
  const [businessLocation, setBusinessLocation] = useState(profile?.businessLocation || '');
  const [businessWebsite, setBusinessWebsite] = useState(profile?.businessWebsite || '');
  const [businessRegNumber, setBusinessRegNumber] = useState(profile?.businessRegNumber || '');
  const [staffIdNumber, setStaffIdNumber] = useState(profile?.staffIdNumber || '');
  const [adminIdNumber, setAdminIdNumber] = useState(profile?.adminIdNumber || '');
  const [currency, setCurrency] = useState<CurrencyCode>(profile?.currency || 'USD');
  const [phone, setPhone] = useState(privateProfile?.phone || '');
  const [altPhone, setAltPhone] = useState(privateProfile?.altPhone || '');
  const [postalAddress, setPostalAddress] = useState(privateProfile?.postalAddress || '');
  const [businessPhone, setBusinessPhone] = useState(privateProfile?.businessPhone || '');
  const [businessEmail, setBusinessEmail] = useState(privateProfile?.businessEmail || '');
  const [payoutMethod, setPayoutMethod] = useState<PayoutMethod>(privateProfile?.payoutMethod || 'bank');
  const [bankName, setBankName] = useState(privateProfile?.bankName || '');
  const [accountName, setAccountName] = useState(privateProfile?.accountName || '');
  const [accountNumber, setAccountNumber] = useState(privateProfile?.accountNumber || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.displayName || '');
      setPreferredName(profile.preferredName || '');
      setHandle(profile.handle || '');
      setGender(profile.gender || '');
      setPhotoURL(profile.photoURL || '');
      setCountry(profile.country || '');
      setCounty(profile.county || '');
      setCity(profile.city || '');
      setLocationType(profile.locationType || '');
      setAccountType(profile.accountType || 'individual');
      setOccupation(profile.occupation || '');
      setJoinReason(profile.joinReason || '');
      setPreferredContact(profile.preferredContact || 'Email');
      setBusinessName(profile.businessName || '');
      setBusinessCategory(profile.businessCategory || '');
      setBusinessLocation(profile.businessLocation || '');
      setBusinessWebsite(profile.businessWebsite || '');
      setBusinessRegNumber(profile.businessRegNumber || '');
      setStaffIdNumber(profile.staffIdNumber || '');
      setAdminIdNumber(profile.adminIdNumber || '');
      setCurrency(profile.currency || 'USD');
    }
  }, [profile]);

  useEffect(() => {
    if (privateProfile) {
      setPhone(privateProfile.phone || '');
      setAltPhone(privateProfile.altPhone || '');
      setPostalAddress(privateProfile.postalAddress || '');
      setBusinessPhone(privateProfile.businessPhone || '');
      setBusinessEmail(privateProfile.businessEmail || '');
      setPayoutMethod(privateProfile.payoutMethod || 'bank');
      setBankName(privateProfile.bankName || '');
      setAccountName(privateProfile.accountName || '');
      setAccountNumber(privateProfile.accountNumber || '');
    }
  }, [privateProfile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    if (displayName.trim().length < 2) {
      onToast('error', 'Display name must be at least 2 characters.');
      return;
    }
    setSaving(true);
    try {
      const profileUpdates: Record<string, unknown> = {
        displayName: displayName.trim().slice(0, 100),
        preferredName: preferredName.trim().slice(0, 60),
        handle: handle.trim().replace(/^@/, '').slice(0, 40),
        gender: gender.trim().slice(0, 30),
        photoURL: photoURL.trim().slice(0, 500),
        country: country.trim().slice(0, 80),
        county: county.trim().slice(0, 80),
        city: city.trim().slice(0, 80),
        locationType: locationType.trim().slice(0, 20),
        accountType,
        occupation: occupation.trim().slice(0, 100),
        joinReason: joinReason.trim().slice(0, 240),
        preferredContact: preferredContact.trim().slice(0, 30),
        businessName: businessName.trim().slice(0, 120),
        businessCategory: businessCategory.trim().slice(0, 100),
        businessLocation: businessLocation.trim().slice(0, 160),
        businessWebsite: businessWebsite.trim().slice(0, 240),
        businessRegNumber: businessRegNumber.trim().slice(0, 80),
        currency,
        updatedAt: serverTimestamp(),
      };
      if (role === 'staff') {
        profileUpdates.staffIdNumber = staffIdNumber.trim().slice(0, 60);
      }
      if (role === 'admin' || role === 'super_admin') {
        profileUpdates.adminIdNumber = adminIdNumber.trim().slice(0, 60);
      }
      await updateDoc(doc(db, 'users', firebaseUser.uid), profileUpdates);
      await setDoc(doc(db, 'users', firebaseUser.uid, 'private', 'profile'), {
        uid: firebaseUser.uid,
        email: (firebaseUser.email || '').slice(0, 160),
        phone: phone.trim().slice(0, 30),
        altPhone: altPhone.trim().slice(0, 30),
        postalAddress: postalAddress.trim().slice(0, 160),
        businessPhone: businessPhone.trim().slice(0, 30),
        businessEmail: businessEmail.trim().slice(0, 160),
        payoutMethod,
        bankName: bankName.trim().slice(0, 100),
        accountName: accountName.trim().slice(0, 120),
        accountNumber: accountNumber.trim().slice(0, 40),
        updatedAt: serverTimestamp(),
      });
      await refreshPrivateProfile();
      onToast('success', 'Profile and payout details updated.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}`);
    } finally {
      setSaving(false);
    }
  };

  const activePermLabels = STAFF_PERMISSIONS.filter((p) => permissions.includes(p.id));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="tp-page-title text-[#F8FAFC]">Profile, Verification &amp; Security</h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Manage your identity, wallet currency, isolated payout destination, and inspect verified access credentials.
        </p>
      </div>

      {/* Verification & Security Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="glass-card rounded-2xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-[#00D98B] text-xs font-semibold">
            <CheckCircle2 className="w-4 h-4" />
            Email Verification
          </div>
          <p className="text-sm font-semibold text-[#F8FAFC]">
            {firebaseUser?.emailVerified ? 'Verified Google Account' : 'Unverified'}
          </p>
          <p className="text-xs text-[#94A3B8] truncate">{firebaseUser?.email}</p>
        </div>

        <div className="glass-card rounded-2xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-[#C4B5FD] text-xs font-semibold">
            <ShieldCheck className="w-4 h-4" />
            Assigned Role &amp; Status
          </div>
          <p className="text-sm font-semibold text-[#F8FAFC]">
            {ROLE_LABELS[role]} · <span className="capitalize text-[#00D98B]">{profile?.status || 'active'}</span>
          </p>
          <p className="text-xs text-[#94A3B8] truncate">
            {profile?.department || 'Client Account'}
            {profile?.position ? ` · ${profile.position}` : ''}
          </p>
        </div>

        <div className="glass-card rounded-2xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-[#38BDF8] text-xs font-semibold">
            <Lock className="w-4 h-4" />
            Session Security
          </div>
          <p className="text-sm font-semibold text-[#F8FAFC] truncate">
            UID: {firebaseUser?.uid.slice(0, 12)}...
          </p>
          <p className="text-xs text-[#94A3B8] tabular-nums">
            Last login: {formatDateTime(profile?.lastLoginAt)}
          </p>
        </div>
      </div>

      {/* Editable Profile & Isolated Payout Form */}
      <form onSubmit={handleSave} className="glass-panel rounded-2xl p-6 space-y-6">
        <div className="flex items-center gap-2.5">
          <UserCheck className="w-5 h-5 text-[#00D98B]" />
          <h2 className="tp-card-title text-[#F8FAFC]">Personal &amp; Payout Details</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Full Legal Name</label>
            <input
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={100}
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Preferred Name</label>
            <input
              value={preferredName}
              onChange={(e) => setPreferredName(e.target.value)}
              maxLength={60}
              placeholder="Optional display greeting"
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Username</label>
            <input
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              maxLength={40}
              placeholder="e.g. adebayo_client"
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Gender (optional)</label>
            <select value={gender} onChange={(e) => setGender(e.target.value)} className="tp-input">
              <option value="">Prefer not to say</option>
              <option value="Female">Female</option>
              <option value="Male">Male</option>
              <option value="Non-binary">Non-binary</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Country</label>
            <input
              list="profile-countries"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              maxLength={80}
              placeholder="e.g. Kenya, Nigeria, Ghana"
              className="tp-input"
            />
            <datalist id="profile-countries">
              {COUNTRIES.map((c) => (
                <option key={c.code} value={c.name} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">County / Region / State</label>
            <input
              value={county}
              onChange={(e) => setCounty(e.target.value)}
              maxLength={80}
              placeholder="e.g. Nairobi, Lagos"
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Town / City</label>
            <input
              value={city}
              onChange={(e) => setCity(e.target.value)}
              maxLength={80}
              placeholder="e.g. Westlands, Ikeja"
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Location Type</label>
            <select value={locationType} onChange={(e) => setLocationType(e.target.value)} className="tp-input">
              <option value="">Select type</option>
              <option value="Urban">Urban</option>
              <option value="Suburban">Suburban</option>
              <option value="Rural">Rural</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Profile Photograph URL (optional)</label>
            <input
              type="url"
              value={photoURL}
              onChange={(e) => setPhotoURL(e.target.value)}
              maxLength={500}
              placeholder="https://..."
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Wallet Currency Display</label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="tp-input"
            >
              {Object.entries(CURRENCY_CONFIG).map(([code, meta]) => (
                <option key={code} value={code}>
                  {code} — {meta.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Phone Number (Private)</label>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={30}
              placeholder="+254 ..."
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Alternative Phone (Private)</label>
            <input
              value={altPhone}
              onChange={(e) => setAltPhone(e.target.value)}
              maxLength={30}
              placeholder="Optional backup number"
              className="tp-input"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Postal Address (Private)</label>
            <input
              value={postalAddress}
              onChange={(e) => setPostalAddress(e.target.value)}
              maxLength={160}
              placeholder="P.O. Box or street address"
              className="tp-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Preferred Contact Method</label>
            <select value={preferredContact} onChange={(e) => setPreferredContact(e.target.value)} className="tp-input">
              <option value="Email">Email</option>
              <option value="Phone">Phone</option>
              <option value="WhatsApp">WhatsApp</option>
              <option value="SMS">SMS</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Account Type</label>
            <select
              value={accountType}
              onChange={(e) => setAccountType(e.target.value as 'individual' | 'business')}
              className="tp-input"
            >
              <option value="individual">Individual</option>
              <option value="business">Business</option>
            </select>
          </div>
          {accountType === 'individual' ? (
            <>
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Occupation</label>
                <input
                  value={occupation}
                  onChange={(e) => setOccupation(e.target.value)}
                  maxLength={100}
                  className="tp-input"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Primary Goal on TASKPAYCOM</label>
                <input
                  value={joinReason}
                  onChange={(e) => setJoinReason(e.target.value)}
                  maxLength={240}
                  className="tp-input"
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Business Name</label>
                <input
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  maxLength={120}
                  className="tp-input"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Business Category</label>
                <select value={businessCategory} onChange={(e) => setBusinessCategory(e.target.value)} className="tp-input">
                  <option value="">Select category</option>
                  {BUSINESS_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Business Location</label>
                <input
                  value={businessLocation}
                  onChange={(e) => setBusinessLocation(e.target.value)}
                  maxLength={160}
                  className="tp-input"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Business Registration Number</label>
                <input
                  value={businessRegNumber}
                  onChange={(e) => setBusinessRegNumber(e.target.value)}
                  maxLength={80}
                  className="tp-input"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Business Website</label>
                <input
                  value={businessWebsite}
                  onChange={(e) => setBusinessWebsite(e.target.value)}
                  maxLength={240}
                  placeholder="https://"
                  className="tp-input"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Business Phone (Private)</label>
                <input
                  value={businessPhone}
                  onChange={(e) => setBusinessPhone(e.target.value)}
                  maxLength={30}
                  className="tp-input"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Business Email (Private)</label>
                <input
                  type="email"
                  value={businessEmail}
                  onChange={(e) => setBusinessEmail(e.target.value)}
                  maxLength={160}
                  className="tp-input"
                />
              </div>
            </>
          )}
          {role === 'staff' && (
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Staff Identification Number</label>
              <input
                value={staffIdNumber}
                onChange={(e) => setStaffIdNumber(e.target.value)}
                maxLength={60}
                placeholder="e.g. STF-1042"
                className="tp-input"
              />
            </div>
          )}
          {(role === 'admin' || role === 'super_admin') && (
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Administrator Identification</label>
              <input
                value={adminIdNumber}
                onChange={(e) => setAdminIdNumber(e.target.value)}
                maxLength={60}
                placeholder="e.g. ADM-001"
                className="tp-input"
              />
            </div>
          )}
        </div>

        <div className="pt-4 border-t border-white/[0.08] flex flex-wrap gap-x-8 gap-y-2 text-xs text-[#94A3B8]">
          <span>Registered: <span className="text-[#F8FAFC] tabular-nums">{formatDateTime(profile?.createdAt)}</span></span>
          <span>
            Terms:{' '}
            <span className={profile?.termsAccepted ? 'text-[#00D98B] font-medium' : 'text-amber-300'}>
              {profile?.termsAccepted ? `Accepted (${profile.termsVersion || 'v1.0'})` : 'Not recorded'}
            </span>
          </span>
          <span>
            Privacy:{' '}
            <span className={profile?.privacyAccepted ? 'text-[#00D98B] font-medium' : 'text-amber-300'}>
              {profile?.privacyAccepted ? `Accepted (${profile.privacyVersion || 'v1.0'})` : 'Not recorded'}
            </span>
          </span>
          {profile?.accuracyConfirmed && (
            <span>
              Accuracy Confirmed:{' '}
              <span className="text-[#00D98B] font-medium">
                {profile.accuracyConfirmedAt ? profile.accuracyConfirmedAt.slice(0, 10) : 'Yes'}
              </span>
            </span>
          )}
        </div>

        <div className="pt-5 border-t border-white/[0.08] space-y-4">
          <p className="text-xs font-semibold text-[#38BDF8]">
            Isolated Payout Destination (visible only to you and Super Admin)
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Payout Method</label>
              <select
                value={payoutMethod}
                onChange={(e) => setPayoutMethod(e.target.value as PayoutMethod)}
                className="tp-input"
              >
                <option value="bank">Bank Account</option>
                <option value="mobile_money">Mobile Money</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">
                {payoutMethod === 'bank' ? 'Bank Name' : 'Mobile Network / Provider'}
              </label>
              <input
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                className="tp-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Account Holder Name</label>
              <input
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                className="tp-input"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#CBD5E1] mb-1.5">Account / Wallet Number</label>
              <input
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                className="tp-input"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="cta-emerald-glow px-5 py-2.5 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-semibold disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>

      {activePermLabels.length > 0 && (
        <div className="glass-panel rounded-2xl p-6 space-y-3">
          <h2 className="tp-card-title text-[#F8FAFC]">Active Role Permissions</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {activePermLabels.map((p) => (
              <div key={p.id} className="p-3.5 rounded-xl bg-[#080F1B]/70 border border-white/[0.08]">
                <p className="text-xs font-semibold text-[#00D98B]">{p.label}</p>
                <p className="text-[11px] text-[#94A3B8] mt-1">{p.description}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
