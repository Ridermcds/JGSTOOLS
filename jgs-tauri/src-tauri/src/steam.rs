//! Steam installation discovery, live process monitoring, clean restart,
//! installed game management (`config/stplug-in`), Steam library VDF resolution,
//! and safe VVIP local re-lock routine.
//!
//! Matches the exact directory contract from `SteamService.cs`, `SteamLibraryService.cs`,
//! and `LuaInstaller.cs`:
//! - Lua scripts: `<Steam>\config\stplug-in\<appid>.lua`
//! - Manifests:   `<Steam>\depotcache\<depot>_<manifest>.manifest` (sibling of `steamapps`)

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use crate::config::{self, InstalledGameMeta, LocalEntitlements};
use crate::diagnostics::DiagnosticsStore;
use crate::remote::LaunchOutcome;

#[derive(Debug, Clone, Serialize)]
pub struct SteamStatusInfo {
    pub steam_path: Option<String>,
    pub is_valid: bool,
    pub is_overridden: bool,
    pub is_running: bool,
    pub stplug_in_dir: Option<String>,
    pub stplug_in_exists: bool,
    pub depotcache_dir: Option<String>,
    pub installed_game_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct InstalledGameEntry {
    pub app_id: u64,
    pub name: String,
    pub lua_path: String,
    pub cover_url: String,
    pub added_at: Option<String>,
    pub source: Option<String>,
    pub is_on_disk: bool,
    pub install_dir: Option<String>,
}

/// Detects the effective Steam root (user manual override > Windows Registry > standard fallback paths).
pub fn resolve_steam_path(override_path: Option<&str>) -> Option<PathBuf> {
    if let Some(custom) = override_path {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return Some(normalize_path(trimmed));
        }
    }

    if let Some(reg_path) = detect_steam_from_registry() {
        return Some(reg_path);
    }

    for fallback in standard_fallback_paths() {
        if is_valid_steam_dir(&fallback) {
            return Some(fallback);
        }
    }

    None
}

pub fn is_valid_steam_dir(dir: &Path) -> bool {
    #[cfg(target_os = "windows")]
    {
        dir.join("steam.exe").is_file()
    }
    #[cfg(not(target_os = "windows"))]
    {
        dir.join("steam.exe").is_file()
            || dir.join("steam.sh").is_file()
            || dir.join("steamapps").is_dir()
    }
}

pub fn stplug_in_dir(steam_root: &Path) -> PathBuf {
    steam_root.join("config").join("stplug-in")
}

/// Steam's real depotcache folder (`<Steam>\depotcache`, sibling of `steamapps` — NOT `config\depotcache`).
pub fn depotcache_dir(steam_root: &Path) -> PathBuf {
    steam_root.join("depotcache")
}

