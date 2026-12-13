using System.IO;
using System.Security.Cryptography;
using System.Text;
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

    private static GameCatalogService CreateSampleCatalog()
    {
        var games = new List<CatalogJsonEntry>
        {
            new() { AppId = 10, Name = "Counter-Strike", LastModified = 1745368572, PriceChangeNumber = 39636801 },
            new() { AppId = 20, Name = "Team Fortress Classic", LastModified = 1745368572, PriceChangeNumber = 39636801 },
            new() { AppId = 620, Name = "Portal 2", LastModified = 1745368572, PriceChangeNumber = 39636801 },
            new() { AppId = 1250, Name = "Killing Floor", LastModified = 1745368572, PriceChangeNumber = 39636801 },
        };

        var dlcs = new List<CatalogJsonEntry>
        {
            new() { AppId = 660, Name = "Portal 2 Sixense MotionPack DLC", LastModified = 1745368572, PriceChangeNumber = 39636801 },
            new() { AppId = 1256, Name = "Killing Floor Outbreak Character Pack", LastModified = 1745368572, PriceChangeNumber = 39636801 },
            new() { AppId = 999999, Name = "Unmatched Standalone Expansion Pack", LastModified = 1745368572, PriceChangeNumber = 39636801 },
        };

        return new GameCatalogService(games, dlcs);
    }

    [Fact]
    public void CatalogCrypto_RoundTrip_AndTamperDetection()
    {
        byte[] plaintext = Encoding.UTF8.GetBytes("""[{"appid":10,"name":"Counter-Strike"}]""");
        byte[] enc1 = CatalogCrypto.CompressAndEncrypt(plaintext);
        byte[] enc2 = CatalogCrypto.CompressAndEncrypt(plaintext);

        // Fresh 12-byte random nonce per pack -> ciphertexts must differ.
        Assert.NotEqual(enc1, enc2);
        Assert.Equal(plaintext, CatalogCrypto.DecryptAndDecompress(enc1));
        Assert.Equal(plaintext, CatalogCrypto.DecryptAndDecompress(enc2));

        // Flipping any ciphertext byte must fail AES-GCM tag authentication.
        byte[] tampered = (byte[])enc1.Clone();
        tampered[^1] ^= 0xFF;
        Assert.ThrowsAny<CryptographicException>(() => CatalogCrypto.DecryptAndDecompress(tampered));
    }

    [Fact]
    public void GameCatalogService_EmbeddedResources_AndParentDlcMapping()
    {
        // Default constructor loads AES+Brotli embedded games_catalog.enc and dlc_catalog.enc in memory.
        var embedded = new GameCatalogService();
        Assert.True(embedded.GameCount >= 2);
        Assert.True(embedded.DlcCount >= 2);
        Assert.True(embedded.TryGetItem(10, out var cs) && cs is not null && !cs.IsDlc);
        Assert.True(embedded.TryGetItem(660, out var dlc) && dlc is not null && dlc.IsDlc);

        // Prefix inference and runtime override
        var catalog = CreateSampleCatalog();
        Assert.Equal(620, catalog.GetParentBaseAppId(660));
        Assert.Equal(1250, catalog.GetParentBaseAppId(1256));
        Assert.Null(catalog.GetParentBaseAppId(999999));

        // Runtime live Steam DLC link overrides / fills unmatched DLC parent
        catalog.RegisterParentDlcLinks(10, [999999, 777001]);
        Assert.Equal(10, catalog.GetParentBaseAppId(999999));
        Assert.Equal(10, catalog.GetParentBaseAppId(777001));
    }

    [Fact]
    public void FreshInstall_AllGamesLockedByDefault()
    {
        var svc = new AccessControlService(CreateSampleCatalog(), _storagePath);

        Assert.False(svc.IsAllGamesUnlocked);
        Assert.False(svc.IsAdminLoggedIn);
        Assert.Equal(0, svc.UnlockedAppCount);
        Assert.False(svc.IsGameUnlocked(10));
        Assert.False(svc.IsGameUnlocked(620));
        Assert.False(svc.IsGameUnlocked(660));
        Assert.Empty(svc.GetCodesSnapshot());
    }

    [Fact]
    public void EndToEnd_PerGameAndAutoDlcRedeemFlow_PersistsAcrossRestarts()
    {
        var catalog = CreateSampleCatalog();
        var svc = new AccessControlService(catalog, _storagePath);

        // 1. Admin login validation (SHA-256)
        Assert.False(svc.LoginAdmin("admin", "wrong"));
        Assert.False(svc.LoginAdmin("root", "admin"));
        Assert.True(svc.LoginAdmin("admin", "admin"));
        Assert.True(svc.IsAdminLoggedIn);
        Assert.True(svc.IsGameUnlocked(620));
        Assert.True(svc.IsGameUnlocked(10));

        // 2. Generate base game code for Portal 2 (620) and standalone DLC code for Killing Floor DLC (1256)
        var portalCode = svc.GenerateCodeForGame(620, "Portal 2", isDlc: false);
        var kfDlcCode = svc.GenerateCodeForGame(1256, "Killing Floor Outbreak Character Pack", isDlc: true);

        Assert.Matches(new Regex("^PB-620-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$"), portalCode.Code);
        Assert.Matches(new Regex("^PB-1256-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$"), kfDlcCode.Code);
        Assert.True(File.Exists(_storagePath));

        // 3. Logout -> everything locked again
        svc.LogoutAdmin();
        Assert.False(svc.IsGameUnlocked(620));
        Assert.False(svc.IsGameUnlocked(660));
        Assert.False(svc.IsGameUnlocked(1256));

        // 4. Attempting to redeem Portal 2 code for Counter-Strike (10) returns WrongGame naming Portal 2
        var wrong = svc.RedeemCodeForGame(portalCode.Code, expectedAppId: 10);
        Assert.Equal(RedeemResult.WrongGame, wrong.Result);
        Assert.Contains("Portal 2", wrong.Message);
        Assert.False(svc.IsGameUnlocked(10));
        Assert.False(svc.IsGameUnlocked(620));

        // 5. Redeeming Portal 2 code while unlocking its DLC (660) succeeds & unlocks Base Game + ALL its DLCs!
        var ok = svc.RedeemCodeForGame($"  {portalCode.Code.ToLowerInvariant()}  ", expectedAppId: 660);
        Assert.Equal(RedeemResult.Success, ok.Result);
        Assert.True(svc.IsGameUnlocked(620));
        Assert.True(svc.IsGameUnlocked(660));
        Assert.False(svc.IsGameUnlocked(10));
        Assert.False(svc.IsGameUnlocked(1250));

        // 6. Live runtime DLC linked later to Portal 2 immediately unlocks too!
        catalog.RegisterParentDlcLinks(620, [620999]);
        Assert.True(svc.IsGameUnlocked(620999));

        // 7. Reusing code returns AlreadyRedeemed
        Assert.Equal(RedeemResult.AlreadyRedeemed, svc.RedeemCodeForGame(portalCode.Code, expectedAppId: 620).Result);

        // 8. Redeeming standalone DLC code unlocks ONLY that DLC, NOT its base game
        var dlcOk = svc.RedeemCodeForGame(kfDlcCode.Code, expectedAppId: 1256);
        Assert.Equal(RedeemResult.Success, dlcOk.Result);
        Assert.True(svc.IsGameUnlocked(1256));
        Assert.False(svc.IsGameUnlocked(1250));

        // 9. Fresh service instance loading access_data.json restores UnlockedAppIds and redeemed states
        var reloaded = new AccessControlService(CreateSampleCatalog(), _storagePath);
        Assert.True(reloaded.IsGameUnlocked(620));
        Assert.True(reloaded.IsGameUnlocked(660)); // via prefix inference
        Assert.True(reloaded.IsGameUnlocked(1256));
        Assert.False(reloaded.IsGameUnlocked(1250));
        Assert.False(reloaded.IsGameUnlocked(10));
        Assert.Equal(2, reloaded.UnlockedAppCount);
    }

    [Fact]
    public void BatchGenerateFiveCodes_UniqueValidFormat_AndRevokeWorks()
    {
        var svc = new AccessControlService(CreateSampleCatalog(), _storagePath);
        var batch = svc.GenerateCodesForGame(10, "Counter-Strike", isDlc: false, count: 5);

        Assert.Equal(5, batch.Count);
        var pattern = new Regex("^PB-10-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$");
        foreach (var item in batch)
        {
            Assert.Matches(pattern, item.Code);
            string suffix = item.Code["PB-10-".Length..];
            Assert.DoesNotContain('0', suffix);
            Assert.DoesNotContain('O', suffix);
            Assert.DoesNotContain('1', suffix);
            Assert.DoesNotContain('I', suffix);
        }
        Assert.Equal(5, batch.Select(x => x.Code).Distinct().Count());

        string revoked = batch[0].Code;
        Assert.True(svc.RevokeCode(revoked));
        Assert.Equal(4, svc.GetCodesSnapshot().Count);
        Assert.Equal(RedeemResult.Invalid, svc.RedeemCodeForGame(revoked, expectedAppId: 10).Result);
    }

    [Fact]
    public void UnlockAllGames_And_RelockAllGames_PersistCorrectly()
    {
        var svc = new AccessControlService(CreateSampleCatalog(), _storagePath);
        Assert.True(svc.LoginAdmin("admin", "admin"));

        svc.UnlockAllGamesOnDevice();
        svc.LogoutAdmin();
        Assert.True(svc.IsAllGamesUnlocked);
        Assert.True(svc.IsGameUnlocked(10));
        Assert.True(svc.IsGameUnlocked(660));

        var reloaded = new AccessControlService(CreateSampleCatalog(), _storagePath);
        Assert.True(reloaded.IsAllGamesUnlocked);
        Assert.True(reloaded.IsGameUnlocked(10));

        Assert.True(reloaded.LoginAdmin("admin", "admin"));
        reloaded.RelockAllGames();
        reloaded.LogoutAdmin();
        Assert.False(reloaded.IsAllGamesUnlocked);
        Assert.False(reloaded.IsGameUnlocked(10));

        var reloadedAfterLock = new AccessControlService(CreateSampleCatalog(), _storagePath);
        Assert.False(reloadedAfterLock.IsAllGamesUnlocked);
        Assert.False(reloadedAfterLock.IsGameUnlocked(10));
    }

    [Fact]
    public void LegacyAccessDataJson_MigratesGracefully()
    {
        File.WriteAllText(_storagePath, """
        {
          "IsDeviceUnlocked": true,
          "UnlockedByCode": "PB-ABCD-EFGH",
          "Codes": [
            {
              "Code": "PB-ABCD-EFGH",
              "CreatedAt": "2026-01-01T00:00:00Z",
              "IsRedeemed": true,
              "RedeemedAt": "2026-01-02T00:00:00Z"
            }
          ]
        }
        """);

        var svc = new AccessControlService(CreateSampleCatalog(), _storagePath);
        Assert.True(svc.IsAllGamesUnlocked);
        Assert.True(svc.IsGameUnlocked(10));
        Assert.Single(svc.GetCodesSnapshot());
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
