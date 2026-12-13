using System.Collections.ObjectModel;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Text.RegularExpressions;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using LuaToolsGui.Models;
using LuaToolsGui.Services;
using LuaToolsGui.Services.Downloads;

namespace LuaToolsGui.ViewModels;

public partial class SourceRowViewModel : ObservableObject
{
    private readonly DownloadViewModel _parent;

    public string Name { get; }
    public string DisplayName { get; }
    public string Status { get; }
    public string? DiscordUrl { get; }
    public bool NeedsKey { get; }

    public bool IsAvailable => Status == "available";
    public string StatusLabel => Status.ToUpperInvariant();

    /// <summary>Hide the status badge when availability is unknown (e.g. a Hubcap row with no key set.
    /// We can't check, so we don't show a misleading badge; the "needs key" hint covers it instead).</summary>
    public bool ShowStatus => Status != "unknown";

    /// <summary>Hubcap key not configured. Show a hint instead of a download button.</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CanDownload))]
    private bool _isLocked;

    [ObservableProperty] private string? _statsText;
    [ObservableProperty] private bool _isSupporter;

    /// <summary>The queue item for this row's in-flight download, if any. The row's progress bar binds
    /// straight through to it, so the queue stays the only owner of download state.</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CanDownload))]
    private DownloadItem? _queueItem;

    // Guard against re-queuing from a double-click while the item is still live. The queue's DedupeKey
    // would collapse it anyway; this just keeps the button from looking clickable.
    public bool CanDownload => IsAvailable && !IsLocked && QueueItem?.IsActive != true;

    public SourceRowViewModel(DownloadViewModel parent, string name, string status)
    {
        _parent = parent;
        Name = name;
        Status = status;
        var meta = SourceMeta.Get(name);
        DisplayName = meta.DisplayName ?? name;
        DiscordUrl = meta.DiscordUrl;
        NeedsKey = meta.RequiresUserKey;
    }

    [RelayCommand]
    private async Task DownloadAsync() => await _parent.DownloadFromSourceAsync(this);

    [RelayCommand]
    private void OpenDiscord()
    {
        if (DiscordUrl is not null)
            Process.Start(new ProcessStartInfo(DiscordUrl) { UseShellExecute = true });
    }
}

/// <summary>One row in the overwrite-confirm diff (a depot/DLC the new lua adds or removes).</summary>
public record DiffRow(string Title, string Meta, bool IsDlc, bool IsShared, string SteamDbUrl);

/// <summary>A featured-game card on the Add page (Steam top-sellers / new-releases strips). Clicking it
/// loads that appid's details just like picking a search result.</summary>
public record FeaturedItem(long AppId, string Name, string? Image);

public partial class DownloadViewModel : ObservableObject
{
    private readonly LuaToolsApiClient _api;
    private readonly HubcapService _hubcap;
    private readonly SettingsService _settings;
    private readonly AuthService _auth;
    private readonly ToastService _toast;
    private readonly LuaInstaller _installer;
    private readonly SteamAppListCache _appList;
    private readonly SteamAppInfoCache _appInfo;
    private readonly SteamDepotInfo _depotInfo;
    private readonly HardwareAppIdService _hardware;
    private readonly DownloadQueue _queue;
    private readonly ManifestJobFactory _jobs;
    private readonly GameCatalogService _catalog;
    private readonly AccessControlService _access;
    private CancellationTokenSource? _searchCts;
    private CancellationTokenSource? _detailsCts;

    // Per-confirm steamcmd lookup: depot/DLC id → its real depot info (name/size/os/lang).
    private IReadOnlyDictionary<long, ContentDepot> _depotsById = new Dictionary<long, ContentDepot>();

    /// <summary>Set by App so a guest hitting "Download" can be sent through the Discord sign-in flow.</summary>
    public Func<Task>? RequestSignIn { get; set; }

    /// <summary>Set by App: navigate to Manage and open this appid's detail (the install banner's "Reveal").</summary>
    public Action<long>? NavigateToGame { get; set; }

#if ADMIN_BUILD
    /// <summary>Set by App: open Admin Login (or Admin Panel directly if already signed in as Admin).</summary>
    public Action? RequestOpenAdmin { get; set; }

    public bool IsAdminBuild => true;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(AdminButtonLabel))]
    private bool _isAdminLoggedIn;

    public string AdminButtonLabel => IsAdminLoggedIn ? "Admin Panel" : "Admin Login";
#else
    public bool IsAdminBuild => false;
    public string AdminButtonLabel => "";
