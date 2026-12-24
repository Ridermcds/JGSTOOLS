import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  Crown,
  Download,
  Heart,
  Info,
  ListPlus,
  Loader2,
  Play,
} from "lucide-react";
import {
  getCuratedMeta,
  getSteamHeaderUrl,
  getSteamHeroUrl,
} from "../../lib/steamCatalog";
import type { CatalogGameItem, DownloadProgressEvent } from "../../types/app";

interface VvipHeroSpotlightProps {
  game: CatalogGameItem;
  isInstalled: boolean;
  isQueued: boolean;
  isWishlisted: boolean;
  isInstalling: boolean;
  activeDownload?: DownloadProgressEvent | null;
  onInstallNow: (game: CatalogGameItem) => void;
  onToggleQueue: (game: CatalogGameItem) => void;
  onToggleWishlist: (game: CatalogGameItem) => void;
  onOpenDetails: (game: CatalogGameItem) => void;
}

export const VvipHeroSpotlight: React.FC<VvipHeroSpotlightProps> = ({
  game,
  isInstalled,
  isQueued,
  isWishlisted,
  isInstalling,
  activeDownload,
  onInstallNow,
  onToggleQueue,
  onToggleWishlist,
  onOpenDetails,
}) => {
  // 0 = library_hero.jpg, 1 = header.jpg, 2 = game.image
  const [heroStage, setHeroStage] = useState<0 | 1 | 2>(0);

  useEffect(() => {
    setHeroStage(0);
  }, [game.app_id]);

  const heroSrc =
    heroStage === 0
      ? getSteamHeroUrl(game.app_id)
      : heroStage === 1
        ? getSteamHeaderUrl(game.app_id)
        : game.image || getSteamHeaderUrl(game.app_id);

  const curated = getCuratedMeta(game.app_id);
  const tagline =
    curated?.tagline ||
    "Klik Detail & Trailer untuk melihat deskripsi lengkap, galeri screenshot, trailer, dan daftar DLC langsung dari Steam Store.";

  return (
    <section className="relative h-[45vh] min-h-[340px] max-h-[470px] w-full overflow-hidden rounded-[26px] bg-[#0E0B09] shadow-2xl shadow-black/60 ring-1 ring-inset ring-[#FFD680]/22">
      {/* Animated Hero Artwork */}
      <AnimatePresence mode="wait">
        <motion.div
          key={game.app_id}
          initial={{ opacity: 0, scale: 1.045 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
          className="absolute inset-0"
        >
          <img
            src={heroSrc}
            alt={game.name}
            onError={() => {
              setHeroStage((prev) => {
                if (prev === 0) return 1;
                if (
                  prev === 1 &&
                  game.image &&
                  game.image !== getSteamHeaderUrl(game.app_id)
                ) {
                  return 2;
                }
                return prev;
              });
            }}
            className="h-full w-full object-cover object-center"
          />
        </motion.div>
      </AnimatePresence>

      {/* Multi-layer Netflix-style dark gradient overlays for crisp readability */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#090807]/95 via-[#0B0908]/68 to-transparent" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#090807] via-[#090807]/35 to-black/25" />
      <div
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          background:
            "radial-gradient(60% 80% at 8% 100%, rgba(245, 185, 66, 0.24) 0%, transparent 65%)",
        }}
      />

      {/* Foreground Content */}
      <div className="relative z-10 flex h-full flex-col justify-end p-6 sm:p-8 lg:p-10">
        <motion.div
          key={`meta-${game.app_id}`}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
          className="max-w-2xl"
        >
          {/* Badges */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FFD680]/22 px-3 py-1 text-[11px] font-bold tracking-wider text-[#FFE5A3] uppercase ring-1 ring-inset ring-[#FFD680]/45 backdrop-blur-md">
              <Crown className="h-3.5 w-3.5 text-[#FFD680]" />
              Spotlight VVIP
            </span>
            <span className="rounded-full bg-black/55 px-2.5 py-1 font-mono text-[11px] text-white/80 ring-1 ring-inset ring-white/15 backdrop-blur-md tabular-nums">
              AppID {game.app_id}
            </span>
            {isInstalled && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/25 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 ring-1 ring-inset ring-emerald-300/40 backdrop-blur-md">
                <Check className="h-3 w-3" />
                Terpasang di Steam
              </span>
            )}
            {activeDownload &&
              (activeDownload.status === "downloading" ||
                activeDownload.status === "installing") && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/25 px-2.5 py-1 text-[11px] font-semibold text-sky-100 ring-1 ring-inset ring-sky-300/40 backdrop-blur-md tabular-nums">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {activeDownload.stage || "Memasang"} •{" "}
                  {Math.round(activeDownload.percent)}%
                </span>
              )}
          </div>

          {/* Game Title */}
          <h1 className="mt-3 text-[28px] font-bold leading-[1.08] tracking-[-0.03em] text-white drop-shadow-lg sm:text-[38px] lg:text-[44px]">
            {game.name}
          </h1>

          {/* Description / Tagline */}
          <p className="mt-2.5 line-clamp-2 max-w-xl text-[13.5px] leading-relaxed text-white/80 drop-shadow sm:text-[14.5px]">
            {tagline}
          </p>

          {/* 4 Action Buttons */}
          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              data-tour-target="install-game-btn"
              disabled={isInstalling}
              onClick={() => onInstallNow(game)}
              className="liquid-btn-primary gel-interactive inline-flex items-center gap-2 rounded-[14px] px-5 py-2.5 text-[13.5px] font-bold shadow-lg disabled:opacity-60"
            >
              {isInstalling ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              <span>
                {isInstalling
                  ? "Memasang…"
                  : isInstalled
                    ? "Pasang Ulang"
                    : "Pasang Sekarang"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onToggleQueue(game)}
              className={`gel-interactive inline-flex items-center gap-2 rounded-[14px] px-4 py-2.5 text-[13px] font-semibold backdrop-blur-md ring-1 ring-inset transition-colors ${
                isQueued
                  ? "bg-[#FFD680]/28 text-[#FFF4D6] ring-[#FFD680]/60"
                  : "bg-white/12 text-white ring-white/22 hover:bg-white/20"
              }`}
            >
              {isQueued ? (
                <Check className="h-4 w-4 text-[#FFD680]" />
              ) : (
                <ListPlus className="h-4 w-4" />
              )}
              <span>{isQueued ? "Di Antrean" : "+ Antrean"}</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleWishlist(game)}
              className={`gel-interactive inline-flex items-center gap-2 rounded-[14px] px-4 py-2.5 text-[13px] font-semibold backdrop-blur-md ring-1 ring-inset transition-colors ${
                isWishlisted
                  ? "bg-rose-500/28 text-rose-100 ring-rose-300/55"
                  : "bg-white/12 text-white ring-white/22 hover:bg-white/20"
              }`}
            >
              <Heart
                className={`h-4 w-4 ${
                  isWishlisted ? "fill-rose-400 text-rose-400" : ""
                }`}
              />
              <span>{isWishlisted ? "Di Daftar Saya" : "+ Daftar Saya"}</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenDetails(game)}
              className="gel-interactive inline-flex items-center gap-2 rounded-[14px] bg-black/55 px-4 py-2.5 text-[13px] font-semibold text-white ring-1 ring-inset ring-white/22 backdrop-blur-md hover:bg-black/75"
            >
              <Play className="h-3.5 w-3.5 fill-current text-[#FFD680]" />
              <span>Detail & Trailer</span>
              <Info className="h-3.5 w-3.5 text-white/60" />
            </button>
          </div>
        </motion.div>
      </div>
    </section>
  );
};
