//! Live Supabase REST & RPC client (`jomwsljxwyfnhjzrkwut`).
//!
//! Strictly follows the Non-JWT Header Rule:
//! - NEVER sends `Authorization: Bearer` with opaque Supabase API keys (`sb_*`).
//! - ONLY attaches `apikey: <key>` (plus `Content-Type: application/json` for bodies).
//! - Customer builds ONLY have access to `SUPABASE_PUBLISHABLE_KEY`.

use chrono::{DateTime, Utc};
use reqwest::header::{HeaderValue, ACCEPT, CONTENT_TYPE};
use reqwest::{Client, RequestBuilder, StatusCode};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

use crate::diagnostics::DiagnosticsStore;
use crate::secrets;

const REQUEST_TIMEOUT_SECS: u64 = 15;
const CONNECT_TIMEOUT_SECS: u64 = 10;

/// Full status payload returned by `POST /rest/v1/rpc/check_hwid_status`.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct HwidStatus {
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub hwid: String,
    #[serde(default)]
    pub admin_note: Option<String>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub is_banned: bool,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub is_permanent_ban: bool,
    #[serde(default)]
    pub ban_reason: Option<String>,
    #[serde(default)]
    pub banned_until: Option<String>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub remaining_seconds: i64,
    #[serde(default)]
    pub server_now: Option<String>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub is_vip: bool,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub is_permanent_vip: bool,
    #[serde(default)]
    pub vip_code: Option<String>,
    #[serde(default)]
    pub vip_expires_at: Option<String>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub vip_remaining_seconds: i64,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub vip_expired: bool,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub games_added_count: i32,
    #[serde(
        default = "default_vip_daily_limit",
        deserialize_with = "deserialize_null_vip_limit"
    )]
    pub vip_daily_limit: i32,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub vip_daily_used: i32,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub vip_daily_remaining: i32,
    #[serde(default, deserialize_with = "deserialize_flexible_string_vec")]
    pub vip_today_app_ids: Vec<String>,
    #[serde(default)]
    pub next_reset_at: Option<String>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub reset_in_seconds: i64,
}

fn default_vip_daily_limit() -> i32 {
    25
}

fn deserialize_null_default<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    T: Default + Deserialize<'de>,
    D: Deserializer<'de>,
{
    let opt = Option::<T>::deserialize(deserializer)?;
    Ok(opt.unwrap_or_default())
}

fn deserialize_null_vip_limit<'de, D>(deserializer: D) -> Result<i32, D::Error>
where
    D: Deserializer<'de>,
{
    let opt = Option::<i32>::deserialize(deserializer)?;
    Ok(opt.unwrap_or_else(default_vip_daily_limit))
}

fn deserialize_flexible_string_vec<'de, D>(deserializer: D) -> Result<Vec<String>, D::Error>
where
    D: Deserializer<'de>,
{
    let opt = Option::<Vec<Value>>::deserialize(deserializer)?;
    let Some(items) = opt else {
        return Ok(Vec::new());
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        match item {
            Value::String(s) => out.push(s),
            Value::Number(n) => out.push(n.to_string()),
            _ => {}
        }
    }
    Ok(out)
}

/// Request payload for `POST /rest/v1/rpc/log_customer_game_add`.
#[derive(Debug, Clone, Deserialize)]
pub struct LogGameAddPayload {
    pub app_id: String,
    pub game_name: String,
    #[serde(default = "default_action_type")]
    pub action_type: String,
    #[serde(default)]
    pub redeem_code: Option<String>,
    #[serde(default)]
    pub vip_duration_days: Option<i32>,
}

fn default_action_type() -> String {
    "install".to_string()
}

