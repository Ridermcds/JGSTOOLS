//! Admin Panel Supabase REST backend — COMPILED STRICTLY UNDER `#[cfg(feature = "admin-build")]`.
//!
//! Security guarantees:
//! - Completely absent from default Customer builds at compile time.
//! - Uses `secrets::SUPABASE_SECRET_KEY` with the strict Non-JWT Header Rule (`apikey` header only,
//!   NEVER `Authorization: Bearer`).
//! - Attaches `Prefer: return=representation` on mutations so row counts are verified and
//!   clear Indonesian error messages are returned on any non-2xx response.

#![cfg(feature = "admin-build")]

use chrono::{Duration as ChronoDuration, FixedOffset, Utc};
use reqwest::header::{HeaderValue, ACCEPT, CONTENT_TYPE};
use reqwest::{Client, RequestBuilder, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::time::Duration;

use crate::auth::percent_encode;
use crate::diagnostics::DiagnosticsStore;
use crate::remote;
use crate::secrets;
use crate::supabase::GlobalAnnouncement;

const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const VVIP_GAME_NAME: &str = "VIP Unlock All (Semua Game + DLC)";
const REQUEST_TIMEOUT_SECS: u64 = 15;

// ── DTOs ─────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminRedeemCodeRow {
    pub code: String,
    #[serde(default)]
    pub app_id: i32,
    #[serde(default)]
    pub game_name: String,
    #[serde(default)]
    pub is_dlc: bool,
    #[serde(default)]
    pub is_redeemed: bool,
    #[serde(default)]
    pub bound_hwid: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub redeemed_at: Option<String>,
    // Enriched from public.vip_code_metadata
    #[serde(default)]
    pub duration_days: Option<i32>,
    #[serde(default)]
    pub admin_note: Option<String>,
    #[serde(default)]
    pub is_vip_code: bool,
}

