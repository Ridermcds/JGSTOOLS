import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Crown,
  Download,
  Info,
  Puzzle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  WifiOff,
} from "lucide-react";
import { GlassCard } from "../components/GlassCard";
import {
  getPluginStatus,
  installOrUpdatePlugin,
  uninstallPlugin,
} from "../lib/tauriApi";
import type { ClientStatusSnapshot, PluginStatusInfo } from "../types/app";

interface PluginViewProps {
  snapshot: ClientStatusSnapshot;
  onToast: (
    kind: "info" | "success" | "warning" | "error",
    title: string,
    desc?: string
  ) => void;
}

export const PluginView: React.FC<PluginViewProps> = ({
  snapshot,
  onToast,
}) => {
  const [status, setStatus] = useState<PluginStatusInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"install" | "uninstall" | null>(
    null
  );

  const loadStatus = async () => {
    setLoading(true);
    setAccessDenied(null);
    try {
      const info = await getPluginStatus();
      setStatus(info);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAccessDenied(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, [snapshot.status.is_vip, snapshot.is_admin_build]);

  const handleInstallOrUpdate = async () => {
    setBusyAction("install");
    try {
      const res = await installOrUpdatePlugin();
      onToast("success", "Plugin Steam Siap!", res.message);
      await loadStatus();
    } catch (err) {
      onToast(
        "error",
        "Gagal Memasang Plugin",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleUninstall = async () => {
    setBusyAction("uninstall");
    try {
      const res = await uninstallPlugin();
      onToast("info", "Plugin Dihapus", res.message);
      await loadStatus();
    } catch (err) {
      onToast(
        "error",
        "Gagal Menghapus Plugin",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusyAction(null);
    }
  };

  if (accessDenied) {
    return (
      <GlassCard className="p-8 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-amber-300" />
        <h2 className="mt-3 text-[18px] font-semibold text-white">
          Fitur Khusus Member JGS VVIP
        </h2>
        <p className="mt-1.5 text-[13px] text-white/68">{accessDenied}</p>
      </GlassCard>
    );
  }

  const isInstalled = Boolean(
    status?.frontend_installed && status?.dll_installed
  );

  return (
    <div className="space-y-4 pb-6">
      {/* VVIP DRM Note Strip */}
      {snapshot.status.is_vip && (
        <div className="rounded-[22px] bg-gradient-to-r from-amber-400/20 via-amber-500/12 to-orange-500/15 p-4 ring-1 ring-inset ring-[#FFD680]/40 shadow-lg shadow-amber-950/25">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-amber-400/20 text-[#FFD680] ring-1 ring-inset ring-amber-300/40">
              <Info className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#FFE5A3]">
                <Crown className="h-3.5 w-3.5" />
                <span>Catatan Penting DRM Khusus Member JGS VVIP</span>
              </div>
              <p className="mt-1 text-[12.5px] leading-relaxed text-amber-50/88">
                Plugin Steam VVIP (<code>winmm.dll</code> / LuaLoader)
                memungkinkan pemasangan game langsung dari halaman Steam Store.
                Namun game baru dengan DRM pihak ketiga ketat (seperti Denuvo)
                tetap memerlukan fix dari tab <strong>Perbaikan</strong>.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Main Plugin Manager Card */}
      <GlassCard className="p-6 ring-1 ring-inset ring-[#FFD680]/30">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-[16px] bg-gradient-to-br from-amber-300/30 to-orange-600/30 text-[#FFD680] ring-1 ring-inset ring-[#FFD680]/45">
              <Puzzle className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-white">
                  Manajer Plugin Steam (LuaLoader)
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/22 px-2.5 py-0.5 text-[10.5px] font-bold tracking-wider text-[#FFD680] ring-1 ring-inset ring-[#FFD680]/45">
                  <Crown className="h-3 w-3" />
                  VVIP
                </span>
              </div>
              <p className="mt-0.5 text-[13px] text-white/62">
                Mengunduh & memverifikasi SHA-256 <code>plugin.zip</code> +{" "}
                <code>winmm.dll</code> langsung dari rilis resmi{" "}
                <code>madoiscool/LTSP</code>.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadStatus()}
            className="liquid-pill gel-interactive inline-flex items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-semibold text-white/90"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Cek Status</span>
          </button>
        </div>

        {/* Status Grid */}
        {loading ? (
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-24 animate-pulse rounded-[18px] bg-white/[0.06]"
              />
            ))}
          </div>
        ) : (
          status && (
            <>
              <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-[18px] bg-black/35 p-4 ring-1 ring-inset ring-white/10">
                  <div className="text-[11.5px] text-white/55">
                    Status Pemasangan
                  </div>
                  <div className="mt-1.5 flex items-center gap-2 text-[15px] font-semibold text-white">
                    {isInstalled ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                        <span className="text-emerald-200">Terpasang</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-4 w-4 text-amber-300" />
                        <span>Belum Terpasang</span>
                      </>
                    )}
                  </div>
                  <div className="mt-1 text-[11.5px] text-white/50">
                    Loader winmm.dll:{" "}
                    {status.dll_installed ? "Ada" : "Belum ada"} • Frontend:{" "}
                    {status.frontend_installed ? "Ada" : "Belum ada"}
                  </div>
                </div>

                <div className="rounded-[18px] bg-black/35 p-4 ring-1 ring-inset ring-white/10">
                  <div className="text-[11.5px] text-white/55">
                    Versi Terpasang
                  </div>
                  <div className="mt-1.5 font-mono text-[16px] font-semibold text-white">
                    {status.installed_tag || "—"}
                  </div>
                  <div className="mt-1 text-[11.5px] text-white/50">
                    {status.update_available
                      ? "Pembaruan tersedia!"
                      : isInstalled
                        ? "Versi terkini"
                        : "Siap dipasang"}
                  </div>
                </div>

                <div className="rounded-[18px] bg-black/35 p-4 ring-1 ring-inset ring-white/10">
                  <div className="text-[11.5px] text-white/55">
                    Versi Rilis Terbaru
                  </div>
                  <div className="mt-1.5 flex items-center gap-2 font-mono text-[16px] font-semibold text-[#FFD680]">
                    {status.offline ? (
                      <>
                        <WifiOff className="h-4 w-4 text-rose-300" />
                        <span className="font-sans text-[13px] text-rose-200">
                          Offline
                        </span>
                      </>
                    ) : (
                      status.latest_tag || "—"
                    )}
                  </div>
                  <div className="mt-1 text-[11.5px] text-white/50">
                    Folder Steam:{" "}
                    {status.steam_found ? "Terdeteksi" : "Belum ditemukan"}
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={busyAction !== null || !status.steam_found}
                  onClick={() => void handleInstallOrUpdate()}
                  className="liquid-btn-primary gel-interactive inline-flex items-center gap-2 rounded-[16px] px-5 py-3 text-[13.5px] font-semibold disabled:opacity-50"
                >
                  <Download
                    className={`h-4 w-4 ${busyAction === "install" ? "animate-bounce" : ""}`}
                  />
                  <span>
                    {busyAction === "install"
                      ? "Mengunduh & Memasang…"
                      : status.update_available
                        ? `Perbarui Plugin ke ${status.latest_tag}`
                        : isInstalled
                          ? "Pasang Ulang / Perbaiki Plugin"
                          : "Pasang Plugin Steam VVIP"}
                  </span>
                </button>

                {isInstalled && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleUninstall()}
                    className="gel-interactive inline-flex items-center gap-2 rounded-[16px] bg-rose-500/18 px-4 py-3 text-[13px] font-semibold text-rose-100 ring-1 ring-inset ring-rose-300/35 hover:bg-rose-500/35 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    <span>
                      {busyAction === "uninstall"
                        ? "Menghapus…"
                        : "Hapus Plugin"}
                    </span>
                  </button>
                )}
              </div>
            </>
          )
        )}
      </GlassCard>
    </div>
  );
};
