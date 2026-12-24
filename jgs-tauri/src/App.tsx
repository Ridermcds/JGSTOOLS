import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AmbientBackdrop } from "./components/AmbientBackdrop";
import {
  ContextualActionBanner,
  type ActionStage,
} from "./components/ContextualActionBanner";
import { LiquidGlassFilters } from "./components/LiquidGlassFilters";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { VvipInfoStrip } from "./components/VvipInfoStrip";
import { VvipLauncher } from "./components/vvip/VvipLauncher";
import { AnnouncementModal } from "./components/overlays/AnnouncementModal";
import { BanLockOverlay } from "./components/overlays/BanLockOverlay";
import {
  FiveStarBonusModal,
  VvipDailyLimitModal,
  VvipWelcomeModal,
} from "./components/overlays/Phase2Modals";
import { RemoteAssistModal } from "./components/overlays/RemoteAssistModal";
import { SpotlightTourOverlay } from "./components/overlays/SpotlightTourOverlay";
import { ToastStack } from "./components/overlays/ToastStack";
import { SplashScreen } from "./components/SplashScreen";
import { UpdateModal } from "./components/overlays/UpdateModal";
import { readSplashMuted, writeSplashMuted } from "./lib/splashAudio";
import {
  checkHwidStatus,
  completeOnboarding,
  getBootstrapState,
  getSteamStatus,
  installGame,
  isTauriRuntime,
  subscribeAppEvents,
} from "./lib/tauriApi";
import type {
  CatalogGameItem,
  ClientStatusSnapshot,
  DailyLimitModalData,
  DiscordAuthInfo,
  DownloadProgressEvent,
  GlobalAnnouncement,
  NavTabId,
  RedeemCodeOutcome,
  SteamStatusInfo,
  ToastNotice,
  TourStepIndex,
  UpdateCheckResult,
} from "./types/app";
import { DownloadsView } from "./views/DownloadsView";
import { FixesView } from "./views/FixesView";
import { HomeView } from "./views/HomeView";
import { MyGamesView } from "./views/MyGamesView";
import { PluginView } from "./views/PluginView";
import { AddGameView } from "./views/ScaffoldViews";
import { SettingsView } from "./views/SettingsView";

/**
 * Compile-time Admin bundle flag. Vite statically replaces `import.meta.env.VITE_ADMIN_BUILD`,
 * so in Client builds (`VITE_ADMIN_BUILD=0`) the lazy import below is dead code and the
 * Admin Panel chunk is never emitted into `dist/`.
 */
const IS_ADMIN_BUNDLE = import.meta.env.VITE_ADMIN_BUILD === "1";
const AdminPanel = IS_ADMIN_BUNDLE ? React.lazy(() => import("./pages/AdminPanel")) : null;

const STORAGE_REDUCED_TRANSPARENCY = "jgs_reduced_transparency";
const STORAGE_DISMISSED_ANNOUNCEMENTS = "jgs_dismissed_announcement_ids";

const INITIAL_SNAPSHOT: ClientStatusSnapshot = {
  hwid: "",
  app_version: "2.0.0",
  is_admin_build: false,
  online_synced: false,
  last_synced_wib: null,
  close_to_tray: true,
  start_with_windows: false,
  auto_update_apps: true,
  onboarding_completed: true, // stays true until bootstrap confirms first-run!
  has_ever_redeemed: false,
  unlocked_game_ids: [],
  status: {
    hwid: "",
    admin_note: null,
    is_banned: false,
    is_permanent_ban: false,
    ban_reason: null,
    banned_until: null,
    remaining_seconds: 0,
    server_now: null,
    is_vip: false,
    is_permanent_vip: false,
    vip_code: null,
    vip_expires_at: null,
    vip_remaining_seconds: 0,
    vip_expired: false,
    games_added_count: 0,
    vip_daily_limit: 25,
    vip_daily_used: 0,
    vip_daily_remaining: 25,
    vip_today_app_ids: [],
    next_reset_at: null,
    reset_in_seconds: 0,
  },
  live_ban_remaining_seconds: 0,
  live_vip_remaining_seconds: 0,
  live_reset_in_seconds: 0,
};

