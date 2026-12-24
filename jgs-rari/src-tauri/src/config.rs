//! Local persistent configuration, HWID-bound regular game entitlements, installed game
//! metadata, and Defender-friendly deferred Windows startup registration.
//!
//! Security notes:
//! - Entitlements are integrity-tagged with SHA-256 bound to the local HWID so copying
//!   `entitlements.json` to another PC is automatically rejected.
//! - `Start with Windows` (`HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Run`) is ONLY
//!   written AFTER the user's first successful redeem / completed onboarding (or when
//!   explicitly enabled in Pengaturan), never on cold first launch.

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;

const ENTITLEMENTS_DOMAIN: &str = "ProjectBUnlocker:Entitlements:v2|";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppPersistedConfig {
    #[serde(default)]
    pub steam_path_override: Option<String>,
    #[serde(default = "default_true")]
    pub close_to_tray: bool,
    #[serde(default = "default_true")]
    pub auto_update_apps: bool,
    #[serde(default)]
    pub start_with_windows: bool,
    #[serde(default)]
    pub startup_deferred_applied: bool,
    #[serde(default)]
    pub onboarding_completed: bool,
    #[serde(default)]
    pub has_ever_redeemed: bool,
    #[serde(default)]
    pub vip_cached: bool,
}

fn default_true() -> bool {
    true
}

impl Default for AppPersistedConfig {
    fn default() -> Self {
        Self {
            steam_path_override: None,
            close_to_tray: true,
            auto_update_apps: true,
            start_with_windows: false,
            startup_deferred_applied: false,
            onboarding_completed: false,
            has_ever_redeemed: false,
            vip_cached: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledGameMeta {
    pub app_id: u64,
    pub name: String,
    pub source: String,
    pub installed_at: String,
    #[serde(default)]
    pub is_vip_install: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct SignedEntitlementsFile {
    hwid: String,
    unlocked_app_ids: Vec<u64>,
    #[serde(default)]
    vip_unlocked_all: bool,
    #[serde(default)]
    games_meta: HashMap<u64, InstalledGameMeta>,
    signature: String,
}

#[derive(Debug, Clone, Default)]
pub struct LocalEntitlements {
    pub hwid: String,
    pub unlocked_app_ids: HashSet<u64>,
    pub vip_unlocked_all: bool,
    pub games_meta: HashMap<u64, InstalledGameMeta>,
}

impl LocalEntitlements {
    pub fn load(hwid: &str) -> Self {
        let path = entitlements_file_path();
        let Ok(raw) = fs::read_to_string(&path) else {
            return Self {
                hwid: hwid.to_string(),
                ..Default::default()
            };
        };

        let Ok(parsed) = serde_json::from_str::<SignedEntitlementsFile>(&raw) else {
            return Self {
                hwid: hwid.to_string(),
                ..Default::default()
            };
        };

        let expected_sig = compute_entitlements_sig(
            &parsed.hwid,
            &parsed.unlocked_app_ids,
            parsed.vip_unlocked_all,
        );

        if !parsed.hwid.eq_ignore_ascii_case(hwid) || parsed.signature != expected_sig {
            // Tampered or copied from another PC: reject cleanly.
            return Self {
                hwid: hwid.to_string(),
                ..Default::default()
            };
        }

        Self {
            hwid: hwid.to_string(),
            unlocked_app_ids: parsed.unlocked_app_ids.into_iter().collect(),
            vip_unlocked_all: parsed.vip_unlocked_all,
            games_meta: parsed.games_meta,
        }
    }

    pub fn save(&self) -> Result<(), String> {
        let mut sorted: Vec<u64> = self.unlocked_app_ids.iter().copied().collect();
        sorted.sort_unstable();

        let signature = compute_entitlements_sig(&self.hwid, &sorted, self.vip_unlocked_all);
        let payload = SignedEntitlementsFile {
            hwid: self.hwid.clone(),
            unlocked_app_ids: sorted,
            vip_unlocked_all: self.vip_unlocked_all,
            games_meta: self.games_meta.clone(),
            signature,
        };

        let dir = app_data_dir();
        fs::create_dir_all(&dir).map_err(|e| format!("Gagal membuat folder data aplikasi: {e}"))?;
        let path = entitlements_file_path();
        let tmp = dir.join("entitlements.json.tmp");
        let bytes = serde_json::to_vec_pretty(&payload)
            .map_err(|e| format!("Gagal serialisasi data akses: {e}"))?;
        fs::write(&tmp, bytes).map_err(|e| format!("Gagal menyimpan data akses: {e}"))?;
        fs::rename(&tmp, &path).map_err(|e| format!("Gagal memperbarui file data akses: {e}"))?;
        Ok(())
    }

    pub fn is_individually_unlocked(&self, app_id: u64) -> bool {
        self.unlocked_app_ids.contains(&app_id)
    }

    pub fn unlock_game(&mut self, app_id: u64) {
        if app_id > 0 {
            self.unlocked_app_ids.insert(app_id);
        }
    }

    pub fn record_installed_meta(
        &mut self,
        app_id: u64,
        name: String,
        source: String,
        is_vip_install: bool,
    ) {
        self.games_meta.insert(
            app_id,
            InstalledGameMeta {
                app_id,
                name,
                source,
                installed_at: Utc::now().to_rfc3339(),
                is_vip_install,
            },
        );
    }

    /// Safe VVIP re-lock: clears ONLY the VVIP unlock-all flag while preserving every
    /// individually redeemed non-VIP game entitlement and metadata.
    pub fn clear_vip_unlock_all(&mut self) -> bool {
        let was_vip = self.vip_unlocked_all;
        self.vip_unlocked_all = false;
        let _ = self.save();
        was_vip
    }
}

fn compute_entitlements_sig(hwid: &str, sorted_ids: &[u64], vip_all: bool) -> String {
    let mut hasher = Sha256::new();
    hasher.update(ENTITLEMENTS_DOMAIN.as_bytes());
    hasher.update(hwid.to_ascii_lowercase().as_bytes());
    hasher.update(b"|vip=");
    hasher.update(if vip_all { b"1" } else { b"0" });
    hasher.update(b"|ids=");
    for id in sorted_ids {
        hasher.update(id.to_string().as_bytes());
        hasher.update(b",");
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

/// Root data directory (`%AppData%\ProjectBUnlocker` on Windows, `~/.config/ProjectBUnlocker` on Unix).
pub fn app_data_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            if !appdata.trim().is_empty() {
                return PathBuf::from(appdata).join("ProjectBUnlocker");
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
            if !xdg.trim().is_empty() {
                return PathBuf::from(xdg).join("ProjectBUnlocker");
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            if !home.trim().is_empty() {
                return PathBuf::from(home)
                    .join(".config")
                    .join("ProjectBUnlocker");
            }
        }
    }

    std::env::temp_dir().join("ProjectBUnlocker")
}

/// LuaTools plugin directory (`%AppData%\LuaToolsGui\plugin` on Windows for compatibility with winmm.dll loader).
pub fn plugin_frontend_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            if !appdata.trim().is_empty() {
                return PathBuf::from(appdata).join("LuaToolsGui").join("plugin");
            }
        }
    }

    app_data_dir().join("plugin")
}

pub fn config_file_path() -> PathBuf {
    app_data_dir().join("config.json")
}

pub fn entitlements_file_path() -> PathBuf {
    app_data_dir().join("entitlements.json")
}

pub fn auth_session_file_path() -> PathBuf {
    app_data_dir().join("discord_auth.json")
}

pub fn load_config() -> AppPersistedConfig {
    let path = config_file_path();
    fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<AppPersistedConfig>(&s).ok())
        .unwrap_or_default()
}

pub fn save_config(cfg: &AppPersistedConfig) -> Result<(), String> {
    let dir = app_data_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("Gagal membuat folder konfigurasi: {e}"))?;
    let tmp = dir.join("config.json.tmp");
    let data = serde_json::to_vec_pretty(cfg)
        .map_err(|e| format!("Gagal menyimpan konfigurasi: {e}"))?;
    fs::write(&tmp, data).map_err(|e| format!("Gagal menulis konfigurasi: {e}"))?;
    fs::rename(&tmp, config_file_path())
        .map_err(|e| format!("Gagal memperbarui file konfigurasi: {e}"))?;
    Ok(())
}

