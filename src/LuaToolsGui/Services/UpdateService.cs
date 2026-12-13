namespace LuaToolsGui.Services;

/// <summary>What one update check ended in.</summary>
public enum UpdateCheckResult
{
    /// <summary>Auto-updates are disabled for this custom build.</summary>
    NotInstalled,
    UpToDate,
    /// <summary>An update is downloaded and staged, ready to apply.</summary>
    Ready,
    /// <summary>Every repo was unreachable or the download failed.</summary>
    Failed,
}

/// <summary>
/// Auto-updates are intentionally disabled in Project B Unlocker so upstream Velopack releases
/// never overwrite this custom build. All check/download/apply methods are safe no-ops.
/// </summary>
public class UpdateService
{
    /// <summary>Always true in this custom build: upstream Velopack auto-updates are disabled.</summary>
    public bool IsAutoUpdateDisabled => true;

    /// <summary>Always false while auto-updates are disabled.</summary>
    public bool HasStagedUpdate => false;

    /// <summary>Returns null so SettingsViewModel falls back to the assembly's compiled version.</summary>
    public string? CurrentVersion => null;

    /// <summary>Always null while auto-updates are disabled.</summary>
    public string? StagedVersion => null;

    /// <summary>No-op: never contacts upstream GitHub or Velopack release feeds.</summary>
    public Task<UpdateCheckResult> CheckAndStageAsync() =>
        Task.FromResult(UpdateCheckResult.NotInstalled);

    /// <summary>No-op while auto-updates are disabled.</summary>
    public void ApplyAndRestart(string[]? restartArgs = null)
    {
        // Intentionally disabled to prevent upstream builds from overwriting Project B Unlocker.
    }

    /// <summary>No-op while auto-updates are disabled.</summary>
    public void ApplyOnExit()
    {
        // Intentionally disabled to prevent upstream builds from overwriting Project B Unlocker.
    }
}
