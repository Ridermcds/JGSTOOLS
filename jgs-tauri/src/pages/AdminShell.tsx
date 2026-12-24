/**
 * Dedicated Admin-Only Shell for `--features admin-build` (`VITE_ADMIN_BUILD=1`).
 *
 * Strictly skips the Customer splash screen, onboarding stepper, Discord OAuth login,
 * and VVIP launcher. Mounts only when Vite compiles with `VITE_ADMIN_BUILD=1`, and
 * double-checks `getBootstrapState().snapshot.is_admin_build === true` at runtime.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  KeyRound,
  Maximize2,
  Megaphone,
  Minimize2,
  Minus,
  Monitor,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { AmbientBackdrop } from "../components/AmbientBackdrop";
import { LiquidGlassFilters } from "../components/LiquidGlassFilters";
import { ToastStack } from "../components/overlays/ToastStack";
import {
  adminFetchOverview,
  closeAppWindow,
  getBootstrapState,
  isTauriRuntime,
  minimizeAppWindow,
  toggleMaximizeAppWindow,
} from "../lib/tauriApi";
import type { AdminOverview, ToastNotice } from "../types/app";
import { AdminPanel, type AdminTabId } from "./AdminPanel";

type SupabaseConnState = "connecting" | "online" | "offline";

const NAV_ITEMS: Array<{
  key: AdminTabId;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    key: "codes",
    label: "Kode Redeem",
    description: "Buat & kelola kode VVIP / game reguler",
    icon: KeyRound,
  },
  {
    key: "devices",
    label: "Perangkat & HWID",
    description: "Monitoring device, ban, durasi VVIP & log",
    icon: Monitor,
  },
  {
    key: "announcements",
    label: "Pengumuman",
    description: "Siaran pengumuman global ke customer",
    icon: Megaphone,
  },
  {
    key: "updates",
    label: "Update Aplikasi",
    description: "Publikasi rilis & notifikasi update",
    icon: ArrowDownToLine,
  },
];

function nowWibShort(): string {
  return (
    new Date().toLocaleTimeString("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }) + " WIB"
  );
}

export const AdminShell: React.FC = () => {
  const [activeTab, setActiveTab] = useState<AdminTabId>("codes");
  const [appVersion, setAppVersion] = useState("2.0.0");
  const [verifiedAdmin, setVerifiedAdmin] = useState<boolean | null>(
    isTauriRuntime() ? null : true
  );
  const [connState, setConnState] = useState<SupabaseConnState>(
    isTauriRuntime() ? "connecting" : "offline"
  );
  const [connError, setConnError] = useState<string | null>(null);
  const [lastSyncWib, setLastSyncWib] = useState<string | null>(null);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);

  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const toastIdRef = useRef(1);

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

  const refreshConnection = useCallback(async () => {
    if (!isTauriRuntime()) {
      setConnState("offline");
      setConnError("Mode pratinjau browser — perintah Supabase hanya aktif di desktop Admin Build.");
      return;
    }

    setIsRefreshing(true);
    setConnState((prev) => (prev === "online" ? "online" : "connecting"));
    try {
      const res = await adminFetchOverview();
      setOverview(res);
      if (res.admin_configured) {
        setConnState("online");
        setConnError(null);
        setLastSyncWib(nowWibShort());
      } else {
        setConnState("offline");
        setConnError("Kunci rahasia Admin Supabase belum dikonfigurasi pada build ini.");
      }
    } catch (err) {
      setConnState("offline");
      setConnError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;

    let mounted = true;
    void (async () => {
      try {
        const boot = await getBootstrapState();
        if (!mounted) return;
        setAppVersion(boot.snapshot.app_version || "2.0.0");
        const isAdmin = boot.snapshot.is_admin_build === true;
        setVerifiedAdmin(isAdmin);
        if (isAdmin) {
          void refreshConnection();
        }
      } catch (err) {
        if (!mounted) return;
        setVerifiedAdmin(false);
        setConnState("offline");
        setConnError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      mounted = false;
    };
  }, [refreshConnection]);

  const handleToggleMaximize = async () => {
    const next = await toggleMaximizeAppWindow();
    setIsMaximized(next);
  };

  const statusDotClass =
    connState === "online"
      ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]"
      : connState === "connecting"
        ? "bg-amber-300 animate-pulse"
        : "bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.65)]";

  const statusText =
    connState === "online"
      ? "Supabase Online"
      : connState === "connecting"
        ? "Menyambung…"
        : "Supabase Offline";

  const statusTooltip =
    connState === "online"
      ? `Terhubung ke Supabase${lastSyncWib ? ` • Sinkron ${lastSyncWib}` : ""}`
      : connError ?? "Tidak dapat terhubung ke Supabase";

  const currentNav = NAV_ITEMS.find((item) => item.key === activeTab) ?? NAV_ITEMS[0];

  return (
    <div
      data-theme="regular"
      data-reduced-transparency="false"
      className="liquid-window-shell relative flex h-screen w-screen flex-col overflow-hidden rounded-[22px] text-[#F5F7FA]"
    >
      <LiquidGlassFilters />
      <AmbientBackdrop isVip={false} />

      <div className="relative z-10 flex h-full w-full flex-col gap-3 p-3">
        {/* Compact Admin Top Header */}
        <header
          data-tauri-drag-region
          className="liquid-chrome liquid-chrome-refract flex h-[56px] shrink-0 items-center justify-between gap-3 rounded-[20px] px-4"
        >
          <div
            data-tauri-drag-region
            className="relative z-10 flex min-w-0 items-center gap-2.5"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-br from-[#0A84FF]/80 to-indigo-500/80 shadow-inner ring-1 ring-inset ring-white/30">
              <ShieldCheck className="h-4 w-4 text-white" />
            </div>
            <div data-tauri-drag-region className="flex min-w-0 items-center gap-2">
              <h1
                data-tauri-drag-region
                className="truncate text-[15.5px] font-semibold tracking-[-0.01em] text-white"
              >
                JGS Admin Panel
              </h1>
              <span className="hidden rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10.5px] font-medium text-white/70 sm:inline-flex">
                v{appVersion}
              </span>
              <span className="inline-flex items-center rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-rose-200 ring-1 ring-inset ring-rose-300/35">
                ADMIN ONLY
              </span>
            </div>
          </div>

          <div className="relative z-10 flex shrink-0 items-center gap-2">
            {/* Supabase Online Status Indicator */}
            <div
              title={statusTooltip}
              className="liquid-pill inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11.5px] font-medium text-white/85"
            >
              <span className={`h-2 w-2 rounded-full ${statusDotClass}`} />
              <span>{statusText}</span>
            </div>

            <button
              type="button"
              onClick={() => void refreshConnection()}
              disabled={isRefreshing || verifiedAdmin === false}
              title="Periksa ulang koneksi Supabase"
              aria-label="Periksa ulang koneksi Supabase"
              className="liquid-pill gel-interactive flex h-8 w-8 items-center justify-center rounded-full text-white/75 hover:text-white disabled:opacity-45"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin text-sky-300" : ""}`}
              />
            </button>

            <div className="mx-0.5 h-5 w-px bg-white/12" />

            {/* Frameless Window Controls */}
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
                aria-label="Tutup aplikasi"
                title="Keluar dari JGS Admin Panel"
                className="gel-interactive flex h-7 w-7 items-center justify-center rounded-full bg-rose-500/20 text-rose-200 ring-1 ring-inset ring-rose-300/30 hover:bg-rose-500/75 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </header>

        {/* Body: Left Admin Sidebar + Main Scrollable Workspace */}
        <div className="flex min-h-0 flex-1 gap-3">
          <aside className="liquid-chrome flex w-[224px] shrink-0 flex-col rounded-[22px] p-3">
            <div className="mb-2 px-2 pt-1 text-[10.5px] font-semibold tracking-wider text-white/40 uppercase">
              Menu Admin
            </div>
            <nav className="flex-1 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = item.key === activeTab;
                const badgeCount =
                  item.key === "devices"
                    ? overview?.total_devices
                    : item.key === "announcements"
                      ? overview?.active_announcements
                      : undefined;

                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setActiveTab(item.key)}
                    className={`gel-interactive flex w-full items-center justify-between gap-2 rounded-[14px] px-3 py-2.5 text-left text-[13px] font-medium transition-colors ${
                      active
                        ? "liquid-nav-active-pill text-white"
                        : "text-white/65 hover:bg-white/[0.06] hover:text-white"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof badgeCount === "number" && (
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                          active
                            ? "bg-white/20 text-white"
                            : "bg-white/10 text-white/65"
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Compact Overview Footer */}
            <div className="mt-3 rounded-[16px] bg-black/25 p-3 ring-1 ring-inset ring-white/10">
              <div className="mb-2 text-[10.5px] font-semibold tracking-wider text-white/45 uppercase">
                Ringkasan Live
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11.5px]">
                <div>
                  <div className="text-white/45">VVIP Aktif</div>
                  <div className="text-[15px] font-semibold tabular-nums text-[#ffd680]">
                    {overview ? overview.vip_devices : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-white/45">Banned</div>
                  <div className="text-[15px] font-semibold tabular-nums text-[#ff8a82]">
                    {overview ? overview.banned_devices : "—"}
                  </div>
                </div>
                <div className="col-span-2 flex items-center justify-between border-t border-white/10 pt-1.5">
                  <span className="text-white/45">Total Device</span>
                  <span className="font-semibold tabular-nums text-white/85">
                    {overview ? overview.total_devices : "—"}
                  </span>
                </div>
              </div>
              {lastSyncWib && (
                <div className="mt-2 truncate text-[10px] text-white/35">
                  Sinkron: {lastSyncWib}
                </div>
              )}
            </div>
          </aside>

          {/* Main Admin Content Pane */}
          <main className="liquid-scroll relative min-w-0 flex-1 overflow-y-auto pr-1">
            {verifiedAdmin === null ? (
              <div className="liquid-card flex h-full items-center justify-center rounded-[22px] p-8 text-sm text-white/65">
                Memverifikasi build Admin…
              </div>
            ) : verifiedAdmin === false ? (
              <div className="liquid-card flex h-full flex-col items-center justify-center rounded-[22px] p-8 text-center">
                <ShieldCheck className="mb-3 h-10 w-10 text-rose-400" />
                <h2 className="text-[17px] font-semibold text-white">
                  Akses Ditolak
                </h2>
                <p className="mt-1 max-w-[420px] text-[13px] text-white/60">
                  Binary ini tidak dikompilasi dengan fitur <code>admin-build</code>. Jalankan
                  aplikasi JGS Admin Panel resmi untuk mengelola Supabase.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <div>
                    <h2 className="text-[17px] font-semibold text-white">
                      {currentNav.label}
                    </h2>
                    <p className="text-[12px] text-white/50">
                      {currentNav.description}
                    </p>
                  </div>
                </div>
                <AdminPanel
                  activeTab={activeTab}
                  onTabChange={setActiveTab}
                  hideHeader
                  onToast={pushToast}
                />
              </div>
            )}
          </main>
        </div>
      </div>

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};

export default AdminShell;
