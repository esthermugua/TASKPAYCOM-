import { useState } from 'react';
import { PlaySquare } from 'lucide-react';

interface MediaFrameProps {
  src?: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
}

export function MediaFrame({ src, alt, className = 'w-full h-full object-cover', fallbackTitle }: MediaFrameProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className="w-full h-full bg-gradient-to-br from-[#0D1726] to-[#080F1B] flex flex-col items-center justify-center p-4 text-center text-[#CBD5E1]">
        <PlaySquare className="w-7 h-7 mb-2 text-[#00D98B] opacity-85" />
        <span className="text-xs font-medium text-[#E2E8F0] line-clamp-2">{fallbackTitle || alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
