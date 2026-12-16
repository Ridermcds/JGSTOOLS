#if ADMIN_BUILD
using System.Collections.ObjectModel;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using LuaToolsGui.Models;
using LuaToolsGui.Services;

namespace LuaToolsGui.ViewModels;

/// <summary>Selectable game or DLC row inside the Admin Panel's catalog picker.</summary>
public sealed class CatalogPickerRowViewModel
{
    public int AppId { get; }
    public string Name { get; }
    public bool IsDlc { get; }
    public int? ParentBaseAppId { get; }
    public string? ParentHint { get; }
    public string TypeBadge => IsDlc ? "DLC" : "Base Game (+ All DLCs)";
    public string AppIdLabel => $"AppID: {AppId}";

    public CatalogPickerRowViewModel(CatalogItem item, string? parentName)
    {
        AppId = item.AppId;
        Name = item.Name;
        IsDlc = item.IsDlc;
        ParentBaseAppId = item.ParentBaseAppId;
        ParentHint = item.IsDlc && item.ParentBaseAppId is { } pid
            ? (parentName is not null ? $"Parent: {parentName} ({pid})" : $"Parent AppID: {pid}")
            : null;
    }
}

/// <summary>Display row representing one generated per-game or DLC redeem code in the Admin Panel.</summary>
public sealed class RedeemCodeRowViewModel
{
    public string Code { get; }
    public int AppId { get; }
    public string GameName { get; }
    public bool IsDlc { get; }
    public DateTimeOffset CreatedAt { get; }
    public bool IsRedeemed { get; }
    public DateTimeOffset? RedeemedAt { get; }

    public string AppIdLabel => AppId > 0 ? AppId.ToString() : "ALL";
    public string DisplayName => string.IsNullOrWhiteSpace(GameName) ? (AppId > 0 ? $"App {AppId}" : "All Games") : GameName;
    public string TypeLabel => AppId <= 0 ? "All" : (IsDlc ? "DLC" : "Game");
    public string CreatedAtLabel => CreatedAt.ToLocalTime().ToString("yyyy-MM-dd HH:mm");
    public string StatusLabel => IsRedeemed ? "Redeemed" : "Active";
    public string? RedeemedAtLabel => RedeemedAt is { } r
        ? $"Used {r.ToLocalTime():yyyy-MM-dd HH:mm}"
        : null;

    public RedeemCodeRowViewModel(RedeemCodeEntry entry)
    {
        Code = entry.Code;
        AppId = entry.AppId;
        GameName = entry.GameName;
        IsDlc = entry.IsDlc;
        CreatedAt = entry.CreatedAt;
        IsRedeemed = entry.IsRedeemed;
        RedeemedAt = entry.RedeemedAt;
    }
}

/// <summary>
/// ViewModel for the Admin Panel (compiled ONLY in <c>ADMIN_BUILD</c>): searchable Games/DLC catalog picker,
/// per-game PB-{appId}-XXXX-XXXX random code generator (1 or batch of 5) with automatic Supabase sync when
/// configured, code table with Copy/Revoke, and PC-wide Unlock All / Re-Lock All / Logout Admin controls.
/// </summary>
public partial class AdminPanelViewModel : ObservableObject
{
    private readonly AccessControlService _access;
    private readonly GameCatalogService _catalog;
    private readonly ToastService _toast;

    public ObservableCollection<CatalogPickerRowViewModel> CatalogResults { get; } = [];
    public ObservableCollection<RedeemCodeRowViewModel> Codes { get; } = [];

