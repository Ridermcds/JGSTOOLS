using System.IO;
using System.Windows;
using System.Windows.Threading;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using LuaToolsGui.Services;
using Microsoft.Win32;

namespace LuaToolsGui.ViewModels;

/// <summary>Visual severity level for each header system-readiness pill.</summary>
public enum ReadinessLevel
{
    Ready,
    Warning,
    Error,
    Busy,
}

/// <summary>
/// Real-time system readiness state and 1-click auto-fix actions for the header pills:
/// Steam Client, Discord Session, and Target Folder. All filesystem/process checks run off
/// the UI thread so polling and fixes never stall Discord auth or downloads.
/// </summary>
public partial class SystemReadinessViewModel : ObservableObject, IDisposable
{
    private readonly SteamService? _steam;
    private readonly SettingsService? _settings;
    private readonly AuthService? _auth;
    private readonly UnlockerService? _unlocker;
    private readonly ToastService _toast;

    // Injectable probes/actions for deterministic headless unit tests.
    private readonly Func<bool> _probeSteamRunning;
    private readonly Func<bool> _probeSteamValid;
    private readonly Func<string?> _probeEffectivePath;
    private readonly Func<string?> _probeStPlugInDir;
    private readonly Func<string?, bool> _probeDirExists;
    private readonly Func<bool> _probeDiscordSignedIn;
    private readonly Func<string?> _probeDiscordDisplayName;
    private readonly Func<bool> _startSteamAction;
    private readonly Func<string?, string?> _pickFolderAction;
    private readonly Action<string> _saveSteamPathOverride;
    private readonly Action<string> _createDirAction;
    private readonly Action _ensureLuaPathRegistered;
    private readonly Func<string?, bool> _openInExplorerAction;

    private DispatcherTimer? _pollTimer;
    private int _refreshing;
    private bool _disposed;

    // ── Callbacks wired by App / MainWindow ──────────────────────────
    /// <summary>Focuses and highlights the real Discord Login button in the sidebar.</summary>
    public Action? RequestFocusDiscordLogin { get; set; }

    /// <summary>Navigates to Settings (Account section) when Discord is already connected.</summary>
    public Action? RequestOpenSettings { get; set; }

    /// <summary>Triggers the app's async Restart Steam command.</summary>
    public Func<Task>? RequestRestartSteam { get; set; }

    /// <summary>Notifies other ViewModels (Settings, Home) when the Steam folder changes.</summary>
    public Action? OnSteamPathChanged { get; set; }

    /// <summary>Raised when Steam is started or restarted successfully (used by Tour + Guidance Banner).</summary>
    public event Action? SteamActionCompleted;

    // ── Steam Client Pill ────────────────────────────────────────────
    [ObservableProperty] private ReadinessLevel _steamLevel = ReadinessLevel.Warning;
    [ObservableProperty] private bool _isSteamRunning;
    [ObservableProperty] private bool _isSteamPathValid;
    [ObservableProperty] private bool _isFixingSteam;
    [ObservableProperty] private string _steamLabel = "Steam: Memeriksa...";
    [ObservableProperty] private string? _steamActionTag;
    [ObservableProperty] private string _steamTooltip = "Memeriksa status Steam Client...";

    // ── Discord Session Pill ─────────────────────────────────────────
    [ObservableProperty] private ReadinessLevel _discordLevel = ReadinessLevel.Warning;
    [ObservableProperty] private bool _isDiscordSignedIn;
    [ObservableProperty] private bool _isConnectingDiscord;
    [ObservableProperty] private string _discordLabel = "Discord: Belum Login";
    [ObservableProperty] private string? _discordActionTag = "Masuk";
    [ObservableProperty] private string _discordTooltip = "Klik untuk fokus ke tombol Masuk dengan Discord.";

