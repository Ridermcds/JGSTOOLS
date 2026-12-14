namespace LuaToolsGui;

/// <summary>
/// Template for local Supabase credentials used by Project B Unlocker's online redeem key validation.
/// Copy this file to <c>AppConfig.Secrets.cs</c> (which is gitignored) and fill in your Supabase
/// project URL and keys. On fresh clones where <c>AppConfig.Secrets.cs</c> does not exist, MSBuild
/// compiles this placeholder template so builds and tests succeed with local encrypted fallback.
/// </summary>
public static partial class AppConfig
{
    public const string SupabaseUrl = "YOUR_SUPABASE_URL";
    public const string SupabasePublishableKey = "YOUR_SUPABASE_PUBLISHABLE_KEY";

#if ADMIN_BUILD
    public const string SupabaseSecretKey = "YOUR_SUPABASE_SECRET_KEY";
#endif
}