#[derive(Debug, Clone, Deserialize)]
struct VipCodeMetaRow {
    code: String,
    #[serde(default)]
    duration_days: Option<i32>,
    #[serde(default)]
    admin_note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct BatchGenerateCodesRequest {
    pub is_vip: bool,
    pub count: u32,
    #[serde(default)]
    pub app_id: i32,
    #[serde(default)]
    pub game_name: String,
    #[serde(default)]
    pub is_dlc: bool,
    #[serde(default)]
    pub vip_duration_days: Option<i32>,
    #[serde(default)]
    pub admin_note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BatchGenerateCodesResponse {
    pub codes: Vec<String>,
    pub count: usize,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminMutationOutcome {
    pub ok: bool,
    pub affected_rows: usize,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminDeviceRow {
    pub hwid: String,
    #[serde(default)]
    pub device_label: Option<String>,
    #[serde(default)]
    pub app_version: Option<String>,
    #[serde(default)]
    pub is_vip: bool,
    #[serde(default)]
    pub vip_code: Option<String>,
    #[serde(default)]
    pub vip_expires_at: Option<String>,
    #[serde(default)]
    pub is_banned: bool,
    #[serde(default)]
    pub ban_reason: Option<String>,
    #[serde(default)]
    pub banned_at: Option<String>,
    #[serde(default)]
    pub banned_until: Option<String>,
    #[serde(default)]
    pub games_added_count: i32,
    #[serde(default)]
    pub last_game_appid: Option<String>,
    #[serde(default)]
    pub last_game_name: Option<String>,
    #[serde(default)]
    pub first_seen_at: Option<String>,
    #[serde(default)]
    pub last_seen_at: Option<String>,
    #[serde(default = "default_vip_limit")]
    pub vip_daily_limit: i32,
    #[serde(default)]
    pub vip_quota_reset_at: Option<String>,
    #[serde(default)]
    pub vip_today_count: i32,
    #[serde(default)]
    pub vip_today_date: Option<String>,
    #[serde(default)]
    pub admin_note: Option<String>,
}

fn default_vip_limit() -> i32 {
    25
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminGameAddLogRow {
    pub id: i64,
    pub hwid: String,
    #[serde(default)]
    pub app_id: String,
    #[serde(default)]
    pub game_name: String,
    #[serde(default)]
    pub action_type: String,
    #[serde(default)]
    pub redeem_code: Option<String>,
    #[serde(default)]
    pub app_version: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminDevicesAndLogsResponse {
    pub devices: Vec<AdminDeviceRow>,
    pub logs: Vec<AdminGameAddLogRow>,
    pub jakarta_today: String,
    pub server_utc_now: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateAnnouncementRequest {
    pub title: String,
    pub message: String,
    #[serde(default = "default_info_level")]
    pub level: String,
    #[serde(default = "default_all_audience")]
    pub target_audience: String,
    #[serde(default)]
    pub action_label: Option<String>,
    #[serde(default)]
    pub action_url: Option<String>,
    /// Duration in hours; None = active until manually disabled.
    #[serde(default)]
    pub duration_hours: Option<i64>,
}

fn default_info_level() -> String {
    "info".to_string()
}

fn default_all_audience() -> String {
    "all".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminAppVersionRow {
    #[serde(default)]
    pub id: Option<i64>,
    #[serde(default, alias = "latest_version")]
    pub version: String,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default, alias = "release_notes")]
    pub changelog: Option<String>,
    #[serde(default, alias = "mandatory")]
    pub is_mandatory: bool,
    #[serde(default)]
    pub is_active: bool,
    #[serde(default)]
    pub created_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminAppVersionsResponse {
    pub table_ready: bool,
    pub versions: Vec<AdminAppVersionRow>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PublishVersionRequest {
    pub version: String,
    pub download_url: String,
    #[serde(default)]
    pub changelog: String,
    #[serde(default)]
    pub is_mandatory: bool,
}

// ── Admin REST Client ────────────────────────────────────────────────────────

pub struct AdminSupabaseClient {
    http: Client,
    base_url: String,
    secret_key: String,
}

impl AdminSupabaseClient {
    pub fn new() -> Result<Self, String> {
        if !secrets::is_admin_configured() {
            return Err(
                "Kunci rahasia Admin Supabase belum dikonfigurasi pada build ini.".to_string(),
            );
        }

        let http = Client::builder()
            .use_rustls_tls()
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
            .connect_timeout(Duration::from_secs(10))
            .user_agent(concat!(
                "ProjectBUnlocker-Admin/",
                env!("CARGO_PKG_VERSION")
            ))
            .build()
            .map_err(|e| format!("Gagal menginisialisasi HTTP client Admin: {e}"))?;

        Ok(Self {
            http,
            base_url: secrets::SUPABASE_URL
                .trim()
                .trim_end_matches('/')
                .to_string(),
            secret_key: secrets::SUPABASE_SECRET_KEY.trim().to_string(),
        })
    }

    /// Strict Non-JWT Header Rule: ONLY attaches `apikey` header (NEVER `Authorization: Bearer`).
    fn auth_req(&self, builder: RequestBuilder) -> RequestBuilder {
        builder
            .header("apikey", &self.secret_key)
            .header(ACCEPT, HeaderValue::from_static("application/json"))
    }

    fn mutation_req(&self, builder: RequestBuilder, prefer: &'static str) -> RequestBuilder {
        self.auth_req(builder)
            .header(CONTENT_TYPE, HeaderValue::from_static("application/json"))
            .header("Prefer", HeaderValue::from_static(prefer))
    }

    // ── 1. Redeem Codes & Batch Generator ────────────────────────────────────

    pub async fn list_codes(
        &self,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<Vec<AdminRedeemCodeRow>, String> {
        let codes_url = format!(
            "{}/rest/v1/redeem_keys?order=created_at.desc&limit=500",
            self.base_url
        );
        let meta_url = format!(
            "{}/rest/v1/vip_code_metadata?limit=1000",
            self.base_url
        );

        let (codes_resp, meta_resp) = tokio::join!(
            self.auth_req(self.http.get(&codes_url)).send(),
            self.auth_req(self.http.get(&meta_url)).send()
        );

        let codes_resp = codes_resp.map_err(|e| {
            log_admin_err(diagnostics, "admin_list_codes", &e.to_string());
            "Gagal terhubung ke Supabase saat memuat daftar kode redeem.".to_string()
        })?;
        let codes_status = codes_resp.status();
        let codes_body = codes_resp.text().await.unwrap_or_default();
        ensure_ok(codes_status, &codes_body, "memuat daftar kode redeem")?;

        let mut rows: Vec<AdminRedeemCodeRow> =
            serde_json::from_str(&codes_body).map_err(|e| {
                format!("Gagal membaca data kode redeem dari server: {e}")
            })?;

        let mut meta_map: HashMap<String, VipCodeMetaRow> = HashMap::new();
        if let Ok(mr) = meta_resp {
            if mr.status().is_success() {
                if let Ok(m_text) = mr.text().await {
                    if let Ok(metas) = serde_json::from_str::<Vec<VipCodeMetaRow>>(&m_text) {
                        for m in metas {
                            meta_map.insert(m.code.to_ascii_uppercase(), m);
                        }
                    }
                }
            }
        }

        for row in &mut rows {
            let upper = row.code.to_ascii_uppercase();
            row.is_vip_code = upper.starts_with("JGSVVIP-UNLOCKALL-")
                || upper.starts_with("JGSVVIP-")
                || row.app_id == 0;
            if let Some(meta) = meta_map.get(&upper) {
                row.duration_days = meta.duration_days;
                row.admin_note = meta.admin_note.clone();
            }
        }

        Ok(rows)
    }

    pub async fn batch_generate_codes(
        &self,
        req: &BatchGenerateCodesRequest,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<BatchGenerateCodesResponse, String> {
        let count = req.count.clamp(1, 100) as usize;
        if !req.is_vip && req.app_id <= 0 {
            return Err("Masukkan Steam AppID yang valid (angka > 0) untuk kode game reguler.".into());
        }

        let clean_note = req
            .admin_note
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);

        let game_name = if req.is_vip {
            VVIP_GAME_NAME.to_string()
        } else {
            let trimmed = req.game_name.trim();
            if trimmed.is_empty() {
                format!("AppID {}", req.app_id)
            } else {
                trimmed.to_string()
            }
        };

        let mut generated: Vec<String> = Vec::with_capacity(count);
        let mut seen: HashSet<String> = HashSet::with_capacity(count);
        while generated.len() < count {
            let code = if req.is_vip {
                generate_random_vvip_code()?
            } else {
                generate_random_regular_code(req.app_id)?
            };
            if seen.insert(code.clone()) {
                generated.push(code);
            }
        }

        // Bulk POST to public.redeem_keys
        let redeem_rows: Vec<Value> = generated
            .iter()
            .map(|code| {
                json!({
                    "code": code,
                    "app_id": if req.is_vip { 0 } else { req.app_id },
                    "game_name": game_name,
                    "is_dlc": if req.is_vip { false } else { req.is_dlc },
                    "is_redeemed": false,
                    "bound_hwid": Value::Null,
                })
            })
            .collect();

        let keys_url = format!("{}/rest/v1/redeem_keys", self.base_url);
        let resp = self
            .mutation_req(self.http.post(&keys_url), "return=representation")
            .json(&redeem_rows)
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_batch_generate_codes", &e.to_string());
                "Gagal terhubung ke Supabase saat membuat batch kode redeem.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "membuat kode redeem di Supabase")?;

        // Bulk upsert metadata into public.vip_code_metadata (for VVIP codes OR when admin_note is set)
        if req.is_vip || clean_note.is_some() {
            let meta_rows: Vec<Value> = generated
                .iter()
                .map(|code| {
                    json!({
                        "code": code,
                        "duration_days": if req.is_vip { req.vip_duration_days } else { None },
                        "admin_note": clean_note,
                    })
                })
                .collect();

            let meta_url = format!("{}/rest/v1/vip_code_metadata?on_conflict=code", self.base_url);
            let meta_resp = self
                .mutation_req(
                    self.http.post(&meta_url),
                    "resolution=merge-duplicates,return=representation",
                )
                .json(&meta_rows)
                .send()
                .await
                .map_err(|e| {
                    log_admin_err(diagnostics, "vip_code_metadata", &e.to_string());
                    "Kode tersimpan, tetapi gagal menyimpan metadata durasi/label Shopee."
                        .to_string()
                })?;

            let m_status = meta_resp.status();
            let m_body = meta_resp.text().await.unwrap_or_default();
            ensure_ok(m_status, &m_body, "menyimpan metadata kode VVIP")?;
        }

        let kind_label = if req.is_vip {
            match req.vip_duration_days {
                Some(d) => format!("JGS VVIP ({d} Hari)"),
                None => "JGS VVIP (Permanen)".to_string(),
            }
        } else {
            format!("Game Reguler ({game_name})")
        };

        Ok(BatchGenerateCodesResponse {
            count: generated.len(),
            codes: generated,
            message: format!("Berhasil membuat {} kode {kind_label}.", count),
        })
    }

    pub async fn revoke_code(
        &self,
        raw_code: &str,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminMutationOutcome, String> {
        let code = raw_code.trim().to_uppercase();
        if code.is_empty() {
            return Err("Kode redeem tidak boleh kosong.".to_string());
        }

        let encoded = percent_encode(&code);
        let url = format!("{}/rest/v1/redeem_keys?code=eq.{encoded}", self.base_url);

        let resp = self
            .mutation_req(self.http.delete(&url), "return=representation")
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_revoke_code", &e.to_string());
                "Gagal terhubung ke server saat mencabut kode redeem.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "mencabut kode redeem")?;
        let deleted_count = count_json_rows(&body);

        // If revoking a JGS VVIP code, immediately strip VVIP from any bound PC in device_registry
        let mut downgraded_devices = 0usize;
        if code.starts_with("JGSVVIP-UNLOCKALL-") || code.starts_with("JGSVVIP-") {
            let dev_url = format!(
                "{}/rest/v1/device_registry?vip_code=ilike.{encoded}",
                self.base_url
            );
            let patch = json!({
                "is_vip": false,
                "vip_code": Value::Null,
                "vip_expires_at": Value::Null,
            });

            if let Ok(dev_resp) = self
                .mutation_req(self.http.patch(&dev_url), "return=representation")
                .json(&patch)
                .send()
                .await
            {
                let d_status = dev_resp.status();
                let d_body = dev_resp.text().await.unwrap_or_default();
                if d_status.is_success() {
                    downgraded_devices = count_json_rows(&d_body);
                } else {
                    log_admin_err(
                        diagnostics,
                        "revoke_code_device_downgrade",
                        &format!("HTTP {} {}", d_status.as_u16(), d_body),
                    );
                }
            }
        }

        let message = if downgraded_devices > 0 {
            format!(
                "Kode {code} berhasil di-revoke dan {downgraded_devices} perangkat VVIP terkait langsung dicabut."
            )
        } else if deleted_count > 0 {
            format!("Kode {code} berhasil dicabut dari Supabase.")
        } else {
            format!("Kode {code} tidak ditemukan di tabel redeem_keys (mungkin sudah dicabut).")
        };

        Ok(AdminMutationOutcome {
            ok: true,
            affected_rows: deleted_count,
            message,
        })
    }

    pub async fn reset_code_hwid(
        &self,
        raw_code: &str,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminMutationOutcome, String> {
        let code = raw_code.trim().to_uppercase();
        if code.is_empty() {
            return Err("Kode redeem tidak boleh kosong.".to_string());
        }
        let encoded = percent_encode(&code);
        let url = format!("{}/rest/v1/redeem_keys?code=eq.{encoded}", self.base_url);
        let payload = json!({
            "bound_hwid": Value::Null,
            "is_redeemed": false,
            "redeemed_at": Value::Null,
        });

        let resp = self
            .mutation_req(self.http.patch(&url), "return=representation")
            .json(&payload)
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_reset_code_hwid", &e.to_string());
                "Gagal terhubung ke server saat mereset HWID kode.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "mereset HWID kode")?;
        let count = count_json_rows(&body);
        if count == 0 {
            return Err(format!("Kode {code} tidak ditemukan di database."));
        }

        Ok(AdminMutationOutcome {
            ok: true,
            affected_rows: count,
            message: format!("Ikatan HWID kode {code} berhasil direset dan siap dipakai ulang."),
        })
    }

    // ── 2. Device / HWID Registry, Timed Ban/Unban, VVIP Kick & Quota Reset ──

    pub async fn get_devices_and_logs(
        &self,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminDevicesAndLogsResponse, String> {
        let dev_url = format!(
            "{}/rest/v1/device_registry?order=last_seen_at.desc",
            self.base_url
        );
        let log_url = format!(
            "{}/rest/v1/game_add_logs?order=created_at.desc&limit=200",
            self.base_url
        );

        let (dev_res, log_res) = tokio::join!(
            self.auth_req(self.http.get(&dev_url)).send(),
            self.auth_req(self.http.get(&log_url)).send()
        );

        let dev_resp = dev_res.map_err(|e| {
            log_admin_err(diagnostics, "admin_get_devices", &e.to_string());
            "Gagal terhubung ke server saat memuat daftar perangkat.".to_string()
        })?;
        let dev_status = dev_resp.status();
        let dev_body = dev_resp.text().await.unwrap_or_default();
        ensure_ok(dev_status, &dev_body, "memuat device_registry")?;

        let devices: Vec<AdminDeviceRow> = serde_json::from_str(&dev_body)
            .map_err(|e| format!("Gagal memproses data device_registry: {e}"))?;

        let logs: Vec<AdminGameAddLogRow> = match log_res {
            Ok(lr) if lr.status().is_success() => {
                let text = lr.text().await.unwrap_or_default();
                serde_json::from_str(&text).unwrap_or_default()
            }
            _ => Vec::new(),
        };

        Ok(AdminDevicesAndLogsResponse {
            devices,
            logs,
            jakarta_today: jakarta_today_iso(),
            server_utc_now: Utc::now().to_rfc3339(),
        })
    }

    pub async fn update_device_note(
        &self,
        hwid: &str,
        admin_note: &str,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminMutationOutcome, String> {
        let clean_hwid = hwid.trim();
        if clean_hwid.is_empty() {
            return Err("HWID tidak boleh kosong.".to_string());
        }
        let encoded = percent_encode(clean_hwid);
        let url = format!("{}/rest/v1/device_registry?hwid=eq.{encoded}", self.base_url);
        let note_val = {
            let t = admin_note.trim();
            if t.is_empty() {
                Value::Null
            } else {
                Value::String(t.to_string())
            }
        };

        let resp = self
            .mutation_req(self.http.patch(&url), "return=representation")
            .json(&json!({ "admin_note": note_val }))
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_update_device_note", &e.to_string());
                "Gagal terhubung saat menyimpan catatan Shopee perangkat.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "memperbarui catatan perangkat")?;
        let count = count_json_rows(&body);
        if count == 0 {
            return Err("HWID tidak ditemukan di tabel device_registry.".to_string());
        }

        Ok(AdminMutationOutcome {
            ok: true,
            affected_rows: count,
            message: "Label Shopee / catatan perangkat berhasil diperbarui.".to_string(),
        })
    }

    pub async fn ban_hwid(
        &self,
        hwid: &str,
        duration_hours: Option<i64>,
        reason: &str,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminMutationOutcome, String> {
        let clean_hwid = hwid.trim();
        if clean_hwid.is_empty() {
            return Err("Masukkan HWID perangkat yang ingin dibanned.".to_string());
        }

        let now = Utc::now();
        let banned_until = duration_hours
            .filter(|&h| h > 0)
            .map(|h| (now + ChronoDuration::hours(h)).to_rfc3339());
        let clean_reason = {
            let t = reason.trim();
            if t.is_empty() {
                "Perangkat dibatasi oleh Admin JGS.".to_string()
            } else {
                t.to_string()
            }
        };

        // Upsert on hwid so even a manually pasted HWID not yet registered can be pre-banned cleanly
        let url = format!("{}/rest/v1/device_registry?on_conflict=hwid", self.base_url);
        let payload = json!({
            "hwid": clean_hwid,
            "is_banned": true,
            "ban_reason": clean_reason,
            "banned_at": now.to_rfc3339(),
            "banned_until": banned_until,
        });

        let resp = self
            .mutation_req(
                self.http.post(&url),
                "resolution=merge-duplicates,return=representation",
            )
            .json(&payload)
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_ban_hwid", &e.to_string());
                "Gagal terhubung ke server saat mem-ban HWID.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "mem-ban HWID")?;
        let count = count_json_rows(&body).max(1);

        let dur_label = match duration_hours.filter(|&h| h > 0) {
            Some(h) if h >= 24 && h % 24 == 0 => format!("{} hari", h / 24),
            Some(h) => format!("{h} jam"),
            None => "Permanen".to_string(),
        };

        Ok(AdminMutationOutcome {
            ok: true,
            affected_rows: count,
            message: format!("HWID berhasil dibanned ({dur_label})."),
        })
    }

    pub async fn unban_hwid(
        &self,
        hwid: &str,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminMutationOutcome, String> {
        let clean_hwid = hwid.trim();
        if clean_hwid.is_empty() {
            return Err("Masukkan HWID yang ingin di-unban.".to_string());
        }

        let encoded = percent_encode(clean_hwid);
        let url = format!("{}/rest/v1/device_registry?hwid=eq.{encoded}", self.base_url);
        let payload = json!({
            "is_banned": false,
            "ban_reason": Value::Null,
            "banned_at": Value::Null,
            "banned_until": Value::Null,
        });

        let resp = self
            .mutation_req(self.http.patch(&url), "return=representation")
            .json(&payload)
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_unban_hwid", &e.to_string());
                "Gagal terhubung ke server saat meng-unban HWID.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "membuka ban HWID")?;

        let count = count_json_rows(&body);
        if count == 0 {
            return Err(format!(
                "HWID \"{clean_hwid}\" tidak ditemukan di database device_registry. Periksa kembali penulisan HWID."
            ));
        }

        Ok(AdminMutationOutcome {
            ok: true,
            affected_rows: count,
            message: "Ban HWID berhasil dibuka! Perangkat dapat menggunakan aplikasi kembali."
                .to_string(),
        })
    }

    pub async fn revoke_device_vip(
        &self,
        hwid: &str,
        vip_code: Option<&str>,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminMutationOutcome, String> {
        let clean_hwid = hwid.trim();
        if clean_hwid.is_empty() {
            return Err("HWID tidak boleh kosong.".to_string());
        }

        let encoded = percent_encode(clean_hwid);
        let url = format!("{}/rest/v1/device_registry?hwid=eq.{encoded}", self.base_url);
        let payload = json!({
            "is_vip": false,
            "vip_code": Value::Null,
            "vip_expires_at": Value::Null,
        });

        let resp = self
            .mutation_req(self.http.patch(&url), "return=representation")
            .json(&payload)
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_revoke_device_vip", &e.to_string());
                "Gagal terhubung ke server saat mencabut status VVIP perangkat.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "mencabut VVIP perangkat")?;
        let count = count_json_rows(&body);
        if count == 0 {
            return Err("HWID tidak ditemukan di tabel device_registry.".to_string());
        }

        // Also revoke the bound VVIP code in redeem_keys so it cannot be re-redeemed
        let mut code_revoked = false;
        if let Some(code_str) = vip_code.map(str::trim).filter(|s| !s.is_empty()) {
            let enc_code = percent_encode(&code_str.to_uppercase());
            let code_url = format!("{}/rest/v1/redeem_keys?code=eq.{enc_code}", self.base_url);
            if let Ok(c_resp) = self
                .mutation_req(self.http.delete(&code_url), "return=representation")
                .send()
                .await
            {
                if c_resp.status().is_success() {
                    code_revoked = true;
                }
            }
        }

        let message = if code_revoked {
            "Status VVIP perangkat berhasil dicabut dan kode VVIP terkait sudah di-revoke agar tidak bisa dipakai ulang."
                .to_string()
        } else {
            "Status VVIP perangkat berhasil dicabut. Aplikasi customer akan otomatis turun ke Regular pada sinkronisasi berikutnya."
                .to_string()
        };

        Ok(AdminMutationOutcome {
            ok: true,
            affected_rows: count,
            message,
        })
    }

    pub async fn set_vip_duration(
        &self,
        hwid: &str,
        duration_days: Option<i64>,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminMutationOutcome, String> {
        let clean_hwid = hwid.trim();
        if clean_hwid.is_empty() {
            return Err("HWID tidak boleh kosong.".to_string());
        }

        let expires_at = duration_days
            .filter(|&d| d > 0)
            .map(|d| (Utc::now() + ChronoDuration::days(d)).to_rfc3339());

        let encoded = percent_encode(clean_hwid);
        let url = format!("{}/rest/v1/device_registry?hwid=eq.{encoded}", self.base_url);
        let payload = json!({
            "is_vip": true,
            "vip_expires_at": expires_at,
        });

        let resp = self
            .mutation_req(self.http.patch(&url), "return=representation")
            .json(&payload)
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_set_vip_duration", &e.to_string());
                "Gagal terhubung ke server saat mengatur durasi VVIP.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "mengatur durasi VVIP")?;
        let count = count_json_rows(&body);
        if count == 0 {
            return Err("HWID tidak ditemukan di tabel device_registry.".to_string());
        }

        let desc = match duration_days.filter(|&d| d > 0) {
            Some(d) => format!("aktif selama {d} hari ke depan"),
            None => "aktif Permanen".to_string(),
        };

        Ok(AdminMutationOutcome {
            ok: true,
            affected_rows: count,
            message: format!("Durasi JGS VVIP perangkat berhasil diatur ({desc})."),
        })
    }

    pub async fn reset_vip_quota(
        &self,
        hwid: &str,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminMutationOutcome, String> {
        let clean_hwid = hwid.trim();
        if clean_hwid.is_empty() {
            return Err("HWID tidak boleh kosong.".to_string());
        }

        let encoded = percent_encode(clean_hwid);
        let url = format!("{}/rest/v1/device_registry?hwid=eq.{encoded}", self.base_url);
        let jakarta_today = jakarta_today_iso();
        let payload = json!({
            "vip_quota_reset_at": Utc::now().to_rfc3339(),
            "vip_today_count": 0,
            "vip_today_date": jakarta_today,
        });

        let resp = self
            .mutation_req(self.http.patch(&url), "return=representation")
            .json(&payload)
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_reset_vip_quota", &e.to_string());
                "Gagal terhubung ke server saat mereset kuota VVIP.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "mereset kuota VVIP")?;
        let count = count_json_rows(&body);
        if count == 0 {
            return Err("HWID tidak ditemukan di tabel device_registry.".to_string());
        }

        Ok(AdminMutationOutcome {
            ok: true,
            affected_rows: count,
            message: format!("Kuota harian VVIP berhasil direset ke 0/25 (tanggal WIB: {jakarta_today})."),
        })
    }

    // ── 3. Global Announcements (`public.global_announcements`) ──────────────

    pub async fn list_announcements(
        &self,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<Vec<GlobalAnnouncement>, String> {
        let url = format!(
            "{}/rest/v1/global_announcements?order=created_at.desc&limit=50",
            self.base_url
        );

        let resp = self
            .auth_req(self.http.get(&url))
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_list_announcements", &e.to_string());
                "Gagal terhubung ke server saat memuat pengumuman global.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "memuat daftar pengumuman")?;

        serde_json::from_str::<Vec<GlobalAnnouncement>>(&body)
            .map_err(|e| format!("Gagal memproses data global_announcements: {e}"))
    }

    pub async fn create_announcement(
        &self,
        req: &CreateAnnouncementRequest,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<GlobalAnnouncement, String> {
        let title = req.title.trim();
        let message = req.message.trim();
        if title.is_empty() || message.is_empty() {
            return Err("Judul dan isi pesan pengumuman wajib diisi.".to_string());
        }

        let action_url = req
            .action_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);

        if let Some(ref u) = action_url {
            remote::validate_https_url(u)?;
        }

        let action_label = req
            .action_label
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);

        let expires_at = req
            .duration_hours
            .filter(|&h| h > 0)
            .map(|h| (Utc::now() + ChronoDuration::hours(h)).to_rfc3339());

        let url = format!("{}/rest/v1/global_announcements", self.base_url);
        let payload = json!({
            "title": title,
            "message": message,
            "level": req.level.trim().to_ascii_lowercase(),
            "target_audience": req.target_audience.trim().to_ascii_lowercase(),
            "action_label": action_label,
            "action_url": action_url,
            "is_active": true,
            "expires_at": expires_at,
        });

        let resp = self
            .mutation_req(self.http.post(&url), "return=representation")
            .json(&payload)
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_create_announcement", &e.to_string());
                "Gagal terhubung ke server saat mengirim pengumuman.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "mengirim pengumuman global")?;

        let mut rows: Vec<GlobalAnnouncement> = serde_json::from_str(&body)
            .map_err(|e| format!("Pengumuman terkirim, tetapi respons server tidak valid: {e}"))?;
        rows.drain(..)
            .next()
            .ok_or_else(|| "Server tidak mengembalikan baris pengumuman yang dibuat.".to_string())
    }

    pub async fn toggle_announcement(
        &self,
        id: i64,
        is_active: bool,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminMutationOutcome, String> {
        let url = format!(
            "{}/rest/v1/global_announcements?id=eq.{id}",
            self.base_url
        );
        let resp = self
            .mutation_req(self.http.patch(&url), "return=representation")
            .json(&json!({ "is_active": is_active }))
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_toggle_announcement", &e.to_string());
                "Gagal terhubung saat mengubah status pengumuman.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "mengubah status pengumuman")?;
        let count = count_json_rows(&body);
        if count == 0 {
            return Err("Pengumuman tidak ditemukan.".to_string());
        }

        Ok(AdminMutationOutcome {
            ok: true,
            affected_rows: count,
            message: if is_active {
                "Pengumuman diaktifkan kembali.".to_string()
            } else {
                "Pengumuman berhasil dimatikan.".to_string()
            },
        })
    }

    pub async fn delete_announcement(
        &self,
        id: i64,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminMutationOutcome, String> {
        let url = format!(
            "{}/rest/v1/global_announcements?id=eq.{id}",
            self.base_url
        );
        let resp = self
            .mutation_req(self.http.delete(&url), "return=representation")
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_delete_announcement", &e.to_string());
                "Gagal terhubung saat menghapus pengumuman.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "menghapus pengumuman")?;
        let count = count_json_rows(&body);

        Ok(AdminMutationOutcome {
            ok: true,
            affected_rows: count,
            message: "Pengumuman berhasil dihapus permanen.".to_string(),
        })
    }

    // ── 4. App Auto-Updater (`public.app_versions`) ──────────────────────────

    pub async fn get_active_versions(
        &self,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminAppVersionsResponse, String> {
        let url = format!(
            "{}/rest/v1/app_versions?order=created_at.desc&limit=10",
            self.base_url
        );

        let resp = self
            .auth_req(self.http.get(&url))
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_get_active_version", &e.to_string());
                "Gagal terhubung ke server saat memuat versi aplikasi.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();

        if status == StatusCode::NOT_FOUND || body.contains("PGRST205") {
            return Ok(AdminAppVersionsResponse {
                table_ready: false,
                versions: Vec::new(),
                note: Some(
                    "Tabel public.app_versions belum dibuat di Supabase. Setelah tabel dibuat, fitur publikasi update akan langsung aktif."
                        .to_string(),
                ),
            });
        }

        ensure_ok(status, &body, "memuat daftar app_versions")?;
        let versions: Vec<AdminAppVersionRow> =
            serde_json::from_str(&body).unwrap_or_default();

        Ok(AdminAppVersionsResponse {
            table_ready: true,
            versions,
            note: None,
        })
    }

    pub async fn publish_version(
        &self,
        req: &PublishVersionRequest,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminMutationOutcome, String> {
        let version = req.version.trim();
        let download_url = req.download_url.trim();
        if version.is_empty() {
            return Err("Versi terbaru wajib diisi (contoh: 2.1.0).".to_string());
        }
        remote::validate_https_url(download_url)?;

        // 1. Deactivate all previously active versions
        let patch_url = format!("{}/rest/v1/app_versions?is_active=eq.true", self.base_url);
        let patch_resp = self
            .mutation_req(self.http.patch(&patch_url), "return=representation")
            .json(&json!({ "is_active": false }))
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_publish_version_deactivate", &e.to_string());
                "Gagal terhubung ke server saat menonaktifkan versi lama.".to_string()
            })?;

        let p_status = patch_resp.status();
        let p_body = patch_resp.text().await.unwrap_or_default();
        if p_status == StatusCode::NOT_FOUND || p_body.contains("PGRST205") {
            return Err(
                "Tabel public.app_versions belum dibuat di Supabase. Buat tabel app_versions terlebih dahulu."
                    .to_string(),
            );
        }
        ensure_ok(p_status, &p_body, "menonaktifkan versi aplikasi lama")?;

        // 2. Insert new active version
        let post_url = format!("{}/rest/v1/app_versions", self.base_url);
        let payload = json!({
            "version": version,
            "download_url": download_url,
            "changelog": req.changelog.trim(),
            "is_mandatory": req.is_mandatory,
            "is_active": true,
        });

        let post_resp = self
            .mutation_req(self.http.post(&post_url), "return=representation")
            .json(&payload)
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_publish_version_insert", &e.to_string());
                "Gagal terhubung ke server saat mempublikasikan versi baru.".to_string()
            })?;

        let status = post_resp.status();
        let body = post_resp.text().await.unwrap_or_default();
        ensure_ok(status, &body, "mempublikasikan versi aplikasi baru")?;

        Ok(AdminMutationOutcome {
            ok: true,
            affected_rows: count_json_rows(&body).max(1),
            message: format!(
                "Update v{version} ({}) berhasil dipublikasikan ke semua pengguna!",
                if req.is_mandatory { "Wajib Update" } else { "Opsional" }
            ),
        })
    }

    pub async fn disable_active_version(
        &self,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<AdminMutationOutcome, String> {
        let patch_url = format!("{}/rest/v1/app_versions?is_active=eq.true", self.base_url);
        let resp = self
            .mutation_req(self.http.patch(&patch_url), "return=representation")
            .json(&json!({ "is_active": false }))
            .send()
            .await
            .map_err(|e| {
                log_admin_err(diagnostics, "admin_disable_active_version", &e.to_string());
                "Gagal terhubung saat menonaktifkan notifikasi update.".to_string()
            })?;

        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        if status == StatusCode::NOT_FOUND || body.contains("PGRST205") {
            return Err("Tabel public.app_versions belum tersedia di Supabase.".to_string());
        }
        ensure_ok(status, &body, "menonaktifkan notifikasi update")?;
        let count = count_json_rows(&body);

        Ok(AdminMutationOutcome {
            ok: true,
            affected_rows: count,
            message: if count > 0 {
                "Notifikasi update aktif berhasil dinonaktifkan.".to_string()
            } else {
                "Tidak ada notifikasi update yang sedang aktif.".to_string()
            },
        })
    }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/// Computes today's date in `Asia/Jakarta` (UTC+7) formatted as `YYYY-MM-DD`.
pub fn jakarta_today_iso() -> String {
    let wib = FixedOffset::east_opt(7 * 3600).expect("valid UTC+7 offset");
    Utc::now()
        .with_timezone(&wib)
        .format("%Y-%m-%d")
        .to_string()
}

pub fn generate_random_regular_code(app_id: i32) -> Result<String, String> {
    Ok(format!(
        "PB-{}-{}-{}",
        app_id,
        random_segment(4)?,
        random_segment(4)?
    ))
}

pub fn generate_random_vvip_code() -> Result<String, String> {
    Ok(format!(
        "JGSVVIP-UNLOCKALL-{}-{}",
        random_segment(4)?,
        random_segment(4)?
    ))
}

fn random_segment(len: usize) -> Result<String, String> {
    let mut raw = vec![0u8; len];
    getrandom::getrandom(&mut raw)
        .map_err(|e| format!("Gagal menghasilkan karakter kode acak: {e}"))?;
    let mut s = String::with_capacity(len);
    for b in raw {
        let ch = CODE_ALPHABET[(b as usize) % CODE_ALPHABET.len()] as char;
        s.push(ch);
    }
    Ok(s)
}

fn ensure_ok(status: StatusCode, body: &str, action_id: &str) -> Result<(), String> {
    if status.is_success() {
        return Ok(());
    }
    let detail = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| {
            v.get("message")
                .or_else(|| v.get("details"))
                .or_else(|| v.get("hint"))
                .and_then(|m| m.as_str())
                .map(String::from)
        })
        .unwrap_or_else(|| body.chars().take(180).collect());

    Err(format!(
        "Gagal {action_id} (HTTP {}): {}",
        status.as_u16(),
        if detail.trim().is_empty() {
            "Permintaan ditolak server Supabase."
        } else {
            detail.trim()
        }
    ))
}

fn count_json_rows(body: &str) -> usize {
    match serde_json::from_str::<Value>(body) {
        Ok(Value::Array(arr)) => arr.len(),
        Ok(Value::Object(_)) => 1,
        _ => 0,
    }
}

fn log_admin_err(diagnostics: Option<&DiagnosticsStore>, source: &str, msg: &str) {
    if let Some(d) = diagnostics {
        d.log_error(source, msg);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_valid_regular_and_vvip_code_formats() {
        let reg = generate_random_regular_code(1245620).expect("reg code");
        assert!(reg.starts_with("PB-1245620-"));
        assert_eq!(reg.split('-').count(), 4);

        let vip = generate_random_vvip_code().expect("vip code");
        assert!(vip.starts_with("JGSVVIP-UNLOCKALL-"));
        assert_eq!(vip.split('-').count(), 4);
    }

    #[test]
    fn jakarta_date_is_yyyy_mm_dd() {
        let d = jakarta_today_iso();
        assert_eq!(d.len(), 10);
        assert_eq!(&d[4..5], "-");
        assert_eq!(&d[7..8], "-");
    }
}
