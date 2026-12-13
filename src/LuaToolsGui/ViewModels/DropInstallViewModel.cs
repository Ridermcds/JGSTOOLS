using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using LuaToolsGui.Models;
using LuaToolsGui.Services;

namespace LuaToolsGui.ViewModels;

/// <summary>
/// ViewModel backing the "Claim Game / DLC Redeem Code" card (<see cref="Views.DropZone"/>).
/// File-drop and dragged-link installations have been disabled; claiming a valid PB-... redeem code
/// unlocks the bound game (+ all DLCs) or standalone DLC and allows jumping straight into Add Game.
/// </summary>
public partial class DropInstallViewModel : ObservableObject
{
    private readonly AccessControlService _access;
    private readonly GameCatalogService _catalog;
    private readonly ToastService _toast;

    /// <summary>Set by App: navigate to Add Game and select the newly claimed AppID.</summary>
    public Action<int>? OpenInAddGame { get; set; }

    public DropInstallViewModel(
        AccessControlService access,
        GameCatalogService catalog,
        ToastService toast)
    {
        _access = access;
        _catalog = catalog;
        _toast = toast;
    }

    [ObservableProperty] private string _codeInput = "";

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(NotBusy))]
    private bool _isBusy;

    public bool NotBusy => !IsBusy;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasFeedback))]
    private string? _feedbackMessage;

    [ObservableProperty] private bool _isError;
    public bool HasFeedback => !string.IsNullOrWhiteSpace(FeedbackMessage);

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasClaimedApp))]
    [NotifyPropertyChangedFor(nameof(ClaimedHeaderLabel))]
    private int? _claimedAppId;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ClaimedHeaderLabel))]
    private string? _claimedGameName;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ClaimedHeaderLabel))]
    private bool _claimedIsDlc;

    public bool HasClaimedApp => ClaimedAppId is > 0;

    public string? ClaimedHeaderLabel => ClaimedAppId is { } id and > 0
        ? (ClaimedIsDlc
            ? $"{ClaimedGameName} (AppID: {id}) · Standalone DLC"
            : $"{ClaimedGameName} (AppID: {id}) · Base Game + All DLCs Unlocked")
        : null;

    [RelayCommand]
    private async Task ClaimCodeAsync()
    {
        if (IsBusy) return;

        IsBusy = true;
        FeedbackMessage = null;
        ClaimedAppId = null;
        ClaimedGameName = null;
        ClaimedIsDlc = false;
        IsError = false;

        try
        {
            var outcome = await _access.RedeemCodeForGameAsync(CodeInput, expectedAppId: null);
            IsError = !outcome.IsSuccess;

            if (!outcome.IsSuccess)
            {
                FeedbackMessage = outcome.Message ?? "Invalid redeem code.";
                return;
            }

            CodeInput = "";
            if (outcome.AppId is { } appId and > 0)
            {
                string resolvedName = !string.IsNullOrWhiteSpace(outcome.GameName)
                    ? outcome.GameName
                    : (_catalog.GetName(appId) ?? $"App {appId}");
                bool isDlc = outcome.IsDlc || _catalog.IsKnownDlc(appId);

                ClaimedAppId = appId;
                ClaimedGameName = resolvedName;
                ClaimedIsDlc = isDlc;
                FeedbackMessage = isDlc
                    ? $"Claimed DLC \"{resolvedName}\" (AppID: {appId})."
                    : $"Claimed \"{resolvedName}\" (AppID: {appId}) — Base Game and all its DLCs are now unlocked!";
            }
            else
            {
                FeedbackMessage = outcome.Message ?? "Redeem code claimed successfully!";
            }

            _toast.Show("Project B Unlocker", FeedbackMessage);
        }
        finally
        {
            IsBusy = false;
        }
    }

    [RelayCommand]
    private void OpenClaimedInAddGame()
    {
        if (ClaimedAppId is { } appId and > 0)
            OpenInAddGame?.Invoke(appId);
    }

    // Legacy compatibility stubs (kept false so ConfirmOverlay compiles if ever referenced,
    // while file-drop installation itself is completely disabled).
    public bool IsConfirming => false;
    public string ConfirmTitle => "";
    public string? ConfirmNoChanges => null;
    public bool HasAdded => false;
    public bool HasRemoved => false;
    public IReadOnlyList<object> Added { get; } = [];
    public IReadOnlyList<object> Removed { get; } = [];

    [RelayCommand] private void ConfirmOverwrite() { }
    [RelayCommand] private void CancelOverwrite() { }
    [RelayCommand] private void OpenSteamDb(object? _) { }
}