    // ── Catalog Picker State ────────────────────────────────────────
    [ObservableProperty] private string _catalogSearchText = "";

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsFilterAll))]
    [NotifyPropertyChangedFor(nameof(IsFilterGames))]
    [NotifyPropertyChangedFor(nameof(IsFilterDlcs))]
    private CatalogFilter _selectedFilter = CatalogFilter.All;

    public bool IsFilterAll => SelectedFilter == CatalogFilter.All;
    public bool IsFilterGames => SelectedFilter == CatalogFilter.GamesOnly;
    public bool IsFilterDlcs => SelectedFilter == CatalogFilter.DlcsOnly;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasSelectedCatalogItem))]
    [NotifyPropertyChangedFor(nameof(SelectedItemSummary))]
    [NotifyCanExecuteChangedFor(nameof(GenerateSingleCodeCommand))]
    [NotifyCanExecuteChangedFor(nameof(GenerateBatchCodesCommand))]
    private CatalogPickerRowViewModel? _selectedCatalogItem;

    public bool HasSelectedCatalogItem => SelectedCatalogItem is not null;

    public string SelectedItemSummary => SelectedCatalogItem is { } item
        ? $"{item.Name} (AppID: {item.AppId}) · {item.TypeBadge}"
        : "Select a base game or DLC above to generate redeem codes.";

    public string CatalogStatsLabel =>
        $"Catalog loaded: {_catalog.GameCount:N0} games · {_catalog.DlcCount:N0} DLCs"
        + (_access.IsAdminOnlineSyncEnabled
            ? (_access.OnlineHost is { Length: > 0 } host ? $" · Supabase Sync ON ({host})" : " · Supabase Sync ON")
            : " · Local Mode (Supabase secret key not configured)");

    // ── Access & Code Summary State ─────────────────────────────────
    [ObservableProperty] private bool _isAllGamesUnlocked;
    [ObservableProperty] private int _unlockedAppCount;
    [ObservableProperty] private int _totalCodes;
    [ObservableProperty] private int _activeCodes;
    [ObservableProperty] private int _redeemedCodes;
    [ObservableProperty] private string? _statusBanner;
    [ObservableProperty] private bool _isStatusError;

    public bool HasCodes => Codes.Count > 0;
    public bool IsEmpty => Codes.Count == 0;
    public bool HasCatalogResults => CatalogResults.Count > 0;

    public string AccessStateLabel => IsAllGamesUnlocked
        ? "All Games Unlocked on This PC"
        : UnlockedAppCount > 0
            ? $"Per-Game Mode ({UnlockedAppCount} unlocked)"
            : "Per-Game Lock Active";

    /// <summary>Invoked when the admin logs out so the Admin Panel window closes immediately.</summary>
    public Action? RequestClose { get; set; }

    public AdminPanelViewModel(AccessControlService access, GameCatalogService catalog, ToastService toast)
    {
        _access = access;
        _catalog = catalog;
        _toast = toast;
        _access.StateChanged += OnAccessStateChanged;
        RefreshCatalogResults();
        Refresh();
    }

    public void Detach() => _access.StateChanged -= OnAccessStateChanged;

    partial void OnCatalogSearchTextChanged(string value) => RefreshCatalogResults();

    partial void OnSelectedFilterChanged(CatalogFilter value) => RefreshCatalogResults();

    [RelayCommand]
    private void SetFilterAll() => SelectedFilter = CatalogFilter.All;

    [RelayCommand]
    private void SetFilterGames() => SelectedFilter = CatalogFilter.GamesOnly;

    [RelayCommand]
    private void SetFilterDlcs() => SelectedFilter = CatalogFilter.DlcsOnly;

    private void RefreshCatalogResults()
    {
        int? previousId = SelectedCatalogItem?.AppId;
        var matches = _catalog.Search(CatalogSearchText, SelectedFilter, limit: 60);

        CatalogResults.Clear();
        CatalogPickerRowViewModel? restored = null;
        foreach (var item in matches)
        {
            string? parentName = item.ParentBaseAppId is { } pid ? _catalog.GetName(pid) : null;
            var row = new CatalogPickerRowViewModel(item, parentName);
            CatalogResults.Add(row);
            if (previousId == item.AppId) restored = row;
        }

        SelectedCatalogItem = restored ?? CatalogResults.FirstOrDefault();
        OnPropertyChanged(nameof(HasCatalogResults));
    }

    private void OnAccessStateChanged()
    {
        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is not null && !dispatcher.CheckAccess())
            dispatcher.Invoke(Refresh);
        else
            Refresh();
    }

    public void Refresh()
    {
        IsAllGamesUnlocked = _access.IsAllGamesUnlocked;
        UnlockedAppCount = _access.UnlockedAppCount;
        OnPropertyChanged(nameof(AccessStateLabel));

        var snapshot = _access.GetCodesSnapshot();
        Codes.Clear();
        foreach (var entry in snapshot)
            Codes.Add(new RedeemCodeRowViewModel(entry));

        TotalCodes = Codes.Count;
        RedeemedCodes = Codes.Count(c => c.IsRedeemed);
        ActiveCodes = TotalCodes - RedeemedCodes;
        OnPropertyChanged(nameof(HasCodes));
        OnPropertyChanged(nameof(IsEmpty));
    }

    private bool CanGenerateForSelection() => SelectedCatalogItem is not null;

    [RelayCommand(CanExecute = nameof(CanGenerateForSelection))]
    private async Task GenerateSingleCodeAsync()
    {
        if (!_access.IsAdminLoggedIn || SelectedCatalogItem is not { } item) return;
        var (codes, synced, syncNote) = await _access.GenerateAndSyncCodesAsync(item.AppId, item.Name, item.IsDlc, 1);
        if (codes.Count > 0)
        {
            IsStatusError = !synced;
            StatusBanner = $"Generated {codes[0].Code} for {item.Name} (AppID: {item.AppId}) — {syncNote}";
            _toast.Show("Admin Panel", StatusBanner, error: !synced);
        }
    }

    [RelayCommand(CanExecute = nameof(CanGenerateForSelection))]
    private async Task GenerateBatchCodesAsync()
    {
        if (!_access.IsAdminLoggedIn || SelectedCatalogItem is not { } item) return;
        var (codes, synced, syncNote) = await _access.GenerateAndSyncCodesAsync(item.AppId, item.Name, item.IsDlc, 5);
        IsStatusError = !synced;
        StatusBanner = $"Generated {codes.Count} codes for {item.Name} (AppID: {item.AppId}) — {syncNote}";
        _toast.Show("Admin Panel", StatusBanner, error: !synced);
    }

    [RelayCommand]
    private void CopyCode(RedeemCodeRowViewModel? row)
    {
        if (row is null) return;
        try
        {
            Clipboard.SetText(row.Code);
            IsStatusError = false;
            StatusBanner = $"Copied {row.Code} to clipboard.";
            _toast.Show("Admin Panel", $"Copied {row.Code} to clipboard.");
        }
        catch
        {
            IsStatusError = true;
            StatusBanner = $"Unable to access clipboard for {row.Code}.";
        }
    }

    [RelayCommand]
    private async Task ResetHwidAsync(RedeemCodeRowViewModel? row)
    {
        if (row is null || !_access.IsAdminLoggedIn) return;
        var (ok, note) = await _access.ResetCodeHwidAsync(row.Code);
        IsStatusError = !ok;
        StatusBanner = ok
            ? $"Reset HWID for {row.Code} ({note})"
            : $"Failed to reset HWID for {row.Code}: {note}";
        _toast.Show("Admin Panel", StatusBanner, error: !ok);
    }

    [RelayCommand]
    private async Task RevokeCodeAsync(RedeemCodeRowViewModel? row)
    {
        if (row is null || !_access.IsAdminLoggedIn) return;
        var (removed, note) = await _access.RevokeCodeAsync(row.Code);
        if (removed)
        {
            bool syncFailed = note.Contains("failed", StringComparison.OrdinalIgnoreCase)
                || note.Contains("error", StringComparison.OrdinalIgnoreCase);
            IsStatusError = syncFailed;
            StatusBanner = $"Revoked {row.Code} ({note})";
            _toast.Show("Admin Panel", StatusBanner, error: syncFailed);
        }
    }

    [RelayCommand]
    private void UnlockAllGames()
    {
        if (!_access.IsAdminLoggedIn) return;
        _access.UnlockAllGamesOnDevice();
        IsStatusError = false;
        StatusBanner = "All games and DLCs are now persistently unlocked on this PC.";
        _toast.Show("Access Control", "All games unlocked on this PC.");
    }

    [RelayCommand]
    private void RelockAllGames()
    {
        if (!_access.IsAdminLoggedIn) return;
        _access.RelockAllGames();
        IsStatusError = false;
        StatusBanner = "Cleared PC-wide and per-game unlocks. Logout Admin to enforce per-game locking.";
        _toast.Show("Access Control", "All games have been re-locked.");
    }

    [RelayCommand]
    private void LogoutAdmin()
    {
        _access.LogoutAdmin();
        _toast.Show("Admin Panel", "Signed out of Admin session.");
        RequestClose?.Invoke();
    }
}
#endif
