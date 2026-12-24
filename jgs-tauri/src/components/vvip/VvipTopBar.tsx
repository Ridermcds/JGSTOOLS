import React, { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  Compass,
  Crown,
  Download,
  FolderHeart,
  Heart,
  HelpCircle,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  Maximize2,
  Minimize2,
  Minus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShieldAlert,
  Shuffle,
  Wrench,
  X,
} from "lucide-react";
import { formatResetCountdown, formatVipDurationShort } from "../../lib/formatters";
import {
  closeAppWindow,
  minimizeAppWindow,
  redeemCode,
  signInDiscord,
  signInDiscordCode,
  signOutDiscord,
  toggleMaximizeAppWindow,
} from "../../lib/tauriApi";
import type {
  ClientStatusSnapshot,
  DiscordAuthInfo,
  RedeemCodeOutcome,
  UpdateCheckResult,
  VvipMainTab,
  VvipUtilityView,
} from "../../types/app";

interface VvipTopBarProps {
  snapshot: ClientStatusSnapshot;
  auth: DiscordAuthInfo;
  liveVipRemainingSecs: number;
  liveResetInSecs: number;
  isSyncing: boolean;
  optionalUpdate: UpdateCheckResult | null;
  activeTab: VvipMainTab;
  utilityView: VvipUtilityView;
  installedCount: number;
  wishlistCount: number;
  hasActiveDownload: boolean;
  searchQuery: string;
  searching: boolean;
  busyRestartSteam: boolean;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  onSearchChange: (q: string) => void;
  onSelectTab: (tab: VvipMainTab) => void;
  onSelectUtility: (view: VvipUtilityView) => void;
  onSurpriseMe: () => void;
  onRestartSteam: () => void;
  onStartTour: () => void;
  onRefreshStatus: () => void;
  onOpenUpdateModal: () => void;
  onRedeemSuccess: (outcome: RedeemCodeOutcome) => void;
  onToast: (
    kind: "info" | "success" | "warning" | "error",
    title: string,
    desc?: string
  ) => void;
}

