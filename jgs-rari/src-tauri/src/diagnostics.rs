//! Sanitized in-memory ring buffer (last 20 warnings/errors) and Indonesian diagnostic report builder.
//!
//! Guarantees that NO API keys, tokens, or secrets are ever recorded or leaked into support reports.

use chrono::{FixedOffset, Utc};
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::Mutex;

use crate::secrets;

const MAX_DIAGNOSTIC_ENTRIES: usize = 20;
const MAX_MESSAGE_CHARS: usize = 280;

#[derive(Debug, Clone, Serialize)]
pub struct DiagnosticEntry {
    pub timestamp_wib: String,
    pub level: String,
    pub source: String,
    pub message: String,
}

pub struct DiagnosticsStore {
    entries: Mutex<VecDeque<DiagnosticEntry>>,
}

impl Default for DiagnosticsStore {
    fn default() -> Self {
        Self::new()
    }
}

impl DiagnosticsStore {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(VecDeque::with_capacity(MAX_DIAGNOSTIC_ENTRIES)),
        }
    }

    pub fn log_warn(&self, source: &str, message: impl AsRef<str>) {
        self.push("WARN", source, message.as_ref());
    }

    pub fn log_error(&self, source: &str, message: impl AsRef<str>) {
        self.push("ERROR", source, message.as_ref());
    }

    fn push(&self, level: &str, source: &str, raw_message: &str) {
        let entry = DiagnosticEntry {
            timestamp_wib: current_wib_timestamp(),
            level: level.to_string(),
            source: source.to_string(),
            message: sanitize_message(raw_message),
        };

        if let Ok(mut guard) = self.entries.lock() {
            if guard.len() >= MAX_DIAGNOSTIC_ENTRIES {
                guard.pop_front();
            }
            guard.push_back(entry);
        }
    }

    pub fn snapshot(&self) -> Vec<DiagnosticEntry> {
        self.entries
            .lock()
            .map(|g| g.iter().cloned().collect())
            .unwrap_or_default()
    }

    /// Formats a clean Indonesian diagnostic report safe to paste directly into Shopee JGS chat.
    pub fn build_support_report(
        &self,
        app_version: &str,
        hwid: &str,
        account_status_label: &str,
        is_admin_build: bool,
    ) -> String {
        self.build_support_report_with_steam(
            app_version,
            hwid,
            account_status_label,
            is_admin_build,
            None,
            None,
        )
    }

    /// Formats a full Indonesian diagnostic report including live `Status Steam` & `Folder Steam`.
    pub fn build_support_report_with_steam(
        &self,
        app_version: &str,
        hwid: &str,
        account_status_label: &str,
        is_admin_build: bool,
        steam_status: Option<&str>,
        steam_folder: Option<&str>,
    ) -> String {
        let build_edition = if is_admin_build { "Admin" } else { "Customer" };
        let now_wib = current_wib_timestamp();
        let logs = self.snapshot();

        let mut out = String::with_capacity(1280);
        out.push_str("=== Laporan Diagnostik Project B Unlocker (JGS Tools) ===\n");
        out.push_str(&format!("Versi App    : v{} ({})\n", app_version, build_edition));
        out.push_str(&format!("HWID         : {}\n", hwid));
        out.push_str(&format!("Status Akun  : {}\n", account_status_label));
        if let Some(st) = steam_status {
            out.push_str(&format!("Status Steam : {}\n", st));
        }
        if let Some(folder) = steam_folder {
            out.push_str(&format!("Folder Steam : {}\n", folder));
        }
        out.push_str(&format!("Waktu WIB    : {}\n", now_wib));
        out.push_str(&format!(
            "Platform OS  : {} ({})\n",
            std::env::consts::OS,
            std::env::consts::ARCH
        ));
        out.push_str("\n--- Catatan Error & Peringatan Terakhir (maks. 20) ---\n");

        if logs.is_empty() {
            out.push_str("(Tidak ada error atau peringatan tercatat pada sesi ini.)\n");
        } else {
            for entry in logs {
                out.push_str(&format!(
                    "[{}] [{}] [{}] {}\n",
                    entry.timestamp_wib, entry.level, entry.source, entry.message
                ));
            }
        }
        out.push_str("=========================================================");

        sanitize_secrets_only(&out)
    }
}

