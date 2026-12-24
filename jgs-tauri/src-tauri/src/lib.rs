//! Project B Unlocker (JGS Tools) — Tauri v2 Native Rust Backend (Phase 1 + Phase 2).

#[cfg(feature = "admin-build")]
pub mod admin;
pub mod auth;
pub mod catalog;
pub mod config;
pub mod diagnostics;
pub mod fixes;
pub mod hwid;
pub mod installer;
pub mod plugin;
pub mod redeem;
pub mod remote;
pub mod secrets;
pub mod steam;
pub mod supabase;
pub mod watcher;

use serde::Serialize;
use serde_json::Value;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_clipboard_manager::ClipboardExt;

use crate::auth::{AuthManager, DiscordAuthInfo};
use crate::catalog::{
    CatalogGameItem, FeaturedCatalogResponse, SourceAvailability, SteamAppDetails,
};
use crate::diagnostics::DiagnosticEntry;
use crate::fixes::{FixInstallOutcome, FixListingsResponse, GameFixesResponse};
use crate::installer::{DownloadProgressEvent, InstallGameResult};
use crate::plugin::{PluginActionOutcome, PluginStatusInfo};
use crate::redeem::RedeemCodeOutcome;
use crate::remote::LaunchOutcome;
use crate::steam::{InstalledGameEntry, SteamStatusInfo};
use crate::supabase::{
    GlobalAnnouncement, LogGameAddPayload, RedeemKeyResult, SupabaseClient, UpdateCheckResult,
};
use crate::watcher::{AppState, ClientStatusSnapshot};

#[derive(Debug, Clone, Serialize)]
pub struct AppBootstrapInfo {
    pub snapshot: ClientStatusSnapshot,
    pub auth: DiscordAuthInfo,
    pub steam: SteamStatusInfo,
    pub announcements: Vec<GlobalAnnouncement>,
    pub update: Option<UpdateCheckResult>,
    pub downloads: Vec<DownloadProgressEvent>,
}

// ── Core Status, Bootstrap & Diagnostics Commands ────────────────────────────

#[tauri::command]
fn get_hwid(state: State<'_, AppState>) -> String {
    state.hwid.clone()
}

#[tauri::command]
fn get_bootstrap_state(state: State<'_, AppState>) -> AppBootstrapInfo {
    let snapshot = state.build_client_snapshot();
    let auth = state.auth.info();
    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    let steam = steam::get_steam_status(steam_override.as_deref());
    let downloads = state.downloads.snapshot();
    let (announcements, update) = {
        let guard = state.enforcement.lock().expect("enforcement lock");
        (
            guard.latest_announcements.clone(),
            guard.latest_update.clone(),
        )
    };
    AppBootstrapInfo {
        snapshot,
        auth,
        steam,
        announcements,
        update,
        downloads,
    }
}

#[tauri::command]
async fn check_hwid_status(app: AppHandle) -> Result<ClientStatusSnapshot, String> {
    watcher::poll_status_once(&app).await
}

#[tauri::command]
async fn log_customer_game_add(
    state: State<'_, AppState>,
    payload: LogGameAddPayload,
) -> Result<Value, String> {
    state.ensure_not_banned()?;
    state
        .supabase
        .log_customer_game_add(
            &state.hwid,
            &state.device_label,
            &state.app_version,
            &payload,
            Some(&state.diagnostics),
        )
        .await
}

#[tauri::command]
async fn fetch_active_announcements(app: AppHandle) -> Result<Vec<GlobalAnnouncement>, String> {
    watcher::poll_announcements_once(&app).await
}

#[tauri::command]
async fn check_app_version(app: AppHandle) -> Result<UpdateCheckResult, String> {
    watcher::poll_update_once(&app).await
}

#[tauri::command]
async fn claim_redeem_key(
    app: AppHandle,
    state: State<'_, AppState>,
    code: String,
) -> Result<RedeemKeyResult, String> {
    state.ensure_not_banned()?;
    let res = state
        .supabase
        .claim_redeem_key(&code, &state.hwid, Some(&state.diagnostics))
        .await?;

    if res.status == "ok" {
        let _ = watcher::poll_status_once(&app).await;
    }

    Ok(res)
}

