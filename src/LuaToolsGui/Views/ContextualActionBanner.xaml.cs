using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using LuaToolsGui.ViewModels;

namespace LuaToolsGui.Views;

/// <summary>
/// Dynamic Contextual Action Banner positioned right above the main workspace.
/// Plays a subtle entrance transition whenever the live workflow stage changes.
/// </summary>
public partial class ContextualActionBanner : UserControl
{
    private WorkflowGuidanceViewModel? _vm;

    public ContextualActionBanner()
    {
        InitializeComponent();
        DataContextChanged += OnDataContextChanged;
    }

    private void OnDataContextChanged(object sender, DependencyPropertyChangedEventArgs e)
    {
        if (_vm is not null)
            _vm.PropertyChanged -= OnViewModelPropertyChanged;

        _vm = e.NewValue as WorkflowGuidanceViewModel;
        if (_vm is not null)
            _vm.PropertyChanged += OnViewModelPropertyChanged;
    }

    private void OnViewModelPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName == nameof(WorkflowGuidanceViewModel.StageVersion))
            PlayStageTransition();
    }

    private void PlayStageTransition()
    {
        var ease = new CubicEase { EasingMode = EasingMode.EaseOut };
        var dur = TimeSpan.FromMilliseconds(210);

        BannerCard.BeginAnimation(OpacityProperty, new DoubleAnimation(0.68, 1.0, dur) { EasingFunction = ease });
        BannerSlideTransform.BeginAnimation(TranslateTransform.YProperty, new DoubleAnimation(-4, 0, dur) { EasingFunction = ease });
    }
}
