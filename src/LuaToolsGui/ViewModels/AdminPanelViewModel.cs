using System.Collections.ObjectModel;
using System.Windows;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using LuaToolsGui.Models;
using LuaToolsGui.Services;

namespace LuaToolsGui.ViewModels;

/// <summary>Display row representing one generated redeem code in the Admin Panel.</summary>
public sealed class RedeemCodeRowViewModel
{
    public string Code { get; }
    public DateTimeOffset CreatedAt { get; }
    public bool IsRedeemed { get; }
    public DateTimeOffset? RedeemedAt { get; }

    public string CreatedAtLabel => CreatedAt.ToLocalTime().ToString("yyyy-MM-dd HH:mm");
    public string StatusLabel => IsRedeemed ? "Redeemed" : "Active";
    public string? RedeemedAtLabel => RedeemedAt is { } r
        ? $"Used {r.ToLocalTime():yyyy-MM-dd HH:mm}"
        : null;

    public RedeemCodeRowViewModel(RedeemCodeEntry entry)
    {
        Code = entry.Code;
        CreatedAt = entry.CreatedAt;
        IsRedeemed = entry.IsRedeemed;
        RedeemedAt = entry.RedeemedAt;
    }
}

/// <summary>
/// ViewModel for the Admin Panel: random PB-XXXX-XXXX code generation (1 or batch of 5),
/// code listing with copy & revoke actions, and quick session/device lock controls.
/// </summary>
public partial class AdminPanelViewModel : ObservableObject
{
    private readonly AccessControlService _access;
    private readonly ToastService _toast;

    public ObservableCollection<RedeemCodeRowViewModel> Codes { get; } = [];

    [ObservableProperty] private bool _isDeviceUnlocked;
    [ObservableProperty] private bool _hasAddGameAccess;
    [ObservableProperty] private int _totalCodes;
    [ObservableProperty] private int _activeCodes;
    [ObservableProperty] private int _redeemedCodes;
    [ObservableProperty] private string? _statusBanner;

    public bool HasCodes => Codes.Count > 0;
    public bool IsEmpty => Codes.Count == 0;

    public string AccessStateLabel => IsDeviceUnlocked
        ? "This PC is Unlocked (Persistent)"
        : HasAddGameAccess
            ? "Unlocked (Admin Session Only)"
            : "Add Game is Locked";

    /// <summary>Invoked when the admin logs out so the Admin Panel window closes immediately.</summary>
    public Action? RequestClose { get; set; }

    public AdminPanelViewModel(AccessControlService access, ToastService toast)
    {
        _access = access;
        _toast = toast;
        _access.StateChanged += OnAccessStateChanged;
        Refresh();
    }

    public void Detach() => _access.StateChanged -= OnAccessStateChanged;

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
        IsDeviceUnlocked = _access.IsDeviceUnlocked;
        HasAddGameAccess = _access.HasAddGameAccess;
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

    [RelayCommand]
    private void GenerateSingleCode()
    {
        if (!_access.IsAdminLoggedIn) return;
        var entry = _access.GenerateCode();
        StatusBanner = $"Generated new code: {entry.Code}";
    }

    [RelayCommand]
    private void GenerateBatchCodes()
    {
        if (!_access.IsAdminLoggedIn) return;
        var batch = _access.GenerateCodes(5);
        StatusBanner = $"Generated {batch.Count} new redeem codes.";
    }

    [RelayCommand]
    private void CopyCode(RedeemCodeRowViewModel? row)
    {
        if (row is null) return;
        try
        {
            Clipboard.SetText(row.Code);
            StatusBanner = $"Copied {row.Code} to clipboard.";
            _toast.Show("Admin Panel", $"Copied {row.Code} to clipboard.");
        }
        catch
        {
            StatusBanner = $"Unable to access clipboard for {row.Code}.";
        }
    }

    [RelayCommand]
    private void RevokeCode(RedeemCodeRowViewModel? row)
    {
        if (row is null || !_access.IsAdminLoggedIn) return;
        if (_access.RevokeCode(row.Code))
            StatusBanner = $"Revoked and removed code {row.Code}.";
    }

    [RelayCommand]
    private void UnlockThisPc()
    {
        if (!_access.IsAdminLoggedIn) return;
        _access.UnlockThisDevice();
        StatusBanner = "This PC is now persistently unlocked for Add Game.";
        _toast.Show("Access Control", "Add Game unlocked for this PC.");
    }

    [RelayCommand]
    private void RelockAddGame()
    {
        if (!_access.IsAdminLoggedIn) return;
        _access.RelockAddGame();
        StatusBanner = "Add Game has been re-locked. A valid redeem code or admin login is required.";
        _toast.Show("Access Control", "Add Game is now locked.");
    }

    [RelayCommand]
    private void LogoutAdmin()
    {
        _access.LogoutAdmin();
        _toast.Show("Admin Panel", "Signed out of Admin session.");
        RequestClose?.Invoke();
    }
}
