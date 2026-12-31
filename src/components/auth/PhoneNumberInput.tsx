import { COUNTRIES, type CountrySpec } from '../../config/locations';
import { CountrySelect } from '../shared/CountrySelect';

export interface PhoneNumberInputProps {
  id?: string;
  dialCode: string;
  onDialCodeChange: (dialCode: string) => void;
  /** Optional explicit ISO country code so US/Canada (+1) flags stay unambiguous. */
  countryCode?: string;
  /** Optional callback fired with the full selected CountrySpec. */
  onCountryChange?: (country: CountrySpec) => void;
  phoneLocal: string;
  onPhoneLocalChange: (value: string) => void;
  countries?: readonly CountrySpec[];
  variant?: 'auth' | 'app';
  required?: boolean;
  disabled?: boolean;
  maxLength?: number;
  placeholder?: string;
  autoComplete?: string;
  selectAriaLabel?: string;
}

export function PhoneNumberInput({
  id = 'reg-phone',
  dialCode,
  onDialCodeChange,
  countryCode,
  onCountryChange,
  phoneLocal,
  onPhoneLocalChange,
  countries = COUNTRIES,
  variant = 'auth',
  required = true,
  disabled = false,
  maxLength = 20,
  placeholder = '700 000 000',
  autoComplete = 'tel-national',
  selectAriaLabel = 'Country dial code',
}: PhoneNumberInputProps) {
  const inputBaseClass = variant === 'auth' ? 'tp-auth-input' : 'tp-input';
  const caretClass = variant === 'auth' ? 'caret-[#4ADE80]' : 'caret-[#00D98B]';

  const handleCountryPick = (spec: CountrySpec) => {
    onDialCodeChange(spec.dialCode);
    if (onCountryChange) {
      onCountryChange(spec);
    }
  };

  return (
    <div className="grid w-full min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 sm:gap-2.5 items-stretch">
      <div className="w-full min-w-0">
        <CountrySelect
          value={dialCode}
          countryCode={countryCode}
          onChange={handleCountryPick}
          countries={countries}
          mode="dial"
          variant={variant}
          disabled={disabled}
          ariaLabel={selectAriaLabel}
        />
      </div>

      <input
        id={id}
        type="tel"
        inputMode="tel"
        required={required}
        disabled={disabled}
        autoComplete={autoComplete}
        value={phoneLocal}
        onChange={(e) => onPhoneLocalChange(e.target.value)}
        maxLength={maxLength}
        placeholder={placeholder}
        className={`${inputBaseClass} box-border h-[46px] w-full min-w-0 rounded-xl px-3 sm:px-3.5 py-0 text-sm leading-normal text-[#F8FAFC] placeholder:text-[#64748B] ${caretClass} disabled:opacity-60 disabled:cursor-not-allowed [color-scheme:dark]`}
      />
    </div>
  );
}
