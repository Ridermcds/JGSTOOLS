import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ClipboardCopy,
  Download,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  RefreshCw,
  Search,
  Sparkles,
  Unlock,
} from "lucide-react";
import { GlassCard } from "./GlassCard";
import {
  checkGameSources,
  copySupportReport,
  getFeaturedGames,
  installGame,
  installGameDirect,
  redeemCode,
  searchGames,
  signInDiscord,
  signInDiscordCode,
  signOutDiscord,
} from "../lib/tauriApi";
import type {
  CatalogGameItem,
  ClientStatusSnapshot,
  DailyLimitModalData,
  DiscordAuthInfo,
  FeaturedCatalogResponse,
  RedeemCodeOutcome,
  SourceAvailability,
} from "../types/app";

interface RedeemAndSearchHubProps {
  snapshot: ClientStatusSnapshot;
  auth: DiscordAuthInfo;
  selectedGame: CatalogGameItem | null;
  onSelectGame: (game: CatalogGameItem | null) => void;
  onRedeemSuccess: (outcome: RedeemCodeOutcome) => void;
  onGameInstalled: (appId: number, gameName: string) => void;
  onDailyLimitReached: (data: DailyLimitModalData) => void;
  onToast: (
    kind: "info" | "success" | "warning" | "error",
    title: string,
    desc?: string
  ) => void;
  showFeatured?: boolean;
}

/**
 * Core Main-Flow Hub used by `Beranda` & `Tambah Game`:
 * 1. Discord Auth bar (`data-tour-target="discord-login"`)
 * 2. Prominent Top Redeem Code Glass Card (`data-tour-target="redeem-input-card"`)
 * 3. `GameSearchBox` + live clickable dropdown (`data-tour-target="game-search-box"`,
 *    `data-tour-dropdown="game-search"`) + Selected Game Install button (`data-tour-target="install-game-btn"`)
 */
