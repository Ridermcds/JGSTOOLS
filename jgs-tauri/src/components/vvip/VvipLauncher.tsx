import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ArrowLeft,
  Flame,
  LayoutGrid,
  Loader2,
  Search,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import {
  CURATED_FULL_CATALOG,
  CURATED_NEW_MUST_PLAY,
  CURATED_POPULAR_AAA,
  getSteamHeaderUrl,
  getSteamHeroUrl,
  VVIP_GENRE_FILTERS,
  type VvipGenreCategory,
} from "../../lib/steamCatalog";
import {
  getFeaturedGames,
  installGame,
  listInstalledGames,
  restartSteam,
  searchGames,
} from "../../lib/tauriApi";
import { readWishlist, toggleWishlistItem } from "../../lib/vvipWishlist";
import type {
  CatalogGameItem,
  ClientStatusSnapshot,
  DailyLimitModalData,
  DiscordAuthInfo,
  DownloadProgressEvent,
  FeaturedCatalogResponse,
  InstallQueueItem,
  RedeemCodeOutcome,
  SteamStatusInfo,
  UpdateCheckResult,
  VvipMainTab,
  VvipUtilityView,
  WishlistGameItem,
} from "../../types/app";
import { ContextualActionBanner, type ActionStage } from "../ContextualActionBanner";
import { VvipInfoStrip } from "../VvipInfoStrip";
import { DownloadsView } from "../../views/DownloadsView";
import { FixesView } from "../../views/FixesView";
import { PluginView } from "../../views/PluginView";
import { SettingsView } from "../../views/SettingsView";
import { VvipCarouselRow } from "./VvipCarouselRow";
import { VvipGameDetailModal } from "./VvipGameDetailModal";
import { VvipHeroSpotlight } from "./VvipHeroSpotlight";
import { VvipLibraryTab } from "./VvipLibraryTab";
import { VvipPosterCard } from "./VvipPosterCard";
import { VvipQueueDrawer } from "./VvipQueueDrawer";
import { VvipTopBar } from "./VvipTopBar";
import { VvipWishlistTab } from "./VvipWishlistTab";

interface VvipLauncherProps {
  snapshot: ClientStatusSnapshot;
  auth: DiscordAuthInfo;
  steam: SteamStatusInfo;
  downloads: DownloadProgressEvent[];
  liveVipRemainingSecs: number;
  liveResetInSecs: number;
  isSyncing: boolean;
  optionalUpdate: UpdateCheckResult | null;
  currentBannerStage: ActionStage;
  installedRefreshSeq: number;
  reducedTransparency: boolean;
  closeToTray: boolean;
  splashMuted: boolean;
  adminPanelSlot?: React.ReactNode;
  onRefreshStatus: () => void;
  onOpenUpdateModal: () => void;
  onOpenRemoteAssist: () => void;
  onStartTour: () => void;
  onSelectGame: (game: CatalogGameItem | null) => void;
  onRedeemSuccess: (outcome: RedeemCodeOutcome) => void;
  onGameInstalled: (appId: number, gameName: string) => void;
  onDailyLimitReached: (data: DailyLimitModalData) => void;
  onSteamRestarted: () => void;
  onDownloadsCleared: (remaining: DownloadProgressEvent[]) => void;
  onRetryDownloadGame: (appId: number, gameName: string) => void;
  onToggleReducedTransparency: (next: boolean) => void;
  onCloseToTrayChanged: (next: boolean) => void;
  onSteamUpdated: (next: SteamStatusInfo) => void;
  onUpdateChecked: (res: UpdateCheckResult) => void;
  onReplayTour: () => void;
  onToggleSplashMuted: () => void;
  onReplaySplash: () => void;
  onDetailModalOpenChange: (open: boolean) => void;
  onToast: (
    kind: "info" | "success" | "warning" | "error",
    title: string,
    desc?: string
  ) => void;
}

const UTILITY_TITLES: Record<Exclude<VvipUtilityView, null>, string> = {
  fixes: "Perbaikan & Bantuan",
  plugin: "Plugin Steam VVIP",
  downloads: "Unduhan Aktif",
  settings: "Pengaturan Aplikasi",
  admin: "Panel Admin",
};

