using System.Windows;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using LuaToolsGui.Services;
using LuaToolsGui.ViewModels;
using LuaToolsGui.Views;
using Microsoft.Extensions.DependencyInjection;

namespace LuaToolsGui;

public partial class MainWindow : Wpf.Ui.Controls.FluentWindow
{
    private readonly SettingsService _settings;
    private readonly MainViewModel _viewModel;
    private readonly DownloadView _downloadView;
    private System.Windows.Forms.NotifyIcon? _trayIcon;
    private bool _reallyExiting; // true once the user picks tray "Exit". Lets the close go through
    private bool _shouldAutoLaunchTour;

    public MainWindow(MainViewModel viewModel, IServiceProvider services, SettingsService settings)
    {
        _settings = settings;
        _viewModel = viewModel;
        _downloadView = services.GetRequiredService<DownloadView>();

        InitializeComponent();
        DataContext = viewModel;

        // NavigationView resolves page instances (DownloadView/SettingsView) from DI.
        RootNavigation.SetServiceProvider(services);

        // Spotlight tour target resolver + responsive recalculation on resize, maximize, navigation, and scroll.
        SpotlightOverlay.ResolveTargets = ResolveSpotlightTargets;
        SizeChanged += (_, _) => SpotlightOverlay.ScheduleRecalculate(animateCard: false);
        StateChanged += (_, _) => SpotlightOverlay.ScheduleRecalculate(animateCard: false);
        RootNavigation.Navigated += (_, _) => SpotlightOverlay.ScheduleRecalculate(animateCard: false);
        _downloadView.ScrollMoved += () => SpotlightOverlay.ScheduleRecalculate(animateCard: false);
        PreviewKeyDown += OnWindowPreviewKeyDown;

        InitializeTrayIcon();
        Closing += OnWindowClosing;
        Closed += (_, _) => _viewModel.Readiness.StopMonitoring();

        Loaded += async (_, _) =>
        {
            RootNavigation.Navigate(typeof(HomeView));
            _viewModel.Readiness.StartMonitoring();
            try { await viewModel.InitializeAsync(); }
            catch { /* auth restore failed (e.g. offline). UI still loads as guest */ }

            // Auto-launch the interactive spotlight tour on first run AFTER layout & auth restore complete.
            if (_shouldAutoLaunchTour)
            {
                _shouldAutoLaunchTour = false;
                await Dispatcher.InvokeAsync(() => viewModel.Tour.StartFirstRunIfNeeded(), DispatcherPriority.Loaded);
            }
        };
    }

    /// <summary>Arm first-run interactive spotlight tour auto-launch (called by App on fresh start).</summary>
    public void EnableFirstRunTour() => _shouldAutoLaunchTour = true;

    /// <summary>Recompute spotlight cutout &amp; tooltip card cleanly after state/navigation changes.</summary>
    public void RecalculateSpotlight() => SpotlightOverlay.ScheduleRecalculate(animateCard: false);

    /// <summary>Navigate to Add Game and focus the real Game Search input.</summary>
    public void OpenSearchAndFocus()
    {
        RootNavigation.Navigate(typeof(DownloadView));
        _downloadView.FocusSearchBox();
        SpotlightOverlay.ScheduleRecalculate(animateCard: false);
    }

    /// <summary>Ensure the active Install / Fetch button on Add Game is visible in the viewport.</summary>
    public void BringInstallActionIntoView()
    {
        RootNavigation.Navigate(typeof(DownloadView));
        _downloadView.BringInstallActionIntoView();
        SpotlightOverlay.ScheduleRecalculate(animateCard: false);
    }

