use regex::Regex;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};
use zip::ZipArchive;

use crate::secrets::{is_admin_build, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL};
use crate::watcher::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManifestSource {
    pub id: i64,
    pub name: String,
    pub source_type: String,
    pub url_template: String,
    pub priority: i32,
    pub enabled: bool,
}

#[derive(Debug, Serialize)]
pub struct DirectInstallResult {
    pub app_id: u64,
    pub source_used: String,
    pub manifest_count: usize,
    pub lua_generated: bool,
    pub steam_path: String,
}

fn default_sources() -> Vec<ManifestSource> {
    vec![ManifestSource {
        id: 0,
        name: "JGS Storage (Default)".to_string(),
        source_type: "storage_zip".to_string(),
        url_template: format!(
            "{}/storage/v1/object/public/manifests/{{appid}}.zip",
            SUPABASE_URL.trim_end_matches('/')
        ),
        priority: 1,
        enabled: true,
    }]
}

async fn load_active_sources(client: &Client) -> Vec<ManifestSource> {
    let url = format!(
        "{}/rest/v1/manifest_sources?enabled=eq.true&order=priority.asc,id.asc",
        SUPABASE_URL.trim_end_matches('/')
    );

    let resp = client
        .get(&url)
        .header("apikey", SUPABASE_PUBLISHABLE_KEY)
        .send()
        .await;

    match resp {
        Ok(r) if r.status().is_success() => match r.json::<Vec<ManifestSource>>().await {
            Ok(list) if !list.is_empty() => list,
            _ => default_sources(),
        },
        _ => default_sources(),
    }
}

fn resolve_steam_path(custom_path: Option<String>) -> Result<PathBuf, String> {
    if let Some(p) = custom_path {
        let pb = PathBuf::from(p.trim());
        if pb.exists() {
            return Ok(pb);
        }
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let reg_queries = [
            (r"HKCU\Software\Valve\Steam", "SteamPath"),
            (r"HKLM\SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath"),
            (r"HKLM\SOFTWARE\Valve\Steam", "InstallPath"),
        ];
        for (key, val) in reg_queries {
            if let Ok(out) = Command::new("reg")
                .args(["query", key, "/v", val])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
            {
                if out.status.success() {
                    let stdout = String::from_utf8_lossy(&out.stdout);
                    for line in stdout.lines() {
                        if let Some(idx) = line.find("REG_SZ") {
                            let candidate = line[idx + 6..].trim().replace('/', "\\");
                            let pb = PathBuf::from(&candidate);
                            if pb.exists() {
                                return Ok(pb);
                            }
                        }
                    }
                }
            }
        }
    }

    for fallback in [r"C:\Program Files (x86)\Steam", r"C:\Program Files\Steam"] {
        let pb = PathBuf::from(fallback);
        if pb.exists() {
            return Ok(pb);
        }
    }

    Err("Folder instalasi Steam tidak ditemukan. Atur manual di Pengaturan.".to_string())
}

