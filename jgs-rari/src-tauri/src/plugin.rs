//! VVIP-Locked Steam Store Plugin Manager (`winmm.dll` / LuaLoader + `plugin.zip`).
//!
//! Security boundary:
//! - EVERY command enforces a hard Rust backend guard: if `!state.is_vip && !cfg!(feature = "admin-build")`,
//!   immediately returns `"Fitur Plugin hanya tersedia untuk member JGS VVIP."`
//! - On successful install/update, logs `action_type: "plugin_install"` via `log_customer_game_add`.
//!
//! Matches `PluginInstallerService.cs`:
//! - Upstream GitHub release: `madoiscool/LTSP` (`plugin.zip` + `winmm.dll`)
//! - Frontend directory: `%AppData%\LuaToolsGui\plugin` (`public/luatools.js`, `installed.json`)
//! - Loader DLL in Steam root: `<Steam>\winmm.dll` (+ System32 `<Steam>\winmm_real.dll`)
//! - CDP junction marker: `<Steam>\.cef-enable-remote-debugging`

use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use zip::ZipArchive;

use crate::config;
use crate::diagnostics::DiagnosticsStore;
use crate::secrets;
use crate::steam;
use crate::supabase::LogGameAddPayload;
use crate::watcher::AppState;

const PLUGIN_RELEASES_API: &str =
    "https://api.github.com/repos/madoiscool/LTSP/releases/latest";
const GITHUB_API_MIRROR: &str = "https://lua.tools/api/gh/";
const GITHUB_DOWNLOAD_MIRRORS: &[&str] = &[
    "https://ghproxy.net/",
    "https://ghfast.top/",
    "https://gh.ddlc.top/",
];
const LEGACY_DLL_NAMES: &[&str] = &[
    "bcrypt.dll",
    "bcrypt_real.dll",
    "psapi.dll",
    "dbghelp.dll",
    "dbghelp_real.dll",
];
#[cfg(target_os = "windows")]
const CDP_MARKER_NAME: &str = ".cef-enable-remote-debugging";
const VVIP_ONLY_ERROR: &str = "Fitur Plugin hanya tersedia untuk member JGS VVIP.";

