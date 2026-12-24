//! Asynchronous game manifest/Lua downloader & installer with strict Rust pre-install gates.
//!
//! Security enforcement (runs strictly in Rust BEFORE fetching any manifest/files):
//! 1. Calls live `check_hwid_status` -> blocks immediately if `is_banned == true`.
//! 2. If `is_vip == true` AND NOT `cfg!(feature = "admin-build")`:
//!    - Allows reinstall if `app_id` is already in `vip_today_app_ids`.
//!    - Otherwise blocks immediately if `vip_daily_remaining <= 0` with `DailyLimitReached`.
//! 3. If regular (non-VVIP) and not `admin-build`, enforces local HWID-bound redeem entitlement.
//! 4. After deployment, logs `action_type: "install"` via `log_customer_game_add`; if server
//!    replies `limit_reached == true`, cleanly rolls back the deployed `.lua` file.

use futures_util::StreamExt;
use reqwest::Client;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{Cursor, Read};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use zip::ZipArchive;

use crate::auth::{percent_encode, LUA_TOOLS_API_BASE};
use crate::catalog;
use crate::secrets;
use crate::steam;
use crate::supabase::LogGameAddPayload;
use crate::watcher::{self, AppState};

#[derive(Debug, Clone, Serialize)]
pub struct DownloadProgressEvent {
    pub id: String,
    pub app_id: u64,
    pub game_name: String,
    pub kind: String,
    pub stage: String,
    pub percent: f64,
    pub speed: String,
    pub status: String, // "queued" | "downloading" | "installing" | "completed" | "failed" | "cancelled"
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "outcome")]
pub enum InstallGameResult {
    #[serde(rename = "installed")]
    Installed {
        app_id: u64,
        game_name: String,
        source: String,
        lua_installed: bool,
        manifest_count: usize,
        message: String,
    },
    #[serde(rename = "daily_limit_reached")]
    DailyLimitReached {
        limit: i32,
        used: i32,
        reset_in_seconds: i64,
        message: String,
    },
    #[serde(rename = "locked")]
    Locked { app_id: u64, message: String },
    #[serde(rename = "auth_required")]
    AuthRequired { message: String },
    #[serde(rename = "banned")]
    Banned { reason: String },
    #[serde(rename = "cancelled")]
    Cancelled { message: String },
}

/// Manages active download jobs, real-time queue history, and cancellation tokens.
#[derive(Default)]
pub struct DownloadTracker {
    jobs: Mutex<Vec<DownloadProgressEvent>>,
    cancel_flags: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl DownloadTracker {
    pub fn register_job(&self, app: &AppHandle, event: DownloadProgressEvent) -> Arc<AtomicBool> {
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut flags = self.cancel_flags.lock().expect("cancel flags lock");
            flags.insert(event.id.clone(), cancel.clone());
        }
        self.upsert_and_emit(app, event);
        cancel
    }

    pub fn update_job(&self, app: &AppHandle, event: DownloadProgressEvent) {
        let terminal = matches!(
            event.status.as_str(),
            "completed" | "failed" | "cancelled"
        );
        if terminal {
            if let Ok(mut flags) = self.cancel_flags.lock() {
                flags.remove(&event.id);
            }
        }
        self.upsert_and_emit(app, event);
    }

    pub fn cancel_job(&self, id: &str) -> bool {
        let guard = self.cancel_flags.lock().expect("cancel flags lock");
        if let Some(flag) = guard.get(id) {
            flag.store(true, Ordering::SeqCst);
            true
        } else {
            false
        }
    }

    pub fn snapshot(&self) -> Vec<DownloadProgressEvent> {
        self.jobs
            .lock()
            .expect("jobs lock")
            .iter()
            .cloned()
            .collect()
    }

    pub fn clear_finished(&self) -> Vec<DownloadProgressEvent> {
        let mut guard = self.jobs.lock().expect("jobs lock");
        guard.retain(|j| {
            !matches!(
                j.status.as_str(),
                "completed" | "failed" | "cancelled"
            )
        });
        guard.clone()
    }

    fn upsert_and_emit(&self, app: &AppHandle, event: DownloadProgressEvent) {
        {
            let mut guard = self.jobs.lock().expect("jobs lock");
            if let Some(existing) = guard.iter_mut().find(|j| j.id == event.id) {
                *existing = event.clone();
            } else {
                guard.insert(0, event.clone());
                if guard.len() > 30 {
                    guard.truncate(30);
                }
            }
        }
        let _ = app.emit("download-progress", &event);
    }
}