    // ── Target Folder Pill ───────────────────────────────────────────
    [ObservableProperty] private ReadinessLevel _folderLevel = ReadinessLevel.Warning;
    [ObservableProperty] private bool _isFolderReady;
    [ObservableProperty] private bool _isFixingFolder;
    [ObservableProperty] private string _folderLabel = "Folder: Memeriksa...";
    [ObservableProperty] private string? _folderActionTag;
    [ObservableProperty] private string _folderTooltip = "Memeriksa folder target Steam...";

    public SystemReadinessViewModel(
        SteamService steam,
        SettingsService settings,
        AuthService auth,
        UnlockerService unlocker,
        ToastService toast)
        : this(steam, settings, auth, unlocker, toast,
            probeSteamRunning: SteamService.IsSteamRunning,
            probeSteamValid: () => steam.IsValid,
            probeEffectivePath: () => steam.EffectivePath,
            probeStPlugInDir: () => steam.StPlugInDir,
            probeDirExists: p => !string.IsNullOrWhiteSpace(p) && Directory.Exists(p),
            probeDiscordSignedIn: () => auth.IsSignedIn,
            probeDiscordDisplayName: () => auth.DisplayName,
            startSteamAction: () => steam.StartSteam(),
            pickFolderAction: OpenSteamFolderPicker,
            saveSteamPathOverride: p => settings.SteamPathOverride = p,
            createDirAction: p => Directory.CreateDirectory(p),
            ensureLuaPathRegistered: () => unlocker.EnsureLuaPathRegistered(),
            openInExplorerAction: SteamService.ShowInExplorer)
    {
    }

    internal SystemReadinessViewModel(
        SteamService? steam,
        SettingsService? settings,
        AuthService? auth,
        UnlockerService? unlocker,
        ToastService toast,
        Func<bool> probeSteamRunning,
        Func<bool> probeSteamValid,
        Func<string?> probeEffectivePath,
        Func<string?> probeStPlugInDir,
        Func<string?, bool> probeDirExists,
        Func<bool> probeDiscordSignedIn,
        Func<string?> probeDiscordDisplayName,
        Func<bool> startSteamAction,
        Func<string?, string?> pickFolderAction,
        Action<string> saveSteamPathOverride,
        Action<string> createDirAction,
        Action ensureLuaPathRegistered,
        Func<string?, bool> openInExplorerAction)
    {
        _steam = steam;
        _settings = settings;
        _auth = auth;
        _unlocker = unlocker;
        _toast = toast;
        _probeSteamRunning = probeSteamRunning;
        _probeSteamValid = probeSteamValid;
        _probeEffectivePath = probeEffectivePath;
        _probeStPlugInDir = probeStPlugInDir;
        _probeDirExists = probeDirExists;
        _probeDiscordSignedIn = probeDiscordSignedIn;
        _probeDiscordDisplayName = probeDiscordDisplayName;
        _startSteamAction = startSteamAction;
        _pickFolderAction = pickFolderAction;
        _saveSteamPathOverride = saveSteamPathOverride;
        _createDirAction = createDirAction;
        _ensureLuaPathRegistered = ensureLuaPathRegistered;
        _openInExplorerAction = openInExplorerAction;

        if (_auth is not null)
            _auth.AuthStateChanged += OnAuthStateChanged;
        UpdateDiscordState();
    }

    /// <summary>Start lightweight periodic Steam/folder status polling (UI-safe, runs checks on ThreadPool).</summary>
    public void StartMonitoring()
    {
        if (_disposed) return;
        _ = RefreshAsync();

        if (_pollTimer is not null) return;
        _pollTimer = new DispatcherTimer(DispatcherPriority.Background)
        {
            Interval = TimeSpan.FromSeconds(3.5),
        };
        _pollTimer.Tick += (_, _) => _ = RefreshAsync();
        _pollTimer.Start();
    }

    public void StopMonitoring()
    {
        if (_pollTimer is null) return;
        _pollTimer.Stop();
        _pollTimer = null;
    }

    /// <summary>Syncs the live "signing in via browser" state from MainViewModel.</summary>
    public void SyncSigningIn(bool isSigningIn)
    {
        Dispatch(() =>
        {
            IsConnectingDiscord = isSigningIn;
            UpdateDiscordState();
        });
    }

