import React, { useEffect, useState } from "react";
import { Check, Heart, Info, ListPlus } from "lucide-react";
import { getSteamHeaderUrl, getSteamPosterUrl } from "../../lib/steamCatalog";
import type { CatalogGameItem } from "../../types/app";

interface VvipPosterCardProps {
  game: CatalogGameItem;
  isActive?: boolean;
  isInstalled?: boolean;
  isQueued?: boolean;
  isWishlisted?: boolean;
  fixedWidth?: boolean;
  onSelect: (game: CatalogGameItem) => void;
  onToggleQueue?: (game: CatalogGameItem) => void;
  onToggleWishlist?: (game: CatalogGameItem) => void;
  onOpenDetails?: (game: CatalogGameItem) => void;
}

export const VvipPosterCard: React.FC<VvipPosterCardProps> = ({
  game,
  isActive = false,
  isInstalled = false,
  isQueued = false,
  isWishlisted = false,
  fixedWidth = false,
  onSelect,
  onToggleQueue,
  onToggleWishlist,
  onOpenDetails,
}) => {
  // 0 = library_600x900.jpg, 1 = header.jpg, 2 = game.image
  const [imgStage, setImgStage] = useState<0 | 1 | 2>(0);

  useEffect(() => {
    setImgStage(0);
  }, [game.app_id]);

  const imgSrc =
    imgStage === 0
      ? getSteamPosterUrl(game.app_id)
      : imgStage === 1
        ? getSteamHeaderUrl(game.app_id)
        : game.image || getSteamHeaderUrl(game.app_id);

  const handleImgError = () => {
    setImgStage((prev) => {
      if (prev === 0) return 1;
      if (prev === 1 && game.image && game.image !== getSteamHeaderUrl(game.app_id)) {
        return 2;
      }
      return prev;
    });
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(game)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(game);
        }
      }}
      className={`group relative cursor-pointer select-none overflow-hidden rounded-[16px] bg-black/55 text-left transition-all duration-300 ease-out hover:z-20 hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FFD680] ${
        fixedWidth ? "w-[162px] shrink-0 sm:w-[174px]" : "w-full"
      } ${
        isActive
          ? "ring-2 ring-[#FFD680]/85 shadow-xl shadow-amber-500/25"
          : "ring-1 ring-inset ring-white/12 hover:ring-[#FFD680]/60 hover:shadow-xl hover:shadow-black/60"
      }`}
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden bg-neutral-900">
        <img
          src={imgSrc}
          alt={game.name}
          loading="lazy"
          onError={handleImgError}
          className={`h-full w-full transition-transform duration-500 ease-out group-hover:scale-105 ${
            imgStage === 0 ? "object-cover" : "object-cover object-center"
          }`}
        />

        {/* Top gradient & badges */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/75 via-black/30 to-transparent" />

        <div className="absolute top-2 left-2 flex flex-col gap-1">
          {isInstalled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/90 px-2 py-0.5 text-[10px] font-bold text-white shadow-sm backdrop-blur-sm">
              <Check className="h-2.5 w-2.5" />
              Terpasang
            </span>
          )}
          {isQueued && !isInstalled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/90 px-2 py-0.5 text-[10px] font-bold text-[#1A1205] shadow-sm backdrop-blur-sm">
              Antrean
            </span>
          )}
        </div>

        {/* Wishlist Heart Quick Action */}
        {onToggleWishlist && (
          <button
            type="button"
            title={isWishlisted ? "Hapus dari Daftar Saya" : "Simpan ke Daftar Saya"}
            onClick={(e) => {
              e.stopPropagation();
              onToggleWishlist(game);
            }}
            className={`absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full backdrop-blur-md transition-all duration-200 ${
              isWishlisted
                ? "bg-rose-500/90 text-white opacity-100 ring-1 ring-rose-300/60"
                : "bg-black/55 text-white/75 opacity-0 ring-1 ring-white/20 hover:bg-black/80 hover:text-white group-hover:opacity-100"
            }`}
          >
            <Heart
              className={`h-3.5 w-3.5 ${isWishlisted ? "fill-current" : ""}`}
            />
          </button>
        )}

        {/* Bottom Scrim + Title + Quick Hover Actions */}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/72 to-transparent px-2.5 pt-10 pb-2.5">
          <div className="line-clamp-2 text-[12.5px] font-semibold leading-tight text-white drop-shadow">
            {game.name}
          </div>
          <div className="mt-1 flex items-center justify-between gap-1.5">
            <span className="font-mono text-[10px] text-white/55 tabular-nums">
              #{game.app_id}
            </span>

            <div className="flex items-center gap-1 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
              {onToggleQueue && (
                <button
                  type="button"
                  title={isQueued ? "Hapus dari Antrean" : "Tambah ke Antrean"}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleQueue(game);
                  }}
                  className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors ${
                    isQueued
                      ? "bg-[#FFD680] text-[#1A1205]"
                      : "bg-white/15 text-white hover:bg-[#FFD680] hover:text-[#1A1205]"
                  }`}
                >
                  {isQueued ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <ListPlus className="h-3 w-3" />
                  )}
                </button>
              )}
              {onOpenDetails && (
                <button
                  type="button"
                  title="Detail & Trailer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenDetails(game);
                  }}
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/30"
                >
                  <Info className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
