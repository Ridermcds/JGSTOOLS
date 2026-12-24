import React, { useState } from "react";
import {
  Check,
  Copy,
  Crown,
  Gauge,
  Gamepad2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import { GlassCard } from "../components/GlassCard";
import { RedeemAndSearchHub } from "../components/RedeemAndSearchHub";
import { copyText, restartSteam } from "../lib/tauriApi";
import {
  formatResetCountdown,
  formatVipDurationShort,
  shortenHwid,
} from "../lib/formatters";
import type {
  CatalogGameItem,
  ClientStatusSnapshot,
  DailyLimitModalData,
  DiscordAuthInfo,
  NavTabId,
  RedeemCodeOutcome,
  SteamStatusInfo,
} from "../types/app";

interface HomeViewProps {
  snapshot: ClientStatusSnapshot;
  auth: DiscordAuthInfo;
  steam: SteamStatusInfo;
  liveVipRemainingSecs: number;
  liveResetInSecs: number;
  selectedGame: CatalogGameItem | null;
  onSelectGame: (game: CatalogGameItem | null) => void;
  onRedeemSuccess: (outcome: RedeemCodeOutcome) => void;
  onGameInstalled: (appId: number, gameName: string) => void;
  onDailyLimitReached: (data: DailyLimitModalData) => void;
  onSteamRestarted: () => void;
  onNavigate: (tab: NavTabId) => void;
  onToast: (
    kind: "info" | "success" | "warning" | "error",
    title: string,
    desc?: string
  ) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  snapshot,
  auth,
  steam,
  liveVipRemainingSecs,
  liveResetInSecs,
  selectedGame,
  onSelectGame,
  onRedeemSuccess,
  onGameInstalled,
  onDailyLimitReached,
  onSteamRestarted,
  onNavigate,
  onToast,
}) => {
  const [copiedHwid, setCopiedHwid] = useState(false);
  const [busySteam, setBusySteam] = useState(false);

  const isVip = snapshot.status.is_vip;
  const dailyLimit = snapshot.status.vip_daily_limit || 25;
  const dailyUsed = snapshot.status.vip_daily_used;
  const dailyRemaining = snapshot.status.vip_daily_remaining;

  const handleCopyHwid = async () => {
    try {
      await copyText(snapshot.hwid);
      setCopiedHwid(true);
      onToast("success", "HWID Tersalin", "HWID perangkat disalin ke clipboard.");
      setTimeout(() => setCopiedHwid(false), 2000);
    } catch {
      onToast("error", "Gagal menyalin HWID");
    }
  };

  const handleRestartSteam = async () => {
    setBusySteam(true);
    try {
      const res = await restartSteam();
      onToast(
        res.launched ? "success" : "info",
        "Mulai Ulang Steam",
        res.message
      );
      onSteamRestarted();
    } catch (err) {
      onToast(
        "error",
        "Gagal Memulai Ulang Steam",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusySteam(false);
    }
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Main Flow: Discord + Prominent Redeem Card + Live Game Search & Install */}
      <RedeemAndSearchHub
        snapshot={snapshot}
        auth={auth}
        selectedGame={selectedGame}
        onSelectGame={onSelectGame}
        onRedeemSuccess={onRedeemSuccess}
        onGameInstalled={onGameInstalled}
        onDailyLimitReached={onDailyLimitReached}
        onToast={onToast}
        showFeatured={false}
      />

      {/* Quick Control Hero + Live Steam Status */}
      <GlassCard className="p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-3 py-1 text-[11.5px] font-semibold text-white/90 ring-1 ring-inset ring-white/18">
              {isVip ? (
                <>
                  <Crown className="h-3.5 w-3.5 text-[#FFD680]" />
                  <span className="text-[#FFD680]">
                    Member JGS VVIP Terverifikasi
                  </span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5 text-sky-300" />
                  <span>Status Steam & Perangkat</span>
                </>
              )}
            </div>
            <h2 className="mt-2.5 text-[20px] font-semibold tracking-[-0.02em] text-[#F5F7FA]">
              {steam.is_valid
                ? steam.is_running
                  ? "Steam Terdeteksi & Sedang Berjalan"
                  : "Steam Terdeteksi (Belum Dibuka)"
                : "Folder Steam Belum Ditemukan"}
            </h2>
            <p className="mt-1 text-[13px] text-white/62">
              {steam.steam_path
                ? `Lokasi: ${steam.steam_path} • ${steam.installed_game_count} game JGS terpasang.`
                : "Atur lokasi instalasi Steam di tab Pengaturan agar game dapat dipasang otomatis."}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate("fixes")}
              className="liquid-pill gel-interactive inline-flex items-center gap-2 rounded-[16px] px-4 py-2.5 text-[13px] font-semibold text-white"
            >
              <Wrench className="h-4 w-4 text-sky-300" />
              <span>Buka Perbaikan</span>
            </button>
            <button
              type="button"
              data-tour-target="restart-steam-btn"
              disabled={busySteam}
              onClick={() => void handleRestartSteam()}
              className="liquid-btn-primary gel-interactive inline-flex items-center gap-2 rounded-[16px] px-4 py-2.5 text-[13px] font-semibold disabled:opacity-55"
            >
              <RotateCcw
                className={`h-4 w-4 ${busySteam ? "animate-spin" : ""}`}
              />
              <span>Mulai Ulang Steam</span>
            </button>
          </div>
        </div>
      </GlassCard>

      {/* Metrics Row */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <GlassCard className="p-5">
          <div className="flex items-center justify-between text-[12px] font-medium text-white/60">
            <span>Status Langganan</span>
            {isVip ? (
              <Crown className="h-4 w-4 text-[#FFD680]" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-sky-300" />
            )}
          </div>
          <div
            className={`mt-2 text-[20px] font-semibold tracking-[-0.02em] tabular-nums ${
              isVip ? "text-[#FFD680]" : "text-white"
            }`}
          >
            {isVip
              ? formatVipDurationShort(
                  liveVipRemainingSecs,
                  snapshot.status.is_permanent_vip
                )
              : "Regular Crystal"}
          </div>
          <p className="mt-1 text-[12px] text-white/55">
            {isVip
              ? snapshot.status.vip_code
                ? `Kode: ${snapshot.status.vip_code}`
                : "Sinkron otomatis tiap 60 detik"
              : `${snapshot.unlocked_game_ids.length} game terbuka di PC ini`}
          </p>
        </GlassCard>

        <GlassCard className="p-5">
          <div className="flex items-center justify-between text-[12px] font-medium text-white/60">
            <span>{isVip ? "Kuota Harian VVIP" : "Game Terpasang di Steam"}</span>
            {isVip ? (
              <Gauge className="h-4 w-4 text-amber-300" />
            ) : (
              <Gamepad2 className="h-4 w-4 text-sky-300" />
            )}
          </div>
          <div className="mt-2 text-[20px] font-semibold tracking-[-0.02em] text-white tabular-nums">
            {isVip
              ? `${dailyUsed} / ${dailyLimit}`
              : `${steam.installed_game_count} Game`}
          </div>
          <p className="mt-1 text-[12px] text-white/55 tabular-nums">
            {isVip
              ? `Sisa ${dailyRemaining} hari ini • Reset ${formatResetCountdown(liveResetInSecs)}`
              : `${snapshot.status.games_added_count} tercatat di server JGS`}
          </p>
        </GlassCard>

        <GlassCard className="p-5">
          <div className="flex items-center justify-between text-[12px] font-medium text-white/60">
            <span>HWID Perangkat</span>
            <button
              type="button"
              onClick={() => void handleCopyHwid()}
              className="gel-interactive inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white/85 hover:bg-white/18"
            >
              {copiedHwid ? (
                <>
                  <Check className="h-3 w-3 text-emerald-300" />
                  <span>Tersalin</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Salin</span>
                </>
              )}
            </button>
          </div>
          <div className="mt-2.5 truncate font-mono text-[13.5px] font-medium text-white/90">
            {shortenHwid(snapshot.hwid)}
          </div>
          <p className="mt-1.5 text-[12px] text-white/55">
            {snapshot.online_synced
              ? "Terhubung ke server Supabase JGS"
              : "Menunggu sinkronisasi server…"}
          </p>
        </GlassCard>
      </div>
    </div>
  );
};