    /// <summary>Marks Steam as busy while MainViewModel runs an async restart.</summary>
    public void SyncRestartingSteam(bool isRestarting)
    {
        Dispatch(() =>
        {
            IsFixingSteam = isRestarting;
            if (isRestarting)
            {
                SteamLevel = ReadinessLevel.Busy;
                SteamLabel = "Merestart Steam...";
                SteamActionTag = null;
            }
            else
            {
                _ = RefreshAsync();
            }
        });
    }

    /// <summary>Re-evaluates Steam process, Steam install path, and stplug-in folder off the UI thread.</summary>
    public async Task RefreshAsync()
    {
        if (_disposed || Interlocked.CompareExchange(ref _refreshing, 1, 0) != 0)
            return;

        try
        {
            var snapshot = await Task.Run(() =>
            {
                bool running = SafeCall(_probeSteamRunning, false);
                bool valid = SafeCall(_probeSteamValid, false);
                string? steamPath = SafeCall(_probeEffectivePath, null);
                string? stPlugIn = SafeCall(_probeStPlugInDir, null);
                bool stPlugInExists = valid && SafeCall(() => _probeDirExists(stPlugIn), false);
                return (running, valid, steamPath, stPlugIn, stPlugInExists);
            });

            Dispatch(() =>
            {
                IsSteamRunning = snapshot.running;
                IsSteamPathValid = snapshot.valid;
                IsFolderReady = snapshot.valid && snapshot.stPlugInExists;

                if (!IsFixingSteam)
                    ApplySteamPresentation(snapshot.running, snapshot.valid, snapshot.steamPath);

                if (!IsFixingFolder)
                    ApplyFolderPresentation(snapshot.valid, snapshot.stPlugInExists, snapshot.steamPath, snapshot.stPlugIn);

                UpdateDiscordState();
            });
        }
        finally
        {
            Interlocked.Exchange(ref _refreshing, 0);
        }
    }

    private void ApplySteamPresentation(bool running, bool valid, string? steamPath)
    {
        if (!valid)
        {
            SteamLevel = ReadinessLevel.Error;
            SteamLabel = "Steam: Tidak Ditemukan";
            SteamActionTag = "Pilih";
            SteamTooltip = "Instalasi Steam belum terdeteksi. Klik untuk memilih folder Steam (yang berisi steam.exe).";
        }
        else if (!running)
        {
            SteamLevel = ReadinessLevel.Warning;
            SteamLabel = "Steam: Belum Jalan";
            SteamActionTag = "Jalankan";
            SteamTooltip = $"Steam Client belum aktif ({steamPath}). Klik untuk langsung menjalankan Steam.";
        }
        else
        {
            SteamLevel = ReadinessLevel.Ready;
            SteamLabel = "Steam: Aktif";
            SteamActionTag = null;
            SteamTooltip = "Steam Client sedang berjalan. Klik jika ingin memulai ulang Steam setelah memasang game.";
        }
    }

    private void ApplyFolderPresentation(bool valid, bool stPlugInExists, string? steamPath, string? stPlugInDir)
    {
        if (!valid)
        {
            FolderLevel = ReadinessLevel.Error;
            FolderLabel = "Folder Target: Belum Diatur";
            FolderActionTag = "Pilih";
            FolderTooltip = "Folder instalasi Steam belum valid. Klik untuk memilih folder Steam secara manual.";
        }
        else if (!stPlugInExists)
        {
            FolderLevel = ReadinessLevel.Warning;
            FolderLabel = "Folder Target: Siapkan";
            FolderActionTag = "Buat";
            FolderTooltip = $"Folder Steam ditemukan ({steamPath}), tapi folder config\\stplug-in belum ada. Klik untuk membuat otomatis.";
        }
        else
        {
            FolderLevel = ReadinessLevel.Ready;
            FolderLabel = "Folder Target: Siap";
            FolderActionTag = null;
            FolderTooltip = $"Folder target siap: {stPlugInDir}\nKlik untuk membuka folder di File Explorer.";
        }
    }

