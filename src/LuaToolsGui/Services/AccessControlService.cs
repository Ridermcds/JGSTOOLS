using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using LuaToolsGui.Models;

namespace LuaToolsGui.Services;

/// <summary>
/// Thread-safe singleton managing per-game + auto-DLC unlock access, online Supabase HWID-bound
/// redeem key validation (with local fallback), and DPAPI + HWID-keyed AES-256-GCM encrypted
/// persistence in <c>%AppData%\ProjectBUnlocker\access_data.dat</c>.
/// Admin credentials, key generation, and PC-wide unlock controls are compiled ONLY when
/// <c>ADMIN_BUILD</c> is defined.
/// </summary>
public sealed class AccessControlService
{
    // Inner AES-256-GCM payload envelope: Magic(4) + Version(1) + Nonce(12) + Tag(16) + Ciphertext(N)
    private static readonly byte[] AesMagic = "PBAD"u8.ToArray();
    private const byte StorageFormatVersion = 0x01;
    private const int NonceSize = 12;
    private const int TagSize = 16;

    // Outer DPAPI envelope markers (Windows strictly requires DPAPI + AES-GCM; non-Windows test
    // hosts use raw AES-GCM envelope because DPAPI is Windows-only).
    private static readonly byte[] DpapiEnvelopeMagic = "PBDP\x01"u8.ToArray();
    private static readonly byte[] FallbackEnvelopeMagic = "PBAW\x01"u8.ToArray();

#if ADMIN_BUILD
    // Unambiguous uppercase alphanumeric alphabet (excludes 0/O and 1/I).
    internal const string CodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    // SHA-256 hex digest of default admin credentials ("admin"). Compiled ONLY in ADMIN_BUILD.
    private static readonly byte[] AdminUsernameSha256 = Convert.FromHexString(
        "8c6976e5b5410415bde908bd4dee15dfb167a9c873fc4bb8a81f6f2ab448a918");
    private static readonly byte[] AdminPasswordSha256 = Convert.FromHexString(
        "8c6976e5b5410415bde908bd4dee15dfb167a9c873fc4bb8a81f6f2ab448a918");
#endif

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = false,
    };

    private readonly object _gate = new();
    private readonly GameCatalogService _catalog;
    private readonly HardwareIdService _hwid;
    private readonly OnlineRedeemService _online;
    private readonly string _filePath;
    private AccessControlData _data = new();

#if ADMIN_BUILD
    private bool _isAdminLoggedIn;
#endif

    /// <summary>Raised whenever unlock state, parent-DLC links, or codes change.</summary>
    public event Action? StateChanged;

    public AccessControlService(
        GameCatalogService catalog,
        HardwareIdService hwid,
        OnlineRedeemService online)
        : this(catalog, hwid, online, DefaultStoragePath)
    {
    }

    /// <summary>Custom storage path constructor for isolated automated testing.</summary>
    internal AccessControlService(
        GameCatalogService catalog,
        HardwareIdService hwid,
        OnlineRedeemService online,
        string storageFilePath)
    {
        _catalog = catalog;
        _hwid = hwid;
        _online = online;
        _filePath = storageFilePath;
        LoadUnsafe();
        _catalog.ParentMappingsUpdated += RaiseStateChanged;
    }

    public static string DefaultStoragePath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "ProjectBUnlocker",
        "access_data.dat");

    /// <summary>Absolute path of the encrypted binary storage file.</summary>
    public string StoragePath => _filePath;

    /// <summary>Deterministic SHA-256 hardware ID of the local machine.</summary>
    public string MachineHardwareId => _hwid.GetHardwareId();

    /// <summary>True when Supabase online key validation is configured.</summary>
    public bool IsOnlineValidationEnabled => _online.IsConfigured;

    /// <summary>Host name of the configured Supabase project (non-secret), or null when unconfigured.</summary>
    public string? OnlineHost => _online.ConfiguredHost;

    /// <summary>True if an existing access_data.dat was rejected on load due to tampering or cross-PC copy.</summary>
    public bool StorageIntegrityRejected { get; private set; }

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

