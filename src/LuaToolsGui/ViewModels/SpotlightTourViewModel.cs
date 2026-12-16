using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using LuaToolsGui.Services;

namespace LuaToolsGui.ViewModels;

/// <summary>The 4 live interactive coachmark targets in order.</summary>
public enum SpotlightStep
{
    DiscordLogin = 0,
    GameSearch = 1,
    InstallGame = 2,
    SteamRestartStatus = 3,
}

/// <summary>Observable state of one progress dot in the coachmark card.</summary>
public partial class TourStepDot : ObservableObject
{
    public int Index { get; }
    public string Label { get; }

    [ObservableProperty] private bool _isCurrent;
    [ObservableProperty] private bool _isCompleted;

    public TourStepDot(int index, string label)
    {
        Index = index;
        Label = label;
    }
}

/// <summary>
/// State-driven Interactive Spotlight Coachmark Tour (4 real in-app targets):
///   1. Real Discord Login button/panel
///   2. Real Game Search / Catalog input
///   3. Real Install / Activate Game button
///   4. Real Steam Restart / Status indicator
/// Automatically progresses when the user completes the real action, persists <c>onboarding_done</c>,
/// and suspends cleanly whenever an in-page modal (Redeem / Overwrite) opens.
/// </summary>
public partial class SpotlightTourViewModel : ObservableObject, IDisposable
{
    private readonly AuthService? _auth;
    private readonly DownloadViewModel? _download;
    private readonly LuaInstaller? _luaInstaller;
    private readonly CacheService? _cache;
    private readonly ToastService _toast;

    private readonly Func<bool> _getSignedIn;
    private readonly Func<(long AppId, string Name)?> _getSelectedGame;
    private readonly Func<bool> _getHasSources;
    private readonly Func<bool> _getCanGenerateDlc;
    private readonly Func<bool> _getModalOpen;
    private readonly Func<bool> _getIsChecking;
    private readonly Func<bool> _getOnboardingDone;
    private readonly Action<bool> _setOnboardingDone;

    private bool _wasSignedInWhenEnteringStep1;
    private long? _initialAppIdWhenEnteringStep2;
    private bool _steamRunningHint;
    private bool _disposed;

    // ── View / Navigation Hooks wired by App / MainWindow ────────────
    public Action? RequestNavigateToAdd { get; set; }
    public Action? RequestFocusSearchBox { get; set; }
    public Action? RequestBringInstallIntoView { get; set; }
    public Action? RequestRecalculateSpotlight { get; set; }