/// Checks whether `steam.exe` (or `steam` on Linux) is currently running.
pub fn is_steam_running() -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let output = Command::new("tasklist")
            .args(["/FI", "IMAGENAME eq steam.exe", "/NH", "/FO", "CSV"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        match output {
            Ok(out) => {
                let stdout = String::from_utf8_lossy(&out.stdout).to_ascii_lowercase();
                stdout.contains("steam.exe")
            }
            Err(_) => false,
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        use std::process::Command;
        Command::new("pgrep")
            .args(["-x", "steam"])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }
}

/// Returns real-time Steam folder & process status (also fed into `diagnostics.rs`).
pub fn get_steam_status(override_path: Option<&str>) -> SteamStatusInfo {
    let resolved = resolve_steam_path(override_path);
    let is_overridden = override_path.map(|s| !s.trim().is_empty()).unwrap_or(false);
    let is_valid = resolved
        .as_deref()
        .map(is_valid_steam_dir)
        .unwrap_or(false);
    let plug_dir = resolved.as_deref().map(stplug_in_dir);
    let depot_dir = resolved.as_deref().map(depotcache_dir);
    let stplug_in_exists = plug_dir.as_deref().map(Path::is_dir).unwrap_or(false);
    let installed_game_count = plug_dir
        .as_deref()
        .map(|d| enumerate_installed_lua_files(d).len())
        .unwrap_or(0);

    SteamStatusInfo {
        steam_path: resolved.map(|p| p.to_string_lossy().to_string()),
        is_valid,
        is_overridden,
        is_running: is_steam_running(),
        stplug_in_dir: plug_dir.map(|p| p.to_string_lossy().to_string()),
        stplug_in_exists,
        depotcache_dir: depot_dir.map(|p| p.to_string_lossy().to_string()),
        installed_game_count,
    }
}

/// Stops any running Steam process cleanly so locked DLLs/configs can be safely replaced.
pub fn stop_steam() {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let _ = Command::new("taskkill")
            .args(["/IM", "steam.exe", "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }

    #[cfg(not(target_os = "windows"))]
    {
        use std::process::Command;
        let _ = Command::new("pkill").args(["-x", "steam"]).status();
    }
}

/// Launches Steam from the effective folder with `current_dir` set to Steam's directory.
pub fn start_steam(
    override_path: Option<&str>,
    diagnostics: Option<&DiagnosticsStore>,
) -> Result<LaunchOutcome, String> {
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;

        let Some(steam_dir) = resolve_steam_path(override_path) else {
            return Err(
                "Folder instalasi Steam tidak ditemukan. Atur folder Steam secara manual di Pengaturan."
                    .to_string(),
            );
        };
        let exe = steam_dir.join("steam.exe");
        if !exe.is_file() {
            return Err(format!(
                "File steam.exe tidak ditemukan di {}. Periksa folder Steam di Pengaturan.",
                steam_dir.display()
            ));
        }

        Command::new(&exe)
            .current_dir(&steam_dir)
            .spawn()
            .map_err(|e| {
                if let Some(d) = diagnostics {
                    d.log_error("steam", format!("Gagal menjalankan Steam: {e}"));
                }
                "Gagal menjalankan Steam secara otomatis. Silakan buka Steam secara manual."
                    .to_string()
            })?;

        Ok(LaunchOutcome {
            launched: true,
            mode: "steam_start".to_string(),
            message: "Steam berhasil dijalankan.".to_string(),
        })
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (override_path, diagnostics);
        Ok(LaunchOutcome {
            launched: false,
            mode: "stub".to_string(),
            message: "Fitur Mulai Ulang Steam aktif penuh saat dijalankan di Windows.".to_string(),
        })
    }
}

/// Gracefully closes Steam and relaunches it from the effective Steam install path.
/// Wired to BOTH the UI button and the System Tray `Mulai Ulang Steam` menu item.
pub fn restart_steam(
    override_path: Option<&str>,
    diagnostics: Option<&DiagnosticsStore>,
) -> Result<LaunchOutcome, String> {
    #[cfg(target_os = "windows")]
    {
        stop_steam();
        std::thread::sleep(std::time::Duration::from_millis(950));
        let mut res = start_steam(override_path, diagnostics)?;
        res.mode = "steam_restart".to_string();
        res.message =
            "Steam berhasil dimulai ulang. Tunggu beberapa detik hingga pustaka game muncul."
                .to_string();
        Ok(res)
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Some(d) = diagnostics {
            d.log_warn("steam", "Mulai Ulang Steam dipanggil di lingkungan non-Windows.");
        }
        let _ = override_path;
        Ok(LaunchOutcome {
            launched: false,
            mode: "stub".to_string(),
            message: "Simulasi Mulai Ulang Steam (aktif penuh saat dijalankan di Windows)."
                .to_string(),
        })
    }
}

/// Ensures `<Steam>\config\stplug-in` exists (1-click auto-fix helper).
pub fn ensure_stplug_in_dir(override_path: Option<&str>) -> Result<PathBuf, String> {
    let Some(root) = resolve_steam_path(override_path) else {
        return Err(
            "Folder Steam tidak ditemukan. Pastikan Steam terpasang atau pilih foldernya di Pengaturan."
                .to_string(),
        );
    };
    let dir = stplug_in_dir(&root);
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Gagal membuat folder config/stplug-in: {e}"))?;
    Ok(dir)
}

/// Enumerates every numeric `<appid>.lua` file in `config/stplug-in`, ignoring non-numeric scripts
/// such as `Steamtools.lua`.
pub fn enumerate_installed_lua_files(plug_dir: &Path) -> Vec<(u64, PathBuf)> {
    let mut results = Vec::new();
    let Ok(entries) = fs::read_dir(plug_dir) else {
        return results;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext_ok = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("lua"))
            .unwrap_or(false);
        if !ext_ok {
            continue;
        }
        if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
            if let Ok(app_id) = stem.trim().parse::<u64>() {
                if app_id > 0 {
                    results.push((app_id, path));
                }
            }
        }
    }
    results
}

