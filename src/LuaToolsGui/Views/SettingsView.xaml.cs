#if ADMIN_BUILD
using System.Windows.Controls.Primitives;
using System.Windows.Data;
using Wpf.Ui.Controls;
#endif
using System.Windows.Controls;
using LuaToolsGui.ViewModels;

namespace LuaToolsGui.Views;

public partial class SettingsView : UserControl
{
    private readonly SettingsViewModel _vm;

    public SettingsView(SettingsViewModel viewModel)
    {
        InitializeComponent();
        DataContext = viewModel;
        _vm = viewModel;
#if ADMIN_BUILD
        var adminBtn = new Wpf.Ui.Controls.Button
        {
            Appearance = ControlAppearance.Secondary,
            Icon = new SymbolIcon(SymbolRegular.ShieldKeyhole24),
        };
        adminBtn.SetBinding(ContentControl.ContentProperty, new Binding(nameof(SettingsViewModel.AdminButtonText)));
        adminBtn.SetBinding(ButtonBase.CommandProperty, new Binding(nameof(SettingsViewModel.OpenAdminCommand)));
        AccessActionHost.Content = adminBtn;
#endif
        Loaded += (_, _) => _vm.OnViewLoaded();
    }
}
