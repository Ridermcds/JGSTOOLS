using System.IO;
using System.Text.Json;
using LuaToolsGui.Services;
using LuaToolsGui.Services.Downloads;
using LuaToolsGui.ViewModels;
using Xunit;

namespace LuaToolsGui.Tests;

/// <summary>
/// Unit tests for the interactive spotlight coachmark tour, header system readiness pills
/// with 1-click auto-fix, dynamic contextual action banner (live guided flow), and
/// persisted <c>onboarding_done</c> flag.
/// </summary>
public class OnboardingWorkflowTests
{
    // ── CacheData onboarding_done JSON contract ──────────────────────

    [Fact]
    public void CacheData_SerializesOnboardingDone_AsSnakeCaseKey()
    {
        var data = new CacheData { OnboardingDone = true };
        string json = JsonSerializer.Serialize(data);

        Assert.Contains("\"onboarding_done\":true", json);

        var roundTrip = JsonSerializer.Deserialize<CacheData>(json);
        Assert.NotNull(roundTrip);
        Assert.True(roundTrip!.OnboardingDone);
    }

    // ── SpotlightTourViewModel ───────────────────────────────────────

    [Fact]
    public void SpotlightTour_FirstRun_AutoLaunchesOnceAndPersistsOnSkip()
    {
        bool onboardingDone = false;
        var tour = new SpotlightTourViewModel(
            toast: new ToastService(),
            getSignedIn: () => false,
            getSelectedGame: () => null,
            getHasSources: () => false,
            getCanGenerateDlc: () => false,
            getModalOpen: () => false,
            getIsChecking: () => false,
            getOnboardingDone: () => onboardingDone,
            setOnboardingDone: v => onboardingDone = v);

        tour.StartFirstRunIfNeeded();
        Assert.True(tour.IsOpen);
        Assert.Equal(SpotlightStep.DiscordLogin, tour.CurrentStep);
        Assert.Equal("1/4", tour.StepCounterText);

        tour.SkipTourCommand.Execute(null);
        Assert.False(tour.IsOpen);
        Assert.True(onboardingDone);

        // Second startup must NOT auto-launch once onboarding_done is persisted.
        tour.StartFirstRunIfNeeded();
        Assert.False(tour.IsOpen);

        // Explicit "? Tur Interaktif" replay MUST still launch anytime.
        tour.StartTourCommand.Execute(null);
        Assert.True(tour.IsOpen);
        Assert.Equal(SpotlightStep.DiscordLogin, tour.CurrentStep);
    }

    [Fact]
    public void SpotlightTour_AutoAdvancesThroughAllFourRealActions()
    {
        bool signedIn = false;
        (long AppId, string Name)? selectedGame = null;
        bool onboardingDone = false;
        int searchFocusedCount = 0;
        int installScrolledCount = 0;

        var tour = new SpotlightTourViewModel(
            toast: new ToastService(),
            getSignedIn: () => signedIn,
            getSelectedGame: () => selectedGame,
            getHasSources: () => false,
            getCanGenerateDlc: () => false,
            getModalOpen: () => false,
            getIsChecking: () => false,
            getOnboardingDone: () => onboardingDone,
            setOnboardingDone: v => onboardingDone = v)
        {
            RequestFocusSearchBox = () => searchFocusedCount++,
            RequestBringInstallIntoView = () => installScrolledCount++,
        };

        tour.StartFirstRunIfNeeded();
        Assert.Equal(SpotlightStep.DiscordLogin, tour.CurrentStep);
        Assert.True(tour.StepDots[0].IsCurrent);

        // Action 1: User completes real Discord login -> automatically advances Step 1 to Step 2.
        signedIn = true;
        tour.NotifyAuthStateChanged();
        Assert.Equal(SpotlightStep.GameSearch, tour.CurrentStep);
        Assert.Equal("2/4", tour.StepCounterText);
        Assert.Equal(1, searchFocusedCount);
        Assert.True(tour.StepDots[0].IsCompleted);
        Assert.True(tour.StepDots[1].IsCurrent);

        // Action 2: User selects a real game -> automatically advances Step 2 to Step 3.
        selectedGame = (1245620, "ELDEN RING");
        tour.NotifyGameSelectionChanged();
        Assert.Equal(SpotlightStep.InstallGame, tour.CurrentStep);
        Assert.Equal("3/4", tour.StepCounterText);
        Assert.Equal(1, installScrolledCount);
        Assert.Contains("ELDEN RING", tour.Description);

        // Action 3: Game finishes installing -> automatically advances Step 3 to Step 4.
        tour.NotifyGameInstalled(1245620);
        Assert.Equal(SpotlightStep.SteamRestartStatus, tour.CurrentStep);
        Assert.Equal("4/4", tour.StepCounterText);
        Assert.True(tour.StepDots[2].IsCompleted);
        Assert.True(tour.StepDots[3].IsCurrent);

        // Action 4: User restarts/starts Steam -> completes tour and persists onboarding_done.
        tour.NotifySteamActionCompleted();
        Assert.False(tour.IsOpen);
        Assert.True(onboardingDone);
    }

