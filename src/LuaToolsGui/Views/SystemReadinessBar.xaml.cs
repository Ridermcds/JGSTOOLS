using System.Windows;
using System.Windows.Controls;

namespace LuaToolsGui.Views;

/// <summary>
/// Slim dark-theme header bar hosting the 3 Interactive System Readiness Pills
/// (Steam Client, Discord Session, Target Folder) and the "? Tur Interaktif" button.
/// </summary>
public partial class SystemReadinessBar : UserControl
{
    public SystemReadinessBar() => InitializeComponent();

    public FrameworkElement SteamPillElement => SteamClientPill;
    public FrameworkElement DiscordPillElement => DiscordSessionPill;
    public FrameworkElement FolderPillElement => TargetFolderPill;
}