#[tauri::command]
async fn redeem_code(app: AppHandle, code: String) -> Result<RedeemCodeOutcome, String> {
    redeem::redeem_code_flow(&app, &code).await
}

#[tauri::command]
fn get_diagnostic_logs(state: State<'_, AppState>) -> Vec<DiagnosticEntry> {
    state.diagnostics.snapshot()
}

#[tauri::command]
fn copy_support_report(app: AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    let summary = state.account_status_summary();
    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    let st = steam::get_steam_status(steam_override.as_deref());
    let steam_status_text = if st.is_running {
        format!("Berjalan (Aktif, {} game JGS)", st.installed_game_count)
    } else if st.is_valid {
        format!("Tidak Berjalan ({} game JGS)", st.installed_game_count)
    } else {
        "Steam Tidak Ditemukan".to_string()
    };
    let steam_folder_text = st
        .steam_path
        .unwrap_or_else(|| "Tidak Ditemukan".to_string());

    let report = state.diagnostics.build_support_report_with_steam(
        &state.app_version,
        &state.hwid,
        &summary,
        secrets::is_admin_build(),
        Some(&steam_status_text),
        Some(&steam_folder_text),
    );

    if let Err(e) = app.clipboard().write_text(report.clone()) {
        state
            .diagnostics
            .log_warn("clipboard", format!("Gagal menulis clipboard OS: {e}"));
    }

    Ok(report)
}

#[tauri::command]
fn copy_text_to_clipboard(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard()
        .write_text(text)
        .map_err(|e| format!("Gagal menyalin ke clipboard: {e}"))
}

// ── Preferences, Startup & Onboarding Commands ───────────────────────────────

#[tauri::command]
fn set_close_to_tray(state: State<'_, AppState>, enabled: bool) -> bool {
    {
        let mut guard = state.enforcement.lock().expect("enforcement lock");
        guard.close_to_tray = enabled;
    }
    let mut cfg = state.config.lock().expect("config lock");
    cfg.close_to_tray = enabled;
    let _ = config::save_config(&cfg);
    cfg.close_to_tray
}

#[tauri::command]
fn set_auto_update_apps(state: State<'_, AppState>, enabled: bool) -> bool {
    let mut cfg = state.config.lock().expect("config lock");
    cfg.auto_update_apps = enabled;
    let _ = config::save_config(&cfg);
    cfg.auto_update_apps
}

#[tauri::command]
fn set_start_with_windows(state: State<'_, AppState>, enabled: bool) -> Result<bool, String> {
    config::apply_windows_startup_registry(enabled)?;
    let mut cfg = state.config.lock().expect("config lock");
    cfg.start_with_windows = enabled;
    if enabled {
        cfg.startup_deferred_applied = true;
    }
    let _ = config::save_config(&cfg);
    Ok(cfg.start_with_windows)
}

#[tauri::command]
fn complete_onboarding(app: AppHandle, state: State<'_, AppState>) -> ClientStatusSnapshot {
    {
        let mut cfg = state.config.lock().expect("config lock");
        cfg.onboarding_completed = true;
        // Defender-friendly deferred Windows startup registration on completed onboarding
        if !cfg.startup_deferred_applied {
            cfg.startup_deferred_applied = true;
            if config::apply_windows_startup_registry(true).is_ok() {
                cfg.start_with_windows = true;
            }
        }
        let _ = config::save_config(&cfg);
    }
    let snap = state.build_client_snapshot();
    let _ = app.emit("status-updated", &snap);
    snap
}

// ── Steam Engine Commands ────────────────────────────────────────────────────

#[tauri::command]
fn get_steam_status(state: State<'_, AppState>) -> SteamStatusInfo {
    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    steam::get_steam_status(steam_override.as_deref())
}

#[tauri::command]
fn set_steam_path_override(
    state: State<'_, AppState>,
    path: Option<String>,
) -> Result<SteamStatusInfo, String> {
    let cleaned = path.and_then(|p| {
        let t = p.trim().to_string();
        if t.is_empty() {
            None
        } else {
            Some(t)
        }
    });
    if let Some(ref candidate) = cleaned {
        let p = std::path::Path::new(candidate);
        if !p.is_dir() {
            return Err("Folder yang dimasukkan tidak ditemukan di disk.".to_string());
        }
    }
    {
        let mut cfg = state.config.lock().expect("config lock");
        cfg.steam_path_override = cleaned.clone();
        config::save_config(&cfg)?;
    }
    Ok(steam::get_steam_status(cleaned.as_deref()))
}