    [Fact]
    public void SpotlightTour_SuspendsScrimWhileInPageModalIsOpen()
    {
        bool modalOpen = false;
        var tour = new SpotlightTourViewModel(
            toast: new ToastService(),
            getSignedIn: () => true,
            getSelectedGame: () => (1091500, "Cyberpunk 2077"),
            getHasSources: () => false,
            getCanGenerateDlc: () => false,
            getModalOpen: () => modalOpen,
            getIsChecking: () => false,
            getOnboardingDone: () => false,
            setOnboardingDone: _ => { });

        tour.StartTourCommand.Execute(null);
        Assert.True(tour.IsOverlayVisible);

        modalOpen = true;
        tour.NotifyModalStateChanged();
        Assert.True(tour.IsOpen);
        Assert.False(tour.IsOverlayVisible);

        modalOpen = false;
        tour.NotifyModalStateChanged();
        Assert.True(tour.IsOverlayVisible);
    }

    // ── SystemReadinessViewModel ─────────────────────────────────────

    [Fact]
    public async Task SystemReadiness_ReportsAndAutoFixes_SteamDiscordAndTargetFolder()
    {
        bool steamRunning = false;
        bool steamValid = false;
        bool dirExists = false;
        string? steamPath = null;
        string? savedOverride = null;
        int startSteamCalls = 0;
        int focusDiscordCalls = 0;
        int createDirCalls = 0;
        int registerLuaCalls = 0;

        var readiness = new SystemReadinessViewModel(
            steam: null,
            settings: null,
            auth: null,
            unlocker: null,
            toast: new ToastService(),
            probeSteamRunning: () => steamRunning,
            probeSteamValid: () => steamValid,
            probeEffectivePath: () => steamPath,
            probeStPlugInDir: () => steamPath is null ? null : Path.Combine(steamPath, "config", "stplug-in"),
            probeDirExists: _ => dirExists,
            probeDiscordSignedIn: () => false,
            probeDiscordDisplayName: () => null,
            startSteamAction: () => { startSteamCalls++; steamRunning = true; return true; },
            pickFolderAction: _ => @"C:\Program Files (x86)\Steam",
            saveSteamPathOverride: p =>
            {
                savedOverride = p;
                steamPath = p;
                steamValid = true;
            },
            createDirAction: _ => { createDirCalls++; dirExists = true; },
            ensureLuaPathRegistered: () => registerLuaCalls++,
            openInExplorerAction: _ => true)
        {
            RequestFocusDiscordLogin = () => focusDiscordCalls++,
        };

        // Initially everything is not ready.
        await readiness.RefreshAsync();
        Assert.Equal(ReadinessLevel.Error, readiness.SteamLevel);
        Assert.Equal(ReadinessLevel.Warning, readiness.DiscordLevel);
        Assert.Equal(ReadinessLevel.Error, readiness.FolderLevel);

        // 1-Click Auto-Fix on Discord Session focuses the real Discord Login button.
        readiness.FixDiscordCommand.Execute(null);
        Assert.Equal(1, focusDiscordCalls);

        // 1-Click Auto-Fix on Target Folder opens picker, sets override, creates stplug-in, registers lua path.
        await readiness.FixFolderCommand.ExecuteAsync(null);
        Assert.Equal(@"C:\Program Files (x86)\Steam", savedOverride);
        Assert.Equal(1, createDirCalls);
        Assert.Equal(1, registerLuaCalls);
        Assert.Equal(ReadinessLevel.Ready, readiness.FolderLevel);
        Assert.Equal(ReadinessLevel.Warning, readiness.SteamLevel); // Steam path valid, but Steam closed

        // 1-Click Auto-Fix on Steam Client launches Steam immediately and updates pill to Ready.
        bool steamEventFired = false;
        readiness.SteamActionCompleted += () => steamEventFired = true;
        await readiness.FixSteamCommand.ExecuteAsync(null);
        Assert.Equal(1, startSteamCalls);
        Assert.True(steamEventFired);
        Assert.Equal(ReadinessLevel.Ready, readiness.SteamLevel);
        Assert.True(readiness.IsSteamRunning);
    }