#endif

    // ── Per-Game + Auto-DLC Access Control ──────────────────────────
    /// <summary>True when the currently loaded game/DLC card is unlocked (direct, parent base game, or admin).</summary>
    public bool IsSelectedGameUnlocked => Details is not null && _access.IsGameUnlocked(Details.AppId);
    public string SelectedGameLockLabel => IsSelectedGameUnlocked ? "Unlocked" : "Locked";

    // Top compact "Have a Redeem Code?" bar
    [ObservableProperty] private string _topRedeemCodeInput = "";
    [ObservableProperty] private string? _topRedeemFeedback;
    [ObservableProperty] private bool _isTopRedeemError;

    // Per-game Modal Redeem Overlay Card
    [ObservableProperty] private bool _isRedeemModalOpen;
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(RedeemModalPrompt))]
    [NotifyPropertyChangedFor(nameof(RedeemModalParentHint))]
    private int _redeemModalAppId;
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(RedeemModalPrompt))]
    private string _redeemModalGameName = "";
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(RedeemModalParentHint))]
    private bool _redeemModalIsDlc;
    [ObservableProperty] private string _modalRedeemCodeInput = "";
    [ObservableProperty] private string? _modalRedeemFeedback;
    [ObservableProperty] private bool _isModalRedeemError;

    private Func<Task>? _pendingUnlockAction;

    public string RedeemModalPrompt =>
        $"Enter Redeem Code for {RedeemModalGameName} (AppID: {RedeemModalAppId})";

    public string? RedeemModalParentHint
    {
        get
        {
            if (!RedeemModalIsDlc || RedeemModalAppId <= 0) return null;
            int? parentId = _catalog.GetParentBaseAppId(RedeemModalAppId);
            if (parentId is not { } pid) return null;
            string? parentName = _catalog.GetName(pid);
            return parentName is not null
                ? $"Tip: A code for base game \"{parentName}\" (AppID: {pid}) also unlocks all its DLCs."
                : $"Tip: A code for parent base game (AppID: {pid}) also unlocks this DLC.";
        }
    }

    [RelayCommand]
    private async Task RedeemTopBarCodeAsync()
    {
        var outcome = await _access.RedeemCodeForGameAsync(TopRedeemCodeInput, expectedAppId: null);
        IsTopRedeemError = !outcome.IsSuccess;
        TopRedeemFeedback = outcome.Message;

        if (!outcome.IsSuccess) return;

        TopRedeemCodeInput = "";
        Error = null;
        _toast.Show("Project B Unlocker", outcome.Message ?? "Code redeemed successfully.");

        if (outcome.AppId is { } unlockedAppId)
            await SelectAppIdAsync(unlockedAppId);
    }

    [RelayCommand]
    private async Task SubmitModalRedeemAsync()
    {
        var outcome = await _access.RedeemCodeForGameAsync(ModalRedeemCodeInput, expectedAppId: RedeemModalAppId);
        IsModalRedeemError = !outcome.IsSuccess;
        ModalRedeemFeedback = outcome.Message;

        if (!outcome.IsSuccess) return;

        ModalRedeemCodeInput = "";
        Error = null;
        IsRedeemModalOpen = false;
        _toast.Show("Project B Unlocker", outcome.Message ?? "Game unlocked!");

        var next = _pendingUnlockAction;
        _pendingUnlockAction = null;
        if (next is not null)
            await next();
    }

    [RelayCommand]
    private void CloseRedeemModal()
    {
        IsRedeemModalOpen = false;
        ModalRedeemCodeInput = "";
        ModalRedeemFeedback = null;
        IsModalRedeemError = false;
        _pendingUnlockAction = null;
    }

    [RelayCommand]
    private void OpenAdminLogin()
    {
#if ADMIN_BUILD
        RequestOpenAdmin?.Invoke();
#endif
    }

    private void OpenRedeemModal(long appId, string? gameName, bool isDlc, Func<Task>? onUnlocked = null)
    {
        int id = (int)appId;
        RedeemModalAppId = id;
        RedeemModalGameName = string.IsNullOrWhiteSpace(gameName)
            ? (_catalog.GetName(id) ?? $"App {id}")
            : gameName;
        RedeemModalIsDlc = isDlc || _catalog.IsKnownDlc(id);
        ModalRedeemCodeInput = "";
        ModalRedeemFeedback = null;
        IsModalRedeemError = false;
        _pendingUnlockAction = onUnlocked;
        IsRedeemModalOpen = true;
    }

    /// <summary>Called when an interactive protocol trigger hits a locked AppID: loads its card and opens the redeem modal.</summary>
    public async Task OpenRedeemModalForAppIdAsync(long appId)
    {
        await SelectAppIdAsync(appId);
        if (_access.IsGameUnlocked(appId)) return;

        OpenRedeemModal(
            appId,
            Details?.Name ?? _catalog.GetName((int)appId),
            Details?.IsDlc ?? _catalog.IsKnownDlc((int)appId),
            onUnlocked: () => ProtocolInstall(appId));
    }

    private void SyncAccessState()
    {
#if ADMIN_BUILD
        IsAdminLoggedIn = _access.IsAdminLoggedIn;
#endif
        OnPropertyChanged(nameof(IsSelectedGameUnlocked));
        OnPropertyChanged(nameof(SelectedGameLockLabel));
        RefreshSearchResultBadges();

        // If the modal is open and the target game was just unlocked (e.g. via Admin Login), close & continue!
        if (IsRedeemModalOpen && RedeemModalAppId > 0 && _access.IsGameUnlocked(RedeemModalAppId))
        {
            IsRedeemModalOpen = false;
            ModalRedeemCodeInput = "";
            ModalRedeemFeedback = null;
            IsModalRedeemError = false;
            var next = _pendingUnlockAction;
            _pendingUnlockAction = null;
            if (next is not null)
                _ = next();
        }
    }

    private void RefreshSearchResultBadges()
    {
        if (SearchResults.Count == 0) return;
        for (int i = 0; i < SearchResults.Count; i++)
        {
            var cur = SearchResults[i];
            bool unlocked = _access.IsGameUnlocked(cur.AppId);
            if (cur.IsUnlocked == unlocked) continue;
            SearchResults[i] = new SteamSearchResult
            {
                AppId = cur.AppId,
                Name = cur.Name,
                Icon = cur.Icon,
                IsDlc = cur.IsDlc,
                IsUnlocked = unlocked,
            };
        }
    }

    private void OnAccessStateChanged()
    {
        var dispatcher = System.Windows.Application.Current?.Dispatcher;
        if (dispatcher is not null && !dispatcher.CheckAccess())
            dispatcher.Invoke(SyncAccessState);
        else
            SyncAccessState();
    }

    private bool EnsureGameUnlocked(
        long appId,
        string? gameName = null,
        bool isDlc = false,
        bool interactive = true,
        Func<Task>? onUnlocked = null,
        Action<string, bool>? onComplete = null)
    {
        if (_access.IsGameUnlocked(appId)) return true;

        string name = string.IsNullOrWhiteSpace(gameName) ? (_catalog.GetName((int)appId) ?? $"App {appId}") : gameName;
        string lockedMsg = $"\"{name}\" (AppID: {appId}) is locked. Enter a valid redeem code to unlock it.";
        Error = lockedMsg;
        onComplete?.Invoke(lockedMsg, true);

        if (interactive && !_silentInstall)
            OpenRedeemModal(appId, name, isDlc, onUnlocked);

        return false;
    }

    public ObservableCollection<SteamSearchResult> SearchResults { get; } = [];
    public ObservableCollection<SourceRowViewModel> Sources { get; } = [];
    public ObservableCollection<DlcDepot> DlcDepots { get; } = [];

    // ── Featured strips (Steam top-sellers / new-releases), shown when the page is idle ──
    public ObservableCollection<FeaturedItem> TopSellers { get; } = [];
    public ObservableCollection<FeaturedItem> NewReleases { get; } = [];

    // Per-row visibility so an empty category collapses (raised in LoadFeaturedAsync).
    public bool HasTopSellers => TopSellers.Count > 0;
    public bool HasNewReleases => NewReleases.Count > 0;

    /// <summary>Show the featured strips only when the user hasn't started anything, no text typed, no
    /// results open, no game loaded, no install banner. Once they search or pick a game, the strips hide.</summary>
    public bool ShowFeatured =>
        (TopSellers.Count > 0 || NewReleases.Count > 0)
        && string.IsNullOrWhiteSpace(SearchText)
        && !HasDetails && !HasSources && !HasInstallResult;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ShowFeatured))]
    private string _searchText = "";
    [ObservableProperty] private bool _isSearching;
    [ObservableProperty] private bool _isResultsOpen;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasDetails))]
    [NotifyPropertyChangedFor(nameof(ShowFeatured))]
    [NotifyPropertyChangedFor(nameof(IsSelectedGameUnlocked))]
    [NotifyPropertyChangedFor(nameof(SelectedGameLockLabel))]
    [NotifyCanExecuteChangedFor(nameof(FetchCommand))]
    private GameDetails? _details;

    public bool HasDetails => Details is not null;
    public string GenresText => Details is null ? "" : string.Join(", ", Details.Genres);

    [ObservableProperty]
    [NotifyCanExecuteChangedFor(nameof(FetchCommand))]
    private bool _isChecking;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasSources))]
    [NotifyPropertyChangedFor(nameof(ShowFeatured))]
    private bool _sourcesLoaded;

    public bool HasSources => SourcesLoaded && Sources.Count > 0;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasDlcInfo))]
    [NotifyPropertyChangedFor(nameof(DlcComplete))]
    [NotifyPropertyChangedFor(nameof(CanGenerateDlc))]
    private DlcInfo? _dlcInfo;

    public bool HasDlcInfo => DlcInfo is not null;
    public bool DlcComplete => DlcInfo?.MissingCount == 0;
    // haveCount > 0 → keys exist; missingCount == 0 → addappid alone suffices (mirrors the website rule)
    public bool CanGenerateDlc => DlcInfo is not null && (DlcInfo.HaveCount > 0 || DlcInfo.MissingCount == 0);

    /// <summary>True while the DLC job is queued or running (drives the button's spinner/disabled state).</summary>
    public bool IsGenerating => DlcQueueItem?.IsActive == true;
    [ObservableProperty] private string? _error;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasLastDownload))]
    private DownloadedFile? _lastDownload;

    public bool HasLastDownload => LastDownload is not null;

    /// <summary>Drag-and-drop installer shown on the Add page.</summary>
    public DropInstallViewModel Drop { get; }

    // Set while a luatools://install/silent/<id> install runs so the download path skips the interactive
    // overwrite-confirm overlay (there's no surfaced window for the user to confirm it on).
    private bool _silentInstall;

    /// <summary>
    /// Called by the protocol handler for luatools://install/&lt;appid&gt;. Seeds the app, fetches details,
    /// enables FastFetch, and auto-fires the download. When <paramref name="onComplete"/> is supplied
    /// (the silent variant) the whole fetch→download→install chain runs headless and the final outcome
    /// is reported back via the callback (message, isError) so the caller can pop a tray notification.
    /// </summary>
    public async Task ProtocolInstall(long appId, Action<string, bool>? onComplete = null)
    {
        bool silent = onComplete is not null;
        if (!EnsureGameUnlocked(appId, interactive: !silent, onUnlocked: () => ProtocolInstall(appId, onComplete), onComplete: onComplete))
        {
            if (!silent) await SelectAppIdAsync(appId);
            return;
        }

        _silentInstall = silent;
        // Cleared so the completion await below can't latch onto a PREVIOUS protocol install's item and
        // report its stale outcome when this one enqueues nothing (no sources, or the fetch failed).
        _lastEnqueued = null;
        FastFetch = true;
        _suppressSearch = true;
        SearchText = appId.ToString();
        _suppressSearch = false;
        ResetResults();
        IsResultsOpen = false;

        try
        {
            SetLoadedDetails(await LoadDetailsWithCatalogFallbackAsync(appId, CancellationToken.None));
        }
        catch
        {
            onComplete?.Invoke(Resources.Strings.Add_Err_Generic, true);
            _silentInstall = false;
            return;
        }

        if (HasDetails)
            await FetchCommand.ExecuteAsync(null);

        // The download is no longer inline: FetchAsync only ENQUEUES it. Wait for the queue item to
        // reach a terminal state before reporting, otherwise the caller's tray balloon fires early and
        // (on a cold silent launch) App's post-balloon shutdown timer can kill the app mid-download.
        if (onComplete is not null)
        {
            var item = _lastEnqueued;
            if (item is not null) await item.Completion;

            if (InstallStatus is not null)
                onComplete(InstallStatus, InstallFailed);
            else
                onComplete(Error ?? Resources.Strings.Add_Err_Generic, true);
            _silentInstall = false;
        }
    }

    // The most recent item this view model queued. ProtocolInstall awaits it so the silent-install
    // callback reflects the real outcome rather than "the download started".
    private DownloadItem? _lastEnqueued;

    // ── Steam-plugin headless add (reflected over HTTP; no window) ────
    /// <summary>Headless add driven by the Steam store plugin. Seeds the appid and runs the SAME
    /// FetchAsync pipeline the app UI uses (dynamic sources + Hubcap synth + key-gating + usage +
    /// FastFetch auto-download). The plugin polls state via the HTTP server and, when FastFetch is
    /// off, picks a source with <see cref="DownloadSourceByNameAsync"/>. Unlike ProtocolInstall this
    /// does NOT force FastFetch. It respects the user's setting so the plugin popup matches the app.</summary>
    public async Task StartPluginAddAsync(long appId)
    {
        if (!EnsureGameUnlocked(appId, interactive: false)) return;

        _silentInstall = true; // headless: no surfaced window to confirm an overwrite on
        _suppressSearch = true;
        SearchText = appId.ToString();
        _suppressSearch = false;
        ResetResults();
        IsResultsOpen = false;
        InstallStatus = null;
        Error = null;
        try
        {
            SetLoadedDetails(await LoadDetailsWithCatalogFallbackAsync(appId, CancellationToken.None));
        }
        catch
        {
            Error = Resources.Strings.Add_Err_Generic;
            return;
        }
        if (HasDetails) await FetchCommand.ExecuteAsync(null);
    }

    /// <summary>Plugin picked a source by name (FastFetch-off path). Download+install it headlessly.</summary>
    public Task DownloadSourceByNameAsync(string name)
    {
        if (Details is null || !EnsureGameUnlocked(Details.AppId, Details.Name, Details.IsDlc, interactive: false))
            return Task.CompletedTask;

        _silentInstall = true;
        var row = Sources.FirstOrDefault(s =>
            string.Equals(s.Name, name, StringComparison.OrdinalIgnoreCase)
            || string.Equals(s.DisplayName, name, StringComparison.OrdinalIgnoreCase));
        return row is null ? Task.CompletedTask : DownloadFromSourceAsync(row);
    }


    // ── Install result banner ───────────────────────────────────────
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasInstallResult))]
    [NotifyPropertyChangedFor(nameof(ShowFeatured))]
    private string? _installStatus;

    [ObservableProperty] private bool _installFailed;
    public bool HasInstallResult => InstallStatus is not null;

    // The appid the banner's "Reveal" opens. Captured at install time so it survives the user clearing
    // the search box (which nulls Details) while the banner is still showing.
    private long? _installedAppId;

    // ── Overwrite confirm overlay (base game whose lua already exists) ──
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasDiffAdded))]
    private List<DiffRow> _diffAdded = [];

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasDiffRemoved))]
    private List<DiffRow> _diffRemoved = [];

    [ObservableProperty] private bool _isConfirmingOverwrite;
    [ObservableProperty] private string _confirmTitle = "";
    [ObservableProperty] private string? _confirmNoChanges;

    public bool HasDiffAdded => DiffAdded.Count > 0;
    public bool HasDiffRemoved => DiffRemoved.Count > 0;

    // Set while an overwrite overlay is open; the confirm/cancel commands complete it, which unblocks
    // the queue job waiting in ConfirmOverwriteAsync.
    private TaskCompletionSource<bool>? _pendingConfirm;

    // Only one overlay can be shown at a time (there is a single set of overlay properties), so
    // simultaneous confirmations serialize here rather than overwriting each other's diff.
    private readonly SemaphoreSlim _confirmGate = new(1, 1);

    /// <summary>The in-flight DLC generate, so the DLC button can disable itself while it runs.</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsGenerating))]
    private DownloadItem? _dlcQueueItem;

    private bool _suppressSearch;
    private string? _fastFetchSource;

    [ObservableProperty] private bool _fastFetch;
    partial void OnFastFetchChanged(bool value) => _settings.FastFetch = value;

    /// <summary>Re-sync the FastFetch toggle from the saved setting when the Add view appears. The Settings
    /// page exposes the same toggle, and both VMs are singletons that otherwise only read it at startup.</summary>
    public void SyncFastFetch() => FastFetch = _settings.FastFetch;

    public DownloadViewModel(LuaToolsApiClient api, HubcapService hubcap, SettingsService settings,
        AuthService auth, ToastService toast, LuaInstaller installer,
        SteamAppListCache appList, SteamAppInfoCache appInfo, SteamDepotInfo depotInfo,
        HardwareAppIdService hardware, DropInstallViewModel drop,
        DownloadQueue queue, ManifestJobFactory jobs,
        GameCatalogService catalog, AccessControlService access)
    {
        _api = api;
        _hubcap = hubcap;
        _settings = settings;
        _auth = auth;
        _toast = toast;
        _installer = installer;
        _appList = appList;
        _appInfo = appInfo;
        _depotInfo = depotInfo;
        _hardware = hardware;
        _queue = queue;
        _jobs = jobs;
        _catalog = catalog;
        _access = access;
        Drop = drop;
        _fastFetch = settings.FastFetch;

        _access.StateChanged += OnAccessStateChanged;
        SyncAccessState();
    }

    /// <summary>
    /// Pre-fill from the Manage page "Update" action and fetch the app's details directly. The appid
    /// is authoritative here, so resolve it straight away. Don't route through search (bare numbers
    /// are now treated as title queries, not appids, so the text path would search instead of resolve).
    /// </summary>
    public void SeedSearch(long appId)
    {
        _suppressSearch = true;
        SearchText = appId.ToString();
        _suppressSearch = false;

        ResetResults();
        SetLoadedDetails(null);
        IsResultsOpen = false;
        _ = FetchDetailsDebouncedAsync(appId.ToString());
    }

    /// <summary>Select and load a specific AppID immediately (e.g. after redeeming a code in the top bar).</summary>
    public async Task SelectAppIdAsync(long appId)
    {
        string display = _catalog.GetName((int)appId) ?? appId.ToString();
        _suppressSearch = true;
        SearchText = display;
        _suppressSearch = false;

        IsResultsOpen = false;
        ResetResults();

        _detailsCts?.Cancel();
        var cts = _detailsCts = new CancellationTokenSource();
        try
        {
            SetLoadedDetails(await LoadDetailsWithCatalogFallbackAsync(appId, cts.Token));
        }
        catch (OperationCanceledException) { }
        catch { SetLoadedDetails(null); }
    }

    /// <summary>Guests can browse but must sign in for gated actions. Returns true if a sign-in was triggered.</summary>
    private async Task<bool> PromptSignInIfGuestAsync(string message)
    {
        if (!_auth.IsGuest) return false;
        Error = message;
        _toast.Show(Resources.Strings.Fixes_SignInRequired, message);
        if (RequestSignIn is not null) await RequestSignIn();
        return true;
    }

    // ── Search (Encrypted Embedded Catalog + Live Steam Merge) ──────

    partial void OnSearchTextChanged(string value)
    {
        if (_suppressSearch) return;

        ResetResults();
        SetLoadedDetails(null);

        // Cleared the box → back to the idle/featured state: dismiss the leftover install banner
        // (ResetResults already cleared Error). Otherwise HasInstallResult keeps the featured strips hidden.
        if (string.IsNullOrWhiteSpace(value))
            InstallStatus = null;

        string? appid = ExtractAppId(value);
        if (appid is not null)
        {
            IsResultsOpen = false;
            _ = FetchDetailsDebouncedAsync(appid);
            return;
        }

        _ = SearchDebouncedAsync(value);
    }

    private async Task SearchDebouncedAsync(string query)
    {
        _searchCts?.Cancel();
        var cts = _searchCts = new CancellationTokenSource();
        try
        {
            string trimmed = query.Trim();
            if (string.IsNullOrWhiteSpace(trimmed) || trimmed.Length > 100)
            {
                SearchResults.Clear();
                IsResultsOpen = false;
                return;
            }

            // 1. Instant local search from in-memory decrypted GameCatalogService (games + DLCs).
            var localMatches = _catalog.Search(trimmed, CatalogFilter.All, limit: 15);
            var merged = new List<SteamSearchResult>(localMatches.Count + 8);
            var seenIds = new HashSet<long>();

            foreach (var item in localMatches)
            {
                if (_hardware.IsBlacklisted(item.AppId) || !seenIds.Add(item.AppId)) continue;
                merged.Add(new SteamSearchResult
                {
                    AppId = item.AppId,
                    Name = item.Name,
                    Icon = $"https://cdn.cloudflare.steamstatic.com/steam/apps/{item.AppId}/capsule_sm_120.jpg",
                    IsDlc = item.IsDlc,
                    IsUnlocked = _access.IsGameUnlocked(item.AppId),
                });
            }

            SearchResults.Clear();
            foreach (var r in merged) SearchResults.Add(r);
            IsResultsOpen = SearchResults.Count > 0;

            // 2. Debounced live Steam store search merged on top (enriches icons + adds non-catalog apps).
            await Task.Delay(320, cts.Token);
            IsSearching = true;

            List<SteamSearchResult> liveResults;
            try { liveResults = await _api.SearchAsync(trimmed, cts.Token); }
            catch (OperationCanceledException) { return; }
            catch { liveResults = []; }

            if (cts.Token.IsCancellationRequested) return;

            if (liveResults.Count > 0)
            {
                var byId = merged.ToDictionary(x => x.AppId);
                foreach (var r in liveResults)
                {
                    if (_hardware.IsBlacklisted(r.AppId)) continue;
                    if (byId.TryGetValue(r.AppId, out var existing))
                    {
                        if (!string.IsNullOrWhiteSpace(r.Icon))
                            existing.Icon = r.Icon;
                        existing.IsUnlocked = _access.IsGameUnlocked(r.AppId);
                    }
                    else
                    {
                        r.IsDlc = _catalog.IsKnownDlc((int)r.AppId);
                        r.IsUnlocked = _access.IsGameUnlocked(r.AppId);
                        merged.Add(r);
                        byId[r.AppId] = r;
                    }
                }

                SearchResults.Clear();
                foreach (var r in merged) SearchResults.Add(r);
                IsResultsOpen = SearchResults.Count > 0;
            }
        }
        catch (OperationCanceledException) { /* superseded by newer input */ }
        catch (ApiException ex) { Error = ex.Message; }
        catch { /* network hiccup during typing. Ignore */ }
        finally
        {
            if (_searchCts == cts) IsSearching = false;
        }
    }

    private async Task FetchDetailsDebouncedAsync(string appid)
    {
        _detailsCts?.Cancel();
        var cts = _detailsCts = new CancellationTokenSource();
        try
        {
            await Task.Delay(350, cts.Token);
            if (long.TryParse(appid, out long id))
                SetLoadedDetails(await LoadDetailsWithCatalogFallbackAsync(id, cts.Token));
        }
        catch (OperationCanceledException) { }
        catch { SetLoadedDetails(null); }
    }

    private async Task<GameDetails?> LoadDetailsWithCatalogFallbackAsync(long appId, CancellationToken ct)
    {
        GameDetails? live = null;
        try { live = await _api.GetDetailsAsync(appId.ToString(), ct); }
        catch (OperationCanceledException) { throw; }
        catch { /* offline fallback below */ }

        if (live is not null) return live;

        if (_catalog.TryGetItem((int)appId, out var cat) && cat is not null)
        {
            return new GameDetails
            {
                AppId = cat.AppId,
                Name = cat.Name,
                Type = cat.IsDlc ? "dlc" : "game",
                BaseAppId = cat.ParentBaseAppId?.ToString(),
                HeaderImage = $"https://cdn.cloudflare.steamstatic.com/steam/apps/{cat.AppId}/header.jpg",
            };
        }

        return null;
    }

    private void SetLoadedDetails(GameDetails? details)
    {
        Details = details;
        OnPropertyChanged(nameof(GenresText));
        OnPropertyChanged(nameof(IsSelectedGameUnlocked));
        OnPropertyChanged(nameof(SelectedGameLockLabel));

        if (details is null) return;

        // Register live DLC -> parent base game relationship immediately so unlocked base games auto-unlock DLCs.
        if (details.IsDlc && int.TryParse(details.BaseAppId, out int parentBaseId) && parentBaseId > 0)
        {
            _catalog.RegisterParentDlcLinks(parentBaseId, [(int)details.AppId]);
            OnPropertyChanged(nameof(IsSelectedGameUnlocked));
            OnPropertyChanged(nameof(SelectedGameLockLabel));
        }
        else if (!details.IsDlc)
        {
            _ = RegisterLiveSteamDlcsForBaseGameAsync(details.AppId);
        }
    }

    /// <summary>Fetch live Steam DLC IDs for a base game (cached via SteamDepotInfo) and register exact parent-DLC links.</summary>
    private async Task RegisterLiveSteamDlcsForBaseGameAsync(long baseAppId)
    {
        try
        {
            var info = await _depotInfo.GetAsync(baseAppId);
            if (info is null) return;

            var dlcIds = new HashSet<int>();
            foreach (long id in info.DlcIds)
                if (id > 0 && id <= int.MaxValue) dlcIds.Add((int)id);
            foreach (var d in info.Depots)
                if (d.DlcAppId is { } dlc && dlc > 0 && dlc <= int.MaxValue) dlcIds.Add((int)dlc);

            if (dlcIds.Count > 0 && baseAppId > 0 && baseAppId <= int.MaxValue)
                _catalog.RegisterParentDlcLinks((int)baseAppId, dlcIds);
        }
        catch { /* best effort */ }
    }

    [RelayCommand]
    private async Task SelectResultAsync(SteamSearchResult result)
    {
        _suppressSearch = true;
        SearchText = result.Name;
        _suppressSearch = false;

        IsResultsOpen = false;
        ResetResults();

        _detailsCts?.Cancel();
        var cts = _detailsCts = new CancellationTokenSource();
        try
        {
            SetLoadedDetails(await LoadDetailsWithCatalogFallbackAsync(result.AppId, cts.Token));
        }
        catch (OperationCanceledException) { }
        catch { SetLoadedDetails(null); }
    }

    /// <summary>Click a featured-strip card → load that game's details (same path as a search result).</summary>
    [RelayCommand]
    private async Task SelectFeaturedAsync(FeaturedItem item)
    {
        if (item is null) return;
        _suppressSearch = true;
        SearchText = item.Name;
        _suppressSearch = false;

        IsResultsOpen = false;
        ResetResults();

        _detailsCts?.Cancel();
        var cts = _detailsCts = new CancellationTokenSource();
        try
        {
            SetLoadedDetails(await LoadDetailsWithCatalogFallbackAsync(item.AppId, cts.Token));
        }
        catch (OperationCanceledException) { }
        catch { SetLoadedDetails(null); }
    }

    /// <summary>Fetch the Steam featured strips once (top sellers + new releases). Best-effort: on failure
    /// the collections stay empty and the strips simply don't render. Steam hardware (Deck, Index, …) is
    /// filtered out via the hardware blacklist.</summary>
    public async Task LoadFeaturedAsync()
    {
        if (TopSellers.Count > 0 || NewReleases.Count > 0) return; // already loaded
        await _hardware.EnsureFreshAsync(); // make sure the blacklist is current before filtering
        var (top, fresh) = await _api.GetFeaturedAsync();
        foreach (var i in top)
            if (!_hardware.IsBlacklisted(i.Id)) TopSellers.Add(new FeaturedItem(i.Id, i.Name, i.LargeCapsuleImage));
        foreach (var i in fresh)
            if (!_hardware.IsBlacklisted(i.Id)) NewReleases.Add(new FeaturedItem(i.Id, i.Name, i.LargeCapsuleImage));
        OnPropertyChanged(nameof(HasTopSellers));
        OnPropertyChanged(nameof(HasNewReleases));
        OnPropertyChanged(nameof(ShowFeatured));
    }

    [RelayCommand]
    private void CloseResults() => IsResultsOpen = false;

    // ── Fetch (sources or DLC info, depending on app type) ─────────

    private bool CanFetch() => HasDetails && !IsChecking;

    [RelayCommand(CanExecute = nameof(CanFetch))]
    private async Task FetchAsync()
    {
        if (Details is null) return;

        // Register parent link before unlock check if DLC metadata already identifies its base game.
        if (Details.IsDlc && int.TryParse(Details.BaseAppId, out int knownBaseId) && knownBaseId > 0)
            _catalog.RegisterParentDlcLinks(knownBaseId, [(int)Details.AppId]);

        if (!EnsureGameUnlocked(Details.AppId, Details.Name, Details.IsDlc, onUnlocked: FetchAsync))
            return;

        // DLC info is login-only; manifest source checking is public (guests allowed).
        if (Details.IsDlc && await PromptSignInIfGuestAsync(Resources.Strings.Add_SignIn_Dlc)) return;
        ResetResults();
        IsChecking = true;
        try
        {
            if (Details.IsDlc)
            {
                if (Details.BaseAppId is null)
                {
                    Error = Resources.Strings.Add_Err_BaseGame;
                    return;
                }
                DlcInfo = await _api.GetDlcInfoAsync(Details.AppId.ToString(), Details.BaseAppId);
                if (int.TryParse(Details.BaseAppId, out int baseId) && baseId > 0)
                    _catalog.RegisterParentDlcLinks(baseId, [(int)Details.AppId]);

                DlcDepots.Clear();
                // Included depots first, then missing: mirrors the website ordering
                foreach (var d in DlcInfo?.Depots.OrderByDescending(d => d.Included) ?? Enumerable.Empty<DlcDepot>())
                    DlcDepots.Add(d);
            }
            else
            {
                _ = RegisterLiveSteamDlcsForBaseGameAsync(Details.AppId);

                var statuses = await _api.CheckSourcesAsync(Details.AppId.ToString());

                // The manifest backend no longer reports the Hubcap/Morrenus source. Synthesize it
                // ourselves from a direct Hubcap status check (or show it locked if no key is set).
                await AddHubcapSourceAsync(statuses, Details.AppId.ToString());

                // Premium (key-gated) sources first, like the website
                foreach (var (name, status) in statuses.OrderByDescending(kv => SourceMeta.Get(kv.Key).RequiresUserKey ? 1 : 0))
                    Sources.Add(new SourceRowViewModel(this, name, status));

                await ApplyHubcapStateAsync();

                if (FastFetch)
                {
                    var best = Sources.FirstOrDefault(s => s.CanDownload);
                    if (best is null)
                    {
                        Error = Resources.Strings.Add_FastFetch_NoSource;
                        return;
                    }
                    _fastFetchSource = best.DisplayName;
                    await DownloadFromSourceAsync(best);
                }
                else
                {
                    SourcesLoaded = true;
                    await RefreshStandardUsageAsync();
                }
            }
        }
        catch (ApiException ex)
        {
            Error = ex.Message;
        }
        catch (Exception)
        {
            Error = Resources.Strings.Add_Err_Generic;
        }
        finally
        {
            IsChecking = false;
        }
    }

    /// <summary>The Hubcap source name as the website/source-meta keys it.</summary>
    private const string HubcapSourceName = "Sadie (Morrenus)";

    /// <summary>
    /// Inject the Hubcap row into the source-status map. The manifest backend no longer returns it, so
    /// availability comes from a direct Hubcap status check using the user's own key. With no key we still
    /// surface the row (as "available") so it shows up locked with the "needs a key" hint.
    /// </summary>
    private async Task AddHubcapSourceAsync(Dictionary<string, string> statuses, string appid)
    {
        string? key = _settings.HubcapApiKey;
        if (string.IsNullOrEmpty(key))
        {
            // No key → we genuinely can't check (the status endpoint needs the key). Mark it "unknown"
            // so the row shows up locked with the "needs a key" hint and NO misleading availability badge.
            statuses[HubcapSourceName] = "unknown";
            return;
        }

        var status = await _hubcap.CheckStatusAsync(key, appid);
        statuses[HubcapSourceName] = status?.ManifestFileExists == true ? "available" : "unavailable";
    }

    private async Task ApplyHubcapStateAsync()
    {
        var keyRows = Sources.Where(s => s.NeedsKey).ToList();
        if (keyRows.Count == 0) return;

        // No key configured → lock the premium rows (the row shows the "needs Hubcap key" hint).
        string? key = _settings.HubcapApiKey;
        if (string.IsNullOrEmpty(key))
        {
            foreach (var row in keyRows) row.IsLocked = true;
            return;
        }

        var stats = await _hubcap.GetStatsAsync(key);
        foreach (var row in keyRows)
        {
            row.IsLocked = stats?.CanMakeRequests != true;
            if (stats is not null)
                row.StatsText = $"{stats.DailyUsage}/{stats.DailyLimit}";
        }
    }

    /// <summary>
    /// Refresh the standard "X/25" daily usage badge on every non-Hubcap source row (those count
    /// toward the lua.tools daily limit; Hubcap sources show their own X/800 instead). Signed-in only.
    /// </summary>
    public async Task RefreshStandardUsageAsync()
    {
        var standardRows = Sources.Where(s => !s.NeedsKey).ToList();
        if (standardRows.Count == 0) return;
        if (_auth.IsGuest) return;

        var usageTask = _api.GetStandardUsageAsync();
        var supporterTask = _api.GetSupporterStatusAsync();
        await Task.WhenAll(usageTask, supporterTask);

        var usage = usageTask.Result;
        bool isSupporter = supporterTask.Result?.IsSupporter == true;

        foreach (var row in standardRows)
        {
            row.IsSupporter = isSupporter;
            if (usage is null) continue;
            row.StatsText = isSupporter
                ? $"{usage.Used} / {Resources.Strings.Add_Unlimited}"
                : $"{usage.Used}/{usage.Limit}";
        }
    }

    // ── Downloads ───────────────────────────────────────────────────

    /// <summary>
    /// Base-game manifest zip. Builds a job and hands it to the shared queue; the download, the
    /// overwrite confirmation and the install all happen there.
    /// </summary>
    /// <remarks>
    /// Returns as soon as the item is queued, so several games can be added back to back. The old
    /// "one at a time" behaviour came from a <c>Sources.Any(s =&gt; s.IsDownloading)</c> gate; duplicate
    /// suppression is now the queue's DedupeKey, and the queue's concurrency cap (default 1) decides
    /// how many actually run at once.
    /// </remarks>
    public async Task<DownloadItem?> DownloadFromSourceAsync(SourceRowViewModel source)
    {
        if (Details is null) return null;
        if (!EnsureGameUnlocked(Details.AppId, Details.Name, Details.IsDlc, onUnlocked: () => DownloadFromSourceAsync(source)))
            return null;

        // Hubcap downloads use the user's OWN key and never touch lua.tools, so a guest with a key
        // configured can download without signing in. Every other source still needs a lua.tools account.
        bool hubcapWithKey = source.NeedsKey && !string.IsNullOrEmpty(_settings.HubcapApiKey);
        if (!hubcapWithKey && await PromptSignInIfGuestAsync(Resources.Strings.Add_SignIn_Download)) return null;

        Error = null;
        LastDownload = null;
        InstallStatus = null;

        // Captured now, not read from Details later: once the download is backgrounded the user can load
        // a different game before the confirmation appears, and the dialog must still name THIS one.
        long appId = Details.AppId;
        string gameName = Details.Name;
        bool needsKey = source.NeedsKey;

        var job = _jobs.CreateManifestJob(
            appId, gameName, source.Name, needsKey,
            // Silent/headless installs have no surfaced window to confirm on, so they skip the gate.
            confirm: _silentInstall ? null : (file, _, ct) => ConfirmOverwriteAsync(file, appId, gameName, ct),
            onFinished: (item, result) => OnManifestFinished(item, result, needsKey),
            onReveal: () => NavigateToGame?.Invoke(appId));

        var queued = _queue.Enqueue(job);
        source.QueueItem = queued;
        _lastEnqueued = queued;
        return queued;
    }

    /// <summary>DLC lua: download and install silently (it's just an unlock, no confirm).</summary>
    [RelayCommand]
    private async Task GenerateDlcAsync()
    {
        if (Details?.BaseAppId is null) return;
        if (int.TryParse(Details.BaseAppId, out int baseId) && baseId > 0)
            _catalog.RegisterParentDlcLinks(baseId, [(int)Details.AppId]);

        if (!EnsureGameUnlocked(Details.AppId, Details.Name, isDlc: true, onUnlocked: GenerateDlcAsync))
            return;

        if (await PromptSignInIfGuestAsync(Resources.Strings.Add_SignIn_Download)) return;

        Error = null;
        LastDownload = null;
        InstallStatus = null;

        long appId = Details.AppId;
        var job = _jobs.CreateDlcJob(
            appId, Details.BaseAppId, Details.Name,
            onFinished: (item, result) => OnManifestFinished(item, result, needsKey: false),
            onReveal: () => NavigateToGame?.Invoke(appId));

        DlcQueueItem = _lastEnqueued = _queue.Enqueue(job);
    }

    /// <summary>
    /// Terminal callback for a manifest/DLC job: drive the install banner and refresh the usage badge.
    /// Runs on the dispatcher.
    /// </summary>
    private void OnManifestFinished(DownloadItem item, JobResult? result, bool needsKey)
    {
        _installedAppId = item.AppId; // the banner's "Reveal" target, even after the search is cleared

        if (result is null)
        {
            // Cancelled, or failed before the install phase. item.Message already holds the reason.
            if (item.Status == DownloadStatus.Failed) Error = item.Message;
            else { InstallStatus = item.Message; InstallFailed = false; }
        }
        else
        {
            InstallFailed = !result.Ok;
            InstallStatus = result.Message;
            if (result.Ok && _fastFetchSource is not null)
            {
                InstallStatus += " " + string.Format(Resources.Strings.Add_FastFetch_Via, _fastFetchSource);
                _fastFetchSource = null;
            }
        }

        // Usage just changed: Hubcap against the key's own quota, everything else against the 25/day.
        _ = needsKey ? ApplyHubcapStateAsync() : RefreshStandardUsageAsync();
    }

    // ── Install + overwrite confirm ─────────────────────────────────

    /// <summary>
    /// The queue's confirmation gate for a manifest whose lua is already installed: show the
    /// before/after diff overlay and block until the user answers. True installs, false discards.
    /// </summary>
    /// <remarks>
    /// <para>Called by <see cref="DownloadQueue"/> from a background thread, so everything here marshals
    /// to the dispatcher. While this is awaited the item has already released its concurrency slot, so
    /// an overlay the user ignores delays only its own install.</para>
    ///
    /// <para><paramref name="appId"/> and <paramref name="gameName"/> are passed in rather than read
    /// from <c>Details</c>: the user can load a different game while this download is in flight, and the
    /// overlay must describe the game that was actually downloaded.</para>
    ///
    /// <para>Only one overlay can be open at a time (there is a single set of overlay properties), so
    /// concurrent confirmations queue behind <c>_confirmGate</c>.</para>
    /// </remarks>
    private async Task<bool> ConfirmOverwriteAsync(
        DownloadedFile file, long appId, string gameName, CancellationToken ct)
    {
        // No existing lua → nothing to confirm against, install straight away.
        string? existing = _installer.ReadInstalledLua(appId);
        if (existing is null) return true;

        await _confirmGate.WaitAsync(ct);
        try
        {
            var oldLua = LuaFileParser.Parse(existing, appId);
            var newLua = ExtractLuaFromZip(file.FilePath, appId);
            if (newLua is null) return true; // can't diff (bare lua / unreadable zip) → just install

            var diff = LuaFileParser.Diff(oldLua, newLua);
            var tcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);

            await App.Current.Dispatcher.InvokeAsync(async () =>
            {
                // Names from caches + one steamcmd call (cached per app) → real names, sizes, OS, language.
                await _appList.EnsureLoadedAsync();
                _depotsById = await BuildDepotLookupAsync(appId);
                DiffAdded = diff.Added.Select(ToDiffRow).ToList();
                DiffRemoved = diff.Removed.Select(ToDiffRow).ToList();
                ConfirmTitle = string.Format(Resources.Strings.Add_Confirm_Replace, gameName);
                ConfirmNoChanges = diff.HasChanges ? null : Resources.Strings.Add_Confirm_NoChanges;
                _pendingConfirm = tcs;
                IsConfirmingOverwrite = true;

                // Lazily resolve any DLC rows still showing a bare id via appdetails, then rebuild.
                var unnamed = diff.Added.Concat(diff.Removed)
                    .Where(e => DiffDisplayName(e) is null)
                    .Select(e => e.Id).Distinct().ToList();
                if (unnamed.Count > 0)
                {
                    await Parallel.ForEachAsync(unnamed, new ParallelOptions { MaxDegreeOfParallelism = 4 },
                        async (id, _) => await _appInfo.ResolveAsync(id));
                    if (IsConfirmingOverwrite && ReferenceEquals(_pendingConfirm, tcs))
                    {
                        DiffAdded = diff.Added.Select(ToDiffRow).ToList();
                        DiffRemoved = diff.Removed.Select(ToDiffRow).ToList();
                    }
                }
            });

            // Cancelling the download while the overlay is open closes it and declines.
            await using var reg = ct.Register(() => tcs.TrySetResult(false));
            bool answer = await tcs.Task;

            await App.Current.Dispatcher.InvokeAsync(() =>
            {
                if (ReferenceEquals(_pendingConfirm, tcs))
                {
                    _pendingConfirm = null;
                    IsConfirmingOverwrite = false;
                }
            });
            return answer;
        }
        finally
        {
            _confirmGate.Release();
        }
    }

    [RelayCommand]
    private void ConfirmOverwrite()
    {
        IsConfirmingOverwrite = false;
        _pendingConfirm?.TrySetResult(true);
    }

    [RelayCommand]
    private void CancelOverwrite()
    {
        IsConfirmingOverwrite = false;
        _pendingConfirm?.TrySetResult(false);
    }

    /// <summary>Fetch the app's depots from steamcmd (cached) and index by depot id + dlcappid.</summary>
    private async Task<IReadOnlyDictionary<long, ContentDepot>> BuildDepotLookupAsync(long appId)
    {
        var map = new Dictionary<long, ContentDepot>();
        var info = await _depotInfo.GetAsync(appId);
        if (info is null) return map;
        foreach (var d in info.Depots)
        {
            map[d.Id] = d;
            if (d.DlcAppId is { } dlc) map[dlc] = d;
        }
        return map;
    }

    /// <summary>Real Steam name for a lua entry (DLC name from caches, or lua comment); null if unknown.</summary>
    private string? DiffDisplayName(LuaEntry e)
    {
        var d = _depotsById.GetValueOrDefault(e.Id);
        if (d?.DlcAppId is { } dlc)
        {
            string? steamName = _appList.GetName(dlc) ?? _appInfo.GetCached(dlc)?.Name;
            if (steamName is not null) return steamName;
        }
        return _appList.GetName(e.Id) ?? _appInfo.GetCached(e.Id)?.Name ?? e.Comment;
    }

    /// <summary>Enriched diff row: real name + "id · size · OS · lang" + DLC/SHARED chip + SteamDB link.</summary>
    private DiffRow ToDiffRow(LuaEntry e)
    {
        var d = _depotsById.GetValueOrDefault(e.Id);
        bool isDlc = d?.IsDlc ?? false;
        bool isShared = d?.IsShared ?? false;

        string title = DiffDisplayName(e)
            ?? (isDlc ? string.Format(Resources.Strings.Manage_DlcName, d!.DlcAppId)
                : isShared ? Resources.Strings.Manage_SharedDepot
                : e.HasKey ? Resources.Strings.Manage_Depot
                : string.Format(Resources.Strings.Manage_DlcName, e.Id));

        var meta = new List<string> { e.Id.ToString() };
        if (d is { Size: > 0 }) meta.Add(FormatSize(d.Size));
        if (!string.IsNullOrWhiteSpace(d?.Os)) meta.Add(PrettyOs(d!.Os!));
        if (!string.IsNullOrWhiteSpace(d?.Language)) meta.Add(d!.Language!);

        string url = d?.DlcAppId is { } dlcId
            ? $"https://steamdb.info/app/{dlcId}/"
            : $"https://steamdb.info/depot/{e.Id}/";

        return new DiffRow(title, string.Join("  ·  ", meta), isDlc, isShared, url);
    }

    [RelayCommand]
    private static void OpenSteamDb(DiffRow row) => SteamService.OpenUrl(row.SteamDbUrl);

    private static string FormatSize(long bytes)
    {
        if (bytes <= 0) return "";
        double gb = bytes / 1024d / 1024d / 1024d;
        if (gb >= 1) return $"{gb:0.##} GB";
        return $"{bytes / 1024d / 1024d:0.#} MB";
    }

    private static string PrettyOs(string os) => os switch
    {
        "windows" => "Windows",
        "macos" or "macosx" => "macOS",
        "linux" => "Linux",
        _ => os
    };

    /// <summary>Extract the .lua from a manifest zip and parse it (without installing). A bare-lua
    /// download (no zip wrapper) is parsed directly so the overwrite-diff still works for those sources.</summary>
    private static LuaContents? ExtractLuaFromZip(string zipPath, long appId)
    {
        try
        {
            // bare .lua → parse as-is. Same byte sniff the install path uses.
            if (!ManifestJobFactory.IsZip(zipPath)) return LuaFileParser.Parse(zipPath, appId);

            using var archive = System.IO.Compression.ZipFile.OpenRead(zipPath);
            var luaEntry = archive.Entries.FirstOrDefault(e =>
                e.Name.EndsWith(".lua", StringComparison.OrdinalIgnoreCase));
            if (luaEntry is null) return null;

            string tmp = Path.Combine(Path.GetTempPath(), $"luatools_diff_{appId}_{Guid.NewGuid():N}.lua");
            luaEntry.ExtractToFile(tmp, overwrite: true);
            try { return LuaFileParser.Parse(tmp, appId); }
            finally { try { File.Delete(tmp); } catch { /* temp cleanup best-effort */ } }
        }
        catch { return null; }
    }

    /// <summary>The install banner's "Reveal" → open this game in the Manage detail view.</summary>
    [RelayCommand]
    private void RevealInstalled()
    {
        if ((_installedAppId ?? Details?.AppId) is { } appId) NavigateToGame?.Invoke(appId);
    }

    // ── Helpers ─────────────────────────────────────────────────────

    private void ResetResults()
    {
        Sources.Clear();
        SourcesLoaded = false;
        DlcInfo = null;
        DlcDepots.Clear();
        Error = null;
        LastDownload = null;
        _fastFetchSource = null;
    }

    /// <summary>
    /// Extract an appid from a Steam/SteamDB store URL (…/app/&lt;id&gt;), or from a bare number of 5+
    /// digits. Short numbers go through normal title search instead. Game titles like "007", "500"
    /// or "1942" are numbers too. Tradeoff: very old games with short appids (e.g. 500 = Left 4 Dead)
    /// won't auto-resolve from a bare number and must be searched or pasted as a URL.
    /// </summary>
    private static string? ExtractAppId(string input)
    {
        string trimmed = input.Trim();
        if (Regex.IsMatch(trimmed, @"^\d{5,}$")) return trimmed;
        var m = Regex.Match(trimmed, @"/app/(\d+)", RegexOptions.IgnoreCase);
        return m.Success ? m.Groups[1].Value : null;
    }
}
