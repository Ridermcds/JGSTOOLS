import React, { useCallback, useEffect, useRef, useState } from "react";
import "@fontsource/orbitron/latin-700.css";
import "@fontsource/orbitron/latin-800.css";
import { Volume2, VolumeX } from "lucide-react";
import { startSplashAudio, type SplashAudioController } from "../lib/splashAudio";
import "../styles/splash-screen.css";

interface SplashScreenProps {
  muted: boolean;
  onToggleMuted: () => void;
  onComplete: () => void;
}

const SPLASH_DURATION_MS = 2280;
const SKIP_EXIT_MS = 110;

// Exact 90°-rotational symmetrical pentagon / home-plate pieces with flat outer
// edges, 45° inward-pointing tips, and a uniform diagonal negative-space "X" gap.
const DPAD_PATHS = {
  top: "M 46.5 8 L 73.5 8 Q 77 8 77 11.5 L 77 35 Q 77 37 75.59 38.41 L 61 53 Q 60 54 59 53 L 44.41 38.41 Q 43 37 43 35 L 43 11.5 Q 43 8 46.5 8 Z",
  right:
    "M 112 46.5 L 112 73.5 Q 112 77 108.5 77 L 85 77 Q 83 77 81.59 75.59 L 67 61 Q 66 60 67 59 L 81.59 44.41 Q 83 43 85 43 L 108.5 43 Q 112 43 112 46.5 Z",
  bottom:
    "M 73.5 112 L 46.5 112 Q 43 112 43 108.5 L 43 85 Q 43 83 44.41 81.59 L 59 67 Q 60 66 61 67 L 75.59 81.59 Q 77 83 77 85 L 77 108.5 Q 77 112 73.5 112 Z",
  left: "M 8 73.5 L 8 46.5 Q 8 43 11.5 43 L 35 43 Q 37 43 38.41 44.41 L 53 59 Q 54 60 53 61 L 38.41 75.59 Q 37 77 35 77 L 11.5 77 Q 8 77 8 73.5 Z",
} as const;

