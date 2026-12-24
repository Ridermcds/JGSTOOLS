//! Fixes (`Perbaikan`) engine porting `FixesViewModel.cs` and `ManifestJobFactory.ApplyDenuvoFix`:
//! - Browse/search games with fixes (`GET https://lua.tools/api/denuvo/listings`)
//! - Inspect per-game fixes (`GET https://lua.tools/api/denuvo/fixes?appid=<id>`)
//! - Download signed fix/manifest (`GET https://lua.tools/api/denuvo/download?fix=<id>&slot=<slot>`)
//! - Safely extract fix zips into Steam's game folder with zip-slip protection + `.luatools-fix/`
//!   SHA-256 backup & 1-click revert support.

use chrono::Utc;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use zip::ZipArchive;

use crate::auth::{percent_encode, LUA_TOOLS_API_BASE};
use crate::diagnostics::DiagnosticsStore;
use crate::installer::{self, DownloadErr, DownloadProgressEvent};
use crate::secrets;
use crate::steam;
use crate::supabase::LogGameAddPayload;
use crate::watcher::AppState;

const FIX_RECORD_DIR: &str = ".luatools-fix";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FixTag {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub slug: String,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct ApiDenuvoListings {
    #[serde(default)]
    games: Vec<ApiDenuvoGame>,
    #[serde(default)]
    tags: Vec<FixTag>,
}

#[derive(Debug, Clone, Deserialize)]
struct ApiDenuvoGame {
    appid: String,
    name: String,
    header_image: Option<String>,
    #[serde(rename = "fixCount", default)]
    fix_count: i32,
    #[serde(default)]
    tags: Vec<FixTag>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FixGameListingItem {
    pub app_id: String,
    pub name: String,
    pub header_image: String,
    pub fix_count: i32,
    pub tags: Vec<FixTag>,
    pub is_in_library: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct FixListingsResponse {
    pub games: Vec<FixGameListingItem>,
    pub tags: Vec<FixTag>,
}

#[derive(Debug, Clone, Deserialize)]
struct ApiDenuvoFixesResp {
    #[serde(default)]
    fixes: Vec<ApiDenuvoFix>,
}

#[derive(Debug, Clone, Deserialize)]
struct ApiDenuvoFix {
    id: String,
    title: String,
    description: Option<String>,
    #[serde(default)]
    tags: Vec<FixTag>,
    #[serde(rename = "hasManifest", default)]
    has_manifest: bool,
    #[serde(rename = "hasFix", default)]
    has_fix: bool,
    #[serde(rename = "manifestFilename")]
    manifest_filename: Option<String>,
    #[serde(rename = "fixFilename")]
    fix_filename: Option<String>,
    #[serde(rename = "createdAt")]
    created_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct GameFixDetailItem {
    pub id: String,
    pub title: String,
    pub description: Option<String>,
    pub tags: Vec<FixTag>,
    pub has_manifest: bool,
    pub has_fix: bool,
    pub manifest_filename: Option<String>,
    pub fix_filename: Option<String>,
    pub created_at: Option<String>,
    pub game_installed_on_disk: bool,
    pub is_applied: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct GameFixesResponse {
    pub app_id: u64,
    pub install_dir: Option<String>,
    pub fixes: Vec<GameFixDetailItem>,
}

#[derive(Debug, Clone, Deserialize)]
struct SignedDownloadResp {
    url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct FixRevertRecord {
    #[serde(rename = "appId")]
    app_id: u64,
    #[serde(rename = "fixId")]
    fix_id: String,
    #[serde(rename = "appliedAt")]
    applied_at: String,
    files: Vec<FixRevertEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct FixRevertEntry {
    #[serde(rename = "relativePath")]
    relative_path: String,
    action: String, // "modified" | "added"
    #[serde(rename = "backupPath")]
    backup_path: Option<String>,
    #[serde(rename = "hashBefore")]
    hash_before: Option<String>,
    #[serde(rename = "hashAfter")]
    hash_after: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FixInstallOutcome {
    pub success: bool,
    pub message: String,
    pub files_applied: usize,
}

fn build_fixes_http() -> Result<Client, String> {
    Client::builder()
        .use_rustls_tls()
        .timeout(Duration::from_secs(15))
        .connect_timeout(Duration::from_secs(10))
        .user_agent(concat!("ProjectBUnlocker/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client Fixes: {e}"))
}

/// Fetches the full searchable Denuvo / Game Fixes catalog (`GET https://lua.tools/api/denuvo/listings`).
pub async fn list_fix_games(
    steam_override: Option<&str>,
    diagnostics: Option<&DiagnosticsStore>,
) -> Result<FixListingsResponse, String> {
    let client = build_fixes_http()?;
    let url = format!("{LUA_TOOLS_API_BASE}/api/denuvo/listings");

    let resp = client.get(&url).send().await.map_err(|e| {
        if let Some(d) = diagnostics {
            d.log_warn("fixes", format!("Gagal memuat daftar Perbaikan: {e}"));
        }
        "Koneksi ke server daftar Perbaikan sedang lambat atau terputus. Coba lagi sebentar."
            .to_string()
    })?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        if let Some(d) = diagnostics {
            d.log_warn("fixes", format!("/api/denuvo/listings HTTP {code}"));
        }
        return Err(format!(
            "Server Perbaikan sedang sibuk (HTTP {code}). Silakan klik Coba Lagi."
        ));
    }

    let api_data = resp
        .json::<ApiDenuvoListings>()
        .await
        .map_err(|e| {
            if let Some(d) = diagnostics {
                d.log_warn("fixes", format!("Gagal parsing /api/denuvo/listings: {e}"));
            }
            "Gagal memproses daftar Perbaikan dari server.".to_string()
        })?;

    let installed_lua_ids: HashSet<u64> = steam::resolve_steam_path(steam_override)
        .map(|root| {
            steam::enumerate_installed_lua_files(&steam::stplug_in_dir(&root))
                .into_iter()
                .map(|(id, _)| id)
                .collect()
        })
        .unwrap_or_default();

    let games = api_data
        .games
        .into_iter()
        .map(|g| {
            let numeric_id = g.appid.parse::<u64>().unwrap_or(0);
            let header = g.header_image.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| {
                format!(
                    "https://cdn.cloudflare.steamstatic.com/steam/apps/{}/header.jpg",
                    g.appid
                )
            });
            FixGameListingItem {
                app_id: g.appid,
                name: g.name,
                header_image: header,
                fix_count: g.fix_count,
                tags: g.tags,
                is_in_library: installed_lua_ids.contains(&numeric_id),
            }
        })
        .collect();

    Ok(FixListingsResponse {
        games,
        tags: api_data.tags,
    })
}

/// Loads all available fixes for a specific game AppID, including on-disk install and revert status.
pub async fn get_game_fixes(
    app_id: u64,
    steam_override: Option<&str>,
    diagnostics: Option<&DiagnosticsStore>,
) -> Result<GameFixesResponse, String> {
    let client = build_fixes_http()?;
    let url = format!("{LUA_TOOLS_API_BASE}/api/denuvo/fixes?appid={app_id}");

    let resp = client.get(&url).send().await.map_err(|e| {
        if let Some(d) = diagnostics {
            d.log_warn("fixes", format!("Gagal memuat detail fix appid={app_id}: {e}"));
        }
        "Koneksi ke server Perbaikan sedang lambat atau terputus. Coba lagi sebentar.".to_string()
    })?;

    let install_dir = steam::find_game_install_dir(steam_override, app_id);
    if resp.status().as_u16() == 404 {
        return Ok(GameFixesResponse {
            app_id,
            install_dir: install_dir.map(|p| p.to_string_lossy().to_string()),
            fixes: Vec::new(),
        });
    }

    if !resp.status().is_success() {
        return Err(format!(
            "Gagal memuat detail Perbaikan (HTTP {}).",
            resp.status().as_u16()
        ));
    }

    let data = resp
        .json::<ApiDenuvoFixesResp>()
        .await
        .map_err(|_| "Gagal membaca detail Perbaikan dari server.".to_string())?;

    let game_installed = install_dir.is_some();
    let fixes = data
        .fixes
        .into_iter()
        .map(|f| {
            let is_applied = install_dir
                .as_deref()
                .map(|dir| fix_record_path(dir, &f.id).is_file())
                .unwrap_or(false);
            GameFixDetailItem {
                id: f.id,
                title: f.title,
                description: f.description,
                tags: f.tags,
                has_manifest: f.has_manifest,
                has_fix: f.has_fix,
                manifest_filename: f.manifest_filename,
                fix_filename: f.fix_filename,
                created_at: f.created_at,
                game_installed_on_disk: game_installed,
                is_applied,
            }
        })
        .collect();

    Ok(GameFixesResponse {
        app_id,
        install_dir: install_dir.map(|p| p.to_string_lossy().to_string()),
        fixes,
    })
}

/// Downloads and applies either a fix's `"manifest"` slot (force-locked lua) or `"fix"` slot (ZIP extracted into game dir).
pub async fn install_game_fix(
    app: &AppHandle,
    app_id: u64,
    game_name: String,
    fix_id: String,
    fix_title: String,
    slot: String,
) -> Result<FixInstallOutcome, String> {
    let state = app.state::<AppState>();
    state.ensure_not_banned()?;

    // Enforce entitlement (VVIP, Admin build, or individually unlocked game)
    let is_vip = state
        .enforcement
        .lock()
        .expect("enforcement lock")
        .last_status
        .as_ref()
        .map(|s| s.is_vip)
        .unwrap_or(false);
    if !is_vip && !secrets::is_admin_build() {
        let unlocked = state
            .entitlements
            .lock()
            .expect("entitlements lock")
            .is_individually_unlocked(app_id);
        if !unlocked {
            return Err(format!(
                "Game \"{game_name}\" (AppID {app_id}) masih terkunci. Aktifkan kode redeem untuk game ini atau JGS VVIP terlebih dahulu."
            ));
        }
    }

    let is_manifest_slot = slot.eq_ignore_ascii_case("manifest");
    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();

    let steam_root = steam::resolve_steam_path(steam_override.as_deref()).ok_or_else(|| {
        "Folder instalasi Steam tidak ditemukan. Atur folder Steam di Pengaturan.".to_string()
    })?;

    // Verify game is installed on disk BEFORE calling /api/denuvo/download (saves server daily slot!)
    let target_install_dir = if !is_manifest_slot {
        let Some(dir) = steam::find_game_install_dir(steam_override.as_deref(), app_id) else {
            return Err(format!(
                "Folder instalasi game \"{game_name}\" belum ditemukan di disk. Unduh game melalui Steam terlebih dahulu sebelum menerapkan file Fix."
            ));
        };
        Some(dir)
    } else {
        None
    };

    let bearer = state
        .auth
        .get_valid_access_token(Some(&state.diagnostics))
        .await?;

    let job_id = format!("fix:{fix_id}:{slot}");
    let label = format!("{game_name} — {fix_title}");
    let cancel_flag = state.downloads.register_job(
        app,
        DownloadProgressEvent {
            id: job_id.clone(),
            app_id,
            game_name: label.clone(),
            kind: "fix".to_string(),
            stage: "Meminta tautan unduhan Perbaikan…".to_string(),
            percent: 5.0,
            speed: "—".to_string(),
            status: "downloading".to_string(),
            error: None,
        },
    );

    // 1. Request short-lived signed R2 download URL
    let client = build_fixes_http()?;
    let sign_url = format!(
        "{LUA_TOOLS_API_BASE}/api/denuvo/download?fix={}&slot={}",
        percent_encode(&fix_id),
        percent_encode(&slot)
    );

    let sign_resp = client
        .get(&sign_url)
        .bearer_auth(&bearer)
        .send()
        .await
        .map_err(|e| {
            let msg = "Koneksi ke server Perbaikan terputus saat meminta tautan unduhan.".to_string();
            state
                .diagnostics
                .log_warn("fixes", format!("download sign gagal: {e}"));
            fail_fix_job(app, &state, &job_id, app_id, &label, &msg);
            msg
        })?;

    if !sign_resp.status().is_success() {
        let code = sign_resp.status().as_u16();
        let body = sign_resp.text().await.unwrap_or_default();
        let server_err = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(|s| s.to_string()));
        let msg = match code {
            401 => "Sesi Discord Anda berakhir. Silakan login ulang dengan Discord.".to_string(),
            _ => server_err
                .unwrap_or_else(|| format!("Server Perbaikan menolak unduhan (HTTP {code}).")),
        };
        fail_fix_job(app, &state, &job_id, app_id, &label, &msg);
        return Err(msg);
    }

    let signed = sign_resp
        .json::<SignedDownloadResp>()
        .await
        .map_err(|_| "Respons tautan unduhan Perbaikan tidak valid.".to_string())?;
    let r2_url = signed
        .url
        .filter(|u| !u.trim().is_empty())
        .ok_or_else(|| "Tautan unduhan dari server kosong.".to_string())?;

    if cancel_flag.load(Ordering::SeqCst) {
        return Err("Unduhan Perbaikan dibatalkan.".to_string());
    }

    // 2. Download from signed R2 URL (NO Authorization header)
    let bytes = match installer::stream_download_bytes(
        app,
        &state,
        &job_id,
        app_id,
        &label,
        "fix",
        &r2_url,
        None,
        &cancel_flag,
    )
    .await
    {
        Ok(b) => b,
        Err(DownloadErr::Cancelled) => {
            state.downloads.update_job(
                app,
                DownloadProgressEvent {
                    id: job_id,
                    app_id,
                    game_name: label,
                    kind: "fix".to_string(),
                    stage: "Dibatalkan".to_string(),
                    percent: 0.0,
                    speed: "—".to_string(),
                    status: "cancelled".to_string(),
                    error: None,
                },
            );
            return Err("Unduhan Perbaikan dibatalkan oleh pengguna.".to_string());
        }
        Err(DownloadErr::Failed(err)) => {
            fail_fix_job(app, &state, &job_id, app_id, &label, &err);
            return Err(err);
        }
    };

    // 3. Apply payload
    state.downloads.update_job(
        app,
        DownloadProgressEvent {
            id: job_id.clone(),
            app_id,
            game_name: label.clone(),
            kind: "fix".to_string(),
            stage: "Menerapkan Perbaikan…".to_string(),
            percent: 93.0,
            speed: "—".to_string(),
            status: "installing".to_string(),
            error: None,
        },
    );

    let outcome = if is_manifest_slot {
        let (_, manifests) =
            installer::deploy_downloaded_payload(&bytes, &steam_root, app_id, false, true)?;
        FixInstallOutcome {
            success: true,
            files_applied: manifests + 1,
            message: format!(
                "Manifest Perbaikan untuk \"{game_name}\" berhasil dipasang (versi terkunci aman). Mulai ulang Steam!"
            ),
        }
    } else {
        let dir = target_install_dir.expect("verified above");
        let count = apply_fix_zip_with_backup(&bytes, &dir, app_id, &fix_id)?;
        FixInstallOutcome {
            success: true,
            files_applied: count,
            message: format!(
                "Perbaikan \"{fix_title}\" berhasil diterapkan ({count} file) ke folder game \"{game_name}\". Backup otomatis tersimpan."
            ),
        }
    };

    // Best-effort telemetry log
    let _ = state
        .supabase
        .log_customer_game_add(
            &state.hwid,
            &state.device_label,
            &state.app_version,
            &LogGameAddPayload {
                app_id: app_id.to_string(),
                game_name: label.clone(),
                action_type: "fix_install".to_string(),
                redeem_code: None,
                vip_duration_days: None,
            },
            Some(&state.diagnostics),
        )
        .await;

    state.downloads.update_job(
        app,
        DownloadProgressEvent {
            id: job_id,
            app_id,
            game_name: label,
            kind: "fix".to_string(),
            stage: "Perbaikan selesai".to_string(),
            percent: 100.0,
            speed: "—".to_string(),
            status: "completed".to_string(),
            error: None,
        },
    );

    Ok(outcome)
}

/// Reverts a previously applied game fix using its `.luatools-fix/<key>.json` backup record.
pub fn revert_game_fix(
    steam_override: Option<&str>,
    app_id: u64,
    fix_id: &str,
) -> Result<String, String> {
    let Some(install_dir) = steam::find_game_install_dir(steam_override, app_id) else {
        return Err("Folder instalasi game tidak ditemukan di disk.".to_string());
    };

    let fix_dir = install_dir.join(FIX_RECORD_DIR);
    let rec_path = fix_record_path(&install_dir, fix_id);
    if !rec_path.is_file() {
        return Err("Catatan backup perbaikan untuk game ini tidak ditemukan.".to_string());
    }

    let raw = fs::read_to_string(&rec_path)
        .map_err(|e| format!("Gagal membaca catatan backup: {e}"))?;
    let record: FixRevertRecord = serde_json::from_str(&raw)
        .map_err(|e| format!("Format catatan backup tidak valid: {e}"))?;

    for entry in &record.files {
        let Some(dest) = resolve_safe_inside(&install_dir, &entry.relative_path) else {
            continue;
        };
        if entry.action == "modified" {
            if let Some(ref bak_rel) = entry.backup_path {
                if let Some(bak_abs) = resolve_safe_inside(&fix_dir, bak_rel) {
                    if bak_abs.is_file() {
                        let _ = fs::copy(&bak_abs, &dest);
                        let _ = fs::remove_file(&bak_abs);
                    }
                }
            }
        } else if entry.action == "added" && dest.is_file() {
            let _ = fs::remove_file(&dest);
        }
    }

    let _ = fs::remove_file(&rec_path);
    let key_dir = fix_dir.join(safe_fix_key(fix_id));
    let _ = fs::remove_dir_all(&key_dir);

    Ok("Perbaikan berhasil dibatalkan dan file asli game telah dipulihkan.".to_string())
}

fn apply_fix_zip_with_backup(
    zip_bytes: &[u8],
    install_dir: &Path,
    app_id: u64,
    fix_id: &str,
) -> Result<usize, String> {
    let mut archive = ZipArchive::new(Cursor::new(zip_bytes))
        .map_err(|e| format!("File ZIP Perbaikan rusak atau tidak valid: {e}"))?;

    let key = safe_fix_key(fix_id);
    let fix_dir = install_dir.join(FIX_RECORD_DIR);
    let rec_path = fix_record_path(install_dir, fix_id);
    fs::create_dir_all(&fix_dir)
        .map_err(|e| format!("Gagal membuat folder backup .luatools-fix: {e}"))?;

    let mut applied: Vec<FixRevertEntry> = Vec::new();

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Gagal membaca entri ZIP Perbaikan: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let rel = entry.name().replace('\\', "/");
        let Some(dest) = resolve_safe_inside(install_dir, &rel) else {
            continue; // zip-slip guard
        };

        let mut data = Vec::with_capacity(entry.size() as usize);
        entry
            .read_to_end(&mut data)
            .map_err(|e| format!("Gagal mengekstrak {rel}: {e}"))?;

        let (action, backup_path, hash_before) = if dest.is_file() {
            let bak_rel = format!("{key}/{rel}.bak");
            if let Some(bak_abs) = resolve_safe_inside(&fix_dir, &bak_rel) {
                if !bak_abs.is_file() {
                    if let Some(parent) = bak_abs.parent() {
                        fs::create_dir_all(parent)
                            .map_err(|e| format!("Gagal membuat folder backup: {e}"))?;
                    }
                    fs::copy(&dest, &bak_abs)
                        .map_err(|e| format!("Gagal membuat backup file asli {rel}: {e}"))?;
                }
            }
            let before_sha = file_sha256_hex(&dest).ok();
            ("modified".to_string(), Some(bak_rel), before_sha)
        } else {
            ("added".to_string(), None, None)
        };

        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Gagal membuat subfolder game: {e}"))?;
        }
        fs::write(&dest, &data)
            .map_err(|e| format!("Gagal menulis file perbaikan {rel} (pastikan game tertutup): {e}"))?;

        let after_sha = Some(bytes_sha256_hex(&data));
        applied.push(FixRevertEntry {
            relative_path: rel,
            action,
            backup_path,
            hash_before,
            hash_after: after_sha,
        });
    }

    let record = FixRevertRecord {
        app_id,
        fix_id: fix_id.to_string(),
        applied_at: Utc::now().to_rfc3339(),
        files: applied.clone(),
    };
    let json = serde_json::to_vec_pretty(&record)
        .map_err(|e| format!("Gagal serialisasi catatan backup: {e}"))?;
    fs::write(&rec_path, json)
        .map_err(|e| format!("Gagal menyimpan catatan backup perbaikan: {e}"))?;

    Ok(applied.len())
}

fn safe_fix_key(fix_id: &str) -> String {
    fix_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn fix_record_path(install_dir: &Path, fix_id: &str) -> PathBuf {
    install_dir
        .join(FIX_RECORD_DIR)
        .join(format!("{}.json", safe_fix_key(fix_id)))
}

/// Strictly prevents zip-slip traversal outside `root`.
fn resolve_safe_inside(root: &Path, relative: &str) -> Option<PathBuf> {
    let mut cleaned = PathBuf::new();
    for comp in Path::new(relative).components() {
        match comp {
            Component::Normal(part) => cleaned.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    if cleaned.as_os_str().is_empty() {
        return None;
    }
    Some(root.join(cleaned))
}

fn file_sha256_hex(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    Ok(bytes_sha256_hex(&bytes))
}

fn bytes_sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

fn fail_fix_job(
    app: &AppHandle,
    state: &AppState,
    job_id: &str,
    app_id: u64,
    label: &str,
    msg: &str,
) {
    state.downloads.update_job(
        app,
        DownloadProgressEvent {
            id: job_id.to_string(),
            app_id,
            game_name: label.to_string(),
            kind: "fix".to_string(),
            stage: "Gagal menerapkan perbaikan".to_string(),
            percent: 0.0,
            speed: "—".to_string(),
            status: "failed".to_string(),
            error: Some(msg.to_string()),
        },
    );
}