    private void OnAuthStateChanged() => Dispatch(UpdateDiscordState);

    internal void UpdateDiscordState()
    {
        bool signedIn = _probeDiscordSignedIn();
        IsDiscordSignedIn = signedIn;

        if (IsConnectingDiscord)
        {
            DiscordLevel = ReadinessLevel.Busy;
            DiscordLabel = "Discord: Menunggu Browser...";
            DiscordActionTag = null;
            DiscordTooltip = "Selesaikan otorisasi Discord di tab browser yang terbuka.";
        }
        else if (signedIn)
        {
            string? name = _probeDiscordDisplayName()?.Trim();
            string shortName = string.IsNullOrWhiteSpace(name)
                ? "Aktif"
                : name.Length > 14 ? name[..13] + "…" : name;

            DiscordLevel = ReadinessLevel.Ready;
            DiscordLabel = $"Discord: {shortName}";
            DiscordActionTag = null;
            DiscordTooltip = string.IsNullOrWhiteSpace(name)
                ? "Sesi Discord terhubung. Klik untuk melihat info akun di Pengaturan."
                : $"Masuk sebagai {name}. Klik untuk melihat info akun di Pengaturan.";
        }
        else
        {
            DiscordLevel = ReadinessLevel.Warning;
            DiscordLabel = "Discord: Belum Login";
            DiscordActionTag = "Masuk";
            DiscordTooltip = "Sesi Discord belum aktif. Klik untuk menyorot & fokus ke tombol Masuk dengan Discord.";
        }
    }

    // ── 1-Click Auto-Fix Commands ────────────────────────────────────

    /// <summary>1-Click Auto-Fix for the Steam Client pill: launch Steam, pick folder if missing, or restart if running.</summary>
    [RelayCommand]
    private async Task FixSteamAsync()
    {
        if (IsFixingSteam) return;

        if (!IsSteamPathValid)
        {
            await PickSteamFolderAsync(launchAfterValid: true);
            return;
        }

        if (!IsSteamRunning)
        {
            IsFixingSteam = true;
            SteamLevel = ReadinessLevel.Busy;
            SteamLabel = "Menjalankan Steam...";
            SteamActionTag = null;

            bool started = false;
            try
            {
                started = await Task.Run(_startSteamAction);
                if (started)
                {
                    // Wait briefly off the UI thread so the badge turns green right as Steam spins up.
                    for (int i = 0; i < 12; i++)
                    {
                        await Task.Delay(450);
                        if (await Task.Run(_probeSteamRunning))
                            break;
                    }
                }
            }
            finally
            {
                IsFixingSteam = false;
            }

            await RefreshAsync();
            if (started)
            {
                _toast.Show("Steam Client", "Steam berhasil dijalankan!");
                SteamActionCompleted?.Invoke();
            }
            else
            {
                _toast.Show("Steam Client", "Gagal menjalankan Steam. Coba pilih ulang folder Steam di Target Folder.", error: true);
            }
            return;
        }

        // Steam is already running: offer the standard Restart Steam flow.
        if (RequestRestartSteam is not null)
            await RequestRestartSteam();
    }

    /// <summary>1-Click Auto-Fix for the Discord Session pill: focus &amp; highlight the real Discord login button.</summary>
    [RelayCommand]
    private void FixDiscord()
    {
        if (IsConnectingDiscord)
        {
            _toast.Show("Sesi Discord", "Proses login Discord sedang berlangsung. Selesaikan di browser kamu.");
            return;
        }

        if (IsDiscordSignedIn)
        {
            RequestOpenSettings?.Invoke();
            _toast.Show("Sesi Discord", "Akun Discord sudah terhubung dan siap digunakan.");
            return;
        }

        RequestFocusDiscordLogin?.Invoke();
        _toast.Show("Sesi Discord", "Klik tombol 'Masuk dengan Discord' yang disorot di kiri bawah untuk login.");
    }

