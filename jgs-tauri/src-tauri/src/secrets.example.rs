//! Tracked public Supabase defaults for Customer builds.
//! For Admin builds, create gitignored `secrets.local.rs` with `SUPABASE_SECRET_KEY`.

pub const SUPABASE_URL: &str = "https://jomwsljxwyfnhjzrkwut.supabase.co";
pub const SUPABASE_PUBLISHABLE_KEY: &str = "sb_publishable_2REqLUSGj8gzFWA8k5W-ww_M7Yy6i7I";

#[cfg(feature = "admin-build")]
pub const SUPABASE_SECRET_KEY: &str = "YOUR_SUPABASE_SECRET_KEY";
