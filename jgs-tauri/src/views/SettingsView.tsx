import React, { useState } from "react";
import {
  BellRing,
  Check,
  ClipboardCopy,
  Copy,
  Cpu,
  DownloadCloud,
  Fingerprint,
  FolderOpen,
  HelpCircle,
  Play,
  Power,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { GlassCard } from "../components/GlassCard";
import {
  checkAppVersion,
  copySupportReport,
  copyText,
  ensureStPlugInDir,
  setAutoUpdateApps,
  setCloseToTray,
  setStartWithWindows,
  setSteamPathOverride,
} from "../lib/tauriApi";
import type {
  ClientStatusSnapshot,
  SteamStatusInfo,
  UpdateCheckResult,
} from "../types/app";

interface SettingsViewProps {
  snapshot: ClientStatusSnapshot;
  steam: SteamStatusInfo;
  reducedTransparency: boolean;
  onToggleReducedTransparency: (next: boolean) => void;
  closeToTray: boolean;
  onCloseToTrayChanged: (next: boolean) => void;
  onSteamUpdated: (next: SteamStatusInfo) => void;
  onRefreshStatus: () => void;
  onUpdateChecked: (res: UpdateCheckResult) => void;
  onReplayTour: () => void;
  splashMuted: boolean;
  onToggleSplashMuted: () => void;
  onReplaySplash: () => void;
  onToast: (
    kind: "info" | "success" | "warning" | "error",
    title: string,
    desc?: string
  ) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  snapshot,
  steam,
  reducedTransparency,
  onToggleReducedTransparency,
  closeToTray,
  onCloseToTrayChanged,
  onSteamUpdated,
  onRefreshStatus,
  onUpdateChecked,
  onReplayTour,
  splashMuted,
  onToggleSplashMuted,
  onReplaySplash,
  onToast,
}) => {
  const [copiedHwid, setCopiedHwid] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [startWithWin, setStartWithWin] = useState(snapshot.start_with_windows);
  const [autoUpdate, setAutoUpdate] = useState(snapshot.auto_update_apps);
  const [steamInput, setSteamInput] = useState(steam.steam_path ?? "");
  const [savingSteam, setSavingSteam] = useState(false);

  const handleToggleTray = async () => {
    const next = !closeToTray;
    try {
      const saved = await setCloseToTray(next);
      onCloseToTrayChanged(saved);
      onToast(
        "info",
        saved ? "Tutup ke Baki Sistem Aktif" : "Tutup Langsung Aktif",
        saved
          ? "Menutup jendela akan meminimalkan aplikasi ke System Tray."
          : "Menutup jendela akan langsung mengakhiri aplikasi."
      );
    } catch {
      onCloseToTrayChanged(next);
    }
  };

  const handleToggleStartWithWindows = async () => {
    const next = !startWithWin;
    try {
      const saved = await setStartWithWindows(next);
      setStartWithWin(saved);
      onToast(
        "success",
        saved ? "Startup Windows Aktif" : "Startup Windows Dinonaktifkan",
        saved
          ? "Aplikasi akan dimulai otomatis ke System Tray saat Windows menyala."
          : "Aplikasi tidak lagi dijalankan otomatis saat Windows menyala."
      );
    } catch (err) {
      onToast(
        "warning",
        "Tidak Dapat Mengubah Startup",
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleToggleAutoUpdate = async () => {
    const next = !autoUpdate;
    try {
      const saved = await setAutoUpdateApps(next);
      setAutoUpdate(saved);
      onToast(
        "info",
        saved ? "Auto-Update Game Aktif" : "Auto-Update Game Nonaktif",
        saved
          ? "Pin versi manifest akan dikomentari agar Steam otomatis memperbarui game."
          : "Manifest game dipasang sesuai versi tetap (pinned)."
      );
    } catch {
      setAutoUpdate(next);
    }
  };

  const handleSaveSteamPath = async (overrideVal: string | null) => {
    setSavingSteam(true);
    try {
      const info = await setSteamPathOverride(overrideVal);
      onSteamUpdated(info);
      setSteamInput(info.steam_path ?? "");
      onToast(
        info.is_valid ? "success" : "warning",
        info.is_valid ? "Folder Steam Disimpan" : "Folder Disimpan (steam.exe belum terlihat)",
        info.steam_path || "Deteksi otomatis Steam aktif."
      );
    } catch (err) {
      onToast(
        "error",
        "Folder Steam Tidak Valid",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setSavingSteam(false);
    }
  };

  const handleEnsureStPlugIn = async () => {
    try {
      const info = await ensureStPlugInDir();
      onSteamUpdated(info);
      onToast(
        "success",
        "Folder stplug-in Siap",
        info.stplug_in_dir || "Folder config/stplug-in berhasil dibuat."
      );
    } catch (err) {
      onToast(
        "error",
        "Gagal Membuat Folder stplug-in",
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleCopyHwid = async () => {
    try {
      await copyText(snapshot.hwid);
      setCopiedHwid(true);
      onToast("success", "HWID Tersalin", "ID perangkat berhasil disalin.");
      setTimeout(() => setCopiedHwid(false), 2000);
    } catch {
      onToast("error", "Gagal menyalin HWID");
    }
  };

  const handleCopySupportReport = async () => {
    try {
      await copySupportReport();
      setCopiedReport(true);
      onToast(
        "success",
        "Laporan Error Tersalin",
        "Laporan diagnostik lengkap (termasuk Status Steam) siap ditempel di chat Shopee JGS."
      );
      setTimeout(() => setCopiedReport(false), 2500);
    } catch (err) {
      onToast(
        "error",
        "Gagal Menyalin Laporan",
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const res = await checkAppVersion();
      onUpdateChecked(res);
      if (res.update_available) {
        onToast(
          "info",
          `Versi Baru v${res.latest_version} Tersedia`,
          "Silakan perbarui aplikasi untuk fitur & keamanan terbaru."
        );
      } else {
        onToast(
          "success",
          "Aplikasi Sudah Terbaru",
          `Anda menggunakan Project B Unlocker v${res.current_version}.`
        );
      }
    } catch (err) {
      onToast(
        "warning",
        "Gagal Mengecek Pembaruan",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Appearance, GPU Saver & System Behavior */}
      <GlassCard className="p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-sky-300" />
            <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-white">
              Tampilan, Performa & Perilaku Sistem
            </h2>
          </div>

          <button
            type="button"
            onClick={onReplayTour}
            className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold text-white/90"
          >
            <HelpCircle className="h-3.5 w-3.5 text-sky-300" />
            <span>Ulangi Tur Interaktif (5 Langkah)</span>
          </button>
        </div>

        <div className="mt-4 divide-y divide-white/10">
          {/* Mode Hemat GPU (Default OFF) */}
          <div className="flex items-center justify-between gap-4 py-3.5 first:pt-1">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-white/[0.06] text-sky-200 ring-1 ring-inset ring-white/15">
                <Cpu className="h-4 w-4" />
              </div>
              <div>
                <div className="text-[14px] font-semibold text-white">
                  Kurangi Transparansi (Mode Hemat GPU)
                </div>
                <p className="mt-0.5 text-[12.5px] leading-relaxed text-white/60">
                  Nonaktifkan efek refraksi optik & blur kaca berat pada PC
                  dengan GPU ringan. Default nonaktif agar Apple Liquid Glass
                  tampil penuh.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={reducedTransparency}
              onToggle={() => onToggleReducedTransparency(!reducedTransparency)}
            />
          </div>

          {/* Close to System Tray (Default ON) */}
          <div className="flex items-center justify-between gap-4 py-3.5">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-white/[0.06] text-emerald-200 ring-1 ring-inset ring-white/15">
                <BellRing className="h-4 w-4" />
              </div>
              <div>
                <div className="text-[14px] font-semibold text-white">
                  Tutup ke Baki Sistem (System Tray)
                </div>
                <p className="mt-0.5 text-[12.5px] leading-relaxed text-white/60">
                  Aplikasi tetap aktif ringan di System Tray Windows agar Anda
                  tetap menerima notifikasi Pengumuman Global JGS.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={closeToTray}
              accent="emerald"
              onToggle={() => void handleToggleTray()}
            />
          </div>

          {/* Deferred Start with Windows */}
          <div className="flex items-center justify-between gap-4 py-3.5">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-white/[0.06] text-amber-200 ring-1 ring-inset ring-white/15">
                <Power className="h-4 w-4" />
              </div>
              <div>
                <div className="text-[14px] font-semibold text-white">
                  Jalankan Otomatis Saat Windows Menyala
                </div>
                <p className="mt-0.5 text-[12.5px] leading-relaxed text-white/60">
                  Didaftarkan secara aman setelah aktivasi kode / selesai
                  onboarding (ramah Windows Defender).
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={startWithWin}
              onToggle={() => void handleToggleStartWithWindows()}
            />
          </div>

          {/* Auto Update Apps */}
          <div className="flex items-center justify-between gap-4 py-3.5">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-white/[0.06] text-sky-200 ring-1 ring-inset ring-white/15">
                <RefreshCw className="h-4 w-4" />
              </div>
              <div>
                <div className="text-[14px] font-semibold text-white">
                  Auto-Update Game Steam
                </div>
                <p className="mt-0.5 text-[12.5px] leading-relaxed text-white/60">
                  Mengomentari baris <code>setManifestid</code> saat memasang
                  game normal agar Steam selalu mengunduh versi terbaru (tidak
                  memengaruhi manifest Fix yang terkunci).
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={autoUpdate}
              onToggle={() => void handleToggleAutoUpdate()}
            />
          </div>

          {/* Startup Intro Sound */}
          <div className="flex items-center justify-between gap-4 py-3.5 last:pb-1">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-white/[0.06] text-violet-200 ring-1 ring-inset ring-white/15">
                {splashMuted ? (
                  <VolumeX className="h-4 w-4 text-white/60" />
                ) : (
                  <Volume2 className="h-4 w-4 text-[#C6A7FF]" />
                )}
              </div>
              <div>
                <div className="text-[14px] font-semibold text-white">
                  Suara Intro Startup
                </div>
                <p className="mt-0.5 text-[12.5px] leading-relaxed text-white/60">
                  Putar efek suara sinematik tersinkronisasi saat animasi
                  pembuka Joshua Gaming Shop ditampilkan (Reguler & VVIP).
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2.5">
              <button
                type="button"
                onClick={onReplaySplash}
                className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold text-white/90"
              >
                <Play className="h-3 w-3 text-[#C6A7FF]" />
                <span>Putar Intro</span>
              </button>
              <ToggleSwitch
                checked={!splashMuted}
                onToggle={onToggleSplashMuted}
              />
            </div>
          </div>
        </div>
      </GlassCard>

      {/* Steam Folder Detection & Manual Override */}
      <GlassCard className="p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FolderOpen className="h-4 w-4 text-sky-300" />
            <h3 className="text-[15.5px] font-semibold tracking-[-0.01em] text-white">
              Folder Instalasi Steam
            </h3>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
              steam.is_valid
                ? "bg-emerald-500/18 text-emerald-200 ring-emerald-300/35"
                : "bg-amber-400/20 text-[#FFD680] ring-amber-300/35"
            }`}
          >
            {steam.is_valid ? "Terdeteksi Valid" : "Belum Ditemukan"}
          </span>
        </div>

        <p className="mt-1.5 text-[12.5px] text-white/60">
          Otomatis membaca registry Windows (
          <code>HKCU\Software\Valve\Steam</code>). Anda bisa menentukan path
          manual di bawah bila Steam terpasang di drive lain.
        </p>

        <div className="mt-3.5 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={steamInput}
            onChange={(e) => setSteamInput(e.target.value)}
            placeholder="Contoh: C:\Program Files (x86)\Steam"
            className="liquid-input flex-1 rounded-[14px] px-3.5 py-2.5 font-mono text-[12.5px] text-white placeholder:text-white/35"
          />
          <button
            type="button"
            disabled={savingSteam}
            onClick={() => void handleSaveSteamPath(steamInput)}
            className="liquid-btn-primary gel-interactive rounded-[14px] px-4 py-2.5 text-[12.5px] font-semibold disabled:opacity-55"
          >
            Simpan Path
          </button>
          {steam.is_overridden && (
            <button
              type="button"
              disabled={savingSteam}
              onClick={() => void handleSaveSteamPath(null)}
              className="liquid-pill gel-interactive rounded-[14px] px-3.5 py-2.5 text-[12.5px] font-semibold text-white/85"
            >
              Reset Otomatis
            </button>
          )}
        </div>

        {steam.is_valid && !steam.stplug_in_exists && (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-[14px] bg-amber-400/12 px-3.5 py-2.5 text-[12px] text-amber-100 ring-1 ring-inset ring-amber-300/30">
            <span>
              Folder <code>config/stplug-in</code> belum dibuat di Steam Anda.
            </span>
            <button
              type="button"
              onClick={() => void handleEnsureStPlugIn()}
              className="gel-interactive rounded-full bg-amber-400/25 px-3 py-1 font-semibold text-[#FFE5A3]"
            >
              Buat Otomatis
            </button>
          </div>
        )}
      </GlassCard>

      {/* Device Identity & Diagnostics */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <GlassCard className="p-5">
          <div className="flex items-center gap-2.5">
            <Fingerprint className="h-4 w-4 text-sky-300" />
            <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-white">
              Identitas Perangkat (HWID)
            </h3>
          </div>
          <div className="mt-3 rounded-[14px] bg-black/35 p-3 ring-1 ring-inset ring-white/12">
            <code className="selectable block break-all font-mono text-[11.5px] text-white/85">
              {snapshot.hwid}
            </code>
          </div>
          <div className="mt-3.5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCopyHwid()}
              className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-[14px] px-3.5 py-2 text-[12.5px] font-semibold text-white"
            >
              {copiedHwid ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-300" />
                  <span>HWID Tersalin</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Salin HWID</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onRefreshStatus}
              className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-[14px] px-3.5 py-2 text-[12.5px] font-semibold text-white/90"
            >
              <RefreshCw className="h-3.5 w-3.5 text-sky-300" />
              <span>Sinkronkan Status</span>
            </button>
          </div>
        </GlassCard>

        <GlassCard className="p-5">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-4 w-4 text-emerald-300" />
            <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-white">
              Diagnostik & Pembaruan Aplikasi
            </h3>
          </div>
          <div className="mt-3 space-y-1.5 rounded-[14px] bg-black/30 p-3 text-[12px] text-white/75 ring-1 ring-inset ring-white/10">
            <div className="flex justify-between">
              <span className="text-white/50">Versi Aplikasi</span>
              <span className="font-semibold text-white tabular-nums">
                v{snapshot.app_version} (Rust + Tauri v2)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-white/50">Edisi Build</span>
              <span className="font-semibold text-white">
                {snapshot.is_admin_build ? "Admin Build" : "Customer Build"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-white/50">Sinkronisasi Terakhir</span>
              <span className="font-medium text-white/90 tabular-nums">
                {snapshot.last_synced_wib || "Menunggu server…"}
              </span>
            </div>
          </div>

          <div className="mt-3.5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCopySupportReport()}
              className="liquid-btn-primary gel-interactive inline-flex items-center gap-1.5 rounded-[14px] px-3.5 py-2 text-[12.5px] font-semibold"
            >
              {copiedReport ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Laporan Tersalin</span>
                </>
              ) : (
                <>
                  <ClipboardCopy className="h-3.5 w-3.5" />
                  <span>Salin Laporan Error</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={checkingUpdate}
              onClick={() => void handleCheckUpdate()}
              className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-[14px] px-3.5 py-2 text-[12.5px] font-semibold text-white disabled:opacity-50"
            >
              <DownloadCloud
                className={`h-3.5 w-3.5 text-sky-300 ${
                  checkingUpdate ? "animate-pulse" : ""
                }`}
              />
              <span>{checkingUpdate ? "Memeriksa…" : "Cek Pembaruan"}</span>
            </button>
          </div>
        </GlassCard>
      </div>
    </div>
  );
};

const ToggleSwitch: React.FC<{
  checked: boolean;
  accent?: "blue" | "emerald";
  onToggle: () => void;
}> = ({ checked, accent = "blue", onToggle }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={onToggle}
    className={`relative h-7 w-12 shrink-0 rounded-full p-0.5 transition-colors duration-300 ${
      checked
        ? accent === "emerald"
          ? "bg-emerald-500 shadow-inner shadow-emerald-950/50"
          : "bg-[#0A84FF] shadow-inner shadow-sky-950/50"
        : "bg-white/15 ring-1 ring-inset ring-white/20"
    }`}
  >
    <span
      className={`block h-6 w-6 rounded-full bg-white shadow-md transition-transform duration-300 ${
        checked ? "translate-x-5" : "translate-x-0"
      }`}
    />
  </button>
);