    /// <summary>1-Click Auto-Fix for the Target Folder pill: open folder picker, create stplug-in, or reveal in Explorer.</summary>
    [RelayCommand]
    private async Task FixFolderAsync()
    {
        if (IsFixingFolder) return;

        if (!IsSteamPathValid)
        {
            await PickSteamFolderAsync(launchAfterValid: false);
            return;
        }

        string? stPlugIn = _probeStPlugInDir();
        bool exists = _probeDirExists(stPlugIn);
        if (!exists && !string.IsNullOrWhiteSpace(stPlugIn))
        {
            IsFixingFolder = true;
            FolderLevel = ReadinessLevel.Busy;
            FolderLabel = "Menyiapkan Folder...";
            FolderActionTag = null;
            try
            {
                await Task.Run(() =>
                {
                    _createDirAction(stPlugIn);
                    _ensureLuaPathRegistered();
                });
                _toast.Show("Folder Target", "Folder config\\stplug-in berhasil dibuat dan siap digunakan!");
            }
            catch (Exception ex)
            {
                _toast.Show("Folder Target", $"Gagal menyiapkan folder target: {ex.Message}", error: true);
            }
            finally
            {
                IsFixingFolder = false;
            }
            await RefreshAsync();
            return;
        }

        // Already ready: reveal target folder in Explorer with visual feedback.
        if (!string.IsNullOrWhiteSpace(stPlugIn) && _openInExplorerAction(stPlugIn))
            _toast.Show("Folder Target", $"Membuka folder target: {stPlugIn}");
        else
            await PickSteamFolderAsync(launchAfterValid: false);
    }

    private async Task PickSteamFolderAsync(bool launchAfterValid)
    {
        string? initial = _probeEffectivePath();
        string? chosen = _pickFolderAction(initial);
        if (string.IsNullOrWhiteSpace(chosen)) return;

        IsFixingFolder = true;
        FolderLevel = ReadinessLevel.Busy;
        FolderLabel = "Memverifikasi Folder...";
        FolderActionTag = null;

        bool validExe = false;
        try
        {
            _saveSteamPathOverride(chosen);
            validExe = await Task.Run(() =>
            {
                bool ok = _probeSteamValid();
                if (ok)
                {
                    string? stPlugIn = _probeStPlugInDir();
                    if (!string.IsNullOrWhiteSpace(stPlugIn) && !_probeDirExists(stPlugIn))
                    {
                        try { _createDirAction(stPlugIn); } catch { /* best effort */ }
                    }
                    _ensureLuaPathRegistered();
                }
                return ok;
            });
        }
        finally
        {
            IsFixingFolder = false;
        }

        OnSteamPathChanged?.Invoke();
        await RefreshAsync();

        if (!validExe)
        {
            _toast.Show("Folder Steam Tidak Valid",
                "Folder yang dipilih tidak berisi steam.exe. Pilih folder instalasi utama Steam.", error: true);
            return;
        }

        _toast.Show("Folder Steam Terdeteksi", $"Folder Steam diatur ke: {chosen}");

        if (launchAfterValid && !IsSteamRunning)
            await FixSteamAsync();
    }

    private static string? OpenSteamFolderPicker(string? initialPath)
    {
        string initial = !string.IsNullOrWhiteSpace(initialPath) && Directory.Exists(initialPath)
            ? initialPath
            : "";

        var dialog = new OpenFolderDialog
        {
            Title = "Pilih Folder Instalasi Steam (berisi steam.exe)",
            InitialDirectory = initial,
        };
        return dialog.ShowDialog() == true ? dialog.FolderName : null;
    }

    private static T SafeCall<T>(Func<T> fn, T fallback)
    {
        try { return fn(); }
        catch { return fallback; }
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
        StopMonitoring();
        if (_auth is not null)
            _auth.AuthStateChanged -= OnAuthStateChanged;
    }
}