/// Defender-Friendly Startup Registry Helper (`HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Run`).
/// Never called on cold first launch — ONLY after first successful redeem / completed onboarding
/// or explicit user toggle in `Pengaturan`. Fails gracefully on restricted Windows accounts.
pub fn apply_windows_startup_registry(enable: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
        use winreg::RegKey;

        const RUN_KEY: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run";
        const VALUE_NAME: &str = "ProjectBUnlocker";

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let key = hkcu
            .open_subkey_with_flags(RUN_KEY, KEY_SET_VALUE)
            .map_err(|e| format!("Tidak dapat membuka registry startup Windows: {e}"))?;

        if enable {
            let exe = std::env::current_exe()
                .map_err(|e| format!("Gagal mendeteksi lokasi executable: {e}"))?;
            let quoted = format!("\"{}\" --minimized", exe.display());
            key.set_value(VALUE_NAME, &quoted)
                .map_err(|e| format!("Gagal mendaftarkan startup otomatis: {e}"))?;
        } else {
            let _ = key.delete_value(VALUE_NAME);
        }
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = enable;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn entitlement_signature_changes_on_tamper_or_hwid_change() {
        let sig1 = compute_entitlements_sig("hwid-a", &[730, 1245620], false);
        let sig2 = compute_entitlements_sig("hwid-b", &[730, 1245620], false);
        let sig3 = compute_entitlements_sig("hwid-a", &[730, 1245620], true);
        assert_ne!(sig1, sig2);
        assert_ne!(sig1, sig3);
    }
}
