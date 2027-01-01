import {
  ArrowRight,
  CheckCircle2,
  Compass,
  Play,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  JOB_WORKFLOW_STAGES,
  TOTAL_TOUR_STEPS,
  WORKPLACE_TOUR_STEPS,
} from '../../config/workplaceTour';
import type { ClientTab } from './ClientShell';
import type { UserProfile } from '../../types';

interface WorkplaceGuideViewProps {
  profile: UserProfile | null;
  onReplayWelcome: () => void;
  onStartTour: (stepIndex?: number) => void;
  onSelectTab: (tab: ClientTab) => void;
}

export function WorkplaceGuideView({
  profile,
  onReplayWelcome,
  onStartTour,
  onSelectTab,
}: WorkplaceGuideViewProps) {
  const completed = Boolean(profile?.tutorialCompleted);
  const started = Boolean(profile?.tutorialStarted);
  const savedStep = profile?.currentTutorialStep
    ? Math.min(TOTAL_TOUR_STEPS, Math.max(1, profile.currentTutorialStep))
    : 1;

  return (
    <div className="space-y-6">
      {/* Header Card */}
      <div className="glass-panel rounded-2xl p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-5 border border-[#00D98B]/20">
        <div className="space-y-2 max-w-2xl">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#00D98B]">
            <Compass className="w-4 h-4" />
            Help / Workplace Guide
          </div>
          <h1 className="tp-page-title text-[#F8FAFC]">Client Tutorial Centre</h1>
          <p className="text-sm text-[#CBD5E1]/90 leading-relaxed">
            Explore every tool available inside your TASKPAY.COM client workplace. You can replay
            the welcome introduction, restart the full {TOTAL_TOUR_STEPS}-step guided tour, or jump
            directly to any guide below.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border font-semibold ${
                completed
                  ? 'bg-[#00D98B]/15 text-[#00D98B] border-[#00D98B]/30'
                  : started
                    ? 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30'
                    : 'bg-white/[0.06] text-[#CBD5E1] border-white/[0.1]'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {completed
                ? 'Tour Completed'
                : started
                  ? `Paused at Step ${savedStep} of ${TOTAL_TOUR_STEPS}`
                  : 'Ready to Start'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onStartTour(0)}
            className="cta-emerald-glow inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#00D98B] hover:bg-[#0BE897] text-[#050A12] text-xs font-bold cursor-pointer"
          >
            {completed || started ? <RotateCcw className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            {completed ? 'Restart Full Tour' : started ? 'Restart from Step 1' : 'Start Guided Tour'}
          </button>
          <button
            type="button"
            onClick={onReplayWelcome}
            className="glass-btn inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-[#F8FAFC] cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-[#00D98B]" />
            Replay Welcome
          </button>
        </div>
      </div>

      {/* Individual Step Guides */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {WORKPLACE_TOUR_STEPS.map((step, idx) => (
          <div
            key={step.id}
            className="glass-card rounded-2xl p-5 flex flex-col justify-between gap-4 border border-white/[0.08] hover:border-[#00D98B]/30 transition-colors"
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#00D98B]">
                  Step {step.step}
                </span>
                <button
                  type="button"
                  onClick={() => onStartTour(idx)}
                  className="text-[11px] font-semibold text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
                >
                  Tour this step →
                </button>
              </div>
              <div>
                <h2 className="text-base font-bold text-[#F8FAFC]">{step.title}</h2>
                <p className="text-xs text-[#94A3B8] mt-0.5">{step.subtitle}</p>
              </div>
              <p className="text-xs text-[#CBD5E1]/90 leading-relaxed">{step.summary}</p>
              <ul className="space-y-1.5 pt-1">
                {step.highlights.map((item) => (
                  <li key={item} className="flex items-start gap-2 text-xs text-[#CBD5E1]">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#00D98B] shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/[0.06]">
              <button
                type="button"
                onClick={() => onSelectTab(step.targetTab)}
                className="glass-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-[#F8FAFC] hover:text-[#00D98B] cursor-pointer"
              >
                Open Section
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              {step.secondaryAction && (
                <button
                  type="button"
                  onClick={() => onSelectTab(step.secondaryAction!.tab)}
                  className="px-3 py-2 text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                >
                  {step.secondaryAction.label}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* 7-Stage Job Progress Reference */}
      <div className="glass-panel rounded-2xl p-6 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-[#F8FAFC]">Job Progress Workflow Reference</h2>
          <p className="text-xs text-[#94A3B8] mt-1">
            Follow each request from initial posting through review and completion:
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5">
          {JOB_WORKFLOW_STAGES.map((stage, idx) => (
            <div
              key={stage}
              className="rounded-xl bg-[#080F1B]/70 border border-white/[0.08] p-3 flex items-center lg:flex-col lg:items-start gap-2.5"
            >
              <span className="w-6 h-6 rounded-full bg-[#00D98B]/15 border border-[#00D98B]/30 text-[#00D98B] text-xs font-bold flex items-center justify-center shrink-0">
                {idx + 1}
              </span>
              <span className="text-xs font-semibold text-[#F8FAFC] leading-snug">{stage}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
