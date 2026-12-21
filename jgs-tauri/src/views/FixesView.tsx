import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileCode2,
  Headphones,
  LifeBuoy,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingBag,
  Terminal,
  Undo2,
  Wrench,
  X,
} from "lucide-react";
import { GlassCard } from "../components/GlassCard";
import {
  copySupportReport,
  getDiagnosticLogs,
  getGameFixes,
  installGameFix,
  listFixGames,
  openExternalUrl,
  restartSteam,
  revertGameFix,
  SHOPEE_JGS_URL,
} from "../lib/tauriApi";
import type {
  DiagnosticEntry,
  FixGameListingItem,
  FixTag,
  GameFixDetailItem,
} from "../types/app";

interface FixesViewProps {
  onOpenRemoteAssist: () => void;
  onToast: (
    kind: "info" | "success" | "warning" | "error",
    title: string,
    desc?: string
  ) => void;
}

export const FixesView: React.FC<FixesViewProps> = ({
  onOpenRemoteAssist,
  onToast,
}) => {
  const [games, setGames] = useState<FixGameListingItem[]>([]);
  const [tags, setTags] = useState<FixTag[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [searchText, setSearchText] = useState("");
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);
  const [myGamesOnly, setMyGamesOnly] = useState(false);

  const [activeGame, setActiveGame] = useState<FixGameListingItem | null>(null);
  const [fixes, setFixes] = useState<GameFixDetailItem[]>([]);
  const [loadingFixes, setLoadingFixes] = useState(false);
  const [installDir, setInstallDir] = useState<string | null>(null);
  const [busyFixKey, setBusyFixKey] = useState<string | null>(null);

  const [logs, setLogs] = useState<DiagnosticEntry[]>([]);
  const [copiedReport, setCopiedReport] = useState(false);
  const [reportPreview, setReportPreview] = useState<string | null>(null);
  const [busySteam, setBusySteam] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  const loadListings = async () => {
    setLoadingList(true);
    setListError(null);
    try {
      const data = await listFixGames();
      setGames(data.games);
      setTags(data.tags);
    } catch (err) {
      setListError(
        err instanceof Error
          ? err.message
          : "Koneksi ke server sedang lambat atau terputus. Coba lagi sebentar."
      );
    } finally {
      setLoadingList(false);
    }
  };

  const loadLogs = async () => {
    try {
      const items = await getDiagnosticLogs();
      setLogs(items);
    } catch {
      // Ignore outside Tauri runtime
    }
  };

  useEffect(() => {
    void loadListings();
    void loadLogs();
  }, []);

  const filteredGames = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return games.filter((g) => {
      if (myGamesOnly && !g.is_in_library) return false;
      if (selectedTagId && !g.tags.some((t) => t.id === selectedTagId)) {
        return false;
      }
      if (q && !g.name.toLowerCase().includes(q) && !g.app_id.includes(q)) {
        return false;
      }
      return true;
    });
  }, [games, searchText, selectedTagId, myGamesOnly]);

  const openGameDetail = async (game: FixGameListingItem) => {
    setActiveGame(game);
    setFixes([]);
    setInstallDir(null);
    setLoadingFixes(true);
    try {
      const appId = Number(game.app_id);
      const data = await getGameFixes(appId);
      setFixes(data.fixes);
      setInstallDir(data.install_dir);
    } catch (err) {
      onToast(
        "warning",
        "Gagal Memuat Detail Perbaikan",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setLoadingFixes(false);
    }
  };

  const handleInstallFixSlot = async (
    fix: GameFixDetailItem,
    slot: "manifest" | "fix"
  ) => {
    if (!activeGame) return;
    const key = `${fix.id}:${slot}`;
    setBusyFixKey(key);
    try {
      const appId = Number(activeGame.app_id);
      const res = await installGameFix(
        appId,
        activeGame.name,
        fix.id,
        fix.title,
        slot
      );
      onToast("success", "Perbaikan Berhasil Diterapkan", res.message);
      await openGameDetail(activeGame);
    } catch (err) {
      onToast(
        "error",
        "Gagal Menerapkan Perbaikan",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusyFixKey(null);
    }
  };

  const handleRevertFix = async (fix: GameFixDetailItem) => {
    if (!activeGame) return;
    const key = `${fix.id}:revert`;
    setBusyFixKey(key);
    try {
      const msg = await revertGameFix(Number(activeGame.app_id), fix.id);
      onToast("success", "Perbaikan Dibatalkan", msg);
      await openGameDetail(activeGame);
    } catch (err) {
      onToast(
        "error",
        "Gagal Membatalkan Perbaikan",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setBusyFixKey(null);
    }
  };

  const handleCopyReport = async () => {
    try {
      const report = await copySupportReport();
      setReportPreview(report);
      setCopiedReport(true);
      onToast(
        "success",
        "Laporan Error Tersalin",
        "Laporan diagnostik lengkap (termasuk Status & Folder Steam, tanpa kunci rahasia) sudah disalin ke clipboard."
      );
      setTimeout(() => setCopiedReport(false), 2600);
      void loadLogs();
    } catch (err) {
      onToast(
        "error",
        "Gagal Menyalin Laporan",
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  const handleShopeeSupport = async () => {
    try {
      await openExternalUrl(SHOPEE_JGS_URL);
    } catch (err) {
      onToast(
        "error",
        "Gagal Membuka Shopee JGS",
        err instanceof Error ? err.message : String(err)
      );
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
      {/* 1. Preserved Prominent Top Liquid Glass Troubleshooting Card */}
      <GlassCard className="p-5 ring-1 ring-inset ring-sky-300/25">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full bg-sky-400/15 px-3 py-1 text-[11.5px] font-semibold text-sky-200 ring-1 ring-inset ring-sky-300/30">
              <LifeBuoy className="h-3.5 w-3.5" />
              <span>Pusat Solusi Cepat JGS</span>
            </div>
            <h2 className="mt-2.5 text-[20px] font-semibold tracking-[-0.02em] text-[#F5F7FA]">
              Game Tidak Bisa Dijalankan atau Error? Cek di Sini Dulu!
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-white/68">
              Salin laporan diagnostik resmi (termasuk status Steam otomatis,
              tanpa API key), minta Bantuan Remote aman via RustDesk/Quick
              Assist, atau pasang perbaikan DRM/online-fix langsung di bawah.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2 lg:min-w-[230px] lg:flex-col">
            <button
              type="button"
              onClick={() => void handleCopyReport()}
              className="liquid-btn-primary gel-interactive inline-flex items-center justify-center gap-2 rounded-[14px] px-4 py-2 text-[13px] font-semibold"
            >
              {copiedReport ? (
                <>
                  <Check className="h-4 w-4" />
                  <span>Laporan Tersalin!</span>
                </>
              ) : (
                <>
                  <ClipboardCopy className="h-4 w-4" />
                  <span>Salin Laporan Error</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenRemoteAssist}
              className="liquid-pill gel-interactive inline-flex items-center justify-center gap-2 rounded-[14px] px-4 py-2 text-[13px] font-semibold text-white"
            >
              <Headphones className="h-4 w-4 text-sky-300" />
              <span>Bantuan Remote (RustDesk)</span>
            </button>

            <button
              type="button"
              onClick={() => void handleShopeeSupport()}
              className="liquid-btn-shopee gel-interactive inline-flex items-center justify-center gap-2 rounded-[14px] px-4 py-2 text-[13px] font-semibold"
            >
              <ShoppingBag className="h-4 w-4" />
              <span>Hubungi Admin (Shopee JGS)</span>
            </button>
          </div>
        </div>

        {reportPreview && (
          <div className="mt-4 rounded-[16px] bg-black/40 p-3.5 ring-1 ring-inset ring-white/12">
            <div className="mb-1.5 flex items-center justify-between text-[11.5px] text-white/60">
              <span>Pratinjau Laporan Diagnostik (Aman — Bebas API Key)</span>
              <button
                type="button"
                onClick={() => setReportPreview(null)}
                className="text-sky-300 hover:underline"
              >
                Sembunyikan
              </button>
            </div>
            <pre className="selectable max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11.5px] leading-relaxed text-emerald-100/90">
              {reportPreview}
            </pre>
          </div>
        )}
      </GlassCard>

      {/* 2. Live Searchable Game Fixes Catalog */}
      <GlassCard sheen={false} className="p-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-2.5">
            <Wrench className="h-5 w-5 text-sky-300" />
            <div>
              <h3 className="text-[16.5px] font-semibold tracking-[-0.02em] text-white">
                Daftar Perbaikan Game & DRM ({filteredGames.length})
              </h3>
              <p className="text-[12px] text-white/58">
                Klik game untuk melihat pilihan Manifest terkunci & file Fix
                (dilengkapi backup otomatis).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busySteam}
              onClick={() => void handleRestartSteam()}
              className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold text-white/90"
            >
              <RotateCcw
                className={`h-3.5 w-3.5 ${busySteam ? "animate-spin" : ""}`}
              />
              <span>Mulai Ulang Steam</span>
            </button>
            <button
              type="button"
              onClick={() => void loadListings()}
              disabled={loadingList}
              className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold text-white/90"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingList ? "animate-spin" : ""}`}
              />
              <span>Muat Ulang</span>
            </button>
          </div>
        </div>

        {/* Search + Tag Filters */}
        <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-white/45" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Cari game yang punya Perbaikan (nama atau AppID)..."
              className="liquid-input w-full rounded-[14px] py-2.5 pr-4 pl-10 text-[13px] text-white placeholder:text-white/38"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              setMyGamesOnly((v) => !v);
              setSelectedTagId(null);
            }}
            className={`gel-interactive shrink-0 rounded-[14px] px-3.5 py-2.5 text-[12.5px] font-semibold ring-1 ring-inset transition-colors ${
              myGamesOnly
                ? "bg-[#0A84FF]/30 text-white ring-sky-300/50"
                : "bg-white/[0.06] text-white/75 ring-white/14 hover:text-white"
            }`}
          >
            Game Saya Saja
          </button>
        </div>

        {tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {tags.map((tag) => {
              const active = selectedTagId === tag.id;
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => {
                    setMyGamesOnly(false);
                    setSelectedTagId(active ? null : tag.id);
                  }}
                  className={`rounded-full px-3 py-1 text-[11.5px] font-medium transition-colors ${
                    active
                      ? "bg-[#0A84FF]/32 text-white ring-1 ring-inset ring-sky-300/55"
                      : "bg-white/[0.06] text-white/70 hover:bg-white/[0.12] hover:text-white"
                  }`}
                >
                  {tag.name}
                </button>
              );
            })}
          </div>
        )}

        {/* Results / Loading Shimmer / Resilient ISP Error */}
        <div className="mt-4">
          {loadingList ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="h-36 animate-pulse rounded-[18px] bg-white/[0.05]"
                />
              ))}
            </div>
          ) : listError ? (
            <div className="rounded-[18px] bg-rose-500/12 p-4 ring-1 ring-inset ring-rose-300/25">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                <div>
                  <div className="text-[13.5px] font-semibold text-rose-100">
                    Koneksi ke server sedang lambat atau terputus...
                  </div>
                  <p className="mt-1 text-[12.5px] text-rose-100/80">
                    {listError}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void loadListings()}
                      className="liquid-btn-primary gel-interactive inline-flex items-center gap-1.5 rounded-[12px] px-3.5 py-1.5 text-[12px] font-semibold"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Coba Lagi</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyReport()}
                      className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-[12px] px-3.5 py-1.5 text-[12px] font-semibold text-white"
                    >
                      <ClipboardCopy className="h-3.5 w-3.5" />
                      <span>Salin Laporan Error</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : filteredGames.length === 0 ? (
            <div className="rounded-[18px] bg-black/25 p-8 text-center text-[13px] text-white/55 ring-1 ring-inset ring-white/10">
              Tidak ada perbaikan ditemukan untuk filter saat ini.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {filteredGames.slice(0, 36).map((game) => (
                <button
                  key={game.app_id}
                  type="button"
                  onClick={() => void openGameDetail(game)}
                  className="gel-interactive group overflow-hidden rounded-[18px] bg-black/35 text-left ring-1 ring-inset ring-white/12 hover:ring-sky-300/45"
                >
                  <div className="relative h-28 w-full overflow-hidden">
                    <img
                      src={game.header_image}
                      alt={game.name}
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <span className="absolute top-2 right-2 rounded-full bg-black/70 px-2.5 py-0.5 text-[10.5px] font-semibold text-sky-200 backdrop-blur-md">
                      {game.fix_count} Fix
                    </span>
                    {game.is_in_library && (
                      <span className="absolute top-2 left-2 rounded-full bg-emerald-500/85 px-2 py-0.5 text-[10px] font-bold text-white">
                        Di Pustaka
                      </span>
                    )}
                  </div>
                  <div className="p-3">
                    <div className="truncate text-[13.5px] font-semibold text-white">
                      {game.name}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[11px] text-white/50">
                      <span className="font-mono">AppID {game.app_id}</span>
                      <span className="truncate pl-2">
                        {game.tags.map((t) => t.name).join(" • ")}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </GlassCard>

      {/* 3. Collapsible Sanitized Diagnostic Logs */}
      <GlassCard sheen={false} className="p-4">
        <button
          type="button"
          onClick={() => {
            setShowLogs((v) => !v);
            void loadLogs();
          }}
          className="flex w-full items-center justify-between text-left"
        >
          <span className="flex items-center gap-2 text-[13.5px] font-semibold text-white/90">
            <Terminal className="h-4 w-4 text-sky-300" />
            <span>Catatan Diagnostik Sesi Ini ({logs.length}/20)</span>
          </span>
          <span className="text-[12px] text-sky-300">
            {showLogs ? "Sembunyikan" : "Tampilkan"}
          </span>
        </button>

        {showLogs && (
          <div className="mt-3 rounded-[14px] bg-black/35 p-3 ring-1 ring-inset ring-white/10">
            {logs.length === 0 ? (
              <p className="text-[12px] text-white/50">
                Tidak ada error atau peringatan pada sesi ini.
              </p>
            ) : (
              <div className="max-h-44 space-y-1.5 overflow-y-auto font-mono text-[11.5px]">
                {logs.map((entry, idx) => (
                  <div
                    key={`${entry.timestamp_wib}-${idx}`}
                    className="flex flex-wrap items-baseline gap-2 rounded-[8px] bg-white/[0.03] px-2 py-1"
                  >
                    <span className="text-white/45">[{entry.timestamp_wib}]</span>
                    <span
                      className={`rounded px-1.5 text-[10px] font-bold ${
                        entry.level === "ERROR"
                          ? "bg-rose-500/25 text-rose-200"
                          : "bg-amber-400/20 text-amber-200"
                      }`}
                    >
                      {entry.level}
                    </span>
                    <span className="text-sky-300/85">[{entry.source}]</span>
                    <span className="selectable text-white/85">
                      {entry.message}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </GlassCard>

      {/* Per-Game Fix Detail Modal */}
      <AnimatePresence>
        {activeGame && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[73] flex items-center justify-center bg-black/62 p-6 backdrop-blur-md"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              transition={{ type: "spring", stiffness: 380, damping: 28 }}
              className="liquid-modal liquid-chrome-refract flex max-h-[82vh] w-full max-w-[640px] flex-col rounded-[28px] p-6 ring-1 ring-inset ring-sky-300/35"
            >
              <div className="relative z-10 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <img
                    src={activeGame.header_image}
                    alt={activeGame.name}
                    className="h-14 w-28 rounded-[12px] object-cover ring-1 ring-white/20"
                  />
                  <div>
                    <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-white">
                      {activeGame.name}
                    </h3>
                    <div className="text-[12px] text-white/60">
                      AppID {activeGame.app_id} •{" "}
                      {installDir
                        ? "Game terpasang di disk"
                        : "Belum terunduh di folder Steam (Manifest tetap bisa dipasang)"}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveGame(null)}
                  className="gel-interactive flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/70 hover:bg-white/20 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="liquid-scroll relative z-10 mt-4 flex-1 space-y-3 overflow-y-auto pr-1">
                {loadingFixes ? (
                  <div className="space-y-2.5">
                    {[0, 1].map((i) => (
                      <div
                        key={i}
                        className="h-24 animate-pulse rounded-[18px] bg-white/[0.06]"
                      />
                    ))}
                  </div>
                ) : fixes.length === 0 ? (
                  <div className="rounded-[18px] bg-black/30 p-6 text-center text-[13px] text-white/60">
                    Belum ada paket Perbaikan tersedia untuk game ini.
                  </div>
                ) : (
                  fixes.map((fix) => (
                    <div
                      key={fix.id}
                      className="rounded-[20px] bg-black/35 p-4 ring-1 ring-inset ring-white/12"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h4 className="text-[14.5px] font-semibold text-white">
                              {fix.title}
                            </h4>
                            {fix.is_applied && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-200 ring-1 ring-inset ring-emerald-300/35">
                                <CheckCircle2 className="h-3 w-3" />
                                Terpasang
                              </span>
                            )}
                          </div>
                          {fix.description && (
                            <p className="mt-1 text-[12.5px] leading-relaxed text-white/68">
                              {fix.description}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="mt-3.5 flex flex-wrap items-center gap-2">
                        {fix.has_manifest && (
                          <button
                            type="button"
                            disabled={busyFixKey !== null}
                            onClick={() =>
                              void handleInstallFixSlot(fix, "manifest")
                            }
                            className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-[12px] px-3.5 py-2 text-[12.5px] font-semibold text-white disabled:opacity-50"
                          >
                            <FileCode2 className="h-3.5 w-3.5 text-sky-300" />
                            <span>
                              {busyFixKey === `${fix.id}:manifest`
                                ? "Memasang Manifest…"
                                : "Pasang Manifest (Terkunci)"}
                            </span>
                          </button>
                        )}

                        {fix.has_fix && !fix.is_applied && (
                          <button
                            type="button"
                            disabled={
                              busyFixKey !== null || !fix.game_installed_on_disk
                            }
                            title={
                              fix.game_installed_on_disk
                                ? "Unduh dan terapkan Fix ke folder game (backup otomatis)"
                                : "Unduh game melalui Steam terlebih dahulu sebelum memasang file Fix"
                            }
                            onClick={() => void handleInstallFixSlot(fix, "fix")}
                            className="liquid-btn-primary gel-interactive inline-flex items-center gap-1.5 rounded-[12px] px-4 py-2 text-[12.5px] font-semibold disabled:opacity-45"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>
                              {busyFixKey === `${fix.id}:fix`
                                ? "Menerapkan Fix…"
                                : fix.game_installed_on_disk
                                  ? "Terapkan Fix"
                                  : "Unduh Game Dulu di Steam"}
                            </span>
                          </button>
                        )}

                        {fix.is_applied && (
                          <button
                            type="button"
                            disabled={busyFixKey !== null}
                            onClick={() => void handleRevertFix(fix)}
                            className="gel-interactive inline-flex items-center gap-1.5 rounded-[12px] bg-rose-500/20 px-3.5 py-2 text-[12.5px] font-semibold text-rose-100 ring-1 ring-inset ring-rose-300/35 hover:bg-rose-500/35 disabled:opacity-50"
                          >
                            <Undo2 className="h-3.5 w-3.5" />
                            <span>
                              {busyFixKey === `${fix.id}:revert`
                                ? "Memulihkan…"
                                : "Batalkan Fix (Restore)"}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