#[derive(Debug, Clone, Serialize)]
pub struct PluginStatusInfo {
    pub frontend_installed: bool,
    pub dll_installed: bool,
    pub dll_matches_latest: bool,
    pub installed_tag: Option<String>,
    pub latest_tag: Option<String>,
    pub update_available: bool,
    pub offline: bool,
    pub steam_found: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct PluginActionOutcome {
    pub success: bool,
    pub installed_tag: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct InstalledPluginManifest {
    #[serde(alias = "Tag")]
    tag: Option<String>,
    #[serde(alias = "DllShas", default)]
    dll_shas: HashMap<String, String>,
    #[serde(alias = "ZipSha")]
    zip_sha: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Clone, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
    digest: Option<String>,
}

fn ensure_vvip_plugin_guard(state: &AppState) -> Result<(), String> {
    state.ensure_not_banned()?;
    if secrets::is_admin_build() {
        return Ok(());
    }
    let is_vip = state
        .enforcement
        .lock()
        .expect("enforcement lock")
        .last_status
        .as_ref()
        .map(|s| s.is_vip)
        .unwrap_or(false);
    if is_vip {
        Ok(())
    } else {
        Err(VVIP_ONLY_ERROR.to_string())
    }
}

fn build_plugin_http() -> Result<Client, String> {
    Client::builder()
        .use_rustls_tls()
        .timeout(Duration::from_secs(15))
        .connect_timeout(Duration::from_secs(10))
        .user_agent(concat!("ProjectBUnlocker/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client Plugin: {e}"))
}

pub async fn get_plugin_status(app: &AppHandle) -> Result<PluginStatusInfo, String> {
    let state = app.state::<AppState>();
    ensure_vvip_plugin_guard(&state)?;

    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    let steam_dir = steam::resolve_steam_path(steam_override.as_deref());
    let frontend_dir = config::plugin_frontend_dir();
    let frontend_installed = frontend_dir.join("public").join("luatools.js").is_file();

    let dll_path = steam_dir.as_ref().map(|d| d.join("winmm.dll"));
    let dll_installed = dll_path.as_deref().map(Path::is_file).unwrap_or(false);
    let manifest = read_plugin_manifest(&frontend_dir);

    let latest = fetch_latest_release(Some(&state.diagnostics)).await;
    let Some(rel) = latest else {
        return Ok(PluginStatusInfo {
            frontend_installed,
            dll_installed,
            dll_matches_latest: false,
            installed_tag: manifest.as_ref().and_then(|m| m.tag.clone()),
            latest_tag: None,
            update_available: false,
            offline: true,
            steam_found: steam_dir.is_some(),
        });
    };

    let dll_matches_latest = match (&dll_path, asset_sha256_digest(&rel, "winmm.dll")) {
        (Some(p), Some(expected)) if p.is_file() => file_sha256_hex(p)
            .map(|h| h.eq_ignore_ascii_case(&expected))
            .unwrap_or(false),
        (Some(p), None) => p.is_file(),
        _ => false,
    };

    let installed = frontend_installed && dll_installed;
    let tag_differs = manifest
        .as_ref()
        .and_then(|m| m.tag.as_deref())
        .map(|t| t != rel.tag_name)
        .unwrap_or(true);
    let legacy_present = steam_dir
        .as_ref()
        .map(|d| LEGACY_DLL_NAMES.iter().any(|n| d.join(n).is_file()))
        .unwrap_or(false);

    Ok(PluginStatusInfo {
        frontend_installed,
        dll_installed,
        dll_matches_latest,
        installed_tag: manifest.and_then(|m| m.tag),
        latest_tag: Some(rel.tag_name),
        update_available: installed && (tag_differs || !dll_matches_latest || legacy_present),
        offline: false,
        steam_found: steam_dir.is_some(),
    })
}

pub async fn install_or_update_plugin(app: &AppHandle) -> Result<PluginActionOutcome, String> {
    let state = app.state::<AppState>();
    ensure_vvip_plugin_guard(&state)?;

    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    let Some(steam_dir) = steam::resolve_steam_path(steam_override.as_deref()) else {
        return Err(
            "Folder instalasi Steam tidak ditemukan. Atur folder Steam di Pengaturan terlebih dahulu."
                .to_string(),
        );
    };

    let Some(rel) = fetch_latest_release(Some(&state.diagnostics)).await else {
        return Err(
            "Tidak dapat menjangkau server rilis Plugin (GitHub). Periksa koneksi internet Anda lalu coba lagi."
                .to_string(),
        );
    };

    let zip_asset = rel
        .assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("plugin.zip"))
        .ok_or_else(|| format!("Rilis {} tidak memiliki paket plugin.zip.", rel.tag_name))?;
    let dll_asset = rel
        .assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("winmm.dll"))
        .ok_or_else(|| format!("Rilis {} tidak memiliki loader winmm.dll.", rel.tag_name))?;

    // Download assets (direct first, then GitHub download mirrors for blocked ISPs)
    let zip_bytes =
        download_github_asset(&zip_asset.browser_download_url, Some(&state.diagnostics)).await?;
    let dll_bytes =
        download_github_asset(&dll_asset.browser_download_url, Some(&state.diagnostics)).await?;

    let zip_sha = bytes_sha256_hex(&zip_bytes);
    if let Some(expected_zip) = parse_digest(zip_asset.digest.as_deref()) {
        if !zip_sha.eq_ignore_ascii_case(&expected_zip) {
            return Err("Verifikasi integritas SHA-256 plugin.zip gagal. Coba unduh ulang.".into());
        }
    }

    let dll_sha = bytes_sha256_hex(&dll_bytes);
    if let Some(expected_dll) = parse_digest(dll_asset.digest.as_deref()) {
        if !dll_sha.eq_ignore_ascii_case(&expected_dll) {
            return Err("Verifikasi integritas SHA-256 winmm.dll gagal. Coba unduh ulang.".into());
        }
    }

    // 1. Extract frontend into %AppData%\LuaToolsGui\plugin
    let frontend_dir = config::plugin_frontend_dir();
    if frontend_dir.exists() {
        let _ = fs::remove_dir_all(&frontend_dir);
    }
    fs::create_dir_all(&frontend_dir)
        .map_err(|e| format!("Gagal membuat folder plugin: {e}"))?;
    extract_zip_safely(&zip_bytes, &frontend_dir)?;
    normalize_frontend_layout(&frontend_dir);

    if !frontend_dir.join("public").join("luatools.js").is_file() {
        return Err("Paket plugin.zip tidak berisi public/luatools.js yang valid.".to_string());
    }

    // 2. Place winmm.dll + winmm_real.dll into Steam root if missing or changed
    let target_dll = steam_dir.join("winmm.dll");
    let dll_changed = !target_dll.is_file()
        || file_sha256_hex(&target_dll)
            .map(|cur| !cur.eq_ignore_ascii_case(&dll_sha))
            .unwrap_or(true);
    let legacy_present = LEGACY_DLL_NAMES.iter().any(|n| steam_dir.join(n).is_file());

