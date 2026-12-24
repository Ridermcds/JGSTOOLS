export type NavTabId =
  | "home"
  | "add-game"
  | "my-games"
  | "fixes"
  | "plugin"
  | "downloads"
  | "settings"
  | "admin";

export interface HwidStatus {
  hwid: string;
  admin_note: string | null;
  is_banned: boolean;
  is_permanent_ban: boolean;
  ban_reason: string | null;
  banned_until: string | null;
  remaining_seconds: number;
  server_now: string | null;
  is_vip: boolean;
  is_permanent_vip: boolean;
  vip_code: string | null;
  vip_expires_at: string | null;
  vip_remaining_seconds: number;
  vip_expired: boolean;
  games_added_count: number;
  vip_daily_limit: number;
  vip_daily_used: number;
  vip_daily_remaining: number;
  vip_today_app_ids: string[];
  next_reset_at: string | null;
  reset_in_seconds: number;
}

export interface ClientStatusSnapshot {
  hwid: string;
  app_version: string;
  is_admin_build: boolean;
  online_synced: boolean;
  last_synced_wib: string | null;
  close_to_tray: boolean;
  start_with_windows: boolean;
  auto_update_apps: boolean;
  onboarding_completed: boolean;
  has_ever_redeemed: boolean;
  unlocked_game_ids: number[];
  status: HwidStatus;
  live_ban_remaining_seconds: number;
  live_vip_remaining_seconds: number;
  live_reset_in_seconds: number;
}

export interface VipRevokedEvent {
  expired: boolean;
  snapshot: ClientStatusSnapshot;
}

export interface DiscordAuthInfo {
  is_signed_in: boolean;
  is_signing_in: boolean;
  display_name: string | null;
  email: string | null;
  avatar_url: string | null;
}

export interface SteamStatusInfo {
  steam_path: string | null;
  is_valid: boolean;
  is_overridden: boolean;
  is_running: boolean;
  stplug_in_dir: string | null;
  stplug_in_exists: boolean;
  depotcache_dir: string | null;
  installed_game_count: number;
}

export interface InstalledGameEntry {
  app_id: number;
  name: string;
  lua_path: string;
  cover_url: string;
  added_at: string | null;
  source: string | null;
  is_on_disk: boolean;
  install_dir: string | null;
}

export interface RedeemCodeOutcome {
  success: boolean;
  status: string;
  is_vip_code: boolean;
  was_already_vip: boolean;
  vip_expires_at: string | null;
  vip_remaining_seconds: number;
  is_permanent_vip: boolean;
  game_app_id: number | null;
  game_name: string | null;
  is_dlc: boolean;
  message: string;
}

export interface CatalogGameItem {
  app_id: number;
  name: string;
  image: string;
  is_unlocked: boolean;
  is_installed: boolean;
}

export interface FeaturedCatalogResponse {
  top_sellers: CatalogGameItem[];
  new_releases: CatalogGameItem[];
}

export interface SourceAvailability {
  name: string;
  display_name: string;
  status: string;
  available: boolean;
  requires_key: boolean;
}

export interface DownloadProgressEvent {
  id: string;
  app_id: number;
  game_name: string;
  kind: string;
  stage: string;
  percent: number;
  speed: string;
  status: "queued" | "downloading" | "installing" | "completed" | "failed" | "cancelled";
  error: string | null;
}

export type InstallGameResult =
  | {
      outcome: "installed";
      app_id: number;
      game_name: string;
      source: string;
      lua_installed: boolean;
      manifest_count: number;
      message: string;
    }
  | {
      outcome: "daily_limit_reached";
      limit: number;
      used: number;
      reset_in_seconds: number;
      message: string;
    }
  | {
      outcome: "locked";
      app_id: number;
      message: string;
    }
  | {
      outcome: "auth_required";
      message: string;
    }
  | {
      outcome: "banned";
      reason: string;
    }
  | {
      outcome: "cancelled";
      message: string;
    };

export interface FixTag {
  id: string;
  name: string;
  slug: string;
  color: string | null;
}

export interface FixGameListingItem {
  app_id: string;
  name: string;
  header_image: string;
  fix_count: number;
  tags: FixTag[];
  is_in_library: boolean;
}