/// Full guarded game install flow (pre-install server check -> source probe -> streaming download ->
/// deploy `.lua` + `.manifest` -> server `log_customer_game_add` -> quota refresh).
pub async fn install_game_flow(
    app: &AppHandle,
    app_id: u64,
    game_name: String,
    preferred_source: Option<String>,
) -> Result<InstallGameResult, String> {
    if app_id == 0 {
        return Err("AppID game tidak valid.".to_string());
    }

    let state = app.state::<AppState>();

    // ── 1. STRICT RUST PRE-INSTALL GATE (before touching any manifest server) ──
    let live_snap = match watcher::poll_status_once(app).await {
        Ok(snap) => snap,
        Err(_) => state.build_client_snapshot(),
    };

    if live_snap.status.is_banned {
        let reason = live_snap
            .status
            .ban_reason
            .unwrap_or_else(|| "Perangkat dibatasi oleh admin.".to_string());
        return Ok(InstallGameResult::Banned { reason });
    }

    let is_admin = secrets::is_admin_build();
    let is_vip = live_snap.status.is_vip;
    let app_id_str = app_id.to_string();

    if is_vip && !is_admin {
        let already_installed_today = live_snap
            .status
            .vip_today_app_ids
            .iter()
            .any(|id| id.trim() == app_id_str);

        if !already_installed_today && live_snap.status.vip_daily_remaining <= 0 {
            return Ok(InstallGameResult::DailyLimitReached {
                limit: live_snap.status.vip_daily_limit.max(1),
                used: live_snap.status.vip_daily_used,
                reset_in_seconds: live_snap.live_reset_in_seconds,
                message: format!(
                    "Kuota VVIP harian sudah tercapai ({}/{}). Tunggu reset otomatis pukul 00:00 WIB.",
                    live_snap.status.vip_daily_used,
                    live_snap.status.vip_daily_limit.max(1)
                ),
            });
        }
    } else if !is_vip && !is_admin {
        let unlocked = {
            let ent = state.entitlements.lock().expect("entitlements lock");
            ent.is_individually_unlocked(app_id)
        };
        if !unlocked {
            return Ok(InstallGameResult::Locked {
                app_id,
                message: format!(
                    "Game \"{game_name}\" (AppID {app_id}) belum terbuka. Masukkan kode redeem Shopee JGS untuk game ini atau aktifkan JGS VVIP terlebih dahulu."
                ),
            });
        }
    }

    // ── 2. Verify Discord Auth & Steam Directory ──
    let bearer_token = match state
        .auth
        .get_valid_access_token(Some(&state.diagnostics))
        .await
    {
        Ok(t) => t,
        Err(msg) => return Ok(InstallGameResult::AuthRequired { message: msg }),
    };

    let (steam_override, auto_update) = {
        let cfg = state.config.lock().expect("config lock");
        (cfg.steam_path_override.clone(), cfg.auto_update_apps)
    };

    let Some(steam_root) = steam::resolve_steam_path(steam_override.as_deref()) else {
        return Err(
            "Folder instalasi Steam tidak ditemukan. Pastikan Steam sudah terpasang atau atur lokasinya di tab Pengaturan."
                .to_string(),
        );
    };

    // ── 3. Register Queue Job & Probe Manifest Sources ──
    let job_id = format!("game:{app_id}");
    let cancel_flag = state.downloads.register_job(
        app,
        DownloadProgressEvent {
            id: job_id.clone(),
            app_id,
            game_name: game_name.clone(),
            kind: "game".to_string(),
            stage: "Memeriksa sumber manifest…".to_string(),
            percent: 5.0,
            speed: "—".to_string(),
            status: "downloading".to_string(),
            error: None,
        },
    );

    let chosen_source = match preferred_source.filter(|s| !s.trim().is_empty()) {
        Some(s) => s,
        None => {
            let sources = match catalog::check_game_sources(app_id, Some(&state.diagnostics)).await
            {
                Ok(s) => s,
                Err(err) => {
                    state.downloads.update_job(
                        app,
                        DownloadProgressEvent {
                            id: job_id,
                            app_id,
                            game_name,
                            kind: "game".to_string(),
                            stage: "Gagal menghubungi server".to_string(),
                            percent: 0.0,
                            speed: "—".to_string(),
                            status: "failed".to_string(),
                            error: Some(err.clone()),
                        },
                    );
                    return Err(err);
                }
            };

            match sources
                .into_iter()
                .find(|s| s.available && !s.requires_key)
                .map(|s| s.name)
            {
                Some(name) => name,
                None => {
                    let msg = format!(
                        "Manifest untuk \"{game_name}\" (AppID {app_id}) belum tersedia di server saat ini. Coba lagi nanti atau hubungi Admin Shopee JGS."
                    );
                    state.downloads.update_job(
                        app,
                        DownloadProgressEvent {
                            id: job_id,
                            app_id,
                            game_name,
                            kind: "game".to_string(),
                            stage: "Manifest tidak tersedia".to_string(),
                            percent: 0.0,
                            speed: "—".to_string(),
                            status: "failed".to_string(),
                            error: Some(msg.clone()),
                        },
                    );
                    return Err(msg);
                }
            }
        }
    };

    if cancel_flag.load(Ordering::SeqCst) {
        return Ok(mark_cancelled(app, &state, job_id, app_id, game_name));
    }

    // ── 4. Stream Download Manifest ZIP / Lua from lua.tools API ──
    let mut dl_url = format!(
        "{LUA_TOOLS_API_BASE}/api/manifest/download?appid={app_id}&source={}",
        percent_encode(&chosen_source)
    );
    if !game_name.trim().is_empty() {
        dl_url.push_str("&game_name=");
        dl_url.push_str(&percent_encode(&game_name));
    }

    let bytes = match stream_download_bytes(
        app,
        &state,
        &job_id,
        app_id,
        &game_name,
        "game",
        &dl_url,
        Some(&bearer_token),
        &cancel_flag,
    )
    .await
    {
        Ok(b) => b,
        Err(DownloadErr::Cancelled) => {
            return Ok(mark_cancelled(app, &state, job_id, app_id, game_name));
        }
        Err(DownloadErr::Failed(err)) => {
            state.downloads.update_job(
                app,
                DownloadProgressEvent {
                    id: job_id,
                    app_id,
                    game_name,
                    kind: "game".to_string(),
                    stage: "Unduhan gagal".to_string(),
                    percent: 0.0,
                    speed: "—".to_string(),
                    status: "failed".to_string(),
                    error: Some(err.clone()),
                },
            );
            return Err(err);
        }
    };

    // ── 5. Deploy Lua & Manifests into Steam ──
    state.downloads.update_job(
        app,
        DownloadProgressEvent {
            id: job_id.clone(),
            app_id,
            game_name: game_name.clone(),
            kind: "game".to_string(),
            stage: "Memasang file ke Steam…".to_string(),
            percent: 92.0,
            speed: "—".to_string(),
            status: "installing".to_string(),
            error: None,
        },
    );

    let deploy_res = deploy_downloaded_payload(
        &bytes,
        &steam_root,
        app_id,
        auto_update,
        false,
    );

    let (lua_installed, manifest_count) = match deploy_res {
        Ok(counts) => counts,
        Err(err) => {
            state.diagnostics.log_error("installer", &err);
            state.downloads.update_job(
                app,
                DownloadProgressEvent {
                    id: job_id,
                    app_id,
                    game_name,
                    kind: "game".to_string(),
                    stage: "Gagal memasang ke Steam".to_string(),
                    percent: 0.0,
                    speed: "—".to_string(),
                    status: "failed".to_string(),
                    error: Some(err.clone()),
                },
            );
            return Err(err);
        }
    };

    // ── 6. Record Install in Supabase (`log_customer_game_add`) & Check Server Quota Rollback ──
    let log_payload = LogGameAddPayload {
        app_id: app_id_str,
        game_name: game_name.clone(),
        action_type: "install".to_string(),
        redeem_code: None,
        vip_duration_days: None,
    };

    if let Ok(log_resp) = state
        .supabase
        .log_customer_game_add(
            &state.hwid,
            &state.device_label,
            &state.app_version,
            &log_payload,
            Some(&state.diagnostics),
        )
        .await
    {
        let server_limit_hit = log_resp
            .get("limit_reached")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        if server_limit_hit && !is_admin {
            // Clean rollback: remove the newly deployed lua file so quota cannot be bypassed.
            let _ = fs::remove_file(steam::stplug_in_dir(&steam_root).join(format!("{app_id}.lua")));
            let refreshed = watcher::poll_status_once(app)
                .await
                .unwrap_or_else(|_| state.build_client_snapshot());

            let msg = format!(
                "Kuota VVIP harian sudah penuh ({}/{}). Pemasangan dibatalkan otomatis; tunggu reset 00:00 WIB.",
                refreshed.status.vip_daily_used,
                refreshed.status.vip_daily_limit.max(1)
            );
            state.downloads.update_job(
                app,
                DownloadProgressEvent {
                    id: job_id,
                    app_id,
                    game_name,
                    kind: "game".to_string(),
                    stage: "Kuota harian habis".to_string(),
                    percent: 0.0,
                    speed: "—".to_string(),
                    status: "failed".to_string(),
                    error: Some(msg.clone()),
                },
            );
            return Ok(InstallGameResult::DailyLimitReached {
                limit: refreshed.status.vip_daily_limit.max(1),
                used: refreshed.status.vip_daily_used,
                reset_in_seconds: refreshed.live_reset_in_seconds,
                message: msg,
            });
        }
    }

    // Persist local library metadata & refresh live server quota snapshot
    {
        let mut ent = state.entitlements.lock().expect("entitlements lock");
        ent.record_installed_meta(app_id, game_name.clone(), chosen_source.clone(), is_vip);
        let _ = ent.save();
    }

    let _ = watcher::poll_status_once(app).await;
    let _ = app.emit("installed-games-changed", app_id);

    state.downloads.update_job(
        app,
        DownloadProgressEvent {
            id: job_id,
            app_id,
            game_name: game_name.clone(),
            kind: "game".to_string(),
            stage: "Selesai dipasang".to_string(),
            percent: 100.0,
            speed: "—".to_string(),
            status: "completed".to_string(),
            error: None,
        },
    );

    Ok(InstallGameResult::Installed {
        app_id,
        game_name: game_name.clone(),
        source: chosen_source,
        lua_installed,
        manifest_count,
        message: format!(
            "\"{game_name}\" berhasil dipasang ke Steam ({manifest_count} manifest). Klik Mulai Ulang Steam agar game muncul di Library!"
        ),
    })
}