    if dll_changed || legacy_present {
        let was_running = steam::is_steam_running();
        if was_running {
            steam::stop_steam();
            tokio::time::sleep(Duration::from_millis(1200)).await;
        }

        fs::write(&target_dll, &dll_bytes)
            .map_err(|e| format!("Gagal menulis winmm.dll ke folder Steam: {e}"))?;

        #[cfg(target_os = "windows")]
        {
            copy_system_winmm_real(&steam_dir);
            create_cdp_marker_junction(&steam_dir.join(CDP_MARKER_NAME));
        }

        for legacy in LEGACY_DLL_NAMES {
            let p = steam_dir.join(legacy);
            if p.is_file() {
                let _ = fs::remove_file(p);
            }
        }

        if was_running {
            let _ = steam::start_steam(steam_override.as_deref(), Some(&state.diagnostics));
        }
    } else {
        #[cfg(target_os = "windows")]
        create_cdp_marker_junction(&steam_dir.join(CDP_MARKER_NAME));
    }

    // 3. Persist installed.json manifest
    let mut dll_shas = HashMap::new();
    dll_shas.insert("winmm.dll".to_string(), dll_sha);
    let manifest = InstalledPluginManifest {
        tag: Some(rel.tag_name.clone()),
        dll_shas,
        zip_sha: Some(zip_sha),
    };
    if let Ok(bytes) = serde_json::to_vec_pretty(&manifest) {
        let _ = fs::write(frontend_dir.join("installed.json"), bytes);
    }

    // 4. Log `plugin_install` to Supabase RPC
    let _ = state
        .supabase
        .log_customer_game_add(
            &state.hwid,
            &state.device_label,
            &state.app_version,
            &LogGameAddPayload {
                app_id: "PLUGIN".to_string(),
                game_name: format!("LuaLoader Plugin ({})", rel.tag_name),
                action_type: "plugin_install".to_string(),
                redeem_code: None,
                vip_duration_days: None,
            },
            Some(&state.diagnostics),
        )
        .await;

    Ok(PluginActionOutcome {
        success: true,
        installed_tag: Some(rel.tag_name.clone()),
        message: format!(
            "Plugin Steam JGS VVIP ({}) berhasil dipasang! Mulai ulang Steam bila belum muncul di halaman Store.",
            rel.tag_name
        ),
    })
}

pub async fn uninstall_plugin(app: &AppHandle) -> Result<PluginActionOutcome, String> {
    let state = app.state::<AppState>();
    ensure_vvip_plugin_guard(&state)?;

    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    let steam_dir = steam::resolve_steam_path(steam_override.as_deref());

    let was_running = steam::is_steam_running();
    if was_running {
        steam::stop_steam();
        tokio::time::sleep(Duration::from_millis(1100)).await;
    }

    if let Some(ref sdir) = steam_dir {
        for name in ["winmm.dll", "winmm_real.dll"] {
            let p = sdir.join(name);
            if p.is_file() {
                let _ = fs::remove_file(p);
            }
        }
        for legacy in LEGACY_DLL_NAMES {
            let p = sdir.join(legacy);
            if p.is_file() {
                let _ = fs::remove_file(p);
            }
        }
        #[cfg(target_os = "windows")]
        remove_cdp_marker_junction(&sdir.join(CDP_MARKER_NAME));
    }

    let frontend_dir = config::plugin_frontend_dir();
    if frontend_dir.exists() {
        let _ = fs::remove_dir_all(&frontend_dir);
    }

    if was_running {
        let _ = steam::start_steam(steam_override.as_deref(), Some(&state.diagnostics));
    }

    Ok(PluginActionOutcome {
        success: true,
        installed_tag: None,
        message: "Plugin Steam berhasil dihapus bersih dari sistem.".to_string(),
    })
}

async fn fetch_latest_release(diagnostics: Option<&DiagnosticsStore>) -> Option<GithubRelease> {
    let client = build_plugin_http().ok()?;
    let candidates = [
        PLUGIN_RELEASES_API.to_string(),
        format!("{GITHUB_API_MIRROR}{PLUGIN_RELEASES_API}"),
    ];

    for url in candidates {
        if let Ok(resp) = client
            .get(&url)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(rel) = resp.json::<GithubRelease>().await {
                    return Some(rel);
                }
            }
        }
    }

    if let Some(d) = diagnostics {
        d.log_warn("plugin", "Gagal menjangkau GitHub releases API untuk LTSP.");
    }
    None
}

