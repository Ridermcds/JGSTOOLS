using System.ComponentModel;
using System.Reflection;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using LuaToolsGui.Services;

namespace LuaToolsGui.ViewModels;

public partial class MainViewModel : ObservableObject
{
    private readonly AuthService _auth;
    private readonly SteamService _steam;
    private readonly ToastService _toast;

    /// <summary>Legacy onboarding VM kept registered for compatibility.</summary>
    public OnboardingViewModel Onboarding { get; }

    /// <summary>Header system readiness pills (Steam Client, Discord Session, Target Folder) with 1-click auto-fix.</summary>
    public SystemReadinessViewModel Readiness { get; }

    /// <summary>Dynamic contextual action banner and live 4-step workflow progress timeline.</summary>
    public WorkflowGuidanceViewModel Guidance { get; }

    /// <summary>Interactive 4-step spotlight coachmark tour rendered over the live window.</summary>
    public SpotlightTourViewModel Tour { get; }

    /// <summary>App version shown in the nav pane footer, e.g. "v1.0.1". Read from the assembly.</summary>
    public string VersionLabel { get; } = $"v{ReadVersion()}";

    private static string ReadVersion()
    {
        // InformationalVersion carries the csproj <Version> (may have a "+commit" suffix. Trim it).
        var info = Assembly.GetExecutingAssembly()
            .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
        var ver = info ?? Assembly.GetExecutingAssembly().GetName().Version?.ToString() ?? "?";
        int plus = ver.IndexOf('+');
        return plus >= 0 ? ver[..plus] : ver;
    }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsRealUser))]
    [NotifyPropertyChangedFor(nameof(FooterStatus))]
    private bool _isGuest = true;

    public bool IsRealUser => !IsGuest;

    /// <summary>Bottom-of-pane line: version plus auth state. No username shown (privacy).</summary>
    public string FooterStatus => $"{VersionLabel} · {(IsGuest ? Resources.Strings.Nav_Footer_Guest : Resources.Strings.Nav_Footer_LoggedIn)}";

    [ObservableProperty] private bool _isSigningIn;
    [ObservableProperty] private bool _isRestartingSteam;
    [ObservableProperty] private string? _signInError;

    partial void OnIsSigningInChanged(bool value)
    {
        Readiness.SyncSigningIn(value);
        Guidance.SyncSigningIn(value);
        Tour.SyncSigningIn(value);
    }

    public MainViewModel(
        AuthService auth,
        SteamService steam,
        OnboardingViewModel onboarding,
        SystemReadinessViewModel readiness,
        WorkflowGuidanceViewModel guidance,
        SpotlightTourViewModel tour,
        ToastService toast)
    {
        _auth = auth;
        _steam = steam;
        _toast = toast;
        Onboarding = onboarding;
        Readiness = readiness;
        Guidance = guidance;
        Tour = tour;

        _auth.AuthStateChanged += OnAuthStateChanged;
        Readiness.SteamActionCompleted += OnSteamActionCompleted;
        Readiness.PropertyChanged += OnReadinessPropertyChanged;
    }

    private void OnAuthStateChanged()
    {
        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is not null && !dispatcher.CheckAccess())
            dispatcher.InvokeAsync(() => IsGuest = _auth.IsGuest);
        else
            IsGuest = _auth.IsGuest;
    }

    private void OnSteamActionCompleted()
    {
        Guidance.NotifySteamRestarted();
        Tour.NotifySteamActionCompleted();
    }

    private void OnReadinessPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName == nameof(SystemReadinessViewModel.IsSteamRunning))
            Tour.SyncSteamRunning(Readiness.IsSteamRunning);
    }

    public async Task InitializeAsync()
    {
        await _auth.InitializeAsync();
        IsGuest = _auth.IsGuest;
        Guidance.Refresh();
    }

    [RelayCommand]
    private async Task SignInAsync()
    {
        if (IsSigningIn) return;
        IsSigningIn = true;
        SignInError = null;
        try
        {
            await _auth.SignInAsync();
        }
        catch (Exception ex)
        {
            SignInError = ex.Message;
        }
        finally
        {
            IsSigningIn = false;
        }
    }

    /// <summary>Confirm, then kill + relaunch Steam off the UI thread so newly added/removed luas take effect.</summary>
    [RelayCommand]
    private async Task RestartSteamAsync()
    {
        if (IsRestartingSteam) return;

        var result = MessageBox.Show(
            Resources.Strings.Main_RestartSteam_Ask,
            Resources.Strings.Manage_RestartSteam_Title,
            MessageBoxButton.OKCancel,
            MessageBoxImage.Question);
        if (result != MessageBoxResult.OK) return;

        IsRestartingSteam = true;
        Readiness.SyncRestartingSteam(true);
        Guidance.SyncRestartingSteam(true);

        bool restarted;
        try
        {
            restarted = await Task.Run(_steam.RestartSteam);
        }
        finally
        {
            IsRestartingSteam = false;
            Readiness.SyncRestartingSteam(false);
            Guidance.SyncRestartingSteam(false);
        }

        if (!restarted)
        {
            MessageBox.Show(
                Resources.Strings.Manage_RestartSteam_Failed,
                Resources.Strings.Manage_RestartSteam_Title,
                MessageBoxButton.OK,
                MessageBoxImage.Warning);
            return;
        }

        Guidance.NotifySteamRestarted();
        Tour.NotifySteamActionCompleted();
        _toast.Show("Steam Client", "Steam berhasil dimulai ulang! Game baru kamu siap muncul di Library.");
        await Readiness.RefreshAsync();
    }
}
