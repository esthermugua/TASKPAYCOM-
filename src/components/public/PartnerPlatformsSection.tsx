import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { isSafeHttpsUrl, resolvePartnerLogoSrc } from '../../lib/academicMarketplace';
import type { PartnerPlatform } from '../../types';

interface PartnerPlatformsSectionProps {
  platforms: PartnerPlatform[];
  loading?: boolean;
}

export interface PartnerPlatformCardProps {
  platform: Pick<
    PartnerPlatform,
    | 'id'
    | 'name'
    | 'description'
    | 'url'
    | 'logoUrl'
    | 'logoRemoved'
    | 'buttonLabel'
    | 'categoryLabel'
    | 'comingSoon'
  >;
  previewMode?: boolean;
}

export function PartnerPlatformCard({ platform, previewMode = false }: PartnerPlatformCardProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const logoSrc = resolvePartnerLogoSrc(platform);
  const showLogo = Boolean(logoSrc) && failedSrc !== logoSrc;
  const safeHref = isSafeHttpsUrl(platform.url) ? platform.url : '#';

  return (
    <article className="rounded-2xl bg-[#08101E]/90 border border-white/[0.08] hover:border-[#38BDF8]/40 transition-all duration-200 p-5 flex flex-col justify-between gap-5 group h-full">
      <div className="space-y-4">
        {/* Consistent neutral logo container preserving each logo's natural aspect ratio */}
        <div
          className={`h-16 w-full rounded-xl px-4 flex items-center justify-center overflow-hidden border ${
            showLogo
              ? 'bg-white/[0.96] border-white/[0.18] shadow-sm'
              : 'bg-white/[0.04] border-white/[0.1]'
          }`}
        >
          {showLogo ? (
            <img
              src={logoSrc}
              alt={`${platform.name} official logo`}
              className="max-h-9 max-w-full w-auto h-auto object-contain select-none"
              loading="lazy"
              decoding="async"
              onError={() => setFailedSrc(logoSrc)}
            />
          ) : (
            <span className="text-sm font-bold tracking-[0.14em] text-[#F8FAFC] uppercase text-center truncate">
              {platform.name || 'Platform'}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] truncate">
            {platform.categoryLabel || 'External Platform'}
          </p>
          <span
            className={`text-[10px] font-semibold uppercase tracking-wider shrink-0 rounded-md px-2 py-0.5 border ${
              platform.comingSoon
                ? 'text-amber-300 bg-amber-500/10 border-amber-500/25'
                : 'text-[#38BDF8] bg-[#38BDF8]/10 border-[#38BDF8]/25'
            }`}
          >
            {platform.comingSoon ? 'Coming Soon' : 'Independent'}
          </span>
        </div>

        <div className="space-y-1.5">
          <h3 className="text-base font-bold text-[#F8FAFC] tracking-wide">
            {platform.name || 'Platform Name'}
          </h3>
          <p className="text-xs text-[#94A3B8] leading-relaxed">
            {platform.description || 'Explore opportunities on this independent external platform.'}
          </p>
        </div>
      </div>

      {platform.comingSoon ? (
        <span className="w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-[#64748B] bg-white/[0.03] border border-white/[0.06]">
          Coming Soon
        </span>
      ) : previewMode ? (
        <span className="w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-[#F8FAFC] bg-white/[0.05] border border-white/[0.1]">
          <span>{platform.buttonLabel || `Visit ${platform.name || 'Platform'}`}</span>
          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
        </span>
      ) : (
        <a
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-[#F8FAFC] bg-white/[0.05] border border-white/[0.1] group-hover:bg-[#38BDF8]/15 group-hover:border-[#38BDF8]/40 group-hover:text-[#7DD3FC] transition-colors"
        >
          <span>{platform.buttonLabel || `Visit ${platform.name}`}</span>
          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
        </a>
      )}
    </article>
  );
}

export function PartnerPlatformsSection({
  platforms,
  loading = false,
}: PartnerPlatformsSectionProps) {
  const visible = platforms.filter((p) => p.published && p.active && isSafeHttpsUrl(p.url));

  return (
    <section
      id="partner-platforms"
      className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 sm:py-24 scroll-mt-16"
    >
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10">
        <div className="max-w-2xl space-y-2">
          <p className="text-xs font-semibold text-[#38BDF8] uppercase tracking-[0.16em]">
            Independent External Platforms
          </p>
          <h2 className="tp-section-title text-[#F8FAFC]">Partner Platforms</h2>
          <p className="text-base font-medium text-[#CBD5E1]">
            Discover More Opportunities Beyond TASKPAY.COM
          </p>
          <p className="text-sm text-[#94A3B8] leading-relaxed">
            Explore selected independent online platforms offering freelance opportunities, digital services, academic learning resources and AI-related work. These platforms operate independently under their own terms and conditions.
          </p>
        </div>

        <div className="rounded-xl bg-[#080F1B]/80 border border-white/[0.08] px-4 py-2.5 text-[11px] text-[#94A3B8] max-w-sm leading-relaxed">
          External links open independent third-party websites. TASKPAY.COM does not collect external platform credentials or imply formal commercial affiliation unless confirmed. Logos belong to their respective owners.
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-5">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="h-72 rounded-2xl glass-surface animate-pulse" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="glass-panel rounded-2xl p-8 text-center text-sm text-[#94A3B8]">
          No external platforms are currently published in this directory.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-5">
          {visible.map((platform) => (
            <PartnerPlatformCard key={platform.id} platform={platform} />
          ))}
        </div>
      )}
    </section>
  );
}