/// Row returned by `GET /rest/v1/global_announcements`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlobalAnnouncement {
    pub id: i64,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub title: String,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub message: String,
    #[serde(default = "default_level", deserialize_with = "deserialize_null_level")]
    pub level: String,
    #[serde(
        default = "default_audience",
        deserialize_with = "deserialize_null_audience"
    )]
    pub target_audience: String,
    #[serde(default)]
    pub action_label: Option<String>,
    #[serde(default)]
    pub action_url: Option<String>,
    #[serde(default = "default_true", deserialize_with = "deserialize_null_true")]
    pub is_active: bool,
    #[serde(default)]
    pub expires_at: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
}

fn default_level() -> String {
    "info".to_string()
}

fn deserialize_null_level<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Option::<String>::deserialize(deserializer)?.unwrap_or_else(default_level))
}

fn default_audience() -> String {
    "all".to_string()
}

fn deserialize_null_audience<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Option::<String>::deserialize(deserializer)?.unwrap_or_else(default_audience))
}

fn default_true() -> bool {
    true
}

fn deserialize_null_true<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Option::<bool>::deserialize(deserializer)?.unwrap_or(true))
}

/// Row schema for `GET /rest/v1/app_versions`.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppVersionRecord {
    #[serde(
        default,
        alias = "latest_version",
        deserialize_with = "deserialize_null_default"
    )]
    pub version: String,
    #[serde(
        default,
        alias = "mandatory",
        alias = "force_update",
        deserialize_with = "deserialize_null_default"
    )]
    pub is_mandatory: bool,
    #[serde(default, alias = "min_version")]
    pub min_required_version: Option<String>,
    #[serde(default, alias = "changelog", alias = "notes")]
    pub release_notes: Option<String>,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub is_active: bool,
    #[serde(default)]
    pub created_at: Option<String>,
}

/// Normalized update check result sent to frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub is_mandatory: bool,
    pub release_notes: Option<String>,
    pub download_url: Option<String>,
}

/// Result of `POST /rest/v1/rpc/claim_redeem_key` matching C# `OnlineRedeemService`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedeemKeyResult {
    pub status: String,
    pub app_id: Option<i32>,
    pub game_name: Option<String>,
    pub is_dlc: bool,
    pub message: String,
}

#[cfg(feature = "admin-build")]
#[derive(Debug, Clone, Serialize)]
pub struct AdminOverview {
    pub admin_configured: bool,
    pub total_devices: usize,
    pub vip_devices: usize,
    pub banned_devices: usize,
    pub active_announcements: usize,
}

#[derive(Clone)]
pub struct SupabaseClient {
    http: Client,
    base_url: String,
    publishable_key: String,
    #[cfg(feature = "admin-build")]
    secret_key: String,
}