export interface FixListingsResponse {
  games: FixGameListingItem[];
  tags: FixTag[];
}

export interface GameFixDetailItem {
  id: string;
  title: string;
  description: string | null;
  tags: FixTag[];
  has_manifest: boolean;
  has_fix: boolean;
  manifest_filename: string | null;
  fix_filename: string | null;
  created_at: string | null;
  game_installed_on_disk: boolean;
  is_applied: boolean;
}

export interface GameFixesResponse {
  app_id: number;
  install_dir: string | null;
  fixes: GameFixDetailItem[];
}

export interface FixInstallOutcome {
  success: boolean;
  message: string;
  files_applied: number;
}

export interface PluginStatusInfo {
  frontend_installed: boolean;
  dll_installed: boolean;
  dll_matches_latest: boolean;
  installed_tag: string | null;
  latest_tag: string | null;
  update_available: boolean;
  offline: boolean;
  steam_found: boolean;
}

export interface PluginActionOutcome {
  success: boolean;
  installed_tag: string | null;
  message: string;
}

export interface GlobalAnnouncement {
  id: number;
  title: string;
  message: string;
  level: "info" | "promo" | "warning" | "urgent" | string;
  target_audience: string;
  action_label: string | null;
  action_url: string | null;
  is_active: boolean;
  expires_at: string | null;
  created_at: string | null;
}

export interface UpdateCheckResult {
  current_version: string;
  latest_version: string | null;
  update_available: boolean;
  is_mandatory: boolean;
  release_notes: string | null;
  download_url: string | null;
}

export interface AppBootstrapInfo {
  snapshot: ClientStatusSnapshot;
  auth: DiscordAuthInfo;
  steam: SteamStatusInfo;
  announcements: GlobalAnnouncement[];
  update: UpdateCheckResult | null;
  downloads: DownloadProgressEvent[];
}

export interface DiagnosticEntry {
  timestamp_wib: string;
  level: string;
  source: string;
  message: string;
}

export interface LaunchOutcome {
  launched: boolean;
  mode: string;
  message: string;
}

export interface RedeemKeyResult {
  status: string;
  app_id: number | null;
  game_name: string | null;
  is_dlc: boolean;
  message: string;
}

export interface AdminOverview {
  admin_configured: boolean;
  total_devices: number;
  vip_devices: number;
  banned_devices: number;
  active_announcements: number;
}

export interface ToastNotice {
  id: number;
  kind: "info" | "success" | "warning" | "error";
  title: string;
  description?: string;
}

export type TourStepIndex = 0 | 1 | 2 | 3 | 4;

export interface DailyLimitModalData {
  limit: number;
  used: number;
  reset_in_seconds: number;
}

export interface SteamMovieItem {
  id: number;
  name: string;
  thumbnail: string;
  mp4_480: string | null;
  mp4_max: string | null;
  webm_480: string | null;
  webm_max: string | null;
  hls_h264: string | null;
}

export interface SteamScreenshotItem {
  id: number;
  thumbnail: string;
  full: string;
}

export interface SteamDlcItem {
  app_id: number;
  name: string;
}

export interface SteamAppDetails {
  app_id: number;
  name: string;
  short_description: string;
  header_image: string;
  background_image: string | null;
  release_date: string | null;
  developers: string[];
  publishers: string[];
  genres: string[];
  metacritic_score: number | null;
  movies: SteamMovieItem[];
  screenshots: SteamScreenshotItem[];
  dlcs: SteamDlcItem[];
  dlc_count: number;
}

export interface WishlistGameItem {
  app_id: number;
  name: string;
  image: string;
  added_at: string;
}

export type InstallQueueStatus =
  | "pending"
  | "installing"
  | "completed"
  | "failed"
  | "cancelled";

export interface InstallQueueItem {
  app_id: number;
  name: string;
  image: string;
  status: InstallQueueStatus;
  error?: string | null;
}

export type VvipMainTab = "explore" | "my-games" | "wishlist";

export type VvipUtilityView =
  | "fixes"
  | "plugin"
  | "downloads"
  | "settings"
  | "admin"
  | null;
