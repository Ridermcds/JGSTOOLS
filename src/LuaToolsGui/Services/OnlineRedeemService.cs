using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using LuaToolsGui.Models;

namespace LuaToolsGui.Services;

/// <summary>
/// Supabase RPC (<c>rest/v1/rpc/claim_redeem_key</c>) client for online HWID-bound redeem key
/// validation and (in <c>ADMIN_BUILD</c>) publishing, resetting HWID, and revoking keys via
/// <c>rest/v1/redeem_keys</c> using <see cref="AppConfig.SupabaseSecretKey"/>.
/// Automatically reports <see cref="IsConfigured"/> = false when credentials are blank or left
/// at template placeholders (<c>YOUR_*</c>) so local encrypted fallback remains seamless.
/// </summary>
public sealed class OnlineRedeemService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.Never,
    };

    private readonly HardwareIdService _hwid;
    private readonly HttpClient _http;
    private readonly string _supabaseUrl;
    private readonly string _supabasePublishableKey;
#if ADMIN_BUILD
    private readonly string _supabaseSecretKey;
#endif

    public OnlineRedeemService(HardwareIdService hwid)
        : this(
            hwid,
            CreateDefaultClient(),
            AppConfig.SupabaseUrl,
            AppConfig.SupabasePublishableKey
#if ADMIN_BUILD
            , AppConfig.SupabaseSecretKey
#endif
          )
    {
    }

    /// <summary>Injectable constructor for isolated automated testing with custom endpoints/handlers.</summary>
    internal OnlineRedeemService(
        HardwareIdService hwid,
        HttpClient httpClient,
        string? supabaseUrl,
        string? supabasePublishableKey
#if ADMIN_BUILD
        , string? supabaseSecretKey = null
#endif
        )
    {
        _hwid = hwid;
        _http = httpClient;
        _supabaseUrl = (supabaseUrl ?? "").Trim().TrimEnd('/');
        _supabasePublishableKey = (supabasePublishableKey ?? "").Trim();
#if ADMIN_BUILD
        _supabaseSecretKey = (supabaseSecretKey ?? "").Trim();
#endif
    }

    /// <summary>True when a valid Supabase URL and Publishable/Anon Key are configured.</summary>
    public bool IsConfigured =>
        IsValidUrl(_supabaseUrl) && IsValidPublicKey(_supabasePublishableKey);

#if ADMIN_BUILD
    /// <summary>True when a valid Supabase URL and Admin Secret Key are configured.</summary>
    public bool IsAdminConfigured =>
        IsValidUrl(_supabaseUrl)
        && IsValidKey(_supabaseSecretKey)
        && !_supabaseSecretKey.StartsWith("sb_publishable_", StringComparison.OrdinalIgnoreCase);
#endif

    /// <summary>
    /// Validate and atomically claim a redeem code via Supabase RPC
    /// <c>POST {SupabaseUrl}/rest/v1/rpc/claim_redeem_key</c> with <c>{ "p_code": code, "p_hwid": currentHwid }</c>.
    /// </summary>
    public async Task<RedeemOutcome> ValidateAndClaimAsync(
        string normalizedCode,
        CancellationToken ct = default)
    {
        if (!IsConfigured)
            return new RedeemOutcome(RedeemResult.NetworkError, Message: "Online key server is not configured.");

        string currentHwid = _hwid.GetHardwareId();

        try
        {
            string rpcUrl = $"{_supabaseUrl}/rest/v1/rpc/claim_redeem_key";
            var payload = new
            {
                p_code = normalizedCode,
                p_hwid = currentHwid,
            };

            using var req = CreateRequest(HttpMethod.Post, rpcUrl, _supabasePublishableKey, payload);
            using var resp = await _http.SendAsync(req, ct);

            if (!resp.IsSuccessStatusCode)
            {
                return new RedeemOutcome(
                    RedeemResult.NetworkError,
                    Message: $"Unable to verify redeem key with server (HTTP {(int)resp.StatusCode}).");
            }

            string body = await resp.Content.ReadAsStringAsync(ct);
            return ParseRpcClaimResponse(body);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            return new RedeemOutcome(
                RedeemResult.NetworkError,
                Message: $"Could not reach key verification server: {ex.Message}");
        }
    }

