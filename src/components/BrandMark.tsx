interface BrandMarkProps {
  showWordmark?: boolean;
  size?: 'sm' | 'md';
  variant?: 'default' | 'public';
}

export function BrandMark({ showWordmark = true, size = 'md', variant = 'default' }: BrandMarkProps) {
  const iconSize = size === 'sm' ? 'w-7 h-7' : 'w-8 h-8';
  const textSize = size === 'sm' ? 'text-[15px]' : 'text-[17px]';

  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <svg
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`${iconSize} shrink-0`}
        aria-hidden="true"
      >
        <rect width="36" height="36" rx="9" fill="#0D1726" />
        <rect
          x="0.75"
          y="0.75"
          width="34.5"
          height="34.5"
          rx="8.25"
          stroke="url(#tpcom_border)"
          strokeWidth="1.5"
        />
        <path
          d="M10.5 18.5L15.2 23.2L25.5 12.8"
          stroke="#00D98B"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M21.5 23.5H26"
          stroke="#38BDF8"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <defs>
          <linearGradient id="tpcom_border" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
            <stop stopColor="#00D98B" stopOpacity="0.6" />
            <stop offset="0.5" stopColor="#38BDF8" stopOpacity="0.25" />
            <stop offset="1" stopColor="#8B5CF6" stopOpacity="0.5" />
          </linearGradient>
        </defs>
      </svg>
      {showWordmark && (
        <span className={`font-heading font-bold tracking-tight text-[#F8FAFC] ${textSize}`}>
          {variant === 'public' ? (
            <>
              TASKPAY<span className="text-[#00D98B]">.COM</span>
            </>
          ) : (
            <>
              TASKPAY<span className="text-[#00D98B]">COM</span>
            </>
          )}
        </span>
      )}
    </span>
  );
}
