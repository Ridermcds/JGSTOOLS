using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using LuaToolsGui.ViewModels;

namespace LuaToolsGui.Views;

/// <summary>
/// Full-window translucent spotlight overlay with a genuine click-through rounded cutout around the
/// active target widget(s), a pulsing Electric Blue glow ring, and a floating Indonesian tooltip card
/// with a directional arrow that recalculates cleanly on resize, scroll, and layout updates.
/// </summary>
public partial class SpotlightTourOverlay : UserControl
{
    private const double CutoutPadX = 6;
    private const double CutoutPadY = 5;
    private const double CutoutCornerRadius = 11;
    private const double CardGap = 16;
    private const double EdgeMargin = 14;
    private const double ArrowDepth = 9;
    private const double ArrowHalfBase = 8;

    private SpotlightTourViewModel? _vm;
    private Storyboard? _pulseStoryboard;
    private Rect _lastCutout = Rect.Empty;
    private Size _lastOverlaySize;
    private bool _retryQueued;

    /// <summary>Wired by MainWindow to return the live target FrameworkElement(s) for each tour step.</summary>
    public Func<SpotlightStep, IReadOnlyList<FrameworkElement>>? ResolveTargets { get; set; }

    public SpotlightTourOverlay()
    {
        InitializeComponent();

        DataContextChanged += OnDataContextChanged;
        SizeChanged += (_, _) => RecalculateSpotlight(animateCard: false);
        LayoutUpdated += OnOverlayLayoutUpdated;
        IsVisibleChanged += OnOverlayIsVisibleChanged;
        Loaded += (_, _) =>
        {
            _pulseStoryboard = TryFindResource("HighlightPulseStoryboard") as Storyboard;
            if (IsVisible)
            {
                _pulseStoryboard?.Begin(this, isControllable: true);
                ScheduleRecalculate(animateCard: true);
            }
        };
    }

    private void OnDataContextChanged(object sender, DependencyPropertyChangedEventArgs e)
    {
        if (_vm is not null)
            _vm.PropertyChanged -= OnViewModelPropertyChanged;

        _vm = e.NewValue as SpotlightTourViewModel;
        if (_vm is not null)
            _vm.PropertyChanged += OnViewModelPropertyChanged;
    }

