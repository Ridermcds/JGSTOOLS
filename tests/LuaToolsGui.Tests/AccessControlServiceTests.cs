using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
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
        _storagePath = Path.Combine(_tempDir, "access_data.dat");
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

    private static OnlineRedeemService CreateOfflineOnlineService(HardwareIdService hwid) =>
        new(hwid, new HttpClient(), supabaseUrl: "", supabaseAnonKey: "");

    [Fact]
    public void HardwareIdService_IsDeterministic_AndUniquePerMachine()
    {
        string hwid1 = HardwareIdService.ComputeFromComponents("guid-1", "Ryzen 9", "id1", "ASUS", "B650", "PC", "HOST1", 16);
        string hwid2 = HardwareIdService.ComputeFromComponents("guid-1", "Ryzen 9", "id1", "ASUS", "B650", "PC", "HOST1", 16);
        string hwidOther = HardwareIdService.ComputeFromComponents("guid-2", "Ryzen 9", "id1", "ASUS", "B650", "PC", "HOST2", 16);

        Assert.Equal(64, hwid1.Length);
        Assert.Equal(hwid1, hwid2);
        Assert.NotEqual(hwid1, hwidOther);
        Assert.Equal(32, HardwareIdService.DeriveAesKey(hwid1).Length);
    }

    [Fact]
    public void CatalogCrypto_RoundTrip_AndTamperDetection()
    {
        byte[] plaintext = Encoding.UTF8.GetBytes("""[{"appid":10,"name":"Counter-Strike"}]""");
        byte[] enc1 = CatalogCrypto.CompressAndEncrypt(plaintext);
        byte[] enc2 = CatalogCrypto.CompressAndEncrypt(plaintext);

        Assert.NotEqual(enc1, enc2);
        Assert.Equal(plaintext, CatalogCrypto.DecryptAndDecompress(enc1));
        Assert.Equal(plaintext, CatalogCrypto.DecryptAndDecompress(enc2));

        byte[] tampered = (byte[])enc1.Clone();
        tampered[^1] ^= 0xFF;
        Assert.ThrowsAny<CryptographicException>(() => CatalogCrypto.DecryptAndDecompress(tampered));
    }

    [Fact]
    public void GameCatalogService_EmbeddedResources_AndParentDlcMapping()
    {
        var embedded = new GameCatalogService();
        Assert.True(embedded.GameCount >= 2);
        Assert.True(embedded.DlcCount >= 2);
        Assert.True(embedded.TryGetItem(10, out var cs) && cs is not null && !cs.IsDlc);
        Assert.True(embedded.TryGetItem(660, out var dlc) && dlc is not null && dlc.IsDlc);

        var catalog = CreateSampleCatalog();
        Assert.Equal(620, catalog.GetParentBaseAppId(660));
        Assert.Equal(1250, catalog.GetParentBaseAppId(1256));
        Assert.Null(catalog.GetParentBaseAppId(999999));

        catalog.RegisterParentDlcLinks(10, [999999, 777001]);
        Assert.Equal(10, catalog.GetParentBaseAppId(999999));
        Assert.Equal(10, catalog.GetParentBaseAppId(777001));
    }

    [Fact]
    public void EncryptedStorage_PersistsPerGameAndAutoDlc_AndRejectsTamperingOrCrossPcCopy()
    {
        var hwidPc1 = new HardwareIdService("PC-ALPHA-MACHINE");
        var hwidPc2 = new HardwareIdService("PC-BETA-OTHER-MACHINE");
        var catalog = CreateSampleCatalog();

        var svc = new AccessControlService(catalog, hwidPc1, CreateOfflineOnlineService(hwidPc1), _storagePath);
        Assert.False(svc.IsGameUnlocked(620));
        Assert.False(svc.IsGameUnlocked(660));

        svc.SeedLocalCodeForTests(new RedeemCodeEntry
        {
            Code = "PB-620-ABCD-EFGH",
            AppId = 620,
            GameName = "Portal 2",
            IsDlc = false,
            CreatedAt = DateTimeOffset.UtcNow,
        });
        svc.SeedLocalCodeForTests(new RedeemCodeEntry
        {
            Code = "PB-1256-JKLM-NPQR",
            AppId = 1256,
            GameName = "Killing Floor Outbreak Character Pack",
            IsDlc = true,
            CreatedAt = DateTimeOffset.UtcNow,
        });

        // Wrong game code rejected cleanly
        var wrong = svc.RedeemCodeForGame("PB-620-ABCD-EFGH", expectedAppId: 10);
        Assert.Equal(RedeemResult.WrongGame, wrong.Result);
        Assert.Contains("Portal 2", wrong.Message);

        // Base game code unlocks base game + inferred DLC + live-linked DLC
        var ok = svc.RedeemCodeForGame("  pb-620-abcd-efgh  ", expectedAppId: 660);
        Assert.Equal(RedeemResult.Success, ok.Result);
        Assert.True(svc.IsGameUnlocked(620));
        Assert.True(svc.IsGameUnlocked(660));
        Assert.False(svc.IsGameUnlocked(10));

        catalog.RegisterParentDlcLinks(620, [620999]);
        Assert.True(svc.IsGameUnlocked(620999));

        // Standalone DLC unlocks only that DLC, not its base game
        var dlcOk = svc.RedeemCodeForGame("PB-1256-JKLM-NPQR", expectedAppId: 1256);
        Assert.Equal(RedeemResult.Success, dlcOk.Result);
        Assert.True(svc.IsGameUnlocked(1256));
        Assert.False(svc.IsGameUnlocked(1250));

        // Binary file on disk must NOT contain plaintext JSON or game names
        byte[] onDisk = File.ReadAllBytes(_storagePath);
        string rawText = Encoding.UTF8.GetString(onDisk);
        Assert.DoesNotContain("Portal 2", rawText);
        Assert.DoesNotContain("PB-620-ABCD-EFGH", rawText);

        // Reload on SAME PC restores unlocks cleanly
        var reloadedSamePc = new AccessControlService(CreateSampleCatalog(), hwidPc1, CreateOfflineOnlineService(hwidPc1), _storagePath);
        Assert.False(reloadedSamePc.StorageIntegrityRejected);
        Assert.True(reloadedSamePc.IsGameUnlocked(620));
        Assert.True(reloadedSamePc.IsGameUnlocked(660));
        Assert.True(reloadedSamePc.IsGameUnlocked(1256));
        Assert.False(reloadedSamePc.IsGameUnlocked(10));

        // Copy access_data.dat to a DIFFERENT PC (different HWID) -> MUST BE REJECTED!
        var loadedOnOtherPc = new AccessControlService(CreateSampleCatalog(), hwidPc2, CreateOfflineOnlineService(hwidPc2), _storagePath);
        Assert.True(loadedOnOtherPc.StorageIntegrityRejected);
        Assert.False(loadedOnOtherPc.IsGameUnlocked(620));
        Assert.False(loadedOnOtherPc.IsGameUnlocked(1256));
        Assert.Equal(0, loadedOnOtherPc.UnlockedAppCount);

        // Tamper 1 byte in access_data.dat on SAME PC -> MUST BE REJECTED!
        byte[] tampered = (byte[])onDisk.Clone();
        tampered[^1] ^= 0x5A;
        File.WriteAllBytes(_storagePath, tampered);

        var loadedTampered = new AccessControlService(CreateSampleCatalog(), hwidPc1, CreateOfflineOnlineService(hwidPc1), _storagePath);
        Assert.True(loadedTampered.StorageIntegrityRejected);
        Assert.False(loadedTampered.IsGameUnlocked(620));
        Assert.Equal(0, loadedTampered.UnlockedAppCount);
    }

    [Fact]
    public async Task OnlineRedeemService_AtomicBind_SameHwidReclaim_OtherPcRejected_WrongGameRejected()
    {
        var mockSupabase = new InMemorySupabaseHandler();
        mockSupabase.AddKey("PB-620-WXYZ-2345", appId: 620, gameName: "Portal 2", isDlc: false);

        var hwidPc1 = new HardwareIdService("PC-ONE");
        var hwidPc2 = new HardwareIdService("PC-TWO");

        var onlinePc1 = new OnlineRedeemService(hwidPc1, new HttpClient(mockSupabase), "https://example.supabase.co", "test-anon-key");
        var onlinePc2 = new OnlineRedeemService(hwidPc2, new HttpClient(mockSupabase), "https://example.supabase.co", "test-anon-key");

        var svcPc1 = new AccessControlService(CreateSampleCatalog(), hwidPc1, onlinePc1, Path.Combine(_tempDir, "pc1.dat"));
        var svcPc2 = new AccessControlService(CreateSampleCatalog(), hwidPc2, onlinePc2, Path.Combine(_tempDir, "pc2.dat"));

        // Wrong target game rejected without binding key
        var wrong = await svcPc1.RedeemCodeForGameAsync("PB-620-WXYZ-2345", expectedAppId: 10);
        Assert.Equal(RedeemResult.WrongGame, wrong.Result);
        Assert.Null(mockSupabase.GetBoundHwid("PB-620-WXYZ-2345"));

        // First claim on PC1 binds bound_hwid atomically and unlocks game + DLCs locally
        var first = await svcPc1.RedeemCodeForGameAsync("PB-620-WXYZ-2345", expectedAppId: 660);
        Assert.Equal(RedeemResult.Success, first.Result);
        Assert.Equal(hwidPc1.GetHardwareId(), mockSupabase.GetBoundHwid("PB-620-WXYZ-2345"));
        Assert.True(svcPc1.IsGameUnlocked(620));
        Assert.True(svcPc1.IsGameUnlocked(660));

        // Re-claiming the SAME key on PC1 (e.g., fresh reinstall) succeeds because bound_hwid matches!
        var svcPc1Fresh = new AccessControlService(CreateSampleCatalog(), hwidPc1, onlinePc1, Path.Combine(_tempDir, "pc1_reinstall.dat"));
        var reclaim = await svcPc1Fresh.RedeemCodeForGameAsync("PB-620-WXYZ-2345", expectedAppId: 620);
        Assert.Equal(RedeemResult.Success, reclaim.Result);
        Assert.True(svcPc1Fresh.IsGameUnlocked(620));

        // Claiming the SAME key on PC2 (different HWID) MUST BE REJECTED!
        var otherPc = await svcPc2.RedeemCodeForGameAsync("PB-620-WXYZ-2345", expectedAppId: 620);
        Assert.Equal(RedeemResult.BoundToOtherDevice, otherPc.Result);
        Assert.False(svcPc2.IsGameUnlocked(620));
    }

