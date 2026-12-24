export const STORAGE_SPLASH_MUTED = "jgs_splash_sound_muted";

const CUSTOM_INTRO_URL = "/intro.mp3";
const CUSTOM_INTRO_TIMEOUT_MS = 80;
const MASTER_VOLUME = 0.78;
const MUTED_GAIN = 0.0001;
const HIT_TIME_SEC = 0.45;
const SHEEN_TIME_SEC = 1.25;

export interface SplashAudioController {
  setMuted: (muted: boolean) => void;
  stop: () => void;
}

export function readSplashMuted(): boolean {
  try {
    return localStorage.getItem(STORAGE_SPLASH_MUTED) === "true";
  } catch {
    return false;
  }
}

export function writeSplashMuted(muted: boolean): void {
  try {
    localStorage.setItem(STORAGE_SPLASH_MUTED, String(muted));
  } catch {
    // Ignore storage failures
  }
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

async function detectCustomIntroMp3(signal: AbortSignal): Promise<boolean> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal.aborted) return false;
  signal.addEventListener("abort", onAbort, { once: true });
  const timeoutId = window.setTimeout(
    () => controller.abort(),
    CUSTOM_INTRO_TIMEOUT_MS
  );

  try {
    const res = await fetch(CUSTOM_INTRO_URL, {
      method: "HEAD",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    // Guard against Vite SPA fallback returning 200 text/html for missing files.
    return (
      contentType.startsWith("audio/") ||
      contentType === "application/octet-stream"
    );
  } catch {
    return false;
  } finally {
    window.clearTimeout(timeoutId);
    signal.removeEventListener("abort", onAbort);
  }
}

function createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function scheduleSynthesizedIntro(
  ctx: AudioContext,
  masterGain: GainNode,
  startPerfMs: number
): void {
  const elapsedSec = Math.max(0, (performance.now() - startPerfMs) / 1000);
  const tNow = ctx.currentTime;
  const tHit = tNow + Math.max(0.01, HIT_TIME_SEC - elapsedSec);
  const tSheen = tNow + Math.max(0.01, SHEEN_TIME_SEC - elapsedSec);

  // ── 1) 0ms – 420ms Rising Air / Whoosh Swell ──────────────────────────────
  if (tHit - tNow > 0.06) {
    const whooshEnd = tHit - 0.025;
    const whooshPeak = Math.max(tNow + 0.02, tHit - 0.04);
    const whooshDur = Math.max(0.12, tHit - tNow + 0.08);

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = createNoiseBuffer(ctx, whooshDur);

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.setValueAtTime(2.4, tNow);
    filter.frequency.setValueAtTime(220, tNow);
    filter.frequency.exponentialRampToValueAtTime(2200, whooshEnd);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, tNow);
    noiseGain.gain.exponentialRampToValueAtTime(0.17, whooshPeak);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, tHit);

    noiseSrc.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(masterGain);
    noiseSrc.start(tNow);
    noiseSrc.stop(tHit + 0.02);

    // Subtle rising tension sine
    const riser = ctx.createOscillator();
    riser.type = "sine";
    riser.frequency.setValueAtTime(90, tNow);
    riser.frequency.exponentialRampToValueAtTime(165, tHit - 0.01);

    const riserGain = ctx.createGain();
    riserGain.gain.setValueAtTime(0.0001, tNow);
    riserGain.gain.exponentialRampToValueAtTime(0.035, whooshPeak);
    riserGain.gain.exponentialRampToValueAtTime(0.0001, tHit);

    riser.connect(riserGain);
    riserGain.connect(masterGain);
    riser.start(tNow);
    riser.stop(tHit + 0.02);
  }

  // ── 2) 450ms Exact Lock-In Sub-Bass Hit (A: 110Hz -> 55Hz) ────────────────
  const subOsc = ctx.createOscillator();
  subOsc.type = "sine";
  subOsc.frequency.setValueAtTime(110, tHit);
  subOsc.frequency.exponentialRampToValueAtTime(55, tHit + 0.24);
  subOsc.frequency.exponentialRampToValueAtTime(48, tHit + 1.25);

  const subGain = ctx.createGain();
  subGain.gain.setValueAtTime(0.0001, tHit);
  subGain.gain.linearRampToValueAtTime(0.72, tHit + 0.01);
  subGain.gain.exponentialRampToValueAtTime(0.25, tHit + 0.35);
  subGain.gain.exponentialRampToValueAtTime(0.0001, tHit + 1.45);

  subOsc.connect(subGain);
  subGain.connect(masterGain);
  subOsc.start(tHit);
  subOsc.stop(tHit + 1.5);

  // Warm body triangle for small laptop speakers
  const bodyOsc = ctx.createOscillator();
  bodyOsc.type = "triangle";
  bodyOsc.frequency.setValueAtTime(110, tHit);
  bodyOsc.frequency.exponentialRampToValueAtTime(55, tHit + 0.24);

  const bodyFilter = ctx.createBiquadFilter();
  bodyFilter.type = "lowpass";
  bodyFilter.frequency.setValueAtTime(240, tHit);

  const bodyGain = ctx.createGain();
  bodyGain.gain.setValueAtTime(0.0001, tHit);
  bodyGain.gain.linearRampToValueAtTime(0.2, tHit + 0.01);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, tHit + 0.85);

  bodyOsc.connect(bodyFilter);
  bodyFilter.connect(bodyGain);
  bodyGain.connect(masterGain);
  bodyOsc.start(tHit);
  bodyOsc.stop(tHit + 0.9);

  // Crisp mechanical lock-in click transient
  const clickOsc = ctx.createOscillator();
  clickOsc.type = "sine";
  clickOsc.frequency.setValueAtTime(640, tHit);
  clickOsc.frequency.exponentialRampToValueAtTime(190, tHit + 0.03);

  const clickGain = ctx.createGain();
  clickGain.gain.setValueAtTime(0.0001, tHit);
  clickGain.gain.linearRampToValueAtTime(0.15, tHit + 0.003);
  clickGain.gain.exponentialRampToValueAtTime(0.0001, tHit + 0.032);

  clickOsc.connect(clickGain);
  clickGain.connect(masterGain);
  clickOsc.start(tHit);
  clickOsc.stop(tHit + 0.04);

  // ── 3) 450ms Warm Futuristic Chord / Chime Shimmer (A major 9) ────────────
  const chordBus = ctx.createBiquadFilter();
  chordBus.type = "lowpass";
  chordBus.frequency.setValueAtTime(3400, tHit);
  chordBus.frequency.exponentialRampToValueAtTime(1400, tHit + 1.3);
  chordBus.connect(masterGain);

  const chordFreqs = [220.0, 329.63, 493.88, 554.37, 659.25];
  chordFreqs.forEach((freq, idx) => {
    const tNote = tHit + idx * 0.018;
    const baseAmp = idx === 0 ? 0.075 : idx >= 3 ? 0.042 : 0.055;

    const osc = ctx.createOscillator();
    osc.type = idx >= 3 ? "sine" : "triangle";
    osc.frequency.setValueAtTime(freq, tNote);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, tNote);
    gain.gain.linearRampToValueAtTime(baseAmp, tNote + 0.035);
    gain.gain.exponentialRampToValueAtTime(0.0001, tHit + 1.45);

    osc.connect(gain);
    gain.connect(chordBus);
    osc.start(tNote);
    osc.stop(tHit + 1.5);

    // Gentle ±3.5 cent detuned upper shimmer pair
    if (idx >= 2) {
      for (const detuneCents of [-3.5, 3.5]) {
        const shimmerOsc = ctx.createOscillator();
        shimmerOsc.type = "sine";
        shimmerOsc.frequency.setValueAtTime(freq, tNote);
        shimmerOsc.detune.setValueAtTime(detuneCents, tNote);

        const shimmerGain = ctx.createGain();
        shimmerGain.gain.setValueAtTime(0.0001, tNote);
        shimmerGain.gain.linearRampToValueAtTime(0.018, tNote + 0.045);
        shimmerGain.gain.exponentialRampToValueAtTime(0.0001, tHit + 1.42);

        shimmerOsc.connect(shimmerGain);
        shimmerGain.connect(chordBus);
        shimmerOsc.start(tNote);
        shimmerOsc.stop(tHit + 1.48);
      }
    }
  });

  // ── 4) 1250ms Subtle Sheen Sparkle ────────────────────────────────────────
  const sheenNoise = ctx.createBufferSource();
  sheenNoise.buffer = createNoiseBuffer(ctx, 0.45);

  const sheenFilter = ctx.createBiquadFilter();
  sheenFilter.type = "highpass";
  sheenFilter.frequency.setValueAtTime(2800, tSheen);

  const sheenNoiseGain = ctx.createGain();
  sheenNoiseGain.gain.setValueAtTime(0.0001, tSheen);
  sheenNoiseGain.gain.linearRampToValueAtTime(0.022, tSheen + 0.14);
  sheenNoiseGain.gain.exponentialRampToValueAtTime(0.0001, tSheen + 0.42);

  sheenNoise.connect(sheenFilter);
  sheenFilter.connect(sheenNoiseGain);
  sheenNoiseGain.connect(masterGain);
  sheenNoise.start(tSheen);
  sheenNoise.stop(tSheen + 0.46);

  for (const freq of [880, 1318.5]) {
    const glintOsc = ctx.createOscillator();
    glintOsc.type = "sine";
    glintOsc.frequency.setValueAtTime(freq, tSheen);

    const glintGain = ctx.createGain();
    glintGain.gain.setValueAtTime(0.0001, tSheen);
    glintGain.gain.linearRampToValueAtTime(0.024, tSheen + 0.06);
    glintGain.gain.exponentialRampToValueAtTime(0.0001, tSheen + 0.45);

    glintOsc.connect(glintGain);
    glintGain.connect(masterGain);
    glintOsc.start(tSheen);
    glintOsc.stop(tSheen + 0.48);
  }
}

