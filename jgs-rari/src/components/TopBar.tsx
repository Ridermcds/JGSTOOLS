import React, { useState } from "react";
import {
  ArrowDownToLine,
  Crown,
  Gauge,
  Maximize2,
  Minimize2,
  Minus,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import {
  closeAppWindow,
  minimizeAppWindow,
  toggleMaximizeAppWindow,
} from "../lib/tauriApi";
import {
  formatResetCountdown,
  formatVipDurationShort,
} from "../lib/formatters";
import { useSpecularSheen } from "../hooks/useSpecularSheen";
import type {
  ClientStatusSnapshot,
  NavTabId,
  UpdateCheckResult,
} from "../types/app";

const TAB_TITLES: Record<NavTabId, { title: string; subtitle: string }> = {
  home: {
    title: "Beranda",
    subtitle: "Ringkasan perangkat, status akses, dan kontrol cepat",
  },
  "add-game": {
    title: "Tambah Game",
    subtitle: "Aktivasi kode redeem dan pencarian katalog Steam",
  },
  "my-games": {
    title: "Game Saya",
    subtitle: "Daftar game dan DLC yang terhubung di perangkat ini",
  },
  fixes: {
    title: "Perbaikan & Bantuan",
    subtitle: "Diagnostik cepat, bantuan remote aman, dan solusi error",
  },
  plugin: {
    title: "Plugin JGS VVIP",
    subtitle: "Manajer plugin Steam & catatan DRM khusus member VVIP",
  },
  downloads: {
    title: "Unduhan",
    subtitle: "Antrean unduhan manifest & paket alat Steam",
  },
  settings: {
    title: "Pengaturan",
    subtitle: "Tampilan Liquid Glass, baki sistem, dan info aplikasi",
  },
  admin: {
    title: "Panel Admin",
    subtitle: "Kendali internal admin build — Joshua Gaming Shop",
  },
};

interface TopBarProps {
  activeTab: NavTabId;
  snapshot: ClientStatusSnapshot;
  liveVipRemainingSecs: number;
  liveResetInSecs: number;
  isSyncing: boolean;
  optionalUpdate: UpdateCheckResult | null;
  onRefreshStatus: () => void;
  onOpenUpdateModal: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  snapshot,
  liveVipRemainingSecs,
  liveResetInSecs,
  isSyncing,
  optionalUpdate,
  onRefreshStatus,
  onOpenUpdateModal,
}) => {
  const [isMaximized, setIsMaximized] = useState(false);
  const sheen = useSpecularSheen<HTMLDivElement>();

  const meta = TAB_TITLES[activeTab];
  const isVip = snapshot.status.is_vip;
  const dailyUsed = snapshot.status.vip_daily_used;
  const dailyLimit = snapshot.status.vip_daily_limit || 25;

  const handleToggleMaximize = async () => {
    const next = await toggleMaximizeAppWindow();
    setIsMaximized(next);
  };

  return (
    <header
      {...sheen}
      data-tauri-drag-region
      className="liquid-chrome liquid-chrome-refract liquid-sheen flex h-[64px] shrink-0 items-center justify-between gap-3 rounded-[24px] px-5"
    >
      {/* Left: Dynamic Page Title (Draggable region) */}
      <div
        data-tauri-drag-region
        className="relative z-10 flex min-w-0 flex-1 items-center gap-3"
      >
        <div data-tauri-drag-region className="min-w-0">
          <div className="flex items-center gap-2.5" data-tauri-drag-region>
            <h1
              data-tauri-drag-region
              className="truncate text-[17px] font-semibold tracking-[-0.02em] text-[#F5F7FA]"
            >
              {meta.title}
            </h1>
            {snapshot.is_admin_build && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-rose-200 ring-1 ring-inset ring-rose-300/35">
                <ShieldCheck className="h-3 w-3" />
                ADMIN
              </span>
            )}
          </div>
          <p
            data-tauri-drag-region
            className="truncate text-[12px] text-white/55"
          >
            {meta.subtitle}
          </p>
        </div>
      </div>

      {/* Right: Live Status Capsules & Custom Apple-Style Window Controls */}
      <div className="relative z-10 flex shrink-0 items-center gap-2">
        {/* Optional Update Header Pill */}
        {optionalUpdate &&
          optionalUpdate.update_available &&
          !optionalUpdate.is_mandatory && (
            <button
              type="button"
              onClick={onOpenUpdateModal}
              className="gel-interactive inline-flex items-center gap-1.5 rounded-full bg-[#0A84FF]/25 px-3 py-1.5 text-[12px] font-medium text-sky-100 ring-1 ring-inset ring-sky-300/40"
              title="Pembaruan aplikasi tersedia"
            >
              <ArrowDownToLine className="h-3.5 w-3.5 text-sky-300" />
              <span>Update v{optionalUpdate.latest_version}</span>
            </button>
          )}

        {/* JGS VVIP Gilded Header Capsules */}
        {isVip ? (
          <>
            <div
              className="liquid-pill inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold text-amber-100 tabular-nums"
              title={
                snapshot.status.is_permanent_vip
                  ? "Langganan JGS VVIP Permanen aktif"
                  : "Waktu tersisa dihitung menggunakan jam server + monotonic clock"
              }
            >
              <Crown className="h-3.5 w-3.5 text-[#FFD680]" />
              <span>
                JGS VVIP •{" "}
                {formatVipDurationShort(
                  liveVipRemainingSecs,
                  snapshot.status.is_permanent_vip
                )}
              </span>
            </div>

            <div
              className="liquid-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium text-amber-50/90 tabular-nums"
              title={`Reset kuota harian dalam ${formatResetCountdown(liveResetInSecs)}`}
            >
              <Gauge className="h-3.5 w-3.5 text-amber-300" />
              <span>
                Kuota: {dailyUsed}/{dailyLimit}
              </span>
            </div>
          </>
        ) : (
          <div className="liquid-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium text-white/80">
            {snapshot.online_synced ? (
              <>
                <Wifi className="h-3.5 w-3.5 text-emerald-400" />
                <span>Regular Crystal</span>
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5 text-amber-300" />
                <span>Menyambung…</span>
              </>
            )}
          </div>
        )}

        {/* Manual Status Sync Button */}
        <button
          type="button"
          onClick={onRefreshStatus}
          disabled={isSyncing}
          className="liquid-pill gel-interactive flex h-8 w-8 items-center justify-center rounded-full text-white/75 hover:text-white disabled:opacity-50"
          title={
            snapshot.last_synced_wib
              ? `Sinkronisasi ulang status (Terakhir: ${snapshot.last_synced_wib})`
              : "Sinkronisasi ulang status"
          }
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin text-sky-300" : ""}`}
          />
        </button>

        <div className="mx-1 h-5 w-px bg-white/12" />

        {/* Frameless Apple-Inspired Window Controls */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void minimizeAppWindow()}
            aria-label="Kecilkan jendela"
            title="Kecilkan"
            className="gel-interactive flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.08] text-white/75 ring-1 ring-inset ring-white/15 hover:bg-white/[0.16] hover:text-white"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleToggleMaximize()}
            aria-label={isMaximized ? "Kembalikan ukuran" : "Perbesar jendela"}
            title={isMaximized ? "Kembalikan" : "Perbesar"}
            className="gel-interactive flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.08] text-white/75 ring-1 ring-inset ring-white/15 hover:bg-white/[0.16] hover:text-white"
          >
            {isMaximized ? (
              <Minimize2 className="h-3 w-3" />
            ) : (
              <Maximize2 className="h-3 w-3" />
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
            className="gel-interactive flex h-7 w-7 items-center justify-center rounded-full bg-rose-500/20 text-rose-200 ring-1 ring-inset ring-rose-300/30 hover:bg-rose-500/75 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
