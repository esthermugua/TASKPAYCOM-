export interface CountrySpec {
  code: string;
  name: string;
  dialCode: string;
  regionLabel: string;
  defaultCurrency: 'USD' | 'NGN' | 'KES' | 'GHS';
  regions: string[];
  sampleCities?: Record<string, string[]>;
}

export const KENYA_COUNTIES: string[] = [
  'Baringo', 'Bomet', 'Bungoma', 'Busia', 'Elgeyo-Marakwet', 'Embu', 'Garissa',
  'Homa Bay', 'Isiolo', 'Kajiado', 'Kakamega', 'Kericho', 'Kiambu', 'Kilifi',
  'Kirinyaga', 'Kisii', 'Kisumu', 'Kitui', 'Kwale', 'Laikipia', 'Lamu',
  'Machakos', 'Makueni', 'Mandera', 'Marsabit', 'Meru', 'Migori', 'Mombasa',
  'Murang’a', 'Nairobi', 'Nakuru', 'Nandi', 'Narok', 'Nyamira', 'Nyandarua',
  'Nyeri', 'Samburu', 'Siaya', 'Taita-Taveta', 'Tana River', 'Tharaka-Nithi',
  'Trans Nzoia', 'Turkana', 'Uasin Gishu', 'Vihiga', 'Wajir', 'West Pokot',
];

export const KENYA_TOWNS: Record<string, string[]> = {
  Nairobi: ['Westlands', 'Kilimani', 'CBD', 'Kasarani', 'Embakasi', 'Lang’ata', 'Karen', 'Roysambu'],
  Mombasa: ['Nyali', 'Mvita', 'Bamburi', 'Likoni', 'Kisauni', 'Changamwe'],
  Kisumu: ['Kisumu Central', 'Milimani', 'Kondele', 'Ahero', 'Maseno'],
  Nakuru: ['Nakuru Town', 'Naivasha', 'Gilgil', 'Njoro', 'Molo'],
  Kiambu: ['Thika', 'Ruiru', 'Kikuyu', 'Kiambu Town', 'Limuru', 'Juja'],
  'Uasin Gishu': ['Eldoret', 'Burnt Forest', 'Turbo', 'Moiben'],
  Machakos: ['Machakos Town', 'Athi River', 'Syokimau', 'Kangundo'],
  Kajiado: ['Kitengela', 'Ngong', 'Rongai', 'Kajiado Town'],
  Kilifi: ['Malindi', 'Kilifi Town', 'Mtwapa', 'Watamu'],
  Nyeri: ['Nyeri Town', 'Karatina', 'Naro Moru', 'Othaya'],
};

