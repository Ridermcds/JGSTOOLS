#if ADMIN_BUILD
using System.Windows.Input;
using LuaToolsGui.ViewModels;

namespace LuaToolsGui.Views;

public partial class AdminLoginView : Wpf.Ui.Controls.FluentWindow
{
    private readonly AdminLoginViewModel _vm;

    public AdminLoginView(AdminLoginViewModel viewModel)
    {
        InitializeComponent();
        _vm = viewModel;
        DataContext = viewModel;

        viewModel.LoginSucceeded = () =>
        {
            DialogResult = true;
            Close();
        };
        viewModel.RequestClose = () =>
        {
            DialogResult = false;
            Close();
        };

        Loaded += (_, _) => UsernameBox.Focus();
    }

    private void Input_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter)
        {
            _vm.SignInCommand.Execute(null);
            e.Handled = true;
        }
        else if (e.Key == Key.Escape)
        {
            _vm.CancelCommand.Execute(null);
            e.Handled = true;
        }
    }
}
#endif