/// Scans `config/stplug-in` and merges local metadata + Steam ACF app names for `Game Saya`.
pub fn list_installed_games(
    override_path: Option<&str>,
    meta_map: &HashMap<u64, InstalledGameMeta>,
) -> Vec<InstalledGameEntry> {
    let Some(root) = resolve_steam_path(override_path) else {
        return Vec::new();
    };

    let plug_dir = stplug_in_dir(&root);
    let lua_files = enumerate_installed_lua_files(&plug_dir);
    let acf_map = scan_steam_acf_games(&root);

    let mut games: Vec<InstalledGameEntry> = lua_files
        .into_iter()
        .map(|(app_id, path)| {
            let meta = meta_map.get(&app_id);
            let acf = acf_map.get(&app_id);

            let name = meta
                .map(|m| m.name.clone())
                .filter(|n| !n.trim().is_empty())
                .or_else(|| acf.map(|a| a.0.clone()))
                .unwrap_or_else(|| format!("Steam App #{app_id}"));

            let added_at = meta.map(|m| m.installed_at.clone()).or_else(|| {
                fs::metadata(&path)
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339())
            });

            InstalledGameEntry {
                app_id,
                name,
                lua_path: path.to_string_lossy().to_string(),
                cover_url: format!(
                    "https://cdn.cloudflare.steamstatic.com/steam/apps/{app_id}/header.jpg"
                ),
                added_at,
                source: meta.map(|m| m.source.clone()),
                is_on_disk: acf.is_some(),
                install_dir: acf.map(|a| a.1.to_string_lossy().to_string()),
            }
        })
        .collect();

    games.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    games
}

/// Removes a JGS-added `<appid>.lua` file from `config/stplug-in`.
pub fn remove_installed_game(
    override_path: Option<&str>,
    app_id: u64,
    diagnostics: Option<&DiagnosticsStore>,
) -> Result<String, String> {
    let Some(root) = resolve_steam_path(override_path) else {
        return Err("Folder Steam tidak ditemukan.".to_string());
    };
    let lua_path = stplug_in_dir(&root).join(format!("{app_id}.lua"));
    if !lua_path.exists() {
        return Err(format!(
            "File konfigurasi untuk AppID {app_id} sudah tidak ditemukan di folder Steam."
        ));
    }

    fs::remove_file(&lua_path).map_err(|e| {
        if let Some(d) = diagnostics {
            d.log_error("steam", format!("Gagal menghapus {}: {e}", lua_path.display()));
        }
        format!(
            "Gagal menghapus game (AppID {app_id}). Pastikan Steam tidak sedang mengunci file ini: {e}"
        )
    })?;

    Ok(format!(
        "Game AppID {app_id} berhasil dihapus dari daftar Steam. Mulai ulang Steam agar perubahan terlihat."
    ))
}

/// Resolves a game's Steam install folder (`...\steamapps\common\<installdir>`) across all
/// libraries listed in `steamapps\libraryfolders.vdf`. Matches `SteamLibraryService.cs`.
pub fn find_game_install_dir(override_path: Option<&str>, app_id: u64) -> Option<PathBuf> {
    let root = resolve_steam_path(override_path)?;
    for lib_root in get_library_roots(&root) {
        let acf_path = lib_root
            .join("steamapps")
            .join(format!("appmanifest_{app_id}.acf"));
        let Ok(text) = fs::read_to_string(&acf_path) else {
            continue;
        };
        if let Some(install_dir) = extract_vdf_value(&text, "installdir") {
            let full = lib_root
                .join("steamapps")
                .join("common")
                .join(unescape_vdf(&install_dir));
            if full.is_dir() {
                return Some(full);
            }
        }
    }
    None
}

