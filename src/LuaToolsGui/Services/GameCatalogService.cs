using System.Collections.Concurrent;
using System.IO;
using System.Reflection;
using System.Text;
using System.Text.Json;
using LuaToolsGui.Models;

namespace LuaToolsGui.Services;

/// <summary>
/// Singleton in-memory game &amp; DLC catalog decrypted from embedded AES-256-GCM + Brotli
/// <c>games_catalog.enc</c> and <c>dlc_catalog.enc</c> resources at startup (never written to disk).
/// Supports fast O(1) lookup by AppID, responsive case-insensitive search across 100,000+ entries,
/// automatic longest-prefix parent-game inference for DLCs, and runtime parent-DLC link registration.
/// </summary>
public sealed class GameCatalogService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
    };

    private readonly Dictionary<int, CatalogItem> _byAppId = new();
    private readonly CatalogItem[] _allItems;
    private readonly CatalogItem[] _gamesOnly;
    private readonly CatalogItem[] _dlcsOnly;

    // Live Steam DLC -> Parent Base Game mappings registered at runtime (take priority over prefix inference).
    private readonly ConcurrentDictionary<int, int> _runtimeDlcToParent = new();

    /// <summary>Raised when new live parent-DLC mappings are registered at runtime.</summary>
    public event Action? ParentMappingsUpdated;

    public int TotalCount => _allItems.Length;
    public int GameCount => _gamesOnly.Length;
    public int DlcCount => _dlcsOnly.Length;

    /// <summary>Production constructor: decrypts embedded .enc catalog streams directly in memory.</summary>
    public GameCatalogService()
        : this(
            ReadEmbeddedCatalog("games_catalog.enc"),
            ReadEmbeddedCatalog("dlc_catalog.enc"))
    {
    }

    /// <summary>Creates an instance directly from encrypted .enc byte arrays (used in automated tests).</summary>
    internal static GameCatalogService FromEncryptedBytes(byte[] gamesEnc, byte[] dlcsEnc) =>
        new(DecryptCatalogEntries(gamesEnc), DecryptCatalogEntries(dlcsEnc));

    /// <summary>Creates an instance directly from parsed entries (used in automated tests).</summary>
    internal GameCatalogService(
        IReadOnlyList<CatalogJsonEntry> rawGames,
        IReadOnlyList<CatalogJsonEntry> rawDlcs)
    {
        var gamesList = new List<CatalogItem>(rawGames.Count);
        var dlcsList = new List<CatalogItem>(rawDlcs.Count);

        // Normalized base game title -> AppId for O(N * avg_words) longest-prefix DLC inference.
        var normalizedBaseIndex = new Dictionary<string, int>(rawGames.Count, StringComparer.Ordinal);

        foreach (var raw in rawGames)
        {
            if (raw.AppId <= 0 || string.IsNullOrWhiteSpace(raw.Name)) continue;
            string name = raw.Name.Trim();
            var item = new CatalogItem
            {
                AppId = raw.AppId,
                Name = name,
                IsDlc = false,
                LastModified = raw.LastModified,
                PriceChangeNumber = raw.PriceChangeNumber,
                SearchName = name.ToLowerInvariant(),
                AppIdText = raw.AppId.ToString(),
            };

            if (!_byAppId.ContainsKey(item.AppId))
            {
                _byAppId[item.AppId] = item;
                gamesList.Add(item);
            }

            string normalized = NormalizeTitle(name);
            if (normalized.Length >= 3)
            {
                // Prefer the earliest / lowest AppID when exact normalized titles collide.
                if (!normalizedBaseIndex.TryGetValue(normalized, out int existingId) || item.AppId < existingId)
                    normalizedBaseIndex[normalized] = item.AppId;
            }
        }

        // Index DLC entries and infer ParentBaseAppId using longest normalized word-prefix matching.
        foreach (var raw in rawDlcs)
        {
            if (raw.AppId <= 0 || string.IsNullOrWhiteSpace(raw.Name)) continue;
            string name = raw.Name.Trim();

            int? inferredParent = InferParentBaseAppId(name, raw.AppId, normalizedBaseIndex);

            var item = new CatalogItem
            {
                AppId = raw.AppId,
                Name = name,
                IsDlc = true,
                LastModified = raw.LastModified,
                PriceChangeNumber = raw.PriceChangeNumber,
                ParentBaseAppId = inferredParent,
                SearchName = name.ToLowerInvariant(),
                AppIdText = raw.AppId.ToString(),
            };

            // If an AppID appears in both lists, keep the base game entry in _byAppId only if not DLC,
            // otherwise store the DLC entry so DLC metadata is preserved.
            if (!_byAppId.ContainsKey(item.AppId))
                _byAppId[item.AppId] = item;

            dlcsList.Add(item);
        }

        _gamesOnly = gamesList.ToArray();
        _dlcsOnly = dlcsList.ToArray();

        var all = new CatalogItem[_gamesOnly.Length + _dlcsOnly.Length];
        _gamesOnly.CopyTo(all, 0);
        _dlcsOnly.CopyTo(all, _gamesOnly.Length);
        _allItems = all;
    }

    /// <summary>O(1) catalog lookup by AppID.</summary>
    public bool TryGetItem(int appId, out CatalogItem? item) => _byAppId.TryGetValue(appId, out item);

    /// <summary>Return the catalog display name for an AppID, or null if not indexed.</summary>
    public string? GetName(int appId) => _byAppId.TryGetValue(appId, out var item) ? item.Name : null;

    /// <summary>
    /// Register authoritative parent-child mappings between a base game and its DLCs
    /// (for example, when live Steam DLC data is fetched in DownloadViewModel).
    /// </summary>
    public void RegisterParentDlcLinks(int baseAppId, IEnumerable<int> dlcAppIds)
    {
        if (baseAppId <= 0 || dlcAppIds is null) return;

        bool changed = false;
        foreach (int dlcAppId in dlcAppIds)
        {
            if (dlcAppId <= 0 || dlcAppId == baseAppId) continue;

            if (!_runtimeDlcToParent.TryGetValue(dlcAppId, out int existing) || existing != baseAppId)
            {
                _runtimeDlcToParent[dlcAppId] = baseAppId;
                changed = true;
            }

            if (_byAppId.TryGetValue(dlcAppId, out var item) && item.IsDlc && item.ParentBaseAppId != baseAppId)
            {
                item.ParentBaseAppId = baseAppId;
                changed = true;
            }
        }

        if (changed)
            ParentMappingsUpdated?.Invoke();
    }

    /// <summary>
    /// Resolve the parent base game AppID for a given AppID, preferring live Steam registrations
    /// over catalog longest-prefix name inference. Returns null for base games or unmapped items.
    /// </summary>
    public int? GetParentBaseAppId(int appId)
    {
        if (_runtimeDlcToParent.TryGetValue(appId, out int liveParent))
            return liveParent;

        if (_byAppId.TryGetValue(appId, out var item) && item.IsDlc)
            return item.ParentBaseAppId;

        return null;
    }

    /// <summary>True when the given AppID is known to be a DLC (via catalog or live parent mapping).</summary>
    public bool IsKnownDlc(int appId)
    {
        if (_runtimeDlcToParent.ContainsKey(appId)) return true;
        return _byAppId.TryGetValue(appId, out var item) && item.IsDlc;
    }

    /// <summary>
    /// Fast case-insensitive search across 100,000+ entries by AppID or Name.
    /// Ranks exact AppID/name matches first, then prefix matches, then substring matches.
    /// </summary>
    public IReadOnlyList<CatalogItem> Search(
        string? query,
        CatalogFilter filter = CatalogFilter.All,
        int limit = 60)
    {
        if (limit <= 0) return [];

        CatalogItem[] source = filter switch
        {
            CatalogFilter.GamesOnly => _gamesOnly,
            CatalogFilter.DlcsOnly => _dlcsOnly,
            _ => _allItems,
        };

        if (source.Length == 0) return [];

        string trimmed = (query ?? "").Trim();
        if (trimmed.Length == 0)
        {
            int take = Math.Min(limit, source.Length);
            var initial = new List<CatalogItem>(take);
            for (int i = 0; i < take; i++)
                initial.Add(source[i]);
            return initial;
        }

        string needle = trimmed.ToLowerInvariant();
        bool isNumeric = int.TryParse(trimmed, out int numericAppId);

        var exact = new List<CatalogItem>(8);
        var startsWith = new List<CatalogItem>(limit);
        var contains = new List<CatalogItem>(limit);

        // O(1) fast path for exact AppID hit.
        if (isNumeric && _byAppId.TryGetValue(numericAppId, out var direct) && MatchesFilter(direct, filter))
            exact.Add(direct);

        foreach (var item in source)
        {
            if (isNumeric && item.AppId == numericAppId)
                continue; // already added to exact

            if (isNumeric && item.AppIdText.StartsWith(trimmed, StringComparison.Ordinal))
            {
                if (startsWith.Count < limit)
                    startsWith.Add(item);
                continue;
            }

            if (item.SearchName.Equals(needle, StringComparison.Ordinal))
            {
                exact.Add(item);
            }
            else if (item.SearchName.StartsWith(needle, StringComparison.Ordinal))
            {
                if (startsWith.Count < limit)
                    startsWith.Add(item);
            }
            else if (item.SearchName.Contains(needle, StringComparison.Ordinal))
            {
                if (contains.Count < limit)
                    contains.Add(item);
            }

            // Early exit once exact + prefix buckets have already saturated limit.
            if (exact.Count + startsWith.Count >= limit && exact.Count >= 4)
                break;
        }

        var results = new List<CatalogItem>(Math.Min(limit, exact.Count + startsWith.Count + contains.Count));
        foreach (var item in exact)
        {
            if (results.Count >= limit) break;
            results.Add(item);
        }
        foreach (var item in startsWith)
        {
            if (results.Count >= limit) break;
            results.Add(item);
        }
        foreach (var item in contains)
        {
            if (results.Count >= limit) break;
            results.Add(item);
        }

        return results;
    }

    private static bool MatchesFilter(CatalogItem item, CatalogFilter filter) => filter switch
    {
        CatalogFilter.GamesOnly => !item.IsDlc,
        CatalogFilter.DlcsOnly => item.IsDlc,
        _ => true,
    };

    /// <summary>
    /// Normalized longest-prefix matching from DLC name against indexed base games.
    /// Example: "Portal 2 Sixense MotionPack DLC" -> tries "portal 2 sixense motionpack",
    /// "portal 2 sixense", "portal 2" -> matches Portal 2 (AppID 620).
    /// </summary>
    internal static int? InferParentBaseAppId(
        string dlcName,
        int dlcAppId,
        Dictionary<string, int> normalizedBaseIndex)
    {
        var words = TokenizeNormalizedWords(dlcName);
        if (words.Count == 0) return null;

        // Build cumulative normalized prefix strings once, then walk longest -> shortest.
        var prefixes = new string[words.Count];
        var sb = new StringBuilder(dlcName.Length);
        for (int i = 0; i < words.Count; i++)
        {
            if (i > 0) sb.Append(' ');
            sb.Append(words[i]);
            prefixes[i] = sb.ToString();
        }

        for (int len = words.Count; len >= 1; len--)
        {
            string candidate = prefixes[len - 1];
            // Avoid spurious single short-word matches like "the", "of", "pro" (require >= 4 chars for 1-word).
            if (len == 1 && candidate.Length < 4)
                continue;

            if (normalizedBaseIndex.TryGetValue(candidate, out int baseAppId) && baseAppId != dlcAppId)
                return baseAppId;
        }

        return null;
    }

    internal static string NormalizeTitle(string input)
    {
        var words = TokenizeNormalizedWords(input);
        return words.Count == 0 ? "" : string.Join(' ', words);
    }

    private static List<string> TokenizeNormalizedWords(string input)
    {
        var words = new List<string>(8);
        var current = new StringBuilder(16);

        foreach (char ch in input)
        {
            if (char.IsLetterOrDigit(ch))
            {
                current.Append(char.ToLowerInvariant(ch));
            }
            else if (ch is '\'' or '\u2019')
            {
                // Keep contractions together ("Assassin's" -> "assassins")
            }
            else if (current.Length > 0)
            {
                words.Add(current.ToString());
                current.Clear();
            }
        }

        if (current.Length > 0)
            words.Add(current.ToString());

        return words;
    }

    private static List<CatalogJsonEntry> ReadEmbeddedCatalog(string fileName)
    {
        try
        {
            Assembly asm = typeof(GameCatalogService).Assembly;
            string? resourceName = asm.GetManifestResourceNames()
                .FirstOrDefault(n => n.EndsWith(fileName, StringComparison.OrdinalIgnoreCase));
            if (resourceName is null) return [];

            using Stream? stream = asm.GetManifestResourceStream(resourceName);
            if (stream is null) return [];

            using var ms = new MemoryStream();
            stream.CopyTo(ms);
            return DecryptCatalogEntries(ms.ToArray());
        }
        catch
        {
            return [];
        }
    }

    private static List<CatalogJsonEntry> DecryptCatalogEntries(byte[] encryptedBytes)
    {
        if (encryptedBytes.Length == 0) return [];
        ReadOnlySpan<byte> jsonBytes = CatalogCrypto.DecryptAndDecompress(encryptedBytes);
        if (jsonBytes.Length >= 3 && jsonBytes[0] == 0xEF && jsonBytes[1] == 0xBB && jsonBytes[2] == 0xBF)
            jsonBytes = jsonBytes[3..];
        return JsonSerializer.Deserialize<List<CatalogJsonEntry>>(jsonBytes, JsonOptions) ?? [];
    }
}
