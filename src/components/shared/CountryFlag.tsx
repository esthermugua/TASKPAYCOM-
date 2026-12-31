import { Globe } from 'lucide-react';

interface CountryFlagProps {
  code: string;
  className?: string;
}

/**
 * Renders crisp inline SVG national flags so countries never collapse into
 * monochrome two-letter abbreviations on Windows/Linux systems lacking color emoji fonts.
 */
export function CountryFlag({ code, className = 'w-5 h-3.5' }: CountryFlagProps) {
  const upper = (code || '').toUpperCase();
  const frame = `${className} shrink-0 rounded-[2px] overflow-hidden ring-1 ring-white/15 inline-block align-middle`;

  switch (upper) {
    case 'KE':
      return (
        <svg viewBox="0 0 30 20" className={frame} aria-hidden="true">
          <rect width="30" height="20" fill="#006600" />
          <rect width="30" height="13.5" fill="#FFFFFF" />
          <rect width="30" height="12.5" fill="#BB0000" />
          <rect width="30" height="6.8" fill="#FFFFFF" />
          <rect width="30" height="5.8" fill="#000000" />
          <line x1="11.5" y1="3.5" x2="18.5" y2="16.5" stroke="#FFFFFF" strokeWidth="0.9" strokeLinecap="round" />
          <line x1="18.5" y1="3.5" x2="11.5" y2="16.5" stroke="#FFFFFF" strokeWidth="0.9" strokeLinecap="round" />
          <ellipse cx="15" cy="10" rx="2.6" ry="5.6" fill="#BB0000" stroke="#FFFFFF" strokeWidth="0.55" />
          <path d="M12.7 7.6 Q15 10 12.7 12.4 M17.3 7.6 Q15 10 17.3 12.4" fill="none" stroke="#000000" strokeWidth="0.9" />
          <ellipse cx="15" cy="10" rx="0.65" ry="1.4" fill="#FFFFFF" />
        </svg>
      );
    case 'NG':
      return (
        <svg viewBox="0 0 30 20" className={frame} aria-hidden="true">
          <rect width="30" height="20" fill="#008751" />
          <rect x="10" width="10" height="20" fill="#FFFFFF" />
        </svg>
      );
    case 'GH':
      return (
        <svg viewBox="0 0 30 20" className={frame} aria-hidden="true">
          <rect width="30" height="20" fill="#006B3F" />
          <rect width="30" height="13.33" fill="#FCD116" />
          <rect width="30" height="6.67" fill="#CE1126" />
          <polygon
            points="15,7.2 15.85,9.45 18.25,9.45 16.3,10.85 17.05,13.15 15,11.75 12.95,13.15 13.7,10.85 11.75,9.45 14.15,9.45"
            fill="#000000"
          />
        </svg>
      );
    case 'ZA':
      return (
        <svg viewBox="0 0 30 20" className={frame} aria-hidden="true">
          <rect width="30" height="10" fill="#E03C31" />
          <rect y="10" width="30" height="10" fill="#001489" />
          <path d="M0,0 L12,10 L0,20" fill="none" stroke="#FFFFFF" strokeWidth="5.2" />
          <path d="M12,10 L30,10" fill="none" stroke="#FFFFFF" strokeWidth="5.2" />
          <path d="M0,0 L12,10 L0,20" fill="none" stroke="#007749" strokeWidth="3.6" />
          <path d="M12,10 L30,10" fill="none" stroke="#007749" strokeWidth="3.6" />
          <polygon points="0,2.5 9.2,10 0,17.5" fill="#FFB81C" />
          <polygon points="0,4.5 6.8,10 0,15.5" fill="#000000" />
        </svg>
      );
    case 'UG':
      return (
        <svg viewBox="0 0 30 20" className={frame} aria-hidden="true">
          <rect width="30" height="3.34" y="0" fill="#000000" />
          <rect width="30" height="3.34" y="3.33" fill="#FCDC04" />
          <rect width="30" height="3.34" y="6.66" fill="#D90000" />
          <rect width="30" height="3.34" y="10" fill="#000000" />
          <rect width="30" height="3.34" y="13.33" fill="#FCDC04" />
          <rect width="30" height="3.34" y="16.66" fill="#D90000" />
          <circle cx="15" cy="10" r="3.6" fill="#FFFFFF" />
          <circle cx="14.9" cy="8.2" r="0.95" fill="#000000" />
          <path d="M14.3,9.2 L16.2,10.6 L14.4,12.1" fill="#000000" stroke="#D90000" strokeWidth="0.4" />
        </svg>
      );
    case 'TZ':
      return (
        <svg viewBox="0 0 30 20" className={frame} aria-hidden="true">
          <rect width="30" height="20" fill="#00A3DD" />
          <polygon points="0,0 30,0 0,20" fill="#1EB53A" />
          <path d="M0,20 L30,0" stroke="#FCD116" strokeWidth="6.4" />
          <path d="M0,20 L30,0" stroke="#000000" strokeWidth="4.2" />
        </svg>
      );
    case 'RW':
      return (
        <svg viewBox="0 0 30 20" className={frame} aria-hidden="true">
          <rect width="30" height="10" fill="#00A1DE" />
          <rect y="10" width="30" height="5" fill="#FAD201" />
          <rect y="15" width="30" height="5" fill="#20603D" />
          <circle cx="24" cy="4.6" r="2.2" fill="#E5BE01" />
          <circle cx="24" cy="4.6" r="1.15" fill="#FAD201" stroke="#00A1DE" strokeWidth="0.35" />
        </svg>
      );
    case 'US':
      return (
        <svg viewBox="0 0 30 20" className={frame} aria-hidden="true">
          <rect width="30" height="20" fill="#FFFFFF" />
          <rect y="0" width="30" height="1.54" fill="#B22234" />
          <rect y="3.08" width="30" height="1.54" fill="#B22234" />
          <rect y="6.16" width="30" height="1.54" fill="#B22234" />
          <rect y="9.24" width="30" height="1.54" fill="#B22234" />
          <rect y="12.32" width="30" height="1.54" fill="#B22234" />
          <rect y="15.4" width="30" height="1.54" fill="#B22234" />
          <rect y="18.46" width="30" height="1.54" fill="#B22234" />
          <rect width="12.5" height="10.78" fill="#3C3B6E" />
          <g fill="#FFFFFF">
            <circle cx="2.2" cy="2" r="0.6" />
            <circle cx="5" cy="2" r="0.6" />
            <circle cx="7.8" cy="2" r="0.6" />
            <circle cx="10.6" cy="2" r="0.6" />
            <circle cx="3.6" cy="4.1" r="0.6" />
            <circle cx="6.4" cy="4.1" r="0.6" />
            <circle cx="9.2" cy="4.1" r="0.6" />
            <circle cx="2.2" cy="6.2" r="0.6" />
            <circle cx="5" cy="6.2" r="0.6" />
            <circle cx="7.8" cy="6.2" r="0.6" />
            <circle cx="10.6" cy="6.2" r="0.6" />
            <circle cx="3.6" cy="8.4" r="0.6" />
            <circle cx="6.4" cy="8.4" r="0.6" />
            <circle cx="9.2" cy="8.4" r="0.6" />
          </g>
        </svg>
      );
    case 'GB':
      return (
        <svg viewBox="0 0 30 20" className={frame} aria-hidden="true">
          <rect width="30" height="20" fill="#012169" />
          <path d="M0,0 L30,20 M30,0 L0,20" stroke="#FFFFFF" strokeWidth="3.8" />
          <path d="M0,0 L30,20 M30,0 L0,20" stroke="#C8102E" strokeWidth="2.1" />
          <path d="M15,0 V20 M0,10 H30" stroke="#FFFFFF" strokeWidth="5.6" />
          <path d="M15,0 V20 M0,10 H30" stroke="#C8102E" strokeWidth="3.4" />
        </svg>
      );
    case 'CA':
      return (
        <svg viewBox="0 0 30 20" className={frame} aria-hidden="true">
          <rect width="30" height="20" fill="#FFFFFF" />
          <rect width="7.5" height="20" fill="#FF0000" />
          <rect x="22.5" width="7.5" height="20" fill="#FF0000" />
          <path
            d="M15,4.2 L16.1,7.3 L18.2,6.4 L17.3,9.2 L19.6,8.8 L18.6,10.7 L19.3,11.6 L16.7,12.5 L16.9,13.6 L15.4,13.4 L15.4,16 L14.6,16 L14.6,13.4 L13.1,13.6 L13.3,12.5 L10.7,11.6 L11.4,10.7 L10.4,8.8 L12.7,9.2 L11.8,6.4 L13.9,7.3 Z"
            fill="#FF0000"
          />
        </svg>
      );
    default:
      return (
        <span
          className={`${className} shrink-0 inline-flex items-center justify-center rounded-[2px] bg-[#0F1B2E] ring-1 ring-white/15 text-[#38BDF8]`}
          aria-hidden="true"
        >
          <Globe className="w-3 h-3" />
        </span>
      );
  }
}