    private void OnViewModelPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName is nameof(SpotlightTourViewModel.CurrentStep)
            or nameof(SpotlightTourViewModel.IsOverlayVisible))
        {
            _lastCutout = Rect.Empty;
            ScheduleRecalculate(animateCard: true);
        }
        else if (e.PropertyName is nameof(SpotlightTourViewModel.Title)
                 or nameof(SpotlightTourViewModel.Description)
                 or nameof(SpotlightTourViewModel.ActionHint))
        {
            ScheduleRecalculate(animateCard: false);
        }
    }

    private void OnOverlayIsVisibleChanged(object sender, DependencyPropertyChangedEventArgs e)
    {
        if (IsVisible)
        {
            _lastCutout = Rect.Empty;
            _pulseStoryboard?.Begin(this, isControllable: true);
            ScheduleRecalculate(animateCard: true);
        }
        else
        {
            _pulseStoryboard?.Stop(this);
        }
    }

    private void OnOverlayLayoutUpdated(object? sender, EventArgs e)
    {
        if (!IsVisible || _vm is null || !_vm.IsOverlayVisible) return;
        if (ActualWidth <= 0 || ActualHeight <= 0) return;

        var currentSize = new Size(ActualWidth, ActualHeight);
        var computed = ComputeTargetBounds();

        bool sizeChanged = Math.Abs(currentSize.Width - _lastOverlaySize.Width) >= 0.5
                        || Math.Abs(currentSize.Height - _lastOverlaySize.Height) >= 0.5;
        bool cutoutChanged = !RectsClose(_lastCutout, computed);

        if (sizeChanged || cutoutChanged)
            ApplySpotlight(computed, currentSize, animateCard: false);
    }

    /// <summary>Queue a post-layout recalculation (safe to call right after page navigation or scroll).</summary>
    public void ScheduleRecalculate(bool animateCard = false)
    {
        if (!IsVisible && (_vm is null || !_vm.IsOverlayVisible)) return;
        Dispatcher.BeginInvoke(DispatcherPriority.Loaded, () => RecalculateSpotlight(animateCard));
    }

    /// <summary>Immediately recomputes the cutout hole, glowing border, and floating tooltip card placement.</summary>
    public void RecalculateSpotlight(bool animateCard = false)
    {
        if (!IsVisible || _vm is null || !_vm.IsOverlayVisible) return;
        if (ActualWidth <= 0 || ActualHeight <= 0) return;

        var size = new Size(ActualWidth, ActualHeight);
        var bounds = ComputeTargetBounds();
        ApplySpotlight(bounds, size, animateCard);

        // When navigating into a page for the first time, the child visual may finish measuring one tick later.
        if (bounds.IsEmpty && !_retryQueued)
        {
            _retryQueued = true;
            Dispatcher.BeginInvoke(DispatcherPriority.Render, () =>
            {
                _retryQueued = false;
                if (IsVisible && _vm is { IsOverlayVisible: true })
                {
                    var retryBounds = ComputeTargetBounds();
                    if (!retryBounds.IsEmpty)
                        ApplySpotlight(retryBounds, new Size(ActualWidth, ActualHeight), animateCard: true);
                }
            });
        }
    }

    private Rect ComputeTargetBounds()
    {
        if (_vm is null || ResolveTargets is null) return Rect.Empty;
        var mySource = PresentationSource.FromVisual(this);
        if (mySource is null) return Rect.Empty;

        IReadOnlyList<FrameworkElement> targets;
        try { targets = ResolveTargets(_vm.CurrentStep); }
        catch { return Rect.Empty; }

        Rect union = Rect.Empty;
        foreach (var el in targets)
        {
            if (el is null || !el.IsVisible || el.ActualWidth <= 0 || el.ActualHeight <= 0)
                continue;
            if (!ReferenceEquals(PresentationSource.FromVisual(el), mySource))
                continue;

            try
            {
                var transform = el.TransformToVisual(this);
                Point tl = transform.Transform(new Point(0, 0));
                Point br = transform.Transform(new Point(el.ActualWidth, el.ActualHeight));
                var r = new Rect(tl, br);
                union = union.IsEmpty ? r : Rect.Union(union, r);
            }
            catch (InvalidOperationException)
            {
                // Visual is temporarily disconnected during a page transition.
            }
        }

        if (union.IsEmpty) return Rect.Empty;

        // Add subtle breathing padding and clamp strictly inside the overlay bounds.
        union.Inflate(CutoutPadX, CutoutPadY);
        var overlayBounds = new Rect(0, 0, ActualWidth, ActualHeight);
        union.Intersect(overlayBounds);
        return union.IsEmpty || union.Width < 4 || union.Height < 4 ? Rect.Empty : union;
    }

    private void ApplySpotlight(Rect cutout, Size overlaySize, bool animateCard)
    {
        _lastCutout = cutout;
        _lastOverlaySize = overlaySize;

        var outerRect = new RectangleGeometry(new Rect(0, 0, overlaySize.Width, overlaySize.Height));
        if (cutout.IsEmpty)
        {
            ScrimPath.Data = outerRect;
            HighlightGlowRing.Visibility = Visibility.Collapsed;
            HighlightOuterRing.Visibility = Visibility.Collapsed;
            PointerArrow.Visibility = Visibility.Collapsed;
            PositionCardCentered(overlaySize, animateCard);
            return;
        }

        // CombinedGeometry(Exclude) makes the cutout hole natively click-through in WPF hit-testing!
        var hole = new RectangleGeometry(cutout, CutoutCornerRadius, CutoutCornerRadius);
        ScrimPath.Data = new CombinedGeometry(GeometryCombineMode.Exclude, outerRect, hole);

        HighlightGlowRing.Visibility = Visibility.Visible;
        HighlightOuterRing.Visibility = Visibility.Visible;

        Canvas.SetLeft(HighlightGlowRing, cutout.Left - 2);
        Canvas.SetTop(HighlightGlowRing, cutout.Top - 2);
        HighlightGlowRing.Width = cutout.Width + 4;
        HighlightGlowRing.Height = cutout.Height + 4;

        Canvas.SetLeft(HighlightOuterRing, cutout.Left - 6);
        Canvas.SetTop(HighlightOuterRing, cutout.Top - 6);
        HighlightOuterRing.Width = cutout.Width + 12;
        HighlightOuterRing.Height = cutout.Height + 12;

        PositionCardNextToCutout(cutout, overlaySize, animateCard);
    }

    private enum CardSide { Right, Below, Above, Left, Fallback }

    private void PositionCardNextToCutout(Rect cutout, Size overlaySize, bool animateCard)
    {
        // Re-measure the card so step transitions with shorter/taller copy get exact dimensions immediately.
        CoachmarkCard.InvalidateMeasure();
        CoachmarkCard.Measure(new Size(CoachmarkCard.Width, overlaySize.Height));
        double cardW = CoachmarkCard.DesiredSize.Width > 10 ? CoachmarkCard.DesiredSize.Width : CoachmarkCard.ActualWidth;
        double cardH = CoachmarkCard.DesiredSize.Height > 10 ? CoachmarkCard.DesiredSize.Height : CoachmarkCard.ActualHeight;
        if (cardW <= 10) cardW = 318;
        if (cardH <= 10) cardH = 215;

        double spaceRight = overlaySize.Width - cutout.Right;
        double spaceLeft = cutout.Left;
        double spaceBelow = overlaySize.Height - cutout.Bottom;
        double spaceAbove = cutout.Top;

        CardSide side;
        // Prefer placing right of left-sidebar controls (Discord button, Restart Steam).
        if (cutout.Left < 240 && spaceRight >= cardW + CardGap + EdgeMargin)
            side = CardSide.Right;
        else if (spaceBelow >= cardH + CardGap + EdgeMargin)
            side = CardSide.Below;
        else if (spaceAbove >= cardH + CardGap + EdgeMargin)
            side = CardSide.Above;
        else if (spaceRight >= cardW + CardGap + EdgeMargin)
            side = CardSide.Right;
        else if (spaceLeft >= cardW + CardGap + EdgeMargin)
            side = CardSide.Left;
        else
            side = CardSide.Fallback;

        double targetCenterX = cutout.Left + cutout.Width / 2.0;
        double targetCenterY = cutout.Top + cutout.Height / 2.0;

        double cardLeft;
        double cardTop;

        switch (side)
        {
            case CardSide.Right:
                cardLeft = cutout.Right + CardGap;
                cardTop = Clamp(targetCenterY - cardH / 2.0, EdgeMargin, overlaySize.Height - cardH - EdgeMargin);
                break;

            case CardSide.Left:
                cardLeft = cutout.Left - CardGap - cardW;
                cardTop = Clamp(targetCenterY - cardH / 2.0, EdgeMargin, overlaySize.Height - cardH - EdgeMargin);
                break;

            case CardSide.Below:
                cardLeft = Clamp(targetCenterX - cardW / 2.0, EdgeMargin, overlaySize.Width - cardW - EdgeMargin);
                cardTop = cutout.Bottom + CardGap;
                break;

            case CardSide.Above:
                cardLeft = Clamp(targetCenterX - cardW / 2.0, EdgeMargin, overlaySize.Width - cardW - EdgeMargin);
                cardTop = cutout.Top - CardGap - cardH;
                break;

            default:
            {
                // Tight viewport or tall autocomplete cutout: pick the corner with minimal overlap with the cutout.
                double rightX = Clamp(overlaySize.Width - cardW - EdgeMargin, EdgeMargin, overlaySize.Width - cardW - EdgeMargin);
                double bottomY = Clamp(overlaySize.Height - cardH - EdgeMargin, EdgeMargin, overlaySize.Height - cardH - EdgeMargin);
                Rect[] candidates =
                [
                    new(EdgeMargin, EdgeMargin, cardW, cardH),
                    new(rightX, EdgeMargin, cardW, cardH),
                    new(EdgeMargin, bottomY, cardW, cardH),
                    new(rightX, bottomY, cardW, cardH),
                ];

                Rect best = candidates[0];
                double bestOverlap = OverlapArea(best, cutout);
                for (int i = 1; i < candidates.Length; i++)
                {
                    double area = OverlapArea(candidates[i], cutout);
                    if (area < bestOverlap)
                    {
                        bestOverlap = area;
                        best = candidates[i];
                    }
                }

                cardLeft = best.Left;
                cardTop = best.Top;
                break;
            }
        }

        Canvas.SetLeft(CoachmarkCard, cardLeft);
        Canvas.SetTop(CoachmarkCard, cardTop);
        UpdatePointerArrow(side, cardLeft, cardTop, cardW, cardH, targetCenterX, targetCenterY);

        if (animateCard)
            PlayCardEntranceAnimation(side);
    }

    private static double OverlapArea(Rect a, Rect b)
    {
        var inter = Rect.Intersect(a, b);
        return inter.IsEmpty ? 0 : inter.Width * inter.Height;
    }

    private void PositionCardCentered(Size overlaySize, bool animateCard)
    {
        CoachmarkCard.Measure(new Size(CoachmarkCard.Width, overlaySize.Height));
        double cardW = CoachmarkCard.ActualWidth > 10 ? CoachmarkCard.ActualWidth : 346;
        double cardH = CoachmarkCard.ActualHeight > 10 ? CoachmarkCard.ActualHeight : 215;

        Canvas.SetLeft(CoachmarkCard, Math.Max(EdgeMargin, (overlaySize.Width - cardW) / 2.0));
        Canvas.SetTop(CoachmarkCard, Math.Max(EdgeMargin, (overlaySize.Height - cardH) / 2.0));
        PointerArrow.Visibility = Visibility.Collapsed;

        if (animateCard)
            PlayCardEntranceAnimation(CardSide.Fallback);
    }

    private void UpdatePointerArrow(
        CardSide side,
        double cardLeft, double cardTop,
        double cardW, double cardH,
        double targetCenterX, double targetCenterY)
    {
        if (side == CardSide.Fallback)
        {
            PointerArrow.Visibility = Visibility.Collapsed;
            return;
        }

        PointCollection pts;
        switch (side)
        {
            case CardSide.Right:
            {
                double ay = Clamp(targetCenterY, cardTop + 22, cardTop + cardH - 22);
                pts =
                [
                    new Point(cardLeft - ArrowDepth, ay),
                    new Point(cardLeft + 1, ay - ArrowHalfBase),
                    new Point(cardLeft + 1, ay + ArrowHalfBase),
                ];
                break;
            }
            case CardSide.Left:
            {
                double ay = Clamp(targetCenterY, cardTop + 22, cardTop + cardH - 22);
                double right = cardLeft + cardW;
                pts =
                [
                    new Point(right + ArrowDepth, ay),
                    new Point(right - 1, ay - ArrowHalfBase),
                    new Point(right - 1, ay + ArrowHalfBase),
                ];
                break;
            }
            case CardSide.Below:
            {
                double ax = Clamp(targetCenterX, cardLeft + 24, cardLeft + cardW - 24);
                pts =
                [
                    new Point(ax, cardTop - ArrowDepth),
                    new Point(ax - ArrowHalfBase, cardTop + 1),
                    new Point(ax + ArrowHalfBase, cardTop + 1),
                ];
                break;
            }
            case CardSide.Above:
            {
                double ax = Clamp(targetCenterX, cardLeft + 24, cardLeft + cardW - 24);
                double bottom = cardTop + cardH;
                pts =
                [
                    new Point(ax, bottom + ArrowDepth),
                    new Point(ax - ArrowHalfBase, bottom - 1),
                    new Point(ax + ArrowHalfBase, bottom - 1),
                ];
                break;
            }
            default:
                PointerArrow.Visibility = Visibility.Collapsed;
                return;
        }

        PointerArrow.Points = pts;
        PointerArrow.Visibility = Visibility.Visible;
    }

    private void PlayCardEntranceAnimation(CardSide side)
    {
        var ease = new CubicEase { EasingMode = EasingMode.EaseOut };
        var dur = TimeSpan.FromMilliseconds(180);

        double startX = side switch { CardSide.Right => -10, CardSide.Left => 10, _ => 0 };
        double startY = side switch { CardSide.Below => -8, CardSide.Above => 8, _ => 6 };

        CoachmarkCard.BeginAnimation(OpacityProperty, new DoubleAnimation(0.55, 1.0, dur) { EasingFunction = ease });
        CardSlideTransform.BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(startX, 0, dur) { EasingFunction = ease });
        CardSlideTransform.BeginAnimation(TranslateTransform.YProperty, new DoubleAnimation(startY, 0, dur) { EasingFunction = ease });
    }

    private void ScrimPath_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        // Clicking the dimmed background gently flashes the spotlight border to draw attention to the real target widget.
        if (HighlightGlowRing.Visibility != Visibility.Visible) return;
        var flash = new DoubleAnimation(1.0, 0.35, TimeSpan.FromMilliseconds(140)) { AutoReverse = true };
        HighlightGlowRing.BeginAnimation(OpacityProperty, flash);
    }

    private static double Clamp(double val, double min, double max) =>
        max < min ? min : Math.Clamp(val, min, max);

    private static bool RectsClose(Rect a, Rect b)
    {
        if (a.IsEmpty && b.IsEmpty) return true;
        if (a.IsEmpty != b.IsEmpty) return false;
        return Math.Abs(a.X - b.X) < 0.5
            && Math.Abs(a.Y - b.Y) < 0.5
            && Math.Abs(a.Width - b.Width) < 0.5
            && Math.Abs(a.Height - b.Height) < 0.5;
    }
}
