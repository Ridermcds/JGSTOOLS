import React from "react";
import { Compass, Download, Heart, ListPlus, Trash2 } from "lucide-react";
import { getSteamHeaderUrl } from "../../lib/steamCatalog";
import type { CatalogGameItem, WishlistGameItem } from "../../types/app";
import { VvipPosterCard } from "./VvipPosterCard";

interface VvipWishlistTabProps {
  items: WishlistGameItem[];
  installedIds: Set<number>;
  queuedIds: Set<number>;
  onSelectExplore: () => void;
  onOpenDetails: (game: CatalogGameItem) => void;
  onInstallNow: (game: CatalogGameItem) => void;
  onToggleQueue: (game: CatalogGameItem) => void;
  onRemoveWishlist: (game: CatalogGameItem) => void;
}

export const VvipWishlistTab: React.FC<VvipWishlistTabProps> = ({
  items,
  installedIds,
  queuedIds,
  onSelectExplore,
  onOpenDetails,
  onInstallNow,
  onToggleQueue,
  onRemoveWishlist,
}) => {
  return (
    <div className="space-y-5 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] bg-white/[0.04] p-5 ring-1 ring-inset ring-[#FFD680]/20">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-rose-500/18 text-rose-300 ring-1 ring-inset ring-rose-300/35">
            <Heart className="h-5 w-5 fill-current" />
          </div>
          <div>
            <h2 className="text-[20px] font-bold tracking-[-0.02em] text-white">
              Daftar Saya ({items.length})
            </h2>
            <p className="text-[12.5px] text-white/58">
              Game favorit yang Anda simpan secara lokal untuk dipasang kapan
              saja.
            </p>
          </div>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded-[24px] bg-white/[0.035] p-12 text-center ring-1 ring-inset ring-white/10">
          <Heart className="mx-auto h-11 w-11 text-white/25" />
          <h3 className="mt-3 text-[16px] font-semibold text-white">
            Daftar Saya Masih Kosong
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-[13px] text-white/55">
            Tekan tombol hati pada poster game atau &ldquo;+ Daftar Saya&rdquo;
            di Hero Banner untuk menyimpan game ke daftar ini.
          </p>
          <button
            type="button"
            onClick={onSelectExplore}
            className="liquid-btn-primary gel-interactive mt-5 inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-bold"
          >
            <Compass className="h-4 w-4" />
            <span>Jelajahi Katalog</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {items.map((item) => {
            const asCatalog: CatalogGameItem = {
              app_id: item.app_id,
              name: item.name,
              image: item.image || getSteamHeaderUrl(item.app_id),
              is_unlocked: true,
              is_installed: installedIds.has(item.app_id),
            };
            const isQueued = queuedIds.has(item.app_id);

            return (
              <div key={item.app_id} className="flex flex-col gap-2">
                <VvipPosterCard
                  game={asCatalog}
                  isInstalled={installedIds.has(item.app_id)}
                  isQueued={isQueued}
                  isWishlisted
                  onSelect={onOpenDetails}
                  onToggleQueue={onToggleQueue}
                  onToggleWishlist={onRemoveWishlist}
                  onOpenDetails={onOpenDetails}
                />
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onInstallNow(asCatalog)}
                    className="liquid-btn-primary gel-interactive inline-flex flex-1 items-center justify-center gap-1 rounded-[10px] px-2 py-1.5 text-[11.5px] font-bold"
                  >
                    <Download className="h-3 w-3" />
                    <span>Pasang</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleQueue(asCatalog)}
                    title={isQueued ? "Hapus dari Antrean" : "Tambah ke Antrean"}
                    className={`gel-interactive flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] ring-1 ring-inset ${
                      isQueued
                        ? "bg-[#FFD680]/25 text-[#FFE5A3] ring-[#FFD680]/50"
                        : "bg-white/10 text-white/80 ring-white/15 hover:bg-white/18"
                    }`}
                  >
                    <ListPlus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveWishlist(asCatalog)}
                    title="Hapus dari Daftar Saya"
                    className="gel-interactive flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-rose-500/18 text-rose-200 ring-1 ring-inset ring-rose-300/30 hover:bg-rose-500/35"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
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
