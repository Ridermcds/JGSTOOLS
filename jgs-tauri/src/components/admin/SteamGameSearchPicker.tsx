import React, { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Package, Search, X } from "lucide-react";
import {
  adminSearchSteamGames,
  type AdminSteamGameItem,
} from "../../lib/adminApi";
import { getSteamAppDetails, isTauriRuntime } from "../../lib/tauriApi";
import type { SteamDlcItem } from "../../types/app";

export interface SelectedSteamGame {
  appId: number;
  name: string;
  thumbnail: string;
  isDlc?: boolean;
}

export interface SteamGameSearchPickerProps {
  selectedGame: SelectedSteamGame | null;
  appId: string;
  gameName: string;
  isDlc: boolean;
  onSelectGame: (game: SelectedSteamGame) => void;
  onClearGame: () => void;
  onManualAppIdChange: (appId: string) => void;
  onGameNameChange: (name: string) => void;
  onDlcToggle: (isDlc: boolean) => void;
}

function extractAppIdFromInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isFinite(parsed) && parsed > 0 ? String(parsed) : null;
  }
  const match = trimmed.match(/\/app\/(\d+)/i);
  if (match && match[1]) {
    const parsed = Number.parseInt(match[1], 10);
    return Number.isFinite(parsed) && parsed > 0 ? String(parsed) : null;
  }
  return null;
}

function steamHeaderFallback(appId: number): string {
  return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
}