fn build_lua_from_vdf(
    app_id: &str,
    vdf_text: &str,
    manifests: &[(String, Vec<u8>)],
) -> String {
    let mut lines = Vec::new();
    lines.push(format!("addappid({})", app_id));

    let re_vdf = Regex::new(r#"(?si)"(\d+)"\s*\{[^}]*?"DecryptionKey"\s*"([0-9a-fA-F]+)""#).unwrap();
    let mut depot_keys: HashMap<String, String> = HashMap::new();
    for cap in re_vdf.captures_iter(vdf_text) {
        depot_keys.insert(cap[1].to_string(), cap[2].to_string());
    }

    let re_manifest = Regex::new(r"^(\d+)_(\d+)\.manifest$").unwrap();
    let mut manifest_map: HashMap<String, String> = HashMap::new();
    for (fname, _) in manifests {
        if let Some(cap) = re_manifest.captures(fname) {
            manifest_map.insert(cap[1].to_string(), cap[2].to_string());
        }
    }

    let mut depot_ids: Vec<String> = depot_keys.keys().cloned().collect();
    depot_ids.sort();

    for depot_id in &depot_ids {
        if let Some(key) = depot_keys.get(depot_id) {
            lines.push(format!("addappid({}, 1, \"{}\")", depot_id, key));
        }
        if let Some(mid) = manifest_map.get(depot_id) {
            lines.push(format!("setManifestid({}, \"{}\", 0)", depot_id, mid));
        }
    }

    let mut extra_depots: Vec<String> = manifest_map
        .keys()
        .filter(|d| !depot_keys.contains_key(*d))
        .cloned()
        .collect();
    extra_depots.sort();
    for depot_id in extra_depots {
        if let Some(mid) = manifest_map.get(&depot_id) {
            lines.push(format!("setManifestid({}, \"{}\", 0)", depot_id, mid));
        }
    }

    lines.join("\n") + "\n"
}

fn extract_zip_assets(
    app_id: &str,
    zip_bytes: Vec<u8>,
) -> Result<(Vec<(String, Vec<u8>)>, Option<String>, bool), String> {
    let cursor = Cursor::new(zip_bytes);
    let mut archive = ZipArchive::new(cursor).map_err(|e| format!("ZIP tidak valid: {}", e))?;

    let mut manifests: Vec<(String, Vec<u8>)> = Vec::new();
    let mut existing_lua: Option<String> = None;
    let mut key_vdf: Option<String> = None;

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        if entry.is_dir() {
            continue;
        }

        let raw_name = entry.name().to_string();
        let Some(base_name) = Path::new(&raw_name)
            .file_name()
            .and_then(|s| s.to_str())
            .map(|s| s.to_string())
        else {
            continue;
        };
        let lower = base_name.to_lowercase();

        if lower.ends_with(".manifest") {
            let mut buf = Vec::new();
            entry.read_to_end(&mut buf).map_err(|e| e.to_string())?;
            manifests.push((base_name, buf));
        } else if lower.ends_with(".lua") {
            let mut text = String::new();
            if entry.read_to_string(&mut text).is_ok() && !text.trim().is_empty() {
                if existing_lua.is_none() || lower == format!("{}.lua", app_id) {
                    existing_lua = Some(text);
                }
            }
        } else if lower == "key.vdf" || lower.ends_with("_key.vdf") {
            let mut text = String::new();
            if entry.read_to_string(&mut text).is_ok() {
                key_vdf = Some(text);
            }
        }
    }

    if manifests.is_empty() && existing_lua.is_none() {
        return Err("Arsip tidak berisi file .manifest maupun .lua.".to_string());
    }

    let (lua_text, lua_generated) = if let Some(lua) = existing_lua {
        (Some(lua), false)
    } else if let Some(vdf) = key_vdf {
        (Some(build_lua_from_vdf(app_id, &vdf, &manifests)), true)
    } else {
        (None, false)
    };

    Ok((manifests, lua_text, lua_generated))
}

#[tauri::command]
pub async fn install_game_direct(
    app: AppHandle,
    state: State<'_, AppState>,
    app_id: u64,
    game_name: String,
) -> Result<DirectInstallResult, String> {
    state.ensure_not_banned()?;

    let is_vip = state
        .enforcement
        .lock()
        .expect("enforcement lock")
        .last_status
        .as_ref()
        .map(|s| s.is_vip)
        .unwrap_or(false);

    let is_unlocked = is_vip
        || is_admin_build()
        || state
            .entitlements
            .lock()
            .expect("entitlements lock")
            .unlocked_app_ids
            .contains(&app_id);

    if !is_unlocked {
        return Err(format!(
            "Game {} masih terkunci. Redeem kode game ini atau aktifkan JGS VVIP terlebih dahulu.",
            game_name
        ));
    }

    let steam_override = state
        .config
        .lock()
        .expect("config lock")
        .steam_path_override
        .clone();
    let steam_path = resolve_steam_path(steam_override)?;

    let clean_app_id = app_id.to_string();
    let client = Client::builder()
        .timeout(Duration::from_secs(25))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
        .build()
        .map_err(|e| format!("Gagal inisialisasi HTTP client: {}", e))?;

    let sources = load_active_sources(&client).await;
    let mut last_err = String::new();

    for source in sources {
        let target_url = source.url_template.replace("{appid}", &clean_app_id);

        let Ok(resp) = client.get(&target_url).send().await else {
            last_err = format!("Gagal menghubungi {}", source.name);
            continue;
        };

        if !resp.status().is_success() {
            last_err = format!("{} (HTTP {})", source.name, resp.status().as_u16());
            continue;
        }

        let Ok(bytes) = resp.bytes().await else {
            last_err = format!("Gagal membaca data dari {}", source.name);
            continue;
        };

        let Ok((manifests, lua_opt, lua_generated)) =
            extract_zip_assets(&clean_app_id, bytes.to_vec())
        else {
            last_err = format!("Format arsip {} tidak cocok", source.name);
            continue;
        };

        let depotcache_dir = steam_path.join("depotcache");
        let config_depotcache_dir = steam_path.join("config").join("depotcache");
        fs::create_dir_all(&depotcache_dir)
            .map_err(|e| format!("Gagal membuat folder depotcache: {}", e))?;

        for (fname, data) in &manifests {
            fs::write(depotcache_dir.join(fname), data)
                .map_err(|e| format!("Gagal menulis {}: {}", fname, e))?;
            if config_depotcache_dir.exists() {
                let _ = fs::write(config_depotcache_dir.join(fname), data);
            }
        }

        if let Some(lua_content) = lua_opt {
            let plugin_dir = steam_path.join("config").join("stplug-in");
            fs::create_dir_all(&plugin_dir)
                .map_err(|e| format!("Gagal membuat folder plugin Steam: {}", e))?;
            fs::write(plugin_dir.join(format!("{}.lua", clean_app_id)), lua_content)
                .map_err(|e| format!("Gagal menulis {}.lua: {}", clean_app_id, e))?;
        }

        let _ = app.emit("installed-games-changed", app_id);

        return Ok(DirectInstallResult {
            app_id,
            source_used: source.name,
            manifest_count: manifests.len(),
            lua_generated,
            steam_path: steam_path.to_string_lossy().to_string(),
        });
    }

    Err(format!(
        "Manifest game belum tersedia di semua sumber aktif ({}). Buka Mode Cadangan (Discord) atau hubungi Admin JGS.",
        last_err
    ))
}