export function startSplashAudio(options: {
  muted: boolean;
  startPerfMs: number;
}): SplashAudioController {
  let disposed = false;
  let currentMuted = options.muted;
  let audioEl: HTMLAudioElement | null = null;
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let closeTimerId: number | null = null;

  const abortController = new AbortController();

  const startSynth = () => {
    if (disposed || ctx) return;
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) return;

    try {
      const nextCtx = new AudioCtx();
      ctx = nextCtx;
      if (nextCtx.state === "suspended") {
        void nextCtx.resume().catch(() => {});
      }

      const compressor = nextCtx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-10, nextCtx.currentTime);
      compressor.knee.setValueAtTime(12, nextCtx.currentTime);
      compressor.ratio.setValueAtTime(4, nextCtx.currentTime);
      compressor.attack.setValueAtTime(0.003, nextCtx.currentTime);
      compressor.release.setValueAtTime(0.15, nextCtx.currentTime);
      compressor.connect(nextCtx.destination);

      const gain = nextCtx.createGain();
      gain.gain.setValueAtTime(
        currentMuted ? MUTED_GAIN : MASTER_VOLUME,
        nextCtx.currentTime
      );
      gain.connect(compressor);
      masterGain = gain;

      scheduleSynthesizedIntro(nextCtx, gain, options.startPerfMs);
    } catch {
      // Audio playback unsupported or blocked
    }
  };

  if (!currentMuted) {
    void (async () => {
      const hasCustomMp3 = await detectCustomIntroMp3(abortController.signal);
      if (disposed || currentMuted) return;

      if (hasCustomMp3) {
        try {
          const el = new Audio(CUSTOM_INTRO_URL);
          el.volume = 0.82;
          el.muted = currentMuted;
          el.preload = "auto";
          audioEl = el;
          await el.play();
          return;
        } catch {
          if (audioEl) {
            try {
              audioEl.pause();
              audioEl.src = "";
            } catch {
              // Ignore
            }
            audioEl = null;
          }
          if (disposed || currentMuted) return;
        }
      }

      startSynth();
    })();
  }

  return {
    setMuted(muted: boolean) {
      currentMuted = muted;
      if (audioEl) {
        audioEl.muted = muted;
      }
      if (ctx && masterGain) {
        try {
          const now = ctx.currentTime;
          masterGain.gain.cancelScheduledValues(now);
          masterGain.gain.setValueAtTime(
            Math.max(MUTED_GAIN, masterGain.gain.value),
            now
          );
          masterGain.gain.exponentialRampToValueAtTime(
            muted ? MUTED_GAIN : MASTER_VOLUME,
            now + 0.035
          );
        } catch {
          // Ignore if context already closing
        }
      }
    },
    stop() {
      if (disposed) return;
      disposed = true;
      abortController.abort();

      if (audioEl) {
        try {
          audioEl.pause();
          audioEl.currentTime = 0;
          audioEl.src = "";
        } catch {
          // Ignore
        }
        audioEl = null;
      }

      if (ctx) {
        const activeCtx = ctx;
        const activeGain = masterGain;
        ctx = null;
        masterGain = null;

        try {
          if (activeGain && activeCtx.state !== "closed") {
            const now = activeCtx.currentTime;
            activeGain.gain.cancelScheduledValues(now);
            activeGain.gain.setValueAtTime(
              Math.max(MUTED_GAIN, activeGain.gain.value),
              now
            );
            activeGain.gain.exponentialRampToValueAtTime(
              MUTED_GAIN,
              now + 0.035
            );
          }
        } catch {
          // Ignore
        }

        closeTimerId = window.setTimeout(() => {
          closeTimerId = null;
          if (activeCtx.state !== "closed") {
            void activeCtx.close().catch(() => {});
          }
        }, 45);
      } else if (closeTimerId !== null) {
        window.clearTimeout(closeTimerId);
        closeTimerId = null;
      }
    },
  };
}
