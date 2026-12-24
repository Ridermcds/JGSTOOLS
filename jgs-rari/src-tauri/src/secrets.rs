//! Compile-time Supabase credential bridge.
//!
//! - When gitignored `secrets.local.rs` exists, `build.rs` sets `cfg(has_local_secrets)`
//!   and compiles the real credentials directly into the binary.
//! - On fresh clones without `secrets.local.rs`, `secrets.example.rs` is compiled so
//!   checks and tests still succeed without leaking credentials.
//! - Customer builds (default) NEVER compile `SUPABASE_SECRET_KEY` — it is strictly
//!   gated behind `#[cfg(feature = "admin-build")]`.

#[cfg(has_local_secrets)]
#[path = "secrets.local.rs"]
mod inner;

#[cfg(not(has_local_secrets))]
#[path = "secrets.example.rs"]
mod inner;

pub use inner::SUPABASE_PUBLISHABLE_KEY;
pub use inner::SUPABASE_URL;

#[cfg(feature = "admin-build")]
pub use inner::SUPABASE_SECRET_KEY;

/// True when compiled with `--features admin-build`.
#[inline]
pub const fn is_admin_build() -> bool {
    cfg!(feature = "admin-build")
}

/// Validates that a Supabase URL is configured (not blank or a placeholder).
pub fn is_configured() -> bool {
    let url = SUPABASE_URL.trim();
    let key = SUPABASE_PUBLISHABLE_KEY.trim();
    !url.is_empty()
        && !url.starts_with("YOUR_")
        && (url.starts_with("https://") || url.starts_with("http://"))
        && !key.is_empty()
        && !key.starts_with("YOUR_")
        && (!key.starts_with("sb_") || key.starts_with("sb_publishable_"))
}

#[cfg(feature = "admin-build")]
pub fn is_admin_configured() -> bool {
    let url = SUPABASE_URL.trim();
    let secret = SUPABASE_SECRET_KEY.trim();
    !url.is_empty()
        && !url.starts_with("YOUR_")
        && !secret.is_empty()
        && !secret.starts_with("YOUR_")
        && !secret.starts_with("sb_publishable_")
}
