using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using LuaToolsGui.Models;

namespace LuaToolsGui.Services;

/// <summary>
/// Thread-safe singleton managing per-game + auto-DLC unlock access, SHA-256 Admin authentication,
/// cryptographically random <c>PB-{appId}-XXXX-XXXX</c> redeem codes, and atomic JSON persistence
/// in <c>%AppData%\ProjectBUnlocker\access_data.json</c>.
/// </summary>
public sealed class AccessControlService
{
    // Unambiguous uppercase alphanumeric alphabet (excludes 0/O and 1/I).
    internal const string CodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    // SHA-256 hex digest of default admin credentials ("admin"). No plaintext password comparison is used.
    private static readonly byte[] AdminUsernameSha256 = Convert.FromHexString(
        "8c6976e5b5410415bde908bd4dee15dfb167a9c873fc4bb8a81f6f2ab448a918");
    private static readonly byte[] AdminPasswordSha256 = Convert.FromHexString(
        "8c6976e5b5410415bde908bd4dee15dfb167a9c873fc4bb8a81f6f2ab448a918");

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
    };

    private readonly object _gate = new();
    private readonly GameCatalogService _catalog;
    private readonly string _filePath;
    private AccessControlData _data = new();
    private bool _isAdminLoggedIn;

    /// <summary>Raised whenever unlock state, admin session state, parent-DLC links, or codes change.</summary>
    public event Action? StateChanged;

    public AccessControlService(GameCatalogService catalog)
        : this(catalog, DefaultStoragePath)
    {
    }

    /// <summary>Custom storage path constructor for isolated automated testing.</summary>
    internal AccessControlService(GameCatalogService catalog, string storageFilePath)
    {
        _catalog = catalog;
        _filePath = storageFilePath;
        LoadUnsafe();
        _catalog.ParentMappingsUpdated += RaiseStateChanged;
    }

    public static string DefaultStoragePath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "ProjectBUnlocker",
        "access_data.json");

    /// <summary>Absolute path of the persisted JSON file.</summary>
    public string StoragePath => _filePath;

    /// <summary>True when all games &amp; DLCs are persistently unlocked on this PC.</summary>
    public bool IsAllGamesUnlocked
    {
        get { lock (_gate) return _data.IsAllGamesUnlocked; }
    }

    /// <summary>True when an administrator is authenticated for the current app session.</summary>
    public bool IsAdminLoggedIn
    {
        get { lock (_gate) return _isAdminLoggedIn; }
    }

    /// <summary>Count of individual AppIDs unlocked via redeem codes on this PC.</summary>
    public int UnlockedAppCount
    {
        get { lock (_gate) return _data.UnlockedAppIds.Count; }
    }

    /// <summary>Thread-safe snapshot of explicitly unlocked AppIDs.</summary>
    public IReadOnlyCollection<int> GetUnlockedAppIdsSnapshot()
    {
        lock (_gate) return _data.UnlockedAppIds.ToArray();
    }

    /// <summary>
    /// Returns true when <paramref name="appId"/> is unlocked via:
    /// 1) Active Admin session or PC-wide All-Games unlock, OR
    /// 2) Direct presence in <c>UnlockedAppIds</c>, OR
    /// 3) <paramref name="appId"/> is a DLC whose mapped <c>ParentBaseAppId</c> (live Steam link or
    ///    catalog longest-prefix inference) is in <c>UnlockedAppIds</c>.
    /// </summary>
    public bool IsGameUnlocked(int appId)
    {
        if (appId <= 0) return false;

        int? parentBaseAppId = _catalog.GetParentBaseAppId(appId);

        lock (_gate)
        {
            if (_isAdminLoggedIn || _data.IsAllGamesUnlocked)
                return true;

            if (_data.UnlockedAppIds.Contains(appId))
                return true;

            if (parentBaseAppId is { } parentId && _data.UnlockedAppIds.Contains(parentId))
                return true;

            return false;
        }
    }

    /// <summary>Convenience overload for <see cref="long"/> Steam AppIDs.</summary>
    public bool IsGameUnlocked(long appId) =>
        appId > 0 && appId <= int.MaxValue && IsGameUnlocked((int)appId);

    /// <summary>Verify admin credentials using constant-time SHA-256 digest comparison.</summary>
    public bool LoginAdmin(string? username, string? password)
    {
        if (string.IsNullOrWhiteSpace(username) || string.IsNullOrEmpty(password))
            return false;

        byte[] userHash = SHA256.HashData(Encoding.UTF8.GetBytes(username.Trim().ToLowerInvariant()));
        byte[] passHash = SHA256.HashData(Encoding.UTF8.GetBytes(password));

        bool userOk = CryptographicOperations.FixedTimeEquals(userHash, AdminUsernameSha256);
        bool passOk = CryptographicOperations.FixedTimeEquals(passHash, AdminPasswordSha256);
        if (!userOk || !passOk)
            return false;

        lock (_gate)
        {
            _isAdminLoggedIn = true;
        }
        RaiseStateChanged();
        return true;
    }

    /// <summary>End the admin session.</summary>
    public void LogoutAdmin()
    {
        lock (_gate)
        {
            _isAdminLoggedIn = false;
        }
        RaiseStateChanged();
    }

    /// <summary>Persistently unlock all games and DLCs on this PC.</summary>
    public void UnlockAllGamesOnDevice()
    {
        lock (_gate)
        {
            _data.IsAllGamesUnlocked = true;
            SaveUnsafe();
        }
        RaiseStateChanged();
    }

    /// <summary>Re-lock all games and DLCs on this PC (clears IsAllGamesUnlocked and UnlockedAppIds).</summary>
    public void RelockAllGames()
    {
        lock (_gate)
        {
            _data.IsAllGamesUnlocked = false;
            _data.UnlockedAppIds.Clear();
            SaveUnsafe();
        }
        RaiseStateChanged();
    }

    /// <summary>Generate one cryptographically random <c>PB-{appId}-XXXX-XXXX</c> code bound to a game or DLC.</summary>
    public RedeemCodeEntry GenerateCodeForGame(int appId, string gameName, bool isDlc) =>
        GenerateCodesForGame(appId, gameName, isDlc, 1)[0];

    /// <summary>Generate <paramref name="count"/> unique random codes bound to a specific game or DLC.</summary>
    public IReadOnlyList<RedeemCodeEntry> GenerateCodesForGame(int appId, string gameName, bool isDlc, int count)
    {
        if (appId <= 0 || count <= 0) return [];
        string cleanName = string.IsNullOrWhiteSpace(gameName) ? $"App {appId}" : gameName.Trim();
        var created = new List<RedeemCodeEntry>(count);

        lock (_gate)
        {
            var existing = new HashSet<string>(_data.Codes.Select(c => c.Code), StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < count; i++)
            {
                string code;
                do { code = CreateRandomCode(appId); } while (!existing.Add(code));

                var entry = new RedeemCodeEntry
                {
                    Code = code,
                    AppId = appId,
                    GameName = cleanName,
                    IsDlc = isDlc,
                    CreatedAt = DateTimeOffset.UtcNow,
                    IsRedeemed = false,
                    RedeemedAt = null,
                };
                _data.Codes.Insert(0, entry);
                created.Add(Clone(entry));
            }
            SaveUnsafe();
        }

        RaiseStateChanged();
        return created;
    }

    /// <summary>
    /// Attempt to redeem a code.
    /// When <paramref name="expectedAppId"/> is provided, accepts the code if <c>code.AppId == expectedAppId</c>
    /// OR if <paramref name="expectedAppId"/> is a DLC whose mapped <c>ParentBaseAppId == code.AppId</c>;
    /// otherwise returns <see cref="RedeemResult.WrongGame"/> naming the game/DLC the code belongs to.
    /// </summary>
    public RedeemOutcome RedeemCodeForGame(string? rawCode, int? expectedAppId = null)
    {
        string normalized = (rawCode ?? "").Trim().ToUpperInvariant();
        if (string.IsNullOrEmpty(normalized))
            return new RedeemOutcome(RedeemResult.Empty, Message: "Please enter a redeem code (e.g. PB-10-XXXX-XXXX).");

        int? expectedParentId = expectedAppId is { } exp ? _catalog.GetParentBaseAppId(exp) : null;

        bool changed = false;
        RedeemOutcome outcome;

        lock (_gate)
        {
            var entry = _data.Codes.FirstOrDefault(c =>
                string.Equals(c.Code, normalized, StringComparison.OrdinalIgnoreCase));

            if (entry is null)
            {
                outcome = new RedeemOutcome(
                    RedeemResult.Invalid,
                    Message: "Invalid redeem code. Please verify the code and try again.");
            }
            else if (entry.IsRedeemed)
            {
                outcome = new RedeemOutcome(
                    RedeemResult.AlreadyRedeemed,
                    entry.AppId,
                    entry.GameName,
                    entry.IsDlc,
                    "This redeem code has already been used.");
            }
            else if (expectedAppId is { } targetId && !CodeMatchesTarget(entry, targetId, expectedParentId))
            {
                string label = string.IsNullOrWhiteSpace(entry.GameName) ? $"AppID {entry.AppId}" : entry.GameName;
                string kind = entry.IsDlc ? "DLC" : "game";
                outcome = new RedeemOutcome(
                    RedeemResult.WrongGame,
                    entry.AppId,
                    entry.GameName,
                    entry.IsDlc,
                    $"Wrong game code: this code belongs to {kind} \"{label}\" (AppID: {entry.AppId}).");
            }
            else
            {
                var now = DateTimeOffset.UtcNow;
                entry.IsRedeemed = true;
                entry.RedeemedAt = now;

                if (entry.AppId > 0)
                    _data.UnlockedAppIds.Add(entry.AppId);
                else
                    // Backward compatibility with legacy global codes that had AppId == 0.
                    _data.IsAllGamesUnlocked = true;

                SaveUnsafe();
                changed = true;

                string unlockedDesc = entry.AppId <= 0
                    ? "All games unlocked!"
                    : entry.IsDlc
                        ? $"Unlocked DLC \"{entry.GameName}\" (AppID: {entry.AppId})."
                        : $"Unlocked \"{entry.GameName}\" (AppID: {entry.AppId}) and all its DLCs.";

                outcome = new RedeemOutcome(
                    RedeemResult.Success,
                    entry.AppId > 0 ? entry.AppId : null,
                    entry.GameName,
                    entry.IsDlc,
                    unlockedDesc);
            }
        }

        if (changed) RaiseStateChanged();
        return outcome;
    }

    private static bool CodeMatchesTarget(RedeemCodeEntry entry, int expectedAppId, int? expectedParentBaseAppId)
    {
        if (entry.AppId <= 0) return true; // legacy global code
        if (entry.AppId == expectedAppId) return true;
        if (!entry.IsDlc && expectedParentBaseAppId is { } parentId && entry.AppId == parentId) return true;
        return false;
    }

    /// <summary>Permanently delete / revoke a code from the stored code list.</summary>
    public bool RevokeCode(string? code)
    {
        if (string.IsNullOrWhiteSpace(code)) return false;

        bool removed;
        lock (_gate)
        {
            int idx = _data.Codes.FindIndex(c =>
                string.Equals(c.Code, code.Trim(), StringComparison.OrdinalIgnoreCase));
            if (idx < 0) return false;
            _data.Codes.RemoveAt(idx);
            SaveUnsafe();
            removed = true;
        }

        if (removed) RaiseStateChanged();
        return removed;
    }

    /// <summary>Return a thread-safe snapshot of all generated codes (newest first).</summary>
    public IReadOnlyList<RedeemCodeEntry> GetCodesSnapshot()
    {
        lock (_gate)
        {
            return _data.Codes
                .OrderByDescending(c => c.CreatedAt)
                .Select(Clone)
                .ToList();
        }
    }

    internal static string CreateRandomCode(int appId)
    {
        Span<char> part1 = stackalloc char[4];
        Span<char> part2 = stackalloc char[4];
        for (int i = 0; i < 4; i++)
        {
            part1[i] = CodeAlphabet[RandomNumberGenerator.GetInt32(CodeAlphabet.Length)];
            part2[i] = CodeAlphabet[RandomNumberGenerator.GetInt32(CodeAlphabet.Length)];
        }
        return $"PB-{appId}-{new string(part1)}-{new string(part2)}";
    }

    private static RedeemCodeEntry Clone(RedeemCodeEntry e) => new()
    {
        Code = e.Code,
        AppId = e.AppId,
        GameName = e.GameName,
        IsDlc = e.IsDlc,
        CreatedAt = e.CreatedAt,
        IsRedeemed = e.IsRedeemed,
        RedeemedAt = e.RedeemedAt,
    };

    private void LoadUnsafe()
    {
        try
        {
            if (!File.Exists(_filePath))
            {
                _data = new AccessControlData();
                return;
            }
            string json = File.ReadAllText(_filePath);
            _data = JsonSerializer.Deserialize<AccessControlData>(json, JsonOptions) ?? new AccessControlData();
            _data.UnlockedAppIds ??= [];
            _data.Codes ??= [];

            // Graceful migration from legacy global-unlock access_data.json schema.
            if (_data.IsDeviceUnlocked == true && !_data.IsAllGamesUnlocked)
            {
                _data.IsAllGamesUnlocked = true;
            }
            _data.IsDeviceUnlocked = null;
            _data.UnlockedByCode = null;
            _data.UnlockedAt = null;
        }
        catch
        {
            // Keep safe locked default if file is corrupt or unreadable.
            _data = new AccessControlData();
        }
    }

    private void SaveUnsafe()
    {
        string? dir = Path.GetDirectoryName(_filePath);
        if (!string.IsNullOrEmpty(dir))
            Directory.CreateDirectory(dir);

        string tmpPath = _filePath + ".tmp";
        string json = JsonSerializer.Serialize(_data, JsonOptions);
        File.WriteAllText(tmpPath, json, Encoding.UTF8);
        File.Move(tmpPath, _filePath, overwrite: true);
    }

    private void RaiseStateChanged() => StateChanged?.Invoke();
}