#if ADMIN_BUILD
    /// <summary>
    /// Push newly generated redeem keys to Supabase <c>POST {SupabaseUrl}/rest/v1/redeem_keys</c>
    /// authenticated with <see cref="AppConfig.SupabaseSecretKey"/>.
    /// </summary>
    public async Task<(bool Ok, string Message)> PublishKeysAsync(
        IEnumerable<RedeemCodeEntry> entries,
        CancellationToken ct = default)
    {
        if (!IsAdminConfigured)
            return (false, "Supabase secret key not configured (saved locally only).");

        var payload = entries.Select(e => new
        {
            code = e.Code,
            app_id = e.AppId,
            game_name = e.GameName,
            is_dlc = e.IsDlc,
            bound_hwid = (string?)null,
            is_redeemed = false,
        }).ToList();

        if (payload.Count == 0)
            return (true, "No keys to sync.");

        try
        {
            string url = $"{_supabaseUrl}/rest/v1/redeem_keys";
            using var req = CreateRequest(HttpMethod.Post, url, _supabaseSecretKey, payload);
            req.Headers.TryAddWithoutValidation("Prefer", "return=minimal");

            using var resp = await _http.SendAsync(req, ct);
            if (!resp.IsSuccessStatusCode)
            {
                string detail = await resp.Content.ReadAsStringAsync(ct);
                return (false, $"Supabase sync failed (HTTP {(int)resp.StatusCode}): {detail}");
            }

            return (true, $"Synced {payload.Count} key(s) to Supabase.");
        }
        catch (Exception ex)
        {
            return (false, $"Supabase sync error: {ex.Message}");
        }
    }

    /// <summary>
    /// Reset a key's HWID binding on Supabase (<c>PATCH bound_hwid = null, is_redeemed = false</c>)
    /// using <see cref="AppConfig.SupabaseSecretKey"/>.
    /// </summary>
    public async Task<(bool Ok, string Message)> ResetHwidAsync(string code, CancellationToken ct = default)
    {
        if (!IsAdminConfigured || string.IsNullOrWhiteSpace(code))
            return (false, "Supabase secret key not configured.");

        try
        {
            string normalized = code.Trim().ToUpperInvariant();
            string url = $"{_supabaseUrl}/rest/v1/redeem_keys?code=eq.{Uri.EscapeDataString(normalized)}";
            var payload = new
            {
                bound_hwid = (string?)null,
                is_redeemed = false,
            };

            using var req = CreateRequest(HttpMethod.Patch, url, _supabaseSecretKey, payload);
            req.Headers.TryAddWithoutValidation("Prefer", "return=minimal");

            using var resp = await _http.SendAsync(req, ct);
            if (!resp.IsSuccessStatusCode)
            {
                string detail = await resp.Content.ReadAsStringAsync(ct);
                return (false, $"Supabase HWID reset failed (HTTP {(int)resp.StatusCode}): {detail}");
            }

            return (true, "HWID reset on Supabase.");
        }
        catch (Exception ex)
        {
            return (false, $"Supabase HWID reset error: {ex.Message}");
        }
    }

    /// <summary>Delete / revoke a key from Supabase <c>rest/v1/redeem_keys</c> using <see cref="AppConfig.SupabaseSecretKey"/>.</summary>
    public async Task<(bool Ok, string Message)> RevokeKeyAsync(string code, CancellationToken ct = default)
    {
        if (!IsAdminConfigured || string.IsNullOrWhiteSpace(code))
            return (false, "Supabase secret key not configured.");

        try
        {
            string normalized = code.Trim().ToUpperInvariant();
            string url = $"{_supabaseUrl}/rest/v1/redeem_keys?code=eq.{Uri.EscapeDataString(normalized)}";
            using var req = CreateRequest(HttpMethod.Delete, url, _supabaseSecretKey);
            req.Headers.TryAddWithoutValidation("Prefer", "return=minimal");

            using var resp = await _http.SendAsync(req, ct);
            if (!resp.IsSuccessStatusCode)
            {
                string detail = await resp.Content.ReadAsStringAsync(ct);
                return (false, string.IsNullOrWhiteSpace(detail)
                    ? $"Supabase revoke failed (HTTP {(int)resp.StatusCode})."
                    : $"Supabase revoke failed (HTTP {(int)resp.StatusCode}): {detail}");
            }

            return (true, "Revoked on Supabase.");
        }
        catch (Exception ex)
        {
            return (false, $"Supabase revoke error: {ex.Message}");
        }
    }
