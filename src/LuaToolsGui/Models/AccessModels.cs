using System.Text.Json.Serialization;

namespace LuaToolsGui.Models;

/// <summary>Outcome of attempting to redeem a per-game or DLC access code.</summary>
public enum RedeemResult
{
    Success,
    Empty,
    Invalid,
    AlreadyRedeemed,
    WrongGame,
}

/// <summary>Detailed result returned by <c>AccessControlService.RedeemCodeForGame</c>.</summary>
public sealed record RedeemOutcome(
    RedeemResult Result,
    int? AppId = null,
    string? GameName = null,
    bool IsDlc = false,
    string? Message = null)
{
    public bool IsSuccess => Result == RedeemResult.Success;
}

/// <summary>One generated per-game or DLC redeem code persisted in %AppData%\ProjectBUnlocker\access_data.json.</summary>
public sealed class RedeemCodeEntry
{
    public string Code { get; set; } = "";
    public int AppId { get; set; }
    public string GameName { get; set; } = "";
    public bool IsDlc { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public bool IsRedeemed { get; set; }
    public DateTimeOffset? RedeemedAt { get; set; }
}

/// <summary>Root JSON schema persisted to %AppData%\ProjectBUnlocker\access_data.json.</summary>
public sealed class AccessControlData
{
    public bool IsAllGamesUnlocked { get; set; }
    public HashSet<int> UnlockedAppIds { get; set; } = [];
    public List<RedeemCodeEntry> Codes { get; set; } = [];

    // Backward-compatible legacy fields from older global-unlock access_data.json files.
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? IsDeviceUnlocked { get; set; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? UnlockedByCode { get; set; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTimeOffset? UnlockedAt { get; set; }
}
