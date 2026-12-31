import { ChevronDown } from 'lucide-react';
import { DIAL_CODES } from '../../config/locations';

export interface DialCodeOption {
  label: string;
  code: string;
}

interface PhoneNumberInputProps {
  id?: string;
  dialCode: string;
  onDialCodeChange: (dialCode: string) => void;
  phoneLocal: string;
  onPhoneLocalChange: (value: string) => void;
  dialCodes?: readonly DialCodeOption[];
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
  phoneLocal,
  onPhoneLocalChange,
  dialCodes = DIAL_CODES,
  required = true,
  disabled = false,
  maxLength = 20,
  placeholder = '700 000 000',
  autoComplete = 'tel-national',
  selectAriaLabel = 'Country dial code',
}: PhoneNumberInputProps) {
  return (
    <div className="grid w-full min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 sm:gap-2.5 items-stretch">
      <div className="relative w-full min-w-0">
        <select
          aria-label={selectAriaLabel}
          value={dialCode}
          disabled={disabled}
          onChange={(e) => onDialCodeChange(e.target.value)}
          className="tp-auth-input box-border h-[46px] w-full min-w-0 appearance-none truncate rounded-xl pl-2.5 pr-7 sm:pl-3 sm:pr-8 py-0 text-[13px] sm:text-sm leading-normal text-[#F8FAFC] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed [color-scheme:dark]"
        >
          {dialCodes.map((d) => (
            <option
              key={d.label}
              value={d.code}
              className="bg-[#080F1B] text-[#F8FAFC]"
            >
              {d.label}
            </option>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-2 sm:right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#94A3B8]"
          aria-hidden="true"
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
        className="tp-auth-input box-border h-[46px] w-full min-w-0 rounded-xl px-3 sm:px-3.5 py-0 text-sm leading-normal text-[#F8FAFC] placeholder:text-[#64748B] caret-[#4ADE80] disabled:opacity-60 disabled:cursor-not-allowed [color-scheme:dark]"
      />
    </div>
  );
}