export const VvipTopBar: React.FC<VvipTopBarProps> = ({
  snapshot,
  auth,
  liveVipRemainingSecs,
  liveResetInSecs,
  isSyncing,
  optionalUpdate,
  activeTab,
  utilityView,
  installedCount,
  wishlistCount,
  hasActiveDownload,
  searchQuery,
  searching,
  busyRestartSteam,
  searchInputRef,
  onSearchChange,
  onSelectTab,
  onSelectUtility,
  onSurpriseMe,
  onRestartSteam,
  onStartTour,
  onRefreshStatus,
  onOpenUpdateModal,
  onRedeemSuccess,
  onToast,
}) => {
  const [isMaximized, setIsMaximized] = useState(false);
  const [discordMenuOpen, setDiscordMenuOpen] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [botCode, setBotCode] = useState("");
  const [redeemInput, setRedeemInput] = useState("");
  const [redeemBusy, setRedeemBusy] = useState(false);

  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setDiscordMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const dailyUsed = snapshot.status.vip_daily_used;
  const dailyLimit = snapshot.status.vip_daily_limit || 25;

  const handleToggleMaximize = async () => {
    const next = await toggleMaximizeAppWindow();
    setIsMaximized(next);
  };

  const handleDiscordSignIn = async () => {
    setAuthBusy(true);
    try {
      const info = await signInDiscord();
      onToast(
        "success",
        "Discord Terhubung!",
        info.display_name
          ? `Masuk sebagai ${info.display_name}.`
          : "Sesi Discord aktif."
      );
      setDiscordMenuOpen(false);
    } catch (err) {
      onToast(
        "warning",
        "Login Discord Belum Selesai",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleBotCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!botCode.trim()) return;
    setAuthBusy(true);
    try {
      const info = await signInDiscordCode(botCode.trim());
      setBotCode("");
      setDiscordMenuOpen(false);
      onToast(
        "success",
        "Discord Terhubung!",
        info.display_name
          ? `Masuk sebagai ${info.display_name}.`
          : "Sesi Discord aktif."
      );
    } catch (err) {
      onToast(
        "error",
        "Kode Login Bot Gagal",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleDiscordSignOut = async () => {
    await signOutDiscord();
    setDiscordMenuOpen(false);
    onToast("info", "Keluar dari Discord", "Anda dapat login kembali kapan saja.");
  };

  const handleQuickRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = redeemInput.trim();
    if (!cleaned) return;
    setRedeemBusy(true);
    try {
      const outcome = await redeemCode(cleaned);
      if (outcome.success) {
        setRedeemInput("");
        setDiscordMenuOpen(false);
        onRedeemSuccess(outcome);
      } else {
        onToast("warning", "Kode Redeem Ditolak", outcome.message);
      }
    } catch (err) {
      onToast(
        "error",
        "Verifikasi Kode Gagal",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setRedeemBusy(false);
    }
  };

  const tabs: Array<{
    id: VvipMainTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: "explore", label: "Jelajahi", icon: Compass },
    {
      id: "my-games",
      label: "Game Saya",
      icon: FolderHeart,
      badge: installedCount > 0 ? installedCount : undefined,
    },
    {
      id: "wishlist",
      label: "Daftar Saya",
      icon: Heart,
      badge: wishlistCount > 0 ? wishlistCount : undefined,
    },
  ];

  return (
    <header
      data-tauri-drag-region
      className="sticky top-0 z-30 shrink-0 border-b border-[#FFD680]/15 bg-[#0C0A08]/88 px-3 py-2.5 backdrop-blur-2xl"
    >
      <div
        data-tauri-drag-region
        className="flex flex-wrap items-center justify-between gap-2.5"
      >
        {/* Left: VVIP Badge + Primary Tab Switcher */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              onSelectUtility(null);
              onSelectTab("explore");
              onSearchChange("");
            }}
            title={`JGS VVIP • ${formatVipDurationShort(
              liveVipRemainingSecs,
              snapshot.status.is_permanent_vip
            )} • Kuota ${dailyUsed}/${dailyLimit} (Reset ${formatResetCountdown(
              liveResetInSecs
            )})`}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-r from-[#FFE094]/25 via-[#E59D24]/22 to-[#B57210]/20 px-3 py-1.5 text-[11.5px] font-bold tracking-wide text-[#FFE5A3] ring-1 ring-inset ring-[#FFD680]/45 shadow-sm shadow-amber-900/40"
          >
            <Crown className="h-3.5 w-3.5 text-[#FFD680]" />
            <span>VVIP</span>
            <span className="hidden text-[10.5px] font-medium text-amber-100/80 tabular-nums xl:inline">
              • {dailyUsed}/{dailyLimit}
            </span>
          </button>

          <nav className="flex items-center gap-1 rounded-full bg-white/[0.05] p-1 ring-1 ring-inset ring-white/10">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = utilityView === null && activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    onSelectUtility(null);
                    onSelectTab(tab.id);
                    if (tab.id !== "explore" && searchQuery) {
                      onSearchChange("");
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold transition-all ${
                    isActive
                      ? "bg-[#FFD680]/22 text-[#FFF4D6] ring-1 ring-inset ring-[#FFD680]/45"
                      : "text-white/65 hover:text-white"
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 ${
                      isActive ? "text-[#FFD680]" : "text-white/50"
                    }`}
                  />
                  <span>{tab.label}</span>
                  {tab.badge !== undefined && (
                    <span className="rounded-full bg-black/45 px-1.5 py-0 text-[10px] font-bold text-[#FFE5A3] tabular-nums">
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Center: Prominent Search Input + Acak Game */}
        <div className="flex min-w-[240px] flex-1 items-center justify-center gap-2 lg:max-w-[460px]">
          <div
            data-tour-target="game-search-box"
            className="relative flex-1"
          >
            {searching ? (
              <Loader2 className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-[#FFD680]" />
            ) : (
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-white/45" />
            )}
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => {
                if (utilityView !== null) {
                  onSelectUtility(null);
                }
                onSearchChange(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  onSearchChange("");
                }
              }}
              placeholder="Cari game Steam, AppID, atau URL..."
              className="liquid-input w-full rounded-full py-1.5 pr-8 pl-9 text-[12.5px] text-white placeholder:text-white/40"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Bersihkan pencarian"
                onClick={() => onSearchChange("")}
                className="absolute top-1/2 right-2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-white/12 text-white/70 hover:bg-white/22 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onSurpriseMe}
            title="Acak game unggulan di Spotlight"
            className="gel-interactive inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-400/18 px-3 py-1.5 text-[12px] font-semibold text-[#FFE5A3] ring-1 ring-inset ring-[#FFD680]/38 hover:bg-amber-400/28"
          >
            <Shuffle className="h-3.5 w-3.5 text-[#FFD680]" />
            <span className="hidden sm:inline">Acak Game</span>
          </button>
        </div>

        {/* Right: Quick Steam Restart, Discord Status, Guide, Utility Icons, Window Controls */}
        <div className="flex shrink-0 items-center gap-1.5">
          {optionalUpdate &&
            optionalUpdate.update_available &&
            !optionalUpdate.is_mandatory && (
              <button
                type="button"
                onClick={onOpenUpdateModal}
                title="Pembaruan aplikasi tersedia"
                className="inline-flex items-center gap-1 rounded-full bg-[#0A84FF]/25 px-2.5 py-1 text-[11px] font-semibold text-sky-100 ring-1 ring-inset ring-sky-300/40"
              >
                <ArrowDownToLine className="h-3 w-3 text-sky-300" />
                <span className="hidden 2xl:inline">
                  v{optionalUpdate.latest_version}
                </span>
              </button>
            )}

          {/* Restart Steam Quick Button */}
          <button
            type="button"
            data-tour-target="restart-steam-btn"
            disabled={busyRestartSteam}
            onClick={onRestartSteam}
            title="Mulai ulang Steam agar game baru muncul di Library"
            className="gel-interactive inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-2.5 py-1.5 text-[11.5px] font-semibold text-white/90 ring-1 ring-inset ring-white/14 hover:bg-white/[0.14] disabled:opacity-55"
          >
            <RotateCcw
              className={`h-3.5 w-3.5 text-[#FFD680] ${
                busyRestartSteam ? "animate-spin" : ""
              }`}
            />
            <span className="hidden xl:inline">Restart Steam</span>
          </button>

          {/* Discord Status Dropdown */}
          <div ref={menuRef} className="relative">
            <button
              type="button"
              data-tour-target="discord-login"
              onClick={() => {
                if (!auth.is_signed_in && !discordMenuOpen) {
                  setDiscordMenuOpen(true);
                } else {
                  setDiscordMenuOpen((v) => !v);
                }
              }}
              className={`gel-interactive inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11.5px] font-semibold ring-1 ring-inset ${
                auth.is_signed_in
                  ? "bg-emerald-500/16 text-emerald-100 ring-emerald-300/35"
                  : "bg-amber-400/18 text-[#FFE5A3] ring-[#FFD680]/38"
              }`}
              title={
                auth.is_signed_in
                  ? `Discord: ${auth.display_name || "Terhubung"}`
                  : "Hubungkan akun Discord"
              }
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  auth.is_signed_in ? "bg-emerald-400" : "bg-amber-400"
                }`}
              />
              <span className="max-w-[92px] truncate hidden md:inline">
                {auth.is_signed_in
                  ? auth.display_name || "Discord"
                  : "Discord"}
              </span>
            </button>

            {discordMenuOpen && (
              <div className="liquid-modal absolute top-full right-0 mt-2 w-72 rounded-[18px] p-3.5 ring-1 ring-inset ring-[#FFD680]/30 shadow-2xl">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-white/55">
                        Akun Unduhan Discord
                      </div>
                      <div className="truncate text-[13px] font-semibold text-white">
                        {auth.is_signed_in
                          ? auth.display_name || "Discord Terhubung"
                          : "Belum Terhubung"}
                      </div>
                    </div>
                    {auth.is_signed_in ? (
                      <button
                        type="button"
                        onClick={() => void handleDiscordSignOut()}
                        className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-200 ring-1 ring-inset ring-rose-300/30 hover:bg-rose-500/35"
                      >
                        <LogOut className="h-3 w-3" />
                        Keluar
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={authBusy || auth.is_signing_in}
                        onClick={() => void handleDiscordSignIn()}
                        className="liquid-btn-primary inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold disabled:opacity-55"
                      >
                        <LogIn className="h-3 w-3" />
                        {authBusy || auth.is_signing_in ? "Menunggu…" : "Login"}
                      </button>
                    )}
                  </div>

                  {!auth.is_signed_in && (
                    <form
                      onSubmit={(e) => void handleBotCodeSubmit(e)}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        value={botCode}
                        onChange={(e) => setBotCode(e.target.value.toUpperCase())}
                        placeholder="Kode bot /login..."
                        maxLength={12}
                        className="liquid-input flex-1 rounded-[10px] px-2.5 py-1.5 font-mono text-[11.5px] text-white placeholder:text-white/35"
                      />
                      <button
                        type="submit"
                        disabled={authBusy}
                        className="rounded-[10px] bg-white/12 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-white/20"
                      >
                        Masuk
                      </button>
                    </form>
                  )}

                  <div className="h-px bg-white/10" />

                  {/* Quick Redeem / Extend VVIP code */}
                  <form
                    onSubmit={(e) => void handleQuickRedeem(e)}
                    className="space-y-1.5"
                  >
                    <label className="flex items-center gap-1.5 text-[11px] font-semibold text-[#FFE5A3]">
                      <KeyRound className="h-3 w-3" />
                      Redeem / Perpanjang Kode
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={redeemInput}
                        onChange={(e) =>
                          setRedeemInput(e.target.value.toUpperCase())
                        }
                        placeholder="JGSVVIP-..."
                        className="liquid-input flex-1 rounded-[10px] px-2.5 py-1.5 font-mono text-[11.5px] text-white placeholder:text-white/35"
                      />
                      <button
                        type="submit"
                        disabled={redeemBusy}
                        className="liquid-btn-primary rounded-[10px] px-2.5 py-1.5 text-[11px] font-bold disabled:opacity-55"
                      >
                        {redeemBusy ? "…" : "Pakai"}
                      </button>
                    </div>
                  </form>

                  <div className="flex items-center justify-between text-[10.5px] text-white/55 tabular-nums">
                    <span>
                      {formatVipDurationShort(
                        liveVipRemainingSecs,
                        snapshot.status.is_permanent_vip
                      )}
                    </span>
                    <span>Reset {formatResetCountdown(liveResetInSecs)}</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Guide Button */}
          <button
            type="button"
            onClick={onStartTour}
            title="Panduan interaktif 5 langkah"
            className="gel-interactive inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1.5 text-[11.5px] font-semibold text-white/85 ring-1 ring-inset ring-white/12 hover:bg-white/[0.14]"
          >
            <HelpCircle className="h-3.5 w-3.5 text-sky-300" />
            <span className="hidden lg:inline">Panduan</span>
          </button>

          {/* Compact Utility Icons */}
          <div className="hidden h-4 w-px bg-white/12 sm:block" />
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                onSelectUtility(utilityView === "fixes" ? null : "fixes")
              }
              title="Perbaikan & Bantuan"
              className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                utilityView === "fixes"
                  ? "bg-[#FFD680]/25 text-[#FFE5A3] ring-1 ring-[#FFD680]/45"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Wrench className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() =>
                onSelectUtility(utilityView === "plugin" ? null : "plugin")
              }
              title="Plugin Steam VVIP"
              className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                utilityView === "plugin"
                  ? "bg-[#FFD680]/25 text-[#FFE5A3] ring-1 ring-[#FFD680]/45"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Puzzle className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() =>
                onSelectUtility(utilityView === "downloads" ? null : "downloads")
              }
              title="Unduhan"
              className={`relative flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                utilityView === "downloads"
                  ? "bg-[#FFD680]/25 text-[#FFE5A3] ring-1 ring-[#FFD680]/45"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Download className="h-3.5 w-3.5" />
              {hasActiveDownload && (
                <span className="absolute top-1 right-1 h-2 w-2 animate-pulse rounded-full bg-amber-400" />
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                onSelectUtility(utilityView === "settings" ? null : "settings")
              }
              title="Pengaturan"
              className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                utilityView === "settings"
                  ? "bg-[#FFD680]/25 text-[#FFE5A3] ring-1 ring-[#FFD680]/45"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Settings className="h-3.5 w-3.5" />
            </button>

            {snapshot.is_admin_build && (
              <button
                type="button"
                onClick={() =>
                  onSelectUtility(utilityView === "admin" ? null : "admin")
                }
                title="Panel Admin"
                className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                  utilityView === "admin"
                    ? "bg-rose-500/30 text-rose-200 ring-1 ring-rose-300/45"
                    : "text-rose-300/75 hover:bg-rose-500/20 hover:text-rose-100"
                }`}
              >
                <ShieldAlert className="h-3.5 w-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onRefreshStatus}
              disabled={isSyncing}
              title="Sinkronisasi ulang status"
              className="flex h-7 w-7 items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white disabled:opacity-45"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  isSyncing ? "animate-spin text-[#FFD680]" : ""
                }`}
              />
            </button>
          </div>

          <div className="mx-0.5 h-4 w-px bg-white/12" />

          {/* Frameless Window Controls */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void minimizeAppWindow()}
              aria-label="Kecilkan jendela"
              title="Kecilkan"
              className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.08] text-white/70 hover:bg-white/[0.18] hover:text-white"
            >
              <Minus className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => void handleToggleMaximize()}
              aria-label={isMaximized ? "Kembalikan ukuran" : "Perbesar jendela"}
              title={isMaximized ? "Kembalikan" : "Perbesar"}
              className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.08] text-white/70 hover:bg-white/[0.18] hover:text-white"
            >
              {isMaximized ? (
                <Minimize2 className="h-2.5 w-2.5" />
              ) : (
                <Maximize2 className="h-2.5 w-2.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void closeAppWindow()}
              aria-label="Tutup jendela"
              title={
                snapshot.close_to_tray
                  ? "Sembunyikan ke Baki Sistem (Tray)"
                  : "Keluar Aplikasi"
              }
              className="flex h-6 w-6 items-center justify-center rounded-full bg-rose-500/22 text-rose-200 hover:bg-rose-500/80 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};