#if !ADMIN_BUILD
    [Fact]
    public void CustomerBuild_StripsAdminViewsCredentialsAndKeyGen()
    {
        var asm = typeof(AccessControlService).Assembly;
        Assert.Null(asm.GetType("LuaToolsGui.Views.AdminLoginView"));
        Assert.Null(asm.GetType("LuaToolsGui.Views.AdminPanelView"));
        Assert.Null(asm.GetType("LuaToolsGui.ViewModels.AdminLoginViewModel"));
        Assert.Null(asm.GetType("LuaToolsGui.ViewModels.AdminPanelViewModel"));

        var svcType = typeof(AccessControlService);
        Assert.Null(svcType.GetMethod("LoginAdmin"));
        Assert.Null(svcType.GetMethod("GenerateCodeForGame"));
        Assert.Null(svcType.GetMethod("UnlockAllGamesOnDevice"));
        Assert.Null(svcType.GetProperty("IsAllGamesUnlocked"));
        Assert.Null(typeof(AccessControlData).GetProperty("IsAllGamesUnlocked"));
    }
#endif

#if ADMIN_BUILD
    [Fact]
    public async Task AdminBuild_LoginGenerateSyncRevokeAndUnlockAllWork()
    {
        var mockSupabase = new InMemorySupabaseHandler();
        var hwid = new HardwareIdService("ADMIN-PC");
        var online = new OnlineRedeemService(hwid, new HttpClient(mockSupabase), "https://example.supabase.co", "test-anon-key");
        var svc = new AccessControlService(CreateSampleCatalog(), hwid, online, _storagePath);

        Assert.False(svc.LoginAdmin("admin", "wrong"));
        Assert.True(svc.LoginAdmin("admin", "admin"));
        Assert.True(svc.IsAdminLoggedIn);
        Assert.True(svc.IsGameUnlocked(10));

        var (batch, synced, _) = await svc.GenerateAndSyncCodesAsync(620, "Portal 2", isDlc: false, count: 5);
        Assert.Equal(5, batch.Count);
        Assert.True(synced);
        var pattern = new Regex("^PB-620-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$");
        foreach (var item in batch)
        {
            Assert.Matches(pattern, item.Code);
            Assert.True(mockSupabase.ContainsKey(item.Code));
        }

        // Revoke removes locally and marks revoked on Supabase
        var (removed, _) = await svc.RevokeCodeAsync(batch[0].Code);
        Assert.True(removed);
        Assert.True(mockSupabase.IsRevoked(batch[0].Code));

        // Unlock all / re-lock all persistence
        svc.UnlockAllGamesOnDevice();
        svc.LogoutAdmin();
        Assert.True(svc.IsAllGamesUnlocked);
        Assert.True(svc.IsGameUnlocked(10));

        var reloaded = new AccessControlService(CreateSampleCatalog(), hwid, online, _storagePath);
        Assert.True(reloaded.IsAllGamesUnlocked);
        Assert.True(reloaded.LoginAdmin("admin", "admin"));
        reloaded.RelockAllGames();
        reloaded.LogoutAdmin();
        Assert.False(reloaded.IsGameUnlocked(10));
    }