export const COUNTRIES: CountrySpec[] = [
  {
    code: 'KE',
    name: 'Kenya',
    dialCode: '+254',
    regionLabel: 'County',
    defaultCurrency: 'KES',
    regions: KENYA_COUNTIES,
    sampleCities: KENYA_TOWNS,
  },
  {
    code: 'NG',
    name: 'Nigeria',
    dialCode: '+234',
    regionLabel: 'State',
    defaultCurrency: 'NGN',
    regions: [
      'Abia', 'Abuja (FCT)', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa',
      'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu',
      'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara',
      'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau',
      'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
    ],
  },
  {
    code: 'GH',
    name: 'Ghana',
    dialCode: '+233',
    regionLabel: 'Region',
    defaultCurrency: 'GHS',
    regions: [
      'Ahafo', 'Ashanti', 'Bono', 'Bono East', 'Central', 'Eastern', 'Greater Accra',
      'North East', 'Northern', 'Oti', 'Savannah', 'Upper East', 'Upper West',
      'Volta', 'Western', 'Western North',
    ],
  },
  {
    code: 'ZA',
    name: 'South Africa',
    dialCode: '+27',
    regionLabel: 'Province',
    defaultCurrency: 'USD',
    regions: [
      'Eastern Cape', 'Free State', 'Gauteng', 'KwaZulu-Natal', 'Limpopo',
      'Mpumalanga', 'Northern Cape', 'North West', 'Western Cape',
    ],
  },
  {
    code: 'UG',
    name: 'Uganda',
    dialCode: '+256',
    regionLabel: 'Region',
    defaultCurrency: 'USD',
    regions: ['Central', 'Eastern', 'Northern', 'Western'],
  },
  {
    code: 'TZ',
    name: 'Tanzania',
    dialCode: '+255',
    regionLabel: 'Region',
    defaultCurrency: 'USD',
    regions: ['Arusha', 'Dar es Salaam', 'Dodoma', 'Kilimanjaro', 'Mwanza', 'Tanga', 'Zanzibar'],
  },
  {
    code: 'RW',
    name: 'Rwanda',
    dialCode: '+250',
    regionLabel: 'Province',
    defaultCurrency: 'USD',
    regions: ['Kigali City', 'Eastern Province', 'Northern Province', 'Southern Province', 'Western Province'],
  },
  {
    code: 'US',
    name: 'United States',
    dialCode: '+1',
    regionLabel: 'State',
    defaultCurrency: 'USD',
    regions: [
      'California', 'Florida', 'Georgia', 'Illinois', 'Maryland', 'Massachusetts',
      'Michigan', 'New Jersey', 'New York', 'North Carolina', 'Ohio', 'Pennsylvania',
      'Texas', 'Virginia', 'Washington', 'Other State',
    ],
  },
  {
    code: 'GB',
    name: 'United Kingdom',
    dialCode: '+44',
    regionLabel: 'County / Nation',
    defaultCurrency: 'USD',
    regions: ['England', 'Scotland', 'Wales', 'Northern Ireland'],
  },
  {
    code: 'CA',
    name: 'Canada',
    dialCode: '+1',
    regionLabel: 'Province / Territory',
    defaultCurrency: 'USD',
    regions: [
      'Alberta', 'British Columbia', 'Manitoba', 'New Brunswick', 'Newfoundland and Labrador',
      'Nova Scotia', 'Ontario', 'Prince Edward Island', 'Quebec', 'Saskatchewan',
    ],
  },
  {
    code: 'OTHER',
    name: 'Other',
    dialCode: '+',
    regionLabel: 'Province / Region / State',
    defaultCurrency: 'USD',
    regions: [],
  },
];

export const DIAL_CODES = [
  { label: 'Kenya (+254)', code: '+254' },
  { label: 'Nigeria (+234)', code: '+234' },
  { label: 'Ghana (+233)', code: '+233' },
  { label: 'South Africa (+27)', code: '+27' },
  { label: 'Uganda (+256)', code: '+256' },
  { label: 'Tanzania (+255)', code: '+255' },
  { label: 'Rwanda (+250)', code: '+250' },
  { label: 'United States (+1)', code: '+1' },
  { label: 'United Kingdom (+44)', code: '+44' },
  { label: 'Canada (+1)', code: '+1' },
  { label: 'Other (+)', code: '+' },
];

export const BUSINESS_CATEGORIES = [
  'Fintech & Financial Services',
  'E-Commerce & Retail',
  'Media, Marketing & Content',
  'Technology & Software',
  'Education & Training',
  'Health & Wellness',
  'Logistics & Mobility',
  'Hospitality & Travel',
  'Professional Services',
  'Other',
];

export const POLICY_VERSIONS = {
  terms: 'v1.0 (December 2026)',
  privacy: 'v1.0 (December 2026)',
} as const;

export function getCountryByName(name: string): CountrySpec {
  return COUNTRIES.find((c) => c.name === name) || COUNTRIES[0];
}

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@/, '').toLowerCase().replace(/[^a-z0-9._-]/g, '');
}

export function evaluatePasswordStrength(pw: string): {
  score: number;
  label: 'Weak' | 'Fair' | 'Good' | 'Strong';
  checks: { length: boolean; upper: boolean; lower: boolean; number: boolean; symbol: boolean };
} {
  const checks = {
    length: pw.length >= 8,
    upper: /[A-Z]/.test(pw),
    lower: /[a-z]/.test(pw),
    number: /\d/.test(pw),
    symbol: /[^A-Za-z0-9]/.test(pw),
  };
  const score = Object.values(checks).filter(Boolean).length;
  const label = score >= 5 ? 'Strong' : score >= 4 ? 'Good' : score >= 3 ? 'Fair' : 'Weak';
  return { score, label, checks };
}
