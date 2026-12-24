import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type {
  AdminOverview,
  AppBootstrapInfo,
  CatalogGameItem,
  ClientStatusSnapshot,
  DiagnosticEntry,
  DiscordAuthInfo,
  DownloadProgressEvent,
  FeaturedCatalogResponse,
  FixInstallOutcome,
  FixListingsResponse,
  GameFixesResponse,
  GlobalAnnouncement,
  InstalledGameEntry,
  InstallGameResult,
  LaunchOutcome,
  PluginActionOutcome,
  PluginStatusInfo,
  RedeemCodeOutcome,
  SourceAvailability,
  SteamAppDetails,
  SteamStatusInfo,
  UpdateCheckResult,
  VipRevokedEvent,
} from "../types/app";

export const SHOPEE_JGS_URL = "https://shopee.co.id/joshuagamingshop";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

// ── Core Bootstrap, Status & Diagnostics ─────────────────────────────────────

export async function getBootstrapState(): Promise<AppBootstrapInfo> {
  return invoke<AppBootstrapInfo>("get_bootstrap_state");
}

export async function checkHwidStatus(): Promise<ClientStatusSnapshot> {
  return invoke<ClientStatusSnapshot>("check_hwid_status");
}

export async function fetchActiveAnnouncements(): Promise<GlobalAnnouncement[]> {
  return invoke<GlobalAnnouncement[]>("fetch_active_announcements");
}

export async function checkAppVersion(): Promise<UpdateCheckResult> {
  return invoke<UpdateCheckResult>("check_app_version");
}

export async function redeemCode(code: string): Promise<RedeemCodeOutcome> {
  return invoke<RedeemCodeOutcome>("redeem_code", { code });
}

export async function completeOnboarding(): Promise<ClientStatusSnapshot> {
  return invoke<ClientStatusSnapshot>("complete_onboarding");
}

export async function getDiagnosticLogs(): Promise<DiagnosticEntry[]> {
  return invoke<DiagnosticEntry[]>("get_diagnostic_logs");
}

export async function copySupportReport(): Promise<string> {
  return invoke<string>("copy_support_report");
}

export async function copyText(text: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>("copy_text_to_clipboard", { text });
    return;
  }
  await navigator.clipboard.writeText(text);
}

// ── Preferences ──────────────────────────────────────────────────────────────

export async function setCloseToTray(enabled: boolean): Promise<boolean> {
  return invoke<boolean>("set_close_to_tray", { enabled });
}

export async function setAutoUpdateApps(enabled: boolean): Promise<boolean> {
  return invoke<boolean>("set_auto_update_apps", { enabled });
}

export async function setStartWithWindows(enabled: boolean): Promise<boolean> {
  return invoke<boolean>("set_start_with_windows", { enabled });
}

// ── Steam Engine ─────────────────────────────────────────────────────────────

export async function getSteamStatus(): Promise<SteamStatusInfo> {
  return invoke<SteamStatusInfo>("get_steam_status");
}

export async function setSteamPathOverride(
  path: string | null
): Promise<SteamStatusInfo> {
  return invoke<SteamStatusInfo>("set_steam_path_override", { path });
}

export async function ensureStPlugInDir(): Promise<SteamStatusInfo> {
  return invoke<SteamStatusInfo>("ensure_stplug_in_dir");
}

export async function restartSteam(): Promise<LaunchOutcome> {
  return invoke<LaunchOutcome>("restart_steam");
}

export async function listInstalledGames(): Promise<InstalledGameEntry[]> {
  return invoke<InstalledGameEntry[]>("list_installed_games");
}

export async function removeInstalledGame(appId: number): Promise<string> {
  return invoke<string>("remove_game", { appId });
}

// ── Discord Auth ─────────────────────────────────────────────────────────────

export async function getDiscordAuth(): Promise<DiscordAuthInfo> {
  return invoke<DiscordAuthInfo>("get_discord_auth");
}

export async function signInDiscord(): Promise<DiscordAuthInfo> {
  return invoke<DiscordAuthInfo>("sign_in_discord");
}

export async function signInDiscordCode(code: string): Promise<DiscordAuthInfo> {
  return invoke<DiscordAuthInfo>("sign_in_discord_code", { code });
}

export async function signOutDiscord(): Promise<DiscordAuthInfo> {
  return invoke<DiscordAuthInfo>("sign_out_discord");
}

// ── Catalog, Installer & Download Queue ──────────────────────────────────────

export async function searchGames(query: string): Promise<CatalogGameItem[]> {
  return invoke<CatalogGameItem[]>("search_games", { query });
}

export async function getFeaturedGames(): Promise<FeaturedCatalogResponse> {
  return invoke<FeaturedCatalogResponse>("get_featured_games");
}

export async function checkGameSources(
  appId: number
): Promise<SourceAvailability[]> {
  return invoke<SourceAvailability[]>("check_game_sources", { appId });
}

export async function getSteamAppDetails(
  appId: number
): Promise<SteamAppDetails> {
  return invoke<SteamAppDetails>("get_steam_app_details", { appId });
}