#if ADMIN_BUILD
    /// <summary>True when all games &amp; DLCs are persistently unlocked on this PC (Admin build only).</summary>
    public bool IsAllGamesUnlocked
    {
        get { lock (_gate) return _data.IsAllGamesUnlocked; }
    }

    /// <summary>True when an administrator is authenticated for the current app session (Admin build only).</summary>
    public bool IsAdminLoggedIn
    {
        get { lock (_gate) return _isAdminLoggedIn; }
    }
#endif

    /// <summary>
    /// Returns true when <paramref name="appId"/> is unlocked via:
    /// 1) Active Admin session or PC-wide All-Games unlock (in <c>ADMIN_BUILD</c> only), OR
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
#if ADMIN_BUILD
            if (_isAdminLoggedIn || _data.IsAllGamesUnlocked)
                return true;
#endif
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

    /// <summary>
    /// Validate and claim a redeem code asynchronously. Uses Supabase RPC (<c>rest/v1/rpc/claim_redeem_key</c>)
    /// with atomic HWID binding when configured, and falls back to local encrypted store otherwise.
    /// </summary>
    public async Task<RedeemOutcome> RedeemCodeForGameAsync(
        string? rawCode,
        int? expectedAppId = null,
        CancellationToken ct = default)
    {
        string normalized = (rawCode ?? "").Trim().ToUpperInvariant();
        if (string.IsNullOrEmpty(normalized))
            return new RedeemOutcome(RedeemResult.Empty, Message: "Please enter a redeem code (e.g. PB-10-XXXX-XXXX).");

        if (!_online.IsConfigured)
            return RedeemCodeForGame(normalized, expectedAppId);

        var outcome = await _online.ValidateAndClaimAsync(normalized, ct);
        if (!outcome.IsSuccess || outcome.AppId is not { } unlockedAppId || unlockedAppId <= 0)
            return outcome;

        string resolvedName = !string.IsNullOrWhiteSpace(outcome.GameName)
            ? outcome.GameName!
            : (_catalog.GetName(unlockedAppId) ?? $"AppID {unlockedAppId}");
        bool resolvedIsDlc = outcome.IsDlc || _catalog.IsKnownDlc(unlockedAppId);

        // Unlock app_id (plus all its DLCs via GameCatalogService parent resolution) and persist locally.
        lock (_gate)
        {
            _data.UnlockedAppIds.Add(unlockedAppId);
            SaveUnsafe();
        }

        RaiseStateChanged();

        int? expectedParentId = expectedAppId is { } exp ? _catalog.GetParentBaseAppId(exp) : null;
        if (expectedAppId is { } targetId && !AppMatchesTarget(unlockedAppId, resolvedIsDlc, targetId, expectedParentId))
        {
            string kind = resolvedIsDlc ? "DLC" : "game";
            return new RedeemOutcome(
                RedeemResult.WrongGame,
                unlockedAppId,
                resolvedName,
                resolvedIsDlc,
                $"Wrong game code: this code belongs to {kind} \"{resolvedName}\" (AppID: {unlockedAppId}).");
        }

        string successMsg = resolvedIsDlc
            ? $"Unlocked DLC \"{resolvedName}\" (AppID: {unlockedAppId})."
            : $"Unlocked \"{resolvedName}\" (AppID: {unlockedAppId}) and all its DLCs.";

        return new RedeemOutcome(
            RedeemResult.Success,
            unlockedAppId,
            resolvedName,
            resolvedIsDlc,
            successMsg);
    }

    /// <summary>
    /// Local synchronous fallback redemption (used when Supabase is not configured or in isolated tests).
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
        string currentHwid = _hwid.GetHardwareId();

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
                    Message: "Invalid redeem key.");
            }
            else if (entry.IsRedeemed)
            {
                if (!string.IsNullOrWhiteSpace(entry.BoundHwid) &&
                    !string.Equals(entry.BoundHwid, currentHwid, StringComparison.OrdinalIgnoreCase))
                {
                    outcome = new RedeemOutcome(
                        RedeemResult.BoundToOtherDevice,
                        entry.AppId,
                        entry.GameName,
                        entry.IsDlc,
                        "This redeem key is already bound to another PC.");
                }
                else
                {
                    outcome = new RedeemOutcome(
                        RedeemResult.AlreadyRedeemed,
                        entry.AppId,
                        entry.GameName,
                        entry.IsDlc,
                        "This redeem code has already been used.");
                }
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
            else if (entry.AppId <= 0)
            {
                outcome = new RedeemOutcome(
                    RedeemResult.Invalid,
                    Message: "Invalid redeem code: missing AppID binding.");
            }
            else
            {
                var now = DateTimeOffset.UtcNow;
                entry.IsRedeemed = true;
                entry.RedeemedAt = now;
                entry.BoundHwid = currentHwid;
                _data.UnlockedAppIds.Add(entry.AppId);

                SaveUnsafe();
                changed = true;

                string unlockedDesc = entry.IsDlc
                    ? $"Unlocked DLC \"{entry.GameName}\" (AppID: {entry.AppId})."
                    : $"Unlocked \"{entry.GameName}\" (AppID: {entry.AppId}) and all its DLCs.";

                outcome = new RedeemOutcome(
                    RedeemResult.Success,
                    entry.AppId,
                    entry.GameName,
                    entry.IsDlc,
                    unlockedDesc);
            }
        }

        if (changed) RaiseStateChanged();
        return outcome;
    }

