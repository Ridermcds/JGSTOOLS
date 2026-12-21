//! Read-only live Supabase verification for Admin Panel commands (strictly admin-build).
//! Confirms `admin_list_announcements` and `admin_get_devices_and_logs` return HTTP 200
//! WITHOUT mutating any live production database rows.

#![cfg(feature = "admin-build")]

use project_b_unlocker_lib::admin::AdminSupabaseClient;
use project_b_unlocker_lib::diagnostics::DiagnosticsStore;

#[tokio::test]
async fn live_admin_readonly_endpoints_return_http_200() {
    let client = AdminSupabaseClient::new().expect("AdminSupabaseClient init failed");
    let diag = DiagnosticsStore::new();

    // 1. Read-only GET /rest/v1/global_announcements
    let announcements = client
        .list_announcements(Some(&diag))
        .await
        .expect("admin_list_announcements failed");
    println!(
        "[LIVE ADMIN OK] admin_list_announcements HTTP 200 -> count={}",
        announcements.len()
    );

    // 2. Read-only GET /rest/v1/device_registry + game_add_logs
    let dev_and_logs = client
        .get_devices_and_logs(Some(&diag))
        .await
        .expect("admin_get_devices_and_logs failed");
    println!(
        "[LIVE ADMIN OK] admin_get_devices_and_logs HTTP 200 -> devices={}, logs={}, jakarta_today={}",
        dev_and_logs.devices.len(),
        dev_and_logs.logs.len(),
        dev_and_logs.jakarta_today
    );

    // 3. Read-only GET /rest/v1/redeem_keys + vip_code_metadata
    let codes = client
        .list_codes(Some(&diag))
        .await
        .expect("admin_list_codes failed");
    println!(
        "[LIVE ADMIN OK] admin_list_codes HTTP 200 -> codes={}",
        codes.len()
    );

    // 4. Read-only GET /rest/v1/app_versions (graceful whether table exists or not)
    let versions = client
        .get_active_versions(Some(&diag))
        .await
        .expect("admin_get_active_version failed");
    println!(
        "[LIVE ADMIN OK] admin_get_active_version -> table_ready={}, versions={}",
        versions.table_ready,
        versions.versions.len()
    );
}