#[cfg(feature = "admin-build")]
#[derive(Debug, Deserialize)]
pub struct NewManifestSourcePayload {
    pub name: String,
    pub source_type: String,
    pub url_template: String,
    pub priority: i32,
    pub enabled: bool,
}

#[cfg(feature = "admin-build")]
#[tauri::command]
pub async fn admin_list_manifest_sources() -> Result<Vec<ManifestSource>, String> {
    let client = Client::new();
    let url = format!(
        "{}/rest/v1/manifest_sources?order=priority.asc,id.asc",
        SUPABASE_URL.trim_end_matches('/')
    );
    let resp = client
        .get(&url)
        .header("apikey", crate::secrets::SUPABASE_SECRET_KEY)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        return Err(format!("Supabase HTTP {}", resp.status()));
    }
    resp.json::<Vec<ManifestSource>>()
        .await
        .map_err(|e| e.to_string())
}

#[cfg(feature = "admin-build")]
#[tauri::command]
pub async fn admin_add_manifest_source(
    payload: NewManifestSourcePayload,
) -> Result<ManifestSource, String> {
    if !payload.url_template.contains("{appid}") {
        return Err("URL template wajib mengandung placeholder {appid}.".to_string());
    }
    let client = Client::new();
    let url = format!(
        "{}/rest/v1/manifest_sources",
        SUPABASE_URL.trim_end_matches('/')
    );
    let resp = client
        .post(&url)
        .header("apikey", crate::secrets::SUPABASE_SECRET_KEY)
        .header("Prefer", "return=representation")
        .json(&serde_json::json!({
            "name": payload.name.trim(),
            "source_type": payload.source_type.trim(),
            "url_template": payload.url_template.trim(),
            "priority": payload.priority,
            "enabled": payload.enabled,
        }))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        return Err(format!("Gagal menambah sumber: HTTP {}", resp.status()));
    }
    let mut rows: Vec<ManifestSource> = resp.json().await.map_err(|e| e.to_string())?;
    rows.pop()
        .ok_or_else(|| "Respons kosong dari Supabase".to_string())
}

#[cfg(feature = "admin-build")]
#[tauri::command]
pub async fn admin_toggle_manifest_source(id: i64, enabled: bool) -> Result<(), String> {
    let client = Client::new();
    let url = format!(
        "{}/rest/v1/manifest_sources?id=eq.{}",
        SUPABASE_URL.trim_end_matches('/'),
        id
    );
    let resp = client
        .patch(&url)
        .header("apikey", crate::secrets::SUPABASE_SECRET_KEY)
        .json(&serde_json::json!({ "enabled": enabled }))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        return Err(format!("Gagal mengubah status: HTTP {}", resp.status()));
    }
    Ok(())
}

#[cfg(feature = "admin-build")]
#[tauri::command]
pub async fn admin_delete_manifest_source(id: i64) -> Result<(), String> {
    let client = Client::new();
    let url = format!(
        "{}/rest/v1/manifest_sources?id=eq.{}",
        SUPABASE_URL.trim_end_matches('/'),
        id
    );
    let resp = client
        .delete(&url)
        .header("apikey", crate::secrets::SUPABASE_SECRET_KEY)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        return Err(format!("Gagal menghapus sumber: HTTP {}", resp.status()));
    }
    Ok(())
}
