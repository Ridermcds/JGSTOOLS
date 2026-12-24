//! Discord OAuth (PKCE on localhost:53789) + Discord Bot 6-char code login,
//! mirroring `src/LuaToolsGui/Services/AuthService.cs` and `AppConfig.cs`.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::{DateTime, Duration as ChronoDuration, Utc};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use crate::config;
use crate::diagnostics::DiagnosticsStore;
use crate::remote;

pub const AUTH_SUPABASE_URL: &str = "https://db.lua.tools";
pub const AUTH_SUPABASE_ANON_KEY: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpYXQiOjE3NzYwMzkzNzYsImV4cCI6MTg5MzQ1NjAwMCwicm9sZSI6ImFub24iLCJpc3MiOiJzdXBhYmFzZSJ9.f_-K38u3odjltP-g_67FVmG32Vg-_-k-lNBvIaVUVBM";
pub const LUA_TOOLS_API_BASE: &str = "https://lua.tools";
pub const OAUTH_CALLBACK_PORT: u16 = 53789;
pub const OAUTH_CALLBACK_URL: &str = "http://localhost:53789/callback";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredDiscordSession {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: DateTime<Utc>,
    pub display_name: Option<String>,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
}

/// Sanitized auth state exposed to frontend (NEVER exposes access/refresh tokens to JS).
#[derive(Debug, Clone, Serialize, Default)]
pub struct DiscordAuthInfo {
    pub is_signed_in: bool,
    pub is_signing_in: bool,
    pub display_name: Option<String>,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SupabaseAuthSession {
    access_token: String,
    refresh_token: String,
    #[serde(default = "default_expires_in")]
    expires_in: i64,
    user: Option<SupabaseAuthUser>,
}

fn default_expires_in() -> i64 {
    3600
}

#[derive(Debug, Deserialize)]
struct SupabaseAuthUser {
    email: Option<String>,
    user_metadata: Option<SupabaseUserMeta>,
}

#[derive(Debug, Deserialize)]
struct SupabaseUserMeta {
    full_name: Option<String>,
    name: Option<String>,
    avatar_url: Option<String>,
    custom_claims: Option<SupabaseCustomClaims>,
}

#[derive(Debug, Deserialize)]
struct SupabaseCustomClaims {
    global_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct BotCodeRedeemResp {
    token: Option<String>,
}

pub struct AuthManager {
    http: Client,
    session: Mutex<Option<StoredDiscordSession>>,
    is_signing_in: Mutex<bool>,
}

impl AuthManager {
    pub fn new() -> Result<Self, String> {
        let http = Client::builder()
            .use_rustls_tls()
            .timeout(Duration::from_secs(15))
            .connect_timeout(Duration::from_secs(10))
            .user_agent(concat!("ProjectBUnlocker/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| format!("Gagal inisialisasi HTTP client Discord Auth: {e}"))?;

        let restored = load_stored_session();
        Ok(Self {
            http,
            session: Mutex::new(restored),
            is_signing_in: Mutex::new(false),
        })
    }

    pub fn info(&self) -> DiscordAuthInfo {
        let signing = *self.is_signing_in.lock().expect("auth lock");
        let guard = self.session.lock().expect("session lock");
        match guard.as_ref() {
            Some(s) => DiscordAuthInfo {
                is_signed_in: !s.refresh_token.is_empty(),
                is_signing_in: signing,
                display_name: s.display_name.clone(),
                email: s.email.clone(),
                avatar_url: s.avatar_url.clone(),
            },
            None => DiscordAuthInfo {
                is_signed_in: false,
                is_signing_in: signing,
                display_name: None,
                email: None,
                avatar_url: None,
            },
        }
    }

    pub fn is_signed_in(&self) -> bool {
        self.session
            .lock()
            .expect("session lock")
            .as_ref()
            .map(|s| !s.refresh_token.is_empty())
            .unwrap_or(false)
    }

    /// Returns a valid Discord/Supabase Bearer access token, refreshing automatically if close to expiry.
    pub async fn get_valid_access_token(
        &self,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<String, String> {
        let current = self.session.lock().expect("session lock").clone();
        let Some(sess) = current else {
            return Err(
                "Silakan login dengan akun Discord terlebih dahulu untuk mengunduh file game atau perbaikan."
                    .to_string(),
            );
        };

        if sess.expires_at > Utc::now() + ChronoDuration::minutes(2) && !sess.access_token.is_empty()
        {
            return Ok(sess.access_token);
        }

        let refreshed = self.refresh_token(&sess.refresh_token, diagnostics).await?;
        let token = refreshed.access_token.clone();
        self.apply_session(refreshed);
        Ok(token)
    }

    /// Full PKCE Discord OAuth flow via default browser and localhost:53789 callback listener.
    pub async fn sign_in_discord(
        &self,
        app: &AppHandle,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<DiscordAuthInfo, String> {
        {
            let mut busy = self.is_signing_in.lock().expect("auth lock");
            if *busy {
                return Err(
                    "Proses login Discord sedang berlangsung di browser Anda. Selesaikan otorisasi di sana."
                        .to_string(),
                );
            }
            *busy = true;
        }
        let _ = app.emit("auth-state-changed", self.info());

        let result = self.run_pkce_flow(diagnostics).await;

        {
            let mut busy = self.is_signing_in.lock().expect("auth lock");
            *busy = false;
        }

        match result {
            Ok(stored) => {
                self.apply_session(stored);
                let info = self.info();
                let _ = app.emit("auth-state-changed", &info);
                Ok(info)
            }
            Err(err) => {
                let _ = app.emit("auth-state-changed", self.info());
                Err(err)
            }
        }
    }

    /// Alternative sign-in using a 6-character Discord `/login` bot code (great fallback if browser OAuth is blocked).
    pub async fn sign_in_with_bot_code(
        &self,
        code: &str,
        app: &AppHandle,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<DiscordAuthInfo, String> {
        let cleaned = code.trim().to_uppercase();
        if cleaned.is_empty() {
            return Err("Masukkan kode 6 karakter dari bot Discord terlebih dahulu.".to_string());
        }

        let redeem_url = format!("{LUA_TOOLS_API_BASE}/api/auth/code/redeem");
        let redeem_resp = self
            .http
            .post(&redeem_url)
            .json(&serde_json::json!({ "code": cleaned }))
            .send()
            .await
            .map_err(|e| {
                if let Some(d) = diagnostics {
                    d.log_warn("auth", format!("Gagal konek ke /api/auth/code/redeem: {e}"));
                }
                "Koneksi ke server login Discord sedang lambat atau terputus. Coba lagi atau gunakan VPN/WARP."
                    .to_string()
            })?;

        if !redeem_resp.status().is_success() {
            return Err(match redeem_resp.status().as_u16() {
                410 => "Kode login bot sudah kedaluwarsa (berlaku 5 menit). Minta kode baru di Discord.".to_string(),
                400 | 404 => "Kode login bot tidak valid. Periksa kembali kode 6 karakter Anda.".to_string(),
                code => format!("Server login menolak kode (HTTP {code}). Coba beberapa saat lagi."),
            });
        }

        let parsed = redeem_resp
            .json::<BotCodeRedeemResp>()
            .await
            .map_err(|_| "Respons server login bot tidak valid.".to_string())?;
        let token_hash = parsed
            .token
            .filter(|t| !t.trim().is_empty())
            .ok_or_else(|| "Token verifikasi dari server kosong.".to_string())?;

        let verify_url = format!("{AUTH_SUPABASE_URL}/auth/v1/verify");
        let verify_resp = self
            .http
            .post(&verify_url)
            .header("apikey", AUTH_SUPABASE_ANON_KEY)
            .json(&serde_json::json!({
                "type": "magiclink",
                "token_hash": token_hash
            }))
            .send()
            .await
            .map_err(|e| {
                if let Some(d) = diagnostics {
                    d.log_warn("auth", format!("Gagal verifikasi magiclink: {e}"));
                }
                "Gagal memverifikasi sesi Discord ke server.".to_string()
            })?;

        if !verify_resp.status().is_success() {
            return Err("Gagal memverifikasi token sesi Discord. Silakan coba lagi.".to_string());
        }

        let supa = verify_resp
            .json::<SupabaseAuthSession>()
            .await
            .map_err(|_| "Gagal membaca data sesi Discord.".to_string())?;

        self.apply_session(to_stored_session(supa));
        let info = self.info();
        let _ = app.emit("auth-state-changed", &info);
        Ok(info)
    }

    pub fn sign_out(&self, app: &AppHandle) -> DiscordAuthInfo {
        {
            let mut guard = self.session.lock().expect("session lock");
            *guard = None;
        }
        let _ = fs::remove_file(config::auth_session_file_path());
        let info = self.info();
        let _ = app.emit("auth-state-changed", &info);
        info
    }

    async fn run_pkce_flow(
        &self,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<StoredDiscordSession, String> {
        let verifier = create_code_verifier()?;
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let authorize_url = build_discord_authorize_url(&challenge)?;

        let listener = TcpListener::bind(("127.0.0.1", OAUTH_CALLBACK_PORT))
            .await
            .map_err(|e| {
                if let Some(d) = diagnostics {
                    d.log_error("auth", format!("Port callback {OAUTH_CALLBACK_PORT} sibuk: {e}"));
                }
                format!(
                    "Port login lokal ({OAUTH_CALLBACK_PORT}) sedang digunakan aplikasi lain. Tutup aplikasi bentrok lalu coba lagi."
                )
            })?;

        remote::open_https_url(&authorize_url, diagnostics)?;

        let auth_code = wait_for_oauth_callback(listener).await?;
        self.exchange_pkce_code(&auth_code, &verifier, diagnostics)
            .await
    }

    async fn exchange_pkce_code(
        &self,
        auth_code: &str,
        verifier: &str,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<StoredDiscordSession, String> {
        let url = format!("{AUTH_SUPABASE_URL}/auth/v1/token?grant_type=pkce");
        let resp = self
            .http
            .post(&url)
            .header("apikey", AUTH_SUPABASE_ANON_KEY)
            .json(&serde_json::json!({
                "auth_code": auth_code,
                "code_verifier": verifier,
            }))
            .send()
            .await
            .map_err(|e| {
                if let Some(d) = diagnostics {
                    d.log_error("auth", format!("PKCE token exchange gagal konek: {e}"));
                }
                "Koneksi ke server autentikasi Discord terputus saat menukar token. Coba lagi."
                    .to_string()
            })?;

        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            if let Some(d) = diagnostics {
                d.log_error("auth", format!("PKCE token exchange HTTP {status}"));
            }
            return Err(format!(
                "Gagal menyelesaikan login Discord (HTTP {status}). Silakan coba lagi."
            ));
        }

        let supa = resp
            .json::<SupabaseAuthSession>()
            .await
            .map_err(|_| "Respons sesi Discord dari server tidak valid.".to_string())?;
        Ok(to_stored_session(supa))
    }

    async fn refresh_token(
        &self,
        refresh_token: &str,
        diagnostics: Option<&DiagnosticsStore>,
    ) -> Result<StoredDiscordSession, String> {
        let url = format!("{AUTH_SUPABASE_URL}/auth/v1/token?grant_type=refresh_token");
        let resp = self
            .http
            .post(&url)
            .header("apikey", AUTH_SUPABASE_ANON_KEY)
            .json(&serde_json::json!({ "refresh_token": refresh_token }))
            .send()
            .await
            .map_err(|e| {
                if let Some(d) = diagnostics {
                    d.log_warn("auth", format!("Refresh sesi Discord gagal konek: {e}"));
                }
                "Koneksi lambat saat menyegarkan sesi Discord. Coba lagi sebentar.".to_string()
            })?;

        if !resp.status().is_success() {
            if let Some(d) = diagnostics {
                d.log_warn(
                    "auth",
                    format!("Sesi Discord kedaluwarsa (HTTP {})", resp.status().as_u16()),
                );
            }
            return Err(
                "Sesi Discord Anda sudah kedaluwarsa. Silakan login ulang dengan Discord."
                    .to_string(),
            );
        }

        let supa = resp
            .json::<SupabaseAuthSession>()
            .await
            .map_err(|_| "Gagal membaca token sesi Discord terbaru.".to_string())?;
        Ok(to_stored_session(supa))
    }

    fn apply_session(&self, stored: StoredDiscordSession) {
        save_stored_session(&stored);
        let mut guard = self.session.lock().expect("session lock");
        *guard = Some(stored);
    }
}

async fn wait_for_oauth_callback(listener: TcpListener) -> Result<String, String> {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(300);

    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            return Err(
                "Waktu login Discord habis (5 menit). Silakan klik Login Discord kembali."
                    .to_string(),
            );
        }

        let accept_res = tokio::time::timeout(remaining, listener.accept()).await;
        let Ok(Ok((mut stream, _))) = accept_res else {
            return Err(
                "Waktu login Discord habis atau koneksi callback terputus. Coba ulangi login."
                    .to_string(),
            );
        };

        let mut buf = [0u8; 4096];
        let n = stream.read(&mut buf).await.unwrap_or(0);
        if n == 0 {
            continue;
        }

        let req_text = String::from_utf8_lossy(&buf[..n]);
        let first_line = req_text.lines().next().unwrap_or("");
        let path_and_query = first_line.split_whitespace().nth(1).unwrap_or("");

        let query = path_and_query.split_once('?').map(|(_, q)| q).unwrap_or("");
        let code = extract_query_param(query, "code");
        let err_desc = extract_query_param(query, "error_description")
            .or_else(|| extract_query_param(query, "error"));

        if code.is_none() && err_desc.is_none() {
            let not_found = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(not_found.as_bytes()).await;
            continue;
        }

        let ok = code.is_some();
        let html = build_oauth_result_html(ok, err_desc.as_deref());
        let http_resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            html.len(),
            html
        );
        let _ = stream.write_all(http_resp.as_bytes()).await;
        let _ = stream.flush().await;

        return match code {
            Some(c) => Ok(c),
            None => Err(err_desc.unwrap_or_else(|| "Login Discord dibatalkan oleh pengguna.".into())),
        };
    }
}

fn to_stored_session(s: SupabaseAuthSession) -> StoredDiscordSession {
    let (display_name, email, avatar_url) = match s.user {
        Some(u) => {
            let meta = u.user_metadata;
            let name = meta
                .as_ref()
                .and_then(|m| m.custom_claims.as_ref().and_then(|c| c.global_name.clone()))
                .or_else(|| meta.as_ref().and_then(|m| m.full_name.clone()))
                .or_else(|| meta.as_ref().and_then(|m| m.name.clone()))
                .or_else(|| u.email.clone());
            let avatar = meta.and_then(|m| m.avatar_url);
            (name, u.email, avatar)
        }
        None => (None, None, None),
    };

    StoredDiscordSession {
        access_token: s.access_token,
        refresh_token: s.refresh_token,
        expires_at: Utc::now() + ChronoDuration::seconds(s.expires_in.max(60)),
        display_name,
        email,
        avatar_url,
    }
}

fn load_stored_session() -> Option<StoredDiscordSession> {
    let raw = fs::read_to_string(config::auth_session_file_path()).ok()?;
    serde_json::from_str::<StoredDiscordSession>(&raw).ok()
}

fn save_stored_session(sess: &StoredDiscordSession) {
    let dir = config::app_data_dir();
    if fs::create_dir_all(&dir).is_ok() {
        if let Ok(bytes) = serde_json::to_vec(sess) {
            let _ = fs::write(config::auth_session_file_path(), bytes);
        }
    }
}

fn create_code_verifier() -> Result<String, String> {
    let mut bytes = [0u8; 48];
    getrandom::getrandom(&mut bytes)
        .map_err(|e| format!("Gagal membuat token PKCE acak: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

pub fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            use std::fmt::Write;
            let _ = write!(&mut out, "%{b:02X}");
        }
    }
    out
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
        } else if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
            out.push(bytes[i]);
            i += 1;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

fn extract_query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key && !v.is_empty() {
                return Some(percent_decode(v));
            }
        }
    }
    None
}

fn build_oauth_result_html(ok: bool, err: Option<&str>) -> String {
    let (accent, title, subtitle) = if ok {
        (
            "#30D158",
            "Discord Berhasil Terhubung!",
            "Anda dapat menutup tab browser ini dan kembali ke Project B Unlocker.",
        )
    } else {
        (
            "#FF453A",
            "Login Discord Gagal",
            err.unwrap_or("Silakan kembali ke aplikasi Project B Unlocker dan coba lagi."),
        )
    };
    let safe_sub = subtitle
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");

    format!(
        r#"<!doctype html>
<html lang="id"><head><meta charset="utf-8"><title>Project B Unlocker — Discord Auth</title>
<style>
  body {{ background: radial-gradient(circle at 20% 20%, #10254a, #080b12 65%); color:#F5F7FA;
         font-family: -apple-system, 'Segoe UI Variable', system-ui, sans-serif;
         display:flex; align-items:center; justify-content:center; height:100vh; margin:0; }}
  .card {{ max-width:440px; text-align:center; padding:2.4rem 2.8rem;
          background: rgba(255,255,255,0.07); backdrop-filter: blur(28px);
          border-radius: 26px; box-shadow: inset 0 1px 0.5px rgba(255,255,255,0.34), 0 24px 60px rgba(0,0,0,0.6); }}
  h1 {{ font-size:1.35rem; margin:0 0 .6rem; color:{accent}; letter-spacing:-0.02em; }}
  p {{ color:rgba(245,247,250,0.78); font-size:.95rem; line-height:1.5; margin:0; }}
  .brand {{ margin-top:1.35rem; font-size:.78rem; color:rgba(245,247,250,0.45); }}
</style></head>
<body><div class="card">
  <h1>{title}</h1>
  <p>{safe_sub}</p>
  <div class="brand">Project B Unlocker • Joshua Gaming Shop (JGS)</div>
</div></body></html>"#
    )
}

/// Builds and validates the Discord OAuth PKCE authorization URL.
pub fn build_discord_authorize_url(challenge: &str) -> Result<String, String> {
    let trimmed = challenge.trim();
    if trimmed.is_empty() {
        return Err("PKCE code challenge kosong.".to_string());
    }
    let redirect_encoded = percent_encode(OAUTH_CALLBACK_URL);
    let url = format!(
        "{AUTH_SUPABASE_URL}/auth/v1/authorize?provider=discord&redirect_to={redirect_encoded}&code_challenge={trimmed}&code_challenge_method=s256"
    );
    remote::validate_https_url(&url)?;
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_valid_discord_oauth_url_with_encoded_query_params() {
        let url = build_discord_authorize_url("abc_123-XYZ~test").expect("valid oauth url");
        assert!(url.starts_with("https://db.lua.tools/auth/v1/authorize?"));
        assert!(url.contains("provider=discord"));
        assert!(url.contains("&redirect_to=http%3A%2F%2Flocalhost%3A53789%2Fcallback"));
        assert!(url.contains("&code_challenge=abc_123-XYZ~test"));
        assert!(url.contains("&code_challenge_method=s256"));
        assert!(remote::validate_https_url(&url).is_ok());
        assert!(build_discord_authorize_url("").is_err());
    }
}
