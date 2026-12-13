using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using LuaToolsGui.Models;

namespace LuaToolsGui.Services;

/// <summary>
/// Supabase REST (<c>rest/v1/redeem_keys</c>) client for online HWID-bound redeem key validation,
/// atomic first-claim binding, and (in <c>ADMIN_BUILD</c>) publishing/revoking generated keys.
/// Automatically reports <see cref="IsConfigured"/> = false when <see cref="AppConfig.SupabaseUrl"/>
/// or <see cref="AppConfig.SupabaseAnonKey"/> is blank so local fallback remains seamless.
/// </summary>
public sealed class OnlineRedeemService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
    };

    private readonly HardwareIdService _hwid;
    private readonly HttpClient _http;
    private readonly string _supabaseUrl;
    private readonly string _supabaseAnonKey;

    public OnlineRedeemService(HardwareIdService hwid)
        : this(hwid, CreateDefaultClient(), AppConfig.SupabaseUrl, AppConfig.SupabaseAnonKey)
    {
    }

    /// <summary>Injectable constructor for isolated automated testing with custom endpoints/handlers.</summary>
    internal OnlineRedeemService(
        HardwareIdService hwid,
        HttpClient httpClient,
        string? supabaseUrl,
        string? supabaseAnonKey)
    {
        _hwid = hwid;
        _http = httpClient;
        _supabaseUrl = (supabaseUrl ?? "").Trim().TrimEnd('/');
        _supabaseAnonKey = (supabaseAnonKey ?? "").Trim();
    }

    /// <summary>True when both Supabase URL and Anon Key are configured.</summary>
    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(_supabaseUrl) && !string.IsNullOrWhiteSpace(_supabaseAnonKey);

    /// <summary>
    /// Validate a redeem code against Supabase <c>rest/v1/redeem_keys</c>.
    /// Accepts unused keys (atomically binding <c>bound_hwid</c> via conditional PATCH) or keys already
    /// bound to this machine's HWID; rejects invalid, revoked, wrong-game, or other-PC-bound keys.
    /// </summary>
    public async Task<RedeemOutcome> ValidateAndClaimAsync(
        string normalizedCode,
        int? expectedAppId,
        int? expectedParentBaseAppId,
        CancellationToken ct = default)
    {
        if (!IsConfigured)
            return new RedeemOutcome(RedeemResult.NetworkError, Message: "Online key server is not configured.");

        string currentHwid = _hwid.GetHardwareId();

        try
        {
            // 1. Fetch key metadata by code
            string selectUrl =
                $"{_supabaseUrl}/rest/v1/redeem_keys?code=eq.{Uri.EscapeDataString(normalizedCode)}" +
                "&select=code,app_id,game_name,is_dlc,bound_hwid,redeemed_at,is_revoked";

            using var getReq = CreateRequest(HttpMethod.Get, selectUrl);
            using var getResp = await _http.SendAsync(getReq, ct);
            if (!getResp.IsSuccessStatusCode)
            {
                return new RedeemOutcome(
                    RedeemResult.NetworkError,
                    Message: $"Unable to verify code with key server (HTTP {(int)getResp.StatusCode}).");
            }

            string getBody = await getResp.Content.ReadAsStringAsync(ct);
            var rows = JsonSerializer.Deserialize<List<SupabaseRedeemKeyRow>>(getBody, JsonOptions);
            var row = rows?.FirstOrDefault();

            if (row is null)
            {
                return new RedeemOutcome(
                    RedeemResult.Invalid,
                    Message: "Invalid redeem code. Please verify the code and try again.");
            }

            if (row.IsRevoked)
            {
                return new RedeemOutcome(
                    RedeemResult.Invalid,
                    row.AppId > 0 ? row.AppId : null,
                    row.GameName,
                    row.IsDlc,
                    "This redeem code has been revoked.");
            }

            string label = string.IsNullOrWhiteSpace(row.GameName) ? $"AppID {row.AppId}" : row.GameName;

            // 2. Enforce expected target game/DLC (or parent base game for a DLC)
            if (expectedAppId is { } targetId && !RowMatchesTarget(row, targetId, expectedParentBaseAppId))
            {
                string kind = row.IsDlc ? "DLC" : "game";
                return new RedeemOutcome(
                    RedeemResult.WrongGame,
                    row.AppId,
                    label,
                    row.IsDlc,
                    $"Wrong game code: this code belongs to {kind} \"{label}\" (AppID: {row.AppId}).");
            }

            // 3. Check HWID binding state
            if (!string.IsNullOrWhiteSpace(row.BoundHwid))
            {
                if (string.Equals(row.BoundHwid.Trim(), currentHwid, StringComparison.OrdinalIgnoreCase))
                {
                    return BuildSuccessOutcome(row, label, alreadyBoundHere: true);
                }

                return new RedeemOutcome(
                    RedeemResult.BoundToOtherDevice,
                    row.AppId,
                    label,
                    row.IsDlc,
                    "This redeem code is already bound to a different PC.");
            }

            // 4. Atomically bind unused key to this PC's HWID (bound_hwid=is.null guard prevents race conditions)
            string patchUrl =
                $"{_supabaseUrl}/rest/v1/redeem_keys?code=eq.{Uri.EscapeDataString(normalizedCode)}&bound_hwid=is.null";

            var patchPayload = new
            {
                bound_hwid = currentHwid,
                redeemed_at = DateTimeOffset.UtcNow,
            };

            using var patchReq = CreateRequest(HttpMethod.Patch, patchUrl, patchPayload);
            patchReq.Headers.TryAddWithoutValidation("Prefer", "return=representation");

            using var patchResp = await _http.SendAsync(patchReq, ct);
            if (!patchResp.IsSuccessStatusCode)
            {
                return new RedeemOutcome(
                    RedeemResult.NetworkError,
                    Message: $"Failed to bind redeem code on server (HTTP {(int)patchResp.StatusCode}).");
            }

            string patchBody = await patchResp.Content.ReadAsStringAsync(ct);
            var updated = JsonSerializer.Deserialize<List<SupabaseRedeemKeyRow>>(patchBody, JsonOptions);
            var claimed = updated?.FirstOrDefault();

            if (claimed is null || !string.Equals(claimed.BoundHwid?.Trim(), currentHwid, StringComparison.OrdinalIgnoreCase))
            {
                return new RedeemOutcome(
                    RedeemResult.BoundToOtherDevice,
                    row.AppId,
                    label,
                    row.IsDlc,
                    "This redeem code was just claimed by another PC.");
            }

            return BuildSuccessOutcome(claimed, label, alreadyBoundHere: false);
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
    /// <summary>Push newly generated redeem keys to Supabase <c>rest/v1/redeem_keys</c>.</summary>
    public async Task<(bool Ok, string Message)> PublishKeysAsync(
        IEnumerable<RedeemCodeEntry> entries,
        CancellationToken ct = default)
    {
        if (!IsConfigured)
            return (false, "Supabase not configured (saved locally only).");

        var payload = entries.Select(e => new
        {
            code = e.Code,
            app_id = e.AppId,
            game_name = e.GameName,
            is_dlc = e.IsDlc,
            bound_hwid = (string?)null,
            created_at = e.CreatedAt,
            is_revoked = false,
        }).ToList();

        if (payload.Count == 0)
            return (true, "No keys to sync.");

        try
        {
            string url = $"{_supabaseUrl}/rest/v1/redeem_keys";
            using var req = CreateRequest(HttpMethod.Post, url, payload);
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

    /// <summary>Mark a revoked key as revoked on Supabase when online sync is configured.</summary>
    public async Task<(bool Ok, string Message)> RevokeKeyAsync(string code, CancellationToken ct = default)
    {
        if (!IsConfigured || string.IsNullOrWhiteSpace(code))
            return (false, "Supabase not configured.");

        try
        {
            string url = $"{_supabaseUrl}/rest/v1/redeem_keys?code=eq.{Uri.EscapeDataString(code.Trim().ToUpperInvariant())}";
            using var req = CreateRequest(HttpMethod.Patch, url, new { is_revoked = true });
            req.Headers.TryAddWithoutValidation("Prefer", "return=minimal");

            using var resp = await _http.SendAsync(req, ct);
            return resp.IsSuccessStatusCode
                ? (true, "Revoked on Supabase.")
                : (false, $"Supabase revoke failed (HTTP {(int)resp.StatusCode}).");
        }
        catch (Exception ex)
        {
            return (false, $"Supabase revoke error: {ex.Message}");
        }
    }
#endif

    private static bool RowMatchesTarget(SupabaseRedeemKeyRow row, int expectedAppId, int? expectedParentBaseAppId)
    {
        if (row.AppId <= 0) return false;
        if (row.AppId == expectedAppId) return true;
        if (!row.IsDlc && expectedParentBaseAppId is { } parentId && row.AppId == parentId) return true;
        return false;
    }

    private static RedeemOutcome BuildSuccessOutcome(SupabaseRedeemKeyRow row, string label, bool alreadyBoundHere)
    {
        string suffix = alreadyBoundHere ? " (verified for this PC)" : "";
        string msg = row.IsDlc
            ? $"Unlocked DLC \"{label}\" (AppID: {row.AppId}){suffix}."
            : $"Unlocked \"{label}\" (AppID: {row.AppId}) and all its DLCs{suffix}.";

        return new RedeemOutcome(
            RedeemResult.Success,
            row.AppId > 0 ? row.AppId : null,
            label,
            row.IsDlc,
            msg);
    }

    private HttpRequestMessage CreateRequest(HttpMethod method, string url, object? jsonBody = null)
    {
        var req = new HttpRequestMessage(method, url);
        req.Headers.TryAddWithoutValidation("apikey", _supabaseAnonKey);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _supabaseAnonKey);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        if (jsonBody is not null)
        {
            string json = JsonSerializer.Serialize(jsonBody, JsonOptions);
            req.Content = new StringContent(json, Encoding.UTF8, "application/json");
        }
        return req;
    }

    private static HttpClient CreateDefaultClient() => new()
    {
        Timeout = TimeSpan.FromSeconds(15),
    };

    private sealed class SupabaseRedeemKeyRow
    {
        [JsonPropertyName("code")] public string Code { get; set; } = "";
        [JsonPropertyName("app_id")] public int AppId { get; set; }
        [JsonPropertyName("game_name")] public string? GameName { get; set; }
        [JsonPropertyName("is_dlc")] public bool IsDlc { get; set; }
        [JsonPropertyName("bound_hwid")] public string? BoundHwid { get; set; }
        [JsonPropertyName("redeemed_at")] public DateTimeOffset? RedeemedAt { get; set; }
        [JsonPropertyName("is_revoked")] public bool IsRevoked { get; set; }
    }
}
