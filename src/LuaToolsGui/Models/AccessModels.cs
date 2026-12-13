namespace LuaToolsGui.Models;

/// <summary>Outcome of attempting to redeem an Add Game access code.</summary>
public enum RedeemResult
{
    Success,
    Empty,
    Invalid,
    AlreadyRedeemed,
}

/// <summary>One generated redeem code persisted in %AppData%\ProjectBUnlocker\access_data.json.</summary>
public sealed class RedeemCodeEntry
{
    public string Code { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
    public bool IsRedeemed { get; set; }
    public DateTimeOffset? RedeemedAt { get; set; }
}

/// <summary>Root JSON schema persisted to %AppData%\ProjectBUnlocker\access_data.json.</summary>
public sealed class AccessControlData
{
    public bool IsDeviceUnlocked { get; set; }
    public string? UnlockedByCode { get; set; }
    public DateTimeOffset? UnlockedAt { get; set; }
    public List<RedeemCodeEntry> Codes { get; set; } = [];
}
