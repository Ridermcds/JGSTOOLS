//! Continuous background enforcement watcher & monotonic clock state engine.
//!
//! Security guarantees:
//! - Runs entirely in background `tokio` tasks off the UI thread.
//! - Uses `std::time::Instant` (monotonic clock) to drive ban & VVIP countdowns from server
//!   `remaining_seconds`, neutralizing Windows system-clock tampering.
//! - NEVER falsely revokes VVIP on transient network drops — only when Supabase explicitly
//!   returns HTTP 200 with `is_vip == false`.
//! - On confirmed VVIP revoke / expiry: automatically clears persisted local VVIP cache,
//!   executes `steam::relock_vip_games()` (without touching non-VIP redeemed games or settings),
//!   and emits `vip-revoked` with `{ expired, snapshot }`.

use serde::Serialize;
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::auth::AuthManager;
use crate::config::{self, AppPersistedConfig, LocalEntitlements};
use crate::diagnostics::{current_wib_timestamp, DiagnosticsStore};
use crate::installer::DownloadTracker;
use crate::secrets;
use crate::steam;
use crate::supabase::{GlobalAnnouncement, HwidStatus, SupabaseClient, UpdateCheckResult};

const VIP_POLL_INTERVAL_SECS: u64 = 60;
const REGULAR_POLL_INTERVAL_SECS: u64 = 120;
const ANNOUNCEMENT_POLL_INTERVAL_SECS: u64 = 120;
const UPDATE_POLL_INTERVAL_SECS: u64 = 1800;
const FOCUS_RECHECK_COOLDOWN_SECS: u64 = 30;

/// Authoritative status snapshot emitted to the frontend.
#[derive(Debug, Clone, Serialize)]
pub struct ClientStatusSnapshot {
    pub hwid: String,
    pub app_version: String,
    pub is_admin_build: bool,
    pub online_synced: bool,
    pub last_synced_wib: Option<String>,
    pub close_to_tray: bool,
    pub start_with_windows: bool,
    pub auto_update_apps: bool,
    pub onboarding_completed: bool,
    pub has_ever_redeemed: bool,
    pub unlocked_game_ids: Vec<u64>,
    pub status: HwidStatus,
    /// Monotonic-adjusted remaining seconds for temporary ban (tamper-resistant).
    pub live_ban_remaining_seconds: i64,
    /// Monotonic-adjusted remaining seconds for VVIP subscription (tamper-resistant).
    pub live_vip_remaining_seconds: i64,
    /// Monotonic-adjusted remaining seconds until VVIP daily quota reset.
    pub live_reset_in_seconds: i64,
}

/// Payload emitted on `"vip-revoked"` distinguishing natural expiry vs admin revocation.
#[derive(Debug, Clone, Serialize)]
pub struct VipRevokedEvent {
    pub expired: bool,
    pub snapshot: ClientStatusSnapshot,
}

pub struct EnforcementState {
    pub last_status: Option<HwidStatus>,
    pub status_synced_at: Option<Instant>,
    pub last_synced_wib: Option<String>,
    pub last_focus_poll_at: Option<Instant>,
    pub close_to_tray: bool,
    pub is_window_hidden_or_minimized: bool,
    pub latest_announcements: Vec<GlobalAnnouncement>,
    pub notified_announcement_ids: HashSet<i64>,
    pub latest_update: Option<UpdateCheckResult>,
}

impl Default for EnforcementState {
    fn default() -> Self {
        Self {
            last_status: None,
            status_synced_at: None,
            last_synced_wib: None,
            last_focus_poll_at: None,
            close_to_tray: true,
            is_window_hidden_or_minimized: false,
            latest_announcements: Vec::new(),
            notified_announcement_ids: HashSet::new(),
            latest_update: None,
        }
    }
}

/// Shared managed Tauri state (all authoritative security decisions happen here in Rust).
pub struct AppState {
    pub hwid: String,
    pub device_label: String,
    pub app_version: String,
    pub supabase: SupabaseClient,
    pub diagnostics: DiagnosticsStore,
    pub config: Mutex<AppPersistedConfig>,
    pub entitlements: Mutex<LocalEntitlements>,
    pub auth: AuthManager,
    pub downloads: DownloadTracker,
    pub enforcement: Mutex<EnforcementState>,
}

