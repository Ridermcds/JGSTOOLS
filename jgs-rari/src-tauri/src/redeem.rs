//! Online redeem flow for both regular per-game Shopee JGS codes and `JGSVVIP-UNLOCKALL-...` codes.
//!
//! Security & flow guarantees:
//! 1. Calls `check_hwid_status` first and rejects immediately if the device is banned.
//! 2. Validates & claims via live Supabase RPC `claim_redeem_key` (100% compatible with `OnlineRedeemService.cs`).
//! 3. Logs activation via `log_customer_game_add` RPC (`action_type: "vip_redeem"` for VVIP codes,
//!    `"redeem"` for regular codes) so server-side `vip_code_metadata` (`duration_days`, `admin_note`)
//!    is applied automatically.
//! 4. Applies Defender-friendly deferred `Start with Windows` registration ONLY after the first
//!    successful redeem (never on cold first launch).

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::config;
use crate::supabase::LogGameAddPayload;
use crate::watcher::{self, AppState};

#[derive(Debug, Clone, Serialize)]
pub struct RedeemCodeOutcome {
    pub success: bool,
    pub status: String,
    pub is_vip_code: bool,
    pub was_already_vip: bool,
    pub vip_expires_at: Option<String>,
    pub vip_remaining_seconds: i64,
    pub is_permanent_vip: bool,
    pub game_app_id: Option<u64>,
    pub game_name: Option<String>,
    pub is_dlc: bool,
    pub message: String,
}

pub fn is_vvip_code_pattern(normalized_code: &str) -> bool {
    normalized_code.starts_with("JGSVVIP-UNLOCKALL-")
        || normalized_code.starts_with("JGSVVIP-")
}