    // ── WorkflowGuidanceViewModel ────────────────────────────────────

    [Fact]
    public void WorkflowGuidance_TracksFullLiveFlowAndFourStepTimeline()
    {
        var snap = new WorkflowSnapshot(
            IsGuest: true,
            SelectedAppId: null,
            SelectedGameName: null,
            IsSelectedGameUnlocked: false,
            IsChecking: false,
            HasSources: false,
            ActiveDownloadStatus: null,
            ActiveDownloadTitle: null,
            ActiveDownloadPercent: 0,
            ActiveDownloadIndeterminate: true);

        var guidance = new WorkflowGuidanceViewModel(() => snap);

        // 1. Not logged in -> Prompts Discord login with quick action button, timeline hidden.
        Assert.Equal(GuidanceStage.NeedsDiscordLogin, guidance.Stage);
        Assert.False(guidance.ShowTimeline);
        Assert.True(guidance.ShowActionButton);
        Assert.Contains("Discord", guidance.Title);

        // 2. Logged in, no game selected -> Prompts typing a game title.
        snap = snap with { IsGuest = false };
        guidance.Refresh();
        Assert.Equal(GuidanceStage.SelectGame, guidance.Stage);
        Assert.False(guidance.ShowTimeline);
        Assert.Contains("Cari Game", guidance.Title);

        // 3. Game selected -> Prompts Install and reveals 4-step visual timeline.
        snap = snap with { SelectedAppId = 1245620, SelectedGameName = "ELDEN RING", IsSelectedGameUnlocked = true };
        guidance.Refresh();
        Assert.Equal(GuidanceStage.GameSelectedReadyToInstall, guidance.Stage);
        Assert.True(guidance.ShowTimeline);
        Assert.Equal(TimelineStepState.Pending, guidance.Step1State);
        Assert.Equal(TimelineStepState.Pending, guidance.Step2State);
        Assert.Equal(TimelineStepState.Pending, guidance.Step3State);
        Assert.Equal(TimelineStepState.Pending, guidance.Step4State);

        // 4. Downloading data -> Step 1 Active.
        snap = snap with
        {
            ActiveDownloadStatus = DownloadStatus.Downloading,
            ActiveDownloadTitle = "ELDEN RING",
            ActiveDownloadPercent = 55,
            ActiveDownloadIndeterminate = false,
        };
        guidance.Refresh();
        Assert.Equal(GuidanceStage.DownloadingData, guidance.Stage);
        Assert.Equal(TimelineStepState.Active, guidance.Step1State);
        Assert.False(guidance.Connector1Filled);
        Assert.Equal(55, guidance.DownloadPercent);

        // 5. Installing to Steam -> Step 1 Completed, Step 2 Active.
        snap = snap with { ActiveDownloadStatus = DownloadStatus.Installing };
        guidance.Refresh();
        Assert.Equal(GuidanceStage.InstallingToSteam, guidance.Stage);
        Assert.Equal(TimelineStepState.Completed, guidance.Step1State);
        Assert.True(guidance.Connector1Filled);
        Assert.Equal(TimelineStepState.Active, guidance.Step2State);

        // 6. Install finished -> Needs Steam Restart (Steps 1-2 Completed, Step 3 Active).
        snap = snap with { ActiveDownloadStatus = null };
        guidance.NotifyInstallCompleted(1245620, "ELDEN RING");
        Assert.Equal(GuidanceStage.NeedsSteamRestart, guidance.Stage);
        Assert.Equal(TimelineStepState.Completed, guidance.Step1State);
        Assert.Equal(TimelineStepState.Completed, guidance.Step2State);
        Assert.Equal(TimelineStepState.Active, guidance.Step3State);
        Assert.Equal(TimelineStepState.Pending, guidance.Step4State);
        Assert.True(guidance.Connector2Filled);
        Assert.False(guidance.Connector3Filled);

        // 7. Steam restarted -> Selesai (all 4 steps Completed).
        guidance.NotifySteamRestarted();
        Assert.Equal(GuidanceStage.Completed, guidance.Stage);
        Assert.Equal(TimelineStepState.Completed, guidance.Step1State);
        Assert.Equal(TimelineStepState.Completed, guidance.Step2State);
        Assert.Equal(TimelineStepState.Completed, guidance.Step3State);
        Assert.Equal(TimelineStepState.Completed, guidance.Step4State);
        Assert.True(guidance.Connector3Filled);
        Assert.Contains("Selesai", guidance.Title);
    }
}
