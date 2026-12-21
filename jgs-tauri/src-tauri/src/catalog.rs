//! Steam game catalog search, featured lists, and manifest source discovery.
//!
//! Mirrors `LuaToolsApiClient.cs` & `AppConfig.cs`:
//! - Public Steam Store Search: `https://store.steampowered.com/api/storesearch/`
//! - Public Steam Featured:     `https://store.steampowered.com/api/featuredcategories`
//! - Manifest Source Probe:     `http://167.235.229.108/check_apis?appid=<id>` (`User-Agent: secretgoonpoon`)

use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::time::Duration;

use crate::auth::percent_encode;
use crate::diagnostics::DiagnosticsStore;
use crate::steam;

const STEAM_STORE_SEARCH_URL: &str = "https://store.steampowered.com/api/storesearch/";
const STEAM_FEATURED_URL: &str = "https://store.steampowered.com/api/featuredcategories";
const STEAM_APPDETAILS_URL: &str = "https://store.steampowered.com/api/appdetails";
const MANIFEST_BACKEND_URL: &str = "http://167.235.229.108";
const MANIFEST_BACKEND_UA: &str = "secretgoonpoon";

#[derive(Debug, Clone, Serialize)]
pub struct CatalogGameItem {
    pub app_id: u64,
    pub name: String,
    pub image: String,
    pub is_unlocked: bool,
    pub is_installed: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct FeaturedCatalogResponse {
    pub top_sellers: Vec<CatalogGameItem>,
    pub new_releases: Vec<CatalogGameItem>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SourceAvailability {
    pub name: String,
    pub display_name: String,
    pub status: String,
    pub available: bool,
    pub requires_key: bool,
}

#[derive(Debug, Deserialize)]
struct SteamSearchApiResponse {
    #[serde(default)]
    items: Vec<SteamSearchApiItem>,
}

#[derive(Debug, Deserialize)]
struct SteamSearchApiItem {
    id: u64,
    name: String,
    tiny_image: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SteamFeaturedApiResponse {
    top_sellers: Option<SteamFeaturedCategory>,
    new_releases: Option<SteamFeaturedCategory>,
}

#[derive(Debug, Deserialize)]
struct SteamFeaturedCategory {
    #[serde(default)]
    items: Vec<SteamFeaturedApiItem>,
}

#[derive(Debug, Deserialize)]
struct SteamFeaturedApiItem {
    id: u64,
    name: String,
    large_capsule_image: Option<String>,
    #[serde(rename = "type", default)]
    item_type: i32,
}

pub fn build_catalog_client() -> Result<Client, String> {
    Client::builder()
        .use_rustls_tls()
        .timeout(Duration::from_secs(14))
        .connect_timeout(Duration::from_secs(10))
        .user_agent(concat!("ProjectBUnlocker/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("Gagal inisialisasi client katalog: {e}"))
}

/// Extracts a Steam AppID if the user pasted a Steam Store URL or pure numeric ID.
pub fn extract_steam_app_id(query: &str) -> Option<u64> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.chars().all(|c| c.is_ascii_digit()) {
        return trimmed.parse::<u64>().ok().filter(|&id| id > 0);
    }
    // Handle links like https://store.steampowered.com/app/1245620/ELDEN_RING/
    if let Some(pos) = trimmed.to_ascii_lowercase().find("/app/") {
        let after = &trimmed[pos + 5..];
        let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
        if !digits.is_empty() {
            return digits.parse::<u64>().ok().filter(|&id| id > 0);
        }
    }
    None
}

/// Searches Steam's public catalog by title, AppID, or Steam Store URL.
pub async fn search_games(
    query: &str,
    steam_override: Option<&str>,
    is_vip_or_admin: bool,
    unlocked_ids: &HashSet<u64>,
    diagnostics: Option<&DiagnosticsStore>,
) -> Result<Vec<CatalogGameItem>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    let client = build_catalog_client()?;
    let installed_ids = collect_installed_ids(steam_override);

    let mut results: Vec<CatalogGameItem> = Vec::new();
    let mut seen: HashSet<u64> = HashSet::new();

    // If the user typed a direct AppID or Steam Store URL, resolve it directly first.
    if let Some(direct_id) = extract_steam_app_id(trimmed) {
        if let Ok(Some(item)) = fetch_direct_appdetails(&client, direct_id).await {
            seen.insert(direct_id);
            results.push(CatalogGameItem {
                app_id: direct_id,
                name: item.0,
                image: item.1,
                is_unlocked: is_vip_or_admin || unlocked_ids.contains(&direct_id),
                is_installed: installed_ids.contains(&direct_id),
            });
        }
    }

    // Also run Steam storesearch for text matches (or when numeric query matches titles like "2077")
    let term = extract_steam_app_id(trimmed)
        .map(|id| id.to_string())
        .unwrap_or_else(|| trimmed.to_string());
    let url = format!(
        "{STEAM_STORE_SEARCH_URL}?term={}&l=english&cc=US",
        percent_encode(&term)
    );

    let resp = client.get(&url).send().await.map_err(|e| {
        if let Some(d) = diagnostics {
            d.log_warn("catalog", format!("Pencarian Steam gagal konek: {e}"));
        }
        "Koneksi ke server katalog Steam sedang lambat atau terputus. Periksa internet Anda atau coba lagi."
            .to_string()
    })?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        if let Some(d) = diagnostics {
            d.log_warn("catalog", format!("Steam storesearch HTTP {code}"));
        }
        if !results.is_empty() {
            return Ok(results);
        }
        return Err(format!(
            "Server katalog Steam sedang sibuk (HTTP {code}). Silakan coba lagi sebentar."
        ));
    }

    let parsed = resp
        .json::<SteamSearchApiResponse>()
        .await
        .map_err(|e| {
            if let Some(d) = diagnostics {
                d.log_warn("catalog", format!("Parsing storesearch gagal: {e}"));
            }
            "Gagal membaca hasil pencarian dari Steam. Silakan coba lagi.".to_string()
        })?;

    for item in parsed.items.into_iter().take(12) {
        if item.id == 0 || !seen.insert(item.id) {
            continue;
        }
        let image = item.tiny_image.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| {
            format!(
                "https://cdn.cloudflare.steamstatic.com/steam/apps/{}/capsule_sm_120.jpg",
                item.id
            )
        });
        results.push(CatalogGameItem {
            app_id: item.id,
            name: item.name,
            image,
            is_unlocked: is_vip_or_admin || unlocked_ids.contains(&item.id),
            is_installed: installed_ids.contains(&item.id),
        });
    }

    Ok(results)
}

/// Fetches Steam's public featured Top Sellers & New Releases strips.
pub async fn get_featured_games(
    steam_override: Option<&str>,
    is_vip_or_admin: bool,
    unlocked_ids: &HashSet<u64>,
    diagnostics: Option<&DiagnosticsStore>,
) -> Result<FeaturedCatalogResponse, String> {
    let client = build_catalog_client()?;
    let installed_ids = collect_installed_ids(steam_override);

    let resp = client
        .get(format!("{STEAM_FEATURED_URL}?cc=us&l=english"))
        .send()
        .await
        .map_err(|e| {
            if let Some(d) = diagnostics {
                d.log_warn("catalog", format!("Gagal memuat game unggulan Steam: {e}"));
            }
            "Koneksi ke server katalog sedang lambat atau terputus. Coba muat ulang sebentar lagi."
                .to_string()
        })?;

    if !resp.status().is_success() {
        return Err(format!(
            "Server Steam mengembalikan HTTP {} saat memuat daftar unggulan.",
            resp.status().as_u16()
        ));
    }

    let data = resp
        .json::<SteamFeaturedApiResponse>()
        .await
        .map_err(|_| "Gagal membaca daftar game unggulan dari Steam.".to_string())?;

    let map_list = |cat: Option<SteamFeaturedCategory>| -> Vec<CatalogGameItem> {
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for item in cat.map(|c| c.items).unwrap_or_default() {
            if item.item_type != 0 || item.id == 0 || !seen.insert(item.id) {
                continue;
            }
            let image = item
                .large_capsule_image
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| {
                    format!(
                        "https://cdn.cloudflare.steamstatic.com/steam/apps/{}/header.jpg",
                        item.id
                    )
                });
            out.push(CatalogGameItem {
                app_id: item.id,
                name: item.name,
                image,
                is_unlocked: is_vip_or_admin || unlocked_ids.contains(&item.id),
                is_installed: installed_ids.contains(&item.id),
            });
            if out.len() >= 12 {
                break;
            }
        }
        out
    };

