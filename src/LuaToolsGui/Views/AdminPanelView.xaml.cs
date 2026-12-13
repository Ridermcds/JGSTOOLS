#if ADMIN_BUILD
using LuaToolsGui.ViewModels;

namespace LuaToolsGui.Views;

public partial class AdminPanelView : Wpf.Ui.Controls.FluentWindow
{
    private readonly AdminPanelViewModel _vm;

    public AdminPanelView(AdminPanelViewModel viewModel)
    {
        InitializeComponent();
        _vm = viewModel;
        DataContext = viewModel;

        viewModel.RequestClose = Close;
        Closed += (_, _) => _vm.Detach();
    }
}
#endif
