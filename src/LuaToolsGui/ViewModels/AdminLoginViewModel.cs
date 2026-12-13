#if ADMIN_BUILD
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using LuaToolsGui.Services;

namespace LuaToolsGui.ViewModels;

/// <summary>ViewModel for the Admin Login dialog (validates credentials via SHA-256 in AccessControlService).</summary>
public partial class AdminLoginViewModel : ObservableObject
{
    private readonly AccessControlService _access;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasError))]
    private string? _errorMessage;

    [ObservableProperty] private string _username = "";
    [ObservableProperty] private string _password = "";

    public bool HasError => !string.IsNullOrEmpty(ErrorMessage);

    /// <summary>Invoked by the view when authentication succeeds (closes dialog with true).</summary>
    public Action? LoginSucceeded { get; set; }

    /// <summary>Invoked by the view when the user cancels the dialog.</summary>
    public Action? RequestClose { get; set; }

    public AdminLoginViewModel(AccessControlService access)
    {
        _access = access;
    }

    [RelayCommand]
    private void SignIn()
    {
        ErrorMessage = null;

        if (string.IsNullOrWhiteSpace(Username) || string.IsNullOrEmpty(Password))
        {
            ErrorMessage = "Please enter both username and password.";
            return;
        }

        if (!_access.LoginAdmin(Username, Password))
        {
            ErrorMessage = "Invalid admin username or password.";
            Password = "";
            return;
        }

        Password = "";
        LoginSucceeded?.Invoke();
    }

    [RelayCommand]
    private void Cancel() => RequestClose?.Invoke();
}
#endif
