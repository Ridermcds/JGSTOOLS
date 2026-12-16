using System.Windows;
#if ADMIN_BUILD
using System.Windows.Controls.Primitives;
using System.Windows.Data;
using Wpf.Ui.Controls;
#endif
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Threading;
using LuaToolsGui.ViewModels;

namespace LuaToolsGui.Views;

public partial class DownloadView : UserControl
{
    private readonly DownloadViewModel _vm;

    /// <summary>Raised when the page's outer ScrollViewer scrolls so the spotlight overlay stays aligned.</summary>
    public event Action? ScrollMoved;

    public DownloadView(DownloadViewModel viewModel)
    {
        InitializeComponent();
        _vm = viewModel;
        DataContext = viewModel;
#if ADMIN_BUILD
        AttachAdminButtons();
#endif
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

    /// <summary>Scroll the real Game Search input into view and focus it for immediate typing.</summary>
    public void FocusSearchBox()
    {
        Dispatcher.BeginInvoke(DispatcherPriority.Loaded, () =>
        {
            GameSearchBox.BringIntoView();
            GameSearchBox.Focus();
            Keyboard.Focus(GameSearchBox);
        });
    }

    /// <summary>Ensure the active Install / Fetch / Source download control is scrolled into view.</summary>
    public void BringInstallActionIntoView()
    {
        Dispatcher.BeginInvoke(DispatcherPriority.Loaded, () =>
        {
            FrameworkElement target = GetPrimaryInstallElement();
            target.BringIntoView();
        });
    }

    /// <summary>Returns the real Search input (plus open autocomplete dropdown so results stay clickable).</summary>
    public IReadOnlyList<FrameworkElement> GetSearchSpotlightTargets()
    {
        if (SearchResultsBorder.IsVisible && SearchResultsBorder.ActualHeight > 0)
            return [GameSearchBox, SearchResultsBorder];
        return [GameSearchBox];
    }

    /// <summary>Returns the active Install / Fetch / Sources / DLC target element for Step 3 of the tour.</summary>
    public IReadOnlyList<FrameworkElement> GetInstallSpotlightTargets() => [GetPrimaryInstallElement()];

    private FrameworkElement GetPrimaryInstallElement()
    {
        if (GenerateDlcButton.IsVisible && GenerateDlcButton.ActualHeight > 0)
            return GenerateDlcButton;
        if (SourcesItemsControl.IsVisible && SourcesItemsControl.ActualHeight > 0)
            return SourcesItemsControl;
        if (FetchInstallButton.IsVisible && FetchInstallButton.ActualHeight > 0)
            return FetchInstallButton;
        return GameSearchBox;
    }

    private void MainScrollViewer_ScrollChanged(object sender, ScrollChangedEventArgs e)
    {
        if (Math.Abs(e.VerticalChange) > 0.1 || Math.Abs(e.HorizontalChange) > 0.1)
            ScrollMoved?.Invoke();
    }

#if ADMIN_BUILD
    private void AttachAdminButtons()
    {
        HeaderActionHost.Content = CreateAdminButton(ControlAppearance.Secondary, padding: null, opacity: 1.0);
        ModalTopActionHost.Content = CreateAdminButton(ControlAppearance.Secondary, new Thickness(12, 6, 12, 6), opacity: 0.88);
        ModalFooterActionHost.Content = CreateAdminButton(ControlAppearance.Transparent, new Thickness(12, 7, 12, 7), opacity: 1.0);
    }

    private static Wpf.Ui.Controls.Button CreateAdminButton(
        ControlAppearance appearance,
        Thickness? padding,
        double opacity)
    {
        var btn = new Wpf.Ui.Controls.Button
        {
            Appearance = appearance,
            FontSize = 12,
            Icon = new SymbolIcon(SymbolRegular.ShieldKeyhole24),
            Opacity = opacity,
        };
        if (padding is { } p)
            btn.Padding = p;

        btn.SetBinding(ContentControl.ContentProperty, new Binding(nameof(DownloadViewModel.AdminButtonLabel)));
        btn.SetBinding(ButtonBase.CommandProperty, new Binding(nameof(DownloadViewModel.OpenAdminLoginCommand)));
        return btn;
    }
#endif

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
