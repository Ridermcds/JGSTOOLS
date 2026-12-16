using System.ComponentModel;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using LuaToolsGui.Services;
using LuaToolsGui.Services.Downloads;

namespace LuaToolsGui.ViewModels;

/// <summary>Live contextual workflow stage displayed in the guided action banner.</summary>
public enum GuidanceStage
{
    NeedsDiscordLogin,
    SelectGame,
    GameSelectedReadyToInstall,
    DownloadingData,
    InstallingToSteam,
    NeedsSteamRestart,
    Completed,
}

/// <summary>Visual state of a single node in the 4-step install progress timeline.</summary>
public enum TimelineStepState
{
    Pending,
    Active,
    Completed,
}

/// <summary>Snapshot of live app workflow state consumed by <see cref="WorkflowGuidanceViewModel"/>.</summary>
internal readonly record struct WorkflowSnapshot(
    bool IsGuest,
    long? SelectedAppId,
    string? SelectedGameName,
    bool IsSelectedGameUnlocked,
    bool IsChecking,
    bool HasSources,
    DownloadStatus? ActiveDownloadStatus,
    string? ActiveDownloadTitle,
    double ActiveDownloadPercent,
    bool ActiveDownloadIndeterminate);

/// <summary>
/// State-driven ViewModel for the Dynamic Contextual Action Banner right above the main workspace.
/// Listens to real-time Discord auth, game selection, download queue, LuaInstaller, and Steam restart
/// events and renders natural Indonesian guidance plus a live 4-step progress timeline:
/// Mengunduh Data -> Memasang ke Steam -> Restart Steam -> Selesai.
/// </summary>
public partial class WorkflowGuidanceViewModel : ObservableObject, IDisposable
{
    private readonly AuthService? _auth;
    private readonly DownloadViewModel? _download;
    private readonly DownloadQueue? _queue;
    private readonly LuaInstaller? _luaInstaller;
    private readonly Func<WorkflowSnapshot> _snapshotProvider;

    private DownloadItem? _trackedItem;
    private bool _isSigningIn;
    private bool _isRestartingSteam;
    private bool _pendingSteamRestart;
    private bool _completedAfterRestart;
    private long? _lastInstalledAppId;
    private string? _lastInstalledGameName;
    private bool _disposed;

    // ── Quick-action callbacks wired by App / MainWindow ─────────────
    public Func<Task>? RequestSignIn { get; set; }
    public Action? RequestOpenSearch { get; set; }
    public Action? RequestOpenDownloads { get; set; }
    public Func<Task>? RequestInstallSelected { get; set; }
    public Func<Task>? RequestRestartSteam { get; set; }
    public Action? RequestStartAnotherGame { get; set; }

    // ── Observable Banner State ──────────────────────────────────────
    [ObservableProperty] private GuidanceStage _stage = GuidanceStage.NeedsDiscordLogin;

    /// <summary>Increments whenever <see cref="Stage"/> transitions so the View can replay a subtle entrance animation.</summary>
    [ObservableProperty] private int _stageVersion;

    [ObservableProperty] private string _stageTag = "LANGKAH 1";
    [ObservableProperty] private string _title = "Hubungkan Akun Discord";
    [ObservableProperty] private string _description = "Masuk dengan Discord untuk mengakses katalog game, mengunduh manifest, dan memasang game ke Steam.";
    [ObservableProperty] private string? _actionLabel = "Masuk dengan Discord";
    [ObservableProperty] private bool _isBusy;
    [ObservableProperty] private bool _showTimeline;
    [ObservableProperty] private bool _showDownloadProgress;
    [ObservableProperty] private bool _isDownloadIndeterminate = true;
    [ObservableProperty] private double _downloadPercent;