impl AppState {
    pub fn new(
        hwid: String,
        device_label: String,
        supabase: SupabaseClient,
        auth: AuthManager,
    ) -> Self {
        let persisted_cfg = config::load_config();
        let entitlements = LocalEntitlements::load(&hwid);
        let mut enf = EnforcementState::default();
        enf.close_to_tray = persisted_cfg.close_to_tray;

        Self {
            hwid,
            device_label,
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            supabase,
            diagnostics: DiagnosticsStore::new(),
            config: Mutex::new(persisted_cfg),
            entitlements: Mutex::new(entitlements),
            auth,
            downloads: DownloadTracker::default(),
            enforcement: Mutex::new(enf),
        }
    }

    /// Computes a tamper-resistant live snapshot using `std::time::Instant` elapsed time.
    pub fn build_client_snapshot(&self) -> ClientStatusSnapshot {
        let guard = self.enforcement.lock().expect("enforcement lock");
        let cfg = self.config.lock().expect("config lock");
        let ent = self.entitlements.lock().expect("entitlements lock");

        let elapsed = guard
            .status_synced_at
            .map(|t| t.elapsed().as_secs() as i64)
            .unwrap_or(0);

        let mut status = guard.last_status.clone().unwrap_or_else(|| HwidStatus {
            hwid: self.hwid.clone(),
            vip_daily_limit: 25,
            ..Default::default()
        });
        if status.hwid.is_empty() {
            status.hwid = self.hwid.clone();
        }

        let live_ban_remaining_seconds = if status.is_banned && !status.is_permanent_ban {
            (status.remaining_seconds - elapsed).max(0)
        } else {
            0
        };

        let live_vip_remaining_seconds = if status.is_vip && !status.is_permanent_vip {
            (status.vip_remaining_seconds - elapsed).max(0)
        } else {
            0
        };

        let live_reset_in_seconds = (status.reset_in_seconds - elapsed).max(0);
        let mut unlocked_ids: Vec<u64> = ent.unlocked_app_ids.iter().copied().collect();
        unlocked_ids.sort_unstable();

        ClientStatusSnapshot {
            hwid: self.hwid.clone(),
            app_version: self.app_version.clone(),
            is_admin_build: secrets::is_admin_build(),
            online_synced: guard.last_status.is_some(),
            last_synced_wib: guard.last_synced_wib.clone(),
            close_to_tray: cfg.close_to_tray,
            start_with_windows: cfg.start_with_windows,
            auto_update_apps: cfg.auto_update_apps,
            onboarding_completed: cfg.onboarding_completed,
            has_ever_redeemed: cfg.has_ever_redeemed || !unlocked_ids.is_empty() || status.is_vip,
            unlocked_game_ids: unlocked_ids,
            status,
            live_ban_remaining_seconds,
            live_vip_remaining_seconds,
            live_reset_in_seconds,
        }
    }

    /// Authoritative Rust check used to describe account status in diagnostic reports.
    pub fn account_status_summary(&self) -> String {
        let snap = self.build_client_snapshot();
        if snap.status.is_banned {
            if snap.status.is_permanent_ban {
                return "Terkunci (Ban Permanen)".to_string();
            }
            return format!(
                "Terkunci (Sisa {} detik)",
                snap.live_ban_remaining_seconds
            );
        }
        if snap.status.is_vip {
            if snap.status.is_permanent_vip {
                return format!(
                    "JGS VVIP Permanen (Kuota {}/{})",
                    snap.status.vip_daily_used, snap.status.vip_daily_limit
                );
            }
            let days = (snap.live_vip_remaining_seconds + 86_399) / 86_400;
            return format!(
                "JGS VVIP (Sisa {} hari, Kuota {}/{})",
                days, snap.status.vip_daily_used, snap.status.vip_daily_limit
            );
        }
        if snap.online_synced {
            "Regular (Terverifikasi)".to_string()
        } else {
            "Regular (Belum Tersinkronisasi)".to_string()
        }
    }