    /// <summary>Focuses and pulses a glowing border around the real Discord Login button in the sidebar.</summary>
    public void HighlightAndFocusDiscordLogin()
    {
        Dispatcher.BeginInvoke(DispatcherPriority.Loaded, () =>
        {
            if (!SidebarDiscordSignInButton.IsVisible) return;

            SidebarDiscordSignInButton.Focus();
            Keyboard.Focus(SidebarDiscordSignInButton);

            var glowBrush = new SolidColorBrush(Color.FromRgb(0x60, 0xA5, 0xFA));
            DiscordFocusHalo.BorderBrush = glowBrush;

            var fadeOut = new ColorAnimation(
                Color.FromArgb(0xFF, 0x60, 0xA5, 0xFA),
                Color.FromArgb(0x00, 0x60, 0xA5, 0xFA),
                TimeSpan.FromMilliseconds(1400))
            {
                BeginTime = TimeSpan.FromMilliseconds(450),
                EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut },
            };
            glowBrush.BeginAnimation(SolidColorBrush.ColorProperty, fadeOut);
        });
    }

    private IReadOnlyList<FrameworkElement> ResolveSpotlightTargets(SpotlightStep step) => step switch
    {
        SpotlightStep.DiscordLogin =>
            SidebarDiscordSignInButton.IsVisible
                ? [SidebarDiscordSignInPanel]
                : [ReadinessBar.DiscordPillElement],

        SpotlightStep.GameSearch =>
            _downloadView.GetSearchSpotlightTargets(),

        SpotlightStep.InstallGame =>
            _downloadView.GetInstallSpotlightTargets(),

        SpotlightStep.SteamRestartStatus =>
            RestartSteamNavItem.IsVisible
                ? [RestartSteamNavItem]
                : [ReadinessBar.SteamPillElement],

        _ => [],
    };

    private void OnWindowPreviewKeyDown(object sender, KeyEventArgs e)
    {
        // Allow pressing Escape to dismiss the spotlight tour when not actively editing a TextBox.
        if (e.Key == Key.Escape
            && _viewModel.Tour.IsOverlayVisible
            && Keyboard.FocusedElement is not TextBoxBase)
        {
            _viewModel.Tour.SkipTourCommand.Execute(null);
            e.Handled = true;
        }
    }

    // ── System tray ─────────────────────────────────────────────────
    private void InitializeTrayIcon()
    {
        _trayIcon = new System.Windows.Forms.NotifyIcon { Text = "Project B Unlocker", Visible = false };
        try
        {
            using var stream = Application.GetResourceStream(new Uri("pack://application:,,,/icon.ico"))?.Stream;
            if (stream is not null) _trayIcon.Icon = new System.Drawing.Icon(stream);
        }
        catch { /* fall back to no icon. Tray menu still works */ }

        _trayIcon.DoubleClick += (_, _) => RestoreFromTray();

        var menu = new System.Windows.Forms.ContextMenuStrip();
        menu.Items.Add(LuaToolsGui.Resources.Strings.Tray_Open, null, (_, _) => RestoreFromTray());
        menu.Items.Add(new System.Windows.Forms.ToolStripSeparator());
        menu.Items.Add(LuaToolsGui.Resources.Strings.Tray_Exit, null, (_, _) => ExitApp());
        _trayIcon.ContextMenuStrip = menu;
    }

    /// <summary>Clicking the window's close (X) button hides to the tray instead of quitting, when the
    /// MinimizeToTray setting is on OR the app was launched with --tray-locked (the loader passes this to
    /// keep the backend alive. Session-only, doesn't touch the saved setting). Either way, only the tray
    /// "Exit" item (which sets _reallyExiting) actually closes the app.</summary>
    private void OnWindowClosing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (!_reallyExiting && (_settings.MinimizeToTray || Program.SessionTrayLock))
        {
            e.Cancel = true;
            Hide();
            if (_trayIcon is not null) _trayIcon.Visible = true;
            return;
        }
        _trayIcon?.Dispose();

        // ShutdownMode is OnExplicitShutdown (a silent/--minimized launch never shows a window, so
        // OnLastWindowClose would otherwise tear the app down before it does anything), so a real
        // window close has to ask for shutdown itself instead of relying on the window count.
        Application.Current.Shutdown();
    }

    /// <summary>Quit for real from the tray "Exit" item (bypasses close-to-tray).</summary>
    private void ExitApp()
    {
        _reallyExiting = true;
        if (_trayIcon is not null) _trayIcon.Visible = false;
        Close();
    }

    /// <summary>Bring the window back from the tray (tray double-click, "Open" menu, or Minimize-to-tray
    /// being turned off in Settings).</summary>
    public void RestoreFromTray()
    {
        Show();
        WindowState = WindowState.Normal;
        if (_trayIcon is not null) _trayIcon.Visible = false;

        // Activate() alone often loses to Windows' foreground rules when the request comes from another
        // process (a relaunch). Bouncing Topmost reliably pulls the window to the front.
        Activate();
        Topmost = true;
        Topmost = false;
        Focus();
    }

    /// <summary>Launch tray-only for a headless install (luatools://install/silent/&lt;id&gt;): show the tray
    /// icon but never surface the window. The app sits in the background and reports via a balloon tip.</summary>
    public void StartSilent()
    {
        if (_trayIcon is not null) _trayIcon.Visible = true;
    }

    /// <summary>Pop a Windows balloon from the tray icon. Reports a silent install's outcome.</summary>
    public void ShowInstallNotification(string message, bool error)
    {
        if (_trayIcon is null) return;
        _trayIcon.Visible = true;
        _trayIcon.ShowBalloonTip(
            5000,
            "Project B Unlocker",
            message,
            error ? System.Windows.Forms.ToolTipIcon.Error : System.Windows.Forms.ToolTipIcon.Info);
    }

    /// <summary>Switch to the Add page (used by the Manage page's "Update" action).</summary>
    public void NavigateToAdd() => RootNavigation.Navigate(typeof(DownloadView));

    /// <summary>Switch to Downloads (used when an item needs the user to resolve something).</summary>
    public void NavigateToDownloads() => RootNavigation.Navigate(typeof(DownloadsView));

    /// <summary>Switch to Manage (used by Home's "recently added" cards). Caller opens the detail.</summary>
    public void NavigateToManage() => RootNavigation.Navigate(typeof(ManageView));

    /// <summary>Switch to Builds (used by the Manage flyout's "Manage Build"). Caller selects the game.</summary>
    public void NavigateToBuilds() => RootNavigation.Navigate(typeof(BuildsView));

    /// <summary>Switch to Settings (used when a guest hits a protected action).</summary>
    public void NavigateToSettings() => RootNavigation.Navigate(typeof(SettingsView));

    /// <summary>Switch to Fixes (used by the protocol handler to open a specific game's fixes).</summary>
    public void NavigateToFixes() => RootNavigation.Navigate(typeof(FixesView));

    /// <summary>Switch to Plugin (used by Home's "Plugin Status" tile).</summary>
    public void NavigateToPlugin() => RootNavigation.Navigate(typeof(PluginView));

    /// <summary>Switch to Mode (used by Home's mode status row).</summary>
    public void NavigateToMode() => RootNavigation.Navigate(typeof(ModeView));

    // "Restart Steam" is an action, not a page: run the command, don't leave it selected.
    private void RestartSteam_Click(object sender, RoutedEventArgs e)
    {
        if (DataContext is MainViewModel vm) vm.RestartSteamCommand.Execute(null);
    }
}