    // ── 4-Step Visual Timeline (Mengunduh Data -> Memasang ke Steam -> Restart Steam -> Selesai) ──
    [ObservableProperty] private TimelineStepState _step1State = TimelineStepState.Pending;
    [ObservableProperty] private TimelineStepState _step2State = TimelineStepState.Pending;
    [ObservableProperty] private TimelineStepState _step3State = TimelineStepState.Pending;
    [ObservableProperty] private TimelineStepState _step4State = TimelineStepState.Pending;

    [ObservableProperty] private bool _connector1Filled;
    [ObservableProperty] private bool _connector2Filled;
    [ObservableProperty] private bool _connector3Filled;

    public bool ShowActionButton => !string.IsNullOrWhiteSpace(ActionLabel);

    partial void OnActionLabelChanged(string? value) => OnPropertyChanged(nameof(ShowActionButton));

    public WorkflowGuidanceViewModel(
        AuthService auth,
        DownloadViewModel download,
        DownloadQueue queue,
        LuaInstaller luaInstaller)
    {
        _auth = auth;
        _download = download;
        _queue = queue;
        _luaInstaller = luaInstaller;
        _snapshotProvider = CaptureLiveSnapshot;

        _auth.AuthStateChanged += OnAuthStateChanged;
        _download.PropertyChanged += OnDownloadViewModelPropertyChanged;
        _queue.StateChanged += OnQueueStateChanged;
        _luaInstaller.Installed += OnLuaInstalled;

        Refresh();
    }

    internal WorkflowGuidanceViewModel(Func<WorkflowSnapshot> snapshotProvider)
    {
        _snapshotProvider = snapshotProvider;
        Refresh();
    }

    private WorkflowSnapshot CaptureLiveSnapshot()
    {
        var activeItem = _queue?.Items.FirstOrDefault(i => i.IsActive);
        AttachTrackedItem(activeItem);

        return new WorkflowSnapshot(
            IsGuest: _auth?.IsGuest ?? true,
            SelectedAppId: _download?.Details?.AppId,
            SelectedGameName: _download?.Details?.Name,
            IsSelectedGameUnlocked: _download?.IsSelectedGameUnlocked ?? false,
            IsChecking: _download?.IsChecking ?? false,
            HasSources: _download?.HasSources ?? false,
            ActiveDownloadStatus: activeItem?.Status,
            ActiveDownloadTitle: activeItem?.Title,
            ActiveDownloadPercent: activeItem?.Percent ?? 0,
            ActiveDownloadIndeterminate: activeItem?.IsIndeterminate ?? true);
    }

    public void SyncSigningIn(bool isSigningIn)
    {
        Dispatch(() =>
        {
            _isSigningIn = isSigningIn;
            RefreshCore();
        });
    }

    public void SyncRestartingSteam(bool isRestarting)
    {
        Dispatch(() =>
        {
            _isRestartingSteam = isRestarting;
            RefreshCore();
        });
    }

    /// <summary>Call after Steam has been started or restarted so a pending install moves from Restart Steam -> Selesai.</summary>
    public void NotifySteamRestarted()
    {
        Dispatch(() =>
        {
            if (_pendingSteamRestart)
            {
                _pendingSteamRestart = false;
                _completedAfterRestart = true;
                RefreshCore();
            }
        });
    }

    /// <summary>Forces a state re-evaluation (safe to call from any thread).</summary>
    public void Refresh() => Dispatch(RefreshCore);

    /// <summary>Notifies that a game install completed so the timeline transitions to Restart Steam.</summary>
    internal void NotifyInstallCompleted(long appId, string? gameName = null)
    {
        Dispatch(() =>
        {
            _lastInstalledAppId = appId;
            if (!string.IsNullOrWhiteSpace(gameName))
                _lastInstalledGameName = gameName;
            else if (_download?.Details is { } d && d.AppId == appId)
                _lastInstalledGameName = d.Name;
            else if (_trackedItem is { } t && t.AppId == appId)
                _lastInstalledGameName = t.Title;
            else if (string.IsNullOrWhiteSpace(_lastInstalledGameName))
                _lastInstalledGameName = $"App {appId}";

            _pendingSteamRestart = true;
            _completedAfterRestart = false;
            RefreshCore();
        });
    }

