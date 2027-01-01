import { ArrowRight, CheckCircle2, Sparkles, X } from 'lucide-react';
import { BrandMark } from '../BrandMark';
import { WELCOME_POPUP_PARAGRAPHS, WELCOME_POPUP_TITLE } from '../../config/workplaceTour';

interface ClientWelcomeModalProps {
  open: boolean;
  clientName?: string;
  onExplore: () => void;
  onClose: () => void;
}

export function ClientWelcomeModal({
  open,
  clientName,
  onExplore,
  onClose,
}: ClientWelcomeModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-modal-title"
    >
      <div
        className="fixed inset-0 bg-[#050A12]/80 backdrop-blur-md transition-opacity duration-300"
        onClick={onClose}
      />
      <div className="relative z-10 w-full max-w-lg rounded-3xl border border-[#00D98B]/30 bg-gradient-to-b from-[#0C1628] via-[#091220] to-[#070D17] shadow-[0_24px_80px_rgba(0,0,0,0.65)] overflow-hidden transition-all duration-300">
        {/* Top subtle emerald glow accent */}
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-80 h-48 rounded-full bg-[#00D98B]/15 blur-3xl pointer-events-none" />

        <button
          type="button"
          onClick={onClose}
          aria-label="Close welcome message"
          className="absolute top-4 right-4 z-20 p-2 rounded-xl text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.06] transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="relative px-7 pt-8 pb-7 sm:px-9 sm:pt-9 sm:pb-8 space-y-6">
          {/* Header Logo & Approval Indicator */}
          <div className="flex flex-col items-center text-center gap-4">
            <BrandMark variant="public" size="md" />

            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#00D98B]/12 border border-[#00D98B]/30 text-[#00D98B] text-xs font-bold tracking-wide">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              Account Approved
            </div>

            <div className="relative">
              <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#00D98B]/20 to-[#38BDF8]/15 border border-[#00D98B]/35 flex items-center justify-center shadow-[0_0_32px_rgba(0,217,139,0.2)]">
                <Sparkles className="w-8 h-8 text-[#00D98B]" />
              </div>
            </div>
          </div>

          {/* Exact Welcome Copy */}
          <div className="text-center space-y-3">
            <h2
              id="welcome-modal-title"
              className="text-2xl sm:text-[26px] font-bold tracking-tight text-[#F8FAFC]"
            >
              {WELCOME_POPUP_TITLE}
            </h2>
            {clientName && (
              <p className="text-xs font-semibold uppercase tracking-wider text-[#38BDF8]">
                {clientName}
              </p>
            )}
            <div className="space-y-3 text-sm text-[#CBD5E1] leading-relaxed pt-1">
              {WELCOME_POPUP_PARAGRAPHS.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="pt-2 flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={onExplore}
              className="cta-emerald-glow flex-1 inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-sm font-bold transition-colors cursor-pointer"
            >
              Explore My Workplace
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="glass-btn sm:w-auto w-full inline-flex items-center justify-center px-5 py-3 rounded-xl text-sm font-semibold text-[#CBD5E1] hover:text-[#F8FAFC] transition-colors cursor-pointer"
            >
              Skip
            </button>
          </div>
          <p className="text-[11px] text-center text-[#64748B]">
            You can replay this welcome message or guided tour anytime from Help / Workplace Guide.
          </p>
        </div>
      </div>
    </div>
  );
}
