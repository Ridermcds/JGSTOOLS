using System.Windows.Controls;
using System.Windows.Input;
using LuaToolsGui.ViewModels;

namespace LuaToolsGui.Views;

/// <summary>
/// "Claim Game / DLC Redeem Code" card hosted on the Home dashboard.
/// File-drop and link-drop installation handlers are intentionally disabled.
/// </summary>
public partial class DropZone : UserControl
{
    public DropZone() => InitializeComponent();

    private void ClaimCodeBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter && DataContext is DropInstallViewModel vm && vm.NotBusy)
        {
            vm.ClaimCodeCommand.Execute(null);
            e.Handled = true;
        }
    }
}