export const VvipLauncher: React.FC<VvipLauncherProps> = ({
  snapshot,
  auth,
  steam,
  downloads,
  liveVipRemainingSecs,
  liveResetInSecs,
  isSyncing,
  optionalUpdate,
  currentBannerStage,
  installedRefreshSeq,
  reducedTransparency,
  closeToTray,
  splashMuted,
  adminPanelSlot,
  onRefreshStatus,
  onOpenUpdateModal,
  onOpenRemoteAssist,
  onStartTour,
  onSelectGame,
  onRedeemSuccess,
  onGameInstalled,
  onDailyLimitReached,
  onSteamRestarted,
  onDownloadsCleared,
  onRetryDownloadGame,
  onToggleReducedTransparency,
  onCloseToTrayChanged,
  onSteamUpdated,
  onUpdateChecked,
  onReplayTour,
  onToggleSplashMuted,
  onReplaySplash,
  onDetailModalOpenChange,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<VvipMainTab>("explore");
  const [utilityView, setUtilityView] = useState<VvipUtilityView>(null);

  const [spotlightGame, setSpotlightGame] = useState<CatalogGameItem>(
    CURATED_POPULAR_AAA[0]
  );
  const [ambientStage, setAmbientStage] = useState<0 | 1>(0);
  const [detailModalGame, setDetailModalGame] = useState<CatalogGameItem | null>(
    null
  );

  const [featured, setFeatured] = useState<FeaturedCatalogResponse | null>(null);
  const [featuredLoading, setFeaturedLoading] = useState(true);
  const [installedIds, setInstalledIds] = useState<Set<number>>(() => new Set());
  const [wishlist, setWishlist] = useState<WishlistGameItem[]>(readWishlist);
  const [genreFilter, setGenreFilter] = useState<VvipGenreCategory>("all");

  // Search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<CatalogGameItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const searchDebounceRef = useRef<number | null>(null);

  // Install state & queue
  const [installingId, setInstallingId] = useState<number | null>(null);
  const [queue, setQueue] = useState<InstallQueueItem[]>([]);
  const [queueRunning, setQueueRunning] = useState(false);
  const [showRestartPrompt, setShowRestartPrompt] = useState(false);
  const [completedBatchCount, setCompletedBatchCount] = useState(0);
  const [busyRestartSteam, setBusyRestartSteam] = useState(false);
  const queueStopRef = useRef(false);

  // Notify parent when detail modal opens/closes so Spotlight Tour pauses cleanly
  useEffect(() => {
    onDetailModalOpenChange(detailModalGame !== null);
  }, [detailModalGame, onDetailModalOpenChange]);

  // Reset ambient fallback stage when spotlight game changes
  useEffect(() => {
    setAmbientStage(0);
  }, [spotlightGame.app_id]);

  // Load live featured Steam catalog
  useEffect(() => {
    let active = true;
    setFeaturedLoading(true);
    void getFeaturedGames()
      .then((res) => {
        if (active) setFeatured(res);
      })
      .catch(() => {
        // Curated AAA rows remain available immediately
      })
      .finally(() => {
        if (active) setFeaturedLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Keep installed AppIDs synced across all carousels/grids
  useEffect(() => {
    let active = true;
    void listInstalledGames()
      .then((items) => {
        if (active) {
          setInstalledIds(new Set(items.map((g) => g.app_id)));
        }
      })
      .catch(() => {
        // Ignore outside Tauri runtime
      });
    return () => {
      active = false;
    };
  }, [installedRefreshSeq]);

  // Debounced instant search
  const runSearch = useCallback(async (term: string) => {
    const cleaned = term.trim();
    if (!cleaned) {
      setSearchResults([]);
      setSearchError(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    setSearchError(null);
    try {
      const items = await searchGames(cleaned);
      setSearchResults(items);
    } catch (err) {
      setSearchResults([]);
      setSearchError(
        err instanceof Error
          ? err.message
          : "Koneksi ke server katalog Steam sedang lambat. Coba lagi sebentar."
      );
    } finally {
      setSearching(false);
    }
  }, []);

  const handleSearchChange = useCallback(
    (val: string) => {
      setSearchQuery(val);
      if (searchDebounceRef.current !== null) {
        window.clearTimeout(searchDebounceRef.current);
      }
      if (!val.trim()) {
        setSearchResults([]);
        setSearchError(null);
        setSearching(false);
        return;
      }
      setSearching(true);
      searchDebounceRef.current = window.setTimeout(() => {
        void runSearch(val);
      }, 300);
    },
    [runSearch]
  );

  // Derived sets & rows
  const wishlistIds = useMemo(
    () => new Set(wishlist.map((w) => w.app_id)),
    [wishlist]
  );
  const queuedIds = useMemo(
    () => new Set(queue.map((q) => q.app_id)),
    [queue]
  );
  const hasActiveDownload = useMemo(
    () =>
      queueRunning ||
      downloads.some(
        (d) => d.status === "downloading" || d.status === "installing"
      ),
    [downloads, queueRunning]
  );

  const newAndMustPlayRow = useMemo(() => {
    const seen = new Set<number>();
    const combined: CatalogGameItem[] = [];
    for (const item of [
      ...(featured?.new_releases ?? []),
      ...CURATED_NEW_MUST_PLAY,
    ]) {
      if (!seen.has(item.app_id)) {
        seen.add(item.app_id);
        combined.push(item);
      }
    }
    return combined;
  }, [featured]);

  const topSellersRow = useMemo(
    () => featured?.top_sellers ?? [],
    [featured]
  );

  const fullCatalogFiltered = useMemo(() => {
    if (genreFilter === "all") {
      const seen = new Set<number>();
      const out: CatalogGameItem[] = [];
      for (const item of [
        ...CURATED_FULL_CATALOG,
        ...(featured?.top_sellers ?? []),
        ...(featured?.new_releases ?? []),
      ]) {
        if (!seen.has(item.app_id)) {
          seen.add(item.app_id);
          out.push(item);
        }
      }
      return out;
    }
    return CURATED_FULL_CATALOG.filter((g) => g.category === genreFilter);
  }, [featured, genreFilter]);

  const activeDownloadForSpotlight = useMemo(
    () =>
      downloads.find(
        (d) =>
          d.app_id === spotlightGame.app_id &&
          (d.status === "downloading" || d.status === "installing")
      ) ?? null,
    [downloads, spotlightGame.app_id]
  );

  // Actions
  const handleSelectSpotlight = useCallback(
    (game: CatalogGameItem) => {
      setSpotlightGame(game);
      onSelectGame(game);
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    },
    [onSelectGame]
  );

  const handleSurpriseMe = useCallback(() => {
    const pool = [...CURATED_POPULAR_AAA, ...CURATED_NEW_MUST_PLAY];
    const candidates = pool.filter((g) => g.app_id !== spotlightGame.app_id);
    const pick =
      candidates[Math.floor(Math.random() * candidates.length)] ||
      CURATED_POPULAR_AAA[0];
    setUtilityView(null);
    setActiveTab("explore");
    setSearchQuery("");
    setSpotlightGame(pick);
    onSelectGame(pick);
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    onToast("info", "Acak Game", `Menyoroti ${pick.name} di Spotlight.`);
  }, [onSelectGame, onToast, spotlightGame.app_id]);

  const handleToggleWishlist = useCallback(
    (game: CatalogGameItem) => {
      setWishlist((prev) => {
        const { next, added } = toggleWishlistItem(prev, game);
        onToast(
          added ? "success" : "info",
          added ? "Disimpan ke Daftar Saya" : "Dihapus dari Daftar Saya",
          game.name
        );
        return next;
      });
    },
    [onToast]
  );

  const handleToggleQueue = useCallback(
    (game: CatalogGameItem) => {
      setQueue((prev) => {
        const exists = prev.some((q) => q.app_id === game.app_id);
        if (exists) {
          const item = prev.find((q) => q.app_id === game.app_id);
          if (item?.status === "installing") {
            onToast("warning", "Sedang Dipasang", `${game.name} sedang diproses.`);
            return prev;
          }
          onToast("info", "Dihapus dari Antrean", game.name);
          return prev.filter((q) => q.app_id !== game.app_id);
        }
        onToast("success", "Ditambahkan ke Antrean", game.name);
        return [
          ...prev,
          {
            app_id: game.app_id,
            name: game.name,
            image: game.image || getSteamHeaderUrl(game.app_id),
            status: "pending",
          },
        ];
      });
    },
    [onToast]
  );

  const handleInstallSingle = useCallback(
    async (game: CatalogGameItem) => {
      setInstallingId(game.app_id);
      try {
        const res = await installGame(game.app_id, game.name, null);
        switch (res.outcome) {
          case "installed":
            onToast("success", "Game Berhasil Dipasang!", res.message);
            onGameInstalled(res.app_id, res.game_name);
            break;
          case "daily_limit_reached":
            onDailyLimitReached({
              limit: res.limit,
              used: res.used,
              reset_in_seconds: res.reset_in_seconds,
            });
            break;
          case "locked":
            onToast("warning", "Game Masih Terkunci", res.message);
            break;
          case "auth_required":
            onToast("warning", "Login Discord Diperlukan", res.message);
            break;
          case "banned":
            onToast("error", "Perangkat Terkunci", res.reason);
            break;
          case "cancelled":
            onToast("info", "Unduhan Dibatalkan", res.message);
            break;
        }
      } catch (err) {
        onToast(
          "error",
          "Pemasangan Game Gagal",
          err instanceof Error ? err.message : String(err)
        );
      } finally {
        setInstallingId(null);
      }
    },
    [onDailyLimitReached, onGameInstalled, onToast]
  );

  const handleRestartSteam = useCallback(async () => {
    setBusyRestartSteam(true);
    try {
      const res = await restartSteam();
      onToast(
        res.launched ? "success" : "info",
        "Mulai Ulang Steam",
        res.message
      );
      setShowRestartPrompt(false);
      onSteamRestarted();
    } catch (err) {
      onToast(
        "error",
        "Gagal Memulai Ulang Steam",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusyRestartSteam(false);
    }
  }, [onSteamRestarted, onToast]);

  // Sequential queue installer using existing installGame backend flow
  const handleStartQueue = useCallback(async () => {
    if (queueRunning) return;
    const targets = queue.filter(
      (q) =>
        q.status === "pending" ||
        q.status === "failed" ||
        q.status === "cancelled"
    );
    if (targets.length === 0) return;

    queueStopRef.current = false;
    setQueueRunning(true);
    setShowRestartPrompt(false);
    let installedCount = 0;

    for (const target of targets) {
      if (queueStopRef.current) {
        setQueue((prev) =>
          prev.map((q) =>
            q.app_id === target.app_id ? { ...q, status: "cancelled" } : q
          )
        );
        continue;
      }

      setQueue((prev) =>
        prev.map((q) =>
          q.app_id === target.app_id
            ? { ...q, status: "installing", error: null }
            : q
        )
      );
      setInstallingId(target.app_id);

      try {
        const res = await installGame(target.app_id, target.name, null);
        if (res.outcome === "installed") {
          installedCount += 1;
          setQueue((prev) =>
            prev.map((q) =>
              q.app_id === target.app_id ? { ...q, status: "completed" } : q
            )
          );
          onGameInstalled(res.app_id, res.game_name);
        } else if (res.outcome === "daily_limit_reached") {
          setQueue((prev) =>
            prev.map((q) =>
              q.app_id === target.app_id
                ? { ...q, status: "failed", error: res.message }
                : q
            )
          );
          onDailyLimitReached({
            limit: res.limit,
            used: res.used,
            reset_in_seconds: res.reset_in_seconds,
          });
          queueStopRef.current = true;
          break;
        } else if (res.outcome === "auth_required") {
          setQueue((prev) =>
            prev.map((q) =>
              q.app_id === target.app_id
                ? { ...q, status: "failed", error: res.message }
                : q
            )
          );
          onToast("warning", "Login Discord Diperlukan", res.message);
          queueStopRef.current = true;
          break;
        } else if (res.outcome === "banned") {
          setQueue((prev) =>
            prev.map((q) =>
              q.app_id === target.app_id
                ? { ...q, status: "failed", error: res.reason }
                : q
            )
          );
          onToast("error", "Perangkat Terkunci", res.reason);
          queueStopRef.current = true;
          break;
        } else if (res.outcome === "cancelled") {
          setQueue((prev) =>
            prev.map((q) =>
              q.app_id === target.app_id ? { ...q, status: "cancelled" } : q
            )
          );
        } else {
          setQueue((prev) =>
            prev.map((q) =>
              q.app_id === target.app_id
                ? { ...q, status: "failed", error: res.message }
                : q
            )
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setQueue((prev) =>
          prev.map((q) =>
            q.app_id === target.app_id
              ? { ...q, status: "failed", error: msg }
              : q
          )
        );
      } finally {
        setInstallingId(null);
      }
    }

    setQueueRunning(false);
    if (installedCount > 0) {
      setCompletedBatchCount(installedCount);
      setShowRestartPrompt(true);
      onToast(
        "success",
        `${installedCount} Game Selesai Dipasang!`,
        "Klik Restart Steam sekali di panel Antrean agar semua game muncul."
      );
    }
  }, [onDailyLimitReached, onGameInstalled, onToast, queue, queueRunning]);

  const isSearchMode = searchQuery.trim().length > 0 && utilityView === null;
  const ambientSrc =
    ambientStage === 0
      ? getSteamHeroUrl(spotlightGame.app_id)
      : getSteamHeaderUrl(spotlightGame.app_id);

  return (
    <div className="vvip-cinema-shell relative z-10 flex h-full w-full flex-col overflow-hidden">
      {/* Dynamic Ambient Backdrop Glow adapting softly to the active spotlight game */}
      {!reducedTransparency && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
        >
          <AnimatePresence mode="wait">
            <motion.img
              key={`ambient-${spotlightGame.app_id}`}
              src={ambientSrc}
              alt=""
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.22 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.9, ease: "easeOut" }}
              onError={() => setAmbientStage(1)}
              className="h-full w-full scale-110 object-cover blur-[90px] saturate-150"
            />
          </AnimatePresence>
          <div className="absolute inset-0 bg-gradient-to-b from-[#0A0807]/70 via-[#0B0908]/80 to-[#080706]/96" />
        </div>
      )}

      {/* Sticky Top Bar */}
      <VvipTopBar
        snapshot={snapshot}
        auth={auth}
        liveVipRemainingSecs={liveVipRemainingSecs}
        liveResetInSecs={liveResetInSecs}
        isSyncing={isSyncing}
        optionalUpdate={optionalUpdate}
        activeTab={activeTab}
        utilityView={utilityView}
        installedCount={installedIds.size || steam.installed_game_count}
        wishlistCount={wishlist.length}
        hasActiveDownload={hasActiveDownload}
        searchQuery={searchQuery}
        searching={searching}
        busyRestartSteam={busyRestartSteam}
        searchInputRef={searchInputRef}
        onSearchChange={handleSearchChange}
        onSelectTab={setActiveTab}
        onSelectUtility={setUtilityView}
        onSurpriseMe={handleSurpriseMe}
        onRestartSteam={() => void handleRestartSteam()}
        onStartTour={onStartTour}
        onRefreshStatus={onRefreshStatus}
        onOpenUpdateModal={onOpenUpdateModal}
        onRedeemSuccess={onRedeemSuccess}
        onToast={onToast}
      />

      {/* Scrollable Launcher Body */}
      <div
        ref={scrollContainerRef}
        className="liquid-scroll relative z-10 min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-8 sm:px-5"
      >
        <div className="mx-auto max-w-[1600px] space-y-4">
          {/* Keep the 5-Step Stepper & VVIP Info Strip intact */}
          <ContextualActionBanner
            currentStage={currentBannerStage}
            isVip
            onStartTour={onStartTour}
          />
          <VvipInfoStrip onOpenFixes={() => setUtilityView("fixes")} />

          {/* Utility Views (Fixes, Plugin, Downloads, Settings, Admin) */}
          {utilityView !== null ? (
            <div className="space-y-4 pt-1">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setUtilityView(null)}
                  className="gel-interactive inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-[12.5px] font-semibold text-white ring-1 ring-inset ring-white/18 hover:bg-white/18"
                >
                  <ArrowLeft className="h-3.5 w-3.5 text-[#FFD680]" />
                  <span>Kembali ke Jelajahi</span>
                </button>
                <h2 className="text-[18px] font-bold text-[#FFF4D6]">
                  {UTILITY_TITLES[utilityView]}
                </h2>
              </div>

              {utilityView === "fixes" && (
                <FixesView
                  onOpenRemoteAssist={onOpenRemoteAssist}
                  onToast={onToast}
                />
              )}
              {utilityView === "plugin" && (
                <PluginView snapshot={snapshot} onToast={onToast} />
              )}
              {utilityView === "downloads" && (
                <DownloadsView
                  jobs={downloads}
                  onJobsCleared={onDownloadsCleared}
                  onRetryGame={onRetryDownloadGame}
                  onToast={onToast}
                />
              )}
              {utilityView === "settings" && (
                <SettingsView
                  snapshot={snapshot}
                  steam={steam}
                  reducedTransparency={reducedTransparency}
                  onToggleReducedTransparency={onToggleReducedTransparency}
                  closeToTray={closeToTray}
                  onCloseToTrayChanged={onCloseToTrayChanged}
                  onSteamUpdated={onSteamUpdated}
                  onRefreshStatus={onRefreshStatus}
                  onUpdateChecked={onUpdateChecked}
                  onReplayTour={onReplayTour}
                  splashMuted={splashMuted}
                  onToggleSplashMuted={onToggleSplashMuted}
                  onReplaySplash={onReplaySplash}
                  onToast={onToast}
                />
              )}
              {utilityView === "admin" && adminPanelSlot}
            </div>
          ) : isSearchMode ? (
            /* Instant Search Mode: replaces Hero & Carousels with responsive poster grid */
            <section className="space-y-4 pt-1 pb-10">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Search className="h-5 w-5 text-[#FFD680]" />
                  <div>
                    <h2 className="text-[19px] font-bold text-white">
                      Hasil Pencarian untuk &ldquo;{searchQuery.trim()}&rdquo;
                    </h2>
                    <p className="text-[12px] text-white/55">
                      {searching
                        ? "Mencari katalog Steam Store…"
                        : `${searchResults.length} judul ditemukan. Hapus teks pencarian untuk kembali ke tampilan utama.`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleSearchChange("")}
                  className="gel-interactive rounded-full bg-white/10 px-3.5 py-1.5 text-[12px] font-semibold text-white ring-1 ring-inset ring-white/15 hover:bg-white/18"
                >
                  Hapus Pencarian
                </button>
              </div>

              {searching ? (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {Array.from({ length: 12 }).map((_, i) => (
                    <div
                      key={i}
                      className="aspect-[2/3] animate-pulse rounded-[16px] bg-white/[0.06]"
                    />
                  ))}
                </div>
              ) : searchError ? (
                <div className="rounded-[20px] bg-rose-500/14 p-6 ring-1 ring-inset ring-rose-300/30">
                  <div className="flex items-start gap-3">
                    <AlertCircle className="mt-0.5 h-5 w-5 text-rose-300" />
                    <div>
                      <div className="text-[14px] font-semibold text-rose-100">
                        Pencarian Steam Sedang Bermasalah
                      </div>
                      <p className="mt-1 text-[12.5px] text-rose-100/80">
                        {searchError}
                      </p>
                      <button
                        type="button"
                        onClick={() => void runSearch(searchQuery)}
                        className="liquid-btn-primary mt-3 rounded-full px-4 py-1.5 text-[12px] font-bold"
                      >
                        Coba Lagi
                      </button>
                    </div>
                  </div>
                </div>
              ) : searchResults.length === 0 ? (
                <div className="rounded-[22px] bg-white/[0.035] p-12 text-center ring-1 ring-inset ring-white/10">
                  <Search className="mx-auto h-10 w-10 text-white/25" />
                  <h3 className="mt-3 text-[16px] font-semibold text-white">
                    Tidak Ada Game Ditemukan
                  </h3>
                  <p className="mt-1 text-[13px] text-white/55">
                    Coba kata kunci lain, Steam AppID langsung, atau tempel URL
                    halaman Steam Store.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {searchResults.map((game) => (
                    <VvipPosterCard
                      key={game.app_id}
                      game={game}
                      isActive={spotlightGame.app_id === game.app_id}
                      isInstalled={installedIds.has(game.app_id) || game.is_installed}
                      isQueued={queuedIds.has(game.app_id)}
                      isWishlisted={wishlistIds.has(game.app_id)}
                      onSelect={(g) => setDetailModalGame(g)}
                      onToggleQueue={handleToggleQueue}
                      onToggleWishlist={handleToggleWishlist}
                      onOpenDetails={(g) => setDetailModalGame(g)}
                    />
                  ))}
                </div>
              )}
            </section>
          ) : activeTab === "my-games" ? (
            <VvipLibraryTab
              refreshSignal={installedRefreshSeq}
              busyRestartSteam={busyRestartSteam}
              onRestartSteam={() => void handleRestartSteam()}
              onInstalledListSynced={setInstalledIds}
              onOpenDetails={(g) => setDetailModalGame(g)}
              onToast={onToast}
            />
          ) : activeTab === "wishlist" ? (
            <VvipWishlistTab
              items={wishlist}
              installedIds={installedIds}
              queuedIds={queuedIds}
              onSelectExplore={() => setActiveTab("explore")}
              onOpenDetails={(g) => setDetailModalGame(g)}
              onInstallNow={(g) => void handleInstallSingle(g)}
              onToggleQueue={handleToggleQueue}
              onRemoveWishlist={handleToggleWishlist}
            />
          ) : (
            /* Netflix / Steam Big Picture Explore View */
            <div className="space-y-6 pb-10">
              <VvipHeroSpotlight
                game={spotlightGame}
                isInstalled={installedIds.has(spotlightGame.app_id)}
                isQueued={queuedIds.has(spotlightGame.app_id)}
                isWishlisted={wishlistIds.has(spotlightGame.app_id)}
                isInstalling={installingId === spotlightGame.app_id}
                activeDownload={activeDownloadForSpotlight}
                onInstallNow={(g) => void handleInstallSingle(g)}
                onToggleQueue={handleToggleQueue}
                onToggleWishlist={handleToggleWishlist}
                onOpenDetails={(g) => setDetailModalGame(g)}
              />

              {/* Row 1: Pilihan Populer (curated AAA titles) */}
              <VvipCarouselRow
                title="Pilihan Populer"
                subtitle="Koleksi game AAA legendaris pilihan member JGS VVIP"
                icon={<Flame className="h-5 w-5 text-[#FFD680]" />}
                games={CURATED_POPULAR_AAA}
                activeAppId={spotlightGame.app_id}
                installedIds={installedIds}
                queuedIds={queuedIds}
                wishlistIds={wishlistIds}
                onSelect={handleSelectSpotlight}
                onToggleQueue={handleToggleQueue}
                onToggleWishlist={handleToggleWishlist}
                onOpenDetails={(g) => setDetailModalGame(g)}
              />

              {/* Row 2: Baru & Wajib Main */}
              <VvipCarouselRow
                title="Baru & Wajib Main"
                subtitle="Rilis terbaru Steam & judul favorit wajib dicoba"
                icon={<Sparkles className="h-5 w-5 text-amber-300" />}
                games={newAndMustPlayRow}
                loading={featuredLoading && newAndMustPlayRow.length === 0}
                activeAppId={spotlightGame.app_id}
                installedIds={installedIds}
                queuedIds={queuedIds}
                wishlistIds={wishlistIds}
                onSelect={handleSelectSpotlight}
                onToggleQueue={handleToggleQueue}
                onToggleWishlist={handleToggleWishlist}
                onOpenDetails={(g) => setDetailModalGame(g)}
              />

              {/* Row 3: Terlaris di Steam (live) */}
              {(featuredLoading || topSellersRow.length > 0) && (
                <VvipCarouselRow
                  title="Terlaris di Steam"
                  subtitle="Daftar penjualan tertinggi Steam Store secara langsung"
                  icon={<TrendingUp className="h-5 w-5 text-emerald-300" />}
                  games={topSellersRow}
                  loading={featuredLoading && topSellersRow.length === 0}
                  activeAppId={spotlightGame.app_id}
                  installedIds={installedIds}
                  queuedIds={queuedIds}
                  wishlistIds={wishlistIds}
                  onSelect={handleSelectSpotlight}
                  onToggleQueue={handleToggleQueue}
                  onToggleWishlist={handleToggleWishlist}
                  onOpenDetails={(g) => setDetailModalGame(g)}
                />
              )}

              {/* Section 4: Full Catalog Browsing with Genre Filters */}
              <section className="space-y-4 pt-2">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <div className="flex items-center gap-2.5">
                    <LayoutGrid className="h-5 w-5 text-[#FFD680]" />
                    <div>
                      <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-[#FFF8E7]">
                        Katalog Lengkap VVIP
                      </h2>
                      <p className="text-[11.5px] text-white/52">
                        Jelajahi berdasarkan genre, atau gunakan pencarian atas
                        untuk seluruh database Steam Store.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => searchInputRef.current?.focus()}
                    className="gel-interactive inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-[12px] font-semibold text-white ring-1 ring-inset ring-white/15 hover:bg-white/18"
                  >
                    <Search className="h-3.5 w-3.5 text-[#FFD680]" />
                    <span>Cari Semua Game Steam</span>
                  </button>
                </div>

                {/* Genre Filter Pills */}
                <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
                  {VVIP_GENRE_FILTERS.map((cat) => {
                    const active = genreFilter === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setGenreFilter(cat.id)}
                        className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition-all ring-1 ring-inset ${
                          active
                            ? "bg-[#FFD680]/25 text-[#FFF4D6] ring-[#FFD680]/55"
                            : "bg-white/[0.06] text-white/65 ring-white/12 hover:bg-white/12 hover:text-white"
                        }`}
                      >
                        {cat.label}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {fullCatalogFiltered.map((game) => (
                    <VvipPosterCard
                      key={game.app_id}
                      game={game}
                      isActive={spotlightGame.app_id === game.app_id}
                      isInstalled={installedIds.has(game.app_id) || game.is_installed}
                      isQueued={queuedIds.has(game.app_id)}
                      isWishlisted={wishlistIds.has(game.app_id)}
                      onSelect={handleSelectSpotlight}
                      onToggleQueue={handleToggleQueue}
                      onToggleWishlist={handleToggleWishlist}
                      onOpenDetails={(g) => setDetailModalGame(g)}
                    />
                  ))}
                </div>

                {featuredLoading && (
                  <div className="flex items-center justify-center gap-2 py-2 text-[12px] text-white/50">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FFD680]" />
                    <span>Memperbarui katalog langsung Steam…</span>
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </div>

      {/* Floating Mini Install Queue Drawer */}
      <VvipQueueDrawer
        queue={queue}
        downloads={downloads}
        isRunning={queueRunning}
        showRestartPrompt={showRestartPrompt}
        completedBatchCount={completedBatchCount}
        busyRestartSteam={busyRestartSteam}
        onStartQueue={() => void handleStartQueue()}
        onStopQueue={() => {
          queueStopRef.current = true;
          onToast(
            "info",
            "Menghentikan Antrean",
            "Game yang sedang dipasang akan diselesaikan terlebih dahulu."
          );
        }}
        onRemoveItem={(appId) =>
          setQueue((prev) => prev.filter((q) => q.app_id !== appId))
        }
        onClearQueue={() => {
          setQueue([]);
          setShowRestartPrompt(false);
        }}
        onRestartSteam={() => void handleRestartSteam()}
        onDismissRestartPrompt={() => setShowRestartPrompt(false)}
      />

      {/* Game Detail & Trailer Modal */}
      <VvipGameDetailModal
        game={detailModalGame}
        isInstalled={
          detailModalGame !== null && installedIds.has(detailModalGame.app_id)
        }
        isQueued={
          detailModalGame !== null && queuedIds.has(detailModalGame.app_id)
        }
        isWishlisted={
          detailModalGame !== null && wishlistIds.has(detailModalGame.app_id)
        }
        isInstalling={
          detailModalGame !== null && installingId === detailModalGame.app_id
        }
        onClose={() => setDetailModalGame(null)}
        onInstallNow={(g) => void handleInstallSingle(g)}
        onToggleQueue={handleToggleQueue}
        onToggleWishlist={handleToggleWishlist}
      />
    </div>
  );
};