async fn download_github_asset(
    direct_url: &str,
    diagnostics: Option<&DiagnosticsStore>,
) -> Result<Vec<u8>, String> {
    let client = Client::builder()
        .use_rustls_tls()
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(60))
        .user_agent(concat!("ProjectBUnlocker/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("Gagal membuat koneksi unduhan Plugin: {e}"))?;

    let mut urls = vec![direct_url.to_string()];
    for mirror in GITHUB_DOWNLOAD_MIRRORS {
        urls.push(format!("{mirror}{direct_url}"));
    }

    for url in urls {
        if let Ok(resp) = client.get(&url).send().await {
            if resp.status().is_success() {
                if let Ok(bytes) = resp.bytes().await {
                    if !bytes.is_empty() {
                        return Ok(bytes.to_vec());
                    }
                }
            }
        }
    }

    if let Some(d) = diagnostics {
        d.log_error("plugin", "Semua sumber unduhan aset plugin gagal.");
    }
    Err("Gagal mengunduh file Plugin dari GitHub maupun mirror. Periksa koneksi internet Anda."
        .to_string())
}

fn read_plugin_manifest(frontend_dir: &Path) -> Option<InstalledPluginManifest> {
    let raw = fs::read_to_string(frontend_dir.join("installed.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

fn asset_sha256_digest(rel: &GithubRelease, asset_name: &str) -> Option<String> {
    let asset = rel
        .assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case(asset_name))?;
    parse_digest(asset.digest.as_deref())
}

fn parse_digest(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty() {
        return None;
    }
    let hex = s
        .strip_prefix("sha256:")
        .or_else(|| s.strip_prefix("SHA256:"))
        .unwrap_or(s)
        .trim();
    if hex.len() == 64 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(hex.to_ascii_lowercase())
    } else {
        None
    }
}

fn extract_zip_safely(bytes: &[u8], dest_root: &Path) -> Result<(), String> {
    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("File plugin.zip rusak: {e}"))?;
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Gagal membaca entri plugin.zip: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let rel = entry.name().replace('\\', "/");
        let mut cleaned = PathBuf::new();
        let mut valid = true;
        for comp in Path::new(&rel).components() {
            match comp {
                Component::Normal(p) => cleaned.push(p),
                Component::CurDir => {}
                _ => {
                    valid = false;
                    break;
                }
            }
        }
        if !valid || cleaned.as_os_str().is_empty() {
            continue;
        }
        let dest = dest_root.join(cleaned);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Gagal membuat subfolder plugin: {e}"))?;
        }
        let mut buf = Vec::with_capacity(entry.size() as usize);
        entry
            .read_to_end(&mut buf)
            .map_err(|e| format!("Gagal mengekstrak plugin: {e}"))?;
        fs::write(&dest, buf).map_err(|e| format!("Gagal menyimpan file plugin: {e}"))?;
    }
    Ok(())
}

fn normalize_frontend_layout(frontend_dir: &Path) {
    if frontend_dir.join("public").is_dir() {
        return;
    }
    let Ok(entries) = fs::read_dir(frontend_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let sub = entry.path();
        if sub.is_dir() && sub.join("public").is_dir() {
            if let Ok(inner) = fs::read_dir(&sub) {
                for item in inner.flatten() {
                    let src = item.path();
                    let dest = frontend_dir.join(item.file_name());
                    let _ = fs::rename(src, dest);
                }
            }
            let _ = fs::remove_dir_all(&sub);
            return;
        }
    }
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

#[cfg(target_os = "windows")]
fn copy_system_winmm_real(steam_dir: &Path) {
    if let Ok(sys_root) = std::env::var("SystemRoot") {
        let src = PathBuf::from(sys_root).join("System32").join("winmm.dll");
        if src.is_file() {
            let _ = fs::copy(src, steam_dir.join("winmm_real.dll"));
        }
    }
}

#[cfg(target_os = "windows")]
fn create_cdp_marker_junction(marker_path: &Path) {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const JUNCTION_TARGET: &str = r"C:\projectb\cdp\marker\junction\target";

    if marker_path.exists() {
        if let Ok(meta) = fs::symlink_metadata(marker_path) {
            if meta.file_type().is_symlink() {
                return;
            }
        }
    }
    let _ = Command::new("cmd.exe")
        .args([
            "/C",
            "mklink",
            "/J",
            &marker_path.to_string_lossy(),
            JUNCTION_TARGET,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .status();
}

#[cfg(target_os = "windows")]
fn remove_cdp_marker_junction(marker_path: &Path) {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    if marker_path.exists() {
        let _ = Command::new("cmd.exe")
            .args(["/C", "rmdir", &marker_path.to_string_lossy()])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
}
