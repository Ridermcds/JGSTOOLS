//! Tracked placeholder template for local Supabase credentials.
//! Copy this file to `secrets.local.rs` (gitignored) and populate your project values.

pub const SUPABASE_URL: &str = "YOUR_SUPABASE_URL";
pub const SUPABASE_PUBLISHABLE_KEY: &str = "YOUR_SUPABASE_PUBLISHABLE_KEY";

#[cfg(feature = "admin-build")]
pub const SUPABASE_SECRET_KEY: &str = "YOUR_SUPABASE_SECRET_KEY";