#if ADMIN_BUILD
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

    /// <summary>Persistently unlock all games and DLCs on this PC (Admin build only).</summary>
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
                    BoundHwid = null,
                };
                _data.Codes.Insert(0, entry);
                created.Add(Clone(entry));
            }
            SaveUnsafe();
        }

        RaiseStateChanged();
        return created;
    }

    /// <summary>True when Supabase admin sync (URL + Secret Key) is configured.</summary>
    public bool IsAdminOnlineSyncEnabled => _online.IsAdminConfigured;

    /// <summary>
    /// Generate codes locally and, when Supabase admin credentials are configured, push them to
    /// <c>rest/v1/redeem_keys</c> using <see cref="AppConfig.SupabaseSecretKey"/>.
    /// </summary>
    public async Task<(IReadOnlyList<RedeemCodeEntry> Codes, bool SyncedOnline, string SyncNote)>
        GenerateAndSyncCodesAsync(int appId, string gameName, bool isDlc, int count, CancellationToken ct = default)
    {
        var created = GenerateCodesForGame(appId, gameName, isDlc, count);
        if (created.Count == 0 || !_online.IsAdminConfigured)
            return (created, false, "Saved locally (Supabase secret key not configured).");

        var (ok, msg) = await _online.PublishKeysAsync(created, ct);
        return (created, ok, msg);
    }

    /// <summary>Clear local HWID binding and redeemed status for a code in the encrypted store.</summary>
    public bool ResetCodeHwid(string? code)
    {
        if (string.IsNullOrWhiteSpace(code)) return false;

        bool found;
        lock (_gate)
        {
            var entry = _data.Codes.FirstOrDefault(c =>
                string.Equals(c.Code, code.Trim(), StringComparison.OrdinalIgnoreCase));
            if (entry is null) return false;

            entry.BoundHwid = null;
            entry.IsRedeemed = false;
            entry.RedeemedAt = null;
            SaveUnsafe();
            found = true;
        }

        if (found) RaiseStateChanged();
        return found;
    }

    /// <summary>
    /// Reset a key's HWID binding locally and, when Supabase admin credentials are configured,
    /// PATCH <c>bound_hwid = null, is_redeemed = false</c> on <c>rest/v1/redeem_keys</c>.
    /// </summary>
    public async Task<(bool Ok, string Note)> ResetCodeHwidAsync(string? code, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(code))
            return (false, "Code is required.");

        bool foundLocally = ResetCodeHwid(code);
        if (!_online.IsAdminConfigured)
        {
            return foundLocally
                ? (true, "Reset locally (Supabase secret key not configured).")
                : (false, "Code not found locally.");
        }

        var (ok, msg) = await _online.ResetHwidAsync(code, ct);
        if (ok)
            return (true, "HWID reset locally and on Supabase.");

        return (foundLocally, foundLocally ? $"Reset locally ({msg})" : msg);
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

    /// <summary>Revoke locally and, if Supabase admin credentials are configured, remove online as well.</summary>
    public async Task<(bool Removed, string Note)> RevokeCodeAsync(string? code, CancellationToken ct = default)
    {
        bool removed = RevokeCode(code);
        if (!removed) return (false, "Code not found.");

        if (!_online.IsAdminConfigured || string.IsNullOrWhiteSpace(code))
            return (true, "Revoked locally.");

        var (ok, msg) = await _online.RevokeKeyAsync(code, ct);
        return (true, ok ? "Revoked locally and on Supabase." : $"Revoked locally ({msg})");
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
        BoundHwid = e.BoundHwid,
    };
