import React from "react";
import { Check, HelpCircle, Sparkles } from "lucide-react";

export type ActionStage = 0 | 1 | 2 | 3 | 4 | 5;

const STAGES: Array<{ id: ActionStage; label: string }> = [
  { id: 0, label: "1. Mode Langsung" },
  { id: 1, label: "2. Redeem Kode" },
  { id: 2, label: "3. Pilih Game" },
  { id: 3, label: "4. Memasang..." },
  { id: 4, label: "5. Restart Steam" },
  { id: 5, label: "Selesai!" },
];

interface ContextualActionBannerProps {
  currentStage: ActionStage;
  isVip: boolean;
  onStartTour: () => void;
}

/**
 * Top Liquid Glass step timeline (`1. Siapkan Akun` -> `2. Redeem Kode` -> `3. Pilih Game` ->
 * `4. Memasang...` -> `5. Restart Steam` -> `Selesai!`) with 1-click replay for the 5-step tour.
 */
export const ContextualActionBanner: React.FC<ContextualActionBannerProps> = ({
  currentStage,
  isVip,
  onStartTour,
}) => {
  return (
    <div className="liquid-card flex shrink-0 items-center justify-between gap-3 rounded-[20px] px-4 py-2.5">
      <div className="relative z-10 flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
        {STAGES.map((stage, idx) => {
          const isCompleted = stage.id === 0 || currentStage > stage.id || currentStage === 5;
          const isCurrent = (currentStage === 0 ? stage.id === 1 : currentStage === stage.id) && currentStage !== 5;

          return (
            <React.Fragment key={stage.id}>
              <div
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-all duration-300 ${
                  isCurrent
                    ? isVip
                      ? "bg-amber-400/25 text-[#FFE5A3] ring-1 ring-inset ring-[#FFD680]/50 shadow-sm shadow-amber-500/20"
                      : "bg-[#0A84FF]/28 text-white ring-1 ring-inset ring-sky-300/50 shadow-sm shadow-sky-500/25"
                    : isCompleted
                      ? "bg-emerald-500/16 text-emerald-200 ring-1 ring-inset ring-emerald-300/30"
                      : "bg-white/[0.04] text-white/48 ring-1 ring-inset ring-white/10"
                }`}
              >
                {isCompleted ? (
                  <Check className="h-3 w-3 text-emerald-300" />
                ) : isCurrent ? (
                  <Sparkles className="h-3 w-3" />
                ) : null}
                <span>{stage.label}</span>
              </div>
              {idx < STAGES.length - 1 && (
                <div
                  className={`h-px w-3 shrink-0 rounded-full transition-colors ${
                    isCompleted ? "bg-emerald-400/50" : "bg-white/15"
                  }`}
                />
              )}
            </React.Fragment>
          );
        })}
      </div>

      <button
        type="button"
        onClick={onStartTour}
        className="liquid-pill gel-interactive relative z-10 inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-semibold text-white/90 hover:text-white"
        title="Mulai atau ulangi panduan interaktif 5 langkah"
      >
        <HelpCircle className="h-3.5 w-3.5 text-sky-300" />
        <span>Panduan 5 Langkah</span>
      </button>
    </div>
  );
};
