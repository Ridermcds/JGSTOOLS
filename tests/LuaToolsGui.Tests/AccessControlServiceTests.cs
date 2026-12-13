using System.IO;
using System.Text.RegularExpressions;
using LuaToolsGui.Models;
using LuaToolsGui.Services;
using Xunit;

namespace LuaToolsGui.Tests;

public sealed class AccessControlServiceTests : IDisposable
{
    private readonly string _tempDir;
    private readonly string _storagePath;

    public AccessControlServiceTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), $"ProjectBUnlockerTests_{Guid.NewGuid():N}");
        Directory.CreateDirectory(_tempDir);
        _storagePath = Path.Combine(_tempDir, "access_data.json");
    }

    public void Dispose()
    {
        try { if (Directory.Exists(_tempDir)) Directory.Delete(_tempDir, recursive: true); }
        catch { /* best effort cleanup */ }
    }

    [Fact]
    public void FreshInstall_IsLockedByDefault()
    {
        var svc = new AccessControlService(_storagePath);

        Assert.False(svc.IsDeviceUnlocked);
        Assert.False(svc.IsAdminLoggedIn);
        Assert.False(svc.HasAddGameAccess);
        Assert.Empty(svc.GetCodesSnapshot());
    }

    [Fact]
    public void EndToEnd_AdminLogin_GenerateCode_Logout_RedeemUnlocksPersistently()
    {
        // 1. Starts locked
        var svc = new AccessControlService(_storagePath);
        Assert.False(svc.HasAddGameAccess);

        // 2. Wrong credentials rejected
        Assert.False(svc.LoginAdmin("admin", "wrong"));
        Assert.False(svc.LoginAdmin("root", "admin"));
        Assert.False(svc.LoginAdmin("", ""));
        Assert.False(svc.IsAdminLoggedIn);
        Assert.False(svc.HasAddGameAccess);

        // 3. Valid admin login unlocks session
        Assert.True(svc.LoginAdmin("admin", "admin"));
        Assert.True(svc.IsAdminLoggedIn);
        Assert.True(svc.HasAddGameAccess);
        Assert.False(svc.IsDeviceUnlocked);

        // 4. Generate random code in PB-XXXX-XXXX format without ambiguous 0/O/1/I
        var entry = svc.GenerateCode();
        Assert.Matches(new Regex("^PB-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$"), entry.Code);
        Assert.False(entry.IsRedeemed);
        Assert.True(File.Exists(_storagePath));

        // 5. Logout admin -> Add Game returns to locked
        svc.LogoutAdmin();
        Assert.False(svc.IsAdminLoggedIn);
        Assert.False(svc.HasAddGameAccess);

        // 6. Invalid / empty redeem attempts fail cleanly
        Assert.Equal(RedeemResult.Empty, svc.RedeemCode("   "));
        Assert.Equal(RedeemResult.Invalid, svc.RedeemCode("PB-ZZZZ-ZZZZ"));
        Assert.False(svc.HasAddGameAccess);

        // 7. Redeem generated code (even lowercase with whitespace) -> unlocks persistently
        Assert.Equal(RedeemResult.Success, svc.RedeemCode($"  {entry.Code.ToLowerInvariant()}  "));
        Assert.True(svc.HasAddGameAccess);
        Assert.True(svc.IsDeviceUnlocked);

        // 8. Reusing the same code fails as AlreadyRedeemed
        Assert.Equal(RedeemResult.AlreadyRedeemed, svc.RedeemCode(entry.Code));

        // 9. Fresh service instance loading access_data.json remembers unlocked state + redeemed code
        var reloaded = new AccessControlService(_storagePath);
        Assert.True(reloaded.IsDeviceUnlocked);
        Assert.True(reloaded.HasAddGameAccess);
        Assert.False(reloaded.IsAdminLoggedIn);
        var savedCode = Assert.Single(reloaded.GetCodesSnapshot());
        Assert.Equal(entry.Code, savedCode.Code);
        Assert.True(savedCode.IsRedeemed);
        Assert.NotNull(savedCode.RedeemedAt);
    }

    [Fact]
    public void BatchGenerateFiveCodes_UniqueValidFormat_AndRevokeWorks()
    {
        var svc = new AccessControlService(_storagePath);
        var batch = svc.GenerateCodes(5);

        Assert.Equal(5, batch.Count);
        var pattern = new Regex("^PB-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$");
        foreach (var item in batch)
        {
            Assert.Matches(pattern, item.Code);
            Assert.DoesNotContain('0', item.Code);
            Assert.DoesNotContain('O', item.Code);
            Assert.DoesNotContain('1', item.Code);
            Assert.DoesNotContain('I', item.Code);
        }
        Assert.Equal(5, batch.Select(x => x.Code).Distinct().Count());

        // Revoke first code -> removed and no longer redeemable
        string revoked = batch[0].Code;
        Assert.True(svc.RevokeCode(revoked));
        Assert.Equal(4, svc.GetCodesSnapshot().Count);
        Assert.Equal(RedeemResult.Invalid, svc.RedeemCode(revoked));
    }

    [Fact]
    public void UnlockThisPc_And_RelockAddGame_PersistCorrectly()
    {
        var svc = new AccessControlService(_storagePath);
        Assert.True(svc.LoginAdmin("admin", "admin"));

        svc.UnlockThisDevice();
        svc.LogoutAdmin();
        Assert.True(svc.IsDeviceUnlocked);
        Assert.True(svc.HasAddGameAccess);

        // Reload confirms PC stays unlocked after restart
        var reloaded = new AccessControlService(_storagePath);
        Assert.True(reloaded.HasAddGameAccess);

        // Admin re-locks Add Game -> immediately locked and persisted
        Assert.True(reloaded.LoginAdmin("admin", "admin"));
        reloaded.RelockAddGame();
        Assert.False(reloaded.IsDeviceUnlocked);
        Assert.False(reloaded.HasAddGameAccess);

        var reloadedAfterLock = new AccessControlService(_storagePath);
        Assert.False(reloadedAfterLock.HasAddGameAccess);
    }

    [Fact]
    public async Task AutoUpdates_AreCleanlyDisabled()
    {
        Assert.Empty(AppConfig.GithubReleasesRepos);
        var updater = new UpdateService();
        Assert.True(updater.IsAutoUpdateDisabled);
        Assert.False(updater.HasStagedUpdate);
        Assert.Equal(UpdateCheckResult.NotInstalled, await updater.CheckAndStageAsync());
    }
}