#endif

    /// <summary>Helper for isolated tests in non-admin builds to seed local test codes.</summary>
    internal void SeedLocalCodeForTests(RedeemCodeEntry entry)
    {
        lock (_gate)
        {
            _data.Codes.Insert(0, entry);
            SaveUnsafe();
        }
    }

    private static bool CodeMatchesTarget(RedeemCodeEntry entry, int expectedAppId, int? expectedParentBaseAppId) =>
        AppMatchesTarget(entry.AppId, entry.IsDlc, expectedAppId, expectedParentBaseAppId);

    private static bool AppMatchesTarget(int appId, bool isDlc, int expectedAppId, int? expectedParentBaseAppId)
    {
        if (appId <= 0) return false;
        if (appId == expectedAppId) return true;
        if (!isDlc && expectedParentBaseAppId is { } parentId && appId == parentId) return true;
        return false;
    }

    // ── DPAPI + HWID-keyed AES-256-GCM Encrypted Persistence ────────

    private void LoadUnsafe()
    {
        StorageIntegrityRejected = false;
        string currentHwid = _hwid.GetHardwareId();

        if (!File.Exists(_filePath))
        {
            _data = new AccessControlData { BoundHwid = currentHwid };
            return;
        }

        try
        {
            byte[] fileBytes = File.ReadAllBytes(_filePath);
            byte[] jsonBytes = UnprotectPayload(fileBytes, currentHwid);
            var parsed = JsonSerializer.Deserialize<AccessControlData>(jsonBytes, JsonOptions);

            if (parsed is null ||
                !string.Equals(parsed.BoundHwid, currentHwid, StringComparison.OrdinalIgnoreCase))
            {
                throw new CryptographicException("HWID mismatch in encrypted access state.");
            }

            parsed.UnlockedAppIds ??= [];
            parsed.Codes ??= [];
            _data = parsed;
        }
        catch
        {
            // Tampered file, wrong Windows user (DPAPI), or file copied from another PC (HWID mismatch):
            // strictly reject and fall back to a clean locked state.
            StorageIntegrityRejected = true;
            _data = new AccessControlData { BoundHwid = currentHwid };
        }
    }

    private void SaveUnsafe()
    {
        string currentHwid = _hwid.GetHardwareId();
        _data.BoundHwid = currentHwid;

        string? dir = Path.GetDirectoryName(_filePath);
        if (!string.IsNullOrEmpty(dir))
            Directory.CreateDirectory(dir);

        byte[] jsonBytes = JsonSerializer.SerializeToUtf8Bytes(_data, JsonOptions);
        byte[] protectedBytes = ProtectPayload(jsonBytes, currentHwid);

        string tmpPath = _filePath + ".tmp";
        File.WriteAllBytes(tmpPath, protectedBytes);
        File.Move(tmpPath, _filePath, overwrite: true);
    }

    internal static byte[] ProtectPayload(byte[] plaintextUtf8, string hwid)
    {
        // Layer 1: AES-256-GCM keyed to local machine HWID with HWID-bound AAD.
        byte[] key = HardwareIdService.DeriveAesKey(hwid);
        byte[] aad = BuildAad(hwid);

        int headerLen = AesMagic.Length + 1;
        byte[] inner = new byte[headerLen + NonceSize + TagSize + plaintextUtf8.Length];

        Buffer.BlockCopy(AesMagic, 0, inner, 0, AesMagic.Length);
        inner[AesMagic.Length] = StorageFormatVersion;

        Span<byte> nonce = inner.AsSpan(headerLen, NonceSize);
        Span<byte> tag = inner.AsSpan(headerLen + NonceSize, TagSize);
        Span<byte> ciphertext = inner.AsSpan(headerLen + NonceSize + TagSize, plaintextUtf8.Length);

        RandomNumberGenerator.Fill(nonce);

        using (var aes = new AesGcm(key, TagSize))
        {
            aes.Encrypt(nonce, plaintextUtf8, ciphertext, tag, aad);
        }

        // Layer 2: Windows DPAPI (CurrentUser scope + HWID-derived entropy).
        if (OperatingSystem.IsWindows())
        {
            byte[] entropy = HardwareIdService.DeriveDpapiEntropy(hwid);
            byte[] dpapiBytes = ProtectedData.Protect(inner, entropy, DataProtectionScope.CurrentUser);
            byte[] outer = new byte[DpapiEnvelopeMagic.Length + dpapiBytes.Length];
            Buffer.BlockCopy(DpapiEnvelopeMagic, 0, outer, 0, DpapiEnvelopeMagic.Length);
            Buffer.BlockCopy(dpapiBytes, 0, outer, DpapiEnvelopeMagic.Length, dpapiBytes.Length);
            return outer;
        }
        else
        {
            byte[] outer = new byte[FallbackEnvelopeMagic.Length + inner.Length];
            Buffer.BlockCopy(FallbackEnvelopeMagic, 0, outer, 0, FallbackEnvelopeMagic.Length);
            Buffer.BlockCopy(inner, 0, outer, FallbackEnvelopeMagic.Length, inner.Length);
            return outer;
        }
    }

    internal static byte[] UnprotectPayload(byte[] fileBytes, string hwid)
    {
        if (fileBytes.Length < DpapiEnvelopeMagic.Length + AesMagic.Length + 1 + NonceSize + TagSize)
            throw new CryptographicException("Encrypted access state file is truncated.");

        byte[] inner;
        if (OperatingSystem.IsWindows())
        {
            // On Windows, strictly require the DPAPI outer envelope so un-DPAPI files are rejected.
            if (!fileBytes.AsSpan(0, DpapiEnvelopeMagic.Length).SequenceEqual(DpapiEnvelopeMagic))
                throw new CryptographicException("Missing Windows DPAPI envelope.");

            byte[] dpapiBytes = fileBytes[DpapiEnvelopeMagic.Length..];
            byte[] entropy = HardwareIdService.DeriveDpapiEntropy(hwid);
            inner = ProtectedData.Unprotect(dpapiBytes, entropy, DataProtectionScope.CurrentUser);
        }
        else
        {
            if (!fileBytes.AsSpan(0, FallbackEnvelopeMagic.Length).SequenceEqual(FallbackEnvelopeMagic))
                throw new CryptographicException("Invalid encrypted envelope header.");

            inner = fileBytes[FallbackEnvelopeMagic.Length..];
        }

        int headerLen = AesMagic.Length + 1;
        int minInner = headerLen + NonceSize + TagSize;
        if (inner.Length < minInner
            || !inner.AsSpan(0, AesMagic.Length).SequenceEqual(AesMagic)
            || inner[AesMagic.Length] != StorageFormatVersion)
        {
            throw new CryptographicException("Invalid AES-GCM storage header.");
        }

        ReadOnlySpan<byte> nonce = inner.AsSpan(headerLen, NonceSize);
        ReadOnlySpan<byte> tag = inner.AsSpan(headerLen + NonceSize, TagSize);
        ReadOnlySpan<byte> ciphertext = inner.AsSpan(headerLen + NonceSize + TagSize);

        byte[] key = HardwareIdService.DeriveAesKey(hwid);
        byte[] aad = BuildAad(hwid);
        byte[] plaintext = new byte[ciphertext.Length];

        using (var aes = new AesGcm(key, TagSize))
        {
            aes.Decrypt(nonce, ciphertext, tag, plaintext, aad);
        }

        return plaintext;
    }

    private static byte[] BuildAad(string hwid) =>
        Encoding.UTF8.GetBytes($"PBAD:v{StorageFormatVersion}:{hwid}");

    private void RaiseStateChanged() => StateChanged?.Invoke();
}
