import { useCallback, useRef, type MouseEvent } from "react";

/**
 * Lightweight rAF-throttled pointer specular sheen tracker.
 * Updates CSS custom properties `--mx` / `--my` only while hovering a glass surface.
 */
export function useSpecularSheen<T extends HTMLElement = HTMLDivElement>() {
  const rafRef = useRef<number | null>(null);

  const onMouseMove = useCallback((e: MouseEvent<T>) => {
    const el = e.currentTarget;
    const clientX = e.clientX;
    const clientY = e.clientY;

    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const rect = el.getBoundingClientRect();
      const x = ((clientX - rect.left) / Math.max(rect.width, 1)) * 100;
      const y = ((clientY - rect.top) / Math.max(rect.height, 1)) * 100;
      el.style.setProperty("--mx", `${x.toFixed(1)}%`);
      el.style.setProperty("--my", `${y.toFixed(1)}%`);
    });
  }, []);

  const onMouseLeave = useCallback((e: MouseEvent<T>) => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    e.currentTarget.style.setProperty("--mx", "50%");
    e.currentTarget.style.setProperty("--my", "0%");
  }, []);

  return { onMouseMove, onMouseLeave };
}