#endif

    internal static RedeemOutcome ParseRpcClaimResponse(string jsonBody)
    {
        if (string.IsNullOrWhiteSpace(jsonBody))
            return new RedeemOutcome(RedeemResult.Invalid, Message: "Invalid redeem key.");

        try
        {
            using var doc = JsonDocument.Parse(jsonBody);
            JsonElement root = doc.RootElement;

            // Support both RETURNS json/jsonb (object) and RETURNS TABLE(...) (single-element array).
            if (root.ValueKind == JsonValueKind.Array)
            {
                if (root.GetArrayLength() == 0)
                    return new RedeemOutcome(RedeemResult.Invalid, Message: "Invalid redeem key.");
                root = root[0];
            }

            if (root.ValueKind != JsonValueKind.Object)
                return new RedeemOutcome(RedeemResult.Invalid, Message: "Invalid redeem key.");

            string status = ReadString(root, "status")?.Trim().ToLowerInvariant() ?? "";
            int appId = ReadInt(root, "app_id");
            string? gameName = ReadString(root, "game_name");
            bool isDlc = ReadBool(root, "is_dlc") ?? false;
            string? rpcMessage = ReadString(root, "message");

            return status switch
            {
                "ok" when appId > 0 => new RedeemOutcome(
                    RedeemResult.Success,
                    appId,
                    string.IsNullOrWhiteSpace(gameName) ? null : gameName.Trim(),
                    isDlc,
                    Message: null),

                "bound_other_pc" => new RedeemOutcome(
                    RedeemResult.BoundToOtherDevice,
                    appId > 0 ? appId : null,
                    string.IsNullOrWhiteSpace(gameName) ? null : gameName.Trim(),
                    isDlc,
                    Message: "This redeem key is already bound to another PC."),

                "invalid" => new RedeemOutcome(
                    RedeemResult.Invalid,
                    Message: "Invalid redeem key."),

                "revoked" => new RedeemOutcome(
                    RedeemResult.Invalid,
                    appId > 0 ? appId : null,
                    string.IsNullOrWhiteSpace(gameName) ? null : gameName.Trim(),
                    isDlc,
                    Message: "This redeem key has been revoked."),

                _ => new RedeemOutcome(
                    RedeemResult.Invalid,
                    Message: !string.IsNullOrWhiteSpace(rpcMessage) ? rpcMessage : "Invalid redeem key."),
            };
        }
        catch (JsonException)
        {
            return new RedeemOutcome(RedeemResult.Invalid, Message: "Invalid redeem key.");
        }
    }

    /// <summary>
    /// Apply Supabase authentication headers:
    /// - Opaque Supabase keys (<c>sb_*</c>) MUST be sent ONLY in the <c>apikey</c> header
    ///   (sending them in <c>Authorization: Bearer</c> fails with HTTP 401 JWT rejection).
    /// - Legacy JWT keys (<c>eyJ*</c>) include both <c>apikey</c> and <c>Authorization: Bearer</c>.
    /// </summary>
    internal static void ApplySupabaseAuthHeaders(HttpRequestMessage req, string apiKey)
    {
        req.Headers.Remove("apikey");
        req.Headers.TryAddWithoutValidation("apikey", apiKey);

        if (apiKey.StartsWith("sb_", StringComparison.OrdinalIgnoreCase))
        {
            // Explicitly ensure no Authorization header is attached for opaque sb_publishable_ / sb_secret_ keys.
            req.Headers.Authorization = null;
        }
        else if (apiKey.StartsWith("eyJ", StringComparison.Ordinal))
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
        }
    }

    private static HttpRequestMessage CreateRequest(
        HttpMethod method,
        string url,
        string apiKey,
        object? jsonBody = null)
    {
        var req = new HttpRequestMessage(method, url);
        ApplySupabaseAuthHeaders(req, apiKey);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        if (jsonBody is not null)
        {
            string json = JsonSerializer.Serialize(jsonBody, JsonOptions);
            req.Content = new StringContent(json, Encoding.UTF8, "application/json");
        }
        return req;
    }

    private static bool IsValidUrl(string url) =>
        !string.IsNullOrWhiteSpace(url)
        && !url.StartsWith("YOUR_", StringComparison.OrdinalIgnoreCase)
        && Uri.TryCreate(url, UriKind.Absolute, out var uri)
        && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp);

    private static bool IsValidKey(string key) =>
        !string.IsNullOrWhiteSpace(key)
        && !key.StartsWith("YOUR_", StringComparison.OrdinalIgnoreCase);

    /// <summary>Rejects non-publishable opaque <c>sb_*</c> keys in the Customer publishable key slot without
    /// embedding any secret-key prefix literal in the Customer binary.</summary>
    private static bool IsValidPublicKey(string key) =>
        IsValidKey(key)
        && (!key.StartsWith("sb_", StringComparison.OrdinalIgnoreCase)
            || key.StartsWith("sb_publishable_", StringComparison.OrdinalIgnoreCase));

    private static string? ReadString(JsonElement obj, string propertyName)
    {
        foreach (var prop in obj.EnumerateObject())
        {
            if (string.Equals(prop.Name, propertyName, StringComparison.OrdinalIgnoreCase)
                && prop.Value.ValueKind == JsonValueKind.String)
            {
                return prop.Value.GetString();
            }
        }
        return null;
    }

    private static int ReadInt(JsonElement obj, string propertyName)
    {
        foreach (var prop in obj.EnumerateObject())
        {
            if (!string.Equals(prop.Name, propertyName, StringComparison.OrdinalIgnoreCase))
                continue;

            if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt32(out int n))
                return n;
            if (prop.Value.ValueKind == JsonValueKind.String && int.TryParse(prop.Value.GetString(), out int parsed))
                return parsed;
        }
        return 0;
    }

    private static bool? ReadBool(JsonElement obj, string propertyName)
    {
        foreach (var prop in obj.EnumerateObject())
        {
            if (!string.Equals(prop.Name, propertyName, StringComparison.OrdinalIgnoreCase))
                continue;

            if (prop.Value.ValueKind == JsonValueKind.True) return true;
            if (prop.Value.ValueKind == JsonValueKind.False) return false;
        }
        return null;
    }

    private static HttpClient CreateDefaultClient() => AppHttp.Create(TimeSpan.FromSeconds(15));
}