export const RedeemAndSearchHub: React.FC<RedeemAndSearchHubProps> = ({
  snapshot,
  auth,
  selectedGame,
  onSelectGame,
  onRedeemSuccess,
  onGameInstalled,
  onDailyLimitReached,
  onToast,
  showFeatured = true,
}) => {
  const [codeInput, setCodeInput] = useState("");
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [redeemFeedback, setRedeemFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const [showBotCodeInput, setShowBotCodeInput] = useState(false);
  const [botCode, setBotCode] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [showDiscordFallback, setShowDiscordFallback] = useState(false);

  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<CatalogGameItem[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [featured, setFeatured] = useState<FeaturedCatalogResponse | null>(null);
  const [featuredLoading, setFeaturedLoading] = useState(false);

  const [sources, setSources] = useState<SourceAvailability[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [selectedSource, setSelectedSource] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);

  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const debounceRef = useRef<number | null>(null);

  // Load featured games once when showFeatured is true
  useEffect(() => {
    if (!showFeatured) return;
    let active = true;
    setFeaturedLoading(true);
    void getFeaturedGames()
      .then((res) => {
        if (active) setFeatured(res);
      })
      .catch(() => {
        // Optional strip — fail quietly
      })
      .finally(() => {
        if (active) setFeaturedLoading(false);
      });
    return () => {
      active = false;
    };
  }, [showFeatured, snapshot.status.is_vip, snapshot.unlocked_game_ids.length]);

  // Close search dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  // Probe available manifest sources whenever a game is picked
  useEffect(() => {
    if (!selectedGame) {
      setSources([]);
      setSelectedSource(null);
      return;
    }
    let active = true;
    setSourcesLoading(true);
    setSources([]);
    setSelectedSource(null);
    void checkGameSources(selectedGame.app_id)
      .then((list) => {
        if (!active) return;
        setSources(list);
        const best = list.find((s) => s.available && !s.requires_key);
        setSelectedSource(best?.name ?? null);
      })
      .catch(() => {
        // Fallback: install_game will probe automatically
      })
      .finally(() => {
        if (active) setSourcesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedGame?.app_id]);

  const executeSearch = async (term: string) => {
    const cleaned = term.trim();
    if (!cleaned) {
      setSearchResults([]);
      setSearchError(null);
      setDropdownOpen(false);
      return;
    }

    setSearching(true);
    setSearchError(null);
    setDropdownOpen(true);
    try {
      const items = await searchGames(cleaned);
      setSearchResults(items);
    } catch (err) {
      setSearchError(
        err instanceof Error
          ? err.message
          : "Koneksi ke server sedang lambat atau terputus. Coba lagi sebentar."
      );
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleQueryChange = (val: string) => {
    setQuery(val);
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
    }
    if (!val.trim()) {
      setSearchResults([]);
      setSearchError(null);
      setDropdownOpen(false);
      return;
    }
    debounceRef.current = window.setTimeout(() => {
      void executeSearch(val);
    }, 340);
  };

  const handlePickGame = (item: CatalogGameItem) => {
    setDropdownOpen(false);
    setQuery(item.name);
    onSelectGame(item);
  };

  const handleCopyErrorReport = async () => {
    try {
      await copySupportReport();
      onToast(
        "success",
        "Laporan Error Tersalin",
        "Laporan diagnostik siap dikirim ke chat Admin Shopee JGS."
      );
    } catch {
      onToast("error", "Gagal menyalin laporan error");
    }
  };

  // ── Discord Login Handlers ──

  const handleDiscordLogin = async () => {
    setAuthBusy(true);
    try {
      const info = await signInDiscord();
      onToast(
        "success",
        "Discord Terhubung!",
        info.display_name
          ? `Berhasil masuk sebagai ${info.display_name}.`
          : "Sesi Discord aktif."
      );
    } catch (err) {
      onToast(
        "warning",
        "Login Discord Belum Selesai",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleBotCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!botCode.trim()) return;
    setAuthBusy(true);
    try {
      const info = await signInDiscordCode(botCode.trim());
      setBotCode("");
      setShowBotCodeInput(false);
      onToast(
        "success",
        "Discord Terhubung!",
        info.display_name
          ? `Berhasil masuk sebagai ${info.display_name}.`
          : "Sesi Discord aktif."
      );
    } catch (err) {
      onToast(
        "error",
        "Kode Login Bot Gagal",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    await signOutDiscord();
    onToast("info", "Keluar dari Discord", "Anda dapat login kembali kapan saja.");
  };

  // ── Redeem Code Handler ──

  const handleSubmitRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = codeInput.trim();
    if (!cleaned) {
      setRedeemFeedback({
        ok: false,
        text: "Tempel kode redeem dari chat Shopee JGS terlebih dahulu.",
      });
      return;
    }

    setRedeemBusy(true);
    setRedeemFeedback(null);
    try {
      const outcome = await redeemCode(cleaned);
      setRedeemFeedback({ ok: outcome.success, text: outcome.message });

      if (outcome.success) {
        setCodeInput("");
        onRedeemSuccess(outcome);

        // If regular game code returned a specific AppID, auto-select it for 1-click install!
        if (!outcome.is_vip_code && outcome.game_app_id) {
          const autoGame: CatalogGameItem = {
            app_id: outcome.game_app_id,
            name: outcome.game_name || `Steam App #${outcome.game_app_id}`,
            image: `https://cdn.cloudflare.steamstatic.com/steam/apps/${outcome.game_app_id}/header.jpg`,
            is_unlocked: true,
            is_installed: false,
          };
          onSelectGame(autoGame);
          setQuery(autoGame.name);
        }
      } else {
        onToast("warning", "Kode Redeem Ditolak", outcome.message);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setRedeemFeedback({ ok: false, text: msg });
      onToast("error", "Verifikasi Kode Gagal", msg);
    } finally {
      setRedeemBusy(false);
    }
  };

  // ── Game Install Handler (Rust-Enforced Quota + Entitlement Gate) ──

  const handleInstallSelected = async () => {
    if (!selectedGame) return;
    setInstalling(true);
    try {
      try {
        const direct = await installGameDirect(
          selectedGame.app_id,
          selectedGame.name
        );
        onToast(
          "success",
          `${selectedGame.name} Terpasang!`,
          `Via ${direct.source_used} (${direct.manifest_count} manifest). Restart Steam untuk memainkan.`
        );
        onGameInstalled(selectedGame.app_id, selectedGame.name);
        return;
      } catch (directErr) {
        if (!auth.is_signed_in) {
          onToast(
            "warning",
            "Gagal Memasang Game",
            directErr instanceof Error ? directErr.message : String(directErr)
          );
          return;
        }
      }

      const res = await installGame(
        selectedGame.app_id,
        selectedGame.name,
        selectedSource
      );

      switch (res.outcome) {
        case "installed":
          onToast("success", "Game Berhasil Dipasang!", res.message);
          onGameInstalled(res.app_id, res.game_name);
          break;
        case "daily_limit_reached":
          onDailyLimitReached({
            limit: res.limit,
            used: res.used,
            reset_in_seconds: res.reset_in_seconds,
          });
          break;
        case "locked":
          onToast("warning", "Game Masih Terkunci", res.message);
          break;
        case "auth_required":
          onToast("warning", "Login Discord Diperlukan", res.message);
          break;
        case "banned":
          onToast("error", "Perangkat Terkunci", res.reason);
          break;
        case "cancelled":
          onToast("info", "Unduhan Dibatalkan", res.message);
          break;
      }
    } catch (err) {
      onToast(
        "error",
        "Pemasangan Game Gagal",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setInstalling(false);
    }
  };

  const isSelectedUnlocked =
    selectedGame !== null &&
    (snapshot.status.is_vip ||
      snapshot.is_admin_build ||
      selectedGame.is_unlocked ||
      snapshot.unlocked_game_ids.includes(selectedGame.app_id));

  return (
    <div className="space-y-4">
      {/* 1. Prominent Top Row: Discord Account + Redeem Code Glass Card */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Direct Mode Card + Optional Discord Fallback */}
        <GlassCard className="p-5 xl:col-span-5">
          <div className="flex h-full flex-col justify-between gap-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-white/60">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-sm shadow-emerald-400" />
                  <span>Mode Langsung • Multi-Sumber</span>
                </div>
                <h3 className="mt-1 text-[16px] font-semibold tracking-[-0.02em] text-white">
                  Siap Pasang Tanpa Login
                </h3>
                <p className="mt-0.5 text-[12.5px] leading-relaxed text-white/60">
                  Langsung redeem kode lalu pasang game dari server JGS & sumber aktif — tidak perlu login Discord.
                </p>
              </div>
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
            </div>

            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-tour-target="discord-login"
                  onClick={() => setShowDiscordFallback((v) => !v)}
                  className="liquid-pill gel-interactive inline-flex items-center gap-2 rounded-[14px] px-3.5 py-2 text-[12px] font-semibold text-white/80 hover:text-white"
                >
                  <span>
                    {showDiscordFallback
                      ? "Tutup Mode Cadangan"
                      : auth.is_signed_in
                        ? `Mode Cadangan Aktif (${auth.display_name || "Discord"})`
                        : "Mode Cadangan (Discord)"}
                  </span>
                </button>
              </div>

              {showDiscordFallback && (
                <div className="space-y-2 rounded-[14px] border border-white/10 bg-white/[0.03] p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {auth.is_signed_in ? (
                      <button
                        type="button"
                        onClick={() => void handleSignOut()}
                        className="liquid-pill gel-interactive inline-flex items-center gap-2 rounded-[12px] px-3 py-1.5 text-[12px] font-semibold text-white/85"
                      >
                        <LogOut className="h-3.5 w-3.5 text-white/65" />
                        <span>Keluar Discord</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={authBusy || auth.is_signing_in}
                          onClick={() => void handleDiscordLogin()}
                          className="liquid-btn-primary gel-interactive inline-flex items-center gap-2 rounded-[12px] px-3.5 py-1.5 text-[12px] font-semibold disabled:opacity-55"
                        >
                          <LogIn className="h-3.5 w-3.5" />
                          <span>
                            {authBusy || auth.is_signing_in
                              ? "Menunggu Browser…"
                              : "Login Discord"}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowBotCodeInput((v) => !v)}
                          className="liquid-pill gel-interactive rounded-[12px] px-3 py-1.5 text-[12px] font-semibold text-white/80"
                        >
                          Pakai Kode Bot
                        </button>
                      </>
                    )}
                  </div>

                  {showBotCodeInput && !auth.is_signed_in && (
                    <form
                      onSubmit={(e) => void handleBotCodeSubmit(e)}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={botCode}
                        onChange={(e) => setBotCode(e.target.value)}
                        placeholder="Kode 6 karakter /login"
                        maxLength={12}
                        className="liquid-input flex-1 rounded-[10px] px-3 py-1.5 font-mono text-[12px] text-white placeholder:text-white/35"
                      />
                      <button
                        type="submit"
                        disabled={authBusy}
                        className="liquid-pill gel-interactive rounded-[10px] px-3 py-1.5 text-[12px] font-semibold text-white"
                      >
                        Masuk
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          </div>
        </GlassCard>

        {/* Prominent Top Redeem Code Glass Card (Step 2 Spotlight Target) */}
        <GlassCard
          data-tour-target="redeem-input-card"
          className="p-5 ring-1 ring-inset ring-sky-300/25 xl:col-span-7"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] bg-white/[0.08] text-sky-200 ring-1 ring-inset ring-white/18">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <div className="text-[11.5px] font-semibold text-sky-200/85">
                  Langkah 2 • Aktivasi Kode Shopee JGS
                </div>
                <h3 className="text-[16px] font-semibold tracking-[-0.02em] text-white">
                  Punya Kode Redeem? Tempel Langsung di Sini
                </h3>
                <p className="mt-0.5 text-[12.5px] text-white/62">
                  Mendukung kode game satuan (<code>PB-XXXX-XXXX-XXXX</code>)
                  maupun kode <code>JGSVVIP-UNLOCKALL-…</code>.
                </p>
              </div>
            </div>
          </div>

          <form
            onSubmit={(e) => void handleSubmitRedeem(e)}
            className="mt-3.5 flex flex-col gap-2.5 sm:flex-row"
          >
            <input
              type="text"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
              placeholder="Tempel kode dari chat Shopee JGS di sini..."
              className="liquid-input flex-1 rounded-[14px] px-4 py-2.5 font-mono text-[13px] text-white placeholder:text-white/38"
            />
            <button
              type="submit"
              disabled={redeemBusy}
              className="liquid-btn-primary gel-interactive inline-flex shrink-0 items-center justify-center gap-2 rounded-[14px] px-5 py-2.5 text-[13px] font-semibold disabled:opacity-55"
            >
              <span>{redeemBusy ? "Memverifikasi…" : "Aktifkan Kode"}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          {redeemFeedback && (
            <div
              className={`mt-3 rounded-[12px] px-3.5 py-2 text-[12.5px] ring-1 ring-inset ${
                redeemFeedback.ok
                  ? "bg-emerald-500/14 text-emerald-100 ring-emerald-300/30"
                  : "bg-rose-500/14 text-rose-100 ring-rose-300/30"
              }`}
            >
              {redeemFeedback.text}
            </div>
          )}
        </GlassCard>
      </div>

      {/* 2. GameSearchBox + Live Clickable Dropdown (Step 3 Spotlight Target) */}
      <div ref={searchContainerRef} className="relative z-20">
        <GlassCard
          data-tour-target="game-search-box"
          className="overflow-visible p-5"
        >
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="text-[11.5px] font-semibold text-white/55">
                Langkah 3 • Cari Katalog Steam
              </div>
              <h3 className="text-[16px] font-semibold tracking-[-0.02em] text-white">
                Cari Game berdasarkan Nama, Steam AppID, atau Link Steam
              </h3>
            </div>
            <span className="text-[12px] text-white/50">
              {snapshot.status.is_vip
                ? `Sisa Kuota VVIP: ${snapshot.status.vip_daily_remaining}/${snapshot.status.vip_daily_limit || 25}`
                : `${snapshot.unlocked_game_ids.length} game terbuka di PC ini`}
            </span>
          </div>

          <div className="relative mt-3.5 flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-white/45" />
              <input
                type="text"
                value={query}
                onFocus={() => {
                  if (searchResults.length > 0 || searchError) {
                    setDropdownOpen(true);
                  }
                }}
                onChange={(e) => handleQueryChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void executeSearch(query);
                  }
                }}
                placeholder="Ketik mis. Elden Ring, Cyberpunk 2077, 1245620, atau tempel link Steam..."
                className="liquid-input w-full rounded-[16px] py-3 pr-4 pl-11 text-[13.5px] text-white placeholder:text-white/38"
              />
            </div>

            <button
              type="button"
              disabled={searching}
              onClick={() => void executeSearch(query)}
              className="liquid-pill gel-interactive inline-flex shrink-0 items-center gap-2 rounded-[16px] px-4 py-3 text-[13px] font-semibold text-white disabled:opacity-55"
            >
              <RefreshCw
                className={`h-4 w-4 ${searching ? "animate-spin text-sky-300" : ""}`}
              />
              <span>Cari</span>
            </button>
          </div>

          {/* Live Search Dropdown (kept inside Spotlight cutout via data-tour-dropdown) */}
          {dropdownOpen && (
            <div
              data-tour-dropdown="game-search"
              className="liquid-modal mt-3 max-h-[340px] overflow-y-auto rounded-[20px] p-2.5 ring-1 ring-inset ring-white/20"
            >
              {searching ? (
                <div className="space-y-2 p-2">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="flex animate-pulse items-center gap-3 rounded-[14px] bg-white/[0.05] p-2.5"
                    >
                      <div className="h-11 w-24 rounded-[10px] bg-white/10" />
                      <div className="flex-1 space-y-2">
                        <div className="h-3.5 w-1/2 rounded bg-white/12" />
                        <div className="h-2.5 w-1/4 rounded bg-white/8" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : searchError ? (
                <div className="rounded-[16px] bg-rose-500/12 p-4 ring-1 ring-inset ring-rose-300/25">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                    <div className="flex-1">
                      <div className="text-[13px] font-semibold text-rose-100">
                        Koneksi ke server sedang lambat atau terputus...
                      </div>
                      <p className="mt-1 text-[12px] text-rose-100/80">
                        {searchError}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void executeSearch(query)}
                          className="liquid-btn-primary gel-interactive inline-flex items-center gap-1.5 rounded-[12px] px-3 py-1.5 text-[12px] font-semibold"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>Coba Lagi</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopyErrorReport()}
                          className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-[12px] px-3 py-1.5 text-[12px] font-semibold text-white"
                        >
                          <ClipboardCopy className="h-3.5 w-3.5" />
                          <span>Salin Laporan Error</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : searchResults.length === 0 ? (
                <div className="p-4 text-center text-[13px] text-white/55">
                  Tidak ada game yang cocok dengan pencarian &ldquo;{query}
                  &rdquo;. Coba masukkan Steam AppID langsung.
                </div>
              ) : (
                <div className="space-y-1">
                  {searchResults.map((item) => {
                    const unlocked =
                      snapshot.status.is_vip ||
                      snapshot.is_admin_build ||
                      item.is_unlocked ||
                      snapshot.unlocked_game_ids.includes(item.app_id);

                    return (
                      <button
                        key={item.app_id}
                        type="button"
                        onClick={() => handlePickGame(item)}
                        className="flex w-full items-center justify-between gap-3 rounded-[14px] p-2 text-left transition-colors hover:bg-white/[0.09]"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <img
                            src={item.image}
                            alt={item.name}
                            className="h-11 w-24 shrink-0 rounded-[10px] object-cover ring-1 ring-white/15"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[13.5px] font-semibold text-white">
                              {item.name}
                            </div>
                            <div className="text-[11.5px] text-white/50 tabular-nums">
                              AppID {item.app_id}
                              {item.is_installed ? " • Sudah Dipasang" : ""}
                            </div>
                          </div>
                        </div>

                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset ${
                            unlocked
                              ? "bg-emerald-500/18 text-emerald-200 ring-emerald-300/35"
                              : "bg-white/[0.06] text-white/65 ring-white/15"
                          }`}
                        >
                          {unlocked ? (
                            <>
                              <Unlock className="h-3 w-3" />
                              <span>Terbuka</span>
                            </>
                          ) : (
                            <>
                              <Lock className="h-3 w-3" />
                              <span>Perlu Kode</span>
                            </>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </GlassCard>
      </div>

      {/* 3. Selected Game Card + Install Action (Step 4 Spotlight Target) */}
      {selectedGame && (
        <GlassCard className="p-5 ring-1 ring-inset ring-sky-300/30">
          <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-4">
              <img
                src={`https://cdn.cloudflare.steamstatic.com/steam/apps/${selectedGame.app_id}/header.jpg`}
                onError={(e) => {
                  e.currentTarget.src = selectedGame.image;
                }}
                alt={selectedGame.name}
                className="h-20 w-40 shrink-0 rounded-[16px] object-cover shadow-lg ring-1 ring-white/20"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-white/10 px-2.5 py-0.5 font-mono text-[11px] text-white/80">
                    AppID {selectedGame.app_id}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
                      isSelectedUnlocked
                        ? "bg-emerald-500/20 text-emerald-200 ring-emerald-300/35"
                        : "bg-amber-400/20 text-[#FFD680] ring-amber-300/35"
                    }`}
                  >
                    {isSelectedUnlocked ? (
                      <>
                        <Unlock className="h-3 w-3" />
                        <span>Siap Dipasang</span>
                      </>
                    ) : (
                      <>
                        <Lock className="h-3 w-3" />
                        <span>Terkunci (Redeem Kode)</span>
                      </>
                    )}
                  </span>
                </div>

                <h3 className="mt-1.5 truncate text-[19px] font-semibold tracking-[-0.02em] text-white">
                  {selectedGame.name}
                </h3>

                {/* Source Pills */}
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11.5px]">
                  {sourcesLoading ? (
                    <span className="text-white/55">
                      Memeriksa sumber manifest…
                    </span>
                  ) : sources.length > 0 ? (
                    sources
                      .filter((s) => !s.requires_key)
                      .map((src) => (
                        <button
                          key={src.name}
                          type="button"
                          disabled={!src.available}
                          onClick={() => setSelectedSource(src.name)}
                          className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
                            selectedSource === src.name
                              ? "bg-[#0A84FF]/30 text-white ring-1 ring-inset ring-sky-300/50"
                              : src.available
                                ? "bg-white/[0.07] text-white/75 hover:bg-white/[0.14]"
                                : "bg-white/[0.03] text-white/30 line-through"
                          }`}
                        >
                          {src.display_name}
                        </button>
                      ))
                  ) : (
                    <span className="text-white/50">
                      Sumber dipilih otomatis saat pemasangan
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              <button
                type="button"
                data-tour-target="install-game-btn"
                disabled={installing}
                onClick={() => void handleInstallSelected()}
                className="liquid-btn-primary gel-interactive inline-flex items-center gap-2 rounded-[16px] px-5 py-3 text-[13.5px] font-semibold disabled:opacity-55"
              >
                <Download
                  className={`h-4 w-4 ${installing ? "animate-bounce" : ""}`}
                />
                <span>
                  {installing ? "Memasang ke Steam…" : "Pasang / Install Game"}
                </span>
              </button>
            </div>
          </div>
        </GlassCard>
      )}

      {/* 4. Featured Games Grid (when browsing without active search dropdown) */}
      {showFeatured && !dropdownOpen && (
        <GlassCard sheen={false} className="p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-sky-300" />
              <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-white">
                Game Populer Steam (Klik untuk Memilih)
              </h3>
            </div>
            <span className="text-[11.5px] text-white/48">
              Katalog Langsung Steam Store
            </span>
          </div>

          {featuredLoading ? (
            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-32 animate-pulse rounded-[18px] bg-white/[0.05]"
                />
              ))}
            </div>
          ) : featured && featured.top_sellers.length > 0 ? (
            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {featured.top_sellers.slice(0, 8).map((item) => {
                const isPicked = selectedGame?.app_id === item.app_id;
                return (
                  <button
                    key={item.app_id}
                    type="button"
                    onClick={() => handlePickGame(item)}
                    className={`gel-interactive group overflow-hidden rounded-[18px] bg-black/35 text-left ring-1 ring-inset transition-all ${
                      isPicked
                        ? "ring-sky-300/70 shadow-lg shadow-sky-500/20"
                        : "ring-white/12 hover:ring-white/28"
                    }`}
                  >
                    <div className="relative h-24 w-full overflow-hidden">
                      <img
                        src={item.image}
                        alt={item.name}
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                      />
                      {item.is_installed && (
                        <span className="absolute top-2 right-2 rounded-full bg-emerald-500/85 px-2 py-0.5 text-[10px] font-bold text-white">
                          Terpasang
                        </span>
                      )}
                    </div>
                    <div className="p-2.5">
                      <div className="truncate text-[12.5px] font-semibold text-white">
                        {item.name}
                      </div>
                      <div className="mt-0.5 text-[11px] text-white/50 tabular-nums">
                        AppID {item.app_id}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="mt-3 text-[12.5px] text-white/55">
              Gunakan kotak pencarian di atas untuk menemukan game Steam apa pun
              berdasarkan judul atau AppID.
            </p>
          )}
        </GlassCard>
      )}
    </div>
  );
};