/// Deploys either a ZIP archive (extracting `.lua` -> `config/stplug-in/<appid>.lua` and
/// `*.manifest` -> `depotcache/<name>`) OR a raw `.lua` script directly.
pub fn deploy_downloaded_payload(
    bytes: &[u8],
    steam_root: &Path,
    app_id: u64,
    auto_update: bool,
    force_locked: bool,
) -> Result<(bool, usize), String> {
    let is_zip = bytes.len() >= 4 && &bytes[0..2] == b"PK";

    if !is_zip {
        let text = String::from_utf8_lossy(bytes);
        if text.trim().is_empty() {
            return Err("File lua yang diunduh kosong.".to_string());
        }
        steam::write_lua_to_steam(steam_root, app_id, &text, auto_update, force_locked)?;
        return Ok((true, 0));
    }

    let cursor = Cursor::new(bytes);
    let mut archive = ZipArchive::new(cursor)
        .map_err(|e| format!("File paket game (ZIP) rusak atau tidak terbaca: {e}"))?;

    let depot_dir = steam::depotcache_dir(steam_root);
    let _ = fs::create_dir_all(&depot_dir);

    let mut lua_installed = false;
    let mut manifest_count = 0usize;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Gagal membaca isi arsip game: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let raw_name = entry.name().to_string();
        let file_name = Path::new(&raw_name)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();

        if file_name.is_empty() {
            continue;
        }

        let lower = file_name.to_ascii_lowercase();
        if lower.ends_with(".lua") {
            let mut lua_content = String::new();
            entry
                .read_to_string(&mut lua_content)
                .map_err(|e| format!("Gagal mengekstrak skrip lua: {e}"))?;

            // Keep pins for build-specific luas (`<appid>_<buildid>.lua`) or force_locked Denuvo fixes
            let has_build_id = file_name
                .strip_suffix(".lua")
                .or_else(|| file_name.strip_suffix(".LUA"))
                .map(|stem| stem.contains('_'))
                .unwrap_or(false);

            steam::write_lua_to_steam(
                steam_root,
                app_id,
                &lua_content,
                auto_update,
                force_locked || has_build_id,
            )?;
            lua_installed = true;
        } else if lower.ends_with(".manifest") {
            let dest = depot_dir.join(&file_name);
            if dest.is_file() {
                // Content-addressed manifest already exists; skip safely even if Steam holds it open.
                manifest_count += 1;
                continue;
            }
            let mut data = Vec::with_capacity(entry.size() as usize);
            entry
                .read_to_end(&mut data)
                .map_err(|e| format!("Gagal mengekstrak manifest {file_name}: {e}"))?;
            fs::write(&dest, data)
                .map_err(|e| format!("Gagal menyimpan manifest {file_name}: {e}"))?;
            manifest_count += 1;
        }
    }

    if !lua_installed && manifest_count == 0 {
        return Err(
            "Arsip unduhan tidak berisi file .lua atau .manifest yang valid.".to_string(),
        );
    }

    Ok((lua_installed, manifest_count))
}