#endif

    [Fact]
    public async Task AutoUpdates_AreCleanlyDisabled()
    {
        Assert.Empty(AppConfig.GithubReleasesRepos);
        Assert.Equal("", AppConfig.SupabaseUrl);
        Assert.Equal("", AppConfig.SupabaseAnonKey);

        var updater = new UpdateService();
        Assert.True(updater.IsAutoUpdateDisabled);
        Assert.False(updater.HasStagedUpdate);
        Assert.Equal(UpdateCheckResult.NotInstalled, await updater.CheckAndStageAsync());
    }

    /// <summary>Lightweight in-memory mock for Supabase REST <c>rest/v1/redeem_keys</c>.</summary>
    private sealed class InMemorySupabaseHandler : HttpMessageHandler
    {
        private sealed class Row
        {
            public string code { get; set; } = "";
            public int app_id { get; set; }
            public string game_name { get; set; } = "";
            public bool is_dlc { get; set; }
            public string? bound_hwid { get; set; }
            public DateTimeOffset? redeemed_at { get; set; }
            public bool is_revoked { get; set; }
        }

        private readonly Dictionary<string, Row> _rows = new(StringComparer.OrdinalIgnoreCase);

        public void AddKey(string code, int appId, string gameName, bool isDlc) =>
            _rows[code] = new Row { code = code, app_id = appId, game_name = gameName, is_dlc = isDlc };

        public bool ContainsKey(string code) => _rows.ContainsKey(code);
        public string? GetBoundHwid(string code) => _rows.TryGetValue(code, out var r) ? r.bound_hwid : null;
        public bool IsRevoked(string code) => _rows.TryGetValue(code, out var r) && r.is_revoked;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            string query = request.RequestUri?.Query ?? "";
            string? codeFilter = ExtractEqParam(query, "code");

            if (request.Method == HttpMethod.Get)
            {
                var list = codeFilter is not null && _rows.TryGetValue(codeFilter, out var r)
                    ? new List<Row> { r }
                    : new List<Row>();
                return JsonResponse(HttpStatusCode.OK, list);
            }

            if (request.Method == HttpMethod.Post)
            {
                string body = await request.Content!.ReadAsStringAsync(ct);
                var items = JsonSerializer.Deserialize<List<Row>>(body) ?? [];
                foreach (var item in items) _rows[item.code] = item;
                return new HttpResponseMessage(HttpStatusCode.Created);
            }

            if (request.Method == HttpMethod.Patch)
            {
                string body = await request.Content!.ReadAsStringAsync(ct);
                using var doc = JsonDocument.Parse(body);
                if (codeFilter is null || !_rows.TryGetValue(codeFilter, out var row))
                    return JsonResponse(HttpStatusCode.OK, Array.Empty<Row>());

                if (query.Contains("bound_hwid=is.null", StringComparison.OrdinalIgnoreCase) && row.bound_hwid is not null)
                    return JsonResponse(HttpStatusCode.OK, Array.Empty<Row>());

                if (doc.RootElement.TryGetProperty("bound_hwid", out var h))
                    row.bound_hwid = h.GetString();
                if (doc.RootElement.TryGetProperty("is_revoked", out var rev))
                    row.is_revoked = rev.GetBoolean();

                return JsonResponse(HttpStatusCode.OK, new[] { row });
            }

            return new HttpResponseMessage(HttpStatusCode.NotFound);
        }

        private static string? ExtractEqParam(string query, string key)
        {
            foreach (string part in query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
            {
                if (part.StartsWith(key + "=eq.", StringComparison.OrdinalIgnoreCase))
                    return Uri.UnescapeDataString(part[(key.Length + 4)..]);
            }
            return null;
        }

        private static HttpResponseMessage JsonResponse(HttpStatusCode status, object payload) =>
            new(status)
            {
                Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json"),
            };
    }
}
