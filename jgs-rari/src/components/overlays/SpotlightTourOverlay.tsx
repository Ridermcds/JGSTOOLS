import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, CheckCircle2, Sparkles, X } from "lucide-react";
import type { TourStepIndex } from "../../types/app";

interface SpotlightStepDef {
  index: TourStepIndex;
  targetSelector: string;
  dropdownSelector?: string;
  badge: string;
  title: string;
  body: string;
  tip?: string;
  ctaLabel: string;
}

const STEPS: SpotlightStepDef[] = [
  {
    index: 0,
    targetSelector: '[data-tour-target="discord-login"]',
    badge: "Langkah 1/5 • Akun",
    title: "Masuk ke Discord",
    body: "Klik tombol Login Discord yang disorot agar aplikasi bisa mengunduh manifest game dan file Perbaikan dengan aman. Tur akan otomatis lanjut begitu tersambung!",
    ctaLabel: "Lanjut",
  },
  {
    index: 1,
    targetSelector: '[data-tour-target="redeem-input-card"]',
    badge: "Langkah 2/5 • Aktivasi",
    title: "Masukkan Kode Redeem Shopee JGS",
    body: "Tempel kode dari chat Shopee JGS di sini (kode game atau kode VVIP), lalu klik Aktifkan. Begitu kode valid, tur otomatis lanjut!",
    ctaLabel: "Lanjut",
  },
  {
    index: 2,
    targetSelector: '[data-tour-target="game-search-box"]',
    dropdownSelector: '[data-tour-dropdown="game-search"]',
    badge: "Langkah 3/5 • Katalog",
    title: "Cari & Pilih Game",
    body: "Ketik nama game, Steam AppID, atau tempel link Steam Store di kotak pencarian ini, lalu klik game yang ingin kamu pasang dari daftar hasil.",
    ctaLabel: "Lanjut",
  },
  {
    index: 3,
    targetSelector: '[data-tour-target="install-game-btn"]',
    badge: "Langkah 4/5 • Pemasangan",
    title: "Pasang / Install Game",
    body: "Klik tombol Pasang Game untuk mengunduh manifest dan memasangnya otomatis ke folder Steam kamu. Tur otomatis lanjut setelah selesai pasang!",
    ctaLabel: "Lanjut",
  },
  {
    index: 4,
    targetSelector: '[data-tour-target="restart-steam-btn"]',
    badge: "Langkah 5/5 • Langkah Terakhir",
    title: "Mulai Ulang Steam (Restart Steam)",
    body: "Klik tombol Mulai Ulang Steam supaya game yang baru dipasang langsung muncul di Library Steam kamu dan siap diunduh.",
    tip: "Tips: Kalau game gagal dibuka atau error, cek dulu tab Perbaikan di menu kiri atau hubungi Admin Shopee JGS.",
    ctaLabel: "Selesai",
  },
];

interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface SpotlightTourOverlayProps {
  isOpen: boolean;
  isSuspendedForModal: boolean;
  step: TourStepIndex;
  isVip: boolean;
  onNext: () => void;
  onJumpToStep: (step: TourStepIndex) => void;
  onSkip: () => void;
}

/**
 * Interactive 5-Step Spotlight Coachmark Overlay with a live SVG cutout hole.
 * - Keeps the highlighted button, redeem input, AND GameSearchBox dropdown 100% clickable.
 * - Suspends cleanly whenever any modal (Ban Lock, Announcement, Update, Bonus, VVIP Welcome, RustDesk) is visible.
 */