/// Formats the current UTC timestamp in Waktu Indonesia Barat (UTC+7).
pub fn current_wib_timestamp() -> String {
    let wib = FixedOffset::east_opt(7 * 3600).expect("valid UTC+7 offset");
    Utc::now()
        .with_timezone(&wib)
        .format("%d/%m/%Y %H:%M:%S WIB")
        .to_string()
}

/// Sanitizes a log line by stripping newlines, redacting any API keys/JWTs/tokens, and truncating length.
pub fn sanitize_message(raw: &str) -> String {
    let single_line = raw
        .replace(['\r', '\n'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");

    let redacted = sanitize_secrets_only(&single_line);

    if redacted.chars().count() > MAX_MESSAGE_CHARS {
        let truncated: String = redacted.chars().take(MAX_MESSAGE_CHARS).collect();
        format!("{truncated}…")
    } else {
        redacted
    }
}

/// Redacts compiled Supabase keys, opaque `sb_*` keys, JWT (`eyJ...`), and `Bearer` / `apikey` values.
/// Note: Intentionally avoids embedding any admin-only key prefix literals in Customer binaries.
fn sanitize_secrets_only(input: &str) -> String {
    let mut text = input.to_string();

    if !secrets::SUPABASE_PUBLISHABLE_KEY.is_empty()
        && !secrets::SUPABASE_PUBLISHABLE_KEY.starts_with("YOUR_")
    {
        text = text.replace(secrets::SUPABASE_PUBLISHABLE_KEY, "[REDACTED_KEY]");
    }

    #[cfg(feature = "admin-build")]
    if !secrets::SUPABASE_SECRET_KEY.is_empty() && !secrets::SUPABASE_SECRET_KEY.starts_with("YOUR_")
    {
        text = text.replace(secrets::SUPABASE_SECRET_KEY, "[REDACTED_KEY]");
    }

    text = redact_prefixed_tokens(&text, "sb_", 10, "[REDACTED_KEY]");
    text = redact_prefixed_tokens(&text, "eyJ", 20, "[REDACTED_TOKEN]");
    text = redact_header_value(&text, "apikey");
    text = redact_header_value(&text, "authorization");
    text
}

fn redact_prefixed_tokens(input: &str, prefix: &str, min_len: usize, replacement: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let mut rest = input;

    while let Some(pos) = rest.find(prefix) {
        result.push_str(&rest[..pos]);
        let token_slice = &rest[pos..];
        let token_len = token_slice
            .bytes()
            .take_while(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
            .count();

        if token_len >= min_len {
            result.push_str(replacement);
            rest = &token_slice[token_len..];
        } else {
            result.push_str(&token_slice[..prefix.len()]);
            rest = &token_slice[prefix.len()..];
        }
    }

    result.push_str(rest);
    result
}

fn redact_header_value(input: &str, header_name_lower: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let needle = format!("{header_name_lower}:");
    if !lower.contains(&needle) {
        return input.to_string();
    }

    let mut out = String::with_capacity(input.len());
    let mut idx = 0;
    while let Some(rel) = lower[idx..].find(&needle) {
        let start = idx + rel;
        let after_colon = start + needle.len();
        out.push_str(&input[idx..after_colon]);
        out.push_str(" [REDACTED]");

        // Skip leading whitespace and the secret token value until separator.
        let mut cursor = after_colon;
        let bytes = input.as_bytes();
        while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        // If "Bearer <tok>", skip both words.
        if lower[cursor..].starts_with("bearer ") {
            cursor += 7;
            while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
                cursor += 1;
            }
        }
        while cursor < bytes.len()
            && !matches!(bytes[cursor], b',' | b';' | b'\n' | b'\r' | b'"' | b'\'' | b'}')
            && !bytes[cursor].is_ascii_whitespace()
        {
            cursor += 1;
        }
        idx = cursor;
    }
    out.push_str(&input[idx..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_opaque_keys_and_jwts() {
        let raw = "HTTP 401 apikey: sb_publishable_ABC1234567890 failed with token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig";
        let clean = sanitize_message(raw);
        assert!(!clean.contains("sb_publishable_"));
        assert!(!clean.contains("eyJhbGci"));
        assert!(clean.contains("[REDACTED"));
    }

    #[test]
    fn keeps_ring_buffer_capped_at_20() {
        let store = DiagnosticsStore::new();
        for i in 0..35 {
            store.log_warn("test", format!("entry #{i}"));
        }
        let snap = store.snapshot();
        assert_eq!(snap.len(), 20);
        assert!(snap[0].message.contains("entry #15"));
        assert!(snap[19].message.contains("entry #34"));
    }
}
