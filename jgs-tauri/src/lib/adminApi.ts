//! Admin-only Tauri IPC bridge — only bundled when `VITE_ADMIN_BUILD=1`.

import { invoke } from "@tauri-apps/api/core";
import type { GlobalAnnouncement } from "../types/app";

export interface AdminRedeemCodeRow {
  code: string;
  app_id: number;
  game_name: string;
  is_dlc: boolean;
  is_redeemed: boolean;
  bound_hwid: string | null;
  created_at: string | null;
  redeemed_at: string | null;
  duration_days: number | null;
  admin_note: string | null;
  is_vip_code: boolean;
}

export interface BatchGenerateCodesRequest {
  is_vip: boolean;
  count: number;
  app_id: number;
  game_name: string;
  is_dlc: boolean;
  vip_duration_days: number | null;
  admin_note: string | null;
}

export interface BatchGenerateCodesResponse {
  codes: string[];
  count: number;
  message: string;
}

export interface AdminMutationOutcome {
  ok: boolean;
  affected_rows: number;
  message: string;
}

export interface AdminDeviceRow {
  hwid: string;
  device_label: string | null;
  app_version: string | null;
  is_vip: boolean;
  vip_code: string | null;
  vip_expires_at: string | null;
  is_banned: boolean;
  ban_reason: string | null;
  banned_at: string | null;
  banned_until: string | null;
  games_added_count: number;
  last_game_appid: string | null;
  last_game_name: string | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
  vip_daily_limit: number;
  vip_quota_reset_at: string | null;
  vip_today_count: number;
  vip_today_date: string | null;
  admin_note: string | null;
}

export interface AdminGameAddLogRow {
  id: number;
  hwid: string;
  app_id: string;
  game_name: string;
  action_type: string;
  redeem_code: string | null;
  app_version: string | null;
  created_at: string | null;
}

export interface AdminDevicesAndLogsResponse {
  devices: AdminDeviceRow[];
  logs: AdminGameAddLogRow[];
  jakarta_today: string;
  server_utc_now: string;
}

export interface CreateAnnouncementRequest {
  title: string;
  message: string;
  level: string;
  target_audience: string;
  action_label: string | null;
  action_url: string | null;
  duration_hours: number | null;
}

export interface AdminAppVersionRow {
  id: number | null;
  version: string;
  download_url: string | null;
  changelog: string | null;
  is_mandatory: boolean;
  is_active: boolean;
  created_at: string | null;
}

export interface AdminAppVersionsResponse {
  table_ready: boolean;
  versions: AdminAppVersionRow[];
  note: string | null;
}

export interface PublishVersionRequest {
  version: string;
  download_url: string;
  changelog: string;
  is_mandatory: boolean;
}

export async function adminListCodes(): Promise<AdminRedeemCodeRow[]> {
  return invoke<AdminRedeemCodeRow[]>("admin_list_codes");
}

export async function adminBatchGenerateCodes(
  request: BatchGenerateCodesRequest
): Promise<BatchGenerateCodesResponse> {
  return invoke<BatchGenerateCodesResponse>("admin_batch_generate_codes", {
    request,
  });
}

export async function adminRevokeCode(
  code: string
): Promise<AdminMutationOutcome> {
  return invoke<AdminMutationOutcome>("admin_revoke_code", { code });
}

export async function adminResetCodeHwid(
  code: string
): Promise<AdminMutationOutcome> {
  return invoke<AdminMutationOutcome>("admin_reset_code_hwid", { code });
}

export async function adminGetDevicesAndLogs(): Promise<AdminDevicesAndLogsResponse> {
  return invoke<AdminDevicesAndLogsResponse>("admin_get_devices_and_logs");
}

export async function adminUpdateDeviceNote(
  hwid: string,
  adminNote: string
): Promise<AdminMutationOutcome> {
  return invoke<AdminMutationOutcome>("admin_update_device_note", {
    hwid,
    adminNote,
  });
}

export async function adminBanHwid(
  hwid: string,
  durationHours: number | null,
  reason: string
): Promise<AdminMutationOutcome> {
  return invoke<AdminMutationOutcome>("admin_ban_hwid", {
    hwid,
    durationHours,
    reason,
  });
}

export async function adminUnbanHwid(
  hwid: string
): Promise<AdminMutationOutcome> {
  return invoke<AdminMutationOutcome>("admin_unban_hwid", { hwid });
}

export async function adminRevokeDeviceVip(
  hwid: string,
  vipCode: string | null
): Promise<AdminMutationOutcome> {
  return invoke<AdminMutationOutcome>("admin_revoke_device_vip", {
    hwid,
    vipCode,
  });
}

export async function adminSetVipDuration(
  hwid: string,
  durationDays: number | null
): Promise<AdminMutationOutcome> {
  return invoke<AdminMutationOutcome>("admin_set_vip_duration", {
    hwid,
    durationDays,
  });
}

export async function adminResetVipQuota(
  hwid: string
): Promise<AdminMutationOutcome> {
  return invoke<AdminMutationOutcome>("admin_reset_vip_quota", { hwid });
}

export async function adminListAnnouncements(): Promise<GlobalAnnouncement[]> {
  return invoke<GlobalAnnouncement[]>("admin_list_announcements");
}

export async function adminCreateAnnouncement(
  request: CreateAnnouncementRequest
): Promise<GlobalAnnouncement> {
  return invoke<GlobalAnnouncement>("admin_create_announcement", { request });
}

export async function adminToggleAnnouncement(
  id: number,
  isActive: boolean
): Promise<AdminMutationOutcome> {
  return invoke<AdminMutationOutcome>("admin_toggle_announcement", {
    id,
    isActive,
  });
}

export async function adminDeleteAnnouncement(
  id: number
): Promise<AdminMutationOutcome> {
  return invoke<AdminMutationOutcome>("admin_delete_announcement", { id });
}

export async function adminGetActiveVersion(): Promise<AdminAppVersionsResponse> {
  return invoke<AdminAppVersionsResponse>("admin_get_active_version");
}

export async function adminPublishVersion(
  request: PublishVersionRequest
): Promise<AdminMutationOutcome> {
  return invoke<AdminMutationOutcome>("admin_publish_version", { request });
}

export async function adminDisableActiveVersion(): Promise<AdminMutationOutcome> {
  return invoke<AdminMutationOutcome>("admin_disable_active_version");
}

export interface AdminSteamGameItem {
  app_id: number;
  name: string;
  tiny_image: string;
  header_image: string;
  item_type: string | null;
}

export async function adminSearchSteamGames(
  query: string
): Promise<AdminSteamGameItem[]> {
  return invoke<AdminSteamGameItem[]>("admin_search_steam_games", { query });
}