export const SplashScreen: React.FC<SplashScreenProps> = ({
  muted,
  onToggleMuted,
  onComplete,
}) => {
  const [isSkipping, setIsSkipping] = useState(false);
  const completedRef = useRef(false);
  const skippingRef = useRef(false);
  const audioRef = useRef<SplashAudioController | null>(null);
  const mutedRef = useRef(muted);
  const onCompleteRef = useRef(onComplete);
  const skipTimerRef = useRef<number | null>(null);
  const autoTimerRef = useRef<number | null>(null);

  mutedRef.current = muted;
  onCompleteRef.current = onComplete;

  const triggerSkip = useCallback(() => {
    if (completedRef.current || skippingRef.current) return;
    skippingRef.current = true;
    setIsSkipping(true);
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
    audioRef.current?.stop();
    audioRef.current = null;

    skipTimerRef.current = window.setTimeout(() => {
      skipTimerRef.current = null;
      if (!completedRef.current) {
        completedRef.current = true;
        onCompleteRef.current();
      }
    }, SKIP_EXIT_MS);
  }, []);

  // Synchronized audio + auto-dismiss lifecycle (StrictMode-safe)
  useEffect(() => {
    const startPerfMs = performance.now();
    const controller = startSplashAudio({
      muted: mutedRef.current,
      startPerfMs,
    });
    audioRef.current = controller;

    autoTimerRef.current = window.setTimeout(() => {
      autoTimerRef.current = null;
      if (!completedRef.current && !skippingRef.current) {
        completedRef.current = true;
        onCompleteRef.current();
      }
    }, SPLASH_DURATION_MS);

    return () => {
      if (autoTimerRef.current !== null) {
        window.clearTimeout(autoTimerRef.current);
        autoTimerRef.current = null;
      }
      if (skipTimerRef.current !== null) {
        window.clearTimeout(skipTimerRef.current);
        skipTimerRef.current = null;
      }
      controller.stop();
      if (audioRef.current === controller) {
        audioRef.current = null;
      }
    };
  }, []);

  // Propagate live mute toggles cleanly
  useEffect(() => {
    audioRef.current?.setMuted(muted);
  }, [muted]);

  // Allow instant skip via Escape key
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        triggerSkip();
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, [triggerSkip]);

  return (
    <div
      role="presentation"
      aria-label="Joshua Gaming Shop startup animation"
      onClick={triggerSkip}
      className={`jgs-splash-root${isSkipping ? " is-skipping" : ""}`}
    >
      <div className="jgs-splash-lockup">
        {/* Stage 2: Radial violet shockwave rings anchored at lock-in center */}
        <div className="jgs-splash-shockwave-anchor" aria-hidden="true">
          <div className="jgs-splash-shockwave" />
          <div className="jgs-splash-shockwave-outer" />
        </div>

        {/* Stage 1 & 3: 4-Piece PlayStation-style D-pad icon */}
        <div className="jgs-splash-icon-stage" aria-hidden="true">
          <div className="jgs-splash-glow-pulse" />
          <div className="jgs-dpad-punch">
            <svg
              viewBox="0 0 120 120"
              width={108}
              height={108}
              className="jgs-dpad-svg"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <defs>
                <clipPath id="jgs-dpad-clip">
                  <path d={DPAD_PATHS.top} />
                  <path d={DPAD_PATHS.right} />
                  <path d={DPAD_PATHS.bottom} />
                  <path d={DPAD_PATHS.left} />
                </clipPath>
                <linearGradient
                  id="jgs-dpad-sheen-grad"
                  x1="0%"
                  y1="0%"
                  x2="100%"
                  y2="35%"
                >
                  <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                  <stop offset="45%" stopColor="#E9DCFF" stopOpacity="0.38" />
                  <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.82" />
                  <stop offset="55%" stopColor="#E9DCFF" stopOpacity="0.38" />
                  <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                </linearGradient>
              </defs>

              <path d={DPAD_PATHS.top} fill="#9055FF" className="jgs-dpad-top" />
              <path
                d={DPAD_PATHS.right}
                fill="#9055FF"
                className="jgs-dpad-right"
              />
              <path
                d={DPAD_PATHS.bottom}
                fill="#9055FF"
                className="jgs-dpad-bottom"
              />
              <path
                d={DPAD_PATHS.left}
                fill="#9055FF"
                className="jgs-dpad-left"
              />

              {/* Stage 4: Clipped metallic sheen sweep across the D-pad pieces */}
              <g clipPath="url(#jgs-dpad-clip)">
                <rect
                  x="-30"
                  y="-20"
                  width="64"
                  height="160"
                  fill="url(#jgs-dpad-sheen-grad)"
                  className="jgs-dpad-svg-sheen"
                />
              </g>
            </svg>
          </div>
        </div>

        {/* Stage 3: 3-Line Stacked Wordmark */}
        <div className="jgs-splash-wordmark">
          <span className="jgs-word-mask">
            <span className="jgs-word-line jgs-word-line-1">JOSHUA</span>
          </span>
          <span className="jgs-word-mask">
            <span className="jgs-word-line jgs-word-line-2">GAMING</span>
          </span>
          <span className="jgs-word-mask">
            <span className="jgs-word-line jgs-word-line-3">SHOP</span>
          </span>
        </div>

        {/* Stage 4: Diagonal white/violet sheen shimmer across full lockup */}
        <div className="jgs-splash-sheen-layer" aria-hidden="true">
          <div className="jgs-splash-sheen-bar" />
        </div>
      </div>

      {/* Subtle skip hint */}
      <div className="jgs-splash-skip-hint pointer-events-none absolute bottom-6 left-1/2 -translate-x-1/2 text-[11px] font-medium tracking-[0.08em] text-white/35">
        Klik atau tekan Esc untuk melewati
      </div>

      {/* Compact intro sound mute/unmute toggle */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleMuted();
        }}
        aria-label={muted ? "Aktifkan suara intro" : "Bisukan suara intro"}
        title={muted ? "Aktifkan suara intro" : "Bisukan suara intro"}
        className="absolute right-6 bottom-5 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-white/75 backdrop-blur-md transition-colors hover:border-[#9055FF]/50 hover:bg-[#9055FF]/20 hover:text-white"
      >
        {muted ? (
          <VolumeX className="h-4 w-4 text-white/60" />
        ) : (
          <Volume2 className="h-4 w-4 text-[#C6A7FF]" />
        )}
      </button>
    </div>
  );
};