impl SupabaseClient {
    pub fn new() -> Result<Self, String> {
        let http = Client::builder()
            .use_rustls_tls()
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
            .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
            .user_agent(concat!("ProjectBUnlocker/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| format!("Gagal menginisialisasi HTTP client: {e}"))?;

        Ok(Self {
            http,
            base_url: secrets::SUPABASE_URL.trim().trim_end_matches('/').to_string(),
            publishable_key: secrets::SUPABASE_PUBLISHABLE_KEY.trim().to_string(),
            #[cfg(feature = "admin-build")]
            secret_key: secrets::SUPABASE_SECRET_KEY.trim().to_string(),
        })
    }

    pub fn is_configured(&self) -> bool {
        secrets::is_configured()
    }

    /// Applies Supabase auth headers following the strict Non-JWT Header Rule:
    /// - Always sets `apikey: <key>`.
    /// - NEVER sets `Authorization: Bearer` for opaque `sb_*` keys.
    fn with_apikey(req: RequestBuilder, api_key: &str) -> RequestBuilder {
        let mut builder = req
            .header("apikey", api_key)
            .header(ACCEPT, HeaderValue::from_static("application/json"));

        // Legacy JWTs start with `eyJ`; opaque Supabase `sb_*` keys MUST NOT
        // send Authorization: Bearer or PostgREST rejects them with HTTP 401 Invalid JWT.
        if api_key.starts_with("eyJ") {
            builder = builder.header("Authorization", format!("Bearer {api_key}"));
        }

        builder
    }

    /// Calls `POST /rest/v1/rpc/check_hwid_status`.
    /// Returns `Ok(HwidStatus)` ONLY when Supabase responds with HTTP 200 OK.
    pub async fn check_hwid_status(
        &self,
        hwid: &str,
        device_label: &str,
        app_version: &str,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<HwidStatus, String> {
        if !self.is_configured() {
            return Err("Konfigurasi server Supabase belum aktif.".to_string());
        }

        let url = format!("{}/rest/v1/rpc/check_hwid_status", self.base_url);
        let body = json!({
            "p_hwid": hwid,
            "p_device_label": device_label,
            "p_app_version": app_version,
        });

        let resp = Self::with_apikey(self.http.post(&url), &self.publishable_key)
            .header(CONTENT_TYPE, HeaderValue::from_static("application/json"))
            .json(&body)
            .send()
            .await
            .map_err(|e| {
                let msg = format!("check_hwid_status gagal terhubung: {e}");
                if let Some(d) = diagnostics {
                    d.log_warn("supabase", &msg);
                }
                msg
            })?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();

        if status != StatusCode::OK {
            let msg = format!("check_hwid_status HTTP {}: {}", status.as_u16(), text);
            if let Some(d) = diagnostics {
                d.log_error("supabase", &msg);
            }
            return Err(format!(
                "Server mengembalikan status HTTP {} saat memeriksa akun.",
                status.as_u16()
            ));
        }

        parse_single_or_first_row::<HwidStatus>(&text).map_err(|e| {
            let msg = format!("Gagal memproses respons check_hwid_status: {e}");
            if let Some(d) = diagnostics {
                d.log_error("supabase", &msg);
            }
            msg
        })
    }

    /// Calls `POST /rest/v1/rpc/log_customer_game_add`.
    pub async fn log_customer_game_add(
        &self,
        hwid: &str,
        device_label: &str,
        app_version: &str,
        payload: &LogGameAddPayload,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<Value, String> {
        if !self.is_configured() {
            return Err("Konfigurasi server Supabase belum aktif.".to_string());
        }

        let url = format!("{}/rest/v1/rpc/log_customer_game_add", self.base_url);
        let body = json!({
            "p_hwid": hwid,
            "p_app_id": payload.app_id,
            "p_game_name": payload.game_name,
            "p_action_type": payload.action_type,
            "p_redeem_code": payload.redeem_code,
            "p_vip_duration_days": payload.vip_duration_days,
            "p_device_label": device_label,
            "p_app_version": app_version,
        });

        let resp = Self::with_apikey(self.http.post(&url), &self.publishable_key)
            .header(CONTENT_TYPE, HeaderValue::from_static("application/json"))
            .json(&body)
            .send()
            .await
            .map_err(|e| {
                let msg = format!("log_customer_game_add gagal terhubung: {e}");
                if let Some(d) = diagnostics {
                    d.log_warn("supabase", &msg);
                }
                msg
            })?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();

        if !status.is_success() {
            let msg = format!("log_customer_game_add HTTP {}: {}", status.as_u16(), text);
            if let Some(d) = diagnostics {
                d.log_error("supabase", &msg);
            }
            return Err(format!(
                "Gagal mencatat aktivitas game ke server (HTTP {}).",
                status.as_u16()
            ));
        }

        if text.trim().is_empty() {
            return Ok(json!({ "ok": true }));
        }

        serde_json::from_str::<Value>(&text).or_else(|_| Ok(json!({ "ok": true, "raw": text })))
    }

    /// Calls `GET /rest/v1/global_announcements?is_active=eq.true&order=created_at.desc&limit=5`.
    pub async fn fetch_active_announcements(
        &self,
        is_vip: bool,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<Vec<GlobalAnnouncement>, String> {
        if !self.is_configured() {
            return Ok(Vec::new());
        }

        let url = format!(
            "{}/rest/v1/global_announcements?is_active=eq.true&order=created_at.desc&limit=5",
            self.base_url
        );

        let resp = Self::with_apikey(self.http.get(&url), &self.publishable_key)
            .send()
            .await
            .map_err(|e| {
                let msg = format!("fetch_active_announcements gagal terhubung: {e}");
                if let Some(d) = diagnostics {
                    d.log_warn("supabase", &msg);
                }
                msg
            })?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();

        if status != StatusCode::OK {
            let msg = format!(
                "fetch_active_announcements HTTP {}: {}",
                status.as_u16(),
                text
            );
            if let Some(d) = diagnostics {
                d.log_warn("supabase", &msg);
            }
            return Err(format!("HTTP {}", status.as_u16()));
        }

        let rows: Vec<GlobalAnnouncement> = serde_json::from_str(&text).map_err(|e| {
            let msg = format!("Gagal parsing global_announcements: {e}");
            if let Some(d) = diagnostics {
                d.log_warn("supabase", &msg);
            }
            msg
        })?;

        let now = Utc::now();
        let filtered = rows
            .into_iter()
            .filter(|a| a.is_active)
            .filter(|a| match a.expires_at.as_deref() {
                Some(ts) if !ts.trim().is_empty() => DateTime::parse_from_rfc3339(ts)
                    .map(|dt| dt.with_timezone(&Utc) > now)
                    .unwrap_or(true),
                _ => true,
            })
            .filter(|a| match a.target_audience.trim().to_ascii_lowercase().as_str() {
                "" | "all" | "semua" => true,
                "vip" | "vvip" => is_vip,
                "regular" | "free" => !is_vip,
                _ => true,
            })
            .collect();

        Ok(filtered)
    }

    /// Calls `GET /rest/v1/app_versions?is_active=eq.true&order=created_at.desc&limit=1`.
    /// Gracefully returns `update_available: false` if `app_versions` is not yet provisioned (HTTP 404).
    pub async fn check_app_version(
        &self,
        current_version: &str,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<UpdateCheckResult, String> {
        let no_update = UpdateCheckResult {
            current_version: current_version.to_string(),
            latest_version: None,
            update_available: false,
            is_mandatory: false,
            release_notes: None,
            download_url: None,
        };

        if !self.is_configured() {
            return Ok(no_update);
        }

        let url = format!(
            "{}/rest/v1/app_versions?is_active=eq.true&order=created_at.desc&limit=1",
            self.base_url
        );

        let resp = Self::with_apikey(self.http.get(&url), &self.publishable_key)
            .send()
            .await
            .map_err(|e| {
                let msg = format!("check_app_version gagal terhubung: {e}");
                if let Some(d) = diagnostics {
                    d.log_warn("supabase", &msg);
                }
                msg
            })?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();

        // Gracefully handle missing table (PGRST205 / HTTP 404) until app_versions is provisioned.
        if status == StatusCode::NOT_FOUND || text.contains("PGRST205") {
            return Ok(no_update);
        }

        if status != StatusCode::OK {
            let msg = format!("check_app_version HTTP {}: {}", status.as_u16(), text);
            if let Some(d) = diagnostics {
                d.log_warn("supabase", &msg);
            }
            return Ok(no_update);
        }

        let rows: Vec<AppVersionRecord> = serde_json::from_str(&text).unwrap_or_default();
        let Some(latest) = rows.into_iter().next() else {
            return Ok(no_update);
        };

        if latest.version.trim().is_empty() {
            return Ok(no_update);
        }

        let newer = is_version_newer(&latest.version, current_version);
        let below_min = latest
            .min_required_version
            .as_deref()
            .map(|min_v| is_version_newer(min_v, current_version))
            .unwrap_or(false);

        let update_available = newer || below_min;
        let is_mandatory = update_available && (latest.is_mandatory || below_min);

        Ok(UpdateCheckResult {
            current_version: current_version.to_string(),
            latest_version: Some(latest.version),
            update_available,
            is_mandatory,
            release_notes: latest.release_notes,
            download_url: latest.download_url,
        })
    }

    /// Calls `POST /rest/v1/rpc/claim_redeem_key` (100% schema-compatible with `OnlineRedeemService.cs`).
    pub async fn claim_redeem_key(
        &self,
        code: &str,
        hwid: &str,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<RedeemKeyResult, String> {
        let normalized = code.trim().to_uppercase();
        if normalized.is_empty() {
            return Ok(RedeemKeyResult {
                status: "empty".to_string(),
                app_id: None,
                game_name: None,
                is_dlc: false,
                message: "Masukkan kode redeem terlebih dahulu (contoh: PB-10-XXXX-XXXX)."
                    .to_string(),
            });
        }

        if !self.is_configured() {
            return Err("Konfigurasi server Supabase belum aktif.".to_string());
        }

        let url = format!("{}/rest/v1/rpc/claim_redeem_key", self.base_url);
        let body = json!({
            "p_code": normalized,
            "p_hwid": hwid,
        });

        let resp = Self::with_apikey(self.http.post(&url), &self.publishable_key)
            .header(CONTENT_TYPE, HeaderValue::from_static("application/json"))
            .json(&body)
            .send()
            .await
            .map_err(|e| {
                let msg = format!("claim_redeem_key gagal terhubung: {e}");
                if let Some(d) = diagnostics {
                    d.log_error("supabase", &msg);
                }
                "Tidak dapat terhubung ke server verifikasi kode.".to_string()
            })?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();

        if !status.is_success() {
            let msg = format!("claim_redeem_key HTTP {}: {}", status.as_u16(), text);
            if let Some(d) = diagnostics {
                d.log_error("supabase", &msg);
            }
            return Err(format!(
                "Gagal memverifikasi kode redeem (HTTP {}).",
                status.as_u16()
            ));
        }

        let val: Value = serde_json::from_str(&text).map_err(|_| "Respons server tidak valid.")?;
        let obj = match &val {
            Value::Array(arr) => arr.first().unwrap_or(&Value::Null),
            _ => &val,
        };

        let rpc_status = obj
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("invalid")
            .trim()
            .to_ascii_lowercase();
        let app_id = obj.get("app_id").and_then(|v| {
            v.as_i64()
                .map(|n| n as i32)
                .or_else(|| v.as_str().and_then(|s| s.parse::<i32>().ok()))
        });
        let game_name = obj
            .get("game_name")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let is_dlc = obj.get("is_dlc").and_then(|v| v.as_bool()).unwrap_or(false);
        let rpc_msg = obj
            .get("message")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let message = match rpc_status.as_str() {
            "ok" => rpc_msg.unwrap_or_else(|| "Kode redeem berhasil diverifikasi!".to_string()),
            "bound_other_pc" => {
                "Kode redeem ini sudah terikat pada PC lain. Hubungi Shopee JGS untuk bantuan."
                    .to_string()
            }
            "revoked" => "Kode redeem ini telah dicabut oleh admin.".to_string(),
            _ => rpc_msg.unwrap_or_else(|| "Kode redeem tidak valid atau tidak ditemukan.".into()),
        };

        Ok(RedeemKeyResult {
            status: rpc_status,
            app_id,
            game_name,
            is_dlc,
            message,
        })
    }

    /// Admin-build-only telemetry overview using `SUPABASE_SECRET_KEY`.
    /// Completely absent from Customer builds at compile time.
    #[cfg(feature = "admin-build")]
    pub async fn admin_fetch_overview(
        &self,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminOverview, String> {
        if !secrets::is_admin_configured() {
            return Ok(AdminOverview {
                admin_configured: false,
                total_devices: 0,
                vip_devices: 0,
                banned_devices: 0,
                active_announcements: 0,
            });
        }

        let url = format!(
            "{}/rest/v1/device_registry?select=is_vip,is_banned",
            self.base_url
        );
        let resp = Self::with_apikey(self.http.get(&url), &self.secret_key)
            .send()
            .await
            .map_err(|e| {
                let msg = format!("admin_fetch_overview gagal terhubung: {e}");
                if let Some(d) = diagnostics {
                    d.log_warn("admin", &msg);
                }
                msg
            })?;

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if status != StatusCode::OK {
            return Err(format!("HTTP {} saat memuat ringkasan admin.", status.as_u16()));
        }

        #[derive(Deserialize)]
        struct DeviceFlagRow {
            #[serde(default)]
            is_vip: bool,
            #[serde(default)]
            is_banned: bool,
        }

        let devices: Vec<DeviceFlagRow> = serde_json::from_str(&text).unwrap_or_default();
        let total_devices = devices.len();
        let vip_devices = devices.iter().filter(|d| d.is_vip).count();
        let banned_devices = devices.iter().filter(|d| d.is_banned).count();

        let announcements = self
            .fetch_active_announcements(true, diagnostics)
            .await
            .unwrap_or_default();

        Ok(AdminOverview {
            admin_configured: true,
            total_devices,
            vip_devices,
            banned_devices,
            active_announcements: announcements.len(),
        })
    }
}

/// Parses either a single JSON object (`RETURNS jsonb`) or a single-element array (`RETURNS TABLE`).
fn parse_single_or_first_row<T: for<'de> Deserialize<'de>>(raw: &str) -> Result<T, String> {
    let value: Value =
        serde_json::from_str(raw).map_err(|e| format!("JSON tidak valid: {e}"))?;

    match value {
        Value::Array(mut arr) => {
            if arr.is_empty() {
                return Err("Respons RPC kosong.".to_string());
            }
            serde_json::from_value(arr.remove(0)).map_err(|e| e.to_string())
        }
        other => serde_json::from_value(other).map_err(|e| e.to_string()),
    }
}

/// Semver comparison (`latest > current`), ignoring optional leading `v` or prerelease suffixes.
pub fn is_version_newer(latest: &str, current: &str) -> bool {
    let parse = |s: &str| -> (u32, u32, u32) {
        let core = s
            .trim()
            .trim_start_matches(['v', 'V'])
            .split(['-', '+'])
            .next()
            .unwrap_or("");
        let mut parts = core.split('.').map(|p| p.parse::<u32>().unwrap_or(0));
        (
            parts.next().unwrap_or(0),
            parts.next().unwrap_or(0),
            parts.next().unwrap_or(0),
        )
    };
    parse(latest) > parse(current)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_works() {
        assert!(is_version_newer("2.1.0", "2.0.0"));
        assert!(is_version_newer("v2.0.1", "2.0.0"));
        assert!(!is_version_newer("2.0.0", "2.0.0"));
        assert!(!is_version_newer("1.9.9", "2.0.0"));
    }

    #[test]
    fn parses_hwid_status_with_nulls_and_array_wrapper() {
        let sample = r#"[{
            "hwid": "abc123",
            "is_banned": false,
            "is_permanent_ban": false,
            "remaining_seconds": 0,
            "is_vip": true,
            "is_permanent_vip": false,
            "vip_remaining_seconds": 86400,
            "vip_daily_limit": 25,
            "vip_daily_used": 3,
            "vip_daily_remaining": 22,
            "vip_today_app_ids": ["730", 570],
            "reset_in_seconds": 3600
        }]"#;
        let parsed: HwidStatus = parse_single_or_first_row(sample).expect("parse ok");
        assert!(parsed.is_vip);
        assert_eq!(parsed.vip_today_app_ids, vec!["730", "570"]);
        assert_eq!(parsed.vip_daily_remaining, 22);
    }
}
