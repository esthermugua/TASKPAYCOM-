import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Compass,
  X,
} from 'lucide-react';
import { TOTAL_TOUR_STEPS, WORKPLACE_TOUR_STEPS } from '../../config/workplaceTour';
import type { ClientTab } from './ClientShell';

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface WorkplaceGuidedTourProps {
  open: boolean;
  currentStepIndex: number; // 0-based index
  onStepChange: (nextIndex: number) => void;
  onSelectTab: (tab: ClientTab) => void;
  onSkip: (stepNumber: number) => void;
  onFinish: () => void;
}

const PAD = 6;

export function WorkplaceGuidedTour({
  open,
  currentStepIndex,
  onStepChange,
  onSelectTab,
  onSkip,
  onFinish,
}: WorkplaceGuidedTourProps) {
  const safeIndex = Math.min(Math.max(0, currentStepIndex), TOTAL_TOUR_STEPS - 1);
  const step = WORKPLACE_TOUR_STEPS[safeIndex];
  const isFirst = safeIndex === 0;
  const isLast = safeIndex === TOTAL_TOUR_STEPS - 1;
  const progressPct = Math.round(((safeIndex + 1) / TOTAL_TOUR_STEPS) * 100);

  const [rect, setRect] = useState<SpotlightRect | null>(null);
  const [viewport, setViewport] = useState({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  });

  const measureTarget = useCallback(() => {
    if (typeof window === 'undefined' || !open) return;
    setViewport({ w: window.innerWidth, h: window.innerHeight });

    const el = document.querySelector(step.targetSelector) as HTMLElement | null;
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    // Hidden elements (e.g., collapsed mobile drawer) report 0 width/height
    if (r.width < 8 || r.height < 8 || r.right <= 0 || r.left >= window.innerWidth) {
      setRect(null);
      return;
    }
    setRect({
      top: Math.max(4, r.top - PAD),
      left: Math.max(4, r.left - PAD),
      width: Math.min(window.innerWidth - 8, r.width + PAD * 2),
      height: Math.min(window.innerHeight - 8, r.height + PAD * 2),
    });
  }, [open, step.targetSelector]);

  useEffect(() => {
    if (!open) return;
    // Navigate the real client workplace to the step's actual tab
    onSelectTab(step.targetTab);

    const el = document.querySelector(step.targetSelector) as HTMLElement | null;
    if (el) {
      try {
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } catch {
        // ignore scroll errors
      }
    }

    const t1 = window.setTimeout(measureTarget, 80);
    const t2 = window.setTimeout(measureTarget, 320);
    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
    };
  }, [open, step.targetSelector, step.targetTab, onSelectTab, measureTarget]);

  if (!open) return null;

  // Position tooltip beside spotlight on desktop when visible; otherwise center cleanly
  const isDesktopWithSpotlight = Boolean(rect && viewport.w >= 1024);
  const cardStyle: React.CSSProperties | undefined = isDesktopWithSpotlight && rect
    ? {
        position: 'fixed',
        top: Math.min(
          Math.max(24, rect.top - 12),
          Math.max(24, viewport.h - 460),
        ),
        left: Math.min(rect.left + rect.width + 20, Math.max(24, viewport.w - 430)),
        width: 'min(400px, calc(100vw - 32px))',
      }
    : undefined;

  return (
    <div
      className="fixed inset-0 z-[75]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guided-tour-title"
    >
      {/* Dimmed overlay with optional spotlight ring */}
      {isDesktopWithSpotlight && rect ? (
        <>
          {/* Click-safe dimmed backdrop using spotlight box-shadow cutout */}
          <div
            className="fixed rounded-xl border-2 border-[#00D98B] shadow-[0_0_0_9999px_rgba(5,10,18,0.72),0_0_28px_rgba(0,217,139,0.5)] transition-all duration-300 pointer-events-none"
            style={{
              top: rect.top,
              left: rect.left,
              width: rect.width,
              height: rect.height,
            }}
          />
          <div
            className="fixed inset-0 -z-10"
            onClick={() => onSkip(step.step)}
          />
        </>
      ) : (
        <div
          className="fixed inset-0 bg-[#050A12]/78 backdrop-blur-sm"
          onClick={() => onSkip(step.step)}
        />
      )}

      {/* Guided Step Card */}
      <div
        className={`${
          isDesktopWithSpotlight
            ? ''
            : 'fixed inset-x-4 bottom-4 sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:w-[440px] max-h-[88vh]'
        } overflow-y-auto rounded-3xl border border-[#00D98B]/30 bg-gradient-to-b from-[#0C1628] to-[#08101E] shadow-[0_24px_70px_rgba(0,0,0,0.7)] p-6 space-y-5 transition-all duration-300`}
        style={cardStyle}
      >
        {/* Top Row: Step Number & Close */}
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#00D98B]">
              <Compass className="w-3.5 h-3.5" />
              Step {step.step} of {TOTAL_TOUR_STEPS}
            </div>
            <h3 id="guided-tour-title" className="text-lg font-bold text-[#F8FAFC] leading-snug">
              {step.title}
            </h3>
            <p className="text-xs text-[#38BDF8] font-medium">{step.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => onSkip(step.step)}
            aria-label="Skip guided tour"
            className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.06] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1.5">
          <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#00D98B] to-[#38BDF8] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#64748B]">
            <span>Interactive Workplace Guide</span>
            <span className="tabular-nums">{progressPct}% complete</span>
          </div>
        </div>

        {/* Description & Highlights */}
        <div className="space-y-3 text-xs text-[#CBD5E1] leading-relaxed">
          <p>{step.summary}</p>

          {step.workflowStages && (
            <ol className="grid grid-cols-1 gap-1.5 pt-1">
              {step.workflowStages.map((stage, idx) => (
                <li
                  key={stage}
                  className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.06]"
                >
                  <span className="w-5 h-5 rounded-full bg-[#00D98B]/15 text-[#00D98B] text-[10px] font-bold flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <span className="text-[#F8FAFC] font-medium">{stage}</span>
                </li>
              ))}
            </ol>
          )}

          <ul className="space-y-1.5 pt-0.5">
            {step.highlights.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#00D98B] shrink-0 mt-0.5" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          {step.secondaryAction && (
            <button
              type="button"
              onClick={() => onSelectTab(step.secondaryAction!.tab)}
              className="text-[11px] font-semibold text-[#38BDF8] hover:text-[#7DD3FC] underline underline-offset-2 cursor-pointer"
            >
              {step.secondaryAction.label} →
            </button>
          )}
        </div>

        {/* Navigation Controls */}
        <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSkip(step.step)}
            className="text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer px-1"
          >
            Skip Tour
          </button>

          <div className="flex items-center gap-2">
            {!isFirst && (
              <button
                type="button"
                onClick={() => onStepChange(safeIndex - 1)}
                className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Previous
              </button>
            )}
            {isLast ? (
              <button
                type="button"
                onClick={onFinish}
                className="cta-emerald-glow inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Finish Tour
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onStepChange(safeIndex + 1)}
                className="cta-emerald-glow inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold cursor-pointer"
              >
                Next
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
