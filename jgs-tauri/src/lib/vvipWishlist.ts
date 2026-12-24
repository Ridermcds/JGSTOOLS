import type { WishlistGameItem } from "../types/app";
import { getSteamHeaderUrl } from "./steamCatalog";

const STORAGE_KEY = "jgs_vvip_wishlist_v1";

export function readWishlist(): WishlistGameItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is WishlistGameItem =>
        item &&
        typeof item === "object" &&
        typeof item.app_id === "number" &&
        item.app_id > 0 &&
        typeof item.name === "string"
    );
  } catch {
    return [];
  }
}

export function writeWishlist(items: WishlistGameItem[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 200)));
  } catch {
    // Ignore storage quota errors
  }
}

export function toggleWishlistItem(
  items: WishlistGameItem[],
  game: { app_id: number; name: string; image?: string }
): { next: WishlistGameItem[]; added: boolean } {
  const exists = items.some((x) => x.app_id === game.app_id);
  if (exists) {
    const next = items.filter((x) => x.app_id !== game.app_id);
    writeWishlist(next);
    return { next, added: false };
  }
  const next: WishlistGameItem[] = [
    {
      app_id: game.app_id,
      name: game.name,
      image: game.image || getSteamHeaderUrl(game.app_id),
      added_at: new Date().toISOString(),
    },
    ...items,
  ];
  writeWishlist(next);
  return { next, added: true };
}
