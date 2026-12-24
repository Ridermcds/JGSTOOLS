//! Live Supabase verification test for Project B Unlocker Phase 1.
//! Run with: `cargo test --test live_supabase_verify -- --nocapture`

use project_b_unlocker_lib::diagnostics::DiagnosticsStore;
use project_b_unlocker_lib::hwid;
use project_b_unlocker_lib::supabase::SupabaseClient;

#[tokio::test]
async fn live_supabase_check_hwid_status_and_announcements() {
    let client = SupabaseClient::new().expect("SupabaseClient init failed");
    assert!(
        client.is_configured(),
        "Supabase credentials in secrets.local.rs must be configured"
    );

    let diag = DiagnosticsStore::new();
    let local_hwid = hwid::compute_local_hwid();
    let device_label = hwid::get_device_label();
    assert_eq!(local_hwid.len(), 64, "HWID must be 64 lowercase hex chars");

    // 1. Verify POST /rest/v1/rpc/check_hwid_status returns HTTP 200 & parses cleanly
    let status = client
        .check_hwid_status(&local_hwid, &device_label, "2.0.0", Some(&diag))
        .await
        .expect("check_hwid_status failed against live Supabase");

    println!(
        "[LIVE OK] check_hwid_status HTTP 200 -> hwid={}, is_vip={}, is_banned={}, games_added_count={}, vip_daily_limit={}, server_now={:?}",
        status.hwid,
        status.is_vip,
        status.is_banned,
        status.games_added_count,
        status.vip_daily_limit,
        status.server_now
    );
    assert_eq!(status.hwid, local_hwid);

    // 2. Verify GET /rest/v1/global_announcements returns HTTP 200 & parses cleanly
    let announcements = client
        .fetch_active_announcements(status.is_vip, Some(&diag))
        .await
        .expect("fetch_active_announcements failed against live Supabase");

    println!(
        "[LIVE OK] fetch_active_announcements HTTP 200 -> count={}",
        announcements.len()
    );

    // 3. Verify check_app_version handles live schema gracefully (HTTP 200 or graceful fallback if table not provisioned yet)
    let update = client
        .check_app_version("2.0.0", Some(&diag))
        .await
        .expect("check_app_version failed");

    println!(
        "[LIVE OK] check_app_version -> update_available={}, latest={:?}",
        update.update_available, update.latest_version
    );

    // 4. Verify diagnostic support report never leaks keys
    let report = diag.build_support_report("2.0.0", &local_hwid, "Regular", false);
    assert!(report.contains(&local_hwid));
    assert!(!report.contains("sb_publishable_"));
}
