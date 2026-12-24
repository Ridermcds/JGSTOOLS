//! Steam game catalog search, featured lists, and manifest source discovery.
//!
//! Mirrors `LuaToolsApiClient.cs` & `AppConfig.cs`:
//! - Public Steam Store Search: `https://store.steampowered.com/api/storesearch/`
//! - Public Steam Featured:     `https://store.steampowered.com/api/featuredcategories`
//! - Manifest Source Probe:     `http://167.235.229.108/check_apis?appid=<id>` (`User-Agent: secretgoonpoon`)

use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use crate::auth::percent_encode;
use crate::diagnostics::DiagnosticsStore;
use crate::steam;

const STEAM_STORE_SEARCH_URL: &str = "https://store.steampowered.com/api/storesearch/";
const STEAM_FEATURED_URL: &str = "https://store.steampowered.com/api/featuredcategories";
const STEAM_APPDETAILS_URL: &str = "https://store.steampowered.com/api/appdetails";
const STEAM_DLCFORAPP_URL: &str = "https://store.steampowered.com/api/dlcforapp/";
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

#[derive(Debug, Clone, Serialize)]
pub struct SteamMovieItem {
    pub id: u64,
    pub name: String,
    pub thumbnail: String,
    pub mp4_480: Option<String>,
    pub mp4_max: Option<String>,
    pub webm_480: Option<String>,
    pub webm_max: Option<String>,
    pub hls_h264: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SteamScreenshotItem {
    pub id: u64,
    pub thumbnail: String,
    pub full: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SteamDlcItem {
    pub app_id: u64,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SteamAppDetails {
    pub app_id: u64,
    pub name: String,
    pub short_description: String,
    pub header_image: String,
    pub background_image: Option<String>,
    pub release_date: Option<String>,
    pub developers: Vec<String>,
    pub publishers: Vec<String>,
    pub genres: Vec<String>,
    pub metacritic_score: Option<u32>,
    pub movies: Vec<SteamMovieItem>,
    pub screenshots: Vec<SteamScreenshotItem>,
    pub dlcs: Vec<SteamDlcItem>,
    pub dlc_count: usize,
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

fn app_details_cache() -> &'static Mutex<HashMap<u64, SteamAppDetails>> {
    static CACHE: OnceLock<Mutex<HashMap<u64, SteamAppDetails>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Ensures Steam media/asset URLs use `https://` so they satisfy Tauri CSP rules.
pub fn normalize_steam_https(url: &str) -> String {
    let trimmed = url.trim();
    if let Some(rest) = trimmed.strip_prefix("http://") {
        format!("https://{rest}")
    } else {
        trimmed.to_string()
    }
}

fn opt_https_str(val: Option<&str>) -> Option<String> {
    val.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(normalize_steam_https)
}

fn sanitize_steam_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ")
        .trim()
        .to_string()
}

fn parse_steam_app_details_json(
    app_id: u64,
    val: &serde_json::Value,
    dlc_name_map: &HashMap<u64, String>,
) -> Option<SteamAppDetails> {
    let entry = val.get(app_id.to_string())?;
    if !entry
        .get("success")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        return None;
    }
    let data = entry.get("data")?;

    let name = data
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();

    let short_description = data
        .get("short_description")
        .and_then(|v| v.as_str())
        .map(sanitize_steam_text)
        .unwrap_or_default();

    let header_image = opt_https_str(data.get("header_image").and_then(|v| v.as_str()))
        .unwrap_or_else(|| {
            format!("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{app_id}/header.jpg")
        });

    let background_image = opt_https_str(data.get("background_raw").and_then(|v| v.as_str()))
        .or_else(|| opt_https_str(data.get("background").and_then(|v| v.as_str())));

    let release_date = data
        .get("release_date")
        .and_then(|rd| rd.get("date"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let str_vec = |key: &str| -> Vec<String> {
        data.get(key)
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| item.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .collect()
            })
            .unwrap_or_default()
    };

    let developers = str_vec("developers");
    let publishers = str_vec("publishers");

    let genres = data
        .get("genres")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|g| g.get("description").and_then(|d| d.as_str()))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .collect()
        })
        .unwrap_or_default();

    let metacritic_score = data
        .get("metacritic")
        .and_then(|m| m.get("score"))
        .and_then(|v| v.as_u64())
        .map(|n| n as u32);

    let movies = data
        .get("movies")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .take(6)
                .filter_map(|m| {
                    let id = m.get("id").and_then(|v| v.as_u64())?;
                    let movie_name = m
                        .get("name")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or("Trailer")
                        .to_string();
                    let thumbnail = opt_https_str(m.get("thumbnail").and_then(|v| v.as_str()))
                        .unwrap_or_else(|| header_image.clone());
                    let mp4 = m.get("mp4");
                    let webm = m.get("webm");
                    Some(SteamMovieItem {
                        id,
                        name: movie_name,
                        thumbnail,
                        mp4_480: opt_https_str(mp4.and_then(|o| o.get("480")).and_then(|v| v.as_str())),
                        mp4_max: opt_https_str(mp4.and_then(|o| o.get("max")).and_then(|v| v.as_str())),
                        webm_480: opt_https_str(webm.and_then(|o| o.get("480")).and_then(|v| v.as_str())),
                        webm_max: opt_https_str(webm.and_then(|o| o.get("max")).and_then(|v| v.as_str())),
                        hls_h264: opt_https_str(m.get("hls_h264").and_then(|v| v.as_str())),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let screenshots = data
        .get("screenshots")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .take(12)
                .filter_map(|s| {
                    let id = s.get("id").and_then(|v| v.as_u64())?;
                    let thumbnail =
                        opt_https_str(s.get("path_thumbnail").and_then(|v| v.as_str()))?;
                    let full = opt_https_str(s.get("path_full").and_then(|v| v.as_str()))
                        .unwrap_or_else(|| thumbnail.clone());
                    Some(SteamScreenshotItem {
                        id,
                        thumbnail,
                        full,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let dlc_ids: Vec<u64> = data
        .get("dlc")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|v| v.as_u64()).collect())
        .unwrap_or_default();
    let dlc_count = dlc_ids.len();
    let dlcs = dlc_ids
        .into_iter()
        .map(|id| SteamDlcItem {
            app_id: id,
            name: dlc_name_map
                .get(&id)
                .cloned()
                .unwrap_or_else(|| format!("DLC #{id}")),
        })
        .collect();

    Some(SteamAppDetails {
        app_id,
        name,
        short_description,
        header_image,
        background_image,
        release_date,
        developers,
        publishers,
        genres,
        metacritic_score,
        movies,
        screenshots,
        dlcs,
        dlc_count,
    })
}

async fn fetch_dlc_names(app_id: u64) -> HashMap<u64, String> {
    let mut map = HashMap::new();
    let Ok(client) = Client::builder()
        .use_rustls_tls()
        .timeout(Duration::from_secs(6))
        .connect_timeout(Duration::from_secs(4))
        .user_agent(concat!("ProjectBUnlocker/", env!("CARGO_PKG_VERSION")))
        .build()
    else {
        return map;
    };

    let url = format!("{STEAM_DLCFORAPP_URL}?appid={app_id}&l=indonesian");
    let Ok(resp) = client.get(&url).send().await else {
        return map;
    };
    if !resp.status().is_success() {
        return map;
    }
    let Ok(val) = resp.json::<serde_json::Value>().await else {
        return map;
    };
    if let Some(arr) = val.get("dlc").and_then(|v| v.as_array()) {
        for item in arr {
            if let (Some(id), Some(name)) = (
                item.get("id").and_then(|v| v.as_u64()),
                item.get("name").and_then(|v| v.as_str()),
            ) {
                let cleaned = name.trim();
                if !cleaned.is_empty() {
                    map.insert(id, cleaned.to_string());
                }
            }
        }
    }
    map
}

/// Fetches Steam Store `appdetails` (Indonesian locale) via Rust backend to avoid WebView CORS blocks.
pub async fn get_steam_app_details(
    app_id: u64,
    diagnostics: Option<&DiagnosticsStore>,
) -> Result<SteamAppDetails, String> {
    if app_id == 0 {
        return Err("AppID game tidak valid.".to_string());
    }

    if let Ok(cache) = app_details_cache().lock() {
        if let Some(cached) = cache.get(&app_id) {
            return Ok(cached.clone());
        }
    }

    let client = build_catalog_client()?;
    let url = format!("{STEAM_APPDETAILS_URL}?appids={app_id}&l=indonesian");
    let resp = client.get(&url).send().await.map_err(|e| {
        if let Some(d) = diagnostics {
            d.log_warn("catalog", format!("appdetails appid={app_id} gagal konek: {e}"));
        }
        "Gagal menghubungi Steam Store untuk memuat detail game. Coba lagi sebentar.".to_string()
    })?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        if let Some(d) = diagnostics {
            d.log_warn("catalog", format!("Steam appdetails HTTP {code} untuk {app_id}"));
        }
        return Err(format!("Steam Store mengembalikan HTTP {code}. Coba lagi nanti."));
    }

    let val = resp
        .json::<serde_json::Value>()
        .await
        .map_err(|_| "Gagal membaca metadata game dari Steam Store.".to_string())?;

    let has_dlcs = val
        .get(app_id.to_string())
        .and_then(|e| e.get("data"))
        .and_then(|d| d.get("dlc"))
        .and_then(|v| v.as_array())
        .map(|a| !a.is_empty())
        .unwrap_or(false);

    let dlc_names = if has_dlcs {
        fetch_dlc_names(app_id).await
    } else {
        HashMap::new()
    };

    let details = parse_steam_app_details_json(app_id, &val, &dlc_names).ok_or_else(|| {
        "Detail game tidak tersedia di Steam Store saat ini.".to_string()
    })?;

    if let Ok(mut cache) = app_details_cache().lock() {
        if cache.len() >= 64 {
            cache.clear();
        }
        cache.insert(app_id, details.clone());
    }

    Ok(details)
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

    #[test]
    fn normalizes_http_steam_urls_to_https() {
        assert_eq!(
            normalize_steam_https("http://cdn.akamai.steamstatic.com/steam/apps/1245620/header.jpg"),
            "https://cdn.akamai.steamstatic.com/steam/apps/1245620/header.jpg"
        );
        assert_eq!(
            normalize_steam_https("https://shared.fastly.steamstatic.com/a.jpg"),
            "https://shared.fastly.steamstatic.com/a.jpg"
        );
    }

    #[test]
    fn parses_mock_steam_appdetails_json() {
        let mock = serde_json::json!({
            "1245620": {
                "success": true,
                "data": {
                    "name": "ELDEN RING",
                    "short_description": "<b>THE NEW</b> FANTASY ACTION RPG &amp; Adventure.",
                    "header_image": "http://cdn.steamstatic.com/header.jpg",
                    "background_raw": "http://cdn.steamstatic.com/bg.jpg",
                    "release_date": { "date": "25 Feb 2022" },
                    "developers": ["FromSoftware, Inc."],
                    "publishers": ["Bandai Namco"],
                    "genres": [{ "description": "Action" }, { "description": "RPG" }],
                    "metacritic": { "score": 96 },
                    "movies": [{
                        "id": 256875567,
                        "name": "Launch Trailer",
                        "thumbnail": "http://cdn.steamstatic.com/thumb.jpg",
                        "mp4": { "480": "http://cdn.steamstatic.com/480.mp4", "max": "http://cdn.steamstatic.com/max.mp4" },
                        "webm": { "480": "http://cdn.steamstatic.com/480.webm" },
                        "hls_h264": "http://cdn.steamstatic.com/master.m3u8"
                    }],
                    "screenshots": [{
                        "id": 1,
                        "path_thumbnail": "http://cdn.steamstatic.com/s_thumb.jpg",
                        "path_full": "http://cdn.steamstatic.com/s_full.jpg"
                    }],
                    "dlc": [2778580, 9999999]
                }
            }
        });
        let mut dlc_names = HashMap::new();
        dlc_names.insert(2778580, "Shadow of the Erdtree".to_string());

        let parsed = parse_steam_app_details_json(1245620, &mock, &dlc_names).expect("should parse");
        assert_eq!(parsed.name, "ELDEN RING");
        assert_eq!(parsed.short_description, "THE NEW FANTASY ACTION RPG & Adventure.");
        assert_eq!(parsed.header_image, "https://cdn.steamstatic.com/header.jpg");
        assert_eq!(parsed.background_image.as_deref(), Some("https://cdn.steamstatic.com/bg.jpg"));
        assert_eq!(parsed.metacritic_score, Some(96));
        assert_eq!(parsed.genres, vec!["Action", "RPG"]);
        assert_eq!(parsed.movies.len(), 1);
        assert_eq!(parsed.movies[0].mp4_max.as_deref(), Some("https://cdn.steamstatic.com/max.mp4"));
        assert_eq!(parsed.movies[0].hls_h264.as_deref(), Some("https://cdn.steamstatic.com/master.m3u8"));
        assert_eq!(parsed.screenshots.len(), 1);
        assert_eq!(parsed.screenshots[0].full, "https://cdn.steamstatic.com/s_full.jpg");
        assert_eq!(parsed.dlc_count, 2);
        assert_eq!(parsed.dlcs[0].name, "Shadow of the Erdtree");
        assert_eq!(parsed.dlcs[1].name, "DLC #9999999");
    }
}