#[tauri::command]
fn ensure_stplug_in_dir(state: State<'_, AppState>) -> Result<SteamStatusInfo, String> {
    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    steam::ensure_stplug_in_dir(steam_override.as_deref())?;
    Ok(steam::get_steam_status(steam_override.as_deref()))
}

#[tauri::command]
fn restart_steam(state: State<'_, AppState>) -> Result<LaunchOutcome, String> {
    state.ensure_not_banned()?;
    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    steam::restart_steam(steam_override.as_deref(), Some(&state.diagnostics))
}

#[tauri::command]
fn list_installed_games(state: State<'_, AppState>) -> Vec<InstalledGameEntry> {
    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    let meta = state
        .entitlements
        .lock()
        .expect("entitlements lock")
        .games_meta
        .clone();
    steam::list_installed_games(steam_override.as_deref(), &meta)
}

#[tauri::command]
fn remove_game(app: AppHandle, state: State<'_, AppState>, app_id: u64) -> Result<String, String> {
    state.ensure_not_banned()?;
    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    let msg = steam::remove_installed_game(
        steam_override.as_deref(),
        app_id,
        Some(&state.diagnostics),
    )?;
    let _ = app.emit("installed-games-changed", app_id);
    Ok(msg)
}

#[tauri::command]
fn relock_vip_games(state: State<'_, AppState>) -> bool {
    let mut ent = state.entitlements.lock().expect("entitlements lock");
    let mut cfg = state.config.lock().expect("config lock");
    steam::relock_vip_games(&mut ent, &mut cfg, Some(&state.diagnostics))
}

// ── Discord OAuth Commands ───────────────────────────────────────────────────

#[tauri::command]
fn get_discord_auth(state: State<'_, AppState>) -> DiscordAuthInfo {
    state.auth.info()
}