    /// Backend enforcement guard: blocks sensitive operations when HWID is banned.
    pub fn ensure_not_banned(&self) -> Result<(), String> {
        let guard = self.enforcement.lock().expect("enforcement lock");
        if let Some(ref st) = guard.last_status {
            if st.is_banned {
                let reason = st
                    .ban_reason
                    .as_deref()
                    .unwrap_or("Perangkat Anda dibatasi oleh admin.");
                return Err(format!("Akses ditolak: perangkat terkunci ({reason})."));
            }
        }
        Ok(())
    }

    /// Backend enforcement guard: enforces VVIP or Admin build strictly in Rust.
    pub fn ensure_vip_or_admin(&self) -> Result<(), String> {
        self.ensure_not_banned()?;
        if secrets::is_admin_build() {
            return Ok(());
        }
        let guard = self.enforcement.lock().expect("enforcement lock");
        let is_vip = guard.last_status.as_ref().map(|s| s.is_vip).unwrap_or(false);
        if is_vip {
            Ok(())
        } else {
            Err("Fitur Plugin hanya tersedia untuk member JGS VVIP.".to_string())
        }
    }
}

/// Performs an authoritative status check against Supabase, enforces local VVIP re-lock on revoke,
/// and emits real-time Tauri events.
pub async fn poll_status_once(app: &AppHandle) -> Result<ClientStatusSnapshot, String> {
    let state = app.state::<AppState>();
    let new_status = state
        .supabase
        .check_hwid_status(
            &state.hwid,
            &state.device_label,
            &state.app_version,
            Some(&state.diagnostics),
        )
        .await?;

    let (was_vip_live, had_local_vip_cache) = {
        let mut guard = state.enforcement.lock().expect("enforcement lock");
        let prev_vip = guard
            .last_status
            .as_ref()
            .map(|s| s.is_vip)
            .unwrap_or(false);

        guard.last_status = Some(new_status.clone());
        guard.status_synced_at = Some(Instant::now());
        guard.last_synced_wib = Some(current_wib_timestamp());
        drop(guard);

        let local_cached = {
            let cfg = state.config.lock().expect("config lock");
            let ent = state.entitlements.lock().expect("entitlements lock");
            cfg.vip_cached || ent.vip_unlocked_all
        };

        (prev_vip, local_cached)
    };

    // Sync local VVIP cache flag with authoritative HTTP 200 server response
    if new_status.is_vip {
        let mut cfg = state.config.lock().expect("config lock");
        let mut ent = state.entitlements.lock().expect("entitlements lock");
        if !cfg.vip_cached || !ent.vip_unlocked_all {
            cfg.vip_cached = true;
            ent.vip_unlocked_all = true;
            let _ = config::save_config(&cfg);
            let _ = ent.save();
        }
    } else if was_vip_live || had_local_vip_cache {
        // Confirmed HTTP 200 with is_vip == false: execute safe local VVIP re-lock!
        let mut cfg = state.config.lock().expect("config lock");
        let mut ent = state.entitlements.lock().expect("entitlements lock");
        steam::relock_vip_games(&mut ent, &mut cfg, Some(&state.diagnostics));
    }

    let snapshot = state.build_client_snapshot();
    let _ = app.emit("status-updated", &snapshot);

    // Emit vip-revoked ONLY on explicit HTTP 200 confirming is_vip == false after being active
    if (was_vip_live || had_local_vip_cache) && !snapshot.status.is_vip {
        let expired = new_status.vip_expired;
        state.diagnostics.log_warn(
            "watcher",
            if expired {
                "Masa aktif JGS VVIP telah berakhir (re-lock lokal diterapkan)."
            } else {
                "Status JGS VVIP dicabut oleh admin (re-lock lokal diterapkan)."
            },
        );
        let _ = app.emit(
            "vip-revoked",
            &VipRevokedEvent {
                expired,
                snapshot: snapshot.clone(),
            },
        );
    }

    if snapshot.status.is_banned {
        let _ = app.emit("hwid-banned", &snapshot);
    }

    Ok(snapshot)
}