pub enum DownloadErr {
    Cancelled,
    Failed(String),
}

/// Shared streaming HTTP downloader with progress %, speed label, and cancellation support.
#[allow(clippy::too_many_arguments)]
pub async fn stream_download_bytes(
    app: &AppHandle,
    state: &AppState,
    job_id: &str,
    app_id: u64,
    game_name: &str,
    kind: &str,
    url: &str,
    bearer_token: Option<&str>,
    cancel_flag: &AtomicBool,
) -> Result<Vec<u8>, DownloadErr> {
    let client = Client::builder()
        .use_rustls_tls()
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(180))
        .user_agent(concat!("ProjectBUnlocker/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| DownloadErr::Failed(format!("Gagal membuat koneksi unduhan: {e}")))?;

    let mut req = client.get(url);
    if let Some(tok) = bearer_token {
        req = req.bearer_auth(tok);
    }

    let resp = req.send().await.map_err(|e| {
        state
            .diagnostics
            .log_warn("download", format!("Unduhan {job_id} gagal konek: {e}"));
        DownloadErr::Failed(
            "Koneksi ke server unduhan lambat atau terputus. Periksa jaringan Anda atau coba lagi."
                .to_string(),
        )
    })?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        let server_msg = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(|s| s.to_string()));

        let friendly = match code {
            401 => "Sesi Discord Anda kedaluwarsa. Silakan login ulang dengan Discord.".to_string(),
            429 => server_msg.unwrap_or_else(|| {
                "Batas unduhan harian server sumber tercapai. Coba lagi nanti.".to_string()
            }),
            _ => server_msg.unwrap_or_else(|| {
                format!("Server unduhan menolak permintaan (HTTP {code}). Silakan coba lagi.")
            }),
        };
        state
            .diagnostics
            .log_error("download", format!("Unduhan {job_id} HTTP {code}: {friendly}"));
        return Err(DownloadErr::Failed(friendly));
    }

    let total = resp.content_length();
    let mut stream = resp.bytes_stream();
    let mut out = Vec::with_capacity(total.unwrap_or(65_536) as usize);
    let started = Instant::now();
    let mut last_emit = Instant::now();

    while let Some(chunk_res) = stream.next().await {
        if cancel_flag.load(Ordering::SeqCst) {
            return Err(DownloadErr::Cancelled);
        }

        let chunk = chunk_res.map_err(|e| {
            state
                .diagnostics
                .log_warn("download", format!("Aliran unduhan {job_id} terputus: {e}"));
            DownloadErr::Failed("Unduhan terputus di tengah jalan. Silakan klik Coba Lagi.".into())
        })?;
        out.extend_from_slice(&chunk);

        if last_emit.elapsed() >= Duration::from_millis(120) {
            last_emit = Instant::now();
            let elapsed_secs = started.elapsed().as_secs_f64().max(0.05);
            let bps = out.len() as f64 / elapsed_secs;
            let pct = match total {
                Some(t) if t > 0 => ((out.len() as f64 / t as f64) * 88.0).clamp(6.0, 90.0),
                _ => 45.0,
            };

            state.downloads.update_job(
                app,
                DownloadProgressEvent {
                    id: job_id.to_string(),
                    app_id,
                    game_name: game_name.to_string(),
                    kind: kind.to_string(),
                    stage: format!("Mengunduh… ({})", format_bytes(out.len() as u64)),
                    percent: pct,
                    speed: format_speed(bps),
                    status: "downloading".to_string(),
                    error: None,
                },
            );
        }
    }

    Ok(out)
}

