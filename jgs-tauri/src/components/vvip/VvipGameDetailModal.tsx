import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  ExternalLink,
  Heart,
  Image as ImageIcon,
  Layers,
  ListPlus,
  Loader2,
  Play,
  Search,
  Star,
  X,
} from "lucide-react";
import { getSteamHeaderUrl } from "../../lib/steamCatalog";
import { getSteamAppDetails, openExternalUrl } from "../../lib/tauriApi";
import type { CatalogGameItem, SteamAppDetails } from "../../types/app";

interface VvipGameDetailModalProps {
  game: CatalogGameItem | null;
  isInstalled: boolean;
  isQueued: boolean;
  isWishlisted: boolean;
  isInstalling: boolean;
  onClose: () => void;
  onInstallNow: (game: CatalogGameItem) => void;
  onToggleQueue: (game: CatalogGameItem) => void;
  onToggleWishlist: (game: CatalogGameItem) => void;
}

type MediaSlide =
  | {
      kind: "movie";
      id: number;
      name: string;
      thumbnail: string;
      videoUrl: string | null;
      hlsUrl: string | null;
    }
  | {
      kind: "screenshot";
      id: number;
      thumbnail: string;
      full: string;
    };

export const VvipGameDetailModal: React.FC<VvipGameDetailModalProps> = ({
  game,
  isInstalled,
  isQueued,
  isWishlisted,
  isInstalling,
  onClose,
  onInstallNow,
  onToggleQueue,
  onToggleWishlist,
}) => {
  const [details, setDetails] = useState<SteamAppDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeMediaIdx, setActiveMediaIdx] = useState(0);
  const [videoFailed, setVideoFailed] = useState(false);
  const [dlcExpanded, setDlcExpanded] = useState(false);
  const [dlcFilter, setDlcFilter] = useState("");

  const fetchDetails = async (appId: number) => {
    setLoading(true);
    setError(null);
    setActiveMediaIdx(0);
    setVideoFailed(false);
    setDlcExpanded(false);
    setDlcFilter("");
    try {
      const data = await getSteamAppDetails(appId);
      setDetails(data);
    } catch (err) {
      setDetails(null);
      setError(
        err instanceof Error
          ? err.message
          : "Gagal memuat detail game dari Steam Store."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!game) {
      setDetails(null);
      setError(null);
      return;
    }
    void fetchDetails(game.app_id);
  }, [game?.app_id]);

  useEffect(() => {
    if (!game) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [game, onClose]);

  const mediaSlides: MediaSlide[] = useMemo(() => {
    if (!details) return [];
    const slides: MediaSlide[] = [];
    for (const m of details.movies) {
      slides.push({
        kind: "movie",
        id: m.id,
        name: m.name,
        thumbnail: m.thumbnail,
        videoUrl: m.mp4_max || m.mp4_480 || m.webm_max || m.webm_480 || null,
        hlsUrl: m.hls_h264,
      });
    }
    for (const s of details.screenshots) {
      slides.push({
        kind: "screenshot",
        id: s.id,
        thumbnail: s.thumbnail,
        full: s.full,
      });
    }
    return slides;
  }, [details]);

  const activeSlide = mediaSlides[activeMediaIdx] ?? null;

  const filteredDlcs = useMemo(() => {
    if (!details) return [];
    const q = dlcFilter.trim().toLowerCase();
    if (!q) return details.dlcs;
    return details.dlcs.filter(
      (d) =>
        d.name.toLowerCase().includes(q) || String(d.app_id).includes(q)
    );
  }, [details, dlcFilter]);

  if (!game) return null;

  const storeUrl = `https://store.steampowered.com/app/${game.app_id}/`;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-4 backdrop-blur-md"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 16 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 10 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="liquid-modal relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-[26px] ring-1 ring-inset ring-[#FFD680]/35"
        >
          {/* Floating Close Button */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail game"
            className="absolute top-3.5 right-3.5 z-30 flex h-9 w-9 items-center justify-center rounded-full bg-black/70 text-white/85 ring-1 ring-inset ring-white/25 backdrop-blur-md hover:bg-black hover:text-white"
          >
            <X className="h-4.5 w-4.5" />
          </button>

          <div className="liquid-scroll flex-1 overflow-y-auto">
            {/* Media Cinema Stage (16:9) */}
            <div className="relative aspect-video w-full overflow-hidden bg-black">
              {loading ? (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-neutral-950 text-white/60">
                  <Loader2 className="h-7 w-7 animate-spin text-[#FFD680]" />
                  <span className="text-[12.5px]">
                    Memuat trailer, screenshot & info DLC dari Steam…
                  </span>
                </div>
              ) : activeSlide ? (
                activeSlide.kind === "movie" ? (
                  activeSlide.videoUrl && !videoFailed ? (
                    <video
                      key={activeSlide.videoUrl}
                      controls
                      playsInline
                      preload="metadata"
                      poster={activeSlide.thumbnail}
                      onError={() => setVideoFailed(true)}
                      className="h-full w-full bg-black object-contain"
                    >
                      <source src={activeSlide.videoUrl} />
                    </video>
                  ) : (
                    <div className="relative h-full w-full">
                      <img
                        src={activeSlide.thumbnail}
                        alt={activeSlide.name}
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/55 p-4 text-center">
                        <div className="text-[13.5px] font-semibold text-white">
                          {activeSlide.name}
                        </div>
                        <button
                          type="button"
                          onClick={() => void openExternalUrl(storeUrl)}
                          className="liquid-btn-primary gel-interactive inline-flex items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-bold"
                        >
                          <Play className="h-4 w-4 fill-current" />
                          <span>Tonton Trailer di Steam</span>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                ) : (
                  <img
                    key={activeSlide.full}
                    src={activeSlide.full}
                    alt={`${game.name} screenshot`}
                    className="h-full w-full bg-black object-contain"
                  />
                )
              ) : (
                <img
                  src={details?.header_image || getSteamHeaderUrl(game.app_id)}
                  alt={game.name}
                  className="h-full w-full object-cover"
                />
              )}

              {/* Slide prev/next controls when multiple slides exist */}
              {mediaSlides.length > 1 && (
                <>
                  <button
                    type="button"
                    aria-label="Media sebelumnya"
                    onClick={() => {
                      setVideoFailed(false);
                      setActiveMediaIdx(
                        (i) => (i - 1 + mediaSlides.length) % mediaSlides.length
                      );
                    }}
                    className="absolute top-1/2 left-3 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/65 text-white ring-1 ring-white/25 backdrop-blur-md hover:bg-black"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Media berikutnya"
                    onClick={() => {
                      setVideoFailed(false);
                      setActiveMediaIdx((i) => (i + 1) % mediaSlides.length);
                    }}
                    className="absolute top-1/2 right-3 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/65 text-white ring-1 ring-white/25 backdrop-blur-md hover:bg-black"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>

            {/* Horizontal Thumbnail Strip */}
            {mediaSlides.length > 1 && (
              <div className="no-scrollbar flex gap-2 overflow-x-auto bg-black/60 px-4 py-2.5 border-b border-white/10">
                {mediaSlides.map((slide, idx) => {
                  const selected = idx === activeMediaIdx;
                  return (
                    <button
                      key={`${slide.kind}-${slide.id}`}
                      type="button"
                      onClick={() => {
                        setVideoFailed(false);
                        setActiveMediaIdx(idx);
                      }}
                      className={`relative h-14 w-24 shrink-0 overflow-hidden rounded-[8px] transition-all ${
                        selected
                          ? "ring-2 ring-[#FFD680] scale-[1.03]"
                          : "opacity-65 ring-1 ring-white/15 hover:opacity-100"
                      }`}
                    >
                      <img
                        src={slide.thumbnail}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                      {slide.kind === "movie" ? (
                        <span className="absolute inset-0 flex items-center justify-center bg-black/35">
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#FFD680]/90 text-[#1A1205]">
                            <Play className="h-3 w-3 fill-current" />
                          </span>
                        </span>
                      ) : (
                        <span className="absolute right-1 bottom-1 rounded bg-black/65 p-0.5 text-white/80">
                          <ImageIcon className="h-2.5 w-2.5" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Metadata Body */}
            <div className="space-y-5 p-6">
              {error && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-rose-500/15 px-4 py-3 text-[12.5px] text-rose-100 ring-1 ring-inset ring-rose-300/30">
                  <span>{error}</span>
                  <button
                    type="button"
                    onClick={() => void fetchDetails(game.app_id)}
                    className="rounded-full bg-rose-400/25 px-3 py-1 text-[11.5px] font-semibold hover:bg-rose-400/40"
                  >
                    Coba Lagi
                  </button>
                </div>
              )}

              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-white/10 px-2.5 py-0.5 font-mono text-[11px] text-white/80 tabular-nums">
                      AppID {game.app_id}
                    </span>
                    {details?.release_date && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.07] px-2.5 py-0.5 text-[11px] text-white/75">
                        <Calendar className="h-3 w-3 text-[#FFD680]" />
                        {details.release_date}
                      </span>
                    )}
                    {details?.metacritic_score !== null &&
                      details?.metacritic_score !== undefined && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-bold text-emerald-200 ring-1 ring-inset ring-emerald-300/35 tabular-nums">
                          <Star className="h-3 w-3 fill-current" />
                          Metacritic {details.metacritic_score}
                        </span>
                      )}
                  </div>

                  <h2 className="mt-2 text-[24px] font-bold tracking-[-0.02em] text-white">
                    {details?.name || game.name}
                  </h2>

                  {details && (details.developers.length > 0 || details.publishers.length > 0) && (
                    <p className="mt-1 text-[12px] text-white/58">
                      {details.developers.length > 0 && (
                        <span>Dev: {details.developers.join(", ")}</span>
                      )}
                      {details.developers.length > 0 && details.publishers.length > 0 && " • "}
                      {details.publishers.length > 0 && (
                        <span>Pub: {details.publishers.join(", ")}</span>
                      )}
                    </p>
                  )}

                  {details && details.genres.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {details.genres.map((g) => (
                        <span
                          key={g}
                          className="rounded-full bg-[#FFD680]/12 px-2.5 py-0.5 text-[11px] font-medium text-[#FFE5A3] ring-1 ring-inset ring-[#FFD680]/28"
                        >
                          {g}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Action buttons */}
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={isInstalling}
                    onClick={() => onInstallNow(game)}
                    className="liquid-btn-primary gel-interactive inline-flex items-center gap-2 rounded-[14px] px-4 py-2.5 text-[13px] font-bold disabled:opacity-55"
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
                    className={`gel-interactive inline-flex items-center gap-1.5 rounded-[14px] px-3.5 py-2.5 text-[12.5px] font-semibold ring-1 ring-inset ${
                      isQueued
                        ? "bg-[#FFD680]/24 text-[#FFF4D6] ring-[#FFD680]/55"
                        : "bg-white/10 text-white ring-white/20 hover:bg-white/18"
                    }`}
                  >
                    {isQueued ? (
                      <Check className="h-3.5 w-3.5 text-[#FFD680]" />
                    ) : (
                      <ListPlus className="h-3.5 w-3.5" />
                    )}
                    <span>{isQueued ? "Di Antrean" : "+ Antrean"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleWishlist(game)}
                    className={`gel-interactive inline-flex items-center gap-1.5 rounded-[14px] px-3.5 py-2.5 text-[12.5px] font-semibold ring-1 ring-inset ${
                      isWishlisted
                        ? "bg-rose-500/24 text-rose-100 ring-rose-300/50"
                        : "bg-white/10 text-white ring-white/20 hover:bg-white/18"
                    }`}
                  >
                    <Heart
                      className={`h-3.5 w-3.5 ${
                        isWishlisted ? "fill-rose-400 text-rose-400" : ""
                      }`}
                    />
                    <span>{isWishlisted ? "Tersimpan" : "Daftar Saya"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void openExternalUrl(storeUrl)}
                    title="Buka halaman di Steam Store"
                    className="gel-interactive flex h-10 w-10 items-center justify-center rounded-[14px] bg-white/10 text-white/80 ring-1 ring-inset ring-white/20 hover:bg-white/18 hover:text-white"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Description */}
              {details?.short_description && (
                <p className="text-[13.5px] leading-relaxed text-white/78">
                  {details.short_description}
                </p>
              )}

              {/* DLC Badge & Expandable List */}
              {details && (
                <div className="rounded-[18px] bg-white/[0.045] p-4 ring-1 ring-inset ring-white/12">
                  <button
                    type="button"
                    disabled={details.dlc_count === 0}
                    onClick={() => setDlcExpanded((v) => !v)}
                    className="flex w-full items-center justify-between gap-3 text-left disabled:cursor-default"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-amber-400/18 text-[#FFD680] ring-1 ring-inset ring-[#FFD680]/30">
                        <Layers className="h-4 w-4" />
                      </span>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[13.5px] font-semibold text-white">
                            Daftar DLC & Ekspansi
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums ring-1 ring-inset ${
                              details.dlc_count > 0
                                ? "bg-[#FFD680]/20 text-[#FFE5A3] ring-[#FFD680]/40"
                                : "bg-white/10 text-white/55 ring-white/15"
                            }`}
                          >
                            {details.dlc_count > 0
                              ? `${details.dlc_count} DLC Tersedia`
                              : "Tidak Ada DLC"}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-white/50">
                          {details.dlc_count > 0
                            ? "Klik untuk melihat atau memfilter semua DLC game ini."
                            : "Game ini belum memiliki DLC terpisah di Steam Store."}
                        </p>
                      </div>
                    </div>

                    {details.dlc_count > 0 &&
                      (dlcExpanded ? (
                        <ChevronUp className="h-4 w-4 text-white/65" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-white/65" />
                      ))}
                  </button>

                  <AnimatePresence>
                    {dlcExpanded && details.dlc_count > 0 && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        className="overflow-hidden"
                      >
                        <div className="mt-3.5 space-y-2.5 border-t border-white/10 pt-3.5">
                          {details.dlc_count > 8 && (
                            <div className="relative">
                              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-white/40" />
                              <input
                                type="text"
                                value={dlcFilter}
                                onChange={(e) => setDlcFilter(e.target.value)}
                                placeholder="Filter nama atau AppID DLC..."
                                className="liquid-input w-full rounded-[10px] py-1.5 pr-3 pl-8 text-[12px] text-white placeholder:text-white/35"
                              />
                            </div>
                          )}

                          <div className="liquid-scroll max-h-[220px] space-y-1.5 overflow-y-auto pr-1">
                            {filteredDlcs.map((dlc) => (
                              <div
                                key={dlc.app_id}
                                className="flex items-center justify-between gap-2 rounded-[10px] bg-black/35 px-3 py-2 text-[12.5px] ring-1 ring-inset ring-white/8"
                              >
                                <span className="truncate font-medium text-white/88">
                                  {dlc.name}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void openExternalUrl(
                                      `https://store.steampowered.com/app/${dlc.app_id}/`
                                    )
                                  }
                                  className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-[#FFE5A3]/85 hover:text-white tabular-nums"
                                >
                                  <span>#{dlc.app_id}</span>
                                  <ExternalLink className="h-2.5 w-2.5" />
                                </button>
                              </div>
                            ))}
                            {filteredDlcs.length === 0 && (
                              <div className="py-3 text-center text-[12px] text-white/50">
                                Tidak ada DLC cocok dengan filter &ldquo;{dlcFilter}&rdquo;.
                              </div>
                            )}
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};