export const SpotlightTourOverlay: React.FC<SpotlightTourOverlayProps> = ({
  isOpen,
  isSuspendedForModal,
  step,
  isVip,
  onNext,
  onJumpToStep,
  onSkip,
}) => {
  const [cutout, setCutout] = useState<RectBox | null>(null);
  const [viewport, setViewport] = useState({
    w: typeof window !== "undefined" ? window.innerWidth : 1260,
    h: typeof window !== "undefined" ? window.innerHeight : 800,
  });

  const visible = isOpen && !isSuspendedForModal;
  const def = STEPS[step] ?? STEPS[0];

  useEffect(() => {
    if (!visible) return;

    const measure = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      const target = document.querySelector<HTMLElement>(def.targetSelector);
      if (!target) {
        setCutout(null);
        return;
      }

      const tRect = target.getBoundingClientRect();
      let left = tRect.left;
      let top = tRect.top;
      let right = tRect.right;
      let bottom = tRect.bottom;

      // Keep the search dropdown inside the spotlight cutout so results stay brightly lit & clickable!
      if (def.dropdownSelector) {
        const drop = document.querySelector<HTMLElement>(def.dropdownSelector);
        if (drop) {
          const dRect = drop.getBoundingClientRect();
          if (dRect.width > 0 && dRect.height > 0) {
            left = Math.min(left, dRect.left);
            top = Math.min(top, dRect.top);
            right = Math.max(right, dRect.right);
            bottom = Math.max(bottom, dRect.bottom);
          }
        }
      }

      const pad = 10;
      setCutout({
        x: Math.max(8, left - pad),
        y: Math.max(8, top - pad),
        width: Math.max(40, right - left + pad * 2),
        height: Math.max(36, bottom - top + pad * 2),
      });
    };

    // Bring highlighted element smoothly into view on step change
    const initialTarget = document.querySelector<HTMLElement>(def.targetSelector);
    if (initialTarget) {
      initialTarget.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    measure();
    const interval = window.setInterval(measure, 250);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [visible, def.targetSelector, def.dropdownSelector]);

  if (!visible) return null;

  // Compute smart clamped floating coachmark card position
  const cardWidth = 380;
  const estimatedHeight = def.tip ? 255 : 210;
  let cardLeft = viewport.w / 2 - cardWidth / 2;
  let cardTop = viewport.h - estimatedHeight - 28;

  if (cutout) {
    const spaceBelow = viewport.h - (cutout.y + cutout.height);
    const spaceAbove = cutout.y;
    const spaceRight = viewport.w - (cutout.x + cutout.width);

    if (spaceBelow >= estimatedHeight + 24) {
      cardTop = cutout.y + cutout.height + 16;
      cardLeft = cutout.x;
    } else if (spaceAbove >= estimatedHeight + 24) {
      cardTop = cutout.y - estimatedHeight - 16;
      cardLeft = cutout.x;
    } else if (spaceRight >= cardWidth + 24) {
      cardLeft = cutout.x + cutout.width + 16;
      cardTop = cutout.y;
    } else {
      cardLeft = Math.max(16, cutout.x - cardWidth - 16);
      cardTop = Math.min(viewport.h - estimatedHeight - 18, Math.max(18, cutout.y));
    }

    cardLeft = Math.min(viewport.w - cardWidth - 18, Math.max(18, cardLeft));
    cardTop = Math.min(viewport.h - estimatedHeight - 18, Math.max(18, cardTop));
  }

  return (
    <AnimatePresence>
      <div className="pointer-events-none fixed inset-0 z-[65]">
        {/* Full-screen SVG dimming scrim with live rounded cutout hole (click-through!) */}
        <svg
          width={viewport.w}
          height={viewport.h}
          className="pointer-events-none fixed inset-0 h-full w-full"
        >
          <defs>
            <mask id="jgs-spotlight-mask">
              <rect width="100%" height="100%" fill="white" />
              {cutout && (
                <rect
                  x={cutout.x}
                  y={cutout.y}
                  width={cutout.width}
                  height={cutout.height}
                  rx={20}
                  ry={20}
                  fill="black"
                />
              )}
            </mask>
          </defs>

          <rect
            width="100%"
            height="100%"
            fill="rgba(5, 8, 15, 0.64)"
            mask="url(#jgs-spotlight-mask)"
          />

          {/* Glowing specular ring around highlighted target */}
          {cutout && (
            <rect
              x={cutout.x}
              y={cutout.y}
              width={cutout.width}
              height={cutout.height}
              rx={20}
              ry={20}
              fill="none"
              stroke={isVip ? "rgba(255, 214, 128, 0.88)" : "rgba(100, 210, 255, 0.88)"}
              strokeWidth={2}
            />
          )}
        </svg>

        {/* Interactive Floating Liquid Glass Coachmark Card */}
        <motion.div
          key={step}
          initial={{ opacity: 0, scale: 0.94, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95 }}
          transition={{ type: "spring", stiffness: 390, damping: 28 }}
          style={{
            left: `${Math.round(cardLeft)}px`,
            top: `${Math.round(cardTop)}px`,
            width: `${cardWidth}px`,
          }}
          className={`liquid-modal liquid-chrome-refract pointer-events-auto fixed rounded-[24px] p-5 ring-1 ring-inset ${
            isVip ? "ring-[#FFD680]/45" : "ring-sky-300/45"
          }`}
        >
          <div className="relative z-10">
            <div className="flex items-start justify-between gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
                  isVip
                    ? "bg-amber-400/20 text-[#FFD680] ring-amber-300/35"
                    : "bg-sky-500/20 text-sky-200 ring-sky-300/35"
                }`}
              >
                <Sparkles className="h-3 w-3" />
                {def.badge}
              </span>

              <button
                type="button"
                onClick={onSkip}
                title="Lewati panduan"
                className="gel-interactive flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white/65 hover:bg-white/20 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <h3 className="mt-2.5 text-[16.5px] font-semibold tracking-[-0.02em] text-white">
              {def.title}
            </h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-white/80">
              {def.body}
            </p>

            {def.tip && (
              <div className="mt-3 rounded-[14px] bg-white/[0.07] px-3 py-2 text-[12px] leading-relaxed text-sky-100/90 ring-1 ring-inset ring-white/15">
                {def.tip}
              </div>
            )}

            {/* Step Progress Dots + Manual Fallback Controls */}
            <div className="mt-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {STEPS.map((s) => (
                  <button
                    key={s.index}
                    type="button"
                    onClick={() => onJumpToStep(s.index)}
                    aria-label={`Pindah ke langkah ${s.index + 1}`}
                    className={`h-2 rounded-full transition-all duration-300 ${
                      s.index === step
                        ? isVip
                          ? "w-6 bg-[#FFD680]"
                          : "w-6 bg-[#0A84FF]"
                        : s.index < step
                          ? "w-2 bg-emerald-400"
                          : "w-2 bg-white/25 hover:bg-white/45"
                    }`}
                  />
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onSkip}
                  className="text-[12px] font-medium text-white/55 hover:text-white/90"
                >
                  Lewati
                </button>
                <button
                  type="button"
                  onClick={onNext}
                  className="liquid-btn-primary gel-interactive inline-flex items-center gap-1.5 rounded-[12px] px-3.5 py-1.5 text-[12.5px] font-semibold"
                >
                  <span>{def.ctaLabel}</span>
                  {step === 4 ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <ArrowRight className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