/// Safe local VVIP re-lock routine:
/// Removes the VVIP unlock-all state and clears cached VVIP status WITHOUT modifying
/// regular user settings or individually redeemed non-VIP game entitlements.
pub fn relock_vip_games(
    entitlements: &mut LocalEntitlements,
    cfg: &mut config::AppPersistedConfig,
    diagnostics: Option<&DiagnosticsStore>,
) -> bool {
    let cleared_entitlement = entitlements.clear_vip_unlock_all();
    let cleared_cfg = cfg.vip_cached;
    cfg.vip_cached = false;
    let _ = config::save_config(cfg);

    if cleared_entitlement || cleared_cfg {
        if let Some(d) = diagnostics {
            d.log_warn(
                "vip",
                "Mode unlock-all JGS VVIP dinonaktifkan secara lokal; game redeem reguler tetap aman.",
            );
        }
        true
    } else {
        false
    }
}

/// Writes a `.lua` payload into `<Steam>\config\stplug-in\<appid>.lua`.
/// When `auto_update` is true and `force_locked` is false, comments out uncommented
/// `setManifestid(...)` lines matching `LuaInstaller.CommentOutManifestPins`.
pub fn write_lua_to_steam(
    steam_root: &Path,
    app_id: u64,
    raw_lua: &str,
    auto_update: bool,
    force_locked: bool,
) -> Result<PathBuf, String> {
    let plug_dir = stplug_in_dir(steam_root);
    fs::create_dir_all(&plug_dir)
        .map_err(|e| format!("Gagal membuat folder config/stplug-in: {e}"))?;

    let dest = plug_dir.join(format!("{app_id}.lua"));
    let content = if auto_update && !force_locked {
        comment_out_manifest_pins(raw_lua)
    } else {
        raw_lua.to_string()
    };

    fs::write(&dest, content)
        .map_err(|e| format!("Gagal menulis file {}.lua ke Steam: {e}", app_id))?;
    Ok(dest)
}