/// Polls active global announcements, emits `announcement-received`, and sends native Windows
/// tray notifications when the window is hidden or minimized.
pub async fn poll_announcements_once(app: &AppHandle) -> Result<Vec<GlobalAnnouncement>, String> {
    let state = app.state::<AppState>();
    let is_vip = state
        .enforcement
        .lock()
        .expect("enforcement lock")
        .last_status
        .as_ref()
        .map(|s| s.is_vip)
        .unwrap_or(false);

    let announcements = state
        .supabase
        .fetch_active_announcements(is_vip, Some(&state.diagnostics))
        .await?;

    let newly_seen: Vec<GlobalAnnouncement> = {
        let mut guard = state.enforcement.lock().expect("enforcement lock");
        guard.latest_announcements = announcements.clone();

        let should_notify = guard.is_window_hidden_or_minimized;
        let mut fresh = Vec::new();
        for ann in &announcements {
            if guard.notified_announcement_ids.insert(ann.id) && should_notify {
                fresh.push(ann.clone());
            }
        }
        fresh
    };

    if !announcements.is_empty() {
        let _ = app.emit("announcement-received", &announcements);
    }

    for ann in newly_seen {
        let title = if ann.title.trim().is_empty() {
            "Pengumuman Project B Unlocker".to_string()
        } else {
            ann.title.clone()
        };
        let _ = app
            .notification()
            .builder()
            .title(&title)
            .body(&ann.message)
            .show();
    }

    Ok(announcements)
}

/// Polls `app_versions` and emits `update-available` if a newer version is active.
pub async fn poll_update_once(app: &AppHandle) -> Result<UpdateCheckResult, String> {
    let state = app.state::<AppState>();
    let result = state
        .supabase
        .check_app_version(&state.app_version, Some(&state.diagnostics))
        .await?;

    {
        let mut guard = state.enforcement.lock().expect("enforcement lock");
        guard.latest_update = Some(result.clone());
    }

    if result.update_available {
        let _ = app.emit("update-available", &result);
    }

    Ok(result)
}

/// Triggered on window focus/restore with a strict 30-second monotonic cooldown.
pub fn trigger_focus_recheck(app: AppHandle) {
    let should_poll = {
        let state = app.state::<AppState>();
        let mut guard = state.enforcement.lock().expect("enforcement lock");
        guard.is_window_hidden_or_minimized = false;

        let now = Instant::now();
        let cooled_down = guard
            .last_focus_poll_at
            .map(|last| now.duration_since(last) >= Duration::from_secs(FOCUS_RECHECK_COOLDOWN_SECS))
            .unwrap_or(true);

        if cooled_down {
            guard.last_focus_poll_at = Some(now);
            true
        } else {
            false
        }
    };

    if should_poll {
        tauri::async_runtime::spawn(async move {
            let _ = poll_status_once(&app).await;
        });
    }
}

/// Spawns continuous background `tokio` loops for status enforcement, announcements, and updates.
pub fn start_background_watcher(app: AppHandle) {
    let status_app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = poll_status_once(&status_app).await;

        loop {
            let sleep_secs = {
                let state = status_app.state::<AppState>();
                let guard = state.enforcement.lock().expect("enforcement lock");
                let is_vip = guard.last_status.as_ref().map(|s| s.is_vip).unwrap_or(false);
                if is_vip {
                    VIP_POLL_INTERVAL_SECS
                } else {
                    REGULAR_POLL_INTERVAL_SECS
                }
            };

            tokio::time::sleep(Duration::from_secs(sleep_secs)).await;
            let _ = poll_status_once(&status_app).await;
        }
    });

    let ann_app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(3)).await;
        let _ = poll_announcements_once(&ann_app).await;

        let mut interval =
            tokio::time::interval(Duration::from_secs(ANNOUNCEMENT_POLL_INTERVAL_SECS));
        interval.tick().await;
        loop {
            interval.tick().await;
            let _ = poll_announcements_once(&ann_app).await;
        }
    });

    let upd_app = app;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let _ = poll_update_once(&upd_app).await;

        let mut interval = tokio::time::interval(Duration::from_secs(UPDATE_POLL_INTERVAL_SECS));
        interval.tick().await;
        loop {
            interval.tick().await;
            let _ = poll_update_once(&upd_app).await;
        }
    });
}