    Ok(FeaturedCatalogResponse {
        top_sellers: map_list(data.top_sellers),
        new_releases: map_list(data.new_releases),
    })
}

/// Checks manifest availability across upstream sources (`http://167.235.229.108/check_apis?appid=...`).
pub async fn check_game_sources(
    app_id: u64,
    diagnostics: Option<&DiagnosticsStore>,
) -> Result<Vec<SourceAvailability>, String> {
    let client = build_catalog_client()?;
    let url = format!("{MANIFEST_BACKEND_URL}/check_apis?appid={app_id}");

    let resp = client
        .get(&url)
        .header("User-Agent", MANIFEST_BACKEND_UA)
        .send()
        .await
        .map_err(|e| {
            if let Some(d) = diagnostics {
                d.log_warn("catalog", format!("check_apis appid={app_id} gagal konek: {e}"));
            }
            "Koneksi ke server sumber manifest sedang lambat atau terputus. Coba lagi sebentar."
                .to_string()
        })?;

    if !resp.status().is_success() {
        return Err(format!(
            "Server sumber manifest mengembalikan HTTP {}.",
            resp.status().as_u16()
        ));
    }

    let raw = resp
        .json::<HashMap<String, String>>()
        .await
        .unwrap_or_default();

    let priority = ["Ryuu", "TwentyTwo Cloud", "Sushi", "Skyflare", "Sadie (Morrenus)"];
    let mut list: Vec<SourceAvailability> = raw
        .into_iter()
        .map(|(name, status)| {
            let requires_key = name.eq_ignore_ascii_case("Sadie (Morrenus)");
            let display_name = if requires_key {
                "Sadie (Hubcap)".to_string()
            } else {
                name.clone()
            };
            let available = status.eq_ignore_ascii_case("available");
            SourceAvailability {
                name,
                display_name,
                status,
                available,
                requires_key,
            }
        })
        .collect();

    list.sort_by_key(|s| {
        let avail_rank = if s.available && !s.requires_key {
            0
        } else if s.available {
            1
        } else {
            2
        };
        let prio_rank = priority
            .iter()
            .position(|p| p.eq_ignore_ascii_case(&s.name))
            .unwrap_or(99);
        (avail_rank, prio_rank)
    });

    Ok(list)
}

