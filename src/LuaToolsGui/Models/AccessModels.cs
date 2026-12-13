namespace LuaToolsGui.Models;

/// <summary>Outcome of attempting to redeem a per-game or DLC access code.</summary>
public enum RedeemResult
{
    Success,
    Empty,
    Invalid,
    AlreadyRedeemed,
    WrongGame,
    BoundToOtherDevice,
    NetworkError,
}

/// <summary>Detailed result returned by <c>AccessControlService.RedeemCodeForGameAsync</c>.</summary>
public sealed record RedeemOutcome(
    RedeemResult Result,
    int? AppId = null,
    string? GameName = null,
    bool IsDlc = false,
    string? Message = null)
{
    public bool IsSuccess => Result == RedeemResult.Success;
}

/// <summary>One per-game or DLC redeem code entry (used for local fallback and Admin Panel tracking).</summary>
public sealed class RedeemCodeEntry
{
    public string Code { get; set; } = "";
    public int AppId { get; set; }
    public string GameName { get; set; } = "";
    public bool IsDlc { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public bool IsRedeemed { get; set; }
    public DateTimeOffset? RedeemedAt { get; set; }
    public string? BoundHwid { get; set; }
}

/// <summary>
/// Root payload serialized and encrypted into <c>%AppData%\ProjectBUnlocker\access_data.dat</c>
/// (DPAPI CurrentUser + HWID-keyed AES-256-GCM).
/// </summary>
public sealed class AccessControlData
{
    /// <summary>Local machine HWID recorded inside the encrypted envelope to reject cross-PC copies.</summary>
    public string BoundHwid { get; set; } = "";

#if ADMIN_BUILD
    /// <summary>Admin-build-only PC-wide unlock override. Excluded completely from customer builds.</summary>
    public bool IsAllGamesUnlocked { get; set; }
#endif

    public HashSet<int> UnlockedAppIds { get; set; } = [];
    public List<RedeemCodeEntry> Codes { get; set; } = [];
}