export const SteamGameSearchPicker: React.FC<SteamGameSearchPickerProps> = ({
  selectedGame,
  appId,
  gameName,
  isDlc,
  onSelectGame,
  onClearGame,
  onManualAppIdChange,
  onGameNameChange,
  onDlcToggle,
}) => {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AdminSteamGameItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const [hasSearched, setHasSearched] = useState(false);

  // Inline DLC catalog helper when `isDlc` is enabled
  const [dlcLoading, setDlcLoading] = useState(false);
  const [dlcList, setDlcList] = useState<SteamDlcItem[]>([]);
  const [dlcFilter, setDlcFilter] = useState("");
  const [dlcSourceAppId, setDlcSourceAppId] = useState<number | null>(null);
  const [dlcError, setDlcError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestSeqRef = useRef(0);
  const dlcRequestSeqRef = useRef(0);

  const extractedId = useMemo(() => extractAppIdFromInput(query), [query]);
  const isPureNumeric = useMemo(() => /^\d+$/.test(query.trim()), [query]);
  const parsedCurrentAppId = useMemo(() => {
    const n = Number.parseInt(appId, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }, [appId]);

  // Dismiss dropdown when clicking outside
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, []);

  // Debounced (~300ms) Steam Store search via Rust backend
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      requestSeqRef.current += 1;
      setResults([]);
      setSearchError(null);
      setLoading(false);
      setHasSearched(false);
      setHighlightedIdx(-1);
      return;
    }

    const numericOrUrlId = extractAppIdFromInput(trimmed);
    const shouldSearch = trimmed.length >= 2 || numericOrUrlId !== null;
    if (!shouldSearch) {
      setResults([]);
      setSearchError(null);
      setLoading(false);
      setHasSearched(false);
      return;
    }

    const seq = ++requestSeqRef.current;
    setLoading(true);
    setSearchError(null);

    const timer = window.setTimeout(() => {
      if (!isTauriRuntime()) {
        if (seq !== requestSeqRef.current) return;
        setLoading(false);
        setHasSearched(true);
        setResults([]);
        setSearchError(
          "Pencarian Steam API aktif di aplikasi desktop Admin Build."
        );
        return;
      }

      void adminSearchSteamGames(trimmed)
        .then((items) => {
          if (seq !== requestSeqRef.current) return;
          setResults(items);
          setHasSearched(true);
          setHighlightedIdx(items.length > 0 ? 0 : -1);
          setDropdownOpen(true);
        })
        .catch((err: unknown) => {
          if (seq !== requestSeqRef.current) return;
          setResults([]);
          setHasSearched(true);
          setSearchError(err instanceof Error ? err.message : String(err));
          setDropdownOpen(true);
        })
        .finally(() => {
          if (seq === requestSeqRef.current) {
            setLoading(false);
          }
        });
    }, 300);

    return () => window.clearTimeout(timer);
  }, [query]);

  // Auto-load DLC list when "Kode untuk DLC" is turned on for a base game
  useEffect(() => {
    if (!isDlc || !parsedCurrentAppId || !isTauriRuntime()) {
      return;
    }
    if (selectedGame?.isDlc && dlcSourceAppId !== null) {
      return;
    }
    if (dlcSourceAppId === parsedCurrentAppId) {
      return;
    }

    const seq = ++dlcRequestSeqRef.current;
    setDlcLoading(true);
    setDlcError(null);
    setDlcSourceAppId(parsedCurrentAppId);

    void getSteamAppDetails(parsedCurrentAppId)
      .then((details) => {
        if (seq !== dlcRequestSeqRef.current) return;
        setDlcList(details.dlcs ?? []);
      })
      .catch((err: unknown) => {
        if (seq !== dlcRequestSeqRef.current) return;
        setDlcList([]);
        setDlcError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (seq === dlcRequestSeqRef.current) {
          setDlcLoading(false);
        }
      });
  }, [isDlc, parsedCurrentAppId, selectedGame?.isDlc, dlcSourceAppId]);

  const filteredDlcs = useMemo(() => {
    const q = dlcFilter.trim().toLowerCase();
    if (!q) return dlcList;
    return dlcList.filter(
      (d) => d.name.toLowerCase().includes(q) || String(d.app_id).includes(q)
    );
  }, [dlcList, dlcFilter]);

  const handleInputChange = (val: string) => {
    setQuery(val);
    setDropdownOpen(true);
    const id = extractAppIdFromInput(val);
    if (id !== null) {
      onManualAppIdChange(id);
    } else if (!val.trim()) {
      onManualAppIdChange("");
    }
  };

  const handlePickItem = (item: AdminSteamGameItem) => {
    const itemIsDlc = item.item_type === "dlc";
    onSelectGame({
      appId: item.app_id,
      name: item.name,
      thumbnail: item.tiny_image || item.header_image,
      isDlc: itemIsDlc,
    });
    if (itemIsDlc) {
      onDlcToggle(true);
    }
    setQuery("");
    setResults([]);
    setSearchError(null);
    setHasSearched(false);
    setDropdownOpen(false);
    setHighlightedIdx(-1);
    setDlcSourceAppId(null);
    setDlcFilter("");
  };

  const handleUseManualId = () => {
    if (!extractedId) return;
    const numericId = Number.parseInt(extractedId, 10);
    if (!Number.isFinite(numericId) || numericId <= 0) return;
    onManualAppIdChange(extractedId);
    setDropdownOpen(false);
  };

  const handleClearSelection = () => {
    onClearGame();
    setQuery("");
    setResults([]);
    setSearchError(null);
    setHasSearched(false);
    setDlcList([]);
    setDlcSourceAppId(null);
    setDlcError(null);
    setDlcFilter("");
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!dropdownOpen) {
      if (e.key === "ArrowDown" && results.length > 0) {
        setDropdownOpen(true);
        setHighlightedIdx(0);
      }
      return;
    }

    if (e.key === "Escape") {
      setDropdownOpen(false);
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (results.length === 0) return;
      setHighlightedIdx((prev) => (prev + 1) % results.length);
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length === 0) return;
      setHighlightedIdx((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      if (highlightedIdx >= 0 && highlightedIdx < results.length) {
        handlePickItem(results[highlightedIdx]);
      } else if (extractedId) {
        handleUseManualId();
      }
    }
  };

  const handlePickDlc = (dlc: SteamDlcItem) => {
    onSelectGame({
      appId: dlc.app_id,
      name: dlc.name,
      thumbnail: steamHeaderFallback(dlc.app_id),
      isDlc: true,
    });
    onDlcToggle(true);
  };

  const showManualFallbackChip = !selectedGame && Boolean(parsedCurrentAppId);

  return (
    <div ref={containerRef} className="space-y-3">
      <div className="relative">
        <label className="mb-1.5 block text-[12px] font-medium text-white/70">
          Cari Game Steam atau AppID
          <span className="ml-1 font-normal text-white/40">
            (otomatis mengisi AppID &amp; Nama Game)
          </span>
        </label>

        {/* Selected Game Preview Chip */}
        {selectedGame ? (
          <div className="space-y-2.5">
            <div className="flex items-center gap-3 rounded-[14px] bg-[#0A84FF]/12 p-2.5 ring-1 ring-inset ring-[#7cc0ff]/30">
              <img
                src={selectedGame.thumbnail}
                alt={selectedGame.name}
                onError={(e) => {
                  const fallback = steamHeaderFallback(selectedGame.appId);
                  if (e.currentTarget.src !== fallback) {
                    e.currentTarget.src = fallback;
                  }
                }}
                className="h-12 w-24 shrink-0 rounded-[8px] bg-black/40 object-cover"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-semibold text-white">
                  {gameName.trim() || selectedGame.name}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center rounded-full bg-[#0A84FF]/25 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[#9fd3ff]">
                    AppID {selectedGame.appId}
                  </span>
                  {(isDlc || selectedGame.isDlc) && (
                    <span className="inline-flex items-center rounded-full bg-[#f5b942]/20 px-2 py-0.5 text-[10.5px] font-semibold text-[#ffd680]">
                      DLC
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={handleClearSelection}
                aria-label="Hapus pilihan game"
                title="Ganti game"
                className="gel-interactive flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/75 hover:bg-rose-500/30 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-white/55">
                Label Nama Game
                <span className="ml-1 font-normal text-white/35">
                  (opsional, bisa disesuaikan)
                </span>
              </label>
              <input
                className="liquid-input w-full rounded-[12px] px-3 py-1.5 text-[12.5px] text-white placeholder:text-white/30"
                value={gameName}
                placeholder={selectedGame.name}
                onChange={(e) => onGameNameChange(e.target.value)}
              />
            </div>
          </div>
        ) : (
          <>
            {/* Search Input */}
            <div className="relative">
              <div className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-white/45">
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#7cc0ff]" />
                ) : (
                  <Search className="h-4 w-4" />
                )}
              </div>
              <input
                ref={inputRef}
                type="text"
                className="liquid-input w-full rounded-[12px] py-2 pr-9 pl-9 text-[13px] text-white placeholder:text-white/35"
                placeholder="Cari nama game (contoh: Red Dead, Cyberpunk) atau ketik AppID..."
                value={query}
                onFocus={() => {
                  if (query.trim() && (results.length > 0 || extractedId || searchError)) {
                    setDropdownOpen(true);
                  }
                }}
                onChange={(e) => handleInputChange(e.target.value)}
                onKeyDown={handleKeyDown}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => handleInputChange("")}
                  aria-label="Bersihkan pencarian"
                  className="absolute top-1/2 right-2.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-white/50 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Dropdown List */}
            {dropdownOpen &&
              (loading || results.length > 0 || Boolean(extractedId) || Boolean(searchError) || hasSearched) && (
                <div className="liquid-modal liquid-scroll absolute top-full right-0 left-0 z-30 mt-1.5 max-h-[280px] overflow-y-auto rounded-[14px] p-1.5 shadow-2xl">
                  {extractedId && (
                    <button
                      type="button"
                      onClick={handleUseManualId}
                      className="flex w-full items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-left text-[12px] text-[#9fd3ff] transition-colors hover:bg-[#0A84FF]/20"
                    >
                      <span>
                        Gunakan AppID <span className="font-mono font-semibold">{extractedId}</span>{" "}
                        secara manual
                      </span>
                      <span className="rounded-full bg-[#0A84FF]/25 px-2 py-0.5 text-[10px] font-semibold">
                        Manual
                      </span>
                    </button>
                  )}

                  {loading && results.length === 0 && (
                    <div className="flex items-center justify-center gap-2 px-3 py-4 text-[12px] text-white/55">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#7cc0ff]" />
                      <span>Mencari di Steam Store…</span>
                    </div>
                  )}

                  {!loading && searchError && results.length === 0 && (
                    <div className="px-3 py-3 text-[12px] text-amber-200/85">
                      {searchError}
                    </div>
                  )}

                  {!loading && !searchError && hasSearched && results.length === 0 && !extractedId && (
                    <div className="px-3 py-4 text-center text-[12px] text-white/50">
                      Tidak ada game Steam yang cocok untuk &ldquo;{query.trim()}&rdquo;.
                    </div>
                  )}

                  {results.length > 0 && (
                    <ul className="space-y-0.5">
                      {results.map((item, idx) => {
                        const active = idx === highlightedIdx;
                        return (
                          <li key={item.app_id}>
                            <button
                              type="button"
                              onMouseEnter={() => setHighlightedIdx(idx)}
                              onClick={() => handlePickItem(item)}
                              className={`flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2 text-left transition-colors ${
                                active
                                  ? "bg-[#0A84FF]/25 text-white"
                                  : "text-white/90 hover:bg-white/[0.08]"
                              }`}
                            >
                              <img
                                src={item.tiny_image}
                                alt={item.name}
                                loading="lazy"
                                onError={(e) => {
                                  if (e.currentTarget.src !== item.header_image) {
                                    e.currentTarget.src = item.header_image;
                                  }
                                }}
                                className="h-10 w-20 shrink-0 rounded-[6px] bg-black/40 object-cover"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-[13px] font-medium text-white">
                                  {item.name}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                                  <span className="inline-flex items-center rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[#9fd3ff]">
                                    AppID {item.app_id}
                                  </span>
                                  {item.item_type === "dlc" && (
                                    <span className="inline-flex items-center rounded-full bg-[#f5b942]/20 px-2 py-0.5 text-[10px] font-semibold text-[#ffd680]">
                                      DLC
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}

            {/* Manual Numeric AppID Fallback Hint + Optional Name Input */}
            {showManualFallbackChip && (
              <div className="mt-2.5 space-y-2 rounded-[12px] bg-white/[0.04] p-3 ring-1 ring-inset ring-white/10">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span className="text-white/70">
                    AppID manual aktif:{" "}
                    <span className="rounded-full bg-[#0A84FF]/20 px-2 py-0.5 font-mono font-semibold text-[#9fd3ff]">
                      {parsedCurrentAppId}
                    </span>
                    {isPureNumeric && loading && (
                      <span className="ml-2 text-[11px] text-white/45">
                        Mengambil nama game…
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      onManualAppIdChange("");
                      onGameNameChange("");
                    }}
                    className="text-[11px] text-white/50 hover:text-white"
                  >
                    Hapus
                  </button>
                </div>
                <div>
                  <label className="mb-1 block text-[11.5px] font-medium text-white/55">
                    Nama Game
                    <span className="ml-1 font-normal text-white/35">(opsional)</span>
                  </label>
                  <input
                    className="liquid-input w-full rounded-[10px] px-3 py-1.5 text-[12.5px] text-white placeholder:text-white/30"
                    placeholder="contoh: ELDEN RING"
                    value={gameName}
                    onChange={(e) => onGameNameChange(e.target.value)}
                  />
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Inline DLC Catalog Selector when "Kode untuk DLC" is checked */}
      {isDlc && parsedCurrentAppId && (dlcLoading || dlcList.length > 0 || dlcError) && (
        <div className="rounded-[12px] bg-black/25 p-3 ring-1 ring-inset ring-white/10">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#ffd680]">
              <Package className="h-3.5 w-3.5" />
              <span>
                Daftar DLC Terdeteksi
                {dlcList.length > 0 ? ` (${filteredDlcs.length}/${dlcList.length})` : ""}
              </span>
            </div>
            {dlcLoading && (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#ffd680]" />
            )}
          </div>

          {dlcError && (
            <p className="text-[11.5px] text-white/50">
              Tidak dapat memuat daftar DLC otomatis: {dlcError}
            </p>
          )}

          {!dlcLoading && dlcList.length > 0 && (
            <>
              {dlcList.length > 5 && (
                <input
                  className="liquid-input mb-2 w-full rounded-[10px] px-2.5 py-1.5 text-[12px] text-white placeholder:text-white/30"
                  placeholder="Filter nama atau AppID DLC…"
                  value={dlcFilter}
                  onChange={(e) => setDlcFilter(e.target.value)}
                />
              )}
              <ul className="liquid-scroll max-h-[160px] space-y-1 overflow-y-auto pr-1">
                {filteredDlcs.map((dlc) => (
                  <li key={dlc.app_id}>
                    <button
                      type="button"
                      onClick={() => handlePickDlc(dlc)}
                      className="flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] text-white/85 transition-colors hover:bg-[#f5b942]/15 hover:text-white"
                    >
                      <span className="truncate">{dlc.name}</span>
                      <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] text-[#ffd680]">
                        {dlc.app_id}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
};