const INITIAL_AUTH: DiscordAuthInfo = {
  is_signed_in: false,
  is_signing_in: false,
  display_name: null,
  email: null,
  avatar_url: null,
};

const INITIAL_STEAM: SteamStatusInfo = {
  steam_path: null,
  is_valid: false,
  is_overridden: false,
  is_running: false,
  stplug_in_dir: null,
  stplug_in_exists: false,
  depotcache_dir: null,
  installed_game_count: 0,
};

function readDismissedAnnouncementIds(): number[] {
  try {
    const raw = localStorage.getItem(STORAGE_DISMISSED_ANNOUNCEMENTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((n): n is number => typeof n === "number")
      : [];
  } catch {
    return [];
  }
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<NavTabId>("home");
  const [snapshot, setSnapshot] = useState<ClientStatusSnapshot>(INITIAL_SNAPSHOT);
  const [auth, setAuth] = useState<DiscordAuthInfo>(INITIAL_AUTH);
  const [steam, setSteam] = useState<SteamStatusInfo>(INITIAL_STEAM);
  const [downloads, setDownloads] = useState<DownloadProgressEvent[]>([]);
  const [selectedGame, setSelectedGame] = useState<CatalogGameItem | null>(null);
  const [installedRefreshSeq, setInstalledRefreshSeq] = useState(0);
  const [steamRestartedOnce, setSteamRestartedOnce] = useState(false);

  const [snapshotMonoOriginMs, setSnapshotMonoOriginMs] = useState<number>(() =>
    performance.now()
  );
  const [elapsedSinceSnapshotSecs, setElapsedSinceSnapshotSecs] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);

  const [announcements, setAnnouncements] = useState<GlobalAnnouncement[]>([]);
  const [dismissedAnnIds, setDismissedAnnIds] = useState<number[]>(
    readDismissedAnnouncementIds
  );

  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [showRemoteModal, setShowRemoteModal] = useState(false);
  const [vvipDetailModalOpen, setVvipDetailModalOpen] = useState(false);

  // Phase 2 Post-Redeem & VVIP Quota Modals
  const [bonusModalGameName, setBonusModalGameName] = useState<string | null>(null);
  const [showBonusModal, setShowBonusModal] = useState(false);
  const [showVvipWelcomeModal, setShowVvipWelcomeModal] = useState(false);
  const [dailyLimitModal, setDailyLimitModal] = useState<DailyLimitModalData | null>(
    null
  );

  // 5-Step Interactive Spotlight Tour state
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStep, setTourStep] = useState<TourStepIndex>(0);

  const [reducedTransparency, setReducedTransparency] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_REDUCED_TRANSPARENCY) === "true";
    } catch {
      return false;
    }
  });

  const [closeToTray, setCloseToTray] = useState(true);
  const [showSplash, setShowSplash] = useState(true);
  const [splashReplaySeq, setSplashReplaySeq] = useState(0);
  const [splashMuted, setSplashMuted] = useState<boolean>(readSplashMuted);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const toastIdRef = useRef(1);
  const zeroRecheckTriggeredRef = useRef(false);
  const tourAutoStartedRef = useRef(false);

  const pushToast = useCallback(
    (kind: ToastNotice["kind"], title: string, description?: string) => {
      const id = toastIdRef.current++;
      setToasts((prev) => [...prev.slice(-3), { id, kind, title, description }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4800);
    },
    []
  );

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const applySnapshot = useCallback((next: ClientStatusSnapshot) => {
    setSnapshot(next);
    setCloseToTray(next.close_to_tray);
    setSnapshotMonoOriginMs(performance.now());
    setElapsedSinceSnapshotSecs(0);
    zeroRecheckTriggeredRef.current = false;

    setActiveTab((current) => {
      if (current === "plugin" && !next.status.is_vip && !next.is_admin_build) {
        return "home";
      }
      if (current === "admin" && !next.is_admin_build) {
        return "home";
      }
      return current;
    });
  }, []);

  const refreshSteamStatus = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const info = await getSteamStatus();
      setSteam(info);
    } catch {
      // Ignore
    }
  }, []);

  const handleRefreshStatus = useCallback(async () => {
    if (!isTauriRuntime()) return;
    setIsSyncing(true);
    try {
      const fresh = await checkHwidStatus();
      applySnapshot(fresh);
      void refreshSteamStatus();
    } catch (err) {
      pushToast(
        "warning",
        "Sinkronisasi Tertunda",
        err instanceof Error ? err.message : "Tidak dapat menjangkau server."
      );
    } finally {
      setIsSyncing(false);
    }
  }, [applySnapshot, pushToast, refreshSteamStatus]);

  // ── 5-Step Spotlight Tour Orchestration ────────────────────────────────────

  const startTourAtStep = useCallback(
    (initialStep?: TourStepIndex, forceFromStart = false) => {
      setActiveTab("home");
      let start: TourStepIndex = initialStep ?? 0;

      if (!forceFromStart && initialStep === undefined) {
        if (!auth.is_signed_in) {
          start = 0;
        } else if (!snapshot.has_ever_redeemed && !snapshot.status.is_vip) {
          start = 1;
        } else {
          start = 2;
        }
      }
      setTourStep(start);
      setTourOpen(true);
    },
    [auth.is_signed_in, snapshot.has_ever_redeemed, snapshot.status.is_vip]
  );

  const finishTour = useCallback(
    async (showMessage = true) => {
      setTourOpen(false);
      if (isTauriRuntime()) {
        try {
          const updated = await completeOnboarding();
          applySnapshot(updated);
        } catch {
          // Ignore
        }
      }
      if (showMessage) {
        pushToast(
          "success",
          "Tur Interaktif Selesai!",
          "Semua langkah selesai. Selamat menikmati Project B Unlocker!"
        );
      }
    },
    [applySnapshot, pushToast]
  );

  const handleTourNext = useCallback(() => {
    if (tourStep >= 4) {
      void finishTour(true);
      return;
    }
    let next = (tourStep + 1) as TourStepIndex;
    // Automatically skip Step 2 (Redeem Code) if user already redeemed or is VVIP
    if (next === 1 && (snapshot.has_ever_redeemed || snapshot.status.is_vip)) {
      next = 2;
    }
    if (next === 0 || next === 1 || next === 2 || next === 3 || next === 4) {
      if (activeTab !== "home" && activeTab !== "add-game") {
        setActiveTab("home");
      }
    }
    setTourStep(next);
  }, [
    activeTab,
    finishTour,
    snapshot.has_ever_redeemed,
    snapshot.status.is_vip,
    tourStep,
  ]);

  // Auto-advance Step 1 when Discord connects
  useEffect(() => {
    if (!tourOpen || tourStep !== 0) return;
    if (auth.is_signed_in) {
      const next: TourStepIndex =
        snapshot.has_ever_redeemed || snapshot.status.is_vip ? 2 : 1;
      setTourStep(next);
    }
  }, [
    tourOpen,
    tourStep,
    auth.is_signed_in,
    snapshot.has_ever_redeemed,
    snapshot.status.is_vip,
  ]);

  // Auto-skip Step 2 if user becomes VVIP or already redeemed while sitting on Step 2
  useEffect(() => {
    if (!tourOpen || tourStep !== 1) return;
    if (snapshot.status.is_vip || snapshot.has_ever_redeemed) {
      setTourStep(2);
    }
  }, [tourOpen, tourStep, snapshot.status.is_vip, snapshot.has_ever_redeemed]);

  // ── Bootstrap & Real-Time Rust Event Subscriptions ─────────────────────────

  useEffect(() => {
    if (!isTauriRuntime()) return;

    let mounted = true;
    let unlisteners: Array<() => void> = [];

    void (async () => {
      // Subscribe BEFORE reading bootstrap state so we never miss the watcher's initial sync event.
      unlisteners = await subscribeAppEvents({
        onStatusUpdated: (next) => {
          if (!mounted) return;
          applySnapshot(next);
        },
        onVipRevoked: (payload) => {
          if (!mounted) return;
          applySnapshot(payload.snapshot);
          pushToast(
            "warning",
            payload.expired
              ? "Masa Aktif JGS VVIP Berakhir"
              : "Status JGS VVIP Dicabut",
            payload.expired
              ? "Langganan JGS VVIP Anda telah habis. Mode unlock-all dinonaktifkan secara aman (game redeem reguler tetap terjaga)."
              : "Status JGS VVIP Anda dinonaktifkan oleh admin. Tampilan kembali ke Regular Crystal dan tab Plugin disembunyikan."
          );
        },
        onHwidBanned: (next) => {
          if (!mounted) return;
          applySnapshot(next);
        },
        onAnnouncementReceived: (items) => {
          if (!mounted) return;
          setAnnouncements(items);
        },
        onUpdateAvailable: (upd) => {
          if (!mounted) return;
          setUpdateInfo(upd);
          if (upd.update_available) {
            setShowUpdateModal(true);
          }
        },
        onAuthStateChanged: (nextAuth) => {
          if (!mounted) return;
          setAuth(nextAuth);
        },
        onDownloadProgress: (job) => {
          if (!mounted) return;
          setDownloads((prev) => {
            const idx = prev.findIndex((item) => item.id === job.id);
            if (idx >= 0) {
              const copy = [...prev];
              copy[idx] = job;
              return copy;
            }
            return [job, ...prev].slice(0, 30);
          });
        },
        onInstalledGamesChanged: () => {
          if (!mounted) return;
          setInstalledRefreshSeq((n) => n + 1);
          void refreshSteamStatus();
        },
      });

      if (!mounted) {
        for (const unlisten of unlisteners) {
          unlisten();
        }
        return;
      }

      try {
        const boot = await getBootstrapState();
        if (!mounted) return;
        applySnapshot(boot.snapshot);
        setAuth(boot.auth);
        setSteam(boot.steam);
        setDownloads(boot.downloads);
        if (boot.announcements.length > 0) {
          setAnnouncements(boot.announcements);
        }
        if (boot.update?.update_available) {
          setUpdateInfo(boot.update);
          setShowUpdateModal(true);
        }

        // Trigger a non-blocking live sync immediately if bootstrap hasn't synced yet (runs behind SplashScreen).
        if (!boot.snapshot.online_synced) {
          void checkHwidStatus()
            .then((fresh) => {
              if (mounted) applySnapshot(fresh);
            })
            .catch(() => {
              // Background watcher will retry automatically
            });
        }

        // Auto-launch 5-Step Spotlight Tour on true first run
        if (!boot.snapshot.onboarding_completed && !tourAutoStartedRef.current) {
          tourAutoStartedRef.current = true;
          const initial: TourStepIndex = !boot.auth.is_signed_in
            ? 0
            : !boot.snapshot.has_ever_redeemed && !boot.snapshot.status.is_vip
              ? 1
              : 2;
          setTourStep(initial);
          setTourOpen(true);
        }
      } catch {
        // Watcher will sync shortly
      }
    })();

    return () => {
      mounted = false;
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  }, [applySnapshot, pushToast, refreshSteamStatus]);

  // Monotonic 1-second UI countdown ticker
  useEffect(() => {
    const timer = window.setInterval(() => {
      const elapsed = Math.floor(
        (performance.now() - snapshotMonoOriginMs) / 1000
      );
      setElapsedSinceSnapshotSecs(Math.max(0, elapsed));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [snapshotMonoOriginMs]);

  const liveBanRemainingSecs = useMemo(() => {
    if (!snapshot.status.is_banned || snapshot.status.is_permanent_ban) {
      return 0;
    }
    return Math.max(
      0,
      snapshot.live_ban_remaining_seconds - elapsedSinceSnapshotSecs
    );
  }, [snapshot, elapsedSinceSnapshotSecs]);

  const liveVipRemainingSecs = useMemo(() => {
    if (!snapshot.status.is_vip || snapshot.status.is_permanent_vip) {
      return 0;
    }
    return Math.max(
      0,
      snapshot.live_vip_remaining_seconds - elapsedSinceSnapshotSecs
    );
  }, [snapshot, elapsedSinceSnapshotSecs]);

  const liveResetInSecs = useMemo(() => {
    return Math.max(
      0,
      snapshot.live_reset_in_seconds - elapsedSinceSnapshotSecs
    );
  }, [snapshot, elapsedSinceSnapshotSecs]);

  useEffect(() => {
    if (
      snapshot.status.is_banned &&
      !snapshot.status.is_permanent_ban &&
      snapshot.live_ban_remaining_seconds > 0 &&
      liveBanRemainingSecs === 0 &&
      !zeroRecheckTriggeredRef.current
    ) {
      zeroRecheckTriggeredRef.current = true;
      void handleRefreshStatus();
    }
  }, [snapshot, liveBanRemainingSecs, handleRefreshStatus]);

  // ── Core Flow Callbacks ────────────────────────────────────────────────────

  const handleRedeemSuccess = useCallback(
    (outcome: RedeemCodeOutcome) => {
      if (outcome.is_vip_code) {
        // VVIP activation: NEVER show 5-star bonus modal -> show VVIP Welcome & DRM Disclaimer modal!
        setShowBonusModal(false);
        setShowVvipWelcomeModal(true);
      } else if (!outcome.was_already_vip && !snapshot.status.is_vip) {
        // STRICTLY Non-VVIP Only: trigger 5-Star Review Bonus Modal
        setBonusModalGameName(outcome.game_name);
        setShowBonusModal(true);
      } else {
        pushToast("success", "Kode Redeem Berhasil!", outcome.message);
        if (tourOpen && tourStep === 1) {
          setTourStep(2);
        }
      }
    },
    [pushToast, snapshot.status.is_vip, tourOpen, tourStep]
  );

  const handleSelectGame = useCallback(
    (game: CatalogGameItem | null) => {
      setSelectedGame(game);
      if (game && tourOpen && tourStep === 2) {
        setTourStep(3);
      }
    },
    [tourOpen, tourStep]
  );

  const handleGameInstalled = useCallback(() => {
    setInstalledRefreshSeq((n) => n + 1);
    void refreshSteamStatus();
    if (tourOpen && tourStep === 3) {
      if (activeTab !== "home" && activeTab !== "my-games") {
        setActiveTab("home");
      }
      setTourStep(4);
    }
  }, [activeTab, refreshSteamStatus, tourOpen, tourStep]);

  const handleSteamRestarted = useCallback(() => {
    setSteamRestartedOnce(true);
    void refreshSteamStatus();
    if (tourOpen && tourStep === 4) {
      void finishTour(true);
    }
  }, [finishTour, refreshSteamStatus, tourOpen, tourStep]);

  const handleRetryDownloadGame = useCallback(
    async (appId: number, gameName: string) => {
      try {
        const res = await installGame(appId, gameName, null);
        if (res.outcome === "installed") {
          pushToast("success", "Game Berhasil Dipasang!", res.message);
          handleGameInstalled();
        } else if (res.outcome === "daily_limit_reached") {
          setDailyLimitModal({
            limit: res.limit,
            used: res.used,
            reset_in_seconds: res.reset_in_seconds,
          });
        } else if ("message" in res) {
          pushToast("warning", "Pemasangan Tertunda", res.message);
        }
      } catch (err) {
        pushToast(
          "error",
          "Coba Lagi Gagal",
          err instanceof Error ? err.message : String(err)
        );
      }
    },
    [handleGameInstalled, pushToast]
  );

  const handleToggleReducedTransparency = useCallback((next: boolean) => {
    setReducedTransparency(next);
    try {
      localStorage.setItem(STORAGE_REDUCED_TRANSPARENCY, String(next));
    } catch {
      // Ignore
    }
  }, []);

  const handleToggleSplashMuted = useCallback(() => {
    setSplashMuted((prev) => {
      const next = !prev;
      writeSplashMuted(next);
      return next;
    });
  }, []);

  const handleSplashComplete = useCallback(() => {
    setShowSplash(false);
  }, []);

  const handleReplaySplash = useCallback(() => {
    setSplashReplaySeq((n) => n + 1);
    setShowSplash(true);
  }, []);

  const handleDismissAnnouncement = useCallback((id: number) => {
    setDismissedAnnIds((prev) => {
      const next = prev.includes(id) ? prev : [...prev, id];
      try {
        localStorage.setItem(
          STORAGE_DISMISSED_ANNOUNCEMENTS,
          JSON.stringify(next.slice(-100))
        );
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const activeAnnouncement = useMemo(() => {
    return (
      announcements.find((ann) => !dismissedAnnIds.includes(ann.id)) ?? null
    );
  }, [announcements, dismissedAnnIds]);

  const isVip = snapshot.status.is_vip;
  const isBanned = snapshot.status.is_banned;

  // Always suspend the Spotlight Tour cleanly while ANY modal or the startup splash is visible!
  const anyModalVisible = Boolean(
    showSplash ||
      isBanned ||
      activeAnnouncement ||
      (updateInfo?.update_available &&
        (showUpdateModal || updateInfo.is_mandatory)) ||
      showRemoteModal ||
      showBonusModal ||
      showVvipWelcomeModal ||
      vvipDetailModalOpen ||
      dailyLimitModal
  );

  // Derive top ContextualActionBanner stage cleanly
  const currentBannerStage: ActionStage = useMemo(() => {
    const hasActiveDownload = downloads.some(
      (d) => d.status === "downloading" || d.status === "installing"
    );
    if (hasActiveDownload) return 3;
    if (tourOpen) return tourStep as ActionStage;
    if (!auth.is_signed_in) return 0;
    if (!snapshot.has_ever_redeemed && !isVip) return 1;
    if (steamRestartedOnce && steam.installed_game_count > 0) return 5;
    if (steam.installed_game_count > 0 && !selectedGame) return 4;
    if (selectedGame) return 3;
    return 2;
  }, [
    auth.is_signed_in,
    downloads,
    isVip,
    selectedGame,
    snapshot.has_ever_redeemed,
    steam.installed_game_count,
    steamRestartedOnce,
    tourOpen,
    tourStep,
  ]);

  return (
    <div
      data-theme={isVip ? "vvip" : "regular"}
      data-reduced-transparency={reducedTransparency ? "true" : "false"}
      className="liquid-window-shell relative flex h-screen w-screen overflow-hidden rounded-[22px] text-[#F5F7FA]"
    >
      <LiquidGlassFilters />
      <AmbientBackdrop isVip={isVip} />

      {isVip ? (
        <VvipLauncher
          snapshot={snapshot}
          auth={auth}
          steam={steam}
          downloads={downloads}
          liveVipRemainingSecs={liveVipRemainingSecs}
          liveResetInSecs={liveResetInSecs}
          isSyncing={isSyncing}
          optionalUpdate={updateInfo}
          currentBannerStage={currentBannerStage}
          installedRefreshSeq={installedRefreshSeq}
          reducedTransparency={reducedTransparency}
          closeToTray={closeToTray}
          splashMuted={splashMuted}
          adminPanelSlot={
            IS_ADMIN_BUNDLE &&
            snapshot.is_admin_build === true &&
            AdminPanel ? (
              <React.Suspense
                fallback={
                  <div className="liquid-card rounded-[20px] p-6 text-sm text-white/60">
                    Memuat Panel Admin…
                  </div>
                }
              >
                <AdminPanel onToast={pushToast} />
              </React.Suspense>
            ) : null
          }
          onRefreshStatus={() => void handleRefreshStatus()}
          onOpenUpdateModal={() => setShowUpdateModal(true)}
          onOpenRemoteAssist={() => setShowRemoteModal(true)}
          onStartTour={() => startTourAtStep(undefined, false)}
          onSelectGame={handleSelectGame}
          onRedeemSuccess={handleRedeemSuccess}
          onGameInstalled={handleGameInstalled}
          onDailyLimitReached={setDailyLimitModal}
          onSteamRestarted={handleSteamRestarted}
          onDownloadsCleared={setDownloads}
          onRetryDownloadGame={(id, name) =>
            void handleRetryDownloadGame(id, name)
          }
          onToggleReducedTransparency={handleToggleReducedTransparency}
          onCloseToTrayChanged={setCloseToTray}
          onSteamUpdated={setSteam}
          onUpdateChecked={(res) => {
            setUpdateInfo(res);
            if (res.update_available) setShowUpdateModal(true);
          }}
          onReplayTour={() => startTourAtStep(0, true)}
          onToggleSplashMuted={handleToggleSplashMuted}
          onReplaySplash={handleReplaySplash}
          onDetailModalOpenChange={setVvipDetailModalOpen}
          onToast={pushToast}
        />
      ) : (
        <div className="relative z-10 flex h-full w-full gap-3 p-3">
          <Sidebar
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            snapshot={snapshot}
            liveVipRemainingSecs={liveVipRemainingSecs}
            onToast={pushToast}
          />

          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <TopBar
              activeTab={activeTab}
              snapshot={snapshot}
              liveVipRemainingSecs={liveVipRemainingSecs}
              liveResetInSecs={liveResetInSecs}
              isSyncing={isSyncing}
              optionalUpdate={updateInfo}
              onRefreshStatus={() => void handleRefreshStatus()}
              onOpenUpdateModal={() => setShowUpdateModal(true)}
            />

            {/* Top Liquid Glass Step Timeline (`1. Siapkan Akun` -> ... -> `Selesai!`) */}
            <ContextualActionBanner
              currentStage={currentBannerStage}
              isVip={isVip}
              onStartTour={() => startTourAtStep(undefined, false)}
            />

            {/* Persistent VVIP Info Strip whenever `is_vip == true` */}
            {isVip && <VvipInfoStrip onOpenFixes={() => setActiveTab("fixes")} />}

            <main className="liquid-scroll relative min-h-0 flex-1 overflow-y-auto pr-1">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeTab}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  {activeTab === "home" && (
                    <HomeView
                      snapshot={snapshot}
                      auth={auth}
                      steam={steam}
                      liveVipRemainingSecs={liveVipRemainingSecs}
                      liveResetInSecs={liveResetInSecs}
                      selectedGame={selectedGame}
                      onSelectGame={handleSelectGame}
                      onRedeemSuccess={handleRedeemSuccess}
                      onGameInstalled={handleGameInstalled}
                      onDailyLimitReached={setDailyLimitModal}
                      onSteamRestarted={handleSteamRestarted}
                      onNavigate={setActiveTab}
                      onToast={pushToast}
                    />
                  )}
                  {activeTab === "add-game" && (
                    <AddGameView
                      snapshot={snapshot}
                      auth={auth}
                      selectedGame={selectedGame}
                      onSelectGame={handleSelectGame}
                      onRedeemSuccess={handleRedeemSuccess}
                      onGameInstalled={handleGameInstalled}
                      onDailyLimitReached={setDailyLimitModal}
                      onToast={pushToast}
                    />
                  )}
                  {activeTab === "my-games" && (
                    <MyGamesView
                      refreshSignal={installedRefreshSeq}
                      onSteamRestarted={handleSteamRestarted}
                      onToast={pushToast}
                    />
                  )}
                  {activeTab === "fixes" && (
                    <FixesView
                      onOpenRemoteAssist={() => setShowRemoteModal(true)}
                      onToast={pushToast}
                    />
                  )}
                  {activeTab === "plugin" &&
                    (snapshot.status.is_vip || snapshot.is_admin_build) && (
                      <PluginView snapshot={snapshot} onToast={pushToast} />
                    )}
                  {activeTab === "downloads" && (
                    <DownloadsView
                      jobs={downloads}
                      onJobsCleared={setDownloads}
                      onRetryGame={(id, name) =>
                        void handleRetryDownloadGame(id, name)
                      }
                      onToast={pushToast}
                    />
                  )}
                  {activeTab === "settings" && (
                    <SettingsView
                      snapshot={snapshot}
                      steam={steam}
                      reducedTransparency={reducedTransparency}
                      onToggleReducedTransparency={
                        handleToggleReducedTransparency
                      }
                      closeToTray={closeToTray}
                      onCloseToTrayChanged={setCloseToTray}
                      onSteamUpdated={setSteam}
                      onRefreshStatus={() => void handleRefreshStatus()}
                      onUpdateChecked={(res) => {
                        setUpdateInfo(res);
                        if (res.update_available) setShowUpdateModal(true);
                      }}
                      onReplayTour={() => startTourAtStep(0, true)}
                      splashMuted={splashMuted}
                      onToggleSplashMuted={handleToggleSplashMuted}
                      onReplaySplash={handleReplaySplash}
                      onToast={pushToast}
                    />
                  )}
                  {activeTab === "admin" &&
                    IS_ADMIN_BUNDLE &&
                    snapshot.is_admin_build === true &&
                    AdminPanel && (
                      <React.Suspense
                        fallback={
                          <div className="liquid-card rounded-[20px] p-6 text-sm text-white/60">
                            Memuat Panel Admin…
                          </div>
                        }
                      >
                        <AdminPanel onToast={pushToast} />
                      </React.Suspense>
                    )}
                </motion.div>
              </AnimatePresence>
            </main>
          </div>
        </div>
      )}

      {/* 5-Step Interactive Spotlight Tour (suspends cleanly whenever any modal is visible) */}
      <SpotlightTourOverlay
        isOpen={tourOpen}
        isSuspendedForModal={anyModalVisible}
        step={tourStep}
        isVip={isVip}
        onNext={handleTourNext}
        onJumpToStep={(s) => {
          if (activeTab !== "home" && activeTab !== "add-game") {
            setActiveTab("home");
          }
          setTourStep(s);
        }}
        onSkip={() => void finishTour(false)}
      />

      {/* Post-Redeem & VVIP Quota Liquid Glass Modals */}
      <AnimatePresence>
        {showBonusModal && !isVip && !isBanned && (
          <FiveStarBonusModal
            gameName={bonusModalGameName}
            onContinueInstall={() => {
              setShowBonusModal(false);
              if (tourOpen) {
                setTourStep(2);
              }
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showVvipWelcomeModal && !isBanned && (
          <VvipWelcomeModal
            onAcknowledge={() => {
              setShowVvipWelcomeModal(false);
              if (tourOpen && tourStep <= 1) {
                setTourStep(2);
              }
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {dailyLimitModal && !isBanned && (
          <VvipDailyLimitModal
            data={dailyLimitModal}
            liveResetInSecs={liveResetInSecs}
            onClose={() => setDailyLimitModal(null)}
          />
        )}
      </AnimatePresence>

      {/* Support, Announcements & App Updates Modals */}
      <AnimatePresence>
        {showRemoteModal && !isBanned && (
          <RemoteAssistModal
            onClose={() => setShowRemoteModal(false)}
            onToast={pushToast}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {activeAnnouncement && !isBanned && (
          <AnnouncementModal
            announcement={activeAnnouncement}
            onDismiss={handleDismissAnnouncement}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {updateInfo &&
          updateInfo.update_available &&
          (showUpdateModal || updateInfo.is_mandatory) &&
          !isBanned && (
            <UpdateModal
              update={updateInfo}
              onDismissOptional={() => setShowUpdateModal(false)}
            />
          )}
      </AnimatePresence>

      {/* Full-Window HWID Ban Lock Screen (Highest Priority) */}
      <AnimatePresence>
        {isBanned && (
          <BanLockOverlay
            snapshot={snapshot}
            liveBanRemainingSecs={liveBanRemainingSecs}
            isChecking={isSyncing}
            onRecheck={() => void handleRefreshStatus()}
          />
        )}
      </AnimatePresence>

      <ToastStack toasts={toasts} onDismiss={dismissToast} />

      {showSplash && (
        <SplashScreen
          key={splashReplaySeq}
          muted={splashMuted}
          onToggleMuted={handleToggleSplashMuted}
          onComplete={handleSplashComplete}
        />
      )}
    </div>
  );
};

export default App;
