using System.Windows.Controls;
using System.Windows.Input;
using LuaToolsGui.ViewModels;

namespace LuaToolsGui.Views;

public partial class DownloadView : UserControl
{
    private readonly DownloadViewModel _vm;

    public DownloadView(DownloadViewModel viewModel)
    {
        InitializeComponent();
        _vm = viewModel;
        DataContext = viewModel;
        // Warm the featured strips in the background (best-effort; no-op if already loaded).
        _ = viewModel.LoadFeaturedAsync();
        // Pull the latest FastFetch value each time the view appears (it's also toggleable in Settings).
        Loaded += (_, _) => viewModel.SyncFastFetch();
        // Auto-focus the modal redeem box whenever the per-game redeem modal opens.
        viewModel.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(DownloadViewModel.IsRedeemModalOpen) && viewModel.IsRedeemModalOpen)
                Dispatcher.BeginInvoke(() => ModalRedeemCodeBox.Focus());
        };
    }

    /// <summary>Allow submitting the top quick-redeem code by pressing Enter.</summary>
    private void TopRedeemCodeBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter)
        {
            _vm.RedeemTopBarCodeCommand.Execute(null);
            e.Handled = true;
        }
    }

    /// <summary>Allow submitting or dismissing the per-game redeem modal via Enter / Escape.</summary>
    private void ModalRedeemCodeBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter)
        {
            _vm.SubmitModalRedeemCommand.Execute(null);
            e.Handled = true;
        }
        else if (e.Key == Key.Escape)
        {
            _vm.CloseRedeemModalCommand.Execute(null);
            e.Handled = true;
        }
    }

    /// <summary>The featured strips scroll horizontally, but they're nested inside the page's vertical
    /// ScrollViewer, so a normal mouse wheel would bubble up and scroll the page instead. Translate the
    /// vertical wheel delta into horizontal scroll while the pointer is over a strip, and mark it handled
    /// so the outer ScrollViewer doesn't also move.</summary>
    private void FeaturedStrip_PreviewMouseWheel(object sender, MouseWheelEventArgs e)
    {
        if (sender is not ScrollViewer sv) return;
        sv.ScrollToHorizontalOffset(sv.HorizontalOffset - e.Delta);
        e.Handled = true;
    }
}