#[tauri::command]
async fn sign_in_discord(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<DiscordAuthInfo, String> {
    state.ensure_not_banned()?;
    state
        .auth
        .sign_in_discord(&app, Some(&state.diagnostics))
        .await
}

#[tauri::command]
async fn sign_in_discord_code(
    app: AppHandle,
    state: State<'_, AppState>,
    code: String,
) -> Result<DiscordAuthInfo, String> {
    state.ensure_not_banned()?;
    state
        .auth
        .sign_in_with_bot_code(&code, &app, Some(&state.diagnostics))
        .await
}

#[tauri::command]
fn sign_out_discord(app: AppHandle, state: State<'_, AppState>) -> DiscordAuthInfo {
    state.auth.sign_out(&app)
}

// ── Catalog, Game Install & Download Queue Commands ──────────────────────────

#[tauri::command]
async fn search_games(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<CatalogGameItem>, String> {
    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    let is_vip = state
        .enforcement
        .lock()
        .expect("enforcement lock")
        .last_status
        .as_ref()
        .map(|s| s.is_vip)
        .unwrap_or(false);
    let unlocked = state
        .entitlements
        .lock()
        .expect("entitlements lock")
        .unlocked_app_ids
        .clone();

    catalog::search_games(
        &query,
        steam_override.as_deref(),
        is_vip || secrets::is_admin_build(),
        &unlocked,
        Some(&state.diagnostics),
    )
    .await
}

#[tauri::command]
async fn get_featured_games(
    state: State<'_, AppState>,
) -> Result<FeaturedCatalogResponse, String> {
    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    let is_vip = state
        .enforcement
        .lock()
        .expect("enforcement lock")
        .last_status
        .as_ref()
        .map(|s| s.is_vip)
        .unwrap_or(false);
    let unlocked = state
        .entitlements
        .lock()
        .expect("entitlements lock")
        .unlocked_app_ids
        .clone();

    catalog::get_featured_games(
        steam_override.as_deref(),
        is_vip || secrets::is_admin_build(),
        &unlocked,
        Some(&state.diagnostics),
    )
    .await
}

#[tauri::command]
async fn check_game_sources(
    state: State<'_, AppState>,
    app_id: u64,
) -> Result<Vec<SourceAvailability>, String> {
    catalog::check_game_sources(app_id, Some(&state.diagnostics)).await
}

#[tauri::command]
async fn get_steam_app_details(
    state: State<'_, AppState>,
    app_id: u64,
) -> Result<SteamAppDetails, String> {
    catalog::get_steam_app_details(app_id, Some(&state.diagnostics)).await
}

#[tauri::command]
fn launch_steam_game(state: State<'_, AppState>, app_id: u64) -> Result<LaunchOutcome, String> {
    state.ensure_not_banned()?;
    remote::open_steam_run_uri(app_id, Some(&state.diagnostics))
}

#[tauri::command]
async fn install_game(
    app: AppHandle,
    app_id: u64,
    game_name: String,
    source: Option<String>,
) -> Result<InstallGameResult, String> {
    installer::install_game_flow(&app, app_id, game_name, source).await
}

#[tauri::command]
fn get_download_queue(state: State<'_, AppState>) -> Vec<DownloadProgressEvent> {
    state.downloads.snapshot()
}

#[tauri::command]
fn cancel_download(state: State<'_, AppState>, id: String) -> bool {
    state.downloads.cancel_job(&id)
}

#[tauri::command]
fn clear_finished_downloads(state: State<'_, AppState>) -> Vec<DownloadProgressEvent> {
    state.downloads.clear_finished()
}

// ── Fixes (`Perbaikan`) Commands ─────────────────────────────────────────────

#[tauri::command]
async fn list_fix_games(state: State<'_, AppState>) -> Result<FixListingsResponse, String> {
    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    fixes::list_fix_games(steam_override.as_deref(), Some(&state.diagnostics)).await
}

#[tauri::command]
async fn get_game_fixes(
    state: State<'_, AppState>,
    app_id: u64,
) -> Result<GameFixesResponse, String> {
    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    fixes::get_game_fixes(app_id, steam_override.as_deref(), Some(&state.diagnostics)).await
}

#[tauri::command]
async fn install_game_fix(
    app: AppHandle,
    app_id: u64,
    game_name: String,
    fix_id: String,
    fix_title: String,
    slot: String,
) -> Result<FixInstallOutcome, String> {
    fixes::install_game_fix(&app, app_id, game_name, fix_id, fix_title, slot).await
}

#[tauri::command]
fn revert_game_fix(
    state: State<'_, AppState>,
    app_id: u64,
    fix_id: String,
) -> Result<String, String> {
    state.ensure_not_banned()?;
    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    fixes::revert_game_fix(steam_override.as_deref(), app_id, &fix_id)
}

// ── VVIP-Locked Plugin Commands ──────────────────────────────────────────────

#[tauri::command]
fn verify_plugin_access(state: State<'_, AppState>) -> Result<bool, String> {
    state.ensure_vip_or_admin()?;
    Ok(true)
}

#[tauri::command]
async fn get_plugin_status(app: AppHandle) -> Result<PluginStatusInfo, String> {
    plugin::get_plugin_status(&app).await
}

#[tauri::command]
async fn install_or_update_plugin(app: AppHandle) -> Result<PluginActionOutcome, String> {
    plugin::install_or_update_plugin(&app).await
}

#[tauri::command]
async fn uninstall_plugin(app: AppHandle) -> Result<PluginActionOutcome, String> {
    plugin::uninstall_plugin(&app).await
}

// ── Safe External Support Launchers ──────────────────────────────────────────

#[tauri::command]
fn launch_rustdesk(state: State<'_, AppState>) -> Result<LaunchOutcome, String> {
    remote::launch_rustdesk_internal(Some(&state.diagnostics))
}

#[tauri::command]
fn launch_quick_assist(state: State<'_, AppState>) -> Result<LaunchOutcome, String> {
    remote::launch_quick_assist_internal(Some(&state.diagnostics))
}

#[tauri::command]
fn open_external_url(state: State<'_, AppState>, url: String) -> Result<(), String> {
    remote::open_https_url(&url, Some(&state.diagnostics))
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_fetch_overview(
    state: State<'_, AppState>,
) -> Result<supabase::AdminOverview, String> {
    state
        .supabase
        .admin_fetch_overview(Some(&state.diagnostics))
        .await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_list_codes(
    state: State<'_, AppState>,
) -> Result<Vec<admin::AdminRedeemCodeRow>, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client.list_codes(Some(&state.diagnostics)).await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_batch_generate_codes(
    state: State<'_, AppState>,
    request: admin::BatchGenerateCodesRequest,
) -> Result<admin::BatchGenerateCodesResponse, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client
        .batch_generate_codes(&request, Some(&state.diagnostics))
        .await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_revoke_code(
    state: State<'_, AppState>,
    code: String,
) -> Result<admin::AdminMutationOutcome, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client.revoke_code(&code, Some(&state.diagnostics)).await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_reset_code_hwid(
    state: State<'_, AppState>,
    code: String,
) -> Result<admin::AdminMutationOutcome, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client
        .reset_code_hwid(&code, Some(&state.diagnostics))
        .await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_get_devices_and_logs(
    state: State<'_, AppState>,
) -> Result<admin::AdminDevicesAndLogsResponse, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client.get_devices_and_logs(Some(&state.diagnostics)).await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_update_device_note(
    state: State<'_, AppState>,
    hwid: String,
    admin_note: String,
) -> Result<admin::AdminMutationOutcome, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client
        .update_device_note(&hwid, &admin_note, Some(&state.diagnostics))
        .await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_ban_hwid(
    state: State<'_, AppState>,
    hwid: String,
    duration_hours: Option<i64>,
    reason: String,
) -> Result<admin::AdminMutationOutcome, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client
        .ban_hwid(&hwid, duration_hours, &reason, Some(&state.diagnostics))
        .await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_unban_hwid(
    state: State<'_, AppState>,
    hwid: String,
) -> Result<admin::AdminMutationOutcome, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client.unban_hwid(&hwid, Some(&state.diagnostics)).await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_revoke_device_vip(
    state: State<'_, AppState>,
    hwid: String,
    vip_code: Option<String>,
) -> Result<admin::AdminMutationOutcome, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client
        .revoke_device_vip(&hwid, vip_code.as_deref(), Some(&state.diagnostics))
        .await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_set_vip_duration(
    state: State<'_, AppState>,
    hwid: String,
    duration_days: Option<i64>,
) -> Result<admin::AdminMutationOutcome, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client
        .set_vip_duration(&hwid, duration_days, Some(&state.diagnostics))
        .await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_reset_vip_quota(
    state: State<'_, AppState>,
    hwid: String,
) -> Result<admin::AdminMutationOutcome, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client
        .reset_vip_quota(&hwid, Some(&state.diagnostics))
        .await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_list_announcements(
    state: State<'_, AppState>,
) -> Result<Vec<GlobalAnnouncement>, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client.list_announcements(Some(&state.diagnostics)).await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_create_announcement(
    state: State<'_, AppState>,
    request: admin::CreateAnnouncementRequest,
) -> Result<GlobalAnnouncement, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client
        .create_announcement(&request, Some(&state.diagnostics))
        .await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_toggle_announcement(
    state: State<'_, AppState>,
    id: i64,
    is_active: bool,
) -> Result<admin::AdminMutationOutcome, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client
        .toggle_announcement(id, is_active, Some(&state.diagnostics))
        .await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_delete_announcement(
    state: State<'_, AppState>,
    id: i64,
) -> Result<admin::AdminMutationOutcome, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client
        .delete_announcement(id, Some(&state.diagnostics))
        .await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_get_active_version(
    state: State<'_, AppState>,
) -> Result<admin::AdminAppVersionsResponse, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client.get_active_versions(Some(&state.diagnostics)).await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_publish_version(
    state: State<'_, AppState>,
    request: admin::PublishVersionRequest,
) -> Result<admin::AdminMutationOutcome, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client
        .publish_version(&request, Some(&state.diagnostics))
        .await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_disable_active_version(
    state: State<'_, AppState>,
) -> Result<admin::AdminMutationOutcome, String> {
    let client = admin::AdminSupabaseClient::new()?;
    client
        .disable_active_version(Some(&state.diagnostics))
        .await
}

#[cfg(feature = "admin-build")]
#[tauri::command]
async fn admin_search_steam_games(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<admin::AdminSteamGameItem>, String> {
    admin::search_steam_games(&query, Some(&state.diagnostics)).await
}

// ── Native Vibrancy & System Tray Setup ──────────────────────────────────────

fn apply_native_window_vibrancy(window: &tauri::WebviewWindow) {
    #[cfg(target_os = "windows")]
    {
        if window_vibrancy::apply_mica(window, Some(true)).is_err() {
            let _ = window_vibrancy::apply_acrylic(window, Some((14, 18, 28, 175)));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = window;
    }
}

fn restore_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    #[cfg(not(feature = "admin-build"))]
    watcher::trigger_focus_recheck(app.clone());
}

#[cfg(feature = "admin-build")]
fn setup_system_tray(app: &tauri::App) -> tauri::Result<()> {
    let open_item =
        MenuItem::with_id(app, "tray_open", "Buka JGS Admin Panel", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "Keluar", true, None::<&str>)?;

    let menu = Menu::with_items(app, &[&open_item, &separator, &quit_item])?;

    let mut tray_builder = TrayIconBuilder::with_id("jgs-tray")
        .menu(&menu)
        .tooltip("JGS Admin Panel — Joshua Gaming Shop")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray_open" => restore_main_window(app),
            "tray_quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                restore_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        tray_builder = tray_builder.icon(icon.clone());
    }

    tray_builder.build(app)?;
    Ok(())
}

#[cfg(not(feature = "admin-build"))]
fn setup_system_tray(app: &tauri::App) -> tauri::Result<()> {
    let open_item =
        MenuItem::with_id(app, "tray_open", "Buka Project B Unlocker", true, None::<&str>)?;
    let restart_steam_item =
        MenuItem::with_id(app, "tray_restart_steam", "Mulai Ulang Steam", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "Keluar", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[&open_item, &restart_steam_item, &separator, &quit_item],
    )?;

    let mut tray_builder = TrayIconBuilder::with_id("jgs-tray")
        .menu(&menu)
        .tooltip("Project B Unlocker — JGS Tools")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray_open" => restore_main_window(app),
            "tray_restart_steam" => {
                let state = app.state::<AppState>();
                if state.ensure_not_banned().is_ok() {
                    let steam_override = state
                        .config
                        .lock()
                        .expect("config lock")
                        .steam_path_override
                        .clone();
                    let _ = steam::restart_steam(
                        steam_override.as_deref(),
                        Some(&state.diagnostics),
                    );
                }
            }
            "tray_quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                restore_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        tray_builder = tray_builder.icon(icon.clone());
    }

    tray_builder.build(app)?;
    Ok(())
}

// ── Tauri Application Entry ──────────────────────────────────────────────────

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let machine_hwid = hwid::compute_local_hwid();
    let device_label = hwid::get_device_label();
    let supabase_client =
        SupabaseClient::new().expect("Failed to initialize rustls Supabase HTTP client");
    let auth_manager = AuthManager::new().expect("Failed to initialize Discord Auth manager");
    let app_state = AppState::new(machine_hwid, device_label, supabase_client, auth_manager);

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(app_state)
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                apply_native_window_vibrancy(&window);

                #[cfg(feature = "admin-build")]
                let _ = window.set_title("JGS Admin Panel — Joshua Gaming Shop");

                // Support `--minimized` startup flag quietly into System Tray
                #[cfg(not(feature = "admin-build"))]
                if std::env::args().any(|a| a == "--minimized") {
                    let _ = window.hide();
                    let state = app.state::<AppState>();
                    if let Ok(mut guard) = state.enforcement.lock() {
                        guard.is_window_hidden_or_minimized = true;
                    };
                }
            }

            if let Err(e) = setup_system_tray(app) {
                let state = app.state::<AppState>();
                state
                    .diagnostics
                    .log_warn("tray", format!("Tray sistem tidak tersedia: {e}"));
            }

            #[cfg(not(feature = "admin-build"))]
            watcher::start_background_watcher(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                #[cfg(not(feature = "admin-build"))]
                WindowEvent::CloseRequested { api, .. } => {
                    let close_to_tray = {
                        let state = window.state::<AppState>();
                        let mut guard = state.enforcement.lock().expect("enforcement lock");
                        if guard.close_to_tray {
                            guard.is_window_hidden_or_minimized = true;
                        }
                        guard.close_to_tray
                    };

                    if close_to_tray {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
                #[cfg(not(feature = "admin-build"))]
                WindowEvent::Focused(true) => {
                    watcher::trigger_focus_recheck(window.app_handle().clone());
                }
                WindowEvent::Resized(_) => {
                    if let Ok(minimized) = window.is_minimized() {
                        let state = window.state::<AppState>();
                        if let Ok(mut guard) = state.enforcement.lock() {
                            guard.is_window_hidden_or_minimized = minimized;
                        };
                    }
                }
                _ => {}
            }
        });

    #[cfg(feature = "admin-build")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        get_hwid,
        get_bootstrap_state,
        check_hwid_status,
        log_customer_game_add,
        fetch_active_announcements,
        check_app_version,
        claim_redeem_key,
        redeem_code,
        get_diagnostic_logs,
        copy_support_report,
        copy_text_to_clipboard,
        set_close_to_tray,
        set_auto_update_apps,
        set_start_with_windows,
        complete_onboarding,
        get_steam_status,
        set_steam_path_override,
        ensure_stplug_in_dir,
        restart_steam,
        list_installed_games,
        remove_game,
        relock_vip_games,
        get_discord_auth,
        sign_in_discord,
        sign_in_discord_code,
        sign_out_discord,
        search_games,
        get_featured_games,
        check_game_sources,
        get_steam_app_details,
        launch_steam_game,
        install_game,
        get_download_queue,
        cancel_download,
        clear_finished_downloads,
        list_fix_games,
        get_game_fixes,
        install_game_fix,
        revert_game_fix,
        verify_plugin_access,
        get_plugin_status,
        install_or_update_plugin,
        uninstall_plugin,
        launch_rustdesk,
        launch_quick_assist,
        open_external_url,
        admin_fetch_overview,
        admin_list_codes,
        admin_batch_generate_codes,
        admin_revoke_code,
        admin_reset_code_hwid,
        admin_get_devices_and_logs,
        admin_update_device_note,
        admin_ban_hwid,
        admin_unban_hwid,
        admin_revoke_device_vip,
        admin_set_vip_duration,
        admin_reset_vip_quota,
        admin_list_announcements,
        admin_create_announcement,
        admin_toggle_announcement,
        admin_delete_announcement,
        admin_get_active_version,
        admin_publish_version,
        admin_disable_active_version,
        admin_search_steam_games,
    ]);

    #[cfg(not(feature = "admin-build"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        get_hwid,
        get_bootstrap_state,
        check_hwid_status,
        log_customer_game_add,
        fetch_active_announcements,
        check_app_version,
        claim_redeem_key,
        redeem_code,
        get_diagnostic_logs,
        copy_support_report,
        copy_text_to_clipboard,
        set_close_to_tray,
        set_auto_update_apps,
        set_start_with_windows,
        complete_onboarding,
        get_steam_status,
        set_steam_path_override,
        ensure_stplug_in_dir,
        restart_steam,
        list_installed_games,
        remove_game,
        relock_vip_games,
        get_discord_auth,
        sign_in_discord,
        sign_in_discord_code,
        sign_out_discord,
        search_games,
        get_featured_games,
        check_game_sources,
        get_steam_app_details,
        launch_steam_game,
        install_game,
        get_download_queue,
        cancel_download,
        clear_finished_downloads,
        list_fix_games,
        get_game_fixes,
        install_game_fix,
        revert_game_fix,
        verify_plugin_access,
        get_plugin_status,
        install_or_update_plugin,
        uninstall_plugin,
        launch_rustdesk,
        launch_quick_assist,
        open_external_url,
    ]);

    builder
        .run(tauri::generate_context!())
        .expect("Error running Project B Unlocker Tauri application");
}