    public ObservableCollection<TourStepDot> StepDots { get; } =
    [
        new(0, "Discord"),
        new(1, "Cari Game"),
        new(2, "Pasang"),
        new(3, "Steam"),
    ];

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsOverlayVisible))]
    private bool _isOpen;

    /// <summary>Temporarily hides the spotlight scrim while an in-page modal (e.g. Redeem Code or Overwrite Confirm)
    /// is open so the user can interact with that modal unobstructed.</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsOverlayVisible))]
    private bool _isSuspendedForModal;

    public bool IsOverlayVisible => IsOpen && !IsSuspendedForModal;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(StepNumber))]
    [NotifyPropertyChangedFor(nameof(StepCounterText))]
    [NotifyPropertyChangedFor(nameof(StepBadgeText))]
    [NotifyPropertyChangedFor(nameof(AdvanceButtonText))]
    private SpotlightStep _currentStep = SpotlightStep.DiscordLogin;

    public int StepNumber => (int)CurrentStep + 1;
    public int TotalSteps => 4;
    public string StepCounterText => $"{StepNumber}/{TotalSteps}";
    public string StepBadgeText => $"Tur Interaktif · {StepNumber}/{TotalSteps}";
    public string AdvanceButtonText => CurrentStep == SpotlightStep.SteamRestartStatus ? "Selesai" : "Lanjut";

    [ObservableProperty] private string _title = "";
    [ObservableProperty] private string _description = "";
    [ObservableProperty] private string _actionHint = "";
    [ObservableProperty] private bool _isCurrentStepSatisfied;
    [ObservableProperty] private bool _isProcessingAction;

    public SpotlightTourViewModel(
        AuthService auth,
        DownloadViewModel download,
        LuaInstaller luaInstaller,
        CacheService cache,
        ToastService toast)
        : this(
            toast: toast,
            getSignedIn: () => auth.IsSignedIn,
            getSelectedGame: () => download.Details is { } d ? (d.AppId, d.Name) : null,
            getHasSources: () => download.HasSources,
            getCanGenerateDlc: () => download.HasDlcInfo && download.CanGenerateDlc,
            getModalOpen: () => download.IsRedeemModalOpen || download.IsConfirmingOverwrite,
            getIsChecking: () => download.IsChecking,
            getOnboardingDone: () => cache.OnboardingDone,
            setOnboardingDone: done =>
            {
                cache.OnboardingDone = done;
                if (done) cache.OnboardingComplete = true;
            })
    {
        _auth = auth;
        _download = download;
        _luaInstaller = luaInstaller;
        _cache = cache;

        _auth.AuthStateChanged += OnAuthStateChanged;
        _download.PropertyChanged += OnDownloadViewModelPropertyChanged;
        _luaInstaller.Installed += OnLuaInstalled;
    }

    internal SpotlightTourViewModel(
        ToastService toast,
        Func<bool> getSignedIn,
        Func<(long AppId, string Name)?> getSelectedGame,
        Func<bool> getHasSources,
        Func<bool> getCanGenerateDlc,
        Func<bool> getModalOpen,
        Func<bool> getIsChecking,
        Func<bool> getOnboardingDone,
        Action<bool> setOnboardingDone)
    {
        _toast = toast;
        _getSignedIn = getSignedIn;
        _getSelectedGame = getSelectedGame;
        _getHasSources = getHasSources;
        _getCanGenerateDlc = getCanGenerateDlc;
        _getModalOpen = getModalOpen;
        _getIsChecking = getIsChecking;
        _getOnboardingDone = getOnboardingDone;
        _setOnboardingDone = setOnboardingDone;

        ApplyStepPresentation();
    }

    /// <summary>Auto-launch the interactive spotlight tour on first run (when <c>onboarding_done</c> is false).</summary>
    public void StartFirstRunIfNeeded()
    {
        if (_getOnboardingDone()) return;
        StartTour();
    }

    /// <summary>Launch or replay the interactive spotlight tour from Step 1 (called by "? Tur Interaktif").</summary>
    [RelayCommand]
    public void StartTour()
    {
        Dispatch(() =>
        {
            _wasSignedInWhenEnteringStep1 = _getSignedIn();
            _initialAppIdWhenEnteringStep2 = _getSelectedGame()?.AppId;
            IsSuspendedForModal = _getModalOpen();
            IsOpen = true;
            EnterStep(SpotlightStep.DiscordLogin);
        });
    }

    /// <summary>Dismiss the tour immediately and persist <c>onboarding_done</c>.</summary>
    [RelayCommand]
    public void SkipTour()
    {
        Dispatch(() =>
        {
            MarkOnboardingDone();
            IsOpen = false;
            IsSuspendedForModal = false;
        });
    }

    /// <summary>Manual progression fallback (or finish on Step 4) so replaying users are never stuck.</summary>
    [RelayCommand]
    public void NextOrFinish()
    {
        Dispatch(() =>
        {
            if (!IsOpen) return;

            if (CurrentStep == SpotlightStep.SteamRestartStatus)
            {
                CompleteTour(showToast: true);
                return;
            }

            EnterStep((SpotlightStep)((int)CurrentStep + 1));
        });
    }

    /// <summary>Jump directly to a specific step (e.g. clicking a step progress dot).</summary>
    [RelayCommand]
    public void JumpToStep(int index)
    {
        Dispatch(() =>
        {
            if (!IsOpen || index < 0 || index >= TotalSteps) return;
            EnterStep((SpotlightStep)index);
        });
    }

    /// <summary>Called when Steam running status changes so Step 4's guidance reflects live Steam state.</summary>
    public void SyncSteamRunning(bool isRunning)
    {
        Dispatch(() =>
        {
            _steamRunningHint = isRunning;
            if (IsOpen && CurrentStep == SpotlightStep.SteamRestartStatus)
                ApplyStepPresentation();
        });
    }

    /// <summary>Called when user starts or restarts Steam. Automatically completes Step 4.</summary>
    public void NotifySteamActionCompleted()
    {
        Dispatch(() =>
        {
            if (IsOpen && CurrentStep == SpotlightStep.SteamRestartStatus)
                CompleteTour(showToast: true);
        });
    }

    /// <summary>Called while Discord browser OAuth is waiting so Step 1 shows live progress feedback.</summary>
    public void SyncSigningIn(bool isSigningIn)
    {
        Dispatch(() =>
        {
            if (IsOpen && CurrentStep == SpotlightStep.DiscordLogin)
            {
                IsProcessingAction = isSigningIn;
                ApplyStepPresentation();
                RequestRecalculateSpotlight?.Invoke();
            }
        });
    }

    internal void NotifyAuthStateChanged() => OnAuthStateChanged();

    internal void NotifyGameSelectionChanged()
    {
        Dispatch(() =>
        {
            if (!IsOpen) return;
            if (CurrentStep == SpotlightStep.GameSearch
                && _getSelectedGame() is { } picked
                && picked.AppId != _initialAppIdWhenEnteringStep2)
            {
                EnterStep(SpotlightStep.InstallGame);
                return;
            }
            ApplyStepPresentation();
            RequestRecalculateSpotlight?.Invoke();
        });
    }

    internal void NotifyGameInstalled(long appId) => OnLuaInstalled(appId);

    internal void NotifyModalStateChanged()
    {
        Dispatch(() =>
        {
            if (!IsOpen) return;
            IsSuspendedForModal = _getModalOpen();
            if (!IsSuspendedForModal)
                RequestRecalculateSpotlight?.Invoke();
        });
    }

    private void EnterStep(SpotlightStep step)
    {
        CurrentStep = step;
        IsProcessingAction = false;

        if (step == SpotlightStep.DiscordLogin)
            _wasSignedInWhenEnteringStep1 = _getSignedIn();
        else if (step == SpotlightStep.GameSearch)
            _initialAppIdWhenEnteringStep2 = _getSelectedGame()?.AppId;

        ApplyStepPresentation();

        // Navigate and ensure the real target widget is visible before calculating the cutout.
        if (step == SpotlightStep.GameSearch)
        {
            RequestNavigateToAdd?.Invoke();
            RequestFocusSearchBox?.Invoke();
        }
        else if (step == SpotlightStep.InstallGame)
        {
            RequestNavigateToAdd?.Invoke();
            RequestBringInstallIntoView?.Invoke();
        }

        RequestRecalculateSpotlight?.Invoke();
    }

    private void CompleteTour(bool showToast)
    {
        MarkOnboardingDone();
        IsOpen = false;
        IsSuspendedForModal = false;
        if (showToast)
            _toast.Show("Tur Interaktif Selesai", "Semua langkah selesai! Kamu siap memakai Project B Unlocker.");
    }

    private void MarkOnboardingDone() => _setOnboardingDone(true);

    private void OnAuthStateChanged()
    {
        Dispatch(() =>
        {
            if (!IsOpen) return;

            if (CurrentStep == SpotlightStep.DiscordLogin)
            {
                if (_getSignedIn() && !_wasSignedInWhenEnteringStep1)
                {
                    // User just completed real Discord sign-in -> auto-advance to Step 2!
                    _toast.Show("Discord Terhubung", "Login berhasil! Sekarang lanjut ke pencarian katalog game.");
                    EnterStep(SpotlightStep.GameSearch);
                    return;
                }

                ApplyStepPresentation();
                RequestRecalculateSpotlight?.Invoke();
            }
        });
    }

    private void OnDownloadViewModelPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        Dispatch(() =>
        {
            if (!IsOpen) return;

            // Suspend spotlight scrim whenever an in-page modal is open so user can type/click inside it.
            if (e.PropertyName is nameof(DownloadViewModel.IsRedeemModalOpen)
                or nameof(DownloadViewModel.IsConfirmingOverwrite))
            {
                IsSuspendedForModal = _getModalOpen();
                if (!IsSuspendedForModal)
                    RequestRecalculateSpotlight?.Invoke();
                return;
            }

            if (CurrentStep == SpotlightStep.GameSearch)
            {
                if (e.PropertyName == nameof(DownloadViewModel.Details)
                    && _getSelectedGame() is { } picked
                    && picked.AppId != _initialAppIdWhenEnteringStep2)
                {
                    // User just picked a real game -> auto-advance to Step 3!
                    EnterStep(SpotlightStep.InstallGame);
                    return;
                }

                if (e.PropertyName is nameof(DownloadViewModel.IsResultsOpen) or nameof(DownloadViewModel.SearchText))
                {
                    ApplyStepPresentation();
                    RequestRecalculateSpotlight?.Invoke();
                }
            }
            else if (CurrentStep == SpotlightStep.InstallGame)
            {
                if (e.PropertyName == nameof(DownloadViewModel.InstallStatus)
                    && _download is { HasInstallResult: true, InstallFailed: false })
                {
                    EnterStep(SpotlightStep.SteamRestartStatus);
                    return;
                }

                if (e.PropertyName is nameof(DownloadViewModel.Details)
                    or nameof(DownloadViewModel.IsChecking)
                    or nameof(DownloadViewModel.SourcesLoaded)
                    or nameof(DownloadViewModel.DlcInfo))
                {
                    IsProcessingAction = _getIsChecking();
                    ApplyStepPresentation();
                    RequestBringInstallIntoView?.Invoke();
                    RequestRecalculateSpotlight?.Invoke();
                }
            }
        });
    }

    private void OnLuaInstalled(long appId)
    {
        Dispatch(() =>
        {
            if (IsOpen && CurrentStep == SpotlightStep.InstallGame)
                EnterStep(SpotlightStep.SteamRestartStatus);
        });
    }

    private void ApplyStepPresentation()
    {
        for (int i = 0; i < StepDots.Count; i++)
        {
            StepDots[i].IsCurrent = i == (int)CurrentStep;
            StepDots[i].IsCompleted = i < (int)CurrentStep;
        }

        var selectedGame = _getSelectedGame();

        switch (CurrentStep)
        {
            case SpotlightStep.DiscordLogin:
                Title = "Hubungkan Akun Discord";
                if (_getSignedIn())
                {
                    IsCurrentStepSatisfied = true;
                    Description = "Akun Discord kamu sudah terhubung dan aktif! Klik Lanjut untuk mencoba pencarian game di katalog.";
                    ActionHint = "✓ Sesi Discord sudah aktif";
                }
                else if (IsProcessingAction)
                {
                    IsCurrentStepSatisfied = false;
                    Description = "Browser sudah terbuka — selesaikan login Discord di sana. Tur akan otomatis lanjut setelah terhubung.";
                    ActionHint = "Menunggu konfirmasi dari browser...";
                }
                else
                {
                    IsCurrentStepSatisfied = false;
                    Description = "Klik tombol Masuk dengan Discord yang disorot ini untuk menghubungkan akunmu. Login diperlukan sebelum mengunduh manifest.";
                    ActionHint = "Otomatis lanjut begitu login Discord selesai";
                }
                break;

            case SpotlightStep.GameSearch:
                Title = "Cari Game di Katalog";
                if (selectedGame is { } alreadySelected)
                {
                    IsCurrentStepSatisfied = true;
                    Description = $"Game \"{alreadySelected.Name}\" sudah dipilih! Kamu bisa ketik judul lain di kotak pencarian, atau klik Lanjut ke tombol pasang.";
                    ActionHint = "✓ Game siap dipasang";
                }
                else
                {
                    IsCurrentStepSatisfied = false;
                    Description = "Ketik nama game Steam favoritmu (atau tempel link Steam) di kotak pencarian ini, lalu klik salah satu hasil yang muncul.";
                    ActionHint = "Otomatis lanjut setelah kamu memilih game";
                }
                break;

            case SpotlightStep.InstallGame:
                Title = "Pasang & Aktifkan Game";
                if (selectedGame is null)
                {
                    IsCurrentStepSatisfied = false;
                    Description = "Pilih satu game terlebih dahulu di kotak pencarian di atas — tombol Ambil / Pasang akan langsung aktif dan disorot di sini.";
                    ActionHint = "Ketik & pilih game dulu untuk memunculkan tombol pasang";
                }
                else if (_getHasSources())
                {
                    IsCurrentStepSatisfied = false;
                    Description = "Daftar sumber manifest sudah muncul! Klik tombol Unduh pada sumber yang tersedia untuk mulai memasang ke Steam.";
                    ActionHint = "Otomatis lanjut setelah pemasangan selesai";
                }
                else if (_getCanGenerateDlc())
                {
                    IsCurrentStepSatisfied = false;
                    Description = "Klik tombol Unduh .lua di bawah ini untuk langsung memasang aktivasi DLC ke folder Steam kamu.";
                    ActionHint = "Otomatis lanjut setelah pemasangan selesai";
                }
                else
                {
                    IsCurrentStepSatisfied = false;
                    Description = $"Klik tombol Ambil / Pasang untuk \"{selectedGame.Value.Name}\" guna mengunduh manifest dan memasangnya langsung ke Steam.";
                    ActionHint = IsProcessingAction
                        ? "Sedang memeriksa & memproses pemasangan..."
                        : "Otomatis lanjut setelah game berhasil dipasang";
                }
                break;

            case SpotlightStep.SteamRestartStatus:
                Title = "Restart & Status Steam";
                IsCurrentStepSatisfied = false;
                Description = _steamRunningHint
                    ? "Langkah terakhir! Setelah memasang game, klik Mulai Ulang Steam ini (atau pill Steam di header) supaya game baru langsung muncul di Library Steam."
                    : "Steam terdeteksi belum aktif. Klik indikator Mulai Ulang Steam ini (atau pill Steam di header) untuk menyalakan Steam agar game langsung terbaca.";
                ActionHint = "Klik tombol yang disorot atau tekan Selesai";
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
        if (_luaInstaller is not null) _luaInstaller.Installed -= OnLuaInstalled;
    }
}
