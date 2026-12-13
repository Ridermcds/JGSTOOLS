using System.Text.Json.Serialization;

namespace LuaToolsGui.Models;

/// <summary>Raw JSON element schema in games_catalog.json and dlc_catalog.json.</summary>
public sealed class CatalogJsonEntry
{
    [JsonPropertyName("appid")]
    public int AppId { get; set; }

    [JsonPropertyName("name")]
    public string Name { get; set; } = "";

    [JsonPropertyName("last_modified")]
    public long LastModified { get; set; }

    [JsonPropertyName("price_change_number")]
    public long PriceChangeNumber { get; set; }
}

/// <summary>Filter mode for catalog search pickers.</summary>
public enum CatalogFilter
{
    All,
    GamesOnly,
    DlcsOnly,
}

/// <summary>Indexed in-memory game or DLC entry decrypted from embedded .enc resources.</summary>
public sealed class CatalogItem
{
    public int AppId { get; init; }
    public string Name { get; init; } = "";
    public bool IsDlc { get; init; }
    public long LastModified { get; init; }
    public long PriceChangeNumber { get; init; }

    /// <summary>
    /// Parent base game AppID for DLC entries (inferred via normalized longest-prefix name matching
    /// at catalog load, or refined at runtime via live Steam DLC lists).
    /// </summary>
    public int? ParentBaseAppId { get; internal set; }

    /// <summary>Precomputed uppercase/lowercase lookup text for fast search over 100k+ entries.</summary>
    internal string SearchName { get; init; } = "";

    /// <summary>Precomputed AppID string for fast prefix/substring AppID searches.</summary>
    internal string AppIdText { get; init; } = "";

    public string TypeBadge => IsDlc ? "DLC" : "Base Game (+ All DLCs)";
    public string ShortType => IsDlc ? "DLC" : "Game";
}
