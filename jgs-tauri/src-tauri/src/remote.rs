//! Safe external helper launchers (RustDesk, Windows Quick Assist, validated HTTPS URLs, Steam restart).
//!
//! Security boundary: NEVER embeds remote screen capture, remote input control, or shell execution.

use serde::Serialize;
use std::path::PathBuf;
use std::process::Command;

use crate::diagnostics::DiagnosticsStore;

pub const RUSTDESK_DOWNLOAD_URL: &str = "https://rustdesk.com/download";
pub const SHOPEE_JGS_URL: &str = "https://shopee.co.id/joshuagamingshop";

#[derive(Debug, Clone, Serialize)]
pub struct LaunchOutcome {
    pub launched: bool,
    pub mode: String,
    pub message: String,
}

/// Validates and opens an external `https://` URL in the default browser.
pub fn open_https_url(url: &str, diagnostics: Option<&DiagnosticsStore>) -> Result<(), String> {
    let trimmed = url.trim();
    validate_https_url(trimmed)?;

    open_uri_os(trimmed).map_err(|e| {
        let msg = format!("Gagal membuka tautan eksternal: {e}");
        if let Some(d) = diagnostics {
            d.log_warn("remote", &msg);
        }
        "Tidak dapat membuka browser secara otomatis. Silakan salin alamat secara manual."
            .to_string()
    })
}

/// Checks common Windows installation & download locations for `rustdesk.exe` and launches it
/// directly if found; otherwise opens the official download page (`https://rustdesk.com/download`).
pub fn launch_rustdesk_internal(
    diagnostics: Option<&DiagnosticsStore>,
) -> Result<LaunchOutcome, String> {
    if let Some(exe_path) = find_local_rustdesk() {
        let spawn_result = Command::new(&exe_path).spawn();
        match spawn_result {
            Ok(_) => {
                return Ok(LaunchOutcome {
                    launched: true,
                    mode: "local".to_string(),
                    message: "RustDesk berhasil dibuka. Berikan ID & kata sandi sementara ke Admin JGS jika diminta.".to_string(),
                });
            }
            Err(e) => {
                if let Some(d) = diagnostics {
                    d.log_warn("remote", format!("Gagal menjalankan RustDesk lokal: {e}"));
                }
            }
        }
    }

    open_https_url(RUSTDESK_DOWNLOAD_URL, diagnostics)?;
    Ok(LaunchOutcome {
        launched: false,
        mode: "download".to_string(),
        message: "RustDesk belum ditemukan di PC Anda. Halaman unduhan resmi RustDesk telah dibuka di browser.".to_string(),
    })
}

/// Opens Windows Quick Assist (`ms-quick-assist:`) with graceful Indonesian error fallback.
pub fn launch_quick_assist_internal(
    diagnostics: Option<&DiagnosticsStore>,
) -> Result<LaunchOutcome, String> {
    #[cfg(target_os = "windows")]
    {
        match Command::new("explorer.exe").arg("ms-quick-assist:").spawn() {
            Ok(_) => Ok(LaunchOutcome {
                launched: true,
                mode: "quick_assist".to_string(),
                message: "Windows Quick Assist berhasil dibuka. Masukkan kode 6 digit dari Admin JGS.".to_string(),
            }),
            Err(e) => {
                if let Some(d) = diagnostics {
                    d.log_warn("remote", format!("Gagal membuka Quick Assist: {e}"));
                }
                Err("Gagal membuka Windows Quick Assist. Coba tekan tombol Win + Ctrl + Q secara manual atau unduh dari Microsoft Store.".to_string())
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Some(d) = diagnostics {
            d.log_warn("remote", "Quick Assist diminta pada platform non-Windows.");
        }
        Err("Windows Quick Assist hanya tersedia pada sistem operasi Windows 10/11.".to_string())
    }
}

pub fn validate_https_url(url: &str) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("Hanya tautan aman https:// yang diizinkan.".to_string());
    }
    if url.len() > 2048 {
        return Err("Tautan terlalu panjang.".to_string());
    }
    if url
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '`'))
    {
        return Err("Tautan mengandung karakter yang tidak valid.".to_string());
    }
    Ok(())
}

fn open_uri_os(uri: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe")
            .arg(uri)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(uri)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(uri)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "windows")]
fn find_local_rustdesk() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(pf) = std::env::var("ProgramFiles") {
        candidates.push(PathBuf::from(&pf).join("RustDesk").join("rustdesk.exe"));
    }
    if let Ok(pf86) = std::env::var("ProgramFiles(x86)") {
        candidates.push(PathBuf::from(&pf86).join("RustDesk").join("rustdesk.exe"));
    }
    if let Ok(local_app_data) = std::env::var("LocalAppData") {
        let base = PathBuf::from(&local_app_data);
        candidates.push(base.join("Programs").join("RustDesk").join("rustdesk.exe"));
        candidates.push(base.join("RustDesk").join("rustdesk.exe"));
    }
    if let Ok(user_profile) = std::env::var("UserProfile") {
        let dl = PathBuf::from(&user_profile).join("Downloads");
        candidates.push(dl.join("rustdesk.exe"));
        candidates.push(dl.join("RustDesk").join("rustdesk.exe"));

        // Also detect versioned portable RustDesk downloads (e.g. rustdesk-1.3.x-x86_64.exe)
        if let Ok(entries) = std::fs::read_dir(&dl) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if name.starts_with("rustdesk") && name.ends_with(".exe") {
                    candidates.push(entry.path());
                }
            }
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("rustdesk.exe"));
        }
    }

    candidates.into_iter().find(|p| p.is_file())
}

#[cfg(not(target_os = "windows"))]
fn find_local_rustdesk() -> Option<PathBuf> {
    for candidate in ["/usr/bin/rustdesk", "/usr/local/bin/rustdesk"] {
        let p = PathBuf::from(candidate);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

/// Opens a Steam game via `steam://rungameid/<app_id>` (strictly numeric u64, no injection surface).
pub fn open_steam_run_uri(
    app_id: u64,
    diagnostics: Option<&DiagnosticsStore>,
) -> Result<LaunchOutcome, String> {
    if app_id == 0 {
        return Err("AppID game tidak valid.".to_string());
    }
    let uri = format!("steam://rungameid/{app_id}");
    open_uri_os(&uri).map_err(|e| {
        let msg = format!("Gagal meluncurkan game #{app_id} melalui Steam: {e}");
        if let Some(d) = diagnostics {
            d.log_warn("remote", &msg);
        }
        "Tidak dapat meluncurkan Steam secara otomatis. Pastikan Steam sudah terpasang."
            .to_string()
    })?;
    Ok(LaunchOutcome {
        launched: true,
        mode: "steam_rungameid".to_string(),
        message: format!("Meluncurkan game #{app_id} melalui Steam..."),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_non_https_and_malformed_urls() {
        assert!(validate_https_url(SHOPEE_JGS_URL).is_ok());
        assert!(validate_https_url(RUSTDESK_DOWNLOAD_URL).is_ok());
        assert!(validate_https_url("http://example.com").is_err());
        assert!(validate_https_url("javascript:alert(1)").is_err());
        assert!(validate_https_url("file:///C:/Windows/cmd.exe").is_err());
        assert!(validate_https_url("https://example.com/\"bad").is_err());
    }

    #[test]
    fn rejects_zero_steam_app_id() {
        assert!(open_steam_run_uri(0, None).is_err());
    }
}