async fn fetch_direct_appdetails(client: &Client, app_id: u64) -> Result<Option<(String, String)>, String> {
    let url = format!("{STEAM_APPDETAILS_URL}?appids={app_id}&l=english");
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Ok(None);
    }
    let val = resp
        .json::<serde_json::Value>()
        .await
        .map_err(|e| e.to_string())?;
    let entry = val.get(app_id.to_string());
    let success = entry
        .and_then(|e| e.get("success"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if !success {
        return Ok(None);
    }
    let data = entry.and_then(|e| e.get("data"));
    let Some(name) = data.and_then(|d| d.get("name")).and_then(|v| v.as_str()) else {
        return Ok(None);
    };
    let image = data
        .and_then(|d| d.get("header_image"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            format!("https://cdn.cloudflare.steamstatic.com/steam/apps/{app_id}/header.jpg")
        });
    Ok(Some((name.to_string(), image)))
}

fn collect_installed_ids(steam_override: Option<&str>) -> HashSet<u64> {
    let Some(root) = steam::resolve_steam_path(steam_override) else {
        return HashSet::new();
    };
    steam::enumerate_installed_lua_files(&steam::stplug_in_dir(&root))
        .into_iter()
        .map(|(id, _)| id)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_steam_urls_and_numeric_ids() {
        assert_eq!(extract_steam_app_id("1245620"), Some(1245620));
        assert_eq!(
            extract_steam_app_id("https://store.steampowered.com/app/1091500/Cyberpunk_2077/"),
            Some(1091500)
        );
        assert_eq!(extract_steam_app_id("elden ring"), None);
    }
}