pub fn comment_out_manifest_pins(lua: &str) -> String {
    lua.split('\n')
        .map(|line| {
            let trimmed_start = line.trim_start();
            if trimmed_start.starts_with("--") {
                return line.to_string();
            }
            let lower = trimmed_start.to_ascii_lowercase();
            if lower.starts_with("setmanifestid")
                && trimmed_start["setmanifestid".len()..]
                    .trim_start()
                    .starts_with('(')
            {
                let leading_ws_len = line.len() - trimmed_start.len();
                format!("{}-- {}", &line[..leading_ws_len], trimmed_start)
            } else {
                line.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

// ── Internal VDF/ACF & Registry Helpers ──────────────────────────────────────

fn scan_steam_acf_games(steam_root: &Path) -> HashMap<u64, (String, PathBuf)> {
    let mut map = HashMap::new();
    for lib_root in get_library_roots(steam_root) {
        let steamapps = lib_root.join("steamapps");
        let Ok(entries) = fs::read_dir(&steamapps) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(fname) = path.file_name().and_then(|f| f.to_str()) else {
                continue;
            };
            if !fname.starts_with("appmanifest_") || !fname.ends_with(".acf") {
                continue;
            }
            let Ok(text) = fs::read_to_string(&path) else {
                continue;
            };
            let Some(app_id) = extract_vdf_value(&text, "appid").and_then(|s| s.parse::<u64>().ok())
            else {
                continue;
            };
            let Some(dir_name) = extract_vdf_value(&text, "installdir") else {
                continue;
            };
            let full_dir = steamapps.join("common").join(unescape_vdf(&dir_name));
            if !full_dir.is_dir() {
                continue;
            }
            let name = extract_vdf_value(&text, "name")
                .filter(|n| !n.trim().is_empty())
                .unwrap_or_else(|| format!("Steam App #{app_id}"));
            map.insert(app_id, (name, full_dir));
        }
    }
    map
}

fn get_library_roots(steam_root: &Path) -> Vec<PathBuf> {
    let mut roots = vec![steam_root.to_path_buf()];
    let vdf_path = steam_root.join("steamapps").join("libraryfolders.vdf");
    let Ok(text) = fs::read_to_string(&vdf_path) else {
        return roots;
    };

    for val in extract_all_vdf_values(&text, "path") {
        let candidate = normalize_path(&unescape_vdf(&val));
        if candidate.is_dir()
            && !roots
                .iter()
                .any(|existing| existing.to_string_lossy().eq_ignore_ascii_case(&candidate.to_string_lossy()))
        {
            roots.push(candidate);
        }
    }
    roots
}

fn extract_vdf_value(text: &str, key: &str) -> Option<String> {
    extract_all_vdf_values(text, key).into_iter().next()
}

fn extract_all_vdf_values(text: &str, key: &str) -> Vec<String> {
    let mut out = Vec::new();
    let needle = format!("\"{}\"", key.to_ascii_lowercase());
    for line in text.lines() {
        let trimmed = line.trim();
        let lower = trimmed.to_ascii_lowercase();
        if !lower.starts_with(&needle) {
            continue;
        }
        let rest = trimmed[needle.len()..].trim_start();
        if let Some(after_open) = rest.strip_prefix('"') {
            if let Some(end_quote) = after_open.find('"') {
                out.push(after_open[..end_quote].to_string());
            }
        }
    }
    out
}

fn unescape_vdf(raw: &str) -> String {
    raw.replace(r"\\", r"\")
}

fn normalize_path(raw: &str) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        PathBuf::from(raw.trim().replace('/', r"\"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        PathBuf::from(raw.trim())
    }
}

#[cfg(target_os = "windows")]
fn detect_steam_from_registry() -> Option<PathBuf> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY};
    use winreg::RegKey;

    let candidates = [
        (HKEY_CURRENT_USER, r"SOFTWARE\Valve\Steam", "SteamPath"),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node\Valve\Steam",
            "InstallPath",
        ),
        (HKEY_LOCAL_MACHINE, r"SOFTWARE\Valve\Steam", "InstallPath"),
    ];

    for (hive, subkey, value_name) in candidates {
        let base = RegKey::predef(hive);
        if let Ok(key) = base.open_subkey_with_flags(subkey, KEY_READ | KEY_WOW64_64KEY) {
            if let Ok(raw) = key.get_value::<String, _>(value_name) {
                let candidate = normalize_path(&raw);
                if is_valid_steam_dir(&candidate) {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
fn detect_steam_from_registry() -> Option<PathBuf> {
    None
}

fn standard_fallback_paths() -> Vec<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        vec![
            PathBuf::from(r"C:\Program Files (x86)\Steam"),
            PathBuf::from(r"C:\Program Files\Steam"),
            PathBuf::from(r"D:\Steam"),
            PathBuf::from(r"E:\Steam"),
        ]
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut paths = Vec::new();
        if let Ok(home) = std::env::var("HOME") {
            paths.push(PathBuf::from(&home).join(".local/share/Steam"));
            paths.push(PathBuf::from(&home).join(".steam/steam"));
        }
        paths
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn comments_out_only_uncommented_manifest_pins() {
        let input = "addappid(730)\n  setManifestid(731, \"12345\")\n-- setManifestid(732, \"999\")\n";
        let out = comment_out_manifest_pins(input);
        assert!(out.contains("  -- setManifestid(731, \"12345\")"));
        assert!(out.contains("-- setManifestid(732, \"999\")"));
        assert!(!out.contains("-- -- setManifestid"));
    }

    #[test]
    fn extracts_vdf_values_reliably() {
        let vdf = "\"libraryfolders\"\n{\n  \"0\"\n  {\n    \"path\"\t\t\"D:\\\\SteamLibrary\"\n  }\n}\n";
        let paths = extract_all_vdf_values(vdf, "path");
        assert_eq!(paths, vec![r"D:\\SteamLibrary"]);
        assert_eq!(unescape_vdf(&paths[0]), r"D:\SteamLibrary");
    }
}
