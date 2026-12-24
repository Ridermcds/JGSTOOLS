import React, { useEffect, useMemo, useState } from "react";
import {
  FolderHeart,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import { GlassCard } from "../components/GlassCard";
import {
  listInstalledGames,
  removeInstalledGame,
  restartSteam,
} from "../lib/tauriApi";
import type { InstalledGameEntry } from "../types/app";

interface MyGamesViewProps {
  refreshSignal: number;
  onSteamRestarted: () => void;
  onToast: (
    kind: "info" | "success" | "warning" | "error",
    title: string,
    desc?: string
  ) => void;
}

export const MyGamesView: React.FC<MyGamesViewProps> = ({
  refreshSignal,
  onSteamRestarted,
  onToast,
}) => {
  const [games, setGames] = useState<InstalledGameEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("");
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [busySteam, setBusySteam] = useState(false);

  const loadGames = async () => {
    setLoading(true);
    try {
      const items = await listInstalledGames();
      setGames(items);
    } catch {
      setGames([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadGames();
  }, [refreshSignal]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return games;
    return games.filter(
      (g) =>
        g.name.toLowerCase().includes(q) || String(g.app_id).includes(q)
    );
  }, [games, filter]);

  const handleRemove = async (game: InstalledGameEntry) => {
    setRemovingId(game.app_id);
    try {
      const msg = await removeInstalledGame(game.app_id);
      onToast("success", "Game Dihapus", msg);
      await loadGames();
    } catch (err) {
      onToast(
        "error",
        "Gagal Menghapus Game",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setRemovingId(null);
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
      <GlassCard className="p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-300/35">
              <FolderHeart className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-white">
                Game Saya ({games.length})
              </h2>
              <p className="text-[12.5px] text-white/60">
                Daftar game yang sudah dipasang di <code>config/stplug-in</code>{" "}
                Steam perangkat ini.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadGames()}
              disabled={loading}
              className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] font-semibold text-white/90"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              />
              <span>Muat Ulang</span>
            </button>

            <button
              type="button"
              data-tour-target="restart-steam-btn"
              disabled={busySteam}
              onClick={() => void handleRestartSteam()}
              className="liquid-btn-primary gel-interactive inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-semibold disabled:opacity-55"
            >
              <RotateCcw
                className={`h-3.5 w-3.5 ${busySteam ? "animate-spin" : ""}`}
              />
              <span>Mulai Ulang Steam</span>
            </button>
          </div>
        </div>

        {/* Search Filter */}
        <div className="relative mt-4">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-white/45" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter game berdasarkan nama atau AppID..."
            className="liquid-input w-full rounded-[14px] py-2.5 pr-4 pl-10 text-[13px] text-white placeholder:text-white/38"
          />
        </div>
      </GlassCard>

      {loading ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-36 animate-pulse rounded-[22px] bg-white/[0.05]"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <GlassCard className="p-10 text-center">
          <FolderHeart className="mx-auto h-10 w-10 text-white/30" />
          <h3 className="mt-3 text-[16px] font-semibold text-white">
            {games.length === 0
              ? "Belum Ada Game Terpasang"
              : "Tidak Ada Game Cocok dengan Filter"}
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-[13px] text-white/58">
            {games.length === 0
              ? "Buka Beranda atau Tambah Game untuk mencari dan memasang game Steam pertama Anda."
              : "Coba ubah kata kunci pencarian Anda."}
          </p>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((game) => (
            <GlassCard key={game.app_id} className="p-3.5">
              <div className="relative h-32 w-full overflow-hidden rounded-[16px] bg-black/40">
                <img
                  src={game.cover_url}
                  alt={game.name}
                  className="h-full w-full object-cover"
                />
                <span className="absolute top-2 left-2 rounded-full bg-black/65 px-2.5 py-0.5 font-mono text-[10.5px] text-white/90 backdrop-blur-md">
                  #{game.app_id}
                </span>
                {game.is_on_disk && (
                  <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-emerald-500/80 px-2 py-0.5 text-[10px] font-semibold text-white">
                    <HardDrive className="h-2.5 w-2.5" />
                    Terunduh di Disk
                  </span>
                )}
              </div>

              <div className="mt-3 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-semibold text-white">
                    {game.name}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-white/52">
                    {game.source ? `Sumber: ${game.source}` : "Terpasang di Steam"}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={removingId === game.app_id}
                  onClick={() => void handleRemove(game)}
                  title="Hapus dari daftar game Steam"
                  className="gel-interactive flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-500/18 text-rose-200 ring-1 ring-inset ring-rose-300/30 hover:bg-rose-500/40 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </GlassCard>
          ))}
        </div>
      )}
    </div>
  );
};