fn mark_cancelled(
    app: &AppHandle,
    state: &AppState,
    job_id: String,
    app_id: u64,
    game_name: String,
) -> InstallGameResult {
    state.downloads.update_job(
        app,
        DownloadProgressEvent {
            id: job_id,
            app_id,
            game_name,
            kind: "game".to_string(),
            stage: "Dibatalkan".to_string(),
            percent: 0.0,
            speed: "—".to_string(),
            status: "cancelled".to_string(),
            error: None,
        },
    );
    InstallGameResult::Cancelled {
        message: "Unduhan dibatalkan oleh pengguna.".to_string(),
    }
}

pub fn format_bytes(bytes: u64) -> String {
    if bytes >= 1_048_576 {
        format!("{:.1} MB", bytes as f64 / 1_048_576.0)
    } else if bytes >= 1024 {
        format!("{:.0} KB", bytes as f64 / 1024.0)
    } else {
        format!("{bytes} B")
    }
}

pub fn format_speed(bps: f64) -> String {
    if bps >= 1_048_576.0 {
        format!("{:.1} MB/s", bps / 1_048_576.0)
    } else if bps >= 1024.0 {
        format!("{:.0} KB/s", bps / 1024.0)
    } else {
        format!("{:.0} B/s", bps)
    }
}
