using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using LuaToolsGui.Models;

namespace LuaToolsGui.Services;

/// <summary>
/// Thread-safe singleton managing Add Game access lock state, SHA-256 Admin authentication,
/// cryptographically random PB-XXXX-XXXX redeem codes, and JSON persistence in
/// <c>%AppData%\ProjectBUnlocker\access_data.json</c>.
/// </summary>
public sealed class AccessControlService
{
    // Unambiguous uppercase alphanumeric alphabet (excludes 0/O and 1/I).
    internal const string CodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    // SHA-256 hex digest of default credentials ("admin"). No plaintext password comparison is used.
    private static readonly byte[] AdminUsernameSha256 = Convert.FromHexString(
        "8c6976e5b5410415bde908bd4dee15dfb167a9c873fc4bb8a81f6f2ab448a918");
    private static readonly byte[] AdminPasswordSha256 = Convert.FromHexString(
        "8c6976e5b5410415bde908bd4dee15dfb167a9c873fc4bb8a81f6f2ab448a918");

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
    };

    private readonly object _gate = new();
    private readonly string _filePath;
    private AccessControlData _data = new();
    private bool _isAdminLoggedIn;
    private bool _isSessionUnlocked;

    /// <summary>Raised whenever lock state, admin session state, or the code table changes.</summary>
    public event Action? StateChanged;

    public AccessControlService()
        : this(DefaultStoragePath)
    {
    }

    /// <summary>Custom storage path constructor for isolated automated testing.</summary>
    internal AccessControlService(string storageFilePath)
    {
        _filePath = storageFilePath;
        LoadUnsafe();
    }

    public static string DefaultStoragePath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "ProjectBUnlocker",
        "access_data.json");

    /// <summary>Absolute path of the persisted JSON file.</summary>
    public string StoragePath => _filePath;

    /// <summary>True when this PC has been persistently unlocked via a redeem code or admin override.</summary>
    public bool IsDeviceUnlocked
    {
        get { lock (_gate) return _data.IsDeviceUnlocked; }
    }

    /// <summary>True when an administrator is authenticated for the current app session.</summary>
    public bool IsAdminLoggedIn
    {
        get { lock (_gate) return _isAdminLoggedIn; }
    }

    /// <summary>True when access is temporarily unlocked for this session (e.g. via Admin Login).</summary>
    public bool IsSessionUnlocked
    {
        get { lock (_gate) return _isSessionUnlocked; }
    }

    /// <summary>Effective access check enforced by DownloadView, DownloadViewModel, protocol, and plugin triggers.</summary>
    public bool HasAddGameAccess
    {
        get { lock (_gate) return _data.IsDeviceUnlocked || _isSessionUnlocked; }
    }

    /// <summary>
    /// Verify admin credentials using constant-time SHA-256 digest comparison.
    /// Successful login unlocks Add Game access for the current session.
    /// </summary>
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
            _isSessionUnlocked = true;
        }
        RaiseStateChanged();
        return true;
    }

    /// <summary>End the admin session and drop the session-only unlock (persisted PC unlock stays as saved).</summary>
    public void LogoutAdmin()
    {
        lock (_gate)
        {
            _isAdminLoggedIn = false;
            _isSessionUnlocked = false;
        }
        RaiseStateChanged();
    }

    /// <summary>Persistently unlock Add Game on this PC without requiring a redeem code.</summary>
    public void UnlockThisDevice()
    {
        lock (_gate)
        {
            _data.IsDeviceUnlocked = true;
            _data.UnlockedByCode = "ADMIN";
            _data.UnlockedAt = DateTimeOffset.UtcNow;
            SaveUnsafe();
        }
        RaiseStateChanged();
    }

    /// <summary>Re-lock Add Game immediately (clears both persisted device unlock and session unlock).</summary>
    public void RelockAddGame()
    {
        lock (_gate)
        {
            _data.IsDeviceUnlocked = false;
            _data.UnlockedByCode = null;
            _data.UnlockedAt = null;
            _isSessionUnlocked = false;
            SaveUnsafe();
        }
        RaiseStateChanged();
    }

    /// <summary>Generate one cryptographically random PB-XXXX-XXXX code and persist it.</summary>
    public RedeemCodeEntry GenerateCode() => GenerateCodes(1)[0];

    /// <summary>Generate <paramref name="count"/> unique random PB-XXXX-XXXX codes and persist atomically.</summary>
    public IReadOnlyList<RedeemCodeEntry> GenerateCodes(int count)
    {
        if (count <= 0) return [];
        var created = new List<RedeemCodeEntry>(count);

        lock (_gate)
        {
            var existing = new HashSet<string>(_data.Codes.Select(c => c.Code), StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < count; i++)
            {
                string code;
                do { code = CreateRandomCode(); } while (!existing.Add(code));

                var entry = new RedeemCodeEntry
                {
                    Code = code,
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

    /// <summary>Attempt to redeem a user-entered code to permanently unlock Add Game on this PC.</summary>
    public RedeemResult RedeemCode(string? rawInput)
    {
        string normalized = (rawInput ?? "").Trim().ToUpperInvariant();
        if (string.IsNullOrEmpty(normalized))
            return RedeemResult.Empty;

        bool changed = false;
        RedeemResult result;

        lock (_gate)
        {
            var entry = _data.Codes.FirstOrDefault(c =>
                string.Equals(c.Code, normalized, StringComparison.OrdinalIgnoreCase));

            if (entry is null)
            {
                result = RedeemResult.Invalid;
            }
            else if (entry.IsRedeemed)
            {
                result = RedeemResult.AlreadyRedeemed;
            }
            else
            {
                var now = DateTimeOffset.UtcNow;
                entry.IsRedeemed = true;
                entry.RedeemedAt = now;
                _data.IsDeviceUnlocked = true;
                _data.UnlockedByCode = entry.Code;
                _data.UnlockedAt = now;
                SaveUnsafe();
                changed = true;
                result = RedeemResult.Success;
            }
        }

        if (changed) RaiseStateChanged();
        return result;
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

    internal static string CreateRandomCode()
    {
        Span<char> buf = stackalloc char[12];
        buf[0] = 'P';
        buf[1] = 'B';
        buf[2] = '-';
        for (int i = 3; i < 7; i++)
            buf[i] = CodeAlphabet[RandomNumberGenerator.GetInt32(CodeAlphabet.Length)];
        buf[7] = '-';
        for (int i = 8; i < 12; i++)
            buf[i] = CodeAlphabet[RandomNumberGenerator.GetInt32(CodeAlphabet.Length)];
        return new string(buf);
    }

    private static RedeemCodeEntry Clone(RedeemCodeEntry e) => new()
    {
        Code = e.Code,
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
            _data.Codes ??= [];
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