    private void OnAuthStateChanged() => Dispatch(RefreshCore);

    private void OnDownloadViewModelPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName is nameof(DownloadViewModel.Details)
            or nameof(DownloadViewModel.IsChecking)
            or nameof(DownloadViewModel.SourcesLoaded)
            or nameof(DownloadViewModel.InstallStatus)
            or nameof(DownloadViewModel.InstallFailed)
            or nameof(DownloadViewModel.IsSelectedGameUnlocked))
        {
            Dispatch(() =>
            {
                if (e.PropertyName == nameof(DownloadViewModel.Details) && _download?.Details is { } details)
                {
                    if (_lastInstalledAppId != details.AppId)
                    {
                        _pendingSteamRestart = false;
                        _completedAfterRestart = false;
                    }
                }
                else if (e.PropertyName == nameof(DownloadViewModel.InstallStatus)
                         && _download is { HasInstallResult: true, InstallFailed: false })
                {
                    _pendingSteamRestart = true;
                    _completedAfterRestart = false;
                    if (_download.Details is { } d)
                    {
                        _lastInstalledAppId = d.AppId;
                        _lastInstalledGameName = d.Name;
                    }
                }
                RefreshCore();
            });
        }
    }

    private void OnQueueStateChanged() => Dispatch(RefreshCore);

    private void OnTrackedItemPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName is nameof(DownloadItem.Status)
            or nameof(DownloadItem.Percent)
            or nameof(DownloadItem.IsIndeterminate))
        {
            Dispatch(RefreshCore);
        }
    }

    private void OnLuaInstalled(long appId) => NotifyInstallCompleted(appId);

    private void AttachTrackedItem(DownloadItem? item)
    {
        if (ReferenceEquals(_trackedItem, item)) return;
        if (_trackedItem is not null)
            _trackedItem.PropertyChanged -= OnTrackedItemPropertyChanged;
        _trackedItem = item;
        if (_trackedItem is not null)
            _trackedItem.PropertyChanged += OnTrackedItemPropertyChanged;
    }

    private void RefreshCore()
    {
        var snap = _snapshotProvider();

        if (snap.SelectedAppId is { } selectedId
            && _lastInstalledAppId is { } lastId
            && selectedId != lastId
            && snap.ActiveDownloadStatus is null)
        {
            _pendingSteamRestart = false;
            _completedAfterRestart = false;
        }

        GuidanceStage nextStage;
        string tag;
        string title;
        string desc;
        string? action;
        bool busy = false;
        bool showTimeline = false;
        bool showProgress = false;
        bool indeterminate = true;
        double percent = 0;

        if (snap.ActiveDownloadStatus == DownloadStatus.Installing)
        {
            string activeTitle = snap.ActiveDownloadTitle ?? snap.SelectedGameName ?? "Game";
            nextStage = GuidanceStage.InstallingToSteam;
            tag = "MEMASANG";
            title = $"Memasang {activeTitle} ke Steam...";
            desc = "Menyalin file .lua dan manifest ke folder Steam kamu. Mohon tunggu sebentar.";
            action = null;
            busy = true;
            showTimeline = true;
        }
        else if (snap.ActiveDownloadStatus is { } activeStatus)
        {
            string activeTitle = snap.ActiveDownloadTitle ?? snap.SelectedGameName ?? "Game";
            nextStage = GuidanceStage.DownloadingData;
            tag = "MENGUNDUH";
            busy = activeStatus != DownloadStatus.AwaitingConfirmation;
            showTimeline = true;
            showProgress = activeStatus is DownloadStatus.Downloading or DownloadStatus.Verifying;
            indeterminate = snap.ActiveDownloadIndeterminate;
            percent = Math.Clamp(snap.ActiveDownloadPercent, 0, 100);

            if (activeStatus == DownloadStatus.AwaitingConfirmation)
            {
                title = $"Konfirmasi Pemasangan: {activeTitle}";
                desc = "Data manifest siap! Konfirmasi perubahan file di layar Tambah Game untuk melanjutkan pemasangan.";
                action = "Buka Konfirmasi";
            }
            else
            {
                title = $"Mengunduh Data: {activeTitle}";
                desc = !indeterminate && percent > 0
                    ? $"Sedang mengunduh file manifest dari server ({percent:0}%)..."
                    : "Sedang mengunduh data manifest dari server...";
                action = "Lihat Unduhan";
            }
        }
        else if (snap.IsChecking)
        {
            string gameName = snap.SelectedGameName ?? "game pilihanmu";
            nextStage = GuidanceStage.DownloadingData;
            tag = "MEMERIKSA";
            title = $"Menyiapkan Data: {gameName}";
            desc = "Sedang memeriksa sumber manifest yang tersedia di server...";
            action = null;
            busy = true;
            showTimeline = true;
            showProgress = true;
            indeterminate = true;
        }
        else if (_pendingSteamRestart)
        {
            string gameName = _lastInstalledGameName ?? snap.SelectedGameName ?? "Game";
            nextStage = GuidanceStage.NeedsSteamRestart;
            tag = "TAHAP AKHIR";
            title = _isRestartingSteam
                ? "Sedang Memulai Ulang Steam..."
                : $"Berhasil Dipasang! Restart Steam untuk {gameName}";
            desc = _isRestartingSteam
                ? "Menutup dan membuka kembali Steam agar game langsung terbaca di Library..."
                : "File game sudah masuk ke Steam. Klik Restart Steam agar game langsung muncul di Library Steam kamu.";
            action = _isRestartingSteam ? null : "Restart Steam";
            busy = _isRestartingSteam;
            showTimeline = true;
        }
        else if (_completedAfterRestart)
        {
            string gameName = _lastInstalledGameName ?? "Game pilihanmu";
            nextStage = GuidanceStage.Completed;
            tag = "SELESAI";
            title = $"Selesai! {gameName} Siap Dimainkan";
            desc = "Steam sudah dimulai ulang. Buka Library Steam kamu untuk mengunduh & memainkan game, atau pasang game lainnya.";
            action = "Cari Game Lain";
            showTimeline = true;
        }
        else if (snap.IsGuest)
        {
            nextStage = GuidanceStage.NeedsDiscordLogin;
            tag = "LANGKAH 1";
            title = _isSigningIn
                ? "Menunggu Login Discord di Browser..."
                : "Hubungkan Akun Discord Kamu";
            desc = _isSigningIn
                ? "Selesaikan otorisasi di browser yang terbuka. Aplikasi akan otomatis siap begitu login berhasil."
                : "Login Discord dulu agar kamu bisa mengunduh manifest dan mengaktifkan game langsung ke Steam.";
            action = _isSigningIn ? null : "Masuk Discord";
            busy = _isSigningIn;
        }
        else if (snap.SelectedAppId is not null)
        {
            string selectedName = snap.SelectedGameName ?? $"App {snap.SelectedAppId}";
            nextStage = GuidanceStage.GameSelectedReadyToInstall;
            tag = "SIAP PASANG";
            title = $"Game Dipilih: {selectedName}";
            if (!snap.IsSelectedGameUnlocked)
            {
                desc = "Game ini masih terkunci. Klik Pasang Sekarang untuk memasukkan kode redeem, lalu lanjut pemasangan ke Steam.";
                action = "Buka & Pasang";
            }
            else if (snap.HasSources)
            {
                desc = "Sumber manifest sudah muncul! Pilih salah satu tombol Unduh di bawah untuk mulai mengunduh dan memasang ke Steam.";
                action = "Lihat Sumber";
            }
            else
            {
                desc = "Klik tombol Pasang / Ambil untuk mulai mengunduh data manifest dan memasangnya otomatis ke Steam.";
                action = "Pasang Sekarang";
            }
            showTimeline = true;
        }
        else
        {
            nextStage = GuidanceStage.SelectGame;
            tag = "LANGKAH 2";
            title = "Akun Terhubung! Sekarang Cari Game di Katalog";
            desc = "Ketik judul game Steam atau tempel link halaman Steam di kotak pencarian untuk mulai memasang.";
            action = "Cari Game";
        }

        ApplyTimeline(nextStage);

        bool stageChanged = Stage != nextStage;
        Stage = nextStage;
        StageTag = tag;
        Title = title;
        Description = desc;
        ActionLabel = action;
        IsBusy = busy;
        ShowTimeline = showTimeline;
        ShowDownloadProgress = showProgress;
        IsDownloadIndeterminate = indeterminate;
        DownloadPercent = percent;

        if (stageChanged)
            StageVersion++;
    }

    private void ApplyTimeline(GuidanceStage stage)
    {
        (Step1State, Step2State, Step3State, Step4State) = stage switch
        {
            GuidanceStage.GameSelectedReadyToInstall =>
                (TimelineStepState.Pending, TimelineStepState.Pending, TimelineStepState.Pending, TimelineStepState.Pending),
            GuidanceStage.DownloadingData =>
                (TimelineStepState.Active, TimelineStepState.Pending, TimelineStepState.Pending, TimelineStepState.Pending),
            GuidanceStage.InstallingToSteam =>
                (TimelineStepState.Completed, TimelineStepState.Active, TimelineStepState.Pending, TimelineStepState.Pending),
            GuidanceStage.NeedsSteamRestart =>
                (TimelineStepState.Completed, TimelineStepState.Completed, TimelineStepState.Active, TimelineStepState.Pending),
            GuidanceStage.Completed =>
                (TimelineStepState.Completed, TimelineStepState.Completed, TimelineStepState.Completed, TimelineStepState.Completed),
            _ =>
                (TimelineStepState.Pending, TimelineStepState.Pending, TimelineStepState.Pending, TimelineStepState.Pending),
        };

        Connector1Filled = Step1State == TimelineStepState.Completed;
        Connector2Filled = Step2State == TimelineStepState.Completed;
        Connector3Filled = Step3State == TimelineStepState.Completed;
    }

    [RelayCommand]
    private async Task ExecutePrimaryActionAsync()
    {
        switch (Stage)
        {
            case GuidanceStage.NeedsDiscordLogin:
                if (RequestSignIn is not null)
                    await RequestSignIn();
                break;

            case GuidanceStage.SelectGame:
                RequestOpenSearch?.Invoke();
                break;

            case GuidanceStage.GameSelectedReadyToInstall:
                if (RequestInstallSelected is not null)
                    await RequestInstallSelected();
                break;

            case GuidanceStage.DownloadingData:
                if (_trackedItem?.Status == DownloadStatus.AwaitingConfirmation)
                    RequestOpenSearch?.Invoke();
                else
                    RequestOpenDownloads?.Invoke();
                break;

            case GuidanceStage.NeedsSteamRestart:
                if (RequestRestartSteam is not null)
                    await RequestRestartSteam();
                break;

            case GuidanceStage.Completed:
                _completedAfterRestart = false;
                _pendingSteamRestart = false;
                RefreshCore();
                RequestStartAnotherGame?.Invoke();
                break;
        }
    }

    private static void Dispatch(Action action)
    {
        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is not null && !dispatcher.CheckAccess())
            dispatcher.InvokeAsync(action);
        else
            action();
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        if (_auth is not null) _auth.AuthStateChanged -= OnAuthStateChanged;
        if (_download is not null) _download.PropertyChanged -= OnDownloadViewModelPropertyChanged;
        if (_queue is not null) _queue.StateChanged -= OnQueueStateChanged;
        if (_luaInstaller is not null) _luaInstaller.Installed -= OnLuaInstalled;
        AttachTrackedItem(null);
    }
}