/// Validates and activates a Shopee JGS redeem code (regular game code or `JGSVVIP-UNLOCKALL-...`).
pub async fn redeem_code_flow(app: &AppHandle, raw_code: &str) -> Result<RedeemCodeOutcome, String> {
    let normalized = raw_code.trim().to_uppercase();
    if normalized.is_empty() {
        return Ok(RedeemCodeOutcome {
            success: false,
            status: "empty".to_string(),
            is_vip_code: false,
            was_already_vip: false,
            vip_expires_at: None,
            vip_remaining_seconds: 0,
            is_permanent_vip: false,
            game_app_id: None,
            game_name: None,
            is_dlc: false,
            message: "Masukkan kode redeem dari Shopee JGS terlebih dahulu.".to_string(),
        });
    }

    // 1. Authoritative server ban check before allowing any redeem attempt
    let pre_snapshot = match watcher::poll_status_once(app).await {
        Ok(snap) => snap,
        Err(_) => {
            let state = app.state::<AppState>();
            state.build_client_snapshot()
        }
    };

    if pre_snapshot.status.is_banned {
        let reason = pre_snapshot
            .status
            .ban_reason
            .as_deref()
            .unwrap_or("Perangkat dibatasi oleh admin.");
        return Err(format!("Perangkat Anda sedang terkunci: {reason}"));
    }

    let was_already_vip = pre_snapshot.status.is_vip;
    let state = app.state::<AppState>();

    // 2. Claim the redeem key via live Supabase RPC (`POST /rest/v1/rpc/claim_redeem_key`)
    let claim = state
        .supabase
        .claim_redeem_key(&normalized, &state.hwid, Some(&state.diagnostics))
        .await?;

    if claim.status != "ok" {
        return Ok(RedeemCodeOutcome {
            success: false,
            status: claim.status,
            is_vip_code: is_vvip_code_pattern(&normalized),
            was_already_vip,
            vip_expires_at: pre_snapshot.status.vip_expires_at,
            vip_remaining_seconds: pre_snapshot.live_vip_remaining_seconds,
            is_permanent_vip: pre_snapshot.status.is_permanent_vip,
            game_app_id: claim.app_id.filter(|&id| id > 0).map(|id| id as u64),
            game_name: claim.game_name,
            is_dlc: claim.is_dlc,
            message: claim.message,
        });
    }

    let is_vip_code = is_vvip_code_pattern(&normalized)
        || claim
            .game_name
            .as_deref()
            .map(|n| n.to_ascii_uppercase().contains("VVIP") || n.to_ascii_uppercase().contains("UNLOCKALL"))
            .unwrap_or(false);

    let claimed_app_id = claim.app_id.filter(|&id| id > 0).map(|id| id as u64);
    let claimed_name = claim
        .game_name
        .clone()
        .unwrap_or_else(|| {
            if is_vip_code {
                "JGS VVIP Unlock All".to_string()
            } else if let Some(id) = claimed_app_id {
                format!("Steam App #{id}")
            } else {
                "Game Redeem JGS".to_string()
            }
        });

    // 3. Log activation via `log_customer_game_add` RPC so server-side `vip_code_metadata`
    //    (`duration_days`, `admin_note`) is applied automatically for VVIP codes!
    let log_payload = LogGameAddPayload {
        app_id: claimed_app_id
            .map(|id| id.to_string())
            .unwrap_or_else(|| if is_vip_code { "VIP".to_string() } else { String::new() }),
        game_name: claimed_name.clone(),
        action_type: if is_vip_code {
            "vip_redeem".to_string()
        } else {
            "redeem".to_string()
        },
        redeem_code: Some(normalized.clone()),
        vip_duration_days: None,
    };

    if let Err(e) = state
        .supabase
        .log_customer_game_add(
            &state.hwid,
            &state.device_label,
            &state.app_version,
            &log_payload,
            Some(&state.diagnostics),
        )
        .await
    {
        state
            .diagnostics
            .log_warn("redeem", format!("log_customer_game_add pasca-redeem tertunda: {e}"));
    }

    // 4. Persist local HWID-signed entitlement & apply Defender-friendly deferred startup
    {
        let mut ent = state.entitlements.lock().expect("entitlements lock");
        if is_vip_code {
            ent.vip_unlocked_all = true;
        } else if let Some(id) = claimed_app_id {
            ent.unlock_game(id);
        }
        let _ = ent.save();
    }

    {
        let mut cfg = state.config.lock().expect("config lock");
        cfg.has_ever_redeemed = true;
        if is_vip_code {
            cfg.vip_cached = true;
        }
        // Defender-friendly deferred Windows startup registration (only once after first redeem)
        if !cfg.startup_deferred_applied {
            cfg.startup_deferred_applied = true;
            cfg.start_with_windows = true;
            if let Err(e) = config::apply_windows_startup_registry(true) {
                state
                    .diagnostics
                    .log_warn("startup", format!("Pendaftaran startup opsional dilewati: {e}"));
                cfg.start_with_windows = false;
            }
        }
        let _ = config::save_config(&cfg);
    }

    // 5. Re-poll authoritative `check_hwid_status` to immediately pick up server VVIP expiry & quota
    let post_snapshot = match watcher::poll_status_once(app).await {
        Ok(snap) => snap,
        Err(_) => state.build_client_snapshot(),
    };

    let effective_vip_code = is_vip_code || (!was_already_vip && post_snapshot.status.is_vip);
    let message = if effective_vip_code {
        "Status JGS VVIP berhasil diaktifkan! Tema Liquid Gold, kuota 25 game/hari, dan tab Plugin kini terbuka."
            .to_string()
    } else if let Some(id) = claimed_app_id {
        if claim.is_dlc {
            format!("Kode berhasil diaktifkan untuk DLC \"{claimed_name}\" (AppID {id}).")
        } else {
            format!("Kode berhasil diaktifkan untuk \"{claimed_name}\" (AppID {id}) beserta seluruh DLC-nya!")
        }
    } else {
        "Kode redeem berhasil diaktifkan!".to_string()
    };

    Ok(RedeemCodeOutcome {
        success: true,
        status: "ok".to_string(),
        is_vip_code: effective_vip_code,
        was_already_vip,
        vip_expires_at: post_snapshot.status.vip_expires_at,
        vip_remaining_seconds: post_snapshot.live_vip_remaining_seconds,
        is_permanent_vip: post_snapshot.status.is_permanent_vip,
        game_app_id: claimed_app_id,
        game_name: Some(claimed_name),
        is_dlc: claim.is_dlc,
        message,
    })
}
