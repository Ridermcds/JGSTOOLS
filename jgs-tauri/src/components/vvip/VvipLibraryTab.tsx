import React, { useEffect, useMemo, useState } from "react";
import {
  FolderHeart,
  HardDrive,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import { getSteamHeaderUrl, getSteamPosterUrl } from "../../lib/steamCatalog";
import {
  launchSteamGame,
  listInstalledGames,
  removeInstalledGame,
} from "../../lib/tauriApi";
import type { CatalogGameItem, InstalledGameEntry } from "../../types/app";

interface VvipLibraryTabProps {
  refreshSignal: number;
  busyRestartSteam: boolean;
  onRestartSteam: () => void;
  onInstalledListSynced: (appIds: Set<number>) => void;
  onOpenDetails: (game: CatalogGameItem) => void;
  onToast: (
    kind: "info" | "success" | "warning" | "error",
    title: string,
    desc?: string
  ) => void;
}

const LibraryPosterImg: React.FC<{ game: InstalledGameEntry }> = ({ game }) => {
  const [stage, setStage] = useState<0 | 1>(0);
  useEffect(() => {
    setStage(0);
  }, [game.app_id]);

  return (
    <img
      src={stage === 0 ? getSteamPosterUrl(game.app_id) : getSteamHeaderUrl(game.app_id)}
      alt={game.name}
      loading="lazy"
      onError={() => setStage(1)}
      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
    />
  );
};

export const VvipLibraryTab: React.FC<VvipLibraryTabProps> = ({
  refreshSignal,
  busyRestartSteam,
  onRestartSteam,
  onInstalledListSynced,
  onOpenDetails,
  onToast,
}) => {
  const [games, setGames] = useState<InstalledGameEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("");
  const [confirmRemoveId, setConfirmRemoveId] = useState<number | null>(null);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [launchingId, setLaunchingId] = useState<number | null>(null);

  const loadGames = async () => {
    setLoading(true);
    try {
      const items = await listInstalledGames();
      setGames(items);
      onInstalledListSynced(new Set(items.map((g) => g.app_id)));
    } catch {
      setGames([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadGames();
  }, [refreshSignal]);

  useEffect(() => {
    if (confirmRemoveId === null) return;
    const t = window.setTimeout(() => setConfirmRemoveId(null), 4000);
    return () => window.clearTimeout(t);
  }, [confirmRemoveId]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return games;
    return games.filter(
      (g) => g.name.toLowerCase().includes(q) || String(g.app_id).includes(q)
    );
  }, [games, filter]);

  const handlePlay = async (game: InstalledGameEntry) => {
    setLaunchingId(game.app_id);
    try {
      const res = await launchSteamGame(game.app_id);
      onToast(
        res.launched ? "success" : "info",
        `Membuka ${game.name}`,
        res.message
      );
    } catch (err) {
      onToast(
        "error",
        "Gagal Meluncurkan Game",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setLaunchingId(null);
    }
  };

  const handleRemoveClick = async (game: InstalledGameEntry) => {
    if (confirmRemoveId !== game.app_id) {
      setConfirmRemoveId(game.app_id);
      return;
    }
    setConfirmRemoveId(null);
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

  return (
    <div className="space-y-5 pb-10">
      <div className="flex flex-col gap-4 rounded-[22px] bg-white/[0.04] p-5 ring-1 ring-inset ring-[#FFD680]/20 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-[#FFD680]/18 text-[#FFD680] ring-1 ring-inset ring-[#FFD680]/35">
            <FolderHeart className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-[20px] font-bold tracking-[-0.02em] text-white">
              Game Saya ({games.length})
            </h2>
            <p className="text-[12.5px] text-white/58">
              Game yang terpasang melalui Project B Unlocker. Klik Mainkan untuk
              meluncurkan via Steam.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-white/40" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter nama / AppID..."
              className="liquid-input w-48 rounded-full py-1.5 pr-3 pl-8 text-[12px] text-white placeholder:text-white/35"
            />
          </div>

          <button
            type="button"
            onClick={() => void loadGames()}
            disabled={loading}
            className="gel-interactive inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-[12px] font-semibold text-white ring-1 ring-inset ring-white/15 hover:bg-white/18"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Muat Ulang</span>
          </button>

          <button
            type="button"
            disabled={busyRestartSteam}
            onClick={onRestartSteam}
            className="liquid-btn-primary gel-interactive inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-bold disabled:opacity-55"
          >
            <RotateCcw
              className={`h-3.5 w-3.5 ${busyRestartSteam ? "animate-spin" : ""}`}
            />
            <span>Restart Steam</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="aspect-[2/3] animate-pulse rounded-[16px] bg-white/[0.06]"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-[24px] bg-white/[0.035] p-12 text-center ring-1 ring-inset ring-white/10">
          <FolderHeart className="mx-auto h-11 w-11 text-white/25" />
          <h3 className="mt-3 text-[16px] font-semibold text-white">
            {games.length === 0
              ? "Belum Ada Game Terpasang"
              : "Tidak Ada Game Cocok dengan Filter"}
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-[13px] text-white/55">
            {games.length === 0
              ? "Jelajahi katalog VVIP untuk memasang game favorit Anda."
              : "Coba ubah kata kunci filter di atas."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {filtered.map((game) => {
            const confirming = confirmRemoveId === game.app_id;
            const removing = removingId === game.app_id;
            const launching = launchingId === game.app_id;

            return (
              <div
                key={game.app_id}
                className="group flex flex-col overflow-hidden rounded-[18px] bg-black/50 ring-1 ring-inset ring-white/12 transition-all hover:ring-[#FFD680]/45"
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    onOpenDetails({
                      app_id: game.app_id,
                      name: game.name,
                      image: game.cover_url,
                      is_unlocked: true,
                      is_installed: true,
                    })
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpenDetails({
                        app_id: game.app_id,
                        name: game.name,
                        image: game.cover_url,
                        is_unlocked: true,
                        is_installed: true,
                      });
                    }
                  }}
                  className="relative aspect-[2/3] w-full cursor-pointer overflow-hidden bg-neutral-900"
                >
                  <LibraryPosterImg game={game} />
                  <span className="absolute top-2 left-2 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[10px] text-white/90 backdrop-blur-sm tabular-nums">
                    #{game.app_id}
                  </span>
                  {game.is_on_disk && (
                    <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-emerald-500/88 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-sm">
                      <HardDrive className="h-2.5 w-2.5" />
                      Di Disk
                    </span>
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/65 to-transparent px-3 pt-10 pb-2.5">
                    <div className="line-clamp-2 text-[13px] font-semibold leading-tight text-white">
                      {game.name}
                    </div>
                    {game.source && (
                      <div className="mt-0.5 text-[10.5px] text-white/55">
                        Sumber: {game.source}
                      </div>
                    )}
                  </div>
                </div>

                {/* Two clear action buttons: Mainkan & Hapus */}
                <div className="flex items-center gap-1.5 border-t border-white/10 bg-[#0F0C09]/90 p-2">
                  <button
                    type="button"
                    disabled={launching}
                    onClick={() => void handlePlay(game)}
                    className="liquid-btn-primary gel-interactive inline-flex flex-1 items-center justify-center gap-1.5 rounded-[10px] px-2.5 py-2 text-[12px] font-bold disabled:opacity-55"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>{launching ? "Membuka…" : "Mainkan"}</span>
                  </button>

                  <button
                    type="button"
                    disabled={removing}
                    onClick={() => void handleRemoveClick(game)}
                    title={confirming ? "Klik lagi untuk konfirmasi hapus" : "Hapus game dari Steam"}
                    className={`gel-interactive inline-flex items-center justify-center gap-1 rounded-[10px] px-2.5 py-2 text-[12px] font-semibold ring-1 ring-inset disabled:opacity-50 ${
                      confirming
                        ? "bg-rose-500 text-white ring-rose-300"
                        : "bg-rose-500/18 text-rose-200 ring-rose-300/30 hover:bg-rose-500/35"
                    }`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{removing ? "…" : confirming ? "Yakin?" : "Hapus"}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
