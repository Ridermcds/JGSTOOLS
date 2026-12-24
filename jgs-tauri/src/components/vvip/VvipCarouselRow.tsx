import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { CatalogGameItem } from "../../types/app";
import { VvipPosterCard } from "./VvipPosterCard";

interface VvipCarouselRowProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  games: CatalogGameItem[];
  loading?: boolean;
  activeAppId?: number | null;
  installedIds: Set<number>;
  queuedIds: Set<number>;
  wishlistIds: Set<number>;
  onSelect: (game: CatalogGameItem) => void;
  onToggleQueue: (game: CatalogGameItem) => void;
  onToggleWishlist: (game: CatalogGameItem) => void;
  onOpenDetails: (game: CatalogGameItem) => void;
}

export const VvipCarouselRow: React.FC<VvipCarouselRowProps> = ({
  title,
  subtitle,
  icon,
  games,
  loading = false,
  activeAppId,
  installedIds,
  queuedIds,
  wishlistIds,
  onSelect,
  onToggleQueue,
  onToggleWishlist,
  onOpenDetails,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollBounds = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollBounds();
    const el = trackRef.current;
    if (!el) return;

    const ro = new ResizeObserver(updateScrollBounds);
    ro.observe(el);
    window.addEventListener("resize", updateScrollBounds);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", updateScrollBounds);
    };
  }, [games.length, loading, updateScrollBounds]);

  const scrollByPage = (direction: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const distance = Math.max(320, Math.round(el.clientWidth * 0.78));
    el.scrollBy({ left: direction * distance, behavior: "smooth" });
  };

  if (!loading && games.length === 0) {
    return null;
  }

  return (
    <section className="space-y-1.5">
      <div className="flex items-end justify-between gap-3 px-1">
        <div className="flex items-center gap-2.5">
          {icon}
          <div>
            <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#FFF8E7]">
              {title}
            </h2>
            {subtitle && (
              <p className="text-[11.5px] text-white/52">{subtitle}</p>
            )}
          </div>
        </div>
        {games.length > 0 && (
          <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-white/55 tabular-nums ring-1 ring-inset ring-white/10">
            {games.length} judul
          </span>
        )}
      </div>

      <div className="group/row relative">
        {/* Left hover chevron */}
        {canScrollLeft && (
          <button
            type="button"
            aria-label={`Geser ${title} ke kiri`}
            onClick={() => scrollByPage(-1)}
            className="absolute top-1/2 left-1 z-30 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/75 text-[#FFE5A3] opacity-0 shadow-xl ring-1 ring-inset ring-[#FFD680]/35 backdrop-blur-md transition-all duration-200 hover:scale-105 hover:bg-black/90 group-hover/row:opacity-100"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        {/* Right hover chevron */}
        {canScrollRight && (
          <button
            type="button"
            aria-label={`Geser ${title} ke kanan`}
            onClick={() => scrollByPage(1)}
            className="absolute top-1/2 right-1 z-30 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/75 text-[#FFE5A3] opacity-0 shadow-xl ring-1 ring-inset ring-[#FFD680]/35 backdrop-blur-md transition-all duration-200 hover:scale-105 hover:bg-black/90 group-hover/row:opacity-100"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}

        {/* Fade edges */}
        {canScrollLeft && (
          <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-10 bg-gradient-to-r from-[#0B0908] to-transparent" />
        )}
        {canScrollRight && (
          <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-10 bg-gradient-to-l from-[#0B0908] to-transparent" />
        )}

        <div
          ref={trackRef}
          onScroll={updateScrollBounds}
          className="no-scrollbar flex gap-3.5 overflow-x-auto scroll-smooth px-1 py-3"
        >
          {loading
            ? Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="aspect-[2/3] w-[162px] shrink-0 animate-pulse rounded-[16px] bg-white/[0.06] sm:w-[174px]"
                />
              ))
            : games.map((game) => (
                <VvipPosterCard
                  key={game.app_id}
                  game={game}
                  fixedWidth
                  isActive={activeAppId === game.app_id}
                  isInstalled={installedIds.has(game.app_id) || game.is_installed}
                  isQueued={queuedIds.has(game.app_id)}
                  isWishlisted={wishlistIds.has(game.app_id)}
                  onSelect={onSelect}
                  onToggleQueue={onToggleQueue}
                  onToggleWishlist={onToggleWishlist}
                  onOpenDetails={onOpenDetails}
                />
              ))}
        </div>
      </div>
    </section>
  );
};