export async function launchSteamGame(appId: number): Promise<LaunchOutcome> {
  if (isTauriRuntime()) {
    return invoke<LaunchOutcome>("launch_steam_game", { appId });
  }
  window.open(`steam://rungameid/${appId}`, "_blank", "noopener,noreferrer");
  return {
    launched: true,
    mode: "browser_uri",
    message: `Meluncurkan game #${appId} melalui Steam...`,
  };
}

export async function installGame(
  appId: number,
  gameName: string,
  source?: string | null
): Promise<InstallGameResult> {
  return invoke<InstallGameResult>("install_game", {
    appId,
    gameName,
    source: source ?? null,
  });
}

export async function getDownloadQueue(): Promise<DownloadProgressEvent[]> {
  return invoke<DownloadProgressEvent[]>("get_download_queue");
}

export async function cancelDownload(id: string): Promise<boolean> {
  return invoke<boolean>("cancel_download", { id });
}

export async function clearFinishedDownloads(): Promise<DownloadProgressEvent[]> {
  return invoke<DownloadProgressEvent[]>("clear_finished_downloads");
}

// ── Fixes (`Perbaikan`) ──────────────────────────────────────────────────────

export async function listFixGames(): Promise<FixListingsResponse> {
  return invoke<FixListingsResponse>("list_fix_games");
}

export async function getGameFixes(appId: number): Promise<GameFixesResponse> {
  return invoke<GameFixesResponse>("get_game_fixes", { appId });
}

export async function installGameFix(
  appId: number,
  gameName: string,
  fixId: string,
  fixTitle: string,
  slot: "manifest" | "fix"
): Promise<FixInstallOutcome> {
  return invoke<FixInstallOutcome>("install_game_fix", {
    appId,
    gameName,
    fixId,
    fixTitle,
    slot,
  });
}

export async function revertGameFix(
  appId: number,
  fixId: string
): Promise<string> {
  return invoke<string>("revert_game_fix", { appId, fixId });
}

// ── VVIP-Locked Plugin ───────────────────────────────────────────────────────

export async function verifyPluginAccess(): Promise<boolean> {
  return invoke<boolean>("verify_plugin_access");
}

export async function getPluginStatus(): Promise<PluginStatusInfo> {
  return invoke<PluginStatusInfo>("get_plugin_status");
}

export async function installOrUpdatePlugin(): Promise<PluginActionOutcome> {
  return invoke<PluginActionOutcome>("install_or_update_plugin");
}

export async function uninstallPlugin(): Promise<PluginActionOutcome> {
  return invoke<PluginActionOutcome>("uninstall_plugin");
}

// ── External Helpers & Admin ─────────────────────────────────────────────────

export async function launchRustDesk(): Promise<LaunchOutcome> {
  return invoke<LaunchOutcome>("launch_rustdesk");
}

export async function launchQuickAssist(): Promise<LaunchOutcome> {
  return invoke<LaunchOutcome>("launch_quick_assist");
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>("open_external_url", { url });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function adminFetchOverview(): Promise<AdminOverview> {
  return invoke<AdminOverview>("admin_fetch_overview");
}

// ── Window Controls ──────────────────────────────────────────────────────────

export async function minimizeAppWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().minimize();
}

export async function toggleMaximizeAppWindow(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  const win = getCurrentWindow();
  await win.toggleMaximize();
  return win.isMaximized();
}

export async function closeAppWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().close();
}

// ── Real-Time Rust Event Subscriptions ───────────────────────────────────────

export async function subscribeAppEvents(handlers: {
  onStatusUpdated: (snapshot: ClientStatusSnapshot) => void;
  onVipRevoked: (payload: VipRevokedEvent) => void;
  onHwidBanned: (snapshot: ClientStatusSnapshot) => void;
  onAnnouncementReceived: (items: GlobalAnnouncement[]) => void;
  onUpdateAvailable: (update: UpdateCheckResult) => void;
  onAuthStateChanged: (auth: DiscordAuthInfo) => void;
  onDownloadProgress: (job: DownloadProgressEvent) => void;
  onInstalledGamesChanged: (appId: number) => void;
}): Promise<UnlistenFn[]> {
  if (!isTauriRuntime()) return [];

  return Promise.all([
    listen<ClientStatusSnapshot>("status-updated", (e) =>
      handlers.onStatusUpdated(e.payload)
    ),
    listen<VipRevokedEvent>("vip-revoked", (e) =>
      handlers.onVipRevoked(e.payload)
    ),
    listen<ClientStatusSnapshot>("hwid-banned", (e) =>
      handlers.onHwidBanned(e.payload)
    ),
    listen<GlobalAnnouncement[]>("announcement-received", (e) =>
      handlers.onAnnouncementReceived(e.payload)
    ),
    listen<UpdateCheckResult>("update-available", (e) =>
      handlers.onUpdateAvailable(e.payload)
    ),
    listen<DiscordAuthInfo>("auth-state-changed", (e) =>
      handlers.onAuthStateChanged(e.payload)
    ),
    listen<DownloadProgressEvent>("download-progress", (e) =>
      handlers.onDownloadProgress(e.payload)
    ),
    listen<number>("installed-games-changed", (e) =>
      handlers.onInstalledGamesChanged(e.payload)
    ),
  ]);
}
