import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { COUNTRIES, type CountrySpec } from '../../config/locations';
import { CountryFlag } from './CountryFlag';

export interface CountrySelectProps {
  id?: string;
  /** Matches country.name when mode is 'country', or country.code / dialCode when mode is 'dial'. */
  value: string;
  /** Optional explicit ISO country code (prevents US/Canada +1 ambiguity in dial mode). */
  countryCode?: string;
  onChange: (country: CountrySpec) => void;
  countries?: readonly CountrySpec[];
  mode?: 'country' | 'dial';
  variant?: 'auth' | 'app';
  disabled?: boolean;
  ariaLabel?: string;
  placeholder?: string;
}

interface DropdownCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxListHeight: number;
}

export function CountrySelect({
  id,
  value,
  countryCode,
  onChange,
  countries = COUNTRIES,
  mode = 'country',
  variant = 'auth',
  disabled = false,
  ariaLabel,
  placeholder = 'Select country',
}: CountrySelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [coords, setCoords] = useState<DropdownCoords | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const selected = useMemo(() => {
    if (countryCode) {
      const byCode = countries.find((c) => c.code.toUpperCase() === countryCode.toUpperCase());
      if (byCode) return byCode;
    }
    if (mode === 'dial') {
      const byCode = countries.find((c) => c.code.toUpperCase() === value.toUpperCase());
      if (byCode) return byCode;
      const byDial = countries.find((c) => c.dialCode === value);
      if (byDial) return byDial;
    }
    const byName = countries.find((c) => c.name.toLowerCase() === value.trim().toLowerCase());
    if (byName) return byName;
    const byCodeFallback = countries.find((c) => c.code.toUpperCase() === value.trim().toUpperCase());
    return byCodeFallback || countries[0];
  }, [countries, countryCode, mode, value]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return countries;
    return countries.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.dialCode.toLowerCase().includes(q) ||
        c.dialCode.replace('+', '').includes(q.replace('+', '')),
    );
  }, [countries, search]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;

    const minMenuWidth = Math.min(280, vw - margin * 2);
    const desiredWidth = Math.max(rect.width, minMenuWidth);
    const width = Math.min(desiredWidth, vw - margin * 2);

    let left = rect.left;
    if (left + width > vw - margin) {
      left = Math.max(margin, vw - margin - width);
    }
    if (left < margin) left = margin;

    const spaceBelow = vh - rect.bottom - margin - 6;
    const spaceAbove = rect.top - margin - 6;
    const chromeHeight = 56; // search bar + borders
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;

    if (openUpward) {
      const maxListHeight = Math.max(120, Math.min(264, spaceAbove - chromeHeight));
      setCoords({
        bottom: vh - rect.top + 6,
        left,
        width,
        maxListHeight,
      });
    } else {
      const maxListHeight = Math.max(140, Math.min(264, spaceBelow - chromeHeight));
      setCoords({
        top: rect.bottom + 6,
        left,
        width,
        maxListHeight,
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const selectedIdx = filtered.findIndex((c) => c.code === selected?.code);
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);

    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true });
    });

    const handleScrollOrResize = () => updatePosition();
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, updatePosition]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setActiveIndex(0);
  }, [search]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.children[activeIndex] as HTMLElement | undefined;
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, open]);

  const handleSelect = (spec: CountrySpec) => {
    onChange(spec);
    setOpen(false);
    setSearch('');
    triggerRef.current?.focus();
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => Math.min(prev + 1, Math.max(filtered.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[activeIndex];
      if (target) handleSelect(target);
    }
  };

  const inputBaseClass = variant === 'auth' ? 'tp-auth-input' : 'tp-input';

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel || (mode === 'dial' ? 'Select country dialing code' : 'Select country')}
        onClick={() => {
          if (disabled) return;
          if (!open) {
            setSearch('');
          }
          setOpen((v) => !v);
        }}
        className={`${inputBaseClass} box-border flex h-[46px] w-full min-w-0 items-center justify-between gap-1.5 rounded-xl ${
          mode === 'dial' ? 'px-2.5 sm:px-3' : 'px-3 sm:px-3.5'
        } py-0 text-left cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
          open
            ? variant === 'auth'
              ? '!border-[#22c55e] shadow-[0_0_0_2px_rgba(34,197,94,0.22)]'
              : '!border-[#00d98b] shadow-[0_0_0_2px_rgba(0,217,139,0.2)]'
            : ''
        }`}
      >
        {selected ? (
          mode === 'dial' ? (
            <span
              className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden"
              title={`${selected.name} (${selected.dialCode})`}
            >
              <CountryFlag code={selected.code} className="w-5 h-3.5" />
              <span className="truncate text-[13px] sm:text-sm font-medium text-[#F8FAFC] tabular-nums">
                {selected.dialCode}
              </span>
            </span>
          ) : (
            <span
              className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden"
              title={`${selected.name} (${selected.dialCode})`}
            >
              <CountryFlag code={selected.code} className="w-5 h-3.5" />
              <span className="min-w-0 truncate text-[13px] sm:text-sm font-medium text-[#F8FAFC]">
                {selected.name}
              </span>
              <span className="shrink-0 text-[12px] font-medium text-[#94A3B8] tabular-nums">
                ({selected.dialCode})
              </span>
            </span>
          )
        ) : (
          <span className="truncate text-sm text-[#64748B]">{placeholder}</span>
        )}
        <ChevronDown
          className={`w-4 h-4 shrink-0 text-[#94A3B8] transition-transform duration-150 ${
            open ? 'rotate-180 text-[#4ADE80]' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={mode === 'dial' ? 'Country dialing codes' : 'Countries list'}
            style={{
              position: 'fixed',
              top: coords.top !== undefined ? `${coords.top}px` : undefined,
              bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              zIndex: 9999,
            }}
            className="rounded-xl bg-[#0A1322] border border-white/[0.14] shadow-[0_24px_60px_-16px_rgba(0,0,0,0.92),0_0_0_1px_rgba(255,255,255,0.03)] overflow-hidden text-[#F8FAFC] backdrop-blur-xl"
          >
            {/* Search bar */}
            <div className="p-2 border-b border-white/[0.08] bg-[#070E19]/90">
              <div className="relative flex items-center">
                <Search
                  className="pointer-events-none absolute left-2.5 w-3.5 h-3.5 text-[#64748B]"
                  aria-hidden="true"
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Search country or code (+254)..."
                  aria-label="Search countries"
                  className="w-full h-9 rounded-lg bg-[#0D182A] border border-white/[0.1] pl-8 pr-8 text-xs sm:text-[13px] text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#22c55e] focus:ring-1 focus:ring-[#22c55e]/30 caret-[#4ADE80] [color-scheme:dark]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      searchInputRef.current?.focus();
                    }}
                    aria-label="Clear search"
                    className="absolute right-2 p-0.5 text-[#64748B] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable country list */}
            <ul
              ref={listRef}
              role="listbox"
              aria-label="Available countries"
              style={{ maxHeight: `${coords.maxListHeight}px` }}
              className="overflow-y-auto overscroll-contain py-1.5 divide-y divide-white/[0.03]"
            >
              {filtered.length === 0 ? (
                <li className="px-3 py-5 text-center text-xs text-[#94A3B8]">
                  No matching countries found.
                </li>
              ) : (
                filtered.map((country, idx) => {
                  const isSelected = selected?.code === country.code;
                  const isActive = idx === activeIndex;
                  return (
                    <li key={country.code} role="option" aria-selected={isSelected}>
                      <button
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => handleSelect(country)}
                        className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 text-left transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#22C55E]/15 text-[#F8FAFC]'
                            : isActive
                              ? 'bg-white/[0.07] text-[#F8FAFC]'
                              : 'text-[#E2E8F0] hover:bg-white/[0.06]'
                        }`}
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-2.5">
                          <CountryFlag code={country.code} className="w-5 h-3.5" />
                          <span className="truncate text-[13px] sm:text-sm font-medium">
                            {country.name}
                          </span>
                          <span
                            className={`shrink-0 text-xs sm:text-[13px] tabular-nums ${
                              isSelected ? 'text-[#86EFAC]' : 'text-[#94A3B8]'
                            }`}
                          >
                            ({country.dialCode})
                          </span>
                        </span>
                        {isSelected && (
                          <Check className="w-4 h-4 shrink-0 text-[#4ADE80]" aria-hidden="true" />
                        )}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </div>,
          document.body,
        )}
    </>
  );
}
